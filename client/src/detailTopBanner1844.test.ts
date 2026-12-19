// subtask 1844（2026-11-29 本人指摘「キューの詳細開いたときのうえの
// やつ、ダサいし意味不明」）の回帰テスト。
//
// 対象は、キューの行を展開した詳細の先頭に出ていた緑バナー。
// 正体は QueueRowView のヘッダー帯（作業中行は .working-face の
// 緑面）の中に描かれていた3点セット（確認依頼のライフサイクル
// 1行表示・QueueCleanupDisplay・「次」）で、展開時はタイトル・
// メタが詳細ヘッダーへ置き換わって消えるのにこの3つだけが帯に
// 残り、緑の箱に状態表示と次の一手が混ざって見えていた。
//
// 受け入れ条件：
// - 行側は展開時（detailOpen）にこの3つを出さない。
//   【subtask 2013 で拡張】重複整理（三者一致2・6＋本人決定
//   C案1）で、ライフサイクルと「次」は畳んだ行・ワイドペイン
//   表示でも行に出さず、詳細へ全面集約した。掃除表示だけは
//   畳んだ行に残る（展開時は従来どおり出さない）。
// - 3つは詳細の先頭（QueueDetail、通常面）へ移す。ライフサイクル
//   は詳細ヘッダー直下の1行表示、「次」はラベル付きで通常面に
//   出し、詳細の「次」は next_step を優先し next_title へ落とす。
//   【item 69 subtask 1905、D1】ライフサイクルの1行表示は廃止
//   し、解決済み応答は確認結果ブロック（WaitingResultBlock）
//   へ統合した。ブロックはジャンプの後に置く。
// - 詳細側に緑面（.working-face）を持ち込まない。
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

const queueDetailBlock = blockOf(
  appSource,
  "function QueueDetail(",
  "type QueueRowProps = {",
);
const queueRowBlock = blockOf(
  appSource,
  "function QueueRowView(",
  "const QueueRow = memo",
);

describe("詳細の頭の緑バナーの解消（subtask 1844）", () => {
  test("行側はライフサイクルと「次」を出さず、掃除表示は展開時に出さない", () => {
    // subtask 2013：ライフサイクルと「次」は開閉にかかわらず
    // 行に出ない（詳細へ集約）。掃除表示は畳んだ行にだけ残る。
    expect(queueRowBlock).not.toContain("<WaitingLifecycleDisplay");
    expect(queueRowBlock).not.toContain("<NextStepText");
    expect(queueRowBlock).toContain(
      "{!detailOpen && shownRank == null && <QueueCleanupDisplay item={item} />}",
    );
  });

  test("詳細の先頭に確認結果ブロックと掃除表示が通常面で出る", () => {
    // 【item 69 subtask 1905、D1】旧ライフサイクル1行表示は廃止
    // し、解決済み応答は確認結果ブロックへ統合した。掃除表示は
    // 従来どおり詳細の先頭に出る。
    expect(queueDetailBlock).toContain(
      "<WaitingResultBlock item={item} now={now} />",
    );
    expect(queueDetailBlock).toContain("<QueueCleanupDisplay item={item} />");
    expect(queueDetailBlock).not.toContain(
      "<WaitingLifecycleDisplay item={item} now={now} />",
    );
  });

  test("詳細の「次」は next_step 優先でラベル付きに出る", () => {
    expect(queueDetailBlock).toContain(
      "const detailNextText = item.next_step ?? item.next_title ?? null;",
    );
    expect(queueDetailBlock).toContain("text={detailNextText}");
  });

  test("3点セットは詳細ヘッダーの後・確認依頼ジャンプの前に置く", () => {
    // 【item 69 subtask 1905、D1】構成順はヘッダー → 掃除表示 →
    // 「次」→ ジャンプ → 確認結果ブロック。旧ライフサイクル1行
    // 表示は確認結果ブロックへ統合され、ジャンプの後に置く。
    const headerIdx = queueDetailBlock.indexOf("<ItemDetailHeader");
    const cleanupIdx = queueDetailBlock.indexOf("<QueueCleanupDisplay");
    const nextIdx = queueDetailBlock.indexOf("text={detailNextText}");
    const jumpIdx = queueDetailBlock.indexOf("<ItemDetailJump");
    const resultIdx = queueDetailBlock.indexOf("<WaitingResultBlock");
    expect(headerIdx).toBeGreaterThanOrEqual(0);
    expect(cleanupIdx).toBeGreaterThan(headerIdx);
    expect(nextIdx).toBeGreaterThan(cleanupIdx);
    expect(jumpIdx).toBeGreaterThan(nextIdx);
    expect(resultIdx).toBeGreaterThan(jumpIdx);
  });

  test("詳細側に緑面（working-face）を持ち込まない", () => {
    // クラス指定としての working-face が無いこと（コメント文中の
    // 言及は除くため、引用符で閉じる形で検出する）。
    expect(queueDetailBlock).not.toContain('working-face"');
    expect(queueDetailBlock).not.toContain("working-face`");
  });
});
