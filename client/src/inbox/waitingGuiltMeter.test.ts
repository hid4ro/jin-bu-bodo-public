import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { InboxStatusLabel } from "./QueueRow";
import { waitingGuiltMeter } from "./waitingGuiltMeter";

const now = new Date("2026-12-18T12:00:00+09:00");
const daysAgo = (days: number) =>
  new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

describe("waitingGuiltMeter（罪悪感メーター）", () => {
  test("1日未満は従来表示（赤みなし・顔なし）", () => {
    const meter = waitingGuiltMeter(daysAgo(0.5), now);
    expect(meter?.level).toBe(0);
    expect(meter?.redMixPercent).toBe(0);
    expect(meter?.showSadFace).toBe(false);
  });

  test("1日・2日で段階的に赤みが増える", () => {
    const one = waitingGuiltMeter(daysAgo(1), now);
    const two = waitingGuiltMeter(daysAgo(2), now);
    expect(one?.level).toBe(1);
    expect(two?.level).toBe(2);
    expect(two!.redMixPercent).toBeGreaterThan(one!.redMixPercent);
    expect(two?.showSadFace).toBe(false);
  });

  test("ちょうど3日ではまだしょんぼり顔を出さない", () => {
    const meter = waitingGuiltMeter(daysAgo(3), now);
    expect(meter?.showSadFace).toBe(false);
    expect(meter?.displayDays).toBe(3);
  });

  test("3日を超えたらしょんぼり顔と日数を出す", () => {
    const meter = waitingGuiltMeter(daysAgo(3.1), now);
    expect(meter?.level).toBe(3);
    expect(meter?.showSadFace).toBe(true);
    expect(meter?.label).toContain("3日経過");
    expect(meter?.label).toContain("しょんぼり");
  });

  test("5日以上は上限段階で赤みも頭打ちになる", () => {
    const five = waitingGuiltMeter(daysAgo(5), now);
    const ten = waitingGuiltMeter(daysAgo(10), now);
    expect(five?.level).toBe(4);
    expect(ten?.level).toBe(4);
    expect(ten?.redMixPercent).toBe(five?.redMixPercent);
    expect(ten?.displayDays).toBe(10);
  });

  test("チップ描画：3日超で赤み・しょんぼり顔・日数・説明が出る", () => {
    const html = renderToStaticMarkup(
      createElement(InboxStatusLabel, {
        status: "対応待ち",
        waitingSince: daysAgo(4),
        now,
      }),
    );
    expect(html).toContain("対応待ち");
    expect(html).toContain("🥺 4日");
    expect(html).toContain("color-mix(in srgb, #912018");
    expect(html).toContain('<span class="sr-only">4日経過</span>');
    expect(html).not.toContain("aria-label");
    expect(html).toContain('data-waiting-guilt-level="3"');
    expect(html).toContain("対応待ち 4日経過");
  });

  test("チップ描画：時刻なしは従来表示のまま", () => {
    const html = renderToStaticMarkup(
      createElement(InboxStatusLabel, { status: "対応待ち", now }),
    );
    expect(html).toContain("対応待ち");
    expect(html).not.toContain("🥺");
    expect(html).not.toContain("color-mix(in srgb, #912018");
  });

  test("チップ描画：1日から日数を小さく出し、5日以上は濃い赤地に白文字", () => {
    const one = renderToStaticMarkup(createElement(InboxStatusLabel, {
      status: "対応待ち", waitingSince: daysAgo(1), now,
    }));
    expect(one).toContain(">1日</span>");
    expect(one).toContain('<span class="sr-only">1日経過</span>');
    expect(one).not.toContain("🥺");
    const five = renderToStaticMarkup(createElement(InboxStatusLabel, {
      status: "対応待ち", waitingSince: daysAgo(5), now,
    }));
    expect(five).toContain("color-mix(in srgb, #912018 88%");
    expect(five).toContain("color:#ffffff");
    expect(five).toContain("🥺 5日");
  });

  test("時刻なし・不正・未来は従来表示へフォールバック", () => {
    expect(waitingGuiltMeter(null, now)).toBeNull();
    expect(waitingGuiltMeter(undefined, now)).toBeNull();
    expect(waitingGuiltMeter("not-a-date", now)).toBeNull();
    expect(waitingGuiltMeter(daysAgo(-1), now)).toBeNull();
  });
});
