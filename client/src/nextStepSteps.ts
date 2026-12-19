// 「次」の手順の行分け・役割分け（W2、item 69 subtask 1885）。
// 統合決定 waiting_clutter_integration_20261129.md の W2 行：
// 本人の確認手順だけを「次」に残し、Muse の作業手順は案件側へ。
// 背景・理由は項目下の「補足」に畳む。番号幅20px・本文14px・
// 行高1.6・項目間10px（Claude案を基軸）。
//
// 自由文の分類はヒューリスティックで、誤分類の害が大きい方向へ
// は倒さない：
//  - 本人向けか Muse 向けか迷う行は、必ず本人向け（「次」に残す）
//    側に倒す。本人向けの手順を「次」から落とすのが一番の事故。
//  - 補足に畳むのは、※・行全体の括弧・「理由／背景／補足」
//    ではじまる行だけ。「注意」や「なお」は判断を左右しうる
//    ため畳まない（Claude「注意しないと判断を間違える内容は、
//    補足扱いにしちゃダメ」）。
//  - 分けた Muse 手順は捨てない。同じカードの詳細側（案件側）
//    に MuseWorkSteps として出す。情報は移動するだけで消えない。

export type NextStepRole = "user" | "muse";

export type NextStepBlock =
  | {
      type: "step";
      role: NextStepRole;
      /** 番号（"1" のような数字だけ。表示時に "." を付ける） */
      number: string;
      body: string;
      supplements: string[];
    }
  | {
      type: "para";
      role: NextStepRole;
      body: string;
      supplements: string[];
    };

export type NextStepSplit = {
  user: NextStepBlock[];
  muse: NextStepBlock[];
};

/** 番号付き手順の行。「1. 」「1．」「1、」の形。半角ドットは
    空白必須（「1.5倍」のような小数を手順に誤認しないため）、
    全角の ．／、は空白なしでもよい。 */
const STEP_LINE = /^(\d{1,2})(?:\.\s+|．\s*|、\s*)(.*)$/;

/** 補足に畳む行（※・行全体の括弧・理由／背景／補足ではじまる行）。 */
const SUPPLEMENT_LINE =
  /^(?:※.*|[(（].*[)）]|(?:理由|背景|補足|なぜ|根拠)[：:、\s].*)$/;

/** 本人の操作を表す動詞。含む行は、エージェント名や作業語が
    混ざっていても本人向けにする（例：「Codexのレビュー結果を
    確認する」「Museが修正した版を確認してください」）。 */
const USER_VERBS = [
  "確認",
  "見る",
  "見て",
  "読む",
  "読んで",
  "開く",
  "開いて",
  "探す",
  "探して",
  "選ぶ",
  "選んで",
  "決める",
  "決めて",
  "答える",
  "答えて",
  "済み",
  "やり直し",
  "試す",
  "試して",
  "触る",
  "触って",
  "押す",
  "押して",
  "タップ",
  "スクロール",
];

/** Muse 側の作業者名。単独では判定せず、作業語と組み合わせる
    か、本人動詞が無い行での目安にする。 */
const AGENT_NAMES = [
  "Muse",
  "Muse",
  "Codex",
  "Codex",
  "Muse サブエージェント 1",
  "Muse サブエージェント 2",
  "Muse サブエージェント 3",
  "ChatGPT",
  "Gemini",
  "Claude",
  "サブエージェント",
  "ブラウザ担当",
];

/** Muse 側の作業語。実装・反映・レビュー依頼など、本人が
    スマホでやる操作ではないもの。 */
const MUSE_WORK_WORDS = [
  "実装",
  "修正する",
  "修正して",
  "直す",
  "直して",
  "反映する",
  "反映して",
  "レビュー",
  "テスト",
  "ビルド",
  "push",
  "コミット",
  "移植",
  "マージ",
  "デプロイ",
  "公開する",
  "公開して",
  "sub ",
  "subtask",
];

function containsAny(text: string, words: readonly string[]): boolean {
  return words.some((w) => text.includes(w));
}

/** 1行の役割を決める。本人動詞があれば本人向け、無ければ
    エージェント名か作業語があれば Muse 向け、それ以外は
    本人向け（既定）。 */
export function classifyNextStepLine(line: string): NextStepRole {
  if (containsAny(line, USER_VERBS)) return "user";
  if (
    containsAny(line, AGENT_NAMES) ||
    containsAny(line, MUSE_WORK_WORDS)
  ) {
    return "muse";
  }
  return "user";
}

/** テキストを行ブロックへ分ける。補足行は直前のブロックに
    付け、番号なしの行は直前の手順の続きか段落として扱う
    （行を捨てない）。 */
export function parseNextSteps(text: string): NextStepBlock[] {
  const blocks: NextStepBlock[] = [];
  let currentPara: Extract<NextStepBlock, { type: "para" }> | null = null;
  const flushPara = () => {
    currentPara = null;
  };
  for (const rawLine of text.split(/\r\n|\n|\r/)) {
    const line = rawLine.trim();
    if (line === "") {
      // 空行は段落の区切り。手順の間では無視される（間隔は
      // 10px の項目間で付ける）。
      flushPara();
      continue;
    }
    const stepMatch = line.match(STEP_LINE);
    if (stepMatch) {
      flushPara();
      // 正規表現が一致したとき、捕獲群は必ず存在する。
      const number = stepMatch[1] ?? "";
      const body = stepMatch[2] ?? "";
      blocks.push({
        type: "step",
        role: classifyNextStepLine(body),
        number,
        body,
        supplements: [],
      });
      continue;
    }
    if (SUPPLEMENT_LINE.test(line) && blocks.length > 0) {
      // 補足は直前のブロックに付ける。直前の手順が Muse 向け
      // なら、その補足も一緒に案件側へ移る。
      flushPara();
      const target = blocks[blocks.length - 1];
      if (target) target.supplements.push(line);
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (last?.type === "step") {
      // 番号なしの行が手順の直後にあるときは、その手順の続き
      // として本文へつなぐ（別段落として切り離さない）。
      last.body += `\n${line}`;
      continue;
    }
    if (currentPara) {
      currentPara.body += `\n${line}`;
    } else {
      currentPara = {
        type: "para",
        role: classifyNextStepLine(line),
        body: line,
        supplements: [],
      };
      blocks.push(currentPara);
    }
  }
  return blocks;
}

/** テキストを本人向け／Muse 向けに分ける。 */
export function splitNextSteps(text: string): NextStepSplit {
  const blocks = parseNextSteps(text);
  return {
    user: blocks.filter((b) => b.role === "user"),
    muse: blocks.filter((b) => b.role === "muse"),
  };
}

/** 「OKなら済」の一文（対応待ち詳細・subtask 2028、Claude処方①）：
    手順の末尾に付く「OKなら『済』を押してください」系の一文は、
    手順リストの中ではなく済み／やり直しボタンの直上に小さく出す。
    末尾ブロックの末尾行だけを見る（途中の行は手順として残す）。
    手順の続きとして直前の手順の本文へ繋がっている行も対象にする。
    補足（details）に畳まれた行は対象外。 */
const OK_DONE_LINE = /OKなら/;
export function extractOkDoneLine(blocks: NextStepBlock[]): {
  blocks: NextStepBlock[];
  okLine: string | null;
} {
  if (blocks.length === 0) return { blocks, okLine: null };
  const last = blocks[blocks.length - 1];
  if (!last) return { blocks, okLine: null };
  const lines = last.body.split(/\r\n|\n|\r/);
  const tail = lines[lines.length - 1]?.trim() ?? "";
  if (!OK_DONE_LINE.test(tail) || !tail.includes("済")) {
    return { blocks, okLine: null };
  }
  const rest = lines.slice(0, -1).join("\n").trim();
  if (rest === "") {
    return { blocks: blocks.slice(0, -1), okLine: tail };
  }
  return {
    blocks: [...blocks.slice(0, -1), { ...last, body: rest }],
    okLine: tail,
  };
}

/** 対応待ち詳細の手順表示用に、本人向けブロックへ分けてから
    「OKなら済」の一文を抜く。表示側はこの結果の blocks をそのまま
    渡す（画面側でテキストを再分割しない）。 */
export function splitWaitingProcedure(text: string): {
  blocks: NextStepBlock[];
  okLine: string | null;
} {
  const { user } = splitNextSteps(text);
  return extractOkDoneLine(user);
}

/** Muse 向けの手順が1つでもあるか。 */
export function hasMuseSteps(text: string): boolean {
  return splitNextSteps(text).muse.length > 0;
}

/** 畳んだヒーローに出す「次」の1行：本人向けブロックの先頭行。
    本人向けが無ければ null（Muse 手順だけのときは出さない）。 */
export function firstUserLine(text: string): string | null {
  const { user } = splitNextSteps(text);
  for (const block of user) {
    const first = block.body.split(/\r\n|\n|\r/)[0]?.trim();
    if (first) return first;
  }
  return null;
}
