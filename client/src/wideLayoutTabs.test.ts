// ワイド骨格を使うタブの判定（抜本改修 stage 2、subtask 451）の
// 回帰テスト。受け入れ条件：
// - stage 1 のいまタブに加え、対応待ち（確認）・ガント（タイムライン）・
//   検証タブがワイド骨格（lg:max-w-6xl）を使う。
// - 報告・一覧タブは stage 2 の対象外で、従来の max-w-3xl のまま。
// - INBOX化ステージ1（subtask 449）：タブキーを INBOX の4枠へ再編
//   （いま→概要、タイムライン→予定）。確認・一覧・検証は下部バー
//   には出ない内部ビューとして残る。成果物タブは一覧と同じ単純な
//   リストのため max-w-3xl のまま。
// - 知らないタブ名はワイドにしない。
// - 本体と下部タブバーは同じ wideLayoutContainerClass を使うため幅が
//   食い違わない（レビュー第1回指摘5の対応）。lg は Tailwind の
//   ブレークポイント＝1024px。
// - 本体と下部バーの幅の一致は、App.tsx のソースを読んで両方の
//   呼び出し箇所が wideLayoutContainerClass(tab) を使っていることを
//   検証する（レビュー第2回低3の対応：同じ関数を2回呼ぶだけの検証
//   では、片方の呼び出しが変わっても通ってしまうため）。
// - stage 2 の残り（既知の問題の修正、subtask 451）：ワイド時に
//   行をはみ出す箇所は、break-words で行内に収める。min-w-0 だけでは
//   折り返せない単語の最小内容幅で縮まない（レビュー第3回の教訓）。
//   対象はキュー行の案件名・作業中サブタスク名・「次」本文と、
//   検証タブ「その他の確認」カードの案件名。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isWideLayoutTab, wideLayoutContainerClass } from "./wideLayoutTabs";

describe("isWideLayoutTab", () => {
  test("stage 1 のいまタブ（INBOXでは概要）はワイド骨格を使う", () => {
    expect(isWideLayoutTab("概要")).toBe(true);
  });

  test("stage 2：対応待ち（確認）タブはワイド骨格を使う", () => {
    expect(isWideLayoutTab("確認")).toBe(true);
  });

  test("stage 2：ガント（タイムライン）タブ（INBOXでは予定）はワイド骨格を使う", () => {
    expect(isWideLayoutTab("予定")).toBe(true);
  });

  test("stage 2：検証タブはワイド骨格を使う", () => {
    expect(isWideLayoutTab("検証")).toBe(true);
  });

  test("B+：これまでの報告も見出しが動かないようワイド骨格を使う", () => {
    expect(isWideLayoutTab("報告")).toBe(true);
  });

  test("B+：これまでの一覧も見出しが動かないようワイド骨格を使う", () => {
    expect(isWideLayoutTab("一覧")).toBe(true);
  });

  test("B+：これまでの成果物も見出しが動かないようワイド骨格を使う", () => {
    expect(isWideLayoutTab("成果物")).toBe(true);
  });

  test("知らないタブ名はワイドにしない", () => {
    expect(isWideLayoutTab("その他")).toBe(false);
  });
});

describe("wideLayoutContainerClass", () => {
  test("ワイド対象タブは lg（1024px）以上で max-w-6xl まで広がる", () => {
    for (const tab of ["概要", "確認", "予定", "検証", "報告", "一覧", "成果物"]) {
      expect(wideLayoutContainerClass(tab)).toBe("max-w-3xl lg:max-w-6xl");
    }
  });

  test("対象外タブは 1024px をまたいでも max-w-3xl のまま", () => {
    for (const tab of ["その他"]) {
      expect(wideLayoutContainerClass(tab)).toBe("max-w-3xl");
    }
  });

  test("App.tsx の本体（main）の幅は B+ の .bplus-main で決め、wideLayoutContainerClass は呼ばない", () => {
    // B+ の作り直し（2026-12-10）：本体の幅と左右の余白はモックの .wrap と同じ
    // （最大 1240px、左右は 4vw か 16px の大きい方）。タブごとの幅の出し分けは無い。
    const source = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");
    expect(source).not.toContain("wideLayoutContainerClass");
    expect(source).toContain('className="bplus-main"');
    const css = readFileSync(join(import.meta.dir, "inbox/board-progress.css"), "utf8");
    const main = css.match(/\.bplus-main \{[^}]*\}/)?.[0] ?? "";
    expect(main).toContain("max-width: 1240px;");
    expect(main).toContain("max(4vw, 16px");
  });
});

describe("ワイド時のはみ出し防止（stage 2 の残り）", () => {
  // stage 2 の既知の問題：いまタブのキュー行の長い案件名が右の詳細
  // ペインへはみ出していた。同じ欠陥の残りを、App.tsx のソースを読んで
  // break-words の有無で検証する（DOM ハーネスは不要）。
  const source = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

  test("キュー行の案件名は break-words で行内に収まる", () => {
    // 段7-A-2（§10.4）：段4の「先頭行だけ font-extrabold」の
    // 出し分けは特大カードと一緒に廃止し、全行 font-bold の
    // 固定クラスに戻した。break-words はクラス内に残る。
    // sub 2017（2026-11-30 Claude案 回答①）：タイトルは
    // 最大2行（line-clamp-2）にする。
    expect(source).toContain(
      'className="block break-words text-base font-bold leading-snug text-[var(--text)] line-clamp-2"',
    );
    expect(source).not.toContain("workingLead");
  });

  test("キュー行に作業中サブタスク名は出ない（subtask 1827）", () => {
    // 段7-A-2／subtask 1824 の時点では、キュー行の作業中サブタスク
    // 名のはみ出し防止がこのテストの対象だった。subtask 1827
    // （2026-11-29 本人指示「二重すぎ。色だけでいい」）でキュー行
    // の作業中表示は色＋担当アイコンだけになり、サブタスク名
    // 自体を行に出さなくなったため、行側のはみ出し要因は消えた。
    // 作業文の折り返しは「いま動いている人」のタイル側
    // （line-clamp-2）が担う。
    expect(source).not.toContain("<QueueRowWorkingFaces");
    expect(source).not.toContain("<QueueRowWorkingSub");
  });

  test("キュー行の「次」本文は break-words で行内に収まる", () => {
    // 段4：「次」本文は 2行省略（line-clamp-2）を足したが、
    // break-words は残る。
    expect(source).toContain(
      'className="line-clamp-2 block whitespace-pre-wrap break-words"',
    );
  });

  test("検証タブ「その他の確認」カードの案件名は break-words で行内に収まる", () => {
    expect(source).toContain(
      'className="min-w-0 break-words font-bold text-[var(--text)]"',
    );
    expect(source).not.toContain(
      'className="min-w-0 font-bold text-[var(--text)]"',
    );
  });
});
