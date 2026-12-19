INSERT INTO subtask_events (subtask_id, kind, at_ms, actor)
SELECT s.id, 'started', CAST(round((julianday(s.start_at, '-9 hours') - 2440587.5) * 86400000) AS INTEGER), NULLIF(trim(substr(replace(COALESCE(s.people, ''), '・', '、') || '、', 1, instr(replace(COALESCE(s.people, ''), '・', '、') || '、', '、') - 1)), '')
FROM subtasks s
WHERE s.done = 1 AND s.start_at IS NOT NULL
  AND CAST(round((julianday(s.start_at, '-9 hours') - 2440587.5) * 86400000) AS INTEGER) IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM subtask_events e WHERE e.subtask_id = s.id AND e.kind = 'started');
--> statement-breakpoint
INSERT INTO subtask_events (subtask_id, kind, at_ms, actor)
SELECT s.id, 'done', s.updated_at, NULLIF(trim(substr(replace(COALESCE(s.people, ''), '・', '、') || '、', 1, instr(replace(COALESCE(s.people, ''), '・', '、') || '、', '、') - 1)), '')
FROM subtasks s
WHERE s.done = 1
  AND NOT EXISTS (SELECT 1 FROM subtask_events e WHERE e.subtask_id = s.id AND e.kind = 'done');
