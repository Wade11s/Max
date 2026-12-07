package store

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

const chatColumns = `message_id, content_id, task_id, role, text, agent_id, model_id, language, created_at_ms`

type CompleteChatInput struct {
	MessageID string
	ContentID domain.ContentID
	TaskID    domain.TaskID
	Text      string
	Citations []domain.Citation
	AgentID   string
	ModelID   string
	Language  domain.Language
	Now       time.Time
}

// CompleteChat stores the assistant reply, its citations, and the terminal task
// state in one commit. A guard mismatch writes nothing.
func (s *Store) CompleteChat(ctx context.Context, input CompleteChatInput) (domain.ChatMessage, error) {
	var message domain.ChatMessage
	_, err := s.Write(ctx, "chat.complete", func(ctx context.Context, r Reader) ([]Stmt, error) {
		state, err := taskState(ctx, r, input.TaskID)
		if err != nil {
			return nil, err
		}
		if state != domain.TaskRunning {
			return nil, fmt.Errorf("%w: task %s is %s", ErrConflict, input.TaskID, state)
		}
		stmts, err := s.planChatMessage(ctx, r, input)
		if err != nil {
			return nil, err
		}
		message = stmts.message
		batch := stmts.stmts
		batch = append(batch, Stmt{
			SQL: `UPDATE agent_tasks SET state = 'succeeded', result_resource_id = '', error_code = '',
				error_message = '', updated_at_ms = ? WHERE task_id = ? AND state = 'running'`,
			Args:  []any{toMS(input.Now), string(input.TaskID)},
			Guard: true,
		})
		return batch, nil
	})
	if err != nil {
		return domain.ChatMessage{}, err
	}
	return message, nil
}

// AppendChatMessage stores a visible turn without touching task state. It is
// only used for user turns that a completed submission already created.
func (s *Store) AppendChatMessage(ctx context.Context, input CompleteChatInput) (domain.ChatMessage, error) {
	var message domain.ChatMessage
	_, err := s.Write(ctx, "chat.append", func(ctx context.Context, r Reader) ([]Stmt, error) {
		stmts, err := s.planChatMessage(ctx, r, input)
		if err != nil {
			return nil, err
		}
		message = stmts.message
		return stmts.stmts, nil
	})
	if err != nil {
		return domain.ChatMessage{}, err
	}
	return message, nil
}

func taskState(ctx context.Context, r Reader, id domain.TaskID) (domain.TaskState, error) {
	row, err := r.One(ctx, `SELECT state FROM agent_tasks WHERE task_id = ?`, string(id))
	if err != nil {
		return "", err
	}
	raw, err := row.String(0)
	if err != nil {
		return "", err
	}
	state := domain.TaskState(raw)
	if !state.Valid() {
		return "", fmt.Errorf("%w: task state %q", ErrCorrupt, raw)
	}
	return state, nil
}

type chatPlan struct {
	message domain.ChatMessage
	stmts   []Stmt
}

func (s *Store) planChatMessage(ctx context.Context, r Reader, input CompleteChatInput) (chatPlan, error) {
	if _, err := loadContent(ctx, r, input.ContentID); err != nil {
		return chatPlan{}, err
	}
	row, err := r.One(ctx, `SELECT content_id, kind FROM agent_tasks WHERE task_id = ?`, string(input.TaskID))
	if err != nil {
		return chatPlan{}, err
	}
	linked, err := row.String(0)
	if err != nil {
		return chatPlan{}, err
	}
	kind, err := row.String(1)
	if err != nil {
		return chatPlan{}, err
	}
	if linked != string(input.ContentID) {
		return chatPlan{}, fmt.Errorf("%w: chat task %s belongs to another item", domain.ErrInvalid, input.TaskID)
	}
	if domain.TaskKind(kind) != domain.TaskChat {
		return chatPlan{}, fmt.Errorf("%w: task %s is %s", domain.ErrInvalid, input.TaskID, kind)
	}
	message := domain.ChatMessage{
		ID:        input.MessageID,
		ContentID: input.ContentID,
		TaskID:    input.TaskID,
		Role:      domain.ChatAssistant,
		Text:      input.Text,
		AgentID:   input.AgentID,
		ModelID:   input.ModelID,
		Language:  input.Language,
		Citations: input.Citations,
		CreatedAt: input.Now,
	}
	if err := message.Validate(); err != nil {
		return chatPlan{}, err
	}
	for _, citation := range message.Citations {
		if err := validateCitation(ctx, r, message.ContentID, citation); err != nil {
			return chatPlan{}, err
		}
	}
	stmts := []Stmt{{
		SQL: `INSERT INTO chat_messages(` + chatColumns + `) VALUES (?,?,?,?,?,?,?,?,?)`,
		Args: []any{message.ID, string(message.ContentID), string(message.TaskID), string(message.Role),
			message.Text, message.AgentID, message.ModelID, string(message.Language), toMS(message.CreatedAt)},
	}}
	for index, citation := range message.Citations {
		stmts = append(stmts, Stmt{
			SQL: `INSERT INTO chat_citations(message_id, ordinal, version_id, block_id, quote,
				start_char, end_char, page) VALUES (?,?,?,?,?,?,?,?)`,
			Args: []any{message.ID, int64(index), string(citation.VersionID), string(citation.BlockID),
				citation.Quote, int64(citation.StartChar), int64(citation.EndChar), pageValue(citation.Page)},
		})
	}
	return chatPlan{message: message, stmts: stmts}, nil
}

func validateCitation(ctx context.Context, r Reader, contentID domain.ContentID, citation domain.Citation) error {
	if err := citation.Validate(); err != nil {
		return err
	}
	block, err := loadBlock(ctx, r, citation.BlockID)
	if err != nil {
		return err
	}
	if block.VersionID != citation.VersionID || block.ContentID != contentID {
		return fmt.Errorf("%w: citation block %s is from another version", domain.ErrInvalid, citation.BlockID)
	}
	if citation.StartChar < block.StartChar || citation.EndChar > block.EndChar {
		return fmt.Errorf("%w: citation %d..%d outside block %d..%d", domain.ErrInvalid,
			citation.StartChar, citation.EndChar, block.StartChar, block.EndChar)
	}
	if citation.Page != block.Page {
		return fmt.Errorf("%w: citation page %d does not match block page %d", domain.ErrInvalid,
			citation.Page, block.Page)
	}
	return nil
}

type ChatMessagePage struct {
	Messages  []domain.ChatMessage
	Citations map[string][]domain.Citation
	Page      PageInfo
}

func (s *Store) ListChatMessages(ctx context.Context, contentID domain.ContentID, page Page) (ChatMessagePage, error) {
	size, err := page.limit()
	if err != nil {
		return ChatMessagePage{}, err
	}
	var result ChatMessagePage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"content_id = ?"}
		args := []any{string(contentID)}
		if page.Cursor != "" {
			where = append(where, "(created_at_ms > ? OR (created_at_ms = ? AND message_id > ?))")
			args = append(args, n, n, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT `+chatColumns+` FROM chat_messages WHERE `+strings.Join(where, " AND ")+
				` ORDER BY created_at_ms ASC, message_id ASC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			at, _ := row.Int(8)
			id, _ := row.String(0)
			return at, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Messages = make([]domain.ChatMessage, 0, len(rows))
		ids := make([]string, 0, len(rows))
		for _, row := range rows {
			message, err := scanChatMessage(row)
			if err != nil {
				return err
			}
			result.Messages = append(result.Messages, message)
			ids = append(ids, message.ID)
		}
		result.Citations, err = chatCitations(ctx, r, ids)
		return err
	})
	return result, err
}

// GetChatMessage reads one visible turn with its citations.
func (s *Store) GetChatMessage(ctx context.Context, id string) (domain.ChatMessage, error) {
	var message domain.ChatMessage
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		row, err := r.One(ctx, `SELECT `+chatColumns+` FROM chat_messages WHERE message_id = ?`, id)
		if err != nil {
			return err
		}
		message, err = scanChatMessage(row)
		if err != nil {
			return err
		}
		citations, err := chatCitations(ctx, r, []string{message.ID})
		if err != nil {
			return err
		}
		message.Citations = citations[message.ID]
		return nil
	})
	return message, err
}

// RecentChatMessages returns the visible history in chronological order.
func (s *Store) RecentChatMessages(ctx context.Context, contentID domain.ContentID, limit int) ([]domain.ChatMessage, error) {
	if limit < 1 || limit > MaxPageSize {
		return nil, fmt.Errorf("%w: chat history limit %d", domain.ErrInvalid, limit)
	}
	var messages []domain.ChatMessage
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		rows, err := r.Many(ctx, limit,
			`SELECT `+chatColumns+` FROM chat_messages WHERE content_id = ?
				ORDER BY created_at_ms DESC, message_id DESC`, string(contentID))
		if err != nil {
			return err
		}
		messages = make([]domain.ChatMessage, 0, len(rows))
		for _, row := range rows {
			message, err := scanChatMessage(row)
			if err != nil {
				return err
			}
			messages = append(messages, message)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	for i, j := 0, len(messages)-1; i < j; i, j = i+1, j-1 {
		messages[i], messages[j] = messages[j], messages[i]
	}
	return messages, nil
}

func chatCitations(ctx context.Context, r Reader, ids []string) (map[string][]domain.Citation, error) {
	out := make(map[string][]domain.Citation, len(ids))
	for _, id := range ids {
		rows, err := r.Many(ctx, MaxPageSize,
			`SELECT version_id, block_id, quote, start_char, end_char, page FROM chat_citations
				WHERE message_id = ? ORDER BY ordinal ASC`, id)
		if err != nil {
			return nil, err
		}
		citations := make([]domain.Citation, 0, len(rows))
		for _, row := range rows {
			citation, err := scanCitation(row)
			if err != nil {
				return nil, err
			}
			citations = append(citations, citation)
		}
		out[id] = citations
	}
	return out, nil
}

func scanChatMessage(row Row) (domain.ChatMessage, error) {
	id, err := row.String(0)
	if err != nil {
		return domain.ChatMessage{}, err
	}
	content, err := row.String(1)
	if err != nil {
		return domain.ChatMessage{}, err
	}
	task, err := row.String(2)
	if err != nil {
		return domain.ChatMessage{}, err
	}
	role, err := row.String(3)
	if err != nil {
		return domain.ChatMessage{}, err
	}
	text, err := row.String(4)
	if err != nil {
		return domain.ChatMessage{}, err
	}
	agent, err := row.String(5)
	if err != nil {
		return domain.ChatMessage{}, err
	}
	model, err := row.String(6)
	if err != nil {
		return domain.ChatMessage{}, err
	}
	language, err := row.String(7)
	if err != nil {
		return domain.ChatMessage{}, err
	}
	created, err := row.Int(8)
	if err != nil {
		return domain.ChatMessage{}, err
	}
	return domain.ChatMessage{
		ID:        id,
		ContentID: domain.ContentID(content),
		TaskID:    domain.TaskID(task),
		Role:      domain.ChatRole(role),
		Text:      text,
		AgentID:   agent,
		ModelID:   model,
		Language:  domain.Language(language),
		CreatedAt: fromMS(created),
	}, nil
}
