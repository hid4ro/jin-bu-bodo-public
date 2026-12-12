// 段6-5（見た目ラウンド第2段、仕様 §9.9／§10.10、subtask 1801）の
// 回帰テスト：一覧（内部ビュー）の簡素化と、段6全体の確定形。
//
// 受け入れ条件：
// - 一覧は「状態フィルタ＋検索つきの簡素な全案件リスト」にする
//   （本人の決定2、§10.10）。3表示モード（カテゴリ別／状態別／
//   キュー順）とカテゴリ絞り込み（多段フィルタ）は廃止し、
//   フィルタは状態の1段だけにする。フォームは見出しの ⓘ へ畳む。
// - 全案件（順位なし・完了・非表示を含む）への到達手段を残す：
//   非表示は従来のトグル、カテゴリは検索の対象に含める。
// - アクションの作成・編集は概要タブの ActionGroupsSection が
//   受け皿。一覧側に複製を置かない。
// - 並びは単一：状態順（なし→対応待ち→結果待ち→完了）→順位順
//   （caseRows）。行は段6-3で統一した ItemCard。
// - 段6の確定形が崩れていないこと：一覧への導線は検証タブ末尾
//   のテキストリンク1つ（§9.4）。下部タブバーは重複整理
//   （subtask 2011、E案2）で廃止した。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcDir = import.meta.dir;
const appSource = readFileSync(join(srcDir, "App.tsx"), "utf8");

describe("一覧の簡素化（段6-5・§10.10）", () => {
  test("3表示モードの状態と切替ボタンが無い", () => {
    expect(appSource).not.toContain("viewMode");
    expect(appSource).not.toContain("setViewMode");
    expect(appSource).not.toContain('"カテゴリ別" | "状態別" | "キュー順"');
  });

  test("カテゴリ絞り込み（多段フィルタ）が無い", () => {
    expect(appSource).not.toContain("catFilter");
    expect(appSource).not.toContain("setCatFilter");
    expect(appSource).not.toContain("categoryOptions");
    expect(appSource).not.toContain("カテゴリで絞り込み");
  });

  test("グループ分けメモ（カテゴリ別・状態別）が無い", () => {
    expect(appSource).not.toContain("const groups = useMemo");
    expect(appSource).not.toContain("const statusGroups = useMemo");
    expect(appSource).not.toContain("CollapsibleList");
  });

  test("検索は案件名・カテゴリ・本文を状態フィルタと併用する", () => {
    const past = readFileSync(join(import.meta.dir, "inbox/PastTab.tsx"), "utf8");
    expect(past).toContain('aria-label="さがす"');
    expect(appSource).toContain("const [listQuery, setListQuery] = useState");
    expect(appSource).toContain(
      "matchesPastQuery(listQuery, item.title, item.category",
    );
    expect(appSource).toContain("matchesFilter(item, filter, now)");
  });

  test("フィルタは状態の1段（FILTERS）だけが残る", () => {
    expect(appSource).toContain("const FILTERS: Filter[]");
    expect(appSource).toContain("{FILTERS.map((value) =>");
  });

  test("非表示案件への到達手段（トグル）が残る", () => {
    expect(appSource).toContain("非表示 {hiddenItems.length}件");
    expect(appSource).toContain("setShowHidden(!showHidden)");
  });

  test("一覧の描画は caseRows の単一リストだけ", () => {
    const maps = appSource.match(/caseRows\.map/g) ?? [];
    expect(maps.length).toBe(1);
    expect(appSource).toContain("lastMove(b) - lastMove(a)");
    expect(appSource).toContain('<div className="list" aria-label="全案件"');
  });

  test("状態と件数は案件の絞り込みに畳む", () => {
    expect(appSource).toContain("<summary>案件の絞り込み</summary>");
    expect(appSource).toContain('baseItems.length : counts[value]');
  });

  test("アクション（サブタスクの束）は画面から外した（2026-12-12、使わないため）", () => {
    expect(appSource).not.toContain("<ActionGroupsSection");
    expect(appSource).not.toContain("アクション：なし");
    expect(appSource).not.toContain("⚑");
  });

  test("要約帯の結果待ちチップ導線は廃止し、一覧の結果待ちフィルタは残る（subtask 1840）", () => {
    // 2026-11-29 本人決定：上部の「結果待ち ◯件」チップ表示は
    // 丸ごと削除した（導線 onOpenResult も廃止）。
    expect(appSource).not.toContain("onOpenResult");
    // 一覧側の「結果待ち」フィルタ自体は残す（状態フィルタは
    // STATUS_ORDER 由来で「結果待ち」を含む）。
    expect(appSource).toContain(
      'const FILTERS: Filter[] = ["全部", ...STATUS_ORDER, "なし", "止まってる"]',
    );
    expect(appSource).toContain("onClick={() => setFilter(value)}");
  });
});

describe("B+ の案件一覧", () => {
  test("これまでの案件は専用の URL から開ける", () => {
    expect(appSource).toContain('"past/cases": "一覧"');
    expect(appSource).toContain("<PastTab");
  });

  test("一覧の案件を開くと共通の案件ページを使う", () => {
    expect(appSource).toContain("onClick={() => openItem(item.id)}");
    expect(appSource).toContain("<BoardCase key={caseId} item={selectedCase}");
  });
});
