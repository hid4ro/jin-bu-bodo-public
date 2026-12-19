// sub 2017（2026-12-06、2026-11-30 本人決定 20:10、Claude案
// 回答①）：表示だけの浮上を廃止した。表示は消化順位（rank）
// どおりの一列で、作業中の行は順位の場所のまま緑になる。従来の
// 浮上ロジック（item 139 subtask 964「作業中を先に、その後は消化順」
// queueDisplayItems／queueDisplayBoundaryIndex）はこの決定で
// 削除したため、このテストファイルからも浮上・境界の describe を
// 削除する。残る hiddenLockBoundaryAfterIds は、表示順が rank 順
// になった前提で同じ計算を続ける（境界は表示順の k 番目の行の直後）。
import { describe, expect, test } from "bun:test";
import {
  hiddenLockBoundaryAfterIds,
  type QueueDisplayFields,
} from "./queueDisplayOrder";

const item = (
  overrides: Partial<QueueDisplayFields> & { id: number },
): QueueDisplayFields => ({
  rank: null,
  ...overrides,
});

describe("hiddenLockBoundaryAfterIds", () => {
  test("固定の個人の用事案件がメイン2件の間に挟まる：境界は手前のメイン案件", () => {
    const main = [item({ id: 1, rank: 1 }), item({ id: 2, rank: 3 })];
    const all = [
      item({ id: 1, rank: 1 }),
      item({ id: 10, rank: 2, rank_locked: true }),
      item({ id: 2, rank: 3 }),
    ];
    expect([...hiddenLockBoundaryAfterIds(main, all)]).toEqual([1]);
  });

  test("表示順は rank 順のため境界は k 番目の表示案件の直後（作業中でも変わらない）", () => {
    // 全順位：A(1位)・固定の個人の用事(2位)・B(3位)。表示順は
    // rank 順 [A, B]（sub 2017：作業中でも浮上しない）。固定行より
    // 前のメイン案件は A だけ（k=1）なので、境界は表示順の1番目
    // ＝A の直後。
    const display = [item({ id: 1, rank: 1 }), item({ id: 2, rank: 3 })];
    const all = [
      item({ id: 1, rank: 1 }),
      item({ id: 10, rank: 2, rank_locked: true }),
      item({ id: 2, rank: 3 }),
    ];
    expect([...hiddenLockBoundaryAfterIds(display, all)]).toEqual([1]);
  });

  test("固定行が先頭（k=0）のとき境界は無い", () => {
    const main = [item({ id: 1, rank: 1 }), item({ id: 2, rank: 2 })];
    const all = [
      item({ id: 10, rank: 1, rank_locked: true }),
      item({ id: 1, rank: 1 }),
      item({ id: 2, rank: 2 }),
    ];
    expect([...hiddenLockBoundaryAfterIds(main, all)]).toEqual([]);
  });

  test("複数の固定行はそれぞれの位置に境界を作る", () => {
    const main = [
      item({ id: 1, rank: 1 }),
      item({ id: 2, rank: 3 }),
      item({ id: 3, rank: 5 }),
    ];
    const all = [
      item({ id: 1, rank: 1 }),
      item({ id: 10, rank: 2, rank_locked: true }),
      item({ id: 2, rank: 3 }),
      item({ id: 11, rank: 4, rank_locked: true }),
      item({ id: 3, rank: 5 }),
    ];
    expect([...hiddenLockBoundaryAfterIds(main, all)].sort()).toEqual([1, 2]);
  });

  test("メイン列の固定行は隠れた境界を作らない", () => {
    const main = [
      item({ id: 1, rank: 1, rank_locked: true }),
      item({ id: 2, rank: 2 }),
    ];
    expect([...hiddenLockBoundaryAfterIds(main, main)]).toEqual([]);
  });
});
