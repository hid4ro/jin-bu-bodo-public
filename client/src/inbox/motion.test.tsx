import { setupHappyDomGlobals, teardownHappyDomGlobals } from "../testHappyDomSetup";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

setupHappyDomGlobals();
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { calm, Num, useIntro, useLeave } = await import("./motion");
const { CasePage } = await import("./CasePage");
const { NowSheet } = await import("./NowTab");

beforeAll(() => setupHappyDomGlobals());
afterAll(() => teardownHappyDomGlobals());

async function mount(node: ReturnType<typeof createElement>) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return { host, root, async done() { await act(async () => root.unmount()); host.remove(); } };
}

test("動きの設定が読めない所では動かさず、数字は最後の値をそのまま出す", async () => {
  expect(calm()).toBe(true);
  const view = await mount(createElement(Num, { tag: "b", value: 27, count: true }, createElement("small", null, "手")));
  try {
    expect(view.host.innerHTML).toBe("<b>27<small>手</small></b>");
    await act(async () => view.root.render(createElement(Num, { tag: "b", value: 28, count: true }, createElement("small", null, "手"))));
    expect(view.host.innerHTML).toBe("<b>28<small>手</small></b>");
  } finally { await view.done(); }
});

test("動かさない時、閉じる合図は待たずにすぐ閉じる", async () => {
  let closed = 0;
  let leave = () => {};
  function Probe() {
    const [out, go] = useLeave(() => { closed += 1; });
    leave = go;
    return createElement("i", { "data-out": String(out) });
  }
  const view = await mount(createElement(Probe));
  try {
    await act(async () => leave());
    expect(closed).toBe(1);
    expect(view.host.querySelector("i")?.dataset.out).toBe("false");
  } finally { await view.done(); }
});

test("シートは leaving が立ったら閉じる。答えるシートだけの時、案件ページは何も描かない", async () => {
  let closed = 0;
  const sheet = (leaving: boolean) => createElement(NowSheet, { label: "確認依頼", heading: "あなたの番", close: () => { closed += 1; }, leaving, children: "中身" });
  const view = await mount(sheet(false));
  try {
    expect(view.host.querySelector(".sheet")?.textContent).toContain("中身");
    await act(async () => view.root.render(sheet(true)));
    expect(closed).toBe(1);
  } finally { await view.done(); }
  const page = await mount(createElement(CasePage, { title: "案件", backLabel: "いま", close: () => {}, bare: true, renderTab: () => "本文" }));
  try { expect(page.host.innerHTML).toBe(""); } finally { await page.done(); }
});

test("動きは「動きを減らす」設定の区切りより後ろに足し、赤は使わない", () => {
  const css = readFileSync(new URL("./bplus.css", import.meta.url), "utf8");
  const from = css.indexOf("/* ── 動き："), to = css.indexOf("/* ── モックと変えた所");
  expect(from).toBeGreaterThan(css.indexOf(".bp *,.bp ::before,.bp ::after{animation:none!important;transition:none!important}"));
  expect(to).toBeGreaterThan(from);
  const block = css.slice(from, to);
  expect(block).not.toContain("var(--red");
  expect(block).not.toMatch(/transition:\s*all/);
  expect(block).toContain(".bp :is(.tabs,.tabs-top,.seg,.ptabs)[data-pill]::before{");
  expect(block).toContain(".bp .sheet.out{animation:sheet-down .18s ease-in forwards}");
  expect(block).toContain("):active:not(:disabled){scale:.96}");
});

test("入る動きは最初の一度だけ：data-in は少し経つと外れ、key が変わるとまた付く", async () => {
  const Probe = ({ k }: { k: string }) => createElement("div", { "data-in": useIntro(k, 20) });
  const view = await mount(createElement(Probe, { k: "a" }));
  try {
    const box = () => view.host.firstElementChild!;
    expect(box().hasAttribute("data-in")).toBe(true);
    await act(async () => { await new Promise((done) => setTimeout(done, 60)); });
    expect(box().hasAttribute("data-in")).toBe(false);
    // 同じ key で描き直しても（5秒ごとの読み直し）付かない。
    await act(async () => view.root.render(createElement(Probe, { k: "a" })));
    expect(box().hasAttribute("data-in")).toBe(false);
    await act(async () => view.root.render(createElement(Probe, { k: "b" })));
    expect(box().hasAttribute("data-in")).toBe(true);
  } finally { await view.done(); }
});

test("画面の入る動きは data-in の間だけ（読み直しで作り直された行や顔はやり直さない）", () => {
  const css = readFileSync(new URL("./bplus.css", import.meta.url), "utf8");
  const motion = css.slice(css.indexOf("@keyframes enter"), css.indexOf("/* ── モックと変えた所"));
  for (const rule of motion.split("\n").filter((line) => /animation:(enter|lift|face|draw|fade)[ ,]/.test(line) && !/\.(sheet|shade|req|page|pbody|sent)\b/.test(line))) {
    expect(rule).toContain("[data-in]");
  }
});
