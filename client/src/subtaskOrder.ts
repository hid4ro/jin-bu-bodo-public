// サブタスクの表示順と▲▼並べ替えの計画（純粋関数。bun test で検証）。
// 2026-11-21、item 174 やり直し（本人の指摘）：未完了（作業予定）の
// サブタスクが「作業中／予定」のグループ境界で並べ替えられなかった。
// 新仕様：
// ① 未完了は作業中・予定の区別なく、手動の並び順（sort_order）1本で
//    並べる。未完了同士はグループをまたいで自由に▲▼で入れ替えられる。
// ② 完了済みは手動並べ替えの対象外で、後ろに完了が新しい順（end_at
//    降順）で自動整列する。end_at が無い完了分はその末尾に置く。
// サーバーも同じ考え方（compareSubtaskOrderMs）で open_titles と
// next_title を作るので、「次」表示と自動再開の着手順もこの並びに
// 一致する。元の配列は書き換えない。

export type SubtaskOrderFields = {
  id: number;
  done?: boolean;
  start_at: string | null;
  est_start_at?: string | null;
  end_at?: string | null;
  sort_order?: number | null;
};

function toMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

function subtaskOrderStartMs(s: SubtaskOrderFields): number | null {
  return toMs(s.start_at ?? s.est_start_at ?? null);
}

export function compareSubtaskOrder(
  a: SubtaskOrderFields,
  b: SubtaskOrderFields,
): number {
  const aDone = a.done === true;
  const bDone = b.done === true;
  if (aDone !== bDone) return aDone ? 1 : -1;
  if (aDone && bDone) {
    // 完了済みは完了が新しい順。end_at が無いものは末尾。
    const aEnd = toMs(a.end_at);
    const bEnd = toMs(b.end_at);
    if (aEnd != null && bEnd != null && aEnd !== bEnd) return bEnd - aEnd;
    if (aEnd != null && bEnd == null) return -1;
    if (aEnd == null && bEnd != null) return 1;
    return a.id - b.id;
  }
  // 未完了は手動順（sort_order 昇順）。同点のときだけ開始日時の
  // 昇順（例：Day1→Day2→比較レポート）を補助に使い、最後は id
  // 昇順（登録順）で安定させる。並べ替えていない案件では登録順が
  // そのまま出る（新規作成は兄弟数で末尾採番されるため）。
  const aOrder = a.sort_order ?? null;
  const bOrder = b.sort_order ?? null;
  if (aOrder != null && bOrder != null && aOrder !== bOrder)
    return aOrder - bOrder;
  const aStart = subtaskOrderStartMs(a);
  const bStart = subtaskOrderStartMs(b);
  if (aStart != null && bStart != null && aStart !== bStart)
    return aStart - bStart;
  if (aStart != null && bStart == null) return -1;
  if (aStart == null && bStart != null) return 1;
  return a.id - b.id;
}

export function subtasksInOrder<T extends SubtaskOrderFields>(
  subs: readonly T[],
): T[] {
  return [...subs].sort(compareSubtaskOrder);
}

// 未完了だけの手動順（sort_order 昇順、同点は id 昇順）。サーバー側の
// readSubtaskOrderRows（未完了のみ）と定義を合わせ、expected として送る。
export function manualOrderIds<T extends SubtaskOrderFields>(
  subs: readonly T[],
): number[] {
  return [...subs]
    .filter((s) => s.done !== true)
    .sort(
      (a, b) =>
        (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id - b.id,
    )
    .map((s) => s.id);
}

export type SubtaskReorderPlan = {
  ordered_ids: number[];
  expected_ordered_ids: number[];
};

// ▲▼1回分の保存内容を作る。対象は未完了だけ。完了済みは動かせず、
// 未完了の末尾から完了分へも越えられない。動かせない場合は null。
export function planSubtaskMove<T extends SubtaskOrderFields>(
  subs: readonly T[],
  id: number,
  direction: "up" | "down",
): SubtaskReorderPlan | null {
  const open = subtasksInOrder(subs).filter((s) => s.done !== true);
  const idx = open.findIndex((s) => s.id === id);
  const swapIdx = direction === "up" ? idx - 1 : idx + 1;
  const a = open[idx];
  const b = open[swapIdx];
  if (!a || !b) return null;
  const ordered = open.map((s) => s.id);
  ordered[idx] = b.id;
  ordered[swapIdx] = a.id;
  return { ordered_ids: ordered, expected_ordered_ids: manualOrderIds(subs) };
}

// ▲▼ボタンの活性判定。保存中は呼び出し側で別途無効化する。
export function subtaskMoveDisabled<T extends SubtaskOrderFields>(
  subs: readonly T[],
  id: number,
  direction: "up" | "down",
): boolean {
  const ordered = subtasksInOrder(subs);
  const idx = ordered.findIndex((s) => s.id === id);
  const self = ordered[idx];
  const other = ordered[direction === "up" ? idx - 1 : idx + 1];
  if (!self || !other) return true;
  // 完了済みは動かせない。未完了の末尾から完了分へも越えられない。
  return self.done === true || other.done === true;
}

/* ---- ドラッグ並べ替えの計算（キューの queueOrderAtPointer と同じ方式） ----
   DragGeom 相当の材料はドラッグ開始時に固定する：掴んだ行の id、
   開始時のポインタ Y と最新 Y（リスト先頭の行の上端を原点とする
   相対座標）、開始時の未完了ブロックの表示順（startOrder、id 列）と
   手動順（startManualOrder）、各行の実測高さ（heights）。startOrder には未完了だけが入るため、
   計算結果が完了分へ越えることは構造的に無い（ドラッグ範囲は
   未完了ブロック内に収まる）。ドラッグ中は DOM の並びを開始時の
   まま固定し、見た目だけを transform で動かす前提で、並び計算は
   この材料だけで行い、DOM の再実測はしない。元の配列は書き換えない。 */
export type SubtaskDragGeom = {
  id: number;
  startY: number;
  currentY: number;
  heights: Map<number, number>;
  /** ドラッグ開始時の未完了ブロックの表示順（id 列）。 */
  startOrder: number[];
  /** ドラッグ開始時の未完了の手動順（manualOrderIds の結果）。
      保存時の expected_ordered_ids はドロップ時点の最新データから
      ではなく、この開始時スナップショットを使う（2026-11-21、
      Codex先生レビュー指摘1：別端末の並べ替えを古い前提の
      expected で上書きしないため）。 */
  startManualOrder: number[];
};

/** order の中で id の行が占める上端位置（先行する行の高さの合計）。 */
export function subtaskTopInOrder(
  order: readonly number[],
  heights: Map<number, number>,
  id: number,
): number {
  let acc = 0;
  for (const oid of order) {
    if (oid === id) return acc;
    acc += heights.get(oid) ?? 0;
  }
  return acc;
}

/** ポインタの移動量。サブタスクにはキューの順位固定のような境界が
    無いため、クランプはしない（キューで固定行が無い側と同じ）。 */
export function subtaskDragDelta(geom: SubtaskDragGeom): number {
  return geom.currentY - geom.startY;
}

/** ポインタ位置での並び（未完了ブロックの id 列）。掴んだ行の中心が
    他の行の中心を越えた分だけ挿入位置が進む。開始時と変わらない
    位置では開始時の順序そのものを返す。 */
export function subtaskOrderAtPointer(geom: SubtaskDragGeom): number[] {
  const { startOrder, heights, id } = geom;
  if (!startOrder.includes(id)) return [...startOrder];
  const center =
    subtaskTopInOrder(startOrder, heights, id) +
    subtaskDragDelta(geom) +
    (heights.get(id) ?? 0) / 2;
  // 掴んだ行自身の場所も含めた元の中心位置と比べる。自分の場所を
  // 先に取り除いてから数えると、動かしていないのに隣と入れ替わる
  // ことがある（キュー側と同じ理由）。
  const others = startOrder.filter((oid) => oid !== id);
  let top = 0;
  let insertAt = 0;
  for (const oid of startOrder) {
    const height = heights.get(oid) ?? 0;
    if (oid !== id && center > top + height / 2) insertAt++;
    top += height;
  }
  const position = Math.min(Math.max(insertAt, 0), others.length);
  return [...others.slice(0, position), id, ...others.slice(position)];
}

/** ドラッグ確定時の保存内容を作る。orderedIds が現在の未完了分の
    表示順の並べ替えになっていない（完了分を含む・欠けがある）場合と、
    表示順が変わっていない場合は null（保存しない）。 */
export function planSubtaskDragOrder<T extends SubtaskOrderFields>(
  subs: readonly T[],
  orderedIds: readonly number[],
): SubtaskReorderPlan | null {
  const openIds = subtasksInOrder(subs)
    .filter((s) => s.done !== true)
    .map((s) => s.id);
  if (orderedIds.length !== openIds.length) return null;
  if (new Set(orderedIds).size !== orderedIds.length) return null;
  const openSet = new Set(openIds);
  if (!orderedIds.every((oid) => openSet.has(oid))) return null;
  if (orderedIds.every((oid, i) => oid === openIds[i])) return null;
  return {
    ordered_ids: [...orderedIds],
    expected_ordered_ids: manualOrderIds(subs),
  };
}

export type SubtaskDragCommit =
  | { kind: "noop" }
  | { kind: "stale" }
  | { kind: "save"; plan: SubtaskReorderPlan };

function sameIdSequence(
  a: readonly number[],
  b: readonly number[],
): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** ドラッグ確定の可否と保存内容を決める（2026-11-21、Codex先生
    レビュー指摘1）。判定はすべてドラッグ開始時のスナップショット
    （geom.startOrder＝表示順、geom.startManualOrder＝手動順）を
    基準にする：
    - ドロップ順が開始時の表示順と同じ → noop（送信しない）。
    - 開始後に未完了の顔ぶれ・表示順・手動順のいずれかが変わって
      いる → stale（保存しない。呼び出し側がプレビューを破棄して
      最新状態を取り直す）。ドロップ順が開始時表示順の並べ替えに
      なっていない場合も stale。
    - それ以外 → save。expected_ordered_ids はドロップ時の最新
      データから作らず、開始時スナップショット（startManualOrder）
      を使う。以前は commitDrag が開始時の並びから ordered_ids を
      作り、expected はドロップ時の最新データから作っていたため、
      ドラッグ中に別端末が並べ替えると、その変更を古い並びで
      巻き戻せてしまった。 */
export function planSubtaskDragCommit<T extends SubtaskOrderFields>(
  geom: SubtaskDragGeom,
  currentSubs: readonly T[],
  dropOrder: readonly number[],
): SubtaskDragCommit {
  if (sameIdSequence(dropOrder, geom.startOrder)) return { kind: "noop" };
  // ドロップ順は開始時表示順の並べ替えでなければならない。
  if (
    dropOrder.length !== geom.startOrder.length ||
    new Set(dropOrder).size !== dropOrder.length ||
    !dropOrder.every((oid) => geom.startOrder.includes(oid))
  ) {
    return { kind: "stale" };
  }
  const currentDisplayIds = subtasksInOrder(currentSubs)
    .filter((s) => s.done !== true)
    .map((s) => s.id);
  if (!sameIdSequence(currentDisplayIds, geom.startOrder)) {
    return { kind: "stale" };
  }
  if (!sameIdSequence(manualOrderIds(currentSubs), geom.startManualOrder)) {
    return { kind: "stale" };
  }
  return {
    kind: "save",
    plan: {
      ordered_ids: [...dropOrder],
      expected_ordered_ids: [...geom.startManualOrder],
    },
  };
}

/** サブタスク行にドラッグハンドル（⠿）を出すかどうか
    （2026-11-21、subtask 861）。未完了の行には常時出す。以前は
    「未完了が2件以上（openCount > 1）」という条件も付いていた
    ため、未完了が1件だけの案件（完了が多く残り1件の案件など）
    ではハンドル自体が出ず、本人が「掴むところがない」状態に
    なった。並べ替え先が無い1件のときはドラッグを開始しても
    並びは変わらないが、掴める場所が見えることを常時保証する。
    出さないのは次の場合だけ：
    - 完了済みの行（ドラッグ対象外。従来どおり）
    - その行を編集中（編集フォームと競合させない）
    - 操作を止める間（dragDisabled：他の行の編集中・失敗記録
      パネル表示中・保存中）。この間は呼び出し側が同じ幅の
      プレースホルダに切り替える（2026-11-21 レビュー指摘2の
      仕様を維持） */
export function subtaskHandleVisible(opts: {
  done: boolean;
  isEditing: boolean;
  dragDisabled: boolean;
}): boolean {
  return !opts.done && !opts.isEditing && !opts.dragDisabled;
}
