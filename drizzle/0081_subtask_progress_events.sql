ALTER TABLE subtasks ADD COLUMN last_signal_at integer;
--> statement-breakpoint
ALTER TABLE subtasks ADD COLUMN stage text NOT NULL DEFAULT 'todo';
--> statement-breakpoint
ALTER TABLE subtasks ADD COLUMN suspend_reason text;
--> statement-breakpoint
ALTER TABLE subtasks ADD COLUMN est_source text;
--> statement-breakpoint
DROP TRIGGER subtasks_write_token_bump;
--> statement-breakpoint
CREATE TRIGGER `subtasks_write_token_bump` AFTER UPDATE OF
  item_id, title, done, sort_order, created_at, updated_at,
  people, start_at, end_at, est_start_at, est_end_at, route,
  attempts, first_pass, priority, action_id, content_updated_at, failure_cause,
  recovery_method, failure_outcome, recovery_detail, progress_pct, est_minutes, progress_done_count,
  progress_total_count, is_returned, write_token, paused_at, active_since, worked_seconds,
  progress_anchor_at, work_type, initial_route, alt_routes, difficulty, waiting_role,
  is_homework, homework_ready_at, suspend_reason
ON `subtasks` WHEN NEW.`write_token` IS OLD.`write_token` BEGIN UPDATE `subtasks` SET `write_token` = substr(lower(hex(randomblob(4))), 1, 8) || '-' || substr(lower(hex(randomblob(2))), 1, 4) || '-4' || substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr(lower(hex(randomblob(6))), 1, 12) WHERE `id` = NEW.`id`; END;
--> statement-breakpoint
CREATE TABLE subtask_steps (
  id integer PRIMARY KEY AUTOINCREMENT,
  subtask_id integer NOT NULL REFERENCES subtasks(id) ON DELETE CASCADE,
  ord integer NOT NULL CHECK (ord BETWEEN 1 AND 12),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 40),
  done_at integer,
  added_after_start integer NOT NULL DEFAULT 0 CHECK (added_after_start IN (0, 1)),
  created_at integer NOT NULL,
  UNIQUE (subtask_id, ord)
);
--> statement-breakpoint
CREATE TABLE subtask_events (
  id integer PRIMARY KEY AUTOINCREMENT,
  subtask_id integer NOT NULL REFERENCES subtasks(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN (
    'started', 'step_planned', 'step_done', 'artifact', 'report', 'waiting_created',
    'waiting_resolved', 'returned', 'suspended', 'resumed', 'done', 'skipped'
  )),
  at_ms integer NOT NULL,
  actor text,
  detail text
);
--> statement-breakpoint
CREATE INDEX subtask_events_subtask_time ON subtask_events (subtask_id, at_ms, id);
--> statement-breakpoint
CREATE INDEX subtask_events_time ON subtask_events (at_ms);
--> statement-breakpoint
CREATE UNIQUE INDEX subtask_events_first_start ON subtask_events (subtask_id) WHERE kind = 'started';
--> statement-breakpoint
CREATE VIEW subtask_progress_state AS
SELECT id, item_id, people, done, paused_at, CAST(round((julianday(start_at, '-9 hours') - 2440587.5) * 86400000) AS INTEGER) AS start_ms,
  CASE
    WHEN done = 1 THEN 'done'
    WHEN COALESCE(CAST(round((julianday(start_at, '-9 hours') - 2440587.5) * 86400000) AS INTEGER), CAST(round((julianday('now') - 2440587.5) * 86400000) AS INTEGER) + 1) > CAST(round((julianday('now') - 2440587.5) * 86400000) AS INTEGER) THEN 'todo'
    WHEN is_returned = 1 THEN 'working'
    WHEN EXISTS (SELECT 1 FROM waiting_requests w WHERE w.item_id = s.item_id AND w.state = 'open') THEN 'review'
    WHEN EXISTS (SELECT 1 FROM subtask_events e WHERE e.subtask_id = s.id AND e.kind IN ('artifact', 'report')) THEN 'artifact'
    ELSE 'working'
  END AS stage
FROM subtasks s;
--> statement-breakpoint
INSERT INTO subtask_events (subtask_id, kind, at_ms)
SELECT id, 'started', CAST(round((julianday(start_at, '-9 hours') - 2440587.5) * 86400000) AS INTEGER) FROM subtasks WHERE done = 0 AND CAST(round((julianday(start_at, '-9 hours') - 2440587.5) * 86400000) AS INTEGER) <= CAST(round((julianday('now') - 2440587.5) * 86400000) AS INTEGER);
--> statement-breakpoint
UPDATE subtasks SET
  stage = (SELECT stage FROM subtask_progress_state WHERE id = subtasks.id),
  last_signal_at = CASE WHEN done = 0 AND CAST(round((julianday(start_at, '-9 hours') - 2440587.5) * 86400000) AS INTEGER) <= CAST(round((julianday('now') - 2440587.5) * 86400000) AS INTEGER)
    THEN max(COALESCE(content_updated_at, 0), updated_at, CAST(round((julianday(start_at, '-9 hours') - 2440587.5) * 86400000) AS INTEGER)) END,
  est_source = CASE WHEN est_minutes IS NOT NULL THEN 'manual' END;
--> statement-breakpoint
CREATE TRIGGER progress_subtask_insert
AFTER INSERT ON subtasks
BEGIN
  INSERT INTO subtask_events (subtask_id, kind, at_ms, actor, detail)
  SELECT NEW.id, 'started', CAST(round((julianday(NEW.start_at, '-9 hours') - 2440587.5) * 86400000) AS INTEGER), NULLIF(trim(substr(replace(COALESCE(NEW.people, ''), '・', '、') || '、', 1, instr(replace(COALESCE(NEW.people, ''), '・', '、') || '、', '、') - 1)), ''), NULL
  WHERE CAST(round((julianday(NEW.start_at, '-9 hours') - 2440587.5) * 86400000) AS INTEGER) <= CAST(round((julianday('now') - 2440587.5) * 86400000) AS INTEGER) AND NOT EXISTS (SELECT 1 FROM subtask_events WHERE subtask_id = NEW.id AND kind = 'started');
  INSERT INTO subtask_events (subtask_id, kind, at_ms, actor, detail)
  SELECT NEW.id, 'done', NEW.updated_at, NULLIF(trim(substr(replace(COALESCE(NEW.people, ''), '・', '、') || '、', 1, instr(replace(COALESCE(NEW.people, ''), '・', '、') || '、', '、') - 1)), ''), NULL
  WHERE NEW.done = 1;
  UPDATE subtasks SET last_signal_at = max(COALESCE(last_signal_at, 0), NEW.content_updated_at)
  WHERE id = NEW.id AND NEW.content_updated_at IS NOT NULL;
  UPDATE subtasks SET est_source = 'manual'
  WHERE id = NEW.id AND NEW.est_minutes IS NOT NULL AND NEW.est_source IS NULL;
  UPDATE subtasks SET stage = (SELECT stage FROM subtask_progress_state WHERE id = subtasks.id) WHERE id = NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER progress_subtask_update
AFTER UPDATE OF start_at, done, paused_at, is_returned, content_updated_at, est_minutes ON subtasks
BEGIN
  INSERT INTO subtask_events (subtask_id, kind, at_ms, actor, detail)
  SELECT NEW.id, 'started', CAST(round((julianday(NEW.start_at, '-9 hours') - 2440587.5) * 86400000) AS INTEGER), NULLIF(trim(substr(replace(COALESCE(NEW.people, ''), '・', '、') || '、', 1, instr(replace(COALESCE(NEW.people, ''), '・', '、') || '、', '、') - 1)), ''), NULL
  WHERE CAST(round((julianday(NEW.start_at, '-9 hours') - 2440587.5) * 86400000) AS INTEGER) <= CAST(round((julianday('now') - 2440587.5) * 86400000) AS INTEGER) AND NOT EXISTS (SELECT 1 FROM subtask_events WHERE subtask_id = NEW.id AND kind = 'started');
  INSERT INTO subtask_events (subtask_id, kind, at_ms, actor, detail)
  SELECT NEW.id, 'done', NEW.updated_at, NULLIF(trim(substr(replace(COALESCE(NEW.people, ''), '・', '、') || '、', 1, instr(replace(COALESCE(NEW.people, ''), '・', '、') || '、', '、') - 1)), ''), NULL
  WHERE NEW.done = 1 AND OLD.done <> 1;
  INSERT INTO subtask_events (subtask_id, kind, at_ms, actor, detail)
  SELECT NEW.id, 'returned', NEW.updated_at, NULLIF(trim(substr(replace(COALESCE(NEW.people, ''), '・', '、') || '、', 1, instr(replace(COALESCE(NEW.people, ''), '・', '、') || '、', '、') - 1)), ''), NULL
  WHERE NEW.is_returned = 1 AND OLD.is_returned <> 1;
  INSERT INTO subtask_events (subtask_id, kind, at_ms, actor, detail)
  SELECT NEW.id, 'suspended', NEW.updated_at, NULLIF(trim(substr(replace(COALESCE(NEW.people, ''), '・', '、') || '、', 1, instr(replace(COALESCE(NEW.people, ''), '・', '、') || '、', '、') - 1)), ''), NULL
  WHERE NEW.paused_at IS NOT NULL AND OLD.paused_at IS NULL;
  INSERT INTO subtask_events (subtask_id, kind, at_ms, actor, detail)
  SELECT NEW.id, 'resumed', NEW.updated_at, NULLIF(trim(substr(replace(COALESCE(NEW.people, ''), '・', '、') || '、', 1, instr(replace(COALESCE(NEW.people, ''), '・', '、') || '、', '、') - 1)), ''), NULL
  WHERE NEW.paused_at IS NULL AND OLD.paused_at IS NOT NULL AND NEW.done = 0;
  UPDATE subtasks SET last_signal_at = max(COALESCE(last_signal_at, 0), NEW.content_updated_at)
  WHERE id = NEW.id AND NEW.content_updated_at IS NOT NULL;
  UPDATE subtasks SET est_source = CASE WHEN NEW.est_minutes IS NULL THEN NULL
    WHEN NEW.est_source IS OLD.est_source THEN 'manual' ELSE NEW.est_source END
  WHERE id = NEW.id AND NEW.est_minutes IS NOT OLD.est_minutes;
  UPDATE subtasks SET stage = (SELECT stage FROM subtask_progress_state WHERE id = subtasks.id) WHERE id = NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER progress_event_insert
AFTER INSERT ON subtask_events
BEGIN
  UPDATE subtasks SET last_signal_at = max(COALESCE(last_signal_at, 0), NEW.at_ms),
    stage = (SELECT stage FROM subtask_progress_state WHERE id = subtasks.id)
  WHERE id = NEW.subtask_id;
END;
--> statement-breakpoint
CREATE TRIGGER progress_step_insert
AFTER INSERT ON subtask_steps
BEGIN
  INSERT INTO subtask_events (subtask_id, kind, at_ms, actor, detail)
  SELECT NEW.subtask_id, 'step_planned', NEW.created_at, NULLIF(trim(substr(replace(COALESCE(s.people, ''), '・', '、') || '、', 1, instr(replace(COALESCE(s.people, ''), '・', '、') || '、', '、') - 1)), ''), CAST(NEW.ord AS TEXT)
  FROM subtasks s WHERE s.id = NEW.subtask_id;
END;
--> statement-breakpoint
CREATE TRIGGER progress_step_checked
AFTER UPDATE OF done_at ON subtask_steps
WHEN NEW.done_at IS NOT NULL AND OLD.done_at IS NULL
BEGIN
  INSERT INTO subtask_events (subtask_id, kind, at_ms, actor, detail)
  SELECT NEW.subtask_id, 'step_done', NEW.done_at, NULLIF(trim(substr(replace(COALESCE(s.people, ''), '・', '、') || '、', 1, instr(replace(COALESCE(s.people, ''), '・', '、') || '、', '、') - 1)), ''), CAST(NEW.ord AS TEXT)
  FROM subtasks s WHERE s.id = NEW.subtask_id;
END;
--> statement-breakpoint
CREATE TRIGGER progress_file_insert
AFTER INSERT ON item_files
BEGIN
  INSERT INTO subtask_events (subtask_id, kind, at_ms, actor, detail)
  SELECT id, 'artifact', NEW.created_at, NULL, NULL
  FROM (SELECT id FROM subtask_progress_state
    WHERE item_id = NEW.item_id AND done = 0 AND paused_at IS NULL AND start_ms <= NEW.created_at
    ORDER BY (instr('、' || replace(replace(COALESCE(people, ''), ' ', ''), '・', '、') || '、',
      '、' || replace(COALESCE(NULL, ''), ' ', '') || '、') > 0) DESC, start_ms DESC, id DESC LIMIT 1);
END;
--> statement-breakpoint
CREATE TRIGGER progress_report_update
AFTER UPDATE OF report ON items
WHEN NEW.report IS NOT NULL AND NEW.report <> '' AND NEW.report IS NOT OLD.report
BEGIN
  INSERT INTO subtask_events (subtask_id, kind, at_ms, actor, detail)
  SELECT id, 'report', COALESCE(NEW.report_updated_at, NEW.updated_at), NULL, NULL
  FROM (SELECT id FROM subtask_progress_state
    WHERE item_id = NEW.id AND done = 0 AND paused_at IS NULL AND start_ms <= COALESCE(NEW.report_updated_at, NEW.updated_at)
    ORDER BY (instr('、' || replace(replace(COALESCE(people, ''), ' ', ''), '・', '、') || '、',
      '、' || replace(COALESCE(NULL, ''), ' ', '') || '、') > 0) DESC, start_ms DESC, id DESC LIMIT 1);
END;
--> statement-breakpoint
CREATE TRIGGER progress_waiting_insert
AFTER INSERT ON waiting_requests
WHEN NEW.state = 'open'
BEGIN
  INSERT INTO subtask_events (subtask_id, kind, at_ms, actor, detail)
  SELECT id, 'waiting_created', NEW.created_at, NULL, NULL
  FROM (SELECT id FROM subtask_progress_state
    WHERE item_id = NEW.item_id AND done = 0 AND paused_at IS NULL AND start_ms <= NEW.created_at
    ORDER BY (instr('、' || replace(replace(COALESCE(people, ''), ' ', ''), '・', '、') || '、',
      '、' || replace(COALESCE(NULL, ''), ' ', '') || '、') > 0) DESC, start_ms DESC, id DESC LIMIT 1);
  UPDATE subtasks SET stage = (SELECT stage FROM subtask_progress_state WHERE id = subtasks.id) WHERE item_id = NEW.item_id;
END;
--> statement-breakpoint
CREATE TRIGGER progress_waiting_state
AFTER UPDATE OF state ON waiting_requests
WHEN NEW.state IS NOT OLD.state
BEGIN
  INSERT INTO subtask_events (subtask_id, kind, at_ms, actor, detail)
  SELECT id, 'waiting_resolved', COALESCE(NEW.resolved_at, CAST(round((julianday('now') - 2440587.5) * 86400000) AS INTEGER)), NULL, NULL
  FROM (SELECT id FROM subtask_progress_state
    WHERE NEW.state <> 'open' AND item_id = NEW.item_id AND done = 0 AND paused_at IS NULL AND start_ms <= COALESCE(NEW.resolved_at, CAST(round((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ORDER BY (instr('、' || replace(replace(COALESCE(people, ''), ' ', ''), '・', '、') || '、',
      '、' || replace(COALESCE(NULL, ''), ' ', '') || '、') > 0) DESC, start_ms DESC, id DESC LIMIT 1);
  UPDATE subtasks SET stage = (SELECT stage FROM subtask_progress_state WHERE id = subtasks.id) WHERE item_id = NEW.item_id;
END;
--> statement-breakpoint
CREATE TRIGGER progress_presence_insert
AFTER INSERT ON work_presence
WHEN NEW.ended_at_ms IS NULL
BEGIN
  UPDATE subtasks SET last_signal_at = max(COALESCE(last_signal_at, 0), NEW.heartbeat_at_ms)
  WHERE id = (SELECT id FROM subtask_progress_state
    WHERE item_id = NEW.item_id AND done = 0 AND paused_at IS NULL AND start_ms <= NEW.heartbeat_at_ms
    ORDER BY (instr('、' || replace(replace(COALESCE(people, ''), ' ', ''), '・', '、') || '、',
      '、' || replace(COALESCE(NEW.person_name, ''), ' ', '') || '、') > 0) DESC, start_ms DESC, id DESC LIMIT 1);
END;
--> statement-breakpoint
CREATE TRIGGER progress_presence_update
AFTER UPDATE OF heartbeat_at_ms ON work_presence
WHEN NEW.ended_at_ms IS NULL
BEGIN
  UPDATE subtasks SET last_signal_at = max(COALESCE(last_signal_at, 0), NEW.heartbeat_at_ms)
  WHERE id = (SELECT id FROM subtask_progress_state
    WHERE item_id = NEW.item_id AND done = 0 AND paused_at IS NULL AND start_ms <= NEW.heartbeat_at_ms
    ORDER BY (instr('、' || replace(replace(COALESCE(people, ''), ' ', ''), '・', '、') || '、',
      '、' || replace(COALESCE(NEW.person_name, ''), ' ', '') || '、') > 0) DESC, start_ms DESC, id DESC LIMIT 1);
END;
--> statement-breakpoint
CREATE TRIGGER progress_subtask_delete
AFTER DELETE ON subtasks
BEGIN
  DELETE FROM subtask_steps WHERE subtask_id = OLD.id;
  DELETE FROM subtask_events WHERE subtask_id = OLD.id;
END;
