package app

import (
	"strings"

	"github.com/Wade11s/Max/internal/agent"
	"github.com/Wade11s/Max/internal/domain"
)

// Streamed Chat text lives only in memory while its task runs. It is display
// only: the stored answer is the parsed envelope, and a restart drops the
// buffer along with the interrupted run.

func (r *Reader) openStream(id domain.TaskID) {
	r.agentMu.Lock()
	r.agentStreams[id] = &strings.Builder{}
	r.agentMu.Unlock()
}

func (r *Reader) closeStream(id domain.TaskID) {
	r.agentMu.Lock()
	delete(r.agentStreams, id)
	r.agentMu.Unlock()
}

// appendStream ignores a task with no open buffer, so a late delta cannot
// recreate one after the run ended.
func (r *Reader) appendStream(id domain.TaskID, text string) {
	r.agentMu.Lock()
	defer r.agentMu.Unlock()
	if b := r.agentStreams[id]; b != nil {
		b.WriteString(text)
	}
}

func (r *Reader) streamText(id domain.TaskID) string {
	r.agentMu.Lock()
	defer r.agentMu.Unlock()
	b := r.agentStreams[id]
	if b == nil {
		return ""
	}
	return agent.StreamedMessage(b.String())
}
