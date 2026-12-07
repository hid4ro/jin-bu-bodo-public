import { boardClock, TodayPanel } from "./BoardProgress";
// INBOXホームの骨格（ステージ1、subtask 449＋タブ集約T1、subtask 1975）。
// 並びは5章の固定順：第1章「いま」（確認依頼・未読報告）→ 第2章
// 「進行中」（動いている人・キュー）→ 第3章「今日」（今日の予定・
// 手が空いたらプール）→ 第4章「報告」（本日の報告・全文一覧）→
// 第5章「案件と検証」→ その他の欄。
// 器だけのコンポーネントで、中身は App.tsx 側が作った既存
// コンポーネント（WaitingList の先頭カード・InboxLiveActivity・
// NowNext・HomeworkSection・下部セクション群）をスロットとして
// 受け取る。ライブ欄の中身（PeopleStrip・未処理バナー）は
// ステージ4で InboxLiveActivity へ統合済み。状態は持たず、データと
// コールバックは App から渡す
// （App.tsx の NowNext の peopleSlot と同じ流儀）。
// 色は現行テーマ変数（--surface/--text/--border/--dim）を使い、
// ダークモードでも現行どおり見えるようにする（ステージ0で決めた
// ダーク方針①：ダークは現行パレット維持で構造だけINBOX化）。
// --inbox-* 変数のうち色はライト側の値しか無いため、この段階では
// 見た目には使わない。間隔・角丸・文字サイズなど色に依らない
// トークンは --inbox-* を使う。色の適用はステージ2以降で行う。
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  ChapterRail,
  ChapterRailShowTab,
  pickActiveChapter,
  readRailEnabled,
  resolveRailJump,
  updateVisibleChapterIds,
  writeRailEnabled,
  type ChapterRailId,
} from "./chapterRail";

/* 要約帯の数字の大きさ（段3fix2、中6）：当初は3セル一律で、
   件数の最大桁数に応じて clamp を切り替えていた。320px 幅では
   数字は1桁あたり約0.616em（レビュー実測。Inter の等幅数字で、
   読み込み失敗時の等幅フォールバックでも同程度）を占めるため、
   桁数連動にしないと3桁・4桁がセル幅に収まらない。
   【段7-B-1、仕様 §10.14 の 7B-1、差分 H-1】2桁以下の段だけ
   モックのスケール（68px 級）へ上げた：上限は例外トークン
   --hero-band-num（subtask 2312 で 81px。7B-1 当初は 68px）
   と同値、vw はモックの設計幅（360px）
   で上限近辺に届く 19 にした。3セル化（subtask 1789）後の
   セル幅は 320px でも約85px あるため、320px で 60.8px の
   2桁（占有幅 約75px）でも収まる。3桁以上の段は、狭幅で
   セル幅に収めるための縮小段として据え置く。
   【subtask 2160、2026-11-29 本人決定の訂正】「桁数連動で
   3つとも同じサイズ」は廃止し、並び順（件数の大きい順）の
   順位で大きさを変える：左ほど大きい（BAND_RANK_SIZES）。
   ただしそのセルの数字がセル幅に収まることが前提のため、
   順位の段と桁数フィットの段（BAND_NUMBER_SIZES）のうち
   小さい方を採る（bandCellSpec）。件数は開いた時点では左ほど
   大きい順に並ぶため桁数も左ほど多く、通常は順位の段がそのまま
   効く。3桁以上のセルが複数並ぶ場合だけ、フィット優先で隣と
   同じ大きさになりうる（現実の件数では稀な割り切り）。
   【subtask 2229、2026-12-03 本人訂正】2160の「左ほど大きく」
   は同数同サイズを満たさないため廃止し、段は並び位置ではなく
   件数の「値」で決める（bandValueRank）：異なる値の大きい順
   に段を振り、同値は必ず同じ段・同じ大きさにする（例：
   10・1・1 なら 1同士は同サイズ）。
   【subtask 2232、2026-12-03 くろにゃん指摘＋本人決定】
   フィット優先の縮小が効くと実効サイズが値の大小と逆転する
   （108件が38px級まで縮み、3件が50px級のまま残る）ため、
   実効段はより大きい値の実効段を超えないよう抑える
   （bandEffectiveSpec）。
   【subtask 2309、2026-12-05 本人＋くろこ先生で決定】数字下の
   色バーは全廃し、空いた分で数字を拡大する。拡大は最大段の
   上限で 81px まで（subtask 2312：旧 68px にバー撤去で空いた
   13px＝mt-2 8px＋バー高さ 5px を足した値で、約1.19倍。あいす
   たんレビュー P1-2 の指摘で 88px（約1.3倍）は 400px 以上で
   帯の高さが +7px 増えると分かり、「帯の高さは上げない」を
   優先して 81px へ抑えた。2番目・3番目の段は 65／49px の
   まま。帯の高さを決めるのは最大の数字のため、最大段だけが
   天井になる）。ただし vw は横幅の
   フィットが上限になる：320px 幅でも2桁がセル幅（約85px）に
   収まるよう 20.5vw に抑える（390px 幅では約80px になり、
   3桁×3でも1行に収まる範囲。3桁以上のフィット段は 320px の
   保守見積もり（約55px）で既に上限のため据え置く）。帯の
   高さは上げない。バーの代替は SummaryCell 側（タップ時の
   色フィードバック／0マスの淡色化）と、
   確認依頼が1件以上のときだけの暖色の面（従来どおり）。
   【subtask 2322、2026-12-05 あいすたんレビュー P1】帯コン
   テナの px-1 とセルの左右負マージン -4px を無くし、gap-3
   を正味の 12px にした（負マージンと合わさってセル間の実効
   隙間が 12 − 4 − 4 ＝ 4px に潰れていた）。320px 幅のセル幅
   は (320 − 40 − 24) / 3 ≒ 85px、390px 幅は (350 − 24) / 3
   ≒ 109px、内容幅は padding 10px×2 を引いた値。 */
export const BAND_DIGIT_EM = 0.616;
/* 0件セルの淡色化の強さ（subtask 2309、バーの代替②）。旧バー
   の0件時 opacity（0.55）と数字の淡色（--zero）に合わせた値で、
   マス全体へ掛けるため少し弱める。 */
export const BAND_ZERO_CELL_OPACITY = 0.65;
const BAND_NUMBER_SIZES = [
  { minPx: 34, vw: 20.5, maxPx: 81 }, // 2桁以下（subtask 2309 で拡大、2312 で 88→81 へ抑制）
  { minPx: 24, vw: 8.75, maxPx: 38 }, // 3桁
  { minPx: 19, vw: 6.6, maxPx: 32 }, // 4桁
  { minPx: 15, vw: 5.3, maxPx: 26 }, // 5桁
  { minPx: 12, vw: 4.4, maxPx: 22 }, // 6桁
] as const;

export function bandMaxDigits(counts: readonly number[]): number {
  let max = 1;
  for (const n of counts) {
    const d = String(Math.max(0, Math.floor(n))).length;
    if (d > max) max = d;
  }
  return max;
}

function bandSizeSpec(digits: number): {
  minPx: number;
  vw: number;
  maxPx: number;
} {
  if (digits <= 2) return BAND_NUMBER_SIZES[0]!;
  if (digits <= 6) return BAND_NUMBER_SIZES[digits - 2]!;
  // 【段3fix3、中6】7桁以上：320px での占有幅（桁数 × 0.616em ×
  // フォント）が 55px に収まるよう、vw を 27/桁数 にする（320px
  // では約53.2px）。minPx 6px の下限が効く 15桁以上＝100兆件超は
  // 現実の件数では到達しない。
  return { minPx: 6, vw: 27 / digits, maxPx: 16 };
}

export function bandNumberFontSize(counts: readonly number[]): string {
  const s = bandSizeSpec(bandMaxDigits(counts));
  const vw = Math.round(s.vw * 100) / 100;
  return `clamp(${s.minPx}px, ${vw}vw, ${s.maxPx}px)`;
}

/* 1件分の数字の桁数。 */
export function bandDigitCount(count: number): number {
  return String(Math.max(0, Math.floor(count))).length;
}

/* 要約帯の値の順位別の大きさ（subtask 2160→2229→2309）：段は
   並び位置ではなく件数の「値」で決める。0番目は2桁以下段と
   同じで、異なる値が小さくなるごとに一段ずつ落とす。同値は
   必ず同じ段になる。2309 で各段の上限を拡大した（68／50／38px
   → 88／65／49px）が、2312 で最大段だけ 81px へ抑えた（68px
   にバー撤去で空いた 13px を足した値。約1.19倍。400px 以上で
   帯の高さが +7px 増えるのを防ぐため。2番目・3番目の段は
   65／49px のまま）。 */
const BAND_RANK_SIZES = [
  { minPx: 34, vw: 20.5, maxPx: 81 }, // 最大の値（subtask 2309 で拡大、2312 で 88→81 へ抑制）
  { minPx: 28, vw: 16, maxPx: 65 }, // 2番目に大きい値
  { minPx: 22, vw: 12.5, maxPx: 49 }, // 3番目に大きい値
] as const;

function bandRankSpec(rank: number): {
  minPx: number;
  vw: number;
  maxPx: number;
} {
  const r = Math.min(Math.max(0, Math.floor(rank)), BAND_RANK_SIZES.length - 1);
  return BAND_RANK_SIZES[r]!;
}

/* 件数の「値の順位」（subtask 2229）：帯に並ぶ件数のうち
   異なる値の大きい順の順位。0 = 最大の値。同値は必ず同じ
   順位になる（例：10・1・1 なら 10 が 0番、1 が 1番）。
   段の数は BAND_RANK_SIZES の段数で頭打ちにする。 */
export function bandValueRank(
  count: number,
  counts: readonly number[],
): number {
  const n = Math.max(0, Math.floor(count));
  const distinct = [...new Set(counts.map((c) => Math.max(0, Math.floor(c))))].sort(
    (a, b) => b - a,
  );
  const i = distinct.indexOf(n);
  if (i < 0) return 0;
  return Math.min(i, BAND_RANK_SIZES.length - 1);
}

/* セルごとの基礎段：値の順位の段と、その数字自身の桁数フィットの
   段（bandSizeSpec）のうち上限が小さい方。フィット側が小さい
   ときは狭幅でセル幅に収めることを優先する。実際に使う実効段は
   bandEffectiveSpec で逆転を抑えたもの。 */
function bandCellSpec(count: number, counts: readonly number[]): {
  minPx: number;
  vw: number;
  maxPx: number;
} {
  const fit = bandSizeSpec(bandDigitCount(count));
  const byRank = bandRankSpec(bandValueRank(count, counts));
  return fit.maxPx <= byRank.maxPx ? fit : byRank;
}

/* セルごとの実効段（subtask 2232）：基礎段（bandCellSpec）を
   そのまま使うと、大きい値が桁数フィットで小さな段に落ちた
   とき（例：108件は3桁フィットで38px級）、それより小さい値が
   値の段のまま残って（例：3件は50px級）実効サイズが値の大小と
   逆転する。値の大きい順に、自分の基礎段と「それより大きい値
   の実効段」との要素ごと（minPx・vw・maxPx）の最小を採る
   ことで、どの画面幅でも小さい値の実効サイズが大きい値の
   実効サイズを超えないことを保証する。同値は同じ基礎段・同じ
   天井から同じ実効段になる。段の決め方自体（bandValueRank の
   同値同順位と bandCellSpec のフィット優先）は変えない。 */
function bandEffectiveSpec(
  count: number,
  counts: readonly number[],
): { minPx: number; vw: number; maxPx: number } {
  const target = Math.max(0, Math.floor(count));
  const values = [
    ...new Set([...counts, target].map((c) => Math.max(0, Math.floor(c)))),
  ].sort((a, b) => b - a);
  let ceiling: { minPx: number; vw: number; maxPx: number } | null = null;
  let result: { minPx: number; vw: number; maxPx: number } | null = null;
  for (const v of values) {
    const base = bandCellSpec(v, counts);
    const eff: { minPx: number; vw: number; maxPx: number } =
      ceiling === null
        ? base
        : {
            minPx: Math.min(base.minPx, ceiling.minPx),
            vw: Math.min(base.vw, ceiling.vw),
            maxPx: Math.min(base.maxPx, ceiling.maxPx),
          };
    if (v === target) result = eff;
    ceiling = eff;
  }
  // values は target を含むため result は必ず決まる。
  return result!;
}

/* セルごとの数字のフォントサイズ（subtask 2160→2229→2232）：
   帯に並ぶ件数の値で決まる（同値は同サイズ、実効サイズは値の
   大小と逆転しない）。帯への適用はこの関数を使う。counts は
   帯に並ぶ全セルの件数。 */
export function bandNumberFontSizeAt(
  count: number,
  counts: readonly number[],
): string {
  const s = bandEffectiveSpec(count, counts);
  const vw = Math.round(s.vw * 100) / 100;
  return `clamp(${s.minPx}px, ${vw}vw, ${s.maxPx}px)`;
}

/* 指定したビューポート幅で実際に使われる数字のフォントサイズ
   （px、セルごと）。検算・テスト用。 */
export function bandNumberFontPxAt(
  count: number,
  counts: readonly number[],
  viewportWidth: number,
): number {
  const s = bandEffectiveSpec(count, counts);
  return Math.min(s.maxPx, Math.max(s.minPx, (s.vw * viewportWidth) / 100));
}

/* 数字の占有幅の見積もり（px、セルごと）。 */
export function bandNumberWidthPxAt(
  count: number,
  counts: readonly number[],
  viewportWidth: number,
): number {
  return (
    bandNumberFontPxAt(count, counts, viewportWidth) *
    BAND_DIGIT_EM *
    bandDigitCount(count)
  );
}

/* 指定したビューポート幅で実際に使われる数字のフォントサイズ
   （px）。検算・テスト用。 */
export function bandNumberFontPx(
  counts: readonly number[],
  viewportWidth: number,
): number {
  const s = bandSizeSpec(bandMaxDigits(counts));
  return Math.min(s.maxPx, Math.max(s.minPx, (s.vw * viewportWidth) / 100));
}

/* 数字の占有幅の見積もり（px、1桁 = BAND_DIGIT_EM em）。 */
export function bandNumberWidthPx(
  counts: readonly number[],
  viewportWidth: number,
): number {
  return (
    bandNumberFontPx(counts, viewportWidth) *
    BAND_DIGIT_EM *
    bandMaxDigits(counts)
  );
}

/* 要約帯の1セル（見た目ラウンド第2段・段3、仕様 §6.1／R3-1.1）：
   数字は最大81px 級／800・等幅（tabular-nums。段7-B-1 で
   モックのスケールへ上げ、subtask 2309 で約1.3倍まで拡大し、
   subtask 2312 で 81px（約1.19倍）へ抑えた）。
   色は意味で付ける（確認依頼＝暖色／作業中＝緑／報告（未読）
   ＝未読の水色）。0件は数字を淡色（--zero）にし、マス全体も
   少し薄くする（subtask 2309）。
   確認依頼のセルは件数が1以上のときだけ暖色の面を持つ。
   【段7-A-5、仕様 §10.8、subtask 1806】セルは全項目同形
   （数字＋短いラベル）に揃え、セル内に案件名や待ち
   時間は入れない。待ち時間は確認依頼側へ移した（最長は
   確認依頼セクションの見出し、個別は各カード内）。暖色の面は
   意味色の扱いとして残す。
   【段3fix1、中6】狭幅（320px 級）では大きな数字がセル幅を超えて
   隣の面に被るため、数字とラベルの大きさは vw 連動の clamp で
   縮める（当初は R3-1.1 の「3つとも同じ大きさ」を保っていた）。
   【段3fix2、中6】3〜4桁では vw 連動だけではなお収まらないため、
   数字の clamp は最大桁数に応じて切り替えていた。
   【subtask 2160】「3つとも同じ大きさ」は本人の決定で廃止。
   大きさはセルごとに、並びの順位（左ほど大きい）とその数字の
   桁数フィットで決める（bandNumberFontSizeAt）。
   【subtask 2229、2026-12-03 本人訂正】2160の「左ほど大きく」
   は廃止し、大きさは件数の値で決める。同値は必ず同じ大きさに
   する（bandValueRank）。
   全件0（small）のときは数字とラベルを横並びにして帯自体を
   低くする（仕様 §6.1.1「帯自体を低くし」）。 */
function SummaryCell({
  label,
  count,
  color,
  onClick,
  ariaLabel,
  marker,
  surface,
  small,
  disabled,
  numberFontSize,
  children,
}: {
  label: string;
  count: number;
  color: string;
  onClick: () => void;
  ariaLabel: string;
  marker?: ReactNode;
  surface?: boolean;
  small?: boolean;
  disabled?: boolean;
  // 数字のフォントサイズ（セルごと、件数の値と桁数フィットで決まる。
  // subtask 2160→2229。未指定時は最大段のフォールバック）。
  numberFontSize?: string;
  children?: ReactNode;
}) {
  const zero = count === 0;
  // 【subtask 2309】バーの代替と淡色化の土台：タップ時の色
  // フィードバック（.vis-band-cell、theme.css）はセルの意味色を
  // --band-accent で受け取る。0件セルはマスごと少し薄くする
  // （代替②。旧バーの 0件時 opacity 0.55 と数字の --zero に
  // 合わせ、やりすぎない 0.65）。
  // 【subtask 2312、あいすたんレビュー P2-1】タップ時の色
  // フィードバックの余白は全セル共通にする：padding
  // "8px 10px"＋負マージン "-8px 0" で、帯の高さは変えず
  // に見た目のタップ領域を揃える（従来は暖色の面を持つセル
  // だけに付いていて、他のセルは 0px で窮屈だった）。
  // 【subtask 2322、あいすたんレビュー P1】横の負マージン
  // -4px はやめた：gap-3（12px）と合わさってセル間の実効
  // 隙間が 12 − 4 − 4 ＝ 4px に潰れていたため。margin を
  // "-8px 0" にし、帯コンテナの px-1 も無くして gap-3 を
  // 正味の 12px にする（縦方向の -8px は帯の高さを変えず
  // にタップ領域を揃えるため残す）。
  // 【subtask 2312、P2-2】0件の淡色化は small 分岐より前に
  // 決める：全件0の小型表示でも 0.65 と data-band-zero が付く。
  const cellStyle: Record<string, string | number> = {
    "--band-accent": zero ? "var(--zero)" : color,
    padding: "8px 10px",
    margin: "-8px 0",
  };
  if (zero) cellStyle.opacity = BAND_ZERO_CELL_OPACITY;
  if (small) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={ariaLabel}
        data-band-cell="true"
        data-band-zero={zero ? "true" : undefined}
        className="vis-pressable vis-band-cell flex min-w-0 flex-1 flex-row items-center gap-2 rounded-2xl text-left"
        style={cellStyle}
      >
        <span
          className="vis-num font-extrabold leading-none"
          style={{
            fontSize: "clamp(22px, 7vw, 28px)",
            letterSpacing: "-0.03em",
            color: zero ? "var(--zero)" : color,
          }}
        >
          {count}
        </span>
        <span
          className="flex items-center gap-1.5 font-semibold"
          style={{
            color: "var(--sub)",
            // 【subtask 2309】ラベルは12px未満にしない。
            fontSize: "12px",
          }}
        >
          {marker}
          {label}
        </span>
        {children}
      </button>
    );
  }
  if (surface) {
    // 確認依頼が1件以上のときだけ暖色の面を持つ（subtask 2309
    // でも維持する決まり③。呼び出し側が surface を決め、他の
    // セルには渡らない）。余白は全セル共通の土台（上記）を使う。
    cellStyle.background =
      "color-mix(in srgb, var(--waiting) 12%, var(--surface))";
  }
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      data-band-cell="true"
      data-band-zero={zero ? "true" : undefined}
      className="vis-pressable vis-band-cell flex min-w-0 flex-1 flex-col items-start rounded-2xl text-left"
      style={cellStyle}
    >
      <span
        className="vis-num font-extrabold leading-none"
        style={{
          fontSize: numberFontSize ?? "clamp(34px, 20.5vw, 81px)",
          // 字詰めはモック実測の -0.05em（段7-B-1）。
          letterSpacing: "-0.05em",
          color: zero ? "var(--zero)" : color,
        }}
      >
        {count}
      </span>
      <span
        className="mt-1.5 flex items-center gap-1.5 font-semibold"
        style={{
          color: "var(--sub)",
          // 【subtask 2309】ラベルは12px未満にしない。
          fontSize: "12px",
        }}
      >
        {marker}
        {label}
      </span>
      {/* 【subtask 2309】数字下の色バーは全廃した。バーの代替は
          タップ時の色フィードバック（.vis-band-cell:active）・
          0マスの淡色化。マス間の薄い縦線は subtask 2319
          （2026-12-05 本人「間の線いらーん」）で全廃し、
          くろにゃんのモック（セルに面・枠・線なし、余白で
          分ける形）に寄せた。 */}
      {children}
    </button>
  );
}

/* 待ち時間の短い表記（確認依頼セクション見出しの「最長◯待ち」と、
   確認依頼カード内の個別の「◯待ち」用。段7-A-5、仕様 §10.8）。
   App.tsx の ItemCard からも使うため export する。 */
export function formatWaitMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes}分`;
  if (minutes < 60 * 24) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m > 0 ? `${h}時間${m}分` : `${h}時間`;
  }
  return `${Math.floor(minutes / (60 * 24))}日`;
}

/* 第5章メニューの線画アイコン（subtask 1999、統合案 §4 第5章）：
   章レールと同じ流儀（20px、stroke currentColor、fill なし）。
   全行でアイコン・タイトル・矢印の位置を固定する。 */
function ChapterMenuIcon({ kind }: { kind: "list" | "validation" | "timeline" | "files" }) {
  const common = {
    width: 20,
    height: 20,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (kind) {
    case "list":
      // リスト：全案件リスト。
      return (
        <svg {...common}>
          <path d="M9 6h11M9 12h11M9 18h11" />
          <path d="M4 6h.01M4 12h.01M4 18h.01" />
        </svg>
      );
    case "validation":
      // クリップボード＋チェック：検証・記録。
      return (
        <svg {...common}>
          <rect x="5" y="4" width="14" height="17" rx="2" />
          <path d="M9 4a3 3 0 0 1 6 0" />
          <path d="M9 13.5l2 2 4-4.5" />
        </svg>
      );
    case "timeline":
      // 棒グラフ：タイムラインで見る。
      return (
        <svg {...common}>
          <path d="M4 4v16h16" />
          <path d="M8.5 16v-5M12.5 16V8M16.5 16v-3" />
        </svg>
      );
    case "files":
      // フォルダ：成果物ファイル。
      return (
        <svg {...common}>
          <path d="M3.5 6.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
        </svg>
      );
  }
}

/* 第5章のメニュー行（subtask 1999、統合案 §4 第5章）：左に20px
   線画アイコン、タイトル＋説明（12px）、右端に「›」。行の強弱は
   2段：強い行（全案件リスト・検証・記録）は高さ64px・16px/700、
   弱い行（タイムライン・成果物ファイル）は15px/600 で高さは
   §2 のメニュー行下限56px を採る（§4 の52px は §2 の下限と
   衝突するため下限側を優先し、強弱は64px との差と文字で出す）。
   文字が欠ける場合は高さより欠けないことを優先し、min-height
   のため内容が伸びれば行も伸びる。 */
function ChapterMenuRow({
  icon,
  title,
  description,
  onClick,
  ariaLabel,
  strong,
}: {
  icon: "list" | "validation" | "timeline" | "files";
  title: string;
  description: string;
  onClick: () => void;
  ariaLabel: string;
  strong?: boolean;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel}
        className="flex w-full items-center gap-3 px-4 text-left"
        style={{ minHeight: strong ? 64 : 56 }}
      >
        <span className="flex w-5 shrink-0 items-center justify-center text-[var(--dim)]">
          <ChapterMenuIcon kind={icon} />
        </span>
        <span className="min-w-0 flex-1 py-2">
          <span
            className="block text-[var(--text)] [overflow-wrap:anywhere]"
            style={{
              fontSize: strong ? 16 : 15,
              fontWeight: strong ? 700 : 600,
            }}
          >
            {title}
          </span>
          <span className="mt-0.5 block text-xs leading-snug text-[var(--dim)]">
            {description}
          </span>
        </span>
        <span
          aria-hidden="true"
          className="shrink-0 text-lg leading-none text-[var(--dim)]"
        >
          ›
        </span>
      </button>
    </li>
  );
}

/* 要約帯の並び（仕様 §6.1／R3-1.1）：件数の大きい順。同数のときの
   固定順は 確認依頼→未読（報告）→作業中。再配置は
   画面を開き直したとき（このコンポーネントのマウント時）だけ
   行い、表示中の並び替えはしない。
   【2026-11-29 本人指示、subtask 1789】「止まってる」セルは
   要約帯から外した（トップに表示するほど大事ではないため）。
   一覧側の「止まってる」フィルタとサブタスクの「確認が必要」
   表示は従来どおり残る。 */
type BandKey = "waiting" | "reports" | "working";
const BAND_TIE_ORDER: BandKey[] = ["waiting", "reports", "working"];

export function InboxHome({
  todayProgress,
  now,
  staleCount = 0,
  waitingCount,
  workingCount,
  unreadReportCount,
  longestWaiting,
  onOpenWaiting,
  onOpenReports,
  onOpenReportsTab,
  onOpenList,
  onOpenValidation,
  // 第5章の入口（タブ集約T1・subtask 1975）：タイムラインと
  // 成果物ファイルの内部ビューを開く。
  onOpenPlans,
  onOpenFiles,
  // 第4章の全文一覧ボタンの件数表示用。
  totalReportCount,
  waitingHasDisplay,
  waitingSlot,
  liveSlot,
  queueSlot,
  sectionsSlot,
  // 第2章：キューが空のときにだけ出すプールの先頭。
  poolHeadSlot,
  // キューが空かどうかの判定用（NowNext の ranked と同じ条件で
  // App 側が数えた順位付き案件数）。
  queueCount,
  // 第3章：今日の予定の行（空のときは1行の空状態を含む）と
  // 手が空いたらプール（全行）。
  todayPlansSlot,
  poolSlot,
  // 第3章の先頭に出す「次の締切」1行（subtask 1999、統合案
  // §5-1 の本人決定 C）：最も近い締切1件の日付・案件名・残り
  // 日数（暦日ベース）。締切が1件も無ければ null で行ごと出ない。
  nextDeadline,
  onOpenDeadlines,
  // 第4章：本日の報告の行（空のときは1行の空状態を含む）。
  todayReportsSlot,
  // シート（報告の全文一覧）や案件フォームが開いている間は
  // レールを隠す（タブ集約T4）。App 側が reportSheetOpen と
  // form の有無から渡す。内部ビュー中はこのコンポーネント自体が
  // 描画されないため、ここで扱うのは重なり表示だけ。
  overlayOpen,
}: {
  todayProgress?: { hands: number[]; done: number; start_at: number };
  now?: Date;
  staleCount?: number;
  waitingCount: number;
  workingCount: number;
  // 報告の数字は「未読報告のある案件数」（仕様 §6.1／R3-2.3）。
  // 【段3fix1、中1】セル自体は0件でも常に出す（位置を固定する）。
  // 【subtask 2034】セルは件数によらず常時タップ可能で、タップで
  // 報告の全文一覧シート（onOpenReports）が直接開く。
  unreadReportCount: number;
  // 確認依頼の最長待ち（受付時刻が最も古い依頼の案件名と経過分）。
  // 【段7-A-5、仕様 §10.8】表示先は確認依頼セクションの見出し
  // （分だけを使う）。案件名は見出しにもセルにも出さない。
  longestWaiting: { title: string; minutes: number } | null;
  onOpenWaiting: () => void;
  onOpenReports: () => void;
  // 第4章から報告ビュー（未読・既読の管理）を開く入口（重複整理
  // subtask 2011、E案2でタブバーを廃止したための移設先）。
  onOpenReportsTab: () => void;
  onOpenList: () => void;
  onOpenValidation: () => void;
  onOpenPlans: () => void;
  onOpenFiles: () => void;
  totalReportCount: number;
  // 確認依頼スロットに表示中の行（応答直後の処理状態カード含む）
  // があるか（段3fix1、高3）。0件でも処理状態のカードが見えて
  // いる間は「確認依頼はありません」を出さない。
  waitingHasDisplay: boolean;
  waitingSlot: ReactNode;
  liveSlot: ReactNode;
  queueSlot: ReactNode;
  sectionsSlot: ReactNode;
  poolHeadSlot: ReactNode;
  queueCount: number;
  todayPlansSlot: ReactNode;
  poolSlot: ReactNode;
  nextDeadline?: {
    dateLabel: string;
    title: string;
    daysLabel: string;
  } | null;
  onOpenDeadlines?: () => void;
  todayReportsSlot: ReactNode;
  overlayOpen: boolean;
}) {
  const nowRef = useRef<HTMLDivElement | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const reportsRef = useRef<HTMLDivElement | null>(null);
  // タブ集約T4・subtask 1861：アイコンレール用の参照。第3章・
  // 第5章は要約帯タップの行き先が無かったため、ここで初めて
  // ref を持つ（第1・2・4章は従来の ref を流用する）。
  const bandRef = useRef<HTMLDivElement | null>(null);
  const todayRef = useRef<HTMLElement | null>(null);
  const itemsRef = useRef<HTMLElement | null>(null);
  // レールの表示条件：要約帯が見えている間は隠す（最上部では
  // 出さない）。初期値は見えている扱い（開いた瞬間は最上部）。
  const [bandVisible, setBandVisible] = useState(true);
  // スクロールスパイの現在位置（章の id。未確定の間は null）。
  const [activeChapter, setActiveChapter] = useState<string | null>(null);
  // 検証用フラグ：レールの有無。この端末の localStorage にだけ残る。
  const [railEnabled, setRailEnabled] = useState<boolean>(() =>
    readRailEnabled(),
  );
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const band = bandRef.current;
    if (!band) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setBandVisible(entry.isIntersecting);
      },
      { threshold: 0 },
    );
    observer.observe(band);
    return () => observer.disconnect();
  }, []);
  // スクロールスパイ：章のうち画面の中央帯（上から20%〜70%）に
  // 入っているもののうち最も上に近いものを現在位置とする。第1章は
  // 両方0件だと描画自体が無く、件数の変化で出入りするため、件数
  // が変わるたびに観察対象を組み直す。
  const hasTurn = waitingCount > 0 || waitingHasDisplay;
  const chapter1Present = hasTurn || unreadReportCount > 0;
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const targets = new Map(
      [
        nowRef.current,
        progressRef.current,
        todayRef.current,
        reportsRef.current,
        itemsRef.current,
      ]
        .filter((el): el is HTMLElement => el !== null)
        .map((el) => [el.id, el] as const),
    );
    if (targets.size === 0) return;
    // 見えている章 id の集合だけをためる。IntersectionObserver の
    // コールバックに来るのは変化したエントリだけなので、entries
    // だけから見えている章を組むと、変化しなかった章が見えていて
    // も無視されて現在地を誤判定したり、抜けた章だけが来た回は
    // 空になって直前の現在位置に張り付いたままになったりする
    // （AI Studioレビュー・高②、subtask 1984）。entries の変化を
    // 集合へ反映し、監視の開始時に全対象の初期状態がコールバック
    // へ来るため、集合は最初から全対象分がそろう。
    // 座標は集合に持たず、コールバックのたびに targets から各章の
    // 現在位置を取り直して pickActiveChapter へ渡す。帯の中に居続
    // ける章の top を使い回すと大小比較が実位置と逆転する（AI
    // Studio再レビュー・高②、subtask 1990）。
    let visibleIds: ReadonlySet<string> = new Set();
    const observer = new IntersectionObserver(
      (entries) => {
        visibleIds = updateVisibleChapterIds(
          visibleIds,
          entries.map((entry) => ({
            id: (entry.target as HTMLElement).id,
            isIntersecting: entry.isIntersecting,
          })),
        );
        const visible = [...visibleIds].flatMap((id) => {
          const el = targets.get(id);
          return el ? [{ id, top: el.getBoundingClientRect().top }] : [];
        });
        const picked = pickActiveChapter(visible);
        if (picked !== null) setActiveChapter(picked);
      },
      { rootMargin: "-20% 0px -30% 0px" },
    );
    for (const target of targets.values()) observer.observe(target);
    // 第1章が描画されていない時は、現在位置の「いま」を落とす。
    // 第1章が消えて effect が張り直された直後は、帯に入っている
    // 章が無ければ picked が null のままになり、存在しない章の
    // ハイライトが残る（幽霊ハイライト。AI Studio再レビュー・
    // 高②条件3、subtask 1990）。他の章が activeChapter に残る
    // 分は、張り直し後の最初のコールバックで実在の章へ更新される。
    if (!chapter1Present) {
      setActiveChapter((prev) => (prev === "chapter-now" ? null : prev));
    }
    return () => observer.disconnect();
  }, [chapter1Present]);
  const smoothScrollTo = (el: HTMLElement) => {
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  };
  // レールタップの行き先：該当章が描画されていればその章へ。
  // 無ければ先頭へ戻る（第1章は両方0件だと描画自体が無く、その
  // 情報は要約帯に残っているため）。
  const jumpToChapter = (chapterId: ChapterRailId) => {
    if (typeof document === "undefined") return;
    const existing = new Set(
      ["chapter-now", "chapter-progress", "chapter-today", "chapter-reports", "chapter-items"].filter(
        (id) => document.getElementById(id) !== null,
      ),
    );
    const targetId = resolveRailJump(chapterId, existing);
    if (targetId === null) {
      const reduced =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
      return;
    }
    const el = document.getElementById(targetId);
    if (el) smoothScrollTo(el);
  };
  // レール自体の「隠す」ボタン用（subtask 1996）。重複整理
  // （subtask 2011）で隠す操作はバー右端のボタンに一本化し、
  // ホーム最下部の切替ボタンは廃止した。
  const hideRail = () => {
    setRailEnabled(false);
    writeRailEnabled(false);
  };
  // 再表示タブ用（subtask 1998）：フラグを ON にする。最下部の
  // 切替を廃止したため、戻し方はこのタブが担う。
  const showRail = () => {
    setRailEnabled(true);
    writeRailEnabled(true);
  };
  // レールはフラグがON・要約帯が画面外・重なり表示なしのときだけ出す。
  const railVisible = railEnabled && !bandVisible && !overlayOpen;
  // 再表示タブはフラグが OFF の間だけ出す（subtask 1998）。要約帯が
  // 見えている最上部でも出す：隠した直後に最上部へ戻っても、その場
  // で戻せることが目的のため。シート／フォーム表示中はレールと
  // 同じく隠す。
  const railShowTabVisible = !railEnabled && !overlayOpen;
  const scrollToSection = (ref: RefObject<HTMLDivElement | null>) => {
    const el = ref.current;
    if (!el) return;
    smoothScrollTo(el);
  };
  const waitingMore = Math.max(0, waitingCount - (todayProgress ? 1 : 3));
  /* 要約帯の並びは開いた瞬間の件数で決め、その後は固定する
     （表示中の並び替えで押し間違いを招かない。仕様 §6.1）。
     【段3fix1、中1】報告セルも含めて3項目すべての位置を固定する。
     以前は未読0件で開くと報告セルが並びから外れ、表示中に未読が
     0件へ変わると残りのセルが横に広がって隣のボタンの位置が
     動いていた。セルの表示は常駐させ、数字と操作可否だけを
     未読数に追従させる。 */
  const bandCounts: Record<BandKey, number> = {
    waiting: waitingCount,
    reports: unreadReportCount,
    working: workingCount,
  };
  const [bandOrder] = useState<BandKey[]>(() =>
    BAND_TIE_ORDER.slice().sort(
      (a, b) =>
        bandCounts[b] - bandCounts[a] ||
        BAND_TIE_ORDER.indexOf(a) - BAND_TIE_ORDER.indexOf(b),
    ),
  );
  const bandAllZero =
    waitingCount + unreadReportCount + workingCount === 0;
  // 数字の大きさはセルごとに決める（subtask 2160→2229→2232）：
  // 件数の値（同値は同サイズ）と、そのセルの数字の桁数フィット。
  // 実効サイズは値の大小と逆転しない（bandEffectiveSpec）。並び
  // （bandOrder）は開いた瞬間で固定するが、大きさは件数の
  // 変化に追従させる（桁が増えた瞬間にはみ出さないように）。
  const renderBandCell = (key: BandKey) => {
    const cellFontSize = bandNumberFontSizeAt(
      bandCounts[key],
      bandOrder.map((k) => bandCounts[k]),
    );
    switch (key) {
      case "waiting":
        // 要約帯の数字タップはレールと同じジャンプ先に統一する
        // （タブ集約T1・subtask 1975）：確認依頼は第1章「いま」へ
        // スクロールする。全件一覧は第1章の「ほか n件を見る」から。
        // 【段7-A-5、仕様 §10.8】セルは同形（数字＋ラベル
        // だけ）にし、案件名・最長待ちはセル（読み上げ名を
        // 含む）から外した。最長待ちは確認依頼の見出しへ、個別の
        // 待ちは各カード内へ移した（表示の重複を作らない）。
        return (
          <SummaryCell
            key={key}
            label="確認依頼"
            count={waitingCount}
            color="var(--waiting)"
            onClick={() => scrollToSection(nowRef)}
            ariaLabel={`確認依頼 ${waitingCount}件の章へ移動`}
            surface={waitingCount > 0}
            small={bandAllZero}
            numberFontSize={cellFontSize}
          />
        );
      case "reports":
        // 【段3fix1、中1】0件でもセルは出し続け（位置の固定）、
        // ラベルに「未読」を含め、数字の意味（未読報告のある
        // 案件数）をその場で読めるようにする。
        // 数字タップの行き先は報告の全文一覧シート（onOpenReports）
        // を直接開く（2026-11-30 本人希望「報告は数字タップしたら
        // もう見れるようにしたい」、subtask 2034）。従来は第1章
        // 「いま」の「未読の報告」欄へスクロールしていたが
        // （AI Studioレビュー・低⑤、subtask 1985）、未読0件では
        // セル自体が無効化されて何も起きず、確認依頼も未読も
        // 0件のときは第1章自体が描画されず行き先も無かった。
        // シートは未読バッジ付きで全文がその場で読め、0件でも
        // 一覧が開くため、件数によらず常時タップ可能にする。
        return (
          <SummaryCell
            key={key}
            label="報告（未読）"
            count={unreadReportCount}
            color="var(--unread-report)"
            onClick={onOpenReports}
            ariaLabel={`報告の一覧を開く（未読 ${unreadReportCount}件）`}
            small={bandAllZero}
            numberFontSize={cellFontSize}
          />
        );
      case "working":
        return (
          <SummaryCell
            key={key}
            label="作業中の案件"
            count={workingCount}
            color="var(--working)"
            onClick={() => scrollToSection(progressRef)}
            ariaLabel={`作業中の案件 ${workingCount}件の章へ移動`}
            small={bandAllZero}
            numberFontSize={cellFontSize}
            marker={
              // 【subtask 2069】点滅（.live-dot の live-pulse）は
              // 作業中が実在するときだけ付ける。従来は件数に
              // かかわらず常時 live-dot で、0件・誰も作業して
              // いないときも緑ドットが点滅していた。0件では
              // 数字と同じ淡色（--zero）の静止ドットにし、
              // レイアウト（ドットの占有幅）は変えない。
              workingCount > 0 ? (
                <span
                  className="live-dot inline-block h-2 w-2 shrink-0 rounded-full"
                  style={{ background: "var(--working)" }}
                  aria-hidden="true"
                />
              ) : (
                <span
                  className="inline-block h-2 w-2 shrink-0 rounded-full"
                  style={{ background: "var(--zero)" }}
                  aria-hidden="true"
                />
              )
            }
          />
        );
    }
  };
  // 【2026-12-07 ひろむ「PC幅が間延び」】H-dot の広幅表示を2列にする。
  const wrapColumn = (className: string, content: ReactNode) =>
    todayProgress ? <div className={className}>{content}</div> : content;
  return (
    // 下端バー分の下余白を常時確保する（subtask 2000）：バーは
    // 高さ52pxで画面下端に固定されるため、本文末尾がバーに
    // 隠れないよう 64px（バー＋12pxの間）を常に空ける。出現・
    // 消失やフラグ切替で余白を変えるとスクロール位置が動いて
    // しまうため、常時確保で開閉時のスクロール位置補正を不要に
    // している（統合案 §6）。バー非表示中の再表示タブ（下端・
    // 中央の細いタブ）も同じ余白の中に収まる。
    // 2026-12-07 赤いカードが無いときは今日すすんだ手を全幅に（処理中のカードだけ残る時を含む）
    <div className={todayProgress ? `hdot-home pb-20${waitingCount > 0 ? " hdot-has-turn" : ""}` : "pb-20"}>
      {todayProgress && now && <>
        <header className="hdot-home-head"><h1>進捗ボード</h1><time>{boardClock(now)}</time></header>
        <TodayPanel today={todayProgress} now={now} />
      </>}
      {/* 要約帯（見た目ラウンド第2段・段3、仕様 §6.1／R3-1.1）：
          数字は3つ——確認依頼／報告（未読）／作業中の
          案件。並びは件数の大きい順（同数は固定順）で、開いた
          瞬間に決めて表示中は動かさない。数字は最大68px 級／800・
          等幅を基準に、当初は3つとも同じ大きさだった（狭幅では
          clamp で一律に縮小、段3fix1・中6。68px 級は段7-B-1 で
          モックへ寄せた）。
          【subtask 2160、2026-11-29 本人決定の訂正】同じ大きさは
          廃止し、左ほど大きくする（順位別の段＋桁数フィット、
          bandNumberFontSizeAt）。
          【subtask 2309、2026-12-05】数字下の色バーは全廃し、
          数字を拡大した（subtask 2312 で最大 81px・約1.19倍へ
          抑制。帯の高さは上げない）。代替はタップ時の色
          フィードバック・0マスの淡色化。マス間の薄い縦線は
          subtask 2319 で全廃した（くろにゃんのモックに寄せ、
          余白で分ける）。
          作業中セルの緑ドットの点滅は
          作業中が実在するときだけ（subtask 2069）。
          確認依頼は暖色の面を持ち、帯の直下の
          カードと合わせて「本人の番」を作る。【段7-A-5、仕様
          §10.8】セル内にあった依頼名＋最長待ち時間は確認依頼
          側へ移した（最長は第1章の確認依頼見出し、個別は各
          カード内）。【2026-11-29 本人決定、subtask 1840】
          要約帯の脇に置いていた「結果待ち ◯件」の小チップ表示は
          丸ごと削除した（2026-11-27 の「脇の小さい表示にする」
          決定を本人が覆した）。一覧側の「結果待ち」フィルタと
          案件の「結果待ち」ステータス自体は残る。
          数字と押した先の絞り込みの集計条件は一致させる：
          確認依頼＝掲載済みの確認依頼、作業中＝作業中の案件数、
          報告＝未読の報告のある案件数。
          【2026-11-29 本人指示、subtask 1789】「止まってる」セルは
          要約帯から外した（トップに表示するほど大事ではない）。
          「確認が必要」の検知自体は一覧側の「止まってる」
          フィルタとサブタスク表示に残る。
          数字タップの行き先はレールと同じジャンプ先に統一する
          （タブ集約T1・subtask 1975）：確認依頼→第1章、作業中→
          第2章へスクロールする。報告（未読）だけは例外で、全文
          一覧シートを直接開く（2026-11-30 本人希望、subtask
          2034。経緯は報告セル側のコメントに記録）。
          【段3fix1、中1】報告セルは0件でも常駐させ、位置を固定
          する（仕様 §6.1 の「0件で枠ごと出さない」は、開いたまま
          でも新着が数字に出て、セルの出入りで隣が動かないことを
          優先して置き換えた）。 */}
      {!todayProgress && <div
        ref={bandRef}
        role="navigation"
        aria-label="概要"
        className="vis-rise mb-4 flex items-stretch gap-3"
      >
        {/* 【subtask 2319、2026-12-05 本人「間の線いらーん」】
            マス間の薄い縦線は全廃した。くろにゃんのモック
            （セルに面・枠・線なし、余白で分ける形）に寄せ、
            セル間は flex の gap（12px）だけで分ける。
            【subtask 2322】帯コンテナの px-1 とセルの左右負
            マージン -4px を無くし、gap-3 を正味の 12px に
            した（あいすたんレビュー P1：実効隙間が 4px に
            潰れていた）。 */}
        {bandOrder.map((key) => renderBandCell(key))}
      </div>}
      {/* 「結果待ち ◯件」チップの行は subtask 1840 で削除した。
          チップ行が担っていた下余白（mb-4）は要約帯側へ移した。 */}

      {/* 第1章「いま」（タブ集約T1・subtask 1975）：確認依頼（暖色）
          のブロック。確認依頼は先頭3件までで、残りは全件一覧
          （内部ビュー）へのボタンから。
          【2026-11-29 本人決定、subtask 1828】未解決の確認依頼が
          0件で表示中の行も無いときはセクション自体を出さない
          判断は、章ごと出さない形で引き継ぐ。処理状態カードが
          見えている間（waitingHasDisplay）は章を残す：済の猶予
          バー（取り消し導線）ごと消えると機能が落ちるため。
          【2026-11-30 本人指示、subtask 2039】第1章に出していた
          未読報告のタイトル一覧（見出し「未読の報告」＋最大3件＋
          「ほか n件を見る」ボタン）は撤去した。要約帯の
          「報告（未読）」の数字タップで全文一覧シートが直接開く
          （subtask 2034）ため、タイトル一覧は二重表示で不要と
          本人が判断した。未読の有無だけでは第1章は出ない。 */}
      {hasTurn && (
        <section
          id="chapter-now"
          ref={nowRef}
          aria-label="いま"
          className="vis-rise mb-6"
          style={{ animationDelay: "0.065s", scrollMarginTop: 12 }}
        >
          {/* 章の見出し「いま」は subtask 2068 で撤去した
              （2026-11-30 決定の見出しなし方針。第2章「進行中」
              の見出しは見出し整理 subtask 2005／2007 で撤去済みで、
              第1章だけ残っていたのを本人指摘 2026-12-01 で揃えた）。
              章の名前は aria-label と章 id が引き続き担う。 */}
          {hasTurn && (
            <div className={todayProgress && waitingCount > 0 ? "hdot-you" : "mb-4"}>
              {/* 【段7-A-5、仕様 §10.8、subtask 1806】最長待ち時間は
                  要約帯のセルからこの見出しへ移した（分離方式：
                  最長は見出し、個別は各カード内）。タブ集約後は
                  第1章の確認依頼の小見出しがその置き場になる。
                  【段7-C-2、仕様 §10.11(a)】残件表示（残り◯件）も
                  同じ見出しに並べる。件数は要約帯の確認依頼セルと
                  同じ waitingCount。 */}
              {/* 【見出し整理・subtask 2005／2007、2026-11-30 本人
                  訂正】「確認依頼」の見出し文字は付けない。残り件数
                  と最長待ち（2026-11-29 の本人決定で見出しに分離
                  表示する分）は情報として小さい行に残す。 */}
              {todayProgress && waitingCount > 0 && (
                <button type="button" className="hdot-you-head" onClick={onOpenWaiting} aria-label="すべての確認依頼を開く">
                  <strong>あなたの番</strong><b>{waitingCount}</b>
                </button>
              )}
              {!todayProgress && waitingCount > 0 && (
                <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
                  <span
                    className="text-xs font-bold"
                    style={{ color: "var(--waiting-text)" }}
                  >
                    残り{waitingCount}件
                  </span>
                  {longestWaiting && (
                    <span
                      className="text-xs font-bold"
                      style={{ color: "var(--waiting-text)" }}
                    >
                      最長 {formatWaitMinutes(longestWaiting.minutes)}待ち
                    </span>
                  )}
                </div>
              )}
              {/* 【段3fix1、高3】スロットは常時マウントし、応答直後の
                  処理状態カード（WaitingList が保持する）が見えている
                  間は空状態を出さない。 */}
              {waitingSlot}
              {waitingMore > 0 && (
                <button
                  type="button"
                  onClick={onOpenWaiting}
                  className="mt-2 w-full rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-sm font-bold text-[var(--text)]"
                >
                  ほか {waitingMore}件を見る
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {wrapColumn("hdot-main", <>
      {/* 第2章「進行中」（T1）：いま動いている人（緑タイル維持）と
          キューを1ブロックに統合する。キューが空なら手が空いたら
          プールの先頭をここに出す。
          【見出し整理・subtask 2005／2007、2026-11-30 本人訂正】
          章の見出し「進行中」は付けない（ライブ側の「動いている」
          ・PeopleStrip の「いま動いている人」も同様に付けない。
          同じ意味の見出しが3重に出ていた本人の指摘への回答）。
          章の区切りは余白で、章レールの現在位置表示は従来どおり
          aria-label と章 id が担う。 */}
      <section
        id="chapter-progress"
        ref={progressRef}
        aria-label="進行中"
        className="vis-rise mb-6"
        style={{ animationDelay: "0.13s", scrollMarginTop: 12 }}
      >
        {todayProgress && <div ref={bandRef} className="hdot-mini">
          <button type="button" onClick={onOpenReports}>報告 <b>{unreadReportCount}</b></button>
          <button type="button" onClick={() => scrollToSection(progressRef)}>作業中 <b>{workingCount}</b>
            {staleCount > 0 && <small>止まってる？{staleCount}</small>}
          </button>
        </div>}
        {liveSlot}
        {todayProgress && <h2 className="hdot-section-heading">キュー</h2>}
        {queueSlot}
        {queueCount === 0 && poolHeadSlot}
      </section>
      </>)}

      {wrapColumn("hdot-side", <>
      {/* 第3章「今日」（T1）：今日の予定（リスト形式、時間・案件名・
          担当のみ）＋手が空いたらプール。今日の予定が無い日は
          予定の欄を1行に縮める。プールはキューがあるときにだけ
          ここへ出し、キューが空のときは第2章の先頭だけに出す
          （AI Studioレビュー・中③、subtask 1985：両方出すと
          ReservePoolSheet が2つ同時マウントになる）。 */}
      <section
        id="chapter-today"
        ref={todayRef}
        aria-label="今日"
        className="vis-rise mb-10"
        style={{ scrollMarginTop: 12 }}
      >
        <h2 className="mb-3 text-[22px] font-bold tracking-tight text-[var(--text)]">
          今日
        </h2>
        {/* 次の締切（subtask 1999、統合案 §5-1 の本人決定 C）：
            締切セクション自体は現位置（最近の動きの下）のまま、
            ここには最も近い1件だけを1行で出す。タップで締切
            セクションへ飛ぶ。残り日数は暦日ベース（todayPlans.ts
            の calendarDaysUntil が基準）。 */}
        {nextDeadline != null && (
          <button
            type="button"
            onClick={() => onOpenDeadlines?.()}
            aria-label={`次の締切「${nextDeadline.title}」の欄へ移動`}
            className="mb-4 flex min-h-[44px] w-full items-center gap-2 text-left"
          >
            <span className="shrink-0 text-xs font-bold text-[var(--dim)]">
              次の締切
            </span>
            <span className="shrink-0 text-sm font-bold tabular-nums text-[var(--text)]">
              {nextDeadline.dateLabel}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--text)]">
              {nextDeadline.title}
            </span>
            <span className="shrink-0 text-xs font-bold text-[var(--text)]">
              {nextDeadline.daysLabel}
            </span>
            <span
              aria-hidden="true"
              className="shrink-0 leading-none text-[var(--dim)]"
            >
              ›
            </span>
          </button>
        )}
        <h3 className="mb-1 text-[17px] font-semibold tracking-tight text-[var(--text)]">
          今日の予定
        </h3>
        {todayPlansSlot}
        {queueCount > 0 && <div className="mt-6">{poolSlot}</div>}
      </section>

      {/* 第4章「報告」（T1）：本日の報告と履歴の置き場。未読は第1章
          に統合済みなので、ここは「本日の報告」と全文一覧への入口。
          全文一覧のシート化は T2（sub 1860）の範囲で、T1 では
          既存の報告内部ビューへつなぐ。 */}
      <section
        id="chapter-reports"
        ref={reportsRef}
        aria-label="報告"
        className="vis-rise mb-10"
        style={{ scrollMarginTop: 12 }}
      >
        <h2 className="mb-3 text-[22px] font-bold tracking-tight text-[var(--text)]">
          報告
        </h2>
        {/* 最新報告と全文一覧を1つの面に統合（subtask 1999、
            統合案 §4 第4章／§5-2 の本人決定 Y）：面の内部余白は
            16px、最新報告（スロット側）との境界は1px細線、最終行
            は高さ48pxの「全文一覧 N件 ›」で全体タップ可。旧来の
            点線ボタンは廃止した。 */}
        <div className="overflow-hidden rounded-[12px] border border-[var(--border)] bg-[var(--surface)]">
          <div className="p-4">{todayReportsSlot}</div>
          <button
            type="button"
            onClick={onOpenReports}
            aria-label={`報告の全文一覧（${totalReportCount}件）を開く`}
            className="flex h-12 w-full items-center gap-2 border-t border-[var(--border)] px-4 text-left text-sm font-bold text-[var(--text)]"
          >
            全文一覧
            <span className="tabular-nums">{totalReportCount}件</span>
            <span
              aria-hidden="true"
              className="ml-auto text-base leading-none text-[var(--dim)]"
            >
              ›
            </span>
          </button>
          {/* 報告ビュー（未読・既読の管理）への入口：下部タブバー
              の廃止（重複整理 subtask 2011、E案2）で、タブから
              開いていた報告ビューの置き場をこの章へ移した。 */}
          <button
            type="button"
            onClick={onOpenReportsTab}
            aria-label="報告ビュー（未読・既読の管理）を開く"
            className="flex h-12 w-full items-center gap-2 border-t border-[var(--border)] px-4 text-left text-sm font-bold text-[var(--text)]"
          >
            未読・既読の管理
            <span
              aria-hidden="true"
              className="ml-auto text-base leading-none text-[var(--dim)]"
            >
              ›
            </span>
          </button>
        </div>
      </section>

      {/* 第5章「案件と検証」（T1）：全案件リスト（折りたたみ＝入口
          だけを置き、中身は内部ビュー）＋検証・記録の入口＋
          タイムラインで見る入口＋成果物ファイルの入口。行き先が
          違う入口を増やさない（検証の4グループ化は T3 の範囲で、
          T1 では4グループ名を副文で添えるだけにする）。 */}
      <section
        id="chapter-items"
        ref={itemsRef}
        aria-label="案件と検証"
        className="vis-rise mb-10"
        style={{ scrollMarginTop: 12 }}
      >
        <h2 className="mb-3 text-[22px] font-bold tracking-tight text-[var(--text)]">
          案件と検証
        </h2>
        {/* 4入口を1枚の縦1列メニューリストに統合（subtask 1999、
            統合案 §4 第5章／§5-2 の本人決定 Y）：2列にはせず、
            1px細線で区切る。行の強弱は ChapterMenuRow 側で
            2段に分ける。 */}
        <div className="overflow-hidden rounded-[12px] border border-[var(--border)] bg-[var(--surface)]">
          <ul className="divide-y divide-[var(--border)]">
            <ChapterMenuRow
              icon="list"
              title="全案件リスト"
              description="検索・フィルタつき"
              onClick={onOpenList}
              ariaLabel="全案件の一覧を開く"
              strong
            />
            <ChapterMenuRow
              icon="validation"
              title="検証・記録"
              description="今の振り返り／完了確認レビュー／失敗記録・学び／履歴・月次"
              onClick={onOpenValidation}
              ariaLabel="検証と記録を開く"
              strong
            />
            <ChapterMenuRow
              icon="timeline"
              title="タイムラインで見る"
              description="期間の流れ"
              onClick={onOpenPlans}
              ariaLabel="タイムラインで見る"
            />
            <ChapterMenuRow
              icon="files"
              title="成果物ファイル"
              description="全案件のファイルを検索"
              onClick={onOpenFiles}
              ariaLabel="成果物ファイルを開く"
            />
          </ul>
        </div>
      </section>

      {/* 下部セクション群（アクション／最近の動き／締切が近い）は
          現行のままホームの下に残す（タブ集約T1では章への組み替え
          をしない。タブの中身ではないホーム固有の欄のため、5章の
          後ろに置く形で機能を残す）。宿題一覧（手が空いたらプール）
          はタブ集約で第2章・第3章へ移したため、この位置の旧
          homeworkSlot は廃止した。 */}
      {sectionsSlot}
      </>)}

      {/* 章へ飛ぶ下端バー（タブ集約T4・subtask 1861 → subtask 2000
          で画面下端の横並びバーへ作り替え）：フラグがON・要約帯が
          画面外・重なり表示なしのときだけ出す。最上部では要約帯の
          数字タップが同じ行き先を担う。 */}
      <ChapterRail
        visible={railVisible}
        activeId={activeChapter}
        onJump={jumpToChapter}
        onHide={hideRail}
      />

      {/* バー非表示中の再表示タブ（subtask 1998 → subtask 2000 で
          下端版へ作り替え）：フラグが OFF の間、画面下端の中央に
          細いタブを常時出す。その場でバーを再表示できる。
          【重複整理 subtask 2011】ホーム最下部にあった切替ボタン
          （章レールを隠す／表示する）は、隠す操作がバー右端の
          ボタンと二重だったため廃止した。隠すはバー右端、表示
          するはこのタブに一本化する。 */}
      <ChapterRailShowTab visible={railShowTabVisible} onShow={showRail} />
    </div>
  );
}
