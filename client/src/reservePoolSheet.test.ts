// item 139 subtask 1852（2026-11-29）：「手が空いたら」プールの行組み立て。
// 仕様の正は reservePoolSheet.ts の頭のコメントと sub1846 ドラフト。
import { describe, expect, test } from "bun:test";
import {
  buildReservePoolRows,
  visibleReservePoolRows,
  type ReservePoolEntryInput,
  type ReservePoolRow,
} from "./reservePoolSheet";

const NOW = new Date("2026-11-29T22:40:00+09:00");

const entry = (
  overrides: Partial<ReservePoolEntryInput> & { item_id: number },
): ReservePoolEntryInput => ({
  origin: "homework",
  item_title: `案件${overrides.item_id}`,
  item_rank: null,
  item_queue_excluded: false,
  item_deadline: null,
  item_est_start_at: null,
  subtask: {
    id: overrides.item_id * 10,
    title: `作業${overrides.item_id}`,
    est_start_at: null,
    start_at: null,
  },
  availability: { category: "startable", reason: "ready" },
  ready_at: "2026-11-29T10:00:00",
  paused: false,
  is_candidate: true,
  needs_decomposition: false,
  ...overrides,
});

const titles = (rows: readonly ReservePoolRow[]): string[] =>
  rows.map((r) => r.title);

describe("buildReservePoolRows の分類", () => {
  // 【期待値変更（sub 1913、レビュー指摘4）】従来は already_started
  // （開始済み）も着手可に入れていたが、「着手可」は新規着手できる
  // 行だけを数える見張り側の条件に揃えたため、開始済みは待機中
  // グループへ移り、状態「作業中」で区別する。
  test("新規着手可だけが着手可、開始済み・future・blocked・中断中は待機中", () => {
    const groups = buildReservePoolRows(
      [
        entry({ item_id: 1 }),
        entry({
          item_id: 2,
          availability: { category: "startable", reason: "already_started" },
          subtask: {
            id: 20,
            title: "作業2",
            est_start_at: null,
            start_at: "2026-11-29T09:00:00",
          },
          is_candidate: false,
        }),
        entry({
          item_id: 3,
          availability: { category: "future", reason: "future_est_start" },
          subtask: {
            id: 30,
            title: "作業3",
            est_start_at: "2026-12-01T09:00:00",
            start_at: null,
          },
          item_est_start_at: "2026-12-01T09:00:00",
          is_candidate: false,
        }),
        entry({
          item_id: 4,
          availability: { category: "blocked", reason: "confirmation_role" },
          is_candidate: false,
        }),
        entry({
          item_id: 5,
          availability: { category: "blocked", reason: "paused" },
          is_candidate: false,
        }),
      ],
      NOW,
    );
    expect(titles(groups.ready)).toEqual(["作業1"]);
    expect(titles(groups.waiting)).toEqual([
      "作業2",
      "作業3",
      "作業4",
      "作業5",
    ]);
    expect(groups.readyCount).toBe(1);
    expect(groups.waitingCount).toBe(4);
    expect(groups.total).toBe(5);
    // 開始済みの行は待機中グループで状態「作業中」と出る。
    expect(groups.waiting[0]!.stateLabel).toBe("作業中");
  });

  test("キュー所属・手動待避の ready 行は着手可に数えない（指摘4）", () => {
    const groups = buildReservePoolRows(
      [
        entry({ item_id: 1, item_rank: 3 }),
        entry({ item_id: 2, item_queue_excluded: true }),
        entry({ item_id: 3 }),
      ],
      NOW,
    );
    expect(titles(groups.ready)).toEqual(["作業3"]);
    expect(groups.readyCount).toBe(1);
    expect(titles(groups.waiting)).toEqual(["作業1", "作業2"]);
    expect(groups.waiting[0]!.stateLabel).toBe("キュー内");
    expect(groups.waiting[1]!.stateLabel).toBe("待避中");
  });

  test("その他由来でも共通条件を満たせば着手可（is_candidate は宿題専用）", () => {
    const groups = buildReservePoolRows(
      [
        entry({
          item_id: 7,
          origin: "other",
          is_candidate: false,
        }),
      ],
      NOW,
    );
    expect(titles(groups.ready)).toEqual(["作業7"]);
    expect(groups.readyCount).toBe(1);
    expect(groups.ready[0]!.newlyStartable).toBe(true);
  });

  test("中断（paused）の ready 行は着手可に数えない", () => {
    const groups = buildReservePoolRows(
      [entry({ item_id: 1, paused: true, is_candidate: false })],
      NOW,
    );
    expect(groups.ready).toEqual([]);
    expect(groups.waiting[0]!.stateLabel).toBe("中断中");
  });

  test("未完了サブタスク0件の案件行は待機中（分解待ち）", () => {
    const groups = buildReservePoolRows(
      [
        entry({
          item_id: 9,
          origin: "other",
          subtask: null,
          availability: null,
          ready_at: null,
          is_candidate: false,
          needs_decomposition: true,
        }),
      ],
      NOW,
    );
    expect(groups.ready).toEqual([]);
    expect(groups.waiting).toHaveLength(1);
    expect(groups.waiting[0]!.title).toBe("案件9");
    expect(groups.waiting[0]!.stateLabel).toBe("分解待ち");
    expect(groups.waiting[0]!.deadlineLabel).toBeNull();
    expect(groups.waiting[0]!.secondLinePrefix).toBe("その他・案件");
    expect(groups.waiting[0]!.parentTitle).toBeNull();
  });

  test("サーバー順（渡した順）をグループ内で保つ", () => {
    const groups = buildReservePoolRows(
      [entry({ item_id: 3 }), entry({ item_id: 1 }), entry({ item_id: 2 })],
      NOW,
    );
    expect(titles(groups.ready)).toEqual(["作業3", "作業1", "作業2"]);
  });

  test("空のプールは合計0・見出しの締切なし", () => {
    const groups = buildReservePoolRows([], NOW);
    expect(groups.total).toBe(0);
    expect(groups.nearestUrgentDeadlineLabel).toBeNull();
  });
});

describe("buildReservePoolRows の締切固定", () => {
  test("7日以内の締切はグループの先頭へ固定される", () => {
    const groups = buildReservePoolRows(
      [
        entry({ item_id: 1 }),
        entry({ item_id: 2, item_deadline: "2026-12-05" }),
        entry({ item_id: 3, item_deadline: "2026-12-20" }),
      ],
      NOW,
    );
    expect(titles(groups.ready)).toEqual(["作業2", "作業1", "作業3"]);
    expect(groups.ready[0]!.pinned).toBe(true);
    expect(groups.ready[1]!.pinned).toBe(false);
  });

  test("期限切れの締切も先頭へ固定される", () => {
    const groups = buildReservePoolRows(
      [
        entry({ item_id: 1 }),
        entry({ item_id: 2, item_deadline: "2026-11-28" }),
      ],
      NOW,
    );
    expect(titles(groups.ready)).toEqual(["作業2", "作業1"]);
  });

  test("固定行同士は締切の早い順に並ぶ（指摘3）", () => {
    const groups = buildReservePoolRows(
      [
        entry({ item_id: 1, item_deadline: "2026-12-05" }),
        entry({ item_id: 2, item_deadline: "2026-11-30" }),
        entry({ item_id: 3, item_deadline: "2026-12-03" }),
      ],
      NOW,
    );
    expect(titles(groups.ready)).toEqual(["作業2", "作業3", "作業1"]);
  });

  test("畳んだ見出しの締切は固定行の中で最も早いもの", () => {
    const groups = buildReservePoolRows(
      [
        entry({ item_id: 1, item_deadline: "2026-12-05" }),
        entry({
          item_id: 2,
          item_deadline: "2026-12-03",
          availability: { category: "future", reason: "future_est_start" },
          subtask: {
            id: 20,
            title: "作業2",
            est_start_at: "2026-12-01T09:00:00",
            start_at: null,
          },
          item_est_start_at: "2026-12-01T09:00:00",
          is_candidate: false,
        }),
        entry({ item_id: 3, item_deadline: "2026-12-20" }),
      ],
      NOW,
    );
    // 待機中グループの行でも、最も早い締切が見出しに出る。
    expect(groups.nearestUrgentDeadlineLabel).toBe("12/3締切");
  });

  test("7日以内の締切が無ければ見出しの締切はなし", () => {
    const groups = buildReservePoolRows(
      [entry({ item_id: 1, item_deadline: "2026-12-20" })],
      NOW,
    );
    expect(groups.nearestUrgentDeadlineLabel).toBeNull();
  });
});

describe("buildReservePoolRows の2行目", () => {
  // 【形の変更（sub 1913、レビュー指摘3）】従来の tail（締切か状態
  // のどちらか一方）を廃止し、状態（stateLabel）と締切
  // （deadlineLabel）を別々に持つ形にした。締切があっても状態は
  // 置き換わらず両方出る。親案件名は secondLinePrefix から
  // parentTitle（省略対象）へ分離した。
  test("由来・種別が頭に並び、親案件名は parentTitle に分かれる", () => {
    const groups = buildReservePoolRows(
      [
        entry({ item_id: 1 }),
        entry({ item_id: 2, origin: "both" }),
        entry({ item_id: 3, origin: "other" }),
      ],
      NOW,
    );
    expect(groups.ready[0]!.secondLinePrefix).toBe("宿題・サブタスク");
    expect(groups.ready[0]!.parentTitle).toBe("案件1");
    expect(groups.ready[1]!.secondLinePrefix).toBe(
      "宿題・その他・サブタスク",
    );
    expect(groups.ready[1]!.parentTitle).toBe("案件2");
    expect(groups.ready[2]!.secondLinePrefix).toBe("その他・サブタスク");
    expect(groups.ready[2]!.parentTitle).toBe("案件3");
  });

  test("締切がある行は deadlineLabel が「M/D締切」（太字は描画側）", () => {
    const groups = buildReservePoolRows(
      [entry({ item_id: 1, item_deadline: "2026-12-05" })],
      NOW,
    );
    expect(groups.ready[0]!.deadlineLabel).toBe("12/5締切");
    expect(groups.ready[0]!.stateLabel).toBeNull();
  });

  test("締切があっても状態は締切に置き換わらない（指摘3）", () => {
    const groups = buildReservePoolRows(
      [
        entry({
          item_id: 9,
          origin: "other",
          subtask: null,
          availability: null,
          ready_at: null,
          is_candidate: false,
          needs_decomposition: true,
          item_deadline: "2026-11-30",
        }),
        entry({
          item_id: 2,
          availability: { category: "startable", reason: "already_started" },
          subtask: {
            id: 20,
            title: "作業2",
            est_start_at: null,
            start_at: "2026-11-29T09:00:00",
          },
          is_candidate: false,
          item_deadline: "2026-12-01",
        }),
      ],
      NOW,
    );
    const decomposition = groups.waiting.find((r) => r.title === "案件9")!;
    expect(decomposition.stateLabel).toBe("分解待ち");
    expect(decomposition.deadlineLabel).toBe("11/30締切");
    const started = groups.waiting.find((r) => r.title === "作業2")!;
    expect(started.stateLabel).toBe("作業中");
    expect(started.deadlineLabel).toBe("12/1締切");
  });

  test("締切なしの着手可の行は状態も締切もなし", () => {
    const groups = buildReservePoolRows([entry({ item_id: 1 })], NOW);
    expect(groups.ready[0]!.stateLabel).toBeNull();
    expect(groups.ready[0]!.deadlineLabel).toBeNull();
  });

  test("進行中の行の状態は「作業中」", () => {
    const groups = buildReservePoolRows(
      [
        entry({
          item_id: 1,
          availability: { category: "startable", reason: "already_started" },
          subtask: {
            id: 10,
            title: "作業1",
            est_start_at: null,
            start_at: "2026-11-29T09:00:00",
          },
          is_candidate: false,
        }),
      ],
      NOW,
    );
    expect(groups.waiting[0]!.stateLabel).toBe("作業中");
  });

  test("待機理由の文言：未来予定・確認待ち・本人対応待ち・結果待ち・中断中", () => {
    const cases: Array<{
      reason: string;
      category: "future" | "blocked";
      label: string;
    }> = [
      {
        reason: "future_est_start",
        category: "future",
        label: "12月1日から着手可",
      },
      { reason: "confirmation_role", category: "blocked", label: "確認待ち" },
      { reason: "user_assignee", category: "blocked", label: "本人の対応待ち" },
      {
        reason: "item_result_waiting",
        category: "blocked",
        label: "結果待ち",
      },
      { reason: "paused", category: "blocked", label: "中断中" },
    ];
    for (const c of cases) {
      const groups = buildReservePoolRows(
        [
          entry({
            item_id: 1,
            availability: { category: c.category, reason: c.reason },
            subtask: {
              id: 10,
              title: "作業1",
              est_start_at: "2026-12-01T09:00:00",
              start_at: null,
            },
            item_est_start_at: "2026-12-01T09:00:00",
            is_candidate: false,
          }),
        ],
        NOW,
      );
      expect(groups.waiting[0]!.stateLabel).toBe(c.label);
    }
  });
});

describe("visibleReservePoolRows", () => {
  test("開いた直後は合計5行まで＋ほかn件", () => {
    const groups = buildReservePoolRows(
      [
        entry({ item_id: 1 }),
        entry({ item_id: 2 }),
        entry({ item_id: 3 }),
        entry({
          item_id: 4,
          availability: { category: "blocked", reason: "paused" },
          is_candidate: false,
        }),
        entry({
          item_id: 5,
          availability: { category: "blocked", reason: "paused" },
          is_candidate: false,
        }),
        entry({
          item_id: 6,
          availability: { category: "blocked", reason: "paused" },
          is_candidate: false,
        }),
        entry({
          item_id: 7,
          availability: { category: "blocked", reason: "paused" },
          is_candidate: false,
        }),
      ],
      NOW,
    );
    const shown = visibleReservePoolRows(groups, false);
    expect(titles(shown.visibleReady)).toEqual(["作業1", "作業2", "作業3"]);
    expect(titles(shown.visibleWaiting)).toEqual(["作業4", "作業5"]);
    expect(shown.hiddenCount).toBe(2);
  });

  test("ほかn件を開くと全行出て隠れは0", () => {
    const groups = buildReservePoolRows(
      [
        entry({ item_id: 1 }),
        entry({ item_id: 2 }),
        entry({ item_id: 3 }),
        entry({ item_id: 4 }),
        entry({ item_id: 5 }),
        entry({ item_id: 6 }),
      ],
      NOW,
    );
    const shown = visibleReservePoolRows(groups, true);
    expect(shown.visibleReady).toHaveLength(6);
    expect(shown.hiddenCount).toBe(0);
  });

  test("5行以下なら隠れは0", () => {
    const groups = buildReservePoolRows(
      [entry({ item_id: 1 }), entry({ item_id: 2 })],
      NOW,
    );
    const shown = visibleReservePoolRows(groups, false);
    expect(shown.hiddenCount).toBe(0);
  });

  test("最初の5枠は両グループの締切行を締切順に優先する（指摘3）", () => {
    // 着手可が5件あっても、待機中の翌日締切「分解待ち」が初期表示
    // から隠れないこと（レビューの再現ケース）。
    const groups = buildReservePoolRows(
      [
        entry({ item_id: 1 }),
        entry({ item_id: 2 }),
        entry({ item_id: 3 }),
        entry({ item_id: 4 }),
        entry({ item_id: 5 }),
        entry({
          item_id: 9,
          origin: "other",
          subtask: null,
          availability: null,
          ready_at: null,
          is_candidate: false,
          needs_decomposition: true,
          item_deadline: "2026-11-30",
        }),
        entry({
          item_id: 6,
          availability: { category: "blocked", reason: "paused" },
          is_candidate: false,
          item_deadline: "2026-12-04",
        }),
      ],
      NOW,
    );
    const shown = visibleReservePoolRows(groups, false);
    // 締切行2件（11/30・12/4）が優先され、残り3枠は着手可の先頭から。
    expect(titles(shown.visibleWaiting)).toEqual(["案件9", "作業6"]);
    expect(titles(shown.visibleReady)).toEqual(["作業1", "作業2", "作業3"]);
    expect(shown.hiddenCount).toBe(2);
  });

  test("締切行が5枠を超える場合は締切の早い5件だけが残る（指摘3）", () => {
    const groups = buildReservePoolRows(
      [
        entry({ item_id: 1, item_deadline: "2026-12-06" }),
        entry({ item_id: 2, item_deadline: "2026-12-02" }),
        entry({ item_id: 3, item_deadline: "2026-12-05" }),
        entry({ item_id: 4, item_deadline: "2026-11-30" }),
        entry({ item_id: 5, item_deadline: "2026-12-03" }),
        entry({ item_id: 6, item_deadline: "2026-12-01" }),
        entry({ item_id: 7 }),
      ],
      NOW,
    );
    const shown = visibleReservePoolRows(groups, false);
    // 締切順の上位5件（11/30・12/1・12/2・12/3・12/5）。表示は
    // グループ内の並び（締切順）を保つ。
    expect(titles(shown.visibleReady)).toEqual([
      "作業4",
      "作業6",
      "作業2",
      "作業5",
      "作業3",
    ]);
    expect(shown.hiddenCount).toBe(2);
  });

  test("上限を指定するとその行数だけに絞る（タブ集約T1・第2章の先頭用）", () => {
    const groups = buildReservePoolRows(
      [
        entry({ item_id: 1 }),
        entry({ item_id: 2 }),
        entry({ item_id: 3 }),
        entry({ item_id: 4 }),
        entry({ item_id: 5 }),
        entry({ item_id: 6 }),
      ],
      NOW,
    );
    const shown = visibleReservePoolRows(groups, false, 3);
    expect(titles(shown.visibleReady)).toEqual(["作業1", "作業2", "作業3"]);
    expect(shown.hiddenCount).toBe(3);
  });
});
