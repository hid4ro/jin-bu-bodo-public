// 対応待ちの応答まわりの修正（item 139 subtask 1818、
// 2026-11-29）のクライアント側の構造テスト。既存の段テストと
// 同じく、App.tsx のソース上の構造を固定する（下書きストアの
// 挙動は waitingDoneDraft.test.ts、サーバー側の読み返し経路は
// server/src/waitingLatestResponse.test.ts が固定する）。
//
// - 差し替え検知の理由表示：白文字（#ffffff）ではなく、面に
//   応じて読める --waiting-text で出す。
// - 引き継ぎ導線：パネル開放中に依頼が差し替わったら、「新し
//   い依頼を表示する」ボタンから最新の表示で開き直せる。
// - 済コメントの下書き：開くときに復元し、入力のたびに保存
//   し、確定の保存ができたときだけ消す。猶予（grace）の取り
//   消しではコメントを下書きへ戻す。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

// WaitingResponseActions の範囲（次のトップレベル関数まで）。
function componentBlock(): string {
  const start = appSource.indexOf("function WaitingResponseActions(");
  expect(start).toBeGreaterThanOrEqual(0);
  const end = appSource.indexOf(
    "/* 自動再送の間隔",
    start,
  );
  expect(end).toBeGreaterThan(start);
  return appSource.slice(start, end);
}

describe("対応待ちの応答まわりの修正（subtask 1818）", () => {
  test("差し替え・変更の理由表示は白文字ではなく --waiting-text で出る", () => {
    const block = componentBlock();
    // 告知ブロック内に #ffffff の直書きが残っていない。
    const noticesStart = block.indexOf("const notices = (");
    expect(noticesStart).toBeGreaterThanOrEqual(0);
    const noticesEnd = block.indexOf("{panelOpen && panelStale", noticesStart);
    expect(noticesEnd).toBeGreaterThan(noticesStart);
    const warnings = block.slice(noticesStart, noticesEnd);
    expect(warnings).not.toContain("#ffffff");
    expect(warnings).toContain("var(--waiting-text)");
    // 差し替えの文言そのものは残っている。
    expect(warnings).toContain("確認依頼が差し替わりました");
    expect(warnings).toContain("対象の版が差し替わりました");
    expect(warnings).toContain("確認の内容が変更されました");
  });

  test("差し替わったら「新しい依頼を表示する」から開き直せる", () => {
    const block = componentBlock();
    expect(block).toContain("新しい依頼を表示する");
    expect(block).toContain("reopenWithLatestRequest");
    // 引き継ぎは最新の案件表示を基準に、同じ種類のパネルを
    // force で開き直す。
    expect(block).toContain("openPanel(opened.kind, latestItem, { force: true })");
    // ボタンは「この画面から送信できない」状態のときだけ出る。
    expect(block).toContain(
      "panelOpen && panelStale && latestItem != null && latestRequestId != null",
    );
  });

  test("済コメントは下書きから復元され、入力のたびに保存される", () => {
    const block = componentBlock();
    // 開くとき：下書きを読む。
    expect(block).toContain("readDoneDraft(item.id, latestRequest.request_id)");
    // 入力のたび：下書きへ保存する。【fix7】保存キーは共通ハ
    // ンドラ側で選ぶ（パネル表示中は開いた依頼＝openedRequestId、
    // カード内入力では表示中の依頼）。
    expect(block).toContain(
      "const draftRequestId = confirmingDone ? openedRequestId : displayRequestId;",
    );
    expect(block).toContain("saveDoneDraft(item.id, draftRequestId, {");
    // 空にしたら下書きも消す。
    expect(block).toContain(
      "clearDoneDraft(item.id, draftRequestId, doneDraftRevision)",
    );
  });

  test("済コメントの下書きは確定の保存ができたときだけ消える", () => {
    const block = componentBlock();
    const saveStart = block.indexOf("const savePendingResponse = (");
    expect(saveStart).toBeGreaterThanOrEqual(0);
    const saveEnd = block.indexOf("const [cancelBusy,", saveStart);
    expect(saveEnd).toBeGreaterThan(saveStart);
    const saveBlock = block.slice(saveStart, saveEnd);
    // 預かりの保存成功（savePendingWaitingOp の後）で消す。
    expect(saveBlock).toContain("clearDoneDraft(item.id, opened.requestId, doneDraftRevision)");
    const clearAt = saveBlock.indexOf("clearDoneDraft(item.id, opened.requestId");
    const storedAt = saveBlock.indexOf("savePendingWaitingOp(op)");
    expect(storedAt).toBeGreaterThanOrEqual(0);
    expect(clearAt).toBeGreaterThan(storedAt);
  });

  test("猶予（grace）の取り消しでコメントが下書きへ戻る", () => {
    const block = componentBlock();
    const cancelStart = block.indexOf("const cancelGraceResponse = () => {");
    expect(cancelStart).toBeGreaterThanOrEqual(0);
    const cancelEnd = block.indexOf("removePendingWaitingOp(graceOp.operationId);", cancelStart);
    expect(cancelEnd).toBeGreaterThan(cancelStart);
    const cancelBlock = block.slice(cancelStart, cancelEnd);
    expect(cancelBlock).toContain("saveDoneDraft(item.id, graceOp.requestId, {");
    expect(cancelBlock).toContain("comment: graceOp.comment");
  });
});
