// Package agent owns the task contract, prompt construction, context packing,
// and structured output validation. Adapters import it, never the reverse.
package agent

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

type Event struct {
	Kind          string
	Text          string
	Provider      string
	Model         string
	ResponseModel string
	Elapsed       time.Duration
}

const (
	EventFirstText = "first_text"
	EventTextDelta = "text_delta"
	EventIdentity  = "identity"
	EventSettled   = "settled"
)

func (e Event) IsFirstText() bool { return e.Kind == EventFirstText }

// Sink receives progress. It must not block the adapter.
type Sink interface {
	Emit(Event)
}

type SinkFunc func(Event)

func (f SinkFunc) Emit(event Event) { f(event) }

// Target is the provider and model one attempt must select. A mismatch fails
// the task instead of accepting output from another model.
type Target struct {
	Provider string
	Model    string
}

func (t Target) Name() string { return t.Provider + "/" + t.Model }

func (t Target) Validate() error {
	if t.Provider == "" || t.Model == "" {
		return fmt.Errorf("%w: target model needs a provider and model", domain.ErrInvalid)
	}
	return nil
}

// SourceBlock is one supplied normalized block. StartChar is its absolute rune
// offset in the version so resolved citations keep store-compatible offsets.
type SourceBlock struct {
	ID        domain.BlockID
	StartChar int
	Page      int
	Text      string
}

type Note struct {
	Title    string
	Markdown string
}

type Turn struct {
	Role string
	Text string
}

// Candidate is one prior reading item offered to a relation task, with the
// blocks its evidence must quote.
type Candidate struct {
	ContentID domain.ContentID
	VersionID domain.VersionID
	Title     string
	Source    string
	Blocks    []SourceBlock
}

// TagTarget is one Resource an Agent may tag. Only these Resources are legal
// assign targets, and the current tag names are shown so the Agent can reuse
// an existing tag instead of inventing a near duplicate.
type TagTarget struct {
	ResourceID domain.ResourceID
	Title      string
	Tags       []string
}

// ContextPack is the complete, bounded input for one attempt. Nothing outside
// it is sent to a provider.
type ContextPack struct {
	SourceID    domain.ContentID
	Title       string
	Source      string
	ContentType string
	Blocks      []SourceBlock
	Selection   *Selection
	Notes       []Note
	History     []Turn
	Question    string
	Partial     bool
	Coverage    string
	Candidates  []Candidate
	TagTargets  []TagTarget
}

type Selection struct {
	BlockID domain.BlockID
	Quote   string
	Start   int
	End     int
}

func (p ContextPack) Validate() error {
	if len(p.Blocks) == 0 {
		return fmt.Errorf("%w: context pack has no source blocks", domain.ErrInvalid)
	}
	if p.Partial && p.Coverage == "" {
		return fmt.Errorf("%w: partial context needs visible coverage", domain.ErrInvalid)
	}
	if err := validateBlocks(p.Blocks); err != nil {
		return err
	}
	for _, candidate := range p.Candidates {
		if candidate.ContentID == "" || candidate.VersionID == "" {
			return fmt.Errorf("%w: relation candidate has no id", domain.ErrInvalid)
		}
		if err := validateBlocks(candidate.Blocks); err != nil {
			return fmt.Errorf("%w: candidate %s: %s", domain.ErrInvalid, candidate.ContentID, err)
		}
	}
	for _, target := range p.TagTargets {
		if target.ResourceID == "" {
			return fmt.Errorf("%w: tag target has no resource", domain.ErrInvalid)
		}
	}
	return nil
}

func (p ContextPack) RelationReady() bool {
	if len(p.Candidates) == 0 || len(p.Candidates) > domain.MaxRelationCandidates {
		return false
	}
	return len(p.TagTargets) > 0
}

func validateBlocks(blocks []SourceBlock) error {
	if len(blocks) == 0 {
		return fmt.Errorf("%w: context has no source blocks", domain.ErrInvalid)
	}
	for _, block := range blocks {
		if block.ID == "" || block.Text == "" {
			return fmt.Errorf("%w: context block is empty", domain.ErrInvalid)
		}
		if block.StartChar < 0 {
			return fmt.Errorf("%w: context block start %d", domain.ErrInvalid, block.StartChar)
		}
	}
	return nil
}

// RunSpec is one attempt over one task. Context is already packed and bounded.
type RunSpec struct {
	TaskID         domain.TaskID
	Kind           domain.TaskKind
	Agent          domain.AgentID
	Provider       string
	Model          string
	Language       domain.Language
	Context        ContextPack
	IdempotencyKey string

	FirstResponseTimeout time.Duration
	Timeout              time.Duration
}

func (s RunSpec) Target() Target { return Target{Provider: s.Provider, Model: s.Model} }

func (s RunSpec) Validate() error {
	if s.TaskID == "" {
		return fmt.Errorf("%w: run spec has no task", domain.ErrInvalid)
	}
	if !s.Kind.Valid() {
		return fmt.Errorf("%w: run kind %q", domain.ErrInvalid, s.Kind)
	}
	if !s.Agent.Valid() {
		return fmt.Errorf("%w: run agent %q", domain.ErrInvalid, s.Agent)
	}
	if !s.Language.Valid() {
		return fmt.Errorf("%w: run language %q", domain.ErrInvalid, s.Language)
	}
	if err := s.Target().Validate(); err != nil {
		return err
	}
	if err := s.Context.Validate(); err != nil {
		return err
	}
	if s.Timeout <= 0 || s.FirstResponseTimeout <= 0 || s.FirstResponseTimeout > s.Timeout {
		return fmt.Errorf("%w: run deadlines", domain.ErrInvalid)
	}
	if s.Kind == domain.TaskDiscoverRelations && !s.Context.RelationReady() {
		return fmt.Errorf("%w: a relation run needs candidates and tag targets", domain.ErrInvalid)
	}
	return nil
}

// RawResult is the authoritative output of one attempt.
type RawResult struct {
	Text          string
	Provider      string
	Model         string
	ResponseModel string
	StopReason    string
	FirstResult   time.Duration
	Duration      time.Duration
}

type Runner interface {
	Run(ctx context.Context, spec RunSpec, sink Sink) (RawResult, error)
}

// Code is a stable task error code.
type Code string

const (
	CodeSpawnFailed              Code = "spawn_failed"
	CodeFirstResponseTimeout     Code = "first_response_timeout"
	CodeTimeout                  Code = "timeout"
	CodeModelMismatch            Code = "model_mismatch"
	CodeProtocol                 Code = "protocol"
	CodeUnsupportedDisposition   Code = "unsupported_disposition"
	CodeProviderFailed           Code = "provider_failed"
	CodeNoSettlement             Code = "no_settlement"
	CodeInvalidOutput            Code = "invalid_output"
	CodeContextUnavailable       Code = "context_unavailable"
	CodeUnsupportedAgent         Code = "agent_unavailable"
	CodeProviderDisclosureNeeded Code = "provider_disclosure_required"
	CodeCancelled                Code = "cancelled"
)

// TaskError carries a stable code and a safe message. It never carries
// credentials, base URLs, or raw provider frames.
type TaskError struct {
	Code    Code
	Message string
	Err     error
}

func (e *TaskError) Error() string {
	if e.Message != "" {
		return string(e.Code) + ": " + e.Message
	}
	return string(e.Code)
}

func (e *TaskError) Unwrap() error { return e.Err }

var (
	ErrCancelled     = errors.New("agent: cancelled")
	ErrInvalidConfig = errors.New("agent: invalid config")
)

func Errorf(code Code, format string, args ...any) *TaskError {
	return &TaskError{Code: code, Message: fmt.Sprintf(format, args...)}
}

// TaskCode reports the task code a caller supplied, if any. It does not
// classify store or domain errors.
func TaskCode(err error) (Code, bool) {
	var taskErr *TaskError
	if errors.As(err, &taskErr) {
		return taskErr.Code, true
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return CodeTimeout, true
	}
	return "", false
}

func CodeOf(err error) Code {
	if err == nil {
		return ""
	}
	var taskErr *TaskError
	if errors.As(err, &taskErr) {
		return taskErr.Code
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return CodeTimeout
	}
	if errors.Is(err, context.Canceled) || errors.Is(err, ErrCancelled) {
		return CodeCancelled
	}
	return CodeProtocol
}

// UserMessage is the short, safe text stored on a failed task.
func UserMessage(err error) string {
	if err == nil {
		return ""
	}
	var taskErr *TaskError
	if errors.As(err, &taskErr) && taskErr.Message != "" {
		return taskErr.Message
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return "the task exceeded its time limit"
	}
	if errors.Is(err, context.Canceled) || errors.Is(err, ErrCancelled) {
		return "the task was cancelled"
	}
	return "the agent run failed"
}
