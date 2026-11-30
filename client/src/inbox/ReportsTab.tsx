// 報告タブの器（INBOX ステージ6、subtask 449）。
// 中身は現行の ReportsSection（App.tsx）をそのままスロットで受け、
// 並び（新しい順）・既読管理・末尾の「隠す」常時表示の例外ルールは
// すべて現行のまま。ここで足すのは INBOX の見出しと件数表示だけ。
// 状態は持たない。末尾にあった一覧・検証への入口行は段6（§9.1、
// subtask 1800）で廃止し、画面移動は下部タブバーへ一本化した。
import type { ReactNode } from "react";
import { InfoButton } from "./ActionSheet";

export function InboxReportsTab({
  unreadCount,
  totalCount,
  children,
}: {
  unreadCount: number;
  totalCount: number;
  children: ReactNode;
}) {
  return (
    <div className="vis-screen-enter">
      {/* 段5（§8.5、subtask 1797）：見出し下の説明文のうち
          並びの説明は ⓘ の説明シートへ移す。未読の有無は状態の
          情報なので、そのまま見出し下に残す。 */}
      <h2 className="mb-1 flex flex-wrap items-center gap-x-1 text-xl font-extrabold tracking-tight text-[var(--text)]">
        <span>結果報告 {totalCount}件</span>
        <InfoButton
          label="結果報告の説明を開く"
          title="結果報告"
          lines={["全案件の報告を新しい順に並べています。"]}
        />
      </h2>
      <p className="mb-3 text-xs text-[var(--dim)]">
        {unreadCount > 0
          ? `未読 ${unreadCount}件があります。`
          : "未読の報告はありません。"}
      </p>
      {children}
    </div>
  );
}
