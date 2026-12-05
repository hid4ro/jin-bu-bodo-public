// subtask 2056（2026-12-01）のテスト。自動作業中プレゼンスの
// クライアント側マージ（mergeAutoWorkingAssignments）：
// - 開始記録が無い「案件×担当」はプレゼンスから割り当てが足される
// - 開始記録がある「案件×担当」は開始記録が正（二重表示しない）
// - 本人・完了案件・表示対象外の案件は出さない
// - 作業名は label → 活動文 → 既定文の順、経路は source から決まる
//
// subtask 2293（2026-12-05、item 139）の追加分：
// - source=external（自前のコンピューターで動く外部AI＝ぴーたん
//   dot 等）もプレゼンスから足される（channel は external）
// subtask 2122（2026-12-02、第2ゲーム最終仕様の項目8）の追加分：
// - 経路は channels にだけ載せ、役割バッジの材料（routes）には
//   混ぜない。プレゼンスだけの割り当ては routes が空になる
import { describe, expect, test } from "bun:test";
import {
  mergeAutoWorkingAssignments,
  type AutoWorkingEntry,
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
    // channel は source と同じ材料（main は direct）。
    channel: source === "main" ? "direct" : source,
    subtask_id: null,
    heartbeat_at: "2026-12-01T03:05:00.000Z",
    stale: false,
    ...overrides,
  };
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
      [entry("あいすたん", 10, { label: "差分をレビュー中" })],
      items,
      noStored,
    );
    expect(merged.length).toBe(1);
    expect(merged[0]!.name).toBe("あいすたん");
    expect(merged[0]!.itemId).toBe(10);
    expect(merged[0]!.title).toBe("レビューの案件");
    expect(merged[0]!.activity).toBe("差分をレビュー中");
    // プレゼンスだけの割り当ては routes を持たず、経路は
    // channels にだけ載る（subtask 2122、第2ゲーム最終仕様の
    // 項目8）。役割バッジの材料（routes）には混ぜない。
    expect(merged[0]!.routes).toEqual([]);
    expect(merged[0]!.channels).toEqual(["browser"]);
    expect(merged[0]!.liveSubs).toEqual([]);
  });

  test("開始記録がある案件×担当はプレゼンス側を捨てる", () => {
    const base = [assignment("あいすたん", 10)];
    const merged = mergeAutoWorkingAssignments(
      base,
      [entry("あいすたん", 10, { label: "別の文面" })],
      items,
      noStored,
    );
    expect(merged).toBe(base);
  });

  test("同じ人でも別案件なら足される", () => {
    const base = [assignment("あいすたん", 10)];
    const merged = mergeAutoWorkingAssignments(
      base,
      [entry("あいすたん", 12)],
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
        entry("ひろむ", 10),
        entry("くろにゃん", 11),
        entry("くろにゃん", 999),
      ],
      items,
      noStored,
    );
    expect(merged).toEqual([]);
  });

  test("作業名の優先順位は label → 活動文 → 既定文", () => {
    const stored = new Map([["ふーたん#10", { activity: "保存済みの活動文" }]]);
    const withLabel = mergeAutoWorkingAssignments(
      [],
      [entry("ふーたん", 10, { label: "ラベル優先" })],
      items,
      stored,
    );
    expect(withLabel[0]!.activity).toBe("ラベル優先");
    const withStored = mergeAutoWorkingAssignments(
      [],
      [entry("ふーたん", 10)],
      items,
      stored,
    );
    expect(withStored[0]!.activity).toBe("保存済みの活動文");
    const withDefault = mergeAutoWorkingAssignments(
      [],
      [entry("ふーたん", 10)],
      items,
      noStored,
    );
    expect(withDefault[0]!.activity).toBe("「レビューの案件」作業中");
  });

  test("経路は channels にだけ載る（main は direct、subagent は明示）", () => {
    const main = mergeAutoWorkingAssignments(
      [],
      [entry("みゅーちゃん", 10, { source: "main" })],
      items,
      noStored,
    );
    expect(main[0]!.routes).toEqual([]);
    expect(main[0]!.channels).toEqual(["direct"]);
    const sub = mergeAutoWorkingAssignments(
      [],
      [entry("はなちゃん", 10, { source: "subagent" })],
      items,
      noStored,
    );
    expect(sub[0]!.routes).toEqual([]);
    expect(sub[0]!.channels).toEqual(["subagent"]);
  });

  test("source=external（ぴーたんdot）もプレゼンスから足される", () => {
    const merged = mergeAutoWorkingAssignments(
      [],
      [
        entry("ぴーたん", 10, {
          source: "external",
          label: "共同レビュー中",
        }),
      ],
      items,
      noStored,
    );
    expect(merged.length).toBe(1);
    expect(merged[0]!.name).toBe("ぴーたん");
    expect(merged[0]!.activity).toBe("共同レビュー中");
    // external は routes には載らず、channels に external と
    // して載る（subtask 2122）。タイルでは「外部で作業中」の
    // 小さな別表示になる。タイル自体はプレゼンスから足されて
    // 点く。
    expect(merged[0]!.routes).toEqual([]);
    expect(merged[0]!.channels).toEqual(["external"]);
    expect(merged[0]!.liveSubs).toEqual([]);
  });

  test("空文字・空白だけの label は次の候補へ流れる", () => {
    const stored = new Map([["ふーたん#10", { activity: "保存済みの活動文" }]]);
    const emptyToStored = mergeAutoWorkingAssignments(
      [],
      [entry("ふーたん", 10, { label: "" })],
      items,
      stored,
    );
    expect(emptyToStored[0]!.activity).toBe("保存済みの活動文");
    const blankToStored = mergeAutoWorkingAssignments(
      [],
      [entry("ふーたん", 10, { label: "   " })],
      items,
      stored,
    );
    expect(blankToStored[0]!.activity).toBe("保存済みの活動文");
    const emptyToDefault = mergeAutoWorkingAssignments(
      [],
      [entry("ふーたん", 10, { label: "" })],
      items,
      noStored,
    );
    expect(emptyToDefault[0]!.activity).toBe("「レビューの案件」作業中");
    const blankToDefault = mergeAutoWorkingAssignments(
      [],
      [entry("ふーたん", 10, { label: "\t " })],
      items,
      noStored,
    );
    expect(blankToDefault[0]!.activity).toBe("「レビューの案件」作業中");
    // 周囲の空白は落として表示する。
    const padded = mergeAutoWorkingAssignments(
      [],
      [entry("ふーたん", 10, { label: "  実装中  " })],
      items,
      stored,
    );
    expect(padded[0]!.activity).toBe("実装中");
  });

  test("空文字・空白だけの保存済み活動文も既定文へ流れる", () => {
    const blankStored = new Map([["ふーたん#10", { activity: "   " }]]);
    const merged = mergeAutoWorkingAssignments(
      [],
      [entry("ふーたん", 10)],
      items,
      blankStored,
    );
    expect(merged[0]!.activity).toBe("「レビューの案件」作業中");
    const emptyStored = new Map([["ふーたん#10", { activity: "" }]]);
    const mergedEmpty = mergeAutoWorkingAssignments(
      [],
      [entry("ふーたん", 10)],
      items,
      emptyStored,
    );
    expect(mergedEmpty[0]!.activity).toBe("「レビューの案件」作業中");
  });

  test("プレゼンスが空なら元の配列をそのまま返す", () => {
    const base = [assignment("はなちゃん", 10)];
    expect(mergeAutoWorkingAssignments(base, [], items, noStored)).toBe(base);
  });

  test("同じプレゼンスが重複して届いても1件だけ足す", () => {
    const merged = mergeAutoWorkingAssignments(
      [],
      [entry("あいすたん", 10), entry("あいすたん", 10)],
      items,
      noStored,
    );
    expect(merged.length).toBe(1);
  });
});
