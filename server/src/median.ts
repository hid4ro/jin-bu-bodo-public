export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const high = sorted[mid];
  const low = sorted[Math.floor((sorted.length - 1) / 2)];
  return low == null || high == null ? null : (low + high) / 2;
}
