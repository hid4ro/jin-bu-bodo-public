// 報告の全文一覧シート（タブ集約T2・subtask 1980）。
// 第4章「報告」の「全文一覧（n件）を見る」から開く。報告タブへの
// 切り替えではなく、下部のシートで全文一覧を出す。最初20件、新しい
// 順、日付グループ化。既読ルール（subtask 2071、2026-12-01 本人指示）：
// シートを開いたら未読は既読にする。未読の報告は最初から展開して
// 表示するため、見ずに既読になる事故は起きない。開いた瞬間の既読化は
// サマリのクエリキーを切り替えるが、placeholderData: keepPreviousData
// でシートはアンマウントされない（subtask 1986 の保険）。開いた報告の
// 本文は LazyReportText が遅延取得で出すため、既読化でサマリ同梱の
// 本文が落ちても表示は続く。閉じるときの既読化（subtask 1986）は、
// 開いたあとに届いた未読への保険として残す。
// ホームの報告行（第1章の未読報告・第4章の本日の報告）タップから
// 開くときは initialExpandedId で対象の報告を指定し、最初から
// その報告を展開して本文を見せる（subtask 2021：以前は報告行が
// 案件の編集フォームへ直結していて、報告を開いたつもりが編集
// 画面になっていた）。要約帯の数字タップ／第4章「全文一覧」から
// 開くときは、未読の報告すべてを initialExpandedIds へ渡す
// （subtask 2246、item 293 のやり直し：subtask 2223 では最新の
// 未読1件だけだったが、本人が実機で「１件目しか展開されてない」
// とやり直しを出したため全未読へ広げた。既読は畳んだまま）。
// 見た目（subtask 2037、本人の直接指示「最近の動きのところみたい
// にして」）：行は角丸カードの箱を廃止し、「最近の動き」と同じ
// タイムライン形式にした。左44pxの列に時刻（HH:MM）、列の右端に
// 細い縦線、右側はカテゴリ（小さい補足）→ドット＋状態→タイトル
// （主役）の3段。ドットは未読＝青い塗り（--unread-report、従来の
// 未読ドットの意味を維持）、既読＝中抜きで、文字（未読／既読）も
// 併記して色だけに頼らない。機能（新しい順・日付グループ・未読
// 判定・行タップ展開・開いたときの既読化・件数表示）は従来どおり。
// 閉じるときの既読化は、開いたあとに届いた未読への保険として残す。
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isoDateKey, isoTime, localDateKey } from "./todayPlans";

/** シートに渡す報告1件分の形（SummaryItem の必要分だけ）。 */
export type ReportSheetItem = {
  id: number;
  title: string;
  category: string;
  report_updated_at: string | null;
  updated_at: string;
  deliverable_url: string | null;
  deliverable_label: string | null;
};

/** 最初に出す件数。残りは「さらに表示」で出す（全文一覧の到達性を
    保つため、20件で打ち切らない）。 */
export const REPORT_SHEET_INITIAL_COUNT = 20;

/** 報告の日付キー（ローカル日付）。report_updated_at が無い報告は
    案件の更新日時で代用する（並び替えの reportSortMs と同じ規則）。 */
export function reportSheetDateKey(item: ReportSheetItem): string | null {
  return isoDateKey(item.report_updated_at) ?? isoDateKey(item.updated_at);
}

/** 行の左列に出す時刻（HH:MM）。日付はグループ見出しが担うため
    時刻だけにする（「最近の動き」の左列と同じ流儀）。対象日時は
    グループ分けと同じ規則（report_updated_at、無ければ
    updated_at）。時刻部分が無ければ null。 */
export function reportSheetTimeLabel(item: ReportSheetItem): string | null {
  return isoTime(item.report_updated_at) ?? isoTime(item.updated_at);
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"] as const;

/** 日付グループの見出し。今日・昨日はそのまま出し、それ以外は
    「M月D日（曜）」。 */
export function formatReportGroupLabel(dateKey: string, now: Date): string {
  if (dateKey === localDateKey(now)) return "今日";
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (dateKey === localDateKey(yesterday)) return "昨日";
  const [y, mo, day] = dateKey.split("-");
  const d = new Date(Number(y), Number(mo) - 1, Number(day));
  return `${Number(mo)}月${Number(day)}日（${WEEKDAYS[d.getDay()] ?? ""}）`;
}

export type ReportSheetGroup<T extends ReportSheetItem> = {
  key: string;
  label: string;
  items: T[];
};

/** 報告を日付グループに分ける。入力の並び（新しい順）は保つ。 */
export function groupReportSheetItems<T extends ReportSheetItem>(
  items: readonly T[],
  now: Date,
): ReportSheetGroup<T>[] {
  const groups: ReportSheetGroup<T>[] = [];
  for (const item of items) {
    const key = reportSheetDateKey(item) ?? "日付不明";
    const label =
      key === "日付不明" ? "日付不明" : formatReportGroupLabel(key, now);
    const last = groups[groups.length - 1];
    if (last != null && last.key === key) last.items.push(item);
    else groups.push({ key, label, items: [item] });
  }
  return groups;
}

/** 1件の報告が未読かどうか（App.tsx の reportIsUnread と同じ規則：
    報告を書いた日時が、最後に見た時刻より新しければ未読）。 */
export function reportSheetIsUnread(
  item: ReportSheetItem,
  lastSeenMs: number,
): boolean {
  if (!item.report_updated_at) return false;
  const t = new Date(item.report_updated_at).getTime();
  return !Number.isNaN(t) && t > lastSeenMs;
}

/** 本文を開いた報告の書いた日時を、閉じるときの既読化候補へためる。
    report_updated_at が無い報告は対象外（updated_at で代用しない。
    未読判定の reportSheetIsUnread と同じ規則。AI Studioレビュー・
    高①の修正、subtask 1986：代用すると report_updated_at の無い
    報告を開いただけで他の未読まで既読に飛ばされていた）。 */
export function collectOpenedReportMs(
  opened: readonly number[],
  item: ReportSheetItem,
): readonly number[] {
  if (!item.report_updated_at) return opened;
  const ms = Date.parse(item.report_updated_at);
  if (Number.isNaN(ms)) return opened;
  return [...opened, ms];
}

/** ためた既読化候補のうち最も新しい日時。何も開いていなければ null
    （その場合は閉じるときに既読化しない）。 */
export function maxOpenedReportMs(opened: readonly number[]): number | null {
  if (opened.length === 0) return null;
  return Math.max(...opened);
}

/** シートを開いたときに既読にする未読のうち最も新しい書いた日時
    （subtask 2071）。未読が無ければ null（その場合は既読化しない）。
    未読判定は reportSheetIsUnread と同じ規則（report_updated_at が
    無い報告は対象外）。 */
export function maxUnreadReportMs(
  items: readonly ReportSheetItem[],
  lastSeenMs: number,
): number | null {
  let max: number | null = null;
  for (const item of items) {
    if (!reportSheetIsUnread(item, lastSeenMs)) continue;
    if (!item.report_updated_at) continue;
    const ms = Date.parse(item.report_updated_at);
    if (Number.isNaN(ms)) continue;
    if (max === null || ms > max) max = ms;
  }
  return max;
}

/** シートを開いたときに最初から展開しておく報告のID（subtask 2071）。
    未読の報告はすべて展開し、ホームの報告行タップから開くときの
    initialExpandedId も含める。 */
export function initialExpandedReportIds(
  items: readonly ReportSheetItem[],
  lastSeenMs: number,
  initialExpandedId?: number | null,
): ReadonlySet<number> {
  const ids = new Set<number>();
  for (const item of items) {
    if (reportSheetIsUnread(item, lastSeenMs)) ids.add(item.id);
  }
  if (initialExpandedId != null) ids.add(initialExpandedId);
  return ids;
}

/** 未読の報告のうち最も新しい1件のID（subtask 2223、item 293）。
    要約帯の数字タップ／第4章「全文一覧」からシートを開くときに
    initialExpandedId へ渡す対象。仕様の意図：書いた日時が最新の
    未読を返し、同日時は配列の先頭を優先する。未読が無ければ null。
    2071 の「未読はすべて最初から展開」も残るため、他の未読も展開
    されたまま開く。返したIDは初期展開の対象で、閉じるときの既読
    化候補にも最初から含まれる。
    並びは新しい順（reportItems と同じ）を前提にするが、並びが崩れ
    ていても書いた日時が最も新しい未読を選ぶ（並び順だけでは決め
    ない）。 */
export function newestUnreadReportId(
  items: readonly ReportSheetItem[],
  lastSeenMs: number,
): number | null {
  let bestId: number | null = null;
  let bestMs = -Infinity;
  for (const item of items) {
    if (!reportSheetIsUnread(item, lastSeenMs)) continue;
    if (!item.report_updated_at) continue;
    const ms = Date.parse(item.report_updated_at);
    if (Number.isNaN(ms)) continue;
    if (ms > bestMs) {
      bestMs = ms;
      bestId = item.id;
    }
  }
  return bestId;
}

/** 未読の報告すべてのID（subtask 2246、item 293 のやり直し）。
    要約帯の数字タップ／第4章「全文一覧」からシートを開くときに
    initialExpandedIds へ渡す対象。入力の並び（新しい順）を保って
    返す。report_updated_at の無い報告は未読にしない（未読判定の
    reportSheetIsUnread と同じ規則）。未読が無ければ空配列。 */
export function unreadReportIds(
  items: readonly ReportSheetItem[],
  lastSeenMs: number,
): number[] {
  const ids: number[] = [];
  for (const item of items) {
    if (reportSheetIsUnread(item, lastSeenMs)) ids.push(item.id);
  }
  return ids;
}

/** 最初に出す範囲。showAll なら全件。 */
export function visibleReportSheetItems<T extends ReportSheetItem>(
  items: readonly T[],
  showAll: boolean,
): T[] {
  return showAll ? [...items] : items.slice(0, REPORT_SHEET_INITIAL_COUNT);
}

/** シートの展開表示（本文＋成果物＋添付ファイル＋詳細へのボタン）。
    ReportListSheet の行からだけ使う。旧 ReportCard と同じく、URL
    が無くラベルだけある成果物は「成果物：{label}」の plain text で
    出し、添付ファイルも出す（AI Studioレビュー・後方互換(a)、
    subtask 1985：従来は URL がある時だけリンクを出し、両方とも
    無かった）。 */
export function ReportSheetExpanded<T extends ReportSheetItem>({
  item,
  renderBody,
  renderFiles,
  onOpenDetail,
}: {
  item: T;
  renderBody: (item: T) => ReactNode;
  renderFiles?: (item: T) => ReactNode;
  onOpenDetail: () => void;
}): ReactNode {
  return (
    <div className="pt-2">
      <div className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--text)]">
        {renderBody(item)}
      </div>
      {item.deliverable_url ? (
        <p className="mt-2.5 text-sm">
          <a
            href={item.deliverable_url}
            target="_blank"
            rel="noreferrer"
            className="font-medium underline"
            style={{ color: "var(--link)" }}
          >
            {item.deliverable_label ?? "成果物を開く"}
          </a>
        </p>
      ) : item.deliverable_label ? (
        <p className="mt-2.5 text-sm text-[var(--dim)]">
          成果物：{item.deliverable_label}
        </p>
      ) : null}
      {renderFiles?.(item)}
      <button
        type="button"
        onClick={onOpenDetail}
        className="mt-2.5 text-sm font-bold underline"
        style={{ color: "var(--accent)" }}
      >
        案件の詳細を開く
      </button>
    </div>
  );
}

export function ReportListSheet<T extends ReportSheetItem>({
  items,
  now,
  lastSeenMs,
  onMarkRead,
  onOpenItem,
  renderBody,
  renderFiles,
  onClose,
  initialExpandedId,
  initialExpandedIds,
}: {
  items: readonly T[];
  now: Date;
  lastSeenMs: number;
  /** 最初から展開しておく報告のID（ホームの報告行タップから開く
      ときに渡す）。対象が最初の20件より後ろにある場合は全件表示
      で開く。指定した報告は「本文を開いた」扱いで、閉じるときの
      既読化候補に最初から含める（行タップで開いた場合と同じ）。
      initialExpandedIds と両方渡された場合はそちらが優先。 */
  initialExpandedId?: number | null;
  /** 最初から展開しておく報告のID一覧（subtask 2246、item 293：
      要約帯の数字タップ／第4章「全文一覧」から開くときに未読
      すべてを渡す）。渡すと複数展開モードになり、行タップはその
      行だけ開閉する（他の展開はそのまま）。一覧に含まれる報告は
      すべて「本文を開いた」扱いで、閉じるときの既読化候補に最初
      から含める。対象が最初の20件より後ろにある場合は全件表示
      で開く。 */
  initialExpandedIds?: readonly number[] | null;
  /** シートを開いたときに一度だけ呼ぶ。引数は、開いた時点で未読
      だった報告のうち最も新しい書いた日時（ミリ秒）。呼び出し側で
      「最後に見た時刻」をその日時まで進める（その報告とそれ以前が
      既読になる。より新しい報告は未読のまま）。未読が無ければ呼ば
      ない。開いた瞬間に呼ぶとサマリのクエリキーが切り替わるが、
      placeholderData: keepPreviousData でシートはアンマウントされ
      ない（subtask 1986 の保険）。閉じるときの既読化は、開いたあと
      に届いた未読への保険として別に残す（subtask 2071）。 */
  onMarkRead: (reportUpdatedAtMs: number) => void;
  onOpenItem: (id: number) => void;
  /** 本文の描画（呼び出し側の LazyReportText を使う。未読はサマリ
      同梱、既読は遅延取得の出し分けはそちらに任せる）。 */
  renderBody: (item: T) => ReactNode;
  /** 展開表示に出す添付ファイル一覧（App 側の ItemFiles を描く。
      旧 ReportCard と同じく、URL の有無にかかわらず出す）。 */
  renderFiles?: (item: T) => ReactNode;
  onClose: () => void;
}): ReactNode {
  // 最初から展開しておく報告のID一覧。initialExpandedIds が渡され
  // た場合（要約帯の数字タップ／第4章「全文一覧」経路）はそれを、
  // 渡されなければ未読すべて＋initialExpandedId（subtask 2071 の
  // 規則）を使う。initialExpandedId だけを分離して見るには両方を
  // 既読にしてから渡す。
  const initialIds: readonly number[] =
    initialExpandedIds ??
    [...initialExpandedReportIds(items, lastSeenMs, initialExpandedId)];
  // 複数展開モードかどうか（initialExpandedIds が渡された場合）。
  // 行タップ経路（2071 経路）では従来どおり1件ずつ開閉する。
  const multiExpand = initialExpandedIds != null;
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<number>>(
    () => new Set(initialIds),
  );
  // 初期展開の対象が最初の20件より後ろにある場合は、展開行が
  // 見えるよう全件表示で開く（未読が20件より後ろにある場合も、
  // 未読すべてが展開された状態で開く）。
  const [showAll, setShowAll] = useState<boolean>(() =>
    initialIds.some(
      (id) =>
        items.findIndex((i) => i.id === id) >= REPORT_SHEET_INITIAL_COUNT,
    ),
  );
  // シートを開いたら未読は既読にする（subtask 2071、2026-12-01
  // 本人指示）。未読は最初から展開して表示されるため、見ずに既読
  // になる事故は起きない。マウント時に一度だけ呼ぶ（ref で二重
  // 呼びを防ぐ）。未読が無ければ呼ばない。
  const openMarkMs = useMemo(
    () => maxUnreadReportMs(items, lastSeenMs),
    [items, lastSeenMs],
  );
  const markedAtOpenRef = useRef(false);
  useEffect(() => {
    if (markedAtOpenRef.current) return;
    markedAtOpenRef.current = true;
    if (openMarkMs !== null) onMarkRead(openMarkMs);
  }, [openMarkMs, onMarkRead]);
  // 閉じるときの既読化候補（本文を開いた報告の書いた日時）。閲覧中は
  // ここへためるだけで onMarkRead は呼ばない（2026-11-17 の設計）。
  // 初期展開で開いた報告も「開いた」扱いで最初から候補に入れる。
  const [openedMs, setOpenedMs] = useState<readonly number[]>(() => {
    let acc: readonly number[] = [];
    for (const id of initialIds) {
      const item = items.find((i) => i.id === id);
      if (item) acc = collectOpenedReportMs(acc, item);
    }
    return acc;
  });
  // ためた候補を既読化する（閉じる時の共通処理）。何も開いていなけ
  // れば何もしない。
  const flushMarks = useCallback(() => {
    const max = maxOpenedReportMs(openedMs);
    if (max !== null) onMarkRead(max);
  }, [openedMs, onMarkRead]);
  // シートを閉じる（✕・背景タップ・Escape の共通出口）。閉じるときに
  // ためた既読化をまとめて行う。
  const close = useCallback(() => {
    flushMarks();
    onClose();
  }, [flushMarks, onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);
  const visible = visibleReportSheetItems(items, showAll);
  const groups = groupReportSheetItems(visible, now);
  const hiddenCount = items.length - visible.length;
  const toggle = (item: T) => {
    if (multiExpand) {
      // 複数展開モード（subtask 2246）：その行だけ開閉し、他の展開
      // はそのままにする。畳むときは既読化候補へためない（開くとき
      // だけためる）。
      if (expandedIds.has(item.id)) {
        setExpandedIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
        return;
      }
      setExpandedIds((prev) => new Set(prev).add(item.id));
    } else {
      // 2071 経路（従来どおり）：1件ずつ開閉し、他の展開はそのまま。
      const isOpen = expandedIds.has(item.id);
      setExpandedIds((prev) => {
        const next = new Set(prev);
        if (isOpen) next.delete(item.id);
        else next.add(item.id);
        return next;
      });
      if (isOpen) return;
    }
    // 開いた報告の書いた日時をためるだけ。ここで onMarkRead を呼ぶと
    // サマリのクエリキーが変わってシートごと消える（高①のバグ）。
    // report_updated_at の無い報告は対象外（updated_at で代用しない）。
    setOpenedMs((prev) => collectOpenedReportMs(prev, item));
  };
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="結果報告の一覧"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        style={{
          background: "var(--sheet-bg)",
          boxShadow: "var(--sheet-shadow)",
        }}
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl p-5 pb-safe sm:rounded-2xl"
      >
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-lg font-bold text-[var(--text)]">
            結果報告 {items.length}件
          </h2>
          <button
            type="button"
            onClick={close}
            aria-label="結果報告の一覧を閉じる"
            className="shrink-0 rounded-full px-2.5 py-1 text-sm font-bold text-[var(--dim)]"
          >
            ✕
          </button>
        </div>
        <p className="mt-1 text-xs text-[var(--dim)]">
          新しい順。未読の報告は最初から開いて表示され、既読になります。
        </p>
        {groups.length === 0 ? (
          <p className="py-10 text-center text-sm text-[var(--dim)]">
            結果報告はまだありません。
          </p>
        ) : (
          groups.map((group) => (
            <section key={group.key} aria-label={group.label}>
              <h3 className="mt-5 text-sm font-extrabold text-[var(--text)]">
                {group.label}
              </h3>
              {/* 「最近の動き」と同じタイムライン（subtask 2037）：
                  面は使わない。縦線は時刻列（44px）の右端に敷き、
                  行の高さ全体へ追従させる。 */}
              <ul className="relative mt-1">
                <span
                  aria-hidden="true"
                  className="absolute bottom-3 left-[43px] top-3 w-px bg-[var(--border)]"
                />
                {group.items.map((item) => {
                  const unread = reportSheetIsUnread(item, lastSeenMs);
                  const expanded = expandedIds.has(item.id);
                  const time = reportSheetTimeLabel(item);
                  return (
                    <li key={item.id} className="relative flex gap-3 py-3">
                      <span className="w-11 shrink-0 pt-0.5 text-center">
                        <span
                          className="text-xs font-bold tabular-nums"
                          style={{
                            color: unread ? "var(--text)" : "var(--dim)",
                          }}
                        >
                          {time}
                        </span>
                      </span>
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() => toggle(item)}
                          aria-label={`「${item.title}」の結果報告を${expanded ? "畳む" : "開く"}`}
                          className="block w-full text-left"
                        >
                          <span className="block truncate text-xs text-[var(--dim)]">
                            {item.category}
                          </span>
                          <span className="mt-0.5 flex items-center gap-1.5 text-xs font-bold text-[var(--text)]">
                            {unread ? (
                              <span
                                aria-hidden="true"
                                className="inline-block h-2 w-2 shrink-0 rounded-full"
                                style={{
                                  background: "var(--unread-report)",
                                }}
                              />
                            ) : (
                              <span
                                aria-hidden="true"
                                className="inline-block h-2 w-2 shrink-0 rounded-full border-2 border-[var(--text)]"
                              />
                            )}
                            {unread ? "未読" : "既読"}
                          </span>
                          <span className="mt-1 block whitespace-pre-wrap text-sm font-medium leading-relaxed text-[var(--text)] [overflow-wrap:anywhere]">
                            {item.title}
                          </span>
                        </button>
                        {expanded && (
                          <ReportSheetExpanded
                            item={item}
                            renderBody={renderBody}
                            renderFiles={renderFiles}
                            onOpenDetail={() => {
                              // 案件の詳細へ移る時もシートが閉じるため、
                              // ためた既読化をここで済ませてから移る。
                              flushMarks();
                              onOpenItem(item.id);
                            }}
                          />
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
        {hiddenCount > 0 && (
          <button
            type="button"
            onClick={() => setShowAll(true)}
            className="mt-2 min-h-[44px] text-sm font-bold text-[var(--text)]"
          >
            さらに {hiddenCount}件を表示
          </button>
        )}
      </div>
    </div>
  );
}
