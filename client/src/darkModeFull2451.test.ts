// ダークモード全体追従（item 139 subtask 2451、2026-12-08）。
// ひろむの指示「ダークモードを普通に実装してほしい」への回帰テスト。
// 2026-12-08 のスクショ2枚：①結果報告モーダルが暗い面に暗い文字
// （sub 2425 の未 ship が原因）②「いま」画面はヘッダーだけ暗く、
// 本体・待機中タイル・キューはライトクリームのまま。
// ここでは H-dot 限定でなく、ボード全体（ページ地／タイル／
// キュー／シート／フォーム要素）が端末のダークモードへ追従し、
// ライトモードの見た目は変わらないことを固定する。
import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";

const boardCss = readFileSync(
  new URL("./inbox/board-progress.css", import.meta.url),
  "utf8",
);
const themeCss = readFileSync(new URL("./theme.css", import.meta.url), "utf8");

/** WCAG の相対輝度。 */
function luminance(hex: string): number {
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(hex.slice(i + 1, i + 3), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** 2色のコントラスト比。 */
function contrast(fg: string, bg: string): number {
  const hi = Math.max(luminance(fg), luminance(bg));
  const lo = Math.min(luminance(fg), luminance(bg));
  return (hi + 0.05) / (lo + 0.05);
}

function darkBoardBlock(): string {
  const start = boardCss.indexOf("@media (prefers-color-scheme: dark)");
  expect(start).toBeGreaterThanOrEqual(0);
  return boardCss.slice(start);
}

describe("ダークモード全体追従（subtask 2451）", () => {
  test("theme.css のダーク :root が主要面のトークンを対で持つ", () => {
    const start = themeCss.indexOf("@media (prefers-color-scheme: dark)");
    expect(start).toBeGreaterThanOrEqual(0);
    const dark = themeCss.slice(start, themeCss.indexOf("\n}", start));
    // ページ地・カード面・浮く面・本文・シート地（結果報告含む）。
    expect(dark).toContain("--bg: #0b0c10;");
    expect(dark).toContain("--surface: #171a23;");
    expect(dark).toContain("--surface-raised: #222530;");
    expect(dark).toContain("--text: #f2f3f7;");
    expect(dark).toContain("--dim: #b4b7c6;");
    expect(dark).toContain(
      "--sheet-bg: linear-gradient(180deg, #232632, #1a1c25);",
    );
    expect(dark).toContain(
      "--card-grad: linear-gradient(180deg, #191c25, #151720);",
    );
  });

  test("ライト側の :root は従来値のまま（見た目を変えない）", () => {
    const light = themeCss.slice(0, themeCss.indexOf("@media (prefers-color-scheme: dark)"));
    expect(light).toContain("--bg: #f8f7f4;");
    expect(light).toContain("--surface: #ffffff;");
    expect(light).toContain("--text: #262624;");
    expect(light).toContain("--sheet-bg: #ffffff;");
    expect(light).toContain("color-scheme: light dark;");
  });

  test("H-dot スコープの上書きはライト版とダーク版の2つだけ（全体が追従する）", () => {
    const occurrences =
      boardCss.split(":where(div:has(> main > .hdot-home)").length - 1;
    // ライト側の無条件ブロック＋ダーク側ブロックの2か所のみ。
    // ダーク側が無いと div:has(...) のルート全体（ページ地・
    // 待機中タイル・キュー・内包シート）がライト固定になる。
    expect(occurrences).toBe(2);
    const dark = darkBoardBlock();
    expect(dark).toContain(":where(div:has(> main > .hdot-home)");
    expect(dark).toContain("--bg: #0b0c10;");
  });

  test("主要面すべてで本文が 4.5:1 以上（ページ地・面・浮く面・シート・キュー行）", () => {
    const text = "#f2f3f7";
    expect(contrast(text, "#0b0c10")).toBeGreaterThanOrEqual(4.5); // ページ地
    expect(contrast(text, "#171a23")).toBeGreaterThanOrEqual(4.5); // カード／タイル面
    expect(contrast(text, "#222530")).toBeGreaterThanOrEqual(4.5); // 浮く面
    expect(contrast(text, "#232632")).toBeGreaterThanOrEqual(4.5); // シート上端
    expect(contrast(text, "#1a1c25")).toBeGreaterThanOrEqual(4.5); // シート下端
    expect(contrast(text, "#1F1C1A")).toBeGreaterThanOrEqual(4.5); // キュー行（常時ダーク面）
    expect(contrast(text, "#2A2623")).toBeGreaterThanOrEqual(4.5); // キュー1位行
    expect(contrast("#b4b7c6", "#171a23")).toBeGreaterThanOrEqual(4.5); // 補助文字
    expect(contrast("#b4b7c6", "#0b0c10")).toBeGreaterThanOrEqual(4.5);
  });

  test("詳細のフォーム要素はダークで地と文字を明示する（UA 既定任せにしない）", () => {
    const dark = darkBoardBlock();
    const start = dark.indexOf(".hdot-detail :is(textarea, input, select)");
    expect(start).toBeGreaterThanOrEqual(0);
    const block = dark.slice(start, dark.indexOf("}", start));
    expect(block).toContain("background: var(--surface-alt);");
    expect(block).toContain("color: var(--ink);");
    // ダーク側の --surface-alt #171a23 の上で本文 #f2f3f7 が読める。
    expect(contrast("#f2f3f7", "#171a23")).toBeGreaterThanOrEqual(4.5);
  });

  test("ライト側の H-dot ブロックにダーク値が混ざっていない", () => {
    const light = boardCss.slice(
      0,
      boardCss.indexOf("@media (prefers-color-scheme: dark)"),
    );
    const start = light.indexOf(":where(div:has(> main > .hdot-home)");
    const block = light.slice(start, light.indexOf("}", start));
    expect(block).toContain("--bg: #efefec;");
    expect(block).toContain("--card: #f8f8f6;");
    expect(block).not.toContain("#0b0c10");
  });
});
