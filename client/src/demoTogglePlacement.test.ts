// スクショ用ダミー表示の入口の退避（見た目ラウンド第2段・段5-4、
// 仕様 §10.9、2026-11-29、subtask 1798）の回帰テスト。
//
// 受け入れ条件：
// - ON にするボタン（toggleDemoMode(true)）は App.tsx に1か所だけ
//   残り、その場所は検証タブの中（StatsSection より後＝検証タブの
//   末尾）である。画面上部（バナー／ビルド表示の並び）には無い。
// - 出し分けの条件（demoToggleVisible、?shot=1 等）と、ダミー表示
//   中のバナーの「実データに戻る」（toggleDemoMode(false)）は従来
//   どおり残っている（挙動は変えず、入口の場所だけを移した）。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

describe("スクショ用ダミー表示の入口（段5-4・§10.9）", () => {
  test("ON にするボタンは1か所だけで、検証タブの末尾にある", () => {
    const onCalls = appSource.match(/toggleDemoMode\(true\)/g) ?? [];
    expect(onCalls.length).toBe(1);
    const buttonAt = appSource.indexOf(
      'aria-label="スクショ用ダミーデータ表示に切り替える"',
    );
    expect(buttonAt).toBeGreaterThan(-1);
    // 検証タブの「詳しい数字」の最後の行（撮影用）の中身として渡す。
    const lastRow = appSource.indexOf('{ name: "撮影用", body: tools },\n  ];');
    expect(lastRow).toBeGreaterThan(-1);
    expect(appSource.indexOf('aria-label="撮影用"')).toBeLessThan(buttonAt);
    const verificationAt = appSource.indexOf('{itemsQuery.data && tab === "検証" && <BoardVerification');
    const mainEnd = appSource.indexOf("</main>", verificationAt);
    expect(buttonAt).toBeGreaterThan(verificationAt);
    expect(buttonAt).toBeLessThan(mainEnd);
    // ラベル文言は従来どおり。
    expect(appSource).toContain("📷 スクショ用ダミー表示");
  });

  test("画面上部（バナーの並び）にボタンは無い", () => {
    // 【subtask 1829 で前提を更新】画面上部の常時ビルド表示行は
    // 検証タブ末尾へ移設したため、上部の目印はダミーバナー側の
    // 表記で取る（ビルド番号の位置の受け入れ条件は
    // buildLabelRelocate1829.test.ts が固定する）。
    const bannerAt = appSource.indexOf("ダミーデータ表示中（スクショ用）");
    expect(bannerAt).toBeGreaterThan(-1);
    const buttonAt = appSource.indexOf(
      'aria-label="スクショ用ダミーデータ表示に切り替える"',
    );
    // 上部の範囲（バナー開始〜概要タブ開始）にボタンが無いこと。
    const homeAt = appSource.indexOf('{route.view === "now"');
    expect(homeAt).toBeGreaterThan(bannerAt);
    expect(buttonAt).toBeGreaterThan(homeAt);
  });

  test("出し分けと戻る手段は従来どおり残っている", () => {
    // パラメータによる出し分け（?shot=1 / ?demo=1 / ?screenshot=1）。
    expect(appSource).toContain('params.get("shot") === "1"');
    expect(appSource).toContain("demoToggleVisible && !demoMode");
    // ダミー表示中のバナーと「実データに戻る」。
    expect(appSource).toContain("ダミーデータ表示中（スクショ用）");
    expect(appSource).toContain("toggleDemoMode(false)");
    expect(appSource).toContain(
      'aria-label="ダミー表示をやめて実データに戻る"',
    );
    // 端末に覚えるキーと URL パラメータでの開始も従来どおり。
    expect(appSource).toContain('DEMO_MODE_KEY = "jin-bu-bodo:demo-mode"');
  });
});
