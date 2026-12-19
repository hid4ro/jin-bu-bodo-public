-- 第3ゲーム最終仕様の土台データ層（item 139 subtask 2147、2026-12-02、
-- board_mendan_game3_final_spec_20261202.md 論点A・B・D・E）：
--
-- 第3ゲームの仕様は「開始の制御」と「委託の照合」を、開始記録
-- （subtasks.start_at）とは別の台帳で持つことを要求する。この
-- マイグレーションは、その土台になる4テーブルを用意するだけ
-- で、既存テーブル・既存の開始経路には一切触らない。配線
-- （共通開始API・照合ワーカー）は後続フェーズで行う。
--
-- dispatch_rights（論点B：起動権）：1回の起動試行ごとに1行。
-- 状態は6つ（startable／acquiring／unknown／running／failed／
-- ended）で、live_subtasks（作業中表示）へ反映してよいのは
-- running だけ。attempt_id は実行基盤へ渡す試行IDで一意。
-- リース期限（lease_expires_at_ms）が切れても、状態が running
-- の行は「実行中」のまま扱い、再委託の可否は状態と確認事実で
-- 判定する（リース切れだけで再委託しない）。
CREATE TABLE `dispatch_rights` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`subtask_id` integer NOT NULL,
	`attempt_id` text NOT NULL,
	`generation` integer NOT NULL DEFAULT 1,
	`state` text NOT NULL DEFAULT 'startable',
	`lease_expires_at_ms` integer,
	`executor_ref` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dispatch_rights_attempt_id_unique` ON `dispatch_rights` (`attempt_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `dispatch_rights_live_subtask_unique` ON `dispatch_rights` (`subtask_id`) WHERE `state` IN ('acquiring', 'unknown', 'running');
--> statement-breakpoint
-- start_requests（論点E：起動要求の Outbox）：完了記録と同じ
-- 原子操作で「起動要求」を永続化する受け皿。subtask_id が NULL
-- の行は「特定のサブタスクではなく、キューを再評価して次を
-- 選ぶ」要求を表す。各行は処理状態・作成時刻・最終試行時刻・
-- 処理期限を持ち、期限を過ぎて未処理の行は監査対象になる。
-- waiting は理由（wait_reason）と解除条件（release_condition）
-- を持つ正常な待機で、滞留とは区別する。dedup_key で同じ起動
-- 要求の二重登録を防ぐ。一意性は未処理の間（pending／
-- processing／waiting）だけ：done／expired になった行は残る
-- が、同じキー（例 "start:reevaluate"）の再登録を妨げない
-- （0078 の waiting_requests と同じ部分ユニーク。sub 2202 で
-- Google AI Studioレビュー要修正1を受けて変更）。
CREATE TABLE `start_requests` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`request_kind` text NOT NULL,
	`subtask_id` integer,
	`state` text NOT NULL DEFAULT 'pending',
	`wait_reason` text,
	`release_condition` text,
	`dedup_key` text,
	`created_at_ms` integer NOT NULL,
	`last_attempt_at_ms` integer,
	`deadline_at_ms` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `start_requests_dedup_key_unique` ON `start_requests` (`dedup_key`) WHERE `state` IN ('pending', 'processing', 'waiting') AND `dedup_key` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `start_requests_state_deadline_idx` ON `start_requests` (`state`, `deadline_at_ms`);
--> statement-breakpoint
-- delegation_records（論点D：委託レコード台帳）：第3層の独立
-- 照合は、実行基盤の一覧（保持範囲に保証がないスナップショッ
-- ト）と突き合わせるための台帳をボード側に持つことが前提に
-- なる。委託の登録時に1行作り、execution_kind は必須
-- （board_work＝ボードの作業／internal＝内部処理／
-- unclassified＝未分類。第1層のデフォルト対象は未終了の全件
-- と未照合の終了済みで、除外は skip_audit の明示オプトアウト
-- のみ。skip_audit は理由の記録が必須で、集計と警告の対象）。
CREATE TABLE `delegation_records` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`external_id` text NOT NULL,
	`execution_kind` text NOT NULL DEFAULT 'unclassified',
	`subtask_id` integer,
	`item_id` integer,
	`owner_kind` text,
	`state` text NOT NULL DEFAULT 'active',
	`skip_audit` integer NOT NULL DEFAULT 0,
	`skip_reason` text,
	`registered_at_ms` integer NOT NULL,
	`finished_at_ms` integer,
	`reconciled_at_ms` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `delegation_records_external_id_unique` ON `delegation_records` (`external_id`);
--> statement-breakpoint
CREATE INDEX `delegation_records_audit_idx` ON `delegation_records` (`state`, `reconciled_at_ms`);
--> statement-breakpoint
-- followup_candidates（論点A カテゴリ3：確認候補）：散文から
-- 推測した後続は、正式なサブタスクとして起票せず、このテー
-- ブルへ dedup_key（親ID＋種別＋成果物／バージョン）付きの
-- 「確認候補」として保存する。候補は重複登録されず、昇格
-- （promoted）したら promoted_subtask_id に起票先を残す。
-- 構造化された宣言・承認済み定型ルールでも必須パラメータが
-- 欠けた場合は、黙って捨てずにここへフォールバックする。
-- dedup_key の一意性は候補として生きている間（state =
-- 'candidate'）だけ：昇格（promoted）・却下（dismissed）に
-- なった候補のキーは再利用できる（sub 2202 で start_requests
-- と同じ部分ユニークへ寄せた）。
CREATE TABLE `followup_candidates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`dedup_key` text NOT NULL,
	`parent_item_id` integer NOT NULL,
	`kind` text NOT NULL,
	`source` text NOT NULL,
	`title` text NOT NULL,
	`payload` text,
	`state` text NOT NULL DEFAULT 'candidate',
	`promoted_subtask_id` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `followup_candidates_dedup_key_unique` ON `followup_candidates` (`dedup_key`) WHERE `state` = 'candidate';
