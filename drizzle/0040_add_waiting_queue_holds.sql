-- subtask 640（2026-11-20、Codex先生の設計）：対応待ちになった案件を
-- キューから外し、対応が終わったら元の順位に戻す仕組み。
--
-- 方針：rank は「現在のキュー順位」として使い続け、外した位置は
-- 確認依頼IDに紐づく待避テーブル waiting_queue_holds に保存する。
-- 入退場と復帰はすべて DB トリガーで、ステータス遷移・サブタスク
-- 完了と同じ書き込みの中で確定させる（updateItem /
-- markWaitingDone / requestWaitingRedo のどの経路で対応待ちを
-- 出入りしても同じ規則が効く）。
--
-- 例外判定：確認への回答を待たずに進められる未完了サブタスク
-- （waiting_role が 'confirmation' でないもの。未指定も含む）が
-- 1件以上あればキューに残す。'confirmation' は「済で完了にする
-- 確認タスク」の明示指定で、タイトルや予定日時では判定しない。
--
-- 結果待ちは対象外：対応待ち→結果待ちの直接変更は「待ちの
-- 引き継ぎ」として待避を保持し、結果待ちを離れるときに復帰する。

CREATE TABLE waiting_queue_holds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL UNIQUE,
  request_id TEXT,
  held_rank INTEGER NOT NULL,
  prev_item_id INTEGER,
  next_item_id INTEGER,
  restore_rank INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX waiting_queue_holds_request_idx ON waiting_queue_holds (request_id);
--> statement-breakpoint
ALTER TABLE subtasks ADD COLUMN waiting_role TEXT;
--> statement-breakpoint
-- ===== 入場（対応待ちに入る）=====
-- 順位を持ち、進められる未完了サブタスクが無い案件だけを外す。
-- 待避には外す直前の順位と前後の案件IDを保存する。
CREATE TRIGGER items_waiting_hold_on_enter_update
AFTER UPDATE OF status ON items
WHEN NEW.status = '対応待ち'
  AND OLD.status IS NOT '対応待ち'
  AND OLD.status IS NOT '結果待ち'
  AND NEW.rank IS NOT NULL
BEGIN
  INSERT INTO waiting_queue_holds (item_id, request_id, held_rank, prev_item_id, next_item_id, restore_rank, created_at, updated_at)
  SELECT NEW.id, NEW.waiting_request_id, OLD.rank,
    (SELECT id FROM items WHERE rank IS NOT NULL AND status IS NOT '完了' AND rank < OLD.rank ORDER BY rank DESC, id DESC LIMIT 1),
    (SELECT id FROM items WHERE rank IS NOT NULL AND status IS NOT '完了' AND rank > OLD.rank ORDER BY rank ASC, id ASC LIMIT 1),
    NULL,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000
  WHERE NOT EXISTS (
      SELECT 1 FROM subtasks s
      WHERE s.item_id = NEW.id AND s.done = 0
        AND (s.waiting_role IS NULL OR s.waiting_role <> 'confirmation')
    )
    AND NOT EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.id);

  UPDATE items SET rank = NULL
  WHERE id = NEW.id
    AND EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.id);

  UPDATE items
  SET rank = q.new_rank
  FROM (
    SELECT id AS item_id, ROW_NUMBER() OVER (ORDER BY rank, id) AS new_rank
    FROM items WHERE rank IS NOT NULL AND status IS NOT '完了'
  ) AS q
  WHERE items.id = q.item_id AND items.rank <> q.new_rank
    AND EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.id);
END;
--> statement-breakpoint
-- 対応待ちとして新規作成された案件（サブタスクはまだ無い）も同じ。
CREATE TRIGGER items_waiting_hold_on_enter_insert
AFTER INSERT ON items
WHEN NEW.status = '対応待ち' AND NEW.rank IS NOT NULL
BEGIN
  INSERT INTO waiting_queue_holds (item_id, request_id, held_rank, prev_item_id, next_item_id, restore_rank, created_at, updated_at)
  SELECT NEW.id, NEW.waiting_request_id, NEW.rank,
    (SELECT id FROM items WHERE rank IS NOT NULL AND status IS NOT '完了' AND id <> NEW.id AND rank < NEW.rank ORDER BY rank DESC, id DESC LIMIT 1),
    (SELECT id FROM items WHERE rank IS NOT NULL AND status IS NOT '完了' AND id <> NEW.id AND rank > NEW.rank ORDER BY rank ASC, id ASC LIMIT 1),
    NULL,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000
  WHERE NOT EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.id);

  UPDATE items SET rank = NULL
  WHERE id = NEW.id
    AND EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.id);

  UPDATE items
  SET rank = q.new_rank
  FROM (
    SELECT id AS item_id, ROW_NUMBER() OVER (ORDER BY rank, id) AS new_rank
    FROM items WHERE rank IS NOT NULL AND status IS NOT '完了'
  ) AS q
  WHERE items.id = q.item_id AND items.rank <> q.new_rank
    AND EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.id);
END;
--> statement-breakpoint
-- ===== 対応待ちの途中で最後の実行可能タスクが無くなった場合 =====
-- サブタスクの完了・役割指定の変更・確認タスクの新規作成を契機に、
-- 対応待ちで順位を持ち、進められる未完了サブタスクが無くなった
-- 案件を、その更新と同じ書き込みの中で外す。
CREATE TRIGGER subtasks_waiting_hold_on_done
AFTER UPDATE OF done ON subtasks
WHEN NEW.done = 1 AND OLD.done = 0
BEGIN
  INSERT INTO waiting_queue_holds (item_id, request_id, held_rank, prev_item_id, next_item_id, restore_rank, created_at, updated_at)
  SELECT i.id, i.waiting_request_id, i.rank,
    (SELECT id FROM items WHERE rank IS NOT NULL AND status IS NOT '完了' AND rank < i.rank ORDER BY rank DESC, id DESC LIMIT 1),
    (SELECT id FROM items WHERE rank IS NOT NULL AND status IS NOT '完了' AND rank > i.rank ORDER BY rank ASC, id ASC LIMIT 1),
    NULL,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000
  FROM items i
  WHERE i.id = NEW.item_id AND i.status = '対応待ち' AND i.rank IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM subtasks s
      WHERE s.item_id = i.id AND s.done = 0
        AND (s.waiting_role IS NULL OR s.waiting_role <> 'confirmation')
    )
    AND NOT EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = i.id);

  UPDATE items SET rank = NULL
  WHERE id = NEW.item_id
    AND EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.item_id);

  UPDATE items
  SET rank = q.new_rank
  FROM (
    SELECT id AS item_id, ROW_NUMBER() OVER (ORDER BY rank, id) AS new_rank
    FROM items WHERE rank IS NOT NULL AND status IS NOT '完了'
  ) AS q
  WHERE items.id = q.item_id AND items.rank <> q.new_rank
    AND EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.item_id);
END;
--> statement-breakpoint
CREATE TRIGGER subtasks_waiting_hold_on_role
AFTER UPDATE OF waiting_role ON subtasks
WHEN NEW.waiting_role = 'confirmation'
BEGIN
  INSERT INTO waiting_queue_holds (item_id, request_id, held_rank, prev_item_id, next_item_id, restore_rank, created_at, updated_at)
  SELECT i.id, i.waiting_request_id, i.rank,
    (SELECT id FROM items WHERE rank IS NOT NULL AND status IS NOT '完了' AND rank < i.rank ORDER BY rank DESC, id DESC LIMIT 1),
    (SELECT id FROM items WHERE rank IS NOT NULL AND status IS NOT '完了' AND rank > i.rank ORDER BY rank ASC, id ASC LIMIT 1),
    NULL,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000
  FROM items i
  WHERE i.id = NEW.item_id AND i.status = '対応待ち' AND i.rank IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM subtasks s
      WHERE s.item_id = i.id AND s.done = 0
        AND (s.waiting_role IS NULL OR s.waiting_role <> 'confirmation')
    )
    AND NOT EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = i.id);

  UPDATE items SET rank = NULL
  WHERE id = NEW.item_id
    AND EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.item_id);

  UPDATE items
  SET rank = q.new_rank
  FROM (
    SELECT id AS item_id, ROW_NUMBER() OVER (ORDER BY rank, id) AS new_rank
    FROM items WHERE rank IS NOT NULL AND status IS NOT '完了'
  ) AS q
  WHERE items.id = q.item_id AND items.rank <> q.new_rank
    AND EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.item_id);
END;
--> statement-breakpoint
CREATE TRIGGER subtasks_waiting_hold_on_insert
AFTER INSERT ON subtasks
BEGIN
  INSERT INTO waiting_queue_holds (item_id, request_id, held_rank, prev_item_id, next_item_id, restore_rank, created_at, updated_at)
  SELECT i.id, i.waiting_request_id, i.rank,
    (SELECT id FROM items WHERE rank IS NOT NULL AND status IS NOT '完了' AND rank < i.rank ORDER BY rank DESC, id DESC LIMIT 1),
    (SELECT id FROM items WHERE rank IS NOT NULL AND status IS NOT '完了' AND rank > i.rank ORDER BY rank ASC, id ASC LIMIT 1),
    NULL,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000
  FROM items i
  WHERE i.id = NEW.item_id AND i.status = '対応待ち' AND i.rank IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM subtasks s
      WHERE s.item_id = i.id AND s.done = 0
        AND (s.waiting_role IS NULL OR s.waiting_role <> 'confirmation')
    )
    AND NOT EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = i.id);

  UPDATE items SET rank = NULL
  WHERE id = NEW.item_id
    AND EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.item_id);

  UPDATE items
  SET rank = q.new_rank
  FROM (
    SELECT id AS item_id, ROW_NUMBER() OVER (ORDER BY rank, id) AS new_rank
    FROM items WHERE rank IS NOT NULL AND status IS NOT '完了'
  ) AS q
  WHERE items.id = q.item_id AND items.rank <> q.new_rank
    AND EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = NEW.item_id);
END;
--> statement-breakpoint
-- ===== 退場（対応が終わる）と復帰 =====
-- 復帰位置は既存案件同士の相対順を優先する：
-- 1. 直後の案件が残り、直前の案件との関係も保たれていれば、その手前
-- 2. 片方だけ残れば、その隣
-- 3. 両方消えた・逆転した場合は、保存した順位を現在の件数に収めた位置
-- 位置はまず restore_rank に確定させてからずらし・挿入する（ずらす
-- 途中の値で位置を再計算しないため）。
-- 完了への遷移では待避を消すだけ（順位解除は 0038 の規則）。
-- 対応待ち→結果待ちはこのトリガーの対象外（待避を保持する）。
CREATE TRIGGER items_waiting_restore_on_leave
AFTER UPDATE OF status ON items
WHEN OLD.status IN ('対応待ち', '結果待ち')
  AND NEW.status IS NOT '対応待ち'
  AND NEW.status IS NOT '結果待ち'
BEGIN
  UPDATE waiting_queue_holds
  SET restore_rank = COALESCE(
    (
      SELECT n.rank
      FROM items n
      WHERE n.id = waiting_queue_holds.next_item_id
        AND n.rank IS NOT NULL AND n.status IS NOT '完了'
        AND (
          waiting_queue_holds.prev_item_id IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM items p
            WHERE p.id = waiting_queue_holds.prev_item_id
              AND p.rank IS NOT NULL AND p.status IS NOT '完了'
          )
          OR EXISTS (
            SELECT 1 FROM items p
            WHERE p.id = waiting_queue_holds.prev_item_id
              AND p.rank IS NOT NULL AND p.status IS NOT '完了'
              AND p.rank < n.rank
          )
        )
    ),
    (
      SELECT p.rank + 1
      FROM items p
      WHERE p.id = waiting_queue_holds.prev_item_id
        AND p.rank IS NOT NULL AND p.status IS NOT '完了'
        AND (
          waiting_queue_holds.next_item_id IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM items n
            WHERE n.id = waiting_queue_holds.next_item_id
              AND n.rank IS NOT NULL AND n.status IS NOT '完了'
          )
        )
    ),
    (
      SELECT MIN(
        waiting_queue_holds.held_rank,
        (SELECT COUNT(*) FROM items WHERE rank IS NOT NULL AND status IS NOT '完了') + 1
      )
    )
  )
  WHERE item_id = NEW.id AND NEW.status IS NOT '完了' AND NEW.rank IS NULL;

  UPDATE items
  SET rank = rank + 1
  WHERE rank IS NOT NULL AND status IS NOT '完了' AND id <> NEW.id
    AND rank >= (
      SELECT restore_rank FROM waiting_queue_holds
      WHERE item_id = NEW.id AND restore_rank IS NOT NULL
    );

  UPDATE items
  SET rank = (
    SELECT restore_rank FROM waiting_queue_holds WHERE item_id = NEW.id
  )
  WHERE id = NEW.id
    AND EXISTS (
      SELECT 1 FROM waiting_queue_holds
      WHERE item_id = NEW.id AND restore_rank IS NOT NULL
    );

  DELETE FROM waiting_queue_holds WHERE item_id = NEW.id;
END;
--> statement-breakpoint
-- 案件の削除では待避も一緒に消す。
CREATE TRIGGER items_waiting_hold_on_delete
AFTER DELETE ON items
BEGIN
  DELETE FROM waiting_queue_holds WHERE item_id = OLD.id;
END;
