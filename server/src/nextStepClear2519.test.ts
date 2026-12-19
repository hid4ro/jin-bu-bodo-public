// sub 2519（item 19）：済みになったサブタスクを名指ししたままの
// 「次の一手」を、migration 0083 のトリガーが空にして記録を残す。
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const directory = new URL("../../drizzle/", import.meta.url);
const journal = JSON.parse(readFileSync(new URL("meta/_journal.json", directory), "utf8")) as {
  entries: { tag: string }[];
};
const now = Date.now();

function fixture(nextStep: string | null, subtaskIds: number[] = [2442]) {
  const db = new Database(":memory:");
  for (const { tag } of journal.entries) {
    db.exec(readFileSync(new URL(`${tag}.sql`, directory), "utf8"));
  }
  db.run(
    "INSERT INTO items (id, title, category, status, next_step, created_at, updated_at) VALUES (19, '案件', '活動', '進行中', ?, ?, ?)",
    [nextStep, now, now],
  );
  for (const id of subtaskIds) {
    db.run(
      "INSERT INTO subtasks (id, item_id, title, updated_at, created_at) VALUES (?, 19, '作業', ?, ?)",
      [id, now, now],
    );
  }
  const done = (id: number) => db.run("UPDATE subtasks SET done = 1 WHERE id = ?", [id]);
  const next = () => db.query("SELECT next_step FROM items WHERE id = 19").values()[0]?.[0];
  const clears = () => db.query("SELECT item_id, subtask_id, old_next_step FROM next_step_clears").all();
  return { db, done, next, clears };
}

test.each([
  "sub 2442 の下書きを仕上げる",
  "sub2442の下書き",
  "Subtask 2442 を見直す",
  "サブタスク2442 のスクショ",
  "サブタスク 2442",
  "#2442 の続き",
  "まず確認。そのあと sub 2442",
])("completing the named subtask clears 「%s」 and records it", (text) => {
  const { done, next, clears } = fixture(text);
  done(2442);
  expect(next()).toBeNull();
  expect(clears()).toEqual([{ item_id: 19, subtask_id: 2442, old_next_step: text }]);
});

test("a longer number that only starts with the id is a different subtask", () => {
  const { done, next, clears } = fixture("sub 24420 を待つ", [2442, 24420]);
  done(2442);
  expect(next()).toBe("sub 24420 を待つ");
  expect(clears()).toEqual([]);
  done(24420);
  expect(next()).toBeNull();
});

test("a next step that names another subtask or no subtask is kept", () => {
  for (const text of ["sub 2443 を進める", "スクショを撮る", "2442件を数える"]) {
    const { done, next, clears } = fixture(text, [2442, 2443]);
    done(2442);
    expect(next()).toBe(text);
    expect(clears()).toEqual([]);
  }
});

test("only the 0 → 1 transition clears, and reopening does not restore", () => {
  const { db, done, next, clears } = fixture("sub 2442 の下書き");
  db.run("UPDATE subtasks SET title = '作業（改）' WHERE id = 2442");
  expect(next()).toBe("sub 2442 の下書き");
  done(2442);
  db.run("UPDATE items SET next_step = 'sub 2442 をもう一度' WHERE id = 19");
  db.run("UPDATE subtasks SET done = 1 WHERE id = 2442");
  expect(next()).toBe("sub 2442 をもう一度");
  db.run("UPDATE subtasks SET done = 0 WHERE id = 2442");
  expect(next()).toBe("sub 2442 をもう一度");
  expect(clears()).toHaveLength(1);
});

test("a subtask of another item never clears this item's next step", () => {
  const { db, next, clears } = fixture("sub 2442 の下書き", []);
  db.run("INSERT INTO items (id, title, category, status, created_at, updated_at) VALUES (20, '別案件', '活動', '進行中', ?, ?)", [now, now]);
  db.run("INSERT INTO subtasks (id, item_id, title, updated_at, created_at) VALUES (2442, 20, '作業', ?, ?)", [now, now]);
  db.run("UPDATE subtasks SET done = 1 WHERE id = 2442");
  expect(next()).toBe("sub 2442 の下書き");
  expect(clears()).toEqual([]);
});
