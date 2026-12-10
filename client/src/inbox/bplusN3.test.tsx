import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CasePage } from "./CasePage";
import { PastTab, matchesPastQuery } from "./PastTab";
import { boardTimeline, TodayTab } from "./TodayTab";

const now = new Date("2026-12-10T07:00:00Z");
const sample = {
  category: "制作", status: null, deadline: null, est_start_at: null, est_end_at: null,
  end_at: null, people: null, subtasks: [],
};

test("今日の線は東京時刻順で案件を重複させず、いまには予定を最大3件渡す", () => {
  const timeline = boardTimeline([
    { ...sample, id: 1, title: "公開準備", deadline: "2026-12-10T18:00:00+09:00", est_start_at: "2026-12-10T17:00:00+09:00" },
    { ...sample, id: 2, title: "確認", deadline: "2026-12-10T14:00:00+09:00" },
    { ...sample, id: 3, title: "校正", status: "完了", end_at: "2026-12-10T03:00:00Z" },
    { ...sample, id: 4, title: "編集", est_start_at: "2026-12-10T15:00:00+09:00" },
    { ...sample, id: 5, title: "予備", est_start_at: "2026-12-10T20:00:00+09:00" },
    { ...sample, id: 6, title: "翌日", est_start_at: "2026-12-11" },
  ], now);

  expect(timeline.rows.map((row) => [row.id, row.at.slice(11), row.kind])).toEqual([
    [3, "12:00", "done"], [2, "14:00", "later"], [4, "16:00", "current"],
    [1, "18:00", "later"], [5, "20:00", "later"], [6, "00:00", "later"],
  ]);
  expect(timeline.next.map((row) => row.id)).toEqual([4, 1, 5]);
  const html = renderToStaticMarkup(<TodayTab timeline={timeline} today="2026-12-10" nowHour={16}
    hands={1} hours={new Set([12])} reports={0} openItem={() => {}} openNow={() => {}} openReports={() => {}} />);
  expect(html.match(/<ul class="tl">/g)).toHaveLength(1);
  expect(html.match(/--n:/g)).toHaveLength(24);
  // モックと同じ印：今の行は li.now と「いま」、今の時刻の点は i.cur（どちらも1つだけ）。
  expect(html.match(/<li class="now">/g)).toHaveLength(1);
  expect(html).toMatch(/<li class="now"><button type="button"><time dateTime="2026-12-10T16:00">16:00<\/time><em>いま<\/em><b>編集<\/b>/);
  expect(html).toContain('<li class="over">');
  expect(html).toContain('<b>確認・超過</b>');
  expect(html.match(/class="cur"/g)).toHaveLength(1);
  expect(html).toContain('<i class="cur" style="--n:16"></i>');
  expect(html).toContain('<li class="done">');
});

test("案件ページは4タブを描き、ファイルに直接入れる。今の次は動きの下に一行で出る", () => {
  const page = (initialTab?: "files") => renderToStaticMarkup(<CasePage title="資料の確認" subtitle="作業中" backLabel="これまで"
    next="表を確認する" editNext={() => {}} initialTab={initialTab} close={() => {}}
    renderTab={(tab) => tab === "files" ? <p>添付資料</p> : tab === "act" ? <p>動きの図</p> : <p>別のタブ</p>} />);
  const files = page("files");
  expect(files).toContain('class="page"');
  expect(files).toContain('class="ptabs"');
  expect(files).toContain('aria-pressed="true">ファイル');
  expect(files).toContain('添付資料');
  expect(files).not.toContain('別のタブ');
  expect(files).not.toContain('class="nextline"');
  // 戻るの行き先はラベルだけ（「戻る」の字は足さない）。
  expect(files).toMatch(/<button class="back" type="button"><svg.*?<\/svg>これまで<\/button>/);
  const act = page();
  expect(act).toContain('aria-pressed="true">動き');
  expect(act).toContain('<p>動きの図</p><div class="nextline"><span>次</span><p>表を確認する</p>');
  expect(act).toContain('次の一手を決める');
});

test("これまでには4区分と本文検索があり、検証は既存画面に委ねる", () => {
  const html = renderToStaticMarkup(<PastTab view="past/reports" onNavigate={() => {}} query="資料" onSearch={() => {}} />);
  expect(html).toContain('class="view past" data-pseg="reports"');
  expect(html).toContain('aria-pressed="true">報告');
  expect(html).toContain('aria-label="さがす"');
  expect(matchesPastQuery(" 資料 ", "結果", "本文に資料を記載")).toBe(true);
  expect(matchesPastQuery("期限", "結果", null)).toBe(false);
});
