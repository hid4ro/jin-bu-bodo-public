// 確認依頼セクションの0件時非表示（2026-11-29 本人決定、
// subtask 1828）の回帰テスト。
//
// 受け入れ条件：
// - 未解決の確認依頼が0件で、表示中の行（応答直後の処理状態
//   カード等）も無いときは、ホームの確認依頼セクション
//   （見出し＋空状態ボックス）を丸ごと出さない。
// - 1件以上あるときは従来どおり出す（見出しの「残りN件」・
//   最長待ちも従来どおり）。
// - 処理状態カードが見えている間（waitingHasDisplay）は、
//   0件でもセクションを残す（済の猶予バー＝取り消し導線を
//   消さないため）。
// - 要約帯の確認依頼セルは0件でも残る（タップで第1章へ
//   スクロールするショートカットを維持。行き先はタブ集約T1で
//   確認タブから第1章へ統一された。subtask 1992 で更新）。
// - 対象はホームだけ。確認タブ側の表示は変えない。
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { InboxHome } from "./inbox/Home";

function renderHome(props: {
  waitingCount: number;
  waitingHasDisplay?: boolean;
  waitingSlot?: React.ReactNode;
}): string {
  const noop = () => {};
  return renderToStaticMarkup(
    <InboxHome
      waitingCount={props.waitingCount}
      workingCount={1}
      unreadReportCount={0}
      longestWaiting={null}
      onOpenWaiting={noop}
      onOpenReports={noop}
        onOpenReportsTab={noop}
      waitingHasDisplay={props.waitingHasDisplay ?? false}
      waitingSlot={props.waitingSlot ?? null}
      liveSlot={null}
      queueSlot={null}
      sectionsSlot={null}
      onOpenList={noop}
      onOpenValidation={noop}
      onOpenPlans={noop}
      onOpenFiles={noop}
      totalReportCount={0}
      poolHeadSlot={null}
      queueCount={0}
      todayPlansSlot={null}
      poolSlot={null}
      todayReportsSlot={null}
      overlayOpen={false}
    />,
  );
}

describe("確認依頼セクションの0件時非表示（subtask 1828）", () => {
  test("0件・表示中の行なしではセクションごと出ない", () => {
    const html = renderHome({ waitingCount: 0 });
    // セクション（見出し）自体が無い。
    expect(html).not.toContain('aria-label="確認依頼"');
    // 空状態の文言も出ない。
    expect(html).not.toContain("確認依頼はありません");
    expect(html).not.toContain("オーナーの番はゼロ");
    expect(html).not.toContain("残り0件");
  });

  test("0件でも要約帯の確認依頼セルは残る（ショートカット維持）", () => {
    const html = renderHome({ waitingCount: 0 });
    expect(html).toContain('aria-label="確認依頼 0件の章へ移動"');
  });

  test("1件以上では従来どおりセクションと残件表示が出る", () => {
    const html = renderHome({
      waitingCount: 2,
      waitingSlot: <div data-slot="waiting">先頭の確認依頼カード</div>,
    });
    // タブ集約後は第1章「いま」の中の小見出しが受け皿。
    expect(html).toContain('aria-label="いま"');
    expect(html).toContain("確認依頼");
    expect(html).toContain("残り2件");
    expect(html).toContain('data-slot="waiting"');
  });

  test("0件でも処理状態カードが見えている間はセクションを残す", () => {
    const html = renderHome({
      waitingCount: 0,
      waitingHasDisplay: true,
      waitingSlot: <div data-slot="processing">済みにしました（取り消せます）</div>,
    });
    expect(html).toContain('aria-label="いま"');
    expect(html).toContain('data-slot="processing"');
    // 空状態は出さない（カードが主役のまま）。
    expect(html).not.toContain("確認依頼はありません");
  });
});
