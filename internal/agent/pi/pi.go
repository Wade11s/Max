// Package pi is the Pi RPC adapter for the Agent task contract.
package pi

import (
	"context"
	"io"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"time"

	"github.com/Wade11s/Max/internal/agent"
)

const (
	DefaultFirstResponse = 30 * time.Second
	DefaultTimeout       = 120 * time.Second
	shutdownGrace        = 5 * time.Second
	termGrace            = 2 * time.Second
)

// Config pins one transport to one binary and one target model. No fallback
// model and no default-model mode exist.
type Config struct {
	Binary        string
	WorkRoot      string
	Target        agent.Target
	FirstResponse time.Duration
	Timeout       time.Duration
}

func (c Config) validate() error {
	if strings.TrimSpace(c.Binary) == "" {
		return agent.ErrInvalidConfig
	}
	if strings.TrimSpace(c.WorkRoot) == "" {
		return agent.ErrInvalidConfig
	}
	if err := c.Target.Validate(); err != nil {
		return err
	}
	if c.FirstResponse <= 0 || c.Timeout <= 0 || c.FirstResponse > c.Timeout {
		return agent.ErrInvalidConfig
	}
	return nil
}

// Transport spawns one ephemeral Pi RPC process per attempt.
type Transport struct {
	cfg Config
}

func New(cfg Config) (*Transport, error) {
	if cfg.Binary == "" {
		cfg.Binary = "pi"
	}
	if cfg.FirstResponse == 0 {
		cfg.FirstResponse = DefaultFirstResponse
	}
	if cfg.Timeout == 0 {
		cfg.Timeout = DefaultTimeout
	}
	if err := cfg.validate(); err != nil {
		return nil, err
	}
	return &Transport{cfg: cfg}, nil
}

func (t *Transport) Target() agent.Target { return t.cfg.Target }

// Run executes one attempt in an isolated working directory with no tools.
func (t *Transport) Run(ctx context.Context, spec agent.RunSpec, sink agent.Sink) (agent.RawResult, error) {
	if err := spec.Validate(); err != nil {
		return agent.RawResult{}, err
	}
	if spec.Target() != t.cfg.Target {
		return agent.RawResult{}, agent.Errorf(agent.CodeModelMismatch,
			"the task asked for another model than the adapter is pinned to")
	}
	if spec.Timeout > t.cfg.Timeout {
		spec.Timeout = t.cfg.Timeout
	}
	if spec.FirstResponseTimeout == 0 || spec.FirstResponseTimeout > t.cfg.FirstResponse {
		spec.FirstResponseTimeout = t.cfg.FirstResponse
	}
	binary, err := exec.LookPath(t.cfg.Binary)
	if err != nil {
		return agent.RawResult{}, agent.Errorf(agent.CodeSpawnFailed, "the pi executable is not available")
	}
	if err := os.MkdirAll(t.cfg.WorkRoot, 0o700); err != nil {
		return agent.RawResult{}, agent.Errorf(agent.CodeSpawnFailed, "cannot prepare the agent work root")
	}
	workDir, err := os.MkdirTemp(t.cfg.WorkRoot, "attempt-*")
	if err != nil {
		return agent.RawResult{}, agent.Errorf(agent.CodeSpawnFailed, "cannot create an isolated agent directory")
	}
	defer os.RemoveAll(workDir)

	args := append(append([]string{}, isolationFlags...), "--model", t.cfg.Target.Name())
	cmd := exec.Command(binary, args...)
	cmd.Dir = workDir
	cmd.Env = os.Environ()
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return agent.RawResult{}, agent.Errorf(agent.CodeSpawnFailed, "cannot open the agent input")
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return agent.RawResult{}, agent.Errorf(agent.CodeSpawnFailed, "cannot open the agent output")
	}
	cmd.Stderr = io.Discard
	if err := cmd.Start(); err != nil {
		return agent.RawResult{}, agent.Errorf(agent.CodeSpawnFailed, "cannot start the agent process")
	}
	waited := make(chan error, 1)
	go func() { waited <- cmd.Wait() }()

	sess := newSession(spec, sink, stdout, stdin)
	result, runErr := sess.run(ctx)
	stopProcess(cmd, stdin, waited)
	return result, runErr
}

func stopProcess(cmd *exec.Cmd, stdin io.Closer, waited <-chan error) {
	_ = stdin.Close()
	select {
	case <-waited:
		return
	case <-time.After(shutdownGrace):
	}
	if cmd.Process != nil {
		_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM)
	}
	select {
	case <-waited:
		return
	case <-time.After(termGrace):
	}
	if cmd.Process != nil {
		_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	}
	select {
	case <-waited:
	case <-time.After(termGrace):
	}
}
