import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { BoardHeader } from "./BoardHeader";
import { PastTab } from "./PastTab";
import { boardHash, readBoardRoute } from "./boardNavigation";

const css = readFileSync(new URL("./board-progress.css", import.meta.url), "utf8");
const look = readFileSync(new URL("./bplus.css", import.meta.url), "utf8");
const now = new Date("2026-01-01T10:30:00Z");

describe("B+ navigation", () => {
  test("three tabs share the header and only いま shows the waiting count", () => {
    const html = renderToStaticMarkup(
      <BoardHeader view="past/look" now={now} waiting={3} onNavigate={() => {}} />,
    );
    // The same three tabs are written twice: in the header (wide) and at the bottom (phone).
    // CSS shows exactly one of the two, so each carries its own current mark.
    const [top, bottom] = [html.match(/<nav class="tabs-top".*?<\/nav>/)?.[0], html.match(/<nav id="board-tabs".*?<\/nav>/)?.[0]];
    for (const nav of [top, bottom]) {
      expect(nav?.match(/aria-current="page"/g)).toHaveLength(1);
      expect(nav).toMatch(/aria-current="page"><svg.*?<\/svg>これまで/);
      expect(nav?.match(/class="badge"/g)).toHaveLength(1);
    }
    expect(html).toContain("<h1>これまで</h1>");
    expect(html).toContain("いま");
    expect(html).toContain("今日");
    expect(html).toContain("返事待ち 3件");
    expect(html).toContain('<time dateTime="2026-01-01T10:30:00.000Z">');
    expect(html).toContain('aria-controls="board-tabs"');
    expect(html).toContain("隠す");
    expect(html).not.toContain("章へ移動");
  });

  test("past destinations have their own selection", () => {
    const html = renderToStaticMarkup(
      <PastTab view="past/files" onNavigate={() => {}} query="" onSearch={() => {}} />,
    );
    expect(html.match(/<button/g)).toHaveLength(4);
    expect(html).toContain('aria-pressed="true">ファイル');
  });

  test("tabs sit above the mobile safe area and move into the header at 1100px", () => {
    expect(look).toMatch(/\.bp \.tabs\{position:fixed;[^}]*safe-area-inset-bottom/);
    expect(look).toMatch(/\.bp \.tabs-top\{display:none\}/);
    const wide = look.slice(look.indexOf("@media (min-width:1100px)"));
    expect(wide).toMatch(/\.bp \.tabs\{display:none\}/);
    expect(wide).toMatch(/\.bp \.tabs-top\{display:flex/);
    expect(look).toMatch(/\.bp \.bar time\{[^}]*var\(--dot\)/);
  });

  test("direct URLs and case entries round trip", () => {
    for (const hash of ["#now", "#today", "#past/cases", "#past/reports", "#past/look", "#past/files", "#item-12"]) {
      expect(boardHash(readBoardRoute(hash))).toBe(hash);
    }
    expect(readBoardRoute("#item-12", {
      board: { view: "past/reports", itemId: 12, caseTab: "talk", canGoBack: true },
    })).toEqual({ view: "past/reports", itemId: 12, caseTab: "talk", canGoBack: true });
    expect(readBoardRoute("#item-12").view).toBe("now");
    expect(readBoardRoute("#item-0").itemId).toBeUndefined();
    expect(readBoardRoute("#unknown")).toEqual({ view: "now" });
  });

  test("sheet entries share the view URL and are distinct from the previous entry", () => {
    const board = { view: "now", sheet: "waiting", canGoBack: true } as const;
    expect(readBoardRoute("#now", { board })).toEqual(board);
    expect(readBoardRoute("#now")).toEqual({ view: "now" });
    expect(readBoardRoute("#today", { board })).toEqual({ view: "today" });
  });

  test("the red token is used only by the card, badge and queue waiting label", () => {
    const uses = [...css.matchAll(/([^{}]+)\{[^{}]*var\(--red\)[^{}]*\}/g)]
      .map((match) => match[1]?.trim());
    // The answer button inside the red card keeps red text on white: it is part of the card.
    expect(uses).toEqual([".hdot-you", ".hdot-you .vis-done-btn", '.hdot-queue-note[data-signal=waiting]']);
    expect(css.match(/#e1251b/gi)).toHaveLength(1);
    expect(css).toContain("--panel-edge: #2d3040");
    expect(css).toContain("--focus-ink: white");
    expect(css).toMatch(/\.hdot-queue-note:is\(\[data-signal=stale\],\[data-over=true\]\)[^}]*1px dashed var\(--ink\)/);
  });

  test("the mock's other reds (stalled, current hour, new, review count) are drawn in ink", () => {
    // spec §2.2: red belongs to "あなたの番". The mock also paints these in red;
    // one closing block turns them to ink, and removing that block restores the mock.
    const block = look.slice(look.lastIndexOf("モックと変えた所"));
    expect(block.length).toBeGreaterThan(0);
    expect(block).not.toMatch(/var\(--red/);
    for (const selector of [".bp .mini small", ".bp .col>button em.st", ".bp .g24 i.cur", ".bp .tl li.now::before",
      ".bp .tl em", ".bp .list .st.x", ".bp .list details[data-new] b::after", ".bp .sec.red small"]) {
      expect(block).toContain(`${selector}{`);
    }
    // The badge and the waiting label in the queue stay red.
    expect(look).toMatch(/\.bp \.badge\{[^}]*background:var\(--red\)/);
    expect(look).toMatch(/\.bp \.queue em\.w\{color:var\(--red-text\)\}/);
  });
});
