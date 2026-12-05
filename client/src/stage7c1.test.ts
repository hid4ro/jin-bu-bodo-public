// 段7-C-1（見た目ラウンド第2段、仕様 §10.15、subtask 1813）の
// 回帰テスト：「動き」。本人の希望（2026-11-29）で、目につく
// 要素には基本的に全部アニメーションを付ける段。
//
// 受け入れ条件：
// - 7C-1：済確定で円形フィル（clip-path: circle、約260ms）＋
//   チェック描画（約200ms）が再生され、保存成功時のみ・
//   パネルは再生後に閉じる（deferClose）。回答シートの送信
//   成功表示にも描画チェックが付く。
// - 7C-2：進捗数字は AnimatedNumber でカウントアップし、
//   フィルには光の流れ（.vis-fill-shine）が付く。
// - 7C-3：肖像のパルスリング（約2.4s）は段7-A-3 で実装済み。
// - 7C-4：タブ画面には入場アニメーション（.vis-screen-enter）、
//   シートには開閉アニメーション、キューには並べ替え FLIP
//   （ドラッグ確定時は除外）が付く。要約バーの scaleX 伸長は
//   subtask 2309 のバー全廃で廃止した。
// - prefers-reduced-motion ではこの段の動きを止める。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const themeSource = readFileSync(join(import.meta.dir, "theme.css"), "utf8");
const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");
const homeSource = readFileSync(
  join(import.meta.dir, "inbox/Home.tsx"),
  "utf8",
);
const sheetSource = readFileSync(
  join(import.meta.dir, "inbox/ActionSheet.tsx"),
  "utf8",
);

describe("済確定の祝福（7C-1）", () => {
  test("円形フィルとチェック描画のキーフレームが theme にある", () => {
    expect(themeSource).toContain("@keyframes vis-done-fill");
    expect(themeSource).toContain("clip-path: circle(75% at 50% 50%)");
    expect(themeSource).toContain("@keyframes vis-done-check");
    expect(themeSource).toContain(".vis-done-check-path");
  });

  test("確定は保存成功時のみ祝福し、閉じは遅らせる", () => {
    expect(appSource).toContain("const confirmDone = () => {");
    expect(appSource).toContain(
      'savePendingResponse("done", { deferClose: true })',
    );
    expect(appSource).toContain('className="vis-done-fill absolute inset-0"');
    // 保存失敗時は false が返り、祝福も閉じも起きない。
    expect(appSource).toContain("return false;");
  });

  test("回答シートの送信成功表示にも描画チェックが付く", () => {
    const sentBlock = appSource.slice(
      appSource.indexOf("if (sent) {"),
      appSource.indexOf("if (sent) {") + 1600,
    );
    expect(sentBlock).toContain("vis-done-check-path");
    expect(sentBlock).toContain("回答を送りました");
  });
});

describe("カウントアップと光の流れ（7C-2）", () => {
  test("AnimatedNumber が 450ms の補間で定義されている", () => {
    expect(appSource).toContain("function AnimatedNumber(");
    expect(appSource).toContain("const duration = 450;");
  });

  test("ライブ面とサブタスクの進捗数字がカウントアップする", () => {
    expect(appSource).toContain("<AnimatedNumber value={pct} />");
    expect(appSource).toContain("vis-live-fill vis-fill-shine");
    expect(appSource).toContain("shine");
  });

  test("光の流れは transform 方式（レイアウトを揺らさず、再描画も伴わない）", () => {
    // subtask 1835：background-position 方式はフレームごとの
    // 再描画でスクロールをカクつかせたため、コンポジタ合成
    // できる transform 方式へ変更した。
    expect(themeSource).toContain("@keyframes vis-shine-sweep");
    expect(themeSource).toContain("transform: translateX(100%)");
    expect(themeSource).not.toContain("background-position-x: 115%");
    expect(themeSource).toContain(".vis-fill-shine::after");
  });

  test("スクロール中は常時アニメーションを止める（subtask 1835）", () => {
    expect(themeSource).toContain(':root[data-scrolling="true"] .vis-avatar-ring');
    expect(themeSource).toContain("animation-play-state: paused");
    expect(appSource).toContain('setAttribute("data-scrolling", "true")');
  });
});

describe("出現・遷移・シート・並べ替え（7C-4）", () => {
  test("要約バーは subtask 2309 で全廃された（旧 7C-4 のバー伸長は廃止）", () => {
    // 【subtask 2309、2026-12-05】数字下の色バーは全廃したため、
    // バーの scaleX 伸長（vis-bar-grow／vis-bar-anim）は残らない。
    // 代替のタップ時フィードバックは .vis-band-cell が担う。
    expect(themeSource).not.toContain("vis-bar-grow");
    expect(themeSource).not.toContain(".vis-bar-anim");
    expect(homeSource).not.toContain("vis-bar-anim");
    expect(themeSource).toContain(".vis-band-cell:active");
  });

  test("画面遷移の入場クラスがタブ側に付いている", () => {
    expect(themeSource).toContain("@keyframes vis-screen-in");
    expect(appSource).toContain('className="vis-screen-enter"');
    expect(appSource).toContain(
      '<section aria-label="対応待ちの確認" className="vis-screen-enter">',
    );
  });

  test("シートは開閉アニメーションを持ち、閉じは退場後に外れる", () => {
    expect(themeSource).toContain("@keyframes vis-sheet-in");
    expect(themeSource).toContain("@keyframes vis-sheet-out");
    expect(sheetSource).toContain("vis-sheet-panel-out");
    expect(sheetSource).toContain("vis-sheet-backdrop");
    expect(sheetSource).toContain("setClosing(true)");
  });

  test("キューの並べ替え FLIP：行に flip-key、ドラッグ確定は除外", () => {
    expect(appSource).toContain("data-flip-key={item.id}");
    expect(appSource).toContain("queueFlipSkip");
    expect(appSource).toContain(
      "if (skipKeysRef?.current.has(key)) continue;",
    );
  });
});

describe("動きを減らす設定への配慮（7C-4）", () => {
  test("段7-C-1 の動きは reduced-motion で止まる", () => {
    const reducedBlocks = themeSource.split(
      "@media (prefers-reduced-motion: reduce)",
    );
    const joined = reducedBlocks.slice(1).join("");
    expect(joined).toContain(".vis-done-fill");
    expect(joined).toContain(".vis-sheet-panel");
    expect(joined).toContain(".vis-screen-enter");
    expect(joined).toContain(".vis-fill-shine::after");
  });

  test("シートの退場待ちも reduced-motion では即時に閉じる", () => {
    expect(sheetSource).toContain(
      'window.matchMedia("(prefers-reduced-motion: reduce)").matches',
    );
  });
});
