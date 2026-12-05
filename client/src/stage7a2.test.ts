// 段7-A-2（見た目ラウンド第2段、仕様 §10.4、subtask 1810）の
// 回帰テスト。sub 2017（2026-12-06、2026-11-30 くろにゃん案
// 回答①）でキューの見た目が変わったため書き換えた。
//
// 受け入れ条件：
// - キューは大きな1枚シートではなく、行ごとに面を持つ並びになる
//   （.vis-queue-sheet は行間 8px・背景 #11100F の入れ物で、面は
//   行ごとに持つ。通常行 #1F1C1A、1位だけ #2A2623、作業中行は
//   深いオリーブ #222A1C）。行同士のヘアライン（border-top）は
//   廃止し、面と隙間で分ける。キューの行は面クラス
//   （.vis-row-surface）を付けない（inSheet）。
// - 作業中の特大カード（段4の .working-lead／深緑面）は廃止し、
//   作業中の案件もシート内の1行として扱う。作業中であることは
//   行内のバッジ・作業中サブタスク名・進捗バーと％で伝える。
// - キュー行の右端の … は、シート内では浮いた丸ボタンではなく
//   flat（地に馴染む形）になる（subtask 1819 の合流分）。当たり
//   判定44px（h-11 w-11）は維持する。sub 2017 で … は畳んだ行の
//   右上へ引っ越した（詳細は moreButtonRelocate1837.test.ts）。
// - ドラッグ並べ替えは当初、常時有効にせず「並べ替えモード」の
//   中だけハンドルを出す形だった（入口は見出しの …＋操作シート
//   → subtask 1820 で「キュー」の左の点々トグルへ置換）。その後
//   subtask 1842（2026-11-29 本人指示）でモード自体を廃止し、
//   行の左列の順位数字の真下にあるグリップ（グリリン）を直接掴む
//   モードレスなドラッグへ置き換えた（sub 2017 で左列は順位＋
//   グリップだけになった）。詳細は
//   queueGripDirectDrag1842.test.ts で固定する。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcDir = import.meta.dir;
const appSource = readFileSync(join(srcDir, "App.tsx"), "utf8");
const themeSource = readFileSync(join(srcDir, "theme.css"), "utf8");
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

/** CSS のクラスルール1つ分（セレクタから閉じ括弧まで）を切り出す。 */
function cssRuleOf(source: string, selector: string) {
  const start = source.indexOf(`${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = source.indexOf("}", start);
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

describe("キューの行ごとの面（段7-A-2・§10.4、sub 2017）", () => {
  test(".vis-queue-sheet は行間8px・背景 #11100F の入れ物になる", () => {
    const rule = cssRuleOf(themeSource, ".vis-queue-sheet");
    // 大きな1枚シートの面（背景・階調・角丸・影）は廃止し、行ごと
    // の面へ分ける。シート自体は flex column・行間 8px・背景
    // #11100F の入れ物だけになる。
    expect(rule).toContain("display: flex");
    expect(rule).toContain("flex-direction: column");
    expect(rule).toContain("gap: 8px");
    expect(rule).toContain("background: #11100F");
    expect(rule).toContain("padding: 0");
    expect(rule).not.toContain("var(--surface)");
    expect(rule).not.toContain("var(--card-grad)");
    expect(rule).not.toContain("border-radius");
    expect(rule).not.toContain("box-shadow");
  });

  test("行同士は面と隙間で分ける（ヘアラインは廃止）", () => {
    // 行の面はシート内ルールが持つ。通常行 #1F1C1A、1位だけ一段
    // 明るい #2A2623、作業中行は深いオリーブ #222A1C。
    const rowRule = cssRuleOf(
      themeSource,
      ".vis-queue-sheet > li.vis-queue-row",
    );
    expect(rowRule).toContain("background: #1F1C1A");
    expect(rowRule).toContain("border-radius: var(--radius-md)");
    expect(rowRule).toContain("box-shadow: none");
    const topRule = cssRuleOf(
      themeSource,
      ".vis-queue-sheet > li.vis-queue-row.queue-row-top",
    );
    expect(topRule).toContain("background: #2A2623");
    const workingRule = cssRuleOf(
      themeSource,
      ".vis-queue-sheet > li.vis-queue-row.working-row",
    );
    expect(workingRule).toContain("background: #222A1C");
    expect(workingRule).toContain("box-shadow: none");
    // ヘアラインの区切り線は廃止した。
    expect(themeSource).not.toContain(
      ".vis-queue-sheet > li.vis-queue-row + li.vis-queue-row",
    );
  });

  test("シート内の作業中行は影を落とさない（面はフラットな #222A1C）", () => {
    const rule = cssRuleOf(
      themeSource,
      ".vis-queue-sheet > li.vis-queue-row.working-row",
    );
    expect(rule).toContain("box-shadow: none");
    expect(rule).toContain("background: #222A1C");
  });

  test("キューの ul は .vis-queue-sheet を使う（カードの間隔は付けない）", () => {
    // 段7-C-1 で FLIP 用の ref を同じ ul へ合流させたため、ref は
    // コールバック形式になった。クラス指定の意図は従来どおり。
    expect(nowNextBlock).toContain("queueFlipRef.current = el");
    expect(nowNextBlock).toContain('className="vis-queue-sheet"');
  });

  test("キューの行は inSheet を受け、面クラスを付けない", () => {
    expect(nowNextBlock).toContain("inSheet");
    expect(queueRowBlock).toContain('inSheet ? "" : "vis-row-surface"');
  });
});

describe("作業中の特大カードの廃止（段7-A-2・§10.4、本人の決定1）", () => {
  test(".working-lead の面は theme から消えている", () => {
    expect(themeSource).not.toContain(".working-lead");
    expect(themeSource).not.toContain("working-flash-tint-light");
  });

  test("App 側に workingLead の分岐が残っていない", () => {
    expect(appSource).not.toContain("workingLead");
    expect(appSource).not.toContain('size="lead"');
  });

  test("作業中は全行でタイトル横のバッジで伝える", () => {
    expect(queueRowBlock).toContain("{working && (");
    expect(queueRowBlock).toContain("<InboxWorkingBadge");
  });

  test("作業中表示は色＋担当アイコンだけ（subtask 1827 で置き換え）", () => {
    // 段7-A-2／subtask 1824 の時点では「作業中サブタスク名＋進捗
    // バーは行内に残る」が受け入れ条件だったが、2026-11-29 に
    // 本人が実機を見て「二重すぎ。色だけでいい」と指示したため、
    // subtask 1827 でキュー行の作業中表示は色（染み＋バッジ）と
    // 担当アイコンだけに絞った。名前・作業文・進捗は「いま動いて
    // いる人」側に一本化する。詳細は
    // queueWorkingColorOnly1827.test.ts で固定する。
    expect(queueRowBlock).toContain("<QueueRowWorkingFaces");
    expect(queueRowBlock).not.toContain("<QueueRowWorkingSub");
    expect(appSource).not.toContain("function QueueRowWorkingSub(");
  });

  test("順位数字はキュー行だけ size=\"queueRow\"（40px）に統一する", () => {
    // sub 2017：キュー行の順位数字は 52px から40px へ下げ、幅48
    // の左列に合わせる。カード側は size="queue"（52px）のまま。
    expect(queueRowBlock).toContain('size="queueRow"');
    expect(queueRowBlock).not.toContain('size="queue"');
  });
});

describe("⋯ ボタンの flat 化（段7-A-2、subtask 1819 の合流分）", () => {
  test("IconButton に flat バリアントがある（地・枠・影なし、44px 維持）", () => {
    expect(sheetSource).toContain("flat?: boolean");
    const flatClass =
      "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--dim)]";
    expect(sheetSource).toContain(flatClass);
  });

  test("行の ⋯ は flat で出す（subtask 1837 でシート内外とも flat に統一し、順位数字の下へ移設）", () => {
    // 段7-A-2 当初は flat={inSheet}（シート内だけ flat、キュー外は
    // 浮く形）だったが、subtask 1837（2026-11-29 本人指示）で
    // 置き場所を順位数字の下へ移し、浮く丸はシート外でも廃止した。
    expect(queueRowBlock).not.toContain("flat={inSheet}");
    expect(queueRowBlock).toContain("flat");
  });

  test("キューの見出しに ⋯ はもう無い（subtask 1820 で点々トグルへ置換）", () => {
    expect(nowNextBlock).not.toContain('label="キューの操作を開く"');
    expect(nowNextBlock).not.toContain('ariaLabel="キューの操作"');
  });
});

describe("グリリンの直接ドラッグ（subtask 1842、並べ替えモードの廃止）", () => {
  // 段7-A-2／subtask 1820 の「並べ替えモード」（見出しの点々
  // トグルで入り、モード中だけハンドルを出す方式）は、本人の
  // 指示で廃止した。ここでは廃止した側の不在を固定する。
  // グリップ（グリリン）側の新しい形は
  // queueGripDirectDrag1842.test.ts で固定する。
  test("NowNext に reorderMode の状態はもう無い", () => {
    expect(nowNextBlock).not.toContain("reorderMode");
    expect(nowNextBlock).not.toContain("setReorderMode");
  });

  test("見出しの切替トグルとモード中の案内バーは廃止した", () => {
    expect(nowNextBlock).not.toContain("aria-pressed={reorderMode}");
    expect(nowNextBlock).not.toContain("並べ替えモード中：");
    expect(nowNextBlock).not.toContain("並べ替えモードに入る");
  });

  test("ハンドルの出し分け（handleVisible）は廃止した", () => {
    expect(nowNextBlock).not.toContain("handleVisible");
    expect(queueRowBlock).not.toContain("handleVisible");
  });

  test("左端の独立ハンドル列と固定行の空スロットは廃止した", () => {
    // ハンドルは左列の順位数字の真下のグリップへ一本化したため、
    // 行の左端に別立てしていた w-9 のハンドル列と、固定行の
    // 整列用だった空スロットはもう無い。グリップ自体は16pxの
    // 小さな表示にする（sub 2017）。
    expect(queueRowBlock).not.toContain(
      '<span aria-hidden="true" className="w-9 shrink-0" />',
    );
    expect(queueRowBlock).toContain("draggable && !item.rank_locked");
    expect(queueRowBlock).toContain("<GripIcon size={16} />");
  });
});
