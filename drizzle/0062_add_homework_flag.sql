-- 宿題フラグ（item 139 subtask 1019、2026-11-22、Codex先生の
-- 設計相談 codex_homework_deps_consult_20261122.md の導入ステップ1）：
-- 「宿題」はステータスと独立したフラグで、着手の単位であるサブタ
-- スクに持たせる。キューに入っていなくても、キューの着手可能な
-- 作業が無い時間に消化してよい作業を示す。案件側の設定
-- （items.homework_default）は、新規サブタスクへの初期値として
-- だけ使う（既存サブタスクへは波及しない）。
--
-- homework_ready_at は「着手可能になった時刻」（naive local
-- datetime 文字列）。宿題同士の消化順（着手可能になった時刻が古
-- い順）の根拠で、サーバー側（actions.ts の
-- maintainHomeworkReadyAt）がサブタスクの書き込み時に維持する：
-- 着手可能（既存の4分類で startable）な間だけ値を持ち、完了・
-- ブロック・未来予定・宿題オフでは NULL に戻す。時間の経過だけ
-- で着手可能になった行（書き込みが無い）は NULL のままで、読み
-- 取り側（listHomework）が作成時刻と開始予定のゲートから実効値
-- を補う。
--
-- この migration は列の追加だけを行う（判定・並びは TS 側）。

ALTER TABLE subtasks ADD COLUMN is_homework INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE subtasks ADD COLUMN homework_ready_at TEXT;
--> statement-breakpoint
ALTER TABLE items ADD COLUMN homework_default INTEGER NOT NULL DEFAULT 0;
