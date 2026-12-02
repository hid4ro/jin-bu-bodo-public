// 詳細画面の並べ直し（item 69 subtask 1905、D1：カードと詳細の
// 情報量整理の統合決定）。
//
// 構成順：タイトル全文 → 次 → 確認結果ブロック → サブタスク →
// 成果物 → 結果報告。
// - 確認結果ブロック：チップ「やり直し・44分前」＋本人のコメント
//   全文＋日時（小さく）＋「応答を取り消す」（小さなテキスト
//   リンク）。旧「確認依頼：完了（…）」の行は出ない。
// - 成果物：「削除」は常時出さず、カード内の「…」に移す
//   （メニューの開閉は useState のため、描画では初期状態だけ、
//   中身はソース文面で固定する）。
// - ヘッダーの順位サイズ（16pxインライン）は stage7a4.test.tsx
//   で固定する。ここでは構成順とブロック・ファイル行の描画を
//   固定する。
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClientProvider } from "@tanstack/react-query";
import { spaceQueryClient } from "@hatch/space-sdk/client";
import { QueueDetail, type SummaryItem } from "./App";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

// 2026-11-28 01:00（ローカル時刻・オフセット無し）。解決時刻
// 00:16 は「44分前」になる。naive な時刻文字列は VM のローカル
// 時刻で解釈されるため、NOW も同じローカル解釈にして差を固定する
// （+09:00 付きにすると VM のタイムゾーン次第で未来扱いになる）。
const NOW = new Date("2026-11-28T01:00:00");

function makeSub(overrides: object = {}) {
  return {
    id: 11,
    title: "動画を見て相談する",
    done: false,
    people: "はなちゃん",
    priority: null,
    action_id: null,
    start_at: null,
    end_at: null,
    est_start_at: null,
    est_end_at: null,
    sort_order: 0,
    route: null,
    attempts: 1,
    first_pass: null,
    failure_cause: null,
    recovery_method: null,
    failure_outcome: null,
    recovery_detail: null,
    progress_pct: null,
    est_minutes: null,
    progress_done_count: null,
    progress_total_count: null,
    is_returned: false,
    is_homework: false,
    waiting_role: null,
    ...overrides,
  };
}

function makeItem(overrides: Record<string, unknown> = {}): SummaryItem {
  const item = {
    id: 69,
    category: "学習系まとめ",
    title: "学習系まとめの詳細",
    status: null,
    waiting_request_id: null,
    waiting_request: null,
    waiting_listed: false,
    waiting_lifecycle: {
      stage: "completed",
      request_id: "req-1905",
      kind: "confirmation",
      created_at: "2026-11-28T00:00:00",
      resolved_at: "2026-11-28T00:16:00",
      resolved_kind: "redo",
      resolved_operation_id: "op-1905",
    },
    latest_waiting_response: {
      request_id: "req-1905",
      kind: "redo",
      comment: "動画の順番が逆だったので直してほしい",
      resolved_at: "2026-11-28T00:16:00",
    },
    work_availability: null,
    queue_excluded: false,
    queue_cleanup_candidate: false,
    queue_cleanup_hold: false,
    permanent_mission: false,
    homework_default: false,
    priority: "高",
    rank: 9,
    rank_locked: false,
    rank_restore_pending: false,
    status_note: null,
    deliverable_label: null,
    deliverable_url: null,
    next_step: "動画を見て相談する\n1. 動画を見る\n2. 相談する",
    report: "直した動画を確認した。問題なし。",
    report_updated_at: "2026-11-28T00:50:00",
    people: "はなちゃん",
    deadline: null,
    start_at: null,
    end_at: null,
    est_start_at: null,
    est_end_at: null,
    updated_at: "2026-11-28T00:50:00",
    content_updated_at: "2026-11-28T00:50:00",
    subtasks: [
      makeSub(),
      makeSub({ id: 12, title: "直した動画を確認する", done: true }),
    ],
    files: [
      {
        id: 5,
        name: "相談メモ.pdf",
        url: "https://example.invalid/memo.pdf",
        size_bytes: 1234,
        expires_at: null,
        created_at: "2026-11-28T00:10:00",
      },
    ],
    subtask_count: 2,
    subtask_done_count: 1,
    has_report: true,
    live_subtasks: [],
    sub_range_start: null,
  };
  return { ...item, ...overrides } as unknown as SummaryItem;
}

function renderDetail(item: SummaryItem): string {
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: spaceQueryClient },
      createElement(QueueDetail, {
        item,
        now: NOW,
        onEdit: () => {},
      }),
    ),
  );
}

describe("詳細の構成順（item 69 subtask 1905、D1）", () => {
  test("タイトル → 次 → 確認結果 → サブタスク → 成果物 → 結果報告の順に並ぶ", () => {
    const html = renderDetail(makeItem());
    const idx = (needle: string) => {
      const i = html.indexOf(needle);
      expect(i).toBeGreaterThanOrEqual(0);
      return i;
    };
    const title = idx("学習系まとめの詳細");
    const next = idx(">次<");
    const result = idx("やり直し");
    const comment = idx("動画の順番が逆だったので直してほしい");
    const subs = idx("サブタスク");
    const files = idx("成果物ファイル 1件");
    const report = idx("結果報告");
    expect(title).toBeLessThan(next);
    expect(next).toBeLessThan(result);
    expect(result).toBeLessThan(comment);
    expect(comment).toBeLessThan(subs);
    expect(subs).toBeLessThan(files);
    expect(files).toBeLessThan(report);
  });

  test("旧「確認依頼：完了（…）」の行は出ない（確認結果ブロックへ統合）", () => {
    const html = renderDetail(makeItem());
    expect(html).not.toContain("確認依頼：完了");
    expect(html).not.toContain("確認依頼：応答待ち");
    expect(html).not.toContain("確認依頼：処理中");
    // 確認結果ブロック自体は aria-label で1か所だけ出る。
    expect((html.match(/aria-label="確認結果"/g) ?? []).length).toBe(1);
  });

  test("確認結果ブロック：チップ＋コメント全文＋日時＋取り消しリンク", () => {
    const html = renderDetail(makeItem());
    // チップ「やり直し・44分前」（NOW と解決時刻は同じローカル
    // 解釈のため、VM のタイムゾーンによらず 44分前になる）。
    expect(html).toContain("やり直し・44分前");
    // 本人のコメント全文。
    expect(html).toContain("動画の順番が逆だったので直してほしい");
    // 日時（小さく）：解決時刻の絶対表示。
    expect(html).toContain("11/28 00:16 に応答");
    // 「応答を取り消す」は小さなテキストリンク（枠線ピルではない）。
    // ボタン文面の出現（aria-label 内の同文ではなくタグ間の文面）
    // から直前の <button タグを切り出して class を見る。
    expect(html).toContain("応答を取り消す");
    const btnText = html.indexOf(">応答を取り消す<");
    expect(btnText).toBeGreaterThan(0);
    const btnTag = html.slice(html.lastIndexOf("<button", btnText), btnText);
    expect(btnTag).toContain("underline");
    expect(btnTag).not.toContain("rounded-full");
  });

  test("コメントは同じ request_id の応答のものだけを使う", () => {
    const html = renderDetail(
      makeItem({
        latest_waiting_response: {
          request_id: "req-older",
          kind: "redo",
          comment: "古い依頼へのコメント",
          resolved_at: "2026-11-27T10:00:00",
        },
      }),
    );
    // チップ（最新の解決）は出るが、古い依頼のコメントは出ない。
    expect(html).toContain("やり直し・");
    expect(html).not.toContain("古い依頼へのコメント");
  });

  test("応答が無ければ確認結果ブロックは出ない", () => {
    const awaiting = renderDetail(
      makeItem({
        waiting_lifecycle: {
          stage: "awaiting_response",
          request_id: "req-1905",
          kind: "confirmation",
          created_at: "2026-11-28T00:00:00",
          resolved_at: null,
          resolved_kind: null,
          resolved_operation_id: null,
        },
        latest_waiting_response: null,
      }),
    );
    expect(awaiting).not.toContain('aria-label="確認結果"');
    const none = renderDetail(
      makeItem({ waiting_lifecycle: null, latest_waiting_response: null }),
    );
    expect(none).not.toContain('aria-label="確認結果"');
  });

  test("サブタスクの数字は見出し横に小さく「1/2 完了」", () => {
    const html = renderDetail(makeItem());
    expect(html).toContain("1/2 完了");
    // 旧40pxの特大カウンタには戻さない（数字は14pxの小さい版）。
    expect(html).not.toContain("font-size:40px");
  });
});

describe("成果物ファイル行（item 69 subtask 1905、D1）", () => {
  test("「削除」は常時出さず、カード内の「…」に移す（描画）", () => {
    const html = renderDetail(makeItem());
    // ダウンロードは主役として残る。
    expect(html).toContain("ダウンロード");
    // 「…」操作ボタンはファイルごとに出る。
    expect(html).toContain("の操作を開く");
    // メニューを開く前は「削除」の文字は出ない。
    expect(html).not.toContain("削除");
  });

  test("「…」メニューには削除＋確認がある（ソース）", () => {
    expect(appSource).toContain("の操作を開く");
    expect(appSource).toContain("このファイルを削除しますか？");
    expect(appSource).toContain("の登録の削除を確定する");
    // 旧：行に常時出ていた即削除ボタンは無い（押してすぐ消す
    // onClick={() => remove.mutate(f.id)} の形が残っていない）。
    expect(appSource).not.toContain("onClick={() => remove.mutate(f.id)}");
  });

  test("ファイル行は境界のはっきりしたカード（CSS）", () => {
    const themeSource = readFileSync(
      join(import.meta.dir, "theme.css"),
      "utf8",
    );
    expect(themeSource).toContain(".vis-file-row {");
    expect(themeSource).toContain("border: 1px solid var(--border);");
  });
});

describe("確認結果ブロックの処理中／完了の区別（item 69 subtask 2213、D1レビュー指摘2）", () => {
  // 確認結果ブロックの section だけを切り出す（ヘッダーの「確認1」
  // バッジ等、他のオレンジ使用と混ざらないようにする）。
  function resultSection(html: string): string {
    const start = html.indexOf('aria-label="確認結果"');
    expect(start).toBeGreaterThanOrEqual(0);
    const end = html.indexOf("</section>", start);
    expect(end).toBeGreaterThan(start);
    return html.slice(start, end);
  }

  function processingItem(): SummaryItem {
    return makeItem({
      waiting_lifecycle: {
        stage: "processing",
        request_id: "req-1905",
        kind: "confirmation",
        created_at: "2026-11-28T00:00:00",
        resolved_at: "2026-11-28T00:16:00",
        resolved_kind: "redo",
        resolved_operation_id: "op-1905",
      },
    });
  }

  test("処理中はチップに「処理中」が付き、完了とは表示が違う", () => {
    const processing = renderDetail(processingItem());
    expect(processing).toContain("やり直し・44分前・処理中");
    expect(processing).toContain("応答を受け付け、処理中です。");
    const completed = renderDetail(makeItem());
    expect(completed).toContain("やり直し・44分前");
    expect(completed).not.toContain("処理中");
    expect(completed).not.toContain("応答を受け付け、処理中です。");
  });

  test("完了した結果のチップにオレンジ系の色は使わない", () => {
    // 解決済みの結果は過去の記録で、オレンジ＝本人の対応が必要の
    // 色の役割と整合しないため。処理中のチップは緑系（--working-ink）。
    const completedSection = resultSection(renderDetail(makeItem()));
    expect(completedSection).not.toContain("waiting-chip-bg");
    expect(completedSection).not.toContain("waiting-deep");
    const processingSection = resultSection(renderDetail(processingItem()));
    expect(processingSection).not.toContain("waiting-chip-bg");
    expect(processingSection).not.toContain("waiting-deep");
    expect(processingSection).toContain("var(--working-ink)");
  });

  test("WaitingResultBlock のソースにオレンジ系トークンが残っていない", () => {
    const block = appSource.slice(
      appSource.indexOf("function WaitingResultBlock"),
      appSource.indexOf("function QueueCleanupDisplay"),
    );
    expect(block).not.toContain("--waiting-chip-bg");
    expect(block).not.toContain("--waiting-deep");
  });

  test("コメントが無ければコメント段落は出ない（ブロック自体は出る）", () => {
    const noComment = renderDetail(
      makeItem({ latest_waiting_response: null }),
    );
    expect(noComment).toContain('aria-label="確認結果"');
    expect(noComment).not.toContain("動画の順番が逆だったので直してほしい");
    const emptyComment = renderDetail(
      makeItem({
        latest_waiting_response: {
          request_id: "req-1905",
          kind: "redo",
          comment: "   ",
          resolved_at: "2026-11-28T00:16:00",
        },
      }),
    );
    expect(emptyComment).toContain('aria-label="確認結果"');
    // 空白だけのコメントではコメント段落（whitespace-pre-wrap の
    // <p>）はブロック内に出ない。
    expect(resultSection(emptyComment)).not.toContain("whitespace-pre-wrap");
  });
});
