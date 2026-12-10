import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

test("remaining pop-up menus stay opaque and completion review opens its extra actions in place", () => {
  const source = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  const menus = [...source.matchAll(/<\w+\b[^>]*\brole="menu"[^>]*>/g)];

  expect(menus).toHaveLength(2);
  const row = source.slice(source.indexOf("function CompletionReviewRow("), source.indexOf("function FailureCauseReviewRow("));
  // 済み・やり直しの横の ⋯ で、同じ行の下にほかの操作が開く（浮かぶメニューにはしない）。
  expect(row).toContain('<button type="button" className="more" aria-expanded={moreOpen}');
  expect(row).toContain("{moreOpen && <div className=\"acts\">");
  for (const label of ["次の作業を追加", "継続する", "コピー", "編集"]) expect(row).toContain(label);
  expect(row).not.toContain('role="menu"');
  for (const [menu] of menus) {
    const classes = menu.match(/\bclassName="([^"]*)"/)?.[1]?.split(/\s+/);
    expect(classes).toContain("popover-menu");
    expect(classes).not.toContain("bg-[var(--surface)]");
  }
});
