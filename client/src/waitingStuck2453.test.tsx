// sub 2453 調査用テスト（スクラッチ）:
// サーバーが素の DB 制約エラー（接頭辞なし）で応答を恒久的に
// 失敗させる場合に、同期エンジンが無限リトライせず自動再送を
// 停止する（sendRejected）ことを固定する。修正前は rejected
// 判定に接頭辞が必須だったため、この形のエラーは "retry" に
// 落ち続け、バナーが「間隔をあけて再送します」のまま残り続けた
// （item 301 で実発生）。
import { setupHappyDomGlobals, teardownHappyDomGlobals } from "./testHappyDomSetup";
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { ComponentProps } from "react";

setupHappyDomGlobals();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClientProvider } = await import("@tanstack/react-query");
const { spaceQueryClient } = await import("@hatch/space-sdk/client");
const { PendingWaitingSyncEngine } = await import("./App");
const { PendingWaitingBannerDisplay } = await import("./inbox/PendingBanner");
const { readPendingWaitingOp, removePendingWaitingOp, savePendingWaitingOp } =
  await import("./waitingPendingStore");

beforeAll(() => { setupHappyDomGlobals(); });
afterAll(teardownHappyDomGlobals);

type WaitingActions = NonNullable<ComponentProps<typeof PendingWaitingSyncEngine>["actions"]>;
type WaitingState = Awaited<ReturnType<WaitingActions["getItemWaitingState"]>>;

const INSTRUCTION = "進捗ボード（BUILD_ID 20261205-band-ship-2321）の要約帯を実機で確認してください。";
const TARGET_TITLE = "実機確認：要約帯の色バーなし・縦線なし・数字拡大（BUILD_ID 20261205-band-ship-2321）";

const open: WaitingState = {
  status: "対応待ち",
  status_note: null,
  waiting_request_id: "req-301",
  open_request_id: "req-301",
  open_request_target_version: "20261205-band-ship-2321",
  open_request_instruction: INSTRUCTION,
  open_request_answer_mode: "standalone",
  open_request_target_subtask_id: 2325,
  open_request_confirmation_ids: [2325],
  open_request_confirmation_titles: [TARGET_TITLE],
  open_request_target_title: TARGET_TITLE,
  operation_found: false,
  operation_kind: null,
  operation_request_id: null,
  operation_comment: null,
  answered_request_id: null,
  answered_questions: null,
  answered_answers: null,
  latest_waiting_response: null,
};

test("素の SQLITE_CONSTRAINT エラーは自動再送を止める（無限リトライしない）", async () => {
  const operationId = "op-2453-constraint";
  let writes = 0;
  const actions: WaitingActions = {
    markWaitingDone: async () => {
      writes += 1;
      throw new Error("SQLITE_CONSTRAINT_TRIGGER: items: waiting_request_id は status=対応待ち のときだけ保持できます");
    },
    requestWaitingRedo: async () => { throw new Error("unused"); },
    getItemWaitingState: async () => open,
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    savePendingWaitingOp({
      operationId, itemId: 301, itemTitle: "進捗ボード改修：要約帯", kind: "done",
      requestId: "req-301", targetVersion: "20261205-band-ship-2321",
      presentedInstruction: INSTRUCTION,
      presentedAnswerMode: "standalone",
      presentedTargetSubtaskId: 2325,
      presentedConfirmationIds: [2325],
      presentedTargetTitle: TARGET_TITLE,
      comment: null, state: "pending", createdAt: Date.now(),
    });
    await act(async () => root.render(
      <QueryClientProvider client={spaceQueryClient}>
        <PendingWaitingSyncEngine enabled actions={actions}>
          <PendingWaitingBannerDisplay />
        </PendingWaitingSyncEngine>
      </QueryClientProvider>,
    ));
    expect(writes).toBe(1);
    expect(readPendingWaitingOp(operationId)?.sendRejected).toBe(true);
    expect(container.textContent).toContain("自動再送を停止しました");
    expect(container.textContent).toContain("破棄");
  } finally {
    await act(async () => root.unmount());
    removePendingWaitingOp(operationId);
    container.remove();
  }
});
