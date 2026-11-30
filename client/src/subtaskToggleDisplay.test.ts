// サブタスク欄の下部「隠す」トグルの表示条件（subtask 1320）の
// 回帰テスト。受け入れ条件（本人のスクショ報告・指示）：
// - サブタスクが少ない時は、下部に「サブタスクを隠す」を出さな
//   い（上の1個だけ。実例：item 207 はサブタスク1件で二重に出
//   ていた）。
// - サブタスクが閾値（10件）以上ある時だけ、下部にも出す。
import { describe, expect, test } from "bun:test";
import {
  SUBTASK_BOTTOM_TOGGLE_THRESHOLD,
  showsBottomSubtaskHideToggle,
} from "./subtaskToggleDisplay";

describe("showsBottomSubtaskHideToggle", () => {
  test("閾値は完了サブタスクの DONE_COLLAPSE_THRESHOLD と同値の10", () => {
    expect(SUBTASK_BOTTOM_TOGGLE_THRESHOLD).toBe(10);
  });

  test("スクショの実例：サブタスク1件では下部に出さない", () => {
    expect(showsBottomSubtaskHideToggle(1)).toBe(false);
  });

  test("サブタスク0件では下部に出さない", () => {
    expect(showsBottomSubtaskHideToggle(0)).toBe(false);
  });

  test("閾値未満（9件）では下部に出さない", () => {
    expect(showsBottomSubtaskHideToggle(9)).toBe(false);
  });

  test("閾値ちょうど（10件）で下部にも出す", () => {
    expect(showsBottomSubtaskHideToggle(10)).toBe(true);
  });

  test("閾値超（25件）でも下部に出す", () => {
    expect(showsBottomSubtaskHideToggle(25)).toBe(true);
  });
});
