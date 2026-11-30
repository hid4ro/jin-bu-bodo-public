// 段6-2（見た目ラウンド第2段、仕様 §9.5／§9.6、subtask 1804）の
// 回帰テスト。
//
// 受け入れ条件：
// - 予定タブのタイムライン：凡例・バーは §4 の統一トークンの
//   意味色（--bar-*）のままで、進捗バーの凡例が「濃い帯＝進捗
//   （実績）・薄い帯＝経過の目安」の形に整備されている。
// - 検証グラフの経路色：色相による区別（青・紫・桃の直書き）を
//   やめ、トークン（--graph-1〜4、ライト／ダーク両方に定義）
//   ＋割合文字色（--graph-N-fg）へ寄せ、仮置きだった
//   --route-browser 系は廃止する。【subtask 1847、2026-11-29
//   でトークンの値自体は灰の濃淡4段から色相を離した配色へ
//   再配色した。値の検証は sub1847TimelineColors.test.ts。】
// - 検証グラフ専用の --graph-short／--graph-wait も、状態色と
//   同じ色相（青・橙）の直書きからグラフ専用色へ寄せる。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcDir = import.meta.dir;
const appSource = readFileSync(join(srcDir, "App.tsx"), "utf8");
const themeSource = readFileSync(join(srcDir, "theme.css"), "utf8");

const darkStart = themeSource.indexOf("@media (prefers-color-scheme: dark)");
const lightPart = themeSource.slice(0, darkStart);
const darkPart = themeSource.slice(darkStart);

function blockOf(source: string, startMarker: string, endMarker: string) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  return source.slice(start, end);
}

describe("検証グラフの経路色のトークン化（段6-2・§9.6）", () => {
  test("経路色は --graph-1〜4 のトークンを ROUTE_ORDER 順に使う", () => {
    const block = blockOf(
      appSource,
      "const ROUTE_SHARE_COLORS",
      "const ROUTE_SHARE_TEXT_COLORS",
    );
    expect(block).toContain('"直接": "var(--graph-1)"');
    expect(block).toContain('"サブエージェント": "var(--graph-2)"');
    expect(block).toContain('"ブラウザ": "var(--graph-3)"');
    expect(block).toContain('"ぴーたん": "var(--graph-4)"');
    // 旧来の色相の直書き（青・紫・桃）は経路色に残っていない。
    for (const hex of ["#3b82f6", "#8b5cf6", "#ec4899"]) {
      expect(block).not.toContain(hex);
    }
  });

  test("割合文字色は全経路ぶん --graph-N-fg で指定する", () => {
    const block = blockOf(
      appSource,
      "const ROUTE_SHARE_TEXT_COLORS",
      "/** 合計100%の積み上げ帯グラフ",
    );
    for (const n of [1, 2, 3, 4]) {
      expect(block).toContain(`var(--graph-${n}-fg)`);
    }
  });

  test("仮置きだった --route-browser 系は App／テーマのどちらにも残っていない", () => {
    expect(appSource).not.toContain("--route-browser");
    expect(themeSource).not.toContain("--route-browser:");
    expect(themeSource).not.toContain("--route-browser-fg:");
  });

  test("--graph-1〜4 と --graph-N-fg はライト／ダークの両方に定義がある", () => {
    for (const part of [lightPart, darkPart]) {
      for (const n of [1, 2, 3, 4]) {
        expect(part).toContain(`--graph-${n}:`);
        expect(part).toContain(`--graph-${n}-fg:`);
      }
    }
  });

  test("ダークの経路色は subtask 1847 の色相配色（#7d97c4／#d0a35e／#dfa9b8）を含む", () => {
    expect(darkPart).toContain("--graph-1: #7d97c4;");
    expect(darkPart).toContain("--graph-3: #d0a35e;");
    expect(darkPart).toContain("--graph-4: #dfa9b8;");
  });

  test("--graph-short／--graph-wait は状態色の直書きではなくグラフ専用色にする", () => {
    expect(lightPart).toContain("--graph-short: #527a8c;");
    expect(lightPart).toContain("--graph-wait: #a08b62;");
    expect(darkPart).toContain("--graph-short: #79b4cc;");
    expect(darkPart).toContain("--graph-wait: #c2ab7d;");
    for (const hex of ["#1d4ed8", "#c2410c", "#60a5fa", "#fb923c"]) {
      expect(themeSource).not.toContain(`--graph-short: ${hex};`);
      expect(themeSource).not.toContain(`--graph-wait: ${hex};`);
    }
  });
});

describe("予定タブの意味色と進捗バーの凡例（段6-2・§9.5）", () => {
  test("タイムラインの凡例は --bar-* の意味色で、ラベルと対応している", () => {
    const block = blockOf(
      appSource,
      'aria-label="バーの色の凡例"',
      'aria-label="日付と現在時刻（日本時間）"',
    );
    expect(block).toContain('{ label: "キュー内", bar: "var(--bar-queue)" }');
    expect(block).toContain('{ label: "対応待ち", bar: "var(--bar-waiting)" }');
    expect(block).toContain('{ label: "結果待ち", bar: "var(--bar-result)" }');
    expect(block).toContain('{ label: "完了", bar: "var(--bar-done)" }');
  });

  test("進捗バーの凡例は濃い帯＝進捗（実績）・薄い帯＝経過の目安の形", () => {
    expect(appSource).toContain("濃い帯＝進捗（実績）・薄い帯＝経過の目安");
  });
});
