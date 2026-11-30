// INBOX ステージ3（2026-11-27）：確認依頼の並び順（本人決定A・
// 新しい順）の回帰テスト。受け入れ条件：
// - published_at が新しい依頼ほど先頭に来る。
// - 未掲載（published_at なし）のものは created_at で比べる。
// - 同着は依頼ID→案件IDの順で安定する。
// - waiting_request の無い案件は末尾へ。
// - 元の配列は変更しない。
import { describe, expect, test } from "bun:test";
import { waitingNewestFirst, type WaitingSortItem } from "./WaitingCard";

const item = (
  id: number,
  request: WaitingSortItem["waiting_request"],
): WaitingSortItem => ({ id, waiting_request: request });

const req = (
  request_id: string,
  created_at: string,
  published_at: string | null,
): NonNullable<WaitingSortItem["waiting_request"]> => ({
  request_id,
  created_at,
  published_at,
});

describe("waitingNewestFirst", () => {
  test("published_at が新しいものほど先頭", () => {
    const old = item(1, req("a", "2026-11-27T08:00:00Z", "2026-11-27T08:00:00Z"));
    const newer = item(2, req("b", "2026-11-27T09:00:00Z", "2026-11-27T09:00:00Z"));
    const newest = item(3, req("c", "2026-11-27T09:30:00Z", "2026-11-27T09:30:00Z"));
    expect(waitingNewestFirst([old, newest, newer]).map((i) => i.id)).toEqual([
      3, 2, 1,
    ]);
  });

  test("未掲載のものは created_at で比べる", () => {
    const published = item(
      1,
      req("a", "2026-11-27T08:00:00Z", "2026-11-27T08:00:00Z"),
    );
    const unpublished = item(
      2,
      req("b", "2026-11-27T09:00:00Z", null),
    );
    expect(waitingNewestFirst([published, unpublished]).map((i) => i.id)).toEqual([
      2, 1,
    ]);
  });

  test("同着は依頼ID→案件IDの順で安定する", () => {
    const at = "2026-11-27T09:00:00Z";
    const first = item(10, req("a", at, at));
    const second = item(20, req("b", at, at));
    const third = item(5, req("a", at, at));
    expect(
      waitingNewestFirst([second, third, first]).map((i) => i.id),
    ).toEqual([5, 10, 20]);
  });

  test("waiting_request の無い案件は末尾へ", () => {
    const withReq = item(
      1,
      req("a", "2026-11-27T08:00:00Z", "2026-11-27T08:00:00Z"),
    );
    const withoutReq = item(2, null);
    expect(waitingNewestFirst([withoutReq, withReq]).map((i) => i.id)).toEqual([
      1, 2,
    ]);
  });

  test("元の配列は変更しない", () => {
    const first = item(1, req("a", "2026-11-27T08:00:00Z", "2026-11-27T08:00:00Z"));
    const second = item(2, req("b", "2026-11-27T09:00:00Z", "2026-11-27T09:00:00Z"));
    const input = [first, second];
    waitingNewestFirst(input);
    expect(input.map((i) => i.id)).toEqual([1, 2]);
  });
});
