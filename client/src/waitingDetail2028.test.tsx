// 対応待ち詳細の見た目修正（item 69 subtask 2028、くろにゃん処方①〜④）。
// 仕様の正は consult_kuronyan_waiting_detail_20261130.md。
// - ①「次」の手順文：15px／行間1.6／項目間8px・番号ぶら下げ、
//   紫と「次」見出しは廃止。「OKなら済」はボタン直上に小さく。
//   項目は splitWaitingProcedure で1回だけ分け、ブロックで渡す。
// - ②サブタスク行：上段はグリップ・チェック・顔・タイトルのみ、
//   操作はタップで下段へ展開（高さ44以上、削除は右端・赤文字、
//   1件だけの時は▲▼を無効化）。入力欄は横いっぱい＋「追加」は
//   欄の右内側、「詳細」はその下。
// - ③重なり整理：「…」は展開時ヘッダーの右上1個に集約（前へ／
//   後ろへ／編集もここへ）。タイトル下の切れた副題は消し、案件名
//   の全文は「くわしい情報」に残す。特大の 0/1 と空バーは消し、
//   「サブタスク 0/1 ›」の開閉行1つにする。
// - ④色と余白：背景 #11100F・カード #1F1C1A・補足 #A89F97
//   （ダーク）。カード内側は左右16・上12、まとまりの間は20。
//   点線と細かい仕切り線は廃止し、残す線はボタンの上の1本だけ。
//   ライフサイクルは線なしで小さく。
// 行の展開は useState のため、②の描画そのものはソース文面で
// 確認する（W1・W2 と同じ扱い）。①③④の描画は直接描画で確認する。
// 【subtask 2042、本人の実機「やり直し」】④の色だけ差し戻し：
// 画面専用のダーク処方色（#11100F／#1F1C1A／#A89F97 と
// --waiting-detail-* トークン、確認タブ限定の背景分岐、手順文の
// ダーク色 #F2EDE8）は全廃し、2028 以前の元の配色（ボード従来の
// オレンジ基調テーマ）に戻した。①〜④の構造は維持する。
// 【subtask 2051、本人の実機「やり直し」2回目】2042 の戻し先
// （通常カード面 --surface＋--card-grad）はテーマ相対で、
// ダークでは #171a23＋濃紺グラデーションになり「元のオレンジ」
// にならなかった（実機で「確認カード黒いまま」）。本人の言う
// 元のオレンジは確認依頼カード（ヒーロー、§4.2）の地
// --waiting-grad のことなので、.vis-waiting-card の地を
// --waiting-grad へ戻し、内部変数も .vis-hero-card と同じ
// 白系へ寄せた。クラス名と①〜④の構造は維持する。
// サブタスク行の横詰め解消は、くろにゃんのレイアウト処方
// （2026-12-01 取得）で実施した：通常行は「チェック（44px欄）・
// タイトル（通常2行まで、開くと全文）・顔と名前（タイトル下に
// 1行、折り返し禁止・末尾省略）」だけ。コピー／編集／削除は行
// タップで下に開くインライン展開（同時に1行だけ、ボタン44px
// 以上、削除は右端に離して確認を挟む）。グリップと▲▼は見出し
// の「並べ替え」を押した時だけ（その間チェックはグリップに
// 差し替え、行タップ展開は停止、「完了」で戻す。未完了1件なら
// 並べ替えボタン自体を出さない）。追加は一覧末尾の「＋追加」
// （中に「詳細」も残す）。SubtaskList と QueueDetail の両方に
// 適用する。②の上段／下段の形はこの処方で置き換えた。
// 【subtask 2042、統合案（debate_final_plan_20261201）の追加分】
// 作業中の強調は顔の緑リング（PersonAvatar lime の box-shadow、
// 行寸法不変）＋「作業中」文字だけ（緑点なし、顔は全行22pxで
// 統一）。並べ替えモード中と失敗記録パネル表示中はインライン
// 展開を開かない（排他）。
// 【subtask 2042、あいすたん完成品レビューの差し戻し修正】
// ①「＋追加」フォームに閉じる導線が無く開いたら閉じられなかっ
// た → フォーム内に「閉じる」を置き、追加成功時も閉じる（掲載
// できなかった理由がある時だけ開いたまま）。②行タップの当た
// り判定がタイトル文字だけで、顔＋名前の行が button の外だっ
// た → 顔＋名前行（SubtaskPeopleLine）も button の内側へ。
// ③並べ替えボタンに失敗記録パネル表示中の排他が無く、モード
// 中に未完了が1件以下になると「完了」ごと消えた → 条件を
// 「(件数 > 1 || モード中) && pendingDoneId == null」へ。
// ④QueueDetail の描画テストと PersonAvatar の画像分岐の担保
// を追加。
// 【item 69 subtask 1881、W3：サブタスク表示の整理】2042 の形を
// さらに整理した：通常行は状態の印（✓／○）＋タイトル（2行まで）
// ＋担当アイコンだけ（名前の文字は出さない）、最低44px。見出し右
// の「編集」を押した間だけチェック操作・グリップ・▲▼・追加欄と
// 「追加」ボタンを出す（編集モード）。各行のコピー／編集／削除は
// 44px角の「…」メニューへ移す。進捗は「0/1」と高さ4pxの細いバー
// 1本（対応待ち詳細の開閉行の下にも付ける）。一覧は初期折りたたみ
// （対応待ち詳細は showSubs=false が既定で、QueueDetail は作業用の
// 展開詳細のため折りたたみを付けない判断。記録は
// sub1881_work_20261202.md）。行タップで開くのは補足の表示だけに
// し、操作ボタンは展開の中から外した。
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClientProvider } from "@tanstack/react-query";
import { spaceQueryClient } from "@hatch/space-sdk/client";
import {
  ItemCard,
  QueueDetail,
  SubtaskList,
  WaitingProcedureText,
} from "./App";
import type { Item, SummaryItem } from "./App";
import { NextStepList } from "./inbox/NextStepList";
import { splitWaitingProcedure } from "./nextStepSteps";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");
const themeSource = readFileSync(
  join(import.meta.dir, "theme.css"),
  "utf8",
);
const nextStepListSource = readFileSync(
  join(import.meta.dir, "inbox", "NextStepList.tsx"),
  "utf8",
);

// CSS のルールブロックを、セレクタ位置から波括弧の深さを数えて
// 切り出す（subtask 2051、ふーたんレビュー指摘3）。従来の
// indexOf("\n}", …) 方式は、閉じ括弧のインデントや改行位置など
// 書式が変わると終端を取り違えるため、この方式へ寄せる。
function cssRuleBlock(source: string, selector: string): string {
  const start = source.indexOf(selector);
  expect(start).toBeGreaterThanOrEqual(0);
  const open = source.indexOf("{", start);
  expect(open).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`ルールブロックが閉じていません: ${selector}`);
}

const NOW = new Date("2026-11-28T01:00:00+09:00");

function makeItem(overrides: Partial<SummaryItem> = {}): SummaryItem {
  const item = {
    id: 78,
    category: "UI改修",
    title: "進捗ボード UI改善",
    status: "対応待ち",
    waiting_request_id: null,
    waiting_request: null,
    waiting_listed: true,
    waiting_lifecycle: {
      stage: "awaiting_response",
      created_at: "2026-11-28T00:00:00",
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
    next_step:
      "実機で表示を確認する\n1. 問題なければOK\nOKなら「済」を押してください",
    report: null,
    report_updated_at: null,
    people: "はなちゃん",
    deadline: null,
    start_at: null,
    end_at: null,
    est_start_at: null,
    est_end_at: null,
    updated_at: "2026-11-28T00:30:00",
    content_updated_at: "2026-11-28T00:00:00",
    subtasks: [],
    files: [],
    subtask_count: 0,
    subtask_done_count: 0,
    has_report: false,
    live_subtasks: [],
    sub_range_start: null,
  };
  return { ...item, ...overrides } as unknown as SummaryItem;
}

function renderItemCard(item: SummaryItem, extra: object = {}) {
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: spaceQueryClient },
      createElement(ItemCard, {
        item,
        now: NOW,
        onEdit: () => {},
        activityMap: new Map(),
        ...extra,
      }),
    ),
  );
}

describe("処方①：NextStepList の waiting バリアント", () => {
  test("15px・行間1.6・項目間8px・番号ぶら下げで出る", () => {
    const { blocks } = splitWaitingProcedure(
      "1. タブを開く\n2. カードを見る",
    );
    const html = renderToStaticMarkup(
      createElement(NextStepList, {
        blocks,
        linkify: true,
        variant: "waiting",
      }),
    );
    expect(html).toContain("text-[15px]");
    expect(html).toContain("leading-[1.6]");
    expect(html).toContain("gap-[8px]");
    expect(html).toContain("w-5");
    expect(html).toContain("vis-waiting-steps");
    expect(html).toContain("1.");
    expect(html).toContain("タブを開く");
    // 既定（W2）の寸法ではない。
    expect(html).not.toContain("text-[14px]");
    expect(html).not.toContain("gap-[10px]");
  });

  test("既定バリアントは W2 の寸法のまま", () => {
    const { blocks } = splitWaitingProcedure(
      "1. タブを開く\n2. カードを見る",
    );
    const html = renderToStaticMarkup(
      createElement(NextStepList, { blocks, linkify: true }),
    );
    expect(html).toContain("text-[14px]");
    expect(html).toContain("gap-[10px]");
    expect(html).not.toContain("vis-waiting-steps");
  });
});

describe("処方①：WaitingProcedureText（bare）", () => {
  test("「次」見出しと紫が出ず、手順だけが出る", () => {
    const { blocks } = splitWaitingProcedure(
      "1. タブを開く\n2. カードを見る",
    );
    const html = renderToStaticMarkup(
      createElement(WaitingProcedureText, {
        text: "1. タブを開く\n2. カードを見る",
        blocks,
      }),
    );
    expect(html).not.toContain(">次<");
    expect(html).not.toContain("var(--next)");
    expect(html).toContain("タブを開く");
    expect(html).toContain("vis-waiting-steps");
  });

  test("blocks を渡すと OK 行はリストに出ない", () => {
    const { blocks } = splitWaitingProcedure(
      "1. タブを開く\nOKなら「済」を押してください",
    );
    const html = renderToStaticMarkup(
      createElement(WaitingProcedureText, {
        text: "1. タブを開く\nOKなら「済」を押してください",
        blocks,
      }),
    );
    expect(html).toContain("タブを開く");
    expect(html).not.toContain("OKなら");
  });
});

describe("処方①：対応待ちカードの「OKなら済」", () => {
  test("展開したカードで OK 行がボタンの直上に小さく出る", () => {
    const item = makeItem();
    const html = renderItemCard(item, {
      compact: true,
      expandedOverride: true,
      onExpandedChange: () => {},
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    // 手順リストには OK 行が無い（WaitingProcedureText 側）。
    expect(html).toContain("問題なければOK");
    // OK 行はカード内に1回だけ、仕切り線の内側・ボタン（✓ 済み）の直上。
    // 【再レビュー修正】外に置くと mt-5 border-t pt-3 が間に挟まって
    // ボタンから30px超離れるため、線より後ろ・ボタンより前を描画で見る。
    expect(html).toContain("OKなら「済」を押してください");
    const dividerAt = html.indexOf(
      "mt-5 border-t border-[var(--border)] pt-3",
    );
    const okLineAt = html.indexOf("OKなら「済」を押してください");
    const doneAt = html.indexOf("✓ 済み");
    expect(dividerAt).toBeGreaterThanOrEqual(0);
    expect(okLineAt).toBeGreaterThan(dividerAt);
    expect(doneAt).toBeGreaterThan(okLineAt);
    // OK 行とボタンの間は確認エリアだけで、仕切り線は挟まらない。
    expect(html.slice(okLineAt, doneAt)).toContain("vis-confirm-area");
    expect(html.slice(okLineAt, doneAt)).not.toContain("border-t ");
    // OK 行の直上表示は小さい文字で、手順リストの ol の後ろにある。
    expect(html).toContain("vis-waiting-steps mb-1 text-xs");
    expect(html.indexOf("</ol>")).toBeLessThan(okLineAt);
    // 「次」見出しは出ない。
    expect(html).not.toContain('class="block font-bold">次</span>');
  });

  test("畳んだカードでは手順が1項目と数えられる（OK 行は数えない）", () => {
    const item = makeItem();
    const html = renderItemCard(item, {
      compact: true,
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    expect(html).toContain("確認手順（1項目）");
    expect(html).not.toContain("問題なければOK");
  });
});

describe("処方①：色（テーマ別）", () => {
  test("【subtask 2042】両テーマとも通常の文字色（ダーク専用色は廃止）", () => {
    expect(themeSource).toContain(".vis-waiting-steps");
    expect(themeSource).not.toContain("color: #f2ede8");
    expect(nextStepListSource).toContain("vis-waiting-steps");
    // bare 分岐は NextStepList の waiting バリアントを描く（紫なし）。
    expect(appSource).toContain(
      '<NextStepList blocks={user} linkify={linkify} variant="waiting" />',
    );
  });
});

describe("処方②：サブタスク行の展開式（ソース）", () => {
  test("expandableRows は対応待ち詳細だけ（行レイアウトは subtask 2042 で統一）", () => {
    expect(appSource).toContain("expandableRows={compact}");
    expect(appSource).not.toContain("expandableRows={true}");
    expect(appSource).toContain("expandableRows?: boolean;");
  });

  test("タイトルボタンで下段がタップで開く（subtask 2042 で単一開閉へ）", () => {
    expect(appSource).toContain("サブタスク「${s.title}」の詳しい情報を");
    expect(appSource).toContain("onClick={() => toggleRowOpen(s.id)}");
    // 開くのは一度に1行だけ（openRowId の単一管理）。
    expect(appSource).toContain("{openRowId === s.id && !editMode && pendingDoneId == null && (");
    expect(appSource).toContain(
      "const [openRowId, setOpenRowId] = useState<number | null>(null);",
    );
    // 【item 69 subtask 1881、W3】下段は補足の表示だけ。操作ボタン
    // は右端の「…」メニューへ移したため、展開の中には無い。
    const openIdx = appSource.indexOf(
      "{openRowId === s.id && !editMode && pendingDoneId == null && (",
    );
    const openBlock = appSource.slice(openIdx, openIdx + 600);
    expect(openBlock).toContain("{subMeta(s)}");
    expect(openBlock).not.toContain("CopyButton");
    expect(openBlock).not.toContain("startEditing(s)");
  });

  test("「…」メニューのボタンは高さ44以上、削除は確認を挟む", () => {
    expect(appSource).toContain("min-h-11 min-w-11");
    // メニュー項目は44px以上の行ボタン。
    expect(appSource).toContain(
      'className="block min-h-11 w-full px-3 py-2.5 text-left text-sm font-bold text-[var(--text)]"',
    );
    // 削除はメニューの中で確認を挟む（旧・展開下段の右端ボタンから移設）。
    expect(appSource).toContain("このサブタスクを削除しますか？");
    // 旧・展開下段の右端ボタン（ml-auto の削除ボタン）は無い。
    expect(appSource).not.toContain(
      'className="ml-auto flex min-h-11 items-center rounded-md px-3 text-xs font-bold"',
    );
  });

  test("「編集」ボタンは件数に関わらず出る（item 69 subtask 1881、W3）", () => {
    // 【W3】チェック操作・グリップ・▲▼・追加欄は編集モードの間だけ
    // 出すため、ボタン自体は未完了の件数に関わらず出す（1件でも
    // 0件でも、チェックや追加に入る導線として要る）。旧・並べ替え
    // ボタンは未完了2件以上でしか出なかった（movableCount による
    // 条件付けは廃止）。
    expect(appSource).not.toContain("movableCount");
    expect(appSource).not.toContain("サブタスクの並べ替えを始める");
    expect(appSource).not.toContain("サブタスクの並べ替えを終える");
    // 編集ボタンの条件は「編集中でも失敗記録パネル表示中でもない」
    // だけ（件数条件は無い）。
    expect(appSource).toContain("const editButton =");
    expect(appSource).toContain("editingId == null && pendingDoneId == null ? (");
    expect(appSource).toContain("サブタスクの編集を始める");
    expect(appSource).toContain("サブタスクの編集を終える");
    expect(appSource).toContain("{editMode ? \"完了\" : \"編集\"}");
  });

  test("入力欄は横いっぱい、「追加」は欄の右内側、「詳細」はその下", () => {
    expect(appSource).toContain(
      'className="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 pr-20 text-sm text-[var(--text)]"',
    );
    expect(appSource).toContain(
      'className="absolute inset-y-1 right-1 rounded-md px-3 text-sm font-bold disabled:opacity-40 vis-btn-primary"',
    );
  });
});

describe("処方③：「…」の集約", () => {
  test("展開時はヘッダーの「…」だけ、畳んだ時はタイトル行の ⋯ だけ", () => {
    const item = makeItem();
    const expandedHtml = renderItemCard(item, {
      compact: true,
      expandedOverride: true,
      onExpandedChange: () => {},
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    // 展開時：ヘッダーの「…」（その他の操作）が1個だけ。
    expect(expandedHtml).toContain('aria-label="その他の操作"');
    expect(expandedHtml).not.toContain("の操作を開く");
    const collapsedHtml = renderItemCard(item, {
      compact: true,
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    // 畳んだ時：タイトル行の ⋯ が唯一の「…」。
    expect(collapsedHtml).toContain("の操作を開く");
    expect(collapsedHtml).not.toContain('aria-label="その他の操作"');
  });

  test("ヘッダーのメニューに前へ／後ろへ／編集がある（ソース）", () => {
    // メニュー項目は useState のためソース文面で確認する。ヘッダー
    // の「…」ボタンからメニューの閉じまでを切り出す（検証タブの
    // 別メニューは含まない）。
    const start = appSource.indexOf('aria-label="その他の操作"');
    const end = appSource.indexOf(
      "                </div>\n              </>\n            )}",
      start,
    );
    const menu = appSource.slice(start, end);
    // 確認用にコピー＋前へ／後ろへ／編集の4項目。
    expect((menu.match(/role="menuitem"/g) ?? []).length).toBe(4);
    expect(menu).toContain("確認用にコピー");
    expect(menu).toContain("前へ");
    expect(menu).toContain("後ろへ");
    expect(menu).toContain("編集");
    expect(menu).toContain('onClick={() => moveRank.mutate("up")}');
    expect(menu).toContain('onClick={() => moveRank.mutate("down")}');
    // 前へ／後ろへは送信中のときだけ無効（操作シートと同じ条件。
    // 先頭／末尾・順番固定の条件は元々無い）。
    expect(
      (menu.match(/disabled=\{moveRank\.isPending\}/g) ?? []).length,
    ).toBe(2);
  });
});

describe("処方③：タイトル下の副題", () => {
  test("切れた副題は出ず、案件名の全文は「くわしい情報」に残る", () => {
    const item = makeItem();
    const html = renderItemCard(item, {
      compact: true,
      expandedOverride: true,
      onExpandedChange: () => {},
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    // 副題の truncate span が無い。
    expect(html).not.toContain("block truncate text-xs");
    // 「くわしい情報」の折りたたみはある。
    expect(html).toContain("くわしい情報");
    // ソース：案件名の全文は WaitingDetailMeta にある。
    expect(appSource).toContain("案件名：{item.title}");
    expect(appSource).not.toContain("titleText !== item.title");
  });
});

describe("処方③：サブタスクの開閉行", () => {
  test("対応待ち詳細では「サブタスク 0/1 ›」＋4pxの細いバー（W3）", () => {
    const item = makeItem({ subtask_count: 1, subtask_done_count: 0 });
    const html = renderItemCard(item, {
      compact: true,
      expandedOverride: true,
      onExpandedChange: () => {},
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    expect(html).toContain("サブタスク 0/1");
    expect(html).toContain("サブタスク（0/1）");
    // 【item 69 subtask 1881、W3】開閉行の下に「0/1」と高さ4pxの
    // 細いバー1本を残す（統合決定）。特大の数字は出ない。
    expect(html).toContain('role="progressbar"');
    expect(html).toContain("サブタスク進捗 0/1");
    expect(html).not.toContain("vis-num");
    expect(html).not.toContain("font-size:40");
    expect(html).not.toContain("▸ サブタスクを表示");
    expect(html).not.toContain("▾ サブタスクを隠す");
  });

  test("キュー詳細では従来どおり特大の 0/1 とバーが出る", () => {
    const item = makeItem({ subtask_count: 1, subtask_done_count: 0 });
    const html = renderItemCard(item, {});
    expect(html).toContain("vis-num");
    expect(html).toContain("▸ サブタスクを表示");
  });
});

describe("処方④：色と余白", () => {
  test("【subtask 2042／2051】ダーク処方色は全廃し、カードの地は元のオレンジ（--waiting-grad）", () => {
    // 画面専用トークンはテーマにもアプリにも残っていない。
    expect(themeSource).not.toContain("--waiting-detail-");
    expect(appSource).not.toContain("--waiting-detail-");
    expect(themeSource).not.toContain("#11100f");
    expect(themeSource).not.toContain("#1f1c1a");
    expect(themeSource).not.toContain("#a89f97");
    // 手順文のダーク専用色 #F2EDE8 も廃止（両テーマとも通常色）。
    expect(themeSource).not.toContain("#f2ede8");
    // 【subtask 2051】カードの地は確認依頼カード（ヒーロー、
    // §4.2）と同じ --waiting-grad（元のオレンジ）。通常カード面
    // （--surface＋--card-grad）はダークで濃紺になるため使わない。
    // 内部変数もヒーローと同じ白系へ寄せ、文字は白で成立させる。
    const cardBlock = cssRuleBlock(themeSource, ".vis-waiting-card {");
    expect(cardBlock).toContain("background: var(--waiting-grad);");
    expect(cardBlock).toContain("--text: #ffffff;");
    expect(cardBlock).not.toContain("--card-grad");
    expect(cardBlock).not.toContain("background: var(--surface);");
  });

  test("ヒーローカードの内側は左右16・上12", () => {
    const item = makeItem();
    const html = renderItemCard(item, {
      compact: true,
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    expect(html).toContain("px-4 pb-5 pt-3");
    expect(html).not.toContain(
      'vis-waiting-card rounded-[var(--radius-lg)] p-5',
    );
  });

  test("細かい仕切り線が無く、残る線はボタンの上の1本だけ", () => {
    const item = makeItem();
    const html = renderItemCard(item, {
      compact: true,
      expandedOverride: true,
      onExpandedChange: () => {},
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    expect(html).not.toContain("border-dashed");
    expect(html).not.toContain("border-y");
    // ボタンの上の線が1本だけある。
    const borderT = (html.match(/border-t /g) ?? []).length;
    expect(borderT).toBe(1);
    expect(html).toContain("mt-5 border-t border-[var(--border)] pt-3");
  });

  test("ライフサイクルの段は線なしで小さい（ソース）", () => {
    expect(appSource).toContain(
      'className="vis-lifecycle mt-2 flex items-center py-1"',
    );
    expect(appSource).not.toContain(
      'className="vis-lifecycle mt-2 flex items-center border-y',
    );
  });

  test("ヘッダーの下境界が無い（ソース）", () => {
    expect(appSource).not.toContain(
      "mb-3 flex h-14 items-center justify-between border-b",
    );
  });
});

describe("守ること：触らない範囲", () => {
  test("一覧の回答ボタン（済み／やり直し）の寸法・比率は変わらない", () => {
    // 【item 69 subtask 1882、W4】詳細側の回答バーは固定バー
    // （52px・角丸12px・文字16px・幅 やり直し4：済み6）へ変わった
    // ため、この固定は一覧カードのインラインの並びだけを守る。
    // 44px・均等幅・丸ピル・15px の文字列が残っていること。
    expect(appSource).toContain("vis-confirm-area");
    expect(appSource).toContain(
      '"vis-redo-btn min-h-[44px] flex-1 rounded-full px-3 text-[15px] font-extrabold disabled:opacity-50"',
    );
    expect(appSource).toContain(
      '"vis-done-btn min-h-[44px] flex-1 rounded-full px-3 text-[15px] font-extrabold disabled:opacity-50"',
    );
  });

  test("キュー詳細の「次」は従来のまま（bare を付けない）", () => {
    expect(appSource).toContain(
      '        <NextStepText\n          text={detailNextText}\n          linkify\n          className="mt-1.5 text-sm leading-snug"',
    );
    expect(appSource).not.toContain(
      "text={detailNextText}\n          linkify\n          bare",
    );
  });
});

// 【再レビュー修正】あいすたんの差し戻し指摘の穴をふさぐ。
describe("再レビュー修正：サブタスク 0 件でも追加フォームに到達できる", () => {
  test("0 件のときも「サブタスク 0/0 ›」の開閉行が出る", () => {
    const item = makeItem(); // subtask_count: 0（既定）
    const html = renderItemCard(item, {
      compact: true,
      expandedOverride: true,
      onExpandedChange: () => {},
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    expect(html).toContain("サブタスク 0/0");
    expect(html).toContain("サブタスク（0/0）を表示");
    expect(html).not.toContain("▸ サブタスクを表示");
  });

  test("サブタスク 0 件の SubtaskList にも追加への導線（「編集」）がある", () => {
    const emptyItem = {
      id: 78,
      title: "進捗ボード UI改善",
      status: "対応待ち",
      rank: 1,
      rank_restore_pending: false,
      subtasks: [],
    } as unknown as Item;
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: spaceQueryClient },
        createElement(SubtaskList, {
          item: emptyItem,
          activityMap: new Map(),
          now: NOW,
          hideAggregateHeader: true,
          expandableRows: true,
        }),
      ),
    );
    // 【item 69 subtask 1881、W3】追加欄は編集モードの間だけ出す
    // ため、0件でも「編集」ボタンがあり、通常時は「＋追加」は出ない
    // （到達可能性は「編集」ボタンで担保する）。
    expect(html).toContain("サブタスクの編集を始める");
    expect(html).toContain("編集");
    expect(html).not.toContain("＋追加");
    expect(html).not.toContain("へのサブタスク追加を開く");
    expect(html).not.toContain("サブタスクを追加（例：資料を作る）");
  });
});

describe("【subtask 2042】背景の色分岐は全廃し、全タブ共通の地に戻した", () => {
  test("main に確認タブ限定の背景分岐は無い（ソース）", () => {
    const mainStart = appSource.indexOf("      <main");
    expect(mainStart).toBeGreaterThanOrEqual(0);
    const mainEnd = appSource.indexOf(">", mainStart);
    const mainTag = appSource.slice(mainStart, mainEnd);
    expect(mainTag).not.toContain('tab === "確認"');
    expect(mainTag).not.toContain("background");
    // 画面専用トークンへの参照自体がアプリ側に残っていない。
    expect(appSource).not.toContain("--waiting-detail-");
  });

  test("最外枠の地と上端セーフエリアは 2028 以前の形（ソース）", () => {
    const outerStart = appSource.indexOf(
      'className="min-h-screen bg-[var(--bg)]"',
    );
    expect(outerStart).toBeGreaterThanOrEqual(0);
    const outerWindow = appSource.slice(outerStart, outerStart + 2500);
    // 全タブ共通のグラデーションで、分岐は無い。
    expect(outerWindow).toContain(
      'style={{ backgroundImage: "var(--bg-grad)" }}',
    );
    expect(outerWindow).not.toContain('tab === "確認"');
    // 上端のセーフエリアは常に var(--bg)。
    expect(outerWindow).toContain(
      '<SafeAreaTopScrim backgroundColor="var(--bg)" />',
    );
  });
});

describe("【item 69 subtask 1881、W3】サブタスク行（2042 の処方を整理）", () => {
  function makeSub(overrides: object = {}) {
    return {
      id: 11,
      title: "確認サブタスク",
      done: false,
      people: "ひろむ",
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
  function renderSubtaskList(subtasks: object[]) {
    const item = {
      id: 78,
      title: "進捗ボード UI改善",
      status: "対応待ち",
      rank: 1,
      rank_restore_pending: false,
      subtasks,
    } as unknown as Item;
    return renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: spaceQueryClient },
        createElement(SubtaskList, {
          item,
          activityMap: new Map(),
          now: NOW,
          hideAggregateHeader: true,
          expandableRows: true,
        }),
      ),
    );
  }

  test("通常行は状態の印＋タイトル（2行まで）＋担当アイコンだけ（描画）", () => {
    const html = renderSubtaskList([
      makeSub(),
      makeSub({ id: 12, title: "もう1件のサブタスク", sort_order: 1 }),
    ]);
    // 左は44pxの状態の印（未完了は○）、残りは本文。
    expect(html).toContain("w-11");
    expect(html).toContain("○");
    // 通常時はチェック操作は出ない（チェックボックス自体が無い）。
    expect(html).not.toContain('type="checkbox"');
    // タイトルは通常2行まで。
    expect(html).toContain("line-clamp-2");
    // 担当アイコンはタイトル下の1行（22px）。名前の文字は出さず、
    // title（ホバー／長押し）で確認できる。
    expect(html).toContain("width:22px");
    expect(html).toContain('title="ひろむ"');
    expect(html).not.toContain("truncate");
    // 通常時はグリップ・▲▼・操作ボタン（コピー／編集／削除）は
    // 出ない。操作は各行の「…」と編集モードの中にある。
    expect(html).not.toContain("を掴んで並べ替え");
    expect(html).not.toContain("を前へ移動");
    expect(html).not.toContain("を後ろへ移動");
    expect(html).not.toContain("の確認用テキストをコピー");
    expect(html).not.toContain("を編集");
    expect(html).not.toContain("を削除");
    // 各行の右端に44px角の「…」がある。
    expect(html).toContain("の操作を開く");
    expect(html).toContain("h-11 w-11");
    // 追加欄は編集モードの間だけ。通常時は「＋追加」も出ない。
    expect(html).not.toContain("＋追加");
    // 見出し右の「編集」ボタンは出る（未完了2件）。
    expect(html).toContain("サブタスクの編集を始める");
  });

  test("未完了が1件だけでも「編集」ボタンは出る（描画）", () => {
    const html = renderSubtaskList([makeSub()]);
    expect(html).toContain("サブタスクの編集を始める");
    expect(html).not.toContain("＋追加");
  });

  test("編集モードの構造（ソース）", () => {
    // 【item 69 subtask 1881、W3】編集モードは SubtaskList に
    // 一本化し、QueueDetail は SubtaskList へ委譲する
    // （SubtaskList と QueueDetail で操作仕様を統一）。
    // QueueDetail 側の独自モード（subReorderMode）は廃止（2042 のまま）。
    expect(appSource).toContain(
      "const [editMode, setEditMode] = useState(false);",
    );
    expect(appSource).not.toContain("subReorderMode");
    expect(appSource).not.toContain("reorderMode");
    expect(appSource).toContain("<SubtaskList item={fullItem} now={now} />");
    // ▲▼はモードの間だけ右に出る。
    expect(appSource).toContain(
      "{editMode && !s.done && editingId !== s.id && (",
    );
    // モードの間は行タップの展開を止める。
    expect(appSource).toContain("{openRowId === s.id && !editMode && pendingDoneId == null && (");
    // チェック操作・グリップ・追加欄もモードの間だけ。追加は
    // editMode の中で「＋追加」から開く。
    expect(appSource).toContain("{editMode &&");
    expect(appSource).toContain("へのサブタスク追加を開く");
  });

  test("削除は「…」メニューの中で確認を挟む（ソース）", () => {
    expect(appSource).toContain("このサブタスクを削除しますか？");
    expect(appSource).toContain("onClick={() => setConfirmDeleteId(s.id)}");
    expect(appSource).toContain("を削除する");
    expect(appSource).toContain(
      "const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(",
    );
  });

  test("追加は編集モードの「＋追加」から開き、中に「詳細」が残る（ソース）", () => {
    expect(appSource).toContain(
      "const [addOpen, setAddOpen] = useState(false);",
    );
    expect(appSource).toContain("へのサブタスク追加を開く");
    expect(appSource).toContain("サブタスク追加の詳細欄を");
    // 【item 69 subtask 1881、W3】追加欄は編集モードの間だけ出す。
    expect(appSource).toContain("{editMode &&");
  });

  test("作業中の強調は緑リング＋「作業中」文字だけ、緑点なし（描画）", () => {
    const html = renderSubtaskList([
      makeSub({ start_at: "2026-11-27T10:00:00", paused_at: null }),
      makeSub({ id: 12, title: "もう1件のサブタスク", sort_order: 1 }),
    ]);
    // 作業中の行：顔（lime）に緑リング（box-shadow＝行寸法不変）。
    expect(html).toContain("box-shadow:0 0 0 2px var(--working)");
    // 「作業中」文字はタイトル下の行に出る。緑点（live-dot）は無い。
    expect(html).toContain("作業中");
    expect(html).not.toContain("live-dot");
    // 顔サイズは全行統一（22px）。大きい顔は出ない。
    expect(html).toContain("width:22px");
    expect(html).not.toContain("width:26px");
  });

  test("lime の緑リングは PersonAvatar の両描画にある（ソース）", () => {
    expect(
      (appSource.match(/boxShadow: "0 0 0 2px var\(--working\)"/g) ?? [])
        .length,
    ).toBeGreaterThanOrEqual(2);
  });

  test("失敗記録パネル表示中はインライン展開を開かない（排他・ソース）", () => {
    // 開く操作自体を止める。
    expect(appSource).toContain("if (pendingDoneId != null) return;");
    // 描画条件にも排他が入っている。
    expect(appSource).toContain(
      "{openRowId === s.id && !editMode && pendingDoneId == null && (",
    );
    // パネルが開いたら開いていた展開は閉じる。
    expect(appSource).toContain(
      "失敗記録パネルが開いたら、開いて",
    );
  });
});

describe("【subtask 2042 差し戻し修正】追加の閉じ導線・並べ替え条件・行タップ範囲・QueueDetail", () => {
  function makeSub(overrides: object = {}) {
    return {
      id: 11,
      title: "確認サブタスク",
      done: false,
      people: "ひろむ",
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
  function renderSubtaskList(subtasks: object[]) {
    const item = {
      id: 78,
      title: "進捗ボード UI改善",
      status: "対応待ち",
      rank: 1,
      rank_restore_pending: false,
      subtasks,
    } as unknown as Item;
    return renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: spaceQueryClient },
        createElement(SubtaskList, {
          item,
          activityMap: new Map(),
          now: NOW,
          hideAggregateHeader: true,
          expandableRows: true,
        }),
      ),
    );
  }
  function renderQueueDetail(subtasks: object[]) {
    const item = {
      ...makeItem(),
      subtasks,
    } as unknown as SummaryItem;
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

  test("追加フォームは通常時は出ず、「編集」が導線になる（描画）", () => {
    const html = renderSubtaskList([makeSub()]);
    // 「編集」ボタンは出る。
    expect(html).toContain("サブタスクの編集を始める");
    // 通常時は「＋追加」もフォーム本体も出ない（追加欄は編集モードだけ）。
    expect(html).not.toContain("へのサブタスク追加を開く");
    expect(html).not.toContain("＋追加");
    expect(html).not.toContain("にサブタスクを追加");
    expect(html).not.toContain("サブタスク追加の詳細欄を");
    expect(html).not.toContain("サブタスク追加フォームを閉じる");
  });

  test("追加フォームには閉じる導線があり、成功時も閉じる（ソース）", () => {
    // フォーム内の「閉じる」ボタン。
    expect(appSource).toContain(
      'aria-label="サブタスク追加フォームを閉じる"',
    );
    // 閉じる操作は setAddOpen(false)（閉じるボタンと成功時の2か所）。
    expect(
      (appSource.match(/setAddOpen\(false\)/g) ?? []).length,
    ).toBeGreaterThanOrEqual(2);
    // 成功時は閉じる。ただし掲載できなかった理由がある時は
    // 理由表示のため開いたままにする。
    expect(appSource).toContain(
      "if (!surfaceMessage) setAddOpen(false);",
    );
  });

  test("編集ボタンの条件：件数に関わらず出し、失敗パネル表示中は出さない（ソース）", () => {
    // SubtaskList 側。QueueDetail は SubtaskList へ委譲する
    // （item 69 subtask 2045、ディベート統合案：操作仕様の統一）
    // ため、QueueDetail 側の独自の並べ替えボタン条件は無い。
    // 旧条件（orderedSubs…／subReorderMode）は委譲で廃止。
    // 【item 69 subtask 1881、W3】件数条件（movableCount）は廃止し、
    // 「編集」ボタンは件数に関わらず出す。
    expect(appSource).toContain("const editButton =");
    expect(appSource).not.toContain("movableCount");
    expect(appSource).not.toContain("subReorderMode");
    expect(appSource).not.toContain(
      "orderedSubs.filter((x) => !x.done).length > 1 ||",
    );
    // 失敗記録パネル表示中（pendingDoneId != null）はボタン
    // を出さない排他が入っている（行の展開条件と共通化）。
    expect(
      (appSource.match(/pendingDoneId == null && \(/g) ?? []).length,
    ).toBeGreaterThanOrEqual(1);
    // ボタンの高さは44px相当（min-h-11）に寄せた。
    expect(appSource).toContain(
      "inline-flex min-h-11 items-center rounded-md px-2 py-1.5 text-xs font-bold",
    );
    expect(appSource).toContain(
      "mt-2 inline-flex min-h-11 items-center rounded-md px-2 py-1.5 text-sm font-bold",
    );
  });

  test("担当アイコンの行は行タップの button の内側にある（描画）", () => {
    const html = renderSubtaskList([
      makeSub(),
      makeSub({ id: 12, title: "もう1件のサブタスク", sort_order: 1 }),
    ]);
    const btnStart = html.indexOf("の詳しい情報を開く");
    expect(btnStart).toBeGreaterThan(-1);
    const btnHtml = html.slice(btnStart, html.indexOf("</button>", btnStart));
    // タイトルだけでなく、担当アイコン（22px）も button 内。
    // 名前の文字は出さず、title で確認できる。
    expect(btnHtml).toContain("確認サブタスク");
    expect(btnHtml).toContain("width:22px");
    expect(btnHtml).toContain('title="ひろむ"');
    expect(btnHtml).not.toContain("truncate");
    // 担当アイコン行は通常時（button 内）と編集時（button 外）の
    // 両方で同じ部品を使う。
    expect(
      (appSource.match(/<SubtaskPeopleLine s=\{s\} now=\{now\} \/>/g) ?? [])
        .length,
    ).toBe(2);
  });

  test("PersonAvatar の画像分岐：肖像がある人は img で出て、作業中は緑リングが付く（描画）", () => {
    // はなちゃんは本人承認済みのタイル肖像がある（画像分岐）。
    const html = renderSubtaskList([
      makeSub({
        people: "はなちゃん",
        start_at: "2026-11-27T10:00:00",
        paused_at: null,
      }),
      makeSub({ id: 12, title: "もう1件のサブタスク", sort_order: 1 }),
    ]);
    expect(html).toContain("<img");
    // 画像側にも lime の緑リング（box-shadow）が付き、寸法は22px。
    expect(html).toContain("box-shadow:0 0 0 2px var(--working)");
    expect(html).toContain("width:22px");
    // 肖像が無い人（ひろむ）は頭文字サークルで、img は出ない。
    const initialHtml = renderSubtaskList([
      makeSub({ start_at: "2026-11-27T10:00:00", paused_at: null }),
    ]);
    expect(initialHtml).not.toContain("<img");
    expect(initialHtml).toContain("box-shadow:0 0 0 2px var(--working)");
  });

  test("QueueDetail でも行は状態の印＋タイトル＋担当アイコンで、「編集」ボタンが出る（描画）", () => {
    const html = renderQueueDetail([
      makeSub(),
      makeSub({ id: 12, title: "もう1件のサブタスク", sort_order: 1 }),
    ]);
    expect(html).toContain("確認サブタスク");
    expect(html).toContain("もう1件のサブタスク");
    // 左は44pxの状態の印（未完了は○）。
    expect(html).toContain("w-11");
    expect(html).toContain("○");
    // 担当アイコンは22px。名前の文字は出さず title で確認できる。
    expect(html).toContain("width:22px");
    expect(html).toContain('title="ひろむ"');
    // 「編集」ボタンと各行の「…」が出る。通常時はグリップ・▲▼・
    // 「＋追加」は出ない。
    expect(html).toContain("サブタスクの編集を始める");
    expect(html).toContain("の操作を開く");
    expect(html).not.toContain("を掴んで並べ替え");
    expect(html).not.toContain("を前へ移動");
    expect(html).not.toContain("＋追加");
  });

  test("QueueDetail で未完了が1件だけでも「編集」ボタンは出る（描画）", () => {
    const html = renderQueueDetail([makeSub()]);
    expect(html).toContain("サブタスクの編集を始める");
    expect(html).toContain("確認サブタスク");
    expect(html).not.toContain("＋追加");
  });
});

describe("再レビュー修正：!hero の「…」集約", () => {
  test("展開した保持カード（compact・非ヒーロー）では操作の入口がヘッダーの「…」だけ", () => {
    const item = makeItem({ subtask_count: 1, subtask_done_count: 0 });
    const html = renderItemCard(item, {
      compact: true,
      expandedOverride: true,
      onExpandedChange: () => {},
      // waitingResponse を渡さない＝非ヒーロー（応答済みの保持カード）。
    });
    expect(html).toContain('aria-label="その他の操作"');
    // タイトル行の ▲▼・編集は展開時は出ない。
    expect(html).not.toContain("をキューの前へ移動");
    expect(html).not.toContain("をキューの後ろへ移動");
    expect(html).not.toContain("を編集");
  });

  test("畳んだ保持カードではタイトル行の ▲▼・編集が唯一の操作入口", () => {
    const item = makeItem({ subtask_count: 1, subtask_done_count: 0 });
    const html = renderItemCard(item, { compact: true });
    expect(html).toContain("をキューの前へ移動");
    expect(html).toContain("をキューの後ろへ移動");
    expect(html).toContain("を編集");
    expect(html).not.toContain('aria-label="その他の操作"');
  });
});

describe("再レビュー修正：操作シートの項目はヘッダーの「…」と一致する", () => {
  test("操作シートは前へ／後ろへ／編集の3項目だけで、無効条件もヘッダーと同じ（ソース）", () => {
    const cardStart = appSource.indexOf("export function ItemCard({");
    const cardEnd = appSource.indexOf("function WaitingList({", cardStart);
    const cardBlock = appSource.slice(cardStart, cardEnd);
    const sheetStart = cardBlock.indexOf("<ActionSheet");
    expect(sheetStart).toBeGreaterThanOrEqual(0);
    const sheetEnd = cardBlock.indexOf("</ActionSheet>", sheetStart);
    const sheet = cardBlock.slice(sheetStart, sheetEnd);
    expect((sheet.match(/<SheetRow/g) ?? []).length).toBe(3);
    expect(sheet).toContain('label="前へ"');
    expect(sheet).toContain('label="後ろへ"');
    expect(sheet).toContain('label="編集"');
    // 前へ／後ろへは送信中のときだけ無効（先頭／末尾・順番固定の
    // 条件は元々無い）。ヘッダーのメニューと同じ条件。
    expect(
      (sheet.match(/disabled=\{moveRank\.isPending\}/g) ?? []).length,
    ).toBe(2);
    // 削除・非表示・ピン留めなどの操作は元々無い。
    expect(sheet).not.toContain("削除");
    expect(sheet).not.toContain("非表示");
    expect(sheet).not.toContain("ピン留め");
  });
});

describe("再レビュー修正：手順の先頭行はタイトルと重複しない", () => {
  test("next_step の先頭行はタイトルに1回だけで、手順リストには出ない", () => {
    const item = makeItem();
    const html = renderItemCard(item, {
      compact: true,
      expandedOverride: true,
      onExpandedChange: () => {},
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    // タイトルは先頭行。
    expect(html).toContain(">実機で表示を確認する</span>");
    // 手順リスト（ol）の各段に先頭行は出ない。
    for (const part of html.split("</ol>")) {
      const start = part.lastIndexOf("<ol");
      if (start < 0) continue;
      expect(part.slice(start)).not.toContain("実機で表示を確認する");
    }
    // 手順の残りは出る。
    expect(html).toContain("問題なければOK");
  });
});

describe("再レビュー修正：成果物・報告がある状態の仕切り線", () => {
  test("ファイル2件＋報告ありでも点線は無く、残る線はボタンの上の1本だけ", () => {
    const item = makeItem({
      files: [
        {
          id: 2,
          name: "確認動画.mp4",
          url: "https://example.com/v.mp4",
          size_bytes: 1234,
          created_at: "2026-11-28T00:00:00",
          expires_at: null,
        },
        {
          id: 1,
          name: "確認画像.png",
          url: "https://example.com/i.png",
          size_bytes: 567,
          created_at: "2026-11-27T00:00:00",
          expires_at: null,
        },
      ],
      has_report: true,
      report: "報告の本文",
    });
    const html = renderItemCard(item, {
      compact: true,
      expandedOverride: true,
      onExpandedChange: () => {},
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    expect(html).toContain("成果物ファイル 2件");
    expect(html).toContain("結果報告");
    expect(html).not.toContain("border-dashed");
    const borderT = (html.match(/border-t /g) ?? []).length;
    expect(borderT).toBe(1);
    // 成果物ブロックの間は20px（ソースでも確認）。
    const filesAt = html.indexOf("成果物ファイル 2件");
    expect(html.slice(Math.max(0, filesAt - 200), filesAt)).toContain(
      "mt-5",
    );
    expect(appSource).toContain(
      "<ItemFiles item={item} now={now} compact={compact} />",
    );
  });

  test("完了サブタスクのトグルと古いファイルのトグルは compact では実線（ソース）", () => {
    expect(appSource).toContain(
      '${expandableRows ? "" : " border-dashed"}',
    );
    expect(appSource).toContain('${compact ? "" : " border-dashed"}');
  });
});

describe("再レビュー修正：!compact では案件名がタイトルに出る", () => {
  test("キュー詳細では h3 が案件名の全文で、依頼の先頭行はタイトルにならない", () => {
    const item = makeItem({ subtask_count: 1, subtask_done_count: 0 });
    const html = renderItemCard(item, {});
    expect(html).toContain(">進捗ボード UI改善</h3>");
    // titleText の置き換えは compact のときだけ（!compact では
    // titleText は定義上 item.title と同じ）。
    expect(appSource).toContain("compact && displayHeadline?.headline");
  });
});

describe("再レビュー修正：行コンテナとボタン行の折り返し", () => {
  test("サブタスク行の親は flex-wrap 付き（ソース）", () => {
    // 行コンテナ（li）はもともと flex-wrap 付き（basis-full の下段
    // が次の段へ落ちる）。
    expect(appSource).toContain(
      'className="flex flex-wrap items-start gap-x-2 gap-y-0 text-sm"',
    );
    // 【item 69 subtask 1881、W3】旧・展開下段のボタン行
    // （コピー／編集／削除の横並び）は「…」メニューへ移したため
    // 無い。メニュー項目は縦に並ぶ（折り返し不要）。
    expect(appSource).not.toContain(
      'className="mt-1 flex flex-wrap items-center gap-1.5"',
    );
    expect(appSource).toContain('role="menu"');
  });
});

