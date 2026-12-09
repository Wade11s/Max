use std::collections::{BTreeMap, BTreeSet};

use chrono::Datelike;
use rusqlite::{Connection, OptionalExtension, params};

use crate::domain::{
    CompletionEntry, ContentId, CoreError, InsightWeek, InsightsSnapshot, ItemSummary, Result,
    TimelineDay, TimelineSnapshot, TimelineWeek, TodayEntry, TodaySnapshot, now_ms,
};

use super::{Store, item_summary_row};

const DAY_MS: i64 = 86_400_000;
const WEEK_MS: i64 = 7 * DAY_MS;
const MAX_TODAY_ORDER: usize = 5000;
const TIMELINE_PAGE_SIZE: i64 = 100;
const MAX_WEEKS: i64 = 26;

#[derive(Debug, Clone)]
struct Candidate {
    item: ItemSummary,
    source: String,
}

#[derive(Debug, Clone)]
struct Slot {
    candidate: Candidate,
    hidden: bool,
}

impl Store {
    pub fn today_snapshot(&self) -> Result<TodaySnapshot> {
        let conn = self.connect()?;
        let slots = self.today_sequence(&conn)?;
        let recommendations = self.recommendations(&conn)?;
        let stale_days = self.stale_days(&conn)?;
        let mut snapshot = TodaySnapshot {
            entries: Vec::new(),
            hidden: Vec::new(),
            recommendations,
            total_minutes: 0,
            stale_days,
        };
        for slot in slots {
            let entry = TodayEntry {
                item: slot.candidate.item.clone(),
                source: slot.candidate.source,
                reason: String::new(),
                recommendation_id: None,
            };
            if slot.hidden {
                snapshot.hidden.push(entry);
            } else {
                snapshot.total_minutes += reading_minutes(slot.candidate.item.normalized_size);
                snapshot.entries.push(entry);
            }
        }
        Ok(snapshot)
    }

    pub fn move_today_item(&self, item_id: &str, delta: i64) -> Result<TodaySnapshot> {
        ContentId::parse(item_id)?;
        if delta != -1 && delta != 1 {
            return Err(CoreError::invalid("today move delta must be -1 or 1"));
        }
        let mut conn = self.connect()?;
        let mut slots = self.today_sequence(&conn)?;
        let Some(index) = slots
            .iter()
            .position(|slot| slot.candidate.item.id == item_id && !slot.hidden)
        else {
            return self.today_snapshot();
        };
        let mut target = None;
        let mut i = index as i64 + delta;
        while i >= 0 && i < slots.len() as i64 {
            if !slots[i as usize].hidden {
                target = Some(i as usize);
                break;
            }
            i += delta;
        }
        if let Some(target) = target {
            slots.swap(index, target);
            self.save_today_order(&mut conn, &slots)?;
        }
        drop(conn);
        self.today_snapshot()
    }

    pub fn hide_today_item(&self, item_id: &str) -> Result<TodaySnapshot> {
        ContentId::parse(item_id)?;
        let mut conn = self.connect()?;
        let mut slots = self.today_sequence(&conn)?;
        let Some(slot) = slots
            .iter_mut()
            .find(|slot| slot.candidate.item.id == item_id)
        else {
            return Err(CoreError::not_found(format!("today item {item_id}")));
        };
        if !slot.hidden {
            slot.hidden = true;
            self.save_today_order(&mut conn, &slots)?;
        }
        drop(conn);
        self.today_snapshot()
    }

    pub fn unhide_today_item(&self, item_id: &str) -> Result<TodaySnapshot> {
        ContentId::parse(item_id)?;
        let conn = self.connect()?;
        let changed = conn.execute(
            "UPDATE today_overrides SET hidden_at_ms = NULL, updated_at_ms = ?1 WHERE content_id = ?2",
            params![now_ms(), item_id],
        )?;
        if changed != 1 {
            return Err(CoreError::not_found(format!("today override {item_id}")));
        }
        drop(conn);
        self.today_snapshot()
    }

    fn stale_days(&self, conn: &Connection) -> Result<i64> {
        let raw = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'review.stale_days'",
                [],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        Ok(raw
            .and_then(|value| value.parse::<i64>().ok())
            .filter(|days| (1..=3650).contains(days))
            .unwrap_or(30))
    }

    fn recommendations(&self, conn: &Connection) -> Result<Vec<TodayEntry>> {
        let mut statement = conn.prepare(
            "SELECT content_id, recommendation_id, reason FROM reading_recommendations
             WHERE status = 'suggested' ORDER BY created_at_ms DESC, recommendation_id DESC LIMIT 50",
        )?;
        let rows = statement.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (item_id, recommendation_id, reason) = row?;
            let item = self.item(conn, &item_id)?;
            out.push(TodayEntry {
                item,
                source: "agent".to_owned(),
                reason,
                recommendation_id: Some(recommendation_id),
            });
        }
        Ok(out)
    }

    fn today_sequence(&self, conn: &Connection) -> Result<Vec<Slot>> {
        let candidates = self.today_candidates(conn)?;
        let mut by_id = BTreeMap::new();
        for candidate in candidates {
            by_id.insert(candidate.item.id.clone(), candidate);
        }
        let mut statement = conn.prepare(
            "SELECT content_id, hidden_at_ms FROM today_overrides ORDER BY position ASC, content_id ASC LIMIT 201",
        )?;
        let rows = statement.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Option<i64>>(1)?))
        })?;
        let mut slots = Vec::new();
        let mut placed = BTreeSet::new();
        for row in rows {
            let (item_id, hidden_at) = row?;
            if let Some(candidate) = by_id.get(&item_id) {
                placed.insert(item_id);
                slots.push(Slot {
                    candidate: candidate.clone(),
                    hidden: hidden_at.is_some(),
                });
            }
        }
        for (_, candidate) in by_id {
            if !placed.contains(&candidate.item.id) {
                slots.push(Slot {
                    candidate,
                    hidden: false,
                });
            }
        }
        Ok(slots)
    }

    fn today_candidates(&self, conn: &Connection) -> Result<Vec<Candidate>> {
        let mut out = Vec::new();
        let mut seen = BTreeSet::new();
        let mut statement = conn.prepare(
            "SELECT content_id, title, canonical_url, content_type, current_version_id, updated_at_ms,
                    reading_state, completion_kind, progress_bps, acquired_at_ms,
                    last_opened_at_ms, completed_at_ms, archived_at_ms, shortlisted_at_ms,
                    triaged_at_ms, planned_for_ms,
                    COALESCE((SELECT normalized_size FROM content_versions
                              WHERE version_id = content_items.current_version_id), 0)
             FROM content_items
             WHERE reading_state = 'reading' AND last_opened_at_ms IS NOT NULL
             ORDER BY last_opened_at_ms DESC, content_id DESC LIMIT 201",
        )?;
        let rows = statement.query_map([], item_summary_row)?;
        for row in rows {
            let item = row?;
            if seen.insert(item.id.clone()) {
                out.push(Candidate {
                    item,
                    source: "continue".to_owned(),
                });
            }
        }
        let mut statement = conn.prepare(
            "SELECT content_id, title, canonical_url, content_type, current_version_id, updated_at_ms,
                    reading_state, completion_kind, progress_bps, acquired_at_ms,
                    last_opened_at_ms, completed_at_ms, archived_at_ms, shortlisted_at_ms,
                    triaged_at_ms, planned_for_ms,
                    COALESCE((SELECT normalized_size FROM content_versions
                              WHERE version_id = content_items.current_version_id), 0)
             FROM content_items
             WHERE shortlisted_at_ms IS NOT NULL AND archived_at_ms IS NULL
             ORDER BY acquired_at_ms DESC, content_id DESC LIMIT 201",
        )?;
        let rows = statement.query_map([], item_summary_row)?;
        for row in rows {
            let item = row?;
            if seen.insert(item.id.clone()) {
                out.push(Candidate {
                    item,
                    source: "shortlist".to_owned(),
                });
            }
        }
        Ok(out)
    }

    fn save_today_order(&self, conn: &mut Connection, slots: &[Slot]) -> Result<()> {
        if slots.is_empty() || slots.len() > MAX_TODAY_ORDER {
            return Err(CoreError::invalid("today order size is outside 1..5000"));
        }
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let now = now_ms();
        for (index, slot) in slots.iter().enumerate() {
            tx.execute(
                "INSERT INTO today_overrides(content_id, position, hidden_at_ms, updated_at_ms)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(content_id) DO UPDATE SET position = excluded.position,
                 hidden_at_ms = CASE WHEN excluded.hidden_at_ms IS NULL THEN NULL
                                     ELSE COALESCE(today_overrides.hidden_at_ms, excluded.hidden_at_ms) END,
                 updated_at_ms = excluded.updated_at_ms",
                params![slot.candidate.item.id, index as i64, slot.hidden.then_some(now), now],
            )?;
        }
        let placeholders = slots.iter().map(|_| "?").collect::<Vec<_>>().join(",");
        tx.execute(
            &format!("DELETE FROM today_overrides WHERE content_id NOT IN ({placeholders})"),
            rusqlite::params_from_iter(slots.iter().map(|slot| slot.candidate.item.id.clone())),
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn timeline_snapshot(
        &self,
        mode: &str,
        weeks: i64,
        cursor: &str,
    ) -> Result<TimelineSnapshot> {
        if mode != "acquisition" && mode != "completion" {
            return Err(CoreError::invalid(
                "timeline mode must be acquisition or completion",
            ));
        }
        if weeks == 0 {
            return self.timeline_snapshot(mode, 8, cursor);
        }
        if !(1..=MAX_WEEKS).contains(&weeks) {
            return Err(CoreError::invalid("timeline weeks must be within 1..26"));
        }
        let now = now_ms();
        let week_start = week_start(now);
        let from = week_start - 7 * (weeks - 1) * DAY_MS;
        let to = week_start + WEEK_MS;
        let conn = self.connect()?;
        let mut snapshot = TimelineSnapshot {
            mode: mode.to_owned(),
            from_ms: from,
            to_ms: to,
            weeks: (0..weeks)
                .map(|index| TimelineWeek {
                    start_ms: from + index * WEEK_MS,
                    saved: 0,
                    remaining: 0,
                    days: Vec::new(),
                })
                .collect(),
            history: Vec::new(),
            next_cursor: None,
        };
        if mode == "completion" {
            self.completion_history(&conn, &mut snapshot, cursor)?;
        } else {
            self.acquisition_days(&conn, &mut snapshot)?;
        }
        Ok(snapshot)
    }

    fn acquisition_days(&self, conn: &Connection, snapshot: &mut TimelineSnapshot) -> Result<()> {
        let mut statement = conn.prepare(
            "SELECT content_id, title, canonical_url, content_type, current_version_id, updated_at_ms,
                    reading_state, completion_kind, progress_bps, acquired_at_ms,
                    last_opened_at_ms, completed_at_ms, archived_at_ms, shortlisted_at_ms,
                    triaged_at_ms, planned_for_ms,
                    COALESCE((SELECT normalized_size FROM content_versions
                              WHERE version_id = content_items.current_version_id), 0)
             FROM content_items WHERE acquired_at_ms >= ?1 AND acquired_at_ms < ?2
             ORDER BY acquired_at_ms ASC, content_id ASC LIMIT 5001",
        )?;
        let rows =
            statement.query_map(params![snapshot.from_ms, snapshot.to_ms], item_summary_row)?;
        let mut grouped: BTreeMap<i64, BTreeMap<i64, TimelineDay>> = BTreeMap::new();
        for row in rows {
            let item = row?;
            let day = day_start(item.acquired_at_ms);
            let week = week_start(day);
            let week_data = grouped.entry(week).or_default();
            let entry = week_data.entry(day).or_insert_with(|| TimelineDay {
                day_ms: day,
                saved: 0,
                remaining: 0,
                entries: Vec::new(),
            });
            entry.saved += 1;
            if item.reading_state != "finished" && item.archived_at_ms.is_none() {
                entry.remaining += 1;
            }
            entry.entries.push(item);
        }
        for week in &mut snapshot.weeks {
            if let Some(days) = grouped.remove(&week.start_ms) {
                for (_, day) in days {
                    week.saved += day.saved;
                    week.remaining += day.remaining;
                    week.days.push(day);
                }
            }
        }
        Ok(())
    }

    fn completion_history(
        &self,
        conn: &Connection,
        snapshot: &mut TimelineSnapshot,
        cursor: &str,
    ) -> Result<()> {
        let mut where_sql = "kind = 'finish' AND at_ms >= ?1 AND at_ms < ?2".to_owned();
        let mut args: Vec<rusqlite::types::Value> =
            vec![snapshot.from_ms.into(), snapshot.to_ms.into()];
        if !cursor.is_empty() {
            let (at, id) = cursor
                .split_once(':')
                .ok_or_else(|| CoreError::invalid("invalid timeline cursor"))?;
            let at = at
                .parse::<i64>()
                .map_err(|_| CoreError::invalid("invalid timeline cursor time"))?;
            where_sql.push_str(" AND (at_ms < ?3 OR (at_ms = ?3 AND event_id < ?4))");
            args.push(at.into());
            args.push(at.into());
            args.push(id.to_owned().into());
        }
        let sql = format!(
            "SELECT content_id, completion_kind, at_ms, event_id FROM reading_events
             WHERE {where_sql} ORDER BY at_ms DESC, event_id DESC LIMIT 101"
        );
        let mut statement = conn.prepare(&sql)?;
        let rows = statement.query_map(rusqlite::params_from_iter(args), |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, String>(3)?,
            ))
        })?;
        let mut count = 0;
        for row in rows {
            let (item_id, completion, at_ms, event_id) = row?;
            if count == TIMELINE_PAGE_SIZE {
                snapshot.next_cursor = Some(format!("{at_ms}:{event_id}"));
                break;
            }
            let item = self.item(conn, &item_id)?;
            snapshot.history.push(CompletionEntry {
                item,
                completion,
                at_ms,
            });
            count += 1;
        }
        Ok(())
    }

    pub fn insights_snapshot(&self) -> Result<InsightsSnapshot> {
        let conn = self.connect()?;
        let now = now_ms();
        let from = week_start(now) - 11 * WEEK_MS;
        let mut weeks: Vec<InsightWeek> = (0..12)
            .map(|index| InsightWeek {
                start_ms: from + index * WEEK_MS,
                saved: 0,
                read: 0,
                skimmed: 0,
            })
            .collect();
        let mut statement = conn.prepare(
            "SELECT (acquired_at_ms - ?1) / ?2, COUNT(*) FROM content_items
             WHERE acquired_at_ms >= ?1 AND acquired_at_ms < ?3 GROUP BY 1",
        )?;
        let rows = statement.query_map(params![from, WEEK_MS, from + 12 * WEEK_MS], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?))
        })?;
        for row in rows {
            let (index, count) = row?;
            if index >= 0 && index < 12 {
                weeks[index as usize].saved = count;
            }
        }
        let mut statement = conn.prepare(
            "SELECT (at_ms - ?1) / ?2, completion_kind, COUNT(*) FROM reading_events
             WHERE kind = 'finish' AND at_ms >= ?1 AND at_ms < ?3 GROUP BY 1, 2",
        )?;
        let rows = statement.query_map(params![from, WEEK_MS, from + 12 * WEEK_MS], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })?;
        for row in rows {
            let (index, kind, count) = row?;
            if index < 0 || index >= 12 {
                continue;
            }
            match kind.as_str() {
                "read" => weeks[index as usize].read = count,
                "skimmed" => weeks[index as usize].skimmed = count,
                _ => {}
            }
        }
        let thresholds = [DAY_MS, 7 * DAY_MS, 30 * DAY_MS, 90 * DAY_MS];
        let mut ages = vec![0; 5];
        let mut statement = conn.prepare(
            "SELECT ?1 - acquired_at_ms FROM content_items
             WHERE reading_state <> 'finished' AND archived_at_ms IS NULL",
        )?;
        let rows = statement.query_map(params![now], |row| row.get::<_, i64>(0))?;
        for age in rows {
            let age = age?;
            let bucket = thresholds
                .iter()
                .position(|threshold| age < *threshold)
                .unwrap_or(4);
            ages[bucket] += 1;
        }
        Ok(InsightsSnapshot {
            now_ms: now,
            weeks,
            ages,
        })
    }
}

fn reading_minutes(normalized_size: i64) -> i64 {
    if normalized_size <= 0 {
        return 1;
    }
    ((normalized_size + 1199) / 1200).max(1)
}

fn day_start(ms: i64) -> i64 {
    let Some(time) = chrono::DateTime::from_timestamp_millis(ms) else {
        return 0;
    };
    time.date_naive()
        .and_hms_opt(0, 0, 0)
        .expect("midnight")
        .and_utc()
        .timestamp_millis()
}

fn week_start(ms: i64) -> i64 {
    let day = day_start(ms);
    let Some(time) = chrono::DateTime::from_timestamp_millis(day) else {
        return 0;
    };
    let days = i64::from(time.weekday().num_days_from_monday());
    day - days * DAY_MS
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn week_starts_on_monday_and_day_is_utc() {
        let tuesday = chrono::DateTime::from_timestamp(1_700_000_000, 0)
            .unwrap()
            .timestamp_millis();
        assert_eq!(week_start(tuesday), day_start(tuesday) - DAY_MS);
        let wednesday = tuesday + DAY_MS;
        assert_eq!(week_start(wednesday), day_start(wednesday) - 2 * DAY_MS);
        assert_eq!(reading_minutes(0), 1);
        assert_eq!(reading_minutes(1200), 1);
        assert_eq!(reading_minutes(1201), 2);
    }

    fn make_item(store: &Store, suffix: &str) -> ItemSummary {
        let paragraphs = vec![crate::domain::Paragraph {
            text: format!(
                "Generated article {suffix} with enough original text to make the document useful for projection and reading tests without relying on external fixtures."
            ),
            page: None,
            kind: crate::domain::BlockKind::Paragraph,
        }];
        let document = crate::domain::Document {
            source_kind: crate::domain::SourceKind::Html,
            content_type: "blog".to_owned(),
            title: format!("Projection {suffix}"),
            author: String::new(),
            source: "fixture".to_owned(),
            parser: "fixture".to_owned(),
            sanitizer: "fixture".to_owned(),
            retrieval: "{}".to_owned(),
            text: paragraphs[0].text.clone(),
            paragraphs,
        };
        let canonical = crate::ingest::Canonical {
            url: format!("https://example.com/{suffix}"),
            fetch_url: format!("https://example.com/{suffix}"),
            aliases: vec![format!("https://example.com/{suffix}")],
            content_type: "blog".to_owned(),
            source: "fixture".to_owned(),
        };
        store
            .store_document(&canonical, suffix.as_bytes(), &document, false)
            .unwrap()
            .item
    }

    fn command(
        item_id: String,
        action: crate::domain::ReadingAction,
    ) -> crate::domain::ReadingCommandInput {
        crate::domain::ReadingCommandInput {
            item_id,
            action,
            progress_bps: None,
            completion_kind: None,
            planned_for_ms: None,
            archived: None,
            shortlisted: None,
        }
    }

    #[test]
    fn today_timeline_and_insights_share_reading_facts() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path()).unwrap();
        store.open().unwrap();
        let first = make_item(&store, "first");
        let second = make_item(&store, "second");
        for item in [&first, &second] {
            store
                .reading_command(&command(
                    item.id.clone(),
                    crate::domain::ReadingAction::Open,
                ))
                .unwrap();
            store
                .reading_command(&command(
                    item.id.clone(),
                    crate::domain::ReadingAction::Shortlist,
                ))
                .unwrap();
        }
        let moved = store.move_today_item(&second.id, -1).unwrap();
        assert_eq!(moved.entries[0].item.id, second.id);
        assert_eq!(moved.entries.len(), 2);
        assert!(moved.total_minutes > 0);
        let hidden = store.hide_today_item(&first.id).unwrap();
        assert_eq!(hidden.entries.len(), 1);
        assert_eq!(hidden.hidden.len(), 1);
        let restored = store.unhide_today_item(&first.id).unwrap();
        assert_eq!(restored.entries.len(), 2);
        assert_eq!(restored.entries[0].item.id, second.id);

        let mut finish = command(first.id.clone(), crate::domain::ReadingAction::Finish);
        finish.completion_kind = Some("skimmed".to_owned());
        store.reading_command(&finish).unwrap();
        store
            .reading_command(&command(
                first.id.clone(),
                crate::domain::ReadingAction::Reopen,
            ))
            .unwrap();
        store.reading_command(&finish).unwrap();

        let acquisition = store.timeline_snapshot("acquisition", 8, "").unwrap();
        let current = acquisition.weeks.last().unwrap();
        assert_eq!(current.saved, 2);
        assert_eq!(current.remaining, 1);
        assert_eq!(
            current
                .days
                .iter()
                .map(|day| day.entries.len())
                .sum::<usize>(),
            2
        );
        let completion = store.timeline_snapshot("completion", 8, "").unwrap();
        assert_eq!(completion.history.len(), 2);
        assert!(
            completion
                .history
                .iter()
                .all(|entry| entry.item.id == first.id)
        );
        assert!(completion.next_cursor.is_none());

        let insights = store.insights_snapshot().unwrap();
        assert_eq!(insights.weeks.len(), 12);
        assert_eq!(insights.ages.len(), 5);
        let week = insights.weeks.last().unwrap();
        assert_eq!(week.saved, 2);
        assert_eq!(week.read, 0);
        assert_eq!(week.skimmed, 2);
    }
}
