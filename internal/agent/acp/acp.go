// Package acp is the fx ACP v1 adapter for the Agent task contract.
package acp

import (
	"context"
	"io"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"time"

	"github.com/coder/acp-go-sdk"

	"github.com/Wade11s/Max/internal/agent"
)

const (
	DefaultFirstResponse = 30 * time.Second
	DefaultTimeout       = 120 * time.Second
	defaultBinary        = "fx"
	shutdownGrace        = 5 * time.Second
	termGrace            = 2 * time.Second
)

// spawnArgs pins the tested fx build to ask before any action. The client
// advertises no capability, so every request it receives fails the task.
var spawnArgs = []string{"acp", "--permission-mode", "ask"}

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

// Transport spawns one ephemeral fx ACP process per attempt.
type Transport struct {
	cfg Config
}

func New(cfg Config) (*Transport, error) {
	if cfg.Binary == "" {
		cfg.Binary = defaultBinary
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

// Run executes one attempt in an isolated working directory with no
// advertised client capability.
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
		return agent.RawResult{}, agent.Errorf(agent.CodeSpawnFailed, "the fx executable is not available")
	}
	if err := os.MkdirAll(t.cfg.WorkRoot, 0o700); err != nil {
		return agent.RawResult{}, agent.Errorf(agent.CodeSpawnFailed, "cannot prepare the agent work root")
	}
	workDir, err := os.MkdirTemp(t.cfg.WorkRoot, "fx-attempt-*")
	if err != nil {
		return agent.RawResult{}, agent.Errorf(agent.CodeSpawnFailed, "cannot create an isolated agent directory")
	}
	defer os.RemoveAll(workDir)

	cmd := exec.Command(binary, spawnArgs...)
	cmd.Dir = workDir
	cmd.Env = spawnEnv(t.cfg.Target)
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

	side := newClient(sink)
	conn := acp.NewClientSideConnection(side, stdin, stdout)
	sess := newSession(spec, side, conn, workDir)
	result, runErr := sess.run(ctx)
	stopProcess(cmd, stdin, waited)
	return result, runErr
}

// spawnEnv selects the target provider and model through fx's documented
// environment overrides. The tested build fails session/new when the provider
// is passed through the --provider flag, so no flag path exists here.
func spawnEnv(target agent.Target) []string {
	env := os.Environ()
	return append(env, "FX_PROVIDER="+target.Provider, "FX_MODEL="+target.Model)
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
