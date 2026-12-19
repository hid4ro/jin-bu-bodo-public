import { eq, sql } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema";

import { dayMs, learningWeekCount, tokyoWeekStart, weekMs } from "./learningWeek";

export type LearningDb = LibSQLDatabase<typeof schema>;

export async function lessonsForSubtask(db: LearningDb, subtaskId: number, now = Date.now()) {
  const matches = sql`
    WITH matches AS (
      SELECT l.id, l.text, l.created_at, s.id AS subtask_id, s.item_id, s.people
      FROM subtasks s JOIN items i ON i.id = s.item_id CROSS JOIN lessons l
      WHERE s.id = ${subtaskId} AND s.done = 0 AND l.status = 'active'
        AND (json_array_length(l.scope_categories) = 0 OR i.category IN (
          SELECT value FROM json_each(l.scope_categories)))
        AND (json_array_length(l.scope_work_types) = 0 OR s.work_type IN (
          SELECT value FROM json_each(l.scope_work_types)))
        AND (json_array_length(l.scope_keywords) = 0 OR EXISTS (
          SELECT 1 FROM json_each(l.scope_keywords) WHERE instr(lower(s.title), lower(value)) > 0))
      ORDER BY l.created_at DESC, l.id DESC LIMIT 5
    )
  `;
  const [, lessons] = await db.batch([
    db.run(sql`${matches}
      INSERT INTO lesson_reads (lesson_id, subtask_id, item_id, reader, read_at)
      SELECT id, subtask_id, item_id, people, ${now} FROM matches WHERE true
      ON CONFLICT (subtask_id, lesson_id) DO NOTHING`),
    db.all<{ id: number; text: string }>(sql`${matches} SELECT id, text FROM matches ORDER BY created_at DESC, id DESC`),
  ]);
  return lessons;
}

export async function adoptLesson(db: LearningDb, subtaskId: number, text: string, now = Date.now()) {
  const [lesson] = await db.all<{ id: number }>(sql`
    INSERT INTO lessons (text, source_subtask_id, source_cause, scope_categories,
      scope_work_types, created_at, updated_at)
    SELECT ${text}, s.id, s.failure_cause,
      CASE WHEN nullif(trim(i.category), '') IS NULL THEN '[]' ELSE json_array(i.category) END,
      CASE WHEN nullif(trim(s.work_type), '') IS NULL THEN '[]' ELSE json_array(s.work_type) END,
      ${now}, ${now}
    FROM subtasks s JOIN items i ON i.id = s.item_id
    WHERE s.id = ${subtaskId} AND s.first_pass = 0
    ON CONFLICT (source_subtask_id) DO NOTHING
    RETURNING id
  `);
  if (lesson) return lesson;
  const [existing] = await db.select({ id: schema.lessons.id }).from(schema.lessons)
    .where(eq(schema.lessons.sourceSubtaskId, subtaskId));
  if (!existing) throw new Error("失敗の記録が見つかりません");
  return existing;
}

export async function caseLessons(db: LearningDb, itemId: number) {
  const { lessons, lessonReads } = schema;
  return db.selectDistinct({ id: lessons.id, text: lessons.text }).from(lessonReads)
    .innerJoin(lessons, eq(lessons.id, lessonReads.lessonId))
    .where(eq(lessonReads.itemId, itemId)).orderBy(lessons.id);
}

const finishedAt = sql`coalesce(
  cast(round((julianday(s.end_at, '-9 hours') - 2440587.5) * 86400000) as integer),
  (SELECT max(e.at_ms) FROM subtask_events e WHERE e.subtask_id = s.id AND e.kind = 'done'),
  s.updated_at)`;

export async function weeklyFirstPass(db: LearningDb, now: number) {
  const current = tokyoWeekStart(now);
  const first = current - (learningWeekCount - 1) * weekMs;
  const rows = await db.all<{ week: number; total: number; passed: number; added: number }>(sql`
    WITH finished AS (
      SELECT ${finishedAt} AS at, first_pass FROM subtasks s WHERE s.done = 1
    ), events AS (
      SELECT at, 1 AS total, CASE WHEN first_pass = 1 THEN 1 ELSE 0 END AS passed, 0 AS added FROM finished
      UNION ALL SELECT created_at, 0, 0, 1 FROM lessons
    )
    SELECT cast((at - ${first}) / ${weekMs} as integer) AS week,
      sum(total) AS total, sum(passed) AS passed, sum(added) AS added
    FROM events WHERE at BETWEEN ${first} AND ${now} GROUP BY week
  `);
  const counts = new Map(rows.map((row) => [row.week, row]));
  return Array.from({ length: learningWeekCount }, (_, week) => {
    const row = counts.get(week);
    return {
      ratio: row?.total ? row.passed / row.total : null,
      added: (row?.added ?? 0) > 0,
    };
  });
}

// A returned event from completion review applies to the latest completion of that task.
const currentReviewRedo = sql`event.kind = 'returned' AND event.detail = 'completion_review'
  AND NOT EXISTS (SELECT 1 FROM subtask_events later
    WHERE later.subtask_id = event.subtask_id AND later.kind = 'done' AND later.id > event.id)`;

export async function learningBoard(db: LearningDb, now = Date.now()) {
  const weekStart = tokyoWeekStart(now);
  const [weeks, lessons, failures, [numbers], redoneSubtaskIds] = await Promise.all([
    weeklyFirstPass(db, now),
    db.all<{
      id: number; text: string; status: "active" | "retired"; source: string | null;
      categories: string; workTypes: string; keywords: string; used: number; recurred: number;
      recent: number; cases: string;
    }>(sql`
      SELECT l.id, l.text, l.status,
        CASE WHEN source_item.id IS NOT NULL THEN source_item.title || '「' || source.title || '」'
          ELSE source.title END AS source,
        l.scope_categories AS categories, l.scope_work_types AS workTypes,
        l.scope_keywords AS keywords, count(r.id) AS used,
        count(CASE WHEN r.outcome = 'recurred' THEN 1 END) AS recurred,
        count(CASE WHEN r.outcome = 'recurred' AND r.outcome_at >= ${now - 30 * dayMs} THEN 1 END) AS recent,
        json_group_array(DISTINCT i.title) FILTER (WHERE i.id IS NOT NULL) AS cases
      FROM lessons l LEFT JOIN subtasks source ON source.id = l.source_subtask_id
      LEFT JOIN items source_item ON source_item.id = source.item_id
      LEFT JOIN lesson_reads r ON r.lesson_id = l.id LEFT JOIN items i ON i.id = r.item_id
      GROUP BY l.id ORDER BY l.created_at DESC, l.id DESC
    `),
    db.all<{ id: number; title: string; item: string; person: string | null; draft: string | null; recovery: string | null }>(sql`
      SELECT s.id, s.title, i.title AS item, s.people AS person,
        s.lesson_draft AS draft, s.recovery_detail AS recovery
      FROM subtasks s JOIN items i ON i.id = s.item_id
      WHERE s.first_pass = 0 AND NOT EXISTS (SELECT 1 FROM lessons l WHERE l.source_subtask_id = s.id)
      ORDER BY s.updated_at DESC, s.id DESC
    `),
    db.all<{ replyMinutes: number | null; pauses: number; estimateDelta: number | null }>(sql`
      SELECT (
        SELECT avg((resolved_at - coalesce(published_at, created_at)) / 60000.0)
        FROM waiting_requests WHERE state = 'resolved' AND resolved_at BETWEEN ${weekStart} AND ${now}
      ) AS replyMinutes, (
        SELECT count(*) FROM subtask_events WHERE kind = 'suspended' AND at_ms BETWEEN ${weekStart} AND ${now}
      ) AS pauses, (
        SELECT avg(actual / est_minutes - 1) FROM (
          SELECT coalesce(nullif(s.worked_seconds, 0) / 60.0,
            (julianday(s.end_at) - julianday(s.start_at)) * 1440) AS actual, s.est_minutes
          FROM subtasks s WHERE s.done = 1 AND ${finishedAt} BETWEEN ${weekStart} AND ${now}
        ) WHERE est_minutes > 0 AND actual > 0
      ) AS estimateDelta
    `),
    db.all<{ id: number }>(sql`
      SELECT DISTINCT event.subtask_id AS id
      FROM subtask_events event WHERE ${currentReviewRedo}
    `),
  ]);
  return {
    weekStart, weeks, redoneSubtaskIds: redoneSubtaskIds.map(({ id }) => id), numbers: numbers ?? { replyMinutes: null, pauses: 0, estimateDelta: null }, failures,
    lessons: lessons.map(({ categories, workTypes, keywords, cases, recent, ...lesson }) => ({
      ...lesson,
      categories: JSON.parse(categories) as string[],
      workTypes: JSON.parse(workTypes) as string[],
      keywords: JSON.parse(keywords) as string[],
      cases: JSON.parse(cases) as string[],
      signal: lesson.used < 3 ? "様子見" as const : recent ? "再発あり" as const : "効いてる" as const,
    })),
  };
}

export async function recordCompletionRedo(db: LearningDb, itemId: number, subtaskId: number, now = Date.now()) {
  const [rows] = await db.batch([
    db.all<{ id: number }>(sql`
      UPDATE subtasks SET first_pass = 0, updated_at = ${now}, content_updated_at = ${now}
      WHERE id = ${subtaskId} AND item_id = ${itemId} AND done = 1
        AND EXISTS (SELECT 1 FROM items WHERE id = ${itemId} AND status IS NOT '完了'
          AND is_permanent_mission = 0)
        AND NOT EXISTS (SELECT 1 FROM subtasks WHERE item_id = ${itemId} AND done = 0)
        AND NOT EXISTS (SELECT 1 FROM subtask_events event
          WHERE event.subtask_id = ${subtaskId} AND ${currentReviewRedo})
      RETURNING id
    `),
    db.run(sql`
      INSERT INTO subtask_events (subtask_id, kind, at_ms, actor, detail)
      SELECT ${subtaskId}, 'returned', ${now}, NULL, 'completion_review' WHERE changes() = 1
    `),
  ]);
  return { ok: rows.length > 0 };
}

export type LearningBoard = Awaited<ReturnType<typeof learningBoard>>;
