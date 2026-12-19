-- 自動作業中プレゼンス（item 139 subtask 2056、2026-12-01）：
--
-- ライブ画面の「作業中の担当割り当て」タイルは、開始済み・未完了
-- サブタスク（開始記録）の主担当だけが点灯する。そのため、ブラウ
-- ザ経由で実際に作業している外部AI（Google AI Studio・Claude等）と、
-- 開始記録を作らずに直接作業する Muse は、実働していても
-- タイルが点かなかった（2026-12-01 本人指示「言われなくても作業中
-- になるように」）。
--
-- このテーブルは「いま誰が・どの案件で・実働しているか」の所在
-- （プレゼンス）を、サブタスクとは分離して保持する。書き手はラン
-- タイム側（委託漏れ照合ワーカーとメイン）で、external_ref（spawn
-- やブラウザタスクの一意キー）単位で upsert し、生存中はハート
-- ビートを更新する。listSummary は ended_at が無く、ハートビート
-- が TTL（15分）以内の行だけを auto_working として返し、クライア
-- ントが開始記録由来の割り当てへマージして表示する。書き手が消し
-- 忘れても TTL で自動的に消えるため、点灯しっぱなしにはならない。
-- 順位・掃除・作業中判定（live_subtasks）には一切影響しない。
CREATE TABLE `work_presence` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`person_name` text NOT NULL,
	`item_id` integer,
	`source` text NOT NULL,
	`external_ref` text NOT NULL,
	`label` text,
	`started_at_ms` integer NOT NULL,
	`heartbeat_at_ms` integer NOT NULL,
	`ended_at_ms` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `work_presence_external_ref_unique` ON `work_presence` (`external_ref`);
--> statement-breakpoint
CREATE INDEX `work_presence_active_idx` ON `work_presence` (`ended_at_ms`, `heartbeat_at_ms`);
