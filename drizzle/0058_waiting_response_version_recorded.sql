-- 対応待ち判定リファイン実装2の再レビュー指摘2件の修正（item 139 subtask 1071、
-- 2026-11-22、Codex先生の再レビュー）：
--
-- 中 — 新規に記録した「対象版なし」も旧記録のフォールバックに入ってしまう：
--    waiting_operations.target_version が NULL の記録には、移行前で版を
--    記録していないものと、移行後に「版なし」を確定値として記録したもの
--    の2種類が混ざっていた。版を記録済みかどうかを別カラム
--    target_version_recorded（1＝記録済み、0＝移行前の未記録）で保持し、
--    記録済みなら NULL も「版なし」の確定値として照合する。未記録の旧
--    記録だけが、従来どおり依頼レコードの現在値で照合する（後方互換の
--    フォールバック）。target_version 列は migration 0057（subtask 1067）
--    で追加されたものなので、既に非 NULL の行はすべて 1067 のコードが
--    提示された版を記録したものである。移行時にそれらを 1 へ戻し、
--    NULL のままの行だけを未記録（0）として残す。
-- 高（指摘1）の修正は actions.ts 側の CASE 式の変更で対応し、列の追加は
-- 不要。

ALTER TABLE waiting_operations ADD COLUMN target_version_recorded INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE waiting_operations SET target_version_recorded = 1 WHERE target_version IS NOT NULL;
