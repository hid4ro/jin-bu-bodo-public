// 失敗記録パネルの共用状態（2026-11-21、stage 1 再レビュー指摘3対応）。
//
// 行内詳細（SubtaskList）と右ペイン（QueueDetail）は別のコンポーネント
// で、1024px をまたぐと表示が入れ替わる。パネルの入力値と「完了対象」
// を各コンポーネントの useState に置いていたため、切り替えで下書きが
// 消え、ワイドで案件Aのパネルを開いたまま選択をBへ変えるとAの対象ID
// が残ってBの並べ替えまで無効になっていた。ここでは入力値と対象IDを
// モジュールレベルのストアに置き、両表示から同じ状態を参照する：
// - open は { itemId, subtaskId } の1件だけ。各表示は「自分の案件に
//   属する open」だけを自分の対象として扱うため、案件を切り替えたら
//   操作対象も自動的に切り替わる（他案件の対象は残らない）。
// - 下書きはサブタスクID単位で保持し、表示が入れ替わっても消えない。
//   完了（記録／記録なし）が確定したら呼び出し側が破棄する。
// - skipPendingIds は「記録せず完了」の送信中のサブタスクIDの集合
//   （2026-11-21、第3回再審査 中3。第4回再審査 中1で単一IDから集合
//   へ変えた：Aの応答待ちにBのパネルを開いて送信すると、単一IDでは
//   Aの送信中がBで上書きされ、Aに戻ると再送できてしまった。送信中
//   はサブタスクIDごとに保持する）。送信は行内詳細と右ペインのどちら
//   かの toggle mutation が行うが、幅をまたぐと送信元のコンポーネント
//   が外れ、そちらの isPending は読めなくなる。送信中の対象IDだけを共
//   用ストアに置き、両表示が同じ pending を読む。送信開始時に立て、
//   完了・失敗の確定時（useMutation 側の onSuccess／onSettled）に必ず
//   下ろす。下ろしは対象指定で、その対象だけを集合から外す。
// - recordPendingIds は「記録して完了」の送信中のサブタスクIDの集合
//   （第5回向け指摘3、2026-11-21）。skip と対で持ち、完了操作の送信
//   中判定（failureCompletionPendingFor）は両方を見る。
import { useSyncExternalStore } from "react";

export interface FailureDraft {
  fpChoice: string;
  cause: string;
  recovery: string;
  outcome: string;
  detail: string;
}

export interface FailurePanelOpen {
  itemId: number;
  subtaskId: number;
}

interface FailurePanelState {
  open: FailurePanelOpen | null;
  drafts: ReadonlyMap<number, FailureDraft>;
  skipPendingIds: ReadonlySet<number>;
  recordPendingIds: ReadonlySet<number>;
}

let state: FailurePanelState = {
  open: null,
  drafts: new Map(),
  skipPendingIds: new Set(),
  recordPendingIds: new Set(),
};
const listeners = new Set<() => void>();

function emit(next: FailurePanelState) {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function openFailurePanel(itemId: number, subtaskId: number) {
  if (state.open?.itemId === itemId && state.open?.subtaskId === subtaskId) {
    return;
  }
  emit({ ...state, open: { itemId, subtaskId } });
}

export function closeFailurePanel() {
  if (state.open == null) return;
  emit({ ...state, open: null });
}

// 対象を指定して閉じる（2026-11-21、再々審査の中指摘）：完了リクエスト
// の応答が遅れて返ったとき、無条件に閉じると、その間に開いた別案件の
// パネルまで閉じてしまう。いま開いている対象が subtaskId の場合だけ
// 閉じ、別の対象が開いていれば何もしない。
export function closeFailurePanelFor(subtaskId: number) {
  if (state.open?.subtaskId !== subtaskId) return;
  emit({ ...state, open: null });
}

export function failureDraftFor(subtaskId: number): FailureDraft | null {
  return state.drafts.get(subtaskId) ?? null;
}

export function setFailureDraft(subtaskId: number, draft: FailureDraft) {
  const current = state.drafts.get(subtaskId);
  if (
    current &&
    current.fpChoice === draft.fpChoice &&
    current.cause === draft.cause &&
    current.recovery === draft.recovery &&
    current.outcome === draft.outcome &&
    current.detail === draft.detail
  ) {
    return;
  }
  const drafts = new Map(state.drafts);
  drafts.set(subtaskId, draft);
  emit({ ...state, drafts });
}

export function clearFailureDraft(subtaskId: number) {
  if (!state.drafts.has(subtaskId)) return;
  const drafts = new Map(state.drafts);
  drafts.delete(subtaskId);
  emit({ ...state, drafts });
}

// 現在開いているパネル対象（無ければ null）。両表示が購読し、自分
// の案件に属する場合だけを自分の対象として使う。
export function useFailurePanelOpen(): FailurePanelOpen | null {
  return useSyncExternalStore(
    subscribe,
    () => state.open,
    () => state.open,
  );
}

// 「記録せず完了」の送信中のサブタスクIDを立てる。送信開始時に呼ぶ。
// 集合へ追加する（第4回再審査 中1：別対象の送信で上書きしない）。
export function setFailureSkipPending(subtaskId: number) {
  if (state.skipPendingIds.has(subtaskId)) return;
  const skipPendingIds = new Set(state.skipPendingIds);
  skipPendingIds.add(subtaskId);
  emit({ ...state, skipPendingIds });
}

// 「記録せず完了」の送信中の表示を下ろす。対象が一致する場合だけ
// その対象を集合から外す（別対象の送信中に、他の完了操作の確定で消
// してしまわないため）。成功・失敗のどちらでも呼ぶ。
export function clearFailureSkipPendingFor(subtaskId: number) {
  if (!state.skipPendingIds.has(subtaskId)) return;
  const skipPendingIds = new Set(state.skipPendingIds);
  skipPendingIds.delete(subtaskId);
  emit({ ...state, skipPendingIds });
}

// 指定サブタスクが「記録せず完了」の送信中かどうか（純粋関数）。
export function failureSkipPendingFor(subtaskId: number): boolean {
  return state.skipPendingIds.has(subtaskId);
}

// 現在「記録せず完了」の送信中のサブタスクIDの集合。両表示が購読し、
// 自分の案件の対象の pending として使う。
export function useFailureSkipPending(): ReadonlySet<number> {
  return useSyncExternalStore(
    subscribe,
    () => state.skipPendingIds,
    () => state.skipPendingIds,
  );
}

// 「記録して完了」の送信中のサブタスクIDを立てる（第5回向け指摘3、
// 2026-11-21）。skip と同じ理由で集合で持つ：従来は各表示のローカル
// な mutation の isPending しか無く、1024px をまたいで送信元のコン
// ポーネントが外れると pending が読めず、ボタンが再び有効になって
// 同じ対象へ再送できた。送信開始時に立て、確定時に対象指定で下ろす。
export function setFailureRecordPending(subtaskId: number) {
  if (state.recordPendingIds.has(subtaskId)) return;
  const recordPendingIds = new Set(state.recordPendingIds);
  recordPendingIds.add(subtaskId);
  emit({ ...state, recordPendingIds });
}

// 「記録して完了」の送信中の表示を下ろす（対象指定）。
export function clearFailureRecordPendingFor(subtaskId: number) {
  if (!state.recordPendingIds.has(subtaskId)) return;
  const recordPendingIds = new Set(state.recordPendingIds);
  recordPendingIds.delete(subtaskId);
  emit({ ...state, recordPendingIds });
}

// 指定サブタスクが「記録して完了」の送信中かどうか（純粋関数）。
export function failureRecordPendingFor(subtaskId: number): boolean {
  return state.recordPendingIds.has(subtaskId);
}

// 現在「記録して完了」の送信中のサブタスクIDの集合。両表示が購読する。
export function useFailureRecordPending(): ReadonlySet<number> {
  return useSyncExternalStore(
    subscribe,
    () => state.recordPendingIds,
    () => state.recordPendingIds,
  );
}

// 完了操作（記録／記録なし）のどちらかが送信中かどうか。送信中の操
// 作はボタンと送信処理の両方で止めるための共通判定。
export function failureCompletionPendingFor(subtaskId: number): boolean {
  return (
    state.recordPendingIds.has(subtaskId) ||
    state.skipPendingIds.has(subtaskId)
  );
}
