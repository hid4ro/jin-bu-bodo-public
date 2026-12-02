// INBOX ステージ5（2026-11-27）：案件詳細の並べ替え。
// 詳細の並びは統合仕様の確定事項10：案件名 → 確認依頼へのジャンプ
// → サブタスク → 成果物 → 報告。進捗（n/m）は上部の1か所だけ。
// 状態管理は元の場所（App.tsx の ItemCard／QueueDetail）に残し、
// ここは描画の器とジャンプ／確認依頼セクション／進捗表示だけを置く。
// サーバー側の変更なし。確認依頼は1案件あたり open が最大1件
// （DB の partial unique index）のため、件数表示は 1件で正しい。

import type { ReactNode } from "react";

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

/* サブタスクの集計進捗（確定事項10：上部の1か所だけ）。
   ItemCard の畳んだ要約にあった「n/m 完了＋バー」を、開閉状態に
   関わらず詳細の上部で1回だけ出すための部品。QueueDetail にも
   同じ部品を使い、2か所に増やさない。
   【item 69 subtask 2045、ディベート統合案（確定・凍結）】
   見出し行は「小数字＋並べ替えボタン、すぐ下に細バー」にする。
   40px の特大カウンタは置かない（統合案のサブタスク節）。
   並べ替えボタンは呼び出し側が actions に渡し、数字と同じ行の
   右端に出す（渡さない呼び出しでは数字だけの行になる）。 */
/* サブタスクの進捗バーだけ（「0/1」の下の細バー）。高さは4px
   （item 69 subtask 1881、W3：統合決定の「0/1」と高さ4pxの
   細いバー1本）。見出し付きの ItemDetailProgress と、見出しを
   持たない開閉行（対応待ち詳細の「サブタスク 0/1 ›」）で共用する。 */
export function SubtaskProgressBar({
  done,
  total,
}: {
  done: number;
  total: number;
}) {
  const pct = total > 0 ? (done / total) * 100 : 0;
  return (
    <div
      className="mt-1.5 h-1 overflow-hidden rounded-full"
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
  );
}

export function ItemDetailProgress({
  done,
  total,
  actions,
}: {
  done: number;
  total: number;
  /** 見出し行の右端に出す操作（並べ替えボタン等）。 */
  actions?: ReactNode;
}) {
  if (total <= 0) return null;
  return (
    <div className="mt-1.5">
      <div className="flex items-center gap-2">
        {/* item 69 subtask 1905（D1）：見出しは16px、数字は
            14〜16pxへ（統合決定の寸法感。旧12pxの小数字は廃止）。 */}
        <p className="text-base font-bold text-[var(--dim)]">
          サブタスク
          <span className="ml-1.5 text-sm font-medium">
            {done}/{total} 完了
          </span>
        </p>
        {actions != null && <span className="ml-auto flex items-center">{actions}</span>}
      </div>
      <SubtaskProgressBar done={done} total={total} />
    </div>
  );
}
