// INBOX ステージ3（2026-11-27）：確認依頼カード。
// 確認依頼の並び順（新しい順）と、カード内の文面表示をここに置く。
// 応答フロー（済み・やり直し）本体は App.tsx の WaitingResponseActions
// に残し、そちらはカード内のインライン展開で開く。

import { LinkifiedText } from "./linkify";
import type { WaitingCardRequestFields } from "../waitingCardContent";

/* waitingItems（App.tsx の SummaryItem）のうち、並び替えに必要な
   字段だけの構造型。SummaryItem 自体は App.tsx で API の返り値から
   導かれるため、循環参照を避けてここでは字段を直書きする。 */
export type WaitingSortItem = {
  id: number;
  waiting_request: {
    request_id: string;
    created_at: string;
    published_at: string | null;
  } | null;
};

/* ---- 並び順（本人決定A：新しい順） ----
   確認依頼は「本人へ届いた時刻」＝ published_at が新しいものから
   並べる。未掲載（published_at なし）のものは作成時刻 created_at
   で比べる。同着は依頼ID→案件IDの順で安定させる。
   waitingItems（App.tsx）で使う。waiting_request を持たない案件は
   末尾へ（waitingItems には通常入らないが、防御として）。 */
export function waitingNewestFirst<T extends WaitingSortItem>(items: T[]): T[] {
  const keyOf = (item: T): number => {
    const r = item.waiting_request;
    if (!r) return Number.NEGATIVE_INFINITY;
    const at = r.published_at ?? r.created_at;
    const ms = at ? Date.parse(at) : Number.NaN;
    return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
  };
  return [...items].sort((a, b) => {
    const diff = keyOf(b) - keyOf(a);
    if (diff !== 0) return diff;
    const ra = a.waiting_request?.request_id ?? "";
    const rb = b.waiting_request?.request_id ?? "";
    if (ra !== rb) return ra < rb ? -1 : 1;
    return a.id - b.id;
  });
}

/* 確認依頼カード内の文面（App.tsx から移動、ステージ3）。
   並びは統合仕様の「してほしいこと→案件名・依頼元→確認対象→
   ボタン」：案件名・依頼元はカード上部のタイトル・メタ行にあり、
   この要約部では「してほしいこと」（instruction）を先頭に置き、
   その後に確認対象（target_label／target_version）を置く。
   従来は対象が先だったが、ステージ3で順序を入れ替えた。 */
export function WaitingRequestSummary({
  request,
  instructionText,
  hideTarget,
}: {
  request: WaitingCardRequestFields;
  // 見た目ラウンド第2段・段3（仕様 §6.2）：カード側で第一文を
  // 「一文」として大きく切り出した残りをここへ渡す。undefined の
  // ときは従来どおり instruction 全文を出す。
  instructionText?: string | null;
  // 段3fix1、中7：依頼文が空で確認対象（target_label／
  // target_version）が見出しに昇格したときは、要約側の「対象：」
  // 行を二重に出さない。
  hideTarget?: boolean;
}) {
  const instruction =
    instructionText === undefined ? request.instruction : instructionText;
  const target = [request.target_label, request.target_version]
    .filter((v): v is string => v != null)
    .join(" / ");
  return (
    <span className="block text-sm leading-snug text-[var(--text)]">
      {instruction && (
        <span className="block whitespace-pre-wrap">
          <LinkifiedText text={instruction} />
        </span>
      )}
      {target && !hideTarget && (
        <span className="block font-bold">対象：{target}</span>
      )}
      {request.prerequisites && (
        <span className="block text-xs text-[var(--dim)]">
          必要なもの：{request.prerequisites}
        </span>
      )}
      {request.done_criteria && (
        <span className="block text-xs text-[var(--dim)]">
          済みの条件：{request.done_criteria}
        </span>
      )}
    </span>
  );
}
