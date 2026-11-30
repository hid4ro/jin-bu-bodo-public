// 手動の並べ替えの学習・第3段階（個別提案）の純粋関数（item 139
// subtask 1049、2026-11-23、Codex先生の stage2/3 相談の設計）。
// stage2 の集計（reorderLearning.ts）から、「新規案件をキューへ
// 入れる位置」の提案を1件計算する。DB には触らない（読み取りは
// actions.ts 側が担い、ここは要約＋現在のキューの並び＋候補案件
// だけを受け取る）。
//
// 設計の芯：
// - 提案に使う傾向は「別案件でも繰り返され、反例が多くないも
//   の」だけ（isReorderTendencyUsable）。「提案に使わない」指定
//   の傾向は、対象カテゴリ自身の傾向としても、相手比較の駆動
//   側としても使わない。
// - 位置は相手比較（opponent_pairs）の前後エビデンスで決める。
//   対象カテゴリ C とキュー内のカテゴリ D について、
//   before(C,D)＝「C が D を繰り上げで追い越した回数」＋「D が
//   C を繰り下げで追い越した回数」、after(C,D) はその逆。
//   挿入位置のスコアは「前に置く相手には after−before、後ろに
//   置く相手には before−after」の合計で、最も合意の大きい位置
//   を選ぶ。同点なら傾向の主方向へ寄せる（up＝手前、down＝奥）。
// - 固定順位（rank_locked）はまたがない：挿入で固定行の順位番
//   号が変わる位置は候補にしない（saveRankOrderOn の区間の空き
//   判定と同じ規則で判定する）。
// - 相手比較のエビデンスが薄い（合計2未満）場合は根拠不足とし
//   て提案しない。傾向だけでは位置を決めない。

import type {
  ReorderCategoryTendency,
  ReorderLearningEvent,
  ReorderLearningSummary,
  ReorderOpponentPair,
} from "./reorderLearning";

// 提案に使える傾向の厚み：別案件2件以上で繰り返され、主方向が
// 3票以上、逆向きは主方向の1/3以下。
export const REORDER_PROPOSAL_MIN_DISTINCT_ITEMS = 2;
export const REORDER_PROPOSAL_MIN_DIRECTION_COUNT = 3;
// 位置を決める相手比較エビデンスの最低合計。
export const REORDER_PROPOSAL_MIN_PAIR_EVIDENCE = 2;
// 参照操作として提案に残す件数の上限。
export const REORDER_PROPOSAL_MAX_REFERENCE_EVENTS = 10;

export function isReorderTendencyUsable(
  tendency: ReorderCategoryTendency,
): boolean {
  if (tendency.proposal_disabled) return false;
  const directionCount = Math.max(tendency.up_count, tendency.down_count);
  return (
    tendency.distinct_item_count >= REORDER_PROPOSAL_MIN_DISTINCT_ITEMS &&
    directionCount >= REORDER_PROPOSAL_MIN_DIRECTION_COUNT &&
    tendency.reverse_count * 3 <= directionCount
  );
}

export type ReorderProposalQueueRow = {
  id: number;
  category: string;
  rank: number;
  rankLocked: boolean;
};

export type ReorderProposalCandidate = {
  id: number;
  category: string;
};

// 挿入位置（0始まり）が固定順位を壊さないか。saveRankOrderOn の
// 保存規則と同じ歩き方で、固定行の順位が自分の番より手前に来て
// しまう挿入を弾く。
export function isReorderInsertionFeasible(
  queue: ReorderProposalQueueRow[],
  index: number,
): boolean {
  let cursor = 1;
  for (let i = 0; i <= queue.length; i++) {
    if (i === index) {
      cursor++;
      continue;
    }
    const row = queue[i < index ? i : i - 1]!;
    if (row.rankLocked) {
      if (row.rank < cursor) return false;
      cursor = row.rank + 1;
    } else {
      cursor++;
    }
  }
  return true;
}

export function feasibleReorderInsertionIndices(
  queue: ReorderProposalQueueRow[],
): number[] {
  const result: number[] = [];
  for (let index = 0; index <= queue.length; index++) {
    if (isReorderInsertionFeasible(queue, index)) result.push(index);
  }
  return result;
}

function pairCount(
  pairs: ReorderOpponentPair[],
  category: string,
  direction: "up" | "down",
  overtakenCategory: string,
): number {
  let total = 0;
  for (const pair of pairs) {
    if (
      pair.category === category &&
      pair.direction === direction &&
      pair.overtaken_category === overtakenCategory
    ) {
      total += pair.count;
    }
  }
  return total;
}

function parseOvertakenCategories(raw: string | null): string[] {
  if (raw == null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string");
  } catch {
    return [];
  }
}

export type ReorderProposalComputation =
  | {
      ok: true;
      index: number;
      beforeItemId: number | null;
      afterItemId: number | null;
      basis: ReorderCategoryTendency;
      pairEvidence: number;
      referenceEventIds: number[];
    }
  | {
      ok: false;
      reason:
        | "stage_not_ready"
        | "no_tendency"
        | "tendency_unusable"
        | "insufficient_pair_evidence"
        | "no_feasible_position";
    };

export function computeReorderProposal(args: {
  summary: ReorderLearningSummary;
  events: ReorderLearningEvent[];
  queue: ReorderProposalQueueRow[];
  candidate: ReorderProposalCandidate;
}): ReorderProposalComputation {
  const { summary, events, queue, candidate } = args;
  if (!summary.proposal_enabled) {
    return { ok: false, reason: "stage_not_ready" };
  }
  const basis = summary.tendencies.find(
    (t) => t.category === candidate.category,
  );
  if (!basis) return { ok: false, reason: "no_tendency" };
  if (!isReorderTendencyUsable(basis)) {
    return { ok: false, reason: "tendency_unusable" };
  }
  // 「提案に使わない」傾向は相手比較の駆動側にも使わない。
  const disabledCategories = new Set(
    summary.tendencies.filter((t) => t.proposal_disabled).map((t) => t.category),
  );
  const pairs = summary.opponent_pairs.filter(
    (p) => !disabledCategories.has(p.category),
  );
  const category = candidate.category;
  const before = (other: string) =>
    pairCount(pairs, category, "up", other) +
    pairCount(pairs, other, "down", category);
  const after = (other: string) =>
    pairCount(pairs, category, "down", other) +
    pairCount(pairs, other, "up", category);

  let pairEvidence = 0;
  for (const row of queue) {
    pairEvidence += before(row.category) + after(row.category);
  }
  if (pairEvidence < REORDER_PROPOSAL_MIN_PAIR_EVIDENCE) {
    return { ok: false, reason: "insufficient_pair_evidence" };
  }

  const feasible = feasibleReorderInsertionIndices(queue);
  if (feasible.length === 0) {
    return { ok: false, reason: "no_feasible_position" };
  }
  let bestIndex = feasible[0]!;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const index of feasible) {
    let score = 0;
    for (let i = 0; i < queue.length; i++) {
      const b = before(queue[i]!.category);
      const a = after(queue[i]!.category);
      score += i < index ? a - b : b - a;
    }
    // 同点は傾向の主方向へ寄せる（up＝手前の小さい位置、down＝
    // 奥の大きい位置）。feasible は昇順なので、down のときだけ
    // 同点でも後勝ちにする。
    if (
      score > bestScore ||
      (score === bestScore && basis.direction === "down")
    ) {
      bestScore = score;
      bestIndex = index;
    }
  }

  // 参照操作：対象カテゴリ自身の操作と、対象カテゴリを追い越し
  // た操作（相手比較の元になった操作）を新しい順に残す。
  const referenceEventIds = events
    .filter(
      (e) =>
        e.category === category ||
        parseOvertakenCategories(e.overtakenCategories).includes(category),
    )
    .sort((a, b) => b.createdAtMs - a.createdAtMs || b.id - a.id)
    .slice(0, REORDER_PROPOSAL_MAX_REFERENCE_EVENTS)
    .map((e) => e.id);

  return {
    ok: true,
    index: bestIndex,
    beforeItemId: bestIndex > 0 ? queue[bestIndex - 1]!.id : null,
    afterItemId: bestIndex < queue.length ? queue[bestIndex]!.id : null,
    basis,
    pairEvidence,
    referenceEventIds,
  };
}
