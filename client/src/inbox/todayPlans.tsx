// 今日の予定（タブ集約T1・subtask 1975）の純ロジック。
// サマリの記録済み日付だけから「今日」の予定を抽出する。推定の
// 計算はしない（2026-11-18 本人指示で推定ベースの「今日の予定」
// を表示から外した経緯があるため、ここでは締切・開始予定・期間
// といった記録済みの日付だけを使う）。
// 日付の読み方は otherPlans.ts と同じ流儀：値は +09:00 付きの
// ISO 文字列で保存されているため、文字列から直接読む（実行環境
// のタイムゾーンに依らず、保存された時刻そのままを表示する）。
export type TodayPlanInput = {
  id: number;
  title: string;
  category: string;
  status: string | null;
  deadline: string | null;
  est_start_at: string | null;
  est_end_at: string | null;
  people: string | null;
};

export type TodayPlanKind = "締切" | "開始予定" | "期間中";

export type TodayPlan = {
  id: number;
  title: string;
  category: string;
  people: string | null;
  kind: TodayPlanKind;
  /** 時刻（HH:MM）。日付だけの値は null＝終日扱い。 */
  time: string | null;
};

/** 値の YYYY-MM-DD 部分（保存値そのまま）。読めなければ null。 */
export function isoDateKey(value: string | null): string | null {
  if (value == null) return null;
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

/** 値の HH:MM 部分。日付だけの値は null。 */
export function isoTime(value: string | null): string | null {
  if (value == null) return null;
  const m = value.match(/^[0-9-]+[T ](\d{2}):(\d{2})/);
  if (!m) return null;
  return `${m[1]}:${m[2]}`;
}

/** now のローカル日付キー（YYYY-MM-DD）。端末は JST 前提。 */
export function localDateKey(now: Date): string {
  const y = now.getFullYear();
  const mo = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

/* ---- instant（オフセット付き ISO）の東京表示 ----
   report_updated_at / updated_at はサーバーが Date.toISOString()
   （UTC・Z付き）で返す instant で、締切などの保存値（東京の壁時計
   の naive 文字列）とは読み方が違う。文字列から直接読む
   isoDateKey / isoTime では UTC の壁時計になり、日本の利用者に
   は 9 時間早く見える（2026-12-01 本人指摘：結果報告シートの
   時刻と日付グループがずれていた）。instant は Date として解釈
   し、東京の壁時計に直してから読む。ゾーン指定の無い文字列は
   従来どおり保存値そのまま（東京の壁時計）として読む。 */
const INSTANT_ZONE_RE = /(?:Z|[+-]\d{2}:?\d{2})\s*$/i;
const TOKYO_OFFSET_MS = 9 * 3_600_000;

function tokyoWallParts(ms: number): { key: string; time: string } {
  const d = new Date(ms + TOKYO_OFFSET_MS);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return { key: `${y}-${mo}-${day}`, time: `${hh}:${mm}` };
}

/** now の東京での日付キー（YYYY-MM-DD）。instant 系の「今日」
    判定は端末のローカル日付ではなく東京の暦日でそろえる。 */
export function tokyoDateKey(now: Date): string {
  return tokyoWallParts(now.getTime()).key;
}

/** instant の東京での日付キー（YYYY-MM-DD）。ゾーン指定が無けれ
    ば isoDateKey と同じ（保存値そのまま）。読めなければ null。 */
export function instantDateKey(value: string | null): string | null {
  if (value == null) return null;
  if (!INSTANT_ZONE_RE.test(value.trim())) return isoDateKey(value);
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return isoDateKey(value);
  return tokyoWallParts(ms).key;
}

/** instant の東京での時刻（HH:MM）。時刻部分の無い値・読めない
    値は null。ゾーン指定が無ければ isoTime と同じ。 */
export function instantTime(value: string | null): string | null {
  if (value == null) return null;
  if (isoTime(value) == null) return null;
  if (!INSTANT_ZONE_RE.test(value.trim())) return isoTime(value);
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return isoTime(value);
  return tokyoWallParts(ms).time;
}

/** 今日の予定を抽出する。完了案件は出さない。1案件につき1行で、
// 種別の優先は 締切 ＞ 開始予定 ＞ 期間中。並びは時刻の早い順で、
// 時刻の無い行（終日・期間中）は後ろへ。同時刻は id 順。 */
export function collectTodayPlans(
  items: readonly TodayPlanInput[],
  now: Date,
): TodayPlan[] {
  const today = localDateKey(now);
  const plans: TodayPlan[] = [];
  for (const item of items) {
    if (item.status === "完了") continue;
    const deadlineDate = isoDateKey(item.deadline);
    if (deadlineDate === today) {
      plans.push({
        id: item.id,
        title: item.title,
        category: item.category,
        people: item.people,
        kind: "締切",
        time: isoTime(item.deadline),
      });
      continue;
    }
    const startDate = isoDateKey(item.est_start_at);
    if (startDate === today) {
      plans.push({
        id: item.id,
        title: item.title,
        category: item.category,
        people: item.people,
        kind: "開始予定",
        time: isoTime(item.est_start_at),
      });
      continue;
    }
    // 期間が今日を含む（開始は今日より前で、終了は今日以降か未定）。
    if (startDate != null && startDate < today) {
      const endDate = isoDateKey(item.est_end_at);
      if (endDate == null || endDate >= today) {
        plans.push({
          id: item.id,
          title: item.title,
          category: item.category,
          people: item.people,
          kind: "期間中",
          time: null,
        });
      }
    }
  }
  plans.sort((a, b) => {
    if (a.time != null && b.time != null && a.time !== b.time)
      return a.time < b.time ? -1 : 1;
    if (a.time != null && b.time == null) return -1;
    if (a.time == null && b.time != null) return 1;
    return a.id - b.id;
  });
  return plans;
}

/* 締切までの残り日数（subtask 1999、統合案 §6 の必須検証）。
   基準は「暦日ベース」で確定する：時刻を切り捨て、締切の日付と
   今日の日付の差だけで数える。23:59 の締切でも当日の間は 0
   （今日）になり、時間を切り捨てる従来の deadlineLabel
   （24時間未満は「あと◯時間」）とは数え方が違う。締切が近い欄と
   第3章先頭の「次の締切」行はこの基準で統一する。日付は保存値の
   文字列から直接読む（端末のタイムゾーンに依らない）。 */
export function calendarDaysUntil(
  value: string | null,
  now: Date,
): number | null {
  const key = isoDateKey(value);
  if (key == null) return null;
  const toUtcMs = (k: string): number => {
    const [y = 1970, m = 1, d = 1] = k.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtcMs(key) - toUtcMs(localDateKey(now))) / 86_400_000);
}

/** 暦日ベースの残り日数ラベル。過去日は「超過」と文字で出す
    （統合案 §2：締切の接近に暖色は使わず、超過だけ文字で明示）。 */
export function deadlineDaysLabel(days: number): string {
  if (days < 0) return "超過";
  if (days === 0) return "今日";
  if (days === 1) return "明日";
  return `あと${days}日`;
}

/* 予定の区分（種別）の並びとグルーピング（subtask 1999、統合案
   §4 第3章）：区分ラベルは小見出しに1回だけ（件数つき）出し、
   行側では繰り返さない。グループの順は種別の優先（締切＞開始
   予定＞期間中）で固定し、グループ内は collectTodayPlans の
   時刻順を保つ。 */
export const TODAY_PLAN_KIND_ORDER: readonly TodayPlanKind[] = [
  "締切",
  "開始予定",
  "期間中",
];

export function groupTodayPlans(
  plans: readonly TodayPlan[],
): { kind: TodayPlanKind; plans: TodayPlan[] }[] {
  return TODAY_PLAN_KIND_ORDER.flatMap((kind) => {
    const group = plans.filter((p) => p.kind === kind);
    return group.length > 0 ? [{ kind, plans: group }] : [];
  });
}
