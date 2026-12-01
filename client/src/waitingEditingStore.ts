// 対応待ちの編集中ピン（item 69 subtask 2045、ディベート統合案）。
//
// 応答パネル／質問フォームを開いている間、対象案件の表示版を固定
// する（WaitingList の displayItems ミラーが、編集中の行を
// ポーリングの最新版で置き換えない。編集中の行は先頭へ固定される）。
// 従来は WaitingList の useState に置かれていたが、詳細内にも同じ
// 応答カードを共通部品として置く統合案では、一覧側（WaitingList）
// と詳細側（QueueDetail）の両方から同じピン集合を触る必要がある
// ため、失敗記録パネル（failurePanelStore）と同じモジュールレベル
// のストアへ切り出した。両表示が同じ集合を購読し、片方で開いた
// パネルがもう片方の表示も固定する。
// 送信猶予（graceOp）は預かりストア（waitingPendingStore）が既に
// モジュール共有のため、こちらは触らない。
import { useSyncExternalStore } from "react";

let editingIds: ReadonlySet<number> = new Set();
const listeners = new Set<() => void>();

function emit(next: ReadonlySet<number>) {
  editingIds = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// 案件 id の編集中ピンを立てる／外す。変化が無ければ何もしない
// （同じ値の再発行で購読側の再描画を起こさない）。
export function setWaitingEditing(itemId: number, editing: boolean) {
  if (editingIds.has(itemId) === editing) return;
  const next = new Set(editingIds);
  if (editing) next.add(itemId);
  else next.delete(itemId);
  emit(next);
}

// 現在編集中の案件 id 集合。WaitingList が購読し、表示ミラーの
// 固定・先頭固定に使う。
export function useWaitingEditingIds(): ReadonlySet<number> {
  return useSyncExternalStore(
    subscribe,
    () => editingIds,
    () => editingIds,
  );
}
