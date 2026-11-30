// 済／やり直しピルの様式統一（見た目ラウンド第2段・段5-2、
// 仕様 §8.4／§6.2／§10.3、2026-11-29）の構造＋コントラスト
// テスト。
//
// - ピルは全箇所で vis-done-btn／vis-redo-btn の様式に統一し、
//   高さは回答ピルの基準 50px（§8.4／§10.12）に揃える。パネル
//   内の確定ボタン（済みにする／送信）も同じ高さにする。
// - 確認依頼カード内では、2ピルを独立した確認エリア
//   （.vis-confirm-area）の中に置く。
// - コントラストは theme.css の実トークンから計算し、文字と
//   地の比が全箇所で 4.5:1 以上であることを固定する（§8.4
//   の実測要件）。やり直しピルは旧様式（白8%のほぼ透明な地）
//   が「無効に見える」監査所見5への回答として、濃い地＋白
//   文字に変えた。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");
const cssSource = readFileSync(join(import.meta.dir, "theme.css"), "utf8");

function buttonBlock(ariaFragment: string): string {
  const start = appSource.indexOf(ariaFragment);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = appSource.indexOf("</button>", start);
  expect(end).toBeGreaterThan(start);
  return appSource.slice(start, end);
}

/* ---- WCAG コントラスト計算 ---- */
type Rgb = [number, number, number];
function hexToRgb(hex: string): Rgb {
  const h = hex.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}
function linearize(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}
function luminance([r, g, b]: Rgb): number {
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}
function contrastRatio(fg: Rgb, bg: Rgb): number {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}
function compositeOver([r, g, b, a]: [number, number, number, number], bg: Rgb): Rgb {
  return [
    Math.round(a * r + (1 - a) * bg[0]),
    Math.round(a * g + (1 - a) * bg[1]),
    Math.round(a * b + (1 - a) * bg[2]),
  ];
}
function gradientStops(decl: string): Rgb[] {
  return [...decl.matchAll(/#[0-9a-fA-F]{6}/g)].map((m) => hexToRgb(m[0]));
}

const waitingGradDecls = [
  ...cssSource.matchAll(/--waiting-grad:\s*linear-gradient\(135deg,\s*([^;]+);/g),
].map((m) => m[1] ?? "");
const waitingStops: Rgb[] = waitingGradDecls.flatMap(gradientStops);
const doneGradDecl = cssSource.match(
  /--done-btn-grad:\s*linear-gradient\(180deg,\s*([^;]+);/,
)?.[1];
const doneTextDecl = cssSource.match(/--done-btn-text:\s*(#[0-9a-fA-F]{6})/)?.[1];
const redoBgMatch = cssSource.match(
  /\.vis-redo-btn\s*\{[^}]*background:\s*rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/,
);

describe("済／やり直しピルの様式統一（段5-2）", () => {
  test("カードの2ピルは独立した確認エリア（.vis-confirm-area）の中に置く", () => {
    expect(cssSource).toContain(".vis-confirm-area");
    const areaIdx = appSource.indexOf('className="vis-confirm-area"');
    const redoIdx = appSource.indexOf('className="vis-redo-btn');
    expect(areaIdx).toBeGreaterThanOrEqual(0);
    expect(redoIdx).toBeGreaterThan(areaIdx);
    // エリアの直後にピル行が来る（間に別のブロックを挟まない）。
    expect(redoIdx - areaIdx).toBeLessThan(1000);
  });

  test("回答ピルは44px・左右均等、パネル内の確定ボタンは50px（subtask 2007）", () => {
    // 【対応待ち練り直し・subtask 2007、2026-11-30 本人決定 B】
    // カードの回答ピル（やり直し／済み／回答する）は左右均等
    // （flex-1 同士）・高さ44px。旧仕様の済み広め 1.45fr／50px
    // は置き換え。パネル内の確定ボタンは従来どおり 50px。
    expect(appSource).toContain(
      'className="vis-redo-btn min-h-[44px] flex-1',
    );
    expect(appSource).toContain(
      'className="vis-done-btn min-h-[44px] flex-1',
    );
    expect(appSource).not.toContain("flex-[1.45]");
    // パネル内の確定ボタン（1780 で vis-done-btn に統一済み）も
    // 主ボタンと同じ 50px に揃える。
    expect(buttonBlock("を済みとして確定する")).toContain("min-h-[50px]");
    expect(buttonBlock("のやり直しコメントを送信する")).toContain(
      "min-h-[50px]",
    );
    // 構造化質問の「回答を送る」も同じ様式・同じ高さ。
    const answer = buttonBlock("の質問への回答を送る");
    expect(answer).toContain("vis-done-btn");
    expect(answer).toContain("min-h-[50px]");
  });

  test("済ピル：文字 #bd3300 と地グラデーション全域で 4.5:1 以上", () => {
    expect(doneGradDecl).toBeTruthy();
    expect(doneTextDecl).toBeTruthy();
    const text = hexToRgb(doneTextDecl!);
    const stops = gradientStops(doneGradDecl!);
    expect(stops.length).toBeGreaterThanOrEqual(2);
    for (const stop of stops) {
      expect(contrastRatio(text, stop)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("やり直しピル：白文字と地（ヒーロー全域との合成）で 4.5:1 以上", () => {
    // ライト／ダーク両テーマの --waiting-grad が拾えていること。
    expect(waitingGradDecls.length).toBe(2);
    expect(waitingStops.length).toBeGreaterThanOrEqual(5);
    expect(redoBgMatch).not.toBeNull();
    const rgba: [number, number, number, number] = [
      Number(redoBgMatch![1]),
      Number(redoBgMatch![2]),
      Number(redoBgMatch![3]),
      Number(redoBgMatch![4]),
    ];
    // 旧様式（白8%のほぼ透明な地）には戻さない。
    expect(rgba).not.toEqual([255, 255, 255, 0.08]);
    const white: Rgb = [255, 255, 255];
    for (const stop of waitingStops) {
      const bg = compositeOver(rgba, stop);
      expect(contrastRatio(white, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
