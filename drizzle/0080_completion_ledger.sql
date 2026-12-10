-- 完了実績台帳・報告履歴・報告キャッシュ（item 292 subtask 2148、
-- 2026-12-02、第4ゲーム最終仕様「結果報告の書き漏れ対策」の
-- 第1フェーズ：台帳の基盤）。
--
-- 発端：結果報告は items.report（案件ごとに最新1件の上書きテキスト）
-- しか無く、サブタスクを完了しても親案件の report を書き換えない
-- 限り報告シートに新しい行として出てこなかった。完了の事実と報告
-- の間に照合が無く、書き漏れに気づく仕組みも無かった。
--
-- 第4ゲーム最終仕様（board_mendan_game4_final_spec_20261202.md）の
-- 前提3：報告台帳（完了実績台帳＋報告履歴の二層）を正にし、結果
-- 報告シートは台帳から直接引く派生ビューにする。items.report は
-- 読み取り専用の派生キャッシュへ格下げする（直接書き込み禁止・
-- キャッシュ元ID保持・監査に使わない）。
--
-- 二層の持ち方（仕様の「既存DB調査後に決めること」への判断）：
-- 別テーブル2つにする。このコードベースは関心ごとの別テーブル＋
-- 追記台帳（waiting_operations / waiting_done_deliveries /
-- queue_reorder_events）が流儀で、完了実績（事実・追記のみ）と
-- 報告（文章・複数の実績を覆う）は更新パターンが違うため、同じ
-- 履歴テーブルのレコード種別で混ぜない。ただし完了実績台帳の
-- 内部では、完了行と取り消し行を record_kind で区別する（前提B：
-- 取り消しは台帳へ行を追記するだけで元の事実は消さない）。
--
-- completion_records（完了実績台帳、追記専用）：
-- - completion_key は冪等キー（subtask:{subtask_id}:{end_at}）。
--   同じ完了イベントの再送・再処理では二重に記録しない（合格
--   試験ケース4）。再完了は end_at が変わるため新しいキー＝新し
--   い completion_id（行 id）になる（前提B）。
-- - report_status は4状態モデル（前提8）：unlinked（未紐付け：
--   通常経路で記録済み・報告待ち）／unassigned（担当未確定：見張
--   りの自動補記で作られた暫定レコード）／reported（担当報告済
--   み：正式報告か定型自動反映で閉じた）／none_declared（報告不
--   要・理由つきで閉じた）。取り消し行では NULL。
-- - close_kind は閉じ方の種別（formal／template／none）。
-- - origin は出所（通常／補記／遡及、前提9）。通常の自動記録に
--   [自動補記] の印は付けない。印は見張りの補記と遡及だけ。
-- - report_policy は完了ゲートの報告方針（individual／template／
--   milestone／none／immediate）。第1フェーズでは報告登録時に含
--   意される方針を記録するだけで、ゲート側の必須検証は第2フェー
--   ズ（第1ゲームの本人対応宣言と同居させる）。
--
-- completion_reports（報告履歴）：
-- - completion_ids はカバー範囲を ID の明示集合（JSON配列）で
--   保持する（前提1・H申し送り：min〜max の範囲では持たない）。
-- - report_key は呼び出し側が発行する冪等キー。再送は既存の報告
--   を返す（waiting_operations の operation_id と同じ考え方）。
--
-- report_cache_failures（合意E）：items.report キャッシュの更新
-- 失敗は、正式報告の登録やシート掲載とは独立した障害としてここ
-- へ記録し、再試行と整合性監査の対象にする。登録自体は失敗させ
-- ない。
--
-- report_cache_state（キャッシュ元ID、前提3）：items.report の
-- キャッシュがどの報告から作られたかを、案件ごとの行で保持す
-- る。更新は「より新しい報告IDのときだけ」で、古いキャッシュが
-- 新しい正式報告を上書きする逆方向更新を禁止する（合意E）。
-- items への列追加ではなく別テーブルにするのは、migration の
-- 段階適用を再現する既存テスト（0068 時点のDBへ現行スキーマで
-- 挿入する形）が、items／subtasks への列追加で壊れるため。台帳
-- まわりの付随状態は当面すべて別テーブルに置く。
--
-- subtask_visibility（合意A）：属性は visibility（表示上の重要
-- 度）／report_policy（報告方針）／report_status（報告処理の状
-- 態）の3分離。visibility はサブタスクの表示属性で、同じ理由
-- （段階適用テストの保護）から別テーブルに置く。行が無いサブタ
-- スクは standard。minor でも報告義務は免除されず、完了実績と
-- して照合の分母に入る。minor 指定時の理由必須の検証と入力経路
-- は、完了ゲートとあわせて第2フェーズで入れる。
CREATE TABLE `completion_records` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`completion_key` text NOT NULL,
	`record_kind` text NOT NULL,
	`subject_kind` text NOT NULL DEFAULT 'subtask',
	`subtask_id` integer,
	`item_id` integer NOT NULL,
	`title_snapshot` text,
	`people` text,
	`route` text,
	`completed_at` text,
	`origin` text NOT NULL DEFAULT '通常',
	`first_pass` integer,
	`failure_outcome` text,
	`report_policy` text,
	`report_status` text,
	`close_kind` text,
	`milestone_key` text,
	`report_due_at` text,
	`target_completion_record_id` integer,
	`cancel_reason` text,
	`actor` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `completion_records_key_unique` ON `completion_records` (`completion_key`);
--> statement-breakpoint
CREATE INDEX `completion_records_item_status_idx` ON `completion_records` (`item_id`, `report_status`);
--> statement-breakpoint
CREATE INDEX `completion_records_subtask_idx` ON `completion_records` (`subtask_id`);
--> statement-breakpoint
CREATE TABLE `completion_reports` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`report_key` text NOT NULL,
	`item_id` integer NOT NULL,
	`completion_ids` text NOT NULL,
	`kind` text NOT NULL,
	`body` text,
	`reason` text,
	`author` text NOT NULL,
	`milestone_key` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `completion_reports_key_unique` ON `completion_reports` (`report_key`);
--> statement-breakpoint
CREATE INDEX `completion_reports_item_idx` ON `completion_reports` (`item_id`, `id`);
--> statement-breakpoint
CREATE TABLE `report_cache_failures` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`item_id` integer NOT NULL,
	`report_id` integer,
	`error` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `report_cache_state` (
	`item_id` integer PRIMARY KEY NOT NULL,
	`source_report_id` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `subtask_visibility` (
	`subtask_id` integer PRIMARY KEY NOT NULL,
	`visibility` text DEFAULT 'standard' NOT NULL,
	`visibility_reason` text,
	`updated_at` integer NOT NULL
);
