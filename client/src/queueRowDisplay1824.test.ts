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

const LEGEND = "濃い帯＝進捗（実績）・薄い帯＝経過の目安";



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

  test("キュー行は作業中のサブタスクの状態を1行で示す", () => {
    expect(queueRowBlock).toContain("hdot-queue-note");
    expect(queueRowBlock).toContain("queueProgressNote(lead");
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






