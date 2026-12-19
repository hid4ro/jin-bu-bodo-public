-- 「やり直し」操作の後続処理への受け渡し台帳（item 139 subtask 611）。
-- 「済」の waiting_done_deliveries（0039）と対称の仕組みで、
-- requestWaitingRedo と同じ DB バッチで pending 行を作る。コミット直後
-- のワーカー通知（ctx.agent.spawnTask、dedupeKey=operation_id）と
-- 30秒フック（board-priority-watch）が、同じ台帳を起点にする。
-- 「済」と違うのは comment（本人のやり直し内容）を台帳行にも持つこと：
-- 後続処理（修正作業の開始）はコメントの内容が要るため、ワーカーが
-- 応答記録（waiting_operations）を引き直さなくても台帳だけで着手
-- できるようにする。ワーカーは claim で行を claimed に反転させて
-- 初めて処理し、resolve で delivered / failed を確定する。claim には
-- トークンを付け、古い claim の resolve が新しい claim を上書き
-- できない。failed と、claim から10分以上経った claimed は再取得の
-- 対象。
CREATE TABLE waiting_redo_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operation_id TEXT NOT NULL UNIQUE,
  item_id INTEGER NOT NULL,
  request_id TEXT NOT NULL,
  comment TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  claim_token TEXT,
  claimed_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX waiting_redo_deliveries_status_idx ON waiting_redo_deliveries (status);
