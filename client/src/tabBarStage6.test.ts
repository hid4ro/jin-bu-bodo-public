// 下部タブバーの回帰テスト。
//
// 【重複整理 subtask 2011、本人決定 E案2 で確定形を変更】
// 下部タブバー（段6-1 で 概要／報告／成果物 の3枠に確定していた
// もの）は廃止した。画面移動はホームの章レール（下端バー）と
// 各章の入口に一本化し、報告・成果物も確認・一覧・検証・予定と
// 同じ内部ビューとして章から開く（戻る導線は各ビューの先頭の
// 戻るボタン）。このファイルは「バーが無いこと」と、内部ビュー
// としての受け皿が残っていることを固定する。
// - 上部の入口ボタン行（「ほかの画面：一覧／検証」）は全画面から
//   廃止する。一覧への導線は検証タブ末尾のテキストリンク1つ
//   （§9.4）に限定する。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcDir = import.meta.dir;
const appSource = readFileSync(join(srcDir, "App.tsx"), "utf8");
const homeSource = readFileSync(join(srcDir, "inbox/Home.tsx"), "utf8");
const otherScreensSource = readFileSync(
  join(srcDir, "inbox/OtherScreens.tsx"),
  "utf8",
);
const tabShellSources = [
  readFileSync(join(srcDir, "inbox/ReportsTab.tsx"), "utf8"),
  readFileSync(join(srcDir, "inbox/PlansTab.tsx"), "utf8"),
  readFileSync(join(srcDir, "inbox/FilesTab.tsx"), "utf8"),
];

describe("下部タブバーの廃止（重複整理 subtask 2011・E案2）", () => {
  test("バー本体とタブ項目が App.tsx に無い", () => {
    expect(appSource).not.toContain('aria-label="表示タブ"');
    expect(appSource).not.toContain('role="tablist"');
    expect(appSource).not.toContain('{ key: "概要", label: "概要"');
    expect(appSource).not.toContain('{ key: "報告", label: "報告"');
    expect(appSource).not.toContain('{ key: "成果物", label: "成果物"');
    expect(appSource).not.toContain("<t.icon size={20} />");
  });

  test("タブバーのドット（作業中・未読）は要約帯へ一本化し残っていない", () => {
    expect(appSource).not.toContain("tabbar-working-dot");
    expect(appSource).not.toContain("hasWorkingItems");
    expect(appSource).not.toContain("hasUnreadReports");
  });

  test("報告・成果物は章から開く内部ビューとして残っている", () => {
    // 報告はホーム第4章の入口（onOpenReportsTab）から開く。
    expect(appSource).toContain('onOpenReportsTab={() => setTab("報告")}');
    expect(homeSource).toContain("onOpenReportsTab");
    // 成果物はホーム第5章の入口（onOpenFiles）から開く。
    expect(appSource).toContain('onOpenFiles={() => setTab("成果物")}');
    // どちらのビューも先頭に戻る導線を持つ。
    expect(appSource).toContain('{tab === "報告"');
    expect(appSource).toContain('{tab === "成果物"');
  });

  test("横断の成果物ビューは内部ビューとして残っている", () => {
    expect(appSource).toContain('{tab === "成果物"');
    expect(appSource).toContain("<InboxFilesTab");
  });

  test("上部の入口行（ほかの画面）は全画面から消えている", () => {
    // 【subtask 1992 で更新】Home の onOpenList／onOpenValidation は
    // 第5章「案件と検証」の入口として正規に存在する（旧・上部の
    // 入口ボタン行とは別物）。旧行の不在は、行そのものだった
    // InboxOtherScreens が定義・使用とも無いことで固定する。
    // 第5章の入口は Home 側に正規に存在する。
    expect(homeSource).toContain("onOpenList");
    expect(homeSource).toContain("onOpenValidation");
    expect(otherScreensSource).not.toContain(
      "export function InboxOtherScreens",
    );
    for (const source of tabShellSources) {
      expect(source).not.toContain("<InboxOtherScreens");
      expect(source).not.toContain("onOpenValidation");
    }
  });

  test("一覧への導線は検証タブ末尾のテキストリンク1つだけ", () => {
    const linkCalls = appSource.match(/aria-label="一覧を開く"/g) ?? [];
    expect(linkCalls.length).toBe(1);
    const linkAt = appSource.indexOf('aria-label="一覧を開く"');
    const statsAt = appSource.indexOf("<StatsSection");
    expect(statsAt).toBeGreaterThan(-1);
    expect(linkAt).toBeGreaterThan(statsAt);
    const reportsAt = appSource.indexOf('{tab === "報告"');
    expect(reportsAt).toBeGreaterThan(-1);
    expect(linkAt).toBeLessThan(reportsAt);
    expect(appSource).toContain("全案件の一覧を開く");
  });
});
