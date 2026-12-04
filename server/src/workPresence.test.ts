// subtask 2056（2026-12-01）のテスト。自動作業中プレゼンス
// （work_presence、migration 0076）：
// - reportWorkPresence は external_ref 単位で upsert し、再報告が
//   ハートビートになる（行は増えず started_at_ms は保たれる）
// - listSummary の auto_working には、未終了・ハートビートが
//   TTL（15分）以内・案件に紐づく行だけが載る
// - endWorkPresence で即時に消え、二重終了は ended: false
// - 本人（ひろむ）の報告は保存されない
//
// subtask 2293（2026-12-05、item 139）の追加分：
// - source=external（自前のコンピューターで動く外部AI＝ぴーたん
//   dot 等）も報告でき、auto_working に載る
import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as schema from "./schema";
import { Actions } from "./actions";
import type { Ctx } from "@hatch/space-sdk";

async function makeHarness() {
  const client = createClient({ url: ":memory:" });
  const dir = join(import.meta.dir, "../../drizzle");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const f of files) {
    await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
  }
  const rawDb = drizzle(client, { schema });
  const ctx = {
    db: () => rawDb,
    slug: "jin-bu-bodo",
    invocationId: "work-presence-test",
    spaceDir: "/tmp",
    blobs: undefined,
    invalidateQueries: () => {},
    agent: { spawnTask: async () => {} },
    executePrivileged: async () => {
      throw new Error("privileged unavailable in tests");
    },
  } as unknown as Ctx;
  return { ctx, rawDb, client };
}

async function summary(ctx: Ctx) {
  return Actions.listSummary.handler(ctx, {
    now_local: "2026-12-01T12:00:00",
    now_ms: Date.now(),
    today_start_local: "2026-12-01T00:00:00",
    today_end_local: "2026-12-01T23:59:59",
    report_seen_ms: 0,
  });
}

async function createPlainItem(ctx: Ctx, title: string) {
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title,
    status: null,
  });
  return id;
}

describe("自動作業中プレゼンス", () => {
  test("報告したプレゼンスが auto_working に載る", async () => {
    const { ctx } = await makeHarness();
    const itemId = await createPlainItem(ctx, "レビュー対象の案件");
    const reported = await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "browser-task-1",
      person_name: "あいすたん",
      item_id: itemId,
      source: "browser",
      label: "差分をレビュー中",
    });
    expect(reported.ok).toBe(true);
    expect(reported.id).not.toBeNull();

    const s = await summary(ctx);
    expect(s.auto_working).toEqual([
      {
        name: "あいすたん",
        item_id: itemId,
        source: "browser",
        label: "差分をレビュー中",
        started_at: new Date(reported.started_at_ms!).toISOString(),
      },
    ]);
  });

  test("source=external（ぴーたんdot）のプレゼンスが auto_working に載る", async () => {
    const { ctx } = await makeHarness();
    const itemId = await createPlainItem(ctx, "dot が見る案件");
    const reported = await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "dot:piitan",
      person_name: "ぴーたん",
      item_id: itemId,
      source: "external",
      label: "共同レビュー中",
    });
    expect(reported.ok).toBe(true);
    expect(reported.id).not.toBeNull();

    const s = await summary(ctx);
    expect(s.auto_working).toEqual([
      {
        name: "ぴーたん",
        item_id: itemId,
        source: "external",
        label: "共同レビュー中",
        started_at: new Date(reported.started_at_ms!).toISOString(),
      },
    ]);
  });

  test("同じ external_ref の再報告は upsert（行は1件、開始時刻は不変）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createPlainItem(ctx, "案件");
    const first = await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "spawn-42",
      person_name: "はなちゃん",
      item_id: itemId,
      source: "subagent",
      label: null,
    });
    const second = await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "spawn-42",
      person_name: "はなちゃん",
      item_id: itemId,
      source: "subagent",
      label: "実装中",
    });
    expect(second.id).toBe(first.id);
    expect(second.started_at_ms).toBe(first.started_at_ms);

    const rows = await rawDb.select().from(schema.workPresence);
    expect(rows.length).toBe(1);
    expect(rows[0]!.label).toBe("実装中");

    const s = await summary(ctx);
    expect(s.auto_working.length).toBe(1);
    expect(s.auto_working[0]!.label).toBe("実装中");
  });

  test("endWorkPresence で消え、二重終了は ended: false", async () => {
    const { ctx } = await makeHarness();
    const itemId = await createPlainItem(ctx, "案件");
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "main-work-1",
      person_name: "みゅーちゃん",
      item_id: itemId,
      source: "main",
    });
    expect((await summary(ctx)).auto_working.length).toBe(1);

    const ended = await Actions.endWorkPresence.handler(ctx, {
      external_ref: "main-work-1",
    });
    expect(ended).toEqual({ ok: true, ended: true });
    expect((await summary(ctx)).auto_working.length).toBe(0);

    const again = await Actions.endWorkPresence.handler(ctx, {
      external_ref: "main-work-1",
    });
    expect(again).toEqual({ ok: true, ended: false });
  });

  test("終了後に同じ external_ref で再報告すると復活する", async () => {
    const { ctx } = await makeHarness();
    const itemId = await createPlainItem(ctx, "案件");
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "browser-task-9",
      person_name: "くろにゃん",
      item_id: itemId,
      source: "browser",
    });
    await Actions.endWorkPresence.handler(ctx, {
      external_ref: "browser-task-9",
    });
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "browser-task-9",
      person_name: "くろにゃん",
      item_id: itemId,
      source: "browser",
    });
    const s = await summary(ctx);
    expect(s.auto_working.length).toBe(1);
    expect(s.auto_working[0]!.name).toBe("くろにゃん");
  });

  test("ハートビートが TTL を過ぎた行と、案件なしの行は載らない", async () => {
    const { ctx, client } = await makeHarness();
    const itemId = await createPlainItem(ctx, "案件");
    const now = Date.now();
    // TTL（15分）超過の行を直接差し込む。
    await client.execute({
      sql: "INSERT INTO work_presence (person_name, item_id, source, external_ref, label, started_at_ms, heartbeat_at_ms, ended_at_ms, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      args: [
        "ふーたん",
        itemId,
        "browser",
        "stale-1",
        null,
        now - 60 * 60_000,
        now - 16 * 60_000,
        null,
        now,
        now,
      ],
    });
    // 案件に紐づかない行は載せない（第一段の仕様）。
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "no-item-1",
      person_name: "ふーたん",
      item_id: null,
      source: "browser",
    });
    const s = await summary(ctx);
    expect(s.auto_working).toEqual([]);
  });

  test("ハートビートが TTL 境界（15分）付近の行の扱い", async () => {
    const { ctx, client } = await makeHarness();
    const itemId = await createPlainItem(ctx, "案件");
    const now = Date.now();
    const ttlMs = 15 * 60_000;
    // 境界の内側（TTL-1秒）と外側（TTL+1秒）を直接差し込む。判定は
    // summary 時の Date.now() 基準のため、ちょうど15分00秒00の
    // 厳密な等号はライブの時刻では揺れるので1秒の余裕を取る（等号
    // を含むことは `<= WORK_PRESENCE_TTL_MS` の演算子で固定）。
    for (const [ref, name, heartbeatMs] of [
      ["inside-ttl", "ふーたん", now - ttlMs + 1000],
      ["outside-ttl", "くろにゃん", now - ttlMs - 1000],
    ] as const) {
      await client.execute({
        sql: "INSERT INTO work_presence (person_name, item_id, source, external_ref, label, started_at_ms, heartbeat_at_ms, ended_at_ms, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        args: [
          name,
          itemId,
          "browser",
          ref,
          null,
          heartbeatMs,
          heartbeatMs,
          null,
          now,
          now,
        ],
      });
    }
    const s = await summary(ctx);
    expect(s.auto_working.length).toBe(1);
    expect(s.auto_working[0]!.name).toBe("ふーたん");
  });

  test("本人の報告は保存されず、別名は正規名に寄る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createPlainItem(ctx, "案件");
    const mine = await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "hiromu-1",
      person_name: "ひろむ",
      item_id: itemId,
      source: "main",
    });
    expect(mine.id).toBeNull();
    expect((await rawDb.select().from(schema.workPresence)).length).toBe(0);

    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "alias-1",
      person_name: "ぴーたん（Codex先生）",
      item_id: itemId,
      source: "browser",
    });
    const s = await summary(ctx);
    expect(s.auto_working.length).toBe(1);
    expect(s.auto_working[0]!.name).toBe("ぴーたん");
  });
});
