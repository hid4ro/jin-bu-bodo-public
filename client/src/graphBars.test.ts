// item 181 subtask 1243（2026-11-23）：検証タブのグラフ表示で使う
// 横棒の塗りの長さ。分母0・0件・分母超えの扱いを固定する。
import { describe, expect, test } from "bun:test";
import { barPct, countAbortedDone } from "./graphBars";

describe("barPct", () => {
  test("半分は50%", () => {
    expect(barPct(5, 10)).toBe(50);
  });

  test("全部は100%", () => {
    expect(barPct(10, 10)).toBe(100);
  });

  test("0件は0%", () => {
    expect(barPct(0, 10)).toBe(0);
  });

  test("分母が0でも0%（記録なしでNaNの幅を出さない）", () => {
    expect(barPct(3, 0)).toBe(0);
    expect(barPct(0, 0)).toBe(0);
  });

  test("分母を超えた値は100%に収まる", () => {
    expect(barPct(12, 10)).toBe(100);
  });

  test("1/3は33.33…%（丸めずに返す）", () => {
    expect(barPct(1, 3)).toBeCloseTo(100 / 3, 10);
  });

  test("負の値・負の分母は0%", () => {
    expect(barPct(-2, 10)).toBe(0);
    expect(barPct(2, -10)).toBe(0);
  });
});

// item 181 subtask 1253（2026-11-23）：「記録の状態」の「打ち切り」
// 行の分子。分母は完了済みサブタスク数なので、分子も完了済みに限る。
describe("countAbortedDone", () => {
  test("完了済みの打ち切りは数える", () => {
    expect(
      countAbortedDone([
        { done: true, failure_outcome: "打ち切り" },
        { done: true, failure_outcome: "打ち切り" },
      ]),
    ).toBe(2);
  });

  test("未完了の打ち切りは数えない（回帰：保存では failure_outcome だけ先に付けられる）", () => {
    expect(
      countAbortedDone([
        { done: false, failure_outcome: "打ち切り" },
        { done: true, failure_outcome: "打ち切り" },
      ]),
    ).toBe(1);
  });

  test("未完了の打ち切りだけなら0件", () => {
    expect(
      countAbortedDone([{ done: false, failure_outcome: "打ち切り" }]),
    ).toBe(0);
  });

  test("完了済みでも打ち切り以外・未記録は数えない", () => {
    expect(
      countAbortedDone([
        { done: true, failure_outcome: "別案変更" },
        { done: true, failure_outcome: null },
        { done: true },
      ]),
    ).toBe(0);
  });
});
