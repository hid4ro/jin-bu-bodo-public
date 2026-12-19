// 起動権の状態機械（item 139 subtask 2147、2026-12-02、第3ゲーム
// 最終仕様 論点B）。DB に触らない純粋関数だけを置く（queueStart.ts
// と同じ作法）。配線（共通開始API がこの判定を使って起動権を
// 取得・遷移させる）は後続フェーズで行う。
//
// 仕様の要点：
// - 起動は「共通開始API で起動権を排他取得 → 委託」の順。起動権
//   を取らずに委託しない。
// - 状態は6つ：開始可能（startable）／起動中（acquiring）／起動
//   結果不明（unknown）／実行中（running）／起動失敗（failed）／
//   終了（ended）。live_subtasks（作業中表示）へ反映するのは
//   running だけ。
// - リース期限は起動権の有効期限であって、実行の期限ではない。
//   期限切れでも running は実行中のまま扱い、再委託の可否は
//   状態と「確認事実」で判定する。
// - 同じ作業の再委託ができるのは「実行されなかったと確認できた
//   ／終了したと確認できた／実行基盤が冪等再送を保証する」の
//   いずれかの時だけ。確認できない結果不明は、再委託せず異常
//   としてアラーム対象にする。
// - 世代番号（generation）：古い試行の遅れて届いた結果は、世代
//   が現在のものと一致する時だけ適用する。

import type { DispatchState } from "./schema";

export type { DispatchState };
export { DISPATCH_STATES } from "./schema";

// 許可する状態遷移。ここに無い遷移はすべて禁止（例：running →
// acquiring のような「実行中からの再取得」は作らない）。
export const DISPATCH_TRANSITIONS: Record<
  DispatchState,
  readonly DispatchState[]
> = {
  // 起動権の取得は startable からのみ。failed（起動失敗が確定）
  // からの再試行は、いったん startable へ戻してから取得する。
  startable: ["acquiring"],
  acquiring: ["running", "unknown", "failed", "startable"],
  // 結果不明は、実行基盤への照合で確定した時だけ進む。照合なし
  // に acquiring へ戻す遷移は無い（＝確認なしの再委託を作らな
  // い）。
  unknown: ["running", "failed", "ended"],
  running: ["ended"],
  failed: ["startable"],
  ended: [],
};

export function canDispatchTransition(
  from: DispatchState,
  to: DispatchState,
): boolean {
  return DISPATCH_TRANSITIONS[from].includes(to);
}

// 作業中表示（live_subtasks）へ反映してよい状態か。仕様どおり
// running だけ。
export function countsAsWorking(state: DispatchState): boolean {
  return state === "running";
}

// 再委託の根拠になる確認事実。null は「確認できていない」。
export type RedispatchConfirmation =
  | "confirmed_not_executed" // 実行されなかったと確認できた
  | "confirmed_ended" // 終了したと確認できた
  | "idempotent_resend_guaranteed"; // 実行基盤が冪等再送を保証する

// 同じ作業を再び委託（新しい起動試行）してよいか。
// - running：リース期限が切れていても絶対に再委託しない（合格
//   試験ケース「起動権が失効し実行中状態が残っている場合は再
//   委託しない」）。確認事実があっても、実行中の作業の二重起
//   動は作らない。
// - unknown：確認事実がある時だけ可。確認なしは false（呼び出
//   し側はアラーム対象として扱う）。
// - acquiring：取得処理の最中なので不可（二重取得を作らない）。
// - failed：起動失敗が確定しているので再試行可。
// - startable：初回起動なので可。
// - ended：終了した作業の再委託はしない（やるなら新規の作業
//   として別途起票する）。
export function canRedispatch(
  state: DispatchState,
  confirmation: RedispatchConfirmation | null,
): boolean {
  switch (state) {
    case "running":
      return false;
    case "acquiring":
      return false;
    case "ended":
      return false;
    case "unknown":
      return confirmation !== null;
    case "failed":
    case "startable":
      return true;
  }
}

// 結果不明がアラーム対象か。unknown のまま thresholdMs を超え
// て確定しなければ異常として扱う（仕様：確定しない場合は異常
// として扱いアラームを出す）。閾値の秒数は仮置きで、呼び出し
// 側が実測して決める。
export function isUnknownAlarmTarget(
  state: DispatchState,
  stateSinceMs: number,
  nowMs: number,
  thresholdMs: number,
): boolean {
  return state === "unknown" && nowMs - stateSinceMs >= thresholdMs;
}

// 遅れて届いた試行結果を現在の起動権へ適用してよいか。世代が
// 一致し、かつ試行IDが現在のものと一致する時だけ適用する。
export function shouldApplyAttemptResult(
  current: { attemptId: string; generation: number },
  incoming: { attemptId: string; generation: number },
): boolean {
  return (
    current.attemptId === incoming.attemptId &&
    current.generation === incoming.generation
  );
}
