// キューの「前へ」「後ろへ」（moveItemRank）の楽観的更新。
// 2026-12-02、item 139 subtask 2161（本人の指摘：押してからの応答が
// 遅くて使い物にならない）。
//
// 従来は保存成功後に ["items"] クエリ全体を invalidate していたため、
// 数MB級のボード全件の再取得・再描画が終わるまで表示が動かなかった。
// ここでは押した瞬間にクエリキャッシュ内の順位だけを入れ替えて表示へ
// 先に反映し、保存は裏で行う（成功時は再取得しない。サマリ・全件の
// 両クエリとも5秒ポーリングがあるため、サーバーの確定値はそちらで
// 追随する）。保存に失敗した場合と、サーバーが moved:false を返した
// 場合（端にいる・固定中の案件との入れ替えで実際には動いていない）は
// スナップショットへ戻す。
//
// 入れ替えと番号の付け直しはサーバー（server/src/actions.ts の
// moveItemRank → saveRankOrder）と同じ規則に揃える：
// - 母集団は「順位を持ち、完了でない（固定中の完了は残る）」案件で、
//   並びは (rank, id) 順。
// - 自分または入れ替え相手が固定中なら動かさない。
// - 保存後の順位は、固定行が番号を保持し、それ以外は先頭から連番へ
//   詰め直した値になる（固定行の直後はその番号+1から続く）。
// - 順位だけの書き込みは updated_at を進めないサーバー仕様に合わせ、
//   rank 以外の項目は触らない。
// 元の配列・要素は書き換えない（順位が変わる要素だけ新しい
// オブジェクトにする）。

import type { QueryClient, QueryKey } from "@tanstack/react-query";

export type MoveRankDirection = "up" | "down";

export type MoveRankItemFields = {
  id: number;
  rank: number | null;
  rank_locked?: boolean | number | null;
  status?: string | null;
};

function isRankLocked(item: MoveRankItemFields): boolean {
  return Boolean(item.rank_locked);
}

// サーバーの isQueueRankRow と同じ母集団判定。
function isQueueRankRow(item: MoveRankItemFields): boolean {
  return item.rank != null && (item.status !== "完了" || isRankLocked(item));
}

// サーバーの compareRankThenId と同じ並び。
function compareRankThenId(
  a: MoveRankItemFields,
  b: MoveRankItemFields,
): number {
  return (
    (a.rank ?? Number.MAX_SAFE_INTEGER) -
      (b.rank ?? Number.MAX_SAFE_INTEGER) || a.id - b.id
  );
}

/** items 配列へ moveItemRank と同じ移動を適用した新しい配列を返す。
    動かせない場合（対象がキューに無い・端にいる・自分か相手が固定中）
    と、付け直しても順位が1件も変わらない場合は null を返す。 */
export function swappedMoveRanks<T extends MoveRankItemFields>(
  items: readonly T[],
  id: number,
  direction: MoveRankDirection,
): T[] | null {
  const queue = items.filter(isQueueRankRow).sort(compareRankThenId);
  const idx = queue.findIndex((row) => row.id === id);
  if (idx === -1) return null;
  const swapIdx = direction === "up" ? idx - 1 : idx + 1;
  const a = queue[idx]!;
  const b = queue[swapIdx];
  if (!b || isRankLocked(a) || isRankLocked(b)) return null;
  const reordered = [...queue];
  reordered[idx] = b;
  reordered[swapIdx] = a;
  // サーバーの saveRankOrder と同じ詰め直し：固定行は番号を保持し、
  // それ以外は先頭から連番を振る（固定行の直後はその番号+1）。
  const newRankById = new Map<number, number>();
  let cursor = 1;
  for (const row of reordered) {
    if (isRankLocked(row)) {
      newRankById.set(row.id, row.rank!);
      cursor = row.rank! + 1;
    } else {
      newRankById.set(row.id, cursor);
      cursor++;
    }
  }
  let changed = false;
  const next = items.map((item) => {
    const rank = newRankById.get(item.id);
    if (rank === undefined || rank === item.rank) return item;
    changed = true;
    return { ...item, rank };
  });
  return changed ? next : null;
}

/** クエリデータ（{ items: [...] } 形）へ楽観的な移動を適用する。
    適用できないデータ・動かせない場合は元の参照をそのまま返す。 */
export function optimisticMoveRankData<T>(
  data: T,
  id: number,
  direction: MoveRankDirection,
): T {
  if (data == null || typeof data !== "object") return data;
  const items = (data as { items?: unknown }).items;
  if (!Array.isArray(items)) return data;
  const swapped = swappedMoveRanks(
    items as MoveRankItemFields[],
    id,
    direction,
  );
  if (swapped == null) return data;
  return { ...data, items: swapped };
}

export type ItemsCacheSnapshot = Array<readonly [QueryKey, unknown]>;

export type OptimisticMoveRankContext = {
  snapshots: ItemsCacheSnapshot;
};

/** 楽観的更新の開始：進行中の ["items"] 取得を取り消してから現状を
    スナップショットし、全ての ["items"] クエリ（サマリ・全件・
    デモ）へ移動を先に反映する。戻り値はロールバック用の文脈。 */
export async function beginOptimisticMoveRank(
  queryClient: QueryClient,
  id: number,
  direction: MoveRankDirection,
): Promise<OptimisticMoveRankContext> {
  await queryClient.cancelQueries({ queryKey: ["items"] });
  const snapshots = queryClient.getQueriesData({ queryKey: ["items"] });
  for (const [key, data] of snapshots) {
    if (data == null) continue;
    const next = optimisticMoveRankData(data, id, direction);
    if (next !== data) queryClient.setQueryData(key, next);
  }
  return { snapshots };
}

/** 楽観的更新の取り消し：スナップショットの状態へ全て戻す。 */
export function rollbackOptimisticMoveRank(
  queryClient: QueryClient,
  context: OptimisticMoveRankContext | undefined,
): void {
  if (!context) return;
  for (const [key, data] of context.snapshots) {
    queryClient.setQueryData(key, data);
  }
}
