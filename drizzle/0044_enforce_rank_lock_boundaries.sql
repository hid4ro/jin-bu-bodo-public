-- Repair the rank-lock implementation without changing the deployed 0043.
DROP TRIGGER items_compact_ranks_on_completion;
--> statement-breakpoint
DROP TRIGGER waiting_queue_reconcile_insert;
--> statement-breakpoint
DROP TRIGGER items_waiting_queue_guard_held_rank;
--> statement-breakpoint
DROP TRIGGER items_waiting_queue_on_rank;
--> statement-breakpoint

CREATE VIEW queue_rank_segments AS
SELECT i.id, i.rank,
  COALESCE((SELECT MAX(l.rank) FROM items l WHERE l.rank_locked = 1 AND l.rank < i.rank), 0) AS base
FROM items i
WHERE i.rank IS NOT NULL AND i.status IS NOT '完了' AND i.rank_locked = 0;
--> statement-breakpoint
CREATE VIEW queue_compacted_positions AS
SELECT id, rank, base, base + ROW_NUMBER() OVER (PARTITION BY base ORDER BY rank, id) AS new_rank
FROM queue_rank_segments;
--> statement-breakpoint

-- Pick the current interval containing the saved rank first. Only surviving
-- neighbours within that interval can affect the insertion position.
CREATE VIEW waiting_queue_restore_plan AS
WITH bounds AS (
  SELECT h.*,
    COALESCE((SELECT MAX(l.rank) FROM items l WHERE l.rank_locked = 1 AND l.rank < h.held_rank), 0) AS base,
    (SELECT MIN(l.rank) FROM items l WHERE l.rank_locked = 1 AND l.rank >= h.held_rank) AS upper_rank
  FROM waiting_queue_holds h
), neighbours AS (
  SELECT b.*, p.rank AS prev_rank, p.id AS prev_id, n.rank AS next_rank, n.id AS next_id
  FROM bounds b
  LEFT JOIN queue_rank_segments p ON p.id = b.prev_item_id AND p.base = b.base
  LEFT JOIN queue_rank_segments n ON n.id = b.next_item_id AND n.base = b.base
)
SELECT h.item_id, h.base,
  CASE WHEN h.upper_rank = h.held_rank OR
    (h.upper_rank IS NOT NULL AND 1 + (
      SELECT COUNT(*) FROM queue_rank_segments q WHERE q.base = h.base
    ) >= h.upper_rank - h.base)
  THEN NULL ELSE h.base + 1 + (
    SELECT COUNT(*) FROM queue_rank_segments q
    WHERE q.base = h.base AND CASE
      WHEN h.next_id IS NOT NULL AND (h.prev_id IS NULL OR (h.prev_rank,h.prev_id) < (h.next_rank,h.next_id))
        THEN (q.rank,q.id) < (h.next_rank,h.next_id)
      WHEN h.prev_id IS NOT NULL AND h.next_id IS NULL
        THEN (q.rank,q.id) <= (h.prev_rank,h.prev_id)
      ELSE (q.rank,q.id) < (h.held_rank,h.item_id)
    END
  ) END AS new_rank
FROM neighbours h;
--> statement-breakpoint

CREATE TRIGGER items_compact_ranks_on_completion
AFTER UPDATE OF status ON items
WHEN NEW.status = '完了' AND OLD.status IS NOT '完了'
BEGIN
  DELETE FROM waiting_queue_holds WHERE item_id = NEW.id;
  UPDATE items SET rank = NULL
    WHERE id = NEW.id AND rank IS NOT NULL AND rank_locked = 0;
  UPDATE items SET rank = q.new_rank FROM queue_compacted_positions q
    WHERE OLD.rank IS NOT NULL AND NEW.rank_locked = 0
      AND q.base = COALESCE((SELECT MAX(l.rank) FROM items l WHERE l.rank_locked = 1 AND l.rank < OLD.rank), 0)
      AND items.id = q.id AND items.rank <> q.new_rank;
END;
--> statement-breakpoint

CREATE TRIGGER waiting_queue_reconcile_insert
INSTEAD OF INSERT ON waiting_queue_reconcile
BEGIN
  UPDATE waiting_queue_holds
  SET request_id = (SELECT waiting_request_id FROM items WHERE id = NEW.item_id),
      restore_pending = 0
  WHERE item_id = NEW.item_id AND EXISTS (
    SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.status = '対応待ち'
      AND waiting_queue_holds.request_id IS NOT i.waiting_request_id
  );

  INSERT INTO waiting_queue_holds (item_id, request_id, held_rank, prev_item_id, next_item_id, created_at, updated_at)
  SELECT i.id, i.waiting_request_id, COALESCE(NEW.old_rank, i.rank),
    (SELECT p.id FROM items p WHERE p.id <> i.id AND p.rank IS NOT NULL
       AND (p.status IS NOT '完了' OR p.rank_locked = 1)
       AND (p.rank,p.id) < (COALESCE(NEW.old_rank,i.rank),i.id) ORDER BY p.rank DESC,p.id DESC LIMIT 1),
    (SELECT n.id FROM items n WHERE n.id <> i.id AND n.rank IS NOT NULL
       AND (n.status IS NOT '完了' OR n.rank_locked = 1)
       AND (n.rank,n.id) > (COALESCE(NEW.old_rank,i.rank),i.id) ORDER BY n.rank,n.id LIMIT 1),
    CAST(strftime('%s','now') AS INTEGER)*1000, CAST(strftime('%s','now') AS INTEGER)*1000
  FROM items i
  WHERE i.id = NEW.item_id AND i.status = '対応待ち' AND i.rank_locked = 0
    AND COALESCE(NEW.old_rank,i.rank) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM waiting_queue_runnable_items r WHERE r.item_id = i.id)
    AND NOT EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = i.id);

  UPDATE items SET rank = NULL WHERE id = NEW.item_id AND status = '対応待ち'
    AND rank IS NOT NULL AND rank_locked = 0
    AND NOT EXISTS (SELECT 1 FROM waiting_queue_runnable_items r WHERE r.item_id = NEW.item_id)
    AND EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.item_id);

  UPDATE items SET rank = q.new_rank
  FROM queue_compacted_positions q, waiting_queue_holds h
  WHERE h.item_id = NEW.item_id AND items.id = q.id AND items.rank <> q.new_rank
    AND q.base = COALESCE((SELECT MAX(l.rank) FROM items l WHERE l.rank_locked = 1 AND l.rank < h.held_rank), 0)
    AND EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.status = '対応待ち' AND i.rank IS NULL)
    AND (changes() > 0 OR NEW.old_rank IS NOT NULL);

  UPDATE waiting_queue_holds
  SET restore_rank = p.new_rank, restore_pending = (p.new_rank IS NULL),
      updated_at = CAST(strftime('%s','now') AS INTEGER)*1000
  FROM waiting_queue_restore_plan p
  WHERE waiting_queue_holds.item_id = NEW.item_id AND p.item_id = NEW.item_id
    AND EXISTS (
      SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.rank IS NULL AND i.rank_locked = 0 AND (
        (i.status IS NULL AND (NEW.old_request_id IS NULL OR waiting_queue_holds.request_id = NEW.old_request_id))
        OR (i.status = '対応待ち' AND waiting_queue_holds.request_id = i.waiting_request_id
          AND EXISTS (SELECT 1 FROM waiting_queue_runnable_items r WHERE r.item_id = i.id))
      )
    );

  -- Read the saved destination and move only rows in its interval.
  UPDATE items SET rank = q.new_rank + (q.new_rank >= h.restore_rank)
  FROM queue_compacted_positions q, waiting_queue_holds h
  WHERE h.item_id = NEW.item_id AND h.restore_rank IS NOT NULL AND items.id = q.id
    AND q.base = COALESCE((SELECT MAX(l.rank) FROM items l WHERE l.rank_locked = 1 AND l.rank < h.restore_rank), 0)
    AND items.rank <> q.new_rank + (q.new_rank >= h.restore_rank);

  UPDATE items SET rank = (SELECT restore_rank FROM waiting_queue_holds WHERE item_id = NEW.item_id)
    WHERE id = NEW.item_id
      AND EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.item_id AND h.restore_rank IS NOT NULL);

  DELETE FROM waiting_queue_holds WHERE item_id = NEW.item_id AND (
    restore_rank IS NOT NULL
    OR EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.item_id AND (i.status = '完了'
      OR (restore_pending = 0 AND i.status IS NOT '対応待ち' AND i.status IS NOT '結果待ち')))
  );
END;
--> statement-breakpoint

CREATE TRIGGER items_waiting_queue_guard_held_rank
BEFORE UPDATE OF rank ON items
WHEN NEW.rank IS NOT NULL AND EXISTS (
  SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.id AND h.restore_rank IS NULL
    AND (h.restore_pending = 0 OR NOT (
      NEW.status IS NULL OR (NEW.status IS '対応待ち'
        AND EXISTS (SELECT 1 FROM waiting_queue_runnable_items r WHERE r.item_id = NEW.id))
    ))
)
BEGIN
  SELECT RAISE(ABORT, 'items: 対応待ちの順位を待避中のため直接採番できません。対応を進めてから配置してください');
END;
--> statement-breakpoint

-- A valid manual placement consumes the hold in the same statement.
CREATE TRIGGER items_waiting_queue_on_rank
AFTER UPDATE OF rank ON items
WHEN OLD.rank IS NULL AND NEW.rank IS NOT NULL
BEGIN
  DELETE FROM waiting_queue_holds
    WHERE item_id = NEW.id AND restore_pending = 1 AND restore_rank IS NULL;
  INSERT INTO waiting_queue_reconcile(item_id)
  SELECT NEW.id WHERE NEW.status = '対応待ち'
    AND NOT EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.id);
END;
--> statement-breakpoint

CREATE TRIGGER items_rank_lock_guard_insert
BEFORE INSERT ON items
WHEN (NEW.rank_locked NOT IN (0,1) OR (NEW.rank_locked = 1 AND (NEW.rank IS NULL OR NEW.rank < 1)))
  OR (NEW.rank IS NOT NULL
    AND (NEW.rank_locked = 1 OR EXISTS (SELECT 1 FROM items WHERE rank_locked = 1))
    AND EXISTS (SELECT 1 FROM items WHERE rank = NEW.rank))
BEGIN
  SELECT RAISE(ABORT, 'items: 固定中は順位番号が重複する登録はできません');
END;
--> statement-breakpoint

CREATE TRIGGER items_rank_lock_guard_update
BEFORE UPDATE OF rank, rank_locked ON items
WHEN NEW.rank_locked NOT IN (0,1)
  OR (NEW.rank_locked = 1 AND (NEW.rank IS NULL OR NEW.rank < 1
      OR (OLD.rank_locked = 1 AND NEW.rank IS NOT OLD.rank)))
  OR (NEW.rank_locked = 1 AND OLD.rank_locked = 0 AND EXISTS (
    SELECT rank FROM items WHERE rank IS NOT NULL GROUP BY rank HAVING COUNT(*) > 1
  ))
  OR (NEW.rank IS NOT NULL AND NEW.rank IS NOT OLD.rank AND EXISTS (
    SELECT 1 FROM items l WHERE l.id <> NEW.id AND l.rank_locked = 1 AND (
      l.rank = NEW.rank OR (OLD.rank IS NOT NULL AND l.rank > MIN(OLD.rank,NEW.rank) AND l.rank < MAX(OLD.rank,NEW.rank))
    )
  ))
BEGIN
  SELECT RAISE(ABORT, 'items: 固定中の順位を移動・重複・通過させる変更はできません');
END;
--> statement-breakpoint

CREATE TRIGGER items_rank_unlock
AFTER UPDATE OF rank_locked ON items
WHEN OLD.rank_locked = 1 AND NEW.rank_locked = 0
BEGIN
  UPDATE items SET rank = NULL WHERE id = NEW.id AND status = '完了' AND rank IS NOT NULL;
  UPDATE items SET rank = q.new_rank FROM queue_compacted_positions q
    WHERE NEW.status = '完了' AND OLD.rank IS NOT NULL
      AND q.base = COALESCE((SELECT MAX(l.rank) FROM items l WHERE l.rank_locked = 1 AND l.rank < OLD.rank), 0)
      AND items.id = q.id AND items.rank <> q.new_rank;
  INSERT INTO waiting_queue_reconcile(item_id, old_rank, old_request_id)
    SELECT NEW.id, OLD.rank, OLD.waiting_request_id WHERE NEW.status = '対応待ち';
END;
