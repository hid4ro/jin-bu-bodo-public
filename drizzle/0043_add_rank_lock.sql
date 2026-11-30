-- item 128（2026-11-20、Codex先生の設計）：キューの順位を固定
-- （ロック）する機能。固定は「順位番号」を対象とし、自動処理は
-- 固定順位をまたがず、隣り合う固定順位の間（区間）だけで詰める。
-- 固定の手前に空きが残れば欠番を許す。
--
-- 1. items.rank_locked を追加（固定は順位を持つ案件だけ）。
-- 2. migration 0038 の完了時トリガーを置き換え：固定していない
--    完了案件だけ順位を外し、残りの詰め直しは区間内だけにする。
--    固定中の案件が完了したら rank とロックは保持する（解除時に
--    サーバー側 setItemRankLock が順位を外す）。
-- 3. migration 0041 の waiting reconcile を置き換え：固定中の案件
--    は待避させない。待避後の詰め直しも区間内だけ。復帰は保存した
--    前後アンカーの相対順を優先し、元の区間に空きがなければ自動
--    挿入せず「順位の復帰待ち」（restore_pending=1）として待避を
--    残す（本人の明示配置で解消する）。
-- 4. waiting_queue_holds.restore_pending を追加。

ALTER TABLE items ADD COLUMN rank_locked INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE waiting_queue_holds ADD COLUMN restore_pending INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint

-- ===== 2. 完了時の詰め直し（0038 の置き換え） =====
DROP TRIGGER items_compact_ranks_on_completion;
--> statement-breakpoint
CREATE TRIGGER items_compact_ranks_on_completion
AFTER UPDATE OF status ON items
WHEN NEW.status = '完了' AND OLD.status IS NOT '完了'
BEGIN
  UPDATE items SET rank = NULL
  WHERE id = NEW.id AND rank IS NOT NULL AND rank_locked = 0;

  UPDATE items
  SET rank = q.new_rank
  FROM (
    SELECT id AS item_id,
      base + ROW_NUMBER() OVER (PARTITION BY base ORDER BY rank, id) AS new_rank
    FROM (
      SELECT id, rank,
        COALESCE((
          SELECT MAX(l.rank) FROM items l
          WHERE l.rank_locked = 1 AND l.rank IS NOT NULL AND l.rank < items.rank
        ), 0) AS base
      FROM items
      WHERE rank IS NOT NULL AND status IS NOT '完了' AND rank_locked = 0
    )
  ) AS q
  WHERE items.id = q.item_id AND items.rank <> q.new_rank;
END;
--> statement-breakpoint

-- ===== 3. waiting reconcile の置き換え（0041 の置き換え） =====
DROP TRIGGER waiting_queue_reconcile_insert;
--> statement-breakpoint
DROP TRIGGER items_waiting_queue_on_insert;
--> statement-breakpoint
DROP TRIGGER items_waiting_queue_on_status;
--> statement-breakpoint
DROP TRIGGER items_waiting_queue_on_rank;
--> statement-breakpoint
DROP TRIGGER subtasks_waiting_queue_on_insert;
--> statement-breakpoint
DROP TRIGGER subtasks_waiting_queue_on_update;
--> statement-breakpoint
DROP TRIGGER subtasks_waiting_queue_on_delete;
--> statement-breakpoint
DROP VIEW waiting_queue_positions;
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

  -- 待避の作成：固定中の案件は待避させない（順位を保持する）。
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
    AND i.rank_locked = 0
    AND COALESCE(NEW.old_rank, i.rank) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM waiting_queue_runnable_items r WHERE r.item_id = i.id)
    AND NOT EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = i.id);

  UPDATE items SET rank = NULL
  WHERE id = NEW.item_id AND status = '対応待ち' AND rank IS NOT NULL
    AND rank_locked = 0
    AND NOT EXISTS (SELECT 1 FROM waiting_queue_runnable_items r WHERE r.item_id = NEW.item_id)
    AND EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.item_id);

  -- 待避で抜けた分は、固定順位をまたがず区間内だけで詰める。
  -- changes() is the preceding rank removal. old_rank also covers a combined
  -- status change that explicitly set rank to NULL before the trigger ran.
  UPDATE items
  SET rank = q.new_rank
  FROM (
    SELECT id AS item_id,
      base + ROW_NUMBER() OVER (PARTITION BY base ORDER BY rank, id) AS new_rank
    FROM (
      SELECT id, rank,
        COALESCE((
          SELECT MAX(l.rank) FROM items l
          WHERE l.rank_locked = 1 AND l.rank IS NOT NULL AND l.rank < items.rank
        ), 0) AS base
      FROM items
      WHERE rank IS NOT NULL AND status IS NOT '完了' AND rank_locked = 0
    )
  ) AS q
  WHERE items.id = q.item_id AND items.rank <> q.new_rank
    AND (
      changes() > 0 OR (
        NEW.old_rank IS NOT NULL
        AND EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.status = '対応待ち' AND i.rank IS NULL)
        AND EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.item_id)
      )
    );

  -- 復帰の試行：保存した前後アンカーの相対順を優先する。並びの位置は
  -- アンカー間の小数キー（sort_key）で表し、順位の割り当ては区間内の
  -- 通し直し（固定は番号を保持）で一括して行う。区間に空きがなければ
  -- （次の固定順位までの枠が埋まっていれば）自動挿入せず、復帰待ち
  -- として待避を残す。
  -- まず前回の試行で残った復帰待ちを落としてから判定し直す
  -- （空きができた後の再試行で復帰できるようにするため）。
  UPDATE waiting_queue_holds
  SET restore_pending = 0
  WHERE item_id = NEW.item_id
    AND EXISTS (
      SELECT 1 FROM items i
      WHERE i.id = NEW.item_id AND i.rank IS NULL AND i.rank_locked = 0
        AND (
          (i.status IS NULL AND (NEW.old_request_id IS NULL OR waiting_queue_holds.request_id = NEW.old_request_id))
          OR (i.status = '対応待ち' AND waiting_queue_holds.request_id = i.waiting_request_id
              AND EXISTS (SELECT 1 FROM waiting_queue_runnable_items r WHERE r.item_id = i.id))
        )
    );

  -- 容量不足なら復帰待ちを立てる。
  UPDATE waiting_queue_holds
  SET restore_pending = 1,
      updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
  WHERE item_id = NEW.item_id
    AND EXISTS (
      SELECT 1 FROM items i
      WHERE i.id = NEW.item_id AND i.rank IS NULL AND i.rank_locked = 0
        AND (
          (i.status IS NULL AND (NEW.old_request_id IS NULL OR waiting_queue_holds.request_id = NEW.old_request_id))
          OR (i.status = '対応待ち' AND waiting_queue_holds.request_id = i.waiting_request_id
              AND EXISTS (SELECT 1 FROM waiting_queue_runnable_items r WHERE r.item_id = i.id))
        )
    )
    AND (
      SELECT MIN(l.rank) FROM items l
      WHERE l.rank_locked = 1 AND l.rank IS NOT NULL AND l.rank > (
        CASE
          WHEN (SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
           AND (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
          THEN ((SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了')
              + (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了')) / 2.0
          WHEN (SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
          THEN (SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') + 0.5
          WHEN (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
          THEN (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') - 0.5
          ELSE CAST(waiting_queue_holds.held_rank AS REAL)
        END
      )
    ) IS NOT NULL
    AND (
      SELECT COUNT(*) FROM items u
      WHERE u.rank IS NOT NULL AND u.status IS NOT '完了' AND u.rank_locked = 0
        AND u.rank > COALESCE((
          SELECT MAX(l.rank) FROM items l
          WHERE l.rank_locked = 1 AND l.rank IS NOT NULL AND l.rank < (
            CASE
              WHEN (SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
               AND (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
              THEN ((SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了')
                  + (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了')) / 2.0
              WHEN (SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
              THEN (SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') + 0.5
              WHEN (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
              THEN (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') - 0.5
              ELSE CAST(waiting_queue_holds.held_rank AS REAL)
            END
          )
        ), 0)
        AND u.rank < (
          SELECT MIN(l.rank) FROM items l
          WHERE l.rank_locked = 1 AND l.rank IS NOT NULL AND l.rank > (
            CASE
              WHEN (SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
               AND (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
              THEN ((SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了')
                  + (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了')) / 2.0
              WHEN (SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
              THEN (SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') + 0.5
              WHEN (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
              THEN (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') - 0.5
              ELSE CAST(waiting_queue_holds.held_rank AS REAL)
            END
          )
        )
    ) + 1 > (
      SELECT MIN(l.rank) FROM items l
      WHERE l.rank_locked = 1 AND l.rank IS NOT NULL AND l.rank > (
        CASE
          WHEN (SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
           AND (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
          THEN ((SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了')
              + (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了')) / 2.0
          WHEN (SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
          THEN (SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') + 0.5
          WHEN (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
          THEN (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') - 0.5
          ELSE CAST(waiting_queue_holds.held_rank AS REAL)
        END
      )
    ) - COALESCE((
      SELECT MAX(l.rank) FROM items l
      WHERE l.rank_locked = 1 AND l.rank IS NOT NULL AND l.rank < (
        CASE
          WHEN (SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
           AND (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
          THEN ((SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了')
              + (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了')) / 2.0
          WHEN (SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
          THEN (SELECT p.rank FROM items p WHERE p.id = waiting_queue_holds.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') + 0.5
          WHEN (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
          THEN (SELECT n.rank FROM items n WHERE n.id = waiting_queue_holds.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') - 0.5
          ELSE CAST(waiting_queue_holds.held_rank AS REAL)
        END
      )
    ), 0) - 1;

  -- 容量が足りる場合は、復帰先の順位を先に確定させる（ずらす途中の
  -- 値で位置を再計算しないため。0040/0041 と同じ方針）。
  UPDATE waiting_queue_holds
  SET restore_rank = (
    SELECT new_rank FROM (
      SELECT item_id,
        base + ROW_NUMBER() OVER (PARTITION BY base ORDER BY sort_key, item_id) AS new_rank
      FROM (
        SELECT id AS item_id, CAST(rank AS REAL) AS sort_key,
          COALESCE((
            SELECT MAX(l.rank) FROM items l
            WHERE l.rank_locked = 1 AND l.rank IS NOT NULL AND l.rank < items.rank
          ), 0) AS base
        FROM items
        WHERE rank IS NOT NULL AND status IS NOT '完了' AND rank_locked = 0
        UNION ALL
        SELECT h.item_id,
          CASE
            WHEN (SELECT p.rank FROM items p WHERE p.id = h.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
             AND (SELECT n.rank FROM items n WHERE n.id = h.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
            THEN ((SELECT p.rank FROM items p WHERE p.id = h.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了')
                + (SELECT n.rank FROM items n WHERE n.id = h.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了')) / 2.0
            WHEN (SELECT p.rank FROM items p WHERE p.id = h.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
            THEN (SELECT p.rank FROM items p WHERE p.id = h.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') + 0.5
            WHEN (SELECT n.rank FROM items n WHERE n.id = h.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
            THEN (SELECT n.rank FROM items n WHERE n.id = h.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') - 0.5
            ELSE CAST(h.held_rank AS REAL)
          END,
          COALESCE((
            SELECT MAX(l.rank) FROM items l
            WHERE l.rank_locked = 1 AND l.rank IS NOT NULL AND l.rank < (
              CASE
                WHEN (SELECT p.rank FROM items p WHERE p.id = h.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
                 AND (SELECT n.rank FROM items n WHERE n.id = h.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
                THEN ((SELECT p.rank FROM items p WHERE p.id = h.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了')
                    + (SELECT n.rank FROM items n WHERE n.id = h.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了')) / 2.0
                WHEN (SELECT p.rank FROM items p WHERE p.id = h.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
                THEN (SELECT p.rank FROM items p WHERE p.id = h.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') + 0.5
                WHEN (SELECT n.rank FROM items n WHERE n.id = h.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
                THEN (SELECT n.rank FROM items n WHERE n.id = h.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') - 0.5
                ELSE CAST(h.held_rank AS REAL)
              END
            )
          ), 0)
        FROM waiting_queue_holds h
        WHERE h.item_id = NEW.item_id
      )
    )
    WHERE item_id = NEW.item_id
  )
  WHERE item_id = NEW.item_id AND restore_pending = 0
    AND EXISTS (
      SELECT 1 FROM items i
      WHERE i.id = NEW.item_id AND i.rank IS NULL AND i.rank_locked = 0
        AND (
          (i.status IS NULL AND (NEW.old_request_id IS NULL OR waiting_queue_holds.request_id = NEW.old_request_id))
          OR (i.status = '対応待ち' AND waiting_queue_holds.request_id = i.waiting_request_id
              AND EXISTS (SELECT 1 FROM waiting_queue_runnable_items r WHERE r.item_id = i.id))
        )
    );

  -- 確定した割り当てを、区間内の全行へ反映する。
  UPDATE items
  SET rank = q.new_rank
  FROM (
    SELECT item_id,
      base + ROW_NUMBER() OVER (PARTITION BY base ORDER BY sort_key, item_id) AS new_rank
    FROM (
      SELECT id AS item_id, CAST(rank AS REAL) AS sort_key,
        COALESCE((
          SELECT MAX(l.rank) FROM items l
          WHERE l.rank_locked = 1 AND l.rank IS NOT NULL AND l.rank < items.rank
        ), 0) AS base
      FROM items
      WHERE rank IS NOT NULL AND status IS NOT '完了' AND rank_locked = 0
      UNION ALL
      SELECT h.item_id,
        CASE
          WHEN (SELECT p.rank FROM items p WHERE p.id = h.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
           AND (SELECT n.rank FROM items n WHERE n.id = h.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
          THEN ((SELECT p.rank FROM items p WHERE p.id = h.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了')
              + (SELECT n.rank FROM items n WHERE n.id = h.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了')) / 2.0
          WHEN (SELECT p.rank FROM items p WHERE p.id = h.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
          THEN (SELECT p.rank FROM items p WHERE p.id = h.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') + 0.5
          WHEN (SELECT n.rank FROM items n WHERE n.id = h.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
          THEN (SELECT n.rank FROM items n WHERE n.id = h.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') - 0.5
          ELSE CAST(h.held_rank AS REAL)
        END,
        COALESCE((
          SELECT MAX(l.rank) FROM items l
          WHERE l.rank_locked = 1 AND l.rank IS NOT NULL AND l.rank < (
            CASE
              WHEN (SELECT p.rank FROM items p WHERE p.id = h.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
               AND (SELECT n.rank FROM items n WHERE n.id = h.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
              THEN ((SELECT p.rank FROM items p WHERE p.id = h.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了')
                  + (SELECT n.rank FROM items n WHERE n.id = h.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了')) / 2.0
              WHEN (SELECT p.rank FROM items p WHERE p.id = h.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') IS NOT NULL
              THEN (SELECT p.rank FROM items p WHERE p.id = h.prev_item_id AND p.rank IS NOT NULL AND p.status IS NOT '完了') + 0.5
              WHEN (SELECT n.rank FROM items n WHERE n.id = h.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') IS NOT NULL
              THEN (SELECT n.rank FROM items n WHERE n.id = h.next_item_id AND n.rank IS NOT NULL AND n.status IS NOT '完了') - 0.5
              ELSE CAST(h.held_rank AS REAL)
            END
          )
        ), 0)
      FROM waiting_queue_holds h
      WHERE h.item_id = NEW.item_id
    )
  ) AS q
  WHERE items.id = q.item_id AND NOT (items.rank IS q.new_rank)
    AND EXISTS (
      SELECT 1 FROM waiting_queue_holds h
      WHERE h.item_id = NEW.item_id AND h.restore_rank IS NOT NULL
    );

  -- 待避の解消：復帰できた場合と、復帰待ちでないまま待ち状態を
  -- 離れた場合（完了含む）だけ消す。復帰待ち（restore_pending=1）
  -- の待避は残し、本人の明示配置で解消する。
  DELETE FROM waiting_queue_holds
  WHERE item_id = NEW.item_id
    AND (
      restore_rank IS NOT NULL
      OR EXISTS (
        SELECT 1 FROM items i
        WHERE i.id = NEW.item_id AND i.status = '完了'
      )
      OR (
        restore_pending = 0
        AND EXISTS (
          SELECT 1 FROM items i
          WHERE i.id = NEW.item_id AND i.status IS NOT '対応待ち' AND i.status IS NOT '結果待ち'
        )
      )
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
