// 段7最終検品（subtask 1811）の回帰テスト：ヒーローカード上の
// 様式①アイコンボタン（⋯）のコントラスト。
//
// 発端：.vis-hero-card は --text を白（#ffffff）へ上書きするが
// --surface-raised は :root の値（ライト #ffffff）のままだった
// ため、IconButton（bg=var(--surface-raised)、
// color=var(--text)）がライトテーマで白地に白ドットになり、
// ⋯ アイコンが見えなくなっていた（実測：計算済みスタイルで
// bg rgb(255,255,255)／color rgb(255,255,255)。ダークは地が
// #222530 で見えていた）。
//
// 受け入れ条件：
// - .vis-hero-card のスコープ内で --surface-raised が濃色側の
//   値（ヒーローの濃い橙の半透明）へ上書きされている。
// - 質問カード（.vis-question-card）は --surface-raised を
//   #ffffff へ戻す既存の上書きを維持する（影響範囲の限定）。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const themeSource = readFileSync(join(import.meta.dir, "theme.css"), "utf8");

function scopeBlock(source: string, selector: string): string {
  const start = source.indexOf(selector);
  expect(start).toBeGreaterThanOrEqual(0);
  const open = source.indexOf("{", start);
  const close = source.indexOf("\n}", open);
  return source.slice(open, close);
}

describe("ヒーロー上のアイコンボタンのコントラスト（subtask 1811）", () => {
  test(".vis-hero-card が --surface-raised を濃色へ上書きする", () => {
    const hero = scopeBlock(themeSource, ".vis-hero-card {");
    expect(hero).toContain("--surface-raised: rgba(122, 32, 0, 0.35);");
    // 前提の確認：ヒーローは --text を白へ寄せている（この非対称が
    // バグの原因だった）。
    expect(hero).toContain("--text: #ffffff;");
  });

  test("質問カードは --surface-raised を白へ戻す上書きを維持する", () => {
    const question = scopeBlock(
      themeSource,
      ".vis-hero-card .vis-question-card {",
    );
    expect(question).toContain("--surface-raised: #ffffff;");
  });
});
