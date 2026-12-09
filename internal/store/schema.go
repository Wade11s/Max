package store

import (
	"context"
	"fmt"
	"time"
)

const schemaVersion = 5

type migration struct {
	version int
	stmts   []Stmt
}

func stmt(sql string) Stmt { return Stmt{SQL: sql} }

var migrations = []migration{
	{
		version: 1,
		stmts: []Stmt{
			stmt(`CREATE TABLE resources (
				resource_id TEXT PRIMARY KEY,
				kind TEXT NOT NULL,
				created_at_ms INTEGER NOT NULL,
				CHECK (kind IN ('content_item','passage','highlight','note','summary'))
			)`),
			stmt(`CREATE TABLE content_items (
				content_id TEXT PRIMARY KEY REFERENCES resources(resource_id) ON DELETE CASCADE,
				content_type TEXT NOT NULL,
				title TEXT NOT NULL DEFAULT '',
				author TEXT NOT NULL DEFAULT '',
				source TEXT NOT NULL DEFAULT '',
				canonical_url TEXT NOT NULL DEFAULT '',
				current_version_id TEXT NOT NULL DEFAULT '',
				reading_state TEXT NOT NULL,
				completion_kind TEXT NOT NULL DEFAULT '',
				progress_bps INTEGER NOT NULL DEFAULT 0,
				acquired_at_ms INTEGER NOT NULL,
				last_opened_at_ms INTEGER,
				completed_at_ms INTEGER,
				archived_at_ms INTEGER,
				triaged_at_ms INTEGER,
				shortlisted_at_ms INTEGER,
				planned_for_ms INTEGER,
				updated_at_ms INTEGER NOT NULL,
				CHECK (content_type IN ('blog','x_post','tech_report','paper')),
				CHECK (reading_state IN ('unread','reading','finished')),
				CHECK (completion_kind IN ('','read','skimmed')),
				CHECK (progress_bps >= 0 AND progress_bps <= 10000),
				CHECK ((reading_state = 'finished') = (completion_kind <> '')),
				CHECK ((completion_kind <> '') = (completed_at_ms IS NOT NULL))
			)`),
			stmt(`CREATE INDEX content_items_acquired ON content_items(acquired_at_ms DESC, content_id DESC)`),
			stmt(`CREATE INDEX content_items_reading ON content_items(reading_state, last_opened_at_ms DESC, content_id DESC)`),
			stmt(`CREATE INDEX content_items_inbox ON content_items(acquired_at_ms DESC, content_id DESC) WHERE triaged_at_ms IS NULL`),
			stmt(`CREATE TABLE content_versions (
				version_id TEXT PRIMARY KEY,
				content_id TEXT NOT NULL REFERENCES content_items(content_id) ON DELETE CASCADE,
				ordinal INTEGER NOT NULL,
				extraction_state TEXT NOT NULL,
				original_hash TEXT NOT NULL DEFAULT '',
				original_size INTEGER NOT NULL DEFAULT 0,
				original_media_type TEXT NOT NULL DEFAULT '',
				normalized_hash TEXT NOT NULL DEFAULT '',
				normalized_size INTEGER NOT NULL DEFAULT 0,
				normalized_media_type TEXT NOT NULL DEFAULT '',
				parser TEXT NOT NULL DEFAULT '',
				sanitizer TEXT NOT NULL DEFAULT '',
				retrieval TEXT NOT NULL DEFAULT '',
				failure_code TEXT NOT NULL DEFAULT '',
				failure_message TEXT NOT NULL DEFAULT '',
				created_at_ms INTEGER NOT NULL,
				finalized_at_ms INTEGER,
				UNIQUE (content_id, ordinal),
				CHECK (extraction_state IN ('pending','succeeded','failed')),
				CHECK (ordinal >= 1)
			)`),
			stmt(`CREATE INDEX content_versions_content ON content_versions(content_id, ordinal DESC)`),
			stmt(`CREATE TABLE content_version_aliases (
				version_id TEXT NOT NULL REFERENCES content_versions(version_id) ON DELETE CASCADE,
				alias TEXT NOT NULL,
				PRIMARY KEY (version_id, alias)
			)`),
			stmt(`CREATE INDEX content_version_aliases_alias ON content_version_aliases(alias, version_id)`),
			stmt(`CREATE TABLE text_blocks (
				block_id TEXT PRIMARY KEY,
				version_id TEXT NOT NULL REFERENCES content_versions(version_id) ON DELETE CASCADE,
				content_id TEXT NOT NULL REFERENCES content_items(content_id) ON DELETE CASCADE,
				block_index INTEGER NOT NULL,
				start_char INTEGER NOT NULL,
				end_char INTEGER NOT NULL,
				page INTEGER,
				anchor TEXT NOT NULL,
				UNIQUE (version_id, block_index),
				CHECK (block_index >= 0),
				CHECK (start_char >= 0 AND end_char > start_char),
				CHECK (page IS NULL OR page > 0)
			)`),
			stmt(`CREATE INDEX text_blocks_content ON text_blocks(content_id, version_id)`),
			stmt(`CREATE VIRTUAL TABLE search_chunks USING fts5(
				text,
				block_id UNINDEXED,
				version_id UNINDEXED,
				content_id UNINDEXED,
				ordinal UNINDEXED,
				tokenize='porter unicode61'
			)`),
			stmt(`CREATE TABLE reading_events (
				event_id TEXT PRIMARY KEY,
				content_id TEXT NOT NULL REFERENCES content_items(content_id) ON DELETE CASCADE,
				kind TEXT NOT NULL,
				at_ms INTEGER NOT NULL,
				state TEXT NOT NULL,
				completion_kind TEXT NOT NULL DEFAULT '',
				progress_bps INTEGER NOT NULL,
				archived INTEGER NOT NULL,
				shortlisted INTEGER NOT NULL,
				CHECK (kind IN ('open','progress','finish','reopen','archive','shortlist','plan','triage')),
				CHECK (state IN ('unread','reading','finished'))
			)`),
			stmt(`CREATE INDEX reading_events_content ON reading_events(content_id, at_ms DESC, event_id DESC)`),
			stmt(`CREATE INDEX reading_events_finish ON reading_events(kind, at_ms DESC, event_id DESC)`),
			stmt(`CREATE TABLE today_overrides (
				content_id TEXT PRIMARY KEY REFERENCES content_items(content_id) ON DELETE CASCADE,
				position INTEGER NOT NULL,
				hidden_at_ms INTEGER,
				updated_at_ms INTEGER NOT NULL
			)`),
			stmt(`CREATE INDEX today_overrides_position ON today_overrides(position, content_id)`),
			stmt(`CREATE TABLE agent_tasks (
				task_id TEXT PRIMARY KEY,
				kind TEXT NOT NULL,
				state TEXT NOT NULL,
				agent_id TEXT NOT NULL,
				provider TEXT NOT NULL,
				model TEXT NOT NULL,
				language TEXT NOT NULL,
				idempotency_key TEXT NOT NULL,
				content_id TEXT NOT NULL DEFAULT '',
				parent_task_id TEXT NOT NULL DEFAULT '',
				result_resource_id TEXT NOT NULL DEFAULT '',
				attempts INTEGER NOT NULL,
				error_code TEXT NOT NULL DEFAULT '',
				error_message TEXT NOT NULL DEFAULT '',
				created_at_ms INTEGER NOT NULL,
				updated_at_ms INTEGER NOT NULL,
				CHECK (kind IN ('summarize','chat','discover_relations')),
				CHECK (state IN ('queued','running','succeeded','failed','cancelled'))
			)`),
			stmt(`CREATE UNIQUE INDEX agent_tasks_active_key ON agent_tasks(idempotency_key) WHERE state IN ('queued','running')`),
			stmt(`CREATE INDEX agent_tasks_key_created ON agent_tasks(idempotency_key, created_at_ms DESC, task_id DESC)`),
			stmt(`CREATE TABLE reading_recommendations (
				recommendation_id TEXT PRIMARY KEY,
				content_id TEXT NOT NULL REFERENCES content_items(content_id) ON DELETE CASCADE,
				task_id TEXT NOT NULL REFERENCES agent_tasks(task_id),
				reason TEXT NOT NULL,
				status TEXT NOT NULL,
				created_at_ms INTEGER NOT NULL,
				dismissed_at_ms INTEGER,
				UNIQUE (task_id, content_id),
				CHECK (status IN ('suggested','dismissed'))
			)`),
			stmt(`CREATE INDEX reading_recommendations_status ON reading_recommendations(status, created_at_ms DESC, recommendation_id DESC)`),
			stmt(`CREATE TABLE relations (
				relation_id TEXT PRIMARY KEY,
				from_resource_id TEXT NOT NULL REFERENCES resources(resource_id) ON DELETE CASCADE,
				to_resource_id TEXT NOT NULL REFERENCES resources(resource_id) ON DELETE CASCADE,
				relation_type TEXT NOT NULL,
				from_version_id TEXT NOT NULL DEFAULT '',
				to_version_id TEXT NOT NULL DEFAULT '',
				rationale TEXT NOT NULL,
				evidence TEXT NOT NULL,
				origin TEXT NOT NULL,
				status TEXT NOT NULL,
				task_id TEXT NOT NULL DEFAULT '',
				created_at_ms INTEGER NOT NULL,
				updated_at_ms INTEGER NOT NULL,
				UNIQUE (from_resource_id, to_resource_id, relation_type, from_version_id, to_version_id),
				CHECK (relation_type IN ('related','extends','contradicts')),
				CHECK (status IN ('suggested','pinned','dismissed'))
			)`),
			stmt(`CREATE INDEX relations_from_status ON relations(from_resource_id, status, updated_at_ms DESC)`),
			stmt(`CREATE INDEX relations_to_status ON relations(to_resource_id, status, updated_at_ms DESC)`),
			stmt(`CREATE TABLE relation_dismissals (
				from_resource_id TEXT NOT NULL,
				to_resource_id TEXT NOT NULL,
				relation_type TEXT NOT NULL,
				from_version_id TEXT NOT NULL DEFAULT '',
				to_version_id TEXT NOT NULL DEFAULT '',
				dismissed_at_ms INTEGER NOT NULL,
				PRIMARY KEY (from_resource_id, to_resource_id, relation_type, from_version_id, to_version_id)
			)`),
			stmt(`CREATE TABLE tags (
				tag_id TEXT PRIMARY KEY,
				canonical_name TEXT NOT NULL,
				origin TEXT NOT NULL,
				created_at_ms INTEGER NOT NULL,
				merged_into_tag_id TEXT REFERENCES tags(tag_id),
				merged_at_ms INTEGER,
				CHECK ((merged_into_tag_id IS NULL) = (merged_at_ms IS NULL))
			)`),
			stmt(`CREATE UNIQUE INDEX tags_active_name ON tags(canonical_name) WHERE merged_into_tag_id IS NULL`),
			stmt(`CREATE TABLE tag_aliases (
				name TEXT PRIMARY KEY,
				tag_id TEXT NOT NULL REFERENCES tags(tag_id) ON DELETE CASCADE,
				origin TEXT NOT NULL,
				merge_id TEXT NOT NULL DEFAULT '',
				origin_tag_id TEXT NOT NULL DEFAULT '',
				created_at_ms INTEGER NOT NULL
			)`),
			stmt(`CREATE INDEX tag_aliases_tag ON tag_aliases(tag_id)`),
			stmt(`CREATE TABLE tag_assignments (
				assignment_id TEXT PRIMARY KEY,
				tag_id TEXT NOT NULL REFERENCES tags(tag_id) ON DELETE CASCADE,
				resource_id TEXT NOT NULL REFERENCES resources(resource_id) ON DELETE CASCADE,
				origin TEXT NOT NULL,
				reason TEXT NOT NULL DEFAULT '',
				task_id TEXT NOT NULL DEFAULT '',
				merge_id TEXT NOT NULL DEFAULT '',
				merge_role TEXT NOT NULL DEFAULT '',
				created_at_ms INTEGER NOT NULL,
				UNIQUE (tag_id, resource_id),
				CHECK (merge_role IN ('','moved','duplicate'))
			)`),
			stmt(`CREATE INDEX tag_assignments_resource ON tag_assignments(resource_id, tag_id)`),
			stmt(`CREATE INDEX tag_assignments_merge ON tag_assignments(merge_id, merge_role)`),
			stmt(`CREATE TABLE tag_merges (
				merge_id TEXT PRIMARY KEY,
				source_tag_id TEXT NOT NULL,
				target_tag_id TEXT NOT NULL,
				source_name TEXT NOT NULL,
				target_name TEXT NOT NULL,
				origin TEXT NOT NULL,
				moved_count INTEGER NOT NULL,
				duplicate_count INTEGER NOT NULL,
				created_at_ms INTEGER NOT NULL,
				undone_at_ms INTEGER,
				superseded_at_ms INTEGER
			)`),
			stmt(`CREATE INDEX tag_merges_pair ON tag_merges(source_tag_id, target_tag_id, created_at_ms DESC)`),
			stmt(`CREATE TABLE tag_audit (
				audit_id TEXT PRIMARY KEY,
				tag_id TEXT NOT NULL DEFAULT '',
				merge_id TEXT NOT NULL DEFAULT '',
				action TEXT NOT NULL,
				origin TEXT NOT NULL,
				before TEXT NOT NULL DEFAULT '',
				after TEXT NOT NULL DEFAULT '',
				created_at_ms INTEGER NOT NULL
			)`),
			stmt(`CREATE INDEX tag_audit_created ON tag_audit(created_at_ms DESC, audit_id DESC)`),
			stmt(`CREATE TABLE notes (
				note_id TEXT PRIMARY KEY,
				resource_id TEXT NOT NULL UNIQUE REFERENCES resources(resource_id) ON DELETE CASCADE,
				content_id TEXT NOT NULL DEFAULT '',
				title TEXT NOT NULL,
				markdown TEXT NOT NULL,
				revision INTEGER NOT NULL,
				created_at_ms INTEGER NOT NULL,
				updated_at_ms INTEGER NOT NULL,
				CHECK (revision >= 1)
			)`),
			stmt(`CREATE INDEX notes_content ON notes(content_id, updated_at_ms DESC, note_id DESC)`),
			stmt(`CREATE TABLE note_links (
				note_id TEXT NOT NULL REFERENCES notes(note_id) ON DELETE CASCADE,
				resource_id TEXT NOT NULL REFERENCES resources(resource_id) ON DELETE CASCADE,
				created_at_ms INTEGER NOT NULL,
				PRIMARY KEY (note_id, resource_id)
			)`),
			stmt(`CREATE INDEX note_links_resource ON note_links(resource_id, note_id)`),
			stmt(`CREATE TABLE note_revisions (
				note_id TEXT NOT NULL REFERENCES notes(note_id) ON DELETE CASCADE,
				revision INTEGER NOT NULL,
				parent_revision INTEGER NOT NULL,
				title TEXT NOT NULL,
				markdown TEXT NOT NULL,
				origin TEXT NOT NULL,
				task_id TEXT NOT NULL DEFAULT '',
				created_at_ms INTEGER NOT NULL,
				PRIMARY KEY (note_id, revision)
			)`),
			stmt(`CREATE TABLE summaries (
				summary_resource_id TEXT PRIMARY KEY REFERENCES resources(resource_id) ON DELETE CASCADE,
				content_id TEXT NOT NULL REFERENCES content_items(content_id) ON DELETE CASCADE,
				task_id TEXT NOT NULL REFERENCES agent_tasks(task_id),
				version INTEGER NOT NULL,
				agent_id TEXT NOT NULL,
				model_id TEXT NOT NULL,
				language TEXT NOT NULL,
				partial INTEGER NOT NULL,
				coverage TEXT NOT NULL DEFAULT '',
				created_at_ms INTEGER NOT NULL,
				UNIQUE (content_id, version),
				CHECK (version >= 1)
			)`),
			stmt(`CREATE INDEX summaries_content ON summaries(content_id, version DESC)`),
			stmt(`CREATE TABLE summary_claims (
				summary_resource_id TEXT NOT NULL REFERENCES summaries(summary_resource_id) ON DELETE CASCADE,
				ordinal INTEGER NOT NULL,
				text TEXT NOT NULL,
				PRIMARY KEY (summary_resource_id, ordinal)
			)`),
			stmt(`CREATE TABLE summary_citations (
				summary_resource_id TEXT NOT NULL,
				claim_ordinal INTEGER NOT NULL,
				ordinal INTEGER NOT NULL,
				version_id TEXT NOT NULL,
				block_id TEXT NOT NULL,
				quote TEXT NOT NULL,
				start_char INTEGER NOT NULL,
				end_char INTEGER NOT NULL,
				page INTEGER,
				PRIMARY KEY (summary_resource_id, claim_ordinal, ordinal),
				FOREIGN KEY (summary_resource_id, claim_ordinal)
					REFERENCES summary_claims(summary_resource_id, ordinal) ON DELETE CASCADE,
				CHECK (start_char >= 0 AND end_char > start_char)
			)`),
			stmt(`CREATE INDEX summary_citations_claim ON summary_citations(summary_resource_id, claim_ordinal, ordinal)`),
			stmt(`CREATE TABLE passages (
				resource_id TEXT PRIMARY KEY REFERENCES resources(resource_id) ON DELETE CASCADE,
				content_id TEXT NOT NULL REFERENCES content_items(content_id) ON DELETE CASCADE,
				version_id TEXT NOT NULL REFERENCES content_versions(version_id) ON DELETE CASCADE,
				block_id TEXT NOT NULL REFERENCES text_blocks(block_id) ON DELETE CASCADE,
				quote TEXT NOT NULL,
				start_char INTEGER NOT NULL,
				end_char INTEGER NOT NULL,
				page INTEGER,
				created_at_ms INTEGER NOT NULL,
				CHECK (start_char >= 0 AND end_char > start_char)
			)`),
			stmt(`CREATE INDEX passages_content ON passages(content_id, created_at_ms DESC)`),
			stmt(`CREATE TABLE highlights (
				resource_id TEXT PRIMARY KEY REFERENCES resources(resource_id) ON DELETE CASCADE,
				content_id TEXT NOT NULL REFERENCES content_items(content_id) ON DELETE CASCADE,
				version_id TEXT NOT NULL REFERENCES content_versions(version_id) ON DELETE CASCADE,
				block_id TEXT NOT NULL REFERENCES text_blocks(block_id) ON DELETE CASCADE,
				quote TEXT NOT NULL,
				start_char INTEGER NOT NULL,
				end_char INTEGER NOT NULL,
				page INTEGER,
				created_at_ms INTEGER NOT NULL,
				CHECK (start_char >= 0 AND end_char > start_char)
			)`),
			stmt(`CREATE INDEX highlights_content ON highlights(content_id, created_at_ms DESC)`),
		},
	},
	{
		version: 2,
		stmts: []Stmt{
			stmt(`CREATE TABLE settings (
				key TEXT PRIMARY KEY,
				value TEXT NOT NULL,
				updated_at_ms INTEGER NOT NULL
			)`),
			stmt(`CREATE TABLE saved_views (
				view_id TEXT PRIMARY KEY,
				name TEXT NOT NULL COLLATE NOCASE UNIQUE,
				content_type TEXT NOT NULL DEFAULT '',
				reading_state TEXT NOT NULL DEFAULT '',
				tag_id TEXT NOT NULL DEFAULT '',
				sort TEXT NOT NULL,
				pinned_at_ms INTEGER,
				created_at_ms INTEGER NOT NULL,
				updated_at_ms INTEGER NOT NULL,
				CHECK (sort IN ('newest','oldest'))
			)`),
			stmt(`CREATE INDEX saved_views_updated ON saved_views(updated_at_ms DESC, view_id DESC)`),
			stmt(`CREATE TABLE tag_pins (
				tag_id TEXT PRIMARY KEY REFERENCES tags(tag_id) ON DELETE CASCADE,
				pinned_at_ms INTEGER NOT NULL
			)`),
		},
	},
	{
		version: 3,
		stmts: []Stmt{
			stmt(`ALTER TABLE agent_tasks ADD COLUMN started_at_ms INTEGER`),
			stmt(`ALTER TABLE agent_tasks ADD COLUMN first_result_ms INTEGER NOT NULL DEFAULT 0`),
			stmt(`ALTER TABLE agent_tasks ADD COLUMN runtime_provider TEXT NOT NULL DEFAULT ''`),
			stmt(`ALTER TABLE agent_tasks ADD COLUMN runtime_model TEXT NOT NULL DEFAULT ''`),
			stmt(`ALTER TABLE agent_tasks ADD COLUMN runtime_response_model TEXT NOT NULL DEFAULT ''`),
			stmt(`CREATE TABLE agent_task_inputs (
				task_id TEXT PRIMARY KEY REFERENCES agent_tasks(task_id) ON DELETE CASCADE,
				question TEXT NOT NULL DEFAULT '',
				selection_block_id TEXT NOT NULL DEFAULT '',
				selection_quote TEXT NOT NULL DEFAULT '',
				selection_start INTEGER NOT NULL DEFAULT 0,
				selection_end INTEGER NOT NULL DEFAULT 0,
				CHECK (selection_start >= 0 AND selection_end >= 0),
				CHECK (selection_block_id <> '' OR selection_quote = '')
			)`),
			stmt(`CREATE TABLE chat_messages (
				message_id TEXT PRIMARY KEY,
				content_id TEXT NOT NULL REFERENCES content_items(content_id) ON DELETE CASCADE,
				task_id TEXT NOT NULL REFERENCES agent_tasks(task_id),
				role TEXT NOT NULL,
				text TEXT NOT NULL,
				agent_id TEXT NOT NULL DEFAULT '',
				model_id TEXT NOT NULL DEFAULT '',
				language TEXT NOT NULL DEFAULT '',
				created_at_ms INTEGER NOT NULL,
				CHECK (role IN ('user','assistant')),
				CHECK (role = 'user' OR (agent_id <> '' AND model_id <> '' AND language <> '')),
				CHECK (length(trim(text)) > 0)
			)`),
			stmt(`CREATE INDEX chat_messages_content ON chat_messages(content_id, created_at_ms, message_id)`),
			stmt(`CREATE TABLE chat_citations (
				message_id TEXT NOT NULL REFERENCES chat_messages(message_id) ON DELETE CASCADE,
				ordinal INTEGER NOT NULL,
				version_id TEXT NOT NULL,
				block_id TEXT NOT NULL,
				quote TEXT NOT NULL,
				start_char INTEGER NOT NULL,
				end_char INTEGER NOT NULL,
				page INTEGER,
				PRIMARY KEY (message_id, ordinal),
				CHECK (start_char >= 0 AND end_char > start_char)
			)`),
		},
	},
	{
		version: 4,
		stmts: []Stmt{
			stmt(`CREATE TABLE relation_citations (
				relation_id TEXT NOT NULL REFERENCES relations(relation_id) ON DELETE CASCADE,
				side TEXT NOT NULL,
				ordinal INTEGER NOT NULL,
				version_id TEXT NOT NULL,
				block_id TEXT NOT NULL,
				quote TEXT NOT NULL,
				start_char INTEGER NOT NULL,
				end_char INTEGER NOT NULL,
				page INTEGER,
				PRIMARY KEY (relation_id, side, ordinal),
				CHECK (side IN ('from','to')),
				CHECK (start_char >= 0 AND end_char > start_char)
			)`),
			stmt(`CREATE INDEX relation_citations_relation ON relation_citations(relation_id, side, ordinal)`),
			stmt(`CREATE TABLE tag_delete_proposals (
				proposal_id TEXT PRIMARY KEY,
				task_id TEXT NOT NULL,
				tag_id TEXT NOT NULL,
				tag_name TEXT NOT NULL,
				reason TEXT NOT NULL DEFAULT '',
				created_at_ms INTEGER NOT NULL,
				resolved_at_ms INTEGER,
				UNIQUE (task_id, tag_id)
			)`),
			stmt(`CREATE INDEX tag_delete_proposals_open ON tag_delete_proposals(resolved_at_ms, created_at_ms DESC)`),
		},
	},
	{
		// Existing blocks were flattened to plain text before this column existed.
		version: 5,
		stmts: []Stmt{
			stmt(`ALTER TABLE text_blocks ADD COLUMN kind TEXT NOT NULL DEFAULT 'paragraph' CHECK (kind IN ('paragraph','heading','quote','code','list_item'))`),
		},
	},
}

func (s *Store) migrate(ctx context.Context) error {
	if _, err := s.db.Execute(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (
		version INTEGER PRIMARY KEY,
		applied_at_ms INTEGER NOT NULL
	)`); err != nil {
		return err
	}
	rows, err := s.db.Query(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`)
	if err != nil {
		return err
	}
	if len(rows.Values) != 1 || len(rows.Values[0]) != 1 {
		return fmt.Errorf("store: cannot read schema version")
	}
	applied, ok := rows.Values[0][0].(int64)
	if !ok {
		return fmt.Errorf("store: schema version is %T", rows.Values[0][0])
	}
	if applied > schemaVersion {
		return fmt.Errorf("store: database schema %d is newer than %d", applied, schemaVersion)
	}
	for _, m := range migrations {
		if int64(m.version) <= applied {
			continue
		}
		batch := append([]Stmt{}, m.stmts...)
		batch = append(batch, Stmt{
			SQL:  `INSERT INTO schema_migrations(version, applied_at_ms) VALUES (?, ?)`,
			Args: []any{int64(m.version), toMS(time.Now().UTC())},
		})
		if _, err := s.db.Transaction(ctx, sqliteStatements(batch)); err != nil {
			return fmt.Errorf("store: migration %d: %w", m.version, err)
		}
	}
	return nil
}
