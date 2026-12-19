// subtask 2123（2026-12-01 本人✅承認）の回帰テスト。
//
// 受け入れ条件：
// - 詳細側の「次」表示（NextStepText）から紫（--next）を外す。
//   subtask 2113 で承認範囲外として残置されていた分で、本人の
//   追加承認を受けて 2113 と同じ方向へ寄せる。
// - ラベル「次」は --dim の太字で、本文は通常の文字階層で表す
//   （2113 のキュー行「次：」ラベルと同じ扱い）。
// - --accent 本体の一括変更と、結果待ちの紫灰（--result 系）は
//   引き続き範囲外で触らない。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcDir = import.meta.dir;
const appSource = readFileSync(join(srcDir, "App.tsx"), "utf8");
const themeSource = readFileSync(join(srcDir, "theme.css"), "utf8");

function blockOf(source: string, startMarker: string, endMarker: string) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

const nextStepTextBlock = blockOf(
  appSource,
  "function NextStepText({",
  "/* 対応待ちカードでの依頼内容の優先表示",
);

describe("詳細側「次」の脱紫（subtask 2123）", () => {
  test("NextStepText は --next を使わない", () => {
    expect(nextStepTextBlock).not.toContain("var(--next)");
  });

  test("「次」ラベルは --dim の太字で出す（preview／full 両方）", () => {
    // preview は従来どおりの小さいラベル、full は D1（item 69
    // subtask 1905）で見出し寸法に合わせて text-base へ上げた。
    // どちらも --dim の太字であることは変わらない。
    const plain =
      'className="block font-bold" style={{ color: "var(--dim)" }}';
    const full =
      'className="block text-base font-bold" style={{ color: "var(--dim)" }}';
    expect(nextStepTextBlock.split(plain).length - 1).toBe(1);
    expect(nextStepTextBlock.split(full).length - 1).toBe(1);
  });

  test("App.tsx 全体でも --next の使用は残っていない", () => {
    expect(appSource).not.toContain("var(--next)");
  });

  test("--accent 本体と --result 系の定義は変更していない", () => {
    // 色定義そのものは theme.css 側に残る（使う側だけを外した）。
    expect(themeSource).toContain("--next: #7c5cd6;");
    expect(appSource).toContain('color: "var(--result-label)"');
  });
});
