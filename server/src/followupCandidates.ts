// 後続起票の3区分判定（item 139 subtask 2147、2026-12-02、第3
// ゲーム最終仕様 論点A）。DB に触らない純粋関数だけを置く。
//
// 仕様の要点：
// - カテゴリ1（構造化された確定済み宣言）とカテゴリ2（定型
//   ルール）は、対象が一意に定まり必須パラメータが検証できる
//   場合に限り、共通登録API経由で正式起票してよい。
// - カテゴリ3（散文からの推測）は正式起票しない。推測した後
//   続は dedup_key（親ID＋種別＋成果物／バージョン）付きの
//   「確認候補」として保存し、重複登録を防ぐ。
// - カテゴリ1・2でも必須パラメータが欠けた場合は、黙って捨て
//   ずに確認候補へフォールバックする（合格試験ケース）。
// - 定型ルールの登録・変更には担当AIの承認が必須。見張りは
//   ルールを自分で増やせないため、未承認ルールの発火は起票も
//   候補化もせず却下する。
// - 起票は「キューへ積む」まで。開始は共通開始APIの担当で、
//   この判定は開始を決めない。

import type { FollowupKind, FollowupSource } from "./schema";

export type { FollowupKind, FollowupSource };
export { FOLLOWUP_KINDS, FOLLOWUP_SOURCES } from "./schema";

export interface FollowupInput {
  source: FollowupSource;
  kind: FollowupKind;
  // 起票対象の成果物名やバージョン。dedup_key の構成要素。
  artifact: string;
  // 対象が一意に定まり、必須パラメータがそろって検証できたか。
  hasRequiredParams: boolean;
  // 定型ルール（source = "rule"）が担当AIの承認済みか。
  ruleApproved: boolean;
}

export type FollowupDecision =
  | { action: "register" }
  | { action: "candidate"; reason: string }
  | { action: "reject"; reason: string };

export function decideFollowup(input: FollowupInput): FollowupDecision {
  if (input.source === "prose") {
    // 散文からの推測は、パラメータがそろって見えても正式起票
    // しない（カテゴリ3）。
    return {
      action: "candidate",
      reason: "散文からの推測のため確認候補として保存する",
    };
  }
  if (input.source === "rule" && !input.ruleApproved) {
    // 未承認の定型ルールは使えない。候補化もしない（見張りが
    // 候補を量産して実質的にルールを増やす抜け道を作らない）。
    return {
      action: "reject",
      reason: "定型ルールが未承認のため起票も候補化もしない",
    };
  }
  if (!input.hasRequiredParams) {
    // 必須パラメータ欠損は黙って捨てず、確認候補へフォール
    // バックする。
    return {
      action: "candidate",
      reason: "必須パラメータが欠けているため確認候補へフォールバックする",
    };
  }
  return { action: "register" };
}

// 確認候補の dedup_key（申し送りで確定した冪等キーの形：親ID
// ＋種別enum＋成果物／バージョン）。同じ完了イベントを再処理
// しても、同じキーで候補は1件にそろう。
export function followupDedupKey(
  parentItemId: number,
  kind: FollowupKind,
  artifact: string,
): string {
  return `followup:${parentItemId}:${kind}:${artifact}`;
}
