import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
const css = read("./bplus.css");
const start = css.indexOf("@media (min-width:1100px){");
const wide = css.slice(start, css.indexOf("\n}\n", start));

test("広い画面の「いま」：黒い計器の帯、あなたの番と次にやる、横に読む だれが何を", () => {
  // 1100〜1279：帯が上、その下に あなたの番 と 次にやる を横並び、だれが何を は横いっぱい
  expect(wide).toContain('grid-template-areas:"day day mini" "mine next next" "who who who" "line line line"');
  for (const rule of [".bp .now-grid>.rail,.bp .now-grid>.day{display:contents}", ".bp .now-grid .mine{grid-area:mine}",
    ".bp .now-grid>#rel{grid-area:who}", ".bp .now-grid>.next{grid-area:next", ".bp .now-grid .panel{grid-area:day", ".bp :is(.now-grid,.today-grid) .mini{grid-area:mini"]) {
    expect(wide).toContain(rule);
  }
  // 1280〜：左の列に あなたの番・次にやる・今日の線、右に帯と だれが何を
  expect(css).toContain('grid-template-areas:"mine day mini" "mine who who" "next who who" "line who who"');
  // 並べ替えに使う箱が、いまの画面に有る
  const tab = read("./NowTab.tsx");
  for (const box of ['className="stack14 rail"', 'className="stack14 mine"', 'className="stack10" id="rel"', 'className="stack10 next"', 'className="stack12 day"']) {
    expect(tab).toContain(box);
  }
  // 左の列を画面に貼り付けない（低い画面で下が切れる・押した時に後ろが動く元になる）
  expect(css).not.toContain("position:sticky;top:16px");
});

test("広い画面の だれが何を：1案件＝1行。列（案件・主担当・任された人・レビューする人）を行どうしでそろえる", () => {
  expect(wide).toContain("--lane:");
  expect(wide).toContain(".bp .cols .cap{display:grid;grid-template-columns:var(--lane)");
  expect(wide).toContain(".bp .tree.across{grid-area:tree;position:relative;display:grid;grid-template-columns:subgrid");
  const tab = read("./NowTab.tsx");
  expect(tab).toContain("<span>案件</span><span>主担当</span><span>任された人</span><span>レビューする人</span>");
  expect(tab).toContain("<CaseTree across={wide}");
  // 名札（委託・レビュー）は線に重ねず、線の外に添える。矢じりを隠さない
  expect(wide).toContain(".bp .tree .tag{position:absolute;transform:translate(-50%,calc(-100% - 6px))");
  expect(wide).toContain(".bp .tree .tag[data-under]{transform:translate(-50%,7px)}");
  expect(wide).not.toMatch(/\.bp \.tree \.tag\{[^}]*background/);
});

test("広い画面の「今日」：いま と同じ黒い計器の帯、下は見出しの行が付いた時刻の盤", () => {
  expect(wide).toContain('grid-template-areas:"panel mini" "line line"');
  expect(wide).toContain(".bp .today-grid .panel{grid-area:panel");
  expect(wide).toContain(".bp .today-grid>.board{grid-area:line;display:block");
  expect(wide).toContain(".bp .today-grid .board>.cap{display:grid;grid-template-columns:var(--lane)");
  const tab = read("./TodayTab.tsx");
  expect(tab).toContain('<div className="board">');
  expect(tab).toContain("<span>時刻</span><span>案件</span><span>だれが・ようす</span>");
});

test("広い画面の「これまで」：幅を狭めず、案件・報告・ファイルは見出しの行が付いた盤", () => {
  expect(wide).not.toContain(".bp .past{max-width:820px}");
  expect(wide).toContain(".bp .past #segBody>.list>.cap{display:grid;grid-template-columns:var(--lane)");
  for (const seg of ["cases", "files", "reports"]) expect(wide).toContain(`.bp .past[data-pseg=${seg}] #segBody>.list{--lane:`);
  // 対応待ちの行だけ、左に赤い帯（赤は対応待ちだけ）
  expect(wide).toContain(".bp .past[data-pseg=cases] .list>button:has(.st.w)::before{");
  const app = read("../App.tsx");
  expect(app).toContain("<span>案件</span><span>担当・最後の動き</span><span>状態</span>");
  expect(app).toContain("<div><span>案件</span><span>だれから</span></div><span>時刻</span>");
  expect(read("./FilesTab.tsx")).toContain("<span>ファイル</span><span>案件</span>");
});

test("狭い画面では、盤の箱も、見出しの行も、顔の並びも出さない", () => {
  const narrow = css.slice(0, start) + css.slice(css.indexOf("\n}\n", start));
  expect(narrow).toContain(".bp .board{display:contents}");
  expect(narrow).toContain(".bp .board>.cap,.bp .list>.cap,.bp .list>button>span.who{display:none}");
  // 顔を隠すのは案件の一覧の行だけ。完了確認などのカードの「だれ」（div.who）は隠さない。
  expect(narrow).not.toContain(".bp .list .who{display:none}");
  expect(narrow).toContain(".bp .list>.cap+*{border-top:0}");
});

test("狭い画面は前のまま：だれが何を と 次にやる の間は 10px", () => {
  // 箱を分けたぶん（間 14px）を、狭い画面では 4px 詰めて元の間に戻す
  expect(css.slice(0, start)).toContain(".bp .now-grid>.next{margin-top:-4px}");
  expect(wide).toContain(".bp .now-grid>.next{grid-area:next;margin-top:0}");
});
