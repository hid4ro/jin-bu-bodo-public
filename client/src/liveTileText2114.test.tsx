// subtask 2114（2026-12-02、item 291）の描画テスト。PeopleStrip の
// 作業中タイルが live_subtasks を正として描かれること：
//
// - 発端の実例：保存済み活動文が完了済み sub 2035 の古い文面でも、
//   タイルは live の sub 2112 のタイトルを出す（解決済みの割り当て
//   を渡す。解決そのものは resolveTileActivity の単体テストで固定）
// - 進捗不明（progress_pct 未記録）は 0% ではなく「進捗未取得」
// - 活動文が古い割り当てには「活動文が古い」が出る
// - 更新時刻ラベルは古い活動文の時刻（11-30 22:05）ではなく、
//   lead の live サブタスクの更新時刻（昨日 20:30）を見る
//
// 描画は happy-dom＋act で行う。testHappyDomSetup は必ず最初の
// import にし、さらに react／react-dom／App は下の動的 import で
// 読むこと（waitingEditing2045fix4 と同じ理由）。
// この土台を使うファイルなので、動的 import の前と beforeAll の
// 両方で setupHappyDomGlobals() を呼び直す
// （waitingEditing2045fix5／fix6 と同じ形）。
import {
  setupHappyDomGlobals,
  teardownHappyDomGlobals,
} from "./testHappyDomSetup";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";
import type { Root } from "react-dom/client";
import type { LiveSub, WorkingAssignment } from "./App";

setupHappyDomGlobals();

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClientProvider } = await import("@tanstack/react-query");
const { spaceQueryClient } = await import("@hatch/space-sdk/client");
const { PeopleStrip } = await import("./App");

// グローバルの用意と後始末は testHappyDomSetup に任せる。
afterAll(() => teardownHappyDomGlobals());

// afterAll で外されたグローバルを beforeAll で登録し直す（理由は
// testHappyDomSetup のコメント参照）。
beforeAll(() => {
  setupHappyDomGlobals();
});

const NOW = new Date("2026-12-02T09:00:00+09:00");

function liveSub(overrides: Partial<LiveSub> = {}): LiveSub {
  return {
    id: 2112,
    title: "グロー同期C：前提実装",
    people: "Muse サブエージェント 1",
    // 今朝始めて30分前に更新された、現在進行中の作業（「確認が
    // 必要」の3時間ルールに当たらない、現実的な鮮度）。
    start_at: "2026-12-02T07:00:00",
    end_at: null,
    progress_pct: null,
    est_minutes: null,
    progress_done_count: null,
    progress_total_count: null,
    progress_anchor_at: null,
    route: "サブエージェント",
    first_pass: null,
    is_returned: false,
    paused_at: null,
    active_since: null,
    worked_seconds: 0,
    // 更新時刻はサーバー形式の ISO（Z 付き）で書く。naive 文字列は
    // 実行環境のタイムゾーンで解釈が変わるため、ラベルの断定には
    // 使わない。値は 2026-12-02 08:30 JST（now の30分前）。
    updated_at: "2026-12-01T23:30:00.000Z",
    content_updated_at: null,
    board_progress: {
      stage: "working", last_signal_at: NOW.getTime() - 600_000,
      suspend_reason: null, est_source: null, waiting_at: null, waiting_for_you: false,
      events: [], steps: [], count: null,
    },
    ...overrides,
  } as LiveSub;
}

function assignment(overrides: Partial<WorkingAssignment> = {}): WorkingAssignment {
  return {
    name: "Muse サブエージェント 1",
    itemId: 16,
    title: "常駐マスコット",
    activity: "「グロー同期C：前提実装」作業中",
    routes: ["サブエージェント"],
    channels: ["subagent"],
    secondaryNames: new Set<string>(),
    liveSubs: [liveSub()],
    presenceStale: false,
    presenceHeartbeatAt: null,
    locating: false,
    activityStale: true,
    ...overrides,
  };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderStrip(
  workingAssignments: WorkingAssignment[],
  storedByAssignment: Map<string, { activity: string; updated_at: string }>,
) {
  if (root == null || container == null) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  act(() => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client: spaceQueryClient },
        createElement(PeopleStrip, {
          people: ["Muse", "Muse サブエージェント 1"],
          activityMap: new Map([
            ["Muse", "待機中"],
            ["Muse サブエージェント 1", "待機中"],
          ]),
          stored: new Map(),
          storedByAssignment,
          workingAssignments,
          now: NOW,
        }),
      ),
    );
  });
  return container.textContent ?? "";
}

afterEach(() => {
  if (root != null) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  if (container != null) {
    container.remove();
    container = null;
  }
});

// 名簿行（サブエージェントの子）は初期状態では畳まれているため、
// 待機中セクションとサブエージェントのグループ行を開いてから読む。
function expandSubRoster() {
  const clickByLabel = (label: string) => {
    const button = container?.querySelector(
      `button[aria-label="${label}"]`,
    ) as HTMLButtonElement | null;
    expect(button).not.toBeNull();
    act(() => {
      button!.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    });
  };
  clickByLabel("待機中の人を表示");
  clickByLabel("サブエージェントを表示");
}

describe("ライブタイルの文面（subtask 2114）", () => {
  test("古い活動文ではなく live サブタスク名を出し、手が未宣言なら段を出す", () => {
    const text = renderStrip(
      [assignment()],
      new Map([
        [
          "Muse サブエージェント 1#16",
          {
            activity: "古い作業のメモ（sub 2035）",
            updated_at: "2026-11-30T22:05:00",
          },
        ],
      ]),
    );
    // live のサブタスク名が出る。
    expect(text).toContain("グロー同期C：前提実装");
    // 古い活動文はタイルにも名簿行にも出ない。
    expect(text).not.toContain("古い作業のメモ");
    expect(text).not.toContain("sub 2035");
    expect(text).toContain("2/5段");
    expect(text).toContain("10分前");
    // 更新漏れの検知マーカーが出る。
    expect(text).not.toContain("活動文が古い");
    // 更新時刻ラベルは古い活動文の時刻ではなく lead の更新時刻。
    expect(text).not.toContain("22:05");
    expect(text).not.toContain("30分前に更新");
  });

  test("旧記録があっても進捗は段で表す", () => {
    const text = renderStrip(
      [
        assignment({
          activity: "v3.9.44をレビュー中",
          activityStale: false,
          liveSubs: [liveSub({ progress_pct: 40 })],
        }),
      ],
      new Map([
        [
          "Muse サブエージェント 1#16",
          {
            activity: "v3.9.44をレビュー中",
            updated_at: "2026-12-01T20:30:00",
          },
        ],
      ]),
    );
    expect(text).toContain("v3.9.44をレビュー中");
    expect(text).toContain("2/5段");
    expect(text).not.toContain("活動文が古い");
  });

  test("プレゼンス label 表示時は更新時刻にハートビート時刻を使う（sub 2177 必修正1）", () => {
    // プレゼンスの label「差分をレビュー中」を残しつつ、古い保存文
    // （11-30 22:05、label と同文）がある割り当て。タイルも名簿行
    // も、lead の更新時刻（30分前）でも古い保存文の時刻（22:05）
    // でもなく、最終ハートビート（08:50、10分前）を見る。
    renderStrip(
      [
        assignment({
          activity: "差分をレビュー中",
          activityStale: true,
          presenceHeartbeatAt: "2026-12-01T23:50:00.000Z",
        }),
      ],
      new Map([
        [
          "Muse サブエージェント 1#16",
          {
            activity: "差分をレビュー中",
            updated_at: "2026-11-30T22:05:00",
          },
        ],
      ]),
    );
    expandSubRoster();
    const text = container!.textContent ?? "";
    expect(text).toContain("差分をレビュー中");
    // 名簿行にハートビート時刻が出る。
    expect(text.match(/10分前に更新/g)?.length).toBe(1);
    // lead の時刻も古い保存文の時刻も出ない。
    expect(text).not.toContain("30分前に更新");
    expect(text).not.toContain("22:05");
    expect(text).not.toContain("活動文が古い");
  });

  test("保存分が無い新規 live 作業でも名簿行の更新時刻に lead の時刻が出る（sub 2177 必修正2）", () => {
    // storedByAssignment に1件も記録が無い新規 live 作業。タイルは
    // lead の更新時刻（30分前）を出すので、名簿行も同じ時刻を見る。
    // 修正前は名簿行が entry（undefined）のままで「（自動）」だった。
    renderStrip(
      [
        assignment({
          activity: "「グロー同期C：前提実装」作業中",
          activityStale: false,
          presenceHeartbeatAt: null,
        }),
      ],
      new Map(),
    );
    expandSubRoster();
    const text = container!.textContent ?? "";
    // 名簿行に lead の時刻が出る。
    expect(text.match(/30分前に更新/g)?.length).toBe(1);
  });
});
