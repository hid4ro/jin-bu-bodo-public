-- 修正後の再確認の自動掲載：起動経路の接続・確認先での版照合・
-- ひもづけ変更との競合対策（item 139 subtask 1046 の完成品
-- レビュー指摘修正、subtask 1154、2026-11-23、レビュー記録：
-- codex_review_item139_sub1046_20261123.md）：
--
-- 高1（即時起動と定期起動が未接続）：予定に「どの反映作業に
-- ひもづくか」を持たせ、反映サブタスクの完了（updateSubtask
-- の完了遷移）から共通照合処理を起動できるようにする。
-- - deploy_subtask_id：反映作業のサブタスクID。この サブタスク
--   が完了した時に、ひもづく planned な予定の照合が自動で走る。
--   NULL はひもづけなし（定期照合だけが拾う）。
--
-- 高2（確認先で対象版が開けることを確認せずに掲載できる）：
-- 対象環境が "self" の場合、サーバー版（自プロセスの
-- CLIENT_BUILD_ID）に加えて、画面の確認先で配信中のクライア
-- ント版も照合する。その期待と基準を予定に持つ。
-- - expected_client_version：期待するクライアント版。NULL は
--   クライアント版の照合なし（画面の確認対象でない予定）。
-- - baseline_client_version：ひもづけ時点で観測した配信中の
--   クライアント版。照合時に現行がこれと一致すれば「未反映」、
--   期待ともこれとも違えば「対象版が差し替わった」と切り分ける
--   材料（サーバー版の baseline_version と同じ役割）。
-- - last_checked_client_version：最終照合で観測したクライア
--   ント版（照合しなかった場合は NULL）。
-- 外部環境の観測そのものは呼び出し側が都度渡す（版・確認先・
-- 観測時刻をひもづけた形）ため、列は追加しない。鮮度の上限は
-- サーバー側の定数（観測から10分以内）が正。
--
-- 中1（期待版の差し替えと進行中の照合の競合）：ひもづけの
-- リビジョンを持ち、登録の書き込みを「照合に使ったリビジョ
-- ンと一致すること」で条件付ける。
-- - expectation_revision：期待版・対象環境・登録ペイロード・
--   期待クライアント版・反映サブタスクのひもづけが変わるたび
--   に進む。照合は読んだ時点のリビジョンを登録処理へ渡し、
--   登録の書き込みは予定が planned かつリビジョン一致の時だ
--   け着地する。途中で進んでいたら、その照合では登録せず
--   hold_reason = "expectation_changed" で保留する。
--
-- hold_reason には "stale_observation"（観測が古い・確認先が
-- 予定と一致しない・観測時刻を解釈できないため、確認先で今
-- 開けることを確かめられなかった）と "expectation_changed"
-- （照合の後にひもづけが変更された）が増える。列は TEXT の
-- まま（0066 と同じ）で、値の集合はサーバー側の
-- WAITING_RECHECK_HOLD_REASONS が正。

ALTER TABLE waiting_recheck_plans ADD COLUMN deploy_subtask_id INTEGER;
--> statement-breakpoint
ALTER TABLE waiting_recheck_plans ADD COLUMN expected_client_version TEXT;
--> statement-breakpoint
ALTER TABLE waiting_recheck_plans ADD COLUMN baseline_client_version TEXT;
--> statement-breakpoint
ALTER TABLE waiting_recheck_plans ADD COLUMN last_checked_client_version TEXT;
--> statement-breakpoint
ALTER TABLE waiting_recheck_plans ADD COLUMN expectation_revision INTEGER NOT NULL DEFAULT 1;
