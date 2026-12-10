// sub 2519（item 19）：済みのサブタスクを名指ししたままの「次」を画面側で見分ける。
import { expect, test } from "bun:test";
import { isStaleNextStep, namedSubtaskIds } from "./staleNextStep";

test("named subtask ids follow the same forms as the server trigger", () => {
  expect(namedSubtaskIds("sub 2442 の下書き")).toEqual([2442]);
  expect(namedSubtaskIds("sub2442・Subtask 2443・サブタスク 2444・#2445")).toEqual([2442, 2443, 2444, 2445]);
  expect(namedSubtaskIds("2442件を数える")).toEqual([]);
  expect(namedSubtaskIds(null)).toEqual([]);
});

test("a next step is stale only when a named subtask is done", () => {
  const subtasks = [{ id: 2442, done: true }, { id: 2443, done: false }];
  expect(isStaleNextStep("sub 2442 の下書き", subtasks)).toBe(true);
  expect(isStaleNextStep("sub 2443 を進める", subtasks)).toBe(false);
  expect(isStaleNextStep("スクショを撮る", subtasks)).toBe(false);
  expect(isStaleNextStep("sub 24420 を待つ", subtasks)).toBe(false);
  expect(isStaleNextStep("sub 9999 は別の案件", subtasks)).toBe(false);
  expect(isStaleNextStep("sub 2442 の下書き", [{ id: 2442, done: 1 }])).toBe(true);
});
