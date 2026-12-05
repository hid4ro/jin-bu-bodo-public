// subtask 2201（2026-12-02、item 291）の描画テスト。作業中タイル
// 下段で、右の状態文が長い時に左の進捗表示が1文字幅まで
// 押し潰されて縦書きのように崩れた件の回帰固定。
//
// 原因：下段は flex（justify-between）で、右の状態文 span が
// shrink-0 のため全幅を取り、左の表示 span には縮小防止も
// 折り返し禁止も無く、日本語が1文字ずつ折り返した。
//
// 固定する形：
// - 左の進捗表示（進捗％数字）は shrink-0 で潰れない
// - 右の状態文は shrink-0 を外し、min-w-0＋break-words＋text-right
//   で、余った幅の中で折り返して吸収する
//
// subtask 2328 で進捗未記録時の左表示は「進捗未取得」ラベルから
// 目安の数字（約○%）へ変わったが、潰れ防止の配分は同じ。
//
// happy-dom はレイアウト計算をしないため、実際の折り返し位置では
// なく、潰れを防ぐクラス配分そのものを DOM で固定する。
// 土台の作法は liveTileText2114.test.tsx と同じ（testHappyDomSetup
// を最初の import にし、react／App は動的 import で読む）。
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

afterAll(() => teardownHappyDomGlobals());

beforeAll(() => {
  setupHappyDomGlobals();
});

const NOW = new Date("2026-12-02T09:00:00+09:00");

function liveSub(overrides: Partial<LiveSub> = {}): LiveSub {
  return {
    id: 2112,
    title: "グロー同期C：前提実装",
    people: "はなちゃん",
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
    updated_at: "2026-12-01T23:30:00.000Z",
    content_updated_at: null,
    ...overrides,
  } as LiveSub;
}

// 本人スクショの再現条件：進捗未記録（→左は目安の数字）で、
// 右の状態文が最長形（作業中・更新時刻・活動文が古い）になる割り当て。
function assignment(overrides: Partial<WorkingAssignment> = {}): WorkingAssignment {
  return {
    name: "はなちゃん",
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

function renderStrip(workingAssignments: WorkingAssignment[]) {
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
          people: ["みゅーちゃん", "はなちゃん"],
          activityMap: new Map([
            ["みゅーちゃん", "待機中"],
            ["はなちゃん", "待機中"],
          ]),
          stored: new Map(),
          storedByAssignment: new Map(),
          workingAssignments,
          now: NOW,
        }),
      ),
    );
  });
  return container;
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

function spansWith(text: string): HTMLSpanElement[] {
  return Array.from(container!.querySelectorAll("span")).filter((s) =>
    (s.textContent ?? "").includes(text),
  );
}

describe("タイル下段ラベルの潰れ防止（subtask 2201）", () => {
  test("長い状態文でも進捗の目安数字は shrink-0 で潰れず、状態文は min-w-0 で吸収する", () => {
    renderStrip([assignment()]);

    // 左の進捗表示：目安の数字（vis-num）が shrink-0 で潰れない。
    const num = Array.from(container!.querySelectorAll("span")).find((s) =>
      s.className.includes("vis-num"),
    );
    expect(num).toBeDefined();
    expect(num!.className).toContain("shrink-0");
    expect(num!.textContent).toContain("5%");

    // 右の状態文：最長形（「活動文が古い」まで含む）が出ていること。
    const status = spansWith("活動文が古い")
      .filter((s) => (s.textContent ?? "").startsWith("作業中"))
      .at(0);
    expect(status).toBeDefined();
    expect(status!.textContent).toContain("更新");
    // 状態文は縮小を担う側：shrink-0 を持たず、min-w-0 で縮める。
    expect(status!.className).not.toContain("shrink-0");
    expect(status!.className).toContain("min-w-0");
    expect(status!.className).toContain("break-words");
  });

  test("進捗％表示でも数字側は shrink-0 で潰れず、状態文は min-w-0 のまま", () => {
    renderStrip([
      assignment({
        liveSubs: [liveSub({ progress_pct: 40 })],
      }),
    ]);

    const num = Array.from(container!.querySelectorAll("span")).find((s) =>
      s.className.includes("vis-num"),
    );
    expect(num).toBeDefined();
    expect(num!.className).toContain("shrink-0");

    const status = spansWith("活動文が古い")
      .filter((s) => (s.textContent ?? "").startsWith("作業中"))
      .at(0);
    expect(status).toBeDefined();
    expect(status!.className).toContain("min-w-0");
    expect(status!.className).not.toContain("shrink-0");
  });
});
