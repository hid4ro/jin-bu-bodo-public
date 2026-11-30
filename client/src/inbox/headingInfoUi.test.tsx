// 見出しの長い説明文のシート／ⓘへの移設（見た目ラウンド第2段・
// 段5-3、仕様 §8.5、2026-11-29、subtask 1797）の回帰テスト。
//
// 受け入れ条件：
// - ⓘ は文字グリフではなく線画 SVG で描かれる（§8.2）。
// - ⓘ ボタン（閉じた状態）はボタンだけを描き、説明文は出さない。
//   説明文は InfoSheet を開いた時にだけ、見出し＋一文ずつ出る
//   （移設先から実際に開けることの担保）。
// - 移設元の見出しからは、旧い長い説明文が消えている（ソース
//   検査）。説明そのものは InfoButton の lines として残る。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { InfoButton, InfoIcon, InfoSheet } from "./ActionSheet";

const LINES = [
  "順位の上から順に取りかかる並びです。",
  "行をタップすると詳細が開きます。",
];

describe("InfoButton／InfoSheet（段5-3・§8.5）", () => {
  test("ⓘ は SVG で描かれ、文字グリフを使わない", () => {
    const html = renderToStaticMarkup(<InfoIcon size={20} />);
    expect(html).toContain("<svg");
    expect(html).toContain("<circle");
    expect(html).not.toContain("ⓘ");
  });

  test("閉じた状態ではボタンだけが出て、説明文は出ない", () => {
    const html = renderToStaticMarkup(
      <InfoButton
        label="キューの見方・操作の説明を開く"
        title="キューの見方"
        lines={LINES}
      />,
    );
    expect(html).toContain('aria-label="キューの見方・操作の説明を開く"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("<svg");
    // シートの見出し（要素の中身としての「キューの見方」）は出ない。
    expect(html).not.toContain(">キューの見方<");
    expect(html).not.toContain(LINES[0]!);
    expect(html).not.toContain('role="dialog"');
  });

  test("開くと見出しと説明文が一文ずつ出て、閉じるボタンがある", () => {
    const html = renderToStaticMarkup(
      <InfoSheet
        open
        onClose={() => {}}
        label="キューの見方・操作の説明を開く"
        title="キューの見方"
        lines={LINES}
      />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain("キューの見方");
    expect(html).toContain(LINES[0]!);
    expect(html).toContain(LINES[1]!);
    expect(html).toContain('aria-label="閉じる"');
  });

  test("InfoSheet が閉じている時は何も描かない", () => {
    const html = renderToStaticMarkup(
      <InfoSheet
        open={false}
        onClose={() => {}}
        label="キューの見方・操作の説明を開く"
        title="キューの見方"
        lines={LINES}
      />,
    );
    expect(html).toBe("");
  });
});

describe("見出しからの移設（ソース検査）", () => {
  const appSource = readFileSync(join(import.meta.dir, "..", "App.tsx"), "utf8");
  const filesSource = readFileSync(join(import.meta.dir, "FilesTab.tsx"), "utf8");
  const plansSource = readFileSync(join(import.meta.dir, "PlansTab.tsx"), "utf8");
  const reportsSource = readFileSync(
    join(import.meta.dir, "ReportsTab.tsx"),
    "utf8",
  );

  test("キュー見出しの長い説明文が消え、ⓘ に移っている（M-3）", () => {
    expect(appSource).not.toContain("「操作」から並べ替え／タップで詳細");
    expect(appSource).not.toContain("「外す」＝順位を消してキュー外へ");
    expect(appSource).toContain('label="キューの見方・操作の説明を開く"');
    expect(appSource).toContain("行をタップすると詳細が開きます。");
  });

  test("その他の案件の見出しは廃止した（重複整理 subtask 2011・A案2）", () => {
    // その他の案件はキューの並びの末尾へ統合し、見出しと ⓘ は
    // 付けない（区切りは余白だけ）。「キューに追加」の説明は
    // 行の操作シート側の補足に残る。
    expect(appSource).not.toContain('label="その他の案件の説明を開く"');
    expect(appSource).not.toContain("キュー外 {noRankOther.length}件");
    expect(appSource).not.toContain("キュー外・あなたの対応待ち");
  });

  test("アクションの見出し説明と空状態の案内が ⓘ に移っている（I-3）", () => {
    expect(appSource).not.toContain(
      "まだアクションはありません。下の欄から作れます",
    );
    expect(appSource).toContain('label="アクションの説明を開く"');
    expect(appSource).toContain("案件をまたいで束ねた作業のグループです。");
    expect(appSource).toContain("まだアクションはありません。");
  });

  test("確認タブの見出し下の重複説明が消えている", () => {
    expect(appSource).not.toContain(
      "コピーした文をチャットに貼ると、そのまま確認できます。",
    );
  });

  test("一覧の見出し説明が ⓘ に移っている（I-3）", () => {
    // 段6-5（§10.10、subtask 1801）で3表示モードを廃止し簡素な
    // 全案件リストにしたため、対象の見出しは「キュー順」から
    // 一覧そのものへ変わった。説明を ⓘ に置く要件は不変。
    expect(appSource).not.toContain("カードの▲▼でキューの並びを入れ替え");
    expect(appSource).toContain('label="一覧の説明を開く"');
  });

  test("成果物タブの見出し説明が ⓘ に移っている", () => {
    expect(filesSource).not.toContain(
      "全案件のファイルを新しい順に並べています。削除は案件の詳細から行えます。",
    );
    expect(filesSource).toContain('label="成果物ファイルの説明を開く"');
    expect(filesSource).toContain("削除は案件の詳細から行えます。");
  });

  test("予定タブ・その他の予定の見出し説明が ⓘ に移っている", () => {
    expect(plansSource).not.toContain(
      "着手予定が決まっているものです。タップすると詳細が開きます。",
    );
    expect(plansSource).toContain('label="その他の予定の説明を開く"');
  });

  test("報告タブの見出し説明が ⓘ に移り、未読の状態表示は残る", () => {
    expect(reportsSource).toContain('label="結果報告の説明を開く"');
    expect(reportsSource).toContain("全案件の報告を新しい順に並べています。");
    expect(reportsSource).toContain("未読の報告はありません。");
  });
});
