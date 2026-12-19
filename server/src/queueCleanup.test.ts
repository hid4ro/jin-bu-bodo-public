// キュー掃除の候補と手動除外の回帰テスト（item 178 実装
// ステップ4、subtask 874、2026-11-21、834の設計）。
//
// 固定する条件：
// - 候補（queue_cleanup_candidate）はサーバー側の構造化判定
//   だけで決まる：キュー内（rank あり・status null）の案件で、
//   未完了サブタスクが0件なら no_open_subtasks、未完了が未来
//   予定だけなら only_future。キュー外・対応待ち等・着手可能
//   な作業がある案件は候補にならない。
// - 候補の表示は順位・ステータスを一切変えない。
// - 手動除外（queue_excluded）は queue_exclusions の行の有無
//   という明示状態で、順位そのものは書き換えない。除外した
//   案件は候補に出さない。
// - 除外は自動復帰で解除されない：対応待ちへの出入り（待避→
//   自動復帰）を経ても行は残り、明示の解除でのみ消える。
//
// ステップ5（subtask 873、migration 0048）での変更：候補条件を
// 成立させる書き込み（最後のサブタスクの完了、未来予定だけの
// サブタスク追加）が起きると、案件はその場で自動掃除され
// キューから外れる（順位は queue_cleanup_hold に待避）。その
// ため下の2テストは、候補の表示ではなく待避の状態を検証する
// 形に更新した。書き込みが無い案件の候補表示・手動除外の意味
// はステップ4のまま変わらない。
import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { eq } from "drizzle-orm";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as schema from "./schema";
import { Actions } from "./actions";
import type { Ctx } from "@hatch/space-sdk";

const NOW_LOCAL = "2026-11-21T17:00:00";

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
    invocationId: "queue-cleanup-test",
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

async function summaryItem(ctx: Ctx, id: number) {
  const summary = await Actions.listSummary.handler(ctx, {
    now_local: NOW_LOCAL,
    now_ms: 1795249200000,
    today_start_local: "2026-11-21T00:00:00",
    today_end_local: "2026-11-21T23:59:59",
    report_seen_ms: 0,
  });
  return summary.items.find((i) => i.id === id)!;
}

async function createRankedItem(
  ctx: Ctx,
  db: Db,
  title: string,
  rank: number,
) {
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title,
    status: null,
  });
  await db
    .update(schema.items)
    .set({ rank })
    .where(eq(schema.items.id, id));
  return id;
}

async function exclusionRows(db: Db, itemId: number) {
  return await db
    .select()
    .from(schema.queueExclusions)
    .where(eq(schema.queueExclusions.itemId, itemId));
}

describe("キュー掃除の候補", () => {
  test("未完了サブタスクが0件のキュー内案件は no_open_subtasks（サブタスク無し／全完了の両方）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const noSubs = await createRankedItem(ctx, rawDb, "サブタスク無し", 1);
    const allDone = await createRankedItem(ctx, rawDb, "全部終わった案件", 2);
    const { id: doneSub } = await Actions.createSubtask.handler(ctx, {
      item_id: allDone,
      title: "終わった作業",
      people: "Muse サブエージェント 1",
    });
    await Actions.updateSubtask.handler(ctx, { id: doneSub, done: true });

    // サブタスク無しの案件は、条件を変える書き込みが無いので
    // キューに残ったまま候補として表示される（ステップ4の意味）。
    expect((await summaryItem(ctx, noSubs)).queue_cleanup_candidate).toEqual({
      reason: "no_open_subtasks",
    });
    // 全完了の案件は、完了の書き込みと同じ処理で自動掃除され、
    // 順位2が待避される（ステップ5）。候補表示はキュー内案件の
    // ものなので null になる。
    const swept = await summaryItem(ctx, allDone);
    expect(swept.rank).toBeNull();
    expect(swept.queue_cleanup_candidate).toBeNull();
    expect(swept.queue_cleanup_hold).toEqual({
      reason: "no_open_subtasks",
      held_rank: 2,
      restore_pending: false,
    });
  });

  test("未来予定だけが残るキュー内案件は only_future", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "未来予定だけの案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "12月にやる作業",
      people: "Muse サブエージェント 1",
      est_start_at: "2026-12-01T09:00:00",
    });

    const s = await summaryItem(ctx, id);
    expect(s.work_availability.only_future).toBe(true);
    // ステップ5：未来予定だけのサブタスクを追加した書き込みで
    // 自動掃除され、順位1が待避される。候補表示（キュー内案件
    // 向け）は null になる。
    expect(s.rank).toBeNull();
    expect(s.queue_cleanup_candidate).toBeNull();
    expect(s.queue_cleanup_hold).toEqual({
      reason: "only_future",
      held_rank: 1,
      restore_pending: false,
    });
  });

  test("着手可能な作業がある案件・キュー外の案件・対応待ちの案件は候補にならない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const startable = await createRankedItem(ctx, rawDb, "着手可能な案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: startable,
      title: "いま着手できる作業",
      people: "Muse サブエージェント 1",
    });
    // createItem は末尾へ順位を自動付与するため、キュー外の
    // 案件は rank を明示的に外して作る。
    const unranked = (
      await Actions.createItem.handler(ctx, {
        category: "テスト",
        title: "キュー外の案件",
        status: null,
      })
    ).id;
    await rawDb
      .update(schema.items)
      .set({ rank: null })
      .where(eq(schema.items.id, unranked));
    const waiting = await createRankedItem(ctx, rawDb, "対応待ちの案件", 2);
    await Actions.updateItem.handler(ctx, {
      id: waiting,
      status: "対応待ち",
    });

    expect((await summaryItem(ctx, startable)).queue_cleanup_candidate).toBeNull();
    expect((await summaryItem(ctx, unranked)).queue_cleanup_candidate).toBeNull();
    expect((await summaryItem(ctx, waiting)).queue_cleanup_candidate).toBeNull();
  });

  test("候補の表示は順位・ステータスを変えない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "候補の案件", 3);
    const before = await summaryItem(ctx, id);
    expect(before.queue_cleanup_candidate).toEqual({
      reason: "no_open_subtasks",
    });
    const after = await summaryItem(ctx, id);
    expect(after.rank).toBe(3);
    expect(after.status).toBeNull();
    const [row] = await rawDb
      .select({ rank: schema.items.rank, status: schema.items.status })
      .from(schema.items)
      .where(eq(schema.items.id, id));
    expect(row!.rank).toBe(3);
    expect(row!.status).toBeNull();
  });
});

describe("手動のキュー除外", () => {
  test("保存と解除：フラグが一覧に載り、順位は書き換わらない。冪等", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "除外する案件", 2);

    const set = await Actions.setQueueExcluded.handler(ctx, {
      id,
      excluded: true,
    });
    expect(set).toEqual({ ok: true, queue_excluded: true });
    expect(await exclusionRows(rawDb, id)).toHaveLength(1);

    const s = await summaryItem(ctx, id);
    expect(s.queue_excluded).toBe(true);
    // 除外は順位を書き換えない（順位は本人が決めた値のまま）。
    expect(s.rank).toBe(2);
    // 除外済みの案件は候補に出さない（本人が判断済み）。
    expect(s.queue_cleanup_candidate).toBeNull();

    // 同じ状態の再設定は成功（冪等）で、行は1件のまま。
    await Actions.setQueueExcluded.handler(ctx, { id, excluded: true });
    expect(await exclusionRows(rawDb, id)).toHaveLength(1);

    const cleared = await Actions.setQueueExcluded.handler(ctx, {
      id,
      excluded: false,
    });
    expect(cleared).toEqual({ ok: true, queue_excluded: false });
    expect(await exclusionRows(rawDb, id)).toHaveLength(0);
    const s2 = await summaryItem(ctx, id);
    expect(s2.queue_excluded).toBe(false);
    // 解除後は候補の判定に戻る。
    expect(s2.queue_cleanup_candidate).toEqual({
      reason: "no_open_subtasks",
    });
  });

  test("存在しない案件への設定は失敗する", async () => {
    const { ctx } = await makeHarness();
    await expect(
      Actions.setQueueExcluded.handler(ctx, { id: 9999, excluded: true }),
    ).rejects.toThrow();
  });

  test("対応待ちの待避→自動復帰を経ても除外は解除されない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "往復する案件", 1);
    await Actions.setQueueExcluded.handler(ctx, { id, excluded: true });

    // 対応待ちへ入る（順位は待避されて外れる）。
    await Actions.updateItem.handler(ctx, { id, status: "対応待ち" });
    const waitingState = await summaryItem(ctx, id);
    expect(waitingState.status).toBe("対応待ち");
    expect(waitingState.rank).toBeNull();
    expect(waitingState.queue_excluded).toBe(true);

    // 依頼IDを提示して解除する（順位は自動復帰する）。
    await Actions.updateItem.handler(ctx, {
      id,
      status: null,
      waiting_request_id: waitingState.waiting_request_id!,
    });
    const restored = await summaryItem(ctx, id);
    expect(restored.status).toBeNull();
    expect(restored.rank).toBe(1);
    // 自動復帰は除外を解除しない。
    expect(restored.queue_excluded).toBe(true);
    expect(await exclusionRows(rawDb, id)).toHaveLength(1);
  });

  test("案件を削除すると除外行も消える", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "消す案件", 1);
    await Actions.setQueueExcluded.handler(ctx, { id, excluded: true });
    expect(await exclusionRows(rawDb, id)).toHaveLength(1);
    await Actions.deleteItem.handler(ctx, { id });
    expect(await exclusionRows(rawDb, id)).toHaveLength(0);
  });
});
