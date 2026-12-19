// 送れなかった応答の控えをカード上にも出す（item 139 subtask
// 1869、2026-11-30）のクライアント側の構造テスト。既存の段テス
// トと同じく、App.tsx・PendingBanner.tsx のソース上の構造を固定
// する（退避ストアの挙動は waitingPendingStore.test.ts が固定する）。
//
// - stale-request／closed-by-other／comment-unrecorded の預かり
//   は、バナーだけでなく応答したカード自体にも出す（コメント・
//   コピー・破棄つき）。
// - 差し替えられた依頼には、カード上から新しい依頼へ答え直せる
//   導線を出す。
// - 押した直後に分かる表示：端末への保存も退避もできなかった
//   「済」（猶予中）は、ページを閉じると失われることをその場で
//   知らせる。退避済みの控えは「端末に控えを保存済み」と言う。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");
const bannerSource = readFileSync(
  join(import.meta.dir, "inbox", "PendingBanner.tsx"),
  "utf8",
);
const pendingStoreSource = readFileSync(
  join(import.meta.dir, "waitingPendingStore.ts"),
  "utf8",
);
const evacStoreSource = readFileSync(
  join(import.meta.dir, "waitingEvacStore.ts"),
  "utf8",
);

// WaitingResponseActions の範囲（次のトップレベル関数まで）。
function responseActionsBlock(): string {
  const start = appSource.indexOf("function WaitingResponseActions(");
  expect(start).toBeGreaterThanOrEqual(0);
  const end = appSource.indexOf("/* 自動再送の間隔", start);
  expect(end).toBeGreaterThan(start);
  return appSource.slice(start, end);
}

// 送れなかった応答のカード上表示コンポーネントの範囲。
function noticeBlock(): string {
  const start = appSource.indexOf("function WaitingUndeliveredOpNotice(");
  expect(start).toBeGreaterThanOrEqual(0);
  const end = appSource.indexOf("function WaitingResponseActions(", start);
  expect(end).toBeGreaterThan(start);
  return appSource.slice(start, end);
}

describe("送れなかった応答のカード上表示（subtask 1869）", () => {
  test("stale／closed-by-other／comment-unrecorded の預かりをカード上に出す", () => {
    const block = noticeBlock();
    // 対象は自動同期から外れた3状態（pending／grace は既存の
    // 同期待ち・猶予表示が担うため含めない）。
    expect(block).toContain('op.state === "stale-request"');
    expect(block).toContain('op.state === "closed-by-other"');
    expect(block).toContain('op.state === "comment-unrecorded"');
    // 見出し・コメント・コピー・破棄がある。
    expect(block).toContain("送信できなかった");
    expect(block).toContain("op.comment");
    expect(block).toContain("CopyButton");
    expect(block).toContain("removePendingWaitingOp(op.operationId)");
    // 状態ごとの文言（バナーと同じ）。
    expect(block).toContain("依頼が更新されたため未送信です");
    expect(block).toContain("この依頼は別の応答で終了しました");
    expect(block).toContain("応答は確定したがコメントは未記録です");
  });

  test("差し替えられた依頼にはカード上から新しい依頼へ答え直せる", () => {
    const block = noticeBlock();
    expect(block).toContain("新しい依頼に答える");
    expect(block).toContain("onRespond(op)");
    // 新しい依頼が開いているときだけ出す（古い依頼IDと違う場合）。
    expect(block).toContain("respondRequestId !== op.requestId");
    // 応答ボタン側は最新の表示を基準に、同じ種類のパネルを
    // force で開き直す（subtask 1818 の引き継ぎと同じ形）。
    const actions = responseActionsBlock();
    expect(actions).toContain("openPanel(op.kind, latestItem ?? item, { force: true })");
    // 応答ボタンが無効なときは送り直しボタンを出さない（押しても
    // 何も起きないボタンを作らない）。
    expect(actions).toContain("buttonsDisabled");
  });

  test("カード上表示は対応待ちタブと一覧の両方で出る", () => {
    const actions = responseActionsBlock();
    // 対応待ちタブのカード：告知（notices）の中に出す。
    expect(actions).toContain("<WaitingUndeliveredOpNotice");
    // 一覧タブ等の応答ボタンの無いカード：waitingResponse が
    // 無いときも ItemCard 側で直接出す。
    const standaloneStart = appSource.indexOf("{!waitingResponse && (");
    expect(standaloneStart).toBeGreaterThanOrEqual(0);
    const standaloneBlock = appSource.slice(standaloneStart, standaloneStart + 500);
    expect(standaloneBlock).toContain("<WaitingUndeliveredOpNotice");
  });

  test("猶予中の「済」がメモリ保持だけのときはその場で失われることを知らせる", () => {
    const actions = responseActionsBlock();
    const graceStart = actions.indexOf("{graceOp && (");
    expect(graceStart).toBeGreaterThanOrEqual(0);
    const graceBlock = actions.slice(graceStart, graceStart + 2500);
    expect(graceBlock).toContain("graceOp.memoryOnly && !graceOp.evacPersisted");
    expect(graceBlock).toContain("このページを閉じるとこの応答は失われます");
  });

  test("退避済みの控えは「端末に控えを保存済み」と言う（バナー・カードとも）", () => {
    expect(bannerSource).toContain("op.evacPersisted");
    expect(bannerSource).toContain("端末に控えを保存済み・同期待ち");
    const actions = responseActionsBlock();
    expect(actions).toContain("pendingMemoryPersisted");
    expect(actions).toContain("端末に控えを保存済み・同期待ちです");
    // 退避もできていないメモリ保持の文言は残っている。
    expect(bannerSource).toContain("このページを開いている間に自動で送信・再送します");
    expect(actions).toContain("pendingMemoryUnpersisted");
  });
});

describe("メモリ保持 op の IndexedDB 永続化（subtask 1869、構造）", () => {
  test("localStorage への保存に失敗したら退避ストアへ逃がす", () => {
    const saveStart = pendingStoreSource.indexOf(
      "export function savePendingWaitingOp(",
    );
    expect(saveStart).toBeGreaterThanOrEqual(0);
    const saveBlock = pendingStoreSource.slice(saveStart, saveStart + 2500);
    expect(saveBlock).toContain("evacuatePendingWaitingOp(op)");
    // 保存が確認できたときだけ退避済みとする。
    expect(saveBlock).toContain("saved.state === op.state");
    expect(saveBlock).toContain("evacuatedOpIds.add(op.operationId)");
  });

  test("退避ストアは grace の預かりも受け入れる", () => {
    const validStart = evacStoreSource.indexOf("function isValidEvacOp(");
    expect(validStart).toBeGreaterThanOrEqual(0);
    const validBlock = evacStoreSource.slice(validStart, validStart + 1500);
    expect(validBlock).toContain('(v as PendingWaitingOp).state === "grace"');
  });

  test("退避ストアは進んだ状態を古い状態で上書きしない", () => {
    expect(evacStoreSource).toContain("evacOpStateRank");
    expect(evacStoreSource).toContain(
      "evacOpStateRank(current.state) > evacOpStateRank(op.state)",
    );
  });
});
