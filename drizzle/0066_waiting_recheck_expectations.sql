-- 修正後の再確認を対応待ちへ自動で反映する改修（item 139 subtask
-- 1046、2026-11-23、Codex先生の設計：
-- codex_consult_item139_sub1046_20261123.md）：
-- 1047 の登録予定（waiting_recheck_plans）に「対象環境・確認先・
-- 期待する版」のひもづけと照合状態を持たせ、反映完了の記録からの
-- 即時起動と定期照合（5分間隔の専用ジョブ）が、同じ共通照合処理
-- で「予定した版が本人の確認先で今開けるか」を確かめてから
-- 1047 の登録処理を呼べるようにする。
--
-- 追加する列：
-- - target_environment：対象環境の識別子。"self" はこのボード
--   自身で、現行版は自プロセスの CLIENT_BUILD_ID が正。それ以外
--   は外部成果物の識別子で、現行版は呼び出し側（完了フロー／
--   定期照合ジョブ）の観測で渡す。NULL は対象環境未記録。
-- - expected_target_version：期待する版（掲載の許可条件として
--   照合し、一致したらそのまま登録の target_version になる）。
--   NULL は対象版未記録で、自動掲載は保留する。
-- - expected_target_label / expected_instruction /
--   expected_prerequisites / expected_done_criteria：登録時に
--   1047 の登録処理へ渡すペイロード（確認先・変更点と確認項目・
--   前提・完了条件）。自動掲載が人手の組み立てなしに完結する
--   ための保存で、未設定なら NULL のまま登録する。
-- - baseline_version：ひもづけ時点で観測した現行版。照合時に
--   現行版がこれと一致すれば「未反映」、期待版ともこれとも
--   違えば「対象版が差し替わった」と切り分ける材料。
-- - last_checked_at / last_checked_version：最終照合の時刻と、
--   その時に照合した現行版（取得できなかった場合は NULL）。
-- - hold_reason：保留理由。"version_unrecorded"（対象版未記録：
--   期待版または対象環境が未記録）／"not_yet_live"（未反映）／
--   "superseded"（対象版が差し替わった）／"check_error"
--   （一時エラー：現行版の取得失敗・登録処理の失敗）。登録が
--   済んだ予定では NULL に戻す。
-- - expectation_note：ひもづけ・後続版への引き継ぎ判断の記録
--   （引き継ぎは対象の修正とリリースの対応が追える場合に限り、
--   判断をここへ残してから期待版を差し替える）。
--
-- state（planned／registered）の意味は 0064 のまま変えない。
-- 照合の書き込みは予定が planned の間だけ行い、登録済みの
-- 予定の照合状態は書き換えない。

ALTER TABLE waiting_recheck_plans ADD COLUMN target_environment TEXT;
--> statement-breakpoint
ALTER TABLE waiting_recheck_plans ADD COLUMN expected_target_version TEXT;
--> statement-breakpoint
ALTER TABLE waiting_recheck_plans ADD COLUMN expected_target_label TEXT;
--> statement-breakpoint
ALTER TABLE waiting_recheck_plans ADD COLUMN expected_instruction TEXT;
--> statement-breakpoint
ALTER TABLE waiting_recheck_plans ADD COLUMN expected_prerequisites TEXT;
--> statement-breakpoint
ALTER TABLE waiting_recheck_plans ADD COLUMN expected_done_criteria TEXT;
--> statement-breakpoint
ALTER TABLE waiting_recheck_plans ADD COLUMN baseline_version TEXT;
--> statement-breakpoint
ALTER TABLE waiting_recheck_plans ADD COLUMN last_checked_at INTEGER;
--> statement-breakpoint
ALTER TABLE waiting_recheck_plans ADD COLUMN last_checked_version TEXT;
--> statement-breakpoint
ALTER TABLE waiting_recheck_plans ADD COLUMN hold_reason TEXT;
--> statement-breakpoint
ALTER TABLE waiting_recheck_plans ADD COLUMN expectation_note TEXT;
