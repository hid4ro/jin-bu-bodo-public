export const dayMs = 86_400_000;
export const weekMs = 7 * dayMs;
export const learningWeekCount = 12;
const tokyoOffset = 9 * 3_600_000;

export function tokyoWeekStart(now: number) {
  const day = Math.floor((now + tokyoOffset) / dayMs);
  return (day - ((day + 3) % 7)) * dayMs - tokyoOffset;
}
