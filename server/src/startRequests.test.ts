// 起動要求（Outbox）の滞留判定と「ターンを閉じてよいか」の
// テスト（item 139 subtask 2147、2026-12-02、第3ゲーム最終仕様
// 論点E の合格試験ケースから単体で検証できるものを固定する）。
//
// 固定する条件：
// - 期限を過ぎて未処理の起動要求は監査対象（stalled）として
//   検出される。
// - 理由と解除条件がそろった waiting は正常な待機で、滞留と
//   区別する。どちらかが欠けた waiting は滞留。
// - 「ターンを閉じてよい」のは、開始済みがある／処理期限内の
//   起動要求が永続化されている／理由つき待機である、のどれか
//   の時だけ。滞留した要求だけでは閉じられない。
import { describe, expect, test } from "bun:test";
import {
  canCloseTurn,
  classifyStartRequest,
  isStartRequestStalled,
  startRequestDedupKey,
  type StartRequestSnapshot,
} from "./startRequests";

const NOW = 2_000_000;

function req(
  overrides: Partial<StartRequestSnapshot> = {},
): StartRequestSnapshot {
  return {
    state: "pending",
    waitReason: null,
    releaseCondition: null,
    createdAtMs: NOW - 60_000,
    lastAttemptAtMs: null,
    deadlineAtMs: NOW + 60_000,
    ...overrides,
  };
}

describe("起動要求の滞留判定", () => {
  test("期限内の未処理は actionable、期限超過は stalled（監査対象）", () => {
    expect(classifyStartRequest(req(), NOW)).toBe("actionable");
    expect(classifyStartRequest(req({ state: "processing" }), NOW)).toBe(
      "actionable",
    );
    const overdue = req({ deadlineAtMs: NOW - 1 });
    expect(classifyStartRequest(overdue, NOW)).toBe("stalled");
    expect(isStartRequestStalled(overdue, NOW)).toBe(true);
    expect(classifyStartRequest(req({ state: "expired" }), NOW)).toBe(
      "stalled",
    );
  });

  test("理由と解除条件がそろった waiting は正常な待機", () => {
    const waiting = req({
      state: "waiting",
      waitReason: "Codex の週間枠の回復待ち",
      releaseCondition: "2026-12-04 06:34 に枠が回復したら",
    });
    expect(classifyStartRequest(waiting, NOW)).toBe("waiting_ok");
    expect(isStartRequestStalled(waiting, NOW)).toBe(false);
  });

  test("理由か解除条件が欠けた waiting は滞留として扱う", () => {
    expect(
      classifyStartRequest(req({ state: "waiting", waitReason: "待ち" }), NOW),
    ).toBe("stalled");
    expect(
      classifyStartRequest(
        req({ state: "waiting", releaseCondition: "条件" }),
        NOW,
      ),
    ).toBe("stalled");
    expect(
      classifyStartRequest(
        req({ state: "waiting", waitReason: " ", releaseCondition: "条件" }),
        NOW,
      ),
    ).toBe("stalled");
  });

  test("期限を過ぎた waiting は理由があっても滞留", () => {
    const waiting = req({
      state: "waiting",
      waitReason: "外部の結果待ち",
      releaseCondition: "結果が届いたら",
      deadlineAtMs: NOW - 1,
    });
    expect(classifyStartRequest(waiting, NOW)).toBe("stalled");
  });

  test("done は done", () => {
    expect(classifyStartRequest(req({ state: "done" }), NOW)).toBe("done");
  });
});

describe("ターンを閉じてよいか（論点E の新定義）", () => {
  test("開始済みがあれば閉じられる", () => {
    expect(canCloseTurn({ startedCount: 1, requests: [] }, NOW)).toBe(true);
  });

  test("開始済み0件でも、期限内の起動要求が永続化されていれば閉じられる", () => {
    expect(canCloseTurn({ startedCount: 0, requests: [req()] }, NOW)).toBe(
      true,
    );
  });

  test("開始済み0件でも、理由つき待機なら閉じられる", () => {
    const waiting = req({
      state: "waiting",
      waitReason: "本人のゴーサイン待ち",
      releaseCondition: "ゴーサインが出たら",
    });
    expect(
      canCloseTurn({ startedCount: 0, requests: [waiting] }, NOW),
    ).toBe(true);
  });

  test("開始済み0件・要求なしでは閉じられない", () => {
    expect(canCloseTurn({ startedCount: 0, requests: [] }, NOW)).toBe(false);
  });

  test("滞留した要求だけでは閉じられない", () => {
    const stalled = req({ deadlineAtMs: NOW - 1 });
    expect(
      canCloseTurn({ startedCount: 0, requests: [stalled] }, NOW),
    ).toBe(false);
  });
});

describe("起動要求の dedup_key", () => {
  test("再評価要求はキュー単位、サブタスク要求はID単位", () => {
    expect(startRequestDedupKey("reevaluate", null)).toBe(
      "start:reevaluate:queue",
    );
    expect(startRequestDedupKey("subtask", 2147)).toBe("start:subtask:2147");
  });
});
