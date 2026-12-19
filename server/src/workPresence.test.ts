// subtask 2056（2026-12-01）のテスト。自動作業中プレゼンス
// （work_presence、migration 0076）：
// - reportWorkPresence は external_ref 単位で upsert し、再報告が
//   ハートビートになる（行は増えず started_at_ms は保たれる）
// - listSummary の auto_working には、未終了・ハートビートが
//   保持上限（30分）以内・案件に紐づく行だけが載る
// - endWorkPresence で即時に消え、二重終了は ended: false
// - 本人（オーナー）の報告は保存されない
//
// subtask 2107／2122（2026-12-02、item 291、第2ゲーム最終仕様）
// の追加分：
// - TTL（15分）を超えた行は消えず stale=true（稼働未確認）で
//   返り、保持上限（30分）を超えた行だけが落ちる（項目4）
// - 経路は channel として別に返る（役割とは混ぜない、項目8）
// - subtask_id は、その案件の live なサブタスクを指す場合だけ
//   生きて返り、完了済み等を指す場合は null に倒れる（項目1・9）
// - subtask_id を省略した再報告は既存の紐付けを消さない
// - endWorkPresence は紐付けも外すため、同じ external_ref が
//   subtask_id なしで復活しても旧い紐付けでは結合しない
//   （subtask 2107 のレビュー修正、2026-12-02）
//
// subtask 2293（2026-12-05、item 139）の追加分：
// - source=external（自前のコンピューターで動く外部AI＝ChatGPT
//   dot 等）も報告でき、channel は external のまま返る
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
      person_name: "Google AI Studio",
      item_id: itemId,
      source: "browser",
      label: "差分をレビュー中",
    });
    expect(reported.ok).toBe(true);
    expect(reported.id).not.toBeNull();

    const s = await summary(ctx);
    expect(s.auto_working).toEqual([
      {
        name: "Google AI Studio",
        item_id: itemId,
        source: "browser",
        label: "差分をレビュー中",
        started_at: new Date(reported.started_at_ms!).toISOString(),
        channel: "browser",
        subtask_id: null,
        heartbeat_at: expect.any(String),
        stale: false,
      },
    ]);
  });

  test("source=external（ChatGPT）のプレゼンスが auto_working に載る", async () => {
    const { ctx } = await makeHarness();
    const itemId = await createPlainItem(ctx, "dot が見る案件");
    const reported = await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "dot:chatgpt",
      person_name: "ChatGPT",
      item_id: itemId,
      source: "external",
      label: "共同レビュー中",
    });
    expect(reported.ok).toBe(true);
    expect(reported.id).not.toBeNull();

    const s = await summary(ctx);
    expect(s.auto_working).toEqual([
      {
        name: "ChatGPT",
        item_id: itemId,
        source: "external",
        label: "共同レビュー中",
        started_at: new Date(reported.started_at_ms!).toISOString(),
        channel: "external",
        subtask_id: null,
        heartbeat_at: expect.any(String),
        stale: false,
      },
    ]);
  });

  test("同じ external_ref の再報告は upsert（行は1件、開始時刻は不変）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createPlainItem(ctx, "案件");
    const first = await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "spawn-42",
      person_name: "Muse サブエージェント 1",
      item_id: itemId,
      source: "subagent",
      label: null,
    });
    const second = await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "spawn-42",
      person_name: "Muse サブエージェント 1",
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
      person_name: "Muse",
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
      person_name: "Claude",
      item_id: itemId,
      source: "browser",
    });
    await Actions.endWorkPresence.handler(ctx, {
      external_ref: "browser-task-9",
    });
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "browser-task-9",
      person_name: "Claude",
      item_id: itemId,
      source: "browser",
    });
    const s = await summary(ctx);
    expect(s.auto_working.length).toBe(1);
    expect(s.auto_working[0]!.name).toBe("Claude");
  });

  test("TTL 超過の行は stale として残り、保持上限超過と案件なしは載らない", async () => {
    const { ctx, client } = await makeHarness();
    const itemId = await createPlainItem(ctx, "案件");
    const now = Date.now();
    const insertRow = async (
      name: string,
      ref: string,
      heartbeatMs: number,
    ) => {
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
    };
    // TTL（15分）は過ぎたが保持上限（30分）以内の行：消えずに
    // stale=true（稼働未確認）で返る（第2ゲーム最終仕様の項目4）。
    await insertRow("Gemini", "stale-1", now - 16 * 60_000);
    // 保持上限（30分）を超えた行は落ちる。
    await insertRow("Claude", "too-old-1", now - 31 * 60_000);
    // 案件に紐づかない行は載せない（第一段の仕様）。
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "no-item-1",
      person_name: "Gemini",
      item_id: null,
      source: "browser",
    });
    const s = await summary(ctx);
    expect(s.auto_working.length).toBe(1);
    expect(s.auto_working[0]!.name).toBe("Gemini");
    expect(s.auto_working[0]!.stale).toBe(true);
    expect(s.auto_working[0]!.heartbeat_at).toBe(
      new Date(now - 16 * 60_000).toISOString(),
    );
  });

  test("ハートビートが TTL 境界（15分）付近の行の扱い", async () => {
    const { ctx, client } = await makeHarness();
    const itemId = await createPlainItem(ctx, "案件");
    const now = Date.now();
    const ttlMs = 15 * 60_000;
    // 境界の内側（TTL-1秒）と外側（TTL+1秒）を直接差し込む。判定は
    // summary 時の Date.now() 基準のため、ちょうど15分00秒00の
    // 厳密な等号はライブの時刻では揺れるので1秒の余裕を取る。
    // 内側は stale=false、外側は落ちずに stale=true で返る
    // （stale の境界は `> WORK_PRESENCE_TTL_MS` で固定）。
    for (const [ref, name, heartbeatMs] of [
      ["inside-ttl", "Gemini", now - ttlMs + 1000],
      ["outside-ttl", "Claude", now - ttlMs - 1000],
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
    expect(s.auto_working.length).toBe(2);
    const byName = new Map(s.auto_working.map((e) => [e.name, e]));
    expect(byName.get("Gemini")!.stale).toBe(false);
    expect(byName.get("Claude")!.stale).toBe(true);
  });

  test("subtask_id の紐付け：live なサブタスクだけが生き、再報告で消えない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createPlainItem(ctx, "案件");
    // 窓担当の開始記録（live なサブタスク）を作る。
    const started = await Actions.startWork.handler(ctx, {
      item_id: itemId,
      people: "Muse ブラウザエージェント 1",
      title: "ブラウザでレビューを運ぶ",
      mode: "front",
    });
    expect(started.ok).toBe(true);
    const subId = started.subtask_id!;
    expect(subId).not.toBeNull();

    // 外部AIのプレゼンスを、そのサブタスクへの参加として報告。
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "browser-task-sub",
      person_name: "Google AI Studio",
      item_id: itemId,
      source: "browser",
      subtask_id: subId,
    });
    let s = await summary(ctx);
    expect(s.auto_working.length).toBe(1);
    expect(s.auto_working[0]!.subtask_id).toBe(subId);
    expect(s.auto_working[0]!.channel).toBe("browser");

    // subtask_id を省略した再報告（ハートビート）では消えない。
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "browser-task-sub",
      person_name: "Google AI Studio",
      item_id: itemId,
      source: "browser",
    });
    s = await summary(ctx);
    expect(s.auto_working[0]!.subtask_id).toBe(subId);
    const rows = await rawDb.select().from(schema.workPresence);
    expect(rows[0]!.subtaskId).toBe(subId);

    // 明示的に null を渡すと紐付けが外れる。
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "browser-task-sub",
      person_name: "Google AI Studio",
      item_id: itemId,
      source: "browser",
      subtask_id: null,
    });
    s = await summary(ctx);
    expect(s.auto_working[0]!.subtask_id).toBeNull();
  });

  test("subtask_id が完了済みサブタスクを指す行は未紐付けに倒れる", async () => {
    const { ctx } = await makeHarness();
    const itemId = await createPlainItem(ctx, "案件");
    const started = await Actions.startWork.handler(ctx, {
      item_id: itemId,
      people: "Muse ブラウザエージェント 1",
      title: "すぐ終わる作業",
      mode: "front",
    });
    const subId = started.subtask_id!;
    // サブタスクを完了させてから、その id を指すプレゼンスを報告。
    // end_at は開始時刻より後であればよく、埋まったこと自体が
    // 完了の宣言になる（未来日時でも即時完了する仕様）。
    await Actions.updateSubtask.handler(ctx, {
      id: subId,
      end_at: new Date(Date.now() + 60_000).toISOString().slice(0, 19),
    });
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "browser-task-done-sub",
      person_name: "Google AI Studio",
      item_id: itemId,
      source: "browser",
      subtask_id: subId,
    });
    const s = await summary(ctx);
    expect(s.auto_working.length).toBe(1);
    expect(s.auto_working[0]!.subtask_id).toBeNull();
  });

  test("終了で subtask_id の紐付けが消え、同じ external_ref の復活で誤結合しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createPlainItem(ctx, "案件");
    const started = await Actions.startWork.handler(ctx, {
      item_id: itemId,
      people: "Muse ブラウザエージェント 1",
      title: "長く続く作業",
      mode: "front",
    });
    const subId = started.subtask_id!;
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "browser-task-revive",
      person_name: "Google AI Studio",
      item_id: itemId,
      source: "browser",
      subtask_id: subId,
    });
    expect((await summary(ctx)).auto_working[0]!.subtask_id).toBe(subId);

    // 終了すると、行の紐付け自体が消える。
    await Actions.endWorkPresence.handler(ctx, {
      external_ref: "browser-task-revive",
    });
    const rows = await rawDb.select().from(schema.workPresence);
    expect(rows[0]!.subtaskId).toBeNull();

    // 同じ external_ref が subtask_id なしで復活しても、対象の
    // サブタスクがまだ live でも、旧い紐付けでは参加として
    // 結合しない（未紐付けの所在としてだけ返る）。
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "browser-task-revive",
      person_name: "Google AI Studio",
      item_id: itemId,
      source: "browser",
    });
    const s = await summary(ctx);
    expect(s.auto_working.length).toBe(1);
    expect(s.auto_working[0]!.subtask_id).toBeNull();
  });

  test("本人の報告は保存されず、別名は正規名に寄る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createPlainItem(ctx, "案件");
    const mine = await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "owner-1",
      person_name: "オーナー",
      item_id: itemId,
      source: "main",
    });
    expect(mine.id).toBeNull();
    expect((await rawDb.select().from(schema.workPresence)).length).toBe(0);

    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "alias-1",
      person_name: "Codex",
      item_id: itemId,
      source: "browser",
    });
    const s = await summary(ctx);
    expect(s.auto_working.length).toBe(1);
    expect(s.auto_working[0]!.name).toBe("ChatGPT");
  });

  // subtask 2297（2026-12-05、item 139、sub 2296 Google AI Studio
  // レビュー P3 の境界テスト補強）：
  // - dot は external_ref = "dot:chatgpt" の1本で案件を跨ぐ設計
  //   なので、同じキーで item_id を切り替えると upsert で
  //   差し替わる（行は1件のまま、開始時刻は初回報告のまま）
  // - endWorkPresence で dot の行も消灯する
  test("source=external（dot:chatgpt）で item_id を切り替えると upsert で差し替わる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemA = await createPlainItem(ctx, "dot が見る案件A");
    const itemB = await createPlainItem(ctx, "dot が見る案件B");
    const first = await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "dot:chatgpt",
      person_name: "ChatGPT",
      item_id: itemA,
      source: "external",
      label: "案件Aをレビュー中",
    });
    expect(first.ok).toBe(true);
    const second = await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "dot:chatgpt",
      person_name: "ChatGPT",
      item_id: itemB,
      source: "external",
      label: "案件Bをレビュー中",
    });
    // 同じキーなので行は1件、id と開始時刻は初回報告のまま。
    expect(second.id).toBe(first.id);
    expect(second.started_at_ms).toBe(first.started_at_ms);
    const rows = await rawDb.select().from(schema.workPresence);
    expect(rows.length).toBe(1);
    expect(rows[0]!.itemId).toBe(itemB);
    expect(rows[0]!.label).toBe("案件Bをレビュー中");

    const s = await summary(ctx);
    expect(s.auto_working).toEqual([
      {
        name: "ChatGPT",
        item_id: itemB,
        source: "external",
        label: "案件Bをレビュー中",
        started_at: new Date(first.started_at_ms!).toISOString(),
        channel: "external",
        subtask_id: null,
        heartbeat_at: expect.any(String),
        stale: false,
      },
    ]);
  });

  test("source=external（dot:chatgpt）の行も endWorkPresence で消える", async () => {
    const { ctx } = await makeHarness();
    const itemId = await createPlainItem(ctx, "dot が見る案件");
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "dot:chatgpt",
      person_name: "ChatGPT",
      item_id: itemId,
      source: "external",
      label: "共同レビュー中",
    });
    expect((await summary(ctx)).auto_working.length).toBe(1);

    const ended = await Actions.endWorkPresence.handler(ctx, {
      external_ref: "dot:chatgpt",
    });
    expect(ended).toEqual({ ok: true, ended: true });
    expect((await summary(ctx)).auto_working.length).toBe(0);

    // 消灯後に同じキーで再報告すると復活する（案件を跨いでも
    // 同じキーで upsert される）。
    const itemId2 = await createPlainItem(ctx, "dot が見る別案件");
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "dot:chatgpt",
      person_name: "ChatGPT",
      item_id: itemId2,
      source: "external",
      label: "別案件をレビュー中",
    });
    const s = await summary(ctx);
    expect(s.auto_working.length).toBe(1);
    expect(s.auto_working[0]!.item_id).toBe(itemId2);
    expect(s.auto_working[0]!.channel).toBe("external");
  });

  // subtask 2294（2026-12-05、item 139、Claude Codeのプレゼンス
  // 経路。書き手は claude-code-thread-watch）：
  // - source=external（claude-code:claude-code）の Claude Code も報告
  //   でき、channel は external のまま返る。名前は別名に寄らず
  //   「Claude Code」のまま（Claude／Codexとは別人）
  // - 同じキーで item_id を切り替えると upsert で差し替わる
  // - endWorkPresence で消灯する
  test("source=external（claude-code:claude-code）のプレゼンスが auto_working に載る", async () => {
    const { ctx } = await makeHarness();
    const itemId = await createPlainItem(ctx, "Claude Codeが見る案件");
    const reported = await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "claude-code:claude-code",
      person_name: "Claude Code",
      item_id: itemId,
      source: "external",
      label: "P14 の確認中",
    });
    expect(reported.ok).toBe(true);
    expect(reported.id).not.toBeNull();

    const s = await summary(ctx);
    expect(s.auto_working).toEqual([
      {
        name: "Claude Code",
        item_id: itemId,
        source: "external",
        label: "P14 の確認中",
        started_at: new Date(reported.started_at_ms!).toISOString(),
        channel: "external",
        subtask_id: null,
        heartbeat_at: expect.any(String),
        stale: false,
      },
    ]);
  });

  test("source=external（claude-code:claude-code）で item_id を切り替えると upsert で差し替わる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemA = await createPlainItem(ctx, "Claude Codeが見る案件A");
    const itemB = await createPlainItem(ctx, "Claude Codeが見る案件B");
    const first = await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "claude-code:claude-code",
      person_name: "Claude Code",
      item_id: itemA,
      source: "external",
      label: "案件Aを確認中",
    });
    expect(first.ok).toBe(true);
    const second = await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "claude-code:claude-code",
      person_name: "Claude Code",
      item_id: itemB,
      source: "external",
      label: "案件Bを確認中",
    });
    // 同じキーなので行は1件、id と開始時刻は初回報告のまま。
    expect(second.id).toBe(first.id);
    expect(second.started_at_ms).toBe(first.started_at_ms);
    const rows = await rawDb.select().from(schema.workPresence);
    expect(rows.length).toBe(1);
    expect(rows[0]!.itemId).toBe(itemB);
    expect(rows[0]!.label).toBe("案件Bを確認中");

    const s = await summary(ctx);
    expect(s.auto_working).toEqual([
      {
        name: "Claude Code",
        item_id: itemB,
        source: "external",
        label: "案件Bを確認中",
        started_at: new Date(first.started_at_ms!).toISOString(),
        channel: "external",
        subtask_id: null,
        heartbeat_at: expect.any(String),
        stale: false,
      },
    ]);
  });

  test("source=external（claude-code:claude-code）の行も endWorkPresence で消える", async () => {
    const { ctx } = await makeHarness();
    const itemId = await createPlainItem(ctx, "Claude Codeが見る案件");
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "claude-code:claude-code",
      person_name: "Claude Code",
      item_id: itemId,
      source: "external",
      label: "P14 の確認中",
    });
    expect((await summary(ctx)).auto_working.length).toBe(1);

    const ended = await Actions.endWorkPresence.handler(ctx, {
      external_ref: "claude-code:claude-code",
    });
    expect(ended).toEqual({ ok: true, ended: true });
    expect((await summary(ctx)).auto_working.length).toBe(0);
  });

  // subtask 2301（2026-12-05、item 139、sub 2299 Google AI Studio
  // レビュー P2-2 の指摘対応）：
  // - subtask_id 付き報告 → subtask_id: null の明示で紐付けが外れる
  //   （省略した再報告は既存の紐付けを残すサーバー仕様との対照。
  //   claude-code-thread-watch／dot-board-watch の (b) ハートビートが
  //   紐付け解除に依存しているため、サーバー挙動をここで保証する）
  test("subtask_id: null の明示で紐付けが外れる（省略では残る）", async () => {
    const { ctx } = await makeHarness();
    const itemId = await createPlainItem(ctx, "Claude Codeが見る案件");
    const started = await Actions.startWork.handler(ctx, {
      item_id: itemId,
      people: "Claude Code",
      title: "P14 の確認",
      mode: "front",
    });
    const subId = started.subtask_id!;
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "claude-code:claude-code",
      person_name: "Claude Code",
      item_id: itemId,
      source: "external",
      label: "P14 の確認中",
      subtask_id: subId,
    });
    expect((await summary(ctx)).auto_working[0]!.subtask_id).toBe(subId);

    // 省略した再報告では紐付けが残る（既存の仕様）。
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "claude-code:claude-code",
      person_name: "Claude Code",
      item_id: itemId,
      source: "external",
      label: "P14 の確認中",
    });
    expect((await summary(ctx)).auto_working[0]!.subtask_id).toBe(subId);

    // 明示的に null を渡すと紐付けが外れる。
    await Actions.reportWorkPresence.handler(ctx, {
      external_ref: "claude-code:claude-code",
      person_name: "Claude Code",
      item_id: itemId,
      source: "external",
      label: "P14 の確認中",
      subtask_id: null,
    });
    const s = await summary(ctx);
    expect(s.auto_working.length).toBe(1);
    expect(s.auto_working[0]!.subtask_id).toBeNull();
  });
});
