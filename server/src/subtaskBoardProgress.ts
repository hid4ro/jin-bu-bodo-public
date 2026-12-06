import { z, type SpaceDb } from "@hatch/space-sdk";
import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import * as schema from "./schema";
import { medianOf } from "./median";

export const stepTitle = z.string().trim().min(1).refine(
  (title) => [...title].length <= 40, "手の名前は40字までです",
);
export const stepPlan = z.array(stepTitle).min(1).max(12);

export const boardProgressShape = z.object({
  stage: z.enum(schema.SUBTASK_STAGES),
  last_signal_at: z.number().nullable(),
  suspend_reason: z.string().nullable(),
  est_source: z.enum(schema.ESTIMATE_SOURCES).nullable(),
  waiting_for_you: z.boolean(),
  waiting_at: z.number().nullable(),
  steps: z.array(z.object({
    id: z.number(),
    ord: z.number(),
    title: z.string(),
    done_at: z.number().nullable(),
    added_after_start: z.boolean(),
  })),
  events: z.array(z.object({
    id: z.number(),
    kind: z.enum(schema.SUBTASK_EVENT_KINDS),
    at_ms: z.number(),
    actor: z.string().nullable(),
    detail: z.string().nullable(),
  })),
  count: z.object({
    done: z.number(),
    total: z.number(),
    unit: z.enum(["手", "件"]),
  }).nullable(),
});

type BoardDb = SpaceDb<typeof schema>;
type Subtask = typeof schema.subtasks.$inferSelect;
type Event = typeof schema.subtaskEvents.$inferSelect;

function groupBySubtask<T extends { subtaskId: number }>(rows: T[]) {
  const groups = new Map<number, T[]>();
  for (const row of rows) {
    const group = groups.get(row.subtaskId) ?? [];
    group.push(row);
    groups.set(row.subtaskId, group);
  }
  return groups;
}

export async function readBoardProgress(db: BoardDb, itemId?: number, todayStart?: number) {
  const subtasks = db.select({ id: schema.subtasks.id }).from(schema.subtasks)
    .where(itemId === undefined ? undefined : eq(schema.subtasks.itemId, itemId));
  const [stepRows, eventRows, waitingRows] = await Promise.all([
    db.select().from(schema.subtaskSteps)
      .where(itemId === undefined ? undefined : inArray(schema.subtaskSteps.subtaskId, subtasks))
      .orderBy(asc(schema.subtaskSteps.ord)),
    db.select().from(schema.subtaskEvents)
      .where(itemId === undefined ? undefined : inArray(schema.subtaskEvents.subtaskId, subtasks))
      .orderBy(asc(schema.subtaskEvents.atMs), asc(schema.subtaskEvents.id)),
    db.select().from(schema.waitingRequests)
      .where(and(eq(schema.waitingRequests.state, "open"),
        itemId === undefined ? undefined : eq(schema.waitingRequests.itemId, itemId))),
  ]);
  const steps = groupBySubtask(stepRows);
  const events = groupBySubtask(eventRows);
  const requests = new Map(waitingRows.map((row) => [row.itemId, row]));
  const completed = new Set<number>();
  const todayHands: number[] = [];
  let todayDone = 0;
  if (todayStart !== undefined) {
    for (const event of eventRows) {
      if (event.atMs < todayStart || event.atMs >= todayStart + 86_400_000) continue;
      if (event.kind === "done") completed.add(event.subtaskId);
      if (event.kind === "step_done" || (!steps.has(event.subtaskId) &&
        (event.kind === "artifact" || event.kind === "waiting_created" || event.kind === "done"))) {
        todayHands.push(event.atMs);
      }
    }
    todayDone = completed.size;
  }
  return {
    today: { hands: todayHands, done: todayDone, start_at: todayStart ?? 0 },
    forSubtask(row: Subtask): z.infer<typeof boardProgressShape> {
      const handList = steps.get(row.id) ?? [];
      const request = requests.get(row.itemId);
      const count = row.progressTotalCount != null && row.progressTotalCount > 0
        ? { done: row.progressDoneCount ?? 0, total: row.progressTotalCount, unit: "件" as const }
        : handList.length > 0 && row.progressDoneCount == null && row.progressTotalCount == null
          ? { done: handList.filter((step) => step.doneAt != null).length, total: handList.length, unit: "手" as const }
          : null;
      return {
        stage: row.stage,
        last_signal_at: row.lastSignalAt,
        suspend_reason: row.suspendReason,
        est_source: row.estSource,
        waiting_for_you: row.stage === "review" && request?.publishedAt != null,
        waiting_at: request?.createdAt.getTime() ?? null,
        steps: handList.map((step) => ({
          id: step.id, ord: step.ord, title: step.title, done_at: step.doneAt,
          added_after_start: step.addedAfterStart === 1,
        })),
        events: (events.get(row.id) ?? []).map((event: Event) => ({
          id: event.id, kind: event.kind, at_ms: event.atMs, actor: event.actor, detail: event.detail,
        })),
        count,
      };
    },
  };
}

export function insertStepPlan(target: ReturnType<typeof sql>, titles: string[], at: number, appended: boolean) {
  return sql`
    INSERT INTO subtask_steps (subtask_id, ord, title, added_after_start, created_at)
    SELECT target.id, COALESCE((SELECT max(ord) FROM subtask_steps WHERE subtask_id = target.id), 0)
      + CAST(entry.key AS INTEGER) + 1, entry.value, ${appended ? 1 : 0}, ${at}
    FROM subtasks AS target CROSS JOIN json_each(${JSON.stringify(titles)}) AS entry
    WHERE ${target} AND target.stage NOT IN ('todo', 'done')
      AND ${titles.length} + (SELECT count(*) FROM subtask_steps WHERE subtask_id = target.id)
        <= ${appended ? 12 : titles.length}
    RETURNING id
  `;
}

export async function writeStepPlan(db: BoardDb, id: number, titles: string[], at: number, appended: boolean) {
  const inserted = await db.all(insertStepPlan(sql`target.id = ${id}`, titles, at, appended));
  return inserted.length === titles.length;
}

type EstimateSource = "route_worktype" | "route";
const dailyEstimates = new WeakMap<BoardDb, { day: number; rows: Promise<Subtask[]> }>();
export async function estimateAtStart(
  db: BoardDb, route: string | null | undefined, workType: string | null | undefined, now: number,
): Promise<{ minutes: number | null; source: EstimateSource | null }> {
  if (!route) return { minutes: null, source: null };
  const day = Math.floor((now + 9 * 3_600_000) / 86_400_000);
  const since = day * 86_400_000 - 9 * 3_600_000 - 60 * 86_400_000;
  let snapshot = dailyEstimates.get(db);
  if (snapshot?.day !== day) {
    snapshot = { day, rows: Promise.resolve(db.select().from(schema.subtasks).where(and(
      eq(schema.subtasks.done, 1), gte(schema.subtasks.updatedAt, new Date(since)),
      gte(schema.subtasks.workedSeconds, 1),
    ))) };
    dailyEstimates.set(db, snapshot);
  }
  const routeRows = (await snapshot.rows).filter((row) => (row.route ?? row.initialRoute) === route &&
    (row.endAt == null || Date.parse(row.endAt + "+09:00") >= since));
  const typeRows = workType ? routeRows.filter((row) => row.workType === workType) : [];
  const matching = typeRows.length >= 5 ? typeRows : routeRows;
  if (matching.length < 5) return { minutes: null, source: null };
  const seconds = medianOf(matching.map((row) => row.workedSeconds));
  return { minutes: seconds == null ? null : Math.max(1, Math.round(seconds / 60)),
    source: matching === typeRows ? "route_worktype" : "route" };
}
