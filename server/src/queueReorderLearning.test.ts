// 手動の並べ替えの学習・第2段階（集計）（item 139 subtask 1048、
// 2026-11-22、Codex先生の相談4・相談5と stage2/3 相談の設計）。
//
// 固定する条件：
// - 段階ゲートは有効操作数（全イベント−除外）で判定する：
//   0〜29回は学習中（集計を返さない）、30回から集計、50回から
//   提案可能（proposal_enabled）。29/30・49/50 の境界を固定する。
// - 1操作＝1票：追い越した件数が多い操作も、カテゴリの票として
//   は1票だけ数える。相手比較でも、1操作の中で同じ相手カテゴリ
//   は1回だけ数える。
// - 操作の除外は票数から除き、復元で戻る。除外で有効操作数が
//   30を割れば段階も学習中へ戻る。除外した操作の一覧
//   （excluded_operations）は段階と独立に全件返し、学習中へ
//   戻っても画面から復元でき、直近50件より古い除外にも届く
//   （subtask 1120、stage2 レビューの処方）。
// - 傾向単位の「提案に使わない」は票数を変えない（除外との
//   区別）。傾向の説明の書き換えも票数を変えない。
// - 相手の属性が無い（0063 以前の行、列が NULL）イベントは
//   属性不明として別に数え、相手比較には混ぜない。
// - 記録経路：手動の並べ替えで新規に記録されるイベントには、
//   追い越した相手のカテゴリが overtaken_item_ids と同じ並びで
//   保存される。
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
    `jin-bu-bodo-reorder-learning-test-${crypto.randomUUID()}.db`,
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
    invocationId: "queue-reorder-learning-test",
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

async function createItem(ctx: Ctx, category: string, title: string) {
  const { id } = await Actions.createItem.handler(ctx, {
    category,
    title,
    status: null,
  });
  return id;
}

let seedSeq = 0;
async function seedEvent(
  db: Db,
  args: {
    itemId: number;
    category: string;
    operation?: "move_up" | "move_down" | "move_to_top" | "move_to_bottom";
    overtakenItemIds?: number[];
    overtakenCategories?: string[] | null;
    createdAtMs?: number;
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
      overtakenItemIds: JSON.stringify(args.overtakenItemIds ?? []),
      overtakenCategories:
        args.overtakenCategories === undefined
          ? JSON.stringify([])
          : args.overtakenCategories === null
            ? null
            : JSON.stringify(args.overtakenCategories),
      category: args.category,
      createdAt: new Date(args.createdAtMs ?? 1_800_000_000_000 + seedSeq),
    })
    .returning({ id: schema.queueReorderEvents.id });
  return rows[0]!.id;
}

describe("手動の並べ替えの学習・第2段階（集計）", () => {
  test("有効操作数29回では学習中で、集計（傾向・履歴）を返さない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const item = await createItem(ctx, "改修系", "案件A");
    for (let i = 0; i < 29; i++) {
      await seedEvent(rawDb, { itemId: item, category: "改修系" });
    }
    const res = await Actions.getReorderLearning.handler(ctx, {});
    expect(res.stage).toBe("learning");
    expect(res.valid_operation_count).toBe(29);
    expect(res.total_operation_count).toBe(29);
    expect(res.proposal_enabled).toBe(false);
    expect(res.tendencies).toEqual([]);
    expect(res.opponent_pairs).toEqual([]);
    expect(res.history).toEqual([]);
  });

  test("有効操作数30回から集計が出る（カテゴリ別・逆向き数・異なる案件数・最終観測日）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createItem(ctx, "改修系", "案件A");
    const b = await createItem(ctx, "改修系", "案件B");
    // 改修系：上げ24（Aが14・Bが10）＋下げ6。主方向は上げ、逆向き6。
    for (let i = 0; i < 14; i++) {
      await seedEvent(rawDb, {
        itemId: a,
        category: "改修系",
        createdAtMs: 1_800_000_100_000 + i,
      });
    }
    for (let i = 0; i < 10; i++) {
      await seedEvent(rawDb, { itemId: b, category: "改修系" });
    }
    for (let i = 0; i < 6; i++) {
      await seedEvent(rawDb, {
        itemId: a,
        category: "改修系",
        operation: "move_down",
        createdAtMs: 1_800_000_200_000 + i,
      });
    }
    const res = await Actions.getReorderLearning.handler(ctx, {});
    expect(res.stage).toBe("aggregating");
    expect(res.valid_operation_count).toBe(30);
    expect(res.proposal_enabled).toBe(false);
    expect(res.tendencies.length).toBe(1);
    const t = res.tendencies[0]!;
    expect(t.category).toBe("改修系");
    expect(t.total_count).toBe(30);
    expect(t.up_count).toBe(24);
    expect(t.down_count).toBe(6);
    expect(t.direction).toBe("up");
    expect(t.reverse_count).toBe(6);
    expect(t.distinct_item_count).toBe(2);
    expect(t.last_observed_at).toBe(
      new Date(1_800_000_200_005).toISOString(),
    );
    expect(t.proposal_disabled).toBe(false);
    expect(t.note).toBeNull();
    // 履歴は新しい順で、根拠（追い越し）と反例（逆向き）を開ける。
    expect(res.history.length).toBe(30);
    expect(res.history[0]!.operation).toBe("move_down");
  });

  test("有効操作数49回では提案不可、50回で提案可能になる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const item = await createItem(ctx, "記事", "案件A");
    for (let i = 0; i < 49; i++) {
      await seedEvent(rawDb, { itemId: item, category: "記事" });
    }
    const at49 = await Actions.getReorderLearning.handler(ctx, {});
    expect(at49.stage).toBe("aggregating");
    expect(at49.proposal_enabled).toBe(false);
    await seedEvent(rawDb, { itemId: item, category: "記事" });
    const at50 = await Actions.getReorderLearning.handler(ctx, {});
    expect(at50.stage).toBe("proposal_ready");
    expect(at50.proposal_enabled).toBe(true);
  });

  test("1操作＝1票：多く追い越した操作もカテゴリの票は1票だけ", async () => {
    const { ctx, rawDb } = await makeHarness();
    const item = await createItem(ctx, "改修系", "案件A");
    const others: number[] = [];
    for (let i = 0; i < 5; i++) {
      others.push(await createItem(ctx, "その他", `相手${i}`));
    }
    // 先頭への移動1回で5件追い越し＋通常の上げ29回＝30操作。
    await seedEvent(rawDb, {
      itemId: item,
      category: "改修系",
      operation: "move_to_top",
      overtakenItemIds: others,
      overtakenCategories: others.map(() => "その他"),
    });
    for (let i = 0; i < 29; i++) {
      await seedEvent(rawDb, { itemId: item, category: "改修系" });
    }
    const res = await Actions.getReorderLearning.handler(ctx, {});
    const t = res.tendencies.find((x) => x.category === "改修系")!;
    expect(t.total_count).toBe(30);
    expect(t.up_count).toBe(30);
    // 相手比較でも、1操作で同じ相手カテゴリは1回だけ数える。
    expect(res.opponent_pairs).toEqual([
      {
        category: "改修系",
        direction: "up",
        overtaken_category: "その他",
        count: 1,
      },
    ]);
  });

  test("操作の除外は票数から除き、復元で戻る（30件→除外で学習中へ戻る）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const item = await createItem(ctx, "改修系", "案件A");
    const ids: number[] = [];
    for (let i = 0; i < 30; i++) {
      ids.push(await seedEvent(rawDb, { itemId: item, category: "改修系" }));
    }
    const excluded = await Actions.setReorderEventExcluded.handler(ctx, {
      event_id: ids[0]!,
      excluded: true,
    });
    expect(excluded.valid_operation_count).toBe(29);
    expect(excluded.excluded_operation_count).toBe(1);
    expect(excluded.stage).toBe("learning");
    const during = await Actions.getReorderLearning.handler(ctx, {});
    expect(during.valid_operation_count).toBe(29);
    expect(during.tendencies).toEqual([]);

    const restored = await Actions.setReorderEventExcluded.handler(ctx, {
      event_id: ids[0]!,
      excluded: false,
    });
    expect(restored.valid_operation_count).toBe(30);
    expect(restored.excluded_operation_count).toBe(0);
    expect(restored.stage).toBe("aggregating");
    const after = await Actions.getReorderLearning.handler(ctx, {});
    expect(after.tendencies[0]!.total_count).toBe(30);
    // 履歴には除外フラグつきで残る（根拠を開ける）。
    const withFlag = await Actions.setReorderEventExcluded.handler(ctx, {
      event_id: ids[1]!,
      excluded: true,
    });
    expect(withFlag.valid_operation_count).toBe(29);
  });

  test("除外で学習中へ戻っても、除外した操作の一覧から復元して集計段階へ戻れる（subtask 1120）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const item = await createItem(ctx, "改修系", "案件A");
    const ids: number[] = [];
    for (let i = 0; i < 30; i++) {
      ids.push(await seedEvent(rawDb, { itemId: item, category: "改修系" }));
    }
    await Actions.setReorderEventExcluded.handler(ctx, {
      event_id: ids[0]!,
      excluded: true,
    });
    // 学習中（29回）でも、除外した操作の一覧は段階と独立に返る。
    // 画面はこの一覧の「学習対象へ戻す」から復元する。
    const during = await Actions.getReorderLearning.handler(ctx, {});
    expect(during.stage).toBe("learning");
    expect(during.valid_operation_count).toBe(29);
    expect(during.history).toEqual([]);
    expect(during.excluded_operations.length).toBe(1);
    expect(during.excluded_operations[0]!.event_id).toBe(ids[0]!);
    expect(during.excluded_operations[0]!.excluded).toBe(true);
    expect(during.excluded_operations[0]!.item_title).toBe("案件A");

    // 一覧に出ている操作を復元すると、その場で30回・集計段階へ戻る。
    const restored = await Actions.setReorderEventExcluded.handler(ctx, {
      event_id: during.excluded_operations[0]!.event_id,
      excluded: false,
    });
    expect(restored.valid_operation_count).toBe(30);
    expect(restored.stage).toBe("aggregating");
    const after = await Actions.getReorderLearning.handler(ctx, {});
    expect(after.stage).toBe("aggregating");
    expect(after.valid_operation_count).toBe(30);
    expect(after.excluded_operations).toEqual([]);
  });

  test("直近50件の履歴より古い除外も、除外した操作の一覧に届く（subtask 1120）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const item = await createItem(ctx, "改修系", "案件A");
    const ids: number[] = [];
    for (let i = 0; i < 55; i++) {
      ids.push(await seedEvent(rawDb, { itemId: item, category: "改修系" }));
    }
    // 最も古い操作を除外する（履歴の直近50件からは外れる位置）。
    await Actions.setReorderEventExcluded.handler(ctx, {
      event_id: ids[0]!,
      excluded: true,
    });
    const res = await Actions.getReorderLearning.handler(ctx, {});
    expect(res.stage).toBe("proposal_ready");
    expect(res.valid_operation_count).toBe(54);
    expect(res.history.length).toBe(50);
    expect(res.history.some((h) => h.event_id === ids[0]!)).toBe(false);
    // 除外一覧には上限が無く、古い除外にも到達できる。
    expect(res.excluded_operations.length).toBe(1);
    expect(res.excluded_operations[0]!.event_id).toBe(ids[0]!);
  });

  test("存在しない操作の除外は失敗する", async () => {
    const { ctx } = await makeHarness();
    await expect(
      Actions.setReorderEventExcluded.handler(ctx, {
        event_id: 99999,
        excluded: true,
      }),
    ).rejects.toThrow();
  });

  test("傾向の「提案に使わない」は票数を変えず、印だけが付く", async () => {
    const { ctx, rawDb } = await makeHarness();
    const item = await createItem(ctx, "改修系", "案件A");
    for (let i = 0; i < 30; i++) {
      await seedEvent(rawDb, { itemId: item, category: "改修系" });
    }
    const res = await Actions.setReorderTendencyDisabled.handler(ctx, {
      category: "改修系",
      disabled: true,
    });
    expect(res.valid_operation_count).toBe(30);
    expect(res.stage).toBe("aggregating");
    const summary = await Actions.getReorderLearning.handler(ctx, {});
    expect(summary.tendencies[0]!.total_count).toBe(30);
    expect(summary.tendencies[0]!.proposal_disabled).toBe(true);

    await Actions.setReorderTendencyDisabled.handler(ctx, {
      category: "改修系",
      disabled: false,
    });
    const cleared = await Actions.getReorderLearning.handler(ctx, {});
    expect(cleared.tendencies[0]!.proposal_disabled).toBe(false);
  });

  test("傾向の説明の書き換えは票数を変えず、空で取り消せる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const item = await createItem(ctx, "改修系", "案件A");
    for (let i = 0; i < 30; i++) {
      await seedEvent(rawDb, { itemId: item, category: "改修系" });
    }
    await Actions.setReorderTendencyNote.handler(ctx, {
      category: "改修系",
      note: "締切が近い改修は先にやる",
    });
    const summary = await Actions.getReorderLearning.handler(ctx, {});
    expect(summary.tendencies[0]!.note).toBe("締切が近い改修は先にやる");
    expect(summary.tendencies[0]!.total_count).toBe(30);

    await Actions.setReorderTendencyNote.handler(ctx, {
      category: "改修系",
      note: "",
    });
    const cleared = await Actions.getReorderLearning.handler(ctx, {});
    expect(cleared.tendencies[0]!.note).toBeNull();
  });

  test("記録の無いカテゴリへの訂正は失敗する", async () => {
    const { ctx } = await makeHarness();
    await expect(
      Actions.setReorderTendencyDisabled.handler(ctx, {
        category: "存在しない",
        disabled: true,
      }),
    ).rejects.toThrow();
    await expect(
      Actions.setReorderTendencyNote.handler(ctx, {
        category: "存在しない",
        note: "メモ",
      }),
    ).rejects.toThrow();
  });

  test("相手属性が無い既存イベントは属性不明として別に数える", async () => {
    const { ctx, rawDb } = await makeHarness();
    const item = await createItem(ctx, "改修系", "案件A");
    // 0063 以前を模した属性不明（NULL）が3件、属性ありが27件。
    for (let i = 0; i < 3; i++) {
      await seedEvent(rawDb, {
        itemId: item,
        category: "改修系",
        overtakenCategories: null,
      });
    }
    for (let i = 0; i < 27; i++) {
      await seedEvent(rawDb, {
        itemId: item,
        category: "改修系",
        overtakenCategories: ["記事"],
        overtakenItemIds: [item],
      });
    }
    const res = await Actions.getReorderLearning.handler(ctx, {});
    expect(res.unknown_opponent_event_count).toBe(3);
    expect(res.opponent_pairs).toEqual([
      {
        category: "改修系",
        direction: "up",
        overtaken_category: "記事",
        count: 27,
      },
    ]);
  });

  test("記録経路：手動の並べ替えで相手のカテゴリが保存される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const mk = async (category: string, title: string, rank: number) => {
      const id = await createItem(ctx, category, title);
      await rawDb
        .update(schema.items)
        .set({ rank })
        .where(eq(schema.items.id, id));
      return id;
    };
    await mk("記事", "1位の案件", 1);
    const second = await mk("スポット", "2位の案件", 2);
    const third = await mk("改修系", "3位の案件", 3);
    void second;
    const res = await Actions.moveItemRank.handler(ctx, {
      id: third,
      direction: "up",
    });
    expect(res.moved).toBe(true);
    const events = await rawDb
      .select()
      .from(schema.queueReorderEvents)
      .orderBy(asc(schema.queueReorderEvents.id));
    expect(events.length).toBe(1);
    const ev = events[0]!;
    expect(JSON.parse(ev.overtakenItemIds)).toEqual([second]);
    expect(ev.overtakenCategories).not.toBeNull();
    expect(JSON.parse(ev.overtakenCategories!)).toEqual(["スポット"]);
  });
});
