// キューの表示順（純粋関数。bun test で検証）。
// sub 2017（2026-12-06、2026-11-30 本人決定 20:10、Claude案
// 回答①）で表示だけの浮上を廃止した：表示は消化順位（rank）
// どおりの一列で、作業中の行は順位の場所のまま緑になる。従来の
// 浮上ロジック（2026-11-22、item 139 subtask 964「作業中を先に、
// その後は消化順」）はこの決定で削除した。残るのはメイン列に出ない
// 固定行（個人の用事欄の固定行）による隠れた境界の計算だけ。
// 元の配列は書き換えない。

export type QueueDisplayFields = {
  id: number;
  rank: number | null;
  rank_locked?: boolean;
};

/** メイン列に出ない固定行（個人の用事欄の固定行）による隠れた境界。
    固定行は全順位（allRankedItems、rank 順）の中で位置を保つため、
    固定行の直前にあるメイン案件の「顔ぶれ」は表示順が変わっても
    変わらない：固定行より前にあるメイン案件が k 件なら、境界は
    表示順の k 番目のメイン案件の直後に置く（k=0 なら境界なし。
    複数の固定行が同じ位置に境界を作る場合は1つにまとまる）。
    表示順が rank 順のときは従来の計算（隣り合うメイン2行の間に
    固定行がある場合に手前の行へ境界）と一致する。 */
export function hiddenLockBoundaryAfterIds<T extends QueueDisplayFields>(
  displayItems: readonly T[],
  allRankedItems: readonly T[],
): Set<number> {
  const displayIds = new Set(displayItems.map((item) => item.id));
  const result = new Set<number>();
  let mainBefore = 0;
  for (const row of allRankedItems) {
    if (displayIds.has(row.id)) {
      mainBefore++;
      continue;
    }
    if (row.rank_locked) {
      if (mainBefore > 0) {
        const boundaryRow = displayItems[mainBefore - 1];
        if (boundaryRow) result.add(boundaryRow.id);
      }
    }
  }
  return result;
}
