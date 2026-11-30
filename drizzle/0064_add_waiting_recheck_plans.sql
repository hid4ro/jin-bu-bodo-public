-- 反映完了から再確認を対応待ちへ登録する処理（item 139 subtask
-- 1047、2026-11-22、Codex先生の設計：
-- codex_stage23_waitingrecheck_consult_20261122.md 相談B の後段）：
-- 「やり直し」への修正を反映したら、その確認案件の再確認依頼を
-- 対応待ちへ確実に出すための台帳と、依頼側の出どころ参照を足す。
--
-- 設計の要所（相談B）：
-- - 確認対象の版が変わるたびに新しい waiting_request を発行する。
--   新依頼は対象版／デプロイID・確認先・変更点・確認項目に加えて
--   「元のやり直し操作への参照」を持つ。後者は waiting_requests の
--   新列 source_operation_id（waiting_operations.operation_id）に
--   持たせる。従来経路・単独依頼では NULL のまま。
-- - やり直し起点の修正は、着手時点で元依頼をひもづけた「反映後に
--   再確認を出す」予定を永続化する。予定は新テーブル
--   waiting_recheck_plans に1件＝1行で持つ。登録（発行）が済む
--   までは state='planned' のまま残るため、登録に失敗しても
--   「反映済み・再確認の登録待ち」として再試行でき、通知の欠落は
--   予定と稼働版（発行済み依頼）の照合で回収できる。
-- - 予定の同一性は元のやり直し操作（source_operation_id、一意）。
--   やり直し操作は1回ごとに一意な operation_id を持ち再発行され
--   ないため、同じ修正に対する予定は最大1件になる。
-- - state："planned"（登録待ち）／"registered"（登録済み。
--   registered_request_id に発行された依頼ID、registered_at に
--   登録時刻を持つ）。
-- - target_subtask_id は予定の時点で分かっている確認サブタスクの
--   ひもづけ（任意）。登録時に新依頼へ引き継ぐ（登録時の指定が
--   優先）。
--
-- 登録そのもの（旧依頼の差し替え・同じ版での更新・掲載）は
-- registerWaitingRecheck アクションが TS 側で行う。この migration
-- は列とテーブルの追加だけを行う。

ALTER TABLE waiting_requests ADD COLUMN source_operation_id TEXT;
--> statement-breakpoint
CREATE TABLE waiting_recheck_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL,
  source_request_id TEXT NOT NULL,
  source_operation_id TEXT NOT NULL UNIQUE,
  target_subtask_id INTEGER,
  state TEXT NOT NULL DEFAULT 'planned',
  registered_request_id TEXT,
  registered_target_version TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  registered_at INTEGER
);
--> statement-breakpoint
CREATE INDEX waiting_recheck_plans_item_idx ON waiting_recheck_plans (item_id);
