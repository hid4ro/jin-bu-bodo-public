-- item 178 実装ステップ4（subtask 874、2026-11-21、834の設計）：
-- 手動のキュー除外を明示状態として持つ queue_exclusions を新設
-- する。行がある案件＝本人が手動でキューから外すと決めた案件。
--
-- 独立性の担保（自動復帰が勝手に解除しないこと）：
-- - 除外はこの専用テーブルにだけ持ち、items.rank（本人が決めた
--   順位そのもの）には一切触れない。順位は別列として残る。
-- - 対応待ちの待避・復帰（migration 0040 のトリガー群）は
--   waiting_queue_holds と items.rank だけを読み書きし、この
--   テーブルには触れない。したがって対応待ち解除時の自動復帰で
--   除外が解除されることは構造的にあり得ない。
-- - このテーブルを書き換えるのは setQueueExcluded アクション
--   （手動の保存・解除）だけ。案件削除時は deleteItem が同じ
--   バッチで行も消す。
-- ステップ4の範囲は「状態の保存と候補の表示」までで、除外に
-- 基づいて順位を自動で外す処理は入れない（それはステップ5）。

CREATE TABLE queue_exclusions (
  item_id INTEGER PRIMARY KEY,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
