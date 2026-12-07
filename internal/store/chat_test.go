package store_test

import (
	"context"
	"errors"
	"testing"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

func chatRequest(contentID domain.ContentID, key string) domain.TaskRequest {
	return domain.TaskRequest{
		Kind:           domain.TaskChat,
		AgentID:        "pi",
		Provider:       "magpie",
		Model:          "dgx-spark/Inkling-2-Mini",
		Language:       "zh-Hans",
		IdempotencyKey: key,
		ContentID:      contentID,
	}
}

func TestChatSubmitStoresVisibleUserTurnOnce(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Chat")
	text := "The harbor opened at dawn and the ferry left at six."
	_, block, _ := createVersion(t, s, item.ID, text)
	input := domain.TaskInput{
		Question:         "When did the ferry leave?",
		SelectionBlockID: block.ID,
		SelectionQuote:   "the ferry left at six",
		SelectionStart:   29,
		SelectionEnd:     50,
	}
	req := chatRequest(item.ID, "chat:"+string(item.ID))
	first, err := s.SubmitChatTask(ctx, req, input, "msg_user_1", fixed(1))
	if err != nil {
		t.Fatalf("SubmitChatTask: %v", err)
	}
	again, err := s.SubmitChatTask(ctx, req, input, "msg_user_2", fixed(2))
	if err != nil {
		t.Fatalf("resubmit: %v", err)
	}
	if !again.Reused || again.Task.ID != first.Task.ID {
		t.Fatalf("resubmit = %+v", again)
	}
	page, err := s.ListChatMessages(ctx, item.ID, store.Page{Size: 10})
	if err != nil {
		t.Fatalf("ListChatMessages: %v", err)
	}
	if len(page.Messages) != 1 || page.Messages[0].Text != input.Question || page.Messages[0].Role != domain.ChatUser {
		t.Fatalf("messages = %+v", page.Messages)
	}
	stored, err := s.TaskInput(ctx, first.Task.ID)
	if err != nil {
		t.Fatalf("TaskInput: %v", err)
	}
	if stored.SelectionQuote != input.SelectionQuote || stored.Question != input.Question {
		t.Fatalf("stored input = %+v", stored)
	}
}

func TestCompleteChatIsAtomicWithTaskState(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Chat complete")
	text := "The harbor opened at dawn and the ferry left at six."
	_, block, _ := createVersion(t, s, item.ID, text)
	req := chatRequest(item.ID, "chat-complete:"+string(item.ID))
	sub, err := s.SubmitChatTask(ctx, req, domain.TaskInput{Question: "When did the ferry leave?"}, "msg_user_1", fixed(1))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.StartTask(ctx, sub.Task.ID, fixed(2)); err != nil {
		t.Fatal(err)
	}
	citation := citationFor(t, text, block, "the ferry left at six")
	reply, err := s.CompleteChat(ctx, store.CompleteChatInput{
		MessageID: "msg_assistant_1",
		ContentID: item.ID,
		TaskID:    sub.Task.ID,
		Text:      "渡轮六点离港。",
		Citations: []domain.Citation{citation},
		AgentID:   "pi",
		ModelID:   "dgx-spark/Inkling-2-Mini",
		Language:  domain.LanguageChinese,
		Now:       fixed(3),
	})
	if err != nil {
		t.Fatalf("CompleteChat: %v", err)
	}
	if reply.Role != domain.ChatAssistant || reply.AgentID != "pi" {
		t.Fatalf("reply = %+v", reply)
	}
	task, err := s.GetTask(ctx, sub.Task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if task.State != domain.TaskSucceeded {
		t.Fatalf("task state = %s", task.State)
	}
	page, err := s.ListChatMessages(ctx, item.ID, store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Messages) != 2 || len(page.Citations[reply.ID]) != 1 {
		t.Fatalf("messages = %+v citations = %+v", page.Messages, page.Citations)
	}

	// A cancelled task can no longer write an artifact.
	second, err := s.SubmitChatTask(ctx, domain.TaskRequest{
		Kind: domain.TaskChat, AgentID: "pi", Provider: "magpie", Model: "dgx-spark/Inkling-2-Mini",
		Language: "zh-Hans", IdempotencyKey: "chat-second:" + string(item.ID), ContentID: item.ID,
	}, domain.TaskInput{Question: "And the harbor?"}, "msg_user_3", fixed(4))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.StartTask(ctx, second.Task.ID, fixed(5)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CancelTask(ctx, second.Task.ID, fixed(6)); err != nil {
		t.Fatal(err)
	}
	_, err = s.CompleteChat(ctx, store.CompleteChatInput{
		MessageID: "msg_assistant_2",
		ContentID: item.ID,
		TaskID:    second.Task.ID,
		Text:      "港口在黎明开放。",
		Citations: []domain.Citation{citation},
		AgentID:   "pi",
		ModelID:   "dgx-spark/Inkling-2-Mini",
		Language:  domain.LanguageChinese,
		Now:       fixed(7),
	})
	if !errors.Is(err, store.ErrConflict) {
		t.Fatalf("complete after cancel err = %v", err)
	}
	page, err = s.ListChatMessages(ctx, item.ID, store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Messages) != 3 {
		t.Fatalf("cancelled task wrote a reply: %+v", page.Messages)
	}
	if _, err := s.CompleteChat(ctx, store.CompleteChatInput{
		MessageID: "msg_assistant_3", ContentID: item.ID, TaskID: second.Task.ID,
		Text: "伪造引用。", Citations: []domain.Citation{{VersionID: block.VersionID, BlockID: domain.NewBlockID(), Quote: "invented", StartChar: 0, EndChar: 8}},
		AgentID: "pi", ModelID: "model", Language: domain.LanguageChinese, Now: fixed(8),
	}); err == nil {
		t.Fatal("invented citation block was stored")
	}
}

func TestCompleteSummaryIsAtomicWithTaskState(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Summary complete")
	text := "Embedded databases keep a single file."
	_, block, _ := createVersion(t, s, item.ID, text)
	sub, err := s.SubmitTask(ctx, taskRequest(item.ID, "summary-complete"), fixed(1))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.SubmitTask(ctx, chatRequest(item.ID, "chat-wrong-kind"), fixed(1)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.StartTask(ctx, sub.Task.ID, fixed(2)); err != nil {
		t.Fatal(err)
	}
	summary, err := s.CompleteSummary(ctx, store.SaveSummaryInput{
		ContentID: item.ID,
		TaskID:    sub.Task.ID,
		Claims: []domain.Claim{{
			Text:      "嵌入式数据库只占用一个文件。",
			Citations: []domain.Citation{citationFor(t, text, block, "single file")},
		}},
		AgentID: "pi", ModelID: "dgx-spark/Inkling-2-Mini", Language: "zh-Hans", Now: fixed(3),
	})
	if err != nil {
		t.Fatalf("CompleteSummary: %v", err)
	}
	task, err := s.GetTask(ctx, sub.Task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if task.State != domain.TaskSucceeded || task.ResultResource != summary.Resource {
		t.Fatalf("task = %+v", task)
	}
	latest, found, err := s.LatestSummary(ctx, item.ID)
	if err != nil || !found || latest.Resource != summary.Resource {
		t.Fatalf("LatestSummary = %+v found=%v err=%v", latest, found, err)
	}
}
