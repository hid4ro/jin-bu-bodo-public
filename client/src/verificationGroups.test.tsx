// 検証の4グループ（タブ集約T3）の回帰テスト。AI Studioレビュー・
// 中④＋低⑥の修正（subtask 1985→1990）：集計グラフ入りのグループ
// は0件のときに「0件」と出さない。グループ見出しは button の外側
// の <h2> で出す（role="heading" を button の内側に置くと見出し
// として拾われない環境がある。AI Studio再レビュー・低⑥）。
// 自動で開く遷移そのものは useEffect のため静的描画では見られず、
// 純関数 shouldAutoOpenVerificationGroup のテストで見る。
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { VerificationGroup, VerificationGroups } from "./App";

const NOW = new Date(2026, 10, 30, 6, 30); // 2026-11-30 06:30（ローカル）

describe("VerificationGroup", () => {
  test("見出しは button の外側の h2 で出る（中身の小見出しは h3）", () => {
    const html = renderToStaticMarkup(
      <VerificationGroup title="失敗記録・学び" defaultOpen>
        <p>中身</p>
      </VerificationGroup>,
    );
    expect(html).toContain("<h2");
    expect(html).not.toContain('role="heading"');
    // h2 が button より外側（h2 の開始タグが button より前）。
    expect(html.indexOf("<h2")).toBeLessThan(html.indexOf("<button"));
    expect(html).toContain("失敗記録・学び");
  });

  test("件数が無ければ「0件」は出ない", () => {
    const html = renderToStaticMarkup(
      <VerificationGroup title="失敗記録・学び" defaultOpen>
        <p>中身</p>
      </VerificationGroup>,
    );
    expect(html).not.toContain("0件");
  });

  test("件数 0 は「0件」、3 は「3件」と出る", () => {
    expect(
      renderToStaticMarkup(
        <VerificationGroup title="完了確認レビュー" count={0} defaultOpen>
          <p>中身</p>
        </VerificationGroup>,
      ),
    ).toContain("0件");
    expect(
      renderToStaticMarkup(
        <VerificationGroup title="完了確認レビュー" count={3} defaultOpen>
          <p>中身</p>
        </VerificationGroup>,
      ),
    ).toContain("3件");
  });
});

describe("VerificationGroups", () => {
  function renderGroups(): string {
    return renderToStaticMarkup(
      <VerificationGroups
        items={[]}
        now={NOW}
        onEdit={() => {}}
        completionRowLocks={{}}
        onCompletionRowLock={() => {}}
        onCompletionRefresh={() => {}}
      />,
    );
  }

  test("対象が0件でも4グループが出て、見出しは全て h2", () => {
    const html = renderGroups();
    for (const title of [
      "今の振り返り",
      "完了確認レビュー",
      "失敗記録・学び",
      "履歴・月次・その他",
    ]) {
      expect(html).toContain(title);
    }
    expect(html.match(/<h2/g)).toHaveLength(4);
    expect(html).not.toContain('role="heading"');
  });

  test("「0件」は完了確認レビューだけに出る（集計グラフ入りの2グループは出さない）", () => {
    // 対象0件だと完了確認グループはデフォルトで閉じるため、中身の
    // 空メッセージは描画されない。見出しの件数だけを見る。
    const html = renderGroups();
    expect(html.match(/0件/g)).toHaveLength(1);
  });
});
