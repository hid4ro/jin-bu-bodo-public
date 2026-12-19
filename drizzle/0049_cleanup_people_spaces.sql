-- 第5回再審査 中1（subtask 883、2026-11-21）：掃除 SQL の担当者名
-- 判定で、前後の空白を扱う。TypeScript 側（peopleIncludesUser）は
-- 担当者名を「、」「・」で分割して trim() するため「Muse サブエージェント 1、
-- オーナー」の オーナー を検出して blocked に分類するが、0048 の
-- queue_cleanup_conditions は区切り文字の置換だけで
-- '%,オーナー,%' を探しており、「、 」の後の半角空白が残ると
-- 検出できず、blocked の案件を only_future として待避していた。
-- 正規化した担当者リストから半角・全角の空白を除いてから照合する
-- （オーナー 自体に空白は無いので、除去で誤検出は増えない）。
-- ビューの差し替えのみ。既存の待避レコードの棚卸し（再評価）は
-- 行わない（次回の書き込み時の再評価に委ねる）。

DROP VIEW queue_cleanup_conditions;
--> statement-breakpoint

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
          OR (',' || REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(s.people, ''), '、', ','), '・', ','), ' ', ''), '　', '') || ',') LIKE '%,オーナー,%'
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
