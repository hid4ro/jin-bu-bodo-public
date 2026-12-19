-- item 178 実装ステップ5（subtask 873、2026-11-21、834の自動掃除）：
-- ステップ4で「候補の表示だけ」に留めた掃除を、合意済みの条件に
-- 当たる案件だけ自動でキューから外すところまで進める。
--
-- 対象条件（ステップ3の work_availability 分類・ステップ4の候補
-- 2類型と一致させる。判定は queue_cleanup_conditions ビュー）：
-- - no_open_subtasks：未完了サブタスクが0件
-- - only_future：未完了が全部「未来予定」で、着手可能・ブロック中
--   が無い
--
-- 待避と復帰：対応待ちの待避（waiting_queue_holds、migration
-- 0040〜0045）は status='対応待ち' に強く結びついているため流用
-- せず、同等の並行実装を queue_cleanup_holds に置く。
-- - 外す時は本人が決めた順位そのものは書き換えず、held_rank と
--   前後の案件（prev_item_id / next_item_id）に写して保持し、
--   items.rank は NULL にして区間内だけ詰め直す。
-- - 条件が解消されたら queue_cleanup_restore_plan（waiting 側の
--   復帰計画ビューの同等物。固定順位の区間ビュー queue_rank_
--   segments / queue_compacted_positions は共有）で元の位置への
--   復帰を試みる。区間に空きが無ければ restore_pending=1 の
--   「順位の復帰待ち」として保持し、勝手にずらさない。
-- - 手動で順位が置かれたら（rank が NULL→非NULL）待避は消費
--   される（items_cleanup_queue_on_rank）。
--
-- 絶対に触らないものの担保：
-- - 手動除外（queue_exclusions）がある案件は、待避の作成条件と
--   復帰条件の両方から NOT EXISTS で外す。除外の解除（行の削除）
--   で初めて復帰の試行対象に戻る。
-- - 対応待ち・結果待ちの案件：queue_cleanup_conditions が
--   status IS NULL を要求し、発火トリガーも status が NULL の
--   案件に限るため、既存の待避フローの担当範囲には入らない。
-- - 開始済みサブタスクがある案件：start_at が現在時刻以前の
--   未完了サブタスクは only_future の判定で「未来予定ではない」
--   側に倒す（ステップ3の TS 分類より意図的に保守的。作業中の
--   案件を外さないことを優先する）。
-- - rank_locked の案件：条件ビューと復帰条件の両方で除外する。
--   固定が外れたら items_cleanup_queue_on_rank_lock が再判定する。
--
-- 発動タイミング：対象条件を変えうる書き込み（サブタスクの
-- 追加・状態変更・削除、案件の status / est_start_at / 固定の
-- 変更）と同じトランザクション内で、AFTER トリガーから
-- queue_cleanup_reconcile へ流す（0040 以来のトリガー流儀）。
-- 定期実行やアクション側の後処理は持たない。
-- 手動除外の解除だけは例外で、queue_cleanup_restore_reconcile
-- （復帰の試行だけ）へ流す。本人が除外を解いた直後に掃除まで
-- 走ると、戻したはずの案件がその場で消えて見えるため。掃除の
-- 対象には次の条件変更の書き込みから戻る。
-- 本 migration の最後で初期スイープを行い、有効化時点で条件に
-- 当たる案件をその場で待避する。

CREATE TABLE queue_cleanup_holds (
  item_id INTEGER NOT NULL UNIQUE,
  reason TEXT NOT NULL,
  held_rank INTEGER NOT NULL,
  prev_item_id INTEGER,
  next_item_id INTEGER,
  restore_rank INTEGER,
  restore_pending INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (item_id) REFERENCES items(id)
);
--> statement-breakpoint

-- 掃除の対象条件（順位の有無は見ない純粋な状態判定）。
-- 「現在」は JST の naive 文字列にそろえる（datetime('now',
-- '+9 hours')）。未来予定の定義はステップ3の分類と同一：
-- 親案件または自身の est_start_at、自身の start_at が未来。
CREATE VIEW queue_cleanup_conditions AS
SELECT i.id AS item_id,
  CASE WHEN NOT EXISTS (SELECT 1 FROM subtasks s WHERE s.item_id = i.id AND s.done = 0)
       THEN 'no_open_subtasks' ELSE 'only_future' END AS reason
FROM items i
WHERE i.status IS NULL AND i.rank_locked = 0
  AND (
    NOT EXISTS (SELECT 1 FROM subtasks s WHERE s.item_id = i.id AND s.done = 0)
    OR (
      NOT EXISTS (
        SELECT 1 FROM subtasks s WHERE s.item_id = i.id AND s.done = 0 AND (
          s.waiting_role = 'confirmation'
          OR (',' || REPLACE(REPLACE(COALESCE(s.people, ''), '、', ','), '・', ',') || ',') LIKE '%,オーナー,%'
          OR (s.start_at IS NOT NULL AND datetime(s.start_at) <= datetime('now', '+9 hours'))
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM subtasks s WHERE s.item_id = i.id AND s.done = 0 AND NOT (
          (i.est_start_at IS NOT NULL AND datetime(i.est_start_at) > datetime('now', '+9 hours'))
          OR (s.est_start_at IS NOT NULL AND datetime(s.est_start_at) > datetime('now', '+9 hours'))
          OR (s.start_at IS NOT NULL AND datetime(s.start_at) > datetime('now', '+9 hours'))
        )
      )
    )
  );
--> statement-breakpoint

-- 復帰計画：waiting_queue_restore_plan（migration 0044）の同等物。
-- 保存した前後アンカーと固定順位の区間から復帰先を決め、区間に
-- 空きが無ければ new_rank = NULL（復帰待ち）。
CREATE VIEW queue_cleanup_restore_plan AS
WITH bounds AS (
  SELECT h.*,
    COALESCE((SELECT MAX(l.rank) FROM items l WHERE l.rank_locked = 1 AND l.rank < h.held_rank), 0) AS base,
    (SELECT MIN(l.rank) FROM items l WHERE l.rank_locked = 1 AND l.rank >= h.held_rank) AS upper_rank
  FROM queue_cleanup_holds h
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

CREATE VIEW queue_cleanup_reconcile AS
SELECT id AS item_id, rank AS old_rank FROM items WHERE 0;
--> statement-breakpoint

CREATE TRIGGER queue_cleanup_reconcile_insert
INSTEAD OF INSERT ON queue_cleanup_reconcile
BEGIN
  -- 完了した案件の掃除待避は破棄する（順位は完了処理が外す）。
  DELETE FROM queue_cleanup_holds
  WHERE item_id = NEW.item_id
    AND EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.status = '完了');

  -- 待避の作成（自動掃除）。順位は本人の値を held_rank へ写すだけ。
  INSERT INTO queue_cleanup_holds (item_id, reason, held_rank, prev_item_id, next_item_id, created_at, updated_at)
  SELECT i.id, c.reason, COALESCE(NEW.old_rank, i.rank),
    (SELECT p.id FROM items p WHERE p.id <> i.id AND p.rank IS NOT NULL
       AND (p.status IS NOT '完了' OR p.rank_locked = 1)
       AND (p.rank,p.id) < (COALESCE(NEW.old_rank,i.rank),i.id) ORDER BY p.rank DESC,p.id DESC LIMIT 1),
    (SELECT n.id FROM items n WHERE n.id <> i.id AND n.rank IS NOT NULL
       AND (n.status IS NOT '完了' OR n.rank_locked = 1)
       AND (n.rank,n.id) > (COALESCE(NEW.old_rank,i.rank),i.id) ORDER BY n.rank,n.id LIMIT 1),
    CAST(strftime('%s','now') AS INTEGER)*1000, CAST(strftime('%s','now') AS INTEGER)*1000
  FROM items i
  JOIN queue_cleanup_conditions c ON c.item_id = i.id
  WHERE i.id = NEW.item_id
    AND COALESCE(NEW.old_rank, i.rank) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM queue_exclusions e WHERE e.item_id = i.id)
    AND NOT EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = i.id)
    AND NOT EXISTS (SELECT 1 FROM queue_cleanup_holds h WHERE h.item_id = i.id);

  UPDATE items SET rank = NULL WHERE id = NEW.item_id AND rank IS NOT NULL
    AND EXISTS (SELECT 1 FROM queue_cleanup_holds h WHERE h.item_id = NEW.item_id);

  -- 外した区間内だけ詰め直す（0044 の対応待ちと同じ規則）。
  UPDATE items SET rank = q.new_rank
  FROM queue_compacted_positions q, queue_cleanup_holds h
  WHERE h.item_id = NEW.item_id AND items.id = q.id AND items.rank <> q.new_rank
    AND q.base = COALESCE((SELECT MAX(l.rank) FROM items l WHERE l.rank_locked = 1 AND l.rank < h.held_rank), 0)
    AND EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.rank IS NULL)
    AND (changes() > 0 OR NEW.old_rank IS NOT NULL);

  -- 復帰先の確定。条件が解消された案件だけが対象で、手動除外中・
  -- 待ちステータス・固定中の間は復帰しない。
  UPDATE queue_cleanup_holds
  SET restore_rank = p.new_rank, restore_pending = (p.new_rank IS NULL),
      updated_at = CAST(strftime('%s','now') AS INTEGER)*1000
  FROM queue_cleanup_restore_plan p
  WHERE queue_cleanup_holds.item_id = NEW.item_id AND p.item_id = NEW.item_id
    AND EXISTS (
      SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.rank IS NULL AND i.rank_locked = 0 AND i.status IS NULL
        AND NOT EXISTS (SELECT 1 FROM queue_exclusions e WHERE e.item_id = i.id)
        AND NOT EXISTS (SELECT 1 FROM queue_cleanup_conditions c WHERE c.item_id = i.id)
    );

  -- Read the saved destination and move only rows in its interval.
  UPDATE items SET rank = q.new_rank + (q.new_rank >= h.restore_rank)
  FROM queue_compacted_positions q, queue_cleanup_holds h
  WHERE h.item_id = NEW.item_id AND h.restore_rank IS NOT NULL AND items.id = q.id
    AND q.base = COALESCE((SELECT MAX(l.rank) FROM items l WHERE l.rank_locked = 1 AND l.rank < h.restore_rank), 0)
    AND items.rank <> q.new_rank + (q.new_rank >= h.restore_rank);

  UPDATE items SET rank = (SELECT restore_rank FROM queue_cleanup_holds WHERE item_id = NEW.item_id)
    WHERE id = NEW.item_id
      AND EXISTS (SELECT 1 FROM queue_cleanup_holds h WHERE h.item_id = NEW.item_id AND h.restore_rank IS NOT NULL);

  DELETE FROM queue_cleanup_holds WHERE item_id = NEW.item_id AND restore_rank IS NOT NULL;
END;
--> statement-breakpoint

-- 復帰だけの reconcile（手動除外の解除専用）：待避の作成はせず、
-- 完了した待避の破棄と復帰の試行だけを行う。
CREATE VIEW queue_cleanup_restore_reconcile AS
SELECT id AS item_id, rank AS old_rank FROM items WHERE 0;
--> statement-breakpoint

CREATE TRIGGER queue_cleanup_restore_reconcile_insert
INSTEAD OF INSERT ON queue_cleanup_restore_reconcile
BEGIN
  DELETE FROM queue_cleanup_holds
  WHERE item_id = NEW.item_id
    AND EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.status = '完了');

  UPDATE queue_cleanup_holds
  SET restore_rank = p.new_rank, restore_pending = (p.new_rank IS NULL),
      updated_at = CAST(strftime('%s','now') AS INTEGER)*1000
  FROM queue_cleanup_restore_plan p
  WHERE queue_cleanup_holds.item_id = NEW.item_id AND p.item_id = NEW.item_id
    AND EXISTS (
      SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.rank IS NULL AND i.rank_locked = 0 AND i.status IS NULL
        AND NOT EXISTS (SELECT 1 FROM queue_exclusions e WHERE e.item_id = i.id)
        AND NOT EXISTS (SELECT 1 FROM queue_cleanup_conditions c WHERE c.item_id = i.id)
    );

  UPDATE items SET rank = q.new_rank + (q.new_rank >= h.restore_rank)
  FROM queue_compacted_positions q, queue_cleanup_holds h
  WHERE h.item_id = NEW.item_id AND h.restore_rank IS NOT NULL AND items.id = q.id
    AND q.base = COALESCE((SELECT MAX(l.rank) FROM items l WHERE l.rank_locked = 1 AND l.rank < h.restore_rank), 0)
    AND items.rank <> q.new_rank + (q.new_rank >= h.restore_rank);

  UPDATE items SET rank = (SELECT restore_rank FROM queue_cleanup_holds WHERE item_id = NEW.item_id)
    WHERE id = NEW.item_id
      AND EXISTS (SELECT 1 FROM queue_cleanup_holds h WHERE h.item_id = NEW.item_id AND h.restore_rank IS NOT NULL);

  DELETE FROM queue_cleanup_holds WHERE item_id = NEW.item_id AND restore_rank IS NOT NULL;
END;
--> statement-breakpoint

CREATE TRIGGER subtasks_cleanup_queue_on_insert
AFTER INSERT ON subtasks
WHEN EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.status IS NULL)
BEGIN
  INSERT INTO queue_cleanup_reconcile(item_id) VALUES (NEW.item_id);
END;
--> statement-breakpoint

CREATE TRIGGER subtasks_cleanup_queue_on_update
AFTER UPDATE OF done, est_start_at, start_at, waiting_role, people ON subtasks
WHEN (OLD.done IS NOT NEW.done OR OLD.est_start_at IS NOT NEW.est_start_at
   OR OLD.start_at IS NOT NEW.start_at OR OLD.waiting_role IS NOT NEW.waiting_role
   OR OLD.people IS NOT NEW.people)
  AND EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.status IS NULL)
BEGIN
  INSERT INTO queue_cleanup_reconcile(item_id) VALUES (NEW.item_id);
END;
--> statement-breakpoint

CREATE TRIGGER subtasks_cleanup_queue_on_delete
AFTER DELETE ON subtasks
WHEN EXISTS (SELECT 1 FROM items i WHERE i.id = OLD.item_id AND i.status IS NULL)
BEGIN
  INSERT INTO queue_cleanup_reconcile(item_id) VALUES (OLD.item_id);
END;
--> statement-breakpoint

CREATE TRIGGER items_cleanup_queue_on_status
AFTER UPDATE OF status ON items
WHEN OLD.status IS NOT NEW.status
BEGIN
  INSERT INTO queue_cleanup_reconcile(item_id, old_rank) VALUES (NEW.id, OLD.rank);
END;
--> statement-breakpoint

CREATE TRIGGER items_cleanup_queue_on_est_start
AFTER UPDATE OF est_start_at ON items
WHEN OLD.est_start_at IS NOT NEW.est_start_at AND NEW.status IS NULL
BEGIN
  INSERT INTO queue_cleanup_reconcile(item_id) VALUES (NEW.id);
END;
--> statement-breakpoint

CREATE TRIGGER items_cleanup_queue_on_rank_lock
AFTER UPDATE OF rank_locked ON items
WHEN OLD.rank_locked = 1 AND NEW.rank_locked = 0 AND NEW.status IS NULL
BEGIN
  INSERT INTO queue_cleanup_reconcile(item_id) VALUES (NEW.id);
END;
--> statement-breakpoint

-- 手動除外の解除で、待避中の案件は復帰の試行対象に戻る
-- （掃除までは走らせない。ファイル冒頭の注記参照）。
CREATE TRIGGER queue_exclusions_cleanup_on_clear
AFTER DELETE ON queue_exclusions
BEGIN
  INSERT INTO queue_cleanup_restore_reconcile(item_id) VALUES (OLD.item_id);
END;
--> statement-breakpoint

-- 手動の配置（startWork の挿入を含む）は待避を消費する。
CREATE TRIGGER items_cleanup_queue_on_rank
AFTER UPDATE OF rank ON items
WHEN OLD.rank IS NULL AND NEW.rank IS NOT NULL
BEGIN
  DELETE FROM queue_cleanup_holds WHERE item_id = NEW.id;
END;
--> statement-breakpoint

CREATE TRIGGER items_cleanup_hold_on_delete
AFTER DELETE ON items
BEGIN
  DELETE FROM queue_cleanup_holds WHERE item_id = OLD.id;
END;
--> statement-breakpoint

-- 有効化時点の棚卸し：いま条件に当たる案件をその場で待避する。
INSERT INTO queue_cleanup_reconcile(item_id)
SELECT id FROM items WHERE status IS NULL AND rank IS NOT NULL ORDER BY rank, id;
