// subtask 1837（2026-11-29 本人指示）の回帰テスト。sub 2017
// （2026-12-06、2026-11-30 本人決定 20:05、くろにゃん案 回答①）
// で置き場所が変わったため書き換えた。
//
// 受け入れ条件：
// - キュー行の … は左列から外し、畳んだ行の右上へ引っ越す。
//   左列は順位数字だけにし、グリップは数字の真下に小さく添える。
//   従来の左列3段（…→順位→グリップ、subtask 1887）はこの決定で
//   置き換える。▸ は開閉の役目があるため、… は横に並べる形にする。
// - 一覧・その他欄のカードの … も、浮く丸／タイトル行右端の形を
//   やめ、メタ行の中（右寄せ）に収まる置き方にする。
// - … はシート内外とも flat（地に馴染む形）で、浮く丸ボタン
//   （地・枠・影）は使わない。当たり判定44pxは維持する。
// - 開く先の操作シートの中身・機能は変えない。
// - ヒーローカード上の … は対象外（従来の浮く形を維持）。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcDir = import.meta.dir;
const appSource = readFileSync(join(srcDir, "App.tsx"), "utf8");
const sheetSource = readFileSync(
  join(srcDir, "inbox", "ActionSheet.tsx"),
  "utf8",
);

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

const itemCardBlock = blockOf(
  appSource,
  "export function ItemCard(",
  "function WaitingList(",
);

// キュー行の左列（順位数字＋その真下のグリップ）。… は無い。
const queueLeftColumnBlock = blockOf(
  queueRowBlock,
  "flex w-12 shrink-0 flex-col items-center pt-3.5",
  "</button>",
);

// 一覧カードのメタ行の中の …。
const listMetaOpsBlock = blockOf(
  itemCardBlock,
  "一覧の操作入口（段6-3、仕様 §9.7）",
  "</span>",
);

// ヒーロー分岐の操作入口（対象外）。
// 【W1（item 69 subtask 1884）で前提が変わった】待ち時間チップ
// （heroWaitMinutes）を廃止したため、ヒーロー側の … の抽出は
// ヒーロー分岐の操作入口コメントを起点にする。
const heroOpsBlock = blockOf(
  itemCardBlock,
  "ヒーローの操作入口（段7-A-1）",
  "</IconButton>",
);

describe("… ボタンの置き場所移し（subtask 1837、sub 2017）", () => {
  test("キュー行の左列に … は無く、順位数字とその真下のグリップだけがある", () => {
    // 左列（順位＋グリップ）からボタン（</button>）までの範囲に
    // … の IconButton は無い。
    expect(queueLeftColumnBlock).not.toContain("<IconButton");
    const rankIdx = queueLeftColumnBlock.indexOf("<InboxRankNumber");
    const gripIdx = queueLeftColumnBlock.indexOf("<GripIcon");
    expect(rankIdx).toBeGreaterThanOrEqual(0);
    expect(gripIdx).toBeGreaterThan(rankIdx);
    expect(queueLeftColumnBlock).toContain("GripIcon size={16}");
  });

  test("畳んだ行の … は右上（タイトルと上端をそろえた右端列）にある", () => {
    // 畳んだ行だけの右端列（展開時の右端列とは別ブロック）。
    const collapsedOpsBlock = blockOf(
      queueRowBlock,
      "!detailOpen && showOps",
      "</span>",
    );
    expect(collapsedOpsBlock).toContain("<IconButton");
    expect(collapsedOpsBlock).toContain("flat");
    expect(collapsedOpsBlock).toContain(
      "label={`「${item.title}」の操作を開く`}",
    );
    // 右上：タイトルと上端をそろえる（pt-3.5＝行の内側余白14px）。
    expect(collapsedOpsBlock).toContain("pt-3.5");
    expect(collapsedOpsBlock).toContain("items-start");
  });

  test("キュー行の右端列は展開時にも残る（flat で出す）", () => {
    expect(queueRowBlock).toContain("detailOpen && showOps");
    // 右端列の … は flat で出す（浮く丸には戻さない）。
    // 先頭の "{" まで含めて抽出し、畳んだ行のブロック
    // （{!detailOpen && showOps）と区別する。
    const rightColumnBlock = blockOf(
      queueRowBlock,
      "{detailOpen && showOps",
      "</span>",
    );
    expect(rightColumnBlock).toContain("flat");
    expect(rightColumnBlock).toContain("justify-center");
    expect(queueRowBlock).not.toContain("flat={inSheet}");
  });

  test("一覧カードの … はメタ行の中（右寄せ）にあり flat で出す", () => {
    expect(listMetaOpsBlock).toContain("<IconButton");
    expect(listMetaOpsBlock).toContain("flat");
    expect(itemCardBlock).toContain('className="-my-3 ml-auto shrink-0"');
    expect(listMetaOpsBlock).toContain(
      "label={`「${item.title}」の操作を開く`}",
    );
    expect(listMetaOpsBlock).toContain("expanded={opsOpen}");
  });

  test("ヒーローの … は対象外（浮く形のまま、flat を付けない）", () => {
    expect(heroOpsBlock).toContain("<IconButton");
    expect(heroOpsBlock).not.toContain("flat");
  });

  test("flat バリアントは当たり判定44px（h-11 w-11）を維持する", () => {
    expect(sheetSource).toContain(
      "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--dim)]",
    );
  });
});
