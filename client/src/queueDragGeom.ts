// キューのドラッグ並べ替えの幾何計算（純粋関数。bun test で検証）。
// 2026-11-27、見た目ラウンド再レビュー2巡目の中指摘（subtask 1669）：
// 固定境界の帯はドラッグ中も着地後も「固定ブロックの末尾」という
// 位置に残るのに、空き（行間＋帯）を行 ID にひもづけて行と一緒に
// 移動させていたため、プレビューで動いた行が帯の分だけ本来の
// 行頭より上に配置され、帯に重なった。
// 方式：行の高さは行 ID にひもづけ、空きは並びの位置（スロット）
// にひもづける。プレビューと着地で同じ位置計算を使う。

export type QueueDragGeomCore<T extends { id: number }> = {
  /** 掴んだ行の id。 */
  id: number;
  /** ドラッグ開始時のポインタ Y（リスト座標）と最新 Y。 */
  startY: number;
  currentY: number;
  /** 掴んだ行の移動量の下限・上限（固定境界でクランプ済み）。 */
  minDelta: number;
  maxDelta: number;
  /** 掴んだ行が入れる位置の下限・上限（開始時の並びでの添字）。 */
  firstPosition: number;
  lastPosition: number;
  /** 行全体（ヘッダー＋操作帯）の実測高さ。行 ID にひもづく。 */
  heights: Map<number, number>;
  /** 各スロット（並びの位置）の直前にある空きの実測。
      slotGaps[k] は開始時の並びで k 番目の行の直前にあった空き
      （行間の余白＋固定境界の帯の高さ）。行が入れ替わっても
      空きは位置に残る。 */
  slotGaps: number[];
  /** ドラッグ開始時の表示順。並び計算はこの順序だけで行う。 */
  startOrder: T[];
};

/** order の中で id の行の上端位置。
    先行するスロットの空きと、先行する行の高さの合計。空きは
    その位置に残るため、order がプレビュー順でも着地順でも
    同じ計算で実レイアウトと一致する。 */
export function queueTopInOrder<T extends { id: number }>(
  order: readonly T[],
  heights: Map<number, number>,
  slotGaps: readonly number[],
  id: number,
): number {
  let acc = 0;
  for (let k = 0; k < order.length; k++) {
    acc += slotGaps[k] ?? 0;
    const row = order[k]!;
    if (row.id === id) return acc;
    acc += heights.get(row.id) ?? 0;
  }
  return acc;
}

/** 掴んだ行の移動量（固定境界の範囲にクランプ）。 */
export function queueDragDelta(geom: {
  startY: number;
  currentY: number;
  minDelta: number;
  maxDelta: number;
}): number {
  return Math.min(
    Math.max(geom.currentY - geom.startY, geom.minDelta),
    geom.maxDelta,
  );
}

/** 掴んだ行より上にある固定境界から決まる、上方向の可動域。
    firstPosition は掴んだ行が入れる最上位の添字、minDelta は
    上方向の移動量の下限（負の値）。
    帯は固定ブロックの末尾（＝最初の移動可能な行の直前）に
    あるため、上限は固定行の下端ではなく、帯の直後にある最初
    の移動可能な行の上端にする（2026-11-27 visual5、Codex
    確認レビュー指摘：B を 140px 上へ引いたとき B の上端が帯
    の上端 108px と同じになって重なった。固定行の下端まで許す
    と、掴んだ行の上端が帯の上に乗ってしまう）。
    固定境界が無ければ firstPosition 0、minDelta -Infinity。 */
export type QueueUpwardLimit = {
  firstPosition: number;
  minDelta: number;
};

export function queueUpwardLimit<T extends { id: number }>(args: {
  order: readonly T[];
  heights: Map<number, number>;
  slotGaps: readonly number[];
  index: number;
  isLocked: (row: T) => boolean;
  hasHiddenBoundary: (row: T) => boolean;
}): QueueUpwardLimit {
  const { order, heights, slotGaps, index } = args;
  const originalTop = queueTopInOrder(
    order,
    heights,
    slotGaps,
    order[index]!.id,
  );
  for (let j = index - 1; j >= 0; j--) {
    const row = order[j]!;
    if (args.isLocked(row) || args.hasHiddenBoundary(row)) {
      // j+1 は帯の直後の最初の移動可能な行（掴んだ行自身の
      // 場合もある）。その上端が上方向の上限で、帯の上には
      // 行の上端が出ない。
      return {
        firstPosition: j + 1,
        minDelta:
          queueTopInOrder(order, heights, slotGaps, order[j + 1]!.id) -
          originalTop,
      };
    }
  }
  return { firstPosition: 0, minDelta: -Infinity };
}

/** 現在のポインタ位置に対応するプレビュー順。
    判定は開始時の並びでの各行の中点（掴んだ行の場所も含む）
    に対して行う。掴んだ行の場所を先に取り除くと、動かして
    いないのに並びが反転してしまうため。 */
export function queueOrderAtPointer<T extends { id: number }>(
  geom: QueueDragGeomCore<T>,
): T[] {
  const dragged = geom.startOrder.find((row) => row.id === geom.id);
  if (!dragged) return geom.startOrder;
  const center =
    queueTopInOrder(geom.startOrder, geom.heights, geom.slotGaps, geom.id) +
    geom.currentY -
    geom.startY +
    (geom.heights.get(geom.id) ?? 0) / 2;
  // Use the original row midpoints, including the dragged row's space.
  // Removing that space first can cause a swap without any vertical movement.
  const others = geom.startOrder.filter((row) => row.id !== geom.id);
  let top = 0;
  let insertAt = 0;
  for (let k = 0; k < geom.startOrder.length; k++) {
    const row = geom.startOrder[k]!;
    const gap = geom.slotGaps[k] ?? 0;
    const height = geom.heights.get(row.id) ?? 0;
    if (row.id !== geom.id && center > top + gap + height / 2) insertAt++;
    top += gap + height;
  }
  const position = Math.min(
    Math.max(insertAt, geom.firstPosition),
    geom.lastPosition,
  );
  return [...others.slice(0, position), dragged, ...others.slice(position)];
}
