// 対応待ち応答の「端末への預かり保存＋自動再送」の預かりストア
// （2026-11-21、subtask 863 で App.tsx から分離）。
//
// 本人が「済み」「やり直し」を確定した時点で、操作ID・確認依頼ID・
// コメントを端末に先に保存し、実際の送信は同期エンジン（バナー
// コンポーネント PendingWaitingBanner が所有）が担う。サーバー側は
// 操作IDで冪等（waiting_operations に記録し、再送は記録を再生
// する）ため、届いているのに再送しても二重処理にはならない。
//
// localStorage への保存が例外で
// 失敗する環境では、預かり自体を諦めずメモリ上に保持して送信を
// 続ける。従来は setItem の例外で savePendingWaitingOp が false を
// 返し、呼び出し側が「端末に保存できなかったため送信していません」
// として送信自体を拒否していた。デスクトップ版ホストの iframe では
// ストレージが使えない（例外になる）環境があり、その場合に
// 「PCからだけ済み・やり直しが送れない（サーバーに何も届かない）」
// 症状になっていた（スマホのスペースでは localStorage が使えるため
// 送信できていた）。やり直しの下書きストア（waitingRedoDraft）が
// 同じ失敗に対してメモリ保持で継続するのと揃える。
// メモリ保持だけではページを閉じると消えるため、localStorage へ
// の保存に失敗した預かりは IndexedDB の退避ストア
// （waitingEvacStore）へも逃がす（item 139 subtask 1869、
// 2026-11-30：メモリ保持 op の永続化）。退避の保存が確認できた
// 預かりは evacPersisted が立ち、表示側は「端末に控えを保存済
// み」と言える。退避もできない場合だけメモリ保持のままになり、
// 表示側は「このページを開いている間に」と案内する。読み出しで
// は memoryOnly フラグで区別し、表示側は「端末に保存済み」とは
// 言わない文言に切り替える。退避ストアからの再水和
// （rehydrateEvacuatedOps）はモジュール読込時に行い、localStorage
// へ書き戻せるものは書き戻し、書き戻せないものはメモリ保持へ載
// せる（退避行は残したままにし、evacPersisted も維持する）。
import { useSyncExternalStore} from "react";
import {
  evacuatePendingWaitingOp,
  preferAdvancedOp,
  readEvacuatedPendingWaitingOps,
  removeEvacuatedPendingWaitingOp,
  updateEvacuatedPendingWaitingOp,
} from "./waitingEvacStore";

export type PendingWaitingOp = {
operationId: string;
itemId: number;
itemTitle: string;
kind: "done" | "redo";
requestId: string;
// 対象版（対応待ち判定リファイン実装2、subtask 975）：シートを
// 開いたときにカードに表示されていた版。サーバーは依頼レコードの
// 版と一致するときだけ応答を受け付ける。null は従来経路の依頼
// （target_version が null）。
targetVersion: string | null;
// 本人がシートを開いた時点で見た依頼文（item 139 subtask
// 1324、高1）。同期エンジンはこの文面を presented_instruction
// としてサーバーへ送り、サーバーは現在の文面と照合する。開い
// た後に確認が追加・変更されて文面が変わっていたら、応答は
// 内容の変更として失敗し、預かりは stale になる（見ていない
// 確認まで完了させない）。旧形式の預かり（この項目なし）は
// null として読む：空文面の依頼では照合が一致し、文面のある
// 依頼では stale 扱いになって再応答を促す側に倒れる。
presentedInstruction: string | null;
// 本人がシートを開いた時点で見た応答範囲（item 139 subtask
// 1328、高1／高2）：応答方式・単独依頼の対象・従来方式の対
// 象集合（未完了確認のID集合）。文面が同じまま対象や集合だ
// けが変わる変更は文面の照合では検出できないため、同期エン
// ジンはこれらも presented_* としてサーバーへ送り、照合す
// る。旧形式の預かり（項目なし）は undefined として読み、
// サーバー側は照合を省略する（後方互換）。
presentedAnswerMode?: "legacy" | "standalone" | null;
presentedTargetSubtaskId?: number | null;
presentedConfirmationIds?: number[] | null;
// 本人がシートを開いた時点で見たタイトル（item 139 subtask
// 1332、Codex先生の再々々々レビュー指摘・高3）：従来方式は
// 対象集合のタイトル列（表示順）、単独依頼は対象の表示タイ
// トル（資格がなく表示されなかった場合は null）。同じIDの
// まま改題された変更は ID 集合の照合では検出できないため、
// 同期エンジンはこれらも presented_* としてサーバーへ送り、
// 照合する。旧形式の預かり（項目なし）は undefined として
// 読み、サーバー側は照合を省略する（後方互換）。
presentedConfirmationTitles?: string[] | null;
presentedTargetTitle?: string | null;
comment: string | null;
redoDraftRevision?: string;
createdAt: number;
// 「済」の送信猶予（段7-C-2、仕様 §10.11(a)）の期限（ミリ秒、
// Date.now() 基準）。state が "grace" の預かりだけが持ち、
// 昇格（pending への書き換え）時に外す。旧形式の預かり（項目
// なし）は undefined として読む。
graceUntil?: number;
// grace = 「済」の送信猶予中（段7-C-2、仕様 §10.11(a)）：
// 本人が「済」を押した直後の5秒間だけ置く状態で、この間は
// 同期エンジンは送信せず、本人がカードから取り消せる。期限が
// 来たら同期エンジンが pending へ昇格させる。取り消しは預か
// りを消すだけで成立する（未送信のためサーバー側の取り消し
// は不要）。「やり直し」には猶予を付けない（取り消しは既存の
// subtask 1779 の機構が担う）。
// pending = 同期対象（未送信・再送待ちを含む）。
// stale-request = 預けた後に確認依頼が更新され、その操作はもう
// 送れないことが分かった状態。自動同期の対象から外し、内容は
// 端末に残す（新しい依頼への送信は本人がカードから改めて行う）。
// closed-by-other = 同じ案件・同じ依頼への別の応答が受領されて
// その依頼が終了したため、この預かりはもう送る必要がなくなった
// 状態（2026-11-19、Codex先生の追加相談 指摘2）。削除は受領を
// 確認できた操作だけに限り、こちらは自動同期の対象から外して
// 内容を端末に残す（破棄は本人がバナーから行う）。
// comment-unrecorded = 応答自体は確定したが、コメントだけが
// サーバーに記録されていないことが分かった状態（ステージ7指摘
// 1・高、subtask 1650）。旧サーバーはコメントを無視して「済」
// だけ確定するため、種別・依頼ID・コメントの3点照合で検知する。
// 自動同期の対象から外し、コメントは端末に残してバナーで案内
// する（破棄は本人がバナーから行う）。
state: "grace" | "pending" | "stale-request" | "closed-by-other" | "comment-unrecorded";
// localStorage に保存できずメモリ上にだけ保持している預かり。
// 実行時だけの区別で、localStorage へ書き出す JSON には含めない。
memoryOnly?: boolean;
// サーバーが応答を拒否し、自動再送を停止した控え。手動で再送できる。
sendRejected?: true;
// IndexedDB の退避ストアへの保存が確認できた預かり（item 139
// subtask 1869）。localStorage が使えない環境でも、ページを閉じ
// た後に控えが残る。memoryOnly と同じく実行時だけの区別で、
// localStorage・退避ストアへ書き出す JSON には含めない。
evacPersisted?: boolean;
};

// 送信境界の引数組み立て（item 139 subtask 1334、Codex先生の
// 6回目レビュー指摘・高1）：同期エンジン（App.tsx の
// PendingWaitingBanner）がサーバーへ送る presented_* は、こ
// こで預かりから組み立てる。presentedTargetTitle は
// `?? undefined` で潰さない：null は「対象が表示されなかっ
// た」という確定値で、項目省略（undefined＝旧形式の預かりで
// 照合を省略する）とは意味が違う。対象が完了済みの間に預け
// た null を省略して送ると、サーバーはタイトル照合を省略
// し、その後再開された同じ対象を完了してしまう。
export function buildWaitingDoneSendArgs(op: PendingWaitingOp) {
return {
item_id: op.itemId,
request_id: op.requestId,
target_version: op.targetVersion ?? null,
operation_id: op.operationId,
presented_instruction: op.presentedInstruction ?? null,
presented_answer_mode: op.presentedAnswerMode ?? undefined,
presented_target_subtask_id: op.presentedTargetSubtaskId,
presented_confirmation_ids: op.presentedConfirmationIds ?? undefined,
presented_confirmation_titles: op.presentedConfirmationTitles ?? undefined,
presented_target_title: op.presentedTargetTitle,
// 済みコメント（INBOX ステージ3、subtask 1632）：任意入力。
// 空なら null（コメントなしの済み）。waiting_operations.
// comment にだけ載せ、status_note へは混ぜない。
comment: op.comment ?? null,
};
}

// コメント付き「済み」の受領確認（ステージ7指摘1・高、subtask
// 1650）：operation_found だけではコメントが保存されたか分からな
// い。旧サーバーはコメントを無視して「済」だけ確定するため、種別・
// 依頼ID・コメントの3点が一致して初めて受領済みとする。コメント
// なしの「済」・「やり直し」は照合なし（true を返す）。
export function commentReceiptMatches(
  op: Pick<PendingWaitingOp, "kind" | "comment" | "requestId">,
  receipt: {
    operation_kind: "done" | "redo" | null;
    operation_request_id: string | null;
    operation_comment: string | null;
  },
): boolean {
  if (op.kind !== "done" || op.comment == null) return true;
  return (
    receipt.operation_kind === "done" &&
    receipt.operation_request_id === op.requestId &&
    receipt.operation_comment === op.comment
  );
}

export function buildWaitingRedoSendArgs(op: PendingWaitingOp) {
return {
item_id: op.itemId,
comment: op.comment ?? "",
request_id: op.requestId,
target_version: op.targetVersion ?? null,
operation_id: op.operationId,
presented_instruction: op.presentedInstruction ?? null,
presented_answer_mode: op.presentedAnswerMode ?? undefined,
presented_target_subtask_id: op.presentedTargetSubtaskId,
presented_target_title: op.presentedTargetTitle,
};
}

const WAITING_PENDING_PREFIX = "jin-bu-bodo:waiting-pending:";
// コメント付き「済」の控えの分離先（ステージ7再レビュー指摘1・高、
// subtask 1655）：旧版タブが従来の接頭辞を走査し、新版形式の控えを
// コメントなしで「済」として送って共有の控えを削除する経路があっ
// た。コメント付き「済」だけを旧版が走査しない v2 接頭辞へ分け、
// 旧版の自動再送がコメントを失うことを防ぐ。コメントなしの「済」
// と「やり直し」は従来の接頭辞のまま（旧版が扱っても失うものが
// ないため）。新版は両方の接頭辞を読む。従来キーに残るコメント
// 付き「済」は migrateLegacyCommentedDoneOps で v2 へ移す。
const WAITING_PENDING_V2_PREFIX = "jin-bu-bodo:waiting-pending-v2:";

// 控えの保存先の接頭辞：コメント付き「済」だけ v2、それ以外は従来。
function pendingKeyPrefix(
  op: Pick<PendingWaitingOp, "kind" | "comment">,
): string {
  return op.kind === "done" && op.comment != null
    ? WAITING_PENDING_V2_PREFIX
    : WAITING_PENDING_PREFIX;
}

// localStorage が使えない環境での保持先（ページの生存期間だけ）。
const memoryOps = new Map<string, PendingWaitingOp>();
// 退避先の読み書きを待っている間に破棄・受領済みになった控えを戻さない。
const removedOps = new Set<string>();
// IndexedDB の退避ストアへの保存が確認できた操作ID（このセッシ
// ョンで退避を確認したもの。item 139 subtask 1869）。読み出しで
// は memoryOnly と同じく実行時フラグ（evacPersisted）として付け
// る。再水和で localStorage へ書き戻せた控えは退避行ごと消える
// ため、フラグも要らない。破棄・受領済みで消すときはここからも
// 外す。
const evacuatedOpIds = new Set<string>();

/* 預かり一覧の購読（useSyncExternalStore 用）：モジュールレベルの
リスナー集合＋スナップショットのキャッシュ。保存・削除のたびに
notify し、別タブでの変更（storage イベント）でも追随する。 */
const pendingWaitingListeners = new Set<() => void>();
let pendingWaitingSnapshot: PendingWaitingOp[] | null = null;

// 移行未完了の控え（ステージ7再レビュー2巡目指摘・高、subtask
// 1658）：v2 への移行書き込みが失敗し、退避ストアへの退避もでき
// なかったコメント付き「済」。旧版が従来キーを消した後も、この
// タブで本人がコメントを回収できるよう、表示専用の控えを保持する。
const migrationIncompleteOps = new Map<string, PendingWaitingOp>();
const migrationIncompleteListeners = new Set<() => void>();
let migrationIncompleteSnapshot: PendingWaitingOp[] | null = null;

function notifyMigrationIncompleteChanged(): void {
  migrationIncompleteSnapshot = null;
  for (const fn of [...migrationIncompleteListeners]) fn();
}

function markMigrationIncomplete(op: PendingWaitingOp): void {
  migrationIncompleteOps.set(op.operationId, op);
  notifyMigrationIncompleteChanged();
}

function clearMigrationIncomplete(operationId: string): void {
  if (migrationIncompleteOps.delete(operationId)) {
    notifyMigrationIncompleteChanged();
  }
}

// 移行未完了の控えの一覧（表示側が「移行未完了」の案内を出す
// ために読む）。空なら移行未完了はない。
export function readMigrationIncompleteOps(): PendingWaitingOp[] {
  const out = [...migrationIncompleteOps.values()];
  out.sort((a, b) => a.createdAt - b.createdAt);
  return out;
}

function subscribeMigrationIncompleteOps(fn: () => void): () => void {
  migrationIncompleteListeners.add(fn);
  return () => {
    migrationIncompleteListeners.delete(fn);
  };
}

function getMigrationIncompleteSnapshot(): PendingWaitingOp[] {
  if (!migrationIncompleteSnapshot) {
    migrationIncompleteSnapshot = readMigrationIncompleteOps();
  }
  return migrationIncompleteSnapshot;
}

export function useMigrationIncompleteOps(): PendingWaitingOp[] {
  return useSyncExternalStore(
    subscribeMigrationIncompleteOps,
    getMigrationIncompleteSnapshot,
    getMigrationIncompleteSnapshot,
  );
}

function parseStoredOp(raw: string): PendingWaitingOp | null {
try {
const v: unknown = JSON.parse(raw);
if (
v!= null &&
typeof v === "object" &&
typeof (v as PendingWaitingOp).operationId === "string" &&
typeof (v as PendingWaitingOp).itemId === "number" &&
((v as PendingWaitingOp).kind === "done" ||
(v as PendingWaitingOp).kind === "redo") &&
typeof (v as PendingWaitingOp).requestId === "string" &&
((v as PendingWaitingOp).state === "grace" ||
(v as PendingWaitingOp).state === "pending" ||
(v as PendingWaitingOp).state === "stale-request" ||
(v as PendingWaitingOp).state === "closed-by-other" ||
(v as PendingWaitingOp).state === "comment-unrecorded")
) {
const op = v as PendingWaitingOp;
return {
operationId: op.operationId,
itemId: op.itemId,
itemTitle: typeof op.itemTitle === "string"? op.itemTitle: "",
kind: op.kind,
requestId: op.requestId,
// 旧形式の預かり（targetVersion なし）は null として読む。
// 旧預かりは従来経路の依頼で target_version は null のため、
// 照合は一致する（後方互換）。
targetVersion:
typeof op.targetVersion === "string" ? op.targetVersion : null,
presentedInstruction:
typeof op.presentedInstruction === "string"
? op.presentedInstruction
: null,
// 応答範囲のスナップショット（subtask 1328）：型が正しいも
// のだけ読み戻す。旧形式の預かり（項目なし・型違い）は
// undefined として読み、照合を省略する。
presentedAnswerMode:
op.presentedAnswerMode === "legacy" ||
op.presentedAnswerMode === "standalone" ||
op.presentedAnswerMode === null
? op.presentedAnswerMode
: undefined,
presentedTargetSubtaskId:
typeof op.presentedTargetSubtaskId === "number" ||
op.presentedTargetSubtaskId === null
? op.presentedTargetSubtaskId
: undefined,
presentedConfirmationIds:
Array.isArray(op.presentedConfirmationIds) &&
op.presentedConfirmationIds.every((x) => typeof x === "number")
? [...op.presentedConfirmationIds]
: undefined,
// 見たタイトルのスナップショット（subtask 1332、高3）：型
// が正しいものだけ読み戻す。旧形式の預かり（項目なし・型違
// い）は undefined として読み、照合を省略する。対象タイト
// ルの null は「表示されなかった」確定値として保持する。
presentedConfirmationTitles:
Array.isArray(op.presentedConfirmationTitles) &&
op.presentedConfirmationTitles.every((x) => typeof x === "string")
? [...op.presentedConfirmationTitles]
: undefined,
presentedTargetTitle:
typeof op.presentedTargetTitle === "string" ||
op.presentedTargetTitle === null
? op.presentedTargetTitle
: undefined,
comment: typeof op.comment === "string"? op.comment: null,
redoDraftRevision:
typeof op.redoDraftRevision === "string"
? op.redoDraftRevision
: undefined,
createdAt: typeof op.createdAt === "number"? op.createdAt: 0,
// 猶予期限（段7-C-2）：数値のときだけ読み戻す。grace なのに
// 期限が読めない預かりは期限 0（＝即昇格）として扱い、猶予
// のまま滞留させない。
graceUntil: typeof op.graceUntil === "number"? op.graceUntil: undefined,
state: op.state,
sendRejected: op.sendRejected === true ? true : undefined,
};
}
} catch {
// 壊れた控えは無視する（読めない控えは同期できない）。
}
return null;
}

function readStoredOps(prefix: string): PendingWaitingOp[] {
  const out: PendingWaitingOp[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const op = parseStoredOp(raw);
      if (op) out.push(op);
    }
  } catch {
    // localStorage 自体が使えない環境では空として扱う。
  }
  return out;
}

export function readAllPendingWaitingOps(): PendingWaitingOp[] {
  const byId = new Map<string, PendingWaitingOp>();
  // v2 を先に読み、同じ操作IDが両方に残っている場合は v2 を正と
  // する（移行の途中で両方に残った古いコピーを拾わないため）。
  for (const op of readStoredOps(WAITING_PENDING_V2_PREFIX)) {
    byId.set(op.operationId, op);
  }
  for (const op of readStoredOps(WAITING_PENDING_PREFIX)) {
    if (!byId.has(op.operationId)) byId.set(op.operationId, op);
  }
  // メモリ保持分が正（保存に失敗した時点の最新状態）なので上書きする。
  // 退避ストアへの保存が確認できたものは evacPersisted を付ける
  // （item 139 subtask 1869）。
  for (const op of memoryOps.values()) {
    const memory = {
      ...op,
      memoryOnly: true,
      ...(evacuatedOpIds.has(op.operationId)
        ? { evacPersisted: true as const }
        : {}),
    };
    byId.set(op.operationId, preferAdvancedOp(byId.get(op.operationId) ?? memory, memory));
  }
  const out = [...byId.values()];
  out.sort((a, b) => a.createdAt - b.createdAt);
  return out;
}

function readDestinationOp(op: PendingWaitingOp): PendingWaitingOp | null {
  const raw = localStorage.getItem(pendingKeyPrefix(op) + op.operationId);
  return raw == null ? null : parseStoredOp(raw);
}

// 控えの状態の進み具合による合流（preferAdvancedOp）は
// waitingEvacStore.ts が持つ（sub 2245 v2 で移動。循環 import
// を避けるため順序の正は退避ストア側に置く）。

// 従来キーに残っているコメント付き「済」の控えを v2 へ移す
// （ステージ7再レビュー指摘1・高、subtask 1655）。移行時は操作ID
// と依頼IDを維持する（保存した JSON をそのまま移すため、文面・
// presented_* も変わらない）。従来キーを離れた件数を返す。モジュ
// ール読込時と storage イベント時に呼ぶ：新版タブが開いた時点で
// 従来キーから消えるため、同じブラウザで開いている旧版タブの自動
// 再送がコメント付き「済」を拾えなくなる。
//
// v2 への書き込みが失敗した場合（ステージ7再レビュー2巡目指摘・
// 高、subtask 1658）：従来キーに控えを残したままにすると、旧版
// タブの自動再送がコメントなしで「済」を送って控えを削除し、
// コメントがどこにも残らなくなる。そこで失敗した控えは旧版から
// 読めない退避ストア（IndexedDB）へ退避し、読み戻しで保存を
// 確認してから従来キーを削除する。退避した控えはこのタブのメモ
// リ保持へも載せ、新版の同期エンジンがコメント付きで送れるよう
// にする。退避もできない場合は従来キーを残し、移行未完了として
// 記録する（表示側がコメントのコピーと旧版タブの終了を案内する）。
// 例外は投げない（呼び出し側は待たずに呼ぶため）。
export async function migrateLegacyCommentedDoneOps(): Promise<number> {
  let migrated = 0;
  let targets: { key: string; raw: string; op: PendingWaitingOp }[];
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(WAITING_PENDING_PREFIX)) keys.push(key);
    }
    targets = [];
    for (const key of keys) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const op = parseStoredOp(raw);
      if (!op || op.kind !== "done" || op.comment == null) continue;
      targets.push({ key, raw, op });
    }
  } catch {
    // localStorage 自体が使えない環境では何もしない。
    return migrated;
  }
  for (const { key, raw, op } of targets) {
    if (removedOps.has(op.operationId)) continue;
    const v2Key = WAITING_PENDING_V2_PREFIX + op.operationId;
    try {
      if (localStorage.getItem(v2Key) == null) {
        localStorage.setItem(v2Key, raw);
      }
      localStorage.removeItem(key);
      clearMigrationIncomplete(op.operationId);
      migrated += 1;
    } catch {
      // v2 への書き込み失敗：退避ストアへ退避し、保存を確認
      // してから従来キーを削除する。
      const evacuated = await evacuatePendingWaitingOp(op);
      if (removedOps.has(op.operationId)) continue;
      if (evacuated) {
        try {
          localStorage.removeItem(key);
        } catch {
          // 従来キーが消せなくても、退避済みの控えが正本に
          // なる。読み出しは v2・メモリ保持を優先するため、
          // 残った従来キーの古いコピーが表示に紛れ込むこと
          // はない（次回の移行で再度試みる）。
        }
        clearMigrationIncomplete(op.operationId);
        evacuatedOpIds.add(op.operationId);
        // このタブでコメント付きのまま送れるようメモリ保持
        // へ載せる（退避ストアは次回タブを開いたときの再水和
        // 用の正本）。
        const current = readAllPendingWaitingOps().find((row) => row.operationId === op.operationId);
        memoryOps.set(op.operationId, { ...preferAdvancedOp(evacuated, current), memoryOnly: true });
        notifyPendingWaitingChanged();
        migrated += 1;
      } else {
        // 退避も失敗：従来キーは残し、移行未完了として記録
        // する。控えは従来キーに残るため新版のバナーには未
        // 送信のコメント付きで表示されコピーできる。旧版タブ
        // の自動再送が走る危険が残るため、表示側は
        // useMigrationIncompleteOps を見て旧版タブの終了を
        // 案内する。
        markMigrationIncomplete(op);
      }
    }
  }
  return migrated;
}

// 退避ストアに残っている控えを、このタブで送れる状態へ戻す。
// v2 へ書き戻せるものは v2 へ戻して退避ストアから消し、書き戻
// せないものはメモリ保持へ載せる。モジュール読込時に移行の後で
// 呼ぶ（タブを閉じる前に送れなかった退避済みの控えを拾うため）。
// 戻した件数を返す。例外は投げない。
export async function rehydrateEvacuatedOps(): Promise<number> {
  let rehydrated = 0;
  const ops = await readEvacuatedPendingWaitingOps();
  for (const op of ops) {
    if (removedOps.has(op.operationId)) continue;
    const memory = memoryOps.get(op.operationId);
    let latest = preferAdvancedOp(op, memory);
    try {
      const stored = readDestinationOp(op);
      latest = preferAdvancedOp(preferAdvancedOp(op, stored), memory);
      if (latest !== stored) {
        const { memoryOnly: _memoryOnly, ...serializable } = latest;
        localStorage.setItem(pendingKeyPrefix(latest) + latest.operationId, JSON.stringify(serializable));
      }
      memoryOps.delete(op.operationId);
      await removeEvacuatedPendingWaitingOp(op.operationId);
      evacuatedOpIds.delete(op.operationId);
      clearMigrationIncomplete(op.operationId);
      rehydrated += 1;
    } catch {
      // localStorage へ書き戻せない環境ではメモリ保持へ載せる。
      // 退避行は残したままにするため、ページを閉じた後も控えは
      // 残る（item 139 subtask 1869）。表示側には退避済みとして
      // 知らせる。
      evacuatedOpIds.add(op.operationId);
      memoryOps.set(op.operationId, { ...latest, memoryOnly: true });
      rehydrated += 1;
    }
  }
  if (rehydrated > 0) notifyPendingWaitingChanged();
  return rehydrated;
}

export function readPendingWaitingOp(
operationId: string,
): PendingWaitingOp | null {
return (
readAllPendingWaitingOps().find((o) => o.operationId === operationId)??
null
);
}

// 「済」の送信猶予の長さ（段7-C-2、仕様 §10.11(a)）：押して
// から5秒間は取り消せる。
export const WAITING_DONE_GRACE_MS = 5_000;

// 猶予期限が来た grace の預かりを pending へ昇格させる（段7-
// C-2）。同期エンジン（App.tsx）が定期的に呼ぶ。昇格は保存を
// 読み直して grace のままのときだけ書き換えるため、本人の取
// り消し（預かりの削除）や別タブでの昇格と競合しない（読み直
// した時点で grace でなければ触らない）。期限が読めない
// grace（graceUntil なし）は期限切れとして昇格させ、猶予の
// まま滞留させない。昇格した件数を返す。
export function promoteDueGraceWaitingOps(
  nowMs: number = Date.now(),
): number {
  let promoted = 0;
  for (const op of readAllPendingWaitingOps()) {
    if (op.state !== "grace") continue;
    if ((op.graceUntil ?? 0) > nowMs) continue;
    const current = readPendingWaitingOp(op.operationId);
    if (!current || current.state !== "grace") continue;
    savePendingWaitingOp({
      ...current,
      state: "pending",
      graceUntil: undefined,
    });
    promoted += 1;
  }
  return promoted;
}

function notifyPendingWaitingChanged(): void {
pendingWaitingSnapshot = null;
for (const fn of [...pendingWaitingListeners]) fn();
}

/* 預かりを保存する。localStorage に保存できたら永続化済みとして
true、例外（容量超過・プライベートモード・ストレージ制限のある
ホスト環境等）ならメモリに保持して true を返す。メモリ保持でも
送信は続けられるため、保存の失敗だけで送信を止めることはしない
（subtask 863）。false は将来の別要因のために残す契約で、現状の
実装では返らない。 */
export function savePendingWaitingOp(op: PendingWaitingOp): boolean {
  removedOps.delete(op.operationId);
  if (
    op.kind === "done" &&
    op.comment != null &&
    (op.sendRejected || (op.state !== "pending" && op.state !== "grace"))
  ) {
    // 退避中も停止状態を永続化する。既に削除された退避行は作り直さない。
    // grace（送信猶予中）は停止状態ではないため対象にしない
    // （段7-C-2：猶予はこのタブの保存だけで完結し、昇格時に
    // pending として通常経路へ戻る）。
    void updateEvacuatedPendingWaitingOp(op);
  }
  const { memoryOnly: _memoryOnly, evacPersisted: _evacPersisted, ...serializable } = op;
  const prefix = pendingKeyPrefix(op);
  const otherPrefix = prefix === WAITING_PENDING_V2_PREFIX
    ? WAITING_PENDING_PREFIX
    : WAITING_PENDING_V2_PREFIX;
  try {
    localStorage.setItem(prefix + op.operationId, JSON.stringify(serializable));
    memoryOps.delete(op.operationId);
    clearMigrationIncomplete(op.operationId);
    try {
      localStorage.removeItem(otherPrefix + op.operationId);
    } catch {
      // 旧キーの削除は次回の移行で再度試みる。
    }
  } catch {
    memoryOps.set(op.operationId, { ...op, memoryOnly: true });
    // localStorage が使えない環境でも、IndexedDB の退避ストアへ
    // 逃がしてページを閉じた後に残す（item 139 subtask 1869）。
    // 保存が確認できたら退避済みとして表示に反映する。退避もで
    // きない場合はメモリ保持のまま送信は続ける（表示側は「この
    // ページを開いている間に」と案内する）。
    void evacuatePendingWaitingOp(op).then((saved) => {
      if (removedOps.has(op.operationId)) return;
      // 保存された行がこの預かりと同じ状態のときだけ退避済みと
      // する（古い状態の行が残っていた場合は、その状態が正のた
      // め、今回の状態は退避できていない）。
      if (saved && saved.state === op.state) {
        evacuatedOpIds.add(op.operationId);
        notifyPendingWaitingChanged();
      }
    });
  }
  notifyPendingWaitingChanged();
  return true;
}

export function removePendingWaitingOp(operationId: string): void {
  removedOps.add(operationId);
  memoryOps.delete(operationId);
  evacuatedOpIds.delete(operationId);
  clearMigrationIncomplete(operationId);
  // 退避ストアに残っている同じ操作IDの控えも消す（送信済み・
  // 破棄済みの控えが次回の再水和で蘇らないようにする）。失敗し
  // ても呼び出し側の処理は続ける。
  void removeEvacuatedPendingWaitingOp(operationId);
  try {
// 両方の接頭辞から消す（移行の途中で両方に残っている場合も含む）。
localStorage.removeItem(WAITING_PENDING_PREFIX + operationId);
localStorage.removeItem(WAITING_PENDING_V2_PREFIX + operationId);
} catch {
// 消せなくても購読側の再読込で実態に合わせる。
}
notifyPendingWaitingChanged();
}

function subscribePendingWaitingOps(fn: () => void): () => void {
pendingWaitingListeners.add(fn);
return () => {
pendingWaitingListeners.delete(fn);
};
}

function getPendingWaitingSnapshot(): PendingWaitingOp[] {
if (!pendingWaitingSnapshot) {
pendingWaitingSnapshot = readAllPendingWaitingOps();
}
return pendingWaitingSnapshot;
}

export function usePendingWaitingOps(): PendingWaitingOp[] {
return useSyncExternalStore(
subscribePendingWaitingOps,
getPendingWaitingSnapshot,
getPendingWaitingSnapshot,
);
}

if (typeof window!== "undefined") {
// 新版タブが開いた時点で、従来キーに残るコメント付き「済」を v2
// へ移す（ステージ7再レビュー指摘1・高、subtask 1655）。旧版タブ
// の自動再送が走る前に従来キーから消えるため、コメントの欠落を
// 防ぐ。移行の後で退避ストアの再水和も行う（前回タブを閉じる前に
// 送れなかった退避済みの控えを拾うため）。購読が始まる前のため
// 通知は不要。
void migrateLegacyCommentedDoneOps().then(() =>
  rehydrateEvacuatedOps(),
);
// 別タブで預かりが増減したら、このタブの表示も追随させる。
window.addEventListener("storage", (e) => {
if (
e.key == null ||
e.key.startsWith(WAITING_PENDING_PREFIX) ||
e.key.startsWith(WAITING_PENDING_V2_PREFIX)
) {
// 別タブ（旧版タブを含む）が従来キーへコメント付き「済」を
// 保存した場合は、このタブで v2 へ移す。
if (e.key != null && e.key.startsWith(WAITING_PENDING_PREFIX)) {
void migrateLegacyCommentedDoneOps();
}
notifyPendingWaitingChanged();
}
});
}
