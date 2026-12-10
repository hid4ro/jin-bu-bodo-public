// 起動要求（Outbox）の滞留判定と「ターンを閉じてよいか」の判定
// （item 139 subtask 2147、2026-12-02、第3ゲーム最終仕様 論点E）。
// DB に触らない純粋関数だけを置く。
//
// 仕様の要点：
// - 原子的に保証するのは「完了記録＋起動要求の永続化＋重複防
//   止」まで。起動の実行そのものは外部委託のため原子化できな
//   い。代わりに起動要求へ処理状態・作成時刻・最終試行時刻・
//   処理期限を持たせ、滞留を監査可能にする。
// - waiting（理由と解除条件つき）は正常な待機で、滞留とは区別
//   する。理由か解除条件が欠けた waiting は滞留として扱う。
// - 「開始済み0件でターンを閉じない」ルールは、原子操作の単位
//   を「完了記録＋起動要求の永続化」へ広げたうえで、「開始済
//   みか、起動要求が永続化されているか（処理期限内）、理由つ
//   きの待機状態か、のどれか」と定義し直す（canCloseTurn）。

import type { StartRequestState } from "./schema";

export type { StartRequestState };
export { START_REQUEST_STATES } from "./schema";

// 判定に必要な起動要求の最小スナップショット。
export interface StartRequestSnapshot {
  state: StartRequestState;
  waitReason: string | null;
  releaseCondition: string | null;
  createdAtMs: number;
  lastAttemptAtMs: number | null;
  deadlineAtMs: number;
}

export type StartRequestHealth =
  | "done" // 処理済み
  | "actionable" // 期限内の未処理（これから処理できる）
  | "waiting_ok" // 理由つき待機（正常）
  | "stalled"; // 滞留（監査対象）

export function classifyStartRequest(
  req: StartRequestSnapshot,
  nowMs: number,
): StartRequestHealth {
  switch (req.state) {
    case "done":
      return "done";
    case "expired":
      // 期限超過として確定した行は監査対象のまま残す。
      return "stalled";
    case "waiting": {
      const hasReason =
        typeof req.waitReason === "string" && req.waitReason.trim() !== "";
      const hasRelease =
        typeof req.releaseCondition === "string" &&
        req.releaseCondition.trim() !== "";
      if (!hasReason || !hasRelease) return "stalled";
      return nowMs <= req.deadlineAtMs ? "waiting_ok" : "stalled";
    }
    case "pending":
    case "processing":
      return nowMs <= req.deadlineAtMs ? "actionable" : "stalled";
  }
}

// 監査対象（滞留）かどうか。期限を過ぎて未処理の起動要求と、
// 理由・解除条件の欠けた待機が対象（合格試験ケース「起動要求
// が処理されず期限を超過した場合は監査対象として検出され
// る」）。
export function isStartRequestStalled(
  req: StartRequestSnapshot,
  nowMs: number,
): boolean {
  return classifyStartRequest(req, nowMs) === "stalled";
}

// 「開始済み0件でターンを閉じない」ルールの新しい判定。次の
// どれか1つを満たせばターンを閉じてよい：
// 1. 実際に開始済みの作業がある（startedCount > 0）
// 2. 処理期限内の起動要求が永続化されている（actionable）
// 3. 理由つきの待機状態である（waiting_ok）
export function canCloseTurn(
  input: { startedCount: number; requests: readonly StartRequestSnapshot[] },
  nowMs: number,
): boolean {
  if (input.startedCount > 0) return true;
  return input.requests.some((req) => {
    const health = classifyStartRequest(req, nowMs);
    return health === "actionable" || health === "waiting_ok";
  });
}

// 起動要求の dedup_key。同じ対象への同じ種類の要求は1件に
// そろえる（重複防止は Outbox の保証範囲に含まれる）。
export function startRequestDedupKey(
  requestKind: "subtask" | "reevaluate",
  subtaskId: number | null,
): string {
  return requestKind === "reevaluate"
    ? "start:reevaluate:queue"
    : `start:subtask:${subtaskId}`;
}
