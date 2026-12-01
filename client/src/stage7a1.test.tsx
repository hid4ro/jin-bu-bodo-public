// 段7-A-1（見た目ラウンド第2段、仕様 §10.3／§10.13、subtask
// 1809）の回帰テスト：確認依頼カードの情報分離。
//
// 受け入れ条件：
// - カードの主役は依頼文だけ。案件メタ（順位・カテゴリ・担当・
//   期間・締切）と作業中サブタスクはカードの表側から外し、詳細
//   側（展開部先頭のメタ行）へ移す。
// - 案件名だけは小さく1行残し、タップで詳細を開く。操作
//   （▲▼・編集）は ⋯ から開く操作シートへ移す。
// - 構造化質問つき依頼では主ボタンを「回答する」に差し替え、
//   回答はカード内の質問フォームで行う（別シート起動は廃止、
//   item 69 subtask 2045 のディベート統合案・確定版）。
//   カードには質問数と必須回答の有無を示す。未回答の質問が
//   残っている間は送信（＝済相当の解決）ができない（質問デー
//   タに必須フラグが無いため全問を必須として扱う）。
//   【W1（item 69 subtask 1884）で前提が変わった】回答ボタンは
//   畳んだヒーローには置かず、展開した詳細の中だけに出す（統合
//   決定 waiting_clutter_integration_20261129.md）。畳んだ状態
//   では「次」の1行だけが出る。このファイルの主ボタン2件の
//   テストも W1 の形に書き換えた（回答フロー自体は
//   WaitingResponseActions／WaitingQuestionsForm が担う）。
// - 応答済みの保持カード（compact かつ非ヒーロー）は従来の
//   描画を維持する（段6-3の据え置き範囲）。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { spaceQueryClient } from "@hatch/space-sdk/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { ItemCard, type SummaryItem } from "./App";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

const NOW = new Date("2026-11-29T01:00:00+09:00");

function makeItem(overrides: Record<string, unknown> = {}): SummaryItem {
  return {
    id: 1,
    category: "テスト",
    title: "確認してほしい案件",
    status: null,
    waiting_request_id: "r1",
    waiting_request: {
      request_id: "r1",
      instruction: "この内容で進めてよいか確認してください",
      instruction_auto: false,
      answer_mode: "standalone",
      target_subtask_id: null,
      target_label: null,
      target_version: null,
      prerequisites: null,
      done_criteria: null,
      questions: null,
    },
    waiting_listed: true,
    waiting_lifecycle: {
      stage: "awaiting_response",
      created_at: "2026-11-29T00:00:00",
      resolved_at: null,
      resolved_kind: null,
    },
    work_availability: null,
    queue_excluded: false,
    queue_cleanup_candidate: false,
    queue_cleanup_hold: false,
    permanent_mission: false,
    homework_default: false,
    priority: "中",
    rank: 1,
    rank_locked: false,
    rank_restore_pending: false,
    status_note: null,
    deliverable_label: null,
    deliverable_url: null,
    next_step: null,
    report: null,
    report_updated_at: null,
    people: "はなちゃん",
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
    live_subtasks: [
      {
        id: 11,
        title: "作業中サブタスク",
        start_at: "2026-11-29T00:00:00",
      },
    ],
    sub_range_start: null,
    ...overrides,
  } as unknown as SummaryItem;
}

function renderItemCard(item: SummaryItem, extra: object = {}): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={spaceQueryClient}>
      <ul>
        <ItemCard
          item={item}
          now={NOW}
          onEdit={() => {}}
          activityMap={new Map()}
          {...extra}
        />
      </ul>
    </QueryClientProvider>,
  );
}

function renderHero(item: SummaryItem): string {
  return renderItemCard(item, {
    compact: true,
    waitingResponse: { latestItem: item, onEditingChange: () => {} },
  });
}

describe("確認依頼カードの情報分離（段7-A-1・描画）", () => {
  test("ヒーロー：依頼文と案件名は残り、メタ・作業中・締切・▲▼は表側に出ない", () => {
    const html = renderHero(makeItem());
    // 主役の依頼文（一文）と案件名は出る。
    expect(html).toContain("この内容で進めてよいか確認してください");
    expect(html).toContain("確認してほしい案件");
    // 作業中サブタスクはカードから外した（ライブ・詳細側の担当）。
    expect(html).not.toContain("作業中：作業中サブタスク");
    // 締切は詳細側のメタ行へ移した（畳んだ状態では出ない）。
    expect(html).not.toContain("締切");
    // ▲▼の素ボタンは操作シートへ移した（シートは閉じている）。
    expect(html).not.toContain("キューの前へ移動");
    expect(html).not.toContain("キューの後ろへ移動");
    // 操作の入口（⋯）は案件名の行にある。
    expect(html).toContain("の操作を開く");
  });

  test("ヒーロー（質問なし）：畳んだままでも回答ボタンが出る（subtask 2007）", () => {
    // 【対応待ち練り直し・subtask 2007、2026-11-30 本人決定】
    // 一覧カードに済・やり直しボタンを置く（カードから直接押せ
    // る）。W1 の「回答ボタンは展開した詳細の中だけ」は本人の
    // 決定で置き換え。
    const html = renderHero(makeItem());
    expect(html).toContain("を済みにする");
    expect(html).toContain("を依頼する");
    expect(html).not.toContain("質問が");
  });

  test("ヒーロー（質問あり）：畳んだままでも質問数・回答ボタンが出る（subtask 2007）", () => {
    // W1：質問数と回答ボタンも展開した詳細の中だけ。畳んだヒー
    // ローでは「次」の1行だけが出る（段7-A-1 時点の「畳んだヒー
    // ローに質問数と主ボタン『回答する』」は W1 で置き換え）。
    const item = makeItem({
      waiting_request: {
        request_id: "r1",
        instruction: "設計の判断を確認してください",
        instruction_auto: false,
        answer_mode: "standalone",
        target_subtask_id: null,
        target_label: null,
        target_version: null,
        prerequisites: null,
        done_criteria: null,
        questions: [
          { text: "方式はどちらにしますか", options: ["A", "B"], allow_free_text: true },
          { text: "開始日はいつにしますか", options: [], allow_free_text: true },
        ],
      },
    });
    const html = renderHero(item);
    // 【subtask 2007】畳んだカードでも質問数と「回答する」が
    // 出る（回答導線はカードから直接）。「済」は「回答する」に
    // 差し替わるため出ない。
    expect(html).toContain("質問が2件あります（全問回答が必要です）");
    expect(html).toContain("の質問に回答する");
    expect(html).not.toContain("を済みにする");
    // 【item 69 subtask 2045 fix2、くろにゃん指摘3】畳んだカード
    // でも質問フォームは隠したままマウントし、下書きを保持する。
    // 質問文は描画に残るが、hidden の中身のため見た目には出ない。
    expect(html).toContain("方式はどちらにしますか");
    expect(html.indexOf("hidden")).toBeLessThan(
      html.indexOf("方式はどちらにしますか"),
    );
  });

  test("保持カード（compact・非ヒーロー）：従来の作業中表示が残る（対照）", () => {
    const html = renderItemCard(makeItem(), { compact: true });
    expect(html).toContain("作業中：作業中サブタスク");
  });
});

describe("確認依頼カードの情報分離（段7-A-1・ソース）", () => {
  test("順位数字はヒーローでは出さない", () => {
    expect(appSource).toContain(
      "{!hero && (\n          <InboxRankNumber",
    );
  });

  test("案件メタはヒーローの詳細側メタ行へ移設した", () => {
    expect(appSource).toContain("案件メタの移設先（段7-A-1、仕様 §10.3）");
    expect(appSource).toContain("<InboxHeroStatusChip status={effStatus} />");
  });

  test("作業中チップと締切はヒーローでは出さない", () => {
    expect(appSource).toContain("{working && !hero && (");
    expect(appSource).toContain("{item.deadline && !hero && (");
  });

  test("操作シートはヒーローにも出す", () => {
    expect(appSource).toContain("{(!compact || hero) && (");
  });

  test("回答はカード内の質問フォーム（WaitingQuestionsForm）で行う", () => {
    // 【item 69 subtask 2045、ディベート統合案（確定・凍結）】
    // 構造化質問の回答は、カード内に質問フォームを直置きして
    // 行う（別シート起動は廃止）。段7-A-1 時点の「回答専用
    // シート（WaitingQuestionsSheet）」はこの統合案で置き換え。
    expect(appSource).toContain("function WaitingQuestionsForm({");
    expect(appSource).not.toContain("WaitingQuestionsSheet");
  });

  test("未回答が残る間は送信できない（必須ゲート）", () => {
    // 【item 69 subtask 2045 fix3】差し替えの間も送信を止めるため、
    // ボタンの無効条件は submitDisabled（disabled || requestReplaced）
    // 経由になった。未回答が残る間は送れない必須ゲート自体は変わらない。
    expect(appSource).toContain(
      "const submitDisabled = disabled || requestReplaced;",
    );
    expect(appSource).toContain("disabled={submitDisabled || unansweredCount > 0}");
    expect(appSource).toContain(
      "未回答の質問が{unansweredCount}件あります。すべての質問に答えると送信できます。",
    );
    // 旧文言（未回答でも送れる）には戻さない。
    expect(appSource).not.toContain("そのまま送ることもできます");
  });

  // 【item 69 subtask 2045、ふーたんレビュー指摘3】0バイトの
  // 添付ファイルはサイズ無しではなく「0 B」と出す。
  // formatFileSize(0) は "0 B" を返し、表示判定の != null も
  // 0 を通す。サーバー側は toFile で size_bytes をそのまま
  // 運ぶ（itemFilesDisplay.test.ts の同名テストと対）。
  test("0バイトの添付ファイルは「0 B」と出す", () => {
    const html = renderItemCard(
      makeItem({
        files: [
          {
            id: 1,
            name: "empty.txt",
            url: "https://example.com/empty.txt",
            size_bytes: 0,
            expires_at: null,
            created_at: "2026-11-29T00:00:00",
          },
        ],
      }),
    );
    expect(html).toContain("empty.txt");
    expect(html).toContain("0 B");
  });

  test("サイズありの添付ファイルは KB 表示で出す", () => {
    const html = renderItemCard(
      makeItem({
        files: [
          {
            id: 1,
            name: "report.pdf",
            url: "https://example.com/report.pdf",
            size_bytes: 2048,
            expires_at: null,
            created_at: "2026-11-29T00:00:00",
          },
        ],
      }),
    );
    expect(html).toContain("report.pdf");
    expect(html).toContain("2.0 KB");
  });

  // 【item 69 subtask 2045、ふーたんレビュー指摘1】質問フォーム
  // の送信完了表示は、再取得が遅れても行き止まりにならない：
  // 一覧カードでは「閉じる」ボタンでカードを畳める（詳細側は
  // 戻る導線があるためボタンは出さない）。
  test("送信完了表示には一覧カードの「閉じる」導線がある", () => {
    expect(appSource).toContain("回答を送りました。ありがとうございます！");
    expect(appSource).toContain("onClick={onClose}");
    expect(appSource).toContain("onCollapse={() => setExpanded(false)}");
    // 送信後にピンを外すのは親のアンマウント時クリーンアップ。
    expect(appSource).toContain("onEditingChange(item.id, false);");
  });
});
