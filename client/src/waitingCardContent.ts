// 対応待ちカード（compact 表示）の要約ゾーンに出す内容の決定
// （対応待ち判定リファイン実装1のレビュー修正、item 139
// subtask 1055、2026-11-22、Codex先生のレビュー指摘1・高）。
//
// 従来、対応待ちカードの要約は案件の next_step / status_note
// （元案件の作業メモ）をそのまま出していたため、単独依頼に
// 構造化項目（instruction・target_label・target_version・
// done_criteria）を設定しても、本人が見るカードに依頼内容が
// 出なかった。ここでは「依頼の構造化項目があればそれを最優先し、
// 無ければ従来どおり案件文面を使う」という決定だけを純関数と
// して切り出し、描画（App.tsx の ItemCard）はこの結果に従う。
// prerequisites も優先表示の対象に含める（着手に必要なものは
// 本人がカードで確認できるべき情報のため）。

// URL の切り分け規則はリンク化表示（inbox/linkify）と共有する
// （見出しの切り出しで URL の範囲を判定するため。段3fix1、中2）。
import { URL_SPLIT_RE } from "./inbox/linkify";

export interface WaitingCardRequestFields {
  instruction: string | null;
  // 依頼文の生成元（item 139 subtask 1328、migration 0074）：
  // true = サーバーの自動充填・追随が書いた文面（確認サブタ
  // スクのタイトルから組み立てた自動文面）。補足手順の採否
  // はこの生成元で決める。
  instruction_auto: boolean;
  // 応答方式と単独依頼の対象（item 139 subtask 1328）：応答
  // シートが開いた時点のスナップショットと、応答時のサーバー
  // 照合に使う。answer_mode は記録された方式（旧行では null
  // になり得る）。
  answer_mode: "legacy" | "standalone" | null;
  target_subtask_id: number | null;
  target_label: string | null;
  target_version: string | null;
  prerequisites: string | null;
  done_criteria: string | null;
  // 構造化質問と回答（2026-11-28）：questions がある依頼では
  // カードに質問ごとの回答フォームが出る。旧データ・従来依頼
  // では未設定のため任意項目として持つ。
  questions?: Array<{
    text: string;
    options: string[];
    allow_free_text: boolean;
  }> | null;
  answers?: Array<{
    index: number;
    selected_option: string | null;
    free_text: string | null;
  }> | null;
}

export interface WaitingCardItemFields {
  waiting_request: WaitingCardRequestFields | null;
  next_step: string | null;
  status_note: string | null;
  // 応答範囲（従来方式の対象集合）を導出するための材料
  // （item 139 subtask 1328）。呼び出し側の item は subtasks
  // を保持しているため追加の取得は要らない。
  subtasks?: Array<{
    id: number;
    title: string;
    done: boolean;
    waiting_role: string | null;
    sort_order: number;
  }>;
}

export type WaitingCardContent =
  | {
      kind: "request";
      request: WaitingCardRequestFields;
      // 依頼表示のときも要約に併せて出す案件の確認手順。
      // instruction がサーバーの自動生成文面（生成元フラグ
      // instruction_auto）のときだけ、その依頼に属する手順と
      // して next_step（無ければ status_note）を併記する
      // （item 139 subtask 1319 の中4で導入し、subtask 1324
      // の中2で採否の判定を文字数から自動文面との一致へ変え、
      // subtask 1328 で生成元フラグへ変えた）。手で書かれた
      // instruction や、instruction が空の単独依頼では併記し
      // ない（元案件の作業文面が本人のカードに出てしまうため）。
      // subtask 1330 の中3で、単独依頼では方式によらず併記し
      // ないことにした（手順は依頼側の明示項目から出す。案件
      // 全体の作業メモをその依頼の手順として出すのは従来方式
      // だけ）。
      supplement: string | null;
    }
  | { kind: "next_step"; text: string }
  | { kind: "status_note"; text: string }
  | { kind: "none" };

// 従来方式の「済み」が完了させる対象行そのもの（表示順＝
// sort_order、id。item 139 subtask 1332、Codex先生の再々々々
// レビュー指摘・高1）：応答シートの表示（タイトル列）と送信
// （ID集合・照合値）は、別々に導出すると食い違う（役割未設
// 定の旧データで、送信用IDはタイトル判定で拾うのに表示用タ
// イトルは明示の確認役割だけを拾い、「完了する確認：なし」
// と表示しながら確認が完了する事故があった）。対象行はこの
// 単一の導出で決め、ID集合とタイトル列はここから作る。定義
// はサーバー側（server/src/actions.ts の
// legacyAnswerScopeJsonSql／markWaitingDone の完了対象の副
// 問い合わせ）と一致させること：未完了で明示の確認役割を持
// つもの。役割が全て未設定の旧データだけ、従来のタイトル判
// 定（確認／お願い／対応待ちを含むもの）で拾う。
export function answerScopeSubtasks(
  item: Pick<WaitingCardItemFields, "subtasks">,
): Array<{ id: number; title: string }> {
  const subs = item.subtasks ?? [];
  const byDisplayOrder = (
    a: NonNullable<WaitingCardItemFields["subtasks"]>[number],
    b: NonNullable<WaitingCardItemFields["subtasks"]>[number],
  ) => a.sort_order - b.sort_order || a.id - b.id;
  const confirmations = subs
    .filter((s) => !s.done && s.waiting_role === "confirmation")
    .sort(byDisplayOrder);
  if (confirmations.length > 0) {
    return confirmations.map((s) => ({ id: s.id, title: s.title }));
  }
  // 確認役割の未完了が無い場合、役割未設定のタイトル判定が
  // 発火するのは「案件のどのサブタスクにも役割が無い」とき
  // だけ（サーバー側の NOT EXISTS と同じ条件）。
  if (subs.some((s) => s.waiting_role != null)) return [];
  return subs
    .filter(
      (s) =>
        !s.done &&
        s.waiting_role == null &&
        (s.title.includes("確認") ||
          s.title.includes("お願い") ||
          s.title.includes("対応待ち")),
    )
    .sort(byDisplayOrder)
    .map((s) => ({ id: s.id, title: s.title }));
}

// 従来方式の「済み」が完了させる対象集合（未完了確認のID、
// ID昇順。item 139 subtask 1328）：応答シートを開いた時点の
// スナップショットと、預かり応答の照合に使う。対象行の導出
// は answerScopeSubtasks に一本化する（subtask 1332、高1）。
export function answerScopeSubtaskIds(
  item: Pick<WaitingCardItemFields, "subtasks">,
): number[] {
  return answerScopeSubtasks(item)
    .map((s) => s.id)
    .sort((a, b) => a - b);
}

// 依頼の応答方式をカード側で解決する（補足手順の採否用）。
// 記録された方式が正で、未記録（null）の旧行だけは対象の有
// 無で倒す：対象を持つ依頼は単独依頼として扱い、対象のない
// 依頼は従来方式として扱う。サーバー側の解決（answer_mode、
// 無ければ案件ステータス依存）とは、未記録の行でのみ倒し方
// が違う（カードは案件ステータスを持たないため）。補足手順
// の採否では、対象を持つ依頼に案件全体の作業メモを混ぜない
// 側（単独扱い）へ倒すのが安全側になる。
function resolveCardAnswerMode(
  request: WaitingCardRequestFields,
): "legacy" | "standalone" {
  if (
    request.answer_mode === "legacy" ||
    request.answer_mode === "standalone"
  ) {
    return request.answer_mode;
  }
  return request.target_subtask_id != null ? "standalone" : "legacy";
}

export function waitingCardSupplement(
  item: WaitingCardItemFields,
): string | null {
  const request = item.waiting_request;
  if (!request) return null;
  const instruction = request.instruction;
  // instruction が空の依頼（対象版だけを設定した単独依頼など）
  // では、併記する手順がその依頼に属するか判定できないため併
  // 記しない（subtask 1324、中2）。
  if (instruction == null || instruction === "") return null;
  // 採否は「文面が自動生成されたものか」（生成元フラグ）で決
  // める（subtask 1328、Codex先生の再々レビュー指摘・中）：
  // 文字列一致で判定していた頃は、並べ替えで保存済み自動文
  // 面のタイトル順がずれると補足が消え、手書き文面が確認タ
  // イトルと偶然一致すると元案件の手順が出てしまう誤判定が
  // あった。生成元が自動の文面だけ、その依頼の手順として併
  // 記する。
  if (request.instruction_auto !== true) return null;
  // 単独依頼では案件の文面を補足にしない（item 139 subtask
  // 1330、Codex先生の再々々レビュー指摘・中3）：実作業と単
  // 独の確認が同居する案件では、案件全体の作業メモ（例：
  // 「Museが本番へ反映する」）までが本人向けの確認手順に
  // 混ざってしまう。単独依頼の手順は依頼側の明示項目
  // （instruction や prerequisites、done_criteria）から出す
  // —— それらは依頼表示そのものに既に出ているため、補足と
  // しては併記しない。従来方式（legacy）での補足の扱いは変
  // えない。
  if (resolveCardAnswerMode(request) === "standalone") return null;
  const procedure =
    item.next_step != null && item.next_step !== ""
      ? item.next_step
      : item.status_note;
  if (procedure == null || procedure === "") return null;
  if (procedure === instruction) return null;
  return procedure;
}

// 従来方式（legacy）の自動文面の組み立て（サーバー側
// server/src/actions.ts の buildConfirmationInstructionText
// と同じ書式。片方を変えたらもう片方も変えること）。
export function buildConfirmationInstructionText(
  titles: string[],
): string | null {
  if (titles.length === 0) return null;
  if (titles.length === 1) return titles[0]!;
  return `確認が${titles.length}件あります（「済み」は全件まとめての回答になります）：${titles.join("／")}`;
}

export interface WaitingDisplayScope {
  mode: "legacy" | "standalone";
  // 従来方式で「済み」が完了させる対象集合（ID昇順）と、そ
  // の表示順（sort_order、id）のタイトル。
  confirmationIds: number[];
  confirmationTitles: string[];
  // 単独依頼の対象と、その表示タイトル。対象タイトルは、対
  // 象が完了資格（未完了かつ確認役割）を持つ間だけ入る
  // （subtask 1332、高1：サーバーと同じ資格を単独依頼の表示
  // にも適用する。完了済みの対象は表示しない）。
  targetSubtaskId: number | null;
  targetTitle: string | null;
  // 表示中の依頼文と、表示から導出される応答範囲が揃ってい
  // るか（item 139 subtask 1330、Codex先生の再々々レビュー
  // 指摘・高1）。自動文面は応答範囲そのものの表示なので、文
  // 面が範囲から組み立て直した文面と一致しなければ、古い文
  // 面と新しい対象が混在した表示であり、その表示からは確定
  // させない（表示が揃うまで止める）。手書き文面は組み立て
  // 規則を持たないため常に対象外（応答シートが実際の対象タ
  // イトルを表示し、照合値はその表示から作る）。
  consistent: boolean;
}

// カードに表示されている内容から導出される応答範囲と、その
// 表示の整合（subtask 1330、高1）。応答シートはこの表示から
// 照合値（presented_*）を作り、consistent でない表示からは
// シートを開かない。方式の解決はサーバーと同じ規則（記録さ
// れた answer_mode が正、未記録だけ案件ステータスで決める）。
export function waitingDisplayScope(
  item: WaitingCardItemFields,
  itemStatus?: string | null,
): WaitingDisplayScope | null {
  const request = item.waiting_request;
  if (!request) return null;
  const mode: "legacy" | "standalone" =
    request.answer_mode ??
    (itemStatus === "対応待ち" ? "legacy" : "standalone");
  const subs = item.subtasks ?? [];
  // タイトル列は送信用の対象行（answerScopeSubtasks）から作
  // る（subtask 1332、高1：表示と送信を同じ対象行から作る）。
  const confirmationTitles = answerScopeSubtasks(item).map((s) => s.title);
  const targetSubtaskId = request.target_subtask_id ?? null;
  // 単独依頼の対象タイトルにもサーバーと同じ完了資格（未完
  // 了かつ確認役割）を適用する（subtask 1332、高1）：完了済
  // みの対象を「完了する確認」として表示しない。
  const targetRow =
    targetSubtaskId == null
      ? undefined
      : subs.find((s) => s.id === targetSubtaskId);
  const targetTitle =
    targetRow != null &&
    !targetRow.done &&
    targetRow.waiting_role === "confirmation"
      ? targetRow.title
      : null;
  let consistent = true;
  const instruction = request.instruction;
  if (
    instruction != null &&
    instruction !== "" &&
    request.instruction_auto === true
  ) {
    if (mode === "legacy") {
      consistent =
        (buildConfirmationInstructionText(confirmationTitles) ?? "") ===
        instruction;
    } else {
      consistent =
        targetSubtaskId != null &&
        targetTitle != null &&
        targetTitle === instruction;
    }
  }
  return {
    mode,
    confirmationIds: answerScopeSubtaskIds(item),
    confirmationTitles,
    targetSubtaskId,
    targetTitle,
    consistent,
  };
}

// 依頼に構造化項目が1つでも設定されているか。従来経路（ステータス
// 遷移）で生まれた依頼は全項目 null で、この場合は案件文面を使う。
export function waitingRequestHasPayload(
  request: WaitingCardRequestFields | null,
): boolean {
  return (
    request != null &&
    (request.instruction != null ||
      request.target_label != null ||
      request.target_version != null ||
      request.prerequisites != null ||
      request.done_criteria != null)
  );
}

export function waitingCardContent(
  item: WaitingCardItemFields,
): WaitingCardContent {
  const request = item.waiting_request;
  // 単独依頼として表示する分岐は、明示文面が空でも維持する
  // （item 139 subtask 1332、Codex先生の再々々々レビュー指
  // 摘・中2）：対象IDだけを持ち指示文や前提条件が空の単独依
  // 頼では、従来は payload なしとして案件の next_step（作業
  // メモ）へフォールバックし、要約本文に作業メモが出てしま
  // っていた。単独依頼の補足は出さない（waitingCardSupplement
  // が standalone では null を返す）。
  if (request && resolveCardAnswerMode(request) === "standalone") {
    return {
      kind: "request",
      request,
      supplement: waitingCardSupplement(item),
    };
  }
  if (waitingRequestHasPayload(request)) {
    return {
      kind: "request",
      request: request!,
      supplement: waitingCardSupplement(item),
    };
  }
  if (item.next_step) return { kind: "next_step", text: item.next_step };
  if (item.status_note)
    return { kind: "status_note", text: item.status_note };
  return { kind: "none" };
}

// 文字のまとまり（グラフェム）単位への分割。Intl.Segmenter が
// 使える環境ではそれを使い、無ければクラスタ構築型のフォール
// バックへ倒す（サロゲートペアはどちらの経路でも分断しない）。
export function splitGraphemes(text: string): string[] {
  const Segmenter = (
    Intl as { Segmenter?: typeof Intl.Segmenter }
  ).Segmenter;
  if (typeof Segmenter === "function") {
    const segmenter = new Segmenter(undefined, {
      granularity: "grapheme",
    });
    return Array.from(segmenter.segment(text), (s) => s.segment);
  }
  return splitGraphemesFallback(text);
}

// Intl.Segmenter が無い環境向けのフォールバック（段3fix2、低(b)）。
// コードポイント単位の単純分割では、境界に来た 👩🏽‍💻（ZWJ 連結＋
// 肌色修飾）のようなグラフェムが分断されるため、代表的な継続規則
// だけを実装してクラスタを組み立てる：
// - 結合文字（Mn／Me／Mc）と異体字セレクタ、絵文字修飾子、タグ
//   文字は直前のクラスタへ続ける。
// - ZWJ（U+200D）は直前のクラスタへ続け、直後の基底文字も同じ
//   クラスタへ取り込む。
// - Regional Indicator は2つで1クラスタ（国旗）。
// - CRLF は1クラスタとして扱う（改行判定と揃える）。
const GRAPHEME_EXTEND_RE =
  /[\p{Mn}\p{Me}\p{Mc}\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]/u;
const REGIONAL_INDICATOR_RE = /[\u{1F1E6}-\u{1F1FF}]/u;

export function splitGraphemesFallback(text: string): string[] {
  const clusters: string[] = [];
  let current = "";
  let prevWasZWJ = false;
  let riTail = 0;
  const flush = () => {
    if (current !== "") clusters.push(current);
    current = "";
    riTail = 0;
  };
  for (const cp of text) {
    if (current === "") {
      current = cp;
      riTail = REGIONAL_INDICATOR_RE.test(cp) ? 1 : 0;
      prevWasZWJ = cp === "\u200D";
      continue;
    }
    if (cp === "\n" && current === "\r") {
      current += cp;
      prevWasZWJ = false;
      continue;
    }
    // 【段3fix3、低】改行で終わるクラスタへは続けない。CRLF 直後の
    // 結合文字（「第一行\r\n\u0301第二行」の \u0301）は次の行の先頭
    // の文字に付くもので、改行と同じクラスタに入れると見出しに
    // 二行目まで含まれてしまう。Intl.Segmenter 側はこの扱いが正しい
    // ため、フォールバックだけを直す。
    const afterNewline = current.endsWith("\n") || current.endsWith("\r");
    const extend =
      !afterNewline &&
      (prevWasZWJ ||
        cp === "\u200D" ||
        GRAPHEME_EXTEND_RE.test(cp) ||
        (REGIONAL_INDICATOR_RE.test(cp) && riTail % 2 === 1));
    if (!extend) {
      flush();
      current = cp;
      riTail = REGIONAL_INDICATOR_RE.test(cp) ? 1 : 0;
      prevWasZWJ = cp === "\u200D";
      continue;
    }
    current += cp;
    riTail = REGIONAL_INDICATOR_RE.test(cp) ? riTail + 1 : 0;
    prevWasZWJ = cp === "\u200D";
  }
  flush();
  return clusters;
}

// 確認依頼カードの「一文」の切り出し（見た目ラウンド第2段・段3、
// 仕様 §6.2／R3-2.4）：カードのいちばん上に大きく出す人向けの
// 短い一文は、依頼文の第一文（最初の改行か「。」まで）とする。
// 40字を超える場合は40字で切り「…」を付け、切り落とした残りは
// rest として小さい文字で続ける（情報を落とさない）。第一文で
// 全文が尽きる場合は rest は null。専用の一文項目がデータに無い
// 案件向けの組み立てであり、理由を作り足すことはしない。
// 【段3fix1、低11】字数はグラフェム（画面上の文字のまとまり）
// 単位で数える。コードポイント単位で切ると、境界に来た絵文字が
// 見出しと rest に分断されて壊れる。
// 【段3fix1、中2】URL が40字の境界をまたぐ場合は、URL 全体を
// rest 側へ送る。見出しはプレーンテキストではなくリンク化して
// 出すが、途中で切れた URL はリンクにしても開けないため、断片
// を見出しに残さない。URL が文頭から境界をまたぐ場合は見出しを
// 空にし、全文を rest へ回す（rest 側で URL がリンク化される）。
const HEADLINE_MAX_GRAPHEMES = 40;

export function splitWaitingHeadline(text: string): {
  headline: string;
  rest: string | null;
} {
  const trimmed = text.trim();
  const graphemes = splitGraphemes(trimmed);
  // 第一文の終わり（最初の改行か「。」の直後）。
  // 【段3fix2、低(a)】CRLF（"\r\n" は Segmenter でもフォール
  // バックでも1グラフェムになる）と単独の "\r" も改行として
  // 扱う。以前は "\n" だけを見ていたため、CRLF の文では次の行
  // まで見出しに入ってしまっていた。
  let end = graphemes.length;
  for (let i = 0; i < graphemes.length; i++) {
    const g = graphemes[i]!;
    if (g === "\n" || g === "\r" || g === "\r\n") {
      end = i;
      break;
    }
    if (g === "。") {
      end = i + 1;
      break;
    }
  }
  let headlineGraphemes = graphemes.slice(0, end);
  let restGraphemes = graphemes.slice(end);
  if (headlineGraphemes.length > HEADLINE_MAX_GRAPHEMES) {
    let cut = HEADLINE_MAX_GRAPHEMES;
    // URL の範囲（グラフェム添字）を求め、境界をまたぐ URL が
    // あれば切り位置を URL の先頭まで戻す。
    const headlineText = headlineGraphemes.join("");
    const charToGrapheme: number[] = [0];
    for (let i = 0; i < headlineGraphemes.length; i++) {
      charToGrapheme.push(
        charToGrapheme[i]! + headlineGraphemes[i]!.length,
      );
    }
    const graphemeIndexAt = (charIndex: number): number => {
      let lo = 0;
      let hi = charToGrapheme.length - 1;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (charToGrapheme[mid]! < charIndex) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    for (const m of headlineText.matchAll(URL_SPLIT_RE)) {
      const gStart = graphemeIndexAt(m.index);
      const gEnd = graphemeIndexAt(m.index + m[0].length);
      if (gStart < cut && gEnd > cut) cut = Math.min(cut, gStart);
    }
    if (cut <= 0) {
      // 文頭の URL が境界をまたぐ：見出しは空にし、全文を rest
      // へ回す（rest の先頭で URL がリンク化されて開ける）。
      return { headline: "", rest: trimmed };
    }
    restGraphemes = [...headlineGraphemes.slice(cut), ...restGraphemes];
    headlineGraphemes = headlineGraphemes.slice(0, cut);
    const headline = `${headlineGraphemes.join("").trimEnd()}…`;
    const rest = restGraphemes
      .join("")
      .replace(/^[\s、。]+/u, "")
      .trim();
    return { headline, rest: rest === "" ? null : rest };
  }
  const headline = headlineGraphemes.join("");
  const rest = restGraphemes
    .join("")
    .replace(/^[\s、。]+/u, "")
    .trim();
  return { headline, rest: rest === "" ? null : rest };
}

// 折りたたみ時に要約ゾーンへ実際に出ている本文。折りたたみ専用の
// リンクチップ（CollapsedItemLinks）が、表示中の文に含まれる
// URL を重複して出さないために使う。依頼表示のときは本文は
// instruction になる。
export function waitingCardShownText(item: WaitingCardItemFields): string {
  const content = waitingCardContent(item);
  switch (content.kind) {
    case "request":
      // 併記される next_step も表示中の本文に含める（その中の
      // URL がリンクチップと重複しないようにするため）。
      return [content.request.instruction ?? "", content.supplement ?? ""]
        .filter((part) => part !== "")
        .join("\n");
    case "next_step":
    case "status_note":
      return content.text;
    case "none":
      return "";
  }
}
