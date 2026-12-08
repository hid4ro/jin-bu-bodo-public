import { ArrowLeftIcon } from "./ActionSheet";

// 内部ビュー（一覧・検証）から概要へ戻る共通の導線。
// かつてここにあった「ほかの画面：一覧／検証」の入口行
// （InboxOtherScreens）は、段6（§9.1、subtask 1800）で廃止した：
// 画面移動の置き場は下部タブバー（概要／報告／予定／検証）へ
// 一本化し、検証は正式なタブへ昇格した（§9.2）。一覧は内部
// ビューとして残り、検証タブ末尾のテキストリンクから辿る
// （§9.4）。一覧・検証の側には「概要へ戻る」ボタンを置き、
// 下部バーの概要以外にも戻る導線を残す。

export function InboxBackButton({
  onBack,
  label = "概要へ戻る",
}: {
  onBack: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onBack}
      aria-label={label}
      className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-raised)] px-3 py-1.5 text-xs font-bold text-[var(--text)]"
    >
      {/* 矢印は文字グリフではなく SVG（段5・§8.2、subtask 1799）。 */}
      <ArrowLeftIcon size={14} />
      {label}
    </button>
  );
}
