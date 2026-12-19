import { setupHappyDomGlobals, teardownHappyDomGlobals } from "./testHappyDomSetup";
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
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

const open: WaitingState = {
  status: "対応待ち",
  status_note: null,
  waiting_request_id: "request-2245",
  open_request_id: "request-2245",
  open_request_target_version: null,
  open_request_instruction: null,
  open_request_answer_mode: "legacy",
  open_request_target_subtask_id: null,
  open_request_confirmation_ids: [],
  open_request_confirmation_titles: [],
  open_request_target_title: null,
  operation_found: false,
  operation_kind: null,
  operation_request_id: null,
  operation_comment: null,
  answered_request_id: null,
  answered_questions: null,
  answered_answers: null,
  latest_waiting_response: null,
};

for (const kind of ["done", "redo"] as const) {
  test(`${kind} の拒否で自動再送を止め、手動再送で同じ操作を確定する`, async () => {
    const operationId = `op-2245-${kind}`;
    const comment = "本人の応答";
    const actionName = kind === "done" ? "markWaitingDone" : "requestWaitingRedo";
    const submitted: string[] = [];
    let reachesDb = false;
    let recorded = false;
    const write = async (args: { operation_id: string; comment?: string | null }) => {
      submitted.push(args.operation_id);
      expect(args.comment).toBe(comment);
      if (submitted.length === 1) {
        throw new Error(`${actionName}: 確認依頼の応答方式の個別判定が未確定です`);
      }
      if (!reachesDb) throw new TypeError("Failed to fetch");
      recorded = true;
      // DB確定後に通信が切れ、書き込み応答を受け取れない場合。
      throw new TypeError("Failed to fetch");
    };
    const actions: WaitingActions = {
      markWaitingDone: write,
      requestWaitingRedo: write,
      getItemWaitingState: async (args) => {
        expect(args.operation_id).toBe(operationId);
        return recorded ? {
          ...open,
          open_request_id: null,
          operation_found: true,
          operation_kind: kind,
          operation_request_id: open.open_request_id,
          operation_comment: comment,
        } : open;
      },
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      savePendingWaitingOp({
        operationId, itemId: 1, itemTitle: "確認依頼", kind,
        requestId: "request-2245", targetVersion: null, presentedInstruction: null,
        comment, state: "pending", createdAt: Date.now(),
      });
      await act(async () => root.render(
        <QueryClientProvider client={spaceQueryClient}>
          <PendingWaitingSyncEngine enabled actions={actions}>
            <PendingWaitingBannerDisplay />
          </PendingWaitingSyncEngine>
        </QueryClientProvider>,
      ));
      expect(readPendingWaitingOp(operationId)?.sendRejected).toBe(true);
      expect(container.textContent).toContain("自動再送を停止しました");
      expect(container.textContent).toContain("破棄");
      expect(container.textContent).not.toContain("応答を記録しました");

      await act(async () => window.dispatchEvent(new Event("online")));
      expect(submitted).toEqual([operationId]);
      const resend = () => act(async () =>
        container.querySelector<HTMLButtonElement>('button[aria-label*="再送"]')!.click());
      const timers = spyOn(globalThis, "setTimeout");
      try {
        await resend();
        expect(timers.mock.calls.some(([, delay]) => Number(delay) >= 2_000 && Number(delay) < 3_000)).toBe(false);
      } finally {
        timers.mockRestore();
      }
      expect(submitted).toEqual([operationId, operationId]);
      expect(readPendingWaitingOp(operationId)?.sendRejected).toBe(true);
      await act(async () => window.dispatchEvent(new Event("online")));
      expect(submitted).toHaveLength(2);

      reachesDb = true;
      await resend();
      expect(submitted).toEqual([operationId, operationId, operationId]);
      expect(readPendingWaitingOp(operationId)).toBeNull();
      expect(container.textContent).toContain("応答を記録しました");
    } finally {
      await act(async () => root.unmount());
      removePendingWaitingOp(operationId);
      container.remove();
    }
  });
}

async function withBanner(actions: WaitingActions, check: (container: HTMLDivElement) => Promise<void>) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(
      <QueryClientProvider client={spaceQueryClient}>
        <PendingWaitingSyncEngine enabled actions={actions}>
          <PendingWaitingBannerDisplay />
        </PendingWaitingSyncEngine>
      </QueryClientProvider>,
    ));
    await check(container);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
}

const parked = {
  operationId: "op-2245-parked", itemId: 1, itemTitle: "確認依頼", kind: "done",
  requestId: "request-2245", targetVersion: null, presentedInstruction: null,
  comment: "本人の応答", state: "pending", createdAt: Date.now(),
} as const;

test("メモリだけにある拒否済みの控えは警告を表示し、破棄できる", async () => {
  const storage = globalThis.localStorage;
  const unsendable = async () => { throw new Error("拒否済みのため呼び出さない"); };
  try {
    globalThis.localStorage = {
      length: 0,
      setItem() { throw new Error("storage unavailable"); },
    } as unknown as Storage;
    savePendingWaitingOp({ ...parked, sendRejected: true });
    expect(readPendingWaitingOp(parked.operationId)?.memoryOnly).toBe(true);
    await withBanner({
      getItemWaitingState: unsendable, markWaitingDone: unsendable, requestWaitingRedo: unsendable,
    }, async (container) => {
      expect(container.textContent).toContain("再読み込みやページを閉じると、控えが消える場合があります。");
      await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label*="破棄"]')!.click());
      expect(readPendingWaitingOp(parked.operationId)).toBeNull();
    });
  } finally {
    globalThis.localStorage = storage;
    removePendingWaitingOp(parked.operationId);
  }
});

const brokenState: WaitingState = {
  ...open,
  get operation_found(): boolean { throw new TypeError("invalid waiting state"); },
};
const missingItem = () => { throw new Error("getItemWaitingState: item 1 not found"); };
const openRequest = () => open;
const writeError = "Failed to fetch";
const outcomes: {
  title: string; state: "pending" | "stale-request" | "closed-by-other" | "comment-unrecorded"; before?: () => WaitingState; after: () => WaitingState;
  redoError?: string; expectedWrites?: number;
}[] = [
  { title: "送信前に案件なし", state: "stale-request", before: missingItem, after: openRequest, expectedWrites: 0 },
  { title: "送信後に案件なし", state: "stale-request", after: missingItem },
  { title: "送信前の予期しない例外", state: "pending", before: () => brokenState, after: openRequest, expectedWrites: 0 },
  { title: "送信後の予期しない例外", state: "pending", after: () => brokenState },
  {
    title: "送信後に他者の応答を確認", state: "closed-by-other",
    after: () => ({
      ...open, open_request_id: null,
      latest_waiting_response: { request_id: parked.requestId, kind: "done", comment: null, resolved_at: null },
    }),
  },
  {
    title: "送信後にコメントの欠落を確認", state: "comment-unrecorded",
    after: () => ({ ...open, operation_found: true, operation_kind: "done", operation_request_id: parked.requestId }),
  },
  { title: "やり直しの空コメントを拒否", state: "pending", after: openRequest, redoError: "requestWaitingRedo: comment must not be empty" },
];

for (const { title, state, before = openRequest, after, redoError, expectedWrites = 1 } of outcomes) {
  test(title, async () => {
    let reads = 0;
    let writes = 0;
    const write = async () => { writes += 1; throw new Error(redoError ?? writeError); };
    const op = redoError ? { ...parked, kind: "redo" as const, comment: null } : parked;
    savePendingWaitingOp(op);
    try {
      await withBanner({
        getItemWaitingState: async () => (++reads === 1 ? before() : after()),
        markWaitingDone: write,
        requestWaitingRedo: write,
      }, async () => {
        expect(writes).toBe(expectedWrites);
        expect(readPendingWaitingOp(op.operationId)?.state).toBe(state);
        expect(readPendingWaitingOp(op.operationId)?.sendRejected).toBe(redoError ? true : undefined);
      });
    } finally {
      removePendingWaitingOp(op.operationId);
    }
  });
}
