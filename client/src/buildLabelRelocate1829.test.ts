// ビルド番号表示の退避（2026-11-29、subtask 1829）の回帰テスト。
//
// 受け入れ条件：
// - 画面上部の常時表示行（ビルド {CLIENT_BUILD_ID} の単独行）は
//   初期表示から外れている。
// - ビルド番号は検証タブ末尾の「撮影用」セクションの中で確認
//   できる（旧版検知の目印としての役割は維持）。セクションは
//   出し分け（?shot=1 等）の対象外で常時出る。
// - ダミー表示中のバナー内のビルド表記は、ON の間の目印として
//   従来どおり残る。
// - ダミー表示の入口ボタンと出し分けは従来どおり（入口の場所
//   と出し分けは demoTogglePlacement.test.ts が固定）。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

describe("ビルド番号表示の退避（subtask 1829）", () => {
  test("ビルド表記は2か所だけ：ダミーバナー内と撮影用セクション内", () => {
    const hits = appSource.match(/ビルド \{CLIENT_BUILD_ID\}/g) ?? [];
    expect(hits.length).toBe(2);
    const firstAt = appSource.indexOf("ビルド {CLIENT_BUILD_ID}");
    const lastAt = appSource.lastIndexOf("ビルド {CLIENT_BUILD_ID}");
    // 1か所目はダミーバナー内（概要タブより前＝画面上部のバナー）。
    const homeAt = appSource.indexOf('{route.view === "now"');
    expect(firstAt).toBeGreaterThan(-1);
    expect(firstAt).toBeLessThan(homeAt);
    // 2か所目は検証タブ末尾の撮影用セクション内（StatsSection
    // より後、報告タブより前）。
    const statsAt = appSource.indexOf('{ name: "撮影用", body: tools },\n  ];');
    expect(statsAt).toBeGreaterThan(-1);
    const sectionAt = appSource.indexOf('aria-label="撮影用"');
    const verificationAt = appSource.indexOf('{itemsQuery.data && tab === "検証" && <BoardVerification');
    const mainEnd = appSource.indexOf("</main>", verificationAt);
    expect(verificationAt).toBeGreaterThan(statsAt);
    expect(sectionAt).toBeGreaterThan(verificationAt);
    expect(lastAt).toBeGreaterThan(sectionAt);
    expect(lastAt).toBeLessThan(mainEnd);
  });

  test("画面上部の単独行（mb-1 のビルド行）は無くなっている", () => {
    expect(appSource).not.toContain(
      '<div className="mb-1 flex items-center justify-between gap-2">',
    );
  });

  test("撮影用セクションは出し分けで丸ごと隠れない", () => {
    // セクション自体は常時出す。出し分け（demoToggleVisible）は
    // 中のダミーボタン側にだけ残っている。
    expect(appSource).toContain('aria-label="撮影用"');
    expect(appSource).toContain("demoToggleVisible && !demoMode");
    const sectionAt = appSource.indexOf('aria-label="撮影用"');
    const gateAt = appSource.indexOf("demoToggleVisible && !demoMode", sectionAt);
    // ゲートはセクション開始より後（＝セクションの中）にある。
    expect(gateAt).toBeGreaterThan(sectionAt);
  });
});
