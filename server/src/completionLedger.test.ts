// subtask 2148（2026-12-02、item 292、第4ゲーム最終仕様）の
// 第1フェーズのテスト。完了実績台帳・報告履歴・派生キャッシュ：
// - 完了遷移で台帳へ記録される（origin=通常、未紐付け）
// - 同じ完了イベントの再送では二重に記録されない（ケース4）
// - 再完了は新しい completion_id で、旧実績が残る（ケース5）
// - 報告文が無くても完了の事実は台帳に見える（ケース3）
// - 3件中1件だけの報告では中間の漏れが隠れない（ケース1）
// - 6件を1報告で覆える（ケース6）
// - 報告不要は理由が無ければ登録できない（ケース9の登録側）
// - キャッシュ更新の失敗は登録を止めない（ケース11）
// - 取り消しは行の追記だけで、元の事実が残る（ケース14）
// - 台帳に無い完了は自動補記される（前提6、origin=補記）
//
// ケース番号は仕様書の合格試験ケース（ChatGPT提出14件）。
import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { eq } from "drizzle-orm";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as schema from "./schema";
import { Actions } from "./actions";
import { completionKeyForSubtask } from "./completionLedger";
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
    invocationId: "completion-ledger-test",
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

type Db = ReturnType<typeof drizzle<typeof schema>>;

async function createItemWithSubtasks(
  ctx: Ctx,
  rawDb: Db,
  title: string,
  subtaskTitles: string[],
): Promise<{ itemId: number; subtaskIds: number[] }> {
  const { id: itemId } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title,
    status: null,
  });
  for (const t of subtaskTitles) {
    await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: t,
      people: "Muse サブエージェント 2",
    });
  }
  const subs = await rawDb
    .select({ id: schema.subtasks.id })
    .from(schema.subtasks)
    .where(eq(schema.subtasks.itemId, itemId));
  return { itemId, subtaskIds: subs.map((s) => s.id) };
}

async function completionRows(rawDb: Db) {
  return rawDb
    .select()
    .from(schema.completionRecords)
    .orderBy(schema.completionRecords.id);
}

describe("完了実績台帳（第4ゲーム第1フェーズ）", () => {
  test("完了遷移で台帳へ記録され、報告が無くても事実が見える（ケース3）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { itemId, subtaskIds } = await createItemWithSubtasks(ctx, rawDb, "案件A", [
      "作業1",
    ]);
    await Actions.updateSubtask.handler(ctx, { id: subtaskIds[0]!, done: true });

    const rows = await completionRows(rawDb);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.recordKind).toBe("completion");
    expect(rows[0]!.itemId).toBe(itemId);
    expect(rows[0]!.subtaskId).toBe(subtaskIds[0]!);
    expect(rows[0]!.titleSnapshot).toBe("作業1");
    expect(rows[0]!.origin).toBe("通常");
    expect(rows[0]!.reportStatus).toBe("unlinked");

    // 報告文はまだ無いが、未要約の完了として数えられる。
    const ledger = await Actions.getCompletionLedger.handler(ctx, {
      item_id: itemId,
    });
    expect(ledger.totals.total).toBe(1);
    expect(ledger.totals.unreported).toBe(1);
    expect(ledger.totals.reported).toBe(0);
  });

  test("同じ完了イベントの再送では二重に記録されない（ケース4）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { subtaskIds } = await createItemWithSubtasks(ctx, rawDb, "案件B", [
      "作業1",
    ]);
    await Actions.updateSubtask.handler(ctx, { id: subtaskIds[0]!, done: true });
    // 同じ保存の再送（差分なし）と、照合の再実行でも増えない。
    await Actions.updateSubtask.handler(ctx, { id: subtaskIds[0]!, done: true });
    const rec = await Actions.reconcileCompletionLedger.handler(ctx, {});
    expect(rec.backfilled).toBe(0);
    expect(rec.covered).toBe(1);
    expect(await completionRows(rawDb)).toHaveLength(1);
  });

  test("再完了は新しい completion_id で、旧実績と旧報告が残る（ケース5）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { subtaskIds } = await createItemWithSubtasks(ctx, rawDb, "案件C", [
      "作業1",
    ]);
    const sub = subtaskIds[0]!;
    await Actions.updateSubtask.handler(ctx, {
      id: sub,
      end_at: "2026-12-02T10:00:00",
    });
    const first = (await completionRows(rawDb))[0]!;
    await Actions.registerCompletionReport.handler(ctx, {
      report_key: "test-case5-first",
      completion_record_ids: [first.id],
      kind: "formal",
      body: "1回目の報告",
      author: "Muse サブエージェント 2",
    });
    // 取り消しではなく再開→再完了。
    await Actions.updateSubtask.handler(ctx, { id: sub, end_at: null });
    await Actions.updateSubtask.handler(ctx, {
      id: sub,
      end_at: "2026-12-02T11:30:00",
    });
    const rows = await completionRows(rawDb);
    expect(rows).toHaveLength(2);
    expect(rows[1]!.id).not.toBe(rows[0]!.id);
    expect(rows[0]!.reportStatus).toBe("reported");
    expect(rows[1]!.reportStatus).toBe("unlinked");
  });

  test("3件中1件だけの報告では中間の漏れが隠れない（ケース1）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { itemId, subtaskIds } = await createItemWithSubtasks(ctx, rawDb, "案件D", [
      "作業1",
      "作業2",
      "作業3",
    ]);
    for (const id of subtaskIds) {
      await Actions.updateSubtask.handler(ctx, { id, done: true });
    }
    const rows = await completionRows(rawDb);
    expect(rows).toHaveLength(3);
    await Actions.registerCompletionReport.handler(ctx, {
      report_key: "test-case1",
      completion_record_ids: [rows[2]!.id],
      kind: "formal",
      body: "3件目だけの報告",
      author: "Muse サブエージェント 2",
    });
    const ledger = await Actions.getCompletionLedger.handler(ctx, {
      item_id: itemId,
    });
    expect(ledger.totals.total).toBe(3);
    expect(ledger.totals.reported).toBe(1);
    expect(ledger.totals.unreported).toBe(2);
  });

  test("6件の実績を1つの報告がID集合で覆い、個別実績が残る（ケース6）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const titles = ["作業1", "作業2", "作業3", "作業4", "作業5", "作業6"];
    const { itemId, subtaskIds } = await createItemWithSubtasks(
      ctx,
      rawDb,
      "案件E",
      titles,
    );
    for (const id of subtaskIds) {
      await Actions.updateSubtask.handler(ctx, { id, done: true });
    }
    const rows = await completionRows(rawDb);
    const res = await Actions.registerCompletionReport.handler(ctx, {
      report_key: "test-case6",
      completion_record_ids: rows.map((r) => r.id),
      kind: "formal",
      body: "6件まとめての報告",
      author: "Muse サブエージェント 2",
    });
    expect(res.covered_count).toBe(6);
    expect(res.cache_status).toBe("updated");
    const after = await completionRows(rawDb);
    expect(after).toHaveLength(6);
    expect(after.every((r) => r.reportStatus === "reported")).toBe(true);
    // 派生キャッシュ（items.report）が台帳から作られ、元IDは
    // report_cache_state が保持する。
    const [item] = await rawDb
      .select()
      .from(schema.items)
      .where(eq(schema.items.id, itemId));
    expect(item!.report).toBe("6件まとめての報告");
    const [cacheState] = await rawDb
      .select()
      .from(schema.reportCacheState)
      .where(eq(schema.reportCacheState.itemId, itemId));
    expect(cacheState!.sourceReportId).toBe(res.report_id);
  });

  test("報告不要は理由が無ければ登録できず、理由があれば閉じる（ケース9・登録側）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { subtaskIds } = await createItemWithSubtasks(ctx, rawDb, "案件F", [
      "作業1",
    ]);
    await Actions.updateSubtask.handler(ctx, { id: subtaskIds[0]!, done: true });
    const row = (await completionRows(rawDb))[0]!;
    await expect(
      Actions.registerCompletionReport.handler(ctx, {
        report_key: "test-case9-ng",
        completion_record_ids: [row.id],
        kind: "none",
        author: "Muse サブエージェント 2",
      }),
    ).rejects.toThrow();
    const res = await Actions.registerCompletionReport.handler(ctx, {
      report_key: "test-case9-ok",
      completion_record_ids: [row.id],
      kind: "none",
      reason: "内部の検証作業で本人向け説明は不要",
      author: "Muse サブエージェント 2",
    });
    expect(res.cache_status).toBe("skipped");
    const after = (await completionRows(rawDb))[0]!;
    expect(after.reportStatus).toBe("none_declared");
    expect(after.closeKind).toBe("none");
  });

  test("存在しないID・二重カバーは拒否され、同じ report_key の再送は再生される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { subtaskIds } = await createItemWithSubtasks(ctx, rawDb, "案件G", [
      "作業1",
    ]);
    await Actions.updateSubtask.handler(ctx, { id: subtaskIds[0]!, done: true });
    const row = (await completionRows(rawDb))[0]!;
    await expect(
      Actions.registerCompletionReport.handler(ctx, {
        report_key: "test-missing",
        completion_record_ids: [99999],
        kind: "formal",
        body: "x",
        author: "Muse サブエージェント 2",
      }),
    ).rejects.toThrow();
    const first = await Actions.registerCompletionReport.handler(ctx, {
      report_key: "test-dup",
      completion_record_ids: [row.id],
      kind: "formal",
      body: "報告",
      author: "Muse サブエージェント 2",
    });
    const replay = await Actions.registerCompletionReport.handler(ctx, {
      report_key: "test-dup",
      completion_record_ids: [row.id],
      kind: "formal",
      body: "報告",
      author: "Muse サブエージェント 2",
    });
    expect(replay.replayed).toBe(true);
    expect(replay.report_id).toBe(first.report_id);
    await expect(
      Actions.registerCompletionReport.handler(ctx, {
        report_key: "test-dup-other",
        completion_record_ids: [row.id],
        kind: "formal",
        body: "別の報告",
        author: "Muse サブエージェント 2",
      }),
    ).rejects.toThrow();
    const reports = await rawDb.select().from(schema.completionReports);
    expect(reports).toHaveLength(1);
  });

  test("キャッシュ更新の失敗は正式報告の登録を止めない（ケース11）", async () => {
    const { ctx, rawDb } = await makeHarness();
    // 親案件が消えた完了実績（台帳の行だけが残った状態）を直接
    // 用意し、キャッシュの宛先が無い状況で登録する。
    const [rec] = await rawDb
      .insert(schema.completionRecords)
      .values({
        completionKey: "subtask:999999:2026-12-02T09:00:00",
        recordKind: "completion",
        subjectKind: "subtask",
        subtaskId: 999999,
        itemId: 999999,
        titleSnapshot: "親が消えた作業",
        completedAt: "2026-12-02T09:00:00",
        origin: "通常",
        reportStatus: "unlinked",
      })
      .returning({ id: schema.completionRecords.id });
    const res = await Actions.registerCompletionReport.handler(ctx, {
      report_key: "test-case11",
      completion_record_ids: [rec!.id],
      kind: "formal",
      body: "登録は通るはずの報告",
      author: "Muse サブエージェント 2",
    });
    expect(res.cache_status).toBe("failed");
    const failures = await rawDb.select().from(schema.reportCacheFailures);
    expect(failures).toHaveLength(1);
    expect(failures[0]!.reportId).toBe(res.report_id);
    const after = (await completionRows(rawDb))[0]!;
    expect(after.reportStatus).toBe("reported");
  });

  test("取り消しは行の追記だけで元の事実と報告が残り、分母から外れる（ケース14）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { itemId, subtaskIds } = await createItemWithSubtasks(ctx, rawDb, "案件H", [
      "作業1",
    ]);
    await Actions.updateSubtask.handler(ctx, { id: subtaskIds[0]!, done: true });
    const row = (await completionRows(rawDb))[0]!;
    await Actions.registerCompletionReport.handler(ctx, {
      report_key: "test-case14",
      completion_record_ids: [row.id],
      kind: "formal",
      body: "取り消される実績への報告",
      author: "Muse サブエージェント 2",
    });
    await expect(
      Actions.cancelCompletion.handler(ctx, {
        completion_record_id: row.id,
        reason: "",
        actor: "Muse サブエージェント 2",
      }),
    ).rejects.toThrow();
    const res = await Actions.cancelCompletion.handler(ctx, {
      completion_record_id: row.id,
      reason: "完了判定の誤りだったため",
      actor: "Muse サブエージェント 2",
    });
    expect(res.cancellation_record_id).toBeGreaterThan(0);
    const rows = await completionRows(rawDb);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.recordKind).toBe("completion");
    expect(rows[1]!.recordKind).toBe("cancellation");
    expect(rows[1]!.targetCompletionRecordId).toBe(row.id);
    expect(rows[1]!.cancelReason).toBe("完了判定の誤りだったため");
    const ledger = await Actions.getCompletionLedger.handler(ctx, {
      item_id: itemId,
    });
    expect(ledger.totals.total).toBe(0);
    expect(ledger.totals.cancelled).toBe(1);
    // 取り消された実績への報告には invalidated の印が付く。
    expect(ledger.reports).toHaveLength(1);
    expect(ledger.reports[0]!.invalidated).toBe(true);
    // 二重の取り消しはできない。
    await expect(
      Actions.cancelCompletion.handler(ctx, {
        completion_record_id: row.id,
        reason: "もう一度",
        actor: "Muse サブエージェント 2",
      }),
    ).rejects.toThrow();
  });

  test("台帳に無い完了は自動補記され、担当未確定の暫定レコードになる（前提6）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { subtaskIds } = await createItemWithSubtasks(ctx, rawDb, "案件I", [
      "作業1",
    ]);
    // フックを通らない完了経路（markWaitingDone 等の直接更新）を
    // 再現する：台帳を経由せず done だけを立てる。
    await rawDb
      .update(schema.subtasks)
      .set({ done: 1, endAt: "2026-12-02T08:00:00" })
      .where(eq(schema.subtasks.id, subtaskIds[0]!));
    expect(await completionRows(rawDb)).toHaveLength(0);
    const rec = await Actions.reconcileCompletionLedger.handler(ctx, {});
    expect(rec.backfilled).toBe(1);
    expect(rec.backfilled_subtask_ids).toEqual([subtaskIds[0]!]);
    const rows = await completionRows(rawDb);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.origin).toBe("補記");
    expect(rows[0]!.reportStatus).toBe("unassigned");
    // 2回目の照合では補記しない。
    const rec2 = await Actions.reconcileCompletionLedger.handler(ctx, {});
    expect(rec2.backfilled).toBe(0);
    expect(rec2.covered).toBe(1);
  });

  test("end_at の無い完了キーは固定で、照合を繰り返しても covered になる（sub 2202）", async () => {
    // キー自体が時刻に依存しないことを直接固定する。
    expect(completionKeyForSubtask(42, null)).toBe("subtask:42:no_end_at");
    expect(completionKeyForSubtask(42, null)).toBe(
      completionKeyForSubtask(42, null),
    );
    expect(completionKeyForSubtask(42, "2026-12-02T08:00:00")).toBe(
      "subtask:42:2026-12-02T08:00:00",
    );
    const { ctx, rawDb } = await makeHarness();
    const { subtaskIds } = await createItemWithSubtasks(ctx, rawDb, "案件J", [
      "作業1",
    ]);
    // end_at を持たない完了（done フラグだけ）を直接作る。
    await rawDb
      .update(schema.subtasks)
      .set({ done: 1, endAt: null })
      .where(eq(schema.subtasks.id, subtaskIds[0]!));
    const rec = await Actions.reconcileCompletionLedger.handler(ctx, {});
    expect(rec.backfilled).toBe(1);
    const rows = await completionRows(rawDb);
    expect(rows[0]!.completionKey).toBe(
      `subtask:${subtaskIds[0]!}:no_end_at`,
    );
    // 時刻が進んだ後の照合でもキーが一致し、covered になる
    // （旧実装は記録時刻キーで毎回 key_mismatch になった）。
    const rec2 = await Actions.reconcileCompletionLedger.handler(ctx, {});
    expect(rec2.backfilled).toBe(0);
    expect(rec2.covered).toBe(1);
    expect(rec2.key_mismatch_subtask_ids).toEqual([]);
  });

  test("item_id 指定の照合は、他案件の報告が200件を超えても対象案件を取りこぼさない（sub 2202）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createItemWithSubtasks(ctx, rawDb, "案件K", ["作業1"]);
    const b = await createItemWithSubtasks(ctx, rawDb, "案件L", ["作業1"]);
    await Actions.updateSubtask.handler(ctx, {
      id: a.subtaskIds[0]!,
      done: true,
    });
    const aRows = await completionRows(rawDb);
    await Actions.registerCompletionReport.handler(ctx, {
      report_key: "test-2202-item-a",
      completion_record_ids: [aRows[0]!.id],
      kind: "formal",
      body: "案件Kの報告",
      author: "Muse サブエージェント 2",
    });
    // 他案件の報告を新しい順で200件超えまで積む（対象案件の
    // 報告が全体の最新200件から押し出される状態を作る）。
    for (let i = 0; i < 205; i++) {
      await rawDb.insert(schema.completionReports).values({
        reportKey: `test-2202-filler-${i}`,
        itemId: b.itemId,
        completionIds: "[]",
        kind: "formal",
        body: "他案件の報告",
        author: "テスト",
      });
    }
    const ledger = await Actions.getCompletionLedger.handler(ctx, {
      item_id: a.itemId,
    });
    expect(ledger.totals.total).toBe(1);
    expect(ledger.totals.reported).toBe(1);
    expect(ledger.reports).toHaveLength(1);
    expect(ledger.reports[0]!.item_id).toBe(a.itemId);
  });
});
