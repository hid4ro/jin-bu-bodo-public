-- 「済」操作の後続処理への受け渡し台帳（item 139 ステップ3）。
-- markWaitingDone と同じ DB バッチで pending 行を作る。コミット直後
-- のワーカー通知（ctx.agent.spawnTask、dedupeKey=operation_id）と
-- 30秒フック（board-priority-watch）が、同じ台帳を起点にする。
-- ワーカーは claim で行を claimed に反転させて初めて処理し、
-- resolve で delivered / failed を確定する。claim にはトークンを
-- 付け、古い claim の resolve が新しい claim を上書きできない。
-- failed と、claim から10分以上経った claimed は再取得の対象。
CREATE TABLE waiting_done_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operation_id TEXT NOT NULL UNIQUE,
  item_id INTEGER NOT NULL,
  request_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  claim_token TEXT,
  claimed_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX waiting_done_deliveries_status_idx ON waiting_done_deliveries (status);
