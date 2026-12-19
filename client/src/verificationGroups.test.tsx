import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CasePage } from "./inbox/CasePage";
import { PastTab } from "./inbox/PastTab";
import { draftForFailure, emptyLearningBoard, VerifyView, type VerifyViewProps } from "./inbox/VerifyView";
import { boardHash, readBoardRoute } from "./inbox/boardNavigation";

const noop = () => {};
const lesson = {
  id: 12, text: "資料の版を照合する。", source: "手順書「照合」", used: 3, recurred: 1,
  status: "active" as const, signal: "再発あり" as const,
  cases: ["手順書"], categories: ["資料"], workTypes: [], keywords: [],
};

function renderVerification(overrides: Partial<VerifyViewProps> = {}) {
  return renderToStaticMarkup(<PastTab view="past/look" query="" onSearch={noop} onNavigate={noop}>
    <VerifyView board={emptyLearningBoard} reportRatio={null} query="" reviewCount={0} reviews={null}
      details={[]} disabled={false} portrait={() => undefined}
      adopt={async () => 12} edit={async () => {}} retire={async () => {}} {...overrides} />
  </PastTab>);
}

test("検証はこれまでの中で検索、完了確認、学びの帳、閉じた詳しい数字を出す", () => {
  const html = renderVerification();
  expect(html).toContain('class="view past" data-pseg="look"');
  expect(html).toContain('type="search"');
  expect(html).toContain('<div class="sec">完了確認<small>0</small>');
  expect(html).toContain('<div class="sec">学びの帳<small>0</small>');
  expect(html).toContain('<details class="grp"><summary>詳しい数字<small>0</small></summary>');
  expect(html).not.toMatch(/class="[^"]*\bred\b|⋯/);
});

test("確認待ちがある時だけ完了確認の数に印が付き、詳しい数字は名前の行だけを先に出す", () => {
  const html = renderVerification({
    reviewCount: 2, reviews: <div className="list" />,
    details: [{ name: "計測のダッシュボード", body: <p>重い集計</p> }, { name: "失敗原因の記録待ち", count: 3, body: <p>一覧</p> }],
    detailNote: "集計対象の説明",
  });
  expect(html).toContain('<div class="sec red">完了確認<small>2</small></div><div class="list"></div>');
  expect(html).toContain('<summary>詳しい数字<small>2</small></summary>');
  expect(html).toContain('<details><summary><b>計測のダッシュボード</b></summary></details>');
  expect(html).toContain('<details><summary><b>失敗原因の記録待ち</b><span>3件</span></summary></details>');
  // 中身は行を開くまで描かない（集計が重いため）。
  expect(html).not.toContain("重い集計");
  expect(html).toContain("<div><span>集計対象の説明</span></div>");
});

test("12列のうち今週が60%なら6個点灯し、学びが増えた週には輪が出る", () => {
  const board = { ...emptyLearningBoard, weeks: emptyLearningBoard.weeks.map((week, index) =>
    index === 11 ? { ratio: 0.6, added: true } : week) };
  const html = renderVerification({ board });
  expect(html.match(/class="wk"/g)).toHaveLength(12);
  expect(html.match(/style="--n:/g)).toHaveLength(120);
  // 点の出る順はモックと同じ（列ごとに3つずつずれる）。
  expect(html).toContain('<i class="" style="--n:0"></i>');
  expect(html).toContain('style="--n:42"');
  expect(html).not.toContain('style="--n:43"');
  expect(html.match(/class="on"/g)).toHaveLength(6);
  expect(html).toContain('<i class="lw" title="学びが増えた週">');
  expect(html).toContain("<b>60<small>%</small></b>");
});

test("学びの帳のカードは読んだ案件、回数、再発を表示し、選んだカードを開く", () => {
  const html = renderVerification({
    board: { ...emptyLearningBoard, lessons: [lesson, { ...lesson, id: 13, text: "他の学び" }] },
    query: "一致しない検索", focusedLesson: lesson.id,
  });
  expect(html).toContain('data-lopen="12" aria-expanded="true"');
  expect(html).toContain("<em>手順書</em>");
  expect(html).toContain("<b>3</b>回 読まれた");
  expect(html).toContain("<b>1</b>回 再発");
  expect(html).toContain("直す");
  expect(html).toContain("もう要らない");
  expect(html).not.toContain("他の学び");
});

test("案件の動きに学びのチップが出て、選択した学びを検証の履歴に保持できる", () => {
  const html = renderToStaticMarkup(<CasePage title="手順書" backLabel="これまで" close={noop}
    readLessons={[lesson]} openLesson={noop} renderTab={() => <div className="col flat" />} />);
  expect(html).toContain('<div class="col flat"></div><div class="reads"><span>始める前に読んだ学び</span>');
  expect(html).toContain('<button type="button">資料の版を照合する。</button>');
  const route = { view: "past/look" as const, lessonId: lesson.id };
  expect(readBoardRoute(boardHash(route), { board: route })).toEqual(route);
});

test("失敗の下書きは作業者の記録、リカバリの一文、空欄の順で使う", () => {
  expect(draftForFailure({ draft: "版を照合する。", recovery: "回復した。補足。" })).toBe("版を照合する。");
  expect(draftForFailure({ draft: " ", recovery: "回復した。補足。" })).toBe("回復した。");
  expect(draftForFailure({ draft: null, recovery: "Retry once. Then stop." })).toBe("Retry once.");
  expect(draftForFailure({ draft: null, recovery: null })).toBe("");
});
