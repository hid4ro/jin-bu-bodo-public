// 対応待ち応答の預かりストアのテスト（2026-11-21、subtask 863）。
//
// 本人の報告「PCからだけ済み・やり直しが送れない」の切り分けで
// 特定した穴：localStorage への保存が例外になる環境（ストレージ
// 制限のあるデスクトップ版ホストの iframe 等）では、従来は保存の
// 失敗がそのまま送信の拒否になっていた。ここでは
// - 通常環境：localStorage へ保存・読み出し・削除できること
// - ストレージ例外環境：メモリ保持に切り替わって読み出せること
//   （memoryOnly が立つこと）、状態遷移と削除もメモリ上で効くこと
// - ストレージ回復後に同じ預かりを保存し直すと永続化へ移ること
// を固定する。
import { describe, expect, test } from "bun:test";
import {
  buildWaitingDoneSendArgs,
  buildWaitingRedoSendArgs,
  commentReceiptMatches,
  migrateLegacyCommentedDoneOps,
  readAllPendingWaitingOps,
  readMigrationIncompleteOps,
  readPendingWaitingOp,
  rehydrateEvacuatedOps,
  removePendingWaitingOp,
  savePendingWaitingOp,
  type PendingWaitingOp,
} from "./waitingPendingStore";
import {
  evacuatePendingWaitingOp,
  preferAdvancedOp,
  readEvacuatedPendingWaitingOps,
  setWaitingEvacBackendForTest,
  type WaitingEvacBackend,
} from "./waitingEvacStore";

class MemoryStorage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

class ThrowingStorage {
  get length(): number {
    throw new Error("storage unavailable");
  }
  key(): string | null {
    throw new Error("storage unavailable");
  }
  getItem(): string | null {
    throw new Error("storage unavailable");
  }
  setItem(): void {
    throw new Error("storage unavailable");
  }
  removeItem(): void {
    throw new Error("storage unavailable");
  }
}

function installStorage(storage: unknown) {
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
    writable: true,
  });
}

function makeOp(operationId: string): PendingWaitingOp {
  return {
    operationId,
    itemId: 186,
    itemTitle: "実画面確認テスト",
    kind: "done",
    requestId: "req-test-1",
    targetVersion: null,
    presentedInstruction: null,
    comment: null,
    createdAt: 1_700_000_000_000,
    state: "pending",
  };
}

describe("waitingPendingStore", () => {
  test("通常環境では localStorage へ保存して読み出せる", () => {
    installStorage(new MemoryStorage());
    const op = makeOp("op-normal-1");
    expect(savePendingWaitingOp(op)).toBe(true);
    const read = readPendingWaitingOp("op-normal-1");
    expect(read?.itemId).toBe(186);
    expect(read?.state).toBe("pending");
    expect(read?.memoryOnly).toBeUndefined();
    removePendingWaitingOp("op-normal-1");
    expect(readPendingWaitingOp("op-normal-1")).toBeNull();
    expect(readAllPendingWaitingOps()).toHaveLength(0);
  });

  test("ストレージが例外になる環境ではメモリ保持で送信を続けられる", () => {
    installStorage(new ThrowingStorage());
    const op = makeOp("op-memory-1");
    // 保存の失敗で送信を止めない（true が返る）。
    expect(savePendingWaitingOp(op)).toBe(true);
    const read = readPendingWaitingOp("op-memory-1");
    expect(read?.state).toBe("pending");
    expect(read?.memoryOnly).toBe(true);
    // 状態遷移（stale-request 化）もメモリ上で効く。
    savePendingWaitingOp({ ...op, state: "stale-request" });
    expect(readPendingWaitingOp("op-memory-1")?.state).toBe(
      "stale-request",
    );
    removePendingWaitingOp("op-memory-1");
    expect(readPendingWaitingOp("op-memory-1")).toBeNull();
  });

  test("ストレージ回復後に保存し直すと永続化へ移る", () => {
    installStorage(new ThrowingStorage());
    const op = makeOp("op-recover-1");
    savePendingWaitingOp(op);
    expect(readPendingWaitingOp("op-recover-1")?.memoryOnly).toBe(true);
    const storage = new MemoryStorage();
    installStorage(storage);
    savePendingWaitingOp(op);
    const read = readPendingWaitingOp("op-recover-1");
    expect(read?.memoryOnly).toBeUndefined();
    // 永続化した JSON に実行時フラグは含めない。
    const raw = storage.getItem(
      "jin-bu-bodo:waiting-pending:op-recover-1",
    );
    expect(raw).not.toBeNull();
    expect(raw!).not.toContain("memoryOnly");
    removePendingWaitingOp("op-recover-1");
    expect(readPendingWaitingOp("op-recover-1")).toBeNull();
  });

  test("見た依頼文（presentedInstruction）は保存・読み戻しで保持される（subtask 1324、高1）", () => {
    installStorage(new MemoryStorage());
    const op = {
      ...makeOp("op-instruction-1"),
      presentedInstruction: "確認A",
    };
    expect(savePendingWaitingOp(op)).toBe(true);
    expect(readPendingWaitingOp("op-instruction-1")?.presentedInstruction).toBe(
      "確認A",
    );
    removePendingWaitingOp("op-instruction-1");
    expect(readPendingWaitingOp("op-instruction-1")).toBeNull();
  });

  test("旧形式の預かり（presentedInstruction なし）は null として読む（subtask 1324）", () => {
    // 1324 より前のクライアントが保存した JSON には
    // presentedInstruction が無い。null（空文面として照合）とし
    // て読み、文面のある依頼では stale 側に倒れる。
    const storage = new MemoryStorage();
    installStorage(storage);
    storage.setItem(
      "jin-bu-bodo:waiting-pending:op-legacy-2",
      JSON.stringify({
        operationId: "op-legacy-2",
        itemId: 186,
        itemTitle: "実画面確認テスト",
        kind: "done",
        requestId: "req-test-1",
        targetVersion: null,
        comment: null,
        createdAt: 1_700_000_000_000,
        state: "pending",
      }),
    );
    const read = readPendingWaitingOp("op-legacy-2");
    expect(read?.presentedInstruction).toBeNull();
    removePendingWaitingOp("op-legacy-2");
    expect(readPendingWaitingOp("op-legacy-2")).toBeNull();
  });

  test("旧形式の預かり（targetVersion なし）は null として読む（subtask 975）", () => {
    // 975 より前のクライアントが保存した JSON には targetVersion が無い。
    const storage = new MemoryStorage();
    installStorage(storage);
    storage.setItem(
      "jin-bu-bodo:waiting-pending:op-legacy-1",
      JSON.stringify({
        operationId: "op-legacy-1",
        itemId: 186,
        itemTitle: "実画面確認テスト",
        kind: "done",
        requestId: "req-test-1",
        comment: null,
        createdAt: 1_700_000_000_000,
        state: "pending",
      }),
    );
    const read = readPendingWaitingOp("op-legacy-1");
    expect(read?.targetVersion).toBeNull();
    removePendingWaitingOp("op-legacy-1");
    expect(readPendingWaitingOp("op-legacy-1")).toBeNull();
  });
});

describe("waitingPendingStore 応答範囲のスナップショット（subtask 1328）", () => {
  test("見た方式・対象・対象集合は保存・読み戻しで保持される", () => {
    installStorage(new MemoryStorage());
    const op: PendingWaitingOp = {
      ...makeOp("op-scope-1"),
      presentedAnswerMode: "legacy",
      presentedTargetSubtaskId: null,
      presentedConfirmationIds: [3, 5],
    };
    expect(savePendingWaitingOp(op)).toBe(true);
    const read = readPendingWaitingOp("op-scope-1");
    expect(read?.presentedAnswerMode).toBe("legacy");
    expect(read?.presentedTargetSubtaskId).toBeNull();
    expect(read?.presentedConfirmationIds).toEqual([3, 5]);
    removePendingWaitingOp("op-scope-1");
    expect(readPendingWaitingOp("op-scope-1")).toBeNull();
  });

  test("単独依頼の対象IDも保持される", () => {
    installStorage(new MemoryStorage());
    const op: PendingWaitingOp = {
      ...makeOp("op-scope-2"),
      presentedAnswerMode: "standalone",
      presentedTargetSubtaskId: 42,
      presentedConfirmationIds: [42, 43],
    };
    expect(savePendingWaitingOp(op)).toBe(true);
    const read = readPendingWaitingOp("op-scope-2");
    expect(read?.presentedAnswerMode).toBe("standalone");
    expect(read?.presentedTargetSubtaskId).toBe(42);
    expect(read?.presentedConfirmationIds).toEqual([42, 43]);
    removePendingWaitingOp("op-scope-2");
  });

  test("旧形式の預かり（応答範囲の項目なし）は undefined として読む（照合を省略する）", () => {
    const storage = new MemoryStorage();
    installStorage(storage);
    storage.setItem(
      "jin-bu-bodo:waiting-pending:op-legacy-scope",
      JSON.stringify({
        operationId: "op-legacy-scope",
        itemId: 186,
        itemTitle: "実画面確認テスト",
        kind: "done",
        requestId: "req-test-1",
        targetVersion: null,
        presentedInstruction: "確認A",
        comment: null,
        createdAt: 1_700_000_000_000,
        state: "pending",
      }),
    );
    const read = readPendingWaitingOp("op-legacy-scope");
    expect(read?.presentedAnswerMode).toBeUndefined();
    expect(read?.presentedTargetSubtaskId).toBeUndefined();
    expect(read?.presentedConfirmationIds).toBeUndefined();
    removePendingWaitingOp("op-legacy-scope");
    expect(readPendingWaitingOp("op-legacy-scope")).toBeNull();
  });
});

describe("waitingPendingStore 見たタイトルのスナップショット（subtask 1332、高3）", () => {
  test("見た確認タイトル列と対象タイトルは保存・読み戻しで保持される", () => {
    installStorage(new MemoryStorage());
    const legacyOp: PendingWaitingOp = {
      ...makeOp("op-titles-1"),
      presentedAnswerMode: "legacy",
      presentedConfirmationIds: [3, 5],
      presentedConfirmationTitles: ["確認B", "確認A"],
    };
    expect(savePendingWaitingOp(legacyOp)).toBe(true);
    const readLegacy = readPendingWaitingOp("op-titles-1");
    expect(readLegacy?.presentedConfirmationTitles).toEqual(["確認B", "確認A"]);
    removePendingWaitingOp("op-titles-1");

    const standaloneOp: PendingWaitingOp = {
      ...makeOp("op-titles-2"),
      presentedAnswerMode: "standalone",
      presentedTargetSubtaskId: 42,
      presentedTargetTitle: "確認X",
    };
    expect(savePendingWaitingOp(standaloneOp)).toBe(true);
    const readStandalone = readPendingWaitingOp("op-titles-2");
    expect(readStandalone?.presentedTargetTitle).toBe("確認X");
    removePendingWaitingOp("op-titles-2");
  });

  test("対象タイトルが null（表示なし）の預かりも null として保持される", () => {
    installStorage(new MemoryStorage());
    const op: PendingWaitingOp = {
      ...makeOp("op-titles-3"),
      presentedAnswerMode: "standalone",
      presentedTargetSubtaskId: 42,
      presentedTargetTitle: null,
    };
    expect(savePendingWaitingOp(op)).toBe(true);
    const read = readPendingWaitingOp("op-titles-3");
    expect(read?.presentedTargetTitle).toBeNull();
    removePendingWaitingOp("op-titles-3");
  });

  test("旧形式の預かり（タイトル項目なし）は undefined として読む（照合を省略する）", () => {
    installStorage(new MemoryStorage());
    const op = makeOp("op-titles-4");
    expect(savePendingWaitingOp(op)).toBe(true);
    const read = readPendingWaitingOp("op-titles-4");
    expect(read?.presentedConfirmationTitles).toBeUndefined();
    expect(read?.presentedTargetTitle).toBeUndefined();
    removePendingWaitingOp("op-titles-4");
  });
});

describe("waitingPendingStore 送信境界（subtask 1334、高1）", () => {
  test("送信引数では presentedTargetTitle の null が保持される（済み・やり直し）", () => {
    const op: PendingWaitingOp = {
      ...makeOp("op-send-1"),
      presentedAnswerMode: "standalone",
      presentedTargetSubtaskId: 42,
      presentedTargetTitle: null,
    };
    const doneArgs = buildWaitingDoneSendArgs(op);
    expect("presented_target_title" in doneArgs).toBe(true);
    expect(doneArgs.presented_target_title).toBeNull();
    const redoArgs = buildWaitingRedoSendArgs({ ...op, kind: "redo", comment: "直して" });
    expect("presented_target_title" in redoArgs).toBe(true);
    expect(redoArgs.presented_target_title).toBeNull();
  });

  test("送信引数では対象タイトルの文字列はそのまま、旧形式の undefined は省略のままになる", () => {
    const withTitle: PendingWaitingOp = {
      ...makeOp("op-send-2"),
      presentedAnswerMode: "standalone",
      presentedTargetSubtaskId: 42,
      presentedTargetTitle: "確認X",
    };
    expect(buildWaitingDoneSendArgs(withTitle).presented_target_title).toBe("確認X");
    const legacyOp = makeOp("op-send-3");
    expect(buildWaitingDoneSendArgs(legacyOp).presented_target_title).toBeUndefined();
    expect(buildWaitingRedoSendArgs(legacyOp).presented_target_title).toBeUndefined();
  });
});

describe("commentReceiptMatches（ステージ7指摘1・高、subtask 1650）", () => {
  const doneOp = {
    ...makeOp("op-comment-1"),
    kind: "done" as const,
    requestId: "req-test-1",
    comment: "グローは出ませんでした",
  };
  const matchingReceipt = {
    operation_kind: "done" as const,
    operation_request_id: "req-test-1",
    operation_comment: "グローは出ませんでした",
  };
  test("種別・依頼ID・コメントの3点が一致すれば受領済み", () => {
    expect(commentReceiptMatches(doneOp, matchingReceipt)).toBe(true);
  });
  test("コメントが未記録（null）なら受領済みにしない（旧サーバーの欠落を検知）", () => {
    expect(
      commentReceiptMatches(doneOp, { ...matchingReceipt, operation_comment: null }),
    ).toBe(false);
  });
  test("コメントが違う文面なら受領済みにしない", () => {
    expect(
      commentReceiptMatches(doneOp, {
        ...matchingReceipt,
        operation_comment: "別のコメント",
      }),
    ).toBe(false);
  });
  test("依頼IDが違えば受領済みにしない", () => {
    expect(
      commentReceiptMatches(doneOp, {
        ...matchingReceipt,
        operation_request_id: "req-other",
      }),
    ).toBe(false);
  });
  test("種別が redo なら受領済みにしない", () => {
    expect(
      commentReceiptMatches(doneOp, { ...matchingReceipt, operation_kind: "redo" }),
    ).toBe(false);
  });
  test("コメントなしの「済」は照合なしで受領済み", () => {
    const noComment = { ...doneOp, comment: null };
    expect(
      commentReceiptMatches(noComment, { ...matchingReceipt, operation_comment: null }),
    ).toBe(true);
  });
  test("「やり直し」はコメント照合なしで受領済み（サーバー側で再送時に照合済み）", () => {
    const redoOp = { ...doneOp, kind: "redo" as const, comment: "直して" };
    expect(
      commentReceiptMatches(redoOp, {
        operation_kind: "redo",
        operation_request_id: "req-test-1",
        operation_comment: null,
      }),
    ).toBe(true);
  });
  test("comment-unrecorded の預かりは保存・読み戻しで保持される", () => {
    installStorage(new MemoryStorage());
    const op = { ...makeOp("op-comment-2"), state: "comment-unrecorded" as const };
    expect(savePendingWaitingOp(op)).toBe(true);
    expect(readPendingWaitingOp("op-comment-2")?.state).toBe("comment-unrecorded");
    removePendingWaitingOp("op-comment-2");
    expect(readPendingWaitingOp("op-comment-2")).toBeNull();
  });
});

describe("waitingPendingStore メモリ保持 op の IndexedDB 永続化（item 139 subtask 1869）", () => {
  const LEGACY_PREFIX = "jin-bu-bodo:waiting-pending:";
  const V2_PREFIX = "jin-bu-bodo:waiting-pending-v2:";

  // テスト用の退避ストア（メモリ実装）。本番の IndexedDB バック
  // エンドと同じく、進んだ状態を古い状態で上書きしないガードを
  // 持つ（順位：grace < pending < 停止系）。
  class MemoryEvacBackend1869 implements WaitingEvacBackend {
    private map = new Map<string, PendingWaitingOp>();
    async put(op: PendingWaitingOp, existingOnly = false): Promise<void> {
      const current = this.map.get(op.operationId);
      if (existingOnly && !current) return;
      if (current) {
        const rank = (s: PendingWaitingOp["state"]): number =>
          s === "grace" ? 0 : s === "pending" ? 1 : 2;
        if (rank(current.state) > rank(op.state)) return;
      }
      this.map.set(op.operationId, { ...op });
    }
    async getAll(): Promise<PendingWaitingOp[]> {
      return [...this.map.values()];
    }
    async remove(operationId: string): Promise<void> {
      this.map.delete(operationId);
    }
  }

  class ThrowingEvacBackend1869 implements WaitingEvacBackend {
    async put(): Promise<void> {
      throw new Error("IndexedDB unavailable");
    }
    async getAll(): Promise<PendingWaitingOp[]> {
      throw new Error("IndexedDB unavailable");
    }
    async remove(): Promise<void> {
      throw new Error("IndexedDB unavailable");
    }
  }

  // savePendingWaitingOp の退避（非同期・キュー経由）が終わるまで
  // 待つ。退避ストアの読み出しを1回回すと、キューに積んだ退避が
  // 先に処理される。
  async function flushEvac(): Promise<void> {
    await readEvacuatedPendingWaitingOps();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  test("localStorage が使えない環境では退避ストアへ逃がし、退避済みとして読める", async () => {
    installStorage(new ThrowingStorage());
    const evac = new MemoryEvacBackend1869();
    setWaitingEvacBackendForTest(evac);
    const op = { ...makeOp("op-1869-1"), comment: "退避するコメント" };
    try {
      expect(savePendingWaitingOp(op)).toBe(true);
      await flushEvac();
      const read = readPendingWaitingOp("op-1869-1");
      expect(read?.memoryOnly).toBe(true);
      expect(read?.evacPersisted).toBe(true);
      // 退避ストアに操作ID・依頼ID・コメントが残っている。
      const evacuated = await readEvacuatedPendingWaitingOps();
      expect(evacuated).toHaveLength(1);
      expect(evacuated[0]?.operationId).toBe("op-1869-1");
      expect(evacuated[0]?.requestId).toBe("req-test-1");
      expect(evacuated[0]?.comment).toBe("退避するコメント");
      removePendingWaitingOp("op-1869-1");
      expect(readPendingWaitingOp("op-1869-1")).toBeNull();
      expect(readPendingWaitingOp("op-1869-1")?.evacPersisted).toBeUndefined();
      expect(await readEvacuatedPendingWaitingOps()).toHaveLength(0);
    } finally {
      setWaitingEvacBackendForTest(null);
    }
  });

  test("退避ストアも使えない環境ではメモリ保持のままで evacPersisted は立たない", async () => {
    installStorage(new ThrowingStorage());
    setWaitingEvacBackendForTest(new ThrowingEvacBackend1869());
    const op = makeOp("op-1869-2");
    try {
      expect(savePendingWaitingOp(op)).toBe(true);
      await flushEvac();
      const read = readPendingWaitingOp("op-1869-2");
      expect(read?.memoryOnly).toBe(true);
      expect(read?.evacPersisted).toBeUndefined();
      expect(await readEvacuatedPendingWaitingOps()).toHaveLength(0);
      removePendingWaitingOp("op-1869-2");
      expect(readPendingWaitingOp("op-1869-2")).toBeNull();
    } finally {
      setWaitingEvacBackendForTest(null);
    }
  });

  test("grace の預かりも退避し、再水和で戻る（昇格前にページを閉じても失われない）", async () => {
    installStorage(new ThrowingStorage());
    setWaitingEvacBackendForTest(new MemoryEvacBackend1869());
    const op: PendingWaitingOp = {
      ...makeOp("op-1869-3"),
      state: "grace",
      graceUntil: Date.now() + 5_000,
    };
    try {
      expect(savePendingWaitingOp(op)).toBe(true);
      await flushEvac();
      expect(readPendingWaitingOp("op-1869-3")?.evacPersisted).toBe(true);
      expect((await readEvacuatedPendingWaitingOps())[0]?.state).toBe("grace");
      // 次回タブを開いたとき：localStorage が使える環境では v2 へ戻る。
      const storage = new MemoryStorage();
      installStorage(storage);
      expect(await rehydrateEvacuatedOps()).toBe(1);
      expect(storage.getItem(V2_PREFIX + "op-1869-3") ?? storage.getItem(LEGACY_PREFIX + "op-1869-3")).not.toBeNull();
      expect(await readEvacuatedPendingWaitingOps()).toHaveLength(0);
      const read = readPendingWaitingOp("op-1869-3");
      expect(read?.state).toBe("grace");
      expect(read?.memoryOnly).toBeUndefined();
      removePendingWaitingOp("op-1869-3");
      expect(readPendingWaitingOp("op-1869-3")).toBeNull();
    } finally {
      setWaitingEvacBackendForTest(null);
    }
  });

  test("退避ストアの停止状態を未送信の古いコピーで上書きしない", async () => {
    const evac = new MemoryEvacBackend1869();
    setWaitingEvacBackendForTest(evac);
    try {
      const stopped = { ...makeOp("op-1869-4"), state: "stale-request" as const };
      await evac.put(stopped);
      // 退避済みの停止状態へ、同じ操作IDの pending を逃がそうと
      // しても、退避ストアは停止状態のままになる。
      expect(
        await evacuatePendingWaitingOp({ ...makeOp("op-1869-4"), state: "pending" }),
      ).not.toBeNull();
      expect((await readEvacuatedPendingWaitingOps())[0]?.state).toBe(
        "stale-request",
      );
      removePendingWaitingOp("op-1869-4");
      expect(await readEvacuatedPendingWaitingOps()).toHaveLength(0);
    } finally {
      setWaitingEvacBackendForTest(null);
    }
  });

  test("grace から pending への昇格は退避ストアで通る", async () => {
    const evac = new MemoryEvacBackend1869();
    setWaitingEvacBackendForTest(evac);
    try {
      await evac.put({ ...makeOp("op-1869-5"), state: "grace" });
      expect(
        await evacuatePendingWaitingOp({ ...makeOp("op-1869-5"), state: "pending" }),
      ).not.toBeNull();
      expect((await readEvacuatedPendingWaitingOps())[0]?.state).toBe("pending");
      removePendingWaitingOp("op-1869-5");
      expect(await readEvacuatedPendingWaitingOps()).toHaveLength(0);
    } finally {
      setWaitingEvacBackendForTest(null);
    }
  });

  test("永続化した JSON に evacPersisted は含めない", () => {
    const storage = new MemoryStorage();
    installStorage(storage);
    const op = makeOp("op-1869-6");
    expect(savePendingWaitingOp(op)).toBe(true);
    const raw = storage.getItem(LEGACY_PREFIX + "op-1869-6");
    expect(raw).not.toBeNull();
    expect(raw!).not.toContain("evacPersisted");
    removePendingWaitingOp("op-1869-6");
    expect(readPendingWaitingOp("op-1869-6")).toBeNull();
  });
});

describe("waitingPendingStore 控えの保存キー分離（ステージ7再レビュー指摘1・高、subtask 1655）", () => {
  const LEGACY_PREFIX = "jin-bu-bodo:waiting-pending:";
  const V2_PREFIX = "jin-bu-bodo:waiting-pending-v2:";

  // 旧版相当の走査：従来の接頭辞だけを見る（v2 は読まない）。
  function legacyOnlyScan(storage: MemoryStorage): string[] {
    const found: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && key.startsWith(LEGACY_PREFIX)) found.push(key);
    }
    return found;
  }

  function seedLegacy(storage: MemoryStorage, op: PendingWaitingOp) {
    storage.setItem(LEGACY_PREFIX + op.operationId, JSON.stringify(op));
  }

  test("コメント付き「済」は v2 の保存キーに保存され、従来キーには無い", () => {
    const storage = new MemoryStorage();
    installStorage(storage);
    const op: PendingWaitingOp = {
      ...makeOp("op-v2-1"),
      comment: "グローは出ませんでした",
    };
    expect(savePendingWaitingOp(op)).toBe(true);
    expect(storage.getItem(V2_PREFIX + "op-v2-1")).not.toBeNull();
    expect(storage.getItem(LEGACY_PREFIX + "op-v2-1")).toBeNull();
    expect(readPendingWaitingOp("op-v2-1")?.comment).toBe(
      "グローは出ませんでした",
    );
    removePendingWaitingOp("op-v2-1");
    expect(readPendingWaitingOp("op-v2-1")).toBeNull();
  });

  test("コメントなし「済」・「やり直し」は従来の保存キーのまま", () => {
    const storage = new MemoryStorage();
    installStorage(storage);
    const noComment = makeOp("op-v2-2");
    expect(savePendingWaitingOp(noComment)).toBe(true);
    expect(storage.getItem(LEGACY_PREFIX + "op-v2-2")).not.toBeNull();
    expect(storage.getItem(V2_PREFIX + "op-v2-2")).toBeNull();
    removePendingWaitingOp("op-v2-2");
    const redo: PendingWaitingOp = {
      ...makeOp("op-v2-3"),
      kind: "redo",
      comment: "直して",
    };
    expect(savePendingWaitingOp(redo)).toBe(true);
    expect(storage.getItem(LEGACY_PREFIX + "op-v2-3")).not.toBeNull();
    expect(storage.getItem(V2_PREFIX + "op-v2-3")).toBeNull();
    removePendingWaitingOp("op-v2-3");
    expect(readAllPendingWaitingOps()).toHaveLength(0);
  });

  test("従来キーのコメント付き「済」は読めて、保存し直すと v2 へ移行し操作ID・依頼IDが維持される", () => {
    const storage = new MemoryStorage();
    installStorage(storage);
    const legacy: PendingWaitingOp = {
      ...makeOp("op-v2-4"),
      comment: "旧版で保存されたコメント",
    };
    seedLegacy(storage, legacy);
    // 旧形式（従来キー）の控えも読める。
    const read = readPendingWaitingOp("op-v2-4");
    expect(read?.comment).toBe("旧版で保存されたコメント");
    expect(read?.requestId).toBe("req-test-1");
    // 保存し直すと v2 へ移行する。
    expect(savePendingWaitingOp(read!)).toBe(true);
    expect(storage.getItem(V2_PREFIX + "op-v2-4")).not.toBeNull();
    expect(storage.getItem(LEGACY_PREFIX + "op-v2-4")).toBeNull();
    const moved = readPendingWaitingOp("op-v2-4");
    expect(moved?.operationId).toBe("op-v2-4");
    expect(moved?.requestId).toBe("req-test-1");
    expect(moved?.comment).toBe("旧版で保存されたコメント");
    removePendingWaitingOp("op-v2-4");
    expect(readPendingWaitingOp("op-v2-4")).toBeNull();
  });

  test("旧版相当の走査（従来キーだけ）では v2 の控えは見えない（回帰：旧版の自動再送が走るケース）", () => {
    const storage = new MemoryStorage();
    installStorage(storage);
    const v2op: PendingWaitingOp = {
      ...makeOp("op-v2-5"),
      comment: "新版のコメント付き済",
    };
    savePendingWaitingOp(v2op);
    const legacyOp = makeOp("op-v2-6");
    savePendingWaitingOp(legacyOp);
    // 旧版の走査は従来キーしか見ないため、v2 の控えは拾えない。
    expect(legacyOnlyScan(storage)).toEqual([LEGACY_PREFIX + "op-v2-6"]);
    // 新版の読み出しは両方見える。
    expect(readAllPendingWaitingOps()).toHaveLength(2);
    removePendingWaitingOp("op-v2-5");
    removePendingWaitingOp("op-v2-6");
    expect(readAllPendingWaitingOps()).toHaveLength(0);
  });

  test("migrateLegacyCommentedDoneOps は従来キーのコメント付き「済」だけを v2 へ移す", async () => {
    const storage = new MemoryStorage();
    installStorage(storage);
    const commented: PendingWaitingOp = {
      ...makeOp("op-v2-7"),
      comment: "移行対象のコメント",
    };
    seedLegacy(storage, commented);
    seedLegacy(storage, makeOp("op-v2-8"));
    seedLegacy(storage, { ...makeOp("op-v2-9"), kind: "redo", comment: "直して" });
    expect(await migrateLegacyCommentedDoneOps()).toBe(1);
    expect(storage.getItem(V2_PREFIX + "op-v2-7")).not.toBeNull();
    expect(storage.getItem(LEGACY_PREFIX + "op-v2-7")).toBeNull();
    // コメントなし「済」・「やり直し」は従来キーのまま。
    expect(storage.getItem(LEGACY_PREFIX + "op-v2-8")).not.toBeNull();
    expect(storage.getItem(LEGACY_PREFIX + "op-v2-9")).not.toBeNull();
    const moved = readPendingWaitingOp("op-v2-7");
    expect(moved?.operationId).toBe("op-v2-7");
    expect(moved?.requestId).toBe("req-test-1");
    expect(moved?.comment).toBe("移行対象のコメント");
    // 2回目は移行するものが無い。
    expect(await migrateLegacyCommentedDoneOps()).toBe(0);
    removePendingWaitingOp("op-v2-7");
    removePendingWaitingOp("op-v2-8");
    removePendingWaitingOp("op-v2-9");
    expect(readAllPendingWaitingOps()).toHaveLength(0);
  });

  test("削除は両方の保存キーから消す", () => {
    const storage = new MemoryStorage();
    installStorage(storage);
    const op: PendingWaitingOp = {
      ...makeOp("op-v2-10"),
      comment: "消すコメント",
    };
    savePendingWaitingOp(op);
    expect(storage.getItem(V2_PREFIX + "op-v2-10")).not.toBeNull();
    removePendingWaitingOp("op-v2-10");
    expect(storage.getItem(V2_PREFIX + "op-v2-10")).toBeNull();
    expect(storage.getItem(LEGACY_PREFIX + "op-v2-10")).toBeNull();
    expect(readPendingWaitingOp("op-v2-10")).toBeNull();
  });

  test("同じ操作IDが両方のキーに残っている場合は v2 が正", () => {
    const storage = new MemoryStorage();
    installStorage(storage);
    const legacy: PendingWaitingOp = {
      ...makeOp("op-v2-11"),
      state: "pending",
    };
    seedLegacy(storage, legacy);
    const v2: PendingWaitingOp = {
      ...makeOp("op-v2-11"),
      comment: "新しい方のコメント",
      state: "comment-unrecorded",
    };
    storage.setItem(V2_PREFIX + "op-v2-11", JSON.stringify(v2));
    expect(readPendingWaitingOp("op-v2-11")?.state).toBe("comment-unrecorded");
    expect(readPendingWaitingOp("op-v2-11")?.comment).toBe("新しい方のコメント");
    removePendingWaitingOp("op-v2-11");
    expect(readPendingWaitingOp("op-v2-11")).toBeNull();
  });
});

describe("waitingPendingStore 移行失敗時の退避（ステージ7再レビュー2巡目指摘・高、subtask 1658）", () => {
  const LEGACY_PREFIX = "jin-bu-bodo:waiting-pending:";
  const V2_PREFIX = "jin-bu-bodo:waiting-pending-v2:";

  // v2 への書き込みだけ容量超過で失敗するストレージ（レビューの
  // 再現条件：v2 への書き込みに QuotaExceededError）。従来キーへ
  // の書き込みは成功する。
  class QuotaV2Storage {
    allowV2Writes = false;
    private map = new Map<string, string>();
    get length(): number {
      return this.map.size;
    }
    key(index: number): string | null {
      return [...this.map.keys()][index] ?? null;
    }
    getItem(key: string): string | null {
      return this.map.get(key) ?? null;
    }
    setItem(key: string, value: string): void {
      if (!this.allowV2Writes && key.startsWith(V2_PREFIX)) {
        const err = new Error("QuotaExceededError");
        err.name = "QuotaExceededError";
        throw err;
      }
      this.map.set(key, value);
    }
    removeItem(key: string): void {
      this.map.delete(key);
    }
  }

  // テスト用の退避ストア（メモリ実装）。IndexedDB の代わりに
  // setWaitingEvacBackendForTest で差し込む。
  class MemoryEvacBackend implements WaitingEvacBackend {
    private map = new Map<string, PendingWaitingOp>();
    async put(op: PendingWaitingOp, existingOnly = false): Promise<void> {
      const current = this.map.get(op.operationId);
      if (existingOnly && !current) return;
      if (current && preferAdvancedOp(current, op) === current) return;
      this.map.set(op.operationId, { ...op });
    }
    async getAll(): Promise<PendingWaitingOp[]> {
      return [...this.map.values()];
    }
    async remove(operationId: string): Promise<void> {
      this.map.delete(operationId);
    }
  }

  class ThrowingEvacBackend implements WaitingEvacBackend {
    async put(): Promise<void> {
      throw new Error("IndexedDB unavailable");
    }
    async getAll(): Promise<PendingWaitingOp[]> {
      throw new Error("IndexedDB unavailable");
    }
    async remove(): Promise<void> {
      throw new Error("IndexedDB unavailable");
    }
  }

  function legacyOnlyScan(storage: {
    length: number;
    key(i: number): string | null;
  }): string[] {
    const found: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && key.startsWith(LEGACY_PREFIX)) found.push(key);
    }
    return found;
  }

  test("v2への書き込み失敗時は退避ストアへ退避し、従来キーを削除する（回帰：旧版の自動再送が走るケース）", async () => {
    const storage = new QuotaV2Storage();
    installStorage(storage);
    const evac = new MemoryEvacBackend();
    setWaitingEvacBackendForTest(evac);
    const op: PendingWaitingOp = {
      ...makeOp("op-evac-1"),
      comment: "退避対象のコメント",
    };
    storage.setItem(LEGACY_PREFIX + "op-evac-1", JSON.stringify(op));
    expect(await migrateLegacyCommentedDoneOps()).toBe(1);
    // 従来キーは削除され、v2 には書けていない。
    expect(storage.getItem(LEGACY_PREFIX + "op-evac-1")).toBeNull();
    expect(storage.getItem(V2_PREFIX + "op-evac-1")).toBeNull();
    // 退避ストアに操作ID・依頼ID・コメントが残っている。
    const evacuated = await readEvacuatedPendingWaitingOps();
    expect(evacuated).toHaveLength(1);
    expect(evacuated[0]?.operationId).toBe("op-evac-1");
    expect(evacuated[0]?.requestId).toBe("req-test-1");
    expect(evacuated[0]?.comment).toBe("退避対象のコメント");
    // 旧版相当の走査（従来キーだけ）では何も見えないため、旧版
    // の自動再送が走ってもコメントなしの「済」は送られない。
    expect(legacyOnlyScan(storage)).toEqual([]);
    // このタブではメモリ保持でコメント付きのまま読める。
    const read = readPendingWaitingOp("op-evac-1");
    expect(read?.comment).toBe("退避対象のコメント");
    expect(read?.memoryOnly).toBe(true);
    removePendingWaitingOp("op-evac-1");
    expect(readPendingWaitingOp("op-evac-1")).toBeNull();
    expect(await readEvacuatedPendingWaitingOps()).toHaveLength(0);
    setWaitingEvacBackendForTest(null);
  });

  test("退避も失敗した場合は従来キーを残し、移行未完了として記録する", async () => {
    const storage = new QuotaV2Storage();
    installStorage(storage);
    setWaitingEvacBackendForTest(new ThrowingEvacBackend());
    const op: PendingWaitingOp = {
      ...makeOp("op-evac-2"),
      comment: "退避できなかったコメント",
    };
    storage.setItem(LEGACY_PREFIX + "op-evac-2", JSON.stringify(op));
    expect(await migrateLegacyCommentedDoneOps()).toBe(0);
    // 従来キーは残る（控えをどこにも残さないよりは残す）。
    expect(storage.getItem(LEGACY_PREFIX + "op-evac-2")).not.toBeNull();
    // 移行未完了として記録され、表示側が案内を出せる。
    const incomplete = readMigrationIncompleteOps();
    expect(incomplete.map((o) => o.operationId)).toEqual(["op-evac-2"]);
    expect(incomplete[0]?.comment).toBe("退避できなかったコメント");
    // 旧版の走査にはまだ見える（残る危険。表示側が旧版タブの
    // 終了を案内するための根拠）。
    expect(legacyOnlyScan(storage)).toEqual([LEGACY_PREFIX + "op-evac-2"]);
    // 新版のバナーには未送信のコメント付きで表示される。
    expect(readPendingWaitingOp("op-evac-2")?.comment).toBe(
      "退避できなかったコメント",
    );
    // 旧版がキーを削除しても、表示専用の控えは破棄するまで残る。
    storage.removeItem(LEGACY_PREFIX + "op-evac-2");
    expect(readPendingWaitingOp("op-evac-2")).toBeNull();
    expect(readMigrationIncompleteOps()[0]?.comment).toBe("退避できなかったコメント");
    removePendingWaitingOp("op-evac-2");
    expect(readMigrationIncompleteOps()).toHaveLength(0);
    expect(readPendingWaitingOp("op-evac-2")).toBeNull();
    setWaitingEvacBackendForTest(null);
  });

  test("退避した控えは再水和で v2 へ戻り、退避ストアから消える", async () => {
    const evac = new MemoryEvacBackend();
    setWaitingEvacBackendForTest(evac);
    const op: PendingWaitingOp = {
      ...makeOp("op-evac-3"),
      comment: "再水和するコメント",
    };
    await evac.put(op);
    const storage = new MemoryStorage();
    installStorage(storage);
    expect(await rehydrateEvacuatedOps()).toBe(1);
    // v2 へ書き戻され、退避ストアは空になる。
    expect(storage.getItem(V2_PREFIX + "op-evac-3")).not.toBeNull();
    expect(await readEvacuatedPendingWaitingOps()).toHaveLength(0);
    const read = readPendingWaitingOp("op-evac-3");
    expect(read?.comment).toBe("再水和するコメント");
    expect(read?.memoryOnly).toBeUndefined();
    removePendingWaitingOp("op-evac-3");
    expect(readPendingWaitingOp("op-evac-3")).toBeNull();
    setWaitingEvacBackendForTest(null);
  });

  test("削除は退避ストアからも消す", async () => {
    const storage = new QuotaV2Storage();
    installStorage(storage);
    const evac = new MemoryEvacBackend();
    setWaitingEvacBackendForTest(evac);
    const op: PendingWaitingOp = {
      ...makeOp("op-evac-4"),
      comment: "消す退避コメント",
    };
    storage.setItem(LEGACY_PREFIX + "op-evac-4", JSON.stringify(op));
    expect(await migrateLegacyCommentedDoneOps()).toBe(1);
    expect(await readEvacuatedPendingWaitingOps()).toHaveLength(1);
    removePendingWaitingOp("op-evac-4");
    expect(await readEvacuatedPendingWaitingOps()).toHaveLength(0);
    expect(readPendingWaitingOp("op-evac-4")).toBeNull();
    setWaitingEvacBackendForTest(null);
  });

  test("容量超過が続いても再送停止を退避ストアに保存し、再水和後も維持する", async () => {
    const storage = new QuotaV2Storage();
    installStorage(storage);
    const evac = new MemoryEvacBackend();
    setWaitingEvacBackendForTest(evac);
    const op = { ...makeOp("op-evac-terminal"), comment: "未記録のコメント" };
    try {
      storage.setItem(LEGACY_PREFIX + op.operationId, JSON.stringify(op));
      expect(await migrateLegacyCommentedDoneOps()).toBe(1);
      savePendingWaitingOp({ ...op, state: "comment-unrecorded" });

      expect((await readEvacuatedPendingWaitingOps())[0]?.state).toBe("comment-unrecorded");
      expect(await rehydrateEvacuatedOps()).toBe(1);
      expect(storage.getItem(V2_PREFIX + op.operationId)).toBeNull();
      expect(readPendingWaitingOp(op.operationId)?.state).toBe("comment-unrecorded");
      expect(readAllPendingWaitingOps().filter((row) => row.state === "pending")).toEqual([]);
    } finally {
      removePendingWaitingOp(op.operationId);
      await readEvacuatedPendingWaitingOps();
      setWaitingEvacBackendForTest(null);
    }
  });

  test("容量回復時の再水和は既存のv2やメモリの再送停止を古いpendingで上書きしない", async () => {
    const storage = new QuotaV2Storage();
    installStorage(storage);
    const evac = new MemoryEvacBackend();
    setWaitingEvacBackendForTest(evac);
    const v2Op = { ...makeOp("op-evac-newer-v2"), comment: "v2のコメント" };
    const memoryOp = { ...makeOp("op-evac-newer-memory"), comment: "メモリのコメント" };
    try {
      // 先に新しい状態があり、後から古い退避データを読んだ状況。
      savePendingWaitingOp({ ...memoryOp, state: "closed-by-other" });
      await readEvacuatedPendingWaitingOps();
      await evac.put(memoryOp);
      await evac.put(v2Op);
      storage.allowV2Writes = true;
      const savedV2 = JSON.stringify({ ...v2Op, state: "comment-unrecorded" });
      storage.setItem(V2_PREFIX + v2Op.operationId, savedV2);

      expect(await rehydrateEvacuatedOps()).toBe(2);
      expect(storage.getItem(V2_PREFIX + v2Op.operationId)).toBe(savedV2);
      expect(readPendingWaitingOp(memoryOp.operationId)?.state).toBe("closed-by-other");
      expect(readPendingWaitingOp(memoryOp.operationId)?.memoryOnly).toBeUndefined();
      expect(readAllPendingWaitingOps().filter((row) => row.state === "pending")).toEqual([]);
      expect(await readEvacuatedPendingWaitingOps()).toEqual([]);
    } finally {
      removePendingWaitingOp(v2Op.operationId);
      removePendingWaitingOp(memoryOp.operationId);
      await readEvacuatedPendingWaitingOps();
      setWaitingEvacBackendForTest(null);
    }
  });

  test("拒否済みの控えを退避先とv2のどちらに保存しても古いpendingに戻らない", async () => {
    const storage = new QuotaV2Storage();
    storage.allowV2Writes = true;
    installStorage(storage);
    const evac = new MemoryEvacBackend();
    setWaitingEvacBackendForTest(evac);
    const v2Op = { ...makeOp("op-rejected-v2"), comment: "v2のコメント" };
    const evacOp = { ...makeOp("op-rejected-evac"), comment: "退避のコメント" };
    try {
      await evac.put(v2Op);
      await evac.put({ ...evacOp, sendRejected: true });
      await evac.put(evacOp); // 別タブから古い控えを再び退避した場合
      savePendingWaitingOp(evacOp);
      storage.setItem(V2_PREFIX + v2Op.operationId, JSON.stringify({ ...v2Op, sendRejected: true }));

      expect(await rehydrateEvacuatedOps()).toBe(2);
      for (const op of [v2Op, evacOp]) {
        expect(readPendingWaitingOp(op.operationId)?.sendRejected).toBe(true);
        expect(JSON.parse(storage.getItem(V2_PREFIX + op.operationId)!).sendRejected).toBe(true);
      }
    } finally {
      removePendingWaitingOp(v2Op.operationId);
      removePendingWaitingOp(evacOp.operationId);
      await readEvacuatedPendingWaitingOps();
      setWaitingEvacBackendForTest(null);
    }
  });
});
