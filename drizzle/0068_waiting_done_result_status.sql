-- 「済み」の再送が初回に確定した status を返せるようにする（item 139
-- subtask 1263、2026-11-23、Codex先生の完成品レビュー指摘3・中）：
--
-- これまで markWaitingDone の再送（同じ operation_id）は、台帳
-- （waiting_operations）を見つけると status: null を固定で返して
-- いた。初回は「済」のバッチ確定後に自動移行（残りが確認だけなら
-- 対応待ちへ）が走り、親を読み直して status を返すため、初回と
-- 再送で返る status が食い違っていた。さらに、バッチ確定と移行
-- の間に処理が中断すると、移行自体が行われず、再送でも回復しな
-- かった。
--
-- 対処は2点：
-- 1. 移行を「済」の DB バッチそのものに含める（actions.ts の
--    markWaitingDone）。バッチ確定と移行が片方だけ残ることはなく
--    なり、中断の窓が消える。
-- 2. バッチの最後の文で、移行後（＝確定時）の親ステータスを応答
--    記録に残す。result_status が確定値で、result_status_recorded
--    が 1 のときはそれを初回に確定した status として再送で返す。
--    0 のままの旧記録（この migration より前）は、従来どおり親の
--    現在値を読み直して返す（後方互換のフォールバック）。NULL も
--    「キュー内（status null）」の確定値として扱うため、記録済み
--    かどうかは result_status_recorded で区別する（subtask 1071
--    の target_version_recorded と同じ考え方）。
--
-- この migration は列の追加だけを行う（判定・記録は TS 側）。

ALTER TABLE waiting_operations ADD COLUMN result_status TEXT;
--> statement-breakpoint
ALTER TABLE waiting_operations ADD COLUMN result_status_recorded INTEGER NOT NULL DEFAULT 0;
