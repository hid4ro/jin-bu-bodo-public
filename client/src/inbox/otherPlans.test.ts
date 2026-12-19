// その他の予定の抽出・並び・日付表示のテスト（INBOX ステージ6）。
import { describe, expect, test } from "bun:test";
import {
  collectOtherPlans,
  isOtherPlanItem,
  otherPlanDateLabel,
  type OtherPlanItem,
} from "./otherPlans";

function item(partial: Partial<OtherPlanItem> = {}): OtherPlanItem {
  return {
    id: 1,
    title: "案件A",
    category: "マスコット",
    status: null,
    rank: null,
    deadline: "2026-11-28T12:00:00+09:00",
    est_start_at: null,
    ...partial,
  };
}

describe("isOtherPlanItem", () => {
  test("順位なし・ステータスなし・締切ありは対象", () => {
    expect(isOtherPlanItem(item())).toBe(true);
  });
  test("開始予定日だけでも対象", () => {
    expect(
      isOtherPlanItem(item({ deadline: null, est_start_at: "2026-11-29T09:00:00+09:00" })),
    ).toBe(true);
  });
  test("締切も開始予定も無いものは対象外", () => {
    expect(isOtherPlanItem(item({ deadline: null }))).toBe(false);
  });
  test("順位付きは対象外", () => {
    expect(isOtherPlanItem(item({ rank: 3 }))).toBe(false);
  });
  test("対応待ちは対象外", () => {
    expect(isOtherPlanItem(item({ status: "対応待ち" }))).toBe(false);
  });
  test("結果待ちは対象外", () => {
    expect(isOtherPlanItem(item({ status: "結果待ち" }))).toBe(false);
  });
  test("個人の用事カテゴリは対象外（個人の用事欄で扱う）", () => {
    expect(isOtherPlanItem(item({ category: "個人の用事" }))).toBe(false);
  });
});

describe("collectOtherPlans", () => {
  test("締切の早い順に並ぶ", () => {
    const rows = collectOtherPlans([
      item({ id: 2, title: "遅い", deadline: "2026-11-30T12:00:00+09:00" }),
      item({ id: 1, title: "早い", deadline: "2026-11-28T12:00:00+09:00" }),
      item({ id: 3, title: "順位付き", rank: 1 }),
    ]);
    expect(rows.map((r) => r.id)).toEqual([1, 2]);
  });
  test("締切なし（開始予定のみ）は後ろへ", () => {
    const rows = collectOtherPlans([
      item({ id: 2, deadline: null, est_start_at: "2026-11-29T09:00:00+09:00" }),
      item({ id: 1, deadline: "2026-11-28T12:00:00+09:00" }),
    ]);
    expect(rows.map((r) => r.id)).toEqual([1, 2]);
  });
});

describe("otherPlanDateLabel", () => {
  const now = new Date("2026-11-27T11:00:00+09:00");
  test("締切があるものは締切を表示する", () => {
    expect(otherPlanDateLabel(item(), now)).toBe("締切 11/28 12:00（あと1日）");
  });
  test("締切が無いものは開始予定を表示する", () => {
    expect(
      otherPlanDateLabel(
        item({ deadline: null, est_start_at: "2026-11-29T09:00:00+09:00" }),
        now,
      ),
    ).toBe("開始予定 11/29 09:00（あと1日）");
  });
  test("過ぎた締切は期限切れと出す", () => {
    expect(
      otherPlanDateLabel(item({ deadline: "2026-11-27T10:00:00+09:00" }), now),
    ).toBe("締切 11/27 10:00（期限切れ）");
  });
});
