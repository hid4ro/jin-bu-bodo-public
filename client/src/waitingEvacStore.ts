// 対応待ち応答の控えの「退避ストア」（ステージ7再レビュー2巡目
// 指摘・高、subtask 1658）。
//
// v2 への移行書き込みが失敗したコメント付き「済」の控えを、旧版
// から読めない別の永続ストアへ退避する。旧版は localStorage の
// 従来キー（jin-bu-bodo:waiting-pending:）しか走査しないが、
// v2 への書き込みが容量超過（QuotaExceededError 等）で失敗する
// 状況では、別の localStorage キーへ書いても同じ失敗になるため、
// 容量を別にする IndexedDB を使う。退避の保存は読み戻しで確認
// し、確認できてから従来キーを削除する（削除が先だと、退避の
// 失敗時に控えがどこにも残らなくなる）。
//
// 旧版は IndexedDB を一切触らないため、退避した控えを旧版の
// 自動再送が拾うことはない。退避した控えは次回タブを開いたとき
// に waitingPendingStore の再水和（rehydrateEvacuatedOps）で
// v2 へ戻すか、このタブのメモリ保持へ載せて送れるようにする。
import type { PendingWaitingOp } from "./waitingPendingStore";

const EVAC_DB_NAME = "jin-bu-bodo";
const EVAC_STORE_NAME = "waiting-pending-evac";
const EVAC_DB_VERSION = 1;

// 控えの状態の進み具合（sub 2245 v2）：grace（送信猶予中）<
// pending（同期対象）< 拒否済み pending（sendRejected、自動再送
// を止めた控え）< 停止系（stale-request / closed-by-other /
// comment-unrecorded、自動同期から外れた確定状態）。同じ操作ID
// の控えが複数経路（v2・従来キー・メモリ保持・退避）に残るとき
// は、進んだ側を正とする。waitingPendingStore.ts からも使うため
// ここで定義して export する（waitingPendingStore からの値の
// import は循環になるため、順序の正はこのファイルが持つ）。
function opStateRank(op: PendingWaitingOp): number {
  if (op.state === "grace") return 0;
  if (op.state === "pending") return op.sendRejected === true ? 2 : 1;
  return 3;
}

// 古い控えと合流しても自動再送の停止を維持する。同順位なら新しい方を使う。
export function preferAdvancedOp(
  op: PendingWaitingOp,
  other: PendingWaitingOp | null | undefined,
): PendingWaitingOp {
  return other && opStateRank(other) >= opStateRank(op) ? other : op;
}

// 退避ストアの入出力口。既定は IndexedDB。テストでは
// setWaitingEvacBackendForTest で差し替える（bun のテスト環境
// には indexedDB が無いため）。
export type WaitingEvacBackend = {
  put(op: PendingWaitingOp, existingOnly?: boolean): Promise<void>;
  getAll(): Promise<PendingWaitingOp[]>;
  remove(operationId: string): Promise<void>;
};

function isValidEvacOp(v: unknown): v is PendingWaitingOp {
  return (
    v != null &&
    typeof v === "object" &&
    typeof (v as PendingWaitingOp).operationId === "string" &&
    typeof (v as PendingWaitingOp).itemId === "number" &&
    ((v as PendingWaitingOp).kind === "done" ||
      (v as PendingWaitingOp).kind === "redo") &&
    typeof (v as PendingWaitingOp).requestId === "string" &&
    // grace も退避対象（item 139 subtask 1869、2026-11-30）：
    // 「済」はまず grace（送信猶予中）で保存される。localStorage
    // が使えない環境で grace のままページを閉じると、昇格する
    // 前に控えごと消えるため、猶予中の控えも退避ストアへ逃がす。
    ((v as PendingWaitingOp).state === "grace" ||
      (v as PendingWaitingOp).state === "pending" ||
      (v as PendingWaitingOp).state === "stale-request" ||
      (v as PendingWaitingOp).state === "closed-by-other" ||
      (v as PendingWaitingOp).state === "comment-unrecorded")
  );
}

// 控えの状態の進み具合（waitingPendingStore.ts の opStateRank と
// 同じ順序）：grace（送信猶予中）< pending（同期対象）< 停止系
// （stale-request / closed-by-other / comment-unrecorded、自動同
// 期から外れた確定状態）。同じ操作IDの控えが複数経路に残るときは
// 進んだ側を正とする。waitingPendingStore からの値の import は
// 循環になるため、ここで同じ順序を小さく持つ。なお sub 2245 v2
// の順位（preferAdvancedOp）は、この順序に sendRejected の段を
// 加えたもので、ガードでは両方を見る。
function evacOpStateRank(state: PendingWaitingOp["state"]): number {
  if (state === "grace") return 0;
  if (state === "pending") return 1;
  return 2;
}

function openEvacDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available"));
      return;
    }
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(EVAC_DB_NAME, EVAC_DB_VERSION);
    } catch (e) {
      reject(e instanceof Error ? e : new Error("IndexedDB open failed"));
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(EVAC_STORE_NAME)) {
        db.createObjectStore(EVAC_STORE_NAME, { keyPath: "operationId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error("IndexedDB open failed"));
    req.onblocked = () => reject(new Error("IndexedDB open blocked"));
  });
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

const indexedDbBackend: WaitingEvacBackend = {
  async put(op: PendingWaitingOp, existingOnly = false): Promise<void> {
    // memoryOnly・evacPersisted は実行時だけのフラグで、保存する
    // JSON には含めない（waitingPendingStore.ts と同じ扱い）。
    const {
      memoryOnly: _memoryOnly,
      evacPersisted: _evacPersisted,
      ...serializable
    } = op;
    const db = await openEvacDb();
    try {
      const tx = db.transaction(EVAC_STORE_NAME, "readwrite");
      const store = tx.objectStore(EVAC_STORE_NAME);
      const done = transactionDone(tx);
      const request = store.get(op.operationId);
      request.onsuccess = () => {
        const current: unknown = request.result;
        if (existingOnly && !isValidEvacOp(current)) return;
        // 進んだ状態を古い状態で上書きしない（item 139 subtask
        // 1869）：停止系の控えへ未送信（grace／pending）の古いコ
        // ピーを戻さない。grace → pending の昇格は前進のため通す。
        // 拒否済み（sendRejected）の控えへ古い pending を戻さない
        // のも同じ扱い（sub 2245 v2）：preferAdvancedOp が
        // sendRejected まで含めた順位で判定する。evacOpStateRank
        // による比較はその順位に含まれるため実質は冗長だが、1869
        // の構造テストがこの式を固定しているため残す。
        if (
          isValidEvacOp(current) &&
          (evacOpStateRank(current.state) > evacOpStateRank(op.state) ||
            preferAdvancedOp(current, op) === current)
        )
          return;
        store.put(serializable);
      };
      await done;
    } finally {
      db.close();
    }
  },
  async getAll(): Promise<PendingWaitingOp[]> {
    const db = await openEvacDb();
    try {
      const tx = db.transaction(EVAC_STORE_NAME, "readonly");
      const store = tx.objectStore(EVAC_STORE_NAME);
      const rows = await idbRequest(store.getAll());
      return (Array.isArray(rows) ? rows : []).filter(isValidEvacOp);
    } finally {
      db.close();
    }
  },
  async remove(operationId: string): Promise<void> {
    const db = await openEvacDb();
    try {
      const tx = db.transaction(EVAC_STORE_NAME, "readwrite");
      const done = transactionDone(tx);
      tx.objectStore(EVAC_STORE_NAME).delete(operationId);
      await done;
    } finally {
      db.close();
    }
  },
};

let evacBackend: WaitingEvacBackend = indexedDbBackend;
let evacQueue: Promise<void> = Promise.resolve();

// 同じタブの状態更新・再水和の読み出し・削除は呼び出し順に行う。
function withEvacBackend<T>(work: (backend: WaitingEvacBackend) => Promise<T>): Promise<T> {
  const backend = evacBackend;
  const result = evacQueue.then(() => work(backend));
  evacQueue = result.then(() => {}, () => {});
  return result;
}

// テスト専用：退避ストアの入出力口を差し替える。null で既定
// （IndexedDB）に戻す。本番コードからは呼ばない。
export function setWaitingEvacBackendForTest(
  backend: WaitingEvacBackend | null,
): void {
  evacBackend = backend ?? indexedDbBackend;
}

// 控えを退避ストアへ保存し、読み戻しで確認する。確認できた場合
// だけ読み戻した控えを返す。保存・照合に失敗したら null
//（呼び出し側は従来キーを残して移行未完了として扱う）。例外は
// 投げない。
export async function evacuatePendingWaitingOp(
  op: PendingWaitingOp,
): Promise<PendingWaitingOp | null> {
  try {
    return await withEvacBackend(async (backend) => {
      await backend.put(op);
      const found = (await backend.getAll()).find((o) => o.operationId === op.operationId);
      return found?.requestId === op.requestId &&
        found.comment === op.comment &&
        found.kind === op.kind ? found : null;
    });
  } catch {
    return null;
  }
}

export async function updateEvacuatedPendingWaitingOp(op: PendingWaitingOp): Promise<void> {
  try {
    await withEvacBackend((backend) => backend.put(op, true));
  } catch {
    // このタブでは変更済みの状態を引き続き使用する。
  }
}

// 退避中の控えを全件読む。読めなければ空配列（例外は投げない）。
export async function readEvacuatedPendingWaitingOps(): Promise<
  PendingWaitingOp[]
> {
  try {
    return await withEvacBackend((backend) => backend.getAll());
  } catch {
    return [];
  }
}

// 退避中の控えを1件消す。失敗しても例外は投げない。
export async function removeEvacuatedPendingWaitingOp(
  operationId: string,
): Promise<void> {
  try {
    await withEvacBackend((backend) => backend.remove(operationId));
  } catch {
    // 消せなくても呼び出し側の処理は続ける（次回の再水和で
    // 再度試みる）。
  }
}
