// item 174 やり直し（2026-11-21）の新仕様：未完了はグループをまたいで
// 自由に並べ替え、完了済みは完了が新しい順に自動整列する。
import { describe, expect, test } from "bun:test";
import {
  manualOrderIds,
  planSubtaskDragCommit,
  planSubtaskDragOrder,
  planSubtaskMove,
  subtaskDragDelta,
  subtaskHandleVisible,
  subtaskMoveDisabled,
  subtaskOrderAtPointer,
  subtaskTopInOrder,
  subtasksInOrder,
  type SubtaskDragGeom,
  type SubtaskOrderFields,
} from "./subtaskOrder";

const sub = (
  overrides: Partial<SubtaskOrderFields> & { id: number },
): SubtaskOrderFields => ({
  start_at: null,
  ...overrides,
});

describe("compareSubtaskOrder / subtasksInOrder", () => {
  test("未完了は作業中・予定の区別なく sort_order 1本で並ぶ", () => {
    const subs = [
      sub({ id: 1, start_at: "2026-11-20T09:00:00", sort_order: 1 }), // 作業中
      sub({ id: 2, start_at: null, sort_order: 0 }), // 予定
      sub({ id: 3, start_at: "2026-11-20T10:00:00", sort_order: 2 }), // 作業中
    ];
    // 手動順で予定の id:2 を先頭へ
    expect(subtasksInOrder(subs).map((s) => s.id)).toEqual([2, 1, 3]);
  });

  test("完了済みは後ろに完了が新しい順で自動整列する", () => {
    const subs = [
      sub({ id: 1, done: true, end_at: "2026-11-19T10:00:00" }),
      sub({ id: 2, start_at: null, sort_order: 0 }),
      sub({ id: 3, done: true, end_at: "2026-11-20T10:00:00" }),
      sub({ id: 4, done: true, end_at: null }),
    ];
    expect(subtasksInOrder(subs).map((s) => s.id)).toEqual([2, 3, 1, 4]);
  });

  test("sort_order 同点は開始日時昇順、最後は id 昇順", () => {
    const subs = [
      sub({ id: 5, start_at: "2026-11-21T09:00:00", sort_order: 0 }),
      sub({ id: 4, start_at: "2026-11-20T09:00:00", sort_order: 0 }),
      sub({ id: 6, start_at: null, sort_order: 0 }),
    ];
    expect(subtasksInOrder(subs).map((s) => s.id)).toEqual([4, 5, 6]);
  });
});

describe("planSubtaskMove", () => {
  // 旧グループ境界をまたぐ入れ替え：作業中 id:1 の下に予定 id:2
  const subs = [
    sub({ id: 1, start_at: "2026-11-20T09:00:00", sort_order: 0 }),
    sub({ id: 2, start_at: null, sort_order: 1 }),
    sub({ id: 3, start_at: null, sort_order: 2 }),
    sub({ id: 4, done: true, end_at: "2026-11-20T12:00:00", sort_order: 3 }),
  ];

  test("予定を上へ動かして作業中と入れ替えられる", () => {
    const plan = planSubtaskMove(subs, 2, "up");
    expect(plan).toEqual({
      ordered_ids: [2, 1, 3],
      expected_ordered_ids: [1, 2, 3],
    });
  });

  test("作業中を下へ動かして予定と入れ替えられる", () => {
    const plan = planSubtaskMove(subs, 1, "down");
    expect(plan).toEqual({
      ordered_ids: [2, 1, 3],
      expected_ordered_ids: [1, 2, 3],
    });
  });

  test("完了済みは動かせない", () => {
    expect(planSubtaskMove(subs, 4, "up")).toBeNull();
    expect(planSubtaskMove(subs, 4, "down")).toBeNull();
  });

  test("未完了の末尾から完了分へは越えられない", () => {
    expect(planSubtaskMove(subs, 3, "down")).toBeNull();
  });

  test("先頭の上・存在しない id は動かせない", () => {
    expect(planSubtaskMove(subs, 1, "up")).toBeNull();
    expect(planSubtaskMove(subs, 99, "up")).toBeNull();
  });
});

describe("subtaskMoveDisabled", () => {
  const subs = [
    sub({ id: 1, start_at: "2026-11-20T09:00:00", sort_order: 0 }),
    sub({ id: 2, start_at: null, sort_order: 1 }),
    sub({ id: 3, done: true, end_at: "2026-11-20T12:00:00", sort_order: 2 }),
  ];

  test("未完了同士はグループをまたいでも押せる", () => {
    expect(subtaskMoveDisabled(subs, 2, "up")).toBe(false);
    expect(subtaskMoveDisabled(subs, 1, "down")).toBe(false);
  });

  test("完了済みは両方向とも押せない", () => {
    expect(subtaskMoveDisabled(subs, 3, "up")).toBe(true);
    expect(subtaskMoveDisabled(subs, 3, "down")).toBe(true);
  });

  test("未完了の末尾の下・先頭の上は押せない", () => {
    expect(subtaskMoveDisabled(subs, 2, "down")).toBe(true);
    expect(subtaskMoveDisabled(subs, 1, "up")).toBe(true);
  });
});

describe("manualOrderIds", () => {
  test("完了済みを除いた未完了だけの手動順を返す", () => {
    const subs = [
      sub({ id: 1, sort_order: 2 }),
      sub({ id: 2, done: true, sort_order: 0 }),
      sub({ id: 3, sort_order: 1 }),
    ];
    expect(manualOrderIds(subs)).toEqual([3, 1]);
  });
});

describe("subtaskTopInOrder / subtaskDragDelta", () => {
  const heights = new Map([
    [1, 20],
    [2, 30],
    [3, 20],
  ]);
  test("上端位置は先行する行の高さの合計", () => {
    expect(subtaskTopInOrder([1, 2, 3], heights, 1)).toBe(0);
    expect(subtaskTopInOrder([1, 2, 3], heights, 2)).toBe(20);
    expect(subtaskTopInOrder([1, 2, 3], heights, 3)).toBe(50);
  });
  test("移動量はポインタの差分そのまま（クランプなし）", () => {
    const geom: SubtaskDragGeom = {
      id: 1,
      startY: 100,
      currentY: 260,
      heights,
      startOrder: [1, 2, 3],
      startManualOrder: [1, 2, 3],
    };
    expect(subtaskDragDelta(geom)).toBe(160);
  });
});

describe("subtaskOrderAtPointer", () => {
  // 全行 20px、開始順 [1, 2, 3, 4]（上端は 0/20/40/60、中心は 10/30/50/70）
  const heights = new Map([
    [1, 20],
    [2, 20],
    [3, 20],
    [4, 20],
  ]);
  const geom = (id: number, dy: number): SubtaskDragGeom => ({
    id,
    startY: 100,
    currentY: 100 + dy,
    heights,
    startOrder: [1, 2, 3, 4],
    startManualOrder: [1, 2, 3, 4],
  });

  test("動かさなければ順序はそのまま", () => {
    expect(subtaskOrderAtPointer(geom(2, 0))).toEqual([1, 2, 3, 4]);
  });

  test("中心が隣の中心を越えるまでは入れ替わらない", () => {
    // id:1 の中心は 10+dy。id:2 の中心 30 を越えるのは dy>20。
    expect(subtaskOrderAtPointer(geom(1, 20))).toEqual([1, 2, 3, 4]);
    expect(subtaskOrderAtPointer(geom(1, 21))).toEqual([2, 1, 3, 4]);
  });

  test("下へ大きく動かすと末尾まで進む", () => {
    expect(subtaskOrderAtPointer(geom(1, 100))).toEqual([2, 3, 4, 1]);
  });

  test("上へ動かすと前の行と入れ替わる", () => {
    // id:3 の中心は 50+dy。id:2 の中心 30 を下回るのは dy<-20。
    expect(subtaskOrderAtPointer(geom(3, -21))).toEqual([1, 3, 2, 4]);
  });

  test("先頭を上へ・末尾を下へ動かしてもブロックの外へ出ない", () => {
    expect(subtaskOrderAtPointer(geom(1, -100))).toEqual([1, 2, 3, 4]);
    expect(subtaskOrderAtPointer(geom(4, 100))).toEqual([1, 2, 3, 4]);
  });

  test("高さが違う行でも中心同士で判定する", () => {
    const mixed = new Map([
      [1, 40],
      [2, 10],
      [3, 10],
    ]);
    const g: SubtaskDragGeom = {
      id: 1,
      startY: 0,
      currentY: 26,
      heights: mixed,
      startOrder: [1, 2, 3],
      startManualOrder: [1, 2, 3],
    };
    // id:1 の中心は 20+26=46。id:2 の中心 45 を越え、id:3 の中心 55 は越えない。
    expect(subtaskOrderAtPointer(g)).toEqual([2, 1, 3]);
  });

  test("開始順に無い id では開始順をそのまま返す", () => {
    expect(subtaskOrderAtPointer(geom(99, 50))).toEqual([1, 2, 3, 4]);
  });
});

describe("planSubtaskDragOrder", () => {
  const subs = [
    sub({ id: 1, sort_order: 0 }),
    sub({ id: 2, sort_order: 1 }),
    sub({ id: 3, sort_order: 2 }),
    sub({ id: 4, done: true, end_at: "2026-11-20T12:00:00", sort_order: 3 }),
  ];

  test("未完了の並べ替えから保存内容を作る", () => {
    expect(planSubtaskDragOrder(subs, [3, 1, 2])).toEqual({
      ordered_ids: [3, 1, 2],
      expected_ordered_ids: [1, 2, 3],
    });
  });

  test("表示順が変わっていなければ保存しない", () => {
    expect(planSubtaskDragOrder(subs, [1, 2, 3])).toBeNull();
  });

  test("完了済みを含む並びは保存しない", () => {
    expect(planSubtaskDragOrder(subs, [1, 2, 4])).toBeNull();
    expect(planSubtaskDragOrder(subs, [4, 1, 2, 3])).toBeNull();
  });

  test("欠け・重複のある並びは保存しない", () => {
    expect(planSubtaskDragOrder(subs, [1, 2])).toBeNull();
    expect(planSubtaskDragOrder(subs, [1, 1, 2])).toBeNull();
    expect(planSubtaskDragOrder(subs, [1, 2, 99])).toBeNull();
  });
});

describe("planSubtaskDragCommit（開始時スナップショット基準、指摘1）", () => {
  const geom = (
    overrides?: Partial<SubtaskDragGeom>,
  ): SubtaskDragGeom => ({
    id: 1,
    startY: 0,
    currentY: 0,
    heights: new Map(),
    startOrder: [1, 2, 3],
    startManualOrder: [1, 2, 3],
    ...overrides,
  });
  // ドラッグ開始時点のデータ（未完了 1,2,3＋完了済み 4）
  const subs = [
    sub({ id: 1, sort_order: 0 }),
    sub({ id: 2, sort_order: 1 }),
    sub({ id: 3, sort_order: 2 }),
    sub({ id: 4, done: true, end_at: "2026-11-20T12:00:00", sort_order: 3 }),
  ];

  test("開始時から変わっていなければ開始時の expected で保存する", () => {
    expect(planSubtaskDragCommit(geom(), subs, [3, 1, 2])).toEqual({
      kind: "save",
      plan: { ordered_ids: [3, 1, 2], expected_ordered_ids: [1, 2, 3] },
    });
  });

  test("ドロップ順が開始時の表示順と同じなら送信しない", () => {
    expect(planSubtaskDragCommit(geom(), subs, [1, 2, 3])).toEqual({
      kind: "noop",
    });
  });

  test("開始後に別端末が並べ替えたら送信しない（順序の変化）", () => {
    // ドラッグ中に別端末が id:2 と id:3 を入れ替えた後の最新データ。
    // 旧実装はこの最新データから expected を作って保存してしまい、
    // 別端末の並べ替えを開始時の古い並びで巻き戻せた。
    const changed = [
      sub({ id: 1, sort_order: 0 }),
      sub({ id: 2, sort_order: 2 }),
      sub({ id: 3, sort_order: 1 }),
      sub({ id: 4, done: true, end_at: "2026-11-20T12:00:00", sort_order: 3 }),
    ];
    expect(planSubtaskDragCommit(geom(), changed, [3, 1, 2])).toEqual({
      kind: "stale",
    });
  });

  test("開始後に未完了が増えたら送信しない（顔ぶれの変化）", () => {
    const changed = [...subs, sub({ id: 5, sort_order: 3 })];
    expect(planSubtaskDragCommit(geom(), changed, [3, 1, 2])).toEqual({
      kind: "stale",
    });
  });

  test("開始後に未完了が完了したら送信しない（顔ぶれの変化）", () => {
    const changed = [
      sub({ id: 1, sort_order: 0 }),
      sub({ id: 2, done: true, end_at: "2026-11-21T09:00:00", sort_order: 1 }),
      sub({ id: 3, sort_order: 2 }),
      sub({ id: 4, done: true, end_at: "2026-11-20T12:00:00", sort_order: 3 }),
    ];
    expect(planSubtaskDragCommit(geom(), changed, [3, 1, 2])).toEqual({
      kind: "stale",
    });
  });

  test("表示順が同じでも手動順が変わっていたら送信しない", () => {
    // sort_order 同点では表示順は開始日時で決まるため、表示順が
    // そのままでも手動順（sort_order→id）だけ変わることがある。
    const start = [
      sub({ id: 1, sort_order: 0, start_at: "2026-11-21T10:00:00" }),
      sub({ id: 2, sort_order: 0, start_at: "2026-11-21T09:00:00" }),
      sub({ id: 3, sort_order: 1, start_at: null }),
    ];
    // 開始時：表示順 [2, 1, 3]、手動順 [1, 2, 3]
    expect(subtasksInOrder(start).map((s) => s.id)).toEqual([2, 1, 3]);
    expect(manualOrderIds(start)).toEqual([1, 2, 3]);
    const g = geom({ startOrder: [2, 1, 3], startManualOrder: [1, 2, 3] });
    const changed = [
      sub({ id: 1, sort_order: 1, start_at: "2026-11-21T10:00:00" }),
      sub({ id: 2, sort_order: 0, start_at: "2026-11-21T09:00:00" }),
      sub({ id: 3, sort_order: 1, start_at: "2026-11-21T11:00:00" }),
    ];
    // 変更後：表示順は [2, 1, 3] のまま、手動順は [2, 1, 3] に変化
    expect(subtasksInOrder(changed).map((s) => s.id)).toEqual([2, 1, 3]);
    expect(manualOrderIds(changed)).toEqual([2, 1, 3]);
    expect(planSubtaskDragCommit(g, changed, [1, 2, 3])).toEqual({
      kind: "stale",
    });
  });

  test("expected_ordered_ids は表示順ではなく開始時の手動順を使う", () => {
    // sort_order 同点で表示順と手動順が食い違う開始状態。ドロップで
    // id:1 を先頭へ持ってきたとき、expected は手動順スナップ
    // ショット [1, 2, 3]（表示順の [2, 1, 3] ではない）。
    const start = [
      sub({ id: 1, sort_order: 0, start_at: "2026-11-21T10:00:00" }),
      sub({ id: 2, sort_order: 0, start_at: "2026-11-21T09:00:00" }),
      sub({ id: 3, sort_order: 1, start_at: null }),
    ];
    const g = geom({ startOrder: [2, 1, 3], startManualOrder: [1, 2, 3] });
    expect(planSubtaskDragCommit(g, start, [1, 2, 3])).toEqual({
      kind: "save",
      plan: { ordered_ids: [1, 2, 3], expected_ordered_ids: [1, 2, 3] },
    });
  });

  test("ドロップ順が開始時表示順の並べ替えでなければ送信しない", () => {
    expect(planSubtaskDragCommit(geom(), subs, [1, 2, 99])).toEqual({
      kind: "stale",
    });
    expect(planSubtaskDragCommit(geom(), subs, [1, 2])).toEqual({
      kind: "stale",
    });
    expect(planSubtaskDragCommit(geom(), subs, [1, 1, 2])).toEqual({
      kind: "stale",
    });
  });
});

describe("subtaskHandleVisible（ハンドル表示条件、subtask 861）", () => {
  test("未完了・通常状態では出す（未完了の件数に依存しない）", () => {
    expect(
      subtaskHandleVisible({
        done: false,
        isEditing: false,
        dragDisabled: false,
      }),
    ).toBe(true);
  });

  test("完了済みの行には出さない", () => {
    expect(
      subtaskHandleVisible({
        done: true,
        isEditing: false,
        dragDisabled: false,
      }),
    ).toBe(false);
  });

  test("その行を編集中は出さない", () => {
    expect(
      subtaskHandleVisible({
        done: false,
        isEditing: true,
        dragDisabled: false,
      }),
    ).toBe(false);
  });

  test("操作を止める間（dragDisabled）は出さない", () => {
    expect(
      subtaskHandleVisible({
        done: false,
        isEditing: false,
        dragDisabled: true,
      }),
    ).toBe(false);
  });
});
