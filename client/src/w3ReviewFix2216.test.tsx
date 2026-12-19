// W3レビュー指摘の修正（item 69 subtask 2216）のテスト。
//
// Google AI Studioレビュー（sub 2209）の軽微指摘 #1 への対応：
// コピーを押してから 1.2 秒以内に別の行の「…」メニューを開くと、
// 前のタイマーが発火して setMenuRowId(null) が走り、開いたばかりの
// メニューが閉じてしまう。コピーハンドラ内では clearTimeout して
// いたが、他の導線（別行のメニュー開閉・手動で閉じる・編集ボタン
// 押下・アンマウント）ではクリアしていなかった。
// 修正は clearMenuCopyTimer ヘルパーに集約し、メニューを閉じる
// 導線はすべてここを通す。タイマー発火そのものはコピー直後の
// 自動クローズなので残す。
// ソース文字列の検査（描画テストではない。タイマーの発火タイミング
// は happy-dom でも再現が重いため、導線の網羅をソースで担保する）。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

describe("W3レビュー指摘#1：コピー用タイマーのクリア漏れ（sub 2216）", () => {
  test("clearMenuCopyTimer ヘルパーがある（クリア＋ref を null に戻す）", () => {
    expect(appSource).toContain("function clearMenuCopyTimer() {");
    expect(appSource).toContain(
      "window.clearTimeout(menuCopyTimerRef.current);",
    );
    expect(appSource).toContain("menuCopyTimerRef.current = null;");
  });

  test("アンマウント時にタイマーを止めるクリーンアップがある", () => {
    const refIdx = appSource.indexOf("function clearMenuCopyTimer() {");
    expect(refIdx).toBeGreaterThanOrEqual(0);
    const block = appSource.slice(refIdx, refIdx + 800);
    expect(block).toContain("useEffect(() => {");
    expect(block).toContain("return () => clearMenuCopyTimer();");
  });

  test("コピーハンドラは直書きの clearTimeout ではなくヘルパーを使う", () => {
    const copyIdx = appSource.indexOf("setMenuCopied(ok);");
    expect(copyIdx).toBeGreaterThanOrEqual(0);
    const block = appSource.slice(copyIdx, copyIdx + 500);
    expect(block).toContain("clearMenuCopyTimer();");
    expect(block).toContain("menuCopyTimerRef.current = window.setTimeout(");
    // ヘルパーへ集約したので、コピーハンドラ内に直書きの分岐は残らない。
    expect(block).not.toContain("if (menuCopyTimerRef.current != null) {");
  });

  test("「…」ボタンの両分岐（同じ行を閉じる／別行を開く）でクリアする", () => {
    const btnIdx = appSource.indexOf("サブタスク「${s.title}」の操作を開く");
    expect(btnIdx).toBeGreaterThanOrEqual(0);
    const block = appSource.slice(btnIdx, btnIdx + 700);
    // 同じ行を閉じる分岐と、別行を開く分岐の両方にクリアがある。
    const closes = block.split("clearMenuCopyTimer();").length - 1;
    expect(closes).toBeGreaterThanOrEqual(2);
    expect(block).toContain("setMenuRowId(s.id);");
  });

  test("外側タップで閉じるときにクリアする", () => {
    const overlayIdx = appSource.indexOf('aria-label="メニューを閉じる"');
    expect(overlayIdx).toBeGreaterThanOrEqual(0);
    const block = appSource.slice(overlayIdx, overlayIdx + 400);
    expect(block).toContain("clearMenuCopyTimer();");
    expect(block).toContain("setMenuRowId(null);");
  });

  test("編集ボタン押下時にクリアする", () => {
    const editIdx = appSource.indexOf("サブタスク「${s.title}」を編集");
    expect(editIdx).toBeGreaterThanOrEqual(0);
    const block = appSource.slice(editIdx, editIdx + 400);
    expect(block).toContain("clearMenuCopyTimer();");
    expect(block).toContain("startEditing(s);");
  });

  test("削除の確定時にクリアする", () => {
    const delIdx = appSource.indexOf("サブタスク「${s.title}」を削除する");
    expect(delIdx).toBeGreaterThanOrEqual(0);
    const block = appSource.slice(delIdx, delIdx + 400);
    expect(block).toContain("clearMenuCopyTimer();");
    expect(block).toContain("remove.mutate(s.id);");
  });

  test("編集モード切替と行タップの展開でもメニューと一緒にタイマーを止める", () => {
    // 編集モード切替ボタン（「編集／完了」）。
    const toggleIdx = appSource.indexOf("サブタスクの編集を終える");
    expect(toggleIdx).toBeGreaterThanOrEqual(0);
    const toggleBlock = appSource.slice(toggleIdx, toggleIdx + 500);
    expect(toggleBlock).toContain("clearMenuCopyTimer();");
    // 行タップの展開（toggleRowOpen）。
    const rowIdx = appSource.indexOf("function toggleRowOpen(id: number) {");
    expect(rowIdx).toBeGreaterThanOrEqual(0);
    const rowBlock = appSource.slice(rowIdx, rowIdx + 400);
    expect(rowBlock).toContain("clearMenuCopyTimer();");
    expect(rowBlock).toContain("setMenuRowId(null);");
  });

  test("タイマーの自動クローズ自体は残っている（コピー後1.2秒で閉じる）", () => {
    const timerIdx = appSource.indexOf(
      "menuCopyTimerRef.current = window.setTimeout(",
    );
    expect(timerIdx).toBeGreaterThanOrEqual(0);
    const block = appSource.slice(timerIdx, timerIdx + 400);
    expect(block).toContain("setMenuRowId(null);");
    expect(block).toContain("setMenuCopied(false);");
  });
});
