// INBOXホームのライブアクティビティ欄（ステージ4、subtask 449、E決定）。
// 4系統を1つの欄に統合する：①稼働中の担当（PeopleStrip の作業中
// カード＋待機中の名簿。ブラウザ担当の名簿とサブエージェントの
// ツリーも PeopleStrip の中に含まれる）②宿題一覧 ③ブラウザ担当
// 一覧（PeopleStrip 内）④未処理バナー（送信待ちの確認依頼の状態）。
//
// 器だけのコンポーネントで、ステージ1の InboxHome と同じ流儀：
// 中身は App.tsx 側が作った既存コンポーネントをスロットとして
// 受け取り、状態は持たない。データとコールバックは App から渡す。
// 集計ロジックには触らない（PeopleStrip・ReservePoolSheet・
// PendingWaitingBannerDisplay は現行のまま流用する）。
// 並びは未処理バナー→稼働中の担当→宿題の順。未処理バナーは通常
// は何も描かない（預かりが無いときは null）ため、ふだんの見た目
// は稼働中の担当から始まる。
import type { ReactNode } from "react";

export function InboxLiveActivity({
  peopleSlot,
  homeworkSlot,
  pendingSlot,
}: {
  peopleSlot: ReactNode;
  // 宿題（手が空いたらプール）は T1 で第3章へ移したため任意。
  // 渡さなければ出さない。
  homeworkSlot?: ReactNode;
  pendingSlot: ReactNode;
}) {
  // sub 2017（2026-11-30 Claude案 回答①）：「いま作業中の
  // 人はいません」から「全N件」までの間隔を半分くらいに締める
  // ため、ライブ欄の下余白は mb-3（12px）にする。
  return (
    <section aria-label="ライブアクティビティ" className="mb-3">
      {/* 【見出し整理・subtask 2005／2007、2026-11-30 本人訂正】
          小見出し（旧「動いている」）は付けない。本人の決定で、
          見出しラベルの重複を無くし、区切りは余白と面で分かる
          形にする。aria-label は支援技術向けに残す。 */}
      {pendingSlot}
      {peopleSlot}
      {homeworkSlot}
    </section>
  );
}
