-- 0040 is already deployed. Replace its triggers in place and keep existing holds.
DROP TRIGGER items_waiting_hold_on_enter_update;
--> statement-breakpoint
DROP TRIGGER items_waiting_hold_on_enter_insert;
--> statement-breakpoint
DROP TRIGGER subtasks_waiting_hold_on_done;
--> statement-breakpoint
DROP TRIGGER subtasks_waiting_hold_on_role;
--> statement-breakpoint
DROP TRIGGER subtasks_waiting_hold_on_insert;
--> statement-breakpoint
DROP TRIGGER items_waiting_restore_on_leave;
--> statement-breakpoint

CREATE VIEW waiting_queue_runnable_items AS
SELECT DISTINCT item_id
FROM subtasks
WHERE done = 0 AND (
  waiting_role = 'parallel' OR (waiting_role IS NULL AND paused_at IS NULL)
);
--> statement-breakpoint

CREATE VIEW waiting_queue_positions AS
SELECT id, ROW_NUMBER() OVER (ORDER BY rank, id) AS position
FROM items
WHERE rank IS NOT NULL AND status IS NOT '完了';
--> statement-breakpoint

-- Internal command view shared by the item and subtask triggers.
CREATE VIEW waiting_queue_reconcile AS
SELECT id AS item_id, rank AS old_rank, waiting_request_id AS old_request_id
FROM items WHERE 0;
--> statement-breakpoint

CREATE TRIGGER waiting_queue_reconcile_insert
INSTEAD OF INSERT ON waiting_queue_reconcile
BEGIN
  -- A new confirmation request can inherit a hold carried through 結果待ち.
  UPDATE waiting_queue_holds
  SET request_id = (SELECT waiting_request_id FROM items WHERE id = NEW.item_id)
  WHERE item_id = NEW.item_id
    AND EXISTS (
      SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.status = '対応待ち'
        AND waiting_queue_holds.request_id IS NOT i.waiting_request_id
    );

  INSERT INTO waiting_queue_holds (item_id, request_id, held_rank, prev_item_id, next_item_id, created_at, updated_at)
  SELECT i.id, i.waiting_request_id, COALESCE(NEW.old_rank, i.rank),
    (SELECT p.id FROM items p
     WHERE p.id <> i.id AND p.rank IS NOT NULL AND p.status IS NOT '完了'
       AND (p.rank, p.id) < (COALESCE(NEW.old_rank, i.rank), i.id)
     ORDER BY p.rank DESC, p.id DESC LIMIT 1),
    (SELECT n.id FROM items n
     WHERE n.id <> i.id AND n.rank IS NOT NULL AND n.status IS NOT '完了'
       AND (n.rank, n.id) > (COALESCE(NEW.old_rank, i.rank), i.id)
     ORDER BY n.rank, n.id LIMIT 1),
    CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000
  FROM items i
  WHERE i.id = NEW.item_id AND i.status = '対応待ち'
    AND COALESCE(NEW.old_rank, i.rank) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM waiting_queue_runnable_items r WHERE r.item_id = i.id)
    AND NOT EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = i.id);

  UPDATE items SET rank = NULL
  WHERE id = NEW.item_id AND status = '対応待ち' AND rank IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM waiting_queue_runnable_items r WHERE r.item_id = NEW.item_id)
    AND EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.item_id);

  -- changes() is the preceding rank removal. old_rank also covers a combined
  -- status change that explicitly set rank to NULL before the trigger ran.
  UPDATE items SET rank = q.position
  FROM waiting_queue_positions AS q
  WHERE items.id = q.id AND items.rank <> q.position
    AND (
      changes() > 0 OR (
        NEW.old_rank IS NOT NULL
        AND EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.status = '対応待ち' AND i.rank IS NULL)
        AND EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.item_id)
      )
    );

  -- Save the insertion position before changing any ranks. Anchor positions
  -- are ordinals in (rank,id) order, including when ranks have gaps or ties.
  UPDATE waiting_queue_holds
  SET restore_rank = (
    SELECT CASE
      WHEN n.position IS NOT NULL AND (p.position IS NULL OR p.position < n.position)
        THEN n.position
      WHEN p.position IS NOT NULL AND n.position IS NULL THEN p.position + 1
      ELSE MAX(1, MIN(waiting_queue_holds.held_rank, (SELECT COUNT(*) FROM waiting_queue_positions) + 1))
    END
    FROM (SELECT 1) AS anchor
    LEFT JOIN waiting_queue_positions p ON p.id = waiting_queue_holds.prev_item_id
    LEFT JOIN waiting_queue_positions n ON n.id = waiting_queue_holds.next_item_id
  )
  WHERE item_id = NEW.item_id
    AND EXISTS (
      SELECT 1 FROM items i
      WHERE i.id = NEW.item_id AND i.rank IS NULL AND (
        (i.status IS NULL AND (NEW.old_request_id IS NULL OR waiting_queue_holds.request_id = NEW.old_request_id))
        OR (i.status = '対応待ち' AND waiting_queue_holds.request_id = i.waiting_request_id
            AND EXISTS (SELECT 1 FROM waiting_queue_runnable_items r WHERE r.item_id = i.id))
      )
    );

  UPDATE items SET rank = q.position + (q.position >= h.restore_rank)
  FROM waiting_queue_positions q, waiting_queue_holds h
  WHERE h.item_id = NEW.item_id AND h.restore_rank IS NOT NULL
    AND items.id = q.id AND items.rank <> q.position + (q.position >= h.restore_rank);

  UPDATE items
  SET rank = (SELECT restore_rank FROM waiting_queue_holds WHERE item_id = NEW.item_id)
  WHERE id = NEW.item_id
    AND EXISTS (
      SELECT 1 FROM waiting_queue_holds h
      WHERE h.item_id = NEW.item_id AND h.restore_rank IS NOT NULL
    );

  DELETE FROM waiting_queue_holds
  WHERE item_id = NEW.item_id
    AND (
      restore_rank IS NOT NULL
      OR EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.status IS NOT '対応待ち' AND i.status IS NOT '結果待ち')
    );
END;
--> statement-breakpoint

CREATE TRIGGER items_waiting_queue_on_insert
AFTER INSERT ON items
WHEN NEW.status = '対応待ち' AND NEW.rank IS NOT NULL
BEGIN
  INSERT INTO waiting_queue_reconcile(item_id) VALUES (NEW.id);
END;
--> statement-breakpoint

CREATE TRIGGER items_waiting_queue_on_status
AFTER UPDATE OF status, waiting_request_id ON items
WHEN (OLD.status IN ('対応待ち', '結果待ち') OR NEW.status = '対応待ち')
  AND (OLD.status IS NOT NEW.status OR OLD.waiting_request_id IS NOT NEW.waiting_request_id)
BEGIN
  INSERT INTO waiting_queue_reconcile(item_id, old_rank, old_request_id)
  VALUES (NEW.id, OLD.rank, OLD.waiting_request_id);
END;
--> statement-breakpoint

CREATE TRIGGER items_waiting_queue_on_rank
AFTER UPDATE OF rank ON items
WHEN OLD.rank IS NULL AND NEW.rank IS NOT NULL
  AND OLD.status = '対応待ち' AND NEW.status = '対応待ち'
  AND NOT EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.id)
BEGIN
  INSERT INTO waiting_queue_reconcile(item_id) VALUES (NEW.id);
END;
--> statement-breakpoint

CREATE TRIGGER items_waiting_queue_guard_held_rank
BEFORE UPDATE OF rank ON items
WHEN NEW.rank IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.id AND h.restore_rank IS NULL
  )
BEGIN
  SELECT RAISE(ABORT, 'items: 対応待ちの順位を待避中のため直接採番できません');
END;
--> statement-breakpoint

CREATE TRIGGER subtasks_waiting_queue_on_insert
AFTER INSERT ON subtasks
WHEN EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.status = '対応待ち')
BEGIN
  INSERT INTO waiting_queue_reconcile(item_id) VALUES (NEW.item_id);
END;
--> statement-breakpoint

CREATE TRIGGER subtasks_waiting_queue_on_update
AFTER UPDATE OF done, waiting_role, paused_at ON subtasks
WHEN (OLD.done IS NOT NEW.done OR OLD.waiting_role IS NOT NEW.waiting_role OR OLD.paused_at IS NOT NEW.paused_at)
  AND EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.status = '対応待ち')
BEGIN
  INSERT INTO waiting_queue_reconcile(item_id) VALUES (NEW.item_id);
END;
--> statement-breakpoint

CREATE TRIGGER subtasks_waiting_queue_on_delete
AFTER DELETE ON subtasks
WHEN EXISTS (SELECT 1 FROM items i WHERE i.id = OLD.item_id AND i.status = '対応待ち')
BEGIN
  INSERT INTO waiting_queue_reconcile(item_id) VALUES (OLD.item_id);
END;
