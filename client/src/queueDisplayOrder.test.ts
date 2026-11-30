// item 139 subtask 964（2026-11-22、Codex先生への相談3）：
// 表示順と消化順位の分離。受け入れ条件は次の4つ。
// ① 順位9位の案件が作業中になったら表示では作業中の先頭に出て、
//    順位は9位のまま表示される
// ② 作業が終わったら9位の位置に戻る
// ③ 複数の作業中は元の順位順に並ぶ
// ④ 手動で順位を変えたら表示順も追従する
import { describe, expect, test } from "bun:test";
import {
  hiddenLockBoundaryAfterIds,
  queueDisplayBoundaryIndex,
  queueDisplayItems,
  type QueueDisplayFields,
} from "./queueDisplayOrder";

const item = (
  overrides: Partial<QueueDisplayFields> & { id: number },
): QueueDisplayFields => ({
  rank: null,
  ...overrides,
});

const ids = <T extends QueueDisplayFields>(items: readonly T[]): number[] =>
  items.map((i) => i.id);

describe("queueDisplayItems", () => {
  test("① 9位の作業中案件は表示の先頭に出て、順位は9位のまま", () => {
    const items = [
      item({ id: 1, rank: 1 }),
      item({ id: 2, rank: 2 }),
      item({ id: 9, rank: 9 }),
    ];
    const working = new Set([9]);
    const shown = queueDisplayItems(items, (i) => working.has(i.id));
    expect(ids(shown)).toEqual([9, 1, 2]);
    // rank 自体は書き換わらない（表示する順位番号も9のまま）。
    expect(shown[0]!.rank).toBe(9);
    expect(items.map((i) => i.rank)).toEqual([1, 2, 9]);
  });

  test("② 作業が終わったら9位の位置に戻る", () => {
    const items = [
      item({ id: 1, rank: 1 }),
      item({ id: 2, rank: 2 }),
      item({ id: 9, rank: 9 }),
    ];
    const workingThen = queueDisplayItems(items, (i) => i.id === 9);
    expect(ids(workingThen)).toEqual([9, 1, 2]);
    const afterDone = queueDisplayItems(items, () => false);
    expect(ids(afterDone)).toEqual([1, 2, 9]);
  });

  test("③ 複数の作業中は元の順位順に並ぶ（開始順ではない）", () => {
    const items = [
      item({ id: 1, rank: 1 }),
      item({ id: 2, rank: 2 }),
      item({ id: 5, rank: 5 }),
      item({ id: 9, rank: 9 }),
    ];
    // 9位を先に、5位を後に開始しても、表示は順位順（5→9）。
    const shown = queueDisplayItems(items, (i) => i.id === 5 || i.id === 9);
    expect(ids(shown)).toEqual([5, 9, 1, 2]);
  });

  test("④ 手動で順位を変えたら表示順も追従する", () => {
    const before = [
      item({ id: 1, rank: 1 }),
      item({ id: 6, rank: 6 }),
      item({ id: 9, rank: 9 }),
    ];
    // 作業中の9位を手動で6位→ではなく9位→3位へ変更したとする。
    const afterManual = [
      item({ id: 1, rank: 1 }),
      item({ id: 9, rank: 3 }),
      item({ id: 6, rank: 6 }),
    ];
    const working = new Set([9]);
    expect(ids(queueDisplayItems(before, (i) => working.has(i.id)))).toEqual([
      9, 1, 6,
    ]);
    // 作業中の表示でも新しい順位（3位）で並び、止まったら3位の位置に戻る。
    expect(
      ids(queueDisplayItems(afterManual, (i) => working.has(i.id))),
    ).toEqual([9, 1, 6]);
    expect(ids(queueDisplayItems(afterManual, () => false))).toEqual([
      1, 9, 6,
    ]);
  });

  test("keep で始めた作業も表示上は作業中として上に来る（rank は不変）", () => {
    const items = [item({ id: 1, rank: 1 }), item({ id: 7, rank: 7 })];
    const shown = queueDisplayItems(items, (i) => i.id === 7);
    expect(ids(shown)).toEqual([7, 1]);
    expect(shown[0]!.rank).toBe(7);
  });

  test("作業中が無ければ rank 順そのまま", () => {
    const items = [
      item({ id: 3, rank: 3 }),
      item({ id: 1, rank: 1 }),
      item({ id: 2, rank: 2 }),
    ];
    expect(ids(queueDisplayItems(items, () => false))).toEqual([1, 2, 3]);
  });

  test("全件作業中でも rank 順そのまま", () => {
    const items = [
      item({ id: 3, rank: 3 }),
      item({ id: 1, rank: 1 }),
      item({ id: 2, rank: 2 }),
    ];
    expect(ids(queueDisplayItems(items, () => true))).toEqual([1, 2, 3]);
  });

  test("rank なしは各グループの末尾に置く", () => {
    const items = [
      item({ id: 1, rank: 1 }),
      item({ id: 2, rank: null }),
      item({ id: 3, rank: 2 }),
    ];
    const shown = queueDisplayItems(items, (i) => i.id === 2);
    expect(ids(shown)).toEqual([2, 1, 3]);
    expect(ids(queueDisplayItems(items, () => false))).toEqual([1, 3, 2]);
  });

  test("入力の配列は書き換えない", () => {
    const items = [
      item({ id: 1, rank: 1 }),
      item({ id: 9, rank: 9 }),
    ];
    const snapshot = [...items];
    queueDisplayItems(items, (i) => i.id === 9);
    expect(items).toEqual(snapshot);
  });
});

describe("queueDisplayBoundaryIndex", () => {
  test("作業中2件＋非作業中3件の境界は2（1つだけ）", () => {
    const items = [
      item({ id: 1, rank: 1 }),
      item({ id: 2, rank: 2 }),
      item({ id: 5, rank: 5 }),
      item({ id: 7, rank: 7 }),
      item({ id: 9, rank: 9 }),
    ];
    const working = new Set([5, 9]);
    expect(queueDisplayBoundaryIndex(items, (i) => working.has(i.id))).toBe(
      2,
    );
    // 表示順は作業中の prefix＋非作業中の suffix で、混ざらない。
    const shown = queueDisplayItems(items, (i) => working.has(i.id));
    expect(ids(shown)).toEqual([5, 9, 1, 2, 7]);
    const boundary = queueDisplayBoundaryIndex(items, (i) =>
      working.has(i.id),
    )!;
    expect(shown.slice(0, boundary).every((i) => working.has(i.id))).toBe(
      true,
    );
    expect(shown.slice(boundary).every((i) => !working.has(i.id))).toBe(true);
  });

  test("作業中なし・全件作業中・空のとき境界は無い", () => {
    const items = [item({ id: 1, rank: 1 }), item({ id: 2, rank: 2 })];
    expect(queueDisplayBoundaryIndex(items, () => false)).toBeNull();
    expect(queueDisplayBoundaryIndex(items, () => true)).toBeNull();
    expect(queueDisplayBoundaryIndex([], () => true)).toBeNull();
  });
});

describe("hiddenLockBoundaryAfterIds", () => {
  test("固定の転職活動案件がメイン2件の間に挟まる：境界は手前のメイン案件", () => {
    const main = [item({ id: 1, rank: 1 }), item({ id: 2, rank: 3 })];
    const all = [
      item({ id: 1, rank: 1 }),
      item({ id: 10, rank: 2, rank_locked: true }),
      item({ id: 2, rank: 3 }),
    ];
    expect([...hiddenLockBoundaryAfterIds(main, all)]).toEqual([1]);
  });

  test("作業中で表示順が変わっても境界は k 番目の表示案件の直後", () => {
    // 全順位：A(1位)・固定の転職活動(2位)・B(3位)。Bが作業中で
    // 表示順は [B, A]。固定行より前のメイン案件は A だけ（k=1）な
    // ので、境界は表示順の1番目＝B の直後。
    const display = [item({ id: 2, rank: 3 }), item({ id: 1, rank: 1 })];
    const all = [
      item({ id: 1, rank: 1 }),
      item({ id: 10, rank: 2, rank_locked: true }),
      item({ id: 2, rank: 3 }),
    ];
    expect([...hiddenLockBoundaryAfterIds(display, all)]).toEqual([2]);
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
