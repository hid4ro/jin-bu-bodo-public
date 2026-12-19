// 常設ミッション型の案件の回帰テスト（item 139 subtask 966、
// 2026-11-22、Codexの相談2の設計、migration 0053）。
//
// 固定する条件：
// - 常設案件は、未完了サブタスクが0件になっても自動掃除の対象に
//   ならない（掃除候補の表示も出ないし、最後のサブタスク完了で
//   順位も待避されない）。代わりに「見直し待ち」になる。
// - 見直し時刻：次回見直し時刻は「最後の見直し時刻＋間隔」で導出
//   され、間隔は 6〜24 時間に丸められる。見直し履歴が無く常設に
//   指定されたばかりの案件は、次回見直し時刻が現在時刻になる。
// - 見直し時刻が来た常設案件（未完了サブタスクなし）は
//   review_due=true になる。未完了サブタスクがある間は false。
// - 残数が 0 になったら自動で完了する（順位も外れて後ろが詰まる）。
//   残数 0 で生まれた常設案件もその場で完了する。開始済みサブタ
//   スクがある間は完了せず、そのサブタスクが終わった時点で完了
//   する。
// - 残数が急に増えた場合は次回見直し時刻が現在時刻へ倒れる（間隔
//   を無視して早めに見直す）。減った場合は動かない。
// - 常設に指定した時点で待避が残っている案件は復帰する。常設を
//   外すと掃除の再判定が走る。
// - 通常案件の自動掃除は従来どおり（対比）。
import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { eq } from "drizzle-orm";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as schema from "./schema";
import { Actions } from "./actions";
import type { Ctx } from "@hatch/space-sdk";

// サーバーの現在時刻（review_due の判定は toItem がサーバー時刻で
// 行うため、見直し時刻の過去／未来はこの実時刻に対して決める）。
// テスト実行時は 2026-11-22 11時台 JST を想定する。
const PAST_REVIEW = "2026-11-01T09:00:00";
const FUTURE_REVIEW = "2027-01-01T09:00:00";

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
    invocationId: "permanent-mission-test",
    spaceDir: "/tmp",
    blobs: undefined,
    invalidateQueries: () => {},
    agent: { spawnTask: async () => {} },
    executePrivileged: async () => {
      throw new Error("privileged unavailable in tests");
    },
  } as unknown as Ctx;
  return { ctx, rawDb };
}

type Db = ReturnType<typeof drizzle<typeof schema>>;

// JST の壁時計文字列（toItem / トリガーの now と同じ解釈）。
function fmtJst(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  })
    .format(d)
    .replace(", ", "T");
}

async function summaryItem(ctx: Ctx, id: number) {
  // review_due は実時刻に対して判定されるため、now_local には
  // 固定値ではなく実時刻を渡す（既存テストの NOW_LOCAL は使わない）。
  const now = new Date();
  const today = fmtJst(now).slice(0, 10);
  const summary = await Actions.listSummary.handler(ctx, {
    now_local: fmtJst(now),
    now_ms: now.getTime(),
    today_start_local: `${today}T00:00:00`,
    today_end_local: `${today}T23:59:59`,
    report_seen_ms: 0,
  });
  return summary.items.find((i) => i.id === id)!;
}

async function insertItem(
  db: Db,
  title: string,
  opts: {
    rank?: number | null;
    status?: string | null;
  } = {},
) {
  const [row] = await db
    .insert(schema.items)
    .values({
      category: "テスト",
      title,
      status: (opts.status ?? null) as never,
      rank: opts.rank ?? null,
    })
    .returning({ id: schema.items.id });
  return row!.id;
}

async function holdRows(db: Db, itemId: number) {
  return await db
    .select()
    .from(schema.queueCleanupHolds)
    .where(eq(schema.queueCleanupHolds.itemId, itemId));
}

async function rankOf(db: Db, itemId: number) {
  const [row] = await db
    .select({ rank: schema.items.rank })
    .from(schema.items)
    .where(eq(schema.items.id, itemId));
  return row!.rank;
}

async function statusOf(db: Db, itemId: number) {
  const [row] = await db
    .select({ status: schema.items.status })
    .from(schema.items)
    .where(eq(schema.items.id, itemId));
  return row!.status;
}

async function flagPermanent(
  ctx: Ctx,
  id: number,
  extra: Record<string, unknown> = {},
) {
  await Actions.updateItem.handler(ctx, {
    id,
    is_permanent_mission: true,
    ...extra,
  });
}

describe("常設ミッション：自動掃除からの除外", () => {
  test("未完了サブタスク0件の常設案件は掃除候補にならない（通常案件はなる）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const normal = await insertItem(rawDb, "通常の案件", { rank: 1 });
    const perm = await insertItem(rawDb, "常設の案件", { rank: 2 });
    await flagPermanent(ctx, perm);
    const normalItem = await summaryItem(ctx, normal);
    const permItem = await summaryItem(ctx, perm);
    expect(normalItem.queue_cleanup_candidate).toEqual({
      reason: "no_open_subtasks",
    });
    expect(permItem.queue_cleanup_candidate).toBeNull();
    expect(permItem.permanent_mission).not.toBeNull();
  });

  test("最後のサブタスクが完了しても常設案件は掃除されず順位が残る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await insertItem(rawDb, "前の案件", { rank: 1 });
    const b = await insertItem(rawDb, "常設の案件", { rank: 2 });
    const c = await insertItem(rawDb, "後ろの案件", { rank: 3 });
    await flagPermanent(ctx, b, { mission_remaining_count: 5 });
    const { id: sub } = await Actions.createSubtask.handler(ctx, {
      item_id: b,
      title: "唯一の作業",
      people: "Muse サブエージェント 1",
    });
    await Actions.updateSubtask.handler(ctx, { id: sub, done: true });
    expect(await rankOf(rawDb, b)).toBe(2);
    expect(await holdRows(rawDb, b)).toHaveLength(0);
    expect(await rankOf(rawDb, a)).toBe(1);
    expect(await rankOf(rawDb, c)).toBe(3);
  });

  test("通常案件は従来どおり最後のサブタスク完了で掃除される（対比）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await insertItem(rawDb, "前の案件", { rank: 1 });
    const b = await insertItem(rawDb, "掃除される案件", { rank: 2 });
    const c = await insertItem(rawDb, "後ろの案件", { rank: 3 });
    const { id: sub } = await Actions.createSubtask.handler(ctx, {
      item_id: b,
      title: "唯一の作業",
      people: "Muse サブエージェント 1",
    });
    await Actions.updateSubtask.handler(ctx, { id: sub, done: true });
    expect(await rankOf(rawDb, b)).toBeNull();
    expect(await holdRows(rawDb, b)).toHaveLength(1);
    expect(await rankOf(rawDb, c)).toBe(2);
    expect(await rankOf(rawDb, a)).toBe(1);
  });
});

describe("常設ミッション：見直し時刻", () => {
  test("見直し履歴なしで常設に指定すると次回見直し時刻が現在時刻になる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "常設の案件", { rank: 1 });
    const before = new Date();
    await flagPermanent(ctx, id);
    const after = new Date();
    const item = await summaryItem(ctx, id);
    const next = item.permanent_mission!.next_review_at;
    expect(next).not.toBeNull();
    // JST の壁時計として前後のはさみうち（文字列比較で十分）。
    const fmt = fmtJst;
    expect(next! >= fmt(before)).toBe(true);
    expect(next! <= fmt(after)).toBe(true);
    // 未完了サブタスクが無く時刻が来ているので見直し対象になる。
    expect(item.permanent_mission!.review_due).toBe(true);
  });

  test("最後の見直し時刻＋間隔で次回見直し時刻が導出される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "常設の案件", { rank: 1 });
    await flagPermanent(ctx, id, {
      mission_last_review_at: "2026-11-21T10:00:00",
      mission_review_interval_hours: 6,
    });
    const item = await summaryItem(ctx, id);
    expect(item.permanent_mission!.last_review_at).toBe("2026-11-21T10:00:00");
    expect(item.permanent_mission!.review_interval_hours).toBe(6);
    expect(item.permanent_mission!.next_review_at).toBe("2026-11-21T16:00:00");
  });

  test("間隔は 6〜24 時間に丸められる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "常設の案件", { rank: 1 });
    await flagPermanent(ctx, id, { mission_review_interval_hours: 3 });
    expect(
      (await summaryItem(ctx, id)).permanent_mission!.review_interval_hours,
    ).toBe(6);
    await Actions.updateItem.handler(ctx, {
      id,
      mission_review_interval_hours: 30,
    });
    expect(
      (await summaryItem(ctx, id)).permanent_mission!.review_interval_hours,
    ).toBe(24);
  });

  test("見直し時刻が未来なら review_due は false、過去なら true", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "常設の案件", { rank: 1 });
    await flagPermanent(ctx, id, {
      mission_next_review_at: FUTURE_REVIEW,
    });
    expect(
      (await summaryItem(ctx, id)).permanent_mission!.review_due,
    ).toBe(false);
    await Actions.updateItem.handler(ctx, {
      id,
      mission_next_review_at: PAST_REVIEW,
    });
    expect(
      (await summaryItem(ctx, id)).permanent_mission!.review_due,
    ).toBe(true);
  });

  test("明示の次回見直し時刻は導出より優先される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "常設の案件", { rank: 1 });
    await flagPermanent(ctx, id, {
      mission_last_review_at: "2026-11-21T10:00:00",
      mission_review_interval_hours: 6,
      mission_next_review_at: "2026-12-01T09:00:00",
    });
    expect((await summaryItem(ctx, id)).permanent_mission!.next_review_at).toBe(
      "2026-12-01T09:00:00",
    );
  });

  test("未完了サブタスクがある間は見直し時刻が来ていても review_due は false", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "常設の案件", { rank: 1 });
    await flagPermanent(ctx, id, {
      mission_next_review_at: PAST_REVIEW,
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "残っている作業",
      people: "Muse サブエージェント 1",
    });
    expect(
      (await summaryItem(ctx, id)).permanent_mission!.review_due,
    ).toBe(false);
  });

  test("見直しを記録すると次回見直し時刻が間隔分だけ進む", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "常設の案件", { rank: 1 });
    await flagPermanent(ctx, id, { mission_review_interval_hours: 6 });
    await Actions.updateItem.handler(ctx, {
      id,
      mission_last_review_at: "2026-11-22T09:00:00",
    });
    const item = await summaryItem(ctx, id);
    expect(item.permanent_mission!.next_review_at).toBe("2026-11-22T15:00:00");
  });
});

describe("常設ミッション：残数 0 での自動完了", () => {
  test("残数を 0 にすると自動で完了し、順位が外れて後ろが詰まる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await insertItem(rawDb, "前の案件", { rank: 1 });
    const b = await insertItem(rawDb, "常設の案件", { rank: 2 });
    const c = await insertItem(rawDb, "後ろの案件", { rank: 3 });
    await flagPermanent(ctx, b, { mission_remaining_count: 5 });
    await Actions.updateItem.handler(ctx, {
      id: b,
      mission_remaining_count: 0,
    });
    expect(await statusOf(rawDb, b)).toBe("完了");
    expect(await rankOf(rawDb, b)).toBeNull();
    expect(await rankOf(rawDb, a)).toBe(1);
    expect(await rankOf(rawDb, c)).toBe(2);
    expect(await holdRows(rawDb, b)).toHaveLength(0);
  });

  test("残数 0 で生まれた常設案件はその場で完了する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "残数ゼロの常設",
      status: null,
      is_permanent_mission: true,
      mission_remaining_count: 0,
    });
    expect(await statusOf(rawDb, id)).toBe("完了");
    expect(await rankOf(rawDb, id)).toBeNull();
  });

  test("開始済みサブタスクがある間は完了せず、それが終わった時点で完了する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const b = await insertItem(rawDb, "常設の案件", { rank: 1 });
    await flagPermanent(ctx, b, { mission_remaining_count: 5 });
    const { id: sub } = await Actions.createSubtask.handler(ctx, {
      item_id: b,
      title: "作業中の一手",
      people: "Muse サブエージェント 1",
    });
    await Actions.updateSubtask.handler(ctx, {
      id: sub,
      start_at: "2026-11-21T10:00:00",
    });
    await Actions.updateItem.handler(ctx, {
      id: b,
      mission_remaining_count: 0,
    });
    expect(await statusOf(rawDb, b)).toBeNull();
    expect(await rankOf(rawDb, b)).toBe(1);
    await Actions.updateSubtask.handler(ctx, { id: sub, done: true });
    expect(await statusOf(rawDb, b)).toBe("完了");
    expect(await rankOf(rawDb, b)).toBeNull();
  });

  test("通常案件の残数フィールドは完了を起こさない（常設フラグが条件）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const b = await insertItem(rawDb, "通常の案件", { rank: 1 });
    await Actions.updateItem.handler(ctx, {
      id: b,
      mission_remaining_count: 0,
    });
    expect(await statusOf(rawDb, b)).toBeNull();
  });
});

describe("常設ミッション：残数の増減と見直し", () => {
  test("残数が急に増えると次回見直し時刻が現在時刻へ倒れる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "常設の案件", { rank: 1 });
    await flagPermanent(ctx, id, {
      mission_last_review_at: "2026-11-21T10:00:00",
      mission_review_interval_hours: 6,
      mission_remaining_count: 5,
    });
    expect((await summaryItem(ctx, id)).permanent_mission!.next_review_at).toBe(
      "2026-11-21T16:00:00",
    );
    const before = new Date();
    await Actions.updateItem.handler(ctx, {
      id,
      mission_remaining_count: 8,
    });
    const after = new Date();
    const next = (await summaryItem(ctx, id)).permanent_mission!.next_review_at;
    expect(next).not.toBe("2026-11-21T16:00:00");
    const fmt = fmtJst;
    expect(next! >= fmt(before)).toBe(true);
    expect(next! <= fmt(after)).toBe(true);
  });

  test("残数が減った場合は次回見直し時刻は動かない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "常設の案件", { rank: 1 });
    await flagPermanent(ctx, id, {
      mission_last_review_at: "2026-11-21T10:00:00",
      mission_review_interval_hours: 6,
      mission_remaining_count: 8,
    });
    await Actions.updateItem.handler(ctx, {
      id,
      mission_remaining_count: 5,
    });
    expect((await summaryItem(ctx, id)).permanent_mission!.next_review_at).toBe(
      "2026-11-21T16:00:00",
    );
  });
});

describe("常設ミッション：指定・解除の切り替え", () => {
  test("常設に指定すると待避中の案件がキューへ復帰する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await insertItem(rawDb, "前の案件", { rank: 1 });
    const b = await insertItem(rawDb, "掃除されていた案件", { rank: 2 });
    const c = await insertItem(rawDb, "後ろの案件", { rank: 3 });
    const { id: sub } = await Actions.createSubtask.handler(ctx, {
      item_id: b,
      title: "唯一の作業",
      people: "Muse サブエージェント 1",
    });
    await Actions.updateSubtask.handler(ctx, { id: sub, done: true });
    expect(await rankOf(rawDb, b)).toBeNull();
    expect(await holdRows(rawDb, b)).toHaveLength(1);
    await flagPermanent(ctx, b, { mission_remaining_count: 5 });
    expect(await rankOf(rawDb, b)).toBe(2);
    expect(await rankOf(rawDb, c)).toBe(3);
    expect(await rankOf(rawDb, a)).toBe(1);
    expect(await holdRows(rawDb, b)).toHaveLength(0);
  });

  test("常設を外すと掃除の再判定が走り、未完了サブタスクなしなら待避される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await insertItem(rawDb, "前の案件", { rank: 1 });
    const b = await insertItem(rawDb, "常設の案件", { rank: 2 });
    const c = await insertItem(rawDb, "後ろの案件", { rank: 3 });
    await flagPermanent(ctx, b, { mission_remaining_count: 5 });
    await Actions.updateItem.handler(ctx, {
      id: b,
      is_permanent_mission: false,
    });
    expect(await rankOf(rawDb, b)).toBeNull();
    expect(await holdRows(rawDb, b)).toHaveLength(1);
    expect(await rankOf(rawDb, c)).toBe(2);
    expect(await rankOf(rawDb, a)).toBe(1);
    const item = await summaryItem(ctx, b);
    expect(item.permanent_mission).toBeNull();
    // キューから外れたため候補ではなく待避の表示になる。
    expect(item.queue_cleanup_candidate).toBeNull();
    expect(item.queue_cleanup_hold).toEqual({
      reason: "no_open_subtasks",
      held_rank: 2,
      restore_pending: false,
    });
  });
});
