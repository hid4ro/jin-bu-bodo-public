// キュー着手の順位計画（2026-11-21、item 139／subtask 848、Codex先生の
// 確定設計「キューの着手2モード化」）。
//
// 定義：
// - 順位 rank は本人が決めたキューの消化順。画面は保存された順位で
//   一列表示する。
// - 作業中は「開始済み・未完了サブタスクがある」という実績であり、
//   順位から独立して、その位置で点灯する。
// - キュー外（rank=null）の理由は、未登録／本人の明示除外／対応待ち
//   による待避。着手時はその理由も確認する。
//
// 状態遷移（着手まわり）：
// (a) キュー外で「先頭側に入れて着手」（mode="front"）：先頭から連続
//     する作業中案件の直後へ挿入する（先頭に作業中案件がなければ
//     1位）。既存案件同士の相対順は保つ。固定順位（rank_locked）の
//     ため挿入できなければ、末尾に入れず開始自体を拒否する。
// (b) 順位ありで着手：現在の順位を維持する（「順位を維持して並行
//     着手」、mode="keep"）。同じ案件で作業中サブタスクを追加して
//     も順位は動かない。順位あり案件では mode の値自体は問わない
//     （front を渡しても並べ替えはしない。並べ替えは reorder 専用）。
// (d) 待避と復帰：待避中（対応待ち・結果待ち）や順位の復帰待ち
//     （restore_pending）の案件は、着手では順位を付けない。復帰は
//     既存の復帰判定（DBトリガー／reorderItems）に委ねる。
//
// このモジュールは DB に触らない純粋な計画計算だけを行う。呼び出し
// 側（actions.ts）は計画どおりの順位変更を、reorderItems の保存と
// 同じ「読み取り時点スナップショット照合つき UPDATE」でサブタスク
// 開始記録と同じ DB バッチに入れ、照合が外れたら開始自体を確定
// させない。計画が error の場合は、現在のキューの順番
// （currentOrderedIds）を一緒に返し、呼び出し側が最新順を提示して
// 再選択できるようにする。

// 先頭側挿入でずらす行数の上限（2026-11-21、再々審査の中指摘で
// 「上限も決めること」への対応）：衝突する連続行だけをずらす方式
// でも、密な長い区間ではずらす行数が際限なく増え得るため、この
// 件数を超える挿入は計画自体を拒否する。通常のキューの長さ（十数
// 件）では到達しない安全側の上限。
export const MAX_FRONT_INSERT_SHIFT_ROWS = 100;

export type QueueStartMode = "front" | "keep";

export interface QueueStartItemInput {
  id: number;
  status: string | null;
  rank: number | null;
  rankLocked: number;
  // 待避の復帰待ち（waiting_queue_holds.restore_pending=1）かどうか。
  restorePending: boolean;
}

export interface QueueRankRowInput {
  id: number;
  status: string | null;
  rank: number | null;
  rankLocked: number;
}

export type QueueStartPlan =
  // 順位には触らない（順位あり／待避中／復帰待ち）。
  | { kind: "none"; currentOrderedIds: number[] }
  // 先頭側へ挿入する。changes は [案件ID, 新しい順位] の一覧（挿入
  // される案件自身を含む）。expected は保存直前照合用のスナップ
  // ショット（順位を持つ全行の [id, rank, rank_locked(0/1)]、id 順）
  // で、reorderItems の saveRankOrder と同じ形式。workingSnapshot
  // は計画時点の「キュー行のうち作業中の行」の id 一覧（id 順）で、
  // 挿入位置が作業中ブロックで決まる以上、書き込み時にも作業中の
  // 顔ぶれが計画時点と同じでなければ挿入しないための照合用（2026-
  // 11-21、再レビュー指摘1）。expectedAfter は挿入成立後の順位を
  // 持つ全行のスナップショット（対象行を含む、id 順）で、挿入に
  // 続く書き込みはこの状態が実際に成立している場合にだけ進める
  // （挿入が0行でも順位が偶然一致したら後続が通る事故の防止）。
  | {
      kind: "insert";
      itemId: number;
      targetRank: number;
      // 新しいキュー順の中で挿入される位置（0始まり）。
      insertIndex: number;
      changes: Array<readonly [number, number]>;
      expected: Array<readonly [number, number, number]>;
      workingSnapshot: number[];
      expectedAfter: Array<readonly [number, number, number]>;
      currentOrderedIds: number[];
    }
  // 着手を拒否する。開始記録は書かない。
  | { kind: "error"; error: string; currentOrderedIds: number[] };

// キュー行の定義は actions.ts の isQueueRankRow と一致させる：順位を
// 持ち、完了済みは固定中のものだけがキューに残る。
export function isQueueRankRow(row: QueueRankRowInput): boolean {
  return row.rank != null && (row.status !== "完了" || row.rankLocked !== 0);
}

export function compareRankThenId(
  a: QueueRankRowInput,
  b: QueueRankRowInput,
): number {
  return (
    (a.rank ?? Number.MAX_SAFE_INTEGER) -
      (b.rank ?? Number.MAX_SAFE_INTEGER) || a.id - b.id
  );
}

// 現在のキューの順番（キュー行の id を順位順に並べたもの）。競合時
// に「最新順」として返すほか、呼び出し側の expected_ordered_ids と
// の照合にも使う。
export function queueOrderedIds(
  rows: readonly QueueRankRowInput[],
): number[] {
  return rows
    .filter(isQueueRankRow)
    .sort(compareRankThenId)
    .map((row) => row.id);
}

export function planQueueStart(input: {
  item: QueueStartItemInput;
  mode: QueueStartMode | undefined;
  rows: readonly QueueRankRowInput[];
  // 現在作業中（開始済み・未完了・中断中でないサブタスクを持つ）
  // 案件の id 集合。キューの先頭側ブロックの判定にだけ使う。
  workingIds: ReadonlySet<number>;
}): QueueStartPlan {
  const { item, mode, rows, workingIds } = input;
  const currentOrderedIds = queueOrderedIds(rows);

  // (d) 待避中：ステータス・順位・確認依頼IDは一切変えない（既存
  // 規則）。着手してもキューへは入れない。
  if (item.status === "対応待ち" || item.status === "結果待ち") {
    return { kind: "none", currentOrderedIds };
  }
  // (d) 順位の復帰待ち：復帰は既存の復帰判定に委ね、通常の着手で
  // 末尾に復活させない。復帰だけでは着手を記録しないのも既存の
  // 扱いのままで、ここでは順位に触らないことだけを決める。
  if (item.restorePending) {
    return { kind: "none", currentOrderedIds };
  }
  // (b) 順位あり：現在の順位を維持して並行着手する。mode は問わ
  // ない（front でも順位は動かさない）。
  if (item.rank != null) {
    return { kind: "none", currentOrderedIds };
  }

  // ここからは順位なし（ステータスなし、または完了の再オープン）
  // ＝キューの外。末尾への自動登録はしない：mode の明示が必須。
  if (mode === undefined) {
    return {
      kind: "error",
      error:
        "順位なしの案件で作業を始めるには、着手モード（mode）の指定が必要です。先頭側に入れて着手する場合は mode=\"front\" を指定してください（順位なし案件を末尾へ自動登録することはしません）",
      currentOrderedIds,
    };
  }
  if (mode === "keep") {
    return {
      kind: "error",
      error:
        "順位なしの案件には「順位を維持して着手」（mode=\"keep\"）は使えません。先頭側に入れて着手する場合は mode=\"front\" を指定してください",
      currentOrderedIds,
    };
  }

  // (a) mode="front"：先頭から連続する作業中案件の直後へ挿入する。
  const queue = rows.filter(isQueueRankRow).sort(compareRankThenId);
  let insertIndex = 0;
  while (
    insertIndex < queue.length &&
    workingIds.has(queue[insertIndex]!.id)
  ) {
    insertIndex++;
  }
  // 採番は挿入先のセグメント（固定行で区切られた区間）の中だけに
  // 絞る（2026-11-21、再レビュー指摘対応）：他のセグメントの番号
  // （欠番含む）には一切触らない。以前の「先頭から密に振り直す」
  // 方式では、固定4位より手前への挿入で固定行の後ろにいた8位が
  // 5位に変わるような、挿入先と無関係な区間の詰め直しが起きていた。
  // セグメント内でも一律 +1 はしない（2026-11-21、再々審査の中
  // 指摘）：空き番号を探し、衝突する連続行だけをずらす。ずらした
  // 行の新しい番号が次の行と重ならなければそこで止めるため、欠番
  // がある区間では後続の番号は変わらない。ずらしが次の固定行まで
  // 届く場合と、ずらす行数が上限（MAX_FRONT_INSERT_SHIFT_ROWS）を
  // 超える場合は空きがないとして挿入自体を拒否する（末尾にも入れ
  // ない）。
  let segStart = 0;
  let prevLockedRank = 0;
  for (let i = insertIndex - 1; i >= 0; i--) {
    if (queue[i]!.rankLocked !== 0) {
      segStart = i + 1;
      prevLockedRank = queue[i]!.rank ?? 0;
      break;
    }
  }
  let segEnd = queue.length;
  let nextLockedRank: number | null = null;
  for (let i = insertIndex; i < queue.length; i++) {
    if (queue[i]!.rankLocked !== 0) {
      segEnd = i;
      nextLockedRank = queue[i]!.rank;
      break;
    }
  }
  const segment = queue.slice(segStart, segEnd);
  // セグメント内での挿入位置（0始まり）。
  const pos = insertIndex - segStart;
  // 空き順位の探索起点（2026-11-21、第3回再審査 中2）：先頭なら1位、
  // 作業中の列の直後なら直前の順位＋1。旧方式は次の行の順位から探索
  // を始めていたため、挿入先より手前の空き（1・2位が空いているのに
  // A が 3 位、固定の B が 4 位）が使われず、ずらしが固定行にぶつか
  // って挿入自体が拒否されていた。起点以上の最小の空き順位が次の
  // 行の順位より手前なら、そこへ入り、後続は一切動かさない。
  const startRank =
    insertIndex === 0 ? 1 : queue[insertIndex - 1]!.rank! + 1;
  const usedRanks = new Set(queue.map((row) => row.rank!));
  let freeRank = startRank;
  while (usedRanks.has(freeRank)) freeRank++;
  const nextRowRank =
    insertIndex < queue.length ? queue[insertIndex]!.rank! : null;
  if (nextRowRank == null || freeRank < nextRowRank) {
    const freePlan = buildInsertPlan({
      itemId: item.id,
      targetRank: freeRank,
      insertIndex,
      changes: [[item.id, freeRank]],
      rows,
      queue,
      workingIds,
      currentOrderedIds,
    });
    if (freePlan) return freePlan;
    // 空き順位では (rank, id) 順の位置が合わない場合（同順位の
    // 既存行がある場合など）は、候補2（ずらし）へ進む。
  }
  // 候補2：次の行の順位を取り、衝突する連続行だけをずらす。
  // 空き番号を使う採番：挿入された行が insertedRank を取り、後続は
  // 「自分の番号が既に使われている間だけ」1つずつ後ろへずれる。
  // 空き番号に当たった行は動かない（changes に載らない）。
  const insertedRank =
    pos < segment.length
      ? segment[pos]!.rank!
      : (segment.length > 0
          ? segment[segment.length - 1]!.rank!
          : prevLockedRank) + 1;
  const changes: Array<readonly [number, number]> = [
    [item.id, insertedRank],
  ];
  let prevAssigned = insertedRank;
  let shifted = 0;
  for (let i = pos; i < segment.length; i++) {
    const rowRank = segment[i]!.rank!;
    if (rowRank > prevAssigned) break;
    prevAssigned = prevAssigned + 1;
    changes.push([segment[i]!.id, prevAssigned]);
    shifted++;
    if (shifted > MAX_FRONT_INSERT_SHIFT_ROWS) {
      return {
        kind: "error",
        error:
          "先頭側へ挿入するためにずらす行数が上限を超えるため、挿入できません。開始は記録していません。配置は本人の並べ替えで決めてください",
        currentOrderedIds,
      };
    }
  }
  if (nextLockedRank != null && prevAssigned >= nextLockedRank) {
    return {
      kind: "error",
      error:
        "固定順位の手前に空きがないため、先頭側へ挿入できません。開始は記録していません。配置は本人の並べ替えで決めてください",
      currentOrderedIds,
    };
  }
  const shiftedPlan = buildInsertPlan({
    itemId: item.id,
    targetRank: insertedRank,
    insertIndex,
    changes,
    rows,
    queue,
    workingIds,
    currentOrderedIds,
  });
  if (shiftedPlan) return shiftedPlan;
  return {
    kind: "error",
    error:
      "保存後の順位で作業中の列を追い越してしまうため、先頭側へ挿入できません。開始は記録していません。配置は本人の並べ替えで決めてください",
    currentOrderedIds,
  };
}

// 挿入計画の組み立て（expected／expectedAfter／workingSnapshot）。
// 保存後の (rank, id) 順で新規案件が挿入位置（insertIndex）に来る
// ことを確認し、来ない場合は null を返す（2026-11-21、第3回再審査
// 中2）：同順位の既存行がある場合、順位だけでは位置が決まらない。
// id が作業中の行より小さい新規案件がその順位を取ると、(rank, id)
// 順で作業中の列より前に来てしまい、作業中の列を追い越す。その
// 場合は挿入を拒否する（末尾にも入れない）。
function buildInsertPlan(args: {
  itemId: number;
  targetRank: number;
  insertIndex: number;
  changes: Array<readonly [number, number]>;
  rows: readonly QueueRankRowInput[];
  queue: QueueRankRowInput[];
  workingIds: ReadonlySet<number>;
  currentOrderedIds: number[];
}): Extract<QueueStartPlan, { kind: "insert" }> | null {
  const changeById = new Map(args.changes);
  const entries = args.queue.map((row) => ({
    id: row.id,
    rank: changeById.get(row.id) ?? row.rank!,
  }));
  entries.push({ id: args.itemId, rank: args.targetRank });
  entries.sort((a, b) => a.rank - b.rank || a.id - b.id);
  if (entries[args.insertIndex]?.id !== args.itemId) return null;
  const expected = args.rows
    .filter((row) => row.rank != null)
    .slice()
    .sort((a, b) => a.id - b.id)
    .map(
      (row) =>
        [row.id, row.rank!, row.rankLocked !== 0 ? 1 : 0] as const,
    );
  const expectedAfter = args.rows
    .filter((row) => row.rank != null)
    .map(
      (row) =>
        [
          row.id,
          changeById.get(row.id) ?? row.rank!,
          row.rankLocked !== 0 ? 1 : 0,
        ] as const,
    )
    .concat([[args.itemId, args.targetRank, 0] as const])
    .sort((a, b) => a[0] - b[0]);
  const workingSnapshot = args.queue
    .filter((row) => args.workingIds.has(row.id))
    .map((row) => row.id)
    .sort((a, b) => a - b);
  return {
    kind: "insert",
    itemId: args.itemId,
    targetRank: args.targetRank,
    insertIndex: args.insertIndex,
    changes: args.changes,
    expected,
    workingSnapshot,
    expectedAfter,
    currentOrderedIds: args.currentOrderedIds,
  };
}
