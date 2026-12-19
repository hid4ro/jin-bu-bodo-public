// The API stores zone-less timestamps as Tokyo wall time. Use UTC calendar
// arithmetic on that wall time so the axis is independent of the browser zone.
export const TIMELINE_DAY_MS = 86_400_000;
const TOKYO_OFFSET_MS = 9 * 3_600_000;

export function timelineClock(date: Date): Date {
  return new Date(date.getTime() + TOKYO_OFFSET_MS);
}

interface TimelinePoint {
  ms: number;
  dateOnly: boolean;
}

interface TimelineDates {
  start_at: string | null;
  end_at: string | null;
  est_start_at: string | null;
  est_end_at: string | null;
}

export interface TimelineTask extends TimelineDates {
  done: boolean;
  est_minutes: number | null;
  paused_at: string | null;
  active_since: string | null;
  worked_seconds: number | null;
}

export interface TimelineSegment {
  start: number;
  end: number;
  estimated: boolean;
  dateOnly: boolean;
  open?: boolean;
}

export type TimelinePeriod = "過去" | "現在" | "未来";

export function timelinePoint(value: string | null): TimelinePoint | null {
  if (!value) return null;
  const iso = value.trim().replace(" ", "T");
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  if (dateOnly) {
    const ms = Date.parse(`${iso}T00:00:00Z`);
    return Number.isFinite(ms) ? { ms, dateOnly } : null;
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/i.test(iso)) {
    return null;
  }
  const withOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso);
  const ms = Date.parse(withOffset ? iso : `${iso}Z`);
  return Number.isFinite(ms)
    ? { ms: ms + (withOffset ? TOKYO_OFFSET_MS : 0), dateOnly }
    : null;
}

export function timelineDayStart(ms: number): number {
  return Math.floor(ms / TIMELINE_DAY_MS) * TIMELINE_DAY_MS;
}

export function timelineDateLabel(ms: number): string {
  const date = new Date(ms);
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()}`;
}

export function timelineTimeLabel(ms: number): string {
  return new Date(ms).toISOString().slice(11, 16);
}

export function timelinePointLabel(point: TimelinePoint): string {
  const date = timelineDateLabel(point.ms);
  return point.dateOnly ? date : `${date} ${timelineTimeLabel(point.ms)}`;
}

export function timelineIntersects(
  segment: TimelineSegment,
  start: number,
  end: number,
): boolean {
  return segment.start < end && (
    segment.end > start || (segment.start === segment.end && segment.start === start)
  );
}

export function timelinePeriod(
  segment: TimelineSegment,
  today: number,
): TimelinePeriod {
  if (segment.start >= today + TIMELINE_DAY_MS) return "未来";
  if (segment.end < today || (segment.end === today && segment.start < today)) {
    return "過去";
  }
  return "現在";
}

export function timelineRangeLabel(segments: readonly TimelineSegment[]): string {
  if (segments.length === 0) return "日時未記録";
  const first = Math.min(...segments.map((s) => s.start));
  const last = Math.max(...segments.map((s) => s.dateOnly ? s.end - 1 : s.end));
  const start = timelineDateLabel(first);
  const end = timelineDateLabel(last);
  return start === end ? start : `${start}–${end}`;
}

function asSegments(
  start: TimelinePoint | null,
  end: TimelinePoint | null,
  estimated: boolean,
): TimelineSegment[] {
  if (!start && !end) return [];
  if (!start || !end) {
    const point = start ?? end!;
    return [{
      start: point.ms,
      end: point.ms + (point.dateOnly ? TIMELINE_DAY_MS : 0),
      estimated,
      dateOnly: point.dateOnly,
    }];
  }
  const endMs = end.ms + (end.dateOnly ? TIMELINE_DAY_MS : 0);
  if (endMs < start.ms || (end.dateOnly && endMs === start.ms)) {
    return [...asSegments(start, null, estimated), ...asSegments(null, end, estimated)];
  }
  return [{ start: start.ms, end: endMs, estimated, dateOnly: start.dateOnly || end.dateOnly }];
}

export function timelineIsWorking(task: TimelineTask, now: number): boolean {
  const start = timelinePoint(task.start_at);
  return !task.done && task.paused_at == null && start != null && start.ms <= now;
}

export function timelineSegments(
  dates: TimelineDates,
  now: number,
  task?: TimelineTask,
): TimelineSegment[] {
  const recordedStart = timelinePoint(dates.start_at);
  const recordedEnd = timelinePoint(dates.end_at);
  const start = recordedStart && recordedStart.ms <= now ? recordedStart : null;
  const end = recordedEnd && recordedEnd.ms <= now ? recordedEnd : null;
  const plannedStart = (start ? null : recordedStart) ?? timelinePoint(dates.est_start_at);
  let plannedEnd = (end ? null : recordedEnd) ?? timelinePoint(dates.est_end_at);
  const minutes = task?.est_minutes ?? 0;

  if (start && end) return asSegments(start, end, false);
  if (end) {
    const plan = plannedStart && plannedStart.ms < end.ms
      ? asSegments(plannedStart, end, true)
      : [];
    return [...plan, ...asSegments(null, end, false)];
  }

  if (!start) {
    if (!plannedEnd && plannedStart && !plannedStart.dateOnly && minutes > 0) {
      plannedEnd = { ms: plannedStart.ms + minutes * 60_000, dateOnly: false };
    }
    return asSegments(plannedStart, plannedEnd, true);
  }

  const started = asSegments(start, null, false);
  if (task?.done) {
    // A checkbox can record completion without an end time. Keep the known
    // start; only show a future stored end as a separate, estimated point.
    return [...started, ...asSegments(null, recordedEnd, true)];
  }

  const activeSince = timelinePoint(task?.active_since ?? null);
  const sessionStart = activeSince && !activeSince.dateOnly && activeSince.ms >= start.ms
    ? activeSince
    : start;
  const pause = timelinePoint(task?.paused_at ?? null);
  const observedUntil = pause?.ms ?? now;
  const hasObservedSession = task && !sessionStart.dateOnly &&
    (task.paused_at == null || (pause != null && !pause.dateOnly)) &&
    observedUntil > sessionStart.ms && observedUntil <= now;
  const actual = hasObservedSession
    ? [
        ...(sessionStart.ms > start.ms || !pause ? started : []),
        {
          start: sessionStart.ms,
          end: observedUntil,
          estimated: false,
          dateOnly: false,
          open: !pause,
        },
      ]
    : started;
  if (task?.paused_at != null) return actual;

  // Once started, a duration estimate is anchored to the real work session.
  // An older scheduled end would move with the old plan instead.
  if (!recordedEnd && !sessionStart.dateOnly && minutes > 0) {
    const remaining = Math.max(0, minutes * 60 - (task?.worked_seconds ?? 0));
    plannedEnd = { ms: sessionStart.ms + remaining * 1000, dateOnly: false };
  }
  const forecastFrom = hasObservedSession ? observedUntil : start.ms;
  const forecast = plannedEnd && plannedEnd.ms > forecastFrom
    ? asSegments({ ms: forecastFrom, dateOnly: start.dateOnly }, plannedEnd, true)
    : [];
  return [...forecast, ...actual];
}

// Merge only intervals with the same provenance. Actual segments are drawn
// last so an overlap cannot turn a longer planned segment into actual work.
export function mergeTimelineSegments(segments: TimelineSegment[]): TimelineSegment[] {
  const groups = [
    segments.filter((s) => s.estimated && s.dateOnly),
    segments.filter((s) => s.estimated && !s.dateOnly),
    segments.filter((s) => s.open),
    segments.filter((s) => !s.estimated && s.dateOnly),
    segments.filter((s) => !s.estimated && !s.dateOnly && !s.open),
  ];
  return groups.flatMap((group) => {
    const merged: TimelineSegment[] = [];
    for (const segment of group.sort((a, b) => a.start - b.start)) {
      const previous = merged[merged.length - 1];
      if (previous && segment.start <= previous.end) {
        previous.end = Math.max(previous.end, segment.end);
      } else {
        merged.push({ ...segment });
      }
    }
    return merged;
  });
}
