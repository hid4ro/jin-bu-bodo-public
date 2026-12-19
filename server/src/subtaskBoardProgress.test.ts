import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";

const directory = new URL("../../drizzle/", import.meta.url);
// 本番では番号が 0081（公開用コピーの 0078 と同一内容）。
const migration = "0081_subtask_progress_events.sql";
const now = Date.now();
const tokyo = (ms: number) => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 19);

function fixture() {
  const db = new Database(":memory:");
  // 0082 は 0081 適用後の補完埋め戻しなので、この fixture（0081
  // 単体の検証）では 0081 と一緒に外す。
  for (const name of readdirSync(directory).filter((name) => name.endsWith(".sql") && name !== migration && name !== "0082_backfill_subtask_done_events.sql").sort()) {
    db.exec(readFileSync(new URL(name, directory), "utf8"));
  }
  db.run("INSERT INTO items (id, title, category, status, created_at, updated_at) VALUES (1, '案件', '活動', '進行中', ?, ?)", [now, now]);
  db.run(`INSERT INTO subtasks (id, item_id, title, people, start_at, updated_at, created_at,
    worked_seconds, route, first_pass, attempts, progress_pct)
    VALUES (1, 1, '作業', '作業者', ?, ?, ?, 900, '直接', 1, 2, 60)`, [tokyo(now - 3_600_000), now, now]);
  const apply = () => db.exec(readFileSync(new URL(migration, directory), "utf8"));
  return { db, apply };
}

test("0081 backfills one start and preserves verification statistics and legacy progress", () => {
  const { db, apply } = fixture();
  const stats = "SELECT route, attempts, first_pass, failure_cause, worked_seconds, progress_pct FROM subtasks";
  const before = db.query(stats).all();
  apply();
  expect(db.query(stats).all()).toEqual(before);
  expect(db.query("SELECT stage, last_signal_at FROM subtasks").get()).toEqual({ stage: "working", last_signal_at: now });
  expect(db.query("SELECT kind, at_ms FROM subtask_events").all()).toEqual([
    { kind: "started", at_ms: Math.floor((now - 3_600_000) / 1000) * 1000 },
  ]);
});

test("stage precedence follows actual starts, deliverables, review, returns, and completion", () => {
  const { db, apply } = fixture();
  apply();
  const stage = () => db.query("SELECT stage FROM subtasks WHERE id = 1").values()[0]?.[0];
  db.run("UPDATE subtasks SET start_at = NULL WHERE id = 1");
  expect(stage()).toBe("todo");
  db.run("UPDATE subtasks SET start_at = ? WHERE id = 1", [tokyo(now - 3_600_000)]);
  expect(stage()).toBe("working");
  db.run("INSERT INTO item_files (item_id, name, url, created_at, updated_at) VALUES (1, 'file', '/file', ?, ?)", [now, now]);
  expect(stage()).toBe("artifact");
  db.run("INSERT INTO waiting_requests (item_id, request_id, state, created_at, updated_at) VALUES (1, 'test', 'open', ?, ?)", [now, now]);
  expect(stage()).toBe("review");
  db.run("UPDATE subtasks SET is_returned = 1 WHERE id = 1");
  expect(stage()).toBe("working");
  db.run("UPDATE subtasks SET done = 1 WHERE id = 1");
  expect(stage()).toBe("done");
});

test("adding a hand increases the denominator and checking twice records one event", () => {
  const { db, apply } = fixture();
  apply();
  db.run("INSERT INTO subtask_steps (subtask_id, ord, title, created_at) VALUES (1, 1, '下書き', ?)", [now]);
  db.run("UPDATE subtask_steps SET done_at = ? WHERE ord = 1", [now + 1]);
  db.run("UPDATE subtask_steps SET done_at = ? WHERE ord = 1", [now + 1]);
  db.run("INSERT INTO subtask_steps (subtask_id, ord, title, created_at, added_after_start) VALUES (1, 2, '見直し', ?, 1)", [now + 2]);
  expect(db.query("SELECT count(*) AS total, count(done_at) AS done FROM subtask_steps").get()).toEqual({ total: 2, done: 1 });
  expect(db.query("SELECT count(*) AS n FROM subtask_events WHERE kind = 'step_done'").get()).toEqual({ n: 1 });
});

test("heartbeat matches the assignee before the latest start and preserves write tokens", () => {
  const { db, apply } = fixture();
  apply();
  db.run(`INSERT INTO subtasks (id, item_id, title, people, start_at, updated_at, created_at, write_token)
    VALUES (2, 1, '新しい作業', '別担当', ?, ?, ?, 'second')`, [tokyo(now - 60_000), now, now]);
  db.run("UPDATE subtasks SET write_token = 'first' WHERE id = 1");
  db.run(`INSERT INTO work_presence (person_name, item_id, source, external_ref, started_at_ms, heartbeat_at_ms, created_at, updated_at)
    VALUES ('作業者', 1, 'main', 'heartbeat', ?, ?, ?, ?)`, [now, now + 50, now, now]);
  expect(db.query("SELECT last_signal_at, write_token FROM subtasks ORDER BY id").all()).toEqual([
    { last_signal_at: now + 50, write_token: "first" },
    { last_signal_at: Math.floor((now - 60_000) / 1000) * 1000, write_token: "second" },
  ]);
});
