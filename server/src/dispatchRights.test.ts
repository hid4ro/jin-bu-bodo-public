// 起動権の状態機械のテスト（item 139 subtask 2147、2026-12-02、
// 第3ゲーム最終仕様 論点B の合格試験ケースから単体で検証できる
// ものを固定する）。
//
// 固定する条件：
// - 状態遷移は DISPATCH_TRANSITIONS の許可分だけ。特に
//   unknown → acquiring（確認なしの再取得）と running →
//   acquiring（実行中からの再取得）は作らない。
// - 作業中表示へ反映するのは running だけ。
// - 起動権が失効（リース切れ）しても実行中（running）なら再委
//   託しない。結果不明（unknown）は確認事実がある時だけ再委託
//   でき、確認なしは再委託せずアラーム対象になる。
// - 遅れて届いた試行結果は、試行IDと世代が一致する時だけ適用
//   する。
import { describe, expect, test } from "bun:test";
import {
  canDispatchTransition,
  canRedispatch,
  countsAsWorking,
  isUnknownAlarmTarget,
  shouldApplyAttemptResult,
} from "./dispatchRights";
import { DISPATCH_STATES } from "./schema";

describe("起動権の状態遷移", () => {
  test("正規の流れ：startable → acquiring → running → ended", () => {
    expect(canDispatchTransition("startable", "acquiring")).toBe(true);
    expect(canDispatchTransition("acquiring", "running")).toBe(true);
    expect(canDispatchTransition("acquiring", "unknown")).toBe(true);
    expect(canDispatchTransition("acquiring", "failed")).toBe(true);
    expect(canDispatchTransition("running", "ended")).toBe(true);
  });

  test("結果不明は照合で確定した時だけ進み、acquiring へは戻らない", () => {
    expect(canDispatchTransition("unknown", "running")).toBe(true);
    expect(canDispatchTransition("unknown", "ended")).toBe(true);
    expect(canDispatchTransition("unknown", "failed")).toBe(true);
    expect(canDispatchTransition("unknown", "acquiring")).toBe(false);
    expect(canDispatchTransition("unknown", "startable")).toBe(false);
  });

  test("実行中・終了からは再取得しない", () => {
    expect(canDispatchTransition("running", "acquiring")).toBe(false);
    expect(canDispatchTransition("running", "startable")).toBe(false);
    expect(canDispatchTransition("ended", "acquiring")).toBe(false);
    expect(canDispatchTransition("ended", "startable")).toBe(false);
  });

  test("起動失敗は startable へ戻してから再試行する", () => {
    expect(canDispatchTransition("failed", "startable")).toBe(true);
    expect(canDispatchTransition("failed", "acquiring")).toBe(false);
  });
});

describe("作業中表示への反映", () => {
  test("running だけが作業中", () => {
    for (const state of DISPATCH_STATES) {
      expect(countsAsWorking(state)).toBe(state === "running");
    }
  });
});

describe("再委託の可否", () => {
  test("実行中は確認事実があっても再委託しない（リース切れでも同じ）", () => {
    expect(canRedispatch("running", null)).toBe(false);
    expect(canRedispatch("running", "confirmed_not_executed")).toBe(false);
    expect(canRedispatch("running", "confirmed_ended")).toBe(false);
    expect(canRedispatch("running", "idempotent_resend_guaranteed")).toBe(
      false,
    );
  });

  test("結果不明は確認事実がある時だけ再委託できる", () => {
    expect(canRedispatch("unknown", null)).toBe(false);
    expect(canRedispatch("unknown", "confirmed_not_executed")).toBe(true);
    expect(canRedispatch("unknown", "confirmed_ended")).toBe(true);
    expect(canRedispatch("unknown", "idempotent_resend_guaranteed")).toBe(
      true,
    );
  });

  test("取得中・終了は再委託しない。起動失敗と開始可能は再試行できる", () => {
    expect(canRedispatch("acquiring", "confirmed_not_executed")).toBe(false);
    expect(canRedispatch("ended", "confirmed_not_executed")).toBe(false);
    expect(canRedispatch("failed", null)).toBe(true);
    expect(canRedispatch("startable", null)).toBe(true);
  });
});

describe("結果不明のアラーム対象", () => {
  test("閾値を超えた unknown だけが対象", () => {
    const since = 1_000_000;
    expect(isUnknownAlarmTarget("unknown", since, since + 299_999, 300_000)).toBe(
      false,
    );
    expect(isUnknownAlarmTarget("unknown", since, since + 300_000, 300_000)).toBe(
      true,
    );
    expect(isUnknownAlarmTarget("running", since, since + 300_000, 300_000)).toBe(
      false,
    );
  });
});

describe("遅れて届いた試行結果の適用", () => {
  test("試行IDと世代が一致する時だけ適用する", () => {
    const current = { attemptId: "att-2", generation: 2 };
    expect(
      shouldApplyAttemptResult(current, { attemptId: "att-2", generation: 2 }),
    ).toBe(true);
    expect(
      shouldApplyAttemptResult(current, { attemptId: "att-1", generation: 1 }),
    ).toBe(false);
    expect(
      shouldApplyAttemptResult(current, { attemptId: "att-2", generation: 1 }),
    ).toBe(false);
  });
});
