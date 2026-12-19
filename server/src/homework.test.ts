// 宿題フラグのテスト（item 139 subtask 1019、2026-11-22、
// Codexの設計相談「宿題タグと依存関係」の導入ステップ1）。
//
// 固定する条件：
// - 宿題はステータスと独立したフラグとしてサブタスクに持つ。
//   案件の homework_default は新規サブタスクへの初期値としてだけ
//   使い、既存サブタスクへは波及しない。明示指定が初期値に優先
//   する。startWork で作るサブタスクも初期値を引き継ぐ。
// - homework_ready_at（着手可能になった時刻）は、分類が
//   startable の間だけ値を持つ。作成時点で startable なら作成時
//   に立ち、未来予定では立たない。宿題オフ・完了で下りる。
// - listHomework は未完了の宿題だけを返し、新規着手の候補を
//   ready_at の古い順に先に並べる。候補の定義は再レビュー
//   （subtask 1112）で厳密化され、「未開始で着手可能
//   （reason === "ready"）・親案件がキュー外（rank なし）・
//   手動待避でない」の3条件をすべて満たす行だけ（is_candidate
//   ／candidate_count）。順位のある案件の ready な宿題は通常の
//   キュー作業として queued_count に数える。件数
//   （candidate_count / queued_count / in_progress_count /
//   waiting_count）と待機理由（availability）、待避フラグ
//   （paused）も返す。時間の経過だけで startable になった行
//   は、保存値が無くても ready_at が開始予定ゲートから導出さ
//   れる。
// - 再々レビュー（subtask 1119）：手動待避には案件の手動
//   キュー除外（queue_exclusions）も含む。除外中の順位なし案
//   件の ready な宿題は候補に数えず、item_queue_excluded で
//   区別できる。queued_count は「ready かつ順位あり」を明示
//   的に数える。ready_at の維持では、保存前スナップショット
//   を保存が作った版（write_token）にひもづけ、別操作が割り
//   込んだ後の再試行で古い before の新規指定判定が後続操作
//   の保存時刻を上書きしない。
// - レビュー4回目（subtask 1122）：保存が作った版のトークン
//   は、保存を確定した文自身の RETURNING から取る（保存確定
//   後の別 SELECT による読み直しはしない）。保存確定直後に
//   割り込んだ後続操作のトークンを自分の保存結果として取り
//   込まず、後続操作が確定させた ready_at を古い before で
//   上書きしない。
// - レビュー5回目（subtask 1127）：着手可能な行を新たに宿題
//   へ指定する保存は、フラグと homework_ready_at（指定時刻）
//   を同じ書き込みで確定させる。フラグだけが先に確定すると、
//   維持までの間に割り込んだタイトルだけの編集が「保存前から
//   宿題で着手可能、保存時刻は未設定」と読んで、作成時刻等
//   から導出した古い時刻を保存し、それが残ってしまう。
// - レビュー6回目（subtask 1133）：新規指定の保存は、時刻の
//   判定に使った親の status と est_start_at も書き込み条件に
//   含める。操作Aが親を結果待ちと読んだ後に操作Bが結果待ち
//   を解除すると、Aは古い親状態の判定のままフラグだけを確
//   定できた（解除時点では子はまだ宿題でないため親側の維持
//   対象にも入らない）。親が変わっていれば保存は0行になっ
//   て読み直し・再判定に回り、新しい親状態で指定時刻がフ
//   ラグと同じ書き込みで確定する。
import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { eq } from "drizzle-orm";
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
    invocationId: "homework-test",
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

// 現在時刻からずらした Tokyo naive datetime 文字列。
function naiveOffset(hours: number): string {
  const d = new Date(Date.now() + hours * 3600_000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}`;
}

async function createItem(
  ctx: Ctx,
  args: { homework_default?: boolean; est_start_at?: string } = {},
) {
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title: "宿題テスト案件",
    status: null,
    homework_default: args.homework_default,
    est_start_at: args.est_start_at,
  });
  return id;
}

async function subRow(
  rawDb: Awaited<ReturnType<typeof makeHarness>>["rawDb"],
  id: number,
) {
  const rows = await rawDb
    .select()
    .from(schema.subtasks)
    .where(eq(schema.subtasks.id, id))
    .limit(1);
  return rows[0]!;
}

describe("宿題の初期値（案件→新規サブタスク）", () => {
  test("未指定なら親の homework_default を引き継ぎ、明示指定が優先する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createItem(ctx, { homework_default: true });
    const inherited = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "引き継ぐサブタスク",
    });
    expect((await subRow(rawDb, inherited.id)).isHomework).toBe(1);
    const overridden = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "明示でオフにするサブタスク",
      is_homework: false,
    });
    expect((await subRow(rawDb, overridden.id)).isHomework).toBe(0);

    const plainItemId = await createItem(ctx);
    const plain = await Actions.createSubtask.handler(ctx, {
      item_id: plainItemId,
      title: "初期値なしのサブタスク",
    });
    expect((await subRow(rawDb, plain.id)).isHomework).toBe(0);
    const flagged = await Actions.createSubtask.handler(ctx, {
      item_id: plainItemId,
      title: "明示でオンにするサブタスク",
      is_homework: true,
    });
    expect((await subRow(rawDb, flagged.id)).isHomework).toBe(1);
  });

  test("homework_default の変更は既存サブタスクへ波及しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createItem(ctx, { homework_default: true });
    const before = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "初期値オンの間に作ったサブタスク",
    });
    await Actions.updateItem.handler(ctx, {
      id: itemId,
      homework_default: false,
    });
    expect((await subRow(rawDb, before.id)).isHomework).toBe(1);
    const after = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "初期値オフの後に作ったサブタスク",
    });
    expect((await subRow(rawDb, after.id)).isHomework).toBe(0);
  });

  test("startWork で作るサブタスクも初期値を引き継ぐ", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createItem(ctx, { homework_default: true });
    const res = await Actions.startWork.handler(ctx, {
      item_id: itemId,
      people: "Muse サブエージェント 1",
      title: "着手で作るサブタスク",
      mode: "front",
    });
    expect(res.ok).toBe(true);
    if (!res.ok || res.subtask_id == null) throw new Error("startWork failed");
    expect((await subRow(rawDb, res.subtask_id)).isHomework).toBe(1);
  });
});

describe("homework_ready_at の維持", () => {
  test("作成時点で startable な宿題には立ち、未来予定では立たない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createItem(ctx);
    const ready = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "すぐ着手できる宿題",
      is_homework: true,
    });
    expect((await subRow(rawDb, ready.id)).homeworkReadyAt).not.toBeNull();
    const future = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "未来予定の宿題",
      is_homework: true,
      est_start_at: naiveOffset(2),
    });
    expect((await subRow(rawDb, future.id)).homeworkReadyAt).toBeNull();
  });

  test("宿題オフで下り、オンに戻すと立ち、完了すると一覧から消える", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createItem(ctx);
    const sub = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "切替する宿題",
      is_homework: true,
    });
    expect((await subRow(rawDb, sub.id)).homeworkReadyAt).not.toBeNull();
    await Actions.updateSubtask.handler(ctx, {
      id: sub.id,
      is_homework: false,
    });
    const off = await subRow(rawDb, sub.id);
    expect(off.isHomework).toBe(0);
    expect(off.homeworkReadyAt).toBeNull();
    await Actions.updateSubtask.handler(ctx, {
      id: sub.id,
      is_homework: true,
    });
    expect((await subRow(rawDb, sub.id)).homeworkReadyAt).not.toBeNull();
    await Actions.updateSubtask.handler(ctx, { id: sub.id, done: true });
    const list = await Actions.listHomework.handler(ctx, {});
    expect(list.entries.map((e) => e.subtask.id)).not.toContain(sub.id);
  });

  test("未来予定を外すと ready_at が立ち、中断で下りて再開で戻る", async () => {
    const { ctx, rawDb } = await makeHarness();
    // 親案件の開始予定ゲートは過去に固定しておく（サブタスクの
    // 予定で親の期間が未来へ拡張されると、分類は親ゲートでも
    // future になる＝既存の work_availability と同じ意味論）。
    const itemId = await createItem(ctx, { est_start_at: naiveOffset(-24) });
    const sub = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "予定を外す宿題",
      is_homework: true,
      est_start_at: naiveOffset(2),
    });
    expect((await subRow(rawDb, sub.id)).homeworkReadyAt).toBeNull();
    await Actions.updateSubtask.handler(ctx, {
      id: sub.id,
      est_start_at: null,
    });
    expect((await subRow(rawDb, sub.id)).homeworkReadyAt).not.toBeNull();
    // 中断・再開は開始済みが前提なので、先に開始させる。
    const started = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "中断する宿題",
      is_homework: true,
      start_at: naiveOffset(-1),
      mode: "keep",
    });
    expect((await subRow(rawDb, started.id)).homeworkReadyAt).not.toBeNull();
    await Actions.updateSubtask.handler(ctx, {
      id: started.id,
      pause_at: naiveOffset(-0.5),
    });
    expect((await subRow(rawDb, started.id)).homeworkReadyAt).toBeNull();
    await Actions.updateSubtask.handler(ctx, {
      id: started.id,
      resume_at: naiveOffset(0),
    });
    expect((await subRow(rawDb, started.id)).homeworkReadyAt).not.toBeNull();
  });
});

describe("listHomework", () => {
  test("着手可能が ready_at の古い順に先に並び、件数と待機理由が返る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createItem(ctx);
    // 候補の定義（再レビュー 中1 で厳密化）：親案件がキュー外
    // （rank なし）の ready な宿題だけが候補。createItem は順
    // 位を末尾に自動付与するので、このテストの対象はキュー外
    // に置く（候補の期待値2件は不変）。
    await rawDb
      .update(schema.items)
      .set({ rank: null })
      .where(eq(schema.items.id, itemId));
    const older = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "古い宿題",
      is_homework: true,
    });
    const newer = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "新しい宿題",
      is_homework: true,
    });
    const blocked = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "確認待ちの宿題",
      is_homework: true,
      waiting_role: "confirmation",
    });
    const notHomework = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "宿題ではないサブタスク",
    });
    // ready_at の前後を人為的に入れ替えて、並びが作成順ではなく
    // ready_at 順であることを固定する。
    await rawDb
      .update(schema.subtasks)
      .set({ homeworkReadyAt: naiveOffset(-5) })
      .where(eq(schema.subtasks.id, newer.id));
    await rawDb
      .update(schema.subtasks)
      .set({ homeworkReadyAt: naiveOffset(-1) })
      .where(eq(schema.subtasks.id, older.id));

    const list = await Actions.listHomework.handler(ctx, {});
    expect(list.candidate_count).toBe(2);
    expect(list.queued_count).toBe(0);
    expect(list.in_progress_count).toBe(0);
    expect(list.waiting_count).toBe(1);
    expect(list.entries.map((e) => e.subtask.id)).toEqual([
      newer.id,
      older.id,
      blocked.id,
    ]);
    expect(list.entries.map((e) => e.subtask.id)).not.toContain(
      notHomework.id,
    );
    const blockedEntry = list.entries.find((e) => e.subtask.id === blocked.id)!;
    expect(blockedEntry.availability.category).toBe("blocked");
    expect(blockedEntry.availability.reason).toBe("confirmation_role");
    expect(blockedEntry.ready_at).toBeNull();
    expect(blockedEntry.item_id).toBe(itemId);
  });

  test("時間の経過だけで startable になった行は ready_at がゲートから導出される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createItem(ctx);
    const sub = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "ゲートを過ぎた宿題",
      is_homework: true,
    });
    // 書き込みを経ずに時刻だけが進んだ状態を再現する：保存値は
    // 無く、開始予定ゲートは作成時刻より後・現在より前にある。
    const gate = naiveOffset(-1);
    await rawDb
      .update(schema.subtasks)
      .set({
        homeworkReadyAt: null,
        estStartAt: gate,
        createdAt: new Date(Date.now() - 3 * 3600_000),
      })
      .where(eq(schema.subtasks.id, sub.id));
    const list = await Actions.listHomework.handler(ctx, {});
    const entry = list.entries.find((e) => e.subtask.id === sub.id)!;
    expect(entry.availability.category).toBe("startable");
    expect(entry.ready_at).toBe(gate);
  });
});

describe("完成品レビューの指摘修正（中1〜中3、2026-11-22）", () => {
  test("中1：開始済みの宿題は候補に数えず、一覧には作業中として残る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createItem(ctx, { est_start_at: naiveOffset(-24) });
    const ready = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "未着手の宿題",
      is_homework: true,
    });
    const started = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "開始済みの宿題",
      is_homework: true,
      start_at: naiveOffset(-1),
      mode: "keep",
    });
    const paused = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "中断中の宿題",
      is_homework: true,
      start_at: naiveOffset(-2),
      mode: "keep",
    });
    await Actions.updateSubtask.handler(ctx, {
      id: paused.id,
      pause_at: naiveOffset(-0.5),
    });
    expect((await subRow(rawDb, started.id)).startAt).not.toBeNull();
    // 候補の定義（再レビュー 中1 で厳密化）：キュー外の案件の
    // ready な宿題だけが候補。開始済み行の作成には順位が要る
    // ため、材料が揃ったここで案件をキュー外へ移す（候補の期
    // 待値1件は不変）。
    await rawDb
      .update(schema.items)
      .set({ rank: null })
      .where(eq(schema.items.id, itemId));

    const list = await Actions.listHomework.handler(ctx, {});
    // 候補は未着手で条件の揃った1件だけ。開始済みは作業中として
    // 別枠、中断中（手動待避）は待機中に入る。
    expect(list.candidate_count).toBe(1);
    expect(list.queued_count).toBe(0);
    expect(list.in_progress_count).toBe(1);
    expect(list.waiting_count).toBe(1);
    expect(list.entries.map((e) => e.subtask.id)).toEqual([
      ready.id,
      started.id,
      paused.id,
    ]);
    const startedEntry = list.entries.find((e) => e.subtask.id === started.id)!;
    expect(startedEntry.availability.category).toBe("startable");
    expect(startedEntry.availability.reason).toBe("already_started");
    const pausedEntry = list.entries.find((e) => e.subtask.id === paused.id)!;
    expect(pausedEntry.availability.reason).toBe("paused");
    expect(pausedEntry.ready_at).toBeNull();
    // 候補フラグと待避フラグ（再レビュー 中1）：見張りが応答だ
    // けで候補と待避を区別できる。
    const readyEntry = list.entries.find((e) => e.subtask.id === ready.id)!;
    expect(readyEntry.is_candidate).toBe(true);
    expect(readyEntry.paused).toBe(false);
    expect(startedEntry.is_candidate).toBe(false);
    expect(pausedEntry.is_candidate).toBe(false);
    expect(pausedEntry.paused).toBe(true);
  });

  test("中2：時間経過で着手可能になった宿題を編集しても ready_at は編集時刻にずれない", async () => {
    const { ctx, rawDb } = await makeHarness();
    // 親ゲートは過去に固定（中3のテストと同じ流儀）。
    const itemId = await createItem(ctx, { est_start_at: naiveOffset(-24) });
    const sub = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "ゲートを過ぎた宿題",
      is_homework: true,
    });
    // 書き込みを経ずに時刻だけが進んだ状態：保存値は無く、開始
    // 予定ゲート（1時間前）を過ぎて startable になっている。実
    // 効値はゲートの時刻。
    const gate = naiveOffset(-1);
    await rawDb
      .update(schema.subtasks)
      .set({
        homeworkReadyAt: null,
        estStartAt: gate,
        createdAt: new Date(Date.now() - 3 * 3600_000),
      })
      .where(eq(schema.subtasks.id, sub.id));
    // タイトルだけの編集（分類には影響しない保存）。
    await Actions.updateSubtask.handler(ctx, {
      id: sub.id,
      title: "ゲートを過ぎた宿題（改題）",
    });
    // 保存値は編集時刻ではなく、着手可能になったゲート時刻で
    // 埋まる（ずれる前の実効値が保持される）。
    expect((await subRow(rawDb, sub.id)).homeworkReadyAt).toBe(gate);
  });

  test("中3：親のステータス・開始予定の変更で子の ready_at が下り、解除で立て直される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createItem(ctx);
    const sub = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "親の状態に追随する宿題",
      is_homework: true,
    });
    // 「10時から着手可能だった」状態を再現する：保存値を過去の
    // 既知の時刻に固定する（解除時の立て直しが現在時刻になるこ
    // とと区別するため）。
    const initial = naiveOffset(-5);
    await rawDb
      .update(schema.subtasks)
      .set({ homeworkReadyAt: initial })
      .where(eq(schema.subtasks.id, sub.id));
    expect((await subRow(rawDb, sub.id)).homeworkReadyAt).toBe(initial);

    // 親が結果待ちになると、子の保存値も下りる（復活しない）。
    await Actions.updateItem.handler(ctx, {
      id: itemId,
      status: "結果待ち",
    });
    expect((await subRow(rawDb, sub.id)).homeworkReadyAt).toBeNull();
    const waitingList = await Actions.listHomework.handler(ctx, {});
    const waitingEntry = waitingList.entries.find(
      (e) => e.subtask.id === sub.id,
    )!;
    expect(waitingEntry.availability.reason).toBe("item_result_waiting");
    expect(waitingEntry.ready_at).toBeNull();

    // 解除すると、その時点の条件で立て直される（古い時刻は戻ら
    // ない）。
    await Actions.updateItem.handler(ctx, { id: itemId, status: null });
    const restored = (await subRow(rawDb, sub.id)).homeworkReadyAt;
    expect(restored).not.toBeNull();
    expect(restored).not.toBe(initial);

    // 親の開始予定を未来へ動かしても下り、過去へ戻すと立つ。
    await Actions.updateItem.handler(ctx, {
      id: itemId,
      est_start_at: naiveOffset(2),
    });
    expect((await subRow(rawDb, sub.id)).homeworkReadyAt).toBeNull();
    await Actions.updateItem.handler(ctx, {
      id: itemId,
      est_start_at: naiveOffset(-1),
    });
    expect((await subRow(rawDb, sub.id)).homeworkReadyAt).not.toBeNull();
  });
});

// 維持書き込みの競合を再現するハーネス（再レビュー 中4）：
// ctx.db() が返す drizzle DB を Proxy で包み、
// homeworkReadyAt を書く UPDATE の実行直前に干渉書き込みを
// 1回差し込む（queueStartRace.test.ts のバッチ干渉と同じ発
// 想。維持処理はバッチではなく通常の UPDATE を使うため、ビ
// ルダーの set() で対象を見分けて包む）。
async function makeInterferenceHarness() {
  const client = createClient({ url: ":memory:" });
  const dir = join(import.meta.dir, "../../drizzle");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const f of files) {
    await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
  }
  const rawDb = drizzle(client, { schema });

  let interfere: (() => Promise<void>) | null = null;

  function wrapUpdateBuilder<T extends object>(
    builder: T,
    state: { isMaintainWrite: boolean } = { isMaintainWrite: false },
  ): T {
    const proxy = new Proxy(builder, {
      get(target, prop) {
        if (prop === "then") {
          return (onFulfilled: unknown, onRejected: unknown) =>
            (async () => {
              if (state.isMaintainWrite && interfere) {
                const run = interfere;
                interfere = null;
                await run();
              }
              return await target;
            })().then(
              onFulfilled as (v: unknown) => unknown,
              onRejected as (e: unknown) => unknown,
            );
        }
        const value = (target as unknown as Record<PropertyKey, unknown>)[
          prop
        ];
        if (typeof value === "function") {
          return (...args: unknown[]) => {
            if (
              prop === "set" &&
              args[0] != null &&
              typeof args[0] === "object" &&
              "homeworkReadyAt" in (args[0] as Record<string, unknown>)
            ) {
              state.isMaintainWrite = true;
            }
            const result = (value as (...a: unknown[]) => unknown).apply(
              target,
              args,
            );
            if (result === target) return proxy;
            // returning() などは別オブジェクトを返すため、ビルダー
            // （then を持つオブジェクト）は同じ状態のまま包み直す。
            if (
              result != null &&
              typeof result === "object" &&
              typeof (result as { then?: unknown }).then === "function"
            ) {
              return wrapUpdateBuilder(result as object, state);
            }
            return result;
          };
        }
        return value;
      },
    });
    return proxy as T;
  }

  const wrappedDb = new Proxy(rawDb, {
    get(target, prop) {
      if (prop === "update") {
        return (table: unknown) => {
          const builder = (target.update as (t: never) => object)(
            table as never,
          );
          return table === schema.subtasks
            ? wrapUpdateBuilder(builder)
            : builder;
        };
      }
      const value = (target as unknown as Record<PropertyKey, unknown>)[prop];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const ctx = {
    db: () => wrappedDb,
    slug: "jin-bu-bodo",
    invocationId: "homework-race-test",
    spaceDir: "/tmp",
    blobs: undefined,
    invalidateQueries: () => {},
    agent: { spawnTask: async () => {} },
    executePrivileged: async () => {
      throw new Error("privileged unavailable in tests");
    },
  } as unknown as Ctx;
  return {
    ctx,
    rawDb,
    interfereOnce(run: () => Promise<void>) {
      interfere = run;
    },
  };
}

// 保存確定直後の競合窓を再現するハーネス（レビュー4回目、
// subtask 1122）：ctx.db() が返す drizzle DB を Proxy で包
// み、宿題フラグ（isHomework）を書く UPDATE（＝操作Aの保存
// 文）が実行を終えた直後に干渉書き込みを1回差し込む。
// makeInterferenceHarness が「維持の書き込み直前」に割り込
// むのに対し、こちらは「保存の確定から、保存が作った版の
// トークンを取得するまで」の窓に割り込む。1119 の実装は保
// 存確定後に別 SELECT でトークンを読み直していたため、この
// 窓で割り込んだ操作Bのトークンを自分の保存結果として取り
// 込めた。保存文自身の RETURNING からトークンを取る実装で
// は、AのトークンはBの書き込みで進んだ行のトークンと一致
// しない。
async function makeSaveWindowHarness() {
  const client = createClient({ url: ":memory:" });
  const dir = join(import.meta.dir, "../../drizzle");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const f of files) {
    await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
  }
  const rawDb = drizzle(client, { schema });

  let interfere: (() => Promise<void>) | null = null;

  function wrapUpdateBuilder<T extends object>(
    builder: T,
    state: { isSaveWrite: boolean } = { isSaveWrite: false },
  ): T {
    const proxy = new Proxy(builder, {
      get(target, prop) {
        if (prop === "then") {
          return (onFulfilled: unknown, onRejected: unknown) =>
            (async () => {
              // まず保存文自身を実行し終えてから割り込む（窓は
              // 「確定の後・トークン取得の前」）。
              const result = await target;
              if (state.isSaveWrite && interfere) {
                const run = interfere;
                interfere = null;
                await run();
              }
              return result;
            })().then(
              onFulfilled as (v: unknown) => unknown,
              onRejected as (e: unknown) => unknown,
            );
        }
        const value = (target as unknown as Record<PropertyKey, unknown>)[
          prop
        ];
        if (typeof value === "function") {
          return (...args: unknown[]) => {
            if (
              prop === "set" &&
              args[0] != null &&
              typeof args[0] === "object" &&
              "isHomework" in (args[0] as Record<string, unknown>)
            ) {
              state.isSaveWrite = true;
            }
            const result = (value as (...a: unknown[]) => unknown).apply(
              target,
              args,
            );
            if (result === target) return proxy;
            if (
              result != null &&
              typeof result === "object" &&
              typeof (result as { then?: unknown }).then === "function"
            ) {
              return wrapUpdateBuilder(result as object, state);
            }
            return result;
          };
        }
        return value;
      },
    });
    return proxy as T;
  }

  const wrappedDb = new Proxy(rawDb, {
    get(target, prop) {
      if (prop === "update") {
        return (table: unknown) => {
          const builder = (target.update as (t: never) => object)(
            table as never,
          );
          return table === schema.subtasks
            ? wrapUpdateBuilder(builder)
            : builder;
        };
      }
      const value = (target as unknown as Record<PropertyKey, unknown>)[prop];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const ctx = {
    db: () => wrappedDb,
    slug: "jin-bu-bodo",
    invocationId: "homework-save-window-test",
    spaceDir: "/tmp",
    blobs: undefined,
    invalidateQueries: () => {},
    agent: { spawnTask: async () => {} },
    executePrivileged: async () => {
      throw new Error("privileged unavailable in tests");
    },
  } as unknown as Ctx;
  return {
    ctx,
    rawDb,
    interfereAfterSaveOnce(run: () => Promise<void>) {
      interfere = run;
    },
  };
}

describe("再レビューの指摘修正（中1〜中4、subtask 1112、2026-11-22）", () => {
  test("中1：順位のある案件の ready な宿題は候補ではなくキュー内として数える", async () => {
    const { ctx, rawDb } = await makeHarness();
    const rankedItemId = await createItem(ctx);
    const queuedSub = await Actions.createSubtask.handler(ctx, {
      item_id: rankedItemId,
      title: "キュー内の宿題",
      is_homework: true,
    });
    const freeItemId = await createItem(ctx);
    await rawDb
      .update(schema.items)
      .set({ rank: null })
      .where(eq(schema.items.id, freeItemId));
    const candidateSub = await Actions.createSubtask.handler(ctx, {
      item_id: freeItemId,
      title: "キュー外の宿題",
      is_homework: true,
    });
    const pausedSub = await Actions.createSubtask.handler(ctx, {
      item_id: freeItemId,
      title: "待避中の宿題",
      is_homework: true,
    });
    await rawDb
      .update(schema.subtasks)
      .set({ startAt: naiveOffset(-2), pausedAt: naiveOffset(-0.5) })
      .where(eq(schema.subtasks.id, pausedSub.id));

    const list = await Actions.listHomework.handler(ctx, {});
    // 候補はキュー外の ready な1件だけ。キュー内の ready は通
    // 常のキュー作業（queued）、待避中は待機中に入り、4件数
    // の合計が全件と一致する。
    expect(list.candidate_count).toBe(1);
    expect(list.queued_count).toBe(1);
    expect(list.in_progress_count).toBe(0);
    expect(list.waiting_count).toBe(1);
    expect(list.entries.map((e) => e.subtask.id)).toEqual([
      candidateSub.id,
      queuedSub.id,
      pausedSub.id,
    ]);
    const queuedEntry = list.entries.find(
      (e) => e.subtask.id === queuedSub.id,
    )!;
    expect(queuedEntry.availability.reason).toBe("ready");
    expect(queuedEntry.is_candidate).toBe(false);
    expect(queuedEntry.item_rank).not.toBeNull();
    const candidateEntry = list.entries.find(
      (e) => e.subtask.id === candidateSub.id,
    )!;
    expect(candidateEntry.is_candidate).toBe(true);
    expect(candidateEntry.paused).toBe(false);
    const pausedEntry = list.entries.find(
      (e) => e.subtask.id === pausedSub.id,
    )!;
    expect(pausedEntry.paused).toBe(true);
    expect(pausedEntry.is_candidate).toBe(false);
  });

  test("中2：通常タスクを初めて宿題にした時は、作成時刻やゲートへさかのぼらず指定時刻が立つ", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createItem(ctx, { est_start_at: naiveOffset(-24) });
    const sub = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "後から宿題にするサブタスク",
    });
    expect((await subRow(rawDb, sub.id)).isHomework).toBe(0);
    // 作成は3時間前・自身の開始ゲートは1時間前に置き、保存前
    // から分類は startable だった状態にする（従来の保持条件
    // だけだとゲート時刻へさかのぼってしまう材料）。
    const gate = naiveOffset(-1);
    await rawDb
      .update(schema.subtasks)
      .set({
        createdAt: new Date(Date.now() - 3 * 3600_000),
        estStartAt: gate,
      })
      .where(eq(schema.subtasks.id, sub.id));
    await Actions.updateSubtask.handler(ctx, {
      id: sub.id,
      is_homework: true,
    });
    const flagged = (await subRow(rawDb, sub.id)).homeworkReadyAt;
    expect(flagged).not.toBeNull();
    // さかのぼり（ゲート時刻の保持）ではなく、指定した現在時
    // 刻が立つ。
    expect(flagged! > gate).toBe(true);

    // オフ→オンの再指定も同じ扱い：再指定の時点が立つ。
    await Actions.updateSubtask.handler(ctx, {
      id: sub.id,
      is_homework: false,
    });
    expect((await subRow(rawDb, sub.id)).homeworkReadyAt).toBeNull();
    await Actions.updateSubtask.handler(ctx, {
      id: sub.id,
      is_homework: true,
    });
    const reflagged = (await subRow(rawDb, sub.id)).homeworkReadyAt;
    expect(reflagged).not.toBeNull();
    expect(reflagged! > gate).toBe(true);
  });

  test("中3：expand で親の開始予定が前倒しされると、既存の宿題にも ready_at が立つ", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createItem(ctx, { est_start_at: naiveOffset(3) });
    const homework = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "親ゲート待ちの宿題",
      is_homework: true,
    });
    // 親の開始予定（3時間後）がゲートになり、作成時点では立
    // たない。
    expect((await subRow(rawDb, homework.id)).homeworkReadyAt).toBeNull();

    // より早い開始予定のサブタスクを追加すると、親の期間が前
    // へ広がり（expandItemToSubtasks は updateItem を通らな
    // い）、親ゲートは過去になる。
    await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "早い開始予定のサブタスク",
      est_start_at: naiveOffset(-1),
    });
    const itemRows = await rawDb
      .select()
      .from(schema.items)
      .where(eq(schema.items.id, itemId))
      .limit(1);
    expect(itemRows[0]!.estStartAt).not.toBeNull();
    expect(itemRows[0]!.estStartAt! < naiveOffset(0)).toBe(true);
    // 既存の宿題はこの時点で着手可能になり、保存値も立つ（読
    // み取り側の導出任せにしない）。立つ時刻は前倒し後のゲー
    // ト（1時間前）へさかのぼらず、この保存の現在時刻。
    const readyAt = (await subRow(rawDb, homework.id)).homeworkReadyAt;
    expect(readyAt).not.toBeNull();
    expect(readyAt! > naiveOffset(-1)).toBe(true);
  });

  test("中4：維持の読み取り後に親ゲートが戻されても、古い計算で ready_at を消さない", async () => {
    const { ctx, rawDb, interfereOnce } =
      await makeInterferenceHarness();
    const itemId = await createItem(ctx);
    const sub = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "競合する宿題",
      is_homework: true,
    });
    const initial = naiveOffset(-5);
    await rawDb
      .update(schema.subtasks)
      .set({ homeworkReadyAt: initial })
      .where(eq(schema.subtasks.id, sub.id));

    // 親の開始予定を未来へ動かす保存の最中、維持処理が「未来
    // ゲート＝消す」と読み取ってから書き込むまでの間に、別操
    // 作がゲートを過去へ戻す。条件付き更新なら消去は成立せ
    // ず、最新状態（着手可能）から計算し直して保存値が保たれ
    // る。条件なしの更新だと古い計算の null で上書きされる。
    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ estStartAt: naiveOffset(-1) })
        .where(eq(schema.items.id, itemId));
    });
    await Actions.updateItem.handler(ctx, {
      id: itemId,
      est_start_at: naiveOffset(3),
    });
    expect((await subRow(rawDb, sub.id)).homeworkReadyAt).toBe(initial);
  });
});

describe("再々レビューの指摘修正（中1・中2、subtask 1119、2026-11-23）", () => {
  test("中1：手動キュー除外中の順位なし案件の ready な宿題は候補に数えず、queued にも混ざらない", async () => {
    const { ctx, rawDb } = await makeHarness();
    // 順位なし・手動キュー除外中の案件。paused（作業の中断）
    // とは別の待避状態で、分類は ready のまま。
    const excludedItemId = await createItem(ctx);
    await rawDb
      .update(schema.items)
      .set({ rank: null })
      .where(eq(schema.items.id, excludedItemId));
    const excludedSub = await Actions.createSubtask.handler(ctx, {
      item_id: excludedItemId,
      title: "除外中の宿題",
      is_homework: true,
    });
    await Actions.setQueueExcluded.handler(ctx, {
      id: excludedItemId,
      excluded: true,
    });
    // 順位あり・除外中の案件（除外は順位を書き換えない）。
    // queued は「ready かつ順位あり」を明示的に数えるため、
    // こちらはキュー内に数える。
    const rankedItemId = await createItem(ctx);
    const rankedSub = await Actions.createSubtask.handler(ctx, {
      item_id: rankedItemId,
      title: "順位あり除外中の宿題",
      is_homework: true,
    });
    await Actions.setQueueExcluded.handler(ctx, {
      id: rankedItemId,
      excluded: true,
    });
    // 通常の候補（順位なし・除外なし）。
    const freeItemId = await createItem(ctx);
    await rawDb
      .update(schema.items)
      .set({ rank: null })
      .where(eq(schema.items.id, freeItemId));
    const candidateSub = await Actions.createSubtask.handler(ctx, {
      item_id: freeItemId,
      title: "通常の宿題",
      is_homework: true,
    });

    const list = await Actions.listHomework.handler(ctx, {});
    expect(list.candidate_count).toBe(1);
    expect(list.queued_count).toBe(1);
    expect(list.in_progress_count).toBe(0);
    expect(list.waiting_count).toBe(1);
    // 並び：候補→キュー内→待機（除外中の順位なし ready は待機側）。
    expect(list.entries.map((e) => e.subtask.id)).toEqual([
      candidateSub.id,
      rankedSub.id,
      excludedSub.id,
    ]);
    const excludedEntry = list.entries.find(
      (e) => e.subtask.id === excludedSub.id,
    )!;
    expect(excludedEntry.availability.reason).toBe("ready");
    expect(excludedEntry.item_queue_excluded).toBe(true);
    expect(excludedEntry.is_candidate).toBe(false);
    const rankedEntry = list.entries.find(
      (e) => e.subtask.id === rankedSub.id,
    )!;
    expect(rankedEntry.item_queue_excluded).toBe(true);
    expect(rankedEntry.is_candidate).toBe(false);
    const candidateEntry = list.entries.find(
      (e) => e.subtask.id === candidateSub.id,
    )!;
    expect(candidateEntry.item_queue_excluded).toBe(false);
    expect(candidateEntry.is_candidate).toBe(true);

    // 除外を解除すると候補に戻る。
    await Actions.setQueueExcluded.handler(ctx, {
      id: excludedItemId,
      excluded: false,
    });
    const list2 = await Actions.listHomework.handler(ctx, {});
    expect(list2.candidate_count).toBe(2);
    expect(list2.queued_count).toBe(1);
    expect(list2.waiting_count).toBe(0);
  });

  test("中2：維持の再試行で、後続操作が保存した ready_at を古い before で上書きしない", async () => {
    const { ctx, rawDb, interfereOnce } =
      await makeInterferenceHarness();
    const itemId = await createItem(ctx);
    const sub = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "競合する新規宿題",
    });
    expect((await subRow(rawDb, sub.id)).isHomework).toBe(0);

    // 操作A（この updateSubtask）が宿題に指定して維持に入っ
    // た後、維持の書き込み直前に操作Bが「宿題を外して再指
    // 定」し直し、Bの維持が保存した時刻（2時間前とする）が
    // 行に入る。Aの最初の書き込みは照合で止まり、再試行では
    // 最新行から計算し直す。古い before の「新規指定」判定
    // のまま再計算時刻を書くと、Bの時刻が上書きされてしま
    // う（版トークンで before を保存直後の版にひもづけ、進
    // んだ行では before を使わないことで防ぐ）。
    const bTime = naiveOffset(-2);
    interfereOnce(async () => {
      await rawDb
        .update(schema.subtasks)
        .set({ isHomework: 1, homeworkReadyAt: bTime })
        .where(eq(schema.subtasks.id, sub.id));
    });
    await Actions.updateSubtask.handler(ctx, {
      id: sub.id,
      is_homework: true,
    });
    expect((await subRow(rawDb, sub.id)).homeworkReadyAt).toBe(bTime);
  });
});

describe("レビュー4回目の指摘修正（中、subtask 1122、2026-11-23）", () => {
  test("中：保存確定直後に割り込んだ後続操作のトークンを、自分の保存結果として取り込まない", async () => {
    const { ctx, rawDb, interfereAfterSaveOnce } =
      await makeSaveWindowHarness();
    const itemId = await createItem(ctx);
    const sub = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "競合する新規宿題（確定直後の窓）",
    });
    expect((await subRow(rawDb, sub.id)).isHomework).toBe(0);

    // 操作A（この updateSubtask）が宿題フラグをオンにして保
    // 存を確定した直後、維持処理が始まる前に、操作Bが「宿題
    // を外して再指定」し直し、Bの維持が保存した時刻（2時間
    // 前とする）を行に確定させる。1119 の実装では、Aは保存
    // 確定後に別 SELECT で write_token を読み直していたた
    // め、この窓でBのトークンを自分の保存結果として取り込
    // み、維持でトークンが一致して古い before の「新規指定」
    // 判定が通り、Bの時刻を再計算時刻で上書きできた。保存文
    // 自身の RETURNING からトークンを取る実装では、Aのトー
    // クンはBの書き込みで進んだ行のトークンと一致せず、
    // before は使われないため、Bの保存時刻が保たれる。
    const bTime = naiveOffset(-2);
    interfereAfterSaveOnce(async () => {
      await rawDb
        .update(schema.subtasks)
        .set({ isHomework: 0, homeworkReadyAt: null })
        .where(eq(schema.subtasks.id, sub.id));
      await rawDb
        .update(schema.subtasks)
        .set({ isHomework: 1, homeworkReadyAt: bTime })
        .where(eq(schema.subtasks.id, sub.id));
    });
    await Actions.updateSubtask.handler(ctx, {
      id: sub.id,
      is_homework: true,
    });
    expect((await subRow(rawDb, sub.id)).homeworkReadyAt).toBe(bTime);
  });
});

// 親の状態変更が宿題指定の保存に重なる競合を再現するハー
// ネス（レビュー6回目、subtask 1133）：ctx.db() が返す
// drizzle DB を Proxy で包み、宿題フラグ（isHomework）を書
// く UPDATE（＝操作Aの保存文）について、実行直前（Aが親を
// 読んだ後・保存が着地する前）に干渉を1回、着地直後（Aの
// 維持処理が始まる前）にもう1回、差し込めるようにする。
// 着地直後の干渉は、保存文が実際に書けた場合（RETURNING
// の行数 > 0）だけ発火させる：親条件で止まった試行（0行）
// ではまだフラグが確定していないため、その窓は存在しない。
async function makeParentRaceHarness() {
  const client = createClient({ url: ":memory:" });
  const dir = join(import.meta.dir, "../../drizzle");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const f of files) {
    await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
  }
  const rawDb = drizzle(client, { schema });

  let interfereBeforeSave: (() => Promise<void>) | null = null;
  let interfereAfterSave: (() => Promise<void>) | null = null;

  function wrapUpdateBuilder<T extends object>(
    builder: T,
    state: { isSaveWrite: boolean } = { isSaveWrite: false },
  ): T {
    const proxy = new Proxy(builder, {
      get(target, prop) {
        if (prop === "then") {
          return (onFulfilled: unknown, onRejected: unknown) =>
            (async () => {
              if (state.isSaveWrite && interfereBeforeSave) {
                const run = interfereBeforeSave;
                interfereBeforeSave = null;
                await run();
              }
              const result = await target;
              if (
                state.isSaveWrite &&
                interfereAfterSave &&
                Array.isArray(result) &&
                result.length > 0
              ) {
                const run = interfereAfterSave;
                interfereAfterSave = null;
                await run();
              }
              return result;
            })().then(
              onFulfilled as (v: unknown) => unknown,
              onRejected as (e: unknown) => unknown,
            );
        }
        const value = (target as unknown as Record<PropertyKey, unknown>)[
          prop
        ];
        if (typeof value === "function") {
          return (...args: unknown[]) => {
            if (
              prop === "set" &&
              args[0] != null &&
              typeof args[0] === "object" &&
              "isHomework" in (args[0] as Record<string, unknown>)
            ) {
              state.isSaveWrite = true;
            }
            const result = (value as (...a: unknown[]) => unknown).apply(
              target,
              args,
            );
            if (result === target) return proxy;
            if (
              result != null &&
              typeof result === "object" &&
              typeof (result as { then?: unknown }).then === "function"
            ) {
              return wrapUpdateBuilder(result as object, state);
            }
            return result;
          };
        }
        return value;
      },
    });
    return proxy as T;
  }

  const wrappedDb = new Proxy(rawDb, {
    get(target, prop) {
      if (prop === "update") {
        return (table: unknown) => {
          const builder = (target.update as (t: never) => object)(
            table as never,
          );
          return table === schema.subtasks
            ? wrapUpdateBuilder(builder)
            : builder;
        };
      }
      const value = (target as unknown as Record<PropertyKey, unknown>)[prop];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const ctx = {
    db: () => wrappedDb,
    slug: "jin-bu-bodo",
    invocationId: "homework-parent-race-test",
    spaceDir: "/tmp",
    blobs: undefined,
    invalidateQueries: () => {},
    agent: { spawnTask: async () => {} },
    executePrivileged: async () => {
      throw new Error("privileged unavailable in tests");
    },
  } as unknown as Ctx;
  return {
    ctx,
    rawDb,
    interfereBeforeSaveOnce(run: () => Promise<void>) {
      interfereBeforeSave = run;
    },
    interfereAfterSaveOnce(run: () => Promise<void>) {
      interfereAfterSave = run;
    },
  };
}

describe("レビュー5回目の指摘修正（中、subtask 1127、2026-11-23）", () => {
  test("中：宿題指定の確定直後にタイトルだけ編集されても、ready_at は指定時刻のままで過去へさかのぼらない", async () => {
    const { ctx, rawDb, interfereAfterSaveOnce } =
      await makeSaveWindowHarness();
    const itemId = await createItem(ctx);
    const sub = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "前から着手できた通常タスク",
    });
    expect((await subRow(rawDb, sub.id)).isHomework).toBe(0);
    // 以前から着手可能だった行として、作成時刻を3日前にさか
    // のぼらせる。維持側の導出（作成時刻と開始ゲートのうち最
    // も遅いもの）が効くと、ready_at はこの古い時刻になって
    // しまう。
    await rawDb
      .update(schema.subtasks)
      .set({ createdAt: new Date(Date.now() - 72 * 3600_000) })
      .where(eq(schema.subtasks.id, sub.id));

    // 操作A（この updateSubtask）が宿題フラグをオンにして保
    // 存を確定した直後、Aの維持処理が始まる前に、操作Bがタ
    // イトルだけを編集する（実際の updateSubtask を通す）。
    // フラグだけが先に確定する実装では、Bは「保存前から宿題
    // で着手可能、保存時刻は未設定」と読み、Bの維持が作成時
    // 刻から導出した古い時刻（3日前）を保存する。Aの維持は
    // トークンの前進を検知して before を使わないため、その
    // 古い時刻が残り、宿題候補が指定前から待っていた扱いに
    // なる。フラグと時刻を同じ書き込みで確定させる実装で
    // は、Bの維持は保存済みの指定時刻を保持する分岐で拾う
    // ため、指定時刻がそのまま残る。
    interfereAfterSaveOnce(async () => {
      await Actions.updateSubtask.handler(ctx, {
        id: sub.id,
        title: "割り込みで編集されたタイトル",
      });
    });
    const windowStart = naiveOffset(0);
    await Actions.updateSubtask.handler(ctx, {
      id: sub.id,
      is_homework: true,
    });
    const windowEnd = naiveOffset(0);

    const row = await subRow(rawDb, sub.id);
    expect(row.isHomework).toBe(1);
    // Bのタイトル編集自体は着地している。
    expect(row.title).toBe("割り込みで編集されたタイトル");
    // ready_at は導出された古い時刻ではなく、Aの指定が確定
    // した窓の中の時刻である。
    expect(row.homeworkReadyAt).not.toBeNull();
    expect(row.homeworkReadyAt! >= windowStart).toBe(true);
    expect(row.homeworkReadyAt! <= windowEnd).toBe(true);
  });
});

describe("レビュー6回目の指摘修正（中、subtask 1133、2026-11-23）", () => {
  test("中：親の読み取り後に結果待ちが解除されても、宿題指定の時刻は保たれる（親の読み取り → 結果待ち解除 → 宿題指定の保存 → タイトル編集）", async () => {
    const { ctx, rawDb, interfereBeforeSaveOnce, interfereAfterSaveOnce } =
      await makeParentRaceHarness();
    const itemId = await createItem(ctx);
    const sub = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "親が結果待ちの間の通常タスク",
    });
    expect((await subRow(rawDb, sub.id)).isHomework).toBe(0);
    // 以前からある行として作成時刻を3日前にさかのぼらせる。
    // 維持側の導出（作成時刻と開始ゲートのうち最も遅いもの）
    // が効くと、ready_at はこの古い時刻になってしまう。
    await rawDb
      .update(schema.subtasks)
      .set({ createdAt: new Date(Date.now() - 72 * 3600_000) })
      .where(eq(schema.subtasks.id, sub.id));
    // 親は結果待ち。操作Aはこの状態を読んで宿題指定の判定を
    // する。
    await Actions.updateItem.handler(ctx, {
      id: itemId,
      status: "結果待ち",
    });

    // 操作B：Aが親を読んだ後、Aの保存が着地する前に、結果待
    // ちを解除する。この時点では子はまだ宿題でないため、親側
    // の維持（maintainHomeworkReadyAtForItemChildren）は子の
    // ready_at を立てない。
    interfereBeforeSaveOnce(async () => {
      await Actions.updateItem.handler(ctx, { id: itemId, status: null });
    });
    // 操作C：Aの保存が着地した直後、Aの維持処理が始まる前
    // に、タイトルだけを編集する（実際の updateSubtask を通
    // す）。親条件のない実装では、Aは古い親状態の判定（着手
    // 可能でない）のままフラグだけを確定するため、Cは「保存
    // 前から宿題で着手可能、保存時刻は未設定」と読み、Cの維
    // 持が作成時刻から導出した古い時刻（3日前）を保存し、A
    // の維持はトークンの前進で before を使わないため、その
    // 古い時刻が残る。親条件つきの実装では、Aの最初の保存は
    // 親の変化で0行になり、読み直した新しい親状態（結果待
    // ち解除済み）で再判定して、指定時刻がフラグと同じ書き
    // 込みで確定する。Cの維持は保存済みの指定時刻を保持す
    // る分岐で拾うため、指定時刻がそのまま残る。
    interfereAfterSaveOnce(async () => {
      await Actions.updateSubtask.handler(ctx, {
        id: sub.id,
        title: "割り込みで編集されたタイトル",
      });
    });
    const windowStart = naiveOffset(0);
    await Actions.updateSubtask.handler(ctx, {
      id: sub.id,
      is_homework: true,
    });
    const windowEnd = naiveOffset(0);

    const row = await subRow(rawDb, sub.id);
    expect(row.isHomework).toBe(1);
    // Cのタイトル編集自体は着地している。
    expect(row.title).toBe("割り込みで編集されたタイトル");
    // ready_at は導出された古い時刻ではなく、Aの指定が確定
    // した窓の中の時刻である。
    expect(row.homeworkReadyAt).not.toBeNull();
    expect(row.homeworkReadyAt! >= windowStart).toBe(true);
    expect(row.homeworkReadyAt! <= windowEnd).toBe(true);
  });
});
