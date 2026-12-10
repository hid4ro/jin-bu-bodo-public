import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CaseTree, wirePath, wirePathAcross, type NowColumn } from "./NowTab";

// だれが何を の木：段の並びと、段をつなぐ線。

const person = (name: string, live = false) => ({ name, summary: `${name}の作業`, live });
const column = (extra: Partial<NowColumn>): NowColumn => ({
  id: 1, title: "見本の案件", ago: "たった今", progress: 0.25, waiting: false,
  people: [person("主担当")], delegations: [], ...extra,
});
const render = (extra: Partial<NowColumn>) => renderToStaticMarkup(createElement(CaseTree, {
  column: column(extra), portrait: () => undefined, onPerson: () => {},
}));
const tiers = (html: string) => [...html.matchAll(/data-node="(\w+)"/g)].map((match) => match[1]);

test("段は上から 主担当 → 任された人 → レビューする人。あいだに「委託」と「レビュー」の札", () => {
  const html = render({
    people: [person("主担当"), person("手伝い", true)],
    reviewers: [person("見直す人")],
  });
  expect(tiers(html)).toEqual(["lead", "help", "review"]);
  expect(html.indexOf("委託")).toBeLessThan(html.indexOf("手伝いの作業"));
  expect(html.indexOf("手伝いの作業")).toBeLessThan(html.indexOf("レビュー"));
  expect(html).toContain('data-edge="down"');
  expect(html).toContain('class="edge up" data-edge="up"');
  expect(html).toContain('class="wires" aria-hidden="true"');
});

test("レビューする人は、任された人の段に重ねて出さない（委託の記録があっても）", () => {
  const html = render({
    people: [person("主担当"), person("手伝い")],
    delegations: [{ id: 1, person: person("見直す人") }],
    reviewers: [person("見直す人")],
  });
  expect(tiers(html)).toEqual(["lead", "help", "review"]);
  expect(html.match(/見直す人の作業/g)).toHaveLength(2); // 字と title の1人ぶんだけ
});

test("任された人もレビューする人も居なければ、札も線の置き場も出さない", () => {
  const html = render({});
  expect(tiers(html)).toEqual(["lead"]);
  expect(html).not.toContain("data-edge");
});

test("レビューする人だけ居る時は、主担当の下に「レビュー」だけ", () => {
  const html = render({ reviewers: [person("見直す人")] });
  expect(tiers(html)).toEqual(["lead", "review"]);
  expect(html).not.toContain("委託");
});

test("線の道すじ：真下ならまっすぐ、ずれていれば途中で横に渡して角を丸める", () => {
  expect(wirePath(50, 10, 50, 60, 40)).toBe("M50 10V60");
  // 下向き（委託）：下りて、右へ、また下りる
  expect(wirePath(50, 10, 110, 60, 40)).toBe("M50 10V32Q50 40 58 40H102Q110 40 110 48V60");
  // 上向き（レビュー）：上がって、左へ、また上がる
  expect(wirePath(110, 90, 50, 20, 60)).toBe("M110 90V68Q110 60 102 60H58Q50 60 50 52V20");
  // 横のずれが小さい時は、角の丸みを半分までに抑える
  expect(wirePath(50, 10, 56, 60, 40)).toBe("M50 10V37Q50 40 53 40H53Q56 40 56 43V60");
});

test("点は線の上を走る（stroke-dashoffset）。動きを減らす設定では出さない", () => {
  const css = readFileSync(new URL("./bplus.css", import.meta.url), "utf8");
  expect(css).toContain(".bp .wire .dot{stroke-width:6;stroke-dasharray:.01 100;animation:flow");
  expect(css).toMatch(/@keyframes flow\{[^}]*stroke-dashoffset:0/);
  const reduce = css.slice(css.indexOf("@media (prefers-reduced-motion:reduce)"));
  expect(reduce).toContain(".bp .wire .dot{display:none}");
  expect(css).not.toContain(".bp .arrow");
  // 同じ段の人どうしを結ぶ横線は、人から人への線と紛らわしいので持たない
  expect(css).not.toContain(".tier.tog");
});

test("横向き（広い画面）：段はいつも3つ。空の段も置いて、行どうしで列をそろえる", () => {
  const across = (extra: Partial<NowColumn>) => renderToStaticMarkup(createElement(CaseTree, {
    column: column(extra), portrait: () => undefined, onPerson: () => {}, across: true,
  }));
  const full = across({ people: [person("主担当"), person("手伝い", true)], reviewers: [person("見直す人")] });
  expect(full).toContain('class="tree across"');
  expect([...full.matchAll(/data-tier="(\w+)"/g)].map((match) => match[1])).toEqual(["lead", "help", "review"]);
  expect(tiers(full)).toEqual(["lead", "help", "review"]);
  // 縦の木の札の置き場は使わない（名札は線を測ってから置く）
  expect(full).not.toContain("data-edge");
  const alone = across({});
  expect([...alone.matchAll(/data-tier="(\w+)"/g)].map((match) => match[1])).toEqual(["lead", "help", "review"]);
  expect(tiers(alone)).toEqual(["lead"]);
});

test("横向きの線の道すじ：同じ高さならまっすぐ、違えば途中で縦に渡して角を丸める", () => {
  expect(wirePathAcross(100, 50, 160, 50, 138)).toBe("M100 50H160");
  // 右へ（委託）：進んで、上がるか下がるかして、また進む
  expect(wirePathAcross(100, 50, 160, 20, 138)).toBe("M100 50H130Q138 50 138 42V28Q138 20 146 20H160");
  expect(wirePathAcross(100, 50, 160, 80, 138)).toBe("M100 50H130Q138 50 138 58V72Q138 80 146 80H160");
  // 左へ戻る（レビュー）
  expect(wirePathAcross(300, 40, 240, 70, 286)).toBe("M300 40H294Q286 40 286 48V62Q286 70 278 70H240");
  // 高さのずれが小さい時は、角の丸みを半分までに抑える
  expect(wirePathAcross(100, 50, 160, 56, 138)).toBe("M100 50H135Q138 50 138 53V53Q138 56 141 56H160");
});
