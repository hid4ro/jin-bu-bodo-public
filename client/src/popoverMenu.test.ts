import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

test("all three pop-up menus use the opaque popover class", () => {
  const source = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  const menus = [...source.matchAll(/<\w+\b[^>]*\brole="menu"[^>]*>/g)];

  expect(menus).toHaveLength(3);
  for (const [menu] of menus) {
    const classes = menu.match(/\bclassName="([^"]*)"/)?.[1]?.split(/\s+/);
    expect(classes).toContain("popover-menu");
    expect(classes).not.toContain("bg-[var(--surface)]");
  }
});
