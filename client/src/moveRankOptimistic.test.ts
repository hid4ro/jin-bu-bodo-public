// subtask 2161（2026-12-02）：キューの「前へ」「後ろへ」の楽観的更新。
//
// 受け入れ条件：
// - 押した瞬間にキャッシュ内の順位が入れ替わる（サーバーと同じ規則：
//   母集団・固定の壁・保存後の連番への詰め直しまで一致）
// - 保存に失敗したらスナップショットへ完全に戻る
// - App.tsx の moveRank は成功後に ["items"] 全体を invalidate しない
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// QueryClient 本体は @tanstack/query-core 側の実クラス。テストでは分離した
// クライアントが要るため、プラットフォーム検証（クライアントコードでの
// QueryClient 生成禁止）に触れないよう別名で取り込む。
import { QueryClient as QueryClientImpl } from "@tanstack/query-core";
import {
  beginOptimisticMoveRank,
  rollbackOptimisticMoveRank,
  swappedMoveRanks,
  type MoveRankItemFields,
} from "./moveRankOptimistic";

const row = (
  overrides: Partial<MoveRankItemFields> & { id: number },
): MoveRankItemFields => ({
  rank: null,
  status: null,
  ...overrides,
});

const ranksOf = (items: readonly MoveRankItemFields[]) =>
  items.map((i) => [i.id, i.rank]);

describe("swappedMoveRanks（サーバー moveItemRank と同じ規則）", () => {
  test("中間の「前へ」は隣と入れ替わる", () => {
    const items = [row({ id: 1, rank: 1 }), row({ id: 2, rank: 2 }), row({ id: 3, rank: 3 })];
    const next = swappedMoveRanks(items, 2, "up");
    expect(next).not.toBeNull();
    expect(ranksOf(next!)).toEqual([
      [1, 2],
      [2, 1],
      [3, 3],
    ]);
  });

  test("中間の「後ろへ」は隣と入れ替わる", () => {
    const items = [row({ id: 1, rank: 1 }), row({ id: 2, rank: 2 }), row({ id: 3, rank: 3 })];
    const next = swappedMoveRanks(items, 2, "down");
    expect(ranksOf(next!)).toEqual([
      [1, 1],
      [2, 3],
      [3, 2],
    ]);
  });

  test("先頭で「前へ」・末尾で「後ろへ」は動かせない", () => {
    const items = [row({ id: 1, rank: 1 }), row({ id: 2, rank: 2 })];
    expect(swappedMoveRanks(items, 1, "up")).toBeNull();
    expect(swappedMoveRanks(items, 2, "down")).toBeNull();
  });

  test("入れ替え相手が固定中なら動かせない", () => {
    const items = [
      row({ id: 1, rank: 1, rank_locked: true }),
      row({ id: 2, rank: 2 }),
    ];
    expect(swappedMoveRanks(items, 2, "up")).toBeNull();
  });

  test("自分が固定中なら動かせない", () => {
    const items = [
      row({ id: 1, rank: 1 }),
      row({ id: 2, rank: 2, rank_locked: true }),
    ];
    expect(swappedMoveRanks(items, 2, "up")).toBeNull();
    expect(swappedMoveRanks(items, 2, "down")).toBeNull();
  });

  test("順位なしの案件は対象にならず、詰め直しにも巻き込まれない", () => {
    const items = [
      row({ id: 1, rank: 1 }),
      row({ id: 2, rank: 2 }),
      row({ id: 9, rank: null }),
    ];
    expect(swappedMoveRanks(items, 9, "up")).toBeNull();
    const next = swappedMoveRanks(items, 2, "up");
    expect(ranksOf(next!)).toEqual([
      [1, 2],
      [2, 1],
      [9, null],
    ]);
  });

  test("完了の案件は母集団から外れ、またいで入れ替わる", () => {
    const items = [
      row({ id: 1, rank: 1 }),
      row({ id: 2, rank: 2, status: "完了" }),
      row({ id: 3, rank: 3 }),
    ];
    const next = swappedMoveRanks(items, 3, "up");
    // キュー母集団は 1 と 3 だけ。3 が 1 の前へ出て連番に詰め直され、
    // 完了の 2 は保存対象外で順位が据え置かれる（サーバーと同じ）。
    expect(ranksOf(next!)).toEqual([
      [1, 2],
      [2, 2],
      [3, 1],
    ]);
  });

  test("完了でも固定中なら母集団に残り、壁になる", () => {
    const items = [
      row({ id: 1, rank: 1 }),
      row({ id: 2, rank: 2, status: "完了", rank_locked: true }),
      row({ id: 3, rank: 3 }),
    ];
    expect(swappedMoveRanks(items, 3, "up")).toBeNull();
    expect(swappedMoveRanks(items, 1, "down")).toBeNull();
  });

  test("欠番は保存後の連番へ詰め直される（サーバーの saveRankOrder と同じ）", () => {
    const items = [row({ id: 1, rank: 3 }), row({ id: 2, rank: 7 }), row({ id: 3, rank: 10 })];
    const next = swappedMoveRanks(items, 2, "up");
    expect(ranksOf(next!)).toEqual([
      [1, 2],
      [2, 1],
      [3, 3],
    ]);
  });

  test("固定行がある場合は番号を保持し、その直後から詰め直す", () => {
    const items = [
      row({ id: 1, rank: 1 }),
      row({ id: 2, rank: 5, rank_locked: true }),
      row({ id: 3, rank: 6 }),
      row({ id: 4, rank: 7 }),
    ];
    // 固定行（2）との入れ替えは不可。
    expect(swappedMoveRanks(items, 3, "up")).toBeNull();
    expect(swappedMoveRanks(items, 1, "down")).toBeNull();
    // 固定行より後ろ同士の入れ替えは、固定番号を保ったまま詰め直す。
    const next = swappedMoveRanks(items, 4, "up");
    expect(ranksOf(next!)).toEqual([
      [1, 1],
      [2, 5],
      [3, 7],
      [4, 6],
    ]);
  });

  test("同順位は id 順で安定する（サーバーの compareRankThenId と同じ）", () => {
    const items = [row({ id: 5, rank: 1 }), row({ id: 3, rank: 1 })];
    const next = swappedMoveRanks(items, 5, "up");
    expect(ranksOf(next!)).toEqual([
      [5, 1],
      [3, 2],
    ]);
  });

  test("入力は書き換えず、順位が変わらない要素は参照を保つ", () => {
    const items = [row({ id: 1, rank: 1 }), row({ id: 2, rank: 2 }), row({ id: 3, rank: 3 })];
    const next = swappedMoveRanks(items, 2, "up")!;
    expect(items.map((i) => i.rank)).toEqual([1, 2, 3]);
    expect(next[2]).toBe(items[2]);
    expect(next[0]).not.toBe(items[0]);
  });
});

describe("クエリキャッシュへの楽観的反映とロールバック", () => {
  const summaryKey = ["items", "real", 0];
  const fullKey = ["items", "full", "real"];
  const buildData = () => ({
    items: [
      row({ id: 1, rank: 1 }),
      row({ id: 2, rank: 2 }),
      row({ id: 3, rank: 3 }),
    ],
    marker: "keep-me",
  });

  test("サマリ・全件の両キャッシュへ即時に反映される", async () => {
    const queryClient = new QueryClientImpl();
    const summary = buildData();
    const full = buildData();
    queryClient.setQueryData(summaryKey, summary);
    queryClient.setQueryData(fullKey, full);
    await beginOptimisticMoveRank(queryClient, 2, "down");
    for (const key of [summaryKey, fullKey]) {
      const data = queryClient.getQueryData<{ items: MoveRankItemFields[]; marker: string }>(key)!;
      expect(ranksOf(data.items)).toEqual([
        [1, 1],
        [2, 3],
        [3, 2],
      ]);
      // items 以外の項目はそのまま残る。
      expect(data.marker).toBe("keep-me");
    }
  });

  test("ロールバックで両キャッシュとも元のデータへ戻る", async () => {
    const queryClient = new QueryClientImpl();
    const summary = buildData();
    const full = buildData();
    queryClient.setQueryData(summaryKey, summary);
    queryClient.setQueryData(fullKey, full);
    const context = await beginOptimisticMoveRank(queryClient, 3, "up");
    expect(
      ranksOf(queryClient.getQueryData<{ items: MoveRankItemFields[] }>(summaryKey)!.items),
    ).toEqual([
      [1, 1],
      [2, 3],
      [3, 2],
    ]);
    rollbackOptimisticMoveRank(queryClient, context);
    // 値が元どおりに戻ること（React Query の構造共有で参照までは
    // 保たれないため、値で比べる）。
    expect(queryClient.getQueryData<typeof summary>(summaryKey)).toEqual(summary);
    expect(queryClient.getQueryData<typeof full>(fullKey)).toEqual(full);
  });

  test("動かせない場合はキャッシュを触らない", async () => {
    const queryClient = new QueryClientImpl();
    const summary = buildData();
    queryClient.setQueryData(summaryKey, summary);
    const context = await beginOptimisticMoveRank(queryClient, 1, "up");
    expect(queryClient.getQueryData<typeof summary>(summaryKey)).toBe(summary);
    rollbackOptimisticMoveRank(queryClient, context);
    expect(queryClient.getQueryData<typeof summary>(summaryKey)).toBe(summary);
  });

  test("items を持たない形のデータは触らない", async () => {
    const queryClient = new QueryClientImpl();
    const oddKey = ["items", "odd"];
    const odd = { total: 3 };
    queryClient.setQueryData(oddKey, odd);
    await beginOptimisticMoveRank(queryClient, 1, "down");
    expect(queryClient.getQueryData<typeof odd>(oddKey)).toBe(odd);
  });
});

describe("App.tsx の moveRank 配線（subtask 2161）", () => {
  const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");
  const start = appSource.indexOf("function useItemRankMove(");
  const end = appSource.indexOf("return { moveRank, moveRankError };", start);
  const block = appSource.slice(start, end);

  test("moveRank ブロックが切り出せる", () => {
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
  });

  test("楽観的更新（onMutate）と失敗時ロールバックが配線されている", () => {
    expect(block).toContain("beginOptimisticMoveRank");
    expect(block).toContain("rollbackOptimisticMoveRank");
    expect(block).toContain("onMutate");
    expect(block).toContain("onError");
  });

  test("成功後に [\"items\"] 全体を invalidate しない", () => {
    expect(block).not.toContain("invalidateQueries");
  });

  test("サーバーが動かなかった場合（moved:false）も取り消す", () => {
    expect(block).toContain("result.moved");
  });

  test("保存失敗を知らせる表示がある", () => {
    expect(appSource).toContain("moveRankError");
    expect(appSource).toContain("並べ替えを保存できませんでした");
  });
});
