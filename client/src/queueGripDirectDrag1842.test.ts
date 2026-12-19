import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcDir = import.meta.dir;
const appSource = readFileSync(join(srcDir, "App.tsx"), "utf8");

function blockOf(source: string, startMarker: string, endMarker: string) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

const queueRowBlock = blockOf(
  appSource,
  "function QueueRowView(",
  "const QueueRow = memo",
);
const nowNextBlock = blockOf(
  appSource,
  "function NowNext(",
  "function ReservePoolSheet(",
);

// キュー行の左列（順位数字＋その真下の小さなグリップ）。
const queueLeftColumnBlock = blockOf(
  queueRowBlock,
  "flex w-12 shrink-0 flex-col items-center pt-3.5",
  "</button>",
);

describe("グリリン（行の6点グリップ）の直接ドラッグ（subtask 1842、sub 2017）", () => {
  test("順位だけを表示し、並べ替えは固定されていない行で可能", () => {
    expect(queueLeftColumnBlock).not.toContain("の操作を開く");
    expect(queueLeftColumnBlock).toContain("<InboxRankNumber");
    expect(queueLeftColumnBlock).toContain("draggable && !item.rank_locked");
    expect(queueLeftColumnBlock).not.toContain("<GripIcon");
  });

  test("左列にポインタ操作のハンドラが一式付いている", () => {
    // ハンドラは左列の div へ条件付きで広げる形（スプレッド）で
    // 付ける。グリップの表示だけの div には付けない。
    expect(queueRowBlock).toContain("onPointerDown: (e) =>");
    expect(queueRowBlock).toContain("onHandlePointerDown?.(e, item.id)");
    expect(queueRowBlock).toContain("onPointerMove: onHandlePointerMove");
    expect(queueRowBlock).toContain("onPointerUp: onHandlePointerUp");
    expect(queueRowBlock).toContain("onPointerCancel: onHandlePointerCancel");
    expect(queueRowBlock).toContain(
      "onLostPointerCapture: onHandlePointerCancel",
    );
    expect(queueRowBlock).toContain("を掴んで並べ替え");
  });

  test("ドラッグ開始は左列だけに限定する（行の他の部分に付けない）", () => {
    // QueueRowView の中で onPointerDown が付くのは左列の
    // 1か所だけ。行全体やタイトル側には付けない。
    const count = queueRowBlock.split("onPointerDown").length - 1;
    expect(count).toBe(1);
  });

  test("当たり判定は左列全体（幅48・行の高さ）で、スクロールと競合しない指定を持つ", () => {
    expect(queueRowBlock).toContain("flex w-12 shrink-0");
    expect(queueRowBlock).toContain("bplus-drag-handle");
    expect(nowNextBlock).toContain('window.matchMedia("(min-width: 1100px)")');
    const css = readFileSync(new URL("./inbox/board-progress.css", import.meta.url), "utf8");
    expect(css).toContain(".bplus-drag-handle { cursor: grab; touch-action: none; }");
    expect(queueRowBlock).toContain("select-none");
  });

  test("並べ替えモードと見出しの切替トグルは廃止した", () => {
    // 対象はキュー（NowNext）の行だけ。サブタスク行には subtask
    // 2042（Claudeレイアウト処方）で並べ替えモードが別途
    // 入ったため、全体ソースへの断言ではなく NowNext の範囲で見る。
    expect(nowNextBlock).not.toContain("reorderMode");
    expect(nowNextBlock).not.toContain("handleVisible");
    expect(nowNextBlock).not.toContain("aria-pressed");
    expect(nowNextBlock).not.toContain("並べ替えモード中：");
    // 見出しは「キュー」の文字から始まる（左にトグルを置かない）。
    const headingIdx = nowNextBlock.indexOf("キュー <small>");
    expect(headingIdx).toBeGreaterThanOrEqual(0);
  });

  test("順位の保存は既存の reorderItems を使い回す", () => {
    expect(nowNextBlock).toContain("api.reorderItems({");
    expect(nowNextBlock).toContain("onHandlePointerDown = useCallback");
  });

  test("行の操作メニューからキューの見方が開ける", () => {
    expect(queueRowBlock).toContain('label="キューの見方"');
    expect(queueRowBlock).toContain(
      "ドラッグでの並べ替えは、行の左端（順位の列）を掴んでそのまま動かせます。",
    );
    expect(nowNextBlock).not.toContain("「並べ替えモード」を切り替える");
  });
});
