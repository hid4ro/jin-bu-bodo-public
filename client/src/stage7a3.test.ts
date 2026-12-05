// 段7-A-3（見た目ラウンド第2段、仕様 §10.5、subtask 1807）の
// 回帰テスト。
//
// 受け入れ条件：
// - 作業中だけを1枚の緑グラデーション面（.vis-live-surface）に
//   畳み、その内側に現行の2列タイルを維持する。タイル
//   （.vis-live-card）は面を持たず、面の内側のセルになる。
// - 数値仕様：肖像44px、名前11px、作業名13.5pxを2行まで、
//   進捗数字24px、進捗バー6px（h-1.5＋.vis-live-track/fill）。
//   ※ グラデーションと数値の一部は subtask 1838 で比較モックの
//   タイル維持版の値へ更新した（肖像48px・作業名15px・進捗数字
//   28px。詳細は liveTileFinish1838.test.ts）。
// - 進捗％は代表サブタスクの subtaskProgress、「確認が必要」
//   は subtaskNeedsCheck を全 liveSubs に当てた判定（キューの
//   折りたたみ行と同じ物差し）。確認が必要な割り当てはパルスを
//   止めて区別する。パルスの周期は約2.4秒。
// - 作業中ゼロなら緑面は消して1行表示にする。
// - 待機中の名簿・役割表示は緑面の外に残る（作業中グリッドを
//   包む面の中に名簿の描画は入らない）。作業中判定・人数集計の
//   ロジック（workingAssignments の構築規則）には触らない。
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
const workingSectionBlock = blockOf(
  appSource,
  "workingEntries.length > 0 ? (",
  "{/* 待機中（subtask 1775",
);

describe("ライブの緑面化（段7-A-3・§10.5）", () => {
  test(".vis-live-surface が緑グラデーション面の定義を持つ", () => {
    const rule = cssRuleOf(themeSource, ".vis-live-surface");
    expect(rule).toContain("background: var(--live-grad)");
    expect(rule).toContain("--text: #ffffff");
    expect(rule).toContain("color: #ffffff");
  });

  test("--live-grad（ライト）が比較モックの 160deg／#17705A→#0D4A39→#0A3D30（subtask 1838）", () => {
    expect(themeSource).toContain(
      "--live-grad: linear-gradient(160deg, #17705a 0%, #0d4a39 70%, #0a3d30 100%)",
    );
  });

  test("作業中グリッドは .vis-live-surface の内側に置かれる", () => {
    expect(workingSectionBlock).toContain("vis-live-surface");
    expect(workingSectionBlock).toContain(
      "workingEntries.map((entry) => renderCard(entry))",
    );
    // 面の中に名簿（待機中）の描画は入らない。
    expect(workingSectionBlock).not.toContain("renderRosterRow");
    expect(workingSectionBlock).not.toContain("renderGroupRow");
  });

  test("タイル（.vis-live-card）は面を持たず内側のセルになる", () => {
    const rule = cssRuleOf(themeSource, ".vis-live-card");
    expect(rule).not.toContain("var(--live-grad)");
    expect(rule).toContain("rgba(255, 255, 255, 0.07)");
    expect(rule).toContain("inset 0 0 0 1px rgba(255, 255, 255, 0.13)");
  });

  test("数値仕様：名前11px・作業名15px・進捗数字28px（subtask 1838 で比較モック値へ）", () => {
    expect(renderCardBlock).toContain("text-[11px] font-semibold");
    expect(renderCardBlock).toContain("text-[15px] font-bold");
    expect(renderCardBlock).toContain("line-clamp-2");
    expect(renderCardBlock).toContain("text-[28px] font-extrabold");
    // 肖像は比較モックの 48px。
    expect(renderCardBlock).toContain("size={48}");
  });

  test("進捗バーは6px（h-1.5）で .vis-live-track/.vis-live-fill を使う", () => {
    expect(renderCardBlock).toContain("vis-live-track");
    expect(renderCardBlock).toContain("vis-live-fill");
    expect(renderCardBlock).toContain("h-1.5");
    const fill = cssRuleOf(themeSource, ".vis-live-fill");
    // 両端の色は subtask 1838 で比較モックのフィルに合わせた。
    expect(fill).toContain("linear-gradient(90deg, #93b34a, #d5ea83)");
  });

  // subtask 2114（項目5）：代表サブタスクは手動順の先頭では
  // なく最も遅く開始したもの（latestStartedLiveSub）。
  // subtask 2328：進捗％は共通の subtaskProgress で決める
  // （記録が無い場合はそのサブタスク自身の目安を出す）。
  test("進捗％は最新に着手した代表サブタスクの subtaskProgress で決める", () => {
    expect(renderCardBlock).toContain(
      "latestStartedLiveSub(entry.liveSubs)",
    );
    expect(renderCardBlock).toContain(
      "subtaskProgress(leadSub, now)",
    );
  });

  test("確認が必要は subtaskNeedsCheck を全 liveSubs に当て、パルスを止める", () => {
    expect(renderCardBlock).toContain(
      "entry.liveSubs.some((s) =>",
    );
    expect(renderCardBlock).toContain(
      "subtaskNeedsCheck({ ...s, done: false }, now)",
    );
    expect(renderCardBlock).toContain("pulse={!needsCheck}");
    expect(renderCardBlock).toContain("⚠ 確認が必要");
  });

  test("パルスリングの周期は約2.4秒", () => {
    const rule = cssRuleOf(themeSource, ".vis-avatar-ring");
    expect(rule).toContain("vis-ring-pulse 2.4s");
  });

  test("作業中ゼロなら緑面を出さず1行表示にする", () => {
    expect(workingSectionBlock).toContain("いま作業中の人はいません");
    // ゼロ側の分岐（) : ( 以降）に緑面クラスは無い。
    const zeroSide = workingSectionBlock.slice(
      workingSectionBlock.indexOf("いま作業中の人はいません") - 200,
    );
    expect(zeroSide).not.toContain("vis-live-surface");
  });

  test("割り当ては liveSubs を集める（集計単位は変えない）", () => {
    expect(appSource).toContain("liveSubs: LiveSub[]");
    expect(appSource).toContain("existing.liveSubs.push(s)");
    expect(appSource).toContain("liveSubs: [s]");
  });
});
