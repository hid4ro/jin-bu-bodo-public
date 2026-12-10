import { expect, test } from "bun:test";
import { tokyoTodayHands } from "./TodayTab";

// 今日すすんだ手は、時計と同じ東京の暦日・時刻で数えて点を置く（見ている端末の地域によらない）。
const at = (iso: string) => Date.parse(iso);

test("東京の今日の手だけを数え、点は東京の時間に置く", () => {
  const now = new Date("2026-12-10T22:45:00Z"); // 東京 12/11 07:45
  const hands = [
    at("2026-12-10T12:30:00Z"), // 東京 12/10 21:30（きのう）→ 数えない
    at("2026-12-10T14:59:00Z"), // 東京 12/10 23:59（きのう）→ 数えない
    at("2026-12-10T15:00:00Z"), // 東京 12/11 00:00
    at("2026-12-10T18:10:00Z"), // 東京 12/11 03:10
    at("2026-12-10T18:50:00Z"), // 東京 12/11 03:50（同じ時間の2手目）
    at("2026-12-10T22:40:00Z"), // 東京 12/11 07:40
  ];
  const { count, hours } = tokyoTodayHands(hands, now);
  expect(count).toBe(4);
  expect([...hours].sort((a, b) => a - b)).toEqual([0, 3, 7]);
});

test("手が無ければ 0", () => {
  const { count, hours } = tokyoTodayHands([], new Date("2026-12-10T22:45:00Z"));
  expect(count).toBe(0);
  expect(hours.size).toBe(0);
});
