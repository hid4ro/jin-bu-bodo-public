// subtask 1847（2026-11-29 本人指摘「色わかりづら」）の回帰テスト。
//
// 受け入れ条件：
// - タイムラインの状態色（キュー内／対応待ち／結果待ち／完了）は
//   色相を離した配色（青／橙／紫／灰）にし、両テーマで実効色同士
//   の色差（CIE Lab ΔE）が十分に大きいこと。完了は従来どおり
//   不透明度で薄めるため、実効色は地と合成して評価する。
// - 期間の種類は濃さの2つだけ：記録＝濃い塗り、見込み（推定）＝薄い塗り
//   （2026-12-12 に斜線・点線・光る枠をやめた）。凡例の見本も実際の描画と一致させる。
// - 検証グラフの経路色（--graph-1〜4）は色相＋明度で分かれ、
//   割合文字（--graph-N-fg）とのコントラストが全セグメントで
//   4.5:1 以上あること。
// - 期間外ピルの文字色はバーの地に対して 4.5:1 以上を確保する
//   専用トークン（--queue-pill-fg／--result-pill-fg）で指定する。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcDir = import.meta.dir;
const appSource = readFileSync(join(srcDir, "App.tsx"), "utf8");
const themeSource = readFileSync(join(srcDir, "theme.css"), "utf8");

const darkStart = themeSource.indexOf("@media (prefers-color-scheme: dark)");
const lightPart = themeSource.slice(0, darkStart);
const darkPart = themeSource.slice(darkStart);

function token(part: string, name: string): string {
  const m = part.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
  const value = m?.[1];
  if (!value) throw new Error(`token ${name} not found`);
  return value.toLowerCase();
}

function tokenNum(part: string, name: string): number {
  const m = part.match(new RegExp(`${name}:\\s*([0-9.]+)`));
  const value = m?.[1];
  if (!value) throw new Error(`token ${name} not found`);
  return Number(value);
}

type RGB = [number, number, number];

function hex2rgb(hex: string): RGB {
  const h = hex.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function lin(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function luminance([r, g, b]: RGB): number {
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: RGB, b: RGB): number {
  const l1 = luminance(a);
  const l2 = luminance(b);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function blend(fg: RGB, bg: RGB, alpha: number): RGB {
  return [
    Math.round(alpha * fg[0] + (1 - alpha) * bg[0]),
    Math.round(alpha * fg[1] + (1 - alpha) * bg[1]),
    Math.round(alpha * fg[2] + (1 - alpha) * bg[2]),
  ];
}

function lab([r, g, b]: RGB): [number, number, number] {
  const rl = lin(r);
  const gl = lin(g);
  const bl = lin(b);
  const x = (0.4124 * rl + 0.3576 * gl + 0.1805 * bl) / 0.95047;
  const y = 0.2126 * rl + 0.7152 * gl + 0.0722 * bl;
  const z = (0.0193 * rl + 0.1192 * gl + 0.9505 * bl) / 1.08883;
  const f = (t: number) =>
    t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function deltaE(a: RGB, b: RGB): number {
  const la = lab(a);
  const lb = lab(b);
  return Math.sqrt(
    (la[0] - lb[0]) ** 2 + (la[1] - lb[1]) ** 2 + (la[2] - lb[2]) ** 2,
  );
}

function minPairwiseDeltaE(colors: RGB[]): number {
  let min = Infinity;
  for (let i = 0; i < colors.length; i++) {
    for (let j = i + 1; j < colors.length; j++) {
      const a = colors[i];
      const b = colors[j];
      if (!a || !b) continue;
      min = Math.min(min, deltaE(a, b));
    }
  }
  return min;
}

const THEMES = [
  { name: "ライト", part: lightPart, bg: "#f8f7f4" },
  { name: "ダーク", part: darkPart, bg: "#0b0c10" },
] as const;

describe("タイムラインの状態色は色相を離す（subtask 1847）", () => {
  test("キュー内＝青、結果待ち＝紫の新値を両テーマで使う", () => {
    expect(token(lightPart, "--bar-queue")).toBe("#2f6db3");
    expect(token(lightPart, "--bar-result")).toBe("#6d4fc2");
    expect(token(darkPart, "--bar-queue")).toBe("#5b93e6");
    expect(token(darkPart, "--bar-result")).toBe("#9e8cf5");
    // 対応待ちの橙と完了の灰は従来値を維持する。
    expect(token(lightPart, "--bar-waiting")).toBe("#e8480a");
    expect(token(darkPart, "--bar-waiting")).toBe("#ff6a2b");
    expect(token(lightPart, "--bar-done")).toBe("#6e6a61");
    expect(token(darkPart, "--bar-done")).toBe("#5f6270");
  });

  test("4状態の実効色は両テーマとも全ペアで ΔE 20 以上離れている", () => {
    for (const { part, bg } of THEMES) {
      const bgRgb = hex2rgb(bg);
      const doneAlpha = tokenNum(part, "--bar-done-opacity");
      const effective = [
        hex2rgb(token(part, "--bar-queue")),
        hex2rgb(token(part, "--bar-waiting")),
        hex2rgb(token(part, "--bar-result")),
        blend(hex2rgb(token(part, "--bar-done")), bgRgb, doneAlpha),
      ];
      expect(minPairwiseDeltaE(effective)).toBeGreaterThanOrEqual(20);
    }
  });

  test("完了以外のバーは地に対して 3:1 以上のコントラストがある", () => {
    for (const { part, bg } of THEMES) {
      const bgRgb = hex2rgb(bg);
      for (const name of ["--bar-queue", "--bar-waiting", "--bar-result"]) {
        expect(contrast(hex2rgb(token(part, name)), bgRgb)).toBeGreaterThanOrEqual(3);
      }
    }
  });

  test("期間外ピルの文字色はバーの地に対して 4.5:1 以上ある", () => {
    for (const { part } of THEMES) {
      const queuePill = contrast(
        hex2rgb(token(part, "--queue-pill-fg")),
        hex2rgb(token(part, "--bar-queue")),
      );
      const resultPill = contrast(
        hex2rgb(token(part, "--result-pill-fg")),
        hex2rgb(token(part, "--bar-result")),
      );
      expect(queuePill).toBeGreaterThanOrEqual(4.5);
      expect(resultPill).toBeGreaterThanOrEqual(4.5);
    }
    // App 側のピル色の決定でも結果待ちが専用トークンを使う。
    expect(appSource).toContain('"var(--result-pill-fg)"');
  });
});

describe("期間の種類は濃さの2つだけ（2026-12-12、斜線・点線・光る枠をやめた）", () => {
  const start = appSource.indexOf("export function renderTimelineTrack(");
  const block = appSource.slice(start, appSource.indexOf("// テスト用に公開", start));

  test("記録は濃い塗り、見込みは同じ色の薄い塗りで、線の種類では分けない", () => {
    expect(block).toContain("`color-mix(in srgb, ${color} 32%, transparent)`");
    expect(block).not.toContain("repeating-linear-gradient");
    expect(block).not.toContain("dotted");
    expect(block).not.toContain("dashed");
  });

  test("凡例は 記録・見込み の見本だけで、実際の描画と同じ薄さ", () => {
    const legend = appSource.slice(appSource.indexOf('aria-label="バーの色の凡例"'));
    const end = legend.indexOf("現在時刻");
    expect(legend.slice(0, end)).toContain('"color-mix(in srgb, var(--bar-queue) 32%, transparent)"');
    for (const gone of ["推定の期間（斜線）", "日付のみ（時刻未記録）", "作業中の経過（終了未記録）", "作業中（光る枠）", "記録上の期間"]) {
      expect(legend.slice(0, legend.indexOf("</div>"))).not.toContain(gone);
    }
  });
});

describe("検証グラフの経路色は色相＋明度で分ける（subtask 1847）", () => {
  test("経路色は両テーマとも新値を使う", () => {
    expect(token(lightPart, "--graph-1")).toBe("#405a8c");
    expect(token(lightPart, "--graph-2")).toBe("#7c5cbf");
    expect(token(lightPart, "--graph-3")).toBe("#b3813a");
    expect(token(lightPart, "--graph-4")).toBe("#c98a9b");
    expect(token(darkPart, "--graph-1")).toBe("#7d97c4");
    expect(token(darkPart, "--graph-2")).toBe("#a78fd6");
    expect(token(darkPart, "--graph-3")).toBe("#d0a35e");
    expect(token(darkPart, "--graph-4")).toBe("#dfa9b8");
  });

  test("セグメント同士は両テーマとも全ペアで ΔE 20 以上離れている", () => {
    for (const { part } of THEMES) {
      const segs = [1, 2, 3, 4].map((n) => hex2rgb(token(part, `--graph-${n}`)));
      expect(minPairwiseDeltaE(segs)).toBeGreaterThanOrEqual(20);
    }
  });

  test("割合文字は全セグメントで 4.5:1 以上のコントラストがある", () => {
    for (const { part } of THEMES) {
      for (const n of [1, 2, 3, 4]) {
        const c = contrast(
          hex2rgb(token(part, `--graph-${n}-fg`)),
          hex2rgb(token(part, `--graph-${n}`)),
        );
        expect(c).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test("--graph-short／--graph-wait は隣り合う色（完了・アクセント）と ΔE 15 以上離れている", () => {
    for (const { part } of THEMES) {
      const short = hex2rgb(token(part, "--graph-short"));
      const wait = hex2rgb(token(part, "--graph-wait"));
      expect(deltaE(short, hex2rgb(token(part, "--done")))).toBeGreaterThanOrEqual(15);
      expect(deltaE(wait, hex2rgb(token(part, "--accent")))).toBeGreaterThanOrEqual(15);
      expect(deltaE(short, wait)).toBeGreaterThanOrEqual(15);
    }
  });
});
