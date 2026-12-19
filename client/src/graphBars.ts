// 検証タブのグラフ表示（2026-11-23、item 181 subtask 1243）：
// 「記録の状態」「経路別効率」「初回失敗の原因ジャンル」の文字と数字だけの
// 表示を横棒グラフで補う。塗りの長さは「値 ÷ 分母 × 100%」に統一する
// （検証タブ上部の集計グラフの注釈と同じ約束）。分母が割合の合計のときは
// 値÷合計、最大値で比べるときは値÷最大値を渡す。分母が0以下のときは
// 0%にして、NaN の幅（width: NaN%）を出さない。

/** 横棒グラフの塗りの長さ（%）。0〜100に収める。 */
export function barPct(value: number, denom: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(denom)) return 0;
  if (denom <= 0 || value <= 0) return 0;
  return Math.min(100, (value / denom) * 100);
}

/** 「記録の状態」の「打ち切り」行の分子。分母は完了済みサブタスク数
 * なので、分子も完了済みに限る（2026-11-23、item 181 subtask 1253：
 * Codexレビュー指摘。保存処理では failure_outcome を完了状態とは
 * 独立に更新できるため、未完了のまま failure_outcome だけ
 * "打ち切り" になっているものが分子に入ってしまう）。 */
export function countAbortedDone(
  subtasks: readonly { done: boolean; failure_outcome?: string | null }[],
): number {
  return subtasks.filter(
    (s) => s.done && s.failure_outcome === "打ち切り",
  ).length;
}
