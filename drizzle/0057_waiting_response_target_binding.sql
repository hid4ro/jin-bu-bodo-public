-- 対応待ち判定リファイン実装2のレビュー指摘3件の修正（item 139 subtask 1067、
-- 2026-11-22、Codex先生の完成品レビュー）：
--
-- 1. 高 — 単独依頼への「済」で別の確認サブタスクまで完了してしまう：
--    依頼に対象サブタスクID（target_subtask_id）を持たせ、単独依頼の
--    「済」はその対象だけを完了する。ひもづけが無い単独依頼は依頼自体
--    の解決だけを行い、案件全体から確認タスクを拾う従来処理は legacy
--    経路に限定する（actions.ts 側の completedSubtaskIds の分岐）。
-- 2. 高 — 常設ミッションの完了条件：markWaitingDone の親 UPDATE が
--    未完了ゼロだけで完了にしてしまい、残数が正のまま最後の確認に
--    「済」を押しただけでミッションが終わってしまう。常設ミッションは
--    残数 0 での既存の自動完了トリガー（migration 0053）に委ねるため、
--    列の追加は不要で、actions.ts 側の CASE 式の変更で対応する。
-- 3. 中 — 再送の対象版照合：応答を確定した時点の対象版を
--    waiting_operations に保存し、再送時は依頼レコードの現在値ではなく
--    その記録で照合する。依頼の版が後から変わっても、依頼レコードが
--    削除されても、確定時の版での再送だけが再生される。

ALTER TABLE waiting_requests ADD COLUMN target_subtask_id INTEGER;
--> statement-breakpoint
ALTER TABLE waiting_operations ADD COLUMN target_version TEXT;
