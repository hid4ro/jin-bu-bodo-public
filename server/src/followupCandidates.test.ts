// 後続起票の3区分判定のテスト（item 139 subtask 2147、
// 2026-12-02、第3ゲーム最終仕様 論点A の合格試験ケースから単体
// で検証できるものを固定する）。
//
// 固定する条件：
// - 散文の完了記録から決定的キーを作ると、正式起票せず確認候
//   補として保存する（dedup_key 付き）。
// - 必須パラメータが欠けた場合はフォールバックで確認候補化す
//   る（黙って捨てない）。
// - 未承認の定型ルールは起票も候補化もしない（見張りはルール
//   を自分で増やせない）。
// - 構造化宣言と承認済みルールは、パラメータがそろえば正式起
//   票してよい。
import { describe, expect, test } from "bun:test";
import { decideFollowup, followupDedupKey } from "./followupCandidates";

describe("後続起票の3区分判定", () => {
  test("散文からの推測は確認候補（パラメータがそろって見えても起票しない）", () => {
    const decision = decideFollowup({
      source: "prose",
      kind: "next_phase",
      artifact: "v2",
      hasRequiredParams: true,
      ruleApproved: false,
    });
    expect(decision.action).toBe("candidate");
  });

  test("構造化宣言で必須パラメータ欠損ならフォールバックで確認候補化", () => {
    const decision = decideFollowup({
      source: "structured",
      kind: "fix",
      artifact: "diff-r1",
      hasRequiredParams: false,
      ruleApproved: false,
    });
    expect(decision.action).toBe("candidate");
  });

  test("構造化宣言でパラメータがそろえば正式起票", () => {
    const decision = decideFollowup({
      source: "structured",
      kind: "review",
      artifact: "diff-r1",
      hasRequiredParams: true,
      ruleApproved: false,
    });
    expect(decision.action).toBe("register");
  });

  test("承認済み定型ルールはパラメータがそろえば正式起票、欠ければ候補化", () => {
    expect(
      decideFollowup({
        source: "rule",
        kind: "recheck",
        artifact: "weekly",
        hasRequiredParams: true,
        ruleApproved: true,
      }).action,
    ).toBe("register");
    expect(
      decideFollowup({
        source: "rule",
        kind: "recheck",
        artifact: "weekly",
        hasRequiredParams: false,
        ruleApproved: true,
      }).action,
    ).toBe("candidate");
  });

  test("未承認の定型ルールは起票も候補化もしない", () => {
    const decision = decideFollowup({
      source: "rule",
      kind: "next_phase",
      artifact: "v2",
      hasRequiredParams: true,
      ruleApproved: false,
    });
    expect(decision.action).toBe("reject");
  });
});

describe("確認候補の dedup_key", () => {
  test("親ID＋種別＋成果物で決定的に作られる", () => {
    expect(followupDedupKey(139, "next_phase", "v2")).toBe(
      "followup:139:next_phase:v2",
    );
    expect(followupDedupKey(139, "next_phase", "v2")).toBe(
      followupDedupKey(139, "next_phase", "v2"),
    );
    expect(followupDedupKey(139, "next_phase", "v3")).not.toBe(
      followupDedupKey(139, "next_phase", "v2"),
    );
  });
});
