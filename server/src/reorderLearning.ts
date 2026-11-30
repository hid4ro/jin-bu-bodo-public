// 手動の並べ替えの学習・第2段階（集計）（item 139 subtask 1048、
// 2026-11-22、Codex先生の相談4・相談5（codex_queue_refine_
// 20261122.md）と stage2/3 相談（codex_stage23_waitingrecheck_
// consult_20261122.md）の設計）。
//
// 第2段階は「根拠を見て訂正できる集計」：
// - 1操作＝1票として数える。先頭への移動で複数件追い越しても、
//   追い越した件数ではなく操作1件として数える（第1段階の記録
//   単位そのまま）。
// - 集計はこの関数の都度計算（読み取り専用）。集計テーブルは
//   作らない。本人の訂正（queue_reorder_corrections）だけが保存
//   され、ここでは入力として受け取る。
// - 段階ゲートは有効操作数（全イベント数−除外された操作数）で
//   判定する：0〜29回は「学習中」（learning。集計は返さない）、
//   30回から集計（aggregating）、50回から stage3 の提案が可能
//   （proposal_ready。提案そのものは stage3＝subtask 1049 の
//   範囲で、ここでは可否の段階だけを返す）。
// - 傾向はカテゴリ単位。根拠の厚みとして、操作数・異なる案件数・
//   逆向き数（主方向と逆向きの操作数）・最終観測日を出す。
// - 相手との比較は、追い越した相手のカテゴリ（overtaken_
//   categories、新規イベントから保存）で数える。属性不明（0063
//   以前の行で列が NULL）のイベントは不明として別に数え、比較
//   には混ぜない。
// - 訂正の2種類は集計への効き方が違う：操作の除外は票数から
//   除く。「提案に使わない」（tendency_disabled）は票数を変え
//   ず、傾向に印だけを付ける。傾向の説明の書き換え
//   （tendency_note）は票数も印も変えず、表示文だけを差し替える。

export const REORDER_LEARNING_AGGREGATE_THRESHOLD = 30;
export const REORDER_LEARNING_PROPOSAL_THRESHOLD = 50;

export type ReorderLearningStage =
  | "learning"
  | "aggregating"
  | "proposal_ready";

export type ReorderLearningEvent = {
  id: number;
  itemId: number;
  fromRank: number | null;
  toRank: number;
  operation: string;
  overtakenItemIds: string;
  overtakenCategories: string | null;
  category: string;
  createdAtMs: number;
};

export type ReorderLearningCorrection = {
  kind: string;
  eventId: number | null;
  tendencyKey: string | null;
  note: string | null;
};

export type ReorderCategoryTendency = {
  category: string;
  total_count: number;
  up_count: number;
  down_count: number;
  // 主方向（票の多い方。同数なら up）。逆向き数は主方向と逆の票数。
  direction: "up" | "down";
  reverse_count: number;
  distinct_item_count: number;
  last_observed_at: string;
  // 「提案に使わない」指定（票数は変えない訂正）。
  proposal_disabled: boolean;
  // 本人が書き換えた傾向の説明（無ければ null）。
  note: string | null;
};

export type ReorderOpponentPair = {
  category: string;
  direction: "up" | "down";
  overtaken_category: string;
  count: number;
};

export type ReorderLearningSummary = {
  stage: ReorderLearningStage;
  total_operation_count: number;
  excluded_operation_count: number;
  valid_operation_count: number;
  aggregate_threshold: number;
  proposal_threshold: number;
  proposal_enabled: boolean;
  // 学習中（有効操作数30未満）は集計を表示しないため、傾向・
  // 相手比較・属性不明件数は空／0で返す（段階と件数だけを返す）。
  tendencies: ReorderCategoryTendency[];
  opponent_pairs: ReorderOpponentPair[];
  unknown_opponent_event_count: number;
};

function directionOf(operation: string): "up" | "down" {
  return operation === "move_up" || operation === "move_to_top"
    ? "up"
    : "down";
}

function parseJsonArray(raw: string | null): string[] {
  if (raw == null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string");
  } catch {
    return [];
  }
}

export function summarizeReorderLearning(args: {
  events: ReorderLearningEvent[];
  corrections: ReorderLearningCorrection[];
}): ReorderLearningSummary {
  const excludedIds = new Set(
    args.corrections
      .filter((c) => c.kind === "event_exclusion" && c.eventId != null)
      .map((c) => c.eventId as number),
  );
  const disabledKeys = new Set(
    args.corrections
      .filter((c) => c.kind === "tendency_disabled" && c.tendencyKey != null)
      .map((c) => c.tendencyKey as string),
  );
  const notes = new Map<string, string>();
  for (const c of args.corrections) {
    if (c.kind === "tendency_note" && c.tendencyKey != null && c.note != null) {
      notes.set(c.tendencyKey, c.note);
    }
  }

  const valid = args.events.filter((e) => !excludedIds.has(e.id));
  const validCount = valid.length;
  const stage: ReorderLearningStage =
    validCount >= REORDER_LEARNING_PROPOSAL_THRESHOLD
      ? "proposal_ready"
      : validCount >= REORDER_LEARNING_AGGREGATE_THRESHOLD
        ? "aggregating"
        : "learning";
  const base: ReorderLearningSummary = {
    stage,
    total_operation_count: args.events.length,
    // 除外として数えるのは、実在するイベントを指している訂正だけ
    // （案件削除でイベントが消えた後に残った訂正は数えない）。
    excluded_operation_count: args.events.filter((e) => excludedIds.has(e.id))
      .length,
    valid_operation_count: validCount,
    aggregate_threshold: REORDER_LEARNING_AGGREGATE_THRESHOLD,
    proposal_threshold: REORDER_LEARNING_PROPOSAL_THRESHOLD,
    proposal_enabled: validCount >= REORDER_LEARNING_PROPOSAL_THRESHOLD,
    tendencies: [],
    opponent_pairs: [],
    unknown_opponent_event_count: 0,
  };
  if (stage === "learning") return base;

  // カテゴリ別の傾向（1操作＝1票）。
  const byCategory = new Map<
    string,
    {
      up: number;
      down: number;
      items: Set<number>;
      lastMs: number;
    }
  >();
  for (const e of valid) {
    const row = byCategory.get(e.category) ?? {
      up: 0,
      down: 0,
      items: new Set<number>(),
      lastMs: 0,
    };
    if (directionOf(e.operation) === "up") row.up += 1;
    else row.down += 1;
    row.items.add(e.itemId);
    if (e.createdAtMs > row.lastMs) row.lastMs = e.createdAtMs;
    byCategory.set(e.category, row);
  }
  base.tendencies = [...byCategory.entries()]
    .map(([category, row]) => {
      const direction: "up" | "down" = row.up >= row.down ? "up" : "down";
      return {
        category,
        total_count: row.up + row.down,
        up_count: row.up,
        down_count: row.down,
        direction,
        reverse_count: direction === "up" ? row.down : row.up,
        distinct_item_count: row.items.size,
        last_observed_at: new Date(row.lastMs).toISOString(),
        proposal_disabled: disabledKeys.has(category),
        note: notes.get(category) ?? null,
      };
    })
    .sort(
      (a, b) =>
        b.total_count - a.total_count ||
        (a.category < b.category ? -1 : a.category > b.category ? 1 : 0),
    );

  // 相手との比較：追い越した相手のカテゴリを、動かした案件の
  // カテゴリ×方向×相手カテゴリで数える。1操作の中で同じ相手
  // カテゴリを複数追い越しても、比較は操作単位で1回だけ数える
  // （1操作＝1票の原則を比較でも保つ）。属性不明（列が NULL）の
  // イベントは比較に混ぜず、件数だけを別に返す。
  const pairCounts = new Map<string, ReorderOpponentPair>();
  let unknown = 0;
  for (const e of valid) {
    if (e.overtakenCategories == null) {
      unknown += 1;
      continue;
    }
    const direction = directionOf(e.operation);
    for (const overtakenCategory of new Set(
      parseJsonArray(e.overtakenCategories),
    )) {
      const key = `${e.category}\0${direction}\0${overtakenCategory}`;
      const row = pairCounts.get(key) ?? {
        category: e.category,
        direction,
        overtaken_category: overtakenCategory,
        count: 0,
      };
      row.count += 1;
      pairCounts.set(key, row);
    }
  }
  base.opponent_pairs = [...pairCounts.values()].sort(
    (a, b) =>
      b.count - a.count ||
      (a.category < b.category ? -1 : a.category > b.category ? 1 : 0) ||
      (a.overtaken_category < b.overtaken_category
        ? -1
        : a.overtaken_category > b.overtaken_category
          ? 1
          : 0),
  );
  base.unknown_opponent_event_count = unknown;
  return base;
}
