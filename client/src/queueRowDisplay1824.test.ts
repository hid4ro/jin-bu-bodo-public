// subtask 1824（最終検品 sub 1811 の残差1・4＋本人の追加希望）の
// 回帰テスト。
//
// 受け入れ条件：
// 1. 進捗バーの凡例キャプション「濃い帯＝進捗（実績）・薄い帯＝
//    経過の目安」は、詳細側などの SubtaskProgress に残る。
//    キューの見出しの ⓘ（「キューの見方」シート）では、キュー行に
//    出る実績と目安を説明する。
// 2. 【subtask 2013 で置き換え】確認依頼のライフサイクル文は、
//    当初はヒーロー案件の行でのみ出さない出し分け（1824）だった
//    が、重複整理（三者一致2・6＋本人決定 C案1）でキュー行からは
//    全面廃止し、詳細（QueueDetail）へ集約した。「次」（next_step
//    表示）も同様に行から外し、詳細にだけ残す。ItemCard の
//    compact（対応待ちカード、subtask 2007 の A1 表示）は対象外
//    で残す。
//    【C1（subtask 1904）で置き換え】「次」は1行だけ行へ戻した
//    （三者面談の統合確定＋2026-11-29 本人決定）。ライフサイクル
//    文と「応答を取り消す」は引き続き詳細だけ。行の「次」は
//    NextStepText ではなく1行表示（先頭行＋truncate）にする。
// 3. 「いま動いている人」の「作業中の担当割り当て N件」は、
//    グループ見出しだけに一本化され、h2 横の注記は無い。
// 4. 【subtask 1827 で置き換え】当初はキュー行の作業中表示を
//    ライブ面タイルと同じ部品・視覚言語に寄せたが、本人が実機を
//    見て「二重すぎ。色だけでいい」と指示したため、キュー行の
//    作業中表示は色＋担当アイコンだけに絞った（QueueRowWorkingSub
//    は廃止）。現在の受け入れ条件は
//    queueWorkingColorOnly1827.test.ts 側で固定する。
//    【sub 2017（2026-12-06、2026-11-30 くろにゃん案 回答①）で
//    置き換え】作業中行の最下段は顔＋バーの1人1段の行になり、
//    バーは太さ6・角丸・#9DB86A／#38422D のフラットな色へ変わった。
//    待ち行にはバーを出さない（下の「キュー行の進捗バー」で固定）。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

function blockOf(source: string, startMarker: string, endMarker: string) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

const queueRowBlock = blockOf(
  appSource,
  "function QueueRowView(",
  "const QueueRow = memo",
);
const workingFacesBlock = blockOf(
  appSource,
  "function QueueRowWorkingFaces(",
  "// 成果物ファイル一覧の表示順",
);
const subtaskProgressBlock = blockOf(
  appSource,
  "function SubtaskProgress({",
  "function QueueRowWorkingFaces(",
);
const nowNextBlock = blockOf(
  appSource,
  "function NowNext(",
  "function ReservePoolSheet(",
);
const peopleStripBlock = blockOf(
  appSource,
  "function PeopleStrip(",
  "function usePrefersReducedMotion(",
);

const LEGEND = "濃い帯＝進捗（実績）・薄い帯＝経過の目安";

describe("凡例キャプションの移設（残差1）", () => {
  test("キュー行と作業中表示に凡例キャプションは出ない", () => {
    expect(queueRowBlock).not.toContain(LEGEND);
    expect(workingFacesBlock).not.toContain(LEGEND);
  });

  test("キューの見方では進捗の目安を説明する", () => {
    expect(nowNextBlock).toContain("キューの見方");
    // キューは単色バーになり、未記録時は同じバーで目安を表示する。
    expect(nowNextBlock).toMatch(/進捗[^\n]*目安/);
    expect(nowNextBlock).not.toContain(LEGEND);
  });

  test("詳細側の SubtaskProgress では凡例は従来どおり出る", () => {
    expect(subtaskProgressBlock).toContain(LEGEND);
  });
});

describe("ライフサイクル文と「次」の詳細集約（subtask 2013）", () => {
  const queueDetailBlock = blockOf(
    appSource,
    "function QueueDetail(",
    "type QueueRowProps = {",
  );
  const itemCardBlock = blockOf(
    appSource,
    "export function ItemCard({",
    "export function waitingResolvedKeepCandidates(",
  );

  test("キュー行は確認依頼のライフサイクル状態行を描かない", () => {
    // 状態行（「確認依頼：応答待ち／完了…」）と、その部品が持つ
    // 「応答を取り消す」は詳細へ集約し、行には出さない。
    expect(queueRowBlock).not.toContain("<WaitingLifecycleDisplay");
    expect(queueRowBlock).not.toContain("<WaitingRevertButton");
  });

  test("キュー行のテキストに「確認依頼：」が含まれない", () => {
    expect(queueRowBlock).not.toContain("確認依頼：");
  });

  test("キュー行は「次」を1行だけ描く（C1：subtask 2013 の全面廃止を置き換え）", () => {
    // 行の「次」は未開始サブタスクの先頭（印の行は着手可の先頭）。
    expect(queueRowBlock).toContain("rowNextText");
    expect(queueRowBlock).toContain("item.next_startable_title");
    expect(queueRowBlock).toContain("item.next_title");
    // 全文の NextStepText は行に出さない（詳細だけ）。
    expect(queueRowBlock).not.toContain("<NextStepText");
    // 1行だけ：先頭行を取り、truncate で切る。
    expect(queueRowBlock).toContain("firstNextLine(rowNextText)");
    expect(queueRowBlock).toContain("rowNextLine");
    expect(queueRowBlock).toContain("次：");
    expect(queueRowBlock).toContain("truncate");
  });

  test("ライフサイクルと「次」は詳細（QueueDetail）に残る", () => {
    // 【item 69 subtask 1905、D1】詳細側のライフサイクル1行表示
    // は確認結果ブロックへ統合した。行（ItemCard）の compact
    // 表示は対象外で残る（下のテスト）。
    expect(queueDetailBlock).toContain("<WaitingResultBlock");
    expect(queueDetailBlock).toContain("text={detailNextText}");
    expect(queueDetailBlock).not.toContain("<WaitingLifecycleDisplay");
  });

  test("ItemCard の compact（対応待ちカード）の A1 表示は対象外で残る", () => {
    expect(itemCardBlock).toContain("<WaitingLifecycleDisplay");
    expect(itemCardBlock).toContain("compact");
  });

  test("1824 の出し分け配線（hideWaitingLifecycle／waitingHeroItemId）は廃止した", () => {
    expect(appSource).not.toContain("hideWaitingLifecycle");
    expect(appSource).not.toContain("waitingHeroItemId");
    expect(nowNextBlock).not.toContain("hideWaitingLifecycle");
  });
});

describe("キャプション二重表示の解消（残差4）", () => {
  test("件数はグループ見出しだけに出て、h2 横の注記は無い", () => {
    expect(peopleStripBlock).toContain(
      'groupHeading("作業中の担当割り当て", workingEntries.length',
    );
    expect(peopleStripBlock).not.toContain(
      "作業中の担当割り当て {workingEntries.length}件",
    );
  });
});

describe("キュー行の進捗バー（代表サブタスク自身の進捗）", () => {
  const progressBarBlock = blockOf(
    appSource,
    "function QueueRowProgressBar(",
    "function QueueRowView(",
  );

  test("行は畳んだ作業中行の最下段だけ QueueRowProgressBar を出す", () => {
    // sub 2017：バーは QueueRowWorkingFaces の中の1人1段の行へ
    // 移り、担当ごとの代表サブタスク（sub）で出す。代表の決定
    // （queueRowProgress）は sub 未指定時の fallback として残る。
    expect(progressBarBlock).toContain("queueRowProgress(item, now)");
    expect(workingFacesBlock).toContain(
      "<QueueRowProgressBar item={item} sub={lead} now={now}",
    );
    // キュー行は最下段の顔＋バーを作業中行だけに出す。待ち行には
    // バーを出さない（旧来の直接呼び出しは廃止）。
    expect(queueRowBlock).toContain("<QueueRowWorkingFaces");
    expect(queueRowBlock).toContain("workingSubs.length > 0 && !detailOpen");
    expect(queueRowBlock).not.toContain(
      "<QueueRowProgressBar item={item} now={now}",
    );
  });

  test("完了率は出さない（h-1.5 の太さと progressbar ロールは維持）", () => {
    // sub 2017：バーは太さ6（h-1.5）の角丸、進んだ分は落ち着いた
    // オリーブ #9DB86A、残り #38422D。グラデーションは使わない。
    expect(progressBarBlock).toContain("h-1.5");
    expect(progressBarBlock).toContain("#9DB86A");
    expect(progressBarBlock).toContain("#38422D");
    expect(progressBarBlock).not.toContain("linear-gradient");
    expect(progressBarBlock).toContain('role="progressbar"');
    // 完了率（done/total）は廃止。件数の算出も無い。
    expect(progressBarBlock).not.toContain("item.subtask_count");
    expect(progressBarBlock).not.toContain("item.subtask_done_count");
    expect(progressBarBlock).not.toContain("件完了");
    expect(progressBarBlock).toContain("aria-valuemax={100}");
    expect(progressBarBlock).toContain("aria-label=");
  });

  test("作業中分の淡い延長は出さない", () => {
    expect(progressBarBlock).not.toContain(
      "color-mix(in srgb, var(--working) 35%, transparent)",
    );
  });
});

describe("作業中表示（subtask 1827 で置き換え）", () => {
  test("タイル同形ブロック（QueueRowWorkingSub）は廃止されている", () => {
    expect(appSource).not.toContain("function QueueRowWorkingSub(");
    expect(queueRowBlock).not.toContain("<QueueRowWorkingSub");
  });

  test("キュー行は担当アイコン（QueueRowWorkingFaces）だけを出す", () => {
    expect(queueRowBlock).toContain("<QueueRowWorkingFaces");
    expect(workingFacesBlock).toContain("<PersonAvatar");
    // 名前・作業文・進捗はキュー行に出さない（1827 の受け入れ条件
    // の詳細は queueWorkingColorOnly1827.test.ts で固定する）。
    expect(workingFacesBlock).not.toContain("AnimatedNumber");
    expect(workingFacesBlock).not.toContain("vis-live-track");
  });
});
