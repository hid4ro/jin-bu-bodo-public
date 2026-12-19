// 勝手リロード改善（2026-12-14）の回帰テスト。
// - 定期更新は15秒間隔、画面非表示中は停止する。
// - 予備プールは表示中30秒間隔を維持する。
// - 入力要素の判定（入力中は一覧表示を固定する材料）。
import { describe, expect, test } from "bun:test";
import {
  BOARD_ARM_TTL_MS,
  BOARD_NOW_TICK_MS,
  BOARD_REFETCH_INTERVAL_MS,
  boardRefetchInterval,
  createFetchStartTracker,
  displayContentEqual,
  displaySnapshotTransition,
  hasPendingDisplayUpdate,
  shouldArmForMutationSuccess,
  isTextEntryElement,
  type DisplaySnapshotArm,
  type DisplaySnapshotState,
} from "./boardRefresh";

describe("boardRefetchInterval", () => {
  test("表示中は15秒間隔", () => {
    expect(BOARD_REFETCH_INTERVAL_MS).toBe(15_000);
    expect(BOARD_NOW_TICK_MS).toBe(15_000);
    expect(boardRefetchInterval(true, true)).toBe(15_000);
  });

  test("画面非表示中は定期更新を止める", () => {
    expect(boardRefetchInterval(true, false)).toBe(false);
  });

  test("無効（デモ等）では表示中でも止める", () => {
    expect(boardRefetchInterval(false, true)).toBe(false);
    expect(boardRefetchInterval(false, false)).toBe(false);
  });

  test("予備プールは表示中30秒間隔を維持する", () => {
    expect(boardRefetchInterval(true, true, 30_000)).toBe(30_000);
    expect(boardRefetchInterval(true, false, 30_000)).toBe(false);
  });
});

describe("isTextEntryElement", () => {
  const el = (tagName: string, extra: Record<string, unknown> = {}) =>
    ({ tagName, ...extra }) as unknown as Element;

  test("テキスト入力・テキストエリア・セレクトは入力中", () => {
    expect(isTextEntryElement(el("INPUT", { type: "text" }))).toBe(true);
    expect(isTextEntryElement(el("TEXTAREA"))).toBe(true);
    expect(isTextEntryElement(el("SELECT"))).toBe(true);
    expect(
      isTextEntryElement(el("DIV", { isContentEditable: true })),
    ).toBe(true);
  });

  test("ボタン・チェックボックス・通常要素は入力中ではない", () => {
    expect(isTextEntryElement(el("INPUT", { type: "checkbox" }))).toBe(false);
    expect(isTextEntryElement(el("BUTTON"))).toBe(false);
    expect(isTextEntryElement(el("DIV"))).toBe(false);
    expect(isTextEntryElement(null)).toBe(false);
  });
});


describe("displaySnapshotTransition（勝手リロード根本対応）", () => {
  const base: DisplaySnapshotState<string | undefined> = {
    value: "v1",
    immediate: "now/",
    arm: null,
    armed: false,
  };
  const opts = (over: Partial<{ now: number; fetchStartedAt: number | null; hold: boolean }> = {}) => ({
    now: 10_000,
    fetchStartedAt: 9_000,
    hold: false,
    ...over,
  });

  test("裏の取得結果が来ても表示は入れ替わらない", () => {
    const next = displaySnapshotTransition(base, "v2", "now/", null, opts());
    expect(next).toBe(base);
    expect(next.value).toBe("v1");
  });

  test("画面遷移（immediate変化）で最新を反映する", () => {
    const next = displaySnapshotTransition(base, "v2", "today/", null, opts());
    expect(next.value).toBe("v2");
  });

  test("初回データ到着はそのまま表示する", () => {
    const empty: DisplaySnapshotState<string | undefined> = {
      value: undefined,
      immediate: "now/",
      arm: null,
      armed: false,
    };
    expect(displaySnapshotTransition(empty, "v1", "now/", null, opts()).value).toBe("v1");
  });

  test("自分の操作成功（arm）では成功後に開始した取得を1回だけ反映する", () => {
    const arm: DisplaySnapshotArm = { at: 10_000 };
    const armed = displaySnapshotTransition(base, "v1", "now/", arm, opts());
    expect(armed.value).toBe("v1");
    expect(armed.armed).toBe(true);
    const applied = displaySnapshotTransition(
      armed, "v2", "now/", arm, opts({ now: 10_500, fetchStartedAt: 10_100 }),
    );
    expect(applied.value).toBe("v2");
    expect(applied.armed).toBe(false);
    const after = displaySnapshotTransition(
      applied, "v3", "now/", arm, opts({ now: 11_000, fetchStartedAt: 10_900 }),
    );
    expect(after.value).toBe("v2");
  });

  test("成功前に開始して成功後に届いた取得では arm を消費しない", () => {
    const arm: DisplaySnapshotArm = { at: 10_000 };
    const armed = displaySnapshotTransition(base, "v1", "now/", arm, opts());
    const stale = displaySnapshotTransition(
      armed, "v2-stale", "now/", arm, opts({ now: 10_300, fetchStartedAt: 9_500 }),
    );
    expect(stale.value).toBe("v1");
    expect(stale.armed).toBe(true);
    // 開始時刻不明の結果でも消費しない
    const unknown = displaySnapshotTransition(
      stale, "v2-unknown", "now/", arm, opts({ now: 10_400, fetchStartedAt: null }),
    );
    expect(unknown.value).toBe("v1");
    expect(unknown.armed).toBe(true);
    // 成功直後に開始した取得が届けば反映する
    const applied = displaySnapshotTransition(
      unknown, "v2", "now/", arm, opts({ now: 10_800, fetchStartedAt: 10_050 }),
    );
    expect(applied.value).toBe("v2");
    expect(applied.armed).toBe(false);
  });

  test("arm は約10秒で失効し、以後の取得は反映しない", () => {
    expect(BOARD_ARM_TTL_MS).toBe(10_000);
    const arm: DisplaySnapshotArm = { at: 10_000 };
    const armed = displaySnapshotTransition(base, "v1", "now/", arm, opts());
    const expired = displaySnapshotTransition(
      armed, "v2", "now/", arm,
      opts({ now: 10_000 + BOARD_ARM_TTL_MS + 1, fetchStartedAt: 10_100 }),
    );
    expect(expired.value).toBe("v1");
    expect(expired.armed).toBe(false);
  });

  test("入力中・ダイアログ時（hold）は反映待ちし、解けたら失効内に反映する", () => {
    const arm: DisplaySnapshotArm = { at: 10_000 };
    const armed = displaySnapshotTransition(base, "v1", "now/", arm, opts({ hold: true }));
    const held = displaySnapshotTransition(
      armed, "v2", "now/", arm, opts({ now: 10_500, fetchStartedAt: 10_100, hold: true }),
    );
    expect(held.value).toBe("v1");
    expect(held.armed).toBe(true);
    const released = displaySnapshotTransition(
      held, "v2", "now/", arm, opts({ now: 11_000, fetchStartedAt: 10_100, hold: false }),
    );
    expect(released.value).toBe("v2");
    expect(released.armed).toBe(false);
  });

  test("保留中に失効したら反映せず更新ボタン側に回す", () => {
    const arm: DisplaySnapshotArm = { at: 10_000 };
    const armed = displaySnapshotTransition(base, "v1", "now/", arm, opts({ hold: true }));
    const held = displaySnapshotTransition(
      armed, "v2", "now/", arm, opts({ now: 10_500, fetchStartedAt: 10_100, hold: true }),
    );
    const releasedLate = displaySnapshotTransition(
      held, "v2", "now/", arm,
      opts({ now: 10_000 + BOARD_ARM_TTL_MS + 1, fetchStartedAt: 10_100, hold: false }),
    );
    expect(releasedLate.value).toBe("v1");
    expect(releasedLate.armed).toBe(false);
  });

  test("最後の成功時刻は1つだけ持ち、新しい成功で上書きされる", () => {
    const arm1: DisplaySnapshotArm = { at: 10_000 };
    const arm2: DisplaySnapshotArm = { at: 12_000 };
    const armed1 = displaySnapshotTransition(base, "v1", "now/", arm1, opts());
    const armed2 = displaySnapshotTransition(
      armed1, "v1", "now/", arm2, opts({ now: 12_000 }),
    );
    expect(armed2.arm).toBe(arm2);
    expect(armed2.armed).toBe(true);
    // arm1 の後に開始したが arm2 より前に開始した取得では消費しない
    const stale = displaySnapshotTransition(
      armed2, "v2", "now/", arm2, opts({ now: 12_300, fetchStartedAt: 11_000 }),
    );
    expect(stale.value).toBe("v1");
    expect(stale.armed).toBe(true);
  });
});

describe("createFetchStartTracker", () => {
  test("現在のデータを作った取得の開始時刻を記録する", () => {
    let listener: ((event: never) => void) | null = null;
    const fakeClient = {
      getQueryCache: () => ({
        subscribe: (fn: (event: never) => void) => {
          listener = fn;
          return () => { listener = null; };
        },
      }),
    };
    const tracker = createFetchStartTracker(fakeClient as never);
    const key = ["items", "real", 123] as const;
    expect(tracker.successFetchStartedAt(key)).toBeNull();
    const emit = (type: string) =>
      listener?.({
        type: "updated",
        query: { queryHash: JSON.stringify(key) },
        action: { type },
      } as never);
    // hashKey は安定化した JSON を返すため、単純なキーでは一致する
    emit("fetch");
    expect(tracker.successFetchStartedAt(key)).toBeNull();
    emit("success");
    const startedAt = tracker.successFetchStartedAt(key);
    expect(startedAt).not.toBeNull();
    expect(Math.abs(Date.now() - (startedAt as number))).toBeLessThan(5_000);
    tracker.stop();
    expect(listener).toBeNull();
  });
});

describe("勝手リロード再対応（2026-12-14、Windowsでも復帰で跳ぶ）", () => {
  test("画面復帰の裏取得結果では表示が入れ替わらない（arm なし）", () => {
    const base: DisplaySnapshotState<string | undefined> = {
      value: "v1",
      immediate: "now/",
      arm: null,
      armed: false,
    };
    // 復帰時は裏取得だけ。arm は作らないため、届いた v2 は
    // スナップショットに入らず、更新ボタンの材料になるだけ。
    const afterReturn = displaySnapshotTransition(base, "v2", "now/", null, {
      now: 20_000,
      fetchStartedAt: 19_900,
      hold: false,
    });
    expect(afterReturn.value).toBe("v1");
    expect(hasPendingDisplayUpdate("v2", afterReturn.value)).toBe(true);
  });

  test("背景 mutation の成功では arm しない／本人操作タグ付きだけ arm する", () => {
    // タグ無し（背景同期エンジン等。閲覧クリック直後でも arm しない）
    expect(shouldArmForMutationSuccess(undefined)).toBe(false);
    expect(shouldArmForMutationSuccess({})).toBe(false);
    expect(shouldArmForMutationSuccess({ boardUserAction: false })).toBe(false);
    // 本人操作タグ付き（確認処理で遅れて開始しても arm する）
    expect(shouldArmForMutationSuccess({ boardUserAction: true })).toBe(true);
  });

  test("無変更ポーリングでは更新ボタンが出ない（揮発フィールドのみの差）", () => {
    const shown = {
      client_build_id: "a",
      items: [{ id: 1, title: "案件", worked_seconds: 100 }],
      auto_working: [{ name: "x", heartbeat_at: "2026-12-14T10:00:00Z" }],
    };
    const polled = {
      client_build_id: "b",
      items: [{ id: 1, title: "案件", worked_seconds: 115 }],
      auto_working: [{ name: "x", heartbeat_at: "2026-12-14T10:00:15Z" }],
    };
    expect(displayContentEqual(shown, polled)).toBe(true);
    expect(hasPendingDisplayUpdate(polled, shown)).toBe(false);
  });

  test("表示に効く変更があれば更新ボタンを出す", () => {
    const shown = { items: [{ id: 1, title: "案件", rank: 2 }] };
    const changed = { items: [{ id: 1, title: "案件", rank: 1 }] };
    expect(hasPendingDisplayUpdate(changed, shown)).toBe(true);
    expect(hasPendingDisplayUpdate(undefined, shown)).toBe(false);
    expect(hasPendingDisplayUpdate(changed, undefined)).toBe(false);
  });

  test("App の復帰経路は arm せず裏取得だけ／エラーは固定通知", async () => {
    const src = await Bun.file(new URL("./App.tsx", import.meta.url)).text();
    const visibilityBlock = src.slice(
      src.indexOf('document.addEventListener("visibilitychange", onVisibility);\n    window.addEventListener("pageshow"'),
    );
    expect(visibilityBlock.length).toBeGreaterThan(0);
    // 復帰ハンドラ周辺（直前1500字）に armAndRefetch が無い
    const idx = src.indexOf('window.addEventListener("pageshow", onPageShow);');
    expect(idx).toBeGreaterThan(0);
    expect(src.slice(idx - 1500, idx)).not.toContain("armAndRefetch()");
    expect(src.slice(idx - 1500, idx)).toContain("refetchInBackground()");
    // mutation arm は本人操作タグのゲートを通り、全 useMutation が
    // タグ付き（タグ無し mutation は背景扱いで arm しない）
    expect(src).toContain("shouldArmForMutationSuccess(event.mutation.options.meta)");
    const mutationSites = src.match(/useMutation\(\{/g) ?? [];
    const taggedSites = src.match(/useMutation\(\{ meta: \{ boardUserAction: true \}/g) ?? [];
    expect(mutationSites.length).toBeGreaterThan(0);
    expect(taggedSites.length).toBe(mutationSites.length);
    // 表示中スナップショットがある間のエラーは固定配置の小通知
    expect(src).toContain("itemsQuery.error && summaryData");
    expect(src).toContain("最新を取得できませんでした");
    // BUILD_ID は新値
    expect(src).toContain('CLIENT_BUILD_ID = "20261214-board-waiting-reason-3458"');
  });
});
