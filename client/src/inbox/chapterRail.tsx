// 概要の章へ飛ぶ下端バー（タブ集約T4・subtask 1861 で右側
// フローティング縦型として導入 → subtask 2000 で画面下端の
// 横並びバーへ作り替え。本人の決定 2026-11-30 13:59「ボードは
// Muse アプリの中で使うため、ブラウザの下バーとの干渉は起きない」
// が根拠）。5章と1対1対応し、ラベルは全幅で表示する（縦型時代
// の xl 以上限定は、横並びでは幅に余裕があるため外した）。
// 件数の知らせは要約帯の数字に一本化し、バーにドットは付けない
// （重複整理 subtask 2011）。現在位置は色でなく中立な印（薄い
// 面＋太字）で示す。タップで該当章へ滑らかにスクロールする
// （閉じていたら先に開く——現行の章は折りたたみを持たないため、
// 描画自体が無い第1章だけ先頭へ戻る扱いにする）。
// 要約帯が画面外へ出たら出現し、最上部・シート／フォーム表示中は
// 隠す（表示条件は Home.tsx 側で決める）。
// 高さは52px目安（統合案 §3）。本文側はバーの高さ分の下余白を
// 常時確保する（Home.tsx のルートに pb-16）。出現・消失や
// フラグ切替で余白を変えるとスクロール位置が動いてしまうため、
// 常時確保で開閉時のスクロール位置補正を不要にしている
// （統合案 §6 の必須検証）。
// 実機で使うかどうかを観察する検証用フラグ付き：この端末の
// localStorage にだけ残る（スクショ用ダミー表示と同じ流儀）。
// 隠す操作はバー自体の右端の「隠す」ボタンに一本化した
// （重複整理 subtask 2011。ホーム最下部の切替ボタンは廃止）。
// 戻す操作は、バーが非表示の間は画面下端に常時出る細い
// 再表示タブが担う（フラグを ON にする）。
// 【配置】画面下端に置く。下部タブバーは重複整理
// （subtask 2011、E案2）で廃止したため、下端に常駐する固定
// 要素はこのバーだけになり、持ち上げは不要になった。本文側
// の下余白は Home.tsx のルートの pb-16 と App.tsx の main の
// pb-16 が確保している。
import type { CSSProperties} from "react";

export type ChapterRailId =
| "chapter-now"
| "chapter-progress"
| "chapter-today"
| "chapter-reports"
| "chapter-items";

export const CHAPTER_RAIL_ITEMS: readonly {
id: ChapterRailId;
label: string;
}[] = [
{ id: "chapter-now", label: "いま"},
{ id: "chapter-progress", label: "進行中"},
{ id: "chapter-today", label: "今日"},
{ id: "chapter-reports", label: "報告"},
{ id: "chapter-items", label: "案件と検証"},
];

/* 章の線画アイコン（タブの線画SVG＋ラベル常時併記の流儀に合わせる。
24x24、stroke currentColor、fill なし）。 */
function RailIcon({ id}: { id: ChapterRailId}) {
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
switch (id) {
case "chapter-now":
// 時計：いま。
return (
<svg {...common}>
<circle cx="12" cy="12" r="9" />
<path d="M12 7v5l3 2" />
</svg>
);
case "chapter-progress":
// 再生三角：進行中。
return (
<svg {...common}>
<circle cx="12" cy="12" r="9" />
<path d="M10 8.5l5 3.5-5 3.5z" />
</svg>
);
case "chapter-today":
// カレンダー：今日。
return (
<svg {...common}>
<rect x="3.5" y="5" width="17" height="16" rx="2" />
<path d="M3.5 10h17M8 3v4M16 3v4" />
</svg>
);
case "chapter-reports":
// 文書：報告。
return (
<svg {...common}>
<path d="M6 3h8l4 4v14H6z" />
<path d="M14 3v4h4M9 12h6M9 16h6" />
</svg>
);
case "chapter-items":
// リスト＋チェック：案件と検証。
return (
<svg {...common}>
<path d="M9 6h11M9 12h11M9 18h11" />
<path d="M3.5 6l1.2 1.2L7 4.8M3.5 12l1.2 1.2L7 10.8M3.5 18l1.2 1.2L7 16.8" />
</svg>
);
}
}

/* 「隠す」ボタンの線画アイコン（章アイコンと同じ流儀）：下端へ
寄せたパネルと、下向きのシェブロンで「しまう」を表す。 */
function HideRailIcon() {
return (
<svg
width={20}
height={20}
viewBox="0 0 24 24"
fill="none"
stroke="currentColor"
strokeWidth={1.8}
strokeLinecap="round"
strokeLinejoin="round"
aria-hidden={true}
>
<rect x="3.5" y="4.5" width="17" height="15" rx="2" />
<path d="M3.5 15h17" />
<path d="M9.5 8.5L12 11l2.5-2.5" />
</svg>
);
}

/* 再表示タブの線画アイコン（「隠す」と対）：下端のパネルと、上向き
のシェブロンで「引き出す」を表す。 */
function ShowRailIcon() {
return (
<svg
width={18}
height={18}
viewBox="0 0 24 24"
fill="none"
stroke="currentColor"
strokeWidth={1.8}
strokeLinecap="round"
strokeLinejoin="round"
aria-hidden={true}
>
<rect x="3.5" y="4.5" width="17" height="15" rx="2" />
<path d="M3.5 15h17" />
<path d="M9.5 11L12 8.5l2.5 2.5" />
</svg>
);
}

/* スクロールスパイの純粋部分：見えている章のうち最も上に近い
（top が小さい）ものを現在位置とする。見えている章が無ければ
null（呼び出し側は直前の現在位置を保つ）。top は呼び出し時点で
測った現在位置でなければならない（古い top の使い回しは大小
関係が実位置と逆転する。AI Studio再レビュー・高②、subtask 1990）。 */
export function pickActiveChapter(
visible: readonly { id: string; top: number}[],
): string | null {
if (visible.length === 0) return null;
let best = visible[0]!;
for (const v of visible) {
if (v.top < best.top) best = v;
}
return best.id;
}

/* スクロールスパイの状態集計（純粋部分）：見えている章 id の集合
だけを管理する。IntersectionObserver のコールバックに来るのは
変化したエントリだけなので、entries の変化を前回の集合へ反映し、
現在見えている章 id の集合を返す。
座標（top）は集合に持たない：帯の中に居続ける章の top は古い
まま残り、pickActiveChapter の大小比較が実位置と逆転する
（上スクロールで背の高い章が居座る場合、下スクロールの速度差。
AI Studio再レビュー・高②、subtask 1990）。座標は呼び出し側が
コールバックのたびに各章の現在位置を取り直して pickActiveChapter
へ渡す（Home.tsx）。 */
export function updateVisibleChapterIds(
prevIds: ReadonlySet<string>,
entries: readonly { id: string; isIntersecting: boolean}[],
): Set<string> {
const next = new Set(prevIds);
for (const entry of entries) {
if (entry.isIntersecting) {
next.add(entry.id);
} else {
next.delete(entry.id);
}
}
return next;
}

/* レールタップの行き先：該当章が描画されていればその章へ。無ければ
null（呼び出し側は先頭へ戻る。第1章は確認依頼・未読報告とも
0件だと描画自体が無く、その情報は要約帯に残っている）。 */
export function resolveRailJump(
chapterId: string,
existingIds: ReadonlySet<string>,
): string | null {
return existingIds.has(chapterId)? chapterId: null;
}

/* 検証用フラグ（タブ集約T4）：レールの有無をこの端末だけで切り替
える。初期値は表示する（実機で使うかどうかを観察するため）。
保存できない環境では今回の表示だけ切り替わる（スクショ用ダミー
表示と同じ流儀）。 */
export const RAIL_FLAG_KEY = "inbox-chapter-rail";
export function readRailEnabled(): boolean {
try {
if (typeof window === "undefined") return true;
return window.localStorage.getItem(RAIL_FLAG_KEY)!== "0";
} catch {
return true;
}
}
export function writeRailEnabled(on: boolean): void {
try {
if (typeof window === "undefined") return;
window.localStorage.setItem(RAIL_FLAG_KEY, on? "1": "0");
} catch {
/* 保存できない環境では今回の表示だけ切り替わる */
}
}

const ACTIVE_STYLE: CSSProperties = {
background: "color-mix(in srgb, var(--text) 8%, var(--surface))",
};

/* 下端バー（subtask 2000）：画面下端の横並びの章バー。
高さ52px。章ボタンは横に5つ均等配置し、タップ領域は
高さ52px・幅44px以上を確保する。ラベルは全幅で表示する
（縦型時代の xl 限定は外した）。右端の「隠す」ボタンは区切り
線で分けて置く。下部タブバーは重複整理（subtask 2011、E案2）
で廃止したため、持ち上げ（--tabbar-height 分）は解除し、
画面下端（bottom-0）に直接置く。 */
export function ChapterRail({
visible,
activeId,
onJump,
onHide,
}: {
visible: boolean;
activeId: string | null;
onJump: (chapterId: ChapterRailId) => void;
onHide: () => void;
}) {
if (!visible) return null;
return (
<nav
aria-label="章へ移動"
className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-[var(--surface)] shadow-[var(--sheet-shadow)]"
style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom, 0px))" }}
>
<ul className="mx-auto flex h-[52px] max-w-3xl items-stretch gap-0.5 px-1">
{CHAPTER_RAIL_ITEMS.map((item) => {
const active = activeId === item.id;
return (
<li key={item.id} className="flex min-w-11 flex-1">
<button
type="button"
onClick={() => onJump(item.id)}
aria-label={`「${item.label}」の章へ移動`}
aria-current={active? "true": undefined}
className="relative flex flex-1 flex-col items-center justify-center gap-0.5 whitespace-nowrap rounded-lg px-1 py-1 text-[10px] leading-none"
style={{
color: active? "var(--text)": "var(--dim)",
fontWeight: active? 800: 700,
...(active? ACTIVE_STYLE: undefined),
}}
>
<RailIcon id={item.id} />
<span>{item.label}</span>
</button>
</li>
);
})}
{/* バー自体から隠すボタン（subtask 1996→2000 で下端版へ）：
章ボタンと混同しないよう区切り線を挟んで右端に置く。 */}
<li className="ml-1 flex items-stretch border-l border-[var(--border)] pl-1">
<button
type="button"
onClick={onHide}
aria-label="章レールを隠す"
className="flex w-11 flex-col items-center justify-center gap-0.5 whitespace-nowrap rounded-lg px-1 py-1 text-[10px] font-bold leading-none"
style={{ color: "var(--dim)"}}
>
<HideRailIcon />
<span>隠す</span>
</button>
</li>
</ul>
</nav>
);
}

/* バー非表示中の再表示タブ（subtask 1998→2000 で下端版へ作り替え）：
バーがあった場所（画面下端・中央）に張り付く細いタブ。
バーを「隠す」で閉じた後、戻す手段が遠くならないよう、非表示
の間だけ常時出す（戻し方はこのタブに一本化。重複整理
subtask 2011）。幅はタブ1個分に抑え、中央に置いて本文の操作
を奪う範囲を最小にする（高さはタップしやすいよう py-2 で
確保）。バー本体と同じく画面下端（bottom-0）に置く。
出す条件（フラグ OFF かつ重なり表示なし）は Home.tsx 側で決める。 */
export function ChapterRailShowTab({
visible,
onShow,
}: {
visible: boolean;
onShow: () => void;
}) {
if (!visible) return null;
return (
<button
type="button"
onClick={onShow}
aria-label="章レールを表示する"
className="fixed left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-[11px] font-bold shadow-[var(--sheet-shadow)]"
style={{ color: "var(--dim)", bottom: "max(12px, env(safe-area-inset-bottom, 0px))" }}
>
<ShowRailIcon />
章レールを表示
</button>
);
}
