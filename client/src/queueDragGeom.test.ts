// 見た目ラウンド再レビュー2巡目の中指摘（subtask 1669）の回帰テスト：
// 固定境界の帯がある並びでドラッグしたとき、プレビューと着地の
// 位置計算が一致すること。空きは行ではなく位置（スロット）に
// ひもづく。
import { describe, expect, test } from "bun:test";
import {
  queueDragDelta,
  queueOrderAtPointer,
  queueTopInOrder,
  queueUpwardLimit,
  type QueueDragGeomCore,
} from "./queueDragGeom";

type Row = { id: number };
// 固定行 F（id 1）→ 境界帯 → A（id 2）→ B（id 3）の開始時の並び。
// 帯はスロット1の空きに含まれる（行間8＋帯32＝40）。
const F: Row = { id: 1 };
const A: Row = { id: 2 };
const B: Row = { id: 3 };
const startOrder = [F, A, B];
const heights = new Map([
  [1, 50],
  [2, 100],
  [3, 100],
]);
const slotGaps = [0, 40, 8];

const geom = (
  id: number,
  dy: number,
  overrides?: Partial<QueueDragGeomCore<Row>>,
): QueueDragGeomCore<Row> => ({
  id,
  startY: 1000,
  currentY: 1000 + dy,
  minDelta: -Infinity,
  maxDelta: Infinity,
  firstPosition: 0,
  lastPosition: 2,
  heights,
  slotGaps,
  startOrder,
  ...overrides,
});

const ids = (rows: readonly Row[]): number[] => rows.map((r) => r.id);

describe("queueTopInOrder（空きはスロットにひもづく）", () => {
  test("開始時の並びでの上端位置", () => {
    expect(queueTopInOrder(startOrder, heights, slotGaps, 1)).toBe(0);
    expect(queueTopInOrder(startOrder, heights, slotGaps, 2)).toBe(90);
    expect(queueTopInOrder(startOrder, heights, slotGaps, 3)).toBe(198);
  });

  test("入れ替えた並びでも帯の空きは位置に残る", () => {
    const swapped = [F, B, A];
    // B の上端は帯込みのスロット空き（40）を含む 90。
    // 行ひもづけだった頃の計算では B 自身の空き（8）しか付かず
    // 58 になり、本来の行頭より 32px 上に配置されて帯に重なった。
    expect(queueTopInOrder(swapped, heights, slotGaps, 3)).toBe(90);
    expect(queueTopInOrder(swapped, heights, slotGaps, 2)).toBe(198);
    expect(queueTopInOrder(swapped, heights, slotGaps, 1)).toBe(0);
  });
});

describe("queueOrderAtPointer", () => {
  test("B を A の前へ移すとプレビュー順は [F, B, A]", () => {
    const order = queueOrderAtPointer(geom(3, -120, { firstPosition: 1 }));
    expect(ids(order)).toEqual([1, 3, 2]);
    // プレビューと着地は同じ位置計算：B の上端は帯込みで 90。
    expect(queueTopInOrder(order, heights, slotGaps, 3)).toBe(90);
  });

  test("A を B の後ろへ移しても同じ並び・同じ位置になる", () => {
    const order = queueOrderAtPointer(geom(2, 120, { firstPosition: 1 }));
    expect(ids(order)).toEqual([1, 3, 2]);
    expect(queueTopInOrder(order, heights, slotGaps, 2)).toBe(198);
  });

  test("動かさなければ並びは変わらない", () => {
    expect(ids(queueOrderAtPointer(geom(2, 0, { firstPosition: 1 })))).toEqual([
      1, 2, 3,
    ]);
    expect(ids(queueOrderAtPointer(geom(3, 0, { firstPosition: 1 })))).toEqual([
      1, 2, 3,
    ]);
  });

  test("固定行は越えられない（firstPosition でクランプ）", () => {
    const order = queueOrderAtPointer(geom(3, -10000, { firstPosition: 1 }));
    expect(ids(order)).toEqual([1, 3, 2]);
  });
});

describe("queueDragDelta", () => {
  test("移動量は minDelta／maxDelta でクランプされる", () => {
    const g = { startY: 100, currentY: 500, minDelta: -50, maxDelta: 120 };
    expect(queueDragDelta(g)).toBe(120);
    expect(queueDragDelta({ ...g, currentY: -500 })).toBe(-50);
    expect(queueDragDelta({ ...g, currentY: 160 })).toBe(60);
  });
});

describe("queueUpwardLimit（visual5：上方向の上限は帯の直後の行の上端）", () => {
  // 固定行 F（高さ50、上端0）→ 帯（スロット空き40＝行間8＋帯32、
  // 帯は 50〜82）→ A（上端90）→ B（上端198）の開始時の並び。
  const limit = (
    id: number,
    opts?: { locked?: number[]; hidden?: number[] },
  ) => {
    const index = startOrder.findIndex((row) => row.id === id);
    return queueUpwardLimit({
      order: startOrder,
      heights,
      slotGaps,
      index,
      isLocked: (row) => (opts?.locked ?? [1]).includes(row.id),
      hasHiddenBoundary: (row) => (opts?.hidden ?? []).includes(row.id),
    });
  };

  test("B の上限は A の上端（90）で、帯の上には出ない", () => {
    const { firstPosition, minDelta } = limit(3);
    expect(firstPosition).toBe(1);
    // 固定行の下端まで許す旧計算では -148（上端 50＝帯の上端）。
    expect(minDelta).toBe(-108);
    // 140px 上へ引いてもクランプで上端 90 に止まり、帯（50〜82）に重ならない。
    const top = queueTopInOrder(startOrder, heights, slotGaps, 3);
    const clamped = top + queueDragDelta({
      startY: 1000,
      currentY: 1000 - 140,
      minDelta,
      maxDelta: Infinity,
    });
    expect(clamped).toBe(90);
    expect(clamped).toBeGreaterThan(82);
  });

  test("帯の直後の行 A は上へ動けない", () => {
    const { firstPosition, minDelta } = limit(2);
    expect(firstPosition).toBe(1);
    expect(minDelta).toBe(0);
  });

  test("固定境界が無ければ上方向は無制限", () => {
    const { firstPosition, minDelta } = limit(3, { locked: [] });
    expect(firstPosition).toBe(0);
    expect(minDelta).toBe(-Infinity);
  });

  test("隠れた境界（個人の用事欄の固定行）でも同じ上限になる", () => {
    const { firstPosition, minDelta } = limit(3, {
      locked: [],
      hidden: [1],
    });
    expect(firstPosition).toBe(1);
    expect(minDelta).toBe(-108);
  });
});
