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
const nowNextBlock = blockOf(appSource, "function NowNext(", "export function Timeline(");
const peopleStripBlock = blockOf(appSource, "export function PeopleStrip(", "function AnimatedBarFill(");
const boardSource = readFileSync(join(__dirname, "inbox/BoardProgress.tsx"), "utf-8");

test("キューの見方と詳細は点と段を説明する", () => {
  expect(queueRowBlock).toContain('label="キューの見方"');
  expect(queueRowBlock).toContain("最後の動き");
  expect(boardSource).toContain('aria-label="段の履歴"');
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
    // 先頭行だけを表示する。
    expect(queueRowBlock).toContain("firstNextLine(rowNextText)");
    expect(queueRowBlock).toContain("rowNextLine");
    expect(queueRowBlock).toContain("次：");
    expect(queueRowBlock).toContain("hdot-queue-note");
  });

  test("ライフサイクルと「次」は詳細（QueueDetail）に残る", () => {
    // 【item 69 subtask 1905、D1】詳細側のライフサイクル1行表示
    // は確認結果ブロックへ統合した。行（ItemCard）の compact
    // 表示は対象外で残る（下のテスト）。
    expect(queueDetailBlock).toContain("<WaitingResultBlock");
    expect(queueDetailBlock).toContain("text={detailNextText}");
    expect(queueDetailBlock).not.toContain("<WaitingLifecycleDisplay");
  });

  test("対応待ちでは受付時刻と取り消しの導線を残す", () => {
    expect(itemCardBlock).toContain("<WaitingLifecycleDisplay");
    expect(itemCardBlock).toContain("compact");
  });

  test("1824 の出し分け配線（hideWaitingLifecycle／waitingHeroItemId）は廃止した", () => {
    expect(appSource).not.toContain("hideWaitingLifecycle");
    expect(appSource).not.toContain("waitingHeroItemId");
    expect(nowNextBlock).not.toContain("hideWaitingLifecycle");
  });
});

test("いまの見出しとリングを残し、件数の副題と重複する点列を省く", () => {
  expect(peopleStripBlock).toContain("<StepRing");
  expect(peopleStripBlock).not.toContain("hdot-working-count");
  expect(peopleStripBlock).not.toContain("<ActivityDots");
});

test("キューの件数は見出しの右側に1つだけ出す", () => {
  expect(nowNextBlock).toContain('キュー <small>{ranked.length}件</small>');
  expect(nowNextBlock).not.toContain("workingAssignmentTotal");
});
