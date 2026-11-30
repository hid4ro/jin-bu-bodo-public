-- 常設ミッション型の案件（item 139 subtask 966、2026-11-22、
-- Codex先生の相談2の設計、codex_queue_refine_20261122.md）：
-- 招待コード配布のように、サブタスクが尽きても終わらない案件は
-- 「常設ミッション」として扱い、自動掃除の対象から外す。
-- 完了条件：通常案件＝サブタスクが全て終わること／常設＝残数が
-- 0になること。サブタスクが0件になったら通常＝完了・待避／常設
-- ＝見直し待ち（「次の手を決める」こと自体が次の作業）。開始
-- 条件：通常＝未完了サブタスクがあること／常設＝見直し時刻が
-- 来たこと。見直し間隔は最低6時間・最大24時間。見直し時刻は
-- 「最後の見直し時刻＋間隔」。残数が急に増えた場合は間隔を無視
-- して早めに見直す。
--
-- 常設案件が持つもの：目的・完了条件・活動の範囲・見直し間隔・
-- 最後の見直し時刻・次回見直し時刻・残数。次回見直し時刻の導出
-- （最後の見直し時刻＋間隔、間隔の 6〜24 時間への丸め）は
-- updateItem / createItem のサーバー側で行い、ここでは列だけを
-- 足す（トリガーは完了・早めの見直し・待避の復帰だけを担う）。

ALTER TABLE items ADD COLUMN is_permanent_mission INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE items ADD COLUMN mission_purpose TEXT;
--> statement-breakpoint
ALTER TABLE items ADD COLUMN mission_completion_condition TEXT;
--> statement-breakpoint
ALTER TABLE items ADD COLUMN mission_scope TEXT;
--> statement-breakpoint
ALTER TABLE items ADD COLUMN mission_review_interval_hours INTEGER;
--> statement-breakpoint
ALTER TABLE items ADD COLUMN mission_last_review_at TEXT;
--> statement-breakpoint
ALTER TABLE items ADD COLUMN mission_next_review_at TEXT;
--> statement-breakpoint
ALTER TABLE items ADD COLUMN mission_remaining_count INTEGER;
--> statement-breakpoint

-- 自動掃除の対象条件から常設案件を外す（0050 のビューを差し替え
-- るのみ。差し替えは WHERE への `AND i.is_permanent_mission = 0`
-- の1行だけで、担当者照合の再帰 CTE（0050、第6回再審査 中2）は
-- そのまま引き継ぐ。既存の待避レコードの棚卸しは行わない。常設
-- に指定された時点で待避が残っている案件は、下の
-- items_cleanup_queue_on_permanent_on トリガーが復帰の試行へ流す）。
DROP VIEW queue_cleanup_conditions;
--> statement-breakpoint

CREATE VIEW queue_cleanup_conditions AS
WITH RECURSIVE people_tokens(subtask_id, rest, token) AS (
  SELECT s.id, COALESCE(s.people, ''), NULL FROM subtasks s
  UNION ALL
  SELECT subtask_id,
    CASE
      WHEN instr(rest, '、') > 0 AND instr(rest, '・') > 0
        THEN substr(rest, MIN(instr(rest, '、'), instr(rest, '・')) + 1)
      WHEN instr(rest, '、') > 0 THEN substr(rest, instr(rest, '、') + 1)
      WHEN instr(rest, '・') > 0 THEN substr(rest, instr(rest, '・') + 1)
      ELSE ''
    END,
    CASE
      WHEN instr(rest, '、') > 0 AND instr(rest, '・') > 0
        THEN substr(rest, 1, MIN(instr(rest, '、'), instr(rest, '・')) - 1)
      WHEN instr(rest, '、') > 0 THEN substr(rest, 1, instr(rest, '、') - 1)
      WHEN instr(rest, '・') > 0 THEN substr(rest, 1, instr(rest, '・') - 1)
      ELSE rest
    END
  FROM people_tokens
  WHERE rest <> ''
)
SELECT i.id AS item_id,
  CASE WHEN NOT EXISTS (SELECT 1 FROM subtasks s WHERE s.item_id = i.id AND s.done = 0)
       THEN 'no_open_subtasks' ELSE 'only_future' END AS reason
FROM items i
WHERE i.status IS NULL AND i.rank_locked = 0 AND i.is_permanent_mission = 0
  AND (
    NOT EXISTS (SELECT 1 FROM subtasks s WHERE s.item_id = i.id AND s.done = 0)
    OR (
      NOT EXISTS (
        SELECT 1 FROM subtasks s WHERE s.item_id = i.id AND s.done = 0 AND (
          s.waiting_role = 'confirmation'
          OR EXISTS (
            SELECT 1 FROM people_tokens t
            WHERE t.subtask_id = s.id AND t.token IS NOT NULL
              AND trim(t.token,
                ' ' || char(9) || char(10) || char(11) || char(12) || char(13)
                || char(160) || char(5760)
                || char(8192) || char(8193) || char(8194) || char(8195)
                || char(8196) || char(8197) || char(8198) || char(8199)
                || char(8200) || char(8201) || char(8202)
                || char(8232) || char(8233) || char(8239) || char(8287)
                || char(12288) || char(65279)) = 'ひろむ'
          )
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

-- 残数 0 での自動完了の本体（0048 の reconcile 流儀）：完了条件を
-- 変えうる書き込みは、ここへ item_id を流すだけにする。完了の
-- 判定はこの1か所に集約する（常設・残数0・ステータスなし・開始済
-- み未完了サブタスクなし）。完了そのものは 0038 系のトリガーが
-- 順位の解除と詰め直しまで行う。開始済みサブタスクがある間は完了
-- させない（updateItem の作業中保護と同じ条件。開始日時が未来の
-- 値は開始済みではないため対象外）。
CREATE VIEW permanent_mission_complete_reconcile AS
SELECT id AS item_id FROM items WHERE 0;
--> statement-breakpoint

CREATE TRIGGER permanent_mission_complete_reconcile_insert
INSTEAD OF INSERT ON permanent_mission_complete_reconcile
BEGIN
  UPDATE items SET status = '完了'
  WHERE id = NEW.item_id
    AND is_permanent_mission = 1
    AND mission_remaining_count = 0
    AND status IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM subtasks s WHERE s.item_id = NEW.item_id AND s.done = 0
        AND s.start_at IS NOT NULL AND datetime(s.start_at) <= datetime('now', '+9 hours')
    );
END;
--> statement-breakpoint

-- 完了条件を変えうる書き込みから完了の再判定へ流す：
-- - 残数・常設フラグ・ステータスの更新（残数を 0 にした時、常設
--   に指定した時に残数が既に 0 の時、対応待ちから戻ってステータ
--   スが null になった時に残数が 0 の時）。
-- - サブタスクの完了（開始済みサブタスクが残っている間は完了を
--   止めていた場合、そのサブタスクが終わった時点で再判定する）。
-- - サブタスクの削除（開始済みサブタスクを消した場合も同じ）。
CREATE TRIGGER items_permanent_mission_on_complete_check
AFTER UPDATE OF mission_remaining_count, is_permanent_mission, status ON items
BEGIN
  INSERT INTO permanent_mission_complete_reconcile(item_id) VALUES (NEW.id);
END;
--> statement-breakpoint

CREATE TRIGGER subtasks_permanent_mission_on_complete
AFTER UPDATE OF done ON subtasks
WHEN NEW.done = 1 AND OLD.done = 0
BEGIN
  INSERT INTO permanent_mission_complete_reconcile(item_id) VALUES (NEW.item_id);
END;
--> statement-breakpoint

CREATE TRIGGER subtasks_permanent_mission_on_delete
AFTER DELETE ON subtasks
BEGIN
  INSERT INTO permanent_mission_complete_reconcile(item_id) VALUES (OLD.item_id);
END;
--> statement-breakpoint

-- 残数が 0 で生まれた常設案件は、その場で完了にする（上の
-- UPDATE 経路と同じ条件。生まれた時点ではサブタスクは無いため
-- 開始済みの判定は不要）。
CREATE TRIGGER items_permanent_mission_on_insert_zero
AFTER INSERT ON items
WHEN NEW.is_permanent_mission = 1
  AND NEW.mission_remaining_count = 0
  AND NEW.status IS NULL
BEGIN
  UPDATE items SET status = '完了' WHERE id = NEW.id;
END;
--> statement-breakpoint

-- 残数が急に増えた場合は間隔を無視して早めに見直す：次回見直し
-- 時刻を現在時刻へ倒す（「見直し時刻が来た」扱いになる）。初回の
-- 設定（OLD が NULL）や完了済みの案件は対象外。
CREATE TRIGGER items_permanent_mission_on_remaining_increase
AFTER UPDATE OF mission_remaining_count ON items
WHEN NEW.is_permanent_mission = 1
  AND NEW.status IS NULL
  AND OLD.mission_remaining_count IS NOT NULL
  AND NEW.mission_remaining_count > OLD.mission_remaining_count
BEGIN
  UPDATE items SET mission_next_review_at = strftime('%Y-%m-%dT%H:%M:%S', 'now', '+9 hours') WHERE id = NEW.id;
END;
--> statement-breakpoint

-- 常設への指定・解除で待避の扱いを切り替える：
-- - 指定（0→1）：自動掃除の条件から外れたので、待避が残っていれ
--   ば復帰の試行へ流す（復帰だけ行い、掃除は走らせない。手動除外
--   の解除と同じ流儀）。
-- - 解除（1→0）：通常案件に戻ったので、掃除の再判定へ流す（条件
--   に当たればその場で待避される）。
CREATE TRIGGER items_cleanup_queue_on_permanent_on
AFTER UPDATE OF is_permanent_mission ON items
WHEN OLD.is_permanent_mission = 0 AND NEW.is_permanent_mission = 1
BEGIN
  INSERT INTO queue_cleanup_restore_reconcile(item_id) VALUES (NEW.id);
END;
--> statement-breakpoint

CREATE TRIGGER items_cleanup_queue_on_permanent_off
AFTER UPDATE OF is_permanent_mission ON items
WHEN OLD.is_permanent_mission = 1 AND NEW.is_permanent_mission = 0
BEGIN
  INSERT INTO queue_cleanup_reconcile(item_id) VALUES (NEW.id);
END;
