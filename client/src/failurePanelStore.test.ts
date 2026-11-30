// 失敗記録パネルの共用ストアのテスト（2026-11-21、第3回再審査 中3）。
//
// 「記録せず完了」の送信は、行内詳細と右ペインのどちらかの toggle
// mutation が行う。幅をまたぐと送信元のコンポーネントが外れ、そちら
// の isPending は読めなくなるため、送信中の対象IDだけを共用ストア
// に置く。ここでは送信中の立て・照合・下ろしが対象ID単位で正しく
// 動くこと（別対象の確定で消えないこと）を固定する。
import { describe, expect, test } from "bun:test";
import {
  clearFailureRecordPendingFor,
  clearFailureSkipPendingFor,
  failureCompletionPendingFor,
  failureRecordPendingFor,
  failureSkipPendingFor,
  setFailureRecordPending,
  setFailureSkipPending,
} from "./failurePanelStore";

describe("failurePanelStore: 「記録せず完了」の送信中の共有", () => {
  test("立てた対象だけが送信中になり、別対象は送信中にならない", () => {
    setFailureSkipPending(5);
    expect(failureSkipPendingFor(5)).toBe(true);
    expect(failureSkipPendingFor(6)).toBe(false);
  });

  test("対象を指定して下ろすと、その対象だけ送信中から外れる", () => {
    setFailureSkipPending(5);
    // 別対象の確定では消えない。
    clearFailureSkipPendingFor(6);
    expect(failureSkipPendingFor(5)).toBe(true);
    clearFailureSkipPendingFor(5);
    expect(failureSkipPendingFor(5)).toBe(false);
  });

  test("立て直しても先の対象は送信中のままで、両方送信中になる", () => {
    setFailureSkipPending(5);
    setFailureSkipPending(7);
    // 第4回再審査 中1：単一IDの上書きでは、Aの応答待ちにBを送信する
    // とAの送信中が消えて再送できてしまった。集合化した今は両方残る。
    expect(failureSkipPendingFor(5)).toBe(true);
    expect(failureSkipPendingFor(7)).toBe(true);
    clearFailureSkipPendingFor(7);
    expect(failureSkipPendingFor(7)).toBe(false);
    expect(failureSkipPendingFor(5)).toBe(true);
  });
});

describe("第5回向け指摘3: 「記録して完了」の送信中もIDの集合で持つ", () => {
  test("record の送信中はIDごとに独立し、片方を解除しても他方は残る", () => {
    setFailureRecordPending(11);
    setFailureRecordPending(22);
    expect(failureRecordPendingFor(11)).toBe(true);
    expect(failureRecordPendingFor(22)).toBe(true);
    clearFailureRecordPendingFor(11);
    expect(failureRecordPendingFor(11)).toBe(false);
    expect(failureRecordPendingFor(22)).toBe(true);
    clearFailureRecordPendingFor(22);
    expect(failureRecordPendingFor(22)).toBe(false);
  });

  test("完了操作の送信中判定は record と skip のどちらでも立つ", () => {
    setFailureRecordPending(31);
    expect(failureCompletionPendingFor(31)).toBe(true);
    expect(failureCompletionPendingFor(32)).toBe(false);
    clearFailureRecordPendingFor(31);
    setFailureSkipPending(32);
    expect(failureCompletionPendingFor(32)).toBe(true);
    expect(failureCompletionPendingFor(31)).toBe(false);
    clearFailureSkipPendingFor(32);
    expect(failureCompletionPendingFor(32)).toBe(false);
  });
});
