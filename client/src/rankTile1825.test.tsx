// subtask 1825（最終検品 sub 1811 の残差2・3）の回帰テスト。
//
// 受け入れ条件：
// 1. 順位数字の色：キュー行・一覧カード・操作シートの順位数字は、
//    状態によらず本文色（var(--ink)）に統一される（tone="ink"）。
//    状態の区別はチップ（InboxStatusLabel）と面が担う。詳細
//    ヘッダー（subtask 1821 で作り直し中）は tone を渡さず、従来の
//    状態色のまま（この subtask の範囲外）。
//    sub 2017（2026-12-06、2026-11-30 くろにゃん案 回答①）の例外：
//    作業中のキュー行だけ順位数字も薄い緑（tone="working"、
//    #9DB86A）にする。作業中行の地は深いオリーブ #222A1C で、その
//    範囲では --ink が白になるため tone="ink" では白になってしまう。
//    キュー行の順位数字は size="queueRow"（40px）に変わった
//    （カード側は size="queue"＝52px のまま）。
// 2. ライブ面タイル：名前は省略（truncate）ではなく2行まで
//    折り返して全文が読める。鉛筆ボタン用の右端予約（pr-10）は
//    外れている。タイルのタップは subtask 2044 で全文表示の展開
//    に割り当て直され、1825 の鉛筆仕様（タップで開いたタイル
//    だけに鉛筆を出す）は 2044 が上書きする。タイル側の編集UI
//    は廃止され、編集導線は名簿側の renderMeta「編集」に残る。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { InboxRankNumber } from "./inbox/QueueRow";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");
const queueRowSource = readFileSync(
  join(import.meta.dir, "inbox/QueueRow.tsx"),
  "utf8",
);

function blockOf(source: string, startMarker: string, endMarker: string) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

const peopleStripBlock = blockOf(
  appSource,
  "function PeopleStrip(",
  "function usePrefersReducedMotion(",
);
const renderCardBlock = blockOf(
  appSource,
  "const renderCard = ",
  "// 名簿の1人分を2列タイルで出す",
);
const detailHeaderBlock = blockOf(
  appSource,
  "function ItemDetailHeader(",
  "function QueueRowView(",
);

describe("順位数字の色の統一（残差2）", () => {
  test("tone=ink では対応待ちでも本文色になる", () => {
    const html = renderToStaticMarkup(
      <InboxRankNumber rank={1} status="対応待ち" tone="ink" />,
    );
    expect(html).toContain("color:var(--ink)");
    expect(html).not.toContain("color:var(--waiting)");
  });

  test("tone=ink では結果待ちでも本文色になる", () => {
    const html = renderToStaticMarkup(
      <InboxRankNumber rank={4} status="結果待ち" tone="ink" />,
    );
    expect(html).toContain("color:var(--ink)");
    expect(html).not.toContain("color:var(--result)");
  });

  test("tone 未指定（詳細ヘッダー側）は従来の状態色を維持する", () => {
    const html = renderToStaticMarkup(
      <InboxRankNumber rank={1} status="対応待ち" size="detail" />,
    );
    expect(html).toContain("color:var(--waiting)");
  });

  test("キュー系の呼び出し3箇所が tone=ink を渡す（キュー行は条件付き）", () => {
    // sub 2017：キュー行の呼び出しは tone={working ? "working" : "ink"}
    // になったため、字面の tone="ink" は一覧カード・操作シート側の
    // 3箇所だけになる。
    const occurrences = appSource.split('tone="ink"').length - 1;
    expect(occurrences).toBe(3);
  });

  test("tone=working では薄い緑（#9DB86A）になる", () => {
    const html = renderToStaticMarkup(
      <InboxRankNumber rank={1} status="対応待ち" tone="working" />,
    );
    expect(html).toContain("color:#9DB86A");
  });

  test("キュー行の順位数字は size=queueRow（40px・幅48）で、作業中は tone=working を渡す", () => {
    expect(appSource).toContain('size="queueRow"');
    expect(appSource).toContain('tone={working ? "working" : "ink"}');
    const html = renderToStaticMarkup(
      <InboxRankNumber rank={1} status="対応待ち" size="queueRow" />,
    );
    expect(html).toContain("font-size:40px");
    expect(html).toContain("width:48px");
  });

  test("詳細ヘッダーの呼び出しには tone を渡さない（範囲外）", () => {
    expect(detailHeaderBlock).toContain("<InboxRankNumber");
    expect(detailHeaderBlock).not.toContain('tone="ink"');
  });

  test("QueueRow の実装に tone の分岐がある", () => {
    // sub 2017 で tone="working"（#9DB86A）の分岐が増え、三項が
    // 複数行になった。分岐の存在は3つの断片で見る。
    expect(queueRowSource).toContain('tone === "ink"');
    expect(queueRowSource).toContain('? "var(--ink)"');
    expect(queueRowSource).toContain('tone === "working"');
    expect(queueRowSource).toContain('? "#9DB86A"');
  });
});

describe("ライブ面タイルの名前と鉛筆（残差3）", () => {
  test("名前は truncate ではなく2行折り返しで出す", () => {
    expect(renderCardBlock).toContain(
      "line-clamp-2 break-words text-[11px] font-semibold",
    );
    expect(renderCardBlock).not.toContain("truncate");
  });

  test("鉛筆用の右端予約（pr-10）は外れている", () => {
    expect(renderCardBlock).not.toContain("pr-10");
  });

  test("タイルのタップは全文表示の展開に割り当て直す（subtask 2044 が 1825 の鉛筆仕様を上書き）", () => {
    // 1825 の鉛筆仕様（タップで開いたタイルだけに鉛筆を出す）は
    // 2044 で上書きされ、タイル側の編集UIは廃止された。タップで
    // 開いたタイルは横に広げて活動文の全文を表示する。
    expect(peopleStripBlock).toContain("revealedCardKey");
    expect(renderCardBlock).toContain("setRevealedCardKey");
    expect(renderCardBlock).toContain("col-span-2");
    // タイル側に編集UIが無いこと。
    expect(renderCardBlock).not.toContain("の活動を編集");
    expect(renderCardBlock).not.toContain("setEditing(target)");
    expect(renderCardBlock).not.toContain("renderEditForm");
  });

  test("編集機能は名簿側に残る（renderMeta「編集」）", () => {
    // タイル側の編集UIは廃止したが、編集導線は名簿側の
    // renderMeta「編集」に残してある（subtask 2044）。
    // sub 2307 で同期済み：renderRosterRow の第3引数は稼働版と
    // 同じ metaEntry（sub 2177 の resolveTileUpdateAt 解決）。
    expect(appSource).toContain("renderMeta(target, shown, metaEntry");
    expect(appSource).toContain("編集");
  });
});
