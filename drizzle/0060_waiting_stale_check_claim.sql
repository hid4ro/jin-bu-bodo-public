-- 対応待ち判定リファイン実装3のレビュー修正（item 139 subtask 1080、
-- 2026-11-22、Codex先生の完成品レビュー指摘 中1件目への対応）：
-- 陳腐化候補の「通知権」を原子的に取得できるよう、waiting_stale_checks
-- に claimed_at（通知権を取得した時刻）を追加する。state の値域には
-- "claimed"（通知権を保持中。通知の送信が終わるまでの一時状態）が
-- 加わるが、state 列は TEXT で CHECK 制約が無いため DDL の変更は
-- この列追加だけ。
--
-- 監視（cron queue-idle-watchdog 手順0.5）の流れは
-- evaluateStaleCandidates（判定）→ claimStaleCheckNotification
-- （候補キー＋根拠の指紋を条件に通知権を原子的に取得。成功した
-- 実行だけが通知する）→ 通知の送信成功後に
-- recordStaleCheckConfirmation（state を confirmed へ進める）。
-- claim が古いまま（送信に失敗した等で confirmed へ進まなかった）
-- 場合は、取得から一定時間（サーバー側の定数
-- STALE_CHECK_CLAIM_TTL_MS、10分）を過ぎたら再評価の対象に戻る。

ALTER TABLE waiting_stale_checks ADD COLUMN claimed_at INTEGER;
