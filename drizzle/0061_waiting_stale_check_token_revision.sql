-- 対応待ち判定リファイン実装3の再レビュー修正（item 139 subtask
-- 1083、2026-11-22、Codex先生の再レビュー指摘 中2件・低1件への
-- 対応）：
--
-- 中1件目（claim と確認記録がひもづいていない）への対応として、
-- waiting_stale_checks に claim_token（現在の通知権のトークン）を
-- 追加する。claimStaleCheckNotification は取得ごとに一意の
-- トークンを発行してこの列に保存し、成功応答で返す。
-- recordStaleCheckConfirmation は claim_token パラメータを受け、
-- 保存中のトークンと一致する場合だけ confirmed へ進める（失効した
-- claim を持つ古い実行の遅れて届いた記録が、新しい claim や確認
-- 記録を上書きしない）。confirmed／resolved への遷移では NULL に
-- 戻す。
--
-- 中2件目（同じミリ秒の更新を updated_at では区別できない）への
-- 対応として、revision（更新ごとに+1 される版番号）を追加する。
-- resolveStaleCheckRecord の版照合は expected_revision を主にし、
-- expected_updated_at は後方互換として残す（両方渡されたら
-- revision を優先）。既存行は 1 から始まる。

ALTER TABLE waiting_stale_checks ADD COLUMN claim_token TEXT;
--> statement-breakpoint
ALTER TABLE waiting_stale_checks ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
