// キューの表示順と消化順位の分離（純粋関数。bun test で検証）。
// 2026-11-22、item 139 subtask 964（Codex先生への相談3「キューの
// 並び順・作業中タスクの繰り上げ」）：
// - 順位（rank＝本人が決めた消化順）は書き換えない。表示用の並び
//   だけ「作業中を先に、その後は消化順」にする。画面では消化順位の
//   数字をそのまま表示し、作業中の表示も残す。
// - 作業中同士の並びは元の消化順位順（開始順だと並びが入れ替わり
//   続けて分かりにくいため、開始順は使わない）。
// - 作業中でない案件との境界は1つだけ置く：作業中は先頭の prefix
//   に集まり、境界の上下で並びを混ぜない。
// - 作業が終わる・中断したら表示順は元の消化順位に戻る（isWorking
//   が false になればこの関数が rank 順を返すので、特別な戻し処理
//   は要らない。作業中に本人が順位を変えた場合は、新しい順位で
//   表示し、止まったらその位置に戻る）。
// - keep で始めた作業も表示上は作業中として上に来る。keep は消化
//   順位を変えない意味で、表示順まで維持する意味ではない。
// - 手動並べ替えは消化順位そのものを変更し、表示順は変更後の消化
//   順位から作り直す（この関数の入力が rank なので自動で追従し、
//   自動の繰り上げは rank を書き換えないので競合しない）。
// 元の配列は書き換えない。

export type QueueDisplayFields = {
  id: number;
  rank: number | null;
  rank_locked?: boolean;
};

function rankValue(item: Pick<QueueDisplayFields, "rank">): number {
  return item.rank ?? Number.MAX_SAFE_INTEGER;
}

/** 表示順の比較：作業中を先にし、各グループ内は消化順位順、
// 同順位は id 順（登録順）で安定させる。 */
export function compareQueueDisplayOrder(
  a: QueueDisplayFields,
  b: QueueDisplayFields,
  aWorking: boolean,
  bWorking: boolean,
): number {
  if (aWorking !== bWorking) return aWorking ? -1 : 1;
  return rankValue(a) - rankValue(b) || a.id - b.id;
}

/** 表示用の並び：作業中を先に（作業中同士は消化順位順）、その後を
    消化順位順に並べた新しい配列を返す。入力は書き換えない。 */
export function queueDisplayItems<T extends QueueDisplayFields>(
  items: readonly T[],
  isWorking: (item: T) => boolean,
): T[] {
  return [...items].sort((a, b) =>
    compareQueueDisplayOrder(a, b, isWorking(a), isWorking(b)),
  );
}

/** 作業中と非作業中の境界の位置：表示順で先頭から作業中が続く
    prefix の長さ（＝最初の非作業中の index）。境界が無いとき
    （全件作業中・全件非作業中・空）は null。境界は常に1つだけ。 */
export function queueDisplayBoundaryIndex<T extends QueueDisplayFields>(
  items: readonly T[],
  isWorking: (item: T) => boolean,
): number | null {
  const ordered = queueDisplayItems(items, isWorking);
  const firstRest = ordered.findIndex((item) => !isWorking(item));
  if (firstRest <= 0) return null;
  return firstRest;
}

/** メイン列に出ない固定行（転職活動欄の固定行）による隠れた境界。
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
