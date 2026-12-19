/**
 * 罪悪感メーター（item139 sub3962、井戸端#1975）。
 *
 * 「対応待ち」チップを、確認依頼が本人の一覧へ掲載されてからの
 * 経過日数で少しずつ赤くする。責める表示にはせず、放置へ一目で
 * 気づけるための小さな合図。3日を超えたら、しょんぼり顔と
 * 経過日数を添える。
 *
 * 起算点は waiting_request.published_at（本人が実際に行動できる
 * ようになった掲載時刻）。未掲載・時刻なし・不正な時刻・未来時刻は
 * null を返し、呼び出し側は従来表示へフォールバックする。
 */

export type WaitingGuiltMeter = {
  /** 掲載からの経過日数（小数）。 */
  elapsedDays: number;
  /** チップに添える経過日数（切り捨て、最低1）。 */
  displayDays: number;
  /** 0=1日未満、1=1日以上、2=2日以上、3=3日超、4=5日以上。 */
  level: 0 | 1 | 2 | 3 | 4;
  /** 赤みを混ぜる割合（%）。 */
  redMixPercent: number;
  /** 3日を超えたら小さくしょんぼり顔を出す。 */
  showSadFace: boolean;
  /** 色だけに頼らないための読み上げ・title 用説明。 */
  label: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;

export function waitingGuiltMeter(
  waitingSince: string | null | undefined,
  now: Date,
): WaitingGuiltMeter | null {
  if (!waitingSince) return null;
  const sinceMs = Date.parse(waitingSince);
  const nowMs = now.getTime();
  if (!Number.isFinite(sinceMs) || !Number.isFinite(nowMs) || sinceMs > nowMs) {
    return null;
  }

  const elapsedDays = (nowMs - sinceMs) / DAY_MS;
  const displayDays = Math.max(1, Math.floor(elapsedDays));
  const level: WaitingGuiltMeter["level"] =
    elapsedDays >= 5 ? 4 : elapsedDays > 3 ? 3 : elapsedDays >= 2 ? 2 : elapsedDays >= 1 ? 1 : 0;

  // 1日目から少しずつ赤みを増し、5日で上限へ寄せる。
  // 段階だけでなく経過割合でも混ぜるので、日をまたぐ前後で
  // 急に色が跳ねない。
  const redMixPercent =
    level === 0
      ? 0
      : Math.round(14 + Math.min(elapsedDays, 5) * 10);

  return {
    elapsedDays,
    displayDays,
    level,
    redMixPercent,
    showSadFace: elapsedDays > 3,
    label:
      elapsedDays > 3
        ? `対応待ち ${displayDays}日経過。みんな少ししょんぼりしています`
        : `対応待ち ${displayDays}日経過`,
  };
}
