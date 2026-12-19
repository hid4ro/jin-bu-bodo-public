/**
 * 段5（見た目ラウンド第2段・§8）のボタン様式3種と操作シートの共通部品
 * （subtask 1799、2026-11-29）。
 *
 * 様式は3種だけに統一する（§8.1）：
 * ①アイコンボタン（IconButton：浮く面の円形ボタン、当たり判定44px。
 *   段7-A-2で flat バリアントを追加：面の中に置く入口（キューの
 *   1枚シート内の行・キュー見出し）は、浮いた丸ボタンにせず地に
 *   馴染ませる。形は様式①のまま、面の装飾だけを落とす）
 * ②文字ピル（意味を文字で伝える主要ボタン。既存のピル様式をそのまま使う）
 * ③シート行（SheetRow：操作シートの行。アイコンタイル＋ラベル＋補足1行）
 *
 * アイコンはフォントの文字・記号の流用で済ませず、線で描く SVG の
 * ピクトグラムにする（§8.2）。色は currentColor で呼び出し側が決める。
 *
 * ActionSheet は §8.3 の操作シート（⋯ から開くボトムシート）：
 * - 地はシート面（--sheet-bg／--sheet-shadow、§5.2）、角丸は28px。
 * - 閉じ方は × ボタン・下スワイプ・外側タップ（＋Escape）。
 * - 描画はポータルで body 直下へ出す。行（<li>）の中から開いても、
 *   行側の transform（ドラッグ・出現アニメーション）の影響で
 *   fixed 配置がずれないようにするため。SSR／テスト環境（document
 *   が無い）ではその場に描く。
 */

import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

/* ---- SVG アイコン（線画ピクトグラム、§8.2） ---- */

function iconProps(size: number) {
  return {
    viewBox: "0 0 24 24",
    width: size,
    height: size,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
}

/** 操作の入口（3点）。文字の「⋯」ではなく円を描く。 */
export function MoreIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)} fill="currentColor" stroke="none">
      <circle cx="5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="19" cy="12" r="1.8" />
    </svg>
  );
}

/** 閉じる（×）。 */
export function CloseIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)}>
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </svg>
  );
}

/** 上シェブロン（前へ）。 */
export function ChevronUpIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)}>
      <path d="M6 15l6-6 6 6" />
    </svg>
  );
}

/** 下シェブロン（後ろへ）。 */
export function ChevronDownIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

/** 右シェブロン（畳んだ状態の開閉表示）。 */
export function ChevronRightIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)}>
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

/** ドラッグハンドル（6点グリップ）。文字の「⠿」の代わり。 */
export function GripIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)} fill="currentColor" stroke="none">
      <circle cx="9" cy="7" r="1.6" />
      <circle cx="15" cy="7" r="1.6" />
      <circle cx="9" cy="12" r="1.6" />
      <circle cx="15" cy="12" r="1.6" />
      <circle cx="9" cy="17" r="1.6" />
      <circle cx="15" cy="17" r="1.6" />
    </svg>
  );
}

/** 待避（目＋斜線＝隠す）。 */
export function HideIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)}>
      <path d="M3 3l18 18" />
      <path d="M10.6 5.1A9.8 9.8 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-2.9 3.7" />
      <path d="M6.6 6.9A16.9 16.9 0 0 0 2 12s3.5 7 10 7a9.9 9.9 0 0 0 4.4-1.3" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </svg>
  );
}

/** キューから外す（箱から矢印が出る）。 */
export function QueueOutIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5" />
      <path d="M21 12H9" />
    </svg>
  );
}

/** キューに追加（箱へ矢印が入る）。 */
export function QueueInIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)}>
      <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
      <path d="M10 17l5-5-5-5" />
      <path d="M15 12H3" />
    </svg>
  );
}

/** コピー（重なった2枚）。 */
export function CopyIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)}>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

/** 編集（鉛筆）。段6-3で一覧 ItemCard の操作シート用に新設。 */
export function PencilIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)}>
      <path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="M15 5l4 4" />
    </svg>
  );
}

/** 戻る（左矢印）。 */
export function ArrowLeftIcon({ size = 16 }: { size?: number }) {
  return (
    <svg {...iconProps(size)}>
      <path d="M19 12H5" />
      <path d="M11 18l-6-6 6-6" />
    </svg>
  );
}

/** 説明（円＋i）。文字の「ⓘ」「i」の流用ではなく線で描く（§8.2）。 */
export function InfoIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <circle cx="12" cy="7.6" r="1.15" fill="currentColor" stroke="none" />
    </svg>
  );
}

/* ---- 下部タブバーのアイコン（段6・§9.1／§10.7、subtask 1800） ----
   タブは線画SVG（20px）＋ラベル（11px）の常時併記。モチーフの
   方向性は §10.7 の定め：概要＝枠・面（大小の矩形のダッシュ
   ボード）、報告＝吹き出し、予定＝カレンダー、検証＝グラフ系。
   線幅・丸みは上のアイコン群と揃える（iconProps 共通）。 */

/** 概要（ダッシュボード：大小の矩形を配置した面の表現）。 */
export function OverviewIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)}>
      <rect x="3" y="3" width="8" height="10" rx="2" />
      <rect x="13" y="3" width="8" height="6" rx="2" />
      <rect x="13" y="11" width="8" height="10" rx="2" />
      <rect x="3" y="15" width="8" height="6" rx="2" />
    </svg>
  );
}

/** 報告（吹き出し）。 */
export function ReportIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)}>
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
    </svg>
  );
}

/** 予定（カレンダー）。 */
export function CalendarIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)}>
      <path d="M8 2v4" />
      <path d="M16 2v4" />
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M3 10h18" />
    </svg>
  );
}

/** 検証（棒グラフ）。 */
export function ChartIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)}>
      <path d="M7 20v-6" />
      <path d="M12 20V8" />
      <path d="M17 20v-9" />
      <path d="M4 20h16" />
    </svg>
  );
}

/** 成果物（フォルダ）。タブ集約T3（subtask 1857）で下部バーが
    概要／報告／成果物の3枠になった際に、§10.7 の「線画SVG＋
    ラベル常時併記」を保つため追加した。 */
export function FilesIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...iconProps(size)}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
    </svg>
  );
}

/* ---- 様式①：アイコンボタン（浮く面の円形、44px） ---- */

export function IconButton({
  label,
  onClick,
  expanded,
  flat,
  children,
}: {
  label: string;
  onClick: () => void;
  /** 開閉を伴う入口のときだけ渡す（aria-expanded）。 */
  expanded?: boolean;
  /** 面の中に置く入口用（段7-A-2、仕様 §10.4／subtask 1819）：
      浮く面の円形ボタン（地・枠・影）をやめ、地に馴染む素の
      アイコンにする。当たり判定44pxと円形のホバー地は維持し、
      アイコン色は控えめな --dim から始めてホバーで --text へ。 */
  flat?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={expanded}
      aria-haspopup={expanded !== undefined ? "dialog" : undefined}
      onClick={onClick}
      className={
        flat
          ? "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition-colors hover:bg-[var(--bg)] hover:text-[var(--text)]"
          : "flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-raised)] text-[var(--text)] shadow-[0_2px_10px_rgba(0,0,0,0.12)]"
      }
    >
      {children}
    </button>
  );
}

/* ---- 様式③：シート行（アイコンタイル＋ラベル＋補足1行） ---- */

export function SheetRow({
  icon,
  label,
  note,
  disabled,
  disabledReason,
  onClick,
  ariaLabel,
  pressed,
}: {
  icon: ReactNode;
  label: string;
  /** その操作が何をするかの補足1行。 */
  note?: string;
  disabled?: boolean;
  /** 使えない理由。disabled のとき補足の代わりに出す（§8.3：
      使えない項目は消さずに薄くして理由を添える）。 */
  disabledReason?: string;
  onClick: () => void;
  ariaLabel?: string;
  pressed?: boolean;
}) {
  const shownNote = disabled && disabledReason ? disabledReason : note;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={ariaLabel ?? label}
      aria-pressed={pressed}
      className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left disabled:opacity-45"
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg)] text-[var(--text)]">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-bold leading-snug text-[var(--text)]">
          {label}
        </span>
        {shownNote && (
          <span className="mt-0.5 block text-xs leading-snug text-[var(--dim)]">
            {shownNote}
          </span>
        )}
      </span>
    </button>
  );
}

/* ---- 見出しの説明を開く ⓘ ボタン＋説明シート（§8.5、subtask 1797） ----
   見出しの場に居座っていた長い説明文（メタ文）の移設先。見出しには
   件数バッジ等の最小限の情報だけを残し、説明はこのボタンから開く
   シートに置く。文面は §7.2 の書き方ルール（人向けの短い一文）で
   1行ずつ渡す。シート本体は操作シート（ActionSheet）と共通で、
   閉じ方（×・下スワイプ・外側タップ・Escape）も同じにする。
   ボタンの見た目は小さい円だが、当たり判定は44pxを確保する
   （§8.1：見た目の大きさと当たり判定は分けてよい）。 */
export function InfoButton({
  label,
  title,
  lines,
}: {
  /** aria-label 兼シートの aria-label（例：「キューの説明を開く」）。 */
  label: string;
  /** シートの見出し（例：「キューの見方」）。 */
  title: string;
  /** 説明文。人向けの短い一文ずつ。 */
  lines: string[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--dim)]"
      >
        <InfoIcon size={20} />
      </button>
      <InfoSheet
        open={open}
        onClose={() => setOpen(false)}
        label={label}
        title={title}
        lines={lines}
      />
    </>
  );
}

/** 説明シートの中身（InfoButton から開く。テストで開いた状態を
    直接描けるよう分離してある）。 */
export function InfoSheet({
  open,
  onClose,
  label,
  title,
  lines,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  title: string;
  lines: string[];
}) {
  return (
    <ActionSheet
      open={open}
      onClose={onClose}
      ariaLabel={label}
      header={
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold leading-snug text-[var(--text)]">
            {title}
          </span>
        </span>
      }
    >
      <div className="px-2 py-1">
        {lines.map((line) => (
          <p
            key={line}
            className="py-1 text-sm leading-relaxed text-[var(--text)]"
          >
            {line}
          </p>
        ))}
      </div>
    </ActionSheet>
  );
}

/* ---- 操作シート（ボトムシート、§8.3） ---- */

export function ActionSheet({
  open,
  onClose,
  ariaLabel,
  closeLabel = "閉じる",
  header,
  children,
}: {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  closeLabel?: string;
  /** ヘッダーの中身（順位数字＋案件名など）。× ボタンは部品側で出す。 */
  header: ReactNode;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [dragY, setDragY] = useState(0);
  const dragStartY = useRef<number | null>(null);
  const dragCurrentY = useRef(0);

  /* 開閉アニメーション（段7-C-1、仕様 §10.15）：開く時は CSS
     側の入場アニメーション（.vis-sheet-panel）で足りるが、
     閉じる時は退場アニメーション（約200ms）の間だけマウント
     を保つ必要があるため、mounted／closing を内部で持つ。
     動きを減らす設定では退場を待たず即座に閉じる。 */
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (open) {
      setMounted(true);
      setClosing(false);
      return;
    }
    if (!mounted) return;
    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setMounted(false);
      setClosing(false);
      return;
    }
    setClosing(true);
    const timer = setTimeout(() => {
      setMounted(false);
      setClosing(false);
    }, 200);
    return () => clearTimeout(timer);
    // mounted は開閉の遷移検出にだけ使う（依存に入れると
    // タイマーが張り直されるため、open の変化で駆動する）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open ]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.repeat || e.defaultPrevented) return;
      const dialogs = document.querySelectorAll('[role="dialog"]:not([data-closing])');
      if (dialogs[dialogs.length - 1] !== dialogRef.current) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!mounted) return null;

  const onHandlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // ヘッダー内のボタン（×）のタップをドラッグ開始にしない。
    if ((e.target as HTMLElement).closest("button")) return;
    dragStartY.current = e.clientY;
    dragCurrentY.current = 0;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onHandlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragStartY.current == null) return;
    const dy = Math.max(0, e.clientY - dragStartY.current);
    dragCurrentY.current = dy;
    setDragY(dy);
  };
  const onHandlePointerEnd = () => {
    if (dragStartY.current != null && dragCurrentY.current > 72) onClose();
    dragStartY.current = null;
    dragCurrentY.current = 0;
    setDragY(0);
  };

  const node = (
    <div
      className={`fixed inset-0 z-50 flex items-end justify-center bg-black/40 ${
        closing ? "vis-sheet-backdrop-out" : "vis-sheet-backdrop"
      }`}
      ref={dialogRef}
      data-closing={closing || undefined}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      onClick={onClose}
    >
      <div
        className={`w-full max-w-lg rounded-t-[28px] px-3 pb-safe ${
          closing ? "vis-sheet-panel-out" : "vis-sheet-panel"
        }`}
        style={{
          background: "var(--sheet-bg)",
          boxShadow: "var(--sheet-shadow)",
          transform: dragY ? `translateY(${dragY}px)` : undefined,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 下スワイプで閉じるための掴み域（つまみ＋ヘッダー）。 */}
        <div
          className="touch-none pt-2"
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onPointerUp={onHandlePointerEnd}
          onPointerCancel={onHandlePointerEnd}
        >
          <div
            aria-hidden="true"
            className="mx-auto h-1 w-10 rounded-full bg-[var(--border)]"
          />
          <div className="flex items-center gap-2.5 py-2.5">
            {header}
            {closeLabel === "閉じる" ? (
              <IconButton label={closeLabel} onClick={onClose}>
                <CloseIcon size={18} />
              </IconButton>
            ) : (
              <button type="button" autoFocus className="bplus-back" onClick={onClose}>{closeLabel}</button>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-0.5 pb-3">{children}</div>
      </div>
    </div>
  );

  // ブラウザでは body 直下へ出す（行側 transform の影響を受けない）。
  // document が無い描画環境（テストの静的描画）ではその場に出す。
  return typeof document !== "undefined"
    ? createPortal(node, document.body)
    : node;
}
