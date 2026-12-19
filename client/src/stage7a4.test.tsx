// 詳細ヘッダーの回帰テスト。段7-A-4（subtask 1808）で共通化し、
// subtask 1834 で統合案イ（sub 1821、2026-11-29 本人確定）へ
// 作り替え、item 69 subtask 1905（D1、2026-12-02）でタイトル行
// を組み替えた。
//
// 受け入れ条件（D1・統合決定）:
// - 大きい形：順位数字はタイトルより小さく（16px）、タイトル行の
//   先頭にインラインで置く。案件名は全幅 26px／800・行間 1.3で
//   折り返し表示（切らない）。右端に状態チップ1個＋閉じる ▾。
//   メタは2行（①カテゴリ・顔＋担当 ②期間・締切・更新）に圧縮
//   する。状態表示はチップ1個に統一する。旧56pxの積み上げ形は
//   廃止（統合案イの56pxは InboxRankNumber の size="detail"
//   として残るが、詳細ヘッダーでは使わない）。
// - 順位なし案件には架空の数字を出さず、案件名を主役にする。
// - 縮小形：高さ56pxの1本バー（数字24px＋案件名16pxを1行省略＋
//   状態ラベル）。意味の分からないグレー丸ドットは廃止し、状態は
//   ラベル付き表示へ統合する。切り替えは従来どおりセンチネル＋
//   IntersectionObserver で、ヘッダーは sticky で留まる
//   （IntersectionObserver の実挙動は静的描画では検証できない
//   ため、描画テストは大きい形の初期状態を対象にし、縮小形は
//   ソースと CSS で担保する）。
// - 置き場は QueueDetail の先頭（キュー行展開・ワイドペイン
//   共用）と、ヒーロー（確認依頼カード）の詳細部先頭。ワイド
//   ペインの独自ヘッダーは廃し、閉じる導線はヘッダーの
//   onClose が担う。
// - 共通修正：キュー行を展開している間は、行側の順位・案件名・
//   状態を詳細ヘッダーへ置き換える（行側では出さない）。
//   QueueDetail の入れ子余白は剥がし、左右 20px（px-5）に統一
//   して詳細は画面幅を使う。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { ItemDetailHeader, type SummaryItem } from "./App";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");
const themeSource = readFileSync(join(import.meta.dir, "theme.css"), "utf8");

const NOW = new Date("2026-11-29T01:00:00+09:00");

function makeItem(overrides: Record<string, unknown> = {}): SummaryItem {
  return {
    id: 1,
    category: "テスト",
    title: "詳細ヘッダーの案件",
    status: null,
    waiting_request_id: null,
    waiting_request: null,
    waiting_listed: false,
    waiting_lifecycle: null,
    work_availability: null,
    queue_excluded: false,
    queue_cleanup_candidate: false,
    queue_cleanup_hold: false,
    permanent_mission: false,
    homework_default: false,
    priority: "中",
    rank: 3,
    rank_locked: false,
    rank_restore_pending: false,
    status_note: null,
    deliverable_label: null,
    deliverable_url: null,
    next_step: null,
    report: null,
    report_updated_at: null,
    people: "Muse サブエージェント 1",
    deadline: "2026-12-01T00:00:00+09:00",
    start_at: null,
    end_at: null,
    est_start_at: null,
    est_end_at: null,
    updated_at: "2026-11-29T00:00:00",
    content_updated_at: "2026-11-29T00:00:00",
    subtasks: [],
    files: [],
    subtask_count: 0,
    subtask_done_count: 0,
    has_report: false,
    live_subtasks: [],
    sub_range_start: null,
    ...overrides,
  } as unknown as SummaryItem;
}

function renderHeader(item: SummaryItem, extra: object = {}): string {
  return renderToStaticMarkup(
    <ItemDetailHeader item={item} now={NOW} {...extra} />,
  );
}

function countOccurrences(html: string, needle: string): number {
  return html.split(needle).length - 1;
}

describe("詳細ヘッダー（統合案イ・描画）", () => {
  test("大きい形：順位16pxをタイトル行の先頭にインライン＋案件名26px全幅＋状態チップ1個＋メタ2行", () => {
    const html = renderHeader(makeItem());
    // 【item 69 subtask 1905、D1】順位はタイトルより小さい16pxで、
    // タイトル行の先頭にインライン。旧56pxの積み上げ形には戻さない。
    expect(html).toContain("font-size:16px");
    expect(html).not.toContain("font-size:56px");
    expect(html).toContain("font-size:26px");
    // 順位の数字がタイトル文より前にある（タイトル行の先頭）。
    const rankIdx = html.indexOf("vis-rank-num");
    const titleIdx = html.indexOf("詳細ヘッダーの案件");
    expect(rankIdx).toBeGreaterThanOrEqual(0);
    expect(titleIdx).toBeGreaterThan(rankIdx);
    // 旧形（112px／27px）には戻さない。
    expect(html).not.toContain("font-size:112px");
    expect(html).not.toContain("font-size:27px");
    expect(html).toContain("詳細ヘッダーの案件");
    // ステータスなしは状態チップを出さない（「キュー内／キュー外」
    // バッジは重複整理 subtask 2011 で廃止）。
    expect(countOccurrences(html, "キュー内")).toBe(0);
    expect(countOccurrences(html, "キュー外")).toBe(0);
    // メタ行：カテゴリ・担当・締切・更新。担当には顔アイコン
    // （PersonAvatar の頭文字サークル）も付く。
    expect(html).toContain("テスト");
    expect(html).toContain("Muse サブエージェント 1");
    expect(html).toContain("締切");
    expect(html).toContain("更新");
    expect(html).toContain("vis-detail-header");
  });

  test("順位なし：数字を出さず案件名が主役になる", () => {
    const html = renderHeader(makeItem({ rank: null }));
    expect(html).not.toContain("font-size:56px");
    expect(html).not.toContain("vis-rank-num");
    expect(html).toContain("詳細ヘッダーの案件");
    // 「キュー外」バッジは出さない（重複整理 subtask 2011）。
    expect(countOccurrences(html, "キュー外")).toBe(0);
  });

  test("固定中：順位ロック中は「固定中」が出る", () => {
    const html = renderHeader(makeItem({ rank_locked: true }));
    expect(html).toContain("固定中");
  });

  test("ヒーロー：状態チップはヒーロー用（黒半透明地＋白文字）で、地色クラスが付く", () => {
    const html = renderHeader(makeItem({ status: "対応待ち" }), {
      hero: true,
    });
    expect(html).toContain("vis-detail-header-hero");
    expect(html).toContain("background:rgba(0,0,0,0.25)");
    expect(countOccurrences(html, "対応待ち")).toBe(1);
    // メタはヒーローでも落とさない（段7-A-1 の移設先の引き継ぎ）。
    expect(html).toContain("締切");
    expect(html).toContain("更新");
  });

  test("onClose あり：閉じるボタンが出る／なしでは出ない", () => {
    expect(renderHeader(makeItem(), { onClose: () => {} })).toContain(
      "詳細を閉じる",
    );
    expect(renderHeader(makeItem())).not.toContain("詳細を閉じる");
  });
});

describe("詳細ヘッダー（統合案イ・ソース）", () => {
  test("QueueDetail の先頭に共通ヘッダーを置く", () => {
    expect(appSource).toContain(
      "<ItemDetailHeader item={item} now={now} onClose={onClose} />",
    );
    // 旧「期間：… ・ 担当：…」行はヘッダーのメタ行へ畳んだ。
    expect(appSource).not.toContain("期間：{rangeLabel(range)}");
  });

  test("ヒーローの詳細部に大きなヘッダーは置かない（subtask 2007）", () => {
    // 【対応待ち練り直し・subtask 2007、2026-11-30 本人決定】
    // 確認依頼カードの詳細では大きなヘッダー（案件名26px）が
    // カードのタイトルと重複するため使わない。管理用メタは
    // 詳細の末尾の「くわしい情報」（WaitingDetailMeta）へ畳む。
    // 案件詳細（QueueDetail）側のヘッダーは従来どおり（上の
    // テストで確認）。
    expect(appSource).not.toContain(
      "<ItemDetailHeader item={item} now={now} hero />",
    );
    expect(appSource).toContain(
      "<WaitingDetailMeta item={item} now={now} />",
    );
  });

  test("ワイドペインは独自ヘッダーを廃し、閉じるを QueueDetail へ渡す", () => {
    expect(appSource).toContain("onClose={() => setExpandedId(null)}");
    expect(appSource).not.toContain(
      "min-w-0 flex-1 break-words text-lg font-extrabold leading-snug",
    );
  });

  test("縮小はセンチネル＋IntersectionObserver で切り替え、バーの数字は detailBar", () => {
    expect(appSource).toContain("new IntersectionObserver(");
    expect(appSource).toContain('size="detailBar"');
    expect(appSource).toContain("vis-detail-bar");
    expect(appSource).toContain("fontSize: 26");
    expect(appSource).toContain("fontSize: 16");
  });

  test("縮小形の状態表示はグレー丸ドットではなくラベル（item 69 subtask 1905、D1）", () => {
    // 縮小バー内に InboxStatusDot を出さない。状態は大きい形と
    // 同じ InboxStatusLabel の小さい版へ統合する。なお
    // InboxStatusDot 自体はキュー行（順位なし行の左列）で使う
    // ため、部品そのものは残る。
    const headerBlock = appSource.slice(
      appSource.indexOf("export function ItemDetailHeader"),
      appSource.indexOf("export function QueueDetail"),
    );
    expect(headerBlock).not.toContain("InboxStatusDot");
    expect(headerBlock).toContain("InboxStatusLabel status={effStatus} small");
  });

  test("大きい形の順位は detailSmall（16px）でタイトル行の先頭（item 69 subtask 1905、D1）", () => {
    const headerBlock = appSource.slice(
      appSource.indexOf("export function ItemDetailHeader"),
      appSource.indexOf("export function QueueDetail"),
    );
    expect(headerBlock).toContain('size="detailSmall"');
    expect(headerBlock).not.toContain('size="detail"');
    // 顔アイコンと担当名をメタ1行目に小さくまとめる。
    expect(headerBlock).toContain("<PersonAvatar");
    expect(headerBlock).toContain("canonicalPeopleLabel(item.people)");
  });

  test("縮小判定には境界の往復を止めるヒステリシスがある（subtask 1835）", () => {
    expect(appSource).toContain('rootMargin: "-180px 0px 0px 0px"');
  });

  test("展開中は行側の順位・案件名・状態を詳細ヘッダーへ置き換える", () => {
    expect(appSource).toContain(
      "const detailOpen = expanded && !suppressInlineDetail;",
    );
    expect(appSource).toContain("!detailOpen && rowNote");
  });

  test("QueueDetail の入れ子余白は左右20px（px-5）に統一する", () => {
    expect(appSource).toContain('className="px-5 pb-3 pt-1"');
    expect(appSource).not.toContain("pl-11 pr-[52px]");
    expect(appSource).not.toContain("pb-3 pl-2 pr-2 pt-1");
  });

  test("ヘッダーは sticky で留まり、縮小形は高さ56pxのバー（CSS）", () => {
    expect(themeSource).toContain(".vis-detail-header {");
    expect(themeSource).toContain("position: sticky;");
    expect(themeSource).toContain(".vis-detail-header-hero {");
    expect(themeSource).toContain(".vis-detail-header[data-shrunk] {");
    expect(themeSource).toContain(".vis-detail-bar {");
    expect(themeSource).toContain("height: 56px;");
    // 大きい形の上下余白は上16px・下20px。
    expect(themeSource).toContain("padding-top: 16px;");
    expect(themeSource).toContain("padding-bottom: 20px;");
  });
});
