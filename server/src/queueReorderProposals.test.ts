// 手動の並べ替えの学習・第3段階（個別提案）（item 139 subtask
// 1049、2026-11-23、Codex先生の stage2/3 相談の設計）。
//
// 固定する条件：
// - 提案可能は有効操作数50回から（49回では生成されない）。
// - 提案に使える傾向は「別案件2件以上で繰り返され、主方向3票
//   以上、逆向きが主方向の1/3以下」のものだけ。「提案に使わな
//   い」指定の傾向は提案に使わない。相手比較のエビデンスが薄い
//   （合計2未満）場合も根拠不足として提案しない。
// - 固定順位（rank_locked）をまたぐ位置は提案しない。
// - 承認は保存時点で前提（生成時点のキューの並び）を再照合し、
//   変わっていれば反映せず、提案を失効させて候補を更新する。
// - 提案由来の投入は queue_reorder_events に記録しない（学習
//   根拠に足さない）。有効操作数は承認の前後で変わらない。
// - 回答は提案ごとに記録し、採用率は「同じ位置で承認÷回答済
//   み（失効は分母に入れない）」。
// - 同じ回答の再送は冪等（already_responded）、別の回答は失敗。
// - 却下した提案は、同じ前提のままでは再提案しない。
// - 対象外（順位あり／ステータスあり／手動キュー除外）の案件
//   には提案しない。
//
// レビュー指摘の修正で固定する条件（subtask 1130、2026-11-23）：
// - 高：承認時の指紋の比較・固定順位の判定・採番・書き込み時
//   の照合は、同じ1回の読み取りのスナップショットで揃える。
//   読み取りの間に並べ替えが入ったら、承認は反映されず失効
//   する（本人が確認した位置と違う場所へ入らない）。
// - 中1：承認時にも現在の集計と訂正を照合する。根拠の操作が
//   除外されて有効操作数が50回を割ったり、根拠の傾向が「提
//   案に使わない」に変わったりしたら、承認しても反映されず
//   失効する。
// - 中2：「別の位置で入れる」の再送は、位置も記録済みの適用
//   位置と照合する。同じ位置なら冪等、違う位置なら失敗する。
//
// レビュー指摘の修正で固定する条件（subtask 1138、2026-11-23、
// 再レビュー中1・中2）：
// - 中1：承認時は生成と同じ計算を現在の集計とキューで回し直
//   し、相手比較の根拠が残っていることと、推奨位置が記録どお
//   りであることまで照合する。相手比較を支えた操作を除外して
//   根拠が薄くなった場合（有効操作数50回以上・傾向は使えるま
//   までも）と、推奨位置が別の場所へ移った場合は、承認しても
//   反映されず失効する。
// - 中2：根拠の再評価は順位保存と同じ書き込みトランザクショ
//   ンの中でも行う。再照合と保存の間に確定した訂正（「提案に
//   使わない」）は、順位が変わらなくても提案を失効させる。
//
// レビュー指摘の修正で固定する条件（subtask 1141、2026-11-23、
// 再々レビュー中）：
// - 中：承認時の再評価は、対象案件と比較相手のカテゴリを現
//   在の値で照合する。対象案件のカテゴリが提案時と異なれば、
//   順位とステータスがそのままでも、旧カテゴリの根拠では承認
//   させず失効させる。比較相手のカテゴリは順位保存のトラン
//   ザクション内でも読み直し、現在のカテゴリで推奨位置を再
//   計算する（事前照合の後に相手のカテゴリが変わって推奨位
//   置の根拠が消えたら、順位が変わらなくても失効させる）。
import { afterEach, describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { asc, eq } from "drizzle-orm";
import { readdirSync, readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as schema from "./schema";
import { Actions } from "./actions";
import type { Ctx } from "@hatch/space-sdk";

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
  const dbPath = join(
    tmpdir(),
    `jin-bu-bodo-reorder-proposal-test-${crypto.randomUUID()}.db`,
  );
  dbPaths.push(dbPath);
  const client = createClient({ url: `file:${dbPath}` });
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
    invocationId: "queue-reorder-proposal-test",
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

// 承認処理の読み取りの間に割り込む干渉を差し込むハーネス
// （レビュー高、subtask 1130）：ctx.db() が返す drizzle DB を
// Proxy で包み、items テーブルへの SELECT が完了した直後に
// 干渉書き込みを1回だけ差し込む。respondReorderProposal が
// 指紋用の読み取りと採番用の読み取りで別々のスナップショッ
// トを見ていると、この窓で入った本人の並べ替えを取りこぼし
// て、確認した位置と違う場所へ投入してしまう。
async function makeInterferenceHarness() {
  const dbPath = join(
    tmpdir(),
    `jin-bu-bodo-reorder-proposal-race-test-${crypto.randomUUID()}.db`,
  );
  dbPaths.push(dbPath);
  const client = createClient({ url: `file:${dbPath}` });
  const dir = join(import.meta.dir, "../../drizzle");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const f of files) {
    await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
  }
  const rawDb = drizzle(client, { schema });

  let interfere: (() => Promise<void>) | null = null;

  function wrapSelectBuilder<T extends object>(
    builder: T,
    state: { isItems: boolean },
  ): T {
    const proxy = new Proxy(builder, {
      get(target, prop) {
        if (prop === "then") {
          return (onFulfilled: unknown, onRejected: unknown) =>
            (async () => {
              // まず SELECT 自身を実行し終えてから割り込む
              // （窓は「読み取りの確定直後」）。
              const result = await target;
              if (state.isItems && interfere) {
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
            if (prop === "from" && args[0] === schema.items) {
              state.isItems = true;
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
              return wrapSelectBuilder(result as object, state);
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
      if (prop === "select") {
        return (...args: unknown[]) =>
          wrapSelectBuilder(
            (target.select as (...a: unknown[]) => object)(...args),
            { isItems: false },
          );
      }
      const value = (target as unknown as Record<PropertyKey, unknown>)[
        prop
      ];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const ctx = {
    db: () => wrappedDb,
    slug: "jin-bu-bodo",
    invocationId: "queue-reorder-proposal-race-test",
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

// 承認の書き込みトランザクションの開始直前に割り込む干渉を
// 差し込むハーネス（再レビュー中2、subtask 1138）：ctx.db()
// が返す drizzle DB を Proxy で包み、transaction が呼ばれる
// 直前に干渉書き込みを1回だけ差し込む。respondReorderProposal
// の事前の根拠照合がすべて通過した後に、保存の外で訂正が確
// 定する窓を再現する。根拠の再評価を保存と同じトランザク
// ションの中で行っていないと、この訂正を取りこぼして、古い
// 根拠のまま投入してしまう。
async function makeBasisRaceHarness() {
  const dbPath = join(
    tmpdir(),
    `jin-bu-bodo-reorder-proposal-basis-race-test-${crypto.randomUUID()}.db`,
  );
  dbPaths.push(dbPath);
  const client = createClient({ url: `file:${dbPath}` });
  const dir = join(import.meta.dir, "../../drizzle");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const f of files) {
    await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
  }
  const rawDb = drizzle(client, { schema });

  let interfere: (() => Promise<void>) | null = null;

  const wrappedDb = new Proxy(rawDb, {
    get(target, prop) {
      if (prop === "transaction") {
        return async (...args: unknown[]) => {
          if (interfere) {
            const run = interfere;
            interfere = null;
            await run();
          }
          return (
            target.transaction as (...a: unknown[]) => Promise<unknown>
          ).apply(target, args);
        };
      }
      const value = (target as unknown as Record<PropertyKey, unknown>)[
        prop
      ];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const ctx = {
    db: () => wrappedDb,
    slug: "jin-bu-bodo",
    invocationId: "queue-reorder-proposal-basis-race-test",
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

async function createItem(ctx: Ctx, category: string, title: string) {
  const { id } = await Actions.createItem.handler(ctx, {
    category,
    title,
    status: null,
  });
  return id;
}

// キュー内の案件（順位を明示する）。
async function rankedItem(
  ctx: Ctx,
  db: Db,
  category: string,
  title: string,
  rank: number,
  rankLocked = 0,
) {
  const id = await createItem(ctx, category, title);
  await db
    .update(schema.items)
    .set({ rank, rankLocked })
    .where(eq(schema.items.id, id));
  return id;
}

// 候補（順位なし・ステータスなし）。
async function candidateItem(ctx: Ctx, db: Db, category: string, title: string) {
  const id = await createItem(ctx, category, title);
  await db
    .update(schema.items)
    .set({ rank: null })
    .where(eq(schema.items.id, id));
  return id;
}

// 履歴上の案件（イベントの発生源。候補にしないため完了扱い）。
async function pastItem(ctx: Ctx, db: Db, category: string, title: string) {
  const id = await createItem(ctx, category, title);
  await db
    .update(schema.items)
    .set({ rank: null, status: "完了" })
    .where(eq(schema.items.id, id));
  return id;
}

let seedSeq = 0;
async function seedEvent(
  db: Db,
  args: {
    itemId: number;
    category: string;
    operation?: "move_up" | "move_down" | "move_to_top" | "move_to_bottom";
    overtakenCategories?: string[];
  },
) {
  seedSeq += 1;
  const rows = await db
    .insert(schema.queueReorderEvents)
    .values({
      operationId: `seed-op-${seedSeq}-${crypto.randomUUID()}`,
      itemId: args.itemId,
      fromRank: 5,
      toRank: 3,
      operation: args.operation ?? "move_up",
      source: "move_item_rank",
      overtakenItemIds: JSON.stringify([]),
      overtakenCategories: JSON.stringify(args.overtakenCategories ?? []),
      category: args.category,
      createdAt: new Date(1_800_000_000_000 + seedSeq),
    })
    .returning({ id: schema.queueReorderEvents.id });
  return rows[0]!.id;
}

// 標準の土台：キュー＝[相手1, 相手2, 別1]、「対象」カテゴリは
// 2案件で4回の繰り上げ（いずれも「相手」を追い越し）＝使える
// 傾向＋相手エビデンス8。残りは埋め草イベントで合計50回にする。
async function seedBase(
  ctx: Ctx,
  db: Db,
  opts?: { fillerCount?: number; targetEvents?: number },
) {
  const b1 = await rankedItem(ctx, db, "相手", "相手1", 1);
  const b2 = await rankedItem(ctx, db, "相手", "相手2", 2);
  const c1 = await rankedItem(ctx, db, "別", "別1", 3);
  const m1 = await pastItem(ctx, db, "対象", "対象の過去案件1");
  const m2 = await pastItem(ctx, db, "対象", "対象の過去案件2");
  const targetEvents = opts?.targetEvents ?? 4;
  for (let i = 0; i < targetEvents; i++) {
    await seedEvent(db, {
      itemId: i % 2 === 0 ? m1 : m2,
      category: "対象",
      overtakenCategories: ["相手"],
    });
  }
  const filler = await pastItem(ctx, db, "埋め", "埋め草");
  const fillerCount = opts?.fillerCount ?? 50 - targetEvents;
  for (let i = 0; i < fillerCount; i++) {
    await seedEvent(db, { itemId: filler, category: "埋め" });
  }
  const candidate = await candidateItem(ctx, db, "対象", "新規の対象案件");
  return { b1, b2, c1, m1, m2, candidate };
}

async function queueOrder(db: Db) {
  const rows = await db
    .select({ id: schema.items.id, rank: schema.items.rank })
    .from(schema.items)
    .orderBy(asc(schema.items.rank), asc(schema.items.id));
  return rows.filter((r) => r.rank != null);
}

async function eventCount(db: Db) {
  return (await db.select({ id: schema.queueReorderEvents.id }).from(schema.queueReorderEvents)).length;
}

// 確認サブタスクをフックを迂回して直接入れる（item 139 subtask
// 1263）：アクション経由で作ると、作った時点で対応待ちへ移って
// しまい、順位なし・ステータスなしの「確認だけの候補」の前提が
// 作れない。write_token は固有値を入れておく。
async function insertConfirmationSubtaskDirect(
  db: Db,
  itemId: number,
  title = "実画面で確認する",
) {
  const [row] = await db
    .insert(schema.subtasks)
    .values({
      itemId,
      title,
      people: "ひろむ",
      waitingRole: "confirmation",
      done: 0,
      writeToken: crypto.randomUUID(),
    })
    .returning({ id: schema.subtasks.id });
  return row!.id;
}

describe("手動の並べ替えの学習・第3段階（個別提案）", () => {
  test("有効操作数49回では生成されず、50回で生成される（49/50境界）", async () => {
    const { ctx, rawDb } = await makeHarness();
    // 対象3回＋埋め46回＝49回。
    const base = await seedBase(ctx, rawDb, { targetEvents: 3, fillerCount: 46 });
    const at49 = await Actions.generateReorderProposals.handler(ctx, {});
    expect(at49.proposal_enabled).toBe(false);
    expect(at49.valid_operation_count).toBe(49);
    expect(at49.created_count).toBe(0);
    const listAt49 = await Actions.getReorderProposals.handler(ctx, {});
    expect(listAt49.proposal_enabled).toBe(false);
    expect(listAt49.pending).toEqual([]);

    // 50回目（対象の4回目）を足すと生成できる。
    await seedEvent(rawDb, {
      itemId: base.m1,
      category: "対象",
      overtakenCategories: ["相手"],
    });
    const at50 = await Actions.generateReorderProposals.handler(ctx, {});
    expect(at50.proposal_enabled).toBe(true);
    expect(at50.valid_operation_count).toBe(50);
    expect(at50.created_count).toBe(1);
    const list = await Actions.getReorderProposals.handler(ctx, {});
    expect(list.pending.length).toBe(1);
    const p = list.pending[0]!;
    expect(p.item_id).toBe(base.candidate);
    // 相手2件より前（先頭）が最も合意の大きい位置。
    expect(p.proposed_index).toBe(0);
    expect(p.proposed_rank).toBe(1);
    expect(p.before_item_id).toBeNull();
    expect(p.after_item_id).toBe(base.b1);
    expect(p.basis_category).toBe("対象");
    expect(p.basis_direction).toBe("up");
    expect(p.basis_total_count).toBe(4);
    expect(p.basis_reverse_count).toBe(0);
    expect(p.reference_event_count).toBe(4);
    expect(p.premise_matches).toBe(true);
  });

  test("根拠不足では提案しない（異なる案件が1件だけ／相手エビデンス不足）", async () => {
    const { ctx, rawDb } = await makeHarness();
    await seedBase(ctx, rawDb, { fillerCount: 38 });
    // 「弱」：4回の繰り上げだが発生源が1案件だけ（distinct=1）。
    const weak = await pastItem(ctx, rawDb, "弱", "弱の過去案件");
    for (let i = 0; i < 4; i++) {
      await seedEvent(rawDb, {
        itemId: weak,
        category: "弱",
        overtakenCategories: ["相手"],
      });
    }
    // 「薄」：傾向は使える（2案件×2回）が、追い越し相手がキュー
    // に居ないため位置のエビデンスが無い。
    const thin1 = await pastItem(ctx, rawDb, "薄", "薄の過去案件1");
    const thin2 = await pastItem(ctx, rawDb, "薄", "薄の過去案件2");
    for (let i = 0; i < 2; i++) {
      await seedEvent(rawDb, {
        itemId: thin1,
        category: "薄",
        overtakenCategories: ["無関係"],
      });
      await seedEvent(rawDb, {
        itemId: thin2,
        category: "薄",
        overtakenCategories: ["無関係"],
      });
    }
    const weakCandidate = await candidateItem(ctx, rawDb, "弱", "弱の新規案件");
    const thinCandidate = await candidateItem(ctx, rawDb, "薄", "薄の新規案件");
    void weakCandidate;
    void thinCandidate;
    const res = await Actions.generateReorderProposals.handler(ctx, {});
    // 提案できるのは標準の「対象」候補だけ。
    expect(res.created_count).toBe(1);
    const list = await Actions.getReorderProposals.handler(ctx, {});
    expect(list.pending.length).toBe(1);
    expect(list.pending[0]!.item_category).toBe("対象");
  });

  test("「提案に使わない」指定の傾向は提案に使わない", async () => {
    const { ctx, rawDb } = await makeHarness();
    await seedBase(ctx, rawDb);
    await Actions.setReorderTendencyDisabled.handler(ctx, {
      category: "対象",
      disabled: true,
    });
    const res = await Actions.generateReorderProposals.handler(ctx, {});
    expect(res.created_count).toBe(0);
    const list = await Actions.getReorderProposals.handler(ctx, {});
    expect(list.pending).toEqual([]);
  });

  test("固定順位をまたぐ位置は提案しない（先頭が固定なら次点の位置になる）", async () => {
    const { ctx, rawDb } = await makeHarness();
    // キューの先頭を固定順位1にする：先頭への挿入は固定行の
    // 順位番号を動かすため候補から外れる。
    const b1 = await rankedItem(ctx, rawDb, "相手", "相手1", 1, 1);
    const b2 = await rankedItem(ctx, rawDb, "相手", "相手2", 2);
    await rankedItem(ctx, rawDb, "別", "別1", 3);
    const m1 = await pastItem(ctx, rawDb, "対象", "対象の過去案件1");
    const m2 = await pastItem(ctx, rawDb, "対象", "対象の過去案件2");
    for (let i = 0; i < 4; i++) {
      await seedEvent(rawDb, {
        itemId: i % 2 === 0 ? m1 : m2,
        category: "対象",
        overtakenCategories: ["相手"],
      });
    }
    const filler = await pastItem(ctx, rawDb, "埋め", "埋め草");
    for (let i = 0; i < 46; i++) {
      await seedEvent(rawDb, { itemId: filler, category: "埋め" });
    }
    const candidate = await candidateItem(ctx, rawDb, "対象", "新規の対象案件");
    void candidate;
    const res = await Actions.generateReorderProposals.handler(ctx, {});
    expect(res.created_count).toBe(1);
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    // エビデンス上は先頭が最良だが固定をまたぐため、固定行の直後
    // （位置1）が提案になる。
    expect(p.proposed_index).toBe(1);
    expect(p.before_item_id).toBe(b1);
    expect(p.after_item_id).toBe(b2);
  });

  test("承認で提案位置へ入り、学習イベントは増えない（学習根拠への非加算）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const base = await seedBase(ctx, rawDb);
    await Actions.generateReorderProposals.handler(ctx, {});
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    const before = await eventCount(rawDb);
    const res = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "approved",
    });
    expect(res.outcome).toBe("saved");
    expect(res.status).toBe("approved");
    expect(res.applied_index).toBe(0);
    expect(res.applied_rank).toBe(1);
    expect(res.save_result).toBe("saved");
    // 並びは [候補, 相手1, 相手2, 別1] で順位1〜4。
    const order = await queueOrder(rawDb);
    expect(order.map((r) => r.id)).toEqual([
      base.candidate,
      base.b1,
      base.b2,
      base.c1,
    ]);
    expect(order.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
    // 提案由来の投入は学習イベントに足さない。
    expect(await eventCount(rawDb)).toBe(before);
    const learning = await Actions.getReorderLearning.handler(ctx, {});
    expect(learning.valid_operation_count).toBe(50);
    // 採用率：回答済み1件・同じ位置で承認1件。
    const after = await Actions.getReorderProposals.handler(ctx, {});
    expect(after.pending).toEqual([]);
    expect(after.answered_count).toBe(1);
    expect(after.approved_same_count).toBe(1);
    expect(after.adoption_rate).toBe(1);
    expect(after.recent.length).toBe(1);
    expect(after.recent[0]!.status).toBe("approved");
  });

  test("前提が変わった提案は承認しても反映されず、候補が更新される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const base = await seedBase(ctx, rawDb);
    await Actions.generateReorderProposals.handler(ctx, {});
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    // 生成後にキューの末尾へ別案件が入る（前提が変わる）。
    await rankedItem(ctx, rawDb, "別", "別2", 4);
    const stale = await Actions.getReorderProposals.handler(ctx, {});
    expect(stale.pending[0]!.premise_matches).toBe(false);
    const res = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "approved",
    });
    expect(res.outcome).toBe("premise_changed");
    expect(res.status).toBe("expired");
    expect(res.new_proposal_id).not.toBeNull();
    expect(res.new_proposal_id).not.toBe(p.id);
    // 候補はキューに入っていない。
    const candidateRow = await rawDb
      .select({ rank: schema.items.rank })
      .from(schema.items)
      .where(eq(schema.items.id, base.candidate));
    expect(candidateRow[0]!.rank).toBeNull();
    // 新しい候補は現在の前提に合っている。
    const after = await Actions.getReorderProposals.handler(ctx, {});
    expect(after.pending.length).toBe(1);
    expect(after.pending[0]!.id).toBe(res.new_proposal_id!);
    expect(after.pending[0]!.premise_matches).toBe(true);
    // 失効は回答済みに数えない。
    expect(after.answered_count).toBe(0);
    expect(after.adoption_rate).toBeNull();
    expect(after.recent.some((r) => r.id === p.id && r.status === "expired")).toBe(true);
  });

  test("別の位置で承認すると、その位置へ入り、採用率の分子には入らない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const base = await seedBase(ctx, rawDb);
    await Actions.generateReorderProposals.handler(ctx, {});
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    const res = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "elsewhere",
      position_index: 3,
    });
    expect(res.outcome).toBe("saved");
    expect(res.status).toBe("approved_elsewhere");
    expect(res.applied_index).toBe(3);
    expect(res.applied_rank).toBe(4);
    const order = await queueOrder(rawDb);
    expect(order.map((r) => r.id)).toEqual([
      base.b1,
      base.b2,
      base.c1,
      base.candidate,
    ]);
    const after = await Actions.getReorderProposals.handler(ctx, {});
    expect(after.answered_count).toBe(1);
    expect(after.approved_same_count).toBe(0);
    expect(after.adoption_rate).toBe(0);
  });

  test("却下は記録だけ残し、同じ回答の再送は冪等、別の回答は失敗する。同じ前提では再提案しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const base = await seedBase(ctx, rawDb);
    void base;
    await Actions.generateReorderProposals.handler(ctx, {});
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    const res = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "rejected",
    });
    expect(res.outcome).toBe("rejected");
    const again = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "rejected",
    });
    expect(again.outcome).toBe("already_responded");
    expect(again.status).toBe("rejected");
    await expect(
      Actions.respondReorderProposal.handler(ctx, {
        proposal_id: p.id,
        response: "approved",
      }),
    ).rejects.toThrow();
    // 同じ前提（キューの並びが同じ）のままでは再提案しない。
    const regen = await Actions.generateReorderProposals.handler(ctx, {});
    expect(regen.created_count).toBe(0);
    const after = await Actions.getReorderProposals.handler(ctx, {});
    expect(after.pending).toEqual([]);
    expect(after.answered_count).toBe(1);
    expect(after.approved_same_count).toBe(0);
    expect(after.adoption_rate).toBe(0);
  });

  test("対象外の案件（手動キュー除外・結果待ち）には提案しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const base = await seedBase(ctx, rawDb);
    const excluded = await candidateItem(ctx, rawDb, "対象", "除外中の対象案件");
    await rawDb
      .insert(schema.queueExclusions)
      .values({ itemId: excluded });
    const waiting = await candidateItem(ctx, rawDb, "対象", "結果待ちの対象案件");
    await rawDb
      .update(schema.items)
      .set({ status: "結果待ち" })
      .where(eq(schema.items.id, waiting));
    const res = await Actions.generateReorderProposals.handler(ctx, {});
    expect(res.created_count).toBe(1);
    const list = await Actions.getReorderProposals.handler(ctx, {});
    expect(list.pending.length).toBe(1);
    expect(list.pending[0]!.item_id).toBe(base.candidate);
  });

  test("失効済みの提案への回答は、反映せず候補の更新を返す", async () => {
    const { ctx, rawDb } = await makeHarness();
    const base = await seedBase(ctx, rawDb);
    await Actions.generateReorderProposals.handler(ctx, {});
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    // 前提を変えてから生成し直すと、古い提案は失効し新しい候補
    // ができる。
    await rankedItem(ctx, rawDb, "別", "別2", 4);
    const regen = await Actions.generateReorderProposals.handler(ctx, {});
    expect(regen.expired_count).toBe(1);
    expect(regen.created_count).toBe(1);
    const res = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "approved",
    });
    expect(res.outcome).toBe("premise_changed");
    expect(res.new_proposal_id).not.toBeNull();
    expect(res.new_proposal_id).not.toBe(p.id);
    const candidateRow = await rawDb
      .select({ rank: schema.items.rank })
      .from(schema.items)
      .where(eq(schema.items.id, base.candidate));
    expect(candidateRow[0]!.rank).toBeNull();
  });

  test("承認の読み取りの間に並べ替えが入ると、反映されず失効する（同一スナップショット）", async () => {
    const { ctx, rawDb, interfereOnce } = await makeInterferenceHarness();
    const base = await seedBase(ctx, rawDb);
    await Actions.generateReorderProposals.handler(ctx, {});
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    expect(p.proposed_index).toBe(0);
    // 承認処理がキューの並びを読み取った直後に、本人が相手1と
    // 相手2を入れ替える（A → B が B → A になる）。指紋の比較と
    // 採番が別々の読み取りだと、この入れ替えを取りこぼして確
    // 認した位置と違う場所へ投入してしまう。
    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ rank: 2 })
        .where(eq(schema.items.id, base.b1));
      await rawDb
        .update(schema.items)
        .set({ rank: 1 })
        .where(eq(schema.items.id, base.b2));
    });
    const res = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "approved",
    });
    expect(res.outcome).toBe("premise_changed");
    expect(res.status).toBe("expired");
    // 候補は投入されていない。
    const candidateRow = await rawDb
      .select({ rank: schema.items.rank })
      .from(schema.items)
      .where(eq(schema.items.id, base.candidate));
    expect(candidateRow[0]!.rank).toBeNull();
    // 本人の並べ替え自体はそのまま残っている。
    const order = await queueOrder(rawDb);
    expect(order.map((r) => r.id)).toEqual([base.b2, base.b1, base.c1]);
  });

  test("根拠の操作を除外して有効操作数が50回を割ると、承認しても反映されず失効する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const base = await seedBase(ctx, rawDb);
    void base;
    await Actions.generateReorderProposals.handler(ctx, {});
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    // 提案の発行後に、根拠（対象カテゴリの操作）の1件を除外
    // して有効操作数を49回に落とす。
    const ev = await rawDb
      .select({ id: schema.queueReorderEvents.id })
      .from(schema.queueReorderEvents)
      .where(eq(schema.queueReorderEvents.category, "対象"))
      .limit(1);
    await Actions.setReorderEventExcluded.handler(ctx, {
      event_id: ev[0]!.id,
      excluded: true,
    });
    const learning = await Actions.getReorderLearning.handler(ctx, {});
    expect(learning.valid_operation_count).toBe(49);
    const res = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "approved",
    });
    expect(res.outcome).toBe("premise_changed");
    expect(res.status).toBe("expired");
    expect(res.new_proposal_id).toBeNull();
    const candidateRow = await rawDb
      .select({ rank: schema.items.rank })
      .from(schema.items)
      .where(eq(schema.items.id, base.candidate));
    expect(candidateRow[0]!.rank).toBeNull();
  });

  test("根拠の傾向が「提案に使わない」に変わると、承認しても反映されず失効する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const base = await seedBase(ctx, rawDb);
    await Actions.generateReorderProposals.handler(ctx, {});
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    // 提案の発行後に、根拠の傾向を「提案に使わない」へ変える。
    await Actions.setReorderTendencyDisabled.handler(ctx, {
      category: "対象",
      disabled: true,
    });
    const res = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "approved",
    });
    expect(res.outcome).toBe("premise_changed");
    expect(res.status).toBe("expired");
    expect(res.new_proposal_id).toBeNull();
    const candidateRow = await rawDb
      .select({ rank: schema.items.rank })
      .from(schema.items)
      .where(eq(schema.items.id, base.candidate));
    expect(candidateRow[0]!.rank).toBeNull();
  });

  test("「別の位置で入れる」の再送は、同じ位置なら冪等、違う位置なら失敗する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const base = await seedBase(ctx, rawDb);
    await Actions.generateReorderProposals.handler(ctx, {});
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    const res = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "elsewhere",
      position_index: 3,
    });
    expect(res.outcome).toBe("saved");
    expect(res.applied_index).toBe(3);
    // 同じ位置での再送は冪等（記録済みの結果を返す）。
    const again = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "elsewhere",
      position_index: 3,
    });
    expect(again.outcome).toBe("already_responded");
    expect(again.status).toBe("approved_elsewhere");
    expect(again.applied_index).toBe(3);
    // 違う位置での再送は、同じ回答として扱わず失敗する。
    await expect(
      Actions.respondReorderProposal.handler(ctx, {
        proposal_id: p.id,
        response: "elsewhere",
        position_index: 1,
      }),
    ).rejects.toThrow();
    // 並びは最初の回答のまま変わっていない。
    const order = await queueOrder(rawDb);
    expect(order.map((r) => r.id)).toEqual([
      base.b1,
      base.b2,
      base.c1,
      base.candidate,
    ]);
  });

  test("相手比較を支えた操作を除外して根拠が薄くなると、承認しても反映されず失効する（傾向と50回は保たれたまま）", async () => {
    const { ctx, rawDb } = await makeHarness();
    await rankedItem(ctx, rawDb, "相手", "相手1", 1);
    await rankedItem(ctx, rawDb, "相手", "相手2", 2);
    await rankedItem(ctx, rawDb, "別", "別1", 3);
    const m1 = await pastItem(ctx, rawDb, "対象", "対象の過去案件1");
    const m2 = await pastItem(ctx, rawDb, "対象", "対象の過去案件2");
    // 相手比較を支える操作（対象がキュー内の「相手」を追い越し）。
    const pairEventIds: number[] = [];
    for (let i = 0; i < 4; i++) {
      pairEventIds.push(
        await seedEvent(rawDb, {
          itemId: i % 2 === 0 ? m1 : m2,
          category: "対象",
          overtakenCategories: ["相手"],
        }),
      );
    }
    // 傾向だけを支える操作（キューに居ない相手を追い越し）。
    for (let i = 0; i < 4; i++) {
      await seedEvent(rawDb, {
        itemId: i % 2 === 0 ? m1 : m2,
        category: "対象",
        overtakenCategories: ["無関係"],
      });
    }
    const filler = await pastItem(ctx, rawDb, "埋め", "埋め草");
    for (let i = 0; i < 46; i++) {
      await seedEvent(rawDb, { itemId: filler, category: "埋め" });
    }
    const candidate = await candidateItem(ctx, rawDb, "対象", "新規の対象案件");
    const gen = await Actions.generateReorderProposals.handler(ctx, {});
    expect(gen.created_count).toBe(1);
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    expect(p.proposed_index).toBe(0);
    // 相手比較を支えた4件だけを除外する。有効操作数は50回の
    // まま、対象の傾向（キュー外への追い越し4件・2案件）も使
    // えるまま残るが、位置の根拠（相手比較）は消える。傾向と
    // 件数だけの照合では素通りしてしまう。
    for (const id of pairEventIds) {
      await Actions.setReorderEventExcluded.handler(ctx, {
        event_id: id,
        excluded: true,
      });
    }
    const learning = await Actions.getReorderLearning.handler(ctx, {});
    expect(learning.valid_operation_count).toBe(50);
    const tendency = learning.tendencies.find((t) => t.category === "対象");
    expect(tendency?.up_count).toBe(4);
    expect(tendency?.distinct_item_count).toBe(2);
    expect(tendency?.proposal_disabled).toBe(false);
    const res = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "approved",
    });
    expect(res.outcome).toBe("premise_changed");
    expect(res.status).toBe("expired");
    expect(res.new_proposal_id).toBeNull();
    const candidateRow = await rawDb
      .select({ rank: schema.items.rank })
      .from(schema.items)
      .where(eq(schema.items.id, candidate));
    expect(candidateRow[0]!.rank).toBeNull();
  });

  test("推奨位置が別の場所へ移ると、承認しても反映されず、新しい推奨位置の候補が返る", async () => {
    const { ctx, rawDb } = await makeHarness();
    await rankedItem(ctx, rawDb, "相手", "相手1", 1);
    await rankedItem(ctx, rawDb, "相手", "相手2", 2);
    await rankedItem(ctx, rawDb, "別", "別1", 3);
    const m1 = await pastItem(ctx, rawDb, "対象", "対象の過去案件1");
    const m2 = await pastItem(ctx, rawDb, "対象", "対象の過去案件2");
    const pairEventIds: number[] = [];
    for (let i = 0; i < 4; i++) {
      pairEventIds.push(
        await seedEvent(rawDb, {
          itemId: i % 2 === 0 ? m1 : m2,
          category: "対象",
          overtakenCategories: ["相手"],
        }),
      );
    }
    for (let i = 0; i < 4; i++) {
      await seedEvent(rawDb, {
        itemId: i % 2 === 0 ? m1 : m2,
        category: "対象",
        overtakenCategories: ["無関係"],
      });
    }
    // 「別」が「対象」を追い越した操作：対象を「別」より後ろ
    // に置く側のエビデンス。
    const bPast = await pastItem(ctx, rawDb, "別", "別の過去案件");
    for (let i = 0; i < 3; i++) {
      await seedEvent(rawDb, {
        itemId: bPast,
        category: "別",
        overtakenCategories: ["対象"],
      });
    }
    const filler = await pastItem(ctx, rawDb, "埋め", "埋め草");
    for (let i = 0; i < 43; i++) {
      await seedEvent(rawDb, { itemId: filler, category: "埋め" });
    }
    const candidate = await candidateItem(ctx, rawDb, "対象", "新規の対象案件");
    const gen = await Actions.generateReorderProposals.handler(ctx, {});
    expect(gen.created_count).toBe(1);
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    expect(p.proposed_index).toBe(0);
    // 相手比較の操作3件を除外すると、「相手」より前に入れる
    // 根拠が弱まり、推奨位置は末尾（位置3）へ移る。有効操作
    // 数は51回、対象の傾向も使えるまま残る。
    for (const id of pairEventIds.slice(0, 3)) {
      await Actions.setReorderEventExcluded.handler(ctx, {
        event_id: id,
        excluded: true,
      });
    }
    const learning = await Actions.getReorderLearning.handler(ctx, {});
    expect(learning.valid_operation_count).toBe(51);
    const res = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "approved",
    });
    expect(res.outcome).toBe("premise_changed");
    expect(res.status).toBe("expired");
    expect(res.new_proposal_id).not.toBeNull();
    expect(res.new_proposal_id).not.toBe(p.id);
    const candidateRow = await rawDb
      .select({ rank: schema.items.rank })
      .from(schema.items)
      .where(eq(schema.items.id, candidate));
    expect(candidateRow[0]!.rank).toBeNull();
    // 新しい候補は、移った推奨位置（末尾）を提案している。
    const after = await Actions.getReorderProposals.handler(ctx, {});
    expect(after.pending.length).toBe(1);
    expect(after.pending[0]!.id).toBe(res.new_proposal_id!);
    expect(after.pending[0]!.proposed_index).toBe(3);
  });

  test("再照合と保存の間に「提案に使わない」が確定すると、順位が変わらなくても反映されず失効する", async () => {
    const { ctx, rawDb, interfereOnce } = await makeBasisRaceHarness();
    const base = await seedBase(ctx, rawDb);
    await Actions.generateReorderProposals.handler(ctx, {});
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    // 事前の根拠照合がすべて通過した後、順位保存のトランザ
    // クションが始まる直前に、別画面で根拠の傾向が「提案に
    // 使わない」へ確定する。順位も対象案件の状態も変わらな
    // いため、書き込み時の順位スナップショット照合だけでは
    // 検知できない。
    interfereOnce(async () => {
      await rawDb
        .insert(schema.queueReorderCorrections)
        .values({ kind: "tendency_disabled", tendencyKey: "対象" });
    });
    const res = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "approved",
    });
    expect(res.outcome).toBe("premise_changed");
    expect(res.status).toBe("expired");
    expect(res.new_proposal_id).toBeNull();
    // 候補は投入されておらず、キューの並びもそのまま。
    const candidateRow = await rawDb
      .select({ rank: schema.items.rank })
      .from(schema.items)
      .where(eq(schema.items.id, base.candidate));
    expect(candidateRow[0]!.rank).toBeNull();
    const order = await queueOrder(rawDb);
    expect(order.map((r) => r.id)).toEqual([base.b1, base.b2, base.c1]);
    expect(order.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  test("対象案件のカテゴリを変更すると、順位とステータスがそのままでも承認しても反映されず失効する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const base = await seedBase(ctx, rawDb);
    await Actions.generateReorderProposals.handler(ctx, {});
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    expect(p.item_category).toBe("対象");
    expect(p.proposed_index).toBe(0);
    // 対象案件のカテゴリを、提案に使える傾向がないカテゴリ
    // へ変更する。順位（なし）とステータス（なし）はそのま
    // まで、キューの指紋にもカテゴリは含まれていないため、
    // 指紋・適格性・傾向の照合はすべて素通りする。再評価が
    // 提案に保存したカテゴリで再計算していると、旧カテゴリ
    // の根拠のまま承認できてしまう。
    await rawDb
      .update(schema.items)
      .set({ category: "別カテゴリ" })
      .where(eq(schema.items.id, base.candidate));
    const res = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "approved",
    });
    expect(res.outcome).toBe("premise_changed");
    expect(res.status).toBe("expired");
    expect(res.new_proposal_id).toBeNull();
    // 候補は投入されておらず、キューの並びもそのまま。
    const candidateRow = await rawDb
      .select({ rank: schema.items.rank })
      .from(schema.items)
      .where(eq(schema.items.id, base.candidate));
    expect(candidateRow[0]!.rank).toBeNull();
    const order = await queueOrder(rawDb);
    expect(order.map((r) => r.id)).toEqual([base.b1, base.b2, base.c1]);
    expect(order.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  test("事前照合の後に比較相手のカテゴリが変わって推奨位置の根拠が消えると、順位が変わらなくても反映されず失効する", async () => {
    const { ctx, rawDb, interfereOnce } = await makeBasisRaceHarness();
    const base = await seedBase(ctx, rawDb);
    await Actions.generateReorderProposals.handler(ctx, {});
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    expect(p.proposed_index).toBe(0);
    // 事前の照合がすべて通過した後、順位保存のトランザク
    // ションが始まる直前に、キュー内の比較相手2件のカテゴ
    // リが別画面で変わる。順位は変わらないため、書き込み時
    // の順位スナップショット照合では検知できない。トランザ
    // クション内で相手の現在のカテゴリを読み直して再計算
    // すると、位置の根拠（相手比較のエビデンス）が消えて
    // いる。
    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ category: "無関係" })
        .where(eq(schema.items.id, base.b1));
      await rawDb
        .update(schema.items)
        .set({ category: "無関係" })
        .where(eq(schema.items.id, base.b2));
    });
    const res = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "approved",
    });
    expect(res.outcome).toBe("premise_changed");
    expect(res.status).toBe("expired");
    expect(res.new_proposal_id).toBeNull();
    // 候補は投入されておらず、キューの並びもそのまま。
    const candidateRow = await rawDb
      .select({ rank: schema.items.rank })
      .from(schema.items)
      .where(eq(schema.items.id, base.candidate));
    expect(candidateRow[0]!.rank).toBeNull();
    const order = await queueOrder(rawDb);
    expect(order.map((r) => r.id)).toEqual([base.b1, base.b2, base.c1]);
    expect(order.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  test("事前照合の後に対象案件のカテゴリが変わると、順位が変わらなくても反映されず失効する", async () => {
    const { ctx, rawDb, interfereOnce } = await makeBasisRaceHarness();
    const base = await seedBase(ctx, rawDb);
    await Actions.generateReorderProposals.handler(ctx, {});
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    expect(p.item_category).toBe("対象");
    // 事前の照合がすべて通過した後、順位保存のトランザク
    // ションが始まる直前に、対象案件のカテゴリが別画面で
    // 変わる。順位もステータスも変わらないため、書き込み
    // 時の順位スナップショット照合では検知できない。トラ
    // ンザクション内で対象の現在のカテゴリを読み直すと、
    // 提案に記録されたカテゴリと食い違っている。
    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ category: "別カテゴリ" })
        .where(eq(schema.items.id, base.candidate));
    });
    const res = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "approved",
    });
    expect(res.outcome).toBe("premise_changed");
    expect(res.status).toBe("expired");
    expect(res.new_proposal_id).toBeNull();
    // 候補は投入されておらず、キューの並びもそのまま。
    const candidateRow = await rawDb
      .select({ rank: schema.items.rank })
      .from(schema.items)
      .where(eq(schema.items.id, base.candidate));
    expect(candidateRow[0]!.rank).toBeNull();
    const order = await queueOrder(rawDb);
    expect(order.map((r) => r.id)).toEqual([base.b1, base.b2, base.c1]);
    expect(order.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  test("確認だけの案件は提案の対象外（生成時に除外）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const base = await seedBase(ctx, rawDb);
    // 候補に確認サブタスクだけを残す（フックを迂回して直接入れる。
    // アクション経由では作った時点で対応待ちへ移ってしまい、順位
    // なし・ステータスなしの前提が作れない）。
    await insertConfirmationSubtaskDirect(rawDb, base.candidate);
    const res = await Actions.generateReorderProposals.handler(ctx, {});
    expect(res.proposal_enabled).toBe(true);
    expect(res.valid_operation_count).toBe(50);
    expect(res.created_count).toBe(0);
    const list = await Actions.getReorderProposals.handler(ctx, {});
    expect(list.pending).toEqual([]);
  });

  test("提案の発行後に確認だけになった案件は、承認しても順位を付けず失効する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const base = await seedBase(ctx, rawDb);
    await Actions.generateReorderProposals.handler(ctx, {});
    const list = await Actions.getReorderProposals.handler(ctx, {});
    const p = list.pending[0]!;
    expect(p.item_id).toBe(base.candidate);
    // 発行後に候補の残りが確認だけになる（直接入れてフックを迂回）。
    await insertConfirmationSubtaskDirect(rawDb, base.candidate);
    const res = await Actions.respondReorderProposal.handler(ctx, {
      proposal_id: p.id,
      response: "approved",
    });
    expect(res.outcome).toBe("premise_changed");
    expect(res.status).toBe("expired");
    expect(res.new_proposal_id).toBeNull();
    // 候補はキューに入っていない。
    const candidateRow = await rawDb
      .select({ rank: schema.items.rank })
      .from(schema.items)
      .where(eq(schema.items.id, base.candidate));
    expect(candidateRow[0]!.rank).toBeNull();
    const order = await queueOrder(rawDb);
    expect(order.map((r) => r.id)).toEqual([base.b1, base.b2, base.c1]);
    expect(order.map((r) => r.rank)).toEqual([1, 2, 3]);
  });
});
