// キュー着手2モード化（2026-11-21、item 139／subtask 848、Codex先生の
// 確定設計）の受け入れ確認5ケースを、計画レベル（planQueueStart）で
// 押さえるテスト。DB バッチへの組み込みは actions.ts 側の責務で、
// ここでは「どの順位計画になるか」だけを検証する。
import { describe, expect, test } from "bun:test";
import {
  planQueueStart,
  queueOrderedIds,
  type QueueRankRowInput,
  type QueueStartItemInput,
} from "./queueStart";

function row(
  id: number,
  rank: number | null,
  opts: { status?: string | null; rankLocked?: number } = {},
): QueueRankRowInput {
  return {
    id,
    rank,
    status: opts.status ?? null,
    rankLocked: opts.rankLocked ?? 0,
  };
}

function item(
  id: number,
  opts: Partial<QueueStartItemInput> = {},
): QueueStartItemInput {
  return {
    id,
    status: null,
    rank: null,
    rankLocked: 0,
    restorePending: false,
    ...opts,
  };
}

describe("受け入れ1: キュー外案件を先頭側に入れて着手できる", () => {
  test("作業中ブロックの直後に入り、後ろだけが繰り下がる", () => {
    // キュー: 1位A(作業中) 2位B(作業中) 3位C。キュー外の X を着手。
    const rows = [row(1, 1), row(2, 2), row(3, 3)];
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows,
      workingIds: new Set([1, 2]),
    });
    expect(plan.kind).toBe("insert");
    if (plan.kind !== "insert") return;
    expect(plan.insertIndex).toBe(2);
    expect(plan.targetRank).toBe(3);
    // A・B は不変、C だけが 3→4 へ繰り下がり、X が 3 に入る。
    expect(plan.changes).toEqual([
      [18, 3],
      [3, 4],
    ]);
    expect(plan.currentOrderedIds).toEqual([1, 2, 3]);
    // 照合スナップショットは順位を持つ全行（id 順）。
    expect(plan.expected).toEqual([
      [1, 1, 0],
      [2, 2, 0],
      [3, 3, 0],
    ]);
  });

  test("先頭に作業中案件がなければ1位に入る", () => {
    const rows = [row(1, 1), row(2, 2)];
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows,
      workingIds: new Set(),
    });
    expect(plan.kind).toBe("insert");
    if (plan.kind !== "insert") return;
    expect(plan.insertIndex).toBe(0);
    expect(plan.targetRank).toBe(1);
    expect(plan.changes).toEqual([
      [18, 1],
      [1, 2],
      [2, 3],
    ]);
  });

  test("作業中は先頭の連続区間だけを見る（途中の作業中は数えない）", () => {
    const rows = [row(1, 1), row(2, 2), row(3, 3)];
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows,
      // 2位だけ作業中でも、先頭が作業中でなければブロックは空。
      workingIds: new Set([2]),
    });
    expect(plan.kind).toBe("insert");
    if (plan.kind !== "insert") return;
    expect(plan.insertIndex).toBe(0);
    expect(plan.targetRank).toBe(1);
  });

  test("キューが空なら1位で入る", () => {
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows: [],
      workingIds: new Set(),
    });
    expect(plan.kind).toBe("insert");
    if (plan.kind !== "insert") return;
    expect(plan.targetRank).toBe(1);
    expect(plan.changes).toEqual([[18, 1]]);
    expect(plan.expected).toEqual([]);
  });

  test("続けて着手した案件は作業中ブロックの後ろに順に加わる", () => {
    // 1回目: X が作業中ブロック（A）の直後に入る。
    const first = planQueueStart({
      item: item(18),
      mode: "front",
      rows: [row(1, 1), row(2, 2)],
      workingIds: new Set([1]),
    });
    expect(first.kind).toBe("insert");
    if (first.kind !== "insert") return;
    expect(first.targetRank).toBe(2);
    // 2回目: X が作業中になった状態で Y を着手すると、Y は X の直後。
    const rowsAfter = [row(1, 1), row(18, 2), row(2, 3)];
    const second = planQueueStart({
      item: item(19),
      mode: "front",
      rows: rowsAfter,
      workingIds: new Set([1, 18]),
    });
    expect(second.kind).toBe("insert");
    if (second.kind !== "insert") return;
    expect(second.insertIndex).toBe(2);
    expect(second.targetRank).toBe(3);
    expect(second.changes).toEqual([
      [19, 3],
      [2, 4],
    ]);
  });

  test("完了案件の再オープンでも先頭側に入る", () => {
    const plan = planQueueStart({
      item: item(18, { status: "完了" }),
      mode: "front",
      rows: [row(1, 1)],
      workingIds: new Set([1]),
    });
    expect(plan.kind).toBe("insert");
    if (plan.kind !== "insert") return;
    expect(plan.targetRank).toBe(2);
  });
});

describe("受け入れ2: 下位案件を順位のまま並行着手できる", () => {
  test("順位あり案件は mode=keep で順位に触らない", () => {
    const plan = planQueueStart({
      item: item(7, { rank: 5 }),
      mode: "keep",
      rows: [row(7, 5)],
      workingIds: new Set(),
    });
    expect(plan.kind).toBe("none");
  });

  test("順位あり案件は mode 未指定でも順位に触らない（既存の呼び出し側は無変更で動く）", () => {
    const plan = planQueueStart({
      item: item(7, { rank: 5 }),
      mode: undefined,
      rows: [row(7, 5)],
      workingIds: new Set(),
    });
    expect(plan.kind).toBe("none");
  });

  test("順位あり案件に mode=front を渡しても並べ替えはしない", () => {
    const plan = planQueueStart({
      item: item(7, { rank: 5 }),
      mode: "front",
      rows: [row(1, 1), row(7, 5)],
      workingIds: new Set([1]),
    });
    expect(plan.kind).toBe("none");
  });
});

describe("受け入れ3: 固定で挿入が拒否される", () => {
  test("1位が固定で作業中でなければ、先頭への挿入は拒否される", () => {
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows: [row(1, 1, { rankLocked: 1 }), row(2, 2)],
      workingIds: new Set(),
    });
    expect(plan.kind).toBe("error");
    if (plan.kind !== "error") return;
    expect(plan.error).toContain("固定順位");
    // 拒否時は最新順が返る（再選択できるように）。
    expect(plan.currentOrderedIds).toEqual([1, 2]);
  });

  test("作業中ブロックの直後が固定行で詰まっている場合も拒否される", () => {
    // A(1位・作業中) の直後が固定の L(2位)。X の入る番号がない。
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows: [row(1, 1), row(2, 2, { rankLocked: 1 })],
      workingIds: new Set([1]),
    });
    expect(plan.kind).toBe("error");
  });

  test("固定行の手前に空きがあれば挿入できる（固定行は番号を保持）", () => {
    // A(1位・作業中) L(3位・固定) B(4位)。X は 2 位に入れる。
    const rows = [row(1, 1), row(2, 3, { rankLocked: 1 }), row(3, 4)];
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows,
      workingIds: new Set([1]),
    });
    expect(plan.kind).toBe("insert");
    if (plan.kind !== "insert") return;
    expect(plan.targetRank).toBe(2);
    // 変わるのは X だけ。固定行・B は番号そのまま。
    expect(plan.changes).toEqual([[18, 2]]);
    expect(plan.expected).toEqual([
      [1, 1, 0],
      [2, 3, 1],
      [3, 4, 0],
    ]);
  });
});

describe("受け入れ4: 手動並べ替えと着手が競合したら最新順が返る", () => {
  test("並べ替え後の順番が currentOrderedIds にそのまま返る", () => {
    // 別端末で並べ替えが済んだ後の状態（B, A, C の順）。
    const rows = [row(2, 1), row(1, 2), row(3, 3)];
    expect(queueOrderedIds(rows)).toEqual([2, 1, 3]);
    // mode 未指定のエラーでも最新順が返るので、呼び出し側は
    // expected_ordered_ids と照合して競合を検出できる。
    const plan = planQueueStart({
      item: item(18),
      mode: undefined,
      rows,
      workingIds: new Set(),
    });
    expect(plan.kind).toBe("error");
    if (plan.kind !== "error") return;
    expect(plan.currentOrderedIds).toEqual([2, 1, 3]);
  });

  test("挿入計画の expected は並べ替え後の状態を写す（古い前提の保存は照合で外れる）", () => {
    const rows = [row(2, 1), row(1, 2), row(3, 3)];
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows,
      workingIds: new Set([2]),
    });
    expect(plan.kind).toBe("insert");
    if (plan.kind !== "insert") return;
    // 作業中ブロックは新しい先頭 B のみ。X はその直後（2位）。
    expect(plan.insertIndex).toBe(1);
    expect(plan.targetRank).toBe(2);
    expect(plan.expected).toEqual([
      [1, 2, 0],
      [2, 1, 0],
      [3, 3, 0],
    ]);
  });
});

describe("受け入れ5: 待避解除で元の位置へ復帰する（着手では順位を付けない）", () => {
  test("順位の復帰待ちの案件は、着手でも順位に触らない", () => {
    const plan = planQueueStart({
      item: item(18, { restorePending: true }),
      mode: "front",
      rows: [row(1, 1)],
      workingIds: new Set([1]),
    });
    expect(plan.kind).toBe("none");
  });

  test("対応待ち・結果待ちの案件は、着手でも順位に触らない", () => {
    for (const status of ["対応待ち", "結果待ち"]) {
      const plan = planQueueStart({
        item: item(18, { status }),
        mode: "front",
        rows: [row(1, 1)],
        workingIds: new Set([1]),
      });
      expect(plan.kind).toBe("none");
    }
  });
});

describe("採番は挿入先のセグメントの中だけ（再レビュー指摘対応）", () => {
  test("固定行の後ろの区間は、欠番のまま触らない", () => {
    // 1,2 の後ろに固定 5、その後ろに 8。先頭へ挿入しても 8 は
    // 8 のまま（旧方式では全体を詰め直して 5 位に変わっていた）。
    const rows = [
      row(1, 1),
      row(2, 2),
      row(3, 5, { rankLocked: 1 }),
      row(4, 8),
    ];
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows,
      workingIds: new Set(),
    });
    expect(plan.kind).toBe("insert");
    if (plan.kind !== "insert") return;
    expect(plan.targetRank).toBe(1);
    expect(plan.changes).toEqual([
      [18, 1],
      [1, 2],
      [2, 3],
    ]);
    // 挿入後のスナップショットでも 8 位は 8 のまま。
    expect(plan.expectedAfter).toContainEqual([4, 8, 0]);
    expect(plan.expectedAfter).toContainEqual([3, 5, 1]);
  });

  test("セグメントが固定行いっぱいに詰まっていたら挿入は拒否される", () => {
    // 1,2,3 の直後が固定 4。先頭へ入れるには 4 枠必要で空きがない。
    const rows = [
      row(1, 1),
      row(2, 2),
      row(3, 3),
      row(4, 4, { rankLocked: 1 }),
      row(5, 8),
    ];
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows,
      workingIds: new Set(),
    });
    expect(plan.kind).toBe("error");
  });

  test("欠番のあるセグメントでは、空き番号を使って必要な行だけずらす", () => {
    // 1,3（2 は欠番）の先頭へ挿入：1 の行は空いている 2 へずらし、
    // 3 の行は衝突しないのでそのまま（2026-11-21 再々審査の中指摘で
    // 「一律 +1」から「必要な連続行だけずらす」へ変更。以前は 3 が
    // 4 になっていた）。
    const rows = [row(1, 1), row(2, 3)];
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows,
      workingIds: new Set(),
    });
    expect(plan.kind).toBe("insert");
    if (plan.kind !== "insert") return;
    expect(plan.changes).toEqual([
      [18, 1],
      [1, 2],
    ]);
    expect(plan.expectedAfter).toContainEqual([2, 3, 0]);
  });

  test("workingSnapshot と expectedAfter が計画に含まれる", () => {
    const rows = [row(1, 1), row(2, 2), row(3, 3)];
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows,
      workingIds: new Set([2]),
    });
    expect(plan.kind).toBe("insert");
    if (plan.kind !== "insert") return;
    // 作業中なのはキュー行の 2 だけ（id 順）。
    expect(plan.workingSnapshot).toEqual([2]);
    expect(plan.expectedAfter).toEqual([
      [1, 2, 0],
      [2, 3, 0],
      [3, 4, 0],
      [18, 1, 0],
    ]);
  });
});

describe("空き番号を使った採番（再々審査の中指摘）", () => {
  test("固定行の手前に空きがあれば、衝突する連続行だけずらして挿入できる", () => {
    // 未着手 2位・4位・固定 5位。1位が空いているため、X は 1 位へ
    // 入り、他の行は一切動かない（2026-11-21、第3回再審査 中2：
    // 探索の起点は先頭なら1位のため、旧方式のように 2 位の行を
    // 3 位へずらす必要はない）。
    const rows = [
      row(1, 2),
      row(2, 4),
      row(3, 5, { rankLocked: 1 }),
    ];
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows,
      workingIds: new Set(),
    });
    expect(plan.kind).toBe("insert");
    if (plan.kind !== "insert") return;
    expect(plan.targetRank).toBe(1);
    expect(plan.changes).toEqual([[18, 1]]);
    expect(plan.expectedAfter).toEqual([
      [1, 2, 0],
      [2, 4, 0],
      [3, 5, 1],
      [18, 1, 0],
    ]);
  });

  test("ずらしが固定行まで届く場合は、従来どおり挿入を拒否する", () => {
    // 1,2,3 の直後が固定 4。区間が詰まっていて空きがなく、ずらすと
    // 固定にぶつかる。なお旧テストの行（2,3,固定4）では 1 位が空い
    // ているため、2026-11-21 の第3回再審査 中2 の修正後は 1 位へ
    // 入れて挿入が成功する。その挙動は「先頭の空き順位があれば、
    // 後続をずらさずそこへ入る」で検証している。
    const rows = [
      row(1, 1),
      row(2, 2),
      row(3, 3),
      row(4, 4, { rankLocked: 1 }),
    ];
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows,
      workingIds: new Set(),
    });
    expect(plan.kind).toBe("error");
  });

  test("作業中ブロックの後ろでも、空き番号があれば後続を動かさない", () => {
    // A(2位・作業中) B(4位)。X は A の直後へ入るが、3位が空いて
    // いるため B を動かさず 3 位へ入る（2026-11-21、第3回再審査
    // 中2：探索の起点は作業中の列の直後の順位＋1＝3位のため、旧
    // 方式のように 4 位の枠を取って B を 5 位へずらす必要はない）。
    const rows = [row(1, 2), row(2, 4)];
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows,
      workingIds: new Set([1]),
    });
    expect(plan.kind).toBe("insert");
    if (plan.kind !== "insert") return;
    expect(plan.insertIndex).toBe(1);
    expect(plan.targetRank).toBe(3);
    expect(plan.changes).toEqual([[18, 3]]);
    expect(plan.expectedAfter).toEqual([
      [1, 2, 0],
      [2, 4, 0],
      [18, 3, 0],
    ]);
  });
});

describe("mode の要否（末尾への自動登録の廃止）", () => {
  test("順位なし案件に mode 未指定で着手するとエラーになる", () => {
    const plan = planQueueStart({
      item: item(18),
      mode: undefined,
      rows: [row(1, 1)],
      workingIds: new Set(),
    });
    expect(plan.kind).toBe("error");
    if (plan.kind !== "error") return;
    expect(plan.error).toContain("mode");
    expect(plan.currentOrderedIds).toEqual([1]);
  });

  test("順位なし案件に mode=keep は使えない", () => {
    const plan = planQueueStart({
      item: item(18),
      mode: "keep",
      rows: [row(1, 1)],
      workingIds: new Set(),
    });
    expect(plan.kind).toBe("error");
    if (plan.kind !== "error") return;
    expect(plan.error).toContain("keep");
  });
});

describe("挿入先より手前の空き順位を使う（第3回再審査 中2）", () => {
  test("先頭の空き順位があれば、後続をずらさずそこへ入る", () => {
    // 作業中がなく、未着手のAが3位、固定のBが4位。1・2位が空いて
    // いても、旧方式は次の行の順位（3位）から探索を始めたため、
    // A を 4 位へずらそうとして固定 4 位にぶつかり拒否していた。
    // 探索の起点は先頭なら1位のため、X は 1 位へ入り、A・B は
    // 番号そのまま。
    const rows = [row(1, 3), row(2, 4, { rankLocked: 1 })];
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows,
      workingIds: new Set(),
    });
    expect(plan.kind).toBe("insert");
    if (plan.kind !== "insert") return;
    expect(plan.insertIndex).toBe(0);
    expect(plan.targetRank).toBe(1);
    expect(plan.changes).toEqual([[18, 1]]);
    expect(plan.expectedAfter).toContainEqual([1, 3, 0]);
    expect(plan.expectedAfter).toContainEqual([2, 4, 1]);
  });

  test("作業中ブロックの直後でも、直前の順位＋1からの空きを使う", () => {
    // A(2位・作業中) B(4位)。X は A の直後へ入るが、3位が空いて
    // いるため B を動かさず 3 位へ入る（旧方式は次の行の順位
    // 4位を取って B を 5 位へずらしていた）。
    const rows = [row(1, 2), row(2, 4)];
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows,
      workingIds: new Set([1]),
    });
    expect(plan.kind).toBe("insert");
    if (plan.kind !== "insert") return;
    expect(plan.insertIndex).toBe(1);
    expect(plan.targetRank).toBe(3);
    expect(plan.changes).toEqual([[18, 3]]);
    expect(plan.expectedAfter).toContainEqual([2, 4, 0]);
  });

  test("同順位の既存行がある場合、保存後の (rank, id) 順で作業中の列を追い越さない", () => {
    // 作業中の W(2位・id 5) と未着手の A(2位・id 9) が同順位。
    // X(id 18) は W の直後（2位の枠）に入り、A だけが 3 位へずれる。
    const rows = [row(5, 2), row(9, 2)];
    const plan = planQueueStart({
      item: item(18),
      mode: "front",
      rows,
      workingIds: new Set([5]),
    });
    expect(plan.kind).toBe("insert");
    if (plan.kind !== "insert") return;
    expect(plan.insertIndex).toBe(1);
    expect(plan.targetRank).toBe(2);
    expect(plan.changes).toEqual([
      [18, 2],
      [9, 3],
    ]);
  });

  test("同順位で id が作業中の行より小さい案件は、追い越すため挿入を拒否する", () => {
    // X(id 3) が 2位の枠を取ると (rank, id) 順で W(2位・id 5)
    // より前に来てしまい、作業中の列を追い越す。安全に置ける
    // 番号が無いため挿入自体を拒否する。
    const rows = [row(5, 2), row(9, 2)];
    const plan = planQueueStart({
      item: item(3),
      mode: "front",
      rows,
      workingIds: new Set([5]),
    });
    expect(plan.kind).toBe("error");
  });
});
