// 要約帯の数字サイズ（桁数連動）の回帰テスト（段3fix2、中6）。
// 受け入れ条件：
// - 数字の clamp は件数の最大桁数で決まり、3セル一律に使う。
// - 幅320px でも、3桁・4桁の数字がセル幅（約55px）に収まる。
//   数字1桁の占有幅はレビュー実測の 0.616em で見積もる。
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  bandMaxDigits,
  bandNumberFontPx,
  bandNumberFontSize,
  bandNumberWidthPx,
  InboxHome,
} from "./Home";

// レビューで実測された 320px 幅のセル幅（約56px）に対して、
// はみ出し側に倒れないよう 55px を上限として検算する。
const CELL_WIDTH_AT_320 = 55;

describe("bandNumberFontSize（段3fix2、中6）", () => {
  test("最大桁数を数える", () => {
    expect(bandMaxDigits([0, 0, 0, 0])).toBe(1);
    expect(bandMaxDigits([5, 3, 0, 12])).toBe(2);
    expect(bandMaxDigits([108, 3, 0, 12])).toBe(3);
    expect(bandMaxDigits([7, 1234])).toBe(4);
  });

  test("2桁以下はモック級の clamp（段7-B-1 で 48px→68px 級へ）", () => {
    expect(bandNumberFontSize([5, 3, 0, 12])).toBe(
      "clamp(30px, 19vw, 68px)",
    );
    expect(bandNumberFontPx([5, 3, 0, 12], 320)).toBeCloseTo(60.8);
    expect(bandNumberFontPx([5, 3, 0, 12], 1280)).toBe(68);
  });

  test("2桁でも 320px で3セルのセル幅に収まる（段7-B-1）", () => {
    // 3セル化（subtask 1789）後のセル幅：320px − ページ余白
    // 20px×2 − 帯の px-1 4px×2 − gap 12px×2 を3等分して約82px。
    const CELL_WIDTH_3COL_AT_320 = 82;
    expect(bandNumberWidthPx([12, 3, 0], 320)).toBeLessThanOrEqual(
      CELL_WIDTH_3COL_AT_320,
    );
  });

  test("3桁では小さい clamp に切り替わり、320px でセル幅に収まる", () => {
    const counts = [108, 3, 0, 12];
    expect(bandNumberFontSize(counts)).toBe("clamp(24px, 8.75vw, 38px)");
    expect(bandNumberFontPx(counts, 320)).toBeCloseTo(28);
    expect(bandNumberWidthPx(counts, 320)).toBeLessThanOrEqual(
      CELL_WIDTH_AT_320,
    );
  });

  test("4桁でも 320px でセル幅に収まる", () => {
    const counts = [7, 0, 0, 1234];
    expect(bandNumberFontSize(counts)).toBe("clamp(19px, 6.6vw, 32px)");
    expect(bandNumberWidthPx(counts, 320)).toBeLessThanOrEqual(
      CELL_WIDTH_AT_320,
    );
  });

  test("広い画面では上限まで戻る（3桁 38px／4桁 32px）", () => {
    expect(bandNumberFontPx([108], 1280)).toBe(38);
    expect(bandNumberFontPx([1234], 1280)).toBe(32);
  });
});

// 5桁以上の clamp 拡張（段3fix3、中6）。320px・Inter では5桁は
// 4桁と同じフォントサイズで約65pxになり56pxのセルからはみ出し、
// 6桁では隣のセルと重なっていた。5桁・6桁の段を追加し、7桁以上は
// 桁数に反比例する vw にして 320px でもセル幅に収める。
describe("bandNumberFontSize の5桁以上（段3fix3、中6）", () => {
  test("5桁ではさらに小さい clamp に切り替わり、320px でセル幅に収まる", () => {
    const counts = [12345, 3, 0, 12];
    expect(bandNumberFontSize(counts)).toBe("clamp(15px, 5.3vw, 26px)");
    expect(bandNumberWidthPx(counts, 320)).toBeLessThanOrEqual(
      CELL_WIDTH_AT_320,
    );
  });

  test("6桁でも 320px でセル幅に収まる", () => {
    const counts = [7, 0, 0, 123456];
    expect(bandNumberFontSize(counts)).toBe("clamp(12px, 4.4vw, 22px)");
    expect(bandNumberWidthPx(counts, 320)).toBeLessThanOrEqual(
      CELL_WIDTH_AT_320,
    );
  });

  test("7桁以上は桁数に反比例する vw になり、320px でセル幅に収まる", () => {
    expect(bandNumberFontSize([1234567])).toBe("clamp(6px, 3.86vw, 16px)");
    expect(bandNumberWidthPx([1234567], 320)).toBeLessThanOrEqual(
      CELL_WIDTH_AT_320,
    );
    expect(bandNumberWidthPx([1234567890], 320)).toBeLessThanOrEqual(
      CELL_WIDTH_AT_320,
    );
    expect(bandNumberWidthPx([12345678901234], 320)).toBeLessThanOrEqual(
      CELL_WIDTH_AT_320,
    );
  });

  test("広い画面では上限まで戻る（5桁 26px／6桁 22px／7桁 16px）", () => {
    expect(bandNumberFontPx([12345], 1280)).toBe(26);
    expect(bandNumberFontPx([123456], 1280)).toBe(22);
    expect(bandNumberFontPx([1234567], 1280)).toBe(16);
  });
});

// 【段3fix3、中6：検出力の穴】要約帯へのフォントサイズ適用だけを
// 外す変更をしても、従来は該当テストが通ってしまった。InboxHome を
// 実際に描画し、桁数に応じた clamp が数字の style として出ている
// ことを確認する。適用を外すとフォールバック（30px/19vw/68px、
// 段7-B-1 で更新）になってこのテストが失敗する。
describe("要約帯のフォントサイズ適用（段3fix3、中6：検出力の穴）", () => {
  function renderHome(counts: {
    waiting: number;
    working: number;
    unread: number;
  }): string {
    const noop = () => {};
    return renderToStaticMarkup(
      <InboxHome
        waitingCount={counts.waiting}
        workingCount={counts.working}
        unreadReportCount={counts.unread}
        longestWaiting={null}
        onOpenWaiting={noop}
        onOpenReports={noop}
        onOpenReportsTab={noop}
        onOpenList={noop}
        onOpenValidation={noop}
        onOpenPlans={noop}
        onOpenFiles={noop}
        totalReportCount={0}
        waitingHasDisplay={false}
        overlayOpen={false}
        waitingSlot={null}
        liveSlot={null}
        queueSlot={null}
        sectionsSlot={null}
        poolHeadSlot={null}
        queueCount={0}
        todayPlansSlot={null}
        poolSlot={null}
        todayReportsSlot={null}
      />,
    );
  }

  test("5桁の件数では5桁用の clamp が数字に適用される", () => {
    const html = renderHome({ waiting: 12345, working: 3, unread: 0 });
    expect(html).toContain("clamp(15px, 5.3vw, 26px)");
    expect(html).toContain("12345");
  });

  test("2桁以下の件数ではモック級の clamp が数字に適用される", () => {
    const html = renderHome({ waiting: 5, working: 3, unread: 0 });
    expect(html).toContain("clamp(30px, 19vw, 68px)");
  });
});

// タブ集約T1（subtask 1975）：5章構成。
// 受け入れ条件：
// - 第1章「いま」〜第5章「案件と検証」の5章が固定順で並ぶ。
// - 第1章は確認依頼が0件で表示中の行も無ければ章ごと出ない
//   （未読報告のタイトル一覧は subtask 2039 で撤去したため、
//   未読の有無は第1章の表示に影響しない）。
// - 確認依頼は先頭3件までで、「ほか n件」は waitingCount - 3。
// - 第2章はキューが空のときにだけプールの先頭を出す。
// - 第5章の入口4件（全案件リスト／検証・記録／タイムラインで
//   見る／成果物ファイル）がある。
describe("5章構成（タブ集約T1・subtask 1975）", () => {
  function renderHome(opts: {
    waiting?: number;
    unread?: number;
    queueCount?: number;
    waitingHasDisplay?: boolean;
  }): string {
    const noop = () => {};
    return renderToStaticMarkup(
      <InboxHome
        waitingCount={opts.waiting ?? 0}
        workingCount={0}
        unreadReportCount={opts.unread ?? 0}
        longestWaiting={null}
        onOpenWaiting={noop}
        onOpenReports={noop}
        onOpenReportsTab={noop}
        onOpenList={noop}
        onOpenValidation={noop}
        onOpenPlans={noop}
        onOpenFiles={noop}
        totalReportCount={7}
        waitingHasDisplay={opts.waitingHasDisplay ?? false}
        overlayOpen={false}
        waitingSlot={<span>確認スロット</span>}
        liveSlot={<span>ライブスロット</span>}
        queueSlot={<span>キュー スロット</span>}
        sectionsSlot={null}
        poolHeadSlot={<span>プール先頭スロット</span>}
        queueCount={opts.queueCount ?? 1}
        todayPlansSlot={<span>今日スロット</span>}
        poolSlot={<span>プールスロット</span>}
        todayReportsSlot={<span>本日報告スロット</span>}
      />,
    );
  }

  test("5章が固定順で並ぶ", () => {
    const html = renderHome({ waiting: 1, unread: 1 });
    const ids = [
      "chapter-now",
      "chapter-progress",
      "chapter-today",
      "chapter-reports",
      "chapter-items",
    ];
    let prev = -1;
    for (const id of ids) {
      const at = html.indexOf(`id="${id}"`);
      expect(at).toBeGreaterThan(prev);
      prev = at;
    }
    expect(html).toContain("いま");
    expect(html).toContain("進行中");
    expect(html).toContain("今日");
    expect(html).toContain("報告");
    expect(html).toContain("案件と検証");
  });

  test("第1章は確認依頼0件・表示中の行なしなら章ごと出ない", () => {
    const html = renderHome({ waiting: 0, unread: 0 });
    expect(html).not.toContain('id="chapter-now"');
    expect(html).not.toContain("確認スロット");
  });

  // 【subtask 2039、2026-11-30 本人指示】未読報告のタイトル一覧は
  // 撤去したため、確認依頼0件なら未読があっても第1章は出ない
  // （未読は要約帯の数字と報告シートで扱う）。
  test("第1章は確認依頼0件なら未読があっても出ない", () => {
    const html = renderHome({ waiting: 0, unread: 2 });
    expect(html).not.toContain('id="chapter-now"');
    expect(html).not.toContain("未読の報告");
    expect(html).not.toContain("確認スロット");
  });

  test("確認依頼は先頭3件までで「ほか n件」は waitingCount - 3", () => {
    const html = renderHome({ waiting: 5, unread: 0 });
    expect(html).toContain("ほか 2件を見る");
    expect(html).not.toContain("ほか 4件を見る");
  });

  test("第2章はキューが空のときにだけプールの先頭を出す", () => {
    expect(renderHome({ queueCount: 0 })).toContain("プール先頭スロット");
    expect(renderHome({ queueCount: 3 })).not.toContain("プール先頭スロット");
  });

  // AI Studioレビュー・中③の修正（subtask 1985）：キューが空のとき
  // は第2章の先頭だけを出し、第3章のプールは出さない（両方出すと
  // ReservePoolSheet が2つ同時マウントになる）。
  test("第3章のプールはキューがあるときにだけ出す", () => {
    const empty = renderHome({ queueCount: 0 });
    expect(empty).toContain("プール先頭スロット");
    expect(empty).not.toContain("プールスロット");
    const queued = renderHome({ queueCount: 3 });
    expect(queued).toContain("プールスロット");
    expect(queued).not.toContain("プール先頭スロット");
  });

  // 【subtask 2039】未読欄自体を撤去したため、未読が何件でも
  // 第1章に「未読の報告」見出しも未読分の「ほか n件を見る」も
  // 出ない（確認依頼側の「ほか n件」は従来どおり別テストで担保）。
  test("第1章に未読欄と未読分の「ほか n件」は出ない", () => {
    const html = renderHome({ waiting: 0, unread: 5 });
    expect(html).not.toContain("未読の報告");
    expect(html).not.toContain("ほか 2件を見る");
  });

  test("第5章の入口4件がある", () => {
    const html = renderHome({});
    expect(html).toContain("全案件リスト");
    expect(html).toContain("検証・記録");
    expect(html).toContain("タイムラインで見る");
    expect(html).toContain("成果物ファイル");
  });

  test("第4章は全文一覧ボタンを持つ", () => {
    const html = renderHome({});
    // 【subtask 1999、統合案 §4 第4章】最新報告と全文一覧は1つの
    // 面に統合され、最終行は「全文一覧 N件 ›」（高さ48px）。
    // 旧来の「全文一覧（N件）を見る」点線ボタンは廃止した。
    expect(html).toContain("全文一覧");
    expect(html).toContain("7件");
    expect(html).not.toContain("全文一覧（7件）を見る");
    expect(html).toContain("本日報告スロット");
    // 面の外殻（角丸12px）の中にスロットと全文一覧行が入る。
    expect(html).toContain(
      "rounded-[12px] border border-[var(--border)] bg-[var(--surface)]",
    );
  });

  // 【subtask 1999、統合案 §5-1 の本人決定 C】第3章の先頭に
  // 次の締切だけを1行出す（日付＋案件名＋残り日数）。締切が
  // 無ければ行ごと出ない。
  test("第3章の先頭に次の締切の1行が出る", () => {
    const noop = () => {};
    const html = renderToStaticMarkup(
      <InboxHome
        waitingCount={0}
        workingCount={0}
        unreadReportCount={0}
        longestWaiting={null}
        onOpenWaiting={noop}
        onOpenReports={noop}
        onOpenReportsTab={noop}
        onOpenList={noop}
        onOpenValidation={noop}
        onOpenPlans={noop}
        onOpenFiles={noop}
        totalReportCount={0}
        waitingHasDisplay={false}
        overlayOpen={false}
        waitingSlot={null}
        liveSlot={null}
        queueSlot={null}
        sectionsSlot={null}
        poolHeadSlot={null}
        queueCount={1}
        todayPlansSlot={null}
        poolSlot={null}
        nextDeadline={{
          dateLabel: "12/5 18:00",
          title: "締切が近い案件",
          daysLabel: "あと5日",
        }}
        onOpenDeadlines={noop}
        todayReportsSlot={null}
      />,
    );
    expect(html).toContain("次の締切");
    expect(html).toContain("12/5 18:00");
    expect(html).toContain("締切が近い案件");
    expect(html).toContain("あと5日");
    // 並びは「今日」見出しの直後（今日の予定スロットより前）。
    const chapter = html.indexOf('id="chapter-today"');
    const deadlineAt = html.indexOf("次の締切");
    expect(deadlineAt).toBeGreaterThan(chapter);
  });

  test("次の締切が無ければ第3章に締切行は出ない", () => {
    const html = renderHome({});
    expect(html).not.toContain("次の締切");
  });

  // 【subtask 1999、統合案 §4 第5章】4入口は1枚の縦1列メニュー
  // リスト（面＋1px細線区切り）に統合し、行ごとにアイコンと
  // 右端の「›」を持つ。2列にはしない。
  test("第5章は1枚のメニューリストに統合される", () => {
    const html = renderHome({});
    const start = html.indexOf('id="chapter-items"');
    const section = html.slice(start);
    expect(section).toContain(
      "divide-y divide-[var(--border)]",
    );
    // 強い行（全案件リスト・検証・記録）は64px、弱い行は56px。
    expect(section).toContain("min-height:64px");
    expect(section).toContain("min-height:56px");
    // 各行に線画アイコン（svg）が出る。
    expect(section.split("<svg").length - 1).toBeGreaterThanOrEqual(4);
  });
});
// 別々に探していたため、5桁を表示するセルだけ clamp の適用が外れても
// 他のセルに同じ clamp が残れば通ってしまった。数字を表示する span
// 自体の style を見て、そのセルに clamp が適用されていることを確認する。
describe("要約帯のフォントサイズ適用（段3fix4、中6：検出力の穴）", () => {
  function renderHome(counts: {
    waiting: number;
    working: number;
    unread: number;
  }): string {
    const noop = () => {};
    return renderToStaticMarkup(
      <InboxHome
        waitingCount={counts.waiting}
        workingCount={counts.working}
        unreadReportCount={counts.unread}
        longestWaiting={null}
        onOpenWaiting={noop}
        onOpenReports={noop}
        onOpenReportsTab={noop}
        onOpenList={noop}
        onOpenValidation={noop}
        onOpenPlans={noop}
        onOpenFiles={noop}
        totalReportCount={0}
        waitingHasDisplay={false}
        overlayOpen={false}
        waitingSlot={null}
        liveSlot={null}
        queueSlot={null}
        sectionsSlot={null}
        poolHeadSlot={null}
        queueCount={0}
        todayPlansSlot={null}
        poolSlot={null}
        todayReportsSlot={null}
      />,
    );
  }

  // 数字を表示する <span class="vis-num"> の style 属性を抜き出す。
  // 数字のテキスト `>12345<` を含む span の開始タグから読む。
  function numberSpanStyle(html: string, count: number): string | null {
    const at = html.indexOf(`>${count}<`);
    if (at < 0) return null;
    const spanStart = html.lastIndexOf("<span", at);
    if (spanStart < 0) return null;
    const tagEnd = html.indexOf(">", spanStart);
    if (tagEnd < 0 || tagEnd > at) return null;
    const m = html.slice(spanStart, tagEnd + 1).match(/style="([^"]*)"/);
    return m ? m[1]! : null;
  }

  test("5桁の数字を表示するセル自体に5桁用の clamp が適用される", () => {
    const html = renderHome({ waiting: 12345, working: 3, unread: 0 });
    const style = numberSpanStyle(html, 12345);
    expect(style).not.toBeNull();
    expect(style).toContain("font-size:clamp(15px, 5.3vw, 26px)");
  });

  test("2桁の数字を表示するセル自体にモック級の clamp が適用される", () => {
    const html = renderHome({ waiting: 5, working: 3, unread: 0 });
    const style = numberSpanStyle(html, 5);
    expect(style).not.toBeNull();
    expect(style).toContain("font-size:clamp(30px, 19vw, 68px)");
  });
});

// Home の並び：段5・6（subtask 1767、2026-11-28 本人決定）の
// 「要約帯→確認依頼→いま動いている人→キュー→宿題→下部セクション」
// を、タブ集約T1の5章構成へ読み替えた回帰テスト（subtask 1992）。
// 目印スロットを入れて描画し、出現順で並びを確認する。
// 宿題（プール）をライブ欄へ戻す変更をすると、順序テストが失敗する。
describe("Home の並び（段5・6、subtask 1767）", () => {
  function renderHomeWithSlots(): string {
    const noop = () => {};
    return renderToStaticMarkup(
      <InboxHome
        waitingCount={1}
        workingCount={0}
        unreadReportCount={0}
        longestWaiting={null}
        onOpenWaiting={noop}
        onOpenReports={noop}
        onOpenReportsTab={noop}
        waitingHasDisplay={false}
        onOpenList={noop}
        onOpenValidation={noop}
        onOpenPlans={noop}
        onOpenFiles={noop}
        totalReportCount={0}
        overlayOpen={false}
        waitingSlot={<div data-slot="waiting">確認依頼</div>}
        liveSlot={<div data-slot="live">いま動いている人</div>}
        queueSlot={<div data-slot="queue">キュー</div>}
        sectionsSlot={<div data-slot="sections">下部セクション</div>}
        poolHeadSlot={<div data-slot="poolhead">プール先頭</div>}
        queueCount={1}
        todayPlansSlot={<div data-slot="today">今日の予定</div>}
        poolSlot={<div data-slot="pool">手が空いたらプール</div>}
        todayReportsSlot={null}
      />,
    );
  }

  test("並びは ライブ→キュー→プール（第3章）→下部セクション", () => {
    // 【タブ集約T1・subtask 1975、subtask 1992 で移植時に更新】
    // 宿題（手が空いたらプール）は第3章へ移り、キューがあるときは
    // 第3章の poolSlot、キューが空のときは第2章の poolHeadSlot に
    // 出る。ここでは queueCount=1 のため poolSlot 側で順序を見る。
    const html = renderHomeWithSlots();
    const live = html.indexOf('data-slot="live"');
    const queue = html.indexOf('data-slot="queue"');
    const pool = html.indexOf('data-slot="pool"');
    const sections = html.indexOf('data-slot="sections"');
    expect(live).toBeGreaterThan(-1);
    expect(queue).toBeGreaterThan(live);
    expect(pool).toBeGreaterThan(queue);
    expect(sections).toBeGreaterThan(pool);
    // キューがあるときは第2章のプール先頭は出ない（中③）。
    expect(html).not.toContain('data-slot="poolhead"');
  });

  test("確認依頼はライブより前にある", () => {
    const html = renderHomeWithSlots();
    const waiting = html.indexOf('data-slot="waiting"');
    const live = html.indexOf('data-slot="live"');
    expect(waiting).toBeGreaterThan(-1);
    expect(live).toBeGreaterThan(waiting);
  });
});

// 【2026-11-29 本人指示、subtask 1789】要約帯から「止まってる」
// セルを外した回帰テスト。本人が「トップに表示するほど大事では
// ない」と判断したため、帯の数字は確認依頼／報告（未読）／作業中
// の3つだけにする。セルを戻す変更をするとこのテストが失敗する。
// 一覧側の「止まってる」フィルタは対象外（App 側に残る）。
describe("要約帯に「止まってる」セルが無い（subtask 1789）", () => {
  function renderBand(): string {
    const noop = () => {};
    return renderToStaticMarkup(
      <InboxHome
        waitingCount={2}
        workingCount={3}
        unreadReportCount={4}
        longestWaiting={null}
        onOpenWaiting={noop}
        onOpenReports={noop}
        onOpenReportsTab={noop}
        waitingHasDisplay={false}
        onOpenList={noop}
        onOpenValidation={noop}
        onOpenPlans={noop}
        onOpenFiles={noop}
        totalReportCount={0}
        overlayOpen={false}
        waitingSlot={null}
        liveSlot={null}
        queueSlot={null}
        sectionsSlot={null}
        poolHeadSlot={null}
        queueCount={0}
        todayPlansSlot={null}
        poolSlot={null}
        todayReportsSlot={null}
      />,
    );
  }

  test("「止まってる」ラベルと導線が帯に出ない", () => {
    const html = renderBand();
    expect(html).not.toContain("止まってる");
    expect(html).not.toContain("止まっている案件");
  });

  test("残りの3セル（確認依頼／報告（未読）／作業中の案件）は出る", () => {
    const html = renderBand();
    expect(html).toContain("確認依頼");
    expect(html).toContain("報告（未読）");
    expect(html).toContain("作業中の案件");
  });

  test("「結果待ち ◯件」チップは上部に出ない（subtask 1840）", () => {
    const html = renderBand();
    expect(html).not.toContain("結果待ち");
    // 【subtask 1992 で更新】「件の一覧を開く」は第5章の入口
    // （全案件の一覧を開く）と重なるため、チップ固有の読み上げ名
    // （結果待ちで始まる aria-label）が無いことで固定する。
    expect(html).not.toContain('aria-label="結果待ち');
  });
});

// 【2026-11-30 本人希望、subtask 2034】要約帯の「報告（未読）」の
// 数字タップで報告の一覧（全文一覧シート）が直接開く回帰テスト。
// 従来は未読0件でセルが無効化され、タップしても何も起きなかった。
// 受け入れ条件：
// - 報告セルの読み上げ名は「報告の一覧を開く（未読 n件）」。
// - 未読0件でも（全件0件の小型表示でも）ボタンは無効化されない。
describe("要約帯の報告セルは0件でもタップできる（subtask 2034）", () => {
  function renderBand(counts: {
    waitingCount: number;
    workingCount: number;
    unreadReportCount: number;
  }): string {
    const noop = () => {};
    return renderToStaticMarkup(
      <InboxHome
        waitingCount={counts.waitingCount}
        workingCount={counts.workingCount}
        unreadReportCount={counts.unreadReportCount}
        longestWaiting={null}
        onOpenWaiting={noop}
        onOpenReports={noop}
        onOpenReportsTab={noop}
        waitingHasDisplay={false}
        onOpenList={noop}
        onOpenValidation={noop}
        onOpenPlans={noop}
        onOpenFiles={noop}
        totalReportCount={0}
        overlayOpen={false}
        waitingSlot={null}
        liveSlot={null}
        queueSlot={null}
        sectionsSlot={null}
        poolHeadSlot={null}
        queueCount={0}
        todayPlansSlot={null}
        poolSlot={null}
        todayReportsSlot={null}
      />,
    );
  }

  function buttonTagWith(html: string, ariaLabel: string): string {
    const idx = html.indexOf(`aria-label="${ariaLabel}"`);
    expect(idx).toBeGreaterThan(-1);
    const start = html.lastIndexOf("<button", idx);
    const end = html.indexOf(">", idx);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(idx);
    return html.slice(start, end + 1);
  }

  test("未読0件でも報告セルは無効化されず、一覧を開く名前を持つ", () => {
    const html = renderBand({
      waitingCount: 0,
      workingCount: 2,
      unreadReportCount: 0,
    });
    const tag = buttonTagWith(html, "報告の一覧を開く（未読 0件）");
    expect(tag).not.toContain("disabled");
  });

  test("全件0件（小型表示）でも報告セルは無効化されない", () => {
    const html = renderBand({
      waitingCount: 0,
      workingCount: 0,
      unreadReportCount: 0,
    });
    const tag = buttonTagWith(html, "報告の一覧を開く（未読 0件）");
    expect(tag).not.toContain("disabled");
  });

  test("未読があるときも報告セルは一覧を開く名前で、無効化されない", () => {
    const html = renderBand({
      waitingCount: 1,
      workingCount: 0,
      unreadReportCount: 3,
    });
    const tag = buttonTagWith(html, "報告の一覧を開く（未読 3件）");
    expect(tag).not.toContain("disabled");
  });
});

// アイコンレール（タブ集約T4・subtask 1861）：ホームへの組み込み。
// レール自体の描画は chapterRail.test.tsx で見る。ここでは、
// - 検証用フラグの切り替えボタンがホームの一番下にある
// - 開いた瞬間（要約帯が見えている状態）ではレールは出ない
// の2点だけを確認する。スクロール後の出現・スクロールスパイは
// IntersectionObserver 経由のため、実機での観察が対象。
describe("アイコンレールの組み込み（タブ集約T4・subtask 1861）", () => {
  function renderHome(overlayOpen: boolean): string {
    const noop = () => {};
    return renderToStaticMarkup(
      <InboxHome
        waitingCount={1}
        workingCount={0}
        unreadReportCount={0}
        longestWaiting={null}
        onOpenWaiting={noop}
        onOpenReports={noop}
        onOpenReportsTab={noop}
        onOpenList={noop}
        onOpenValidation={noop}
        onOpenPlans={noop}
        onOpenFiles={noop}
        totalReportCount={0}
        waitingHasDisplay={false}
        overlayOpen={overlayOpen}
        waitingSlot={null}
        liveSlot={null}
        queueSlot={null}
        sectionsSlot={null}
        poolHeadSlot={null}
        queueCount={0}
        todayPlansSlot={null}
        poolSlot={null}
        todayReportsSlot={null}
      />,
    );
  }

  test("ホーム最下部の切替ボタンは無い（重複整理 subtask 2011）", () => {
    // 隠す操作はバー右端のボタン、表示する操作は再表示タブに
    // 一本化したため、最下部の切替（章レールを隠す／表示する）は
    // 廃止した。この描画（レール非表示の静的描画）では、どちらの
    // aria-label もホームに出ない。
    const html = renderHome(false);
    expect(html).not.toContain('aria-label="章レールを隠す"');
    expect(html).not.toContain('aria-label="章レールを表示する"');
  });

  test("開いた瞬間（要約帯が見えている状態）ではレールは出ない", () => {
    expect(renderHome(false)).not.toContain('aria-label="章へ移動"');
  });

  test("重なり表示中もレールは出ない", () => {
    expect(renderHome(true)).not.toContain('aria-label="章へ移動"');
  });

  test("レール表示中（既定）は再表示タブは出ない（subtask 1998）", () => {
    // 再表示タブはレール非表示の間だけ出す。既定値はレール表示の
    // ため、タブの aria-label はホームのどこにも出ない（最下部の
    // 切替も「隠す」側の文言になっている）。
    expect(renderHome(false)).not.toContain('aria-label="章レールを表示する"');
  });
});
