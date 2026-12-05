// C1：畳んだキューカードの情報量整理（item 69 subtask 1904）。
// 仕様の正は card_detail_clutter_integration_20261129.md の C1 行
// （2026-11-29 三者面談の統合確定＋本人決定）。
// 畳んだキューカードは2段だけにする：
// - 1段目：タイトル＋作業中表示（＋未回答の確認依頼がある時
//   だけタイトル横に小さな「確認待ち」の印、＋「次に着手」の印）
// - 2段目：「次：」＋1行（＋作業中の時は「作業中：」1行）
// - 最下段（sub 2017、2026-11-30 くろにゃん案 回答①）：作業中の
//   行だけ顔（32px）＋進捗バーを1人1段で出す。タイトル直下の顔の
//   並びは廃止。待ち行にはバーを出さない（未着手のサブタスクだけ
//   の行に 0% のバーが出る旧仕様は sub 2017 で置き換えた。
//   設計書⑥-②「待ち行にはバーを出さない」どおり）。
// 外したもの（行き先は展開時の詳細へ）：「応答を取り消す」ボタン、
// 確認依頼の状態行、「キュー内」チップ、サブタスクの N/M 数字、
// 締切・固定中・「⚠ 確認が必要」のメタ行。
// 順位なしの行（その他の案件）は従来どおり（メタ行あり・「次」
// なし・バーなし）で、ピクセル同一に保つ。
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { spaceQueryClient } from "@hatch/space-sdk/client";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  PeopleStrip,
  QueueRow,
  SubtaskList,
  firstNextLine,
  queueRowProgress,
  subtaskProgress,
  type Item,
  type LiveSub,
  type SummaryItem,
} from "./App";

const NOW = new Date("2026-12-01T03:30:00+09:00");

// waitingW1_1884.test.ts と同じ fixture の形（QueueRow が触る欄を
// 全部持つ）。status はキュー行なので null、rank あり。
function makeItem(overrides: Partial<SummaryItem> = {}): SummaryItem {
  const item = {
    id: 77,
    category: "UI改修",
    title: "進捗ボード UI改善",
    status: null,
    waiting_request_id: null,
    waiting_request: null,
    waiting_listed: false,
    waiting_lifecycle: null,
    work_availability: null,
    queue_excluded: false,
    queue_cleanup_candidate: false,
    queue_cleanup_hold: false,
    permanent_mission: false,
    homework_default: false,
    priority: "中",
    rank: 3,
    rank_locked: false,
    rank_restore_pending: false,
    status_note: null,
    deliverable_label: null,
    deliverable_url: null,
    next_step: "次の手順を書く",
    next_title: "次のサブタスク名",
    next_startable_title: null,
    report: null,
    report_updated_at: null,
    people: "はなちゃん",
    deadline: null,
    start_at: null,
    end_at: null,
    est_start_at: null,
    est_end_at: null,
    updated_at: "2026-12-01T03:20:00",
    content_updated_at: "2026-12-01T03:20:00",
    subtasks: [],
    files: [],
    subtask_count: 2,
    subtask_done_count: 1,
    has_report: false,
    live_subtasks: [],
    sub_range_start: null,
  };
  return { ...item, ...overrides } as unknown as SummaryItem;
}

// 作業中サブタスクの fixture。NOW の30分前に開始、10分前に更新
// されたため「確認が必要」にはならない（3時間ルール）。
function workingSub(overrides: Partial<LiveSub> = {}): LiveSub {
  return {
    id: 11,
    title: "作業中のサブタスク",
    people: "はなちゃん",
    start_at: "2026-12-01T03:00:00+09:00",
    end_at: null,
    progress_pct: 40,
    est_minutes: null,
    progress_done_count: null,
    progress_total_count: null,
    progress_anchor_at: null,
    route: null,
    first_pass: null,
    is_returned: false,
    paused_at: null,
    active_since: null,
    worked_seconds: 0,
    content_updated_at: "2026-12-01T03:20:00+09:00",
    updated_at: "2026-12-01T03:20:00+09:00",
    ...overrides,
  };
}

function detailSub(
  live: LiveSub,
  overrides: Partial<SummaryItem["subtasks"][number]> = {},
): SummaryItem["subtasks"][number] {
  return { ...live, done: false, ...overrides } as SummaryItem["subtasks"][number];
}

// 確認依頼の fixture（描画に必要な欄だけを持つ）。
const openWaitingRequest = {
  request_id: "r1",
  instruction: "表示を確認してください。",
  instruction_auto: false,
  answer_mode: "standalone",
  target_subtask_id: null,
  target_label: "ホーム画面",
  target_version: "v3.9.36",
  prerequisites: null,
  done_criteria: null,
} as unknown as NonNullable<SummaryItem["waiting_request"]>;
const awaitingLifecycle = {
  stage: "awaiting_response",
  created_at: "2026-12-01T03:00:00",
  resolved_at: null,
  resolved_kind: null,
} as unknown as NonNullable<SummaryItem["waiting_lifecycle"]>;
const completedLifecycle = {
  stage: "completed",
  created_at: "2026-12-01T03:00:00",
  resolved_at: "2026-12-01T03:15:00",
  resolved_kind: "done",
} as unknown as NonNullable<SummaryItem["waiting_lifecycle"]>;

function renderQueueRow(item: SummaryItem, extra: object = {}) {
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: spaceQueryClient },
      createElement(QueueRow, {
        item,
        now: NOW,
        expanded: false,
        onToggle: () => {},
        onEdit: () => {},
        inSheet: true,
        ...extra,
      }),
    ),
  );
}

describe("subtaskProgress（実績優先・未記録は作業状況から推定）", () => {
  const fields = (
    overrides: Partial<Parameters<typeof subtaskProgress>[0]> = {},
  ) => ({ ...workingSub({ progress_pct: null }), ...overrides });

  test("progress_pct をそのまま返す", () => {
    expect(subtaskProgress(fields({ progress_pct: 40 }), NOW)).toEqual({
      pct: 40,
      estimated: false,
    });
    // 明示された 0% も記録値なので、実働率より優先する。
    expect(
      subtaskProgress(fields({ progress_pct: 0, est_minutes: 60 }), NOW),
    ).toEqual({ pct: 0, estimated: false });
  });

  test("有効な全個数があれば progress_pct より件数を優先する", () => {
    expect(
      subtaskProgress(
        fields({
          progress_done_count: 3,
          progress_total_count: 4,
          progress_pct: 40,
        }),
        NOW,
      ),
    ).toEqual({ pct: 75, estimated: false });
  });

  test("全個数が未確定なら保存済み%、なければ実働の推定を使う", () => {
    const partialCount = { progress_done_count: 3, est_minutes: 60 };
    expect(
      subtaskProgress(fields({ ...partialCount, progress_pct: 40 }), NOW),
    ).toEqual({ pct: 40, estimated: false });
    expect(subtaskProgress(fields(partialCount), NOW)).toEqual({
      pct: 50,
      estimated: true,
    });
  });

  test("未完了の記録値は 99% まで、完了した時点で 100% にする", () => {
    expect(subtaskProgress(fields({ progress_pct: 150 }), NOW)).toEqual({
      pct: 99,
      estimated: false,
    });
    expect(
      subtaskProgress(
        fields({ progress_done_count: 999, progress_total_count: 1000 }),
        NOW,
      ),
    ).toEqual({ pct: 99, estimated: false });
    expect(
      subtaskProgress(fields({ done: true, progress_pct: 20 }), NOW),
    ).toEqual({ pct: 100, estimated: false });
  });

  // 再レビュー指摘の推奨修正：負の件数は 0 にクランプする。
  test("消化済み件数が負なら 0% にクランプする", () => {
    expect(
      subtaskProgress(
        fields({ progress_done_count: -2, progress_total_count: 4 }),
        NOW,
      ),
    ).toEqual({ pct: 0, estimated: false });
  });

  test("着手済みで見積もりがなければ 5%、実働率の上限は 79%", () => {
    expect(subtaskProgress(fields(), NOW)).toEqual({ pct: 5, estimated: true });
    expect(subtaskProgress(fields({ est_minutes: 5 }), NOW)).toEqual({
      pct: 79,
      estimated: true,
    });
  });

  test("着手前は見積もりがあっても 0%", () => {
    expect(
      subtaskProgress(fields({ start_at: null, est_minutes: 60 }), NOW),
    ).toEqual({ pct: 0, estimated: true });
    expect(
      subtaskProgress(
        fields({ start_at: "2026-12-01T04:00:00+09:00", est_minutes: 60 }),
        NOW,
      ),
    ).toEqual({ pct: 0, estimated: true });
  });

  test("中断中は実働を加算せず、再開後は今回の稼働時間を足す", () => {
    const firstInterval = { est_minutes: 60, worked_seconds: 600 };
    expect(
      subtaskProgress(
        fields({ ...firstInterval, paused_at: "2026-12-01T03:10:00+09:00" }),
        NOW,
      ),
    ).toEqual({ pct: 17, estimated: true });
    expect(
      subtaskProgress(
        // オフセットなしの保存時刻も日本時間として扱う。
        fields({ ...firstInterval, active_since: "2026-12-01T03:25:00" }),
        NOW,
      ),
    ).toEqual({ pct: 25, estimated: true });
  });
});

// sub 2328 のあいすたんレビュー裏取り（2026-12-05）で追加した境界の
// 固定。あいすたん提示のテストチェックリストのうち、従来テストで
// 固定されていなかった分（done の絶対優先の件数版、total が 0・
// NaN のときの件数方式スキップ、負の記録%のクランプ、est が 0・
// 負値のときの目安、worked_seconds のみで start_at が無いケース、
// worked_seconds の負値ガード）。
describe("subtaskProgress（2328 レビュー裏取り：境界の追加固定）", () => {
  const fields = (
    overrides: Partial<Parameters<typeof subtaskProgress>[0]> = {},
  ) => ({ ...workingSub({ progress_pct: null }), ...overrides });

  test("完了は件数方式の途中でも絶対優先で 100%", () => {
    expect(
      subtaskProgress(
        fields({ done: true, progress_done_count: 1, progress_total_count: 4 }),
        NOW,
      ),
    ).toEqual({ pct: 100, estimated: false });
  });

  test("total が 0・NaN なら件数方式に入らず記録%へ落ちる", () => {
    expect(
      subtaskProgress(
        fields({
          progress_done_count: 0,
          progress_total_count: 0,
          progress_pct: 40,
        }),
        NOW,
      ),
    ).toEqual({ pct: 40, estimated: false });
    expect(
      subtaskProgress(
        fields({
          progress_done_count: 1,
          progress_total_count: Number.NaN,
          progress_pct: 40,
        }),
        NOW,
      ),
    ).toEqual({ pct: 40, estimated: false });
  });

  test("負の progress_pct は 0% にクランプする（記録値なので目安ではない）", () => {
    expect(subtaskProgress(fields({ progress_pct: -20 }), NOW)).toEqual({
      pct: 0,
      estimated: false,
    });
  });

  test("est_minutes が 0・負値なら実働率を使わず目安 5%", () => {
    expect(subtaskProgress(fields({ est_minutes: 0 }), NOW)).toEqual({
      pct: 5,
      estimated: true,
    });
    expect(subtaskProgress(fields({ est_minutes: -30 }), NOW)).toEqual({
      pct: 5,
      estimated: true,
    });
  });

  test("worked_seconds の蓄積だけ（start_at 無し）でも着手済みとして目安を出す", () => {
    // あいすたんの論点判断「妥当」を固定する：実働が積まれている
    // のに未着手 0% と出す方が実態と矛盾する。
    expect(
      subtaskProgress(fields({ start_at: null, worked_seconds: 3600 }), NOW),
    ).toEqual({ pct: 5, estimated: true });
    expect(
      subtaskProgress(
        fields({ start_at: null, worked_seconds: 1800, est_minutes: 60 }),
        NOW,
      ),
    ).toEqual({ pct: 50, estimated: true });
  });

  test("worked_seconds が負値でも実働は 0 として扱う（負に引っ張られない）", () => {
    expect(
      subtaskProgress(fields({ start_at: null, worked_seconds: -500 }), NOW),
    ).toEqual({ pct: 0, estimated: true });
  });

  test("極小の稼働（1秒）でも目安は最低 5%", () => {
    expect(
      subtaskProgress(
        fields({ start_at: null, worked_seconds: 1, est_minutes: 600 }),
        NOW,
      ),
    ).toEqual({ pct: 5, estimated: true });
  });
});

describe("queueRowProgress（代表サブタスク自身の進捗）", () => {
  const progress = (
    live_subtasks: LiveSub[],
    subtasks: SummaryItem["subtasks"] = [],
  ) => queueRowProgress({ live_subtasks, subtasks }, NOW);

  test("作業中が複数なら最も遅い開始時刻を選び、同時刻は小さい ID を選ぶ", () => {
    expect(
      progress([
        workingSub({ id: 3, start_at: "2026-12-01T03:10:00+09:00", progress_pct: 80 }),
        workingSub({ id: 1, progress_pct: 20 }),
        workingSub({ id: 2, start_at: "2026-12-01T03:10:00+09:00", progress_pct: 60 }),
      ]),
    ).toMatchObject({ pct: 60, estimated: false });
  });

  test("主の進捗が未記録なら主の実働で推定する", () => {
    // 未記録で非表示にする旧仕様を変更し、他のサブタスクで代用しない規則は残す。
    expect(
      progress([
        workingSub({ id: 1, progress_pct: 20 }),
        workingSub({
          id: 2,
          start_at: "2026-12-01T03:10:00+09:00",
          progress_pct: null,
          est_minutes: 40,
        }),
      ]),
    ).toMatchObject({ pct: 50, estimated: true });
  });

  test("作業中がなければ表示順で最初の未完了、全件完了なら完了したサブタスク", () => {
    const done = detailSub(workingSub({ id: 1 }), { done: true });
    const later = detailSub(workingSub({ id: 2, start_at: null, progress_pct: 20 }), {
      sort_order: 2,
    });
    const first = detailSub(workingSub({ id: 3, start_at: null, progress_pct: null }), {
      sort_order: 1,
    });
    expect(progress([], [later, done, first])).toMatchObject({
      pct: 0,
      estimated: true,
    });
    expect(progress([], [done])).toMatchObject({ pct: 100, estimated: false });
  });

  test("サブタスク自体がなければ null", () => {
    expect(progress([])).toBeNull();
  });
});

describe("firstNextLine（「次」は先頭の1行だけ）", () => {
  test("複数行なら先頭の空でない行だけ", () => {
    expect(firstNextLine("一行目\n二行目\n三行目")).toBe("一行目");
    expect(firstNextLine("\n  二行目\n三行目")).toBe("二行目");
  });

  test("1行ならそのまま", () => {
    expect(firstNextLine("次のサブタスク名")).toBe("次のサブタスク名");
  });

  test("空・空白だけ・null は null", () => {
    expect(firstNextLine("")).toBeNull();
    expect(firstNextLine("  \n \n")).toBeNull();
    expect(firstNextLine(null)).toBeNull();
    expect(firstNextLine(undefined)).toBeNull();
  });
});

describe("畳んだキューカードの最終形（C1）", () => {
  test("順位あり：タイトル・作業中バッジ・顔・「次」1行・バーがある", () => {
    const html = renderQueueRow(
      makeItem({ live_subtasks: [workingSub()] }),
    );
    expect(html).toContain("進捗ボード UI改善");
    expect(html).toContain("作業中");
    expect(html).toContain("作業中の担当：はなちゃん");
    expect(html).toContain("次：");
    expect(html).toContain("次のサブタスク名");
    // バーは作業中サブタスクの進捗 40%（完了率 1/2 ではない）。
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-label="作業中のサブタスクの進捗 40%"');
    expect(html).toContain("width:40%");
  });

  test("順位あり：N/M・締切・固定中・「⚠ 確認が必要」が出ない", () => {
    const html = renderQueueRow(
      makeItem({
        live_subtasks: [workingSub()],
        deadline: "2026-12-05T00:00:00",
        rank_locked: true,
      }),
    );
    expect(html).not.toContain("サブタスク 1/2");
    expect(html).not.toContain("締切");
    expect(html).not.toContain("固定中");
    expect(html).not.toContain("⚠ 確認が必要");
  });

  test("順位あり：「次」は next_step の先頭行だけ（2行目以降は出ない）", () => {
    const html = renderQueueRow(
      makeItem({
        next_title: null,
        next_step: "一行目\n二行目\n三行目",
      }),
    );
    expect(html).toContain("一行目");
    expect(html).not.toContain("二行目");
    expect(html).not.toContain("三行目");
  });

  test("順位あり：「次に着手」の印の行は着手可の先頭を指す", () => {
    const html = renderQueueRow(
      makeItem({
        next_title: "次のサブタスク名",
        next_startable_title: "着手可のサブタスク",
      }),
      { isNextCandidate: true },
    );
    expect(html).toContain("次に着手");
    expect(html).toContain("着手可のサブタスク");
    expect(html).not.toContain("次のサブタスク名");
  });

  test("未回答の確認依頼がある時だけタイトル横に「確認待ち」の印", () => {
    const withRequest = renderQueueRow(
      makeItem({
        waiting_request_id: "r1",
        waiting_request: openWaitingRequest,
        waiting_listed: true,
        waiting_lifecycle: awaitingLifecycle,
      }),
    );
    expect(withRequest).toContain("確認待ち");
    const withoutRequest = renderQueueRow(makeItem({}));
    expect(withoutRequest).not.toContain("確認待ち");
  });

  test("サブタスクが存在しない行にバーが出ない", () => {
    const html = renderQueueRow(makeItem({}));
    expect(html).not.toContain('role="progressbar"');
  });

  test("進捗未記録・見積もりなしでも作業中なら目安のバーが出る", () => {
    // 未記録でも着手済みだと分かるため、旧仕様の非表示を 5% の目安に変更。
    const html = renderQueueRow(
      makeItem({ live_subtasks: [workingSub({ progress_pct: null })] }),
    );
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-label="作業中のサブタスクの進捗 5%（目安）"');
    expect(html).toContain("width:5%");
    expect(html).toContain("working-row");
  });

  test("同じサブタスクの目安はキュー行・タイル・詳細で一致する", () => {
    const earlier = workingSub({ id: 1, progress_pct: 20 });
    const primary = workingSub({
      id: 2,
      title: "目安を出すサブタスク",
      start_at: "2026-12-01T03:10:00",
      progress_pct: null,
      est_minutes: 40,
    });
    const liveSubs = [earlier, primary];
    const item = makeItem({
      live_subtasks: liveSubs,
      subtasks: liveSubs.map((live) => detailSub(live)),
    });
    const queue = renderQueueRow(item);
    const tile = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: spaceQueryClient },
        createElement(PeopleStrip, {
          people: ["はなちゃん"],
          activityMap: new Map(),
          stored: new Map(),
          storedByAssignment: new Map(),
          now: NOW,
          workingAssignments: [
            {
              name: "はなちゃん",
              itemId: item.id,
              title: item.title,
              activity: primary.title,
              routes: [null],
              // 稼働版の WorkingAssignment が持つ項目（第2ゲームの
              // プレゼンス形状）。公開用コピーの fixture には無い
              // ため、移植時に既定値で補った。
              channels: [],
              presenceStale: false,
              presenceHeartbeatAt: null,
              locating: false,
              activityStale: false,
              secondaryNames: new Set<string>(),
              liveSubs,
            },
          ],
        }),
      ),
    );
    const detail = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: spaceQueryClient },
        createElement(SubtaskList, {
          item: item as unknown as Item,
          activityMap: new Map(),
          now: NOW,
          hideAggregateHeader: true,
        }),
      ),
    );
    for (const html of [queue, tile, detail]) {
      expect(html).toContain('aria-valuenow="50"');
      expect(html).toContain("50%（目安）");
    }
    expect(tile).not.toContain('aria-valuenow="20"');
    expect(detail).toContain(
      'aria-label="サブタスク「目安を出すサブタスク」の進捗 50%（目安）"',
    );
  });

  test("未着手のサブタスクだけの待ち行にはバーが出ない（sub 2017）", () => {
    // sub 2017（2026-11-30 くろにゃん案 回答①、設計書⑥-②）：
    // 待ち行にはバーを出さない。旧仕様の「未着手のサブタスクにも
    // 0% のバーが出る」はこの決定で置き換えた。バーは作業中行の
    // 最下段（顔＋バー）だけに出す。
    const sub = detailSub(workingSub({ start_at: null, progress_pct: null }));
    const html = renderQueueRow(makeItem({ subtasks: [sub] }));
    expect(html).not.toContain('role="progressbar"');
  });

  test("展開時の「応答を取り消す」は畳んだ行に出ない", () => {
    const html = renderQueueRow(
      makeItem({
        waiting_request_id: "r1",
        waiting_request: openWaitingRequest,
        waiting_listed: true,
        waiting_lifecycle: completedLifecycle,
      }),
    );
    expect(html).not.toContain("取り消す");
  });

  test("順位なし行は従来どおり：メタ行あり・「次」なし・バーなし", () => {
    const html = renderQueueRow(
      makeItem({
        rank: null,
        live_subtasks: [workingSub()],
        deadline: "2026-12-05T00:00:00",
      }),
    );
    expect(html).toContain("サブタスク 1/2");
    expect(html).toContain("締切");
    expect(html).not.toContain("次：");
    expect(html).not.toContain('role="progressbar"');
  });

  // 再レビュー指摘の穴①：順位なし行×確認依頼。タイトル横の
  // 「確認待ち」とメタ行の「対応待ち」が二重に出ていたため、
  // タイトル横の印は順位ありの行だけに絞った。
  test("順位なし行×確認依頼：メタ行の「対応待ち」だけ出て「確認待ち」は出ない", () => {
    const html = renderQueueRow(
      makeItem({
        rank: null,
        status: "対応待ち",
        waiting_request_id: "r1",
        waiting_request: openWaitingRequest,
        waiting_listed: true,
        waiting_lifecycle: awaitingLifecycle,
      }),
    );
    expect(html).toContain("対応待ち");
    expect(html).not.toContain("確認待ち");
  });

  // 再レビュー指摘の穴②：展開時。行の「次」1行と進捗バーは
  // 畳んだ時だけのもので、展開時は詳細上部の集計バーが担う。
  test("展開時：行の「次」1行と進捗バーは出ない", () => {
    const html = renderQueueRow(makeItem({ live_subtasks: [workingSub()] }), {
      expanded: true,
    });
    expect(html).not.toContain("次：");
    expect(html).not.toContain('role="progressbar"');
  });
});

describe("畳んだキューカードのソース文面（C1）", () => {
  const appSource = readFileSync(join(__dirname, "App.tsx"), "utf-8");
  const queueRowBlock = (() => {
    const start = appSource.indexOf("function QueueRowView(");
    const end = appSource.indexOf("const QueueRow = memo", start);
    return appSource.slice(start, end);
  })();

  test("メタ行は順位なしの分岐にだけ残る", () => {
    // メタ行は shownRank == null の分岐にだけ残る。
    expect(queueRowBlock).toContain("shownRank == null");
    const metaStart = queueRowBlock.indexOf(
      "{!detailOpen && shownRank == null && (",
    );
    expect(metaStart).toBeGreaterThanOrEqual(0);
    const metaEnd = queueRowBlock.indexOf(
      "{/* C1：畳んだキューカードの2段目。",
      metaStart,
    );
    expect(metaEnd).toBeGreaterThan(metaStart);
    const metaBlock = queueRowBlock.slice(metaStart, metaEnd);
    expect(metaBlock).toContain("サブタスク");
    expect(metaBlock).toContain("締切");
    // 「固定中」は詳細ヘッダーへ移したためメタ行には無い。
    expect(metaBlock).not.toContain("固定中");
  });

  test("行に「確認依頼：」の文言が無い（1824 の断言を維持）", () => {
    expect(queueRowBlock).not.toContain("確認依頼：");
  });
});
