// 進捗ボードの自動更新を穏やかにする（2026-12-14、オーナー再指摘
// 「勝手にりろーどされまくっちゃう」への対応。Codexの設計
// （コミット116a236の変更内容報告）を稼働ツリーへ同等移植）。
//
// 方針:
// - listSummary・予定タブ・学習ボード・現在時刻の定期更新は15秒間隔。
// - 画面非表示中は定期更新を止める（戻った時は既存の
//   visibilitychange / focus 処理が即時再取得する）。
// - 予備プールは表示中30秒間隔を維持し、非表示中は止める。
// - 入力中・シート表示中・ドラッグ中・スクロール直後は一覧表示を
//   固定する。取得結果はキャッシュに入り、操作が落ち着いたら
//   最新データを反映する。対応待ち・点灯・旧版検知はキャッシュ側
//   （itemsQuery.data）を直接見るため、固定中も鮮度を落とさない。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hashKey, type QueryClient } from "@tanstack/react-query";

export const BOARD_REFETCH_INTERVAL_MS = 15_000;
export const BOARD_NOW_TICK_MS = 15_000;
export const BOARD_SCROLL_HOLD_MS = 1_200;

/** 定期再取得の間隔。デモ・非表示・無効時は false（停止）。 */
export function boardRefetchInterval(
  enabled: boolean,
  visible: boolean,
  intervalMs: number = BOARD_REFETCH_INTERVAL_MS,
): number | false {
  return enabled && visible ? intervalMs : false;
}

/** 入力要素にフォーカスがあるか（入力中の判定）。 */
export function isTextEntryElement(el: Element | null): boolean {
  if (el == null) return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (el as HTMLInputElement).type;
    return !["checkbox", "radio", "button", "submit", "range"].includes(type);
  }
  return (el as HTMLElement).isContentEditable === true;
}

/** 画面が見えているか。非表示で定期更新を止めるために使う。 */
export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(
    () =>
      typeof document === "undefined" ||
      document.visibilityState !== "hidden",
  );
  useEffect(() => {
    const onChange = () =>
      setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return visible;
}

/**
 * 操作中（入力・ポインタ押下・ドラッグ・スクロール直後）かどうか。
 * 操作が落ち着いてから BOARD_SCROLL_HOLD_MS 経つと解除される。
 */
export function useBoardInteractionHold(): boolean {
  const [hold, setHold] = useState(false);
  const stateRef = useRef({
    pointerDown: false,
    dragging: false,
    lastScrollAt: 0,
  });
  useEffect(() => {
    let timer: number | undefined;
    const evaluate = () => {
      const s = stateRef.current;
      const inputActive = isTextEntryElement(document.activeElement);
      const scrollRecent =
        s.lastScrollAt > 0 &&
        Date.now() - s.lastScrollAt < BOARD_SCROLL_HOLD_MS;
      const active =
        inputActive || s.pointerDown || s.dragging || scrollRecent;
      setHold(active);
      window.clearTimeout(timer);
      if (scrollRecent && !inputActive && !s.pointerDown && !s.dragging) {
        timer = window.setTimeout(
          evaluate,
          BOARD_SCROLL_HOLD_MS - (Date.now() - s.lastScrollAt) + 10,
        );
      }
    };
    const onPointerDown = () => {
      stateRef.current.pointerDown = true;
      evaluate();
    };
    const onPointerUp = () => {
      stateRef.current.pointerDown = false;
      evaluate();
    };
    const onDragStart = () => {
      stateRef.current.dragging = true;
      evaluate();
    };
    const onDragEnd = () => {
      stateRef.current.dragging = false;
      evaluate();
    };
    const onScroll = () => {
      stateRef.current.lastScrollAt = Date.now();
      evaluate();
    };
    document.addEventListener("focusin", evaluate);
    document.addEventListener("focusout", evaluate);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("pointercancel", onPointerUp, true);
    document.addEventListener("dragstart", onDragStart, true);
    document.addEventListener("dragend", onDragEnd, true);
    document.addEventListener("drop", onDragEnd, true);
    document.addEventListener("scroll", onScroll, {
      capture: true,
      passive: true,
    });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("focusin", evaluate);
      document.removeEventListener("focusout", evaluate);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("pointercancel", onPointerUp, true);
      document.removeEventListener("dragstart", onDragStart, true);
      document.removeEventListener("dragend", onDragEnd, true);
      document.removeEventListener("drop", onDragEnd, true);
      document.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, []);
  return hold;
}

/**
 * 表示固定: frozen の間は前回の値を返し続け、解除されたら最新値を
 * 反映する。初回（前回値がまだ無い時）は frozen でも最新値を出す。
 */
export function useFrozenDisplay<T>(value: T, frozen: boolean): T {
  const [displayed, setDisplayed] = useState(value);
  const hasValueRef = useRef(false);
  useEffect(() => {
    if (!frozen || !hasValueRef.current) {
      hasValueRef.current = true;
      setDisplayed(value);
    }
  }, [value, frozen]);
  return frozen && hasValueRef.current ? displayed : value;
}


/**
 * 表示スナップショット（2026-12-14 オーナー再指摘「勝手リロードは
 * 直ってない。頻度の問題じゃない。15秒でも勝手にリロードされたら
 * いや」への根本対応）。
 *
 * 裏のポーリング取得は続けるが、画面へ出すデータはスナップショット
 * に固定する。新しい取得結果は「更新があります」の材料になるだけで、
 * 読んでいる最中・操作中に一覧・件数・タイル・相対時刻が勝手に
 * 入れ替わることはない。反映するのは次の本人起点のタイミングだけ:
 * - immediateSignal の変化（画面遷移・案件を開く／閉じる・デモ切替）:
 *   その時点の最新キャッシュを即時反映する。
 * - arm（本人の保存・回答など自分の操作の成功だけ。画面復帰では arm しない）:
 *   arm の後に開始した取得の結果を1回だけ反映する。条件は
 *   Claude Codeレビュー（2026-12-14、sub 3453→3454）どおり:
 *   arm は最後の成功時刻を1つだけ持ち、成功直後に取得を開始し、
 *   約10秒で失効する。成功前に開始して成功後に届いた取得では
 *   消費しない。入力中・ダイアログ（シート）表示中は反映を保留し、
 *   操作が落ち着いた時点で失効内なら反映、失効していたら
 *   「新しい更新があります」ボタン側に回す。失敗時は arm しない
 *   （呼び出し側が成功時だけ arm を作る）。
 * - applyNow()（「新しい更新があります」ボタン、対応待ち回答後の
 *   最新反映）: 即時反映する。
 */

/** arm の失効までの時間（約10秒、Claude Codeレビュー条件）。 */
export const BOARD_ARM_TTL_MS = 10_000;

/**
 * arm 1件分。最後の成功時刻だけを持つ。
 * 成功のたびに新しいオブジェクトで上書きし、同一ミリ秒の成功でも
 * 別 arm として見分けられるよう、同一性で変化を判定する。
 */
export interface DisplaySnapshotArm {
  /** 成功（arm）時刻（epoch ms）。 */
  at: number;
}

export interface DisplaySnapshotState<T> {
  value: T;
  immediate: unknown;
  arm: DisplaySnapshotArm | null;
  armed: boolean;
}

export interface DisplaySnapshotTransitionOptions {
  /** 現在時刻（epoch ms）。失効判定に使う。 */
  now: number;
  /**
   * いま渡された value を作った取得の開始時刻（epoch ms）。
   * 不明（null）の取得結果では arm を消費しない。
   */
  fetchStartedAt: number | null;
  /** 入力中・ダイアログ表示中など、反映を保留すべき間は true。 */
  hold: boolean;
}

export function displaySnapshotTransition<T>(
  prev: DisplaySnapshotState<T>,
  value: T,
  immediate: unknown,
  arm: DisplaySnapshotArm | null,
  options: DisplaySnapshotTransitionOptions,
): DisplaySnapshotState<T> {
  if (prev.value === undefined && value !== undefined) {
    return { value, immediate, arm, armed: false };
  }
  if (immediate !== prev.immediate) {
    return { value, immediate, arm, armed: false };
  }
  const armChanged = arm !== prev.arm;
  const armed = armChanged ? arm != null : prev.armed;
  if (!armed || arm == null) {
    return armChanged ? { ...prev, arm, armed: false } : prev;
  }
  // 失効: 約10秒を過ぎたら arm を捨てる。以後の取得は更新ボタン側。
  if (options.now - arm.at > BOARD_ARM_TTL_MS) {
    return { ...prev, arm, armed: false };
  }
  // 入力中・ダイアログ時は反映待ち。arm は消費せず保持し、保留が
  // 解けた時点で失効内なら反映する。
  if (options.hold) {
    return armChanged ? { ...prev, arm, armed: true } : prev;
  }
  // 成功後に開始した取得の結果だけを1回反映する。成功前に開始して
  // 成功後に届いた取得（fetchStartedAt < arm.at）や、開始時刻不明の
  // 結果では消費せず、成功直後に開始した取得の到着を待つ。
  if (
    value !== prev.value &&
    options.fetchStartedAt != null &&
    options.fetchStartedAt >= arm.at
  ) {
    return { value, immediate, arm, armed: false };
  }
  return armChanged ? { ...prev, arm, armed: true } : prev;
}

/**
 * 表示に効かない揮発フィールド（2026-12-14 勝手リロード再対応）。
 * ポーリングのたびに値だけが進むもの（presence の heartbeat、
 * 経過秒、ビルドID）は、実質無変更でも参照が変わるため、
 * 「新しい更新があります」の判定からは外す。これらだけが
 * 変わった取得で更新ボタンが出ると、押すたびに画面が
 * 入れ替わる＝勝手リロードの体感になる。
 */
const VOLATILE_DISPLAY_KEYS = new Set([
  "heartbeat_at",
  "presenceHeartbeatAt",
  "worked_seconds",
  "client_build_id",
]);

/** 表示に効く内容が同じか（揮発フィールドを除く深い比較）。 */
export function displayContentEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a == null || b == null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((v, i) => displayContentEqual(v, b[i]));
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const aKeys = Object.keys(ao).filter((k) => !VOLATILE_DISPLAY_KEYS.has(k));
  const bKeys = Object.keys(bo).filter((k) => !VOLATILE_DISPLAY_KEYS.has(k));
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every(
    (k) => k in bo && displayContentEqual(ao[k], bo[k]),
  );
}

/**
 * 「新しい更新があります」を出すか。参照の同一性ではなく
 * 表示に効く内容の差分で判定する（無変更ポーリングでは出さない）。
 */
export function hasPendingDisplayUpdate<T>(
  value: T,
  displayed: T,
): boolean {
  if (value === undefined || displayed === undefined) return false;
  return !displayContentEqual(value, displayed);
}

/**
 * mutation 成功で arm してよいか（2026-12-14 勝手リロード再対応）。
 * 本人の明示操作として meta.boardUserAction を付けた mutation の
 * 成功だけを対象にする。時刻ヒューリスティックには頼らない：
 * 閲覧クリック直後に背景 mutation が成功しても arm せず、確認
 * 処理などで遅れて開始した本人 mutation でも arm する。
 * 背景同期エンジン等、タグの無い mutation の成功では表示を
 * 入れ替えない。
 */
export function shouldArmForMutationSuccess(
  meta: Record<string, unknown> | undefined,
): boolean {
  return meta?.boardUserAction === true;
}

export function useDisplaySnapshot<T>(
  value: T,
  immediateSignal: unknown,
  arm: DisplaySnapshotArm | null,
  options: Omit<DisplaySnapshotTransitionOptions, "now">,
): { displayed: T; hasPendingUpdate: boolean; applyNow: () => void } {
  const [snap, setSnap] = useState<DisplaySnapshotState<T>>(() => ({
    value,
    immediate: immediateSignal,
    arm,
    armed: false,
  }));
  const { fetchStartedAt, hold } = options;
  useEffect(() => {
    setSnap((prev) =>
      displaySnapshotTransition(prev, value, immediateSignal, arm, {
        now: Date.now(),
        fetchStartedAt,
        hold,
      }),
    );
  }, [value, immediateSignal, arm, fetchStartedAt, hold]);
  const applyNow = useCallback(() => {
    setSnap({
      value,
      immediate: immediateSignal,
      arm,
      armed: false,
    });
  }, [value, immediateSignal, arm]);
  // 内容差分判定は重いデータでも参照ペア単位で1回だけ行う。
  const hasPendingUpdate = useMemo(
    () => hasPendingDisplayUpdate(value, snap.value),
    [value, snap.value],
  );
  return {
    displayed: snap.value === undefined ? value : snap.value,
    hasPendingUpdate,
    applyNow,
  };
}

/**
 * 取得の開始時刻の記録（sub 3454）。クエリキャッシュを購読し、
 * 'fetch' アクションで開始時刻を、'success' アクションで「現在の
 * データを作った取得の開始時刻」をキー単位に記録する。arm 判定で
 * 「成功後に開始した取得か」を見分けるために使う（方式は
 * verificationReview.ts の createSummaryFetchCounter と同じ帰属:
 * 同一クエリの取得は直列化され、打ち切られた取得の応答は成功と
 * して届かない）。
 */
export type FetchStartTracker = {
  /** 指定キーの現在のデータを作った取得の開始時刻。不明なら null。 */
  successFetchStartedAt: (queryKey: readonly unknown[]) => number | null;
  /** 記録をやめる（購読を解除する）。 */
  stop: () => void;
};

export function createFetchStartTracker(
  queryClient: QueryClient,
): FetchStartTracker {
  const startedAt = new Map<string, number>();
  const successStartedAt = new Map<string, number>();
  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated") return;
    const hash = event.query.queryHash;
    if (event.action.type === "fetch") {
      startedAt.set(hash, Date.now());
    } else if (event.action.type === "success") {
      const at = startedAt.get(hash);
      if (at != null) successStartedAt.set(hash, at);
    }
  });
  return {
    successFetchStartedAt: (queryKey) =>
      successStartedAt.get(hashKey(queryKey as never)) ?? null,
    stop: unsubscribe,
  };
}
