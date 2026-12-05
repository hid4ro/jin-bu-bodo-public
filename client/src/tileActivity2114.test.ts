// subtask 2114（2026-12-02、item 291、第2ゲーム最終仕様の項目5・7）。
// タイル文の解決（resolveTileActivity）とタイルの進捗率の回帰テスト。
//
// 項目5：タイル文の骨格は live_subtasks とサブタスク本体から組み立て、
// 活動文は条件を満たす最新1件だけを補足に使う。古い活動文を穴埋めに
// 使うのは禁止。発端の実例は sub 2114 のタイトル文面：タイルは
// はなちゃん が sub 2035 を作業中と表示し 0%・昨日22:05更新と出したが、
// sub 2035 は完了済みで、実際に開始中なのは sub 2112。保存済み活動文
// （11-30 22:05）が live サブタスク（12-01 20:13開始）より古いため、
// タイルは live のサブタスク名を出さなければならない。
//
// 項目7は subtask 2328（2026-12-05 本人指示）で置き換えた：旧仕様は
// 進捗不明を null として「進捗未取得」を出していたが、新仕様では
// キュー行・詳細と共通の subtaskProgress で読み、記録が無い場合は
// そのサブタスク自身の着手・実働から目安（estimated）を出す。
import { describe, expect, test } from "bun:test";
import {
  resolveTileActivity,
  resolveTileUpdateAt,
  resolveWorkingAssignmentActivities,
  subtaskProgress,
  type LiveSub,
  type WorkingAssignment,
} from "./App";

function liveSub(
  id: number,
  title: string,
  startAt: string | null,
  overrides: Partial<LiveSub> = {},
): LiveSub {
  return {
    id,
    title,
    people: "はなちゃん",
    start_at: startAt,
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
    updated_at: "2026-12-01T20:13:00",
    content_updated_at: null,
    ...overrides,
  } as LiveSub;
}

describe("resolveTileActivity（項目5：タイル文は live を正とする）", () => {
  test("発端の実例：完了済み sub 2035 の古い活動文は使わず live の sub 2112 のタイトルを出す", () => {
    const resolved = resolveTileActivity(
      [liveSub(2112, "グロー同期C：前提実装", "2026-12-01T20:13:00")],
      "常駐マスコット",
      "古い作業のメモ（sub 2035）",
      { activity: "古い作業のメモ（sub 2035）", updated_at: "2026-11-30T22:05:00" },
    );
    expect(resolved.text).toBe("「グロー同期C：前提実装」作業中");
    expect(resolved.activityStale).toBe(true);
  });

  test("今の live 作業より後に書かれた活動文は補足として使う", () => {
    const resolved = resolveTileActivity(
      [liveSub(2112, "グロー同期C：前提実装", "2026-12-01T20:13:00")],
      "常駐マスコット",
      "v3.9.44をレビュー中",
      { activity: "v3.9.44をレビュー中", updated_at: "2026-12-01T20:30:00" },
    );
    expect(resolved.text).toBe("v3.9.44をレビュー中");
    expect(resolved.activityStale).toBe(false);
  });

  test("活動文が無い場合は live サブタスク名の骨格を出す", () => {
    const resolved = resolveTileActivity(
      [liveSub(2112, "グロー同期C：前提実装", "2026-12-01T20:13:00")],
      "常駐マスコット",
      "「常駐マスコット」作業中",
      undefined,
    );
    expect(resolved.text).toBe("「グロー同期C：前提実装」作業中");
    expect(resolved.activityStale).toBe(false);
  });

  test("プレゼンスの label はその場の委託の説明文として残す", () => {
    const resolved = resolveTileActivity(
      [liveSub(2112, "グロー同期C：前提実装", "2026-12-01T20:13:00")],
      "常駐マスコット",
      "差分をレビュー中",
      undefined,
    );
    expect(resolved.text).toBe("差分をレビュー中");
    expect(resolved.activityStale).toBe(false);
  });

  test("順番依存の解消：1件目 subtask_id: null の既定文でも、後から紐付いた live サブタスク名が出る", () => {
    // mergeAutoWorkingAssignments の吸収後（absorbPresence で
    // liveSubs に後から載った状態）を再現：組み立て済み文面は
    // 1件目で決まった既定文「案件名」作業中のまま。
    const resolved = resolveTileActivity(
      [liveSub(501, "レビュー対象のサブタスク", "2026-12-01T02:50:00")],
      "レビューの案件",
      "「レビューの案件」作業中",
      undefined,
    );
    expect(resolved.text).toBe("「レビュー対象のサブタスク」作業中");
    expect(resolved.activityStale).toBe(false);
  });

  test("live が無い割り当て（プレゼンスだけの所在）は組み立て済み文面をそのまま使う", () => {
    const resolved = resolveTileActivity(
      [],
      "レビューの案件",
      "差分をレビュー中",
      undefined,
    );
    expect(resolved.text).toBe("差分をレビュー中");
    expect(resolved.activityStale).toBe(false);
  });

  test("古い保存分があっても label があれば label を残し、更新漏れは立てる", () => {
    const resolved = resolveTileActivity(
      [liveSub(2112, "グロー同期C：前提実装", "2026-12-01T20:13:00")],
      "常駐マスコット",
      "差分をレビュー中",
      { activity: "古い作業のメモ（sub 2035）", updated_at: "2026-11-30T22:05:00" },
    );
    expect(resolved.text).toBe("差分をレビュー中");
    expect(resolved.activityStale).toBe(true);
  });

  test("live サブタスクが複数ある時は最も遅く開始したものを骨格にする", () => {
    const resolved = resolveTileActivity(
      [
        liveSub(2112, "先に始めたサブタスク", "2026-12-01T20:13:00"),
        liveSub(2113, "後から始めたサブタスク", "2026-12-01T21:00:00"),
      ],
      "常駐マスコット",
      "「常駐マスコット」作業中",
      undefined,
    );
    expect(resolved.text).toBe("「後から始めたサブタスク」作業中");
    expect(resolved.activityStale).toBe(false);
  });

  test("開始時刻が読めない live は保存分を使わず骨格を出す", () => {
    const resolved = resolveTileActivity(
      [liveSub(2112, "グロー同期C：前提実装", null)],
      "常駐マスコット",
      "v3.9.44をレビュー中",
      { activity: "v3.9.44をレビュー中", updated_at: "2026-12-01T20:30:00" },
    );
    expect(resolved.text).toBe("「グロー同期C：前提実装」作業中");
    expect(resolved.activityStale).toBe(true);
  });
});

describe("subtaskProgress（タイルの進捗：記録優先・無ければ目安）", () => {
  // start_at 20:13 に対して now は 21:13（実働60分）。
  const NOW = new Date("2026-12-01T21:13:00+09:00");
  function fields(overrides: Record<string, unknown>) {
    return {
      done: false,
      people: "はなちゃん",
      progress_pct: null,
      est_minutes: null,
      progress_done_count: null,
      progress_total_count: null,
      progress_anchor_at: null,
      route: null,
      start_at: "2026-12-01T20:13:00",
      paused_at: null,
      active_since: null,
      worked_seconds: 0,
      is_returned: false,
      updated_at: "2026-12-01T20:13:00",
      content_updated_at: null,
      ...overrides,
    } as unknown as Parameters<typeof subtaskProgress>[0];
  }

  test("progress_pct 未記録・見積もりなしは着手済みの目安 5%", () => {
    expect(subtaskProgress(fields({}), NOW)).toEqual({
      pct: 5,
      estimated: true,
    });
  });

  test("見積もりがあれば実働の割合（上限79%）で目安を出す", () => {
    expect(subtaskProgress(fields({ est_minutes: 60 }), NOW)).toEqual({
      pct: 79,
      estimated: true,
    });
    expect(subtaskProgress(fields({ est_minutes: 120 }), NOW)).toEqual({
      pct: 50,
      estimated: true,
    });
  });

  test("未着手（開始記録なし・実働0）は目安 0%", () => {
    expect(subtaskProgress(fields({ start_at: null }), NOW)).toEqual({
      pct: 0,
      estimated: true,
    });
  });

  test("progress_pct があればその値（未完了は99%まで）", () => {
    expect(subtaskProgress(fields({ progress_pct: 40 }), NOW)).toEqual({
      pct: 40,
      estimated: false,
    });
    expect(subtaskProgress(fields({ progress_pct: 137 }), NOW)).toEqual({
      pct: 99,
      estimated: false,
    });
  });

  test("件数方式は総数が決まっていれば割合、未確定なら記録・目安へ落とす", () => {
    expect(
      subtaskProgress(
        fields({ progress_done_count: 1, progress_total_count: 2 }),
        NOW,
      ),
    ).toEqual({ pct: 50, estimated: false });
    expect(
      subtaskProgress(
        fields({ progress_done_count: 1, progress_total_count: null }),
        NOW,
      ),
    ).toEqual({ pct: 5, estimated: true });
  });

  test("完了は 100（目安ではない）", () => {
    expect(subtaskProgress(fields({ done: true }), NOW)).toEqual({
      pct: 100,
      estimated: false,
    });
  });
});

// subtask 2114 のレビュー修正（2026-12-02、item 291 sub 2177）。
// 更新時刻ラベルは表示文の出どころと必ず一致させる：保存済み活動文
// そのものを出している時だけその updated_at、live サブタスク名
// （skeleton）を出している時は lead の updated_at、プレゼンスの
// label を出している時は最終ハートビート時刻。古い保存文の時刻が
// 今の作業の更新時刻として漏れるのを防ぐ。
describe("resolveTileUpdateAt（sub 2177 レビュー修正：表示文と時刻の出どころ一致）", () => {
  const lead = liveSub(2112, "グロー同期C：前提実装", "2026-12-01T20:13:00", {
    updated_at: "2026-12-01T23:30:00.000Z",
  });
  const storedOld = {
    activity: "古い作業のメモ（sub 2035）",
    updated_at: "2026-11-30T22:05:00",
  };
  const heartbeat = "2026-12-01T23:50:00.000Z";

  test("保存済み活動文そのものを出している時はその updated_at", () => {
    expect(
      resolveTileUpdateAt(
        "v3.9.44をレビュー中",
        { activity: "v3.9.44をレビュー中", updated_at: "2026-12-01T20:30:00" },
        lead,
        null,
        false,
      ),
    ).toBe("2026-12-01T20:30:00");
  });

  test("プレゼンス label 表示時は lead があってもハートビート時刻（必修正1a）", () => {
    expect(
      resolveTileUpdateAt("差分をレビュー中", undefined, lead, heartbeat, false),
    ).toBe(heartbeat);
  });

  test("古い保存文と表示文が同文でも stale なら古い時刻は漏らさない（必修正1b）", () => {
    // プレゼンス label が偶然古い保存文と同文だった場合：
    // resolveTileActivity は label を残しつつ activityStale を立てる。
    // 時刻は保存文ではなくハートビートを見る。
    expect(
      resolveTileUpdateAt(
        "差分をレビュー中",
        { activity: "差分をレビュー中", updated_at: "2026-11-30T22:05:00" },
        lead,
        heartbeat,
        true,
      ),
    ).toBe(heartbeat);
  });

  test("skeleton 表示時は古い保存文があっても lead の updated_at", () => {
    expect(
      resolveTileUpdateAt(
        "「グロー同期C：前提実装」作業中",
        storedOld,
        lead,
        heartbeat,
        true,
      ),
    ).toBe("2026-12-01T23:30:00.000Z");
  });

  test("保存分が無い新規 live 作業は lead の updated_at（必修正2）", () => {
    expect(
      resolveTileUpdateAt(
        "「グロー同期C：前提実装」作業中",
        undefined,
        lead,
        null,
        false,
      ),
    ).toBe("2026-12-01T23:30:00.000Z");
  });

  test("保存文・lead・ハートビートがどれも無ければ null", () => {
    expect(
      resolveTileUpdateAt("「常駐マスコット」作業中", undefined, null, null, false),
    ).toBeNull();
  });

  test("表示文が skeleton なら保存文の新しさに関わらず lead の時刻", () => {
    expect(
      resolveTileUpdateAt(
        "「グロー同期C：前提実装」作業中",
        { activity: "v3.9.44をレビュー中", updated_at: "2026-12-01T20:30:00" },
        lead,
        null,
        false,
      ),
    ).toBe("2026-12-01T23:30:00.000Z");
  });
});

// subtask 2114 のレビュー修正（2026-12-02、item 291 sub 2177）。
// App() の workingAssignments の useMemo 末尾の接続（merge 済み割り
// 当てへ resolveTileActivity を当てる部分）を、切り出した純粋関数
// resolveWorkingAssignmentActivities で単体テストとして固定する。
// liveTileText2114.test.tsx は解決済みの割り当てを PeopleStrip へ
// 直接渡すため、この接続だけが描画テストの網から漏れていた。
describe("resolveWorkingAssignmentActivities（sub 2177：useMemo の接続を単体で固定）", () => {
  function assignment(overrides: Partial<WorkingAssignment> = {}): WorkingAssignment {
    return {
      name: "はなちゃん",
      itemId: 16,
      title: "常駐マスコット",
      activity: "「常駐マスコット」作業中",
      routes: ["サブエージェント"],
      channels: ["subagent"],
      secondaryNames: new Set<string>(),
      liveSubs: [liveSub(2112, "グロー同期C：前提実装", "2026-12-01T20:13:00")],
      presenceStale: false,
      presenceHeartbeatAt: null,
      locating: false,
      activityStale: false,
      ...overrides,
    };
  }

  test("既定文＋古い保存分は skeleton へ落とし activityStale を立てる", () => {
    const resolved = resolveWorkingAssignmentActivities(
      [assignment()],
      new Map([
        [
          "はなちゃん#16",
          { activity: "古い作業のメモ（sub 2035）", updated_at: "2026-11-30T22:05:00" },
        ],
      ]),
    )[0]!;
    expect(resolved.activity).toBe("「グロー同期C：前提実装」作業中");
    expect(resolved.activityStale).toBe(true);
  });

  test("プレゼンス label は残し、保存分が無ければ activityStale は立たない", () => {
    const resolved = resolveWorkingAssignmentActivities(
      [assignment({ activity: "差分をレビュー中" })],
      new Map(),
    )[0]!;
    expect(resolved.activity).toBe("差分をレビュー中");
    expect(resolved.activityStale).toBe(false);
  });

  test("今の live 作業より後に書かれた保存分は補足として使う", () => {
    const resolved = resolveWorkingAssignmentActivities(
      [assignment({ activity: "v3.9.44をレビュー中" })],
      new Map([
        [
          "はなちゃん#16",
          { activity: "v3.9.44をレビュー中", updated_at: "2026-12-01T20:30:00" },
        ],
      ]),
    )[0]!;
    expect(resolved.activity).toBe("v3.9.44をレビュー中");
    expect(resolved.activityStale).toBe(false);
  });
});
