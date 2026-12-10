// subtask 2294（2026-12-05、item 139、くろこ先生のプレゼンス経路）：
// くろこ先生（Claude Code）が作業中のとき、ボードの「いま動いて
// いる人」へタイルが出ること。
//
// - 書き手は kuroko-thread-watch（source=external、
//   external_ref=kuroko:claude-code）。サーバー側の往復は
//   server/src/workPresence.test.ts の 2294 追加分で見る
// - くろこ先生は REGULAR_ROSTER に入り、待機中も名簿に残る
// - PeopleStrip の作業中タイルには、channel=external の小さな
//   別表示「外部で作業中」と、subtask 2281 で登録済みの肖像
//   （kuroko.png）が出る。役割バッジは付かない
// - 開始記録が無くても、プレゼンスから割り当てが足される
//   （mergeAutoWorkingAssignments、subtask 2293 と同じ作り）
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
import { readFileSync } from "node:fs";
import type { Root } from "react-dom/client";
import type { AutoWorkingEntry, WorkingAssignment } from "./App";

setupHappyDomGlobals();

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClientProvider } = await import("@tanstack/react-query");
const { spaceQueryClient } = await import("@hatch/space-sdk/client");
const { PeopleStrip, mergeAutoWorkingAssignments } = await import("./App");
const { personPortrait } = await import("./inbox/peoplePortraits");

afterAll(() => teardownHappyDomGlobals());

beforeAll(() => {
  setupHappyDomGlobals();
});

// 2026-12-05 03:00 JST。ハートビートは 5分前（02:55 JST）で
// TTL（15分）内のため「稼働未確認」にはならない。
const NOW = new Date("2026-12-05T03:00:00+09:00");

function assignment(overrides: Partial<WorkingAssignment> = {}): WorkingAssignment {
  return {
    name: "くろこ先生",
    itemId: 10,
    title: "レビューの案件",
    activity: "P14 の確認中",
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

function entry(
  name: string,
  itemId: number,
  overrides: Partial<AutoWorkingEntry> = {},
): AutoWorkingEntry {
  const source = overrides.source ?? "external";
  return {
    name,
    item_id: itemId,
    source,
    label: null,
    started_at: "2026-12-04T17:55:00.000Z",
    channel: source === "main" ? "direct" : source,
    subtask_id: null,
    heartbeat_at: "2026-12-04T17:55:00.000Z",
    stale: false,
    ...overrides,
  };
}

const items = [{ id: 10, title: "レビューの案件", status: null }];
const noStored = new Map<string, { activity: string }>();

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

describe("くろこ先生の作業中タイル（subtask 2294）", () => {
  test("external だけの くろこ先生 には「外部で作業中」と肖像が出る", () => {
    const el = renderStrip([assignment()], ["みゅーちゃん", "くろこ先生"]);
    const text = el.textContent ?? "";
    expect(text).toContain("くろこ先生");
    expect(text).toContain("P14 の確認中");
    expect(text).toContain("外部で作業中");
    // ブラウザ経由の表示は出ない（external と browser の混同なし）。
    expect(text).not.toContain("ブラウザ経由");
    // くろこ先生は役割バッジの対象外（personKindLabels は空）。
    expect(text).not.toContain("ブラウザ担当");
    expect(text).not.toContain("サブエージェント");
    // 肖像（subtask 2281 登録の kuroko.png）が img で出る。
    const img = el.querySelector("img");
    expect(img).not.toBeNull();
    expect(img!.getAttribute("src") ?? "").toContain("kuroko.png");
    expect(personPortrait("くろこ先生")).toContain("kuroko.png");
  });

  test("肖像のない人は img が出ず頭文字になる（対照）", () => {
    // 対照には肖像が存在しない ひろむ を使う（いーちゃんは
    // subtask 2479 で肖像が採用されたため対照に使えない）。
    const el = renderStrip(
      [assignment({ name: "ひろむ", activity: "ブラウザで確認中" })],
      ["みゅーちゃん", "ひろむ"],
    );
    const text = el.textContent ?? "";
    expect(text).toContain("ひろむ");
    // 肖像が無い人は PersonAvatar が頭文字サークルになる。
    expect(el.querySelector("img")).toBeNull();
    expect(personPortrait("ひろむ")).toBeUndefined();
  });

  test("開始記録が無くてもプレゼンスから くろこ先生 の割り当てが足される", () => {
    const merged = mergeAutoWorkingAssignments(
      [],
      [
        entry("くろこ先生", 10, {
          source: "external",
          label: "P14 の確認中",
        }),
      ],
      items,
      noStored,
    );
    expect(merged.length).toBe(1);
    expect(merged[0]!.name).toBe("くろこ先生");
    expect(merged[0]!.activity).toBe("P14 の確認中");
    expect(merged[0]!.channels).toEqual(["external"]);
    expect(merged[0]!.routes).toEqual([]);
  });

  test("固定名簿（REGULAR_ROSTER）は既存6人の並びのまま末尾に くろこ先生（ソース照合・順序まで）", () => {
    const app = readFileSync(`${import.meta.dir}/App.tsx`, "utf8");
    const roster =
      /const REGULAR_ROSTER = \[([^\]]*)\] as const;/.exec(app);
    expect(roster).not.toBeNull();
    // 既存6人の並びを変えず、末尾への追加だけ（sub 2299 あいすたん
    // レビュー P2-2 の指摘対応。存在だけの確認では並び替えの
    // 混入を見逃すため、配列全体を順序つきで照合する）。
    const names = (roster![1] ?? "")
      .split(",")
      .map((s) => s.trim().replace(/^"|"$/g, ""))
      .filter(Boolean);
    expect(names).toEqual([
      "みゅーちゃん",
      "ぴーたん",
      "ふーたん",
      "Codex先生",
      "くろにゃん",
      "あいすたん",
      "くろこ先生",
    ]);
  });

  test("merge 結果を通して描く：プレゼンスだけの くろこ先生 にタイルが出る（結合）", () => {
    // sub 2299 あいすたんレビュー P2-2 の指摘対応。merge の戻り値を
    // そのまま PeopleStrip へ渡し、開始記録なしでも external の
    // タイル（「外部で作業中」＋肖像）が出る流れを通しで見る。
    const merged = mergeAutoWorkingAssignments(
      [],
      [
        entry("くろこ先生", 10, {
          source: "external",
          label: "P14 の確認中",
        }),
      ],
      items,
      noStored,
    );
    expect(merged.length).toBe(1);
    const el = renderStrip(merged, ["みゅーちゃん", "くろこ先生"]);
    const text = el.textContent ?? "";
    expect(text).toContain("くろこ先生");
    expect(text).toContain("P14 の確認中");
    expect(text).toContain("外部で作業中");
    expect(text).not.toContain("ブラウザ経由");
    const img = el.querySelector("img");
    expect(img).not.toBeNull();
    expect(img!.getAttribute("src") ?? "").toContain("kuroko.png");
  });
});
