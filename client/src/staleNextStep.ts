// sub 2519（item 19）：「次の一手」（next_step）が、もう済んだサブタスクを
// 名指ししたままになっていないかを見る。サーバーは済みになった瞬間に
// 空にする（migration 0083）が、それより前に古くなった分や、済みに
// した後で書き戻された分は画面側で「古い」と分かるように出す。
// 名指しの形はサーバーのトリガーと同じ（sub / subtask / サブタスク / #）。
const NAMED_SUBTASK = /(?:\bsub(?:task)?\s*|サブタスク\s*|#)(\d+)(?!\d)/gi;

export function namedSubtaskIds(text: string | null | undefined): number[] {
  if (!text) return [];
  return [...text.matchAll(NAMED_SUBTASK)].map((match) => Number(match[1]));
}

export function isStaleNextStep(
  text: string | null | undefined,
  subtasks: readonly { id: number; done: boolean | number }[],
): boolean {
  const named = namedSubtaskIds(text);
  if (named.length === 0) return false;
  const done = new Set(subtasks.filter((s) => Boolean(s.done)).map((s) => s.id));
  return named.some((id) => done.has(id));
}
