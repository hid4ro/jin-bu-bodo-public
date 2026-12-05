// subtask 1838（2026-11-29）の回帰テスト。ライブ表示
// （「いま動いている人」）を、本人の確定形＝くろにゃんの比較
// モック（shinchoku_board_mock.html）のタイル維持版に寄せる
// 仕上げ。
//
// 実測で比べた差分のうち、寄せたもの（このテストで固定する）：
// - 緑のグラデーション：160deg／#17705A→#0D4A39 70%→#0A3D30
//   （ライト・ダーク共通。モックはテーマで値を変えない）
// - 面の角丸 28px、面の影 0 18px 36px -18px rgba(10,80,55,.55)
// - 肖像 48px、作業名 15px、進捗数字 28px／800、％は 13px
// - タイルの余白は横14px・縦18px（モックのセル余白）
// - バーの地 rgba(0,0,0,0.28)、フィルの両端 #93B34A／#D5EA83
//
// 意図的に寄せなかったもの（本人の確定形と先行 subtask の
// 決定を優先したため。このテストでも維持を固定する）：
// - タイルごとの枠と地：モック実物はヘアライン区切りだけだが、
//   本人の確定形は「タイルごとの枠と地を残す・十字線だけに
//   しない」ため、現行のタイル地（白0.07）＋内側リング＋
//   角丸18px を維持する
// - 面の余白とグリッドの gap：タイルが独立した面を持つ現行形
//   の前提として維持する（モックの 0 は面ピタ付けセルの前提）
// - パルスの方式とバーの光の方式：subtask 1835 の再描画対策
//   （box-shadow パルス／transform の光）を維持する
// - 作業中判定・人数集計のロジックには触らない
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcDir = import.meta.dir;
const appSource = readFileSync(join(srcDir, "App.tsx"), "utf8");
const themeSource = readFileSync(join(srcDir, "theme.css"), "utf8");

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

const renderCardBlock = blockOf(
  appSource,
  "const renderCard = (entry: WorkingAssignment)",
  "// 名簿の1人分を2列タイルで出す",
);

const MOCK_GRAD =
  "--live-grad: linear-gradient(160deg, #17705a 0%, #0d4a39 70%, #0a3d30 100%)";

describe("ライブのタイル仕上げ（subtask 1838・比較モックのタイル維持版）", () => {
  test("--live-grad はライト・ダークとも比較モックの値", () => {
    // :root（ライト）とダーク上書きの2か所とも同じ値。
    expect(themeSource.split(MOCK_GRAD).length - 1).toBe(2);
    // 旧モック値には戻さない。
    expect(themeSource).not.toContain("linear-gradient(155deg, #17715a");
    expect(themeSource).not.toContain("linear-gradient(155deg, #1e7a58");
  });

  test("ライブ面の角丸は 28px、影は比較モックの値", () => {
    expect(appSource).toContain("vis-live-surface mt-2 rounded-[28px]");
    const rule = cssRuleOf(themeSource, ".vis-live-surface");
    expect(rule).toContain("0 18px 36px -18px rgba(10, 80, 55, 0.55)");
    expect(rule).toContain("inset 0 1px 0 rgba(255, 255, 255, 0.14)");
  });

  test("タイルの数値：肖像48px・作業名15px・進捗28px/800・％13px・余白14/18px", () => {
    expect(renderCardBlock).toContain("size={48}");
    expect(renderCardBlock).toContain("text-[15px] font-bold");
    expect(renderCardBlock).toContain("text-[28px] font-extrabold");
    expect(renderCardBlock).toContain("text-[13px] font-bold");
    expect(renderCardBlock).toContain("px-[14px] py-[18px]");
  });

  test("バーの地は 0.28、フィルの両端は比較モックの色", () => {
    const track = cssRuleOf(themeSource, ".vis-live-track");
    expect(track).toContain("background: rgba(0, 0, 0, 0.28)");
    const fill = cssRuleOf(themeSource, ".vis-live-fill");
    expect(fill).toContain("linear-gradient(90deg, #93b34a, #d5ea83)");
    // 光の方式は transform（subtask 1835）のまま。
    expect(fill).toContain("transition: width 500ms");
  });

  test("タイルごとの枠と地は残す（ヘアラインだけの区切りにしない）", () => {
    const rule = cssRuleOf(themeSource, ".vis-live-card");
    expect(rule).toContain("background: rgba(255, 255, 255, 0.07)");
    expect(rule).toContain("inset 0 0 0 1px rgba(255, 255, 255, 0.13)");
    expect(renderCardBlock).toContain("vis-live-card relative rounded-[18px]");
  });

  test("面の余白とグリッドの gap は現行形の前提として維持する", () => {
    expect(appSource).toContain(
      "vis-live-surface mt-2 rounded-[28px] p-2.5 sm:p-3",
    );
    expect(appSource).toContain("grid grid-cols-2 gap-2");
  });

  test("作業中判定・集計のロジックには触らない", () => {
    expect(appSource).toContain("existing.liveSubs.push(s)");
    // subtask 2328：タイルの進捗は共通の subtaskProgress で読む
    // （記録が無い場合はそのサブタスク自身の目安）。集計の単位
    // （liveSubs）自体は変えていない。代表サブタスクは最も遅く
    // 開始したもの（latestStartedLiveSub、項目5）。
    expect(renderCardBlock).toContain(
      "subtaskProgress(leadSub, now)",
    );
    expect(renderCardBlock).toContain(
      "latestStartedLiveSub(entry.liveSubs)",
    );
    expect(renderCardBlock).toContain("pulse={!needsCheck}");
  });
});
