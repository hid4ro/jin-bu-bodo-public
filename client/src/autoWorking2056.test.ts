// subtask 2056（2026-12-01）のテスト。自動作業中プレゼンスの
// クライアント側マージ（mergeAutoWorkingAssignments）：
// - 開始記録が無い「案件×担当」はプレゼンスから割り当てが足される
// - 開始記録がある「案件×担当」は開始記録が正（二重表示しない）
// - 本人・完了案件・表示対象外の案件は出さない
// - 作業名は label → 活動文 → 既定文の順、経路は source から決まる
//
// subtask 2107／2122（2026-12-02、item 291、第2ゲーム最終仕様）
// の追加分：
// - 経路は channels にだけ入り、役割バッジ（personKindLabels）
//   は経路から作らない（ブラウザ経由の外部AIに「ブラウザ担当」
//   バッジが付かない）
// - subtask_id の紐付けがあるプレゼンスは、その開始記録への
//   参加として liveSubs に当該サブタスクを載せる
// - stale なプレゼンスは割り当ての presenceStale に写る
// - 開始直後でプレゼンスが無い割り当てには locating が立つ
//
// subtask 2107 のレビュー修正（2026-12-02）の追加分：
// - 同じ人×案件にプレゼンス行が複数あるとき、2件目以降の行の
//   subtask_id も参加として liveSubs へ取り込む（順番依存で
//   紐付けが捨てられない）
// - locating の開始時刻は naive なローカル日時文字列でも読める
// - キュー側の件数は共通状態から linkedAssignmentCountByItem
//   で数え、参加者を含み、プレゼンスだけの所在は数えない
//
// subtask 2293（2026-12-05、item 139）の追加分：
// - source=external（自前のコンピューターで動く外部AI＝ChatGPT
//   dot 等）は channel=external のままマージされる
import { describe, expect, test } from "bun:test";
import {
  linkedAssignmentCountByItem,
  mergeAutoWorkingAssignments,
  personKindLabels,
  type AutoWorkingEntry,
  type LiveSub,
  type WorkingAssignment,
} from "./App";

function assignment(
  name: string,
  itemId: number,
  overrides: Partial<WorkingAssignment> = {},
): WorkingAssignment {
  return {
    name,
    itemId,
    title: `案件${itemId}`,
    activity: `「案件${itemId}」作業中`,
    routes: [null],
    channels: [],
    secondaryNames: new Set<string>(),
    liveSubs: [],
    presenceStale: false,
    presenceHeartbeatAt: null,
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
  const source = overrides.source ?? "browser";
  return {
    name,
    item_id: itemId,
    source,
    label: null,
    started_at: "2026-12-01T03:00:00.000Z",
    channel: source === "main" ? "direct" : source,
    subtask_id: null,
    heartbeat_at: "2026-12-01T03:00:00.000Z",
    stale: false,
    ...overrides,
  };
}

function liveSub(id: number, startAt: string): LiveSub {
  return {
    id,
    title: `サブタスク${id}`,
    people: null,
    start_at: startAt,
    end_at: null,
    progress_pct: null,
    est_minutes: null,
    progress_done_count: null,
    progress_total_count: null,
    progress_anchor_at: null,
    route: "ブラウザ",
    first_pass: null,
    is_returned: false,
    paused_at: null,
    active_since: null,
    worked_seconds: 0,
    updated_at: startAt,
    content_updated_at: null,
  } as LiveSub;
}

const items = [
  { id: 10, title: "レビューの案件", status: null },
  { id: 11, title: "終わった案件", status: "完了" },
  { id: 12, title: "実装の案件", status: null },
];
const noStored = new Map<string, { activity: string }>();

describe("mergeAutoWorkingAssignments", () => {
  test("開始記録が無い担当はプレゼンスから足される（ブラウザ経路）", () => {
    const merged = mergeAutoWorkingAssignments(
      [],
      [entry("Google AI Studio", 10, { label: "差分をレビュー中" })],
      items,
      noStored,
    );
    expect(merged.length).toBe(1);
    expect(merged[0]!.name).toBe("Google AI Studio");
    expect(merged[0]!.itemId).toBe(10);
    expect(merged[0]!.title).toBe("レビューの案件");
    expect(merged[0]!.activity).toBe("差分をレビュー中");
    // 経路は channels にだけ入る（役割バッジの材料 routes には
    // 混ぜない、subtask 2122）。
    expect(merged[0]!.routes).toEqual([]);
    expect(merged[0]!.channels).toEqual(["browser"]);
    expect(merged[0]!.liveSubs).toEqual([]);
  });

  test("開始記録がある案件×担当はプレゼンス側を捨てる", () => {
    const base = [assignment("Google AI Studio", 10)];
    const merged = mergeAutoWorkingAssignments(
      base,
      [entry("Google AI Studio", 10, { label: "別の文面" })],
      items,
      noStored,
    );
    expect(merged).toBe(base);
  });

  test("同じ人でも別案件なら足される", () => {
    const base = [assignment("Google AI Studio", 10)];
    const merged = mergeAutoWorkingAssignments(
      base,
      [entry("Google AI Studio", 12)],
      items,
      noStored,
    );
    expect(merged.length).toBe(2);
    expect(merged[1]!.itemId).toBe(12);
  });

  test("本人・完了案件・存在しない案件は出さない", () => {
    const merged = mergeAutoWorkingAssignments(
      [],
      [
        entry("オーナー", 10),
        entry("Claude", 11),
        entry("Claude", 999),
      ],
      items,
      noStored,
    );
    expect(merged).toEqual([]);
  });

  test("作業名の優先順位は label → 活動文 → 既定文", () => {
    const stored = new Map([["Gemini#10", { activity: "保存済みの活動文" }]]);
    const withLabel = mergeAutoWorkingAssignments(
      [],
      [entry("Gemini", 10, { label: "ラベル優先" })],
      items,
      stored,
    );
    expect(withLabel[0]!.activity).toBe("ラベル優先");
    const withStored = mergeAutoWorkingAssignments(
      [],
      [entry("Gemini", 10)],
      items,
      stored,
    );
    expect(withStored[0]!.activity).toBe("保存済みの活動文");
    const withDefault = mergeAutoWorkingAssignments(
      [],
      [entry("Gemini", 10)],
      items,
      noStored,
    );
    expect(withDefault[0]!.activity).toBe("「レビューの案件」作業中");
  });

  test("経路は source から channel へ決まる（main は direct）", () => {
    const main = mergeAutoWorkingAssignments(
      [],
      [entry("Muse", 10, { source: "main" })],
      items,
      noStored,
    );
    expect(main[0]!.channels).toEqual(["direct"]);
    expect(main[0]!.routes).toEqual([]);
    const sub = mergeAutoWorkingAssignments(
      [],
      [entry("Muse サブエージェント 1", 10, { source: "subagent" })],
      items,
      noStored,
    );
    expect(sub[0]!.channels).toEqual(["subagent"]);
    expect(sub[0]!.routes).toEqual([]);
  });

  test("source=external（ChatGPT）は channel=external で足される", () => {
    const merged = mergeAutoWorkingAssignments(
      [],
      [
        entry("ChatGPT", 10, {
          source: "external",
          label: "共同レビュー中",
        }),
      ],
      items,
      noStored,
    );
    expect(merged.length).toBe(1);
    expect(merged[0]!.name).toBe("ChatGPT");
    expect(merged[0]!.activity).toBe("共同レビュー中");
    expect(merged[0]!.channels).toEqual(["external"]);
    expect(merged[0]!.routes).toEqual([]);
  });

  test("空文字・空白だけの label は次の候補へ流れる", () => {
    const stored = new Map([["Gemini#10", { activity: "保存済みの活動文" }]]);
    const emptyToStored = mergeAutoWorkingAssignments(
      [],
      [entry("Gemini", 10, { label: "" })],
      items,
      stored,
    );
    expect(emptyToStored[0]!.activity).toBe("保存済みの活動文");
    const blankToStored = mergeAutoWorkingAssignments(
      [],
      [entry("Gemini", 10, { label: "   " })],
      items,
      stored,
    );
    expect(blankToStored[0]!.activity).toBe("保存済みの活動文");
    const emptyToDefault = mergeAutoWorkingAssignments(
      [],
      [entry("Gemini", 10, { label: "" })],
      items,
      noStored,
    );
    expect(emptyToDefault[0]!.activity).toBe("「レビューの案件」作業中");
    const blankToDefault = mergeAutoWorkingAssignments(
      [],
      [entry("Gemini", 10, { label: "\t " })],
      items,
      noStored,
    );
    expect(blankToDefault[0]!.activity).toBe("「レビューの案件」作業中");
    // 周囲の空白は落として表示する。
    const padded = mergeAutoWorkingAssignments(
      [],
      [entry("Gemini", 10, { label: "  実装中  " })],
      items,
      stored,
    );
    expect(padded[0]!.activity).toBe("実装中");
  });

  test("空文字・空白だけの保存済み活動文も既定文へ流れる", () => {
    const blankStored = new Map([["Gemini#10", { activity: "   " }]]);
    const merged = mergeAutoWorkingAssignments(
      [],
      [entry("Gemini", 10)],
      items,
      blankStored,
    );
    expect(merged[0]!.activity).toBe("「レビューの案件」作業中");
    const emptyStored = new Map([["Gemini#10", { activity: "" }]]);
    const mergedEmpty = mergeAutoWorkingAssignments(
      [],
      [entry("Gemini", 10)],
      items,
      emptyStored,
    );
    expect(mergedEmpty[0]!.activity).toBe("「レビューの案件」作業中");
  });

  test("プレゼンスが空なら元の配列をそのまま返す", () => {
    const base = [assignment("Muse サブエージェント 1", 10)];
    expect(mergeAutoWorkingAssignments(base, [], items, noStored)).toBe(base);
  });

  test("同じプレゼンスが重複して届いても1件だけ足す", () => {
    const merged = mergeAutoWorkingAssignments(
      [],
      [entry("Google AI Studio", 10), entry("Google AI Studio", 10)],
      items,
      noStored,
    );
    expect(merged.length).toBe(1);
  });
});

describe("役割と経路の分離（subtask 2122）", () => {
  test("バッジは役割からだけ作る：ブラウザ経由の外部AIにブラウザ担当は付かない", () => {
    // 外部AI本人（通常メンバー）は、どの経路で動いていても無印。
    expect(personKindLabels("Google AI Studio")).toEqual([]);
    expect(personKindLabels("Claude")).toEqual([]);
    expect(personKindLabels("Muse")).toEqual([]);
    // 窓担当ロスターの人は、役割としてブラウザ担当。
    expect(personKindLabels("Muse ブラウザエージェント 1")).toEqual(["ブラウザ担当"]);
    // サブエージェントロスターと孫の命名規則。
    expect(personKindLabels("Muse サブエージェント 1")).toEqual(["サブエージェント"]);
    expect(personKindLabels("Muse サブエージェント 1-5")).toEqual(["サブエージェント"]);
  });

  test("開始記録がある割り当てへは、経路と鮮度だけが取り込まれる", () => {
    const base = [assignment("Muse ブラウザエージェント 1", 10)];
    const merged = mergeAutoWorkingAssignments(
      base,
      [
        entry("Muse ブラウザエージェント 1", 10, {
          heartbeat_at: "2026-12-01T03:05:00.000Z",
          stale: true,
        }),
      ],
      items,
      noStored,
    );
    // 割り当ては増えず（二重表示しない）、裏付けだけが写る。
    expect(merged).toBe(base);
    expect(merged[0]!.channels).toEqual(["browser"]);
    expect(merged[0]!.presenceStale).toBe(true);
    expect(merged[0]!.presenceHeartbeatAt).toBe("2026-12-01T03:05:00.000Z");
  });
});

describe("開始記録への参加（subtask 2107）", () => {
  const itemsWithLive = [
    {
      id: 10,
      title: "レビューの案件",
      status: null,
      live_subtasks: [liveSub(501, "2026-12-01T02:50:00.000Z")],
    },
    { id: 11, title: "終わった案件", status: "完了" },
    { id: 12, title: "実装の案件", status: null },
  ];

  test("subtask_id の紐付けがあるプレゼンスは、そのサブタスクを liveSubs に載せる", () => {
    const merged = mergeAutoWorkingAssignments(
      [assignment("Muse ブラウザエージェント 1", 10)],
      [entry("Google AI Studio", 10, { subtask_id: 501 })],
      itemsWithLive,
      noStored,
    );
    // 窓担当（開始記録）と外部AI（参加）で2件になる。
    expect(merged.length).toBe(2);
    const ai = merged.find((a) => a.name === "Google AI Studio")!;
    expect(ai.liveSubs.map((s) => s.id)).toEqual([501]);
    // 作業名の既定文は、案件名ではなくサブタスク名から作る。
    expect(ai.activity).toBe("「サブタスク501」作業中");
    expect(ai.channels).toEqual(["browser"]);
  });

  test("subtask_id が live_subtasks に無いプレゼンスは未紐付けの所在として足す", () => {
    const merged = mergeAutoWorkingAssignments(
      [],
      [entry("Google AI Studio", 10, { subtask_id: 999 })],
      itemsWithLive,
      noStored,
    );
    expect(merged.length).toBe(1);
    expect(merged[0]!.liveSubs).toEqual([]);
    expect(merged[0]!.activity).toBe("「レビューの案件」作業中");
  });

  test("stale なプレゼンスは presenceStale として写る", () => {
    const merged = mergeAutoWorkingAssignments(
      [],
      [
        entry("Gemini", 10, {
          stale: true,
          heartbeat_at: "2026-12-01T02:40:00.000Z",
        }),
      ],
      items,
      noStored,
    );
    expect(merged[0]!.presenceStale).toBe(true);
    expect(merged[0]!.presenceHeartbeatAt).toBe("2026-12-01T02:40:00.000Z");
  });
});

describe("所在確認中（subtask 2107、項目6）", () => {
  const nowMs = Date.parse("2026-12-01T03:00:00.000Z");

  test("開始から5分以内でプレゼンスが無い割り当てに locating が立つ", () => {
    const base = [
      assignment("Muse ブラウザエージェント 1", 10, {
        liveSubs: [liveSub(501, "2026-12-01T02:57:00.000Z")],
      }),
    ];
    const merged = mergeAutoWorkingAssignments(
      base,
      [],
      items,
      noStored,
      nowMs,
    );
    expect(merged[0]!.locating).toBe(true);
  });

  test("プレゼンスが届いている割り当てには locating は立たない", () => {
    const base = [
      assignment("Muse ブラウザエージェント 1", 10, {
        liveSubs: [liveSub(501, "2026-12-01T02:57:00.000Z")],
      }),
    ];
    const merged = mergeAutoWorkingAssignments(
      base,
      [entry("Muse ブラウザエージェント 1", 10)],
      items,
      noStored,
      nowMs,
    );
    expect(merged[0]!.locating).toBe(false);
  });

  test("開始から5分を超えた割り当てには locating は立たない", () => {
    const base = [
      assignment("Muse ブラウザエージェント 1", 10, {
        liveSubs: [liveSub(501, "2026-12-01T02:40:00.000Z")],
      }),
    ];
    const merged = mergeAutoWorkingAssignments(
      base,
      [],
      items,
      noStored,
      nowMs,
    );
    expect(merged[0]!.locating).toBe(false);
  });

  test("start_at が naive なローカル日時文字列でも locating が立つ", () => {
    // 実データの start_at はタイムゾーン表記の無い naive な
    // ローカル日時（例 "2026-12-01T02:57:00"）。UTC 表記と
    // 取り違えて9時間ずれることなく、ローカル時刻として
    // 読めることを固定する（レビュー確認、2026-12-02）。
    const naiveNowMs = new Date("2026-12-01T03:00:00").getTime();
    const base = [
      assignment("Muse ブラウザエージェント 1", 10, {
        liveSubs: [liveSub(501, "2026-12-01T02:57:00")],
      }),
    ];
    const merged = mergeAutoWorkingAssignments(
      base,
      [],
      items,
      noStored,
      naiveNowMs,
    );
    expect(merged[0]!.locating).toBe(true);
  });
});

describe("複数プレゼンス行の参加取り込み（subtask 2107 レビュー修正）", () => {
  const itemsWithTwoLive = [
    {
      id: 10,
      title: "レビューの案件",
      status: null,
      live_subtasks: [
        liveSub(501, "2026-12-01T02:50:00.000Z"),
        liveSub(502, "2026-12-01T02:55:00.000Z"),
      ],
    },
    { id: 11, title: "終わった案件", status: "完了" },
    { id: 12, title: "実装の案件", status: null },
  ];

  test("1件目が未紐付け・2件目に紐付けがあると、参加が liveSubs に載る", () => {
    const merged = mergeAutoWorkingAssignments(
      [],
      [
        entry("Google AI Studio", 10, { subtask_id: null }),
        entry("Google AI Studio", 10, { subtask_id: 501 }),
      ],
      itemsWithTwoLive,
      noStored,
    );
    expect(merged.length).toBe(1);
    expect(merged[0]!.liveSubs.map((s) => s.id)).toEqual([501]);
  });

  test("逆順（1件目に紐付け・2件目が未紐付け）でも参加が liveSubs に載る", () => {
    const merged = mergeAutoWorkingAssignments(
      [],
      [
        entry("Google AI Studio", 10, { subtask_id: 501 }),
        entry("Google AI Studio", 10, { subtask_id: null }),
      ],
      itemsWithTwoLive,
      noStored,
    );
    expect(merged.length).toBe(1);
    expect(merged[0]!.liveSubs.map((s) => s.id)).toEqual([501]);
  });

  test("別々のサブタスクへの2行は両方とも参加として載り、重複は入らない", () => {
    const merged = mergeAutoWorkingAssignments(
      [],
      [
        entry("Google AI Studio", 10, { subtask_id: 501 }),
        entry("Google AI Studio", 10, { subtask_id: 502 }),
        entry("Google AI Studio", 10, { subtask_id: 501 }),
      ],
      itemsWithTwoLive,
      noStored,
    );
    expect(merged.length).toBe(1);
    expect(merged[0]!.liveSubs.map((s) => s.id)).toEqual([501, 502]);
  });

  test("開始記録の割り当てへも、後続行の紐付けが参加として取り込まれる", () => {
    const base = [
      assignment("Muse ブラウザエージェント 1", 10, {
        liveSubs: [liveSub(501, "2026-12-01T02:50:00.000Z")],
      }),
    ];
    const merged = mergeAutoWorkingAssignments(
      base,
      [
        entry("Muse ブラウザエージェント 1", 10, { subtask_id: null }),
        entry("Muse ブラウザエージェント 1", 10, { subtask_id: 502 }),
      ],
      itemsWithTwoLive,
      noStored,
    );
    expect(merged.length).toBe(1);
    expect(merged[0]!.liveSubs.map((s) => s.id)).toEqual([501, 502]);
  });
});

describe("linkedAssignmentCountByItem（subtask 2107 レビュー修正）", () => {
  test("live なサブタスクを持つ割り当てだけを案件ごとに数え、参加者も含める", () => {
    const counts = linkedAssignmentCountByItem([
      assignment("Muse ブラウザエージェント 1", 10, {
        liveSubs: [liveSub(501, "2026-12-01T02:50:00.000Z")],
      }),
      // 窓担当のサブタスクへ参加している外部AIも1件に数える。
      assignment("Google AI Studio", 10, {
        liveSubs: [liveSub(501, "2026-12-01T02:50:00.000Z")],
      }),
      // プレゼンスだけの所在（liveSubs なし）は作業中件数に
      // 入れない（第2ゲーム最終仕様の項目2）。
      assignment("Gemini", 10),
      assignment("Muse サブエージェント 1", 12, {
        liveSubs: [liveSub(601, "2026-12-01T02:50:00.000Z")],
      }),
    ]);
    expect(counts.get(10)).toBe(2);
    expect(counts.get(12)).toBe(1);
    expect(counts.get(11)).toBeUndefined();
  });
});
