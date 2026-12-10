// H-dot のダークモード追従（item 139 subtask 2425、2026-12-07）。
// 2026-12-07 ひろむのスクショ2枚で発覚：ダークモードで
// --sheet-bg／--card-grad だけがダーク側へ倒れ、H-dot の
// :where(...) が無条件に決める暗い文字（--text #0d0d0d）が
// 暗い面に残って読めなかった（自動掃除で待避中のタイル／
// 結果報告モーダル）。ダークモードでは同じ変数群をダーク側
// へ寄せる。ライトモードの値は変えない。
import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";

const css = readFileSync(
  new URL("./inbox/board-progress.css", import.meta.url),
  "utf8",
);

/** ファイル末尾のダークモードブロック全体（sub 2425 で追加）。 */
function darkBlock(): string {
  const start = css.indexOf("@media (prefers-color-scheme: dark)");
  expect(start).toBeGreaterThanOrEqual(0);
  return css.slice(start);
}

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

describe("H-dot のダークモード追従（subtask 2425）", () => {
  test("ライト側の :where(...) は暗い文字のまま（見た目を変えない）", () => {
    const lightStart = css.indexOf(":where(div:has(> main > .hdot-home)");
    expect(lightStart).toBeGreaterThanOrEqual(0);
    const lightBlock = css.slice(lightStart, css.indexOf("}", lightStart));
    expect(lightBlock).toContain("--ink: #0d0d0d;");
    expect(lightBlock).toContain("--card: #f8f8f6;");
    expect(lightBlock).toContain("--text: var(--ink);");
  });

  test("ダークモードでは同じ変数群が明るい文字・暗い面へ寄る", () => {
    const dark = darkBlock();
    const hdotStart = dark.indexOf(":where(div:has(> main > .hdot-home)");
    expect(hdotStart).toBeGreaterThanOrEqual(0);
    const hdotBlock = dark.slice(hdotStart, dark.indexOf("}", hdotStart));
    expect(hdotBlock).toContain("--bg: #0b0c10;");
    expect(hdotBlock).toContain("--card: #171a23;");
    expect(hdotBlock).toContain("--ink: #f2f3f7;");
    expect(hdotBlock).toContain("--ink-2: #b4b7c6;");
    expect(hdotBlock).toContain("--dim: #b4b7c6;");
    expect(hdotBlock).toContain("--rule: #2d2d2d;");
    expect(hdotBlock).toContain("--text: var(--ink);");
    expect(hdotBlock).toContain("--surface: var(--card);");
    expect(hdotBlock).toContain("color: var(--ink);");
  });

  test("暗い面の上の文字が 4.5:1 以上（本文・補助文字・シート）", () => {
    // 面 #171a23（ダーク側の --card／--surface）とシートの
    // グラデーション両端（#232632／#1a1c25）で確認する。
    expect(contrast("#f2f3f7", "#171a23")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#f2f3f7", "#232632")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#f2f3f7", "#1a1c25")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#b4b7c6", "#171a23")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#b4b7c6", "#232632")).toBeGreaterThanOrEqual(4.5);
  });

  test("優先度・小さい赤文字も暗い面の上で 4.5:1 以上", () => {
    const dark = darkBlock();
    expect(dark).toContain("--prio-mid: #fbbf24;");
    expect(dark).toContain("--prio-high: #f87171;");
    expect(dark).toContain("color: #f87171;");
    expect(contrast("#f87171", "#171a23")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#fbbf24", "#171a23")).toBeGreaterThanOrEqual(4.5);
    // --red #e1251b のままだと約3.7:1 しかない（再発防止の記録）。
    expect(contrast("#e1251b", "#171a23")).toBeLessThan(4.5);
  });

  test("作業中行の緑面の上書きもダーク側へ寄る", () => {
    const dark = darkBlock();
    const start = dark.indexOf(
      ".hdot-home .vis-queue-sheet .hdot-queue-row.working-face {",
    );
    expect(start).toBeGreaterThanOrEqual(0);
    const block = dark.slice(start, dark.indexOf("}", start));
    expect(block).toContain("--ink: #f2f3f7;");
    expect(block).toContain("--text: var(--ink);");
    expect(block).toContain("color: var(--ink);");
  });

  test("肖像のイニシャル面は暗色へ戻す（白文字が読める）", () => {
    const dark = darkBlock();
    expect(dark).toContain("background: #26262a !important;");
    expect(dark).toContain("background: #3a3a40 !important;");
    expect(contrast("#ffffff", "#26262a")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", "#3a3a40")).toBeGreaterThanOrEqual(4.5);
  });

  test("赤面（.hdot-you）と今日パネルは従来どおり白文字で読める", () => {
    // --red は変えていないため、白文字との比は従来の約4.7:1 のまま。
    expect(contrast("#ffffff", "#e1251b")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", "#0d0d0d")).toBeGreaterThanOrEqual(4.5);
  });
});
