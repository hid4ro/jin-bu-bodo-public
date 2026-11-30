// 予定タブの器（INBOX ステージ6、subtask 449）。
// 並びは統合仕様の確定事項12どおり「その他の予定 → タイムライン」。
// その他の予定は otherPlans.ts の規則で抽出した行で、タップすると
// 案件の詳細（編集フォーム）が開く。タイムラインは現行の
// Timeline をスロットでそのまま受け、中身は変えない（B決定）。
// 状態は持たない。
import type { ReactNode } from "react";
import { InfoButton } from "./ActionSheet";
import { otherPlanDateLabel, type OtherPlanItem } from "./otherPlans";

export function InboxPlansTab({
  plans,
  now,
  onOpenItem,
  timelineSlot,
}: {
  plans: readonly OtherPlanItem[];
  now: Date;
  onOpenItem: (id: number) => void;
  timelineSlot: ReactNode;
}) {
  return (
    <div className="vis-screen-enter">
      {/* その他の予定：キューに入っていない案件のうち、着手予定が
          決まっているもの（締切か開始予定日あり）。ホームのキュー下
          にある「その他の案件」欄と同じ顔ぶれ。 */}
      <section aria-label="その他の予定" className="mb-6">
        {/* 段5（§8.5、subtask 1797）：見出し下の説明文は ⓘ の
            説明シートへ移し、見出しには件数だけを残す。 */}
        <h2 className="mb-2 flex flex-wrap items-center gap-x-1 text-xl font-extrabold tracking-tight text-[var(--text)]">
          <span>その他の予定 {plans.length}件</span>
          <InfoButton
            label="その他の予定の説明を開く"
            title="その他の予定とは"
            lines={[
              "キューに入っていない案件のうち、着手予定が決まっているものです。",
              "タップすると詳細が開きます。",
            ]}
          />
        </h2>
        {plans.length === 0 ? (
          <p className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-3 text-sm text-[var(--dim)]">
            着手予定の決まったその他の案件はありません
          </p>
        ) : (
          <ul className="space-y-1.5">
            {plans.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onOpenItem(item.id)}
                  aria-label={`「${item.title}」の詳細を開く`}
                  className="flex w-full flex-wrap items-baseline gap-x-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-left"
                >
                  <span className="min-w-0 flex-1 break-words text-sm font-bold text-[var(--text)]">
                    {item.title}
                  </span>
                  <span className="text-[11px] text-[var(--dim)]">
                    {item.category}
                  </span>
                  <span className="text-xs font-bold text-[var(--dim)]">
                    {otherPlanDateLabel(item, now)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {timelineSlot}
      {/* 末尾にあった一覧・検証への入口行は段6（§9.1、subtask
          1800）で廃止し、画面移動は下部タブバーへ一本化した。 */}
    </div>
  );
}
