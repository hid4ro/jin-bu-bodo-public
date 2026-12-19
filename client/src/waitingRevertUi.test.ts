// 確認依頼ダイアログの押し直し（item 139 subtask 1779／1780、
// 2026-11-29）のクライアント側の構造テスト。既存の段テストと同
// じく、App.tsx のソース上の構造を固定する（挙動そのものは
// server/src/waitingRevert.test.ts が固定する）。
//
// - パネルの切り替え：もう一方のパネルが開いている間も、他方
//   のボタンから直接切り替えられる（弾くのは同種の再クリック
//   だけ）。
// - 「済みにする」確定ボタン（1780）：完了の意味色（--done、
//   暖灰）を背景に使わず、主ボタンと同じ vis-done-btn に揃え
//   る。やり直し側の確定ボタン（送信）も vis-done-btn のまま。
// - 応答の取り消し：同期待ちの預かりの取り消し（受領確認→
//   revertWaitingResponse）と、記録済み応答の取り消しボタン
//   （WaitingRevertButton）が存在する。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

// aria-label の断片から、そのボタンの JSX ブロック（次の
// </button> まで）を取り出す。
function buttonBlock(ariaFragment: string): string {
  const start = appSource.indexOf(ariaFragment);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = appSource.indexOf("</button>", start);
  expect(end).toBeGreaterThan(start);
  return appSource.slice(start, end);
}

describe("確認依頼ダイアログの押し直し（subtask 1779／1780）", () => {
  test("パネルは反対側へ直接切り替えられる（同種の再クリックだけ弾く）", () => {
    expect(appSource).toContain("(panelOpen && opened?.kind === kind)");
    // 旧来の「パネルが開いていたら無条件に弾く」形は残っていない。
    expect(appSource).not.toContain("      panelOpen ||\n      buttonsDisabled ||");
  });

  test("「済みにする」確定ボタンは vis-done-btn で、--done の背景を使わない（1780）", () => {
    const block = buttonBlock("を済みとして確定する");
    expect(block).toContain("vis-done-btn");
    expect(block).not.toContain("var(--done)");
    expect(block).not.toContain("text-white");
  });

  test("やり直し側の確定ボタン（送信）も vis-done-btn のまま", () => {
    const block = buttonBlock("のやり直しコメントを送信する");
    expect(block).toContain("vis-done-btn");
  });

  test("同期待ちの応答を取り消せる（受領確認→記録側の取り消し）", () => {
    expect(appSource).toContain("cancelPendingResponse");
    expect(appSource).toContain("応答を取り消す");
    // 受領確認（getItemWaitingState）の後に revertWaitingResponse
    // を呼ぶ流れが、預かりの取り消しとライフサイクル側の両方に
    // ある。
    const calls = appSource.match(/api\.revertWaitingResponse\(/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(3);
  });

  test("記録済み応答の取り消しボタン（WaitingRevertButton）がライフサイクル表示と確認結果ブロックに付く", () => {
    expect(appSource).toContain("function WaitingRevertButton");
    const renders = appSource.match(/<WaitingRevertButton item=\{item\} \/>/g) ?? [];
    // compact（畳んだ状態の短いラベル行／展開した詳細の A1 の
    // 1段）の2か所は従来どおりピル型。旧・非 compact 表示の1か所
    // は D1（item 69 subtask 1905）で確認結果ブロックへ移り、
    // 取り消しは小さなテキストリンク（variant="link"）になった。
    expect(renders.length).toBe(2);
    expect(appSource).toContain(
      '<WaitingRevertButton item={item} variant="link" />',
    );
    const allRenders =
      appSource.match(/<WaitingRevertButton item=\{item\}[^/]*\/>/g) ?? [];
    expect(allRenders.length).toBe(3);
    // 取り消しの対象指定はライフサイクルの resolved_operation_id。
    expect(appSource).toContain("lifecycle.resolved_operation_id");
  });
});
