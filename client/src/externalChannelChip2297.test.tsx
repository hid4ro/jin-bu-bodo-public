// subtask 2297（2026-12-05、item 139、sub 2296 Google AI Studio
// レビュー P2 の「外部で作業中」UI表示の検証）：PeopleStrip の
// 作業中タイルと名簿行で、channel=external の小さな別表示
// 「外部で作業中」が出ること。
//
// - ChatGPT（dot、external だけ）には「外部で作業中」が出て、
//   「ブラウザ経由」は出ない。ChatGPTは役割バッジの対象外
//   （personKindLabels は空）なので「ブラウザ担当」や
//   「サブエージェント」も出ない
// - browser と external の両経路を持つ割り当てには両方の別表示
//   が出て、並びは「ブラウザ経由」→「外部で作業中」の順
//
// 描画は happy-dom＋act で行う。testHappyDomSetup は必ず最初の
// import にし、さらに react／react-dom／App は下の動的 import で
// 読むこと（liveTileText2114.test.tsx と同じ理由）。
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
import type { WorkingAssignment } from "./App";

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

// 2026-12-05 03:00 JST。ハートビートは 5分前（02:55 JST）で
// TTL（15分）内のため「稼働未確認」にはならない。
const NOW = new Date("2026-12-05T03:00:00+09:00");

function assignment(overrides: Partial<WorkingAssignment> = {}): WorkingAssignment {
  return {
    name: "ChatGPT",
    itemId: 10,
    title: "レビューの案件",
    activity: "共同レビュー中",
    routes: [],
    channels: ["external"],
    secondaryNames: new Set<string>(),
    liveSubs: [],
    presenceStale: false,
    presenceHeartbeatAt: "2026-12-04T17:55:00.000Z",
    locating: false,
    activityStale: false,
    ...overrides,
  };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderStrip(
  workingAssignments: WorkingAssignment[],
  people: string[],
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
          people,
          activityMap: new Map(people.map((p) => [p, "待機中"])),
          stored: new Map(),
          storedByAssignment: new Map(),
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

describe("「外部で作業中」の別表示（subtask 2297）", () => {
  test("external だけの ChatGPT には「外部で作業中」が出て役割バッジは出ない", () => {
    const text = renderStrip([assignment()], ["Muse", "ChatGPT"]);
    expect(text).toContain("ChatGPT");
    expect(text).toContain("共同レビュー中");
    expect(text).toContain("外部で作業中");
    // ブラウザ経由の表示は出ない（external と browser の混同なし）。
    expect(text).not.toContain("ブラウザ経由");
    // ChatGPTは役割バッジの対象外（personKindLabels は空）。
    expect(text).not.toContain("ブラウザ担当");
    expect(text).not.toContain("サブエージェント");
  });

  test("browser と external の両経路なら両方の別表示が順に出る", () => {
    const text = renderStrip(
      [
        assignment({
          name: "Google AI Studio",
          channels: ["browser", "external"],
          activity: "差分をレビュー中",
        }),
      ],
      ["Muse", "Google AI Studio"],
    );
    expect(text).toContain("ブラウザ経由");
    expect(text).toContain("外部で作業中");
    // renderKindChips の並びどおり、ブラウザ経由が先。
    expect(text.indexOf("ブラウザ経由")).toBeLessThan(
      text.indexOf("外部で作業中"),
    );
    // Google AI Studioも役割バッジの対象外。
    expect(text).not.toContain("ブラウザ担当");
    expect(text).not.toContain("サブエージェント");
  });
});
