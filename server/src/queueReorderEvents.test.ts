// 手動の並べ替えの学習・第1段階（item 139 subtask 963、2026-11-22、
// Codexの相談4の設計）。第1段階は「記録のみ」。
//
// 固定する条件：
// - 手動の並べ替え（moveItemRank／reorderItems／reorderQueueBlock）
//   で順位が変わった保存だけが、動かした案件について1イベントを
//   記録する。順位が変わらなかった保存・境界で動けなかった移動・
//   moved_item_id の申告が無い保存では記録しない。
// - 追い越した案件は、動かした案件の1イベントに含まれる比較
//   （overtaken_item_ids）として記録する。追い越されたことで順位が
//   ずれただけの案件にはイベントを作らない（1操作＝1イベント）。
// - 自動の順位変更（完了時の詰め直し等）では記録しない。
// - 属性は移動時点の構造化された値：カテゴリ・優先度・期限・開始
//   予定と、work_availability と同じ分類で数えたサブタスク件数。
//   ブロック／未来の理由別件数も理由別に保存する。依頼元はボードに
//   構造化フィールドが無いため常に NULL（「不明・未収集」の意味）。
// - 方向（move_up／move_down）と先頭／末尾の判定は、保存前後の
//   並びの中での位置（インデックス）で行う。順位番号は表示値と
//   してだけ保存し、番号が偶然同じでも位置が変われば記録する
//   （subtask 1021、再レビュー中①）。
// - operation_id の再生は、リクエスト内容の指紋（方向や要求順序）
//   まで一致する場合だけ。同じ operation_id で内容の違う操作は
//   流用として失敗する。同じ操作の並行送信は、片方が確定すれば
//   もう片方も再照合で成功扱いになり、イベントは1件だけ残る
//   （subtask 1021、再レビュー中②）。
// - 並行送信で先行リクエストが冒頭の再生チェックと順位の読み取り
//   の間に確定した場合も、保存前の競合・早期返却への再照合で、
//   同じ操作の再送は成功扱いになる。指紋には
//   expected_rank_snapshot（順位と固定状態の前提）も含み、指紋が
//   無い旧イベント（0054 以前）は同じリクエストか確認できない
//   ため再送として扱わない（subtask 1023、再々レビュー中①・中②）。
import { afterEach, describe, expect, test } from "bun:test";
import { createClient, type Client } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { asc, eq } from "drizzle-orm";
import { readdirSync, readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as schema from "./schema";
import { Actions } from "./actions";
import type { Ctx } from "@hatch/space-sdk";

// テストごとに作った一時ファイル DB の一覧。afterEach で消す。
const dbPaths: string[] = [];
afterEach(() => {
  for (const p of dbPaths.splice(0)) {
    try {
      unlinkSync(p);
    } catch {
      // 既に消えていれば無視する。
    }
  }
});

async function makeHarness() {
  // 注意：:memory: は使わない。@libsql/client の transaction() は接続を
  // トランザクションへ渡し、次回の利用時に新しい接続を遅延生成する
  // ため、:memory: ではトランザクションの後にクライアントが空の別DB
  // を見るようになり、以降の読み取りが「no such table」になる。
  // テストごとに一意の一時ファイル DB を使うと、接続が変わっても
  // 同じファイルを見るため、db.transaction の後も読み取りが通る。
  const dbPath = join(
    tmpdir(),
    `jin-bu-bodo-reorder-test-${crypto.randomUUID()}.db`,
  );
  return await makeHarnessAt(dbPath);
}

// 同じ DB ファイルに対して別クライアントのハーネスを作る（並行送信
// のテスト用）。マイグレーションは最初のハーネスが適用済みのため、
// 2つ目以降は適用しない。
async function makeHarnessAt(
  dbPath: string,
  opts: { applyMigrations?: boolean } = {},
) {
  if (!dbPaths.includes(dbPath)) dbPaths.push(dbPath);
  const client = createClient({ url: `file:${dbPath}` });
  if (opts.applyMigrations !== false) {
    const dir = join(import.meta.dir, "../../drizzle");
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const f of files) {
      await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
    }
  }
  const rawDb = drizzle(client, { schema });
  const ctx = {
    db: () => rawDb,
    slug: "jin-bu-bodo",
    invocationId: "queue-reorder-events-test",
    spaceDir: "/tmp",
    blobs: undefined,
    invalidateQueries: () => {},
    agent: { spawnTask: async () => {} },
    executePrivileged: async () => {
      throw new Error("privileged unavailable in tests");
    },
  } as unknown as Ctx;
  return { ctx, rawDb, dbPath, client };
}

// 2本目の送信を「冒頭の再生チェックが終わった直後」で止める
// ゲート（subtask 1023、再々レビュー中①の回帰テスト用）。
// drizzle の libsql ドライバは全クエリを client.execute(stmt) で
// 実行するため、queue_reorder_events への最初の SELECT（＝
// ハンドラ冒頭の再生チェック）が返ったところで止めると、「再生
// チェックは通過したが、順位はまだ読んでいない」という順序を
// 決定的に作れる。その間に1本目を最後まで走らせて確定させて
// から release すると、先行リクエストが再生チェックと順位の
// 読み取りの間に割り込んだ競合を再現できる。
function gateAfterReplayCheck(client: Client) {
  type ExecuteFn = Client["execute"];
  const originalExecute: ExecuteFn = client.execute.bind(client);
  let armed = true;
  let entered!: () => void;
  const checkEntered = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let release!: () => void;
  const checkGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  (client as { execute: ExecuteFn }).execute = (async (stmt: unknown) => {
    const result = await originalExecute(stmt as never);
    const sqlText =
      typeof stmt === "string"
        ? stmt
        : ((stmt as { sql?: string }).sql ?? "");
    if (armed && sqlText.includes("queue_reorder_events")) {
      armed = false;
      entered();
      await checkGate;
    }
    return result;
  }) as ExecuteFn;
  return { checkEntered, release };
}

type Db = ReturnType<typeof drizzle<typeof schema>>;

async function createRankedItem(
  ctx: Ctx,
  db: Db,
  title: string,
  rank: number,
  extra: { priority?: "高" | "中" | "低"; deadline?: string } = {},
) {
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title,
    status: null,
    priority: extra.priority ?? null,
    deadline: extra.deadline ?? null,
  });
  await db
    .update(schema.items)
    .set({ rank })
    .where(eq(schema.items.id, id));
  return id;
}

async function reorderEvents(db: Db) {
  return await db
    .select()
    .from(schema.queueReorderEvents)
    .orderBy(asc(schema.queueReorderEvents.id));
}

// 確認サブタスクの行を直接入れる（createSubtask 経由では、確認
// だけの案件は作った時点で対応待ちへ移るため、スナップショット
// の判定対象である「順位付き・確認だけ」の状態を作れない）。
async function insertConfirmationSubtaskDirect(db: Db, itemId: number) {
  await db.insert(schema.subtasks).values({
    itemId,
    title: "本人の確認",
    people: "オーナー",
    waitingRole: "confirmation",
    done: 0,
    writeToken: crypto.randomUUID(),
  });
}

async function rankOf(db: Db, id: number) {
  const rows = await db
    .select({ rank: schema.items.rank })
    .from(schema.items)
    .where(eq(schema.items.id, id));
  return rows[0]?.rank ?? null;
}

describe("手動の並べ替えの学習・第1段階（記録のみ）", () => {
  test("moveItemRank で1つ上げると、動かした案件だけ1イベント記録される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const first = await createRankedItem(ctx, rawDb, "1位の案件", 1);
    const second = await createRankedItem(ctx, rawDb, "2位の案件", 2);
    const third = await createRankedItem(ctx, rawDb, "3位の案件", 3, {
      priority: "中",
      deadline: "2026-11-30T00:00",
    });

    const res = await Actions.moveItemRank.handler(ctx, {
      id: third,
      direction: "up",
    });
    expect(res.moved).toBe(true);
    expect(await rankOf(rawDb, third)).toBe(2);
    expect(await rankOf(rawDb, second)).toBe(3);

    const events = await reorderEvents(rawDb);
    expect(events.length).toBe(1);
    const ev = events[0]!;
    expect(ev.itemId).toBe(third);
    expect(ev.fromRank).toBe(3);
    expect(ev.toRank).toBe(2);
    expect(ev.operation).toBe("move_up");
    expect(ev.source).toBe("move_item_rank");
    expect(JSON.parse(ev.overtakenItemIds)).toEqual([second]);
    // 追い越された側（2位→3位へずれただけ）には行を作らない。
    expect(events.some((e) => e.itemId === second)).toBe(false);
    // 属性は移動時点の案件の値（動かした3位の案件のもの）。
    expect(ev.category).toBe("テスト");
    expect(ev.priority).toBe("中");
    expect(ev.deadline).toBe("2026-11-30T00:00:00");
    expect(ev.requester).toBeNull();
    // サブタスクが無い案件：未完了0件・着手不可。
    expect(ev.openSubtaskCount).toBe(0);
    expect(ev.startableSubtaskCount).toBe(0);
    expect(ev.executable).toBe(0);
    // 動かしていない1位の案件の順位は変わらない。
    expect(await rankOf(rawDb, first)).toBe(1);
  });

  test("位置指定は最新の並びと照合し、複数行を越えても1操作で保存する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const first = await createRankedItem(ctx, rawDb, "先頭", 1);
    const second = await createRankedItem(ctx, rawDb, "中間", 2);
    const third = await createRankedItem(ctx, rawDb, "末尾", 3);
    const request = {
      id: third,
      direction: "up" as const,
      operation_id: crypto.randomUUID(),
      position: { target_id: first, expected_ordered_ids: [first, second, third] },
    };
    const stale = await Actions.moveItemRank.handler(ctx, {
      ...request, position: { ...request.position, expected_ordered_ids: [second, first, third] },
    });
    expect(stale.moved).toBe(false);
    expect(await rankOf(rawDb, third)).toBe(3);
    expect(await Actions.moveItemRank.handler(ctx, request)).toEqual({ ok: true, moved: true });
    expect(await rankOf(rawDb, third)).toBe(1);
    expect(await rankOf(rawDb, first)).toBe(2);
    expect(await rankOf(rawDb, second)).toBe(3);
    expect(await Actions.moveItemRank.handler(ctx, request)).toEqual({ ok: true, moved: true });
    expect(await reorderEvents(rawDb)).toHaveLength(1);
  });

  test("moveItemRank で1つ下げると move_down で記録される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const first = await createRankedItem(ctx, rawDb, "1位の案件", 1);
    const second = await createRankedItem(ctx, rawDb, "2位の案件", 2);
    await createRankedItem(ctx, rawDb, "3位の案件", 3);

    const res = await Actions.moveItemRank.handler(ctx, {
      id: first,
      direction: "down",
    });
    expect(res.moved).toBe(true);
    const events = await reorderEvents(rawDb);
    expect(events.length).toBe(1);
    expect(events[0]!.itemId).toBe(first);
    expect(events[0]!.fromRank).toBe(1);
    expect(events[0]!.toRank).toBe(2);
    expect(events[0]!.operation).toBe("move_down");
    expect(JSON.parse(events[0]!.overtakenItemIds)).toEqual([second]);
  });

  test("先頭にいる案件を上げても moved=false で記録されない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const first = await createRankedItem(ctx, rawDb, "1位の案件", 1);
    await createRankedItem(ctx, rawDb, "2位の案件", 2);

    const res = await Actions.moveItemRank.handler(ctx, {
      id: first,
      direction: "up",
    });
    expect(res.moved).toBe(false);
    expect(await reorderEvents(rawDb)).toEqual([]);
  });

  test("reorderItems で3段上げると move_up・追い越した3件を1イベントにまとめる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createRankedItem(ctx, rawDb, "A", 1);
    const b = await createRankedItem(ctx, rawDb, "B", 2);
    const c = await createRankedItem(ctx, rawDb, "C", 3);
    const d = await createRankedItem(ctx, rawDb, "D", 4);

    await Actions.reorderItems.handler(ctx, {
      ordered_ids: [d, a, b, c],
      expected_ordered_ids: [a, b, c, d],
      moved_item_id: d,
    });
    expect(await rankOf(rawDb, d)).toBe(1);
    const events = await reorderEvents(rawDb);
    expect(events.length).toBe(1);
    expect(events[0]!.itemId).toBe(d);
    expect(events[0]!.fromRank).toBe(4);
    expect(events[0]!.toRank).toBe(1);
    // 先頭への移動は上げより「先頭へ」を優先する。
    expect(events[0]!.operation).toBe("move_to_top");
    expect(events[0]!.source).toBe("reorder_items");
    expect(JSON.parse(events[0]!.overtakenItemIds)).toEqual([a, b, c]);
  });

  test("reorderItems で先頭以外へ上げると move_up、下げると move_down／末尾は move_to_bottom", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createRankedItem(ctx, rawDb, "A", 1);
    const b = await createRankedItem(ctx, rawDb, "B", 2);
    const c = await createRankedItem(ctx, rawDb, "C", 3);
    const d = await createRankedItem(ctx, rawDb, "D", 4);

    // C を 3位→2位へ上げる（先頭ではない）。
    await Actions.reorderItems.handler(ctx, {
      ordered_ids: [a, c, b, d],
      expected_ordered_ids: [a, b, c, d],
      moved_item_id: c,
    });
    const up = await reorderEvents(rawDb);
    expect(up.length).toBe(1);
    expect(up[0]!.operation).toBe("move_up");
    expect(up[0]!.fromRank).toBe(3);
    expect(up[0]!.toRank).toBe(2);
    expect(JSON.parse(up[0]!.overtakenItemIds)).toEqual([b]);

    // A を 1位→4位（末尾）へ下げる。
    await Actions.reorderItems.handler(ctx, {
      ordered_ids: [c, b, d, a],
      expected_ordered_ids: [a, c, b, d],
      moved_item_id: a,
    });
    const events = await reorderEvents(rawDb);
    expect(events.length).toBe(2);
    expect(events[1]!.operation).toBe("move_to_bottom");
    expect(events[1]!.fromRank).toBe(1);
    expect(events[1]!.toRank).toBe(4);
    expect(JSON.parse(events[1]!.overtakenItemIds)).toEqual([c, b, d]);
  });

  test("reorderItems で moved_item_id の申告が無い保存では記録しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createRankedItem(ctx, rawDb, "A", 1);
    const b = await createRankedItem(ctx, rawDb, "B", 2);
    const c = await createRankedItem(ctx, rawDb, "C", 3);

    await Actions.reorderItems.handler(ctx, {
      ordered_ids: [c, a, b],
      expected_ordered_ids: [a, b, c],
    });
    expect(await rankOf(rawDb, c)).toBe(1);
    expect(await reorderEvents(rawDb)).toEqual([]);
  });

  test("reorderItems で順位が変わらない保存では記録しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createRankedItem(ctx, rawDb, "A", 1);
    const b = await createRankedItem(ctx, rawDb, "B", 2);

    await Actions.reorderItems.handler(ctx, {
      ordered_ids: [a, b],
      expected_ordered_ids: [a, b],
      moved_item_id: a,
    });
    expect(await reorderEvents(rawDb)).toEqual([]);
  });

  test("reorderQueueBlock でも動かした案件だけ1イベント記録される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createRankedItem(ctx, rawDb, "A", 1);
    const b = await createRankedItem(ctx, rawDb, "B", 2);
    const c = await createRankedItem(ctx, rawDb, "C", 3);

    await Actions.reorderQueueBlock.handler(ctx, {
      block: "rest",
      ordered_ids: [c, a, b],
      expected_ordered_ids: [a, b, c],
      moved_item_id: c,
    });
    expect(await rankOf(rawDb, c)).toBe(1);
    const events = await reorderEvents(rawDb);
    expect(events.length).toBe(1);
    expect(events[0]!.itemId).toBe(c);
    expect(events[0]!.operation).toBe("move_to_top");
    expect(events[0]!.source).toBe("reorder_queue_block");
    expect(JSON.parse(events[0]!.overtakenItemIds)).toEqual([a, b]);
  });

  test("実行可能性のスナップショット：着手可能な案件は executable=1、確認待ちだけの案件は blocked と確認件数を記録する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const ready = await createRankedItem(ctx, rawDb, "着手できる案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: ready,
      title: "いま着手できる作業",
      people: "Muse サブエージェント 1",
    });
    const confirmOnly = await createRankedItem(ctx, rawDb, "確認待ちだけの案件", 2);
    // 確認だけの順位付き案件は、createSubtask 経由では作れない
    // （item 139 subtask 1244：作った時点で対応待ちへ移る）。
    // スナップショットの判定自体は、やり直しでキューへ戻った確
    // 認だけの案件など、順位付きで残る経路があるため必要で、行
    // を直接入れてその状態を再現する。
    await insertConfirmationSubtaskDirect(rawDb, confirmOnly);
    const third = await createRankedItem(ctx, rawDb, "3位の案件", 3);

    // 確認待ちだけの案件を1つ上げる。
    await Actions.moveItemRank.handler(ctx, {
      id: confirmOnly,
      direction: "up",
    });
    const events = await reorderEvents(rawDb);
    expect(events.length).toBe(1);
    const ev = events[0]!;
    expect(ev.itemId).toBe(confirmOnly);
    expect(ev.executable).toBe(0);
    expect(ev.startableSubtaskCount).toBe(0);
    expect(ev.blockedSubtaskCount).toBe(1);
    expect(ev.confirmationSubtaskCount).toBe(1);
    expect(ev.openSubtaskCount).toBe(1);

    // 着手できる案件を1つ下げる。
    await Actions.moveItemRank.handler(ctx, {
      id: ready,
      direction: "down",
    });
    const all = await reorderEvents(rawDb);
    expect(all.length).toBe(2);
    const readyEv = all.find((e) => e.itemId === ready)!;
    expect(readyEv.executable).toBe(1);
    expect(readyEv.startableSubtaskCount).toBe(1);
    expect(readyEv.openSubtaskCount).toBe(1);
    // 2回の移動の後、3位の案件は2位へずれている（追い越された側の
    // ずれであって、イベントは作られない）。
    expect(await rankOf(rawDb, third)).toBe(2);
    expect(all.some((e) => e.itemId === third)).toBe(false);
  });

  test("自動の順位変更（完了時の詰め直し）では記録しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const first = await createRankedItem(ctx, rawDb, "1位の案件", 1);
    const second = await createRankedItem(ctx, rawDb, "2位の案件", 2);
    await createRankedItem(ctx, rawDb, "3位の案件", 3);

    await Actions.updateItem.handler(ctx, { id: first, status: "完了" });
    // 完了で順位が外れ、後続が詰め直される（2位→1位、3位→2位）。
    expect(await rankOf(rawDb, second)).toBe(1);
    expect(await reorderEvents(rawDb)).toEqual([]);
  });

  test("欠番を詰めながら移動しても、追い越した案件を取りこぼさない（レビュー中1）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createRankedItem(ctx, rawDb, "A", 1);
    const x = await createRankedItem(ctx, rawDb, "X", 2);
    const b = await createRankedItem(ctx, rawDb, "B", 10);

    // X を B の下へ移す。詰め直し後は A=1位、B=2位、X=3位。
    await Actions.reorderItems.handler(ctx, {
      ordered_ids: [a, b, x],
      expected_ordered_ids: [a, x, b],
      moved_item_id: x,
    });
    expect(await rankOf(rawDb, a)).toBe(1);
    expect(await rankOf(rawDb, b)).toBe(2);
    expect(await rankOf(rawDb, x)).toBe(3);
    const events = await reorderEvents(rawDb);
    expect(events.length).toBe(1);
    expect(events[0]!.itemId).toBe(x);
    expect(events[0]!.fromRank).toBe(2);
    expect(events[0]!.toRank).toBe(3);
    // 変更前の順位が 2 より大きく 3 以下の案件は無いが、B は X との
    // 相対順が逆転したため追い越した案件として記録される。
    expect(JSON.parse(events[0]!.overtakenItemIds)).toEqual([b]);
  });

  test("動かした案件以外も並べ替わっていたら、順位は保存するがイベントは作らない（レビュー中1）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createRankedItem(ctx, rawDb, "A", 1);
    const b = await createRankedItem(ctx, rawDb, "B", 2);
    const c = await createRankedItem(ctx, rawDb, "C", 3);
    const d = await createRankedItem(ctx, rawDb, "D", 4);

    // C を 3位→4位へ下げる申告だが、A と B も入れ替わっている。
    await Actions.reorderItems.handler(ctx, {
      ordered_ids: [b, a, d, c],
      expected_ordered_ids: [a, b, c, d],
      moved_item_id: c,
    });
    expect(await rankOf(rawDb, c)).toBe(4);
    expect(await rankOf(rawDb, b)).toBe(1);
    expect(await reorderEvents(rawDb)).toEqual([]);
  });

  test("ブロック／未来の理由別件数を理由別に記録する（レビュー中2）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const target = await createRankedItem(ctx, rawDb, "理由別の案件", 1);
    await createRankedItem(ctx, rawDb, "2位の案件", 2);
    // 中断中（paused）。
    const paused = await Actions.createSubtask.handler(ctx, {
      item_id: target,
      title: "中断中の作業",
      people: "Muse サブエージェント 1",
    });
    await rawDb
      .update(schema.subtasks)
      .set({ pausedAt: "2026-11-22T10:00:00" })
      .where(eq(schema.subtasks.id, paused.id));
    // 確認待ち（本人担当でも確認待ちが先に分類される）。
    await Actions.createSubtask.handler(ctx, {
      item_id: target,
      title: "本人の確認",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    // 本人担当。
    await Actions.createSubtask.handler(ctx, {
      item_id: target,
      title: "本人の作業",
      people: "オーナー",
    });
    // 未来予定。
    await Actions.createSubtask.handler(ctx, {
      item_id: target,
      title: "来月の作業",
      people: "Muse サブエージェント 1",
      est_start_at: "2027-01-01T00:00:00",
    });

    await Actions.moveItemRank.handler(ctx, {
      id: target,
      direction: "down",
    });
    const events = await reorderEvents(rawDb);
    expect(events.length).toBe(1);
    const ev = events[0]!;
    expect(ev.blockedSubtaskCount).toBe(3);
    expect(JSON.parse(ev.blockedReasonCounts)).toEqual({
      confirmation_role: 1,
      paused: 1,
      user_assignee: 1,
    });
    expect(ev.futureSubtaskCount).toBe(1);
    expect(JSON.parse(ev.futureReasonCounts)).toEqual({
      future_est_start: 1,
    });
    // 確認待ちの件数列も従来どおり残る。
    expect(ev.confirmationSubtaskCount).toBe(1);
    // 依頼元は「不明・未収集」として NULL のまま。
    expect(ev.requester).toBeNull();
  });

  test("同じ operation_id の再送は1イベントのまま成功扱いになる（レビュー高）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createRankedItem(ctx, rawDb, "A", 1);
    const b = await createRankedItem(ctx, rawDb, "B", 2);

    const first = await Actions.moveItemRank.handler(ctx, {
      id: b,
      direction: "up",
      operation_id: "op-replay-1",
    });
    expect(first.moved).toBe(true);
    expect(await rankOf(rawDb, b)).toBe(1);
    let events = await reorderEvents(rawDb);
    expect(events.length).toBe(1);
    expect(events[0]!.operationId).toBe("op-replay-1");

    // 応答が失われた想定で、同じ操作ID・同じ引数で再送する。
    const replay = await Actions.moveItemRank.handler(ctx, {
      id: b,
      direction: "up",
      operation_id: "op-replay-1",
    });
    expect(replay.moved).toBe(true);
    expect(await rankOf(rawDb, b)).toBe(1);
    events = await reorderEvents(rawDb);
    expect(events.length).toBe(1);

    // 同じ操作IDを別の案件の操作に流用すると失敗し、何も変わらない。
    await expect(
      Actions.moveItemRank.handler(ctx, {
        id: a,
        direction: "down",
        operation_id: "op-replay-1",
      }),
    ).rejects.toThrow("operation_id は別の並べ替え操作に使われています");
    expect(await rankOf(rawDb, a)).toBe(2);
    expect((await reorderEvents(rawDb)).length).toBe(1);
  });

  test("operation_id を送らなくても、サーバーが生成した ID が入る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createRankedItem(ctx, rawDb, "A", 1);
    const b = await createRankedItem(ctx, rawDb, "B", 2);

    await Actions.moveItemRank.handler(ctx, { id: b, direction: "up" });
    const events = await reorderEvents(rawDb);
    expect(events.length).toBe(1);
    expect(typeof events[0]!.operationId).toBe("string");
    expect(events[0]!.operationId!.length).toBeGreaterThan(0);
    expect(await rankOf(rawDb, a)).toBe(2);
  });

  test("順位の保存が競合で失敗したら、イベントも残らない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createRankedItem(ctx, rawDb, "A", 1);
    const b = await createRankedItem(ctx, rawDb, "B", 2);

    await expect(
      Actions.reorderItems.handler(ctx, {
        ordered_ids: [b, a],
        expected_ordered_ids: [b, a],
        moved_item_id: b,
      }),
    ).rejects.toThrow();
    expect(await rankOf(rawDb, a)).toBe(1);
    expect(await rankOf(rawDb, b)).toBe(2);
    expect(await reorderEvents(rawDb)).toEqual([]);
  });

  test("欠番のある並びで1つ下げると、詰め直し後の順位番号が小さくても move_down で記録される（再レビュー中①）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createRankedItem(ctx, rawDb, "A", 1);
    const x = await createRankedItem(ctx, rawDb, "X", 10);
    const b = await createRankedItem(ctx, rawDb, "B", 11);
    const c = await createRankedItem(ctx, rawDb, "C", 12);

    // X を B の下へ1つ下げる。詰め直し後は A=1位、B=2位、X=3位、
    // C=4位で、X の順位番号は 10→3 と小さくなるが、並びの中の
    // 位置は下がっているため、繰り下げとして記録する（順位番号
    // の比較で判定していた旧コードは move_up と記録していた）。
    await Actions.reorderItems.handler(ctx, {
      ordered_ids: [a, b, x, c],
      expected_ordered_ids: [a, x, b, c],
      moved_item_id: x,
    });
    expect(await rankOf(rawDb, x)).toBe(3);
    const events = await reorderEvents(rawDb);
    expect(events.length).toBe(1);
    expect(events[0]!.itemId).toBe(x);
    expect(events[0]!.operation).toBe("move_down");
    // 順位番号は表示値としてそのまま保存される。
    expect(events[0]!.fromRank).toBe(10);
    expect(events[0]!.toRank).toBe(3);
    expect(JSON.parse(events[0]!.overtakenItemIds)).toEqual([b]);
  });

  test("順位番号が偶然同じでも、並びの中の位置が変われば記録される（再レビュー中①）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createRankedItem(ctx, rawDb, "A", 1);
    const x = await createRankedItem(ctx, rawDb, "X", 10);
    const between: number[] = [];
    for (let i = 0; i < 8; i++) {
      between.push(
        await createRankedItem(ctx, rawDb, `間の案件${i + 1}`, 11 + i),
      );
    }
    const z = await createRankedItem(ctx, rawDb, "Z", 19);

    // X を間の8件の下（Z の上）へ下げる。詰め直し後は X の順位
    // 番号は 10 のまま変わらないが、並びの中の位置は2番目→
    // 10番目へ変わっているため、移動として記録する（順位番号の
    // 一致で記録を省いていた旧コードは、この移動を取りこぼした）。
    await Actions.reorderItems.handler(ctx, {
      ordered_ids: [a, ...between, x, z],
      expected_ordered_ids: [a, x, ...between, z],
      moved_item_id: x,
    });
    expect(await rankOf(rawDb, x)).toBe(10);
    const events = await reorderEvents(rawDb);
    expect(events.length).toBe(1);
    expect(events[0]!.itemId).toBe(x);
    expect(events[0]!.operation).toBe("move_down");
    expect(events[0]!.fromRank).toBe(10);
    expect(events[0]!.toRank).toBe(10);
    expect(JSON.parse(events[0]!.overtakenItemIds)).toEqual(between);
  });

  test("同じ operation_id で同じ案件への逆操作を送ると、再生されず失敗する（再レビュー中②）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createRankedItem(ctx, rawDb, "A", 1);
    const b = await createRankedItem(ctx, rawDb, "B", 2);
    await createRankedItem(ctx, rawDb, "C", 3);

    const first = await Actions.moveItemRank.handler(ctx, {
      id: b,
      direction: "up",
      operation_id: "op-reverse-1",
    });
    expect(first.moved).toBe(true);
    expect(await rankOf(rawDb, b)).toBe(1);

    // 同じ操作IDで同じ案件を逆方向へ動かす：記録済みのイベントは
    // 「上げる」操作のものなので、再送としては扱わず失敗させる
    // （旧コードは案件と経路だけの比較で成功として再生していた）。
    await expect(
      Actions.moveItemRank.handler(ctx, {
        id: b,
        direction: "down",
        operation_id: "op-reverse-1",
      }),
    ).rejects.toThrow("operation_id は別の並べ替え操作に使われています");
    // 順位もイベントも最初の操作のまま。
    expect(await rankOf(rawDb, b)).toBe(1);
    expect(await rankOf(rawDb, a)).toBe(2);
    const events = await reorderEvents(rawDb);
    expect(events.length).toBe(1);
    expect(events[0]!.operationId).toBe("op-reverse-1");
  });

  test("同じ operation_id で違う要求順序を送ると、再生されず失敗する（再レビュー中②）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createRankedItem(ctx, rawDb, "A", 1);
    const b = await createRankedItem(ctx, rawDb, "B", 2);
    const c = await createRankedItem(ctx, rawDb, "C", 3);
    const d = await createRankedItem(ctx, rawDb, "D", 4);

    // D を先頭へ上げる操作を記録する。
    await Actions.reorderItems.handler(ctx, {
      ordered_ids: [d, a, b, c],
      expected_ordered_ids: [a, b, c, d],
      moved_item_id: d,
      operation_id: "op-order-1",
    });
    expect(await rankOf(rawDb, d)).toBe(1);
    expect((await reorderEvents(rawDb)).length).toBe(1);

    // 同じ操作IDで、D を末尾へ戻す違う要求順序を送る：再送では
    // ないため失敗し、順位は変わらない。
    await expect(
      Actions.reorderItems.handler(ctx, {
        ordered_ids: [a, b, c, d],
        expected_ordered_ids: [d, a, b, c],
        moved_item_id: d,
        operation_id: "op-order-1",
      }),
    ).rejects.toThrow("operation_id は別の並べ替え操作に使われています");
    expect(await rankOf(rawDb, d)).toBe(1);
    expect((await reorderEvents(rawDb)).length).toBe(1);

    // 同じ操作ID・同じ要求内容の再送は、従来どおり成功扱いになる。
    await Actions.reorderItems.handler(ctx, {
      ordered_ids: [d, a, b, c],
      expected_ordered_ids: [a, b, c, d],
      moved_item_id: d,
      operation_id: "op-order-1",
    });
    expect(await rankOf(rawDb, d)).toBe(1);
    expect((await reorderEvents(rawDb)).length).toBe(1);
  });

  test("同じ operation_id の同じ操作を並行送信しても、イベントは1件で両方成功する（再レビュー中②）", async () => {
    const h1 = await makeHarness();
    const a = await createRankedItem(h1.ctx, h1.rawDb, "A", 1);
    const b = await createRankedItem(h1.ctx, h1.rawDb, "B", 2);
    await createRankedItem(h1.ctx, h1.rawDb, "C", 3);

    // 応答が失われた再送が元の送信と重なった想定：同じ操作ID・
    // 同じ引数の送信を2本走らせ、両方とも冒頭の再生チェックを
    // 通過した後に、片方が先に確定する競合を再現する。2本目は
    // 別クライアントで、保存（トランザクション開始）だけをゲート
    // で止める：2本目が再生チェックと順位の読み取りを終えて保存に
    // 入ったところで1本目を最後まで走らせて確定させ、その後に
    // 2本目の保存を進める。2本目の保存は順位競合で失敗するが、
    // 記録済みイベントの再照合で成功扱いになる（旧コードは競合
    // や一意制約違反の失敗がそのまま返った）。
    const h2 = await makeHarnessAt(h1.dbPath, { applyMigrations: false });
    type TxFn = (typeof h2.rawDb)["transaction"];
    const originalTransaction: TxFn = h2.rawDb.transaction.bind(h2.rawDb);
    let gateArmed = true;
    let enteredSave!: () => void;
    const saveEntered = new Promise<void>((resolve) => {
      enteredSave = resolve;
    });
    let releaseSave!: () => void;
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    (h2.rawDb as { transaction: TxFn }).transaction = (async (
      cb: unknown,
    ) => {
      if (gateArmed) {
        gateArmed = false;
        enteredSave();
        await saveGate;
      }
      return originalTransaction(cb as never);
    }) as TxFn;

    const second = Actions.moveItemRank.handler(h2.ctx, {
      id: b,
      direction: "up",
      operation_id: "op-parallel-1",
    });
    // 2本目が保存に入るまで待つ（この時点で再生チェック通過済み）。
    await saveEntered;
    const first = await Actions.moveItemRank.handler(h1.ctx, {
      id: b,
      direction: "up",
      operation_id: "op-parallel-1",
    });
    expect(first.moved).toBe(true);
    // 1本目が確定したので、2本目の保存を進める。
    releaseSave();
    const secondResult = await second;
    expect(secondResult.moved).toBe(true);

    // 順位の移動は1回分だけ・イベントは1件だけ。
    expect(await rankOf(h1.rawDb, b)).toBe(1);
    expect(await rankOf(h1.rawDb, a)).toBe(2);
    const events = await reorderEvents(h1.rawDb);
    expect(events.length).toBe(1);
    expect(events[0]!.operationId).toBe("op-parallel-1");
  });

  test("並行送信で先行が冒頭照合と順位読み取りの間に確定しても、同一の再送は成功扱いになる（reorderItems、再々レビュー中①）", async () => {
    const h1 = await makeHarness();
    const a = await createRankedItem(h1.ctx, h1.rawDb, "A", 1);
    const b = await createRankedItem(h1.ctx, h1.rawDb, "B", 2);
    const c = await createRankedItem(h1.ctx, h1.rawDb, "C", 3);

    // 2本目（別クライアント）を、冒頭の再生チェックが終わった
    // 直後で止める。2本目は「イベント未登録」を確認済みだが、
    // 順位はまだ読んでいない。
    const h2 = await makeHarnessAt(h1.dbPath, { applyMigrations: false });
    const gate = gateAfterReplayCheck(h2.client);
    const args = {
      ordered_ids: [b, a, c],
      expected_ordered_ids: [a, b, c],
      moved_item_id: b,
      operation_id: "op-race-items-1",
    };
    const second = Actions.reorderItems.handler(h2.ctx, args);
    await gate.checkEntered;
    // その間に1本目を最後まで走らせて確定させる。
    await Actions.reorderItems.handler(h1.ctx, args);
    expect(await rankOf(h1.rawDb, b)).toBe(1);
    gate.release();
    // 2本目は変更後の順位を読んで expected_ordered_ids の照合で
    // 競合になるが、記録済みイベントの再照合で成功扱いになる
    // （修正前は保存前の競合がそのまま返り、再送でも失敗した）。
    await second;
    // 順位の移動は1回分だけ・イベントは1件だけ。
    expect(await rankOf(h1.rawDb, b)).toBe(1);
    expect(await rankOf(h1.rawDb, a)).toBe(2);
    expect(await rankOf(h1.rawDb, c)).toBe(3);
    const events = await reorderEvents(h1.rawDb);
    expect(events.length).toBe(1);
    expect(events[0]!.operationId).toBe("op-race-items-1");
  });

  test("並行送信で先行が冒頭照合と順位読み取りの間に確定しても、同一の再送は成功扱いになる（reorderQueueBlock、再々レビュー中①）", async () => {
    const h1 = await makeHarness();
    const a = await createRankedItem(h1.ctx, h1.rawDb, "A", 1);
    const b = await createRankedItem(h1.ctx, h1.rawDb, "B", 2);
    const c = await createRankedItem(h1.ctx, h1.rawDb, "C", 3);

    const h2 = await makeHarnessAt(h1.dbPath, { applyMigrations: false });
    const gate = gateAfterReplayCheck(h2.client);
    const args = {
      block: "rest" as const,
      ordered_ids: [b, a, c],
      expected_ordered_ids: [a, b, c],
      moved_item_id: b,
      operation_id: "op-race-block-1",
    };
    const second = Actions.reorderQueueBlock.handler(h2.ctx, args);
    await gate.checkEntered;
    await Actions.reorderQueueBlock.handler(h1.ctx, args);
    expect(await rankOf(h1.rawDb, b)).toBe(1);
    gate.release();
    // reorderItems と同じく、変更後の順位を読んだ2本目は
    // expected_ordered_ids の照合で競合になるが、再照合で成功
    // 扱いになる。
    await second;
    expect(await rankOf(h1.rawDb, b)).toBe(1);
    expect(await rankOf(h1.rawDb, a)).toBe(2);
    expect(await rankOf(h1.rawDb, c)).toBe(3);
    const events = await reorderEvents(h1.rawDb);
    expect(events.length).toBe(1);
    expect(events[0]!.operationId).toBe("op-race-block-1");
    expect(events[0]!.source).toBe("reorder_queue_block");
  });

  test("並行送信で先行が対象を先頭へ動かした場合も、同一の再送は moved=true になる（moveItemRank、再々レビュー中①）", async () => {
    const h1 = await makeHarness();
    const a = await createRankedItem(h1.ctx, h1.rawDb, "A", 1);
    const b = await createRankedItem(h1.ctx, h1.rawDb, "B", 2);

    const h2 = await makeHarnessAt(h1.dbPath, { applyMigrations: false });
    const gate = gateAfterReplayCheck(h2.client);
    const second = Actions.moveItemRank.handler(h2.ctx, {
      id: b,
      direction: "up",
      operation_id: "op-race-move-1",
    });
    await gate.checkEntered;
    const first = await Actions.moveItemRank.handler(h1.ctx, {
      id: b,
      direction: "up",
      operation_id: "op-race-move-1",
    });
    expect(first.moved).toBe(true);
    gate.release();
    // 2本目は読み取り時点で B が先頭にいて入れ替え先が無いため
    // 早期返却の経路に入るが、記録済みイベントの再照合で再送と
    // して moved:true になる（修正前は moved:false が返った）。
    const secondResult = await second;
    expect(secondResult.moved).toBe(true);
    expect(await rankOf(h1.rawDb, b)).toBe(1);
    expect(await rankOf(h1.rawDb, a)).toBe(2);
    const events = await reorderEvents(h1.rawDb);
    expect(events.length).toBe(1);
    expect(events[0]!.operationId).toBe("op-race-move-1");
  });

  test("同じ operation_id でも expected_rank_snapshot が違う要求は、再生されず失敗する（再々レビュー中②）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createRankedItem(ctx, rawDb, "A", 1);
    const b = await createRankedItem(ctx, rawDb, "B", 2);
    const c = await createRankedItem(ctx, rawDb, "C", 3);
    const snapshot = [
      { id: a, rank: 1, rank_locked: false },
      { id: b, rank: 2, rank_locked: false },
      { id: c, rank: 3, rank_locked: false },
    ];

    await Actions.reorderItems.handler(ctx, {
      ordered_ids: [b, a, c],
      expected_ordered_ids: [a, b, c],
      expected_rank_snapshot: snapshot,
      moved_item_id: b,
      operation_id: "op-snap-1",
    });
    expect(await rankOf(rawDb, b)).toBe(1);
    expect((await reorderEvents(rawDb)).length).toBe(1);

    // 同じ操作ID・同じ希望順でも、前提スナップショット（順位の
    // 読み取り前提）が違う要求は再送ではないため失敗する
    // （修正前は指紋にスナップショットが含まれず、再生成功に
    // なっていた）。
    const differentSnapshot = [
      { id: a, rank: 1, rank_locked: false },
      { id: b, rank: 3, rank_locked: false },
      { id: c, rank: 2, rank_locked: false },
    ];
    await expect(
      Actions.reorderItems.handler(ctx, {
        ordered_ids: [b, a, c],
        expected_ordered_ids: [a, b, c],
        expected_rank_snapshot: differentSnapshot,
        moved_item_id: b,
        operation_id: "op-snap-1",
      }),
    ).rejects.toThrow("operation_id は別の並べ替え操作に使われています");
    expect(await rankOf(rawDb, b)).toBe(1);
    expect((await reorderEvents(rawDb)).length).toBe(1);

    // 同じスナップショットの再送は、従来どおり成功扱いになる。
    await Actions.reorderItems.handler(ctx, {
      ordered_ids: [b, a, c],
      expected_ordered_ids: [a, b, c],
      expected_rank_snapshot: snapshot,
      moved_item_id: b,
      operation_id: "op-snap-1",
    });
    expect(await rankOf(rawDb, b)).toBe(1);
    expect((await reorderEvents(rawDb)).length).toBe(1);
  });

  test("指紋が無い旧イベント（0054以前）は、同じ operation_id でも再生されず失敗する（再々レビュー中②）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createRankedItem(ctx, rawDb, "A", 1);
    const b = await createRankedItem(ctx, rawDb, "B", 2);

    // 0054 以前の形式のイベント行を直接作る（request_fingerprint
    // が NULL）。他の必須列は通常のイベントと同じ形で埋める。
    await rawDb.insert(schema.queueReorderEvents).values({
      operationId: "op-legacy-1",
      requestFingerprint: null,
      itemId: b,
      fromRank: 2,
      toRank: 1,
      operation: "move_up",
      source: "move_item_rank",
      overtakenItemIds: JSON.stringify([a]),
      category: "テスト",
    });

    // 同じ操作ID・同じ案件・同じ方向の要求でも、記録済みイベント
    // に指紋が無いため同じリクエストかどうか確認できず、再送と
    // して成功扱いにしない（修正前は案件と経路の一致だけで再生
    // 成功になり、順位を動かさず moved:true が返っていた）。
    await expect(
      Actions.moveItemRank.handler(ctx, {
        id: b,
        direction: "up",
        operation_id: "op-legacy-1",
      }),
    ).rejects.toThrow("operation_id は別の並べ替え操作に使われています");
    // 順位は動かず、イベントも旧行1件のまま。
    expect(await rankOf(rawDb, b)).toBe(2);
    expect(await rankOf(rawDb, a)).toBe(1);
    expect((await reorderEvents(rawDb)).length).toBe(1);
  });

  test("案件を削除すると、その案件の学習イベントも消える", async () => {
    const { ctx, rawDb } = await makeHarness();
    const first = await createRankedItem(ctx, rawDb, "1位の案件", 1);
    const second = await createRankedItem(ctx, rawDb, "2位の案件", 2);
    await Actions.moveItemRank.handler(ctx, {
      id: second,
      direction: "up",
    });
    expect((await reorderEvents(rawDb)).length).toBe(1);

    await Actions.deleteItem.handler(ctx, { id: second });
    expect(await reorderEvents(rawDb)).toEqual([]);
    // 削除していない案件の順位はそのまま残る。
    expect(await rankOf(rawDb, first)).toBe(2);
  });
});
