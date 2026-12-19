/**
 * INBOX のキュー行の表示部品（抜本UI改修ステージ2、2026-11-27）。
 *
 * 見た目ラウンド（2026-11-27、subtask 1657）で、Claude案の文法へ
 * 作り替えた。正は ui_visual_impl_spec_20261127.md §4.4／§3。
 *
 * - 順位は大きな Inter の数字（キュー52px／詳細56px、tabular-nums）。
 *   Z-5：「1位だけ赤」を廃止し、色は状態色（対応待ち＝橙／結果待ち
 *   ＝紫灰）か黒に統一する。王冠と「位」の2行目は付けない。
 *   subtask 1825（最終検品 sub 1811 の残差2）：キュー行・一覧カード・
 *   操作シートでは tone="ink" を渡し、数字は状態によらず本文色
 *   （var(--ink)）に統一する（モックの「数字は黒で統一」。状態の
 *   区別はチップと面が担う）。詳細ヘッダー（size="detail"）も
 *   tone を渡さず、従来の状態色のままにする（subtask 1834 の
 *   作り直しでも色の扱いは変えていない）。
 * - 状態はチップ（淡い地＋濃い文字、角丸フル）で出す。ステータス
 *   なしはチップを出さない（「キュー内／キュー外」バッジは重複
 *   整理 subtask 2011 で廃止。識別は順位数字の有無が担う）。
 * - 作業中は緑のドット＋「作業中」の文字（決定D：ドットは明滅）。
 *   ドットは既存の .live-dot を使い、文字自体は明滅させない。
 * - 色は theme.css の統一トークンだけを使う（ダークは §6 の読み替え
 *   が theme.css 側にある）。
 */

import { INBOX_TYPE } from "./tokens";
import { waitingGuiltMeter } from "./waitingGuiltMeter";

/** キュー行で表示する案件の状態。null が「なし」。 */
export type InboxQueueStatus = "対応待ち" | "結果待ち" | "完了" | null;

/** 状態ごとの表示（ドット色とチップの地／文字）。
   重複整理（subtask 2011、三者一致7）で「キュー内／キュー外」の
   バッジは一覧から無くしたため、ステータスなしはラベルを持た
   ない（チップ自体を出さない）。キュー内外の識別は順位数字の
   有無と余白が担う（本人決定 A案2）。 */
function inboxStatusLook(status: InboxQueueStatus): {
  label: string;
  color: string;
  chipBg: string;
  chipColor: string;
  chipBorder?: string;
} {
  switch (status) {
    case "対応待ち":
      // 対応待ちの暖色は本人の番専用に独占し、作業中と混ぜない。
      return {
        label: "対応待ち",
        color: "var(--waiting)",
        chipBg: "var(--waiting-chip-bg)",
        chipColor: "var(--waiting-deep)",
      };
    case "結果待ち":
      return {
        label: "結果待ち",
        color: "var(--result)",
        chipBg: "var(--result-chip-bg)",
        chipColor: "var(--result-text)",
      };
    case "完了":
      // 完了の灰色化（見た目ラウンド第2段・段3）：地は透明
      // （--done-chip-bg）で、輪郭だけで表す。
      return {
        label: "完了",
        color: "var(--done-text)",
        chipBg: "var(--done-chip-bg)",
        chipColor: "var(--done-text)",
        chipBorder: "1px solid var(--done-text)",
      };
    default:
      return {
        label: "",
        color: "var(--faint)",
        chipBg: "var(--bg)",
        chipColor: "var(--sub)",
      };
  }
}

/** 順位数字の色（Z-5）：状態色か黒。「1位だけ赤」は廃止。
   subtask 1825 以降、この状態色が効くのは tone を渡さない呼び出し
   （詳細ヘッダーの detail サイズ）だけ。キュー系の呼び出しは
   tone="ink" で常に var(--ink) になる。 */
function rankColor(status: InboxQueueStatus): string {
  switch (status) {
    case "対応待ち":
      return "var(--waiting)";
    case "結果待ち":
      return "var(--result)";
    default:
      return "var(--ink)";
  }
}

/**
 * 順位の大きな数字1列。キューやカードの左端に置いて「何番目か」を
 * 一目で読ませる主役。数字だけ（「位」の2行目は付けない）。
 * キュー外（rank=null）の案件には何も出さない。
 * size: queue=52px（キュー行・カード・詳細ペイン見出し）、
 * queueRow=40px（キュー行の順位数字。sub 2017、2026-11-30
 * Claude案 回答①：52px から40くらいへ下げ、タイトルと
 * 上端をそろえる。幅48＝左列の幅に合わせる。カード側は
 * queue=52px のまま変えない）、
 * detail=56px（詳細ヘッダーの大きい形。subtask 1834 で統合案イ
 * （sub 1821）に作り替え：112px の横並びはスマホ幅で破綻するため、
 * 数字は 56px／800 でタイトルの上に積む形になった。例外トークン
 * --hero-detail-rank と同値。item 69 subtask 1905（D1）で詳細
 * ヘッダーの大きい形は detailSmall へ移行し、detail は旧形の
 * 参照として残す）、
 * detailSmall=16px（詳細ヘッダーの大きい形。item 69 subtask
 * 1905、D1：順位はタイトル（26px）より小さく、タイトル行の先頭
 * にインラインで置く）、
 * detailBar=24px（詳細ヘッダーの縮小形＝高さ56pxの1本バーの数字）、
 * compact=28px（カードのタイトル行）。
 * lead=68px（見た目ラウンド第2段・段4：先頭の作業中カードだけ
 * モックに合わせて順位数字を大きくする）。
 * tone="ink"（subtask 1825）：数字の色を状態によらず本文色
 * （var(--ink)）に統一する。キュー行・一覧カード・操作シートの
 * ヘッダーが対象。詳細ヘッダーは指定せず、従来の状態色
 * （rankColor）を維持する。
 * tone="working"（sub 2017、2026-11-30 Claude案 回答①）：
 * 作業中の行だけ順位数字も薄い緑（#9DB86A、バーと同じ色）にする。
 * 作業中行の地は深いオリーブ #222A1C で、その範囲では --ink が
 * 白になるため tone="ink" では白になってしまう。キュー行の
 * 呼び出しだけが使う。
 */
export function InboxRankNumber({
  rank,
  status,
  size = "queue",
  tone,
}: {
  rank: number | null | undefined;
  status?: InboxQueueStatus;
  size?: "queue" | "queueRow" | "detail" | "detailSmall" | "detailBar" | "compact" | "lead";
  tone?: "state" | "ink" | "working";
}) {
  if (rank == null) return null;
  const px =
    size === "detail"
      ? 56
      : size === "detailSmall"
        ? 16
        : size === "detailBar"
          ? 24
          : size === "compact"
            ? 28
            : size === "lead"
              ? 68
              : size === "queueRow"
                ? 40
                : 52;
  return (
    <span
      className={`flex shrink-0 ${size === "detail" || size === "detailBar" ? "justify-start" : size === "detailSmall" ? "justify-start" : "justify-center"}`}
      style={{
        width:
          size === "detail"
            ? 96
            : size === "detailSmall"
              ? 28
              : size === "detailBar"
                ? 32
                : size === "compact"
                  ? 36
                  : size === "lead"
                    ? 84
                    : size === "queueRow"
                      ? 48
                      : 62,
      }}
      aria-label={`キュー：${rank}番目`}
    >
      <span
        className="vis-num vis-rank-num font-extrabold leading-none"
        style={{
          fontSize: px,
          letterSpacing: "-0.03em",
          color:
            tone === "ink"
              ? "var(--ink)"
              : tone === "working"
                ? "#9DB86A"
                : rankColor(status ?? null),
          fontFamily: INBOX_TYPE.numericFontFamily,
        }}
      >
        {rank}
      </span>
    </span>
  );
}

/** 状態チップ：淡い地＋濃い文字のピル（§4.4.2）。
   ステータスなし（null）のときはチップ自体を出さない（重複整理
   subtask 2011 で「キュー内／キュー外」バッジを廃止）。 */
export function InboxStatusLabel({
  status,
  small,
  waitingSince,
  now,
}: {
  status: InboxQueueStatus;
  small?: boolean;
  /** 罪悪感メーターの起算点（確認依頼の掲載時刻）。 */
  waitingSince?: string | null;
  now?: Date;
}) {
  if (status === null) return null;
  const look = inboxStatusLook(status);
  const meter =
    status === "対応待ち" && now
      ? waitingGuiltMeter(waitingSince, now)
      : null;
  // level4 は濃い赤地＋白文字でコントラストを確保する（#2482）。
  // level1〜3 は淡い赤地に濃い赤文字（明暗で読み替え）。
  const guiltStyle =
    meter && meter.level > 0
      ? {
          background:
            meter.level >= 4
              ? "color-mix(in srgb, #912018 88%, var(--waiting-chip-bg))"
              : `color-mix(in srgb, #912018 ${Math.min(34, meter.redMixPercent)}%, var(--waiting-chip-bg))`,
          color: meter.level >= 4 ? "#ffffff" : "light-dark(#7a271a, #fdba74)",
          border: `1px solid color-mix(in srgb, #912018 ${Math.min(72, meter.redMixPercent + 18)}%, transparent)`,
        }
      : null;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full font-bold ${small ? "px-2 py-px text-[11px]" : "px-2.5 py-0.5 text-xs"}`}
      style={{
        background: look.chipBg,
        color: look.chipColor,
        border: look.chipBorder,
        ...guiltStyle,
      }}
      title={meter && meter.level > 0 ? meter.label : undefined}
      data-waiting-guilt-level={meter?.level}
    >
      {look.label}
      {meter && meter.level > 0 && (
        <>
          <span aria-hidden="true" className="text-[0.95em] leading-none">
            {meter.showSadFace ? `🥺 ${meter.displayDays}日` : `${meter.displayDays}日`}
          </span>
          <span className="sr-only">{meter.displayDays}日経過</span>
        </>
      )}
    </span>
  );
}

/** ヒーローカード（全面オレンジ）上の状態チップ：濃い半透明地＋白文字。
   ステータスなしのときはチップ自体を出さない（キュー行と同じ。
   重複整理 subtask 2011）。
   【段3fix1、中8】従来の白の半透明地（rgba(255,255,255,0.22)）は
   橙グラデーションと合成されて明るくなり、白文字が約3.7:1 まで
   落ちていた。地を黒の半透明（0.25）にして暗くし、白文字で
   約9:1 を確保する（実測は実施記録）。 */
export function InboxHeroStatusChip({
  status,
  waitingSince,
  now,
}: {
  status: InboxQueueStatus;
  waitingSince?: string | null;
  now?: Date;
}) {
  if (status === null) return null;
  const look = inboxStatusLook(status);
  const meter =
    status === "対応待ち" && now
      ? waitingGuiltMeter(waitingSince, now)
      : null;
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold"
      style={{
        background:
          meter && meter.level > 0
            ? `color-mix(in srgb, #b42318 ${meter.redMixPercent}%, rgba(0,0,0,0.25))`
            : "rgba(0,0,0,0.25)",
        color: "#ffffff",
      }}
      title={meter && meter.level > 0 ? meter.label : undefined}
      data-waiting-guilt-level={meter?.level}
    >
      {look.label}
      {meter && meter.level > 0 && (
        <>
          <span aria-hidden="true" className="text-[0.95em] leading-none">
            {meter.showSadFace ? `🥺 ${meter.displayDays}日` : `${meter.displayDays}日`}
          </span>
          <span className="sr-only">{meter.displayDays}日経過</span>
        </>
      )}
    </span>
  );
}

/** 状態のドットだけ（順位なしの行の左端の代用表示など）。 */
export function InboxStatusDot({ status }: { status: InboxQueueStatus }) {
  const look = inboxStatusLook(status);
  return (
    <span
      className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full"
      style={{ background: look.color }}
      aria-hidden="true"
    />
  );
}

/**
 * 作業中の表示：緑のドット＋「作業中」の文字。ドットだけが
 * .live-dot でゆっくり明滅する（prefers-reduced-motion では停止）。
 * 割り当てが2件以上なら件数を付ける（割り当て単位の数え方）。
 */
export function InboxWorkingBadge({
  assignCount,
}: {
  assignCount?: number;
}) {
  return (
    <span
      className="inline-flex items-center gap-1 whitespace-nowrap align-middle text-xs font-bold"
      style={{ color: "var(--working-ink)" }}
    >
      <span
        className="live-dot inline-block h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ background: "var(--working-ink)" }}
        aria-hidden="true"
      />
      作業中{assignCount != null && assignCount > 1 ? ` ${assignCount}件` : ""}
    </span>
  );
}
