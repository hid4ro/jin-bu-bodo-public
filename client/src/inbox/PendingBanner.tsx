// 未処理バナー（送信待ちの確認依頼の状態）の表示側（INBOX ステージ4、
// subtask 449、E決定：ライブアクティビティへの統合）。
//
// 従来は App.tsx の PendingWaitingBanner が同期エンジンと表示を
// 一体で持ち、main 先頭に描かれていた。ステージ4で分離する：
// 同期エンジン（PendingWaitingSyncEngine）は App.tsx に残り、
// アプリ全体を包む形で常駐する（マウント条件は従来どおりデモ表示
// 中は無効）。表示だけがこのコンポーネントになり、ライブ欄
// （InboxLiveActivity の pendingSlot）に収まる。
// エンジンと表示の受け渡しは下の Context で行う。表示側は
// usePendingWaitingOps() で預かり一覧そのものを読み、成功表示と
// 予算切れ集合と「今すぐ再送」は Context からもらう。
// 表示は赤字の警告ではない（本人ルール：赤字警告はガチの緊急時
// のみ）。従来どおり対応待ち色の枠＋通常の文字で出す。
// ステージ7指摘4・中（subtask 1650）：確認の全件画面にも同じ表示
// を置くため、このコンポーネントは概要のライブ欄と確認タブの両方
// から使う。未送信のコメントは「済」「やり直し」の両種類とも表示
// し、コピーできるようにする（従来は「やり直し」だけだった）。
// ステージ7再レビュー2巡目［高］の後続（subtask 1659）：保存先の
// 移行が完了していない控え（useMigrationIncompleteOps）には、
// コメントのコピーと旧バージョンのタブを閉じる案内を出す。移行に
// 失敗した控えは旧版タブからも見えるため、旧版がコメントなしで
// 送信してしまう前に、本人へこの手順を伝えるのが目的。
import { createContext, useContext, useState } from "react";
import "./bplus.css";
import {
  removePendingWaitingOp,
  useMigrationIncompleteOps,
  usePendingWaitingOps,
  type PendingWaitingOp,
} from "../waitingPendingStore";

// App.tsx の copyToClipboard と同じ段取り（inbox/ から App.tsx
// へ import すると循環になるため、ここで持つ）。
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

function CopyCommentButton({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "ok" | "ng">("idle");
  return (
    <button
      type="button"
      aria-label="未送信のコメントをコピーする"
      onClick={async () => {
        const ok = await copyToClipboard(text);
        setState(ok ? "ok" : "ng");
        window.setTimeout(() => setState("idle"), 2000);
      }}
      className="shrink-0 rounded-md border border-[var(--border)] px-2 py-1 text-xs font-bold text-[var(--text)]"
    >
      {state === "ok"
        ? "コピーしました"
        : state === "ng"
          ? "コピーできませんでした"
          : "コピー"}
    </button>
  );
}

export type WaitingSyncNotice = {
  key: number;
  title: string;
};

export type PendingWaitingSyncValue = {
  /** 同期エンジンが有効か（デモ表示中は false で表示も出さない）。 */
  enabled: boolean;
  /** このセッションで送信成功した応答の表示（6秒で消える）。 */
  notices: WaitingSyncNotice[];
  /** 短い間隔の再送予算を使い切った操作IDの集合。 */
  exhaustedIds: ReadonlySet<string>;
  /** 指定の預かりを今すぐ再送する（エンジン側の startOp）。 */
  resend: (op: PendingWaitingOp) => void;
};

export const PendingWaitingSyncContext =
  createContext<PendingWaitingSyncValue>({
    enabled: false,
    notices: [],
    exhaustedIds: new Set<string>(),
    resend: () => {},
  });

export function usePendingWaitingSync(): PendingWaitingSyncValue {
  return useContext(PendingWaitingSyncContext);
}

/** 未処理バナーの表示。預かりが無く成功表示も無ければ何も描かない
    （従来の PendingWaitingBanner と同じ条件）。 */
export function PendingWaitingBannerDisplay({ successAs = "row" }: {
  /** 「記録しました」の出し方。row＝この欄の一行（従来）。toast＝画面の下に浮かぶ知らせ
      （B+ の板：一行を差し込むと、答えた直後に画面全体が上下に動いてしまうため）。 */
  successAs?: "row" | "toast";
} = {}) {
  const { enabled, notices, exhaustedIds, resend } =
    usePendingWaitingSync();
  const ops = usePendingWaitingOps();
  const migrationIncomplete = useMigrationIncompleteOps();
  const migrationIncompleteIds = new Set(migrationIncomplete.map((op) => op.operationId));
  const visibleById = new Map(migrationIncomplete.map((op) => [op.operationId, op]));
  for (const op of ops) visibleById.set(op.operationId, op);
  // 猶予中（grace）の預かりは「同期待ち」ではない（段7-C-2、
  // 仕様 §10.11(a)）：まだ送信されておらず、状態表示と取り消
  // しは確認依頼カード側の専用バーが担うため、ここには出さな
  // い（最終分岐の「依頼が更新されたため未送信です」に落ちる
  // のも防ぐ）。
  const visibleOps = [...visibleById.values()]
    .filter((op) => op.state !== "grace")
    .sort((a, b) => a.createdAt - b.createdAt);
  if (!enabled) return null;
  if (visibleOps.length === 0 && notices.length === 0) return null;
  const successToasts = successAs === "toast" && notices.length > 0 && <div className="bp">
    <p className="toast on up" role="status">✓ 『{notices.at(-1)!.title}』の応答を記録しました</p>
  </div>;
  if (successToasts && visibleOps.length === 0) return successToasts;

  return (<>
    {successToasts}
    <section
      aria-label="対応待ち応答の同期待ち"
      className="mb-3 rounded-[var(--radius-md)] px-4 py-3"
      style={{
        background: "var(--surface)",
        boxShadow: "var(--sheet-shadow)",
      }}
    >
      {successAs === "row" && notices.map((n) => (
        <p
          key={n.key}
          role="status"
          className="py-1 text-sm font-bold"
          style={{ color: "var(--done)" }}
        >
          ✓ 『{n.title}』の応答を記録しました
        </p>
      ))}
      {visibleOps.length > 0 && (
        <ul className="divide-y divide-[var(--border)]">
          {visibleOps.map((op) => (
            <li key={op.operationId} className="py-2">
              <p className="text-sm font-bold text-[var(--text)]">
                『{op.itemTitle}』への{op.kind === "done" ? "「済み」" : "「やり直し」"}の応答
              </p>
              {/* 未送信のコメントは「済」「やり直し」の両種類とも表示
                  し、コピーできるようにする（ステージ7指摘4・中：
                  従来は「やり直し」だけ表示され、「済」コメントは
                  回収できなかった）。 */}
              {op.comment && (
                <div className="mt-0.5 flex flex-wrap items-start gap-2">
                  <p className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere] text-sm text-[var(--dim)]">
                    {op.comment}
                  </p>
                  <CopyCommentButton text={op.comment} />
                </div>
              )}
              {migrationIncompleteIds.has(op.operationId) ? (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span
                    role="status"
                    className="text-sm font-bold"
                    style={{ color: "var(--waiting-text)" }}
                  >
                    保存先の移行が完了していません。このページを閉じると控えが失われる場合があります。コメントをコピーして、旧バージョンのタブを閉じてください。
                  </span>
                  <button
                    type="button"
                    aria-label={`『${op.itemTitle}』の移行未完了の控えを破棄する`}
                    onClick={() => removePendingWaitingOp(op.operationId)}
                    className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--dim)]"
                  >
                    破棄
                  </button>
                </div>
              ) : op.state === "pending" ? (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span
                    role="status"
                    className="text-sm font-bold"
                    style={{ color: "var(--waiting-text)" }}
                  >
                    {op.sendRejected
                      ? "応答を記録できなかったため、自動再送を停止しました。応答の控えは残っています。"
                      : op.memoryOnly
                        ? op.evacPersisted
                          ? exhaustedIds.has(op.operationId)
                            ? "端末に控えを保存済み・サーバーでの記録を確認できていません（間隔をあけて再送します）"
                            : "端末に控えを保存済み・同期待ち（自動で送信・再送します）"
                          : exhaustedIds.has(op.operationId)
                            ? "サーバーでの記録を確認できていません（このページを開いている間に、間隔をあけて再送します）"
                            : "同期待ち（このページを開いている間に自動で送信・再送します）"
                        : exhaustedIds.has(op.operationId)
                          ? "端末に保存済み・サーバーでの記録を確認できていません（間隔をあけて再送します）"
                          : "端末に保存済み・同期待ち（自動で送信・再送します）"}
                    {op.sendRejected && op.memoryOnly &&
                      " 再読み込みやページを閉じると、控えが消える場合があります。"}
                  </span>
                  <button
                    type="button"
                    aria-label={`『${op.itemTitle}』の応答を今すぐ再送する`}
                    onClick={() => resend(op)}
                    className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--text)]"
                  >
                    今すぐ再送
                  </button>
                  {op.sendRejected && (
                    <button
                      type="button"
                      aria-label={`『${op.itemTitle}』の未送信の応答控えを破棄する`}
                      onClick={() => removePendingWaitingOp(op.operationId)}
                      className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--dim)]"
                    >
                      破棄
                    </button>
                  )}
                </div>
              ) : op.state === "closed-by-other" ? (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span
                    role="status"
                    className="text-sm font-bold"
                    style={{ color: "var(--prio-high)" }}
                  >
                    この依頼は別の応答で終了しました。内容は端末に残っています
                  </span>
                  <button
                    type="button"
                    aria-label={`『${op.itemTitle}』の未送信の応答控えを破棄する`}
                    onClick={() => removePendingWaitingOp(op.operationId)}
                    className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--dim)]"
                  >
                    破棄
                  </button>
                </div>
              ) : op.state === "comment-unrecorded" ? (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span
                    role="status"
                    className="text-sm font-bold"
                    style={{ color: "var(--waiting-text)" }}
                  >
                    応答は確定したがコメントは未記録です。コメントは端末に残っています
                  </span>
                  <button
                    type="button"
                    aria-label={`『${op.itemTitle}』の未記録のコメント控えを破棄する`}
                    onClick={() => removePendingWaitingOp(op.operationId)}
                    className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--dim)]"
                  >
                    破棄
                  </button>
                </div>
              ) : (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span
                    role="status"
                    className="text-sm font-bold"
                    style={{ color: "var(--prio-high)" }}
                  >
                    依頼が更新されたため未送信です。内容は端末に残っています
                  </span>
                  <button
                    type="button"
                    aria-label={`『${op.itemTitle}』の未送信の応答控えを破棄する`}
                    onClick={() => removePendingWaitingOp(op.operationId)}
                    className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--dim)]"
                  >
                    破棄
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  </>);
}
