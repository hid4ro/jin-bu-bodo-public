import { expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { readFileSync } from "node:fs";
import * as schema from "./schema";
import { adoptLesson, caseLessons, learningBoard, lessonsForSubtask, recordCompletionRedo, weeklyFirstPass } from "./learningLoop";
import { tokyoWeekStart } from "./learningWeek";

const now = Date.parse("2026-12-10T03:00:00Z");

async function freshBoard() {
  const client = createClient({ url: ":memory:" });
  const journal = JSON.parse(readFileSync(new URL("../../drizzle/meta/_journal.json", import.meta.url), "utf8")) as { entries: { tag: string }[] };
  for (const { tag } of journal.entries) {
    await client.executeMultiple(readFileSync(new URL(`../../drizzle/${tag}.sql`, import.meta.url), "utf8"));
  }
  await client.execute("PRAGMA foreign_keys = ON");
  const db = drizzle(client, { schema });
  const worksheet = await db.insert(schema.items).values({ category: "資料", title: "手順書" }).returning();
  const other = await db.insert(schema.items).values({ category: "備品", title: "在庫表" }).returning();
  return {
    client, db,
    async task(patch: Partial<typeof schema.subtasks.$inferInsert> = {}) {
      const [row] = await db.insert(schema.subtasks).values({
        itemId: worksheet[0]!.id, title: "手順を照合する", people: "担当者", workType: "照合", ...patch,
      }).returning();
      return row!;
    },
    itemId: worksheet[0]!.id,
    otherId: other[0]!.id,
  };
}

test("0084 applies to an empty DB through the journal and stores draft, source and scopes", async () => {
  const { client, db, task } = await freshBoard();
  try {
    const failed = await task({ done: 1, firstPass: 0, lessonDraft: "資料の版を照合する。" });
    const [{ lessonDraft }] = await db.select().from(schema.subtasks) as [typeof schema.subtasks.$inferSelect];
    expect(lessonDraft).toBe("資料の版を照合する。");
    const lesson = await adoptLesson(db, failed.id, lessonDraft!, now);
    expect(await adoptLesson(db, failed.id, "もう一度送る", now)).toEqual(lesson);
    expect(await db.select().from(schema.lessons)).toMatchObject([{
      ...lesson, text: "資料の版を照合する。", sourceSubtaskId: failed.id,
      scopeCategories: ["資料"], scopeWorkTypes: ["照合"], scopeKeywords: [], status: "active",
    }]);
    expect(await db.select().from(schema.lessonReads)).toEqual([]);
    const matching = await task();
    expect(await lessonsForSubtask(db, matching.id, now)).toHaveLength(1);
    expect(await lessonsForSubtask(db, matching.id, now)).toHaveLength(1);
    expect(await db.select().from(schema.lessonReads)).toHaveLength(1);
  } finally {
    client.close();
  }
});

test("lessonsFor matches scope, caps at five and records the same pair once", async () => {
  const { client, db, task, itemId, otherId } = await freshBoard();
  try {
    const [target, wrongCategory, wrongType, wrongTitle] = await Promise.all([
      task(), task({ itemId: otherId }), task({ workType: "整理" }), task({ title: "表を整理する" }),
    ]);
    await db.insert(schema.lessons).values(Array.from({ length: 8 }, (_, index) => ({
      text: `確認の手順 ${index}`, scopeCategories: ["資料"], scopeWorkTypes: ["照合"], scopeKeywords: ["手順"],
      createdAt: now + index, updatedAt: now + index, status: index === 7 ? "retired" as const : "active" as const,
    })));
    const [result, repeated] = await Promise.all([
      lessonsForSubtask(db, target.id, now), lessonsForSubtask(db, target.id, now + 1),
    ]);
    expect(result.map(({ text }) => text)).toEqual([6, 5, 4, 3, 2].map((index) => `確認の手順 ${index}`));
    expect(repeated).toEqual(result);
    for (const mismatch of [wrongCategory, wrongType, wrongTitle]) {
      expect(await lessonsForSubtask(db, mismatch.id, now)).toEqual([]);
    }
    const reads = await db.select().from(schema.lessonReads);
    expect(reads).toHaveLength(5);
    expect(reads.every((read) => read.subtaskId === target.id && read.itemId === itemId &&
      read.reader === "担当者" && read.outcome === null)).toBe(true);
    expect(new Set(reads.map((read) => read.lessonId)).size).toBe(5);
    expect((await caseLessons(db, itemId)).map(({ id }) => id)).toEqual(result.map(({ id }) => id).reverse());
  } finally {
    client.close();
  }
});

test("completion writes passed, recurred or failed_other and shows a recent recurrence", async () => {
  const { client, db, task } = await freshBoard();
  try {
    const source = await task({ done: 1, firstPass: 0, failureCause: "不明" });
    const { id } = await adoptLesson(db, source.id, "確認項目を先にそろえる。", now - 1);
    for (const state of [
      { firstPass: 1, failureCause: null },
      { firstPass: 0, failureCause: "不明" as const },
      { firstPass: 0, failureCause: null },
    ]) {
      const work = await task();
      expect(await lessonsForSubtask(db, work.id, now)).toEqual([{ id, text: "確認項目を先にそろえる。" }]);
      await client.execute({
        sql: "UPDATE subtasks SET done = 1, first_pass = ?, failure_cause = ?, updated_at = ? WHERE id = ?",
        args: [state.firstPass, state.failureCause, now, work.id],
      });
    }
    expect((await db.select().from(schema.lessonReads)).map(({ outcome }) => outcome))
      .toEqual(["passed", "recurred", "failed_other"]);
    expect((await learningBoard(db, now)).lessons[0]).toMatchObject({ used: 3, recurred: 1, signal: "再発あり", cases: ["手順書"] });
    expect((await learningBoard(db, now + 31 * 86_400_000)).lessons[0]?.signal).toBe("効いてる");
  } finally {
    client.close();
  }
});

test("weekly first-pass ratio includes completed tasks with no first-pass record and marks lesson weeks", async () => {
  const { client, db, task } = await freshBoard();
  try {
    const boundary = Date.parse("2026-12-06T15:00:00Z");
    expect(tokyoWeekStart(now)).toBe(boundary);
    const failed = await task({ done: 1, firstPass: 0, endAt: "2026-12-07T00:00:00" });
    await task({ done: 1, firstPass: 1, endAt: "2026-12-07T09:00:00" });
    await task({ done: 1, firstPass: null, endAt: "2026-12-07T10:00:00" });
    await task({ firstPass: 1 });
    await task({ done: 1, firstPass: 1, endAt: "2026-12-06T23:59:59" });
    await adoptLesson(db, failed.id, "版を確認する。", boundary - 1);
    const weeks = await weeklyFirstPass(db, now);
    expect(weeks).toHaveLength(12);
    expect(weeks[0]).toEqual({ ratio: null, added: false });
    expect(weeks.at(-2)).toEqual({ ratio: 1, added: true });
    expect(weeks.at(-1)).toEqual({ ratio: 1 / 3, added: false });
  } finally {
    client.close();
  }
});

test("completion review redo records an unadopted failure", async () => {
  const { client, db, task, itemId } = await freshBoard();
  try {
    const work = await task({ done: 1, firstPass: 1 });
    expect(await recordCompletionRedo(db, itemId, work.id, now)).toEqual({ ok: true });
    const board = await learningBoard(db, now);
    expect(board.failures).toMatchObject([{ id: work.id }]);
    expect(board.redoneSubtaskIds).toEqual([work.id]);
    expect(await recordCompletionRedo(db, itemId, work.id, now)).toEqual({ ok: false });
  } finally {
    client.close();
  }
});
