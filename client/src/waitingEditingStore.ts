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
//
// ピンは持ち主ごと
// に数える。ホームでは確認依頼の一覧とキュー詳細が同時に出るのに、
// 案件ごとの有無だけでは、一覧で入力中に同じ案件の詳細を開くと、
// 詳細側フォームの初回 effect が false を送って一覧のピンを外して
// しまう。詳細を閉じたときのクリーンアップでも同じ。持ち主は
// WaitingResponseActions のインスタンス（useId）で、案件のピンは
// 「誰か1人でも持っている間」立つ。自分が立てたピンだけ外せる。
import { useSyncExternalStore} from "react";

// 案件 id → そのピンを握っている持ち主の集合。
const ownersByItem = new Map<number, Set<string>>();
// 導出される「編集中の案件 id 集合」。購読側へ渡す参照は、内容が
// 変わった時だけ作り直す（同じ集合の再発行で再描画しない）。
let editingIds: ReadonlySet<number> = new Set();
const listeners = new Set<() => void>();

function emit() {
const next = new Set(ownersByItem.keys());
if (
next.size === editingIds.size &&
[...next].every((id) => editingIds.has(id))
) {
return;
}
editingIds = next;
for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
listeners.add(listener);
return () => {
listeners.delete(listener);
};
}

// 持ち主 owner の、案件 itemId の編集中ピンを立てる／外す。同じ
// 持ち主の同じ呼び出しを繰り返しても何もしない。案件のピンは、
// 最後の持ち主が外したときにだけ消える（他の持ち主のピンは
// 奪わない）。
export function setWaitingEditing(
owner: string,
itemId: number,
editing: boolean,
) {
const owners = ownersByItem.get(itemId);
if (editing) {
if (owners?.has(owner)) return;
const next = new Set(owners);
next.add(owner);
ownersByItem.set(itemId, next);
// 既に誰かが持っていた案件は、集合としては変わらない。
if (owners!= null && owners.size > 0) return;
emit();
return;
}
if (!owners?.has(owner)) return;
const next = new Set(owners);
next.delete(owner);
if (next.size === 0) ownersByItem.delete(itemId);
else ownersByItem.set(itemId, next);
// まだ他の持ち主が残っている間は、集合としては変わらない。
if (next.size > 0) return;
emit();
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
