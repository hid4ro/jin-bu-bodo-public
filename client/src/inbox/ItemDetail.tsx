// INBOX ステージ5（2026-11-27）：案件詳細の並べ替え。
// 詳細の並びは統合仕様の確定事項10：案件名 → 確認依頼へのジャンプ
// → サブタスク → 成果物 → 報告。進捗（n/m）は上部の1か所だけ。
// 状態管理は元の場所（App.tsx の ItemCard／QueueDetail）に残し、
// ここは描画の器とジャンプ／確認依頼セクション／進捗表示だけを置く。
// サーバー側の変更なし。確認依頼は1案件あたり open が最大1件
// （DB の partial unique index）のため、件数表示は 1件で正しい。

import { WaitingRequestSummary } from "./WaitingCard";
import type { WaitingCardRequestFields } from "../waitingCardContent";

/* 確認依頼セクションのアンカーID。ItemCard（対応待ちタブの応答
   ボタン）と QueueDetail（詳細内の確認依頼セクション）で共用し、
   ジャンプ先を一本化する。 */
export function itemDetailWaitingAnchorId(itemId: number): string {
  return `item-detail-waiting-${itemId}`;
}

/* 確認依頼セクションへスクロールする。OS の軽減設定では
   即時スクロールにする（確定事項8）。 */
export function scrollToItemDetailWaiting(itemId: number): void {
  const el = document.getElementById(itemDetailWaitingAnchorId(itemId));
  if (!el) return;
  const reduced = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
}

/* 詳細の上部に置く「確認依頼 ◯件」ジャンプ（確定事項10）。
   確認依頼を一番下に埋もれさせないための導線で、押すと詳細内の
   確認依頼セクション（QueueDetail）／応答ボタン（ItemCard）へ
   移動する。open な依頼がある案件にだけ出す。
   見た目ラウンド §4.5：地のピルをやめ、オレンジの文字＋右端の
   矢印チップ＋下線バー（44%）の様式にする。ヒーローカード上では
   ラベルを白地＋濃い橙文字のチップにして、橙グラデーションの
   明るい端とのコントラスト 4.5:1 以上を確保する（subtask 1666、
   再レビュー指摘4）。 */
export function ItemDetailJump({
  itemId,
  count,
}: {
  itemId: number;
  count: number;
}) {
  return (
    <button
      type="button"
      onClick={() => scrollToItemDetailWaiting(itemId)}
      aria-label={`確認依頼 ${count}件へ移動`}
      className="vis-jump relative mt-2 flex w-full items-center gap-2 pb-2 text-left text-[15px] font-bold"
    >
      <span className="vis-jump-label">
        確認依頼 {count}件
      </span>
      <span
        aria-hidden="true"
        className="vis-jump-arrow ml-auto grid h-7 w-7 shrink-0 place-items-center rounded-full text-base leading-none"
      >
        ›
      </span>
      <span
        aria-hidden="true"
        className="vis-jump-bar absolute bottom-0 left-0 h-[3px] w-[44%] rounded-full"
      />
    </button>
  );
}

/* 詳細内の確認依頼セクション（QueueDetail 用）。open な依頼の文面
   を WaitingRequestSummary（ステージ3のカード部品と共通）で出す。
   回答そのものは「確認」タブのカードで行うため、ここは表示専用で
   ボタンは置かない（応答フローの二重化をしない）。 */
export function ItemDetailWaitingSection({
  itemId,
  request,
}: {
  itemId: number;
  request: WaitingCardRequestFields;
}) {
  return (
    <section
      id={itemDetailWaitingAnchorId(itemId)}
      aria-label="確認依頼"
      className="mt-2.5 border-t border-dashed border-[var(--border)] pt-2"
      style={{ scrollMarginTop: 150 }}
    >
      <p
        className="text-[13px] font-bold"
        style={{ color: "var(--waiting)" }}
      >
        確認依頼
      </p>
      <div className="mt-1">
        <WaitingRequestSummary request={request} />
      </div>
      <p className="mt-1 text-xs text-[var(--dim)]">
        回答は「確認」タブのカードから行えます。
      </p>
    </section>
  );
}

/* サブタスクの集計進捗（確定事項10：上部の1か所だけ）。
   ItemCard の畳んだ要約にあった「n/m 完了＋バー」を、開閉状態に
   関わらず詳細の上部で1回だけ出すための部品。QueueDetail にも
   同じ部品を使い、2か所に増やさない。
   見た目ラウンド §4.5：件数は Inter 40px の大きな数字で右に置き、
   バーは 6px の緑グラデーションにする。 */
export function ItemDetailProgress({
  done,
  total,
}: {
  done: number;
  total: number;
}) {
  if (total <= 0) return null;
  const pct = (done / total) * 100;
  return (
    <div className="mt-1.5">
      <div className="flex items-baseline gap-2">
        <p className="text-[13px] font-bold text-[var(--dim)]">サブタスク</p>
        <span
          className="vis-num ml-auto font-extrabold leading-none"
          style={{ fontSize: 40, color: "var(--ink)" }}
          aria-hidden="true"
        >
          {done}/{total}
        </span>
      </div>
      <div
        className="mt-1.5 h-1.5 overflow-hidden rounded-full"
        style={{ background: "var(--track)" }}
        role="progressbar"
        aria-valuenow={done}
        aria-valuemax={total}
        aria-label={`サブタスク進捗 ${done}/${total}`}
      >
        <div
          className="h-full rounded-full [transition:width_.5s_ease]"
          style={{
            width: `${pct}%`,
            background:
              "linear-gradient(90deg, var(--working), var(--working-2))",
          }}
        />
      </div>
    </div>
  );
}
