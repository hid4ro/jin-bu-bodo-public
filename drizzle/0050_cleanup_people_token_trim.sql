-- 第6回再審査 中2（subtask 896、2026-11-21）：掃除 SQL の担当者
-- 照合を TypeScript 側の分類（peopleIncludesUser）と一致させる。
-- TS は担当者名を「、」「・」で分割し、各名前を trim() してから
-- 「オーナー」と完全一致で照合する。0049 の SQL は正規化した文字
-- 列全体から半角・全角スペースを除去していたため、分類と食い
-- 違うケースが残っていた：
-- - 「Muse サブエージェント 1、<TAB>オーナー」：TS は分割＋trim で「オーナー」を
--   検出して blocked に分類するが、SQL はタブを除去できず検出
--   漏れになり、blocked の案件を only_future として待避していた。
-- - 「ひ ろむ」：TS は trim しても名前の途中の空白は残るため
--   「オーナー」と一致せず future に分類するが、SQL は空白除去で
--   「オーナー」に化けて一致し、掃除されずに残っていた。
-- 直し方：再帰 CTE で担当者文字列を TS と同じ区切り（「、」「・」
-- のみ。半角カンマは名前の一部として扱う）で分割し、各トークン
-- の前後の空白（JS の trim() が除く空白類）だけを取り除いてから
-- 照合する。名前の途中の空白は保持される。
-- ビューの差し替えのみ。既存の待避レコードの棚卸し（再評価）は
-- 行わない（0049 と同じ方針。次回の書き込み時の再評価に委ねる）。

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
WHERE i.status IS NULL AND i.rank_locked = 0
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
                || char(12288) || char(65279)) = 'オーナー'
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
