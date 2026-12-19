// 見た目ラウンド第2段・段4「文字の壁の解体」の回帰テスト。
// - 肖像マップ：本人承認済みの28人だけが絵を持ち、未承認の人は
//   頭文字サークル（undefined）になる。勝手な代用絵は出さない。
//   28人＝2026-11-27承認の9人＋2026-11-28承認の4人
//   （Muse・ChatGPT・Gemini・Codex、段4 fix1で
//   9人前提から訂正。記録の食い違いをCodexレビューが指摘）
//   ＋2026-12-04承認のClaude Code1人（subtask 2281）
//   ＋2026-12-09承認のブラウザ担当5人（Muse ブラウザエージェント 1・Muse ブラウザエージェント 2・
//   Muse ブラウザエージェント 3・Muse ブラウザエージェント 6・Muse ブラウザエージェント 10、subtask 2479）
//   ＋2026-12-09承認のサブエージェントの子9人（Muse サブエージェント 4・
//   Muse サブエージェント 5・Muse サブエージェント 6・Muse サブエージェント 7・Muse サブエージェント 8・Muse サブエージェント 9・
//   Muse サブエージェント 10・Muse サブエージェント 11・Muse サブエージェント 12、subtask 2483。
//   Muse サブエージェント 1・Muse サブエージェント 2・Muse サブエージェント 3は27日承認分に含まれ、
//   2483で顔クロップ版へ差し替え）。
//   Google AI Studioは別テストで確認する。
// - 先頭の作業中カード：順位数字は 68px／幅 84px（通常 52px）。
// - ソース上の構造：人タイルのグリッド、宿題の1枚シート、報告の
//   2行省略＋全文トグル、先頭行のピル・濃い箱、左端バーの廃止。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { personPortrait } from "./peoplePortraits";
import { InboxRankNumber } from "./QueueRow";

describe("personPortrait（段4：採用済みの肖像だけを出す）", () => {
  test("採用済み76人は画像URLを持つ", () => {
    for (const name of [
      "Muse",
      "ChatGPT",
      "Gemini",
      "Codex",
      "Muse サブエージェント 1",
      "Muse サブエージェント 2",
      "Muse サブエージェント 3",
      "Claude",
      "Claude Code",
      "Muse ブラウザエージェント 4",
      "Muse ブラウザエージェント 5",
      "Muse ブラウザエージェント 7",
      "Muse ブラウザエージェント 8",
      "Muse ブラウザエージェント 9",
      "Muse ブラウザエージェント 1",
      "Muse ブラウザエージェント 2",
      "Muse ブラウザエージェント 3",
      "Muse ブラウザエージェント 6",
      "Muse ブラウザエージェント 10",
      "Muse サブエージェント 4",
      "Muse サブエージェント 5",
      "Muse サブエージェント 6",
      "Muse サブエージェント 7",
      "Muse サブエージェント 8",
      "Muse サブエージェント 9",
      "Muse サブエージェント 10",
      "Muse サブエージェント 11",
      "Muse サブエージェント 12",
      "Muse サブエージェント 1-1",
      "Muse サブエージェント 1-2",
      "Muse サブエージェント 1-3",
      "Muse サブエージェント 1-4",
      "Muse サブエージェント 2-1",
      "Muse サブエージェント 2-2",
      "Muse サブエージェント 2-3",
      "Muse サブエージェント 2-4",
      "Muse サブエージェント 3-1",
      "Muse サブエージェント 3-2",
      "Muse サブエージェント 3-3",
      "Muse サブエージェント 3-4",
      "Muse サブエージェント 4-1",
      "Muse サブエージェント 4-2",
      "Muse サブエージェント 4-3",
      "Muse サブエージェント 4-4",
      "Muse サブエージェント 5-1",
      "Muse サブエージェント 5-2",
      "Muse サブエージェント 5-3",
      "Muse サブエージェント 5-4",
      "Muse サブエージェント 6-1",
      "Muse サブエージェント 6-2",
      "Muse サブエージェント 6-3",
      "Muse サブエージェント 6-4",
      "Muse サブエージェント 7-1",
      "Muse サブエージェント 7-2",
      "Muse サブエージェント 7-3",
      "Muse サブエージェント 7-4",
      "Muse サブエージェント 8-1",
      "Muse サブエージェント 8-2",
      "Muse サブエージェント 8-3",
      "Muse サブエージェント 8-4",
      "Muse サブエージェント 9-1",
      "Muse サブエージェント 9-2",
      "Muse サブエージェント 9-3",
      "Muse サブエージェント 9-4",
      "Muse サブエージェント 10-1",
      "Muse サブエージェント 10-2",
      "Muse サブエージェント 10-3",
      "Muse サブエージェント 10-4",
      "Muse サブエージェント 11-1",
      "Muse サブエージェント 11-2",
      "Muse サブエージェント 11-3",
      "Muse サブエージェント 11-4",
      "Muse サブエージェント 12-1",
      "Muse サブエージェント 12-2",
      "Muse サブエージェント 12-3",
      "Muse サブエージェント 12-4",
    ]) {
      const url = personPortrait(name);
      expect(typeof url).toBe("string");
      expect(url!.length).toBeGreaterThan(0);
    }
  });

  test("AI Studioのエージェント（担当の正式名）でも同じ肖像を引ける（subtask 2031）", () => {
    const url = personPortrait("AI Studioのエージェント");
    expect(typeof url).toBe("string");
    expect(url).toBe(personPortrait("AI Studio"));
  });

  test("Google AI Studio（表示名の正）でも同じ肖像を引ける（subtask 2032）", () => {
    const url = personPortrait("Google AI Studio");
    expect(typeof url).toBe("string");
    expect(url!.length).toBeGreaterThan(0);
    expect(url).toBe(personPortrait("AI Studio"));
    expect(url).toBe(personPortrait("AI Studioのエージェント"));
  });

  test("未承認・肖像なしの人は undefined（頭文字サークルになる）", () => {
    for (const name of ["オーナー", "Muse サブエージェント 1-5"]) {
      expect(personPortrait(name)).toBeUndefined();
    }
  });
});

describe("Google AI Studioへの名簿統合（subtask 2032、ソース照合）", () => {
  const app = readFileSync(`${import.meta.dir}/../App.tsx`, "utf8");

  test("固定名簿（REGULAR_ROSTER）は正名「Google AI Studio」一人分だけ", () => {
    const roster =
      /const REGULAR_ROSTER = \[([^\]]*)\] as const;/.exec(app);
    expect(roster).not.toBeNull();
    expect(roster![1]).toContain('"Google AI Studio"');
    expect(roster![1]).not.toContain("AI Studio");
  });

  test("旧名2つは PERSON_ALIASES で「Google AI Studio」へ寄せる（名簿に重複を出さない根拠）", () => {
    // peopleList・作業中集計・表示ラベルはすべて canonicalPerson
    // （splitPeople／storedActivityKey）経由で名前を寄せるため、
    // 旧名の担当・活動文が残っていても「Google AI Studio」一人に統合
    // され、二重に並ばない。
    expect(app).toContain('"AI Studio": "Google AI Studio"');
    expect(app).toContain('"AI Studioのエージェント": "Google AI Studio"');
  });
});

describe("InboxRankNumber（段4：先頭行だけ 68px）", () => {
  test("lead は 68px・幅 84px", () => {
    const html = renderToStaticMarkup(
      <InboxRankNumber rank={5} status={null} size="lead" />,
    );
    expect(html).toContain("font-size:68px");
    expect(html).toContain("width:84px");
    expect(html).toContain(">5<");
  });

  test("通常（queue）は 52px のまま", () => {
    const html = renderToStaticMarkup(
      <InboxRankNumber rank={5} status={null} />,
    );
    expect(html).toContain("font-size:52px");
    expect(html).toContain("width:62px");
  });
});

describe("段4の表示構造（ソース照合）", () => {
  const app = readFileSync(`${import.meta.dir}/../App.tsx`, "utf8");
  const theme = readFileSync(`${import.meta.dir}/../theme.css`, "utf8");

  test("人の一覧は2列タイルのグリッド（作業中・待機中・ブラウザ・サブエージェント）", () => {
    const grids = app.match(
      /grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4/g,
    );
    expect(grids).not.toBeNull();
    expect(grids!.length).toBeGreaterThanOrEqual(4);
  });

  test("作業中タイルの作業名は2行まで表示する", () => {
    expect(app).toContain("line-clamp-2 text-[var(--text)]");
    expect(app).not.toContain("hdot-tile-presence");
  });

  test("手が空いたらプールは1枚の面、最近の動きは面を持たない（subtask 1999）", () => {
    // 宿題シートは subtask 1852 で「手が空いたら」プール
    // （ReservePoolSheet）へ置き換え済み。
    // 【subtask 1999、統合案 §5-2 の本人決定 Y で置き換え】面で
    // 囲むのは手が空いたら・報告・第5章メニューだけになり、
    // 最近の動きは巨大な背景カード（シート）を廃して背景に
    // 直接並べる。プールの面は統合案 §2 の角丸12px＋内部
    // 余白16px で、旧来の「宿題と最近の動きで共通の面」という
    // 前提はここで終わる。
    expect(app).toContain("function ReservePoolSheet(");
    expect(app).not.toContain("function HomeworkSection(");
    expect(app).toContain(
      "rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-4",
    );
    expect(app).not.toContain(
      "divide-y divide-[var(--border)] rounded-[var(--radius-md)] bg-[var(--surface)] px-4 py-1 shadow-[var(--sheet-shadow)]",
    );
  });

  test("報告は受信箱型の1行＋行タップで本文を展開（重複整理 subtask 2011）", () => {
    // 畳んだ行は未読ドット・案件名・報告日時だけ。本文は展開時
    // だけ描く（旧来の初期2行＋「全文を読む」トグルは廃止）。
    expect(app).toContain("の結果報告を${expanded ? \"畳む\" : \"開く\"}");
    expect(app).toContain("aria-expanded={expanded}");
    expect(app).not.toContain("全文を読む");
  });

  test("タイムライン行はすべて同じ柔らかいカード", () => {
    // 角丸は段7-B-1 で面の格「中」（--radius-md）へ統一（旧 20px）。
    expect(app).toContain(
      "rounded-[var(--radius-md)] bg-[var(--surface)] p-3 shadow-[var(--sheet-shadow)]",
    );
  });

  test("先頭の作業中カードの特大扱いは段7-A-2で廃止（全行で統一）", () => {
    // 段4では先頭の作業中行だけピル＋一段暗い箱＋順位 size="lead"
    // の特大カードだったが、段7-A-2（§10.4、本人の決定1）で廃止
    // した。作業中は全行でタイトル横のバッジで伝え、順位数字は
    // 全行 size="queue" に統一する（検証は stage7a2.test.ts）。
    expect(app).not.toContain("bg-[rgba(0,0,0,0.16)] p-3");
    expect(app).not.toContain("workingLead");
    expect(theme).not.toContain(".working-lead");
  });

  test("左端バーは廃止されている（.working-check も含む）", () => {
    expect(theme).not.toContain("inset 4px 0 0");
    expect(theme).not.toContain(".working-check");
    expect(app).not.toContain("working-check");
  });

  test("「確認が必要」は文字＋アイコンで出す", () => {
    expect(app).toContain("⚠ 確認が必要");
  });

  test("作業中タイルは最後の動きと段のリングを表示する", () => {
    expect(app).toContain("<LastSignal row={signalSub} now={now}");
    expect(app).toContain("<StepRing progress={lead?.board_progress}");
  });

  test("「次」の本文は2行で省略する", () => {
    expect(app).toContain("line-clamp-2 block whitespace-pre-wrap");
  });

  test("待機中の中にグループ行が畳まれている（subtask 1775）", () => {
    // 2026-11-29 本人依頼：サブエージェントとブラウザ担当は、待機中
    // の下の独立ブロックではなく、待機中リスト内のグループ行に
    // 畳む。PeopleStrip のソース上で、待機中の見出し→通常メンバー
    // →ブラウザ担当グループ行→サブエージェントグループ行の順に
    // 並び、待機中の人数は総人数（totalIdle）で出すことを固定する。
    const strip = app.slice(
      app.indexOf("function PeopleStrip"),
      app.indexOf("// サブタスクの表示順"),
    );
    const idleHead = strip.indexOf("待機中の人を表示");
    const regulars = strip.indexOf("idleNames.map");
    const browserRow = strip.indexOf('label: "ブラウザ担当"');
    const subRow = strip.indexOf('label: "サブエージェント"');
    expect(idleHead).toBeGreaterThanOrEqual(0);
    expect(regulars).toBeGreaterThan(idleHead);
    expect(browserRow).toBeGreaterThan(regulars);
    expect(subRow).toBeGreaterThan(browserRow);
    expect(strip).toContain(
      "const totalIdle = idleNames.length + subIdle + browserIdle;",
    );
    expect(strip).toContain("{totalIdle}人");
    // 作業中セクション（フラットなカード並び）は変えていない。
    expect(strip).toContain("workingEntries.map((entry) => renderCard(entry))");
  });

  test("ライブアクティビティに見出しは付けない（見出し整理・subtask 2005／2007）", () => {
    const live = readFileSync(
      `${import.meta.dir}/LiveActivity.tsx`,
      "utf8",
    );
    expect(live).toContain('aria-label="ライブアクティビティ"');
    // 【見出し整理・subtask 2005／2007、2026-11-30 本人訂正】
    // 第2章「進行中」の中でも小見出し（旧「動いている」）は
    // 付けない。本人の決定で見出し自体を無くし、区切りは余白
    // と面で分かる形にする（タブ集約T1 で付けた h3 は置き換
    // え）。aria-label は支援技術向けに残す。
    expect(live).not.toContain("<h3");
    expect(live).not.toContain("<h2");
    expect(app).not.toContain('title="動いている"');
    // 【段5・6、subtask 1767】宿題はライブ欄の中には無い（第3章の
    // プールへ移した）。homeworkSlot は任意 props として残るが、
    // App は渡さない。戻すとこのテストが失敗する。
    expect(app).not.toContain("homeworkSlot={");
    expect(live).not.toContain("HomeworkSection");
  });

  test("質問カードはヒーロー上でも地と文字が同じテーマの配色（段4 fix1）", () => {
    // ヒーローは白文字へ変数を寄せるが、質問カードの地はライトで
    // 明るいため、そのままでは白文字が読めない。カード内だけ変数を
    // ライト側へ戻す規則があること（Codexレビュー指摘1の回帰）。
    expect(app).toContain("vis-question-card");
    expect(theme).toContain(".vis-hero-card .vis-question-card");
    expect(theme).toContain("--text: #262624;");
    expect(theme).toContain("--surface-alt: #ffffff;");
    expect(theme).toContain("--waiting-text: #b23a00;");
  });
});
