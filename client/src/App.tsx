import {
createContext,
Fragment,
memo,
useCallback,
useContext,
useEffect,
useId,
useLayoutEffect,
useMemo,
useRef,
useState,
type PointerEvent as ReactPointerEvent,
type CSSProperties,
type Dispatch,
type FormEvent,
type ReactNode,
type SetStateAction,
} from "react";
import { flushSync } from "react-dom";
import {
  hashKey,
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { barPct, countAbortedDone } from "./graphBars";
import { useWaitingUnread } from "./waitingUnread";
import {
  answerScopeSubtaskIds,
  splitWaitingHeadline,
  waitingCardContent,
  waitingCardShownText,
  waitingDisplayScope,
} from "./waitingCardContent";
import {
  clearRedoDraft,
  readOtherRedoDrafts,
  readRedoDraft,
  saveRedoDraft,
  type RedoDraft,
} from "./waitingRedoDraft";
import {
  clearDoneDraft,
  readDoneDraft,
  saveDoneDraft,
} from "./waitingDoneDraft";
import {
  WAITING_DONE_GRACE_MS,
  buildWaitingDoneSendArgs,
  buildWaitingRedoSendArgs,
  commentReceiptMatches,
  promoteDueGraceWaitingOps,
  readAllPendingWaitingOps,
  readPendingWaitingOp,
  removePendingWaitingOp,
  savePendingWaitingOp,
  useMigrationIncompleteOps,
  usePendingWaitingOps,
  type PendingWaitingOp,
} from "./waitingPendingStore";
import {
  TIMELINE_DAY_MS,
  mergeTimelineSegments,
  timelineClock,
  timelineDateLabel,
  timelineDayStart,
  timelineIntersects,
  timelineIsWorking,
  timelinePeriod,
  timelinePoint,
  timelinePointLabel,
  timelineRangeLabel,
  timelineSegments,
  timelineTimeLabel,
  type TimelinePeriod,
  type TimelineSegment,
} from "./timeline";

// フォーム入力の制限（必須・最小値・最大値など）は、各アクションの
// リクエストスキーマからビルド時に取り込む（platformVersion 29）。
// 入力欄にはこの FIELDS のスプレッドだけを使い、手書きの制限属性は
// 付けない（サーバーと画面で制限が食い違わないようにするため）。
const FIELDS = actionFields<typeof Actions>();
import {
  buildDemoFull,
  buildDemoSummary,
} from "./demoData";
import {
  compareSubtaskOrder,
  manualOrderIds,
  planSubtaskDragCommit,
  planSubtaskMove,
  subtaskDragDelta,
  subtaskHandleVisible,
  subtaskMoveDisabled,
  subtaskOrderAtPointer,
  subtaskTopInOrder,
  subtasksInOrder,
  type SubtaskDragGeom,
  type SubtaskReorderPlan,
} from "./subtaskOrder";
import {
  hiddenLockBoundaryAfterIds,
  queueDisplayItems,
} from "./queueDisplayOrder";
import {
  beginOptimisticMoveRank,
  rollbackOptimisticMoveRank,
} from "./moveRankOptimistic";
import {
  buildReservePoolRows,
  visibleReservePoolRows,
  RESERVE_POOL_VISIBLE_ROWS,
  type ReservePoolRow,
} from "./reservePoolSheet";
import {
  queueDragDelta,
  queueOrderAtPointer,
  queueTopInOrder,
  queueUpwardLimit,
  type QueueDragGeomCore,
} from "./queueDragGeom";
import {
  beginCompletionRefresh,
  beginCompletionRefreshWatch,
  completionRefreshWatchKey,
  completionReviewCopyText,
  completionReviewTargets,
  completionRowButtonDisabled,
  createCompletionRefreshSettleFetchStarter,
  createSummaryFetchCounter,
  EMPTY_COMPLETION_ROW_LOCK,
  failureCauseReviewCopyText,
  failureCauseReviewTargets,
  failureDateIso,
  isRetargetableSummaryKey,
  nextCompletionRefreshWatch,
  retargetCompletionRefreshWatch,
  shouldAutoOpenVerificationGroup,
  summaryQueryKeysEqual,
  updateCompletionRowLocks,
  verificationGroupCount,
  verificationGroupDefaultOpen,
  type CompletionRefreshSettleFetchStarter,
  type CompletionRefreshWatch,
  type CompletionRowLock,
  type CompletionRowLockEvent,
  type SummaryFetchCounter,
  type SummaryQueryKey,
  type VerificationReviewSubtask,
} from "./verificationReview";
import {
  collapsedFileDownload,
  showsBottomOlderFilesToggle,
} from "./itemFilesDisplay";
import { showsBottomSubtaskHideToggle } from "./subtaskToggleDisplay";
import { wideLayoutContainerClass } from "./wideLayoutTabs";
import {
  ActionSheet,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CopyIcon,
  GripIcon,
  HideIcon,
  IconButton,
  InfoButton,
  MoreIcon,
  PencilIcon,
  QueueInIcon,
  QueueOutIcon,
  SheetRow,
} from "./inbox/ActionSheet";
import { InboxHome } from "./inbox/Home";
import { InboxFilesTab } from "./inbox/FilesTab";
import { FileTypeIcon } from "./inbox/FileTypeIcon";
import { InboxLiveActivity } from "./inbox/LiveActivity";
import { personPortrait } from "./inbox/peoplePortraits";
import { InboxPlansTab } from "./inbox/PlansTab";
import { InboxReportsTab } from "./inbox/ReportsTab";
import { InboxBackButton } from "./inbox/OtherScreens";
import { collectOtherPlans } from "./inbox/otherPlans";
import {
  calendarDaysUntil,
  collectTodayPlans,
  deadlineDaysLabel,
  isoDateKey,
  isoTime,
  TodayPlanRows,
} from "./inbox/todayPlans";
import {
  isReportToday,
  LatestReportBlock,
} from "./inbox/reportRows";
import { ReportListSheet, unreadReportIds } from "./inbox/reportSheet";
import {
  PendingWaitingBannerDisplay,
  PendingWaitingSyncContext,
} from "./inbox/PendingBanner";
import {
  InboxHeroStatusChip,
  InboxRankNumber,
  InboxStatusDot,
  InboxStatusLabel,
  InboxWorkingBadge,
} from "./inbox/QueueRow";
import { linkHref, LinkifiedText, stripUrlTrailing, URL_SPLIT_RE } from "./inbox/linkify";
import { WaitingRequestSummary, waitingNewestFirst } from "./inbox/WaitingCard";
import { MuseWorkSteps, NextStepList } from "./inbox/NextStepList";
import {
  firstUserLine,
  splitNextSteps,
  splitWaitingProcedure,
  type NextStepBlock,
} from "./nextStepSteps";
import {
  ItemDetailJump,
  ItemDetailProgress,
  itemDetailWaitingAnchorId,
  SubtaskProgressBar,
} from "./inbox/ItemDetail";
import {
  consumeWaitingSwitchDiscard,
  requestWaitingSwitchToLatest,
  setWaitingEditing,
  setWaitingInputPresence,
  useWaitingEditingIds,
  useWaitingSwitchEvent,
} from "./waitingEditingStore";
import {
  clearFailureDraft,
  clearFailureRecordPendingFor,
  clearFailureSkipPendingFor,
  closeFailurePanel,
  closeFailurePanelFor,
  failureCompletionPendingFor,
  failureDraftFor,
  openFailurePanel,
  setFailureDraft,
  setFailureRecordPending,
  setFailureSkipPending,
  useFailurePanelOpen,
  useFailureRecordPending,
  useFailureSkipPending,
} from "./failurePanelStore";

// クライアントのビルドID（タイムアウト対策第2弾、2026-11-19）。
// サーバー側 listSummary が返す client_build_id（server/src/actions.ts
// の CLIENT_BUILD_ID）と一致させる前提の値。ビルドを更新するときは、
// クライアント側のこの定数とサーバー側の CLIENT_BUILD_ID を必ず同じ
// 値に更新すること。片方だけ変えると、開いている旧版が「新しい版が
// 公開されています」と誤検知／未検知になる。
const CLIENT_BUILD_ID = "20261205-chatwait-2337";

export type Item = ApiResponse<typeof api, "listItems">["items"][number];
// 保存されるステータスは 対応待ち／結果待ち／完了 の3つだけ。
// ステータスなし（キュー内にある通常の案件）は null で表す。旧
// 「進行中」はライブ表示の「作業中」バッジと重複するため廃止し、
// 旧「後回し」はキューの下位であること自体が表すため廃止した。
type Status = NonNullable<Item["status"]>;

// ステータスの表示名（総称のテキスト文脈用）。ステータスなしは
// 「キュー内」とする。「キュー外」の文言は重複整理（subtask
// 2011、三者一致7）で廃止し、順位の有無での出し分けはしない
// （一覧のバッジ側はチップ自体を出さない形に統一。識別は順位
// 数字の有無が担う）。「順位なし」という表示自体は 2026-11-20
// の本人の指示で廃止した（subtask 675）。
function statusLabelText(s: Status | null): string {
  if (s) return s;
  return "キュー内";
}

// テキスト中の URL を LinkifiedText と同じ規則で取り出す（末尾の
// 句読点類を除き、重複は除く）。折りたたみ表示で「見えていない側の
// 文」に埋もれた URL をリンクとして救い出すために使う。
// URL の正規表現と LinkifiedText 本体は inbox/linkify.tsx にある。
function extractUrls(text: string | null | undefined): string[] {
  if (!text) return [];
  const found = text.match(URL_SPLIT_RE) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of found) {
    const url = stripUrlTrailing(raw);
    if (url && !seen.has(url)) {
      seen.add(url);
      out.push(url);
    }
  }
  return out;
}

// 対応待ちカードの折りたたみ表示専用：折りたたんだままでは見えない
// 側の文（次ステップ表示中は状態メモ、その逆も）や成果物URLに埋もれた
// URL を、タップで開けるリンクチップとして常時見える領域に出す。
// すでに表示中の文に含まれる URL は本文側でリンク化済みなので除く。
// 成果物ファイル（最新1件）のダウンロードもここに出す（subtask 1209、
// 2026-11-23 本人希望）：実機確認してもらう版の APK 等は、カードを
// 展開しなくても落とせるようにする。ItemFiles の既定表示（最新1件）
// と揃え、古いファイルは展開時のトグルのままにする。展開時も要約
// ゾーンは変わらないため、チップは展開中も残る（その場合、詳細側の
// ItemFiles に同じ最新ファイルがもう一度出るのは承知の重複）。
// 期限切れのファイルはリンクにせず「期限切れ」表示にする。
type CollapsedChip =
  | { kind: "link"; url: string; label: string }
  | { kind: "download"; url: string; name: string; sizeBytes: number | null }
  | { kind: "expired"; name: string };

function CollapsedItemLinks({ item, now }: { item: SummaryItem; now: Date }) {
  // 【item 69 subtask 2045、ディベート統合案】添付は最大2行まで
  // の全幅行にし、残りは「ほかn件の添付」で畳む（白ピル廃止）。
  const [expanded, setExpanded] = useState(false);
  // 表示中の本文はカード要約の決定（waitingCardContent）と一致
  // させる：依頼の構造化項目が優先表示されているときは、その
  // instruction が表示中の本文になる（subtask 1055）。
  const shownText = waitingCardShownText(item);
  const shownUrls = new Set(extractUrls(shownText));
  // 成果物ファイルのダウンロードは先に確定させる（subtask 1317、
  // 2026-11-23）：ダウンロード可能な最新ファイルは、本文に同じ
  // URL があっても常時出す（collapsedFileDownload 側で重複抑制を
  // 廃止）。その代わり、同じ URL の成果物URLチップ・本文由来
  // リンクチップは出さない（二重表示の回避はチップ側でやる）。
  const file = collapsedFileDownload(item.files, now, new Set());
  const downloadableUrl =
    file && !file.expired ? file.url : null;
  const chips: CollapsedChip[] = [];
  const seen = new Set<string>();
  if (item.deliverable_url && item.deliverable_url !== downloadableUrl) {
    chips.push({
      kind: "link",
      url: item.deliverable_url,
      label: item.deliverable_label ?? "成果物を開く",
    });
    seen.add(item.deliverable_url);
  }
  for (const url of [
    ...extractUrls(item.status_note),
    ...extractUrls(item.next_step),
  ]) {
    if (url === downloadableUrl) continue;
    if (shownUrls.has(url) || seen.has(url)) continue;
    seen.add(url);
    let host = url;
    try {
      host = new URL(url).hostname || url;
    } catch {
      // パースできない URL はそのままラベルにする。
    }
    chips.push({ kind: "link", url, label: `${host} を開く` });
  }
  if (file) {
    const fileChip: CollapsedChip = file.expired
      ? { kind: "expired", name: file.name }
      : { kind: "download", url: file.url, name: file.name, sizeBytes: file.sizeBytes };
    // 成果物URLチップの直後（あれば index 1、無ければ先頭）に差し込む。
    chips.splice(
      item.deliverable_url && item.deliverable_url !== downloadableUrl
        ? 1
        : 0,
      0,
      fileChip,
    );
  }
  if (chips.length === 0) return null;
  // 【item 69 subtask 2045、ディベート統合案】添付は白ピルを廃し、
  // 全幅の行（44px）にする。強い塗りは済ボタンだけのものにする
  // ため、行は地のまま文字とアイコンで示す。ファイル行は「名前＋
  // サイズ＋ダウンロード」、リンク行は「ラベル＋↗」、期限切れは
  // 「名前＋期限切れ」。3件目以降は「ほかn件の添付」で畳む。
  const MAX_ATTACHMENT_ROWS = 2;
  const visibleChips = expanded ? chips : chips.slice(0, MAX_ATTACHMENT_ROWS);
  const hiddenCount = chips.length - visibleChips.length;
  return (
    <div className="mt-1.5 flex flex-col gap-1">
      {visibleChips.map((c) => {
        // サイズ表示は1回だけ計算する（【item 69 subtask 2045、
        // ふーたんレビュー指摘3】formatFileSize(0) は "0 B" を
        // 返すため、0バイトでも表示される。null のときだけ出さ
        // ない。判定と表示で別々に呼ぶと食い違うため1回に寄せる）。
        const sizeLabel =
          c.kind === "download" ? formatFileSize(c.sizeBytes) : null;
        return c.kind === "download" ? (
          <a
            key={c.url}
            href={c.url}
            target="_blank"
            rel="noreferrer"
            aria-label={`${c.name}をダウンロード`}
            onClick={(e) => e.stopPropagation()}
            className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold text-[var(--text)]"
          >
            <span className="min-w-0 flex-1 truncate">{c.name}</span>
            {sizeLabel != null && (
              <span className="shrink-0 text-xs font-medium text-[var(--dim)]">
                {sizeLabel}
              </span>
            )}
            <span className="shrink-0 text-xs">ダウンロード</span>
            {/* 【item 139 subtask 2139】⭳（U+2B73）は Pixel の
                フォントに無く豆腐になるため、端末フォントに依存
                しない線画SVG（下向き矢印＋受け皿）に置き換えた。 */}
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="h-3.5 w-3.5 shrink-0"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
          </a>
        ) : c.kind === "expired" ? (
          <span
            key={c.name}
            className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold text-[var(--dim)]"
          >
            <span className="min-w-0 flex-1 truncate">{c.name}</span>
            <span className="shrink-0 text-xs">期限切れ</span>
          </span>
        ) : (
          <a
            key={c.url}
            href={linkHref(c.url)}
            target="_blank"
            rel="noreferrer"
            aria-label={`${c.label}：${c.url}`}
            onClick={(e) => e.stopPropagation()}
            className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold text-[var(--text)]"
          >
            <span className="min-w-0 flex-1 truncate">{c.label}</span>
            <span aria-hidden="true" className="shrink-0 text-xs">↗</span>
          </a>
        );
      })}
      {hiddenCount > 0 && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={(e) => {
            e.stopPropagation();
            setExpanded(true);
          }}
          className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[var(--border)] px-3 py-2 text-xs font-bold text-[var(--dim)]"
        >
          ほか{hiddenCount}件の添付
        </button>
      )}
      {expanded && chips.length > MAX_ATTACHMENT_ROWS && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={(e) => {
            e.stopPropagation();
            setExpanded(false);
          }}
          className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[var(--border)] px-3 py-2 text-xs font-bold text-[var(--dim)]"
        >
          添付をたたむ
        </button>
      )}
    </div>
  );
}

type Priority = NonNullable<Item["priority"]>;
type ActionGroup = ApiResponse<typeof api, "listItems">["action_groups"][number];
type SubtaskT = Item["subtasks"][number];
// サマリ（初期表示・5秒ポーリング用）。全サブタスクも含むので、
// 案件の展開は追加リクエストなしで即時に表示できる（以前は展開時に
// listItemDetail で案件ごとに遅延読み込みしていて、タップしてから
// 表示まで待たされていた。2026-11-17 に同梱へ変更）。
// テスト用に公開（段3fix3、高3の描画テスト）。
export type SummaryItem = ApiResponse<typeof api, "listSummary">["items"][number];
type RecentEntry =
  ApiResponse<typeof api, "listSummary">["recent_entries"][number];
// 案件のスカラー項目だけ（編集フォームを開くのに必要な形）。
type ItemScalars = Pick<
  SummaryItem,
  | "id"
  | "category"
  | "title"
  | "status"
  | "waiting_request_id"
  | "priority"
  | "rank"
  | "rank_locked"
  | "rank_restore_pending"
  | "status_note"
  | "next_step"
  | "people"
  | "deliverable_label"
  | "deliverable_url"
  | "deadline"
  | "start_at"
  | "end_at"
  | "est_start_at"
  | "est_end_at"
>;

// サマリを従来の Item 形に変換する。サマリは全サブタスクとファイル
// を含むため、追加取得なしでそのまま合成できる。
function itemFromSummary(item: SummaryItem): Item {
  return {
    id: item.id,
    category: item.category,
    title: item.title,
    status: item.status,
    waiting_request_id: item.waiting_request_id,
    waiting_request: item.waiting_request,
    waiting_listed: item.waiting_listed,
    waiting_lifecycle: item.waiting_lifecycle,
    latest_waiting_response: item.latest_waiting_response,
    work_availability: item.work_availability,
    queue_excluded: item.queue_excluded,
    queue_cleanup_candidate: item.queue_cleanup_candidate,
    queue_cleanup_hold: item.queue_cleanup_hold,
    permanent_mission: item.permanent_mission,
    homework_default: item.homework_default,
    priority: item.priority,
    rank: item.rank,
    rank_locked: item.rank_locked,
    rank_restore_pending: item.rank_restore_pending,
    status_note: item.status_note,
    deliverable_label: item.deliverable_label,
    deliverable_url: item.deliverable_url,
    next_step: item.next_step,
    report: item.report,
    report_updated_at: item.report_updated_at,
    people: item.people,
    deadline: item.deadline,
    start_at: item.start_at,
    end_at: item.end_at,
    est_start_at: item.est_start_at,
    est_end_at: item.est_end_at,
    updated_at: item.updated_at,
    content_updated_at: item.content_updated_at,
    subtasks: item.subtasks,
    files: item.files,
  };
}

// サーバー（listSummary）へ渡す naive local datetime 文字列。
function naiveLocal(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

const ActionGroupsContext = createContext<ActionGroup[]>([]);
function useActionGroups(): ActionGroup[] {
  return useContext(ActionGroupsContext);
}

// スクショ用ダミー表示中かどうか（2026-11-18）。ダミー表示中は、
// 実データを遅延取得するクエリ（失敗記録の詳細・ブラウザ作業の
// 一覧など）を止めて、実データがスクショに混ざらないようにする。
const DemoModeContext = createContext(false);
function useDemoMode(): boolean {
  return useContext(DemoModeContext);
}

// 実効優先度（サブタスク単位）：アクション＞サブ＞メイン（旧優先度）の順で
// 設定されている一番細かいものを採用する。
function subtaskEffectivePriority(
  item: Item,
  s: SubtaskT,
  groups: ActionGroup[],
): Priority | null {
  if (s.action_id != null) {
    const g = groups.find((x) => x.id === s.action_id);
    if (g?.priority) return g.priority;
  }
  return s.priority ?? item.priority ?? null;
}

// 案件の順位比較（未設定は最後尾）。
function itemRankValue(item: Pick<Item, "rank">): number {
  return item.rank ?? Number.MAX_SAFE_INTEGER;
}
function compareByRank(
  a: Pick<Item, "rank">,
  b: Pick<Item, "rank">,
): number {
  return itemRankValue(a) - itemRankValue(b);
}

const PRIORITY_ORDER: Priority[] = ["高", "中", "低"];

// 完了サブタスクの「隠す／表示」トグルは、完了がこの件数以上あって
// リストが長くなる場合だけ出す（2026-11-18 本人指示、全箇所共通）。
// 未満のときはボタンを出さず、完了分は常に見える状態にする。ボタン
// は完了リストの上と下の両方に出す：長いリストでも、スクロール
// し直さずにいる場所から畳める／開けるようにするため。
const DONE_COLLAPSE_THRESHOLD = 10;

// 長いリストの上下に同じ操作ボタンを重ねて出す場合、追加側
// （下側など）を出すのはリストが長い時だけにする（2026-11-23
// 本人指示、subtask 1320「10件以上なかったら一個でいい」）。
// 閾値は DONE_COLLAPSE_THRESHOLD や成果物ファイル側の
// OLDER_FILES_BOTTOM_TOGGLE_THRESHOLD、サブタスク欄側の
// SUBTASK_BOTTOM_TOGGLE_THRESHOLD と同値の10に揃える。
const DUPLICATE_TOGGLE_MIN_COUNT = 10;

const PRIORITY_RANK: Record<Priority, number> = { 高: 0, 中: 1, 低: 2 };

function priorityRank(p: Priority | null | undefined): number {
  return p ? (PRIORITY_RANK[p] ?? 3) : 3;
}


/* ---- 表示の文法（刷新後） ----
   バッジ／チップは廃止。意味は「色」と「文字の大きさ」で運ぶ：
   - キュー番号は大きな数字（InboxRankNumber、inbox/QueueRow.tsx）
   - 状態は色ドット＋色文字（StatusLabel）
   - 優先度は色文字（PriorityText）
   - アクションは ⚑ つきの紫文字（ActionText） */

const PRIORITY_COLOR: Record<Priority, string> = {
  高: "var(--prio-high)",
  中: "var(--prio-mid)",
  低: "var(--dim)",
};

function PriorityText({
  priority,
  small,
}: {
  priority: Item["priority"];
  small?: boolean;
}) {
  if (!priority) return null;
  return (
    <span
      className={`shrink-0 font-bold ${small ? "text-[11px]" : "text-xs"}`}
      style={{ color: PRIORITY_COLOR[priority] }}
    >
      優先度：{priority}
    </span>
  );
}

// キュー番号の大きな数字は inbox/QueueRow.tsx の InboxRankNumber
// が担う（ステージ2で RankNumber から置き換え）。

// キュー番号のインライン表記（タイムライン等の詰まった場所用）。
function RankText({ rank }: { rank: Item["rank"]; small?: boolean }) {
  if (rank == null) return null;
  return (
    <span className="shrink-0 font-bold tabular-nums text-[var(--dim)]">
      {rank}位
    </span>
  );
}

function ActionText({
  group,
  small,
}: {
  group: ActionGroup;
  small?: boolean;
}) {
  return (
    <span
      className={`shrink-0 font-bold ${small ? "text-[11px]" : "text-xs"}`}
      style={{ color: "var(--action)" }}
    >
      ⚑ {group.name}
    </span>
  );
}

const CATEGORY_ORDER = [
  "転職活動",
  "note記事",
  "マスコットアプリ",
  "実験・計測",
  "スポット・地図",
  "招待コード",
  "実習・予定",
];

const STATUS_ORDER: Status[] = ["対応待ち", "結果待ち", "完了"];

const PEOPLE_SUGGESTIONS = [
  "みゅーちゃん",
  "さぶズ",
  "はなちゃん",
  "るぅちゃん",
  "せっちゃん",
  "ぴーたん",
];

// ステータスごとの色。`bar` はタイムラインのバーの塗り専用で、
// --bar-* の色を使う。色相の割当は【subtask 1847、2026-11-29
// 本人指摘「色わかりづら」で再配色】キュー内＝青／対応待ち
// ＝橙／結果待ち＝紫／完了＝灰（唯一の無彩色）。段2〜段6-2 の
// 灰系へ寄せる配色は判別しづらかったため色相を離した。
// `dot` はバーと同じ色を使い、ドット・バー・凡例で常に同じ
// 意味にそろえる。
const STATUS_STYLE: Record<
  Status,
  { color: string; dot: string; bar: string; label: string }
> = {
  対応待ち: {
    color: "var(--waiting-text)",
    dot: "var(--bar-waiting)",
    bar: "var(--bar-waiting)",
    label: "var(--waiting-text)",
  },
  結果待ち: {
    color: "var(--result-label)",
    dot: "var(--bar-result)",
    bar: "var(--bar-result)",
    label: "var(--result-label)",
  },
  完了: {
    color: "var(--done)",
    dot: "var(--bar-done)",
    bar: "var(--bar-done)",
    label: "var(--done)",
  },
};

// ステータスなし（null）の見た目：通常の案件を表す青。
// `label` だけはバー・凡例の色（--bar-queue）を文字色に使うと
// 読めないため、専用の --queue-label を割り当てる（段2fix1、
// Codex レビュー指摘1）。
const NO_STATUS_STYLE: { color: string; dot: string; bar: string; label: string } = {
  color: "var(--bar-queue)",
  dot: "var(--bar-queue)",
  bar: "var(--bar-queue)",
  label: "var(--queue-label)",
};

function statusStyle(s: Status | null): {
  color: string;
  dot: string;
  bar: string;
  label: string;
} {
  return s ? STATUS_STYLE[s] : NO_STATUS_STYLE;
}

function parseDeadline(deadline: string): Date | null {
  const d = new Date(deadline);
  return Number.isNaN(d.getTime()) ? null : d;
}

function deadlineLabel(deadline: string, now: Date): string {
  const d = parseDeadline(deadline);
  if (!d) return deadline;
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes(),
  ).padStart(2, "0")}`;
  const diffMs = d.getTime() - now.getTime();
  const diffH = diffMs / 3_600_000;
  let rel: string;
  if (diffMs < 0) rel = "期限切れ";
  else if (diffH < 1) rel = `あと${Math.max(1, Math.round(diffMs / 60_000))}分`;
  else if (diffH < 24) rel = `あと${Math.floor(diffH)}時間`;
  else rel = `あと${Math.floor(diffH / 24)}日`;
  return `${md} ${hm}（${rel}）`;
}

function deadlineUrgency(
  deadline: string,
  now: Date,
): "overdue" | "soon" | "normal" {
  const d = parseDeadline(deadline);
  if (!d) return "normal";
  const diffH = (d.getTime() - now.getTime()) / 3_600_000;
  if (diffH < 0) return "overdue";
  if (diffH <= 72) return "soon";
  return "normal";
}

// 更新時刻の相対表記：「たった今」「12分前」「今日 15:00」「昨日 15:00」
// 「11/14 15:00」。sameDay / DAY_MS はこのファイル後方で定義されるが、
// 呼ばれるのは描画時（モジュール初期化後）なので問題ない。
function relativeAgo(iso: string, now: Date): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diffMs = now.getTime() - d.getTime();
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes(),
  ).padStart(2, "0")}`;
  if (diffMs < 60_000) return "たった今";
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)}分前`;
  if (sameDay(d, now)) return `今日 ${hm}`;
  const yesterday = new Date(now.getTime() - DAY_MS);
  if (sameDay(d, yesterday)) return `昨日 ${hm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

interface FormState {
  id: number | null;
  category: string;
  title: string;
  // "" = ステータスなし（保存時は null に変換する）。
  status: Status | "";
  // フォームを開いた時点の確認依頼ID（対応待ちの案件だけ非 null）。
  // ステータスを対応待ちから外す保存のときに、現在の依頼への応答
  // であることを示すため updateItem へ一緒に送る。
  waiting_request_id: string | null;
  priority: string;
  rank: string;
  status_note: string;
  next_step: string;
  people: string;
  deliverable_label: string;
  deliverable_url: string;
  deadline: string;
  start_at: string;
  end_at: string;
  est_start_at: string;
  est_end_at: string;
}

function ItemForm({
  form,
  onClose,
}: {
  form: FormState;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<FormState>(form);
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: async () => {
      const toPayload = (s: FormState) => ({
        category: s.category.trim(),
        title: s.title.trim(),
        status: s.status === "" ? null : s.status,
        rank: (() => {
          const n = Math.floor(Number(s.rank));
          return Number.isFinite(n) && n >= 1 ? n : null;
        })(),
        status_note: s.status_note.trim() || null,
        next_step: s.next_step.trim() || null,
        people: s.people.trim() || null,
        deliverable_label: s.deliverable_label.trim() || null,
        deliverable_url: s.deliverable_url.trim() || null,
        deadline: s.deadline.trim() || null,
        start_at: s.start_at.trim() || null,
        end_at: s.end_at.trim() || null,
        est_start_at: s.est_start_at.trim() || null,
        est_end_at: s.est_end_at.trim() || null,
      });
      const payload = toPayload(state);
      if (state.id != null) {
        // 部分更新：フォームを開いた時点（form）から実際に変わった
        // フィールドだけを送る。メモ（status_note）だけ直して保存した
        // ときに status や rank 等の開いた時点のスナップショットまで
        // 一緒に送り返すと、開いた後に変わった実データを古い値で
        // 上書きしてしまう（対応待ちが status=null で消えた事故の
        // 経路）。サーバ側もキーがあるフィールドだけを変更する実装
        // なので、送らない＝保持される、が二重に効く。
        const initial = toPayload(form);
        const diff: Partial<typeof payload> = {};
        const diffWriter = diff as Record<string, unknown>;
        for (const key of Object.keys(payload) as Array<keyof typeof payload>) {
          if (payload[key] !== initial[key]) diffWriter[key] = payload[key];
        }
        const updateArgs: Parameters<typeof api.updateItem>[0] = {
          id: state.id,
          ...diff,
        };
        // 確認依頼ID方式：対応待ちからステータスを外す保存は、
        // フォームを開いた時点の確認依頼IDを一緒に送って「現在の
        // 依頼への応答」であることを示す（サーバー側で照合され、
        // 開いた後に依頼が入れ替わっていたら保存は失敗する）。
        if (
          "status" in diff &&
          form.status === "対応待ち" &&
          payload.status !== "対応待ち"
        ) {
          updateArgs.waiting_request_id = form.waiting_request_id;
        }
        return await api.updateItem(updateArgs);
      }
      return await api.createItem(payload);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["items"] });
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : String(e)),
  });

  const remove = useMutation({
    mutationFn: async (id: number) => await api.deleteItem({ id }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["items"] });
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : String(e)),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!state.title.trim() || !state.category.trim()) {
      setError("カテゴリとタイトルは必須です");
      return;
    }
    save.mutate();
  }

  const inputCls =
    "w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)]";
  const labelCls = "block text-sm font-medium text-[var(--dim)] mb-1";

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={state.id != null ? "案件を編集" : "案件を追加"}
    >
      <form
        onSubmit={onSubmit}
        style={{
          background: "var(--sheet-bg)",
          // シートの影（ダークでは上端の内側の光を含む）をフォーム
          // 本体にも効かせる（段2fix1、Codex レビュー指摘3）。
          boxShadow: "var(--sheet-shadow)",
        }}
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl p-5 pb-safe sm:rounded-2xl"
      >
        <h2 className="vis-heading text-[var(--text)]">
          {state.id != null ? "案件を編集" : "案件を追加"}
        </h2>
        <div className="mt-4 space-y-4">
          <div>
            <label className={labelCls} htmlFor="f-category">
              カテゴリ
            </label>
            <input
              {...FIELDS.createItem.category}
              id="f-category" aria-label="カテゴリ"
              className={inputCls}
              value={state.category}
              onChange={(e) => setState({ ...state, category: e.target.value })}
              list="category-list"
            />
            <datalist id="category-list">
              {CATEGORY_ORDER.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div>
            <label className={labelCls} htmlFor="f-title">
              タイトル
            </label>
            <input
              {...FIELDS.createItem.title}
              id="f-title" aria-label="タイトル"
              className={inputCls}
              value={state.title}
              onChange={(e) => setState({ ...state, title: e.target.value })}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="f-status">
              状態
            </label>
            <select
              id="f-status" aria-label="状態"
              className={inputCls}
              value={state.status}
              onChange={(e) =>
                setState({
                  ...state,
                  status: e.target.value as Status | "",
                })
              }
            >
              <option value="">キュー内</option>
              {STATUS_ORDER.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="f-rank">
              キュー（1番目・2番目・3番目…、空欄なら末尾／未設定）
            </label>
            <input
              {...FIELDS.createItem.rank}
              id="f-rank" aria-label="キュー"
              type="number"
              className={inputCls}
              value={state.rank}
              onChange={(e) => setState({ ...state, rank: e.target.value })}
              placeholder="例：1"
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="f-note">
              状態メモ
            </label>
            <textarea
              id="f-note" aria-label="状態メモ"
              className={inputCls}
              rows={3}
              value={state.status_note}
              onChange={(e) =>
                setState({ ...state, status_note: e.target.value })
              }
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="f-next">
              次にやること
            </label>
            <input
              id="f-next" aria-label="次にやること"
              className={inputCls}
              value={state.next_step}
              onChange={(e) => setState({ ...state, next_step: e.target.value })}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="f-people">
              関わっている人（任意）
            </label>
            <input
              id="f-people" aria-label="関わっている人"
              className={inputCls}
              value={state.people}
              onChange={(e) => setState({ ...state, people: e.target.value })}
              list="people-list"
              placeholder="例：みゅーちゃん、ぴーたん"
            />
            <datalist id="people-list">
              {PEOPLE_SUGGESTIONS.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
            <p className="mt-1 text-xs text-[var(--dim)]">
              複数名は「、」か「・」で区切る。先頭が主担当、残りは副担当として表示される。
            </p>
          </div>
          <div>
            <label className={labelCls} htmlFor="f-deadline">
              締切（任意）
            </label>
            <input
              id="f-deadline" aria-label="締切"
              type="datetime-local"
              className={inputCls}
              value={state.deadline}
              onChange={(e) => setState({ ...state, deadline: e.target.value })}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="f-start">
              開始（任意）
            </label>
            <input
              id="f-start" aria-label="開始日時"
              type="datetime-local"
              className={inputCls}
              value={state.start_at}
              onChange={(e) => setState({ ...state, start_at: e.target.value })}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="f-end">
              終了（任意）
            </label>
            <input
              id="f-end" aria-label="終了日時"
              type="datetime-local"
              className={inputCls}
              value={state.end_at}
              onChange={(e) => setState({ ...state, end_at: e.target.value })}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="f-est-start">
              推定の開始（任意）
            </label>
            <input
              id="f-est-start" aria-label="推定の開始日時"
              type="datetime-local"
              className={inputCls}
              value={state.est_start_at}
              onChange={(e) =>
                setState({ ...state, est_start_at: e.target.value })
              }
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="f-est-end">
              推定の終了（任意）
            </label>
            <input
              id="f-est-end" aria-label="推定の終了日時"
              type="datetime-local"
              className={inputCls}
              value={state.est_end_at}
              onChange={(e) =>
                setState({ ...state, est_end_at: e.target.value })
              }
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="f-delabel">
              成果物（表示名）
            </label>
            <input
              id="f-delabel" aria-label="成果物（表示名）"
              className={inputCls}
              value={state.deliverable_label}
              onChange={(e) =>
                setState({ ...state, deliverable_label: e.target.value })
              }
              placeholder="例：note記事を開く"
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="f-delurl">
              成果物（URL・任意）
            </label>
            <input
              id="f-delurl" aria-label="成果物（URL）"
              type="url"
              className={inputCls}
              value={state.deliverable_url}
              onChange={(e) =>
                setState({ ...state, deliverable_url: e.target.value })
              }
              placeholder="https://…"
            />
          </div>
        </div>
        {error && (
          <p className="mt-3 text-sm" style={{ color: "var(--prio-high)" }}>
            保存できませんでした：{error}
          </p>
        )}
        <div className="sticky bottom-0 -mx-5 mt-5 flex items-center gap-2 border-t border-[var(--border)] bg-[var(--surface-raised)] px-5 py-3">
          <button
            type="submit"
            disabled={save.isPending}
            className="rounded-lg px-4 py-2 font-bold disabled:opacity-50 vis-btn-primary"
          >
            {save.isPending ? "保存中…" : "保存"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border)] px-4 py-2 text-[var(--text)]"
          >
            キャンセル
          </button>
          {state.id != null && (
            <button
              type="button"
              disabled={remove.isPending}
              onClick={() => remove.mutate(state.id as number)}
              className="ml-auto rounded-lg px-3 py-2 font-medium disabled:opacity-50"
              style={{ color: "var(--prio-high)" }}
            >
              削除
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

// Codex先生はぴーたんとは別の人として扱う（2026-11-20、item 159
// のやり直しで本人が決定。guide32〜37 の別名統合を覆す）。表記ゆれ
// は「先頭の名前が本人」という規則で寄せる：Codex 系の表記は
// Codex先生に、ぴーたん（…）の表記はぴーたんに寄せる。「Codex先生」
// 自体は正規名なので、この表には載せない。
// Google AI Studio のエージェントは、本人が「あいすたん」と呼ぶ
// ことにしたため表示名の正を「あいすたん」に一本化する
// （2026-11-30、subtask 2032）。旧名（「AI Studio」「AI Studioの
// エージェント」）が担当・活動文に残っていても、この表で正名へ
// 寄せて名簿・集計・表示を一人分に統合する。正名の「あいすたん」
// 自体はこの表には載せない。
const PERSON_ALIASES: Record<string, string> = {
  Codex: "Codex先生",
  "Codex（ぴーたん）": "Codex先生",
  "ぴーたん（Codex）": "ぴーたん",
  "ぴーたん（Codex先生）": "ぴーたん",
  "AI Studio": "あいすたん",
  "AI Studioのエージェント": "あいすたん",
};

function canonicalPerson(name: string): string {
  const t = name.trim();
  return Object.hasOwn(PERSON_ALIASES, t) ? PERSON_ALIASES[t]! : t;
}

// 担当文字列のパース（2026-11-18）：区切りは「、」と「・」の両方を
// 認める。並び順に意味があり、先頭の1名が「主担当」、残りは全員
// 「副担当」。空白は除去し、空要素と重複は落とす。データ自体
// （people 文字列）は変えず、解釈だけをここに一本化する。
function splitPeople(raw: string | null): string[] {
  if (!raw) return [];
  const names: string[] = [];
  for (const part of raw.split(/[、・]/)) {
    const n = canonicalPerson(part);
    if (n.length > 0 && !names.includes(n)) names.push(n);
  }
  return names;
}

type ParsedPeople = { main: string | null; subs: string[] };

function parsePeople(raw: string | null): ParsedPeople {
  const names = splitPeople(raw);
  const [main = null, ...subs] = names;
  return { main, subs };
}

// Legacy combined rows belong to their first name. Use the same identity
// for saved activities and work records, without rewriting stored rows.
function storedActivityKey(raw: string): string {
  const head = raw.split(/[、・]/)[0]?.trim() ?? "";
  return canonicalPerson(head || raw);
}

// 表示用ラベル：副担当がいれば「主担当（副：A、B）」と書き分け、
// いなければ従来どおり名前だけ。
function canonicalPeopleLabel(raw: string | null): string {
  const { main, subs } = parsePeople(raw);
  if (main == null) return "";
  if (subs.length === 0) return main;
  return `${main}（副：${subs.join("、")}）`;
}

// 編集欄の初期値用：装飾なしの「A、B」形式（保存される文字列
// そのものなので、表示用ラベルをそのまま入れるとデータに
// 「（副：…）」が混入してしまう）。
function peopleEditText(raw: string | null): string {
  return splitPeople(raw).join("、");
}

// 副担当の注記（活動文などに添える形）。副担当がいなければ空。
// 人の欄に関する表示からはひろむを全面除外する方針（2026-11-19、
// レビュー指摘4）に合わせ、副担当の注記からもひろむは出さない
// （ひろむ以外の副担当は従来どおり出す）。
function subPeopleNote(subs: string[]): string {
  const shown = subs.filter((s) => s !== PEOPLE_STRIP_EXCLUDED);
  return shown.length > 0 ? `（副：${shown.join("、")}）` : "";
}

// 「いま動いている人」の状態分類：活動文の文面では決めない
// （2026-11-18、Codex先生の処方で根本修正）。その人が主担当として
// 開始済み・未完了のサブタスクを持っていれば「作業中」、無ければ
// 活動文に何と書いてあっても「待機中」。活動文は表示テキスト専用
// で、状態判定には一切使わない。判定材料の割り当て一覧（workingAssignments）
// は App が作業記録から組み立てて渡す。かつては文面から分類して
// いた（personStateOf）が、「着手するところ」と書いただけで作業中
// になる誤判定が繰り返し起きたため廃止した。
// 2026-11-20（subtask 670、本人指示「それも仕組みで直してー」）：
// 作業中の人がグループ行では待機中に見える食い違いへの対応で、
// 状態ラベル・件数・行の文面の出どころを開始記録
// （workingAssignments）に統一した。作業中の人の行文面は、独立に
// 組み立てる activityMap ではなく作業中カードと同じ割り当て文面を
// 出す（rosterText）。これで同一人物が作業中と待機中に同時に出る
// ことは構造的に起きない。
type PersonState = "working" | "idle";

function personStateLabel(s: PersonState): string {
  return s === "working" ? "作業中" : "待機中";
}

function personStateColor(s: PersonState): string {
  return s === "working" ? "var(--working)" : "var(--dim)";
}

// 作業中の担当割り当て（2026-11-19 本人指示で集計単位を統一）：
// 「いま動いている人」の作業中は「人」ではなく「タスク（案件）×
// 担当者」の割り当て単位で数える。同じ人が複数のタスクを同時進行
// していればタスクごとに1件として数え、作業中セクションにも
// タスクごとに分けて出す。これで作業中の件数はキューの作業中
// タスク数と常に一致する（以前は人を単位に数えていたため、1人が
// 3タスク進行中でも「作業中2人」のようにズレていた）。
export type WorkingAssignment = {
  name: string;
  itemId: number;
  title: string;
  // この割り当ての活動文（App 側で割り当てごとに解決済み：保存
  // 済み活動がこの案件に紐づく場合だけその文面、それ以外は案件名）。
  activity: string;
  // この割り当てで実際に手を動かしている作業中サブタスクの経路
  // （route）の集まり（2026-11-20、subtask 670）。当初は種別ラベル
  // の判定材料だったが、第2ゲーム最終仕様（2026-12-02、項目8）で
  // 「バッジは役割だけから作り、経路（channel）は別表示にする」
  // と決まったため、ラベル判定には使わない（subtask 2122）。
  // 経路の表示は下の channels が担う。routes 自体は他の表示・
  // 判定の材料として従来どおり集める。
  routes: (string | null)[];
  // 経路（channel）：この割り当ての作業がどの経路で動いているか
  // （開始記録の route とプレゼンスの channel から集める）。
  // 役割バッジには使わず、タイルでは「ブラウザ経由」のような
  // 小さな別表示にだけ使う（subtask 2122）。
  channels: WorkChannel[];
  // プレゼンスの鮮度（第2ゲーム最終仕様の項目4）：この割り当て
  // にプレゼンスの裏付けがあり、最終ハートビートが TTL（15分）
  // を超えている場合は true（稼働未確認）。presenceHeartbeatAt
  // は最終確認時刻（ISO文字列）。プレゼンスの裏付けが無い割り
  // 当てでは false / null。
  presenceStale: boolean;
  presenceHeartbeatAt: string | null;
  // 所在確認中（項目6）：開始記録はあるがプレゼンスがまだ点いて
  // おらず、開始から照合1サイクル（約5分）以内の割り当て。
  // mergeAutoWorkingAssignments が立てる。
  locating: boolean;
  secondaryNames: Set<string>;
  // ライブ面の進捗・鮮度表示の材料（見た目ラウンド第2段・段7-A-3、
  // 仕様 §10.5）：この割り当てに含まれる作業中サブタスク
  // （live_subtasks の最小形）すべて。同じ案件×同じ担当の作業中
  // サブタスクが複数あっても割り当ては1件のまま（件数の数え方は
  // 変えない）で、ここには全件を集める。進捗％は代表（最新着手）の
  // subtaskProgress、「確認が必要」は subtaskNeedsCheck を
  // 全件に当てた判定で、どちらもキューの折りたたみ行と同じ物差し。
  // 作業中判定・件数集計には一切使わない表示専用の材料。
  // ライブタイルではこの進捗ブロックをタイル下端に固定する
  // （タブ集約・subtask 1978 の下詰め）。
  liveSubs: LiveSub[];
  // 活動文の更新漏れ（subtask 2114、第2ゲーム最終仕様の項目5）：
  // 保存済み活動文が今の live 作業より古く、タイル文に使わなかっ
  // た場合 true。タイルの状態行に「活動文が古い」と出し、開始時
  // の更新漏れをボード上で検知できるようにする。表示文そのもの
  // （activity）は live から組み立て直し済み。
  activityStale: boolean;
};

// 作業の経路（channel、第2ゲーム最終仕様の項目8）：「どの経路で
// 手を動かしているか」であって役割ではない。役割バッジ
// （personKindLabels）は担当者の役割からだけ作り、channel は
// タイルの小さな別表示にだけ使う（subtask 2122）。external は
// 自前のコンピューターで動く外部AI（ぴーたんdot 等、item 139
// subtask 2293）。
export type WorkChannel = "browser" | "subagent" | "direct" | "external";

// 開始記録の route（日本語表記）を channel へ寄せる。ぴーたん
// 経路など、channel の語彙に無いものは null（別表示なし）。
export function channelFromRoute(route: string | null): WorkChannel | null {
  if (route === "ブラウザ") return "browser";
  if (route === "サブエージェント") return "subagent";
  if (route === "直接") return "direct";
  return null;
}

// 自動作業中プレゼンスの1件（listSummary の auto_working、
// subtask 2056、2026-12-01）：開始記録を作らずに実働している人
// （ブラウザ経由の外部AI、サブエージェント、みゅーちゃん自身、
// 自前のコンピューターで動く外部AI＝source "external" の
// ぴーたんdot 等、item 139 subtask 2293）の所在。サーバー側で
// 保持上限（30分）以内のものだけが届き、TTL（15分）超えは
// stale=true で区別される（項目4）。
export type AutoWorkingEntry = {
  name: string;
  item_id: number;
  source: "browser" | "subagent" | "main" | "external";
  label: string | null;
  started_at: string;
  // 経路（source と同じ材料の channel 表記。main は direct）。
  channel: WorkChannel;
  // 担当サブタスクへの紐付け（subtask 2107）：サーバー側で
  // live なサブタスクへの実在確認が済んだ場合だけ id が入る。
  subtask_id: number | null;
  // 最終ハートビート時刻（ISO文字列）と、TTL 超えかどうか。
  heartbeat_at: string;
  stale: boolean;
};

// 開始記録由来の割り当てへ、自動プレゼンス由来の割り当てを足す
// （subtask 2056）。規則：
// - 開始記録が正：同じ「案件×担当」が開始記録側にあれば、割り
//   当ては増やさず、プレゼンスからは経路（channel）と鮮度
//   （最終ハートビート・stale）を裏付けとして取り込む
//   （二重表示にしない。進捗バーは開始記録のサブタスクだけが
//   持つ）。あわせて、紐付け（subtask_id）のある行は参加として
//   liveSubs へ取り込む：割り当て側にまだ無いサブタスクへの
//   参加（別担当の開始記録への参加など）を取りこぼさないため
//   で、複数行のうち何件目の行でも同じく取り込む。
// - 本人（PEOPLE_STRIP_EXCLUDED）と、案件が表示対象に無い
//   （削除・非表示・完了）プレゼンスは出さない。
// - 作業名は label → 担当スコープの活動文 → 「『案件名』作業中」
//   の順。空文字・空白だけの label／活動文は次の候補へ流れる
//   （レビュー指摘2：?? だけでは "" がすり抜けるため trim で判定）。
//   活動文は表示専用のまま（点灯の根拠にはしない）。
// - 経路は channels にだけ載せ、役割バッジの材料（routes）に
//   は混ぜない（subtask 2122、第2ゲーム最終仕様の項目8）。
//
// subtask 2107（2026-12-02、項目1・6・8・9）の追加規則：
// - subtask_id の紐付けがあるプレゼンスは「その開始記録への
//   参加」として扱い、割り当ての liveSubs に当該サブタスクを
//   載せる。これで外部AIのタイルも、窓担当のタイルと同じ
//   サブタスクのタイトル・進捗で描け、件数・人数も両者で数わる
//   （作業者数2人・参加2件・サブタスク1件）。
// - 開始記録はあるのにプレゼンスがまだ無く、開始から照合
//   1サイクル（約5分）以内の割り当てには locating（所在確認中）
//   を立てる（項目6）。プレゼンスが届いた割り当てには立てない。
// 引数の割り当てオブジェクトは呼び出し側（workingAssignments の
// useMemo）が毎回作り直す新鮮なものなので、裏付けの取り込みは
// その場で書き足す（既存の routes.push と同じ流儀）。
const LOCATING_WINDOW_MS = 5 * 60_000;

export function mergeAutoWorkingAssignments(
  assignments: WorkingAssignment[],
  autoWorking: readonly AutoWorkingEntry[],
  items: readonly {
    id: number;
    title: string;
    status: string | null;
    live_subtasks?: readonly LiveSub[];
  }[],
  storedByAssignment: ReadonlyMap<string, { activity: string }>,
  nowMs: number = Date.now(),
): WorkingAssignment[] {
  const itemById = new Map(items.map((i) => [i.id, i]));
  const byKey = new Map<string, WorkingAssignment>(
    assignments.map((a) => [`${a.name}#${a.itemId}`, a] as const),
  );
  const presenceKeys = new Set<string>();
  const extra: WorkingAssignment[] = [];
  // 鮮度と参加の取り込み：同じ人×案件に複数のプレゼンス行が
  // ある場合は、最終ハートビートが一番新しい行の鮮度を正とする。
  // あわせて、subtask_id の紐付けがある行は、その行が何件目で
  // あっても参加として liveSubs へ取り込む（subtask 2107 の
  // レビュー修正、2026-12-02）：初めの行が未紐付け（null）でも、
  // 後続の行の紐付けが配列の順番に依存して捨てられないように
  // する。重複は入れない。
  const absorbPresence = (
    target: WorkingAssignment,
    entry: AutoWorkingEntry,
    liveSubtasks: readonly LiveSub[] | undefined,
  ) => {
    if (!target.channels.includes(entry.channel))
      target.channels.push(entry.channel);
    if (
      target.presenceHeartbeatAt == null ||
      entry.heartbeat_at >= target.presenceHeartbeatAt
    ) {
      target.presenceHeartbeatAt = entry.heartbeat_at;
      target.presenceStale = entry.stale;
    }
    if (entry.subtask_id != null) {
      const linked = liveSubtasks?.find((s) => s.id === entry.subtask_id);
      if (
        linked != null &&
        !target.liveSubs.some((s) => s.id === linked.id)
      )
        target.liveSubs.push(linked);
    }
  };
  for (const entry of autoWorking) {
    const name = canonicalPerson(entry.name);
    if (!name || name === PEOPLE_STRIP_EXCLUDED) continue;
    const item = itemById.get(entry.item_id);
    if (!item || item.status === "完了") continue;
    const key = `${name}#${item.id}`;
    presenceKeys.add(key);
    const existing = byKey.get(key);
    if (existing) {
      absorbPresence(existing, entry, item.live_subtasks);
      continue;
    }
    // 空文字・空白だけの label／活動文は次の候補へ流れる（レビュー
    // 指摘2）。?? だけでは "" がすり抜けて空の作業名になるため、
    // trim して空なら undefined に倒す。周囲の空白も表示上は落とす。
    const label = entry.label?.trim() || undefined;
    const storedActivity =
      storedByAssignment.get(key)?.activity?.trim() || undefined;
    // 開始記録への参加（subtask 2107）：紐付け先のサブタスクが
    // このスナップショットの live_subtasks にあれば、その実物を
    // liveSubs に載せる（サーバー側で実在確認済みの id だけが
    // 届くが、スナップショット側でも一致を確かめてから使う）。
    const linkedSub =
      entry.subtask_id != null
        ? item.live_subtasks?.find((s) => s.id === entry.subtask_id)
        : undefined;
    const assignment: WorkingAssignment = {
      name,
      itemId: item.id,
      title: item.title,
      activity:
        label ??
        storedActivity ??
        (linkedSub != null
          ? `「${linkedSub.title}」作業中`
          : `「${item.title}」作業中`),
      routes: [],
      channels: [entry.channel],
      secondaryNames: new Set<string>(),
      liveSubs: linkedSub != null ? [linkedSub] : [],
      presenceStale: entry.stale,
      presenceHeartbeatAt: entry.heartbeat_at,
      locating: false,
      // タイル文は workingAssignments の useMemo で組み立て直す
      // （subtask 2114）。ここでは仮置きの false。
      activityStale: false,
    };
    byKey.set(key, assignment);
    extra.push(assignment);
  }
  // 所在確認中（項目6）：開始記録があるのにプレゼンスがまだ
  // 点いておらず、開始から照合1サイクル以内の割り当てに立てる。
  // プレゼンス由来の割り当て（extra）は対象外（点いている側）。
  for (const a of assignments) {
    if (presenceKeys.has(`${a.name}#${a.itemId}`)) continue;
    const fresh = a.liveSubs.some((s) => {
      if (s.start_at == null) return false;
      // start_at はタイムゾーン表記の無い naive なローカル日時
      // 文字列（このボードの日時の正の形式）。クライアントの
      // 他の判定（startedOnly・subtaskNeedsCheck 等）と同じ
      // parseDeadline で読み、ローカル時刻として解釈する
      // （subtask 2107 のレビュー確認、2026-12-02）。
      const started = parseDeadline(s.start_at);
      if (started == null) return false;
      const startedMs = started.getTime();
      return startedMs <= nowMs && nowMs - startedMs <= LOCATING_WINDOW_MS;
    });
    if (fresh) a.locating = true;
  }
  return extra.length === 0 ? assignments : [...assignments, ...extra];
}

// タイル文の解決（subtask 2114、第2ゲーム最終仕様の項目5）：
// タイル文の骨格は live_subtasks とサブタスク本体から組み立てる。
// 「活動文テーブルの最新1件を無条件に引く」作りは廃止し、保存済み
// 活動文は補足として次の条件を満たす場合だけ使う：
// - その割り当ての保存分で、今の live 作業（最も遅く開始した
//   live サブタスク）の開始時刻以降に記録されたもの
// （people_activities には subtask_id が無いため、時刻と同一
// 割り当てスコープでの一致確認が現行の証明手段。subtask_id を
// 持たせるのは将来の堅牢化）
// - プレゼンスの label は、その場の委託に対する生の説明文なので、
//   live の紐付けがある割り当てではそのまま使う
// 条件を満たさない古い活動文は穴埋めに使わず、live サブタスクの
// タイトルから「「タイトル」作業中」を組み立てる。保存済み活動文
// があって使わなかった場合は activityStale を立て、タイルの状態行
// に「活動文が古い」と出して開始時の更新漏れを検知できるようにする。
// live が無い割り当て（プレゼンスだけの所在）は、活動文が唯一の
// 手がかりなので組み立て済みの文面をそのまま使う。
// builtActivity が既定文でも保存済み活動文でもない場合は、プレゼンス
// の label 由来とみなして残す（組み立て時の優先順 label → 保存分 →
// 既定文と同じ並び）。
export function resolveTileActivity(
  liveSubs: readonly LiveSub[],
  itemTitle: string,
  builtActivity: string,
  stored: { activity: string; updated_at: string } | undefined,
): { text: string; activityStale: boolean } {
  const lead = latestStartedLiveSub(liveSubs);
  if (lead == null)
    return { text: builtActivity, activityStale: false };
  const skeleton = `「${lead.title}」作業中`;
  const genericDefault = `「${itemTitle}」作業中`;
  const storedAt =
    stored != null ? parseDeadline(stored.updated_at) : null;
  const leadStart =
    lead.start_at != null ? parseDeadline(lead.start_at) : null;
  const storedFresh =
    storedAt != null &&
    leadStart != null &&
    storedAt.getTime() >= leadStart.getTime();
  // プレゼンスの label：組み立て済み文面が既定文でも保存済み活動文
  // でもない場合は、その場の委託の説明文として残す。
  if (
    builtActivity !== genericDefault &&
    (stored == null || builtActivity !== stored.activity)
  )
    return {
      text: builtActivity,
      activityStale: stored != null && !storedFresh,
    };
  // 保存済み活動文：今の live 作業より後に書かれたものだけ使う。
  if (stored != null && storedFresh)
    return { text: stored.activity, activityStale: false };
  return { text: skeleton, activityStale: stored != null };
}

// 更新時刻ラベルの解決（subtask 2114 のレビュー修正、2026-12-02、
// item 291 sub 2177）：表示文の出どころと時刻の出どころを必ず一致
// させる。タイル（renderCard）と名簿行（renderRosterRow）で共通。
// - 保存済み活動文そのものを出している時だけその updated_at。
//   古い保存文（activityStale）の場合は、表示文がたまたま保存文と
//   同じ文字列でも古い時刻は使わない
// - live サブタスク名（skeleton「「タイトル」作業中」）を出している
//   時は lead の updated_at
// - プレゼンスの label を出している時は最終ハートビート時刻
// どれにも当てはまらなければ null（時刻ラベル無し）。
export function resolveTileUpdateAt(
  shown: string,
  stored: { activity: string; updated_at: string } | undefined,
  leadSub: LiveSub | null,
  presenceHeartbeatAt: string | null,
  activityStale: boolean,
): string | null {
  if (!activityStale && stored != null && shown === stored.activity)
    return stored.updated_at;
  if (leadSub != null && shown === `「${leadSub.title}」作業中`)
    return leadSub.updated_at;
  if (presenceHeartbeatAt != null) return presenceHeartbeatAt;
  return null;
}

// （subtask 2114、第2ゲーム最終仕様の項目5）プレゼンス行の吸収が
// 終わった後で、タイル文を live から組み立て直す。組み立て時に解決
// することで、1件目 subtask_id: null → 2件目ありの順でも live の
// サブタスク名が出る。古い活動文は使わず、更新漏れは activityStale
// として残す。App() の workingAssignments の useMemo から切り出した
// 純粋関数（sub 2177）：useMemo 内の接続を単体テストで固定するため。
export function resolveWorkingAssignmentActivities(
  assignments: WorkingAssignment[],
  storedByAssignment: ReadonlyMap<
    string,
    { activity: string; updated_at: string }
  >,
): WorkingAssignment[] {
  return assignments.map((a) => {
    const resolved = resolveTileActivity(
      a.liveSubs,
      a.title,
      a.activity,
      storedByAssignment.get(`${a.name}#${a.itemId}`),
    );
    return {
      ...a,
      activity: resolved.text,
      activityStale: resolved.activityStale,
    };
  });
}

// 「いま動いている人」に一切出さない人（2026-11-19 本人指示）：
// 本人（ひろむ）は待機中にも作業中にも並べず、人数にも数えない。
// ひろむが担当のサブタスク自体は、タスク詳細など通常の場所では
// 従来どおり表示する（この除外は PeopleStrip の名簿・集計だけ）。
const PEOPLE_STRIP_EXCLUDED = "ひろむ";

// 通常メンバーの固定名簿（2026-11-20、subtask 731、725の調査方針）：
// サブエージェント（子・孫）とブラウザ担当には固定ロスターがある
// のに通常メンバーには無く、「いま動いている人」の待機中の根拠が
// 動的収集（案件・サブタスクの担当＋保存済み活動文）だけだった
// ため、担当が付いていない常連は待機中から消えてしまった（「先生
// が消えた」件の本丸）。この名簿は peopleList に常時合算し、担当
// ゼロでも待機中に出続けるようにする。ひろむは
// PEOPLE_STRIP_EXCLUDED で全面除外する方針が優先するので、この
// 名簿にも入れない。
// Codex先生も通常メンバーの一人として名簿に含める（2026-11-20、
// subtask 735）。guide37 では ぴーたん行への「Codex先生」チップ
// 併記で済ませていたが、本人が item 159 のやり直しで「別の人と
// して分離する」と決めたため、チップ統合は廃止し、独立した行と
// して常時表示する。
// くろにゃん（Claude／Anthropic）も通常メンバーの一人として名簿
// に含める（2026-11-22、本人指示）。コードのセカンドオピニオン役
// として加わった外部AIで、ぴーたん・ふーたん・Codex先生と同じ
// 外部AIの並びに置く。孫エージェントではないので親子構造（入れ子
// 表示）の対象にはせず、フラットな1人として表示する。既存メン
// バーの表示・並びは変えず、名簿の末尾に追加する。
// あいすたん（Google AI Studio のエージェント）も通常メンバーの
// 一人として名簿に含める（2026-11-30、本人指示、subtask 1977）。
// 先生案件の相談先として加わった外部AIで、他の外部AIと同じ並び
// に置く。孫エージェントではないので親子構造の対象にはせず、
// フラットな1人として表示する。既存メンバーの表示・並びは変え
// ず、名簿の末尾に追加する。登録名は本人の呼び名「あいすたん」
// を正とし、旧名は PERSON_ALIASES で寄せる（subtask 2032）。
// くろこ先生（Claude Code）も通常メンバーの一人として名簿に
// 含める（2026-12-05、item 139 subtask 2294）。ポートフォリオの
// 総合ディレクターとして加わった外部AIで、他の外部AIと同じ並び
// に置く。肖像は subtask 2281 で peoplePortraits.ts へ登録済み。
// プレゼンス（source=external、kuroko-thread-watch が書き手）
// が無くても待機中に出続け、作業中はタイルが点く。孫エージェント
// ではないので親子構造の対象にはせず、フラットな1人として表示
// する。既存メンバーの表示・並びは変えず、名簿の末尾に追加する。
const REGULAR_ROSTER = ["みゅーちゃん", "ぴーたん", "ふーたん", "Codex先生", "くろにゃん", "あいすたん", "くろこ先生"] as const;

// サブエージェントの固定ロスター（2026-11-18 本人仕様）：子12人＋
// 孫48人＝60人。孫は親子構造で登録する（guide44、2026-11-20）：
// 孫の名前は subagentGrandchildren が親ごとに生成し、逆向きの
// 親判定は subagentParentOf が命名規則から行う。「いま動いている
// 人」では専用グループにツリー状に畳んで表示し、担当実績が無い
// 子・孫も待機中の枠として全員並ぶ。
// 実際に担当が付いた子・孫は、その枠が作業記録から決まる状態
// （作業中／待機中）をそのまま反映する。通常メンバー
// （みゅーちゃん等）はこのロスターには入れない。
const SUBAGENT_CHILDREN = [
  "はなちゃん",
  "るぅちゃん",
  "せっちゃん",
  "ねっちゃん",
  "たそちゃん",
  "よそちゃん",
  "いるちゃん",
  "よどちゃん",
  "あほちゃん",
  "よるちゃん",
  "よはなちゃん",
  "よるぅちゃん",
] as const;

// 孫の名前：こ＋親の名前の語幹（「ちゃん」を除いた形）＋枝番○号。
// 親ごとに1〜4号（例：はなちゃん→こはな1号、せっちゃん→こせっ1号）。
// guide44（2026-11-20、本人確定の命名規則「こ＋親名＋番号」）：
// 旧生成は こはなちゃん1号 と「ちゃん」込みで、実際に使われる
// こはな1号 と一致せず、孫が名簿の枠と結び付かなかった。
function subagentStem(child: string): string {
  return child.replace(/ちゃん$/, "");
}

function subagentGrandchildren(child: string): string[] {
  return [1, 2, 3, 4].map((n) => `こ${subagentStem(child)}${n}号`);
}

// 孫の名前から親（子エージェント）を命名規則で判定する
// （guide44）。名簿の生成名でなくても、規則に合う名前なら親が
// 分かる。親が固定ロスターの子でない名前には null を返す。
function subagentParentOf(name: string): string | null {
  const m = /^こ(.+?)([0-9]+)号$/.exec(name);
  if (!m) return null;
  return SUBAGENT_CHILDREN.find((c) => subagentStem(c) === m[1]) ?? null;
}

// 孫表記かどうか（親が判定できるかは問わない）。待機中の通常
// メンバー枠から孫を外し、親なしでフラットに並ばせないために使う。
function isSubagentGrandchildName(name: string): boolean {
  return /^こ.+[0-9]+号$/.test(name);
}

const SUBAGENT_NAMES: ReadonlySet<string> = new Set<string>([
  ...SUBAGENT_CHILDREN,
  ...SUBAGENT_CHILDREN.flatMap((c) => subagentGrandchildren(c)),
]);

// ブラウザ担当の固定ロスター（2026-11-19 本人仕様）：ブラウザ操作を
// 委託される担当者10人。名前は中国語の数字由来で、窓ごとに1人
// （1＝いーちゃん … 10＝しーちゃん）。「いま動いている人」では
// サブエージェントと同じく専用グループ（ブラウザ担当）に分けて
// 表示し、作業中・待機中の人数をグループごとに数える。通常メンバー
// ・サブエージェントの枠には混ぜない。状態判定は他の人と同じく
// 作業記録（workingAssignments）から引く。
const BROWSER_NAMES = [
  "いーちゃん",
  "あるちゃん",
  "さんちゃん",
  "すーちゃん",
  "うーちゃん",
  "りゅうちゃん",
  "ちーちゃん",
  "ぱーちゃん",
  "じゅーちゃん",
  "しーちゃん",
] as const;

const BROWSER_NAME_SET: ReadonlySet<string> = new Set<string>(BROWSER_NAMES);

// 人の種別ラベル（2026-11-20、subtask 670、本人指示）：「韓国語と
// 中国語そんな知ってるわけでもないから区別がつかない」への対応で、
// 名前のそばに「サブエージェント」「ブラウザ担当」を明示する。
//
// subtask 2122（2026-12-02、第2ゲーム最終仕様の項目8）で判定を
// 役割だけに一本化した：当初は「経路（route）が記録されていれば
// 経路を正」としていたため、ブラウザ経由で作業する外部AI本人
// （あいすたん等）にも「ブラウザ担当」バッジが付いてしまった
// （経路と役割の混同）。バッジは担当者の役割（窓担当ロスター＝
// 中国語由来の名前、サブエージェントロスター＝韓国語由来の名前
// と孫の命名規則）からだけ作り、経路（channel）は
// renderKindChips が「ブラウザ経由」の小さな別表示として出す。
// どちらの対応表にも無い通常メンバー（みゅーちゃん・ぴーたん
// 等）にはラベルを付けず、従来表示のままにする。
type PersonKind = "サブエージェント" | "ブラウザ担当";

export function personKindLabels(name: string): PersonKind[] {
  if (BROWSER_NAME_SET.has(name)) return ["ブラウザ担当"];
  if (SUBAGENT_NAMES.has(name)) return ["サブエージェント"];
  // 孫の命名規則（こ＋親の名前の語幹＋○号）に合う名前は、固定
  // 名簿に無い枝番（こはな5号など）でもサブエージェントとして
  // 扱う（guide43 で導入し、guide44 で名簿の生成名自体を規則ど
  // おり こはな1号 に揃えたうえで、名簿外の受け皿として残す）。
  if (/^こ.+[0-9]+号$/.test(name)) return ["サブエージェント"];
  return [];
}

type ActivityEdit = {
  name: string;
  itemId: number | null;
  inCard: boolean;
};

/* 頭文字アバター（見た目ラウンド、Z-19）：色分けは3種だけ
   （作業中＝稼働色の地＋対の文字色／淡ライム地＋緑文字／待機＝
   灰地）。人物ごとの色分けはしない。作業中はリングの脈動
   （約2.4s、段7-A-3 で仕様 §10.5 に合わせた）を付ける。 */
function PersonAvatar({
  name,
  variant,
  size = 38,
  pulse = false,
}: {
  name: string;
  variant: "working" | "lime" | "idle";
  size?: number;
  pulse?: boolean;
}) {
  const initial = name.trim().slice(0, 1) || "？";
  // 本人承認済みのタイル肖像がある人は絵を出す（見た目ラウンド
  // 第2段・段4）。未承認・肖像なしの人は従来の頭文字サークル。
  const portrait = personPortrait(name);
  if (portrait != null) {
    return (
      <img
        src={portrait}
        alt=""
        aria-hidden="true"
        draggable={false}
        className={`shrink-0 select-none rounded-full object-cover${variant === "working" && pulse ? " vis-avatar-ring" : ""}`}
        style={{
          width: size,
          height: size,
          // 【subtask 2042、統合案】lime は「行寸法不変の緑リング」
          // （box-shadow はレイアウト寸法に影響しない）。
          ...(variant === "lime"
            ? { boxShadow: "0 0 0 2px var(--working)" }
            : {}),
        }}
      />
    );
  }
  const look =
    variant === "working"
      ? // 文字色は対のトークン（段1レビュー指摘4）：ダークでは
        // ライム地に白文字だと読めないため濃い文字色になる。
        { background: "var(--working)", color: "var(--avatar-working-text)" }
      : variant === "lime"
        ? {
            background: "var(--avatar-lime-bg)",
            color: "var(--working)",
            // 【subtask 2042、統合案】作業中の強調は緑リング＋
            // 「作業中」文字だけ（緑点は付けない）。リングは
            // box-shadow で行寸法を変えない。
            boxShadow: "0 0 0 2px var(--working)",
          }
        : {
            background: "var(--avatar-idle-bg)",
            color: "var(--avatar-idle-text)",
            boxShadow: "inset 0 0 0 1.5px var(--avatar-idle-ring)",
          };
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 select-none place-items-center rounded-full font-extrabold${variant === "working" && pulse ? " vis-avatar-ring" : ""}`}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.42),
        ...look,
      }}
    >
      {initial}
    </span>
  );
}

export function PeopleStrip({
  people,
  activityMap,
  stored,
  storedByAssignment,
  workingAssignments,
  now,
}: {
  people: string[];
  activityMap: Map<string, string>;
  // 汎用行（item_id なし）は待機中の編集に使う。
  stored: Map<string, { activity: string; updated_at: string }>;
  // 割り当て単位の保存済み活動文（「名前#案件ID」→文面）。作業中
  // カードの編集は、その割り当て自身の保存分だけを読み書きする
  // （2026-11-19、レビュー指摘2：人単位の保存だと別案件のカードの
  // 編集で他案件の保存文が初期値に入り、保存・削除も混線した）。
  storedByAssignment: Map<string, { activity: string; updated_at: string }>;
  // 作業中の担当割り当て（タスク×担当者）の一覧。状態（作業中／
  // 待機中）と作業中の件数はすべてこの作業記録から決める。活動文
  // の文面や案件リンクは判定に使わない（表示専用）。
  workingAssignments: WorkingAssignment[];
  now: Date;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<ActivityEdit | null>(null);
  const [text, setText] = useState("");
  const [idleOpen, setIdleOpen] = useState(false);
  const [subOpen, setSubOpen] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [openChildren, setOpenChildren] = useState<ReadonlySet<string>>(
    new Set(),
  );
  // ライブ面タイルの編集鉛筆の出し分け（subtask 1825、最終検品
  // sub 1811 の残差3）：鉛筆は常時表示をやめ、タイルをタップした
  // 時だけ出す。開いているタイルのキー（名前#案件ID）を1つだけ
  // 保持し、別のタイルをタップすればそちらへ移る。
  const [revealedCardKey, setRevealedCardKey] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async (v: {
      name: string;
      activity: string | null;
      item_id: number | null;
    }) => await api.setActivity(v),
    onSuccess: () => {
      setEditing(null);
      void queryClient.invalidateQueries({ queryKey: ["items"] });
    },
  });

  const assignmentsByName = useMemo(() => {
    const byName = new Map<string, WorkingAssignment[]>();
    for (const assignment of workingAssignments) {
      const existing = byName.get(assignment.name);
      if (existing) existing.push(assignment);
      else byName.set(assignment.name, [assignment]);
    }
    return byName;
  }, [workingAssignments]);
  const workingPeople = useMemo(
    () => new Set(assignmentsByName.keys()),
    [assignmentsByName],
  );
  const countWork = (name: string) => assignmentsByName.get(name)?.length ?? 0;

  // 名前のそばの表示：役割バッジ（personKindLabels、役割だけが
  // 根拠）と、経路の別表示（subtask 2122）。経路はバッジの形
  // （丸枠ピル）にせず、小さな素のテキストで添えることで、役割
  // と混同しない見た目にする。出るのはブラウザ経由と外部経由
  // だけ（直接・サブエージェント経由はバッジや文脈で足りる）。
  // 外部経由は item 139 subtask 2293（ぴーたんdot 等、自前の
  // コンピューターで動く外部AI）の追加分。
  const renderKindChips = (
    name: string,
    channels: readonly WorkChannel[],
  ) => (
    <>
      {personKindLabels(name).map((kind) => (
        <span
          key={kind}
          className="shrink-0 rounded-full border border-[var(--border)] px-1.5 py-px text-[10px] font-bold leading-tight text-[var(--dim)]"
        >
          {kind}
        </span>
      ))}
      {channels.includes("browser") && (
        <span
          key="channel-browser"
          className="shrink-0 text-[10px] font-semibold leading-tight text-[var(--dim)]"
        >
          ブラウザ経由
        </span>
      )}
      {channels.includes("external") && (
        <span
          key="channel-external"
          className="shrink-0 text-[10px] font-semibold leading-tight text-[var(--dim)]"
        >
          外部で作業中
        </span>
      )}
    </>
  );
  const isEditing = (target: ActivityEdit) =>
    editing?.name === target.name && editing.itemId === target.itemId &&
    editing.inCard === target.inCard;
  const rosterEditingName = editing && !editing.inCard ? editing.name : null;

  // 作業中への変化の一瞬の強調：前回観測時に待機中だった人が作業中
  // になった瞬間だけ、その名前を約0.7秒 flashNames に入れる。初回
  // マウント（prev 未記録）では光らせない。workingPeople は5秒
  // ティックのたびに新しい Set になるため、同一性ではなく中身の
  // 差分で判定し、消灯タイマーは ref で保持して再レンダーで途切れ
  // させない。
  const reducedMotion = usePrefersReducedMotion();
  const [flashNames, setFlashNames] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const prevWorkingRef = useRef<ReadonlySet<string> | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  useEffect(() => {
    const prev = prevWorkingRef.current;
    prevWorkingRef.current = workingPeople;
    if (prev == null || reducedMotion) return;
    const fresh = [...workingPeople].filter((n) => !prev.has(n));
    if (fresh.length === 0) return;
    setFlashNames((cur) => new Set([...cur, ...fresh]));
    if (flashTimerRef.current != null)
      window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(
      () => setFlashNames(new Set()),
      720,
    );
  }, [workingPeople, reducedMotion]);
  useEffect(
    () => () => {
      if (flashTimerRef.current != null)
        window.clearTimeout(flashTimerRef.current);
    },
    [],
  );

  // サブエージェント（固定ロスターの子・孫）とブラウザ担当（固定
  // ロスター10人）は原則としてそれぞれの専用グループでだけ表示
  // する。例外は作業中の割り当て：通常メンバーと同じ「作業中」
  // セクションに混ぜてカード表示する（本人指示、専用セクションは
  // 廃止）。待機中の子・孫・ブラウザ担当はグループ内のみ。状態は
  // 通常メンバーと同じ作業記録（workingAssignments）から引くの
  // で、実在の担当が付けば枠の表示もそのまま作業中／待機中になる。
  const regularPeople = people.filter(
    (n) =>
      !SUBAGENT_NAMES.has(n) && !BROWSER_NAME_SET.has(n) &&
      // 孫は待機中の通常メンバー枠に親なしでフラットに並べない
      // （guide44、2026-11-20 本人確定）。名簿の生成名と一致しな
      // い孫表記（枝番違いなど）も、サブエージェントのツリー側
      // （親の下）か動的メンバー側で扱う。
      !isSubagentGrandchildName(n),
  );
  // 動的メンバー（guide43、2026-11-20）：固定名簿（通常メンバー・
  // 子孫ロスター・ブラウザ担当）のどれにも名前が無いのに、開始
  // 済み・未完了のサブタスクを持つ担当者。孫世代の表記
  // （こはな1号）が当時の名簿の生成名（こはなちゃん1号）と一致
  // せず、名簿経由でしか拾わない作業中表示から透明化していた。
  // 作業中リストは作業記録（workingAssignments）から動的に構成
  // し、名簿に無い名前でも作業中として必ず出す。種別は子エージ
  // ェントと同じ扱い（personKindLabels の孫パターン判定）。
  // guide44 で名簿の生成名は こはな1号 に揃えたが、名簿外の枝番
  // や想定外の名前の受け皿としてこの動的構成はそのまま残す。
  const dynamicNames = useMemo(() => {
    const known = new Set<string>([
      ...people,
      ...SUBAGENT_NAMES,
      ...BROWSER_NAMES,
    ]);
    const names: string[] = [];
    for (const assignment of workingAssignments) {
      if (!known.has(assignment.name) && !names.includes(assignment.name))
        names.push(assignment.name);
    }
    return names;
  }, [people, workingAssignments]);
  const stateOf = (name: string): PersonState =>
    workingPeople.has(name) ? "working" : "idle";

  // 待機中グループ（通常メンバー）：開始済み・未完了のサブタスクを
  // 持たない人は、活動文の文面によらず待機中に入る。待機中は人単位
  // の名簿なので1人1行（people 側で重複排除済み）。作業中側は人
  // 単位ではなく割り当て単位で下の workingEntries が担う。
  const idleNames = regularPeople.filter((n) => stateOf(n) === "idle");
  // 待機中の人を編集中は、折りたたんでいてもフォームが見えるよう開く。
  // subtask 1775（2026-11-29）でサブエージェント・ブラウザ担当の
  // グループ行も待機中リストの中へ移したため、名簿の編集対象が
  // どのグループの人でも待機中リスト自体を開く（グループ側の開閉
  // は subVisible／browserVisible が従来どおり担う）。
  const idleVisible = idleOpen || rosterEditingName != null;

  // 名簿外の孫の寄せ先（guide44）：固定名簿の生成名に無い孫表記
  // （枝番違いの こはな5号など）でも、命名規則から親が判定でき
  // れば、その親のツリーに付随させて待機中側へ出す。集める元は
  // 人物一覧（担当実績のある名前）と作業中の割り当てで、待機中
  // リストに親なしでフラットに並ぶことはない。
  const extraGrandsByChild = useMemo(() => {
    const byChild = new Map<string, string[]>();
    const consider = (name: string) => {
      if (SUBAGENT_NAMES.has(name)) return;
      const parent = subagentParentOf(name);
      if (!parent) return;
      const list = byChild.get(parent) ?? [];
      if (!list.includes(name)) list.push(name);
      byChild.set(parent, list);
    };
    for (const name of people) consider(name);
    for (const assignment of workingAssignments) consider(assignment.name);
    return byChild;
  }, [people, workingAssignments]);
  // 実効名簿：固定名簿＋名簿外で親に寄せた孫。人数表示と集計は
  // こちらを正とする。
  const subagentAllNames = useMemo(() => {
    const names = new Set<string>(SUBAGENT_NAMES);
    for (const list of extraGrandsByChild.values())
      for (const name of list) names.add(name);
    return names;
  }, [extraGrandsByChild]);

  // サブエージェントのツリー集計：子ごとに自身の状態と孫の状態・
  // 割り当て件数を引き、グループ見出し用の作業中件数を数える。
  // 件数は割り当て単位（タスク×担当者）：孫の分も含め、担当して
  // いるタスクの数だけ数える。
  const subTree = SUBAGENT_CHILDREN.map((child) => {
    const grands = [
      ...subagentGrandchildren(child),
      ...(extraGrandsByChild.get(child) ?? []),
    ];
    return {
      child,
      grands,
      grandWorkingCount: grands.reduce((acc, name) => acc + countWork(name), 0),
    };
  });
  // 作業中リストの配置は下の workingEntries で一意に決まる。ここ
  // の subWorking は見出し用の件数で、ツリー枠（実効名簿）と
  // 動的メンバーのうちツリー枠に入らなかった分だけを数え、二重
  // 計上しない。
  const subOrderNames = subTree.flatMap((t) => [t.child, ...t.grands]);
  const placedNames = new Set<string>([
    ...regularPeople,
    ...subOrderNames,
    ...BROWSER_NAMES,
  ]);
  const dynamicOnlyNames = dynamicNames.filter((n) => !placedNames.has(n));
  // どの枠にも入らなかった作業中の担当者（親が名簿に無い孫表記
  // など）。作業中リストから落とさないための受け皿で、動的メン
  // バーと同じ並びに置く（guide43 の「作業中は必ず出す」保証）。
  const unplacedNames = [
    ...new Set(workingAssignments.map((a) => a.name)),
  ].filter((n) => !placedNames.has(n) && !dynamicOnlyNames.includes(n));
  const subWorking =
    [...subagentAllNames].reduce((acc, name) => acc + countWork(name), 0) +
    dynamicOnlyNames.reduce((acc, name) => acc + countWork(name), 0) +
    unplacedNames.reduce((acc, name) => acc + countWork(name), 0);
  const subIdle = [...subagentAllNames].filter((name) => !workingPeople.has(name)).length;
  const browserWorking = BROWSER_NAMES.reduce((acc, name) => acc + countWork(name), 0);
  const browserIdle = BROWSER_NAMES.filter((name) => !workingPeople.has(name)).length;
  // 待機中の総人数（subtask 1775、2026-11-29 本人依頼）：通常メン
  // バーの待機中＋サブエージェント＋ブラウザ担当の待機中。待機中
  // 見出しの人数はこの合計で出し、内訳は待機中リスト内のグループ
  // 行（サブエージェント／ブラウザ担当）の人数で分かる形にする。
  // 作業中件数の数え方（割り当て単位・キューの作業中タスク数と
  // の一致）は変えない。
  const totalIdle = idleNames.length + subIdle + browserIdle;
  // 作業中セクションの表示対象と件数：割り当て単位（タスク×担当者）
  // で、通常メンバー→サブエージェント（子→孫）→ブラウザ担当の順。
  // 各グループ内はロスター／名簿の順序を主キーにし、同じ人の複数
  // タスクは案件の並び順で続ける。件数はこの一覧の長さそのもので、
  // キューの作業中タスク数と一致する。
  const assignmentsInOrder = (
    names: readonly string[],
  ): WorkingAssignment[] => {
    const order = new Map(names.map((n, i) => [n, i] as const));
    return workingAssignments
      .filter((a) => order.has(a.name))
      .sort((a, b) => (order.get(a.name) ?? 0) - (order.get(b.name) ?? 0));
  };
  const workingEntries: WorkingAssignment[] = [
    ...assignmentsInOrder(regularPeople),
    // サブエージェント枠はツリーと同じ並び（子→その子の孫）。
    // 作業中リストでは入れ子にせず、通常の1人としてフラットに
    // カードを並べる（guide44、2026-11-20 本人確定）。
    ...assignmentsInOrder(subOrderNames),
    // 動的メンバー（名簿に無い作業中の担当者）は子エージェントの
    // 直後に置く（guide43）。ツリー枠に入った孫は上の枠で出るの
    // で、ここは残り（dynamicOnlyNames＋どの枠にも入らなかった
    // 名前）だけにする。これで作業中リストの件数は作業記録の
    // 割り当て総数と常に一致する。
    ...assignmentsInOrder(dynamicOnlyNames),
    ...assignmentsInOrder(unplacedNames),
    ...assignmentsInOrder(BROWSER_NAMES),
  ];
  const subVisible = subOpen || (rosterEditingName != null && subagentAllNames.has(rosterEditingName));
  const browserVisible = browserOpen || (rosterEditingName != null && BROWSER_NAME_SET.has(rosterEditingName));
  const childExpanded = (child: string, grands: readonly string[]) =>
    openChildren.has(child) || (rosterEditingName != null && grands.includes(rosterEditingName));
  const toggleChild = (child: string) =>
    setOpenChildren((prev) => {
      const next = new Set(prev);
      if (next.has(child)) next.delete(child);
      else next.add(child);
      return next;
    });

  // 編集フォームは割り当て単位（itemId が案件IDならその割り当ての
  // 保存分だけ、null なら汎用行だけ）を読み書きする。保存時は
  // item_id を必ず送り、「自動表示に戻す」も同じ割り当ての保存分
  // だけを消す（2026-11-19、レビュー指摘2）。
  const renderEditForm = (
    { name, itemId }: ActivityEdit,
    isStored: boolean,
    title?: string,
  ) => (
    <form
      className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        const t = text.trim();
        save.mutate({ name, activity: t || null, item_id: itemId });
      }}
    >
      <input
        {...FIELDS.setActivity.activity}
        aria-label={title ? `${name}の「${title}」の活動` : `${name}の現在の活動`}
        className="vis-input min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="例：ブラウザで執筆中"
        autoFocus
      />
      <button
        type="submit"
        disabled={save.isPending}
        className="shrink-0 rounded-md px-2 py-1 text-xs font-bold disabled:opacity-50 vis-btn-primary"
      >
        保存
      </button>
      {isStored && (
        <button
          type="button"
          disabled={save.isPending}
          onClick={() =>
            save.mutate({ name, activity: null, item_id: itemId })
          }
          className="shrink-0 rounded-md px-2 py-1 text-xs text-[var(--dim)] underline"
        >
          自動表示に戻す
        </button>
      )}
      <button
        type="button"
        onClick={() => setEditing(null)}
        className="shrink-0 rounded-md px-2 py-1 text-xs text-[var(--dim)]"
      >
        取消
      </button>
    </form>
  );

  // 更新ラベルと「編集」ボタン。保存済みかどうかと更新時刻は、
  // 呼び出し側が解決した「その行・その割り当て自身の保存分」
  // （storedEntry）だけで決める。編集の初期値（initialText）も
  // 呼び出し側がその割り当て自身の文面を渡す。
  const renderMeta = (
    target: ActivityEdit,
    initialText: string,
    storedEntry: { updated_at: string } | undefined,
    title?: string,
  ) => {
    const isStored = storedEntry != null;
    const storedAt = storedEntry
      ? new Date(storedEntry.updated_at).getTime()
      : Number.NaN;
    return (
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {isStored && !Number.isNaN(storedAt) && (
          <span className="text-xs text-[var(--dim)]">
            （{updatedLabel(storedAt, now)}）
          </span>
        )}
        {!isStored && <span className="text-xs text-[var(--dim)]">（自動）</span>}
        <button
          type="button"
          aria-label={title ? `${target.name}の「${title}」の活動を編集` : `${target.name}の活動を編集`}
          onClick={() => {
            setEditing(target);
            setText(initialText);
          }}
          className="shrink-0 rounded-md px-1.5 py-0.5 text-xs text-[var(--dim)]"
        >
          編集
        </button>
      </span>
    );
  };

  // 作業中の1割り当て分を2列タイルで出す（見た目ラウンド第2段・
  // 段4。段7-A-3 で緑面の中のタイルへ組み替えた）。タイルは緑面
  // （.vis-live-surface）の内側のセルで、面そのものはセクション
  // 側が1枚で持つ。並びと数値仕様は仕様 §10.5（L-1）を土台に、
  // subtask 1838 で比較モックのタイル維持版の値へ寄せた：肖像
  // 48px、名前11px、作業名（活動文）15pxを2行まで、進捗数字
  // 28px／800、進捗バー6px、タイルの余白は横14px・縦18px。
  // 割り当て単位なので、同じ人が複数タスクを進行中
  // ならタスクごとにタイルが並び、活動文も割り当て（案件）ごとに
  // 用意された文面を出す。編集も割り当て単位：初期値・保存・削除
  // はすべてこの割り当て自身の保存分（storedByAssignment）だけを
  // 対象にし、同じ人の他案件の保存文は一切混ざらない
  // （2026-11-19、指摘2）。作業ログ（「（自動）」・保存時刻の生
  // 表示）は初期表示に出さず、更新時刻だけを「○分前に更新」の形
  // で状態行に残す。
  // 進捗％は割り当ての中で最後に着手したサブタスクの subtaskProgress、
  // 「確認が必要」は subtaskNeedsCheck を全 liveSubs に当てた判定
  // （どちらもキューの折りたたみ行と同じ物差し、表示専用）。
  // 確認が必要な割り当てはパルスを止めて区別する（§10.5）。
  const renderCard = (entry: WorkingAssignment) => {
    const name = entry.name;
    const key = `${name}#${entry.itemId}`;
    const target = { name, itemId: entry.itemId, inCard: true };
    const assignmentStored = storedByAssignment.get(key);
    const isStored = assignmentStored != null;
    const shown = entry.activity;
    const editing = isEditing(target);
    // 「今のサブタスク」は最も遅く開始した live サブタスク（キュー行
    // の sWorkingSubtask と同じ物差し。手動順の先頭ではない）。
    // 進捗は共通の subtaskProgress で読む（subtask 2328：記録が
    // 無い場合はそのサブタスク自身の着手・実働から目安を出す。
    // 旧 subtask 2114 項目7の「不明なら 0% と表示しない」は、
    // 本人の指示でこの目安表示へ置き換えた）。
    const leadSub = latestStartedLiveSub(entry.liveSubs);
    const progress = leadSub == null ? null : subtaskProgress(leadSub, now);
    // 更新時刻ラベル（subtask 2114）：表示文の出どころに合わせる。
    // 解決は resolveTileUpdateAt に共通化（sub 2177 のレビュー修正）。
    // 保存済み活動文そのものを出している時だけその updated_at、
    // live サブタスク名を出している時は lead の updated_at、
    // プレゼンスのラベルを出している時は最終ハートビート時刻。
    // 古い活動文の時刻（例：「昨日22:05更新」）が今の作業の更新
    // 時刻として出るのを防ぐ。
    const labelAtStr = resolveTileUpdateAt(
      shown,
      assignmentStored,
      leadSub,
      entry.presenceHeartbeatAt,
      entry.activityStale,
    );
    const labelAtMs =
      labelAtStr != null ? new Date(labelAtStr).getTime() : Number.NaN;
    const updateLabel = !Number.isNaN(labelAtMs)
      ? updatedLabel(labelAtMs, now)
      : null;
    const needsCheck = entry.liveSubs.some((s) =>
      subtaskNeedsCheck({ ...s, done: false }, now),
    );
    // 稼働未確認（第2ゲーム最終仕様の項目4）：プレゼンスの最終
    // ハートビートからの経過分。stale の割り当てだけが持ち、
    // 状態行に「稼働未確認（最終確認 ○分前）」を出す材料。
    const staleMinutes =
      entry.presenceStale && entry.presenceHeartbeatAt != null
        ? Math.max(
            0,
            Math.floor(
              (now.getTime() - Date.parse(entry.presenceHeartbeatAt)) /
                60_000,
            ),
          )
        : null;
    // 編集鉛筆は、このタイルがタップで開かれている時だけ出す
    // （subtask 1825）。隠れている間は DOM に置かない：透明＋
    // pointer-events-none で残すと、タッチ端末では到達できない
    // コントロールとして残ってしまうため。
    const revealed = revealedCardKey === key;
    return (
      <li
        key={key}
        onClick={() => {
          if (!editing)
            setRevealedCardKey((cur) => (cur === key ? null : key));
        }}
        className={`vis-live-card relative rounded-[18px] flex flex-col px-[14px] py-[18px]${flashNames.has(name) ? " working-flash" : ""}`}
      >
        {/* 置き場はモックの作業中カードと同じ右上。subtask 1825 で
            常時表示をやめ、タイルをタップした時だけ出す形に変えた
            （隠れている間はレンダーしない）。 */}
        {!editing && revealed && (
          <button
            type="button"
            aria-label={`${name}の「${entry.title}」の活動を編集`}
            onClick={(e) => {
              e.stopPropagation();
              setEditing(target);
              setText(shown);
            }}
            className="absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-full bg-[rgba(0,0,0,0.18)] text-white"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="h-4 w-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
            </svg>
          </button>
        )}
        {/* subtask 1825：鉛筆が常時表示でなくなったため、右端の
            予約スペースは外し、名前は省略（…）ではなく2行まで
            折り返して全文を読めるようにした（残差3の名前省略
            対策）。名前の大きさは §10.5 の数値仕様で 11px のまま。 */}
        <div className="flex items-center gap-2">
          <PersonAvatar
            name={name}
            variant="working"
            size={48}
            pulse={!needsCheck}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="live-dot inline-block h-2 w-2 shrink-0 rounded-full"
                style={{ background: "var(--working-2)" }}
              />
              <span className="line-clamp-2 break-words text-[11px] font-semibold leading-tight text-[var(--text)]">{name}</span>
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              {renderKindChips(name, entry.channels)}
            </div>
          </div>
        </div>
        {/* 作業名は比較モックの値で 15px・2行まで（subtask
            1838。旧 §10.5 の 13.5px から更新）。 */}
        <div className="mt-2 text-[15px] font-bold leading-snug">
          {editing ? (
            renderEditForm(target, isStored, entry.title)
          ) : (
            <span className="line-clamp-2 text-[var(--text)]">{shown}{subPeopleNote([...entry.secondaryNames])}</span>
          )}
        </div>
        {/* 進捗ブロックはタイル下端に固定する（タブ集約・
            subtask 1978 の下詰めだけを移植：カードを flex column
            にし、進捗ブロックを mt-auto で下端へ寄せる。活動文の
            行数でバーの高さがタイルごとにずれていたのを、横並びの
            タイルで揃える）。 */}
        {!editing && (
          <div className="mt-auto pt-2">
            {/* 下段の左右配分（subtask 2201）：左の進捗ラベルは
                shrink-0＋nowrap で絶対に潰さない。右の状態文は
                shrink-0 をやめて min-w-0＋折り返しで吸収する。
                旧形は右が shrink-0 で全幅を取り、左の進捗表示
                が1文字幅まで押し潰されて縦書きのように崩れた
                （右の文が長いタイルだけ発生）。 */}
            <div className="flex items-end justify-between gap-2">
              {progress && (
                <span className="vis-num shrink-0 text-[28px] font-extrabold leading-none text-[var(--text)]">
                  {progress.estimated && (
                    <span className="mr-0.5 text-[11px]">約</span>
                  )}
                  {/* 数字はカウントアップ（段7-C-1、7C-2）。
                      aria 側（下の progressbar）は受信値のまま。 */}
                  <AnimatedNumber value={progress.pct} />
                  <span className="ml-0.5 text-[13px] font-bold">%</span>
                </span>
              )}
              {needsCheck ? (
                <span
                  className="min-w-0 break-words text-right text-[11px] font-bold"
                  style={{ color: "#fbbf24" }}
                >
                  ⚠ 確認が必要
                </span>
              ) : entry.presenceStale ? (
                // 稼働未確認（項目4）：ハートビートが TTL を超えた
                // 割り当ては、消さずにこの表示へ切り替える。待機中
                // には混ぜない（タイルは作業中側に残る）。
                <span
                  className="min-w-0 break-words text-right text-[11px] font-bold"
                  style={{ color: "#fbbf24" }}
                >
                  稼働未確認
                  {staleMinutes != null ? `（最終確認 ${staleMinutes}分前）` : ""}
                </span>
              ) : (
                <span
                  className="min-w-0 break-words text-right text-[11px] font-bold"
                  style={{ color: "#dff0c2" }}
                >
                  作業中{updateLabel ? `・${updateLabel}` : ""}
                  {entry.locating ? "・所在確認中" : ""}
                  {entry.activityStale ? "・活動文が古い" : ""}
                </span>
              )}
            </div>
            {progress && (
              <div
                className="vis-live-track mt-2 h-1.5 w-full overflow-hidden rounded-full"
                role="progressbar"
                aria-valuenow={progress.pct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`${name}の「${entry.title}」の進捗 ${progress.pct}%${progress.estimated ? "（目安）" : ""}`}
              >
                <div
                  className="vis-live-fill vis-fill-shine block h-full rounded-full"
                  style={{ width: `${progress.pct}%` }}
                />
              </div>
            )}
          </div>
        )}
      </li>
    );
  };

  // 名簿の1人分を2列タイルで出す（見た目ラウンド第2段・段4）。
  // 作業中の人と同じタイル形式で、肖像・名前・状態・活動文
  // （2行で省略）を並べる。孫は親タイルをタップで開いた時だけ、
  // 親タイルと一緒に内側のグリッドへ並ぶ（guide44 の開閉仕様は
  // そのまま）。編集は割り当て単位で、renderMeta の「編集」から
  // 行う（作業中タイルと違い、名簿側は「（自動）」の表示も残す）。
  const renderRosterRow = (name: string, tree?: (typeof subTree)[number]) => {
    const assignments = assignmentsByName.get(name) ?? [];
    const state = stateOf(name);
    const idle = state === "idle";
    const expanded = tree != null && childExpanded(name, tree.grands);
    const textClass = idle ? "text-[var(--dim)]" : "text-[var(--text)]";
    const renderActivity = (assignment?: WorkingAssignment) => {
      const target = { name, itemId: assignment?.itemId ?? null, inCard: false };
      const entry = assignment
        ? storedByAssignment.get(`${name}#${assignment.itemId}`)
        : stored.get(name);
      const shown = assignment?.activity ?? activityMap.get(name) ?? "待機中";
      // 名簿行の更新時刻もタイルと同じ出どころにする（subtask 2114、
      // 解決は resolveTileUpdateAt に共通化。sub 2177 のレビュー修正）：
      // 割り当てがある行はタイルと同じ解決を使い、保存分が無い新規
      // live 作業でも lead の updated_at を見る。割り当てが無い行
      // （待機中の汎用行）は従来どおり汎用保存分を見る。
      const leadSub =
        assignment != null
          ? latestStartedLiveSub(assignment.liveSubs)
          : null;
      const metaAt =
        assignment != null
          ? resolveTileUpdateAt(
              shown,
              entry,
              leadSub,
              assignment.presenceHeartbeatAt,
              assignment.activityStale,
            )
          : null;
      const metaEntry =
        assignment != null
          ? metaAt != null
            ? { updated_at: metaAt }
            : undefined
          : entry;
      return isEditing(target)
        ? renderEditForm(target, entry != null, assignment?.title)
        : <>
            <span className={`line-clamp-2 ${textClass}`}>
              {idle && entry && <span className="text-xs">メモ </span>}
              {shown}
              {assignment && subPeopleNote([...assignment.secondaryNames])}
            </span>
            {renderMeta(target, shown, metaEntry, assignment?.title)}
          </>;
    };
    // タイル本体（展開時も同じものを内側グリッドの1セルに置く）。
    const tile = (
      <div
        className={`rounded-[var(--radius-sm)] bg-[var(--surface)] p-3 shadow-[var(--sheet-shadow)] ${idle ? "opacity-70" : ""}`}
      >
        <div className="flex items-center gap-2">
          <PersonAvatar
            name={name}
            variant={idle ? "idle" : "lime"}
            size={40}
          />
          <div className="min-w-0 flex-1">
            {tree ? (
              // 子の行は名前ごとタップで孫を開閉する（guide44、
              // 2026-11-20 本人仕様「サブエージェントをタップした
              // ら付随する子（孫）が畳まれた状態から開かれる」）。
              // デフォルトは畳んだ状態。
              <button
                type="button"
                aria-expanded={expanded}
                aria-label={`${name}の孫を${expanded ? "隠す" : "表示"}`}
                onClick={() => toggleChild(name)}
                className="flex max-w-full items-center gap-1"
              >
                <span aria-hidden="true" className="shrink-0 text-[var(--dim)]">
                  {expanded ? (
                    <ChevronDownIcon size={14} />
                  ) : (
                    <ChevronRightIcon size={14} />
                  )}
                </span>
                <span className={`truncate font-bold ${textClass}`}>{name}</span>
              </button>
            ) : (
              <span className={`block truncate font-bold ${textClass}`}>{name}</span>
            )}
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span
                aria-hidden="true"
                className={`inline-block h-2 w-2 shrink-0 rounded-full ${idle ? "" : "live-dot"}`}
                style={{ background: personStateColor(state) }}
              />
              {renderKindChips(name, assignments.flatMap((assignment) => assignment.channels))}
              <span className="text-xs font-bold" style={{ color: personStateColor(state) }}>
                {personStateLabel(state)}
              </span>
            </div>
          </div>
        </div>
        <div className="mt-2 text-[13px] leading-snug">
          {assignments.length <= 1
            ? renderActivity(assignments[0])
            : (
              <ul className="space-y-1.5">
                {assignments.map((assignment) => (
                  <li key={assignment.itemId}>
                    <span className="line-clamp-1 block text-xs text-[var(--dim)]">{assignment.title}</span>
                    {renderActivity(assignment)}
                  </li>
                ))}
              </ul>
            )}
        </div>
        {tree && (
          <p className="mt-1.5 text-xs text-[var(--dim)]">
            孫{tree.grands.length}人
            {tree.grandWorkingCount > 0 && (
              <span className="ml-1 font-bold" style={{ color: "var(--working)" }}>
                孫に作業中{tree.grandWorkingCount}件
              </span>
            )}
          </p>
        )}
      </div>
    );
    return (
      <li key={name} className={tree != null && expanded ? "col-span-full" : undefined}>
        {tree != null && expanded ? (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            <li key={name}>{tile}</li>
            {tree.grands.map((grand) => renderRosterRow(grand))}
          </ul>
        ) : (
          tile
        )}
      </li>
    );
  };

  // 待機中リスト内のグループ行（subtask 1775、2026-11-29 本人
  // 依頼）：サブエージェントとブラウザ担当を、待機中の中でそれ
  // ぞれ1つのグループ行に畳む。行にはグループ名・作業中の担当
  // 割り当て件数・待機中人数を出し、タップでメンバーを展開する。
  // 見た目は段4のタイルと同じ地（surface＋シート影）の帯にして、
  // タイルのグリッドの中で「行」として読めるようにする。
  const renderGroupRow = (opts: {
    label: string;
    visible: boolean;
    onToggle: () => void;
    working: number;
    idle: number;
  }) => (
    <button
      type="button"
      aria-expanded={opts.visible}
      aria-label={opts.visible ? `${opts.label}を隠す` : `${opts.label}を表示`}
      onClick={opts.onToggle}
      className="mt-2 flex w-full flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-[14px] bg-[var(--surface)] px-3 py-2.5 text-left shadow-[var(--sheet-shadow)]"
    >
      <span aria-hidden="true" className="shrink-0 text-[var(--dim)]">
        {opts.visible ? (
          <ChevronDownIcon size={14} />
        ) : (
          <ChevronRightIcon size={14} />
        )}
      </span>
      <span className="text-sm font-bold text-[var(--text)]">{opts.label}</span>
      <span
        className="text-xs font-bold"
        style={{ color: opts.working > 0 ? "var(--working)" : "var(--dim)" }}
      >
        {opts.working > 0 && (
          <span
            aria-hidden="true"
            className="live-dot mr-1 inline-block h-1.5 w-1.5 rounded-full align-middle"
            style={{ background: "var(--working)" }}
          />
        )}
        作業中の担当割り当て {opts.working}件
      </span>
      <span className="text-xs font-medium text-[var(--dim)]">
        待機中 {opts.idle}人
      </span>
    </button>
  );

  // グループ見出しの件数：この見出しは作業中セクション（割り当て
  // 単位の件数）専用なので、単位は「件」で出す（2026-11-19、
  // レビュー指摘3。実人数を数える箇所の「人」と混同しない）。
  const groupHeading = (label: string, count: number, color: string) => (
    <h3 className="flex items-baseline gap-1.5 text-sm font-extrabold tracking-tight text-[var(--text)]">
      <span
        aria-hidden="true"
        className="inline-block h-2 w-2 shrink-0 self-center rounded-full"
        style={{ background: color }}
      />
      {label}
      <span className="text-xs font-medium text-[var(--dim)]">{count}件</span>
    </h3>
  );

  return (
    <section aria-label="いま動いている人" className="mb-6">
      {/* Z-21（見た目ラウンド）：見出しには作業中の担当割り当て
          件数だけを出し、総人数・名簿人数のベタ書きは出さない
          （集計ロジック自体は不変で、内訳は各グループ見出し側に
          残す）。【段3fix1、中5】この欄の単位は案件数ではなく
          「タスク×担当者」の割り当て数であることを見出し自体に
          明記し、要約帯の「作業中の案件」と取り違えない。
          【subtask 1824 で一本化】件数の置き場は直下のグループ
          見出し（「作業中の担当割り当て N件」）だけにし、h2 横の
          注記は同じ文言の二重表示になるため外した。単位の明記は
          グループ見出しの文言がそのまま担う。作業中ゼロの時は
          グループ見出し自体が出ず、「いま作業中の人はいません」
          の1行が状態を伝える。
          【見出し整理・subtask 2005／2007、2026-11-30 本人訂正】
          「いま動いている人」の見出し自体を付けない。本人の決定
          で、セクションの区切りは見出し文字なし（余白と面）で
          分かる形にする。グループ見出し（作業中の担当割り当て
          N件 等）の件数表示は情報として残す。 */}

      {workingEntries.length > 0 ? (
        <div className="mt-3">
          {groupHeading("作業中の担当割り当て", workingEntries.length, "var(--working)")}
          {/* 段7-A-3（仕様 §10.5）：作業中だけを1枚の緑面
              （.vis-live-surface）に畳み、その内側に段4の2列タイル
              （ワイドで列を増やすグリッド）を維持する。待機中の
              名簿・ツリー・役割表示は面の外（下の待機中ブロック）。
              副担当（監督）だけの人は作業中の割り当てに数えず、
              従来どおり名簿側に出る（集計ロジックは不変）。 */}
          {/* 角丸は比較モックの 28px（subtask 1838。面の格の
              トークンからは外れるが、ライブ面だけモック値に
              寄せた）。面の余白はタイルが独立した面を持つ現行形
              の前提として維持する。 */}
          <div className="vis-live-surface mt-2 rounded-[28px] p-2.5 sm:p-3">
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {workingEntries.map((entry) => renderCard(entry))}
            </ul>
          </div>
        </div>
      ) : (
        /* 作業中ゼロなら緑面は出さず1行表示にする（§10.5）。 */
        <p className="mt-2 text-sm text-[var(--dim)]">
          いま作業中の人はいません
        </p>
      )}

      {/* 待機中（subtask 1775、2026-11-29 本人依頼で再構成）：通常
          メンバーは従来どおり個別の行で出し、サブエージェントと
          ブラウザ担当はこのリストの中にグループ行として畳んで
          入れる（以前は待機中の下に独立したブロックが2つ並んで
          いた）。見出しの人数は待機中の総人数で、内訳はグループ
          行の人数で分かる。作業中セクション（上のフラットな
          カード並び）は一切変えていない。 */}
      {(totalIdle > 0 || rosterEditingName != null) && (
        <div className="mt-4">
          <button
            type="button"
            aria-expanded={idleVisible}
            aria-label={idleVisible ? "待機中の人を隠す" : "待機中の人を表示"}
            onClick={() => setIdleOpen((v) => !v)}
            className="flex items-baseline gap-1.5 rounded-md px-1 py-0.5 text-sm font-bold text-[var(--dim)]"
          >
            <span aria-hidden="true" className="inline-flex shrink-0">
              {idleVisible ? (
                <ChevronDownIcon size={14} />
              ) : (
                <ChevronRightIcon size={14} />
              )}
            </span>
            待機中
            <span className="text-xs font-medium">{totalIdle}人</span>
          </button>
          {idleVisible && (
            <div>
              {idleNames.length > 0 && (
                <ul className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {idleNames.map((name) => renderRosterRow(name))}
                </ul>
              )}
              {/* ブラウザ担当のグループ行：固定ロスター10人を畳み、
                  展開するとメンバーが並ぶ。行はサブエージェント
                  （子・孫）と共通の統一形式（renderRosterRow）で、
                  状態も文面も作業記録から引く。グループ行だけで
                  作業中・待機中の人数が分かる点は旧ブロックと同じ。 */}
              {renderGroupRow({
                label: "ブラウザ担当",
                visible: browserVisible,
                onToggle: () => setBrowserOpen((v) => !v),
                working: browserWorking,
                idle: browserIdle,
              })}
              {browserVisible && (
                <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {BROWSER_NAMES.map((name) => renderRosterRow(name))}
                </ul>
              )}
              {/* サブエージェントのグループ行：名簿（子12人＋孫48人、
                  guide44 で親子構造に登録し、名簿外の孫も命名規則
                  で親に寄せる）をツリー状に畳む。グループ内では
                  子の行をタップすると付随する孫が展開する既存の
                  入れ子表示をそのまま使う。作業中の子・孫は上の
                  作業中セクションにもフラットに出るが、ここの名簿
                  表示と人数はそのまま残す。 */}
              {renderGroupRow({
                label: "サブエージェント",
                visible: subVisible,
                onToggle: () => setSubOpen((v) => !v),
                working: subWorking,
                idle: subIdle,
              })}
              {subVisible && (
                <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {subTree.map((tree) => renderRosterRow(tree.child, tree))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// サブタスクの表示順と▲▼並べ替えの本体は ./subtaskOrder にある
// （純粋関数で、bun test で検証）。仕様は 2026-11-21、item 174
// やり直し：未完了は作業中・予定の区別なく手動順（sort_order）
// 1本で並べ、完了済みは後ろに完了が新しい順で自動整列する。
// 旧仕様の「作業中／予定／終了」グループ分けは廃止した。

/* ---- モーション基盤（2026-11-18、UI抜本改修 第1段階） ----
   ポーリングで届く「状態表示」にだけモーションを付ける。鉄則は
   「同じデータが繰り返し届いても画面は静止していること」で、動く
   のは値が実際に変わった瞬間だけ。
   - 進捗バー：新しい値が届いた時だけ、現在の表示値から 220ms で
     減速（ease-out）しながら遷移する。アニメーション中に次の値が
     届いたら、その時点の見た目の値から新しい値へ収束させる。
     進捗が下がる場合もそのままアニメーションする。
   - 進捗の数字：段7-C-1（仕様 §10.15 の 7C-2）で、ライブ面の
     進捗数字とサブタスクの％表示はカウントアップに変更した
     （AnimatedNumber：受信済みの値までを 450ms で補間し、
     実績を超えて進んだようには見せない。初回マウントと
     prefers-reduced-motion では即値）。aria の実値
     （aria-valuenow 等）は従来どおり受信値をそのまま使う。
   - 作業中への変化：false→true の瞬間だけ .working-flash で背景を
     一瞬（0.7秒）強調する。初回マウントでは光らせない（「変わった
     瞬間」だけが対象で、開いた時点で作業中だった行は対象外）。
   - prefers-reduced-motion：移動・伸縮を無効化し、数値とラベルの
     即時更新だけにする。 */

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(
    () =>
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/* ワイド詳細列の判定（2026-11-21、抜本改修 stage 1）：キュー列と
   詳細列の両方でタイトルや操作が読める幅があるときだけ二列にする。
   端末名ではなく幅そのもので決める：主列に最低 340px、詳細列に
   最低 360px、間の余白と画面端の余白を足すと 1024px が要るため、
   しきい値は (min-width: 1024px)（Tailwind の lg と一致させる）。
   幅が途中で変わっても選択（expandedId）・絞り込み・編集中の下書きは
   すべてこのフックの外（NowNext / App の state）にあり、一覧の
   データと行コンポーネントは単一のままなので、そのまま引き継がれる。
   このフックは「詳細を行内に出すか右列に出すか」の描き分けだけに使う。 */
const WIDE_DETAIL_QUERY = "(min-width: 1024px)";
function useWideDetailPane(): boolean {
  const [wide, setWide] = useState<boolean>(
    () =>
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia(WIDE_DETAIL_QUERY).matches,
  );
  useEffect(() => {
    const mq = window.matchMedia(WIDE_DETAIL_QUERY);
    const onChange = () => setWide(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return wide;
}

/** 進捗バーの塗り。pct が変わった時だけ現在値からイージングで
    遷移し、同じ値では一切動かない。初回マウントは即値（アニメー
    ションなし）。shine=true の時はフィルの上に光の流れ
    （.vis-fill-shine、段7-C-1 の 7C-2）を重ねる。 */
function AnimatedBarFill({
  pct,
  background,
  className = "block h-full rounded-full",
  shine = false,
}: {
  pct: number;
  background: string;
  className?: string;
  shine?: boolean;
}) {
  const reduced = usePrefersReducedMotion();
  const [display, setDisplay] = useState(pct);
  const displayRef = useRef(pct);
  useEffect(() => {
    if (reduced) {
      displayRef.current = pct;
      setDisplay(pct);
      return;
    }
    const from = displayRef.current;
    if (from === pct) return;
    const start = performance.now();
    const duration = 220;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / duration);
      // easeOutCubic：速く出て減速して収束する。
      const eased = 1 - Math.pow(1 - k, 3);
      const v = from + (pct - from) * eased;
      displayRef.current = v;
      setDisplay(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    // 次の値が届いたらこのアニメーションは破棄され、displayRef の
    // 現在値（＝その時点の見た目）から新しいアニメーションが始まる。
    return () => cancelAnimationFrame(raf);
  }, [pct, reduced]);
  return (
    <span
      className={shine ? `${className} vis-fill-shine` : className}
      style={{ width: `${display}%`, background }}
    />
  );
}

/** 進捗数字のカウントアップ（段7-C-1、仕様 §10.15 の 7C-2）。
    AnimatedBarFill と同じ作法で、値が変わった時だけ現在の表示値
    から受信値まで 450ms（easeOutCubic）で補間する。補間は受信
    済みの値の範囲内でしか動かないため、実績を超えて進んだよう
    には見えない。初回マウントは即値、prefers-reduced-motion
    では即時更新。表示は整数に丸める。 */
function AnimatedNumber({ value }: { value: number }) {
  const reduced = usePrefersReducedMotion();
  const [display, setDisplay] = useState(value);
  const displayRef = useRef(value);
  useEffect(() => {
    if (reduced) {
      displayRef.current = value;
      setDisplay(value);
      return;
    }
    const from = displayRef.current;
    if (from === value) return;
    const start = performance.now();
    const duration = 450;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - k, 3);
      const v = from + (value - from) * eased;
      displayRef.current = v;
      setDisplay(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, reduced]);
  return <>{Math.round(display)}</>;
}

/** 作業中への遷移（false→true）の瞬間だけ約0.7秒 true を返す。
    初回マウント（prev が未記録）では光らせない。 */
function useWorkingFlash(working: boolean): boolean {
  const reduced = usePrefersReducedMotion();
  const [flash, setFlash] = useState(false);
  const prevRef = useRef<boolean | null>(null);
  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = working;
    if (!working) {
      setFlash(false);
      return;
    }
    if (prev === false && !reduced) {
      setFlash(true);
      const t = window.setTimeout(() => setFlash(false), 720);
      return () => window.clearTimeout(t);
    }
  }, [working, reduced]);
  return flash;
}

/* ---- モーション基盤（2026-11-18、UI抜本改修 第2段階：対応待ちタブ） ----
   対象は対応待ちタブの操作だけ（キューの並べ替えには触らない）。
   - 開閉：詳細領域を CollapsibleRegion（grid-template-rows の
     0fr↔1fr＋透明度）で伸縮させる。要約ゾーンと開閉ボタンは領域の
     外に固定するので、開閉しても行の位置は跳ねない。
   - 補助UI：済み確認・やり直しフォームはカード内のインライン
     パネルで開く（INBOX ステージ3、本人決定C）。開閉は 0.2 秒
     （CollapsibleRegion speed="fast"）、Esc／キャンセルで閉じる。
     済みには任意のコメント欄、やり直しには必須のコメント欄が
     同じ位置に開く。確定してから行を詰める。
   - 行の増減：消える行はフェードアウトさせてから取り除き、残りの
     行は useFlipList が旧位置から滑らかに詰める／広がる。増える行は
     下から薄く入る。
   - prefers-reduced-motion：移動・伸縮はすべて無効化し、即時表示
     だけにする（CSS 側の transition/animation 無効化と、JS 側の
     usePrefersReducedMotion 判定の両方で止める）。 */

/** 開閉する詳細領域。高さ（grid-template-rows）と透明度をスプリング
    寄りのイージングで同時に遷移させる。閉じている間は、遷移が終わ
    った後に中身をアンマウントする（INBOX ステージ3、2026-11-27）：
    従来は閉時も中身をマウントしたまま visibility で隠していたため、
    監査が閉じた初期状態のボタン（「サブタスクを表示」等）を「不可
    視」と判定していた。閉じた領域に中身が無ければ監査上も操作対象
    にならない。開くときは即マウントし、アニメーションは維持する。
    speed="fast" は応答フォーム用で 0.2 秒（160〜220ms の決定に
    合わせる）。reduced-motion では即時アンマウントする。 */
function CollapsibleRegion({
  open,
  speed = "normal",
  children,
}: {
  open: boolean;
  speed?: "normal" | "fast";
  children: ReactNode;
}) {
  const reduced = usePrefersReducedMotion();
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    if (reduced) {
      setMounted(false);
      return;
    }
    const t = window.setTimeout(
      () => setMounted(false),
      speed === "fast" ? 220 : 400,
    );
    return () => window.clearTimeout(t);
  }, [open, mounted, reduced, speed]);
  if (!mounted) return null;
  return (
    <div
      className="collapsible-region"
      data-open={open}
      data-speed={speed}
    >
      <div className="collapsible-inner">{children}</div>
    </div>
  );
}

/** 行の増減時に残りの行を滑らかに詰める／広がらせる FLIP。
    リスト要素（ul）への ref を返し、子要素の data-flip-key ごとに
    前回コミット時の offsetTop と offsetLeft を覚えておく。idsKey（行
    ID の並び）が変わったコミットでだけ、前回位置との差分を WAAPI の
    transform で相殺してから 0 へ戻す。レイアウト確定前
    （useLayoutEffect）に仕掛けるので、行が一瞬でも最終位置に点滅する
    ことはない。横方向も見るのはレビュー第1回（subtask 451）指摘4の
    修正：2カラムグリッドでカードが消えると、残りのカードが左列へ横に
    飛ぶ分にもアニメーションがかかる。ウィンドウのリサイズでも座標を
    記録し直すのはレビュー第2回（subtask 451）低1の修正：リサイズで
    カラム構成が変わっても idsKey が同じ間は再記録されず、次にカード
    が消えた時にリサイズ前の座標へ一瞬跳んでいた。 */
function useFlipList(
  idsKey: string,
  skipKeysRef?: { current: Set<string> },
) {
  const ref = useRef<HTMLUListElement | null>(null);
  const prevPositions = useRef<Map<string, { top: number; left: number }> | null>(null);
  const reduced = usePrefersReducedMotion();
  const measurePositions = () => {
    const el = ref.current;
    if (!el) return null;
    const positions = new Map<string, { top: number; left: number }>();
    for (const child of Array.from(el.children)) {
      const key = (child as HTMLElement).dataset.flipKey;
      if (key)
        positions.set(key, {
          top: (child as HTMLElement).offsetTop,
          left: (child as HTMLElement).offsetLeft,
        });
    }
    return positions;
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const positions = measurePositions();
    if (!positions) return;
    const prev = prevPositions.current;
    prevPositions.current = positions;
    if (!prev || reduced) return;
    for (const child of Array.from(el.children)) {
      const node = child as HTMLElement;
      const key = node.dataset.flipKey;
      if (!key) continue;
      // 除外指定された行は位置の記録だけ更新し、アニメーションは
      // 付けない（キューのドラッグ確定時：プレビュー位置がその
      // まま確定位置になるため、FLIP を重ねると二重に動く）。
      if (skipKeysRef?.current.has(key)) continue;
      const before = prev.get(key);
      const after = positions.get(key);
      if (before == null || after == null) continue;
      const dx = before.left - after.left;
      const dy = before.top - after.top;
      if (dx === 0 && dy === 0) continue;
      node.animate(
        [
          { transform: `translate(${dx}px, ${dy}px)` },
          { transform: "translate(0px, 0px)" },
        ],
        { duration: 320, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
    }
  }, [idsKey, reduced]);
  // リサイズ時はアニメーションせず、現在の座標を「前回位置」として
  // 記録し直すだけにする（レビュー第2回 低1）。これで次に idsKey が
  // 変わるコミットは、リサイズ後の座標を起点に差分を計算する。
  useEffect(() => {
    const onResize = () => {
      const positions = measurePositions();
      if (positions) prevPositions.current = positions;
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return ref;
}

/** 初回読み込み時だけ出すスケルトン。実際の行（カード）に近い
    高さのプレースホルダで領域を確保する。再取得・ポーリング更新
    では出さない（呼び出し側が isPending のときだけ描く）。読み込み
    が速い場合に一瞬だけチラつくのを避けるため、200ms 以上続いた
    ときだけ表示する。 */
function BoardSkeleton() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setVisible(true), 200);
    return () => window.clearTimeout(t);
  }, []);
  if (!visible) return null;
  const rows: Array<{ title: number; progress: boolean }> = [
    { title: 62, progress: true },
    { title: 78, progress: false },
    { title: 55, progress: true },
    { title: 84, progress: false },
    { title: 68, progress: true },
  ];
  return (
    <div role="status" aria-label="読み込み中" className="space-y-2">
      <span className="sr-only">読み込み中…</span>
      {rows.map((r, i) => (
        <div
          key={i}
          aria-hidden="true"
          className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5"
        >
          <div
            className="h-4 rounded"
            style={{ width: `${r.title}%`, background: "var(--border)" }}
          />
          <div
            className="mt-2.5 h-3 w-2/5 rounded"
            style={{ background: "var(--bg)" }}
          />
          {r.progress && (
            <div
              className="mt-2.5 h-1.5 w-full rounded-full"
              style={{ background: "var(--bg)" }}
            />
          )}
        </div>
      ))}
    </div>
  );
}

/* ---- モーション基盤（2026-11-19、UI抜本改修 第3段階：キュー閲覧） ----
   対象は「いま」タブのキュー閲覧だけ（並べ替え＝第4段階には触ら
   ない。行の同一性は item ID の key で保ち、表示順はクライアント側で
   順位（rank）と作業中かどうかから作る（subtask 964：作業中を先に、
   その後は消化順位順。rank 自体は書き換えない）。
   - ポーリング差分：キュー行（QueueRow）を memo 化し、item の参照
     が同じ・操作コールバックが安定・now が同じ分（締切ラベルと
     時間目安は分粒度で十分）なら再描画しない。React Query の構造
     共有で、内容が変わっていない item は参照が保たれるため、同じ
     内容のポーリングが届いても画面は静止し、スクロール位置・
     フォーカス・展開状態は行の DOM が作り直されないことで保た
     れる。差分があった行だけが再描画され、数値は即時、進捗バーは
     AnimatedBarFill（第1段階）が現在値から 220ms で収束させる。
   - スケルトン：キューの初回表示だけ QueueSkeleton（実際のキュー
     行に近い高さの1枚のリスト枠）を出す。200ms 以内にデータが
     届けば表示自体を省く（BoardSkeleton と同じ遅延方針）。
   - スタッガー：セッション内でキューを最初に表示した時だけ、上位
     6行に .queue-row-enter を遅延つきで付ける。ポーリング更新・
     タブ再表示（再マウント）ではモジュール側の記録で二度と付け
     ない。順位は常時 InboxRankNumber の番号で示す。
   - レスポンシブ：lg（1024px）以上では「いま」タブのコンテンツ列
     を max-w-6xl まで広げ、キュー一覧（左）と いま動いている人・
     キュー外（右）の2カラムにする。その下のセクション群も2カラム
     に流す。スマホ幅は従来の1カラムのまま。
   - prefers-reduced-motion：スタッガーは CSS 側で無効化し、数値・
     ラベル・順位だけで伝える（第1段階の方針の延長）。 */

/** キュー初回表示専用のスケルトン。実際のキュー行（順位番号＋
    タイトル＋メタ＋進捗バー）と同じ枠・近い高さで領域を確保し、
    読み込み完了時に行が差し替わってもレイアウトが跳ねないように
    する。200ms 以上続いたときだけ表示する（速い取得では出さない）。 */
function QueueSkeleton() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setVisible(true), 200);
    return () => window.clearTimeout(t);
  }, []);
  if (!visible) return null;
  const rows: Array<{ title: number; progress: boolean }> = [
    { title: 58, progress: true },
    { title: 72, progress: false },
    { title: 50, progress: true },
    { title: 80, progress: false },
    { title: 64, progress: true },
    { title: 56, progress: false },
  ];
  return (
    <div role="status" aria-label="読み込み中">
      <span className="sr-only">読み込み中…</span>
      <div
        aria-hidden="true"
        className="mb-2 h-5 w-44 rounded"
        style={{ background: "var(--border)" }}
      />
      <ul
        aria-hidden="true"
        className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--surface)]"
      >
        {rows.map((r, i) => (
          <li key={i} className="flex items-start gap-2.5 px-4 py-3">
            <span
              className="h-9 w-9 shrink-0 rounded"
              style={{ background: "var(--bg)" }}
            />
            <span className="min-w-0 flex-1">
              <span
                className="block h-4 rounded"
                style={{ width: `${r.title}%`, background: "var(--border)" }}
              />
              <span
                className="mt-2 block h-3 w-2/5 rounded"
                style={{ background: "var(--bg)" }}
              />
              {r.progress && (
                <span
                  className="mt-2 block h-1.5 w-full rounded-full"
                  style={{ background: "var(--bg)" }}
                />
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---- サブタスクの進捗バー ----
   土台の仕様は progress_bar_spec_20261118.md（Codex先生レビュー
   反映版、item 97）。subtask 2328（2026-12-05 本人指示「どの
   タスクでも進捗状況を何らかで推定してプログレスバー出して
   ほしい」、設計・実装は Codex先生）で、キュー行・作業中タイル・
   詳細のすべてが共通関数 subtaskProgress の値を表示する形へ
   統一した。進捗率の決め方（優先順位）：
   - 完了は 100%。
   - 件数方式で全個数（progress_total_count）が確定している場合
     は done/total から導出する（分母が増えれば割合は下がるのが
     正）。表示にも「4/8件」を併記する。
   - それ以外は記録済み progress_pct を使う。
   - どちらも無い場合は、そのサブタスク自身の目安：未着手は
     0%、着手済みは最低5%、est_minutes があれば中断を除いた
     実働時間の割合で最大79%まで。目安には UI で「約」を添える。
   - 未完了の間は 100% にせず、最大99%に留める。
   開始済み（実績の開始が現在以前）で est_minutes がある行には
   「推定 約○分」も併記する。
   バーの色は手入力せず表示側で自動判定する。優先順位は厳密に
   「差し戻し中 → 赤の時間条件（経過が推定の2倍超）→ 黄の時間条件
   （1.5倍超）→ 通常色（アクセント）」。差し戻し中は現在状態フラグ
   is_returned だけで判定する（2026-11-18、Codex先生レビュー対応：
   過去の実行記録 first_pass=false では判定しない。フラグが立って
   いる間だけ赤＋「差し戻し」を出し、下りればその時点の経過時間で
   再判定する）。
   未着手と完了は時間超過判定の対象外で、完了は通常色・100%。
   色だけでなく理由文言も併記する：差し戻し中は「差し戻し」、
   時間条件の赤・黄は「推定超過」。通常色では理由は出さない。
   色判定は now（ルートが5秒ごとに進める現在時刻）に対して毎回
   行うので、進捗の再取得がなくても開いたまま時間が進めば
   切り替わる。
   詳細では、記録済みの％を使う場合に淡い時間の目安も出せる
   （subtaskTimeGuideTip、2026-11-19、item 97）：濃い部分と％数字
   は実績のまま一切動かさず、先端にだけ淡い部分が時間経過で
   伸びる。淡い部分の色は状態色と同じ色相を薄くしたもの。 */
type SubtaskProgressInput = Pick<
  Subtask,
  | "progress_pct"
  | "est_minutes"
  | "progress_done_count"
  | "progress_total_count"
  | "start_at"
  | "paused_at"
  | "active_since"
  | "worked_seconds"
> & Partial<Pick<Subtask, "done">>; // live_subtasks は未完了だけを含む。

type SubtaskProgressFields = SubtaskProgressInput &
  Pick<
    Subtask,
    | "done"
    | "people"
    | "progress_anchor_at"
    | "route"
    | "is_returned"
    | "updated_at"
    | "content_updated_at"
  >;

// タイムラインと同じく、オフセットなしの保存日時は日本時間として扱う。
function subtaskProgressStarted(startAt: string | null, now: Date): boolean {
  const start = timelinePoint(startAt);
  return start != null && start.ms <= timelineClock(now).getTime();
}

/** 計画的な中断中かどうか（2026-11-19、item 97）：開始済み・
    未完了で paused_at が記録されている行。中断中は「作業中」
    （点灯）に数えず、進捗バーと記録済みの進捗％はそのまま出す。 */
function subtaskIsPaused(s: SubtaskProgressFields, now: Date): boolean {
  return !s.done && s.paused_at != null && subtaskProgressStarted(s.start_at, now);
}

/** 稼働時間の合計（秒）：中断時間を除いた実働。完了済み区間の
    合計 worked_seconds に、現在の稼働区間（中断中でなければ
    now −（active_since ?? start_at））を加えたもの。推定超過の
    黄・赤判定は壁時計の経過ではなくこの合計で判定する。 */
function subtaskWorkedElapsedSec(
  s: SubtaskProgressInput,
  now: Date,
): number {
  const saved = s.worked_seconds ?? 0;
  const base = Number.isFinite(saved) ? Math.max(0, saved) : 0;
  if (s.done || s.paused_at != null) return base;
  const nowMs = timelineClock(now).getTime();
  const start = timelinePoint(s.start_at);
  if (start == null || start.ms > nowMs) return base;
  const since = s.active_since == null ? start : timelinePoint(s.active_since);
  return since == null ? base : base + Math.max(0, (nowMs - since.ms) / 1000);
}

/** 開始記録の外し忘れチェック（2026-11-18、Codex先生の処方）：
    開始済み・未完了のサブタスクで、最終更新（内容変更時刻→行の
    更新時刻→開始時刻の順で取れる最新のもの）から3時間以上経って
    いたら「確認が必要」。自動で消灯はせず、担当者が継続・中断
    （開始記録を外す）・終了を選べるよう表示で知らせるだけ。
    計画的な中断中の行は対象にしない（2026-11-19）。 */
const STALE_WORKING_MS = 3 * 60 * 60_000;

function subtaskNeedsCheck(s: SubtaskProgressFields, now: Date): boolean {
  if (s.done || s.paused_at != null || !startedOnly(s.start_at, now))
    return false;
  const times = [s.content_updated_at, s.updated_at, s.start_at]
    .map((v) => (v ? parseDeadline(v)?.getTime() : undefined))
    .filter((t): t is number => t != null);
  if (times.length === 0) return false;
  return now.getTime() - Math.max(...times) >= STALE_WORKING_MS;
}

/** 件数方式かどうか：個数のどちらかが記録されている行。 */
function subtaskIsCountBased(s: SubtaskProgressFields): boolean {
  return s.progress_done_count != null || s.progress_total_count != null;
}

function incompleteProgressPct(pct: number): number {
  return Math.min(99, Math.max(0, Math.round(pct)));
}

const TIME_PROGRESS_CAP_PCT = 79;

/** 共通の進捗計算（subtask 2328）。完了、分母が確定した件数、
    記録済み％、そのサブタスク自身の実働目安の順に決める。
    目安は未着手なら 0%、着手済みならバーが見える 5% からとし、
    見積もりがあるときだけ実働に応じて時間目安の上限 79% まで
    伸ばす。estimated は目安で出した値かどうか（UI で「約」を
    添える）。旧 subtaskProgressPct（詳細用）と tileProgressPct
    （タイル用・不明は null）はこの関数へ統一した。 */
export function subtaskProgress(
  s: SubtaskProgressInput,
  now: Date,
): { pct: number; estimated: boolean } {
  if (s.done) return { pct: 100, estimated: false };
  const total = s.progress_total_count;
  if (total != null && Number.isFinite(total) && total > 0) {
    const count = s.progress_done_count ?? 0;
    const pct = Number.isFinite(count) ? (count / total) * 100 : 0;
    return { pct: incompleteProgressPct(pct), estimated: false };
  }
  const recorded = s.progress_pct;
  if (recorded != null && Number.isFinite(recorded)) {
    return { pct: incompleteProgressPct(recorded), estimated: false };
  }
  const worked = subtaskWorkedElapsedSec(s, now);
  if (worked === 0 && !subtaskProgressStarted(s.start_at, now)) {
    return { pct: 0, estimated: true };
  }
  const estimate = s.est_minutes;
  const pct =
    estimate != null && Number.isFinite(estimate) && estimate > 0
      ? Math.min(TIME_PROGRESS_CAP_PCT, Math.max(5, Math.round((worked / 60 / estimate) * 100)))
      : 5;
  return { pct, estimated: true };
}

/** 淡い「時間目安」の先端位置（%）。出さない場合は null
    （2026-11-19、item 97）。濃い部分と％数字は担当が記録した
    実績（progress_pct）のまま一切動かさず、先端にだけ、稼働
    経過から推定した淡い部分を付ける。
    先端 ＝ min（稼働合計（分） ÷ est_minutes × 100、79）。
    稼働合計は subtaskWorkedElapsedSec（中断時間を除いた実働）
    を使う。先端が実績（呼び出し側が渡す recorded）を超える場合
    だけ先端値を返し、それ以外は null を返す。
    推定時間を過ぎても淡い部分は消さず、79% で飽和して残り
    続ける（80%以上は従来どおり担当の記録でのみ付く）。
    出す条件（すべて満たす時だけ）：
    - 開始済み・未完了
    - 件数方式でない（件数方式では done/total が正）
    - est_minutes がある（0 でない）
    - 中断中でない・差し戻し中でない
    - 「確認が必要」の状態でない（判定は subtaskNeedsCheck と
      同じ参照時刻・同じ3時間を使う）
    計算は描画時点の now で行い、既存のポーリング再描画に乗る
    （独自タイマーは持たない）。
    なおサーバー側の progress_anchor_at は維持ルール・payload
    とも従来どおり残るが、この表示計算ではもう使わない
    （2026-11-19 の一本化で稼働経過ベースに切り替えた）。
    subtask 2328 で、進捗が目安（estimated）の時は呼び出し側が
    出さない形にし、recorded は引数で受ける形へ変えた。 */
function subtaskTimeGuideTip(
  s: SubtaskProgressFields,
  now: Date,
  recorded: number,
): number | null {
  if (s.done) return null;
  if (!subtaskProgressStarted(s.start_at, now)) return null;
  if (subtaskIsCountBased(s)) return null;
  if (s.est_minutes == null || s.est_minutes <= 0) return null;
  if (s.paused_at != null) return null;
  if (s.is_returned) return null;
  if (subtaskNeedsCheck(s, now)) return null;
  const workedMin = subtaskWorkedElapsedSec(s, now) / 60;
  const tip = Math.min((workedMin / s.est_minutes) * 100, TIME_PROGRESS_CAP_PCT);
  return tip > recorded ? tip : null;
}

type SubtaskProgressState = { color: string; reason: string | null };

/** バーの色と理由文言。優先順位：差し戻し中 → 赤の時間条件 →
    黄の時間条件 → 通常色。 */
function subtaskProgressState(
  s: SubtaskProgressFields,
  now: Date,
): SubtaskProgressState {
  if (s.done) return { color: "var(--working)", reason: null };
  if (s.is_returned)
    return { color: "var(--prio-high)", reason: "差し戻し" };
  if (s.est_minutes != null && subtaskProgressStarted(s.start_at, now)) {
    // 経過時間は壁時計（now − start_at）ではなく稼働合計（中断
    // 時間を除いた実働）で測る（2026-11-19、計画的な中断）。
    // 閾値（黄は推定の1.5倍超・赤は2倍超）は従来どおり。
    const elapsedMin = subtaskWorkedElapsedSec(s, now) / 60;
    if (elapsedMin > s.est_minutes * 2)
      return { color: "var(--prio-high)", reason: "推定超過" };
    if (elapsedMin > s.est_minutes * 1.5)
      // 推定超過の黄は専用トークン（段1レビュー指摘1）。結果待ちの
      // --bar-result とは分ける（色が連動して変わらないように）。
      return { color: "var(--bar-over)", reason: "推定超過" };
  }
  return { color: "var(--working)", reason: null };
}

function formatEstMinutes(min: number): string {
  return Number.isInteger(min) ? String(min) : String(Math.round(min));
}

/** サブタスク詳細の進捗バー。共通関数 subtaskProgress の値を
    出し、推定した進捗率には「約」を添える。件数、状態の理由、
    見積もり時間は従来のラベル欄に表示する。完全な Subtask でも、
    キューの折りたたみ行が使う最小形（live_subtasks）でも渡せる
    よう、必要な項目だけの形で受ける。
    旧仕様（2026-11-19、subtask 516）では本人担当（people に
    「ひろむ」を含む）サブタスクはバー自体を描画しなかったが、
    subtask 2328（2026-12-05 本人指示）で担当に関わらず出す形に
    変えた。
    レイアウト（2026-11-19、subtask 517）：バーは行の幅いっぱい
    （block・w-full）に固定し、％・件数・理由文言・中断中・
    確認が必要・推定のラベル群はバーの下段に置く。従来はバーと
    ラベルを横並びにしていたため、ラベルの長さでバーの横幅が
    行ごとに変わっていた。 */
function SubtaskProgress({
  s,
  now,
}: {
  s: SubtaskProgressFields & { title: string };
  now: Date;
}) {
  const { pct, estimated } = subtaskProgress(s, now);
  const { color, reason } = subtaskProgressState(s, now);
  // 通常・完了のフィルは緑のグラデーション（Z-16）。状態の意味色
  // （差し戻し＝赤、推定超過＝黄）は単色のままキャプションと揃える。
  const fillBackground =
    color === "var(--working)"
      ? "linear-gradient(90deg, var(--working), var(--working-2))"
      : color;
  // 淡い「時間目安」の先端（2026-11-19、item 97）：濃い部分と
  // ％数字は実績のまま動かさず、先端の淡い部分だけが時間経過で
  // 伸びる。色は現在の状態色と同じ色相を薄くしたもの。
  const guideTip = estimated ? null : subtaskTimeGuideTip(s, now, pct);
  const guideColor = `color-mix(in srgb, ${color} 35%, transparent)`;
  const needsCheck = subtaskNeedsCheck(s, now);
  const paused = subtaskIsPaused(s, now);
  const showEst =
    !s.done && s.est_minutes != null && subtaskProgressStarted(s.start_at, now);
  const total = s.progress_total_count;
  const countText = !s.done && subtaskIsCountBased(s)
    ? total != null && Number.isFinite(total) && total > 0
      ? `${Math.min(Math.max(0, s.progress_done_count ?? 0), total)}/${total}件`
      : "件数未確定"
    : null;
  return (
    <span className="mt-1 block" style={{ textDecoration: "none" }}>
      <span
        className="relative block h-1.5 w-full overflow-hidden rounded-full"
        style={{ background: "var(--track)" }}
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`サブタスク「${s.title}」の進捗 ${pct}%${estimated ? "（目安）" : ""}`}
      >
        {/* 淡い時間目安は濃い実績の下に敷く：先端位置まで薄く
            伸ばし、濃い部分がその上を実績分だけ覆う。幅は
            AnimatedBarFill で遷移し、実績フィルには光の流れ
            （段7-C-1 の 7C-2）も重ねる。%の数値表示は下の span
            が AnimatedNumber で受信値までカウントアップする
            （進捗自体が目安の時は数字にも「約」を添える）。 */}
        {guideTip != null && (
          <AnimatedBarFill
            pct={guideTip}
            background={guideColor}
            className="absolute inset-y-0 left-0 block rounded-full"
          />
        )}
        <AnimatedBarFill
          pct={pct}
          background={fillBackground}
          className="relative block h-full rounded-full"
          shine
        />
      </span>
      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span
          className="vis-num vis-progress-pct shrink-0 text-[11px] font-bold"
          style={{ color }}
        >
          {estimated && "約"}
          <AnimatedNumber value={pct} />%
        </span>
        {countText && (
          <span className="shrink-0 text-[11px] tabular-nums text-[var(--dim)]">
            {countText}
          </span>
        )}
        {/* 進捗バーの凡例（段4で最小限の手がかりを置き、段6-2
            ＝§9.5 で凡例として整備）：淡い帯（時間目安）が出て
            いる時だけ、濃い帯＝進捗（実績）と薄い帯＝経過の
            目安の対応を1行で添える。キュー行ではこの部品自体を
            使わない（凡例の説明はキューの見出しの ⓘ へ移した。
            キュー行の作業中表示は subtask 1827 で色＋担当アイコン
            だけに絞った）。 */}
        {guideTip != null && (
          <span className="shrink-0 text-[11px] text-[var(--dim)]">
            濃い帯＝進捗（実績）・薄い帯＝経過の目安
          </span>
        )}
        {reason && (
          <span
            className="shrink-0 text-[11px] font-bold"
            style={{ color }}
          >
            {reason}
          </span>
        )}
        {paused && (
          <span
            className="shrink-0 text-[11px] font-bold text-[var(--dim)]"
            title="計画的な中断中です。進捗は保持されています"
          >
            中断中
          </span>
        )}
        {needsCheck && (
          <span
            className="shrink-0 text-[11px] font-bold"
            style={{ color: "var(--prio-mid)" }}
            title="開始から3時間以上更新がありません。継続・中断・終了の確認を"
          >
            確認が必要
          </span>
        )}
        {showEst && (
          <span className="shrink-0 text-[11px] text-[var(--dim)]">
            推定 約{formatEstMinutes(s.est_minutes ?? 0)}分
          </span>
        )}
      </span>
    </span>
  );
}

/** キュー行の作業中表示（subtask 1827、2026-11-29 本人指示）：
    作業中の表示は「色＋アイコン」だけに絞る。subtask 1824 で入れた
    タイル同形のブロック（QueueRowWorkingSub：肖像・名前・種別
    チップ・作業文・進捗数字・進捗バー・推定）は、「いま動いている
    人」のライブ面タイルと二重になるため廃止した。キュー行に残す
    作業中表示は次の2つだけ。
    - 行の作業中色：ヘッダー部の緑面（.working-face、subtask
      1841 で薄い染みから「いま動いている人」と同じ緑グラデー
      ションへ変更）＋タイトル横の InboxWorkingBadge（「作業中」
      ラベルの状態色）。どちらも従来からの行側の要素で、この
      部品ではない。
    - 担当のアイコン：この部品。作業中サブタスクの主担当の
      PersonAvatar を重複なしで並べる。
    誰が何をしているか・進捗は「いま動いている人」側に一本化する
    （名前・作業文・進捗数字・バー・推定はキュー行に出さない）。
    異常系の表示は従来どおり分かる形を残す：パルスは担当ごとに
    「確認が必要」なサブタスクがある間は止め（ライブ面タイルと
    同じ規則）。行全体の「⚠ 確認が必要」は C1 で畳んだキュー
    カードのメタ行が無くなったため、順位なしの行のメタ行にだけ
    残り、キューカード側は詳細のサブタスクごとの表示で伝える。
    担当の帰属は sWorkingAssignmentCount と同じ規則
    （サブタスクに担当が無ければ案件の主担当、ひろむは
    PEOPLE_STRIP_EXCLUDED で顔も出さない）。アイコンの大きさは
    行に収まる 32px（タイルの 44px より一段小さく、顔として
    読める下限）。 */
function QueueRowWorkingFaces({
  item,
  subs,
  now,
}: {
  item: SummaryItem;
  subs: LiveSub[];
  now: Date;
}) {
  const itemMain = parsePeople(item.people).main;
  // 担当名 → その担当に「確認が必要」なサブタスクがあるか。
  const faces = new Map<string, boolean>();
  for (const s of subs) {
    const main = parsePeople(s.people).main ?? itemMain;
    if (!main || main === PEOPLE_STRIP_EXCLUDED) continue;
    const nc = subtaskNeedsCheck({ ...s, done: false }, now);
    faces.set(main, (faces.get(main) ?? false) || nc);
  }
  if (faces.size === 0) return null;
  return (
    <span
      className="mt-1.5 flex items-center gap-1.5"
      role="img"
      aria-label={`作業中の担当：${[...faces.keys()].join("、")}`}
    >
      {[...faces.entries()].map(([name, needsCheck]) => (
        <PersonAvatar
          key={name}
          name={name}
          variant="working"
          size={32}
          pulse={!needsCheck}
        />
      ))}
    </span>
  );
}

// 成果物ファイル一覧の表示順は「新しい順」：本人がダウンロードするのは
// ほぼ常に最新版なので、登録日時が新しいものを先頭にする。サーバーも
// 登録降順で返すが、表示側でも created_at 降順（同点は id 降順）に
// 揃えて、どの経路で取得したデータでも最新が埋もれないようにする。
function filesNewestFirst<T extends { id: number; created_at: string }>(
  files: readonly T[],
): T[] {
  return [...files].sort((a, b) => {
    const byTime =
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    return byTime !== 0 ? byTime : b.id - a.id;
  });
}

/** 完了時の失敗記録パネル（2026-11-18、検証タブ作り替え）。
    サブタスクを完了にする操作で、初回結果が未記録か初回失敗のときに
    行の下へ出す。原因ジャンルとリカバリ方法を選ばせることで、今後の
    完了分から「不明」が溜まらないようにする。未選択でも完了はできる
    （その場合は検証タブの「原因未記録」に出る）。 */
interface FailureRecord {
  first_pass?: boolean;
  failure_cause?: string | null;
  recovery_method?: string | null;
  failure_outcome?: string | null;
  recovery_detail?: string | null;
}

/** 詳しい中身を書く対象のリカバリ方法：やり方を変えた／仕様やツールを
    直した の2つ。「何をどう変えたか」が改善に使えるのはこの2区分。 */
const RECOVERY_DETAIL_METHODS = ["手順・やり方を変えた", "仕様やツールを直した"];

function FailureRecordPanel({
  subtaskId,
  subtaskTitle,
  initialFirstPass,
  initialCause,
  initialRecovery,
  initialOutcome,
  initialRecoveryDetail,
  pending,
  onRecord,
  onSkip,
  onCancel,
}: {
  subtaskId: number;
  subtaskTitle: string;
  initialFirstPass: boolean | null;
  initialCause: string | null;
  initialRecovery: string | null;
  initialOutcome: string | null;
  initialRecoveryDetail?: string | null;
  pending: boolean;
  onRecord: (rec: FailureRecord) => void;
  onSkip: () => void;
  onCancel: () => void;
}) {
  // 入力値は共用ストア（failurePanelStore）に下書きとして保持する。
  // 行内詳細と右ペインは別コンポーネントで 1024px をまたぐと入れ
  // 替わるため、コンポーネントの state だけでは再マウントで消えて
  // しまう。初期値はストアの下書きを優先し、変更のたびに書き戻す。
  const [storedDraft] = useState(() => failureDraftFor(subtaskId));
  const [fpChoice, setFpChoice] = useState(
    storedDraft?.fpChoice ??
      (initialFirstPass == null ? "" : initialFirstPass ? "yes" : "no"),
  );
  const [cause, setCause] = useState(storedDraft?.cause ?? initialCause ?? "");
  const [recovery, setRecovery] = useState(
    storedDraft?.recovery ?? initialRecovery ?? "",
  );
  const [outcome, setOutcome] = useState(
    storedDraft?.outcome ?? initialOutcome ?? "",
  );
  const [detail, setDetail] = useState(
    storedDraft?.detail ?? initialRecoveryDetail ?? "",
  );
  useEffect(() => {
    setFailureDraft(subtaskId, { fpChoice, cause, recovery, outcome, detail });
  }, [subtaskId, fpChoice, cause, recovery, outcome, detail]);
  const showFailureFields = fpChoice === "no";
  const showDetailField =
    showFailureFields && RECOVERY_DETAIL_METHODS.includes(recovery);
  const selectClass =
    "rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm text-[var(--text)]";
  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2.5">
      <p className="text-sm font-bold text-[var(--text)]">
        「{subtaskTitle}」を完了します
      </p>
      {initialFirstPass == null && (
        <label className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-[var(--dim)]">
          初回の結果
          <select
            aria-label="初回の結果"
            className={selectClass}
            value={fpChoice}
            onChange={(e) => setFpChoice(e.target.value)}
          >
            <option value="">未選択</option>
            <option value="yes">初回で成功した</option>
            <option value="no">初回では失敗した</option>
          </select>
        </label>
      )}
      {showFailureFields && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <label className="flex items-center gap-1.5 text-xs text-[var(--dim)]">
            失敗の原因
            <select
              aria-label="失敗の原因ジャンル"
              className={selectClass}
              value={cause}
              onChange={(e) => setCause(e.target.value)}
            >
              <option value="">未選択</option>
              {FAILURE_CAUSES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-xs text-[var(--dim)]">
            リカバリ方法
            <select
              aria-label="リカバリ方法"
              className={selectClass}
              value={recovery}
              onChange={(e) => setRecovery(e.target.value)}
            >
              <option value="">未選択</option>
              {RECOVERY_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-xs text-[var(--dim)]">
            最終結果
            <select
              aria-label="最終結果（ダメだった場合のみ）"
              className={selectClass}
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
            >
              <option value="">成功した</option>
              {FAILURE_OUTCOMES.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {showDetailField && (
        <div className="mt-2">
          <p className="text-xs text-[var(--dim)]">
            リカバリの詳しい中身（何をどう変えたか：変更前→変更後）
          </p>
          <textarea
            aria-label="リカバリの詳しい中身"
            className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm text-[var(--text)]"
            rows={3}
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
            placeholder="例：目視確認をやめ、公開ページのHTMLを機械計測する方式に切り替えた"
          />
        </div>
      )}
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            onRecord({
              first_pass:
                fpChoice === "" ? undefined : fpChoice === "yes",
              failure_cause: showFailureFields
                ? cause || undefined
                : undefined,
              recovery_method: showFailureFields
                ? recovery || undefined
                : undefined,
              failure_outcome: showFailureFields
                ? outcome || undefined
                : undefined,
              recovery_detail: showDetailField
                ? detail.trim() || null
                : undefined,
            })
          }
          className="rounded-md px-3 py-1.5 text-sm font-bold disabled:opacity-40 vis-btn-primary"
        >
          記録して完了
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={onSkip}
          className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm font-bold text-[var(--dim)] disabled:opacity-40"
        >
          記録せず完了
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={onCancel}
          className="rounded-md px-2 py-1.5 text-sm text-[var(--dim)] disabled:opacity-40"
        >
          やめる
        </button>
      </div>
      <p className="mt-1.5 text-[11px] text-[var(--dim)]">
        原因が未記録のまま完了すると、検証タブの「原因未記録」に出ます。
      </p>
    </div>
  );
}

/* ---- サブタスクの並べ替え（▲▼＋ドラッグ、SubtaskList と QueueDetail で共用） ----
   保存は reorderSubtasks（未完了分の表示順全体を ordered_ids として渡し、
   expected_ordered_ids と照合して sort_order に書き戻す）。見切り
   （15秒タイムアウトで失敗扱いにして最新状態を取り直す、subtask 774 の
   方式）は▲▼・ドラッグ共通。
   ドラッグはキューの並べ替え（NowNext）と同じ操作感：
   - 開始は左端のハンドル（⠿）からのみ。チェックボックス・編集・
     コピー等の操作や縦スクロールと競合させない（ハンドルは
     touch-none で掴んだ指のスクロールを奪う）。
   - ドラッグ中は DOM の並びを開始時のまま固定し、見た目だけを
     transform で動かす。掴んだ行はポインタの移動量そのままに追従し、
     他の行はプレビュー並びとの差分だけ 210ms のスプリング寄り
     イージングで詰める／広げる。行の高さは開始時に実測して固定し
     （行間は次の行の上端までの距離に含める）、並び計算はその高さ
     だけで行う（subtaskOrderAtPointer、純粋関数で bun test 済み）。
   - 対象は未完了のブロックだけ。完了済みは末尾に自動整列したまま
     動かず、ドラッグで未完了の末尾を越えて完了分へは移動できない。
   - 保存中（reorder.isPending）・行の編集中・失敗記録パネル表示中
     （dragBlocked）はドラッグを開始できない。操作を止める間は
     ハンドル自体を同じ幅（w-8）のプレースホルダへ切り替え、
     ハンドル上からのタッチスクロールまで止まらないようにする
     （2026-11-21、Codex先生レビュー指摘2）。
   - ハンドルは未完了の行に常時出す（subtaskHandleVisible）。
     以前は未完了が2件以上あるときだけ出していたため、未完了が
     1件だけの案件では掴む場所自体が見当たらなかった
     （2026-11-21、subtask 861）。
   - ドラッグ中に未完了の顔ぶれ・順序が変わったら（ポーリングで
     完了・追加・別端末の並べ替えが届いた等）、古いドラッグは
     取り消す。確定時も開始時スナップショット（表示順・手動順）と
     照合し、変わっていれば保存しない（planSubtaskDragCommit、
     指摘1）。送信する expected_ordered_ids は開始時に保存した
     手動順で、ドロップ時の最新データからは作らない。
   - ドラッグ中に操作不可へ変わった場合と、一覧がスクロールした
     場合（開始時に固定した originTop が実位置とずれるため）も、
     保存せずにドラッグを取り消し、ポインタキャプチャを解除する
     （指摘2）。
   - ドロップ／キャンセル時は、ポインタ追従していた行を確定位置の
     スロットへ WAAPI（180ms）で吸着させる（キューと同じ）。
   - prefers-reduced-motion では他の行の transition と吸着を無効化
     し、掴んだ行の追従だけにする（キューと同じ配慮）。 */
type SubtaskDragState = SubtaskDragGeom & { pointerId: number };

function useSubtaskReorder({
  itemId,
  subs,
  dragBlocked,
}: {
  itemId: number;
  subs: readonly Subtask[];
  /** true の間はドラッグを開始しない（編集中・パネル表示中）。 */
  dragBlocked?: boolean;
}) {
  const queryClient = useQueryClient();
  const invalidateItems = () =>
    queryClient.invalidateQueries({ queryKey: ["items"] });
  const [reorderError, setReorderError] = useState<string | null>(null);
  const reorder = useMutation({
    mutationFn: async (v: SubtaskReorderPlan) =>
      // 見切り付き（subtask 774）：通信が固まっても isPending が
      // 立ちっぱなしにならないようにする。タイムアウト時は失敗と
      // して扱い、onError 側で最新状態を取り直す。
      await withActionTimeout(
        api.reorderSubtasks({
          item_id: itemId,
          ordered_ids: v.ordered_ids,
          expected_ordered_ids: v.expected_ordered_ids,
        }),
        REORDER_ACTION_TIMEOUT_MS,
      ),
    onSuccess: async () => {
      setReorderError(null);
      // プレビューを畳む前に再取得の完了を待ち、古い順序が一瞬
      // 見えるのを防ぐ（キューの保存と同じ）。
      await invalidateItems();
    },
    onError: () => {
      setReorderError(
        "並べ替えを保存できませんでした。最新の順序でやり直してください。",
      );
      // サーバー側の実際の並び（タイムアウト前に保存が完了して
      // いた場合を含む）を取り直し、古い前提のまま押し直して
      // 競合を繰り返さないようにする。
      void invalidateItems();
    },
  });
  const reorderMutateRef = useRef(reorder.mutate);
  reorderMutateRef.current = reorder.mutate;
  const reorderPendingRef = useRef(false);
  reorderPendingRef.current = reorder.isPending;

  const subsRef = useRef(subs);
  subsRef.current = subs;
  const orderedSubs = subtasksInOrder(subs);
  const openOrdered = orderedSubs.filter((s) => !s.done);
  const openCount = openOrdered.length;
  const openIdsRef = useRef<number[]>([]);
  openIdsRef.current = openOrdered.map((s) => s.id);

  // ▲▼での並べ替え（guide45＋2026-11-21 item 174 やり直し）：
  // 入れ替えは未完了分の表示順の中で行う。未完了同士は旧グループ
  // （作業中／予定）の境界をまたいで自由に入れ替えられる。完了済み
  // は対象外（完了が新しい順に自動で並ぶ）で、未完了の末尾から完了
  // 分へも越えられない。
  function moveSub(id: number, direction: "up" | "down") {
    const plan = planSubtaskMove(subsRef.current, id, direction);
    if (!plan) return;
    reorderMutateRef.current(plan);
  }
  // ▲▼の活性判定：隣が無い・完了済み・未完了の末尾から完了分へ
  // 越える・保存中は押せない。
  function subMoveDisabled(id: number, direction: "up" | "down"): boolean {
    if (reorder.isPending) return true;
    return subtaskMoveDisabled(subs, id, direction);
  }

  /* -- ドラッグ並べ替え -- */
  const reducedMotion = usePrefersReducedMotion();
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const dragBlockedRef = useRef(dragBlocked);
  dragBlockedRef.current = dragBlocked;
  const rowRefs = useRef(new Map<number, HTMLElement>());
  const rowCallbacksRef = useRef(
    new Map<number, (el: HTMLElement | null) => void>(),
  );
  const rowRef = useCallback((id: number) => {
    let cb = rowCallbacksRef.current.get(id);
    if (!cb) {
      cb = (el: HTMLElement | null) => {
        if (el) rowRefs.current.set(id, el);
        else rowRefs.current.delete(id);
      };
      rowCallbacksRef.current.set(id, cb);
    }
    return cb;
  }, []);
  const dragRef = useRef<SubtaskDragState | null>(null);
  const [drag, setDrag] = useState<SubtaskDragState | null>(null);
  const [previewIds, setPreviewIds] = useState<number[] | null>(null);
  const originTopRef = useRef(0);
  // ドラッグ開始時にポインタキャプチャを持ったハンドル要素。中断時に
  // キャプチャを明示的に解除するために保持する。
  const handleElRef = useRef<HTMLElement | null>(null);

  // ドロップ／キャンセル時に、ポインタ追従していた行を確定位置の
  // スロットへ滑らかに吸着させる（WAAPI、180ms。キューと同じ）。
  const settleDraggedRow = useCallback(
    (geom: SubtaskDragState, landedOrder: readonly number[]) => {
      if (reducedMotionRef.current) return;
      const el = rowRefs.current.get(geom.id);
      if (!el) return;
      const visualTop =
        subtaskTopInOrder(geom.startOrder, geom.heights, geom.id) +
        subtaskDragDelta(geom);
      const slotTop = subtaskTopInOrder(landedOrder, geom.heights, geom.id);
      const fromY = visualTop - slotTop;
      if (fromY === 0) return;
      el.animate(
        [
          { transform: `translateY(${fromY}px)` },
          { transform: "translateY(0px)" },
        ],
        { duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
    },
    [],
  );

  // ドラッグを保存せずに取り消す共通処理：掴んだ行を開始位置へ
  // 吸着させ、プレビューを破棄し、ポインタキャプチャを解除する。
  // 顔ぶれ・順序の変化、操作不可への遷移、スクロールで使う。
  const cancelActiveDrag = useCallback(() => {
    const geom = dragRef.current;
    if (!geom) return;
    settleDraggedRow(geom, geom.startOrder);
    dragRef.current = null;
    setDrag(null);
    setPreviewIds(null);
    const el = handleElRef.current;
    handleElRef.current = null;
    if (el) {
      try {
        if (el.hasPointerCapture(geom.pointerId)) {
          el.releasePointerCapture(geom.pointerId);
        }
      } catch {
        // キャプチャが既に外れている場合は何もしない。
      }
    }
  }, [settleDraggedRow]);
  const cancelActiveDragRef = useRef(cancelActiveDrag);
  cancelActiveDragRef.current = cancelActiveDrag;

  // ドラッグ中に未完了の顔ぶれ・順序が変わったら古いドラッグを
  // 取り消す（キューで「顔ぶれが変わったら最新の行を表示し、古い
  // ドラッグを取り消す」のと同じ。順序だけの変化も、開始時の
  // 表示順スナップショットとの並び比べで取り消す）。
  useEffect(() => {
    const current = dragRef.current;
    if (!current) return;
    const ids = openIdsRef.current;
    if (
      ids.length !== current.startOrder.length ||
      !current.startOrder.every((id, i) => id === ids[i])
    ) {
      cancelActiveDragRef.current();
    }
  });
  // ドラッグ開始後に操作不可（編集中・失敗記録パネル表示等）へ
  // 変わったら、保存せずにドラッグを取り消す（指摘2）。
  useEffect(() => {
    if (dragBlocked && dragRef.current) cancelActiveDragRef.current();
  }, [dragBlocked]);
  // ドラッグ中に一覧がスクロールしたら、開始時に固定した
  // originTop が実位置とずれるため、安全側にドラッグを取り消す
  // （指摘2）。scroll はバブルしないので capture で拾う。
  const isDragging = drag != null;
  useEffect(() => {
    if (!isDragging) return;
    const onScroll = () => cancelActiveDragRef.current();
    window.addEventListener("scroll", onScroll, true);
    return () => window.removeEventListener("scroll", onScroll, true);
  }, [isDragging]);
  // 保存が終わったらプレビューを畳む。成功時は onSuccess 側で再取得
  // 完了まで待つため、この時点で表示順はプレビューと一致している。
  const wasReorderPendingRef = useRef(false);
  useEffect(() => {
    if (reorder.isPending) {
      wasReorderPendingRef.current = true;
      return;
    }
    if (wasReorderPendingRef.current) {
      wasReorderPendingRef.current = false;
      setPreviewIds(null);
    }
  }, [reorder.isPending]);
  // 再取得で表示順がプレビューに追いついたらプレビューを畳む
  // （見た目は変わらない）。
  useEffect(() => {
    if (!previewIds || dragRef.current) return;
    const ids = openIdsRef.current;
    if (
      ids.length === previewIds.length &&
      ids.every((id, i) => id === previewIds[i])
    ) {
      setPreviewIds(null);
    }
  });

  // 描画する並び：ドラッグ中は DOM の並びを開始時の順序に固定し、
  // ドロップ後は保存が終わるまでプレビュー順で出す。完了済みは
  // 常に末尾（自動整列のまま）。
  const byId = new Map(orderedSubs.map((s) => [s.id, s]));
  const activeIds = drag ? drag.startOrder : previewIds;
  let displayOpen = openOrdered;
  if (activeIds) {
    const mapped = activeIds.flatMap((id) => {
      const s = byId.get(id);
      return s && !s.done ? [s] : [];
    });
    if (mapped.length === openOrdered.length) displayOpen = mapped;
  }
  const displaySubs = [...displayOpen, ...orderedSubs.filter((s) => s.done)];

  const onHandlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, id: number) => {
      if (reorderPendingRef.current || dragRef.current || dragBlockedRef.current)
        return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const open = subtasksInOrder(subsRef.current).filter((s) => !s.done);
      if (open.length < 2) return;
      const ids = open.map((s) => s.id);
      if (!ids.includes(id)) return;
      // 行の上端と高さを実測して固定する。行間（space-y の余白）は
      // 次の行の上端までの距離として高さに含め、累積した上端位置が
      // 実際の並びと一致するようにする。
      const tops: number[] = [];
      const rawHeights: number[] = [];
      for (const oid of ids) {
        const el = rowRefs.current.get(oid);
        if (!el) return;
        const rect = el.getBoundingClientRect();
        tops.push(rect.top);
        rawHeights.push(rect.height);
      }
      const originTop = tops[0] ?? 0;
      const heights = new Map<number, number>();
      ids.forEach((oid, i) => {
        const nextTop = tops[i + 1];
        heights.set(
          oid,
          nextTop != null
            ? nextTop - (tops[i] ?? 0)
            : (rawHeights[i] ?? 0),
        );
      });
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      handleElRef.current = e.currentTarget;
      const y = e.clientY - originTop;
      const geom: SubtaskDragState = {
        id,
        pointerId: e.pointerId,
        startY: y,
        currentY: y,
        heights,
        startOrder: ids,
        // 開始時の手動順も一緒に保存する。確定時の照合と
        // expected_ordered_ids はこのスナップショット基準にする
        // （指摘1：ドロップ時の最新データから expected を作ると、
        // ドラッグ中の別端末の並べ替えを巻き戻せてしまう）。
        startManualOrder: manualOrderIds(subsRef.current),
      };
      dragRef.current = geom;
      originTopRef.current = originTop;
      setDrag(geom);
      setPreviewIds(ids);
    },
    [],
  );
  const onHandlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const geom = dragRef.current;
      if (!geom || e.pointerId !== geom.pointerId) return;
      const y = e.clientY - originTopRef.current;
      if (y === geom.currentY) return;
      const next = { ...geom, currentY: y };
      dragRef.current = next;
      setDrag(next);
      const order = subtaskOrderAtPointer(next);
      setPreviewIds((prev) =>
        prev &&
        prev.length === order.length &&
        prev.every((v, i) => v === order[i])
          ? prev
          : order,
      );
    },
    [],
  );
  const commitDrag = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const geom = dragRef.current;
      if (!geom || e.pointerId !== geom.pointerId) return;
      const finalGeom = { ...geom, currentY: e.clientY - originTopRef.current };
      const finalOrder = subtaskOrderAtPointer(finalGeom);
      // ドラッグ開始後に操作不可へ変わっていたら保存しない
      // （中断として扱い、開始位置へ戻す。指摘2の再確認）。
      if (dragBlockedRef.current) {
        settleDraggedRow(finalGeom, geom.startOrder);
        dragRef.current = null;
        setDrag(null);
        setPreviewIds(null);
        handleElRef.current = null;
        return;
      }
      const commit = planSubtaskDragCommit(geom, subsRef.current, finalOrder);
      if (commit.kind === "stale") {
        // 開始後に未完了の顔ぶれ・順序が変わっている（別端末の
        // 並べ替え等）。古い前提で上書きせず、プレビューを破棄
        // して最新状態を取り直す（指摘1）。
        settleDraggedRow(finalGeom, geom.startOrder);
        dragRef.current = null;
        setDrag(null);
        setPreviewIds(null);
        handleElRef.current = null;
        setReorderError(
          "ドラッグ中に順序が変わったため保存しませんでした。最新の順序でやり直してください。",
        );
        void invalidateItems();
        return;
      }
      settleDraggedRow(finalGeom, finalOrder);
      dragRef.current = null;
      setDrag(null);
      handleElRef.current = null;
      if (commit.kind === "noop") {
        // ドロップ順が開始時の表示順と同じなら送信せず終了する。
        setPreviewIds(null);
        return;
      }
      setPreviewIds(finalOrder);
      reorderMutateRef.current(commit.plan);
    },
    [settleDraggedRow],
  );
  const cancelDrag = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const geom = dragRef.current;
      if (!geom || e.pointerId !== geom.pointerId) return;
      cancelActiveDrag();
    },
    [cancelActiveDrag],
  );

  // 行の見た目のオフセット（ドラッグ中のみ）。掴んだ行はポインタ
  // 追従分、他の未完了行はプレビュー並びとの差分。完了済みの行と
  // ドラッグ中でないときは undefined（transform なし）。
  function rowStyle(id: number): CSSProperties | undefined {
    if (!drag) return undefined;
    if (id === drag.id) {
      return {
        transform: `translateY(${subtaskDragDelta(drag)}px)`,
        position: "relative",
        zIndex: 5,
        opacity: 0.97,
        background: "var(--surface)",
        borderRadius: 8,
        boxShadow: "0 10px 28px rgba(0, 0, 0, 0.22)",
      };
    }
    if (!drag.startOrder.includes(id)) return undefined;
    const preview = previewIds ?? drag.startOrder;
    const dy =
      subtaskTopInOrder(preview, drag.heights, id) -
      subtaskTopInOrder(drag.startOrder, drag.heights, id);
    if (dy === 0) return undefined;
    return {
      transform: `translateY(${dy}px)`,
      ...(reducedMotion
        ? {}
        : { transition: "transform 210ms cubic-bezier(0.34, 1.3, 0.64, 1)" }),
    };
  }

  function handlePropsFor(s: Subtask) {
    return {
      onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) =>
        onHandlePointerDown(e, s.id),
      onPointerMove: onHandlePointerMove,
      onPointerUp: commitDrag,
      onPointerCancel: cancelDrag,
      onLostPointerCapture: cancelDrag,
    };
  }

  return {
    orderedSubs,
    displaySubs,
    openCount,
    reorderPending: reorder.isPending,
    reorderError,
    // 操作を止める間（編集中・失敗記録パネル表示中・保存中）は
    // ハンドルを出さず、同じ幅のプレースホルダに切り替えるための
    // 判定（指摘2：ハンドルが残ると touch-none でその上からの
    // タッチスクロールまで止まってしまう）。
    dragHandleDisabled: !!dragBlocked || reorder.isPending,
    moveSub,
    subMoveDisabled,
    rowRef,
    rowStyle,
    handlePropsFor,
  };
}

/* サブタスクのドラッグハンドル（⠿）の見た目（SubtaskList と
   QueueDetail で共用、subtask 861）。案件行のハンドル（w-9）に
   近づけ、幅32px・グリフも大きめにして、PC（マウス）でも
   見つけて掴めるようにする。編集モードの左欄（44px幅）は縦積み
   （上にグリップ、下にチェック）で、グリップは 32px 四方の
   当たり判定を確保する。左欄は flex-col items-center なので
   self-stretch を付けると幅確定（w-8）のグリップが左寄せに
   なってしまうため付けない（sub 2255、ふーたん指摘 #1）。
   操作を止める間のプレースホルダも同じ 32px にして、チェック
   ボックスの位置をずらさない。 */
const SUBTASK_HANDLE_CLASS =
  "flex min-h-8 w-8 shrink-0 cursor-grab touch-none select-none items-center justify-center text-lg text-[var(--dim)] active:cursor-grabbing";
const SUBTASK_HANDLE_PLACEHOLDER_CLASS = "min-h-8 w-8 shrink-0";

/* サブタスク行の「担当アイコン（＋作業中）」の1行（subtask 2042、
   くろにゃんレイアウト処方）。タイトルの下に置き、顔は22pxで
   全行統一。作業中の強調は顔の緑リング（lime）と
   「作業中」文字だけ（緑点は付けない、統合案）。担当も作業中
   表示も無い行では何も出さない。
   【item 69 subtask 1881、W3】行に残すのは担当アイコンだけにし、
   名前の文字は出さない（統合決定の行仕様）。名前はアイコンの
   title（ホバー／長押しで見える）と、編集フォームの担当欄で
   確認できる。行仕様の判断は作業記録 sub1881_work_20261202.md
   に残す。
   【subtask 2042 差し戻し修正】通常時は行タップの button の
   内側にも置くため、button の子にできる span で組む（flex で
   block 化する）。 */
function SubtaskPeopleLine({ s, now }: { s: Subtask; now: Date }) {
  const main = parsePeople(s.people).main;
  const working = isSubtaskWorking(s, now);
  if (main == null && !working) return null;
  return (
    <span
      className="mt-0.5 flex min-w-0 items-center gap-1.5"
      title={main != null ? canonicalPeopleLabel(s.people) : undefined}
    >
      {main != null && (
        <PersonAvatar
          name={main}
          variant={working ? "lime" : "idle"}
          size={22}
        />
      )}
      {working && (
        <span
          className="shrink-0 text-[11px] font-bold"
          style={{ color: "var(--working-ink)" }}
        >
          作業中
        </span>
      )}
    </span>
  );
}

// テスト用に公開（waitingDetail2028.test.tsx でサブタスク 0 件の
// 追加フォームの描画を確認する）。
export function SubtaskList({
  item,
  activityMap,
  now,
  hideAggregateHeader,
  expandableRows,
}: {
  item: Item;
  // 活動文の対応表。QueueDetail からの呼び出しでは持たないため
  // 任意（無いときは活動文を出さない。item 69 subtask 2045）。
  activityMap?: Map<string, string>;
  now: Date;
  // INBOX ステージ5（確定事項10）：案件詳細（ItemCard）の中では
  // 集計進捗は詳細上部の ItemDetailProgress が1か所だけ出すため、
  // ここでは見出し＋集計バーを出さず、区切り線の枠も詳細側に任せる。
  hideAggregateHeader?: boolean;
  // 【対応待ち詳細・subtask 2028、くろにゃん処方②／subtask 2042
  // で改訂／item 69 subtask 1881、W3 で再改訂】行レイアウト自体は
  // subtask 2042 の処方で全呼び出しに統一し、W3 でさらに整理した
  // （状態の印＋タイトル＋担当アイコン、操作は各行の「…」、
  // チェック操作・グリップ・▲▼・追加欄は編集モードだけ）。この
  // フラグは対応待ち詳細だけの差分（追加フォームの横いっぱい変種
  // と、完了畳みトグルの点線なし）に使う。
  expandableRows?: boolean;
}) {
  const queryClient = useQueryClient();
  const groups = useActionGroups();
  const [draft, setDraft] = useState("");
  // 空のまま追加しようとしたときの理由表示（黙って弾かない）。
  const [draftError, setDraftError] = useState<string | null>(null);
  const [draftPriority, setDraftPriority] = useState("");
  const [draftActionId, setDraftActionId] = useState("");
  const [draftPeople, setDraftPeople] = useState("");
  const [draftStart, setDraftStart] = useState("");
  // 先頭側挿入（front）の明示選択（2026-11-21、再レビュー指摘対応）：
  // 開始日時を入れただけで front を自動送信しない。本人がチェック
  // した場合だけ送る。
  const [draftInsertFront, setDraftInsertFront] = useState(false);
  const [draftEnd, setDraftEnd] = useState("");
  const [draftEstStart, setDraftEstStart] = useState("");
  const [draftEstEnd, setDraftEstEnd] = useState("");
  // 追加フォームの詳細欄（担当・優先度・アクション・日時）は既定で
  // 折りたたみ。タイトル＋追加だけを常時見せて行を軽くする。
  const [draftDetail, setDraftDetail] = useState(false);
  // 完了したサブタスクは件数に関わらず既定で畳む（item 69 subtask
  // 2045、ディベート統合案）。一覧の下の静かな1行で開閉
  // し、開いたときだけ完了分の行を並べる。2026-11-18 の「10件未
  // 満は常に表示」は統合案で置き換える（記録に明記）。
  const [showDone, setShowDone] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  // 【subtask 2042、くろにゃんレイアウト処方】操作の下段を開いて
  // いるサブタスク行の id。開くのは一度に1行だけ（subtask 2028 の
  // 処方②の集合管理から変更）。
  const [openRowId, setOpenRowId] = useState<number | null>(null);
  // 【item 69 subtask 1881、W3】編集モード。見出し右の「編集」
  // を押した間だけチェック操作・グリップ・▲▼・追加欄を出し、
  // 行タップの展開は止める。「完了」で通常表示へ戻す。旧名は
  // 並べ替えモード（subtask 2042）で、W3 で編集モードへ拡張した
  // （チェックと追加もこの中に閉じ込める）。
  const [editMode, setEditMode] = useState(false);
  // 【subtask 2042】削除の確認を出している行の id。削除は右端に
  // 離したうえで、押してすぐ消さず確認を挟む。
  // 【item 69 subtask 1881、W3】確認は各行の「…」メニューの中で出す。
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(
    null,
  );
  // 【item 69 subtask 1881、W3】行の「…」メニューを開いている
  // サブタスク行の id。開くのは一度に1行だけ。メニューにコピー／
  // 編集／削除をまとめる（行タップの展開には置かない）。
  const [menuRowId, setMenuRowId] = useState<number | null>(null);
  // メニュー内のコピー結果（「コピーしました」の表示用）。
  const [menuCopied, setMenuCopied] = useState(false);
  const menuCopyTimerRef = useRef<number | null>(null);
  // 【item 69 subtask 2216、W3レビュー指摘#1】コピー後の1.2秒タイマーの
  // クリア。タイマーが残っていると、コピー押下から1.2秒以内に別行の
  // 「…」メニューを開いたときに前のタイマーが発火して setMenuRowId(null)
  // が走り、開いたばかりのメニューが閉じてしまう。メニューを閉じる
  // 導線はすべてこのクリアを通す（タイマー発火そのものはコピー直後の
  // 自動クローズなので残す）。
  function clearMenuCopyTimer() {
    if (menuCopyTimerRef.current != null) {
      window.clearTimeout(menuCopyTimerRef.current);
      menuCopyTimerRef.current = null;
    }
  }
  // アンマウント時にタイマーを止める（発火後の setMenuRowId／
  // setMenuCopied が残らないようにする）。
  useEffect(() => {
    return () => clearMenuCopyTimer();
  }, []);
  // 【subtask 2042】追加フォームの開閉。追加は一覧末尾の「＋追加」
  // から開く（中に「詳細」も残す）。
  const [addOpen, setAddOpen] = useState(false);
  const [editText, setEditText] = useState("");
  // 名前を空にして保存しようとしたときの理由表示（黙って閉じない）。
  const [editTitleError, setEditTitleError] = useState<string | null>(null);
  const [editPeople, setEditPeople] = useState("");
  const [editStart, setEditStart] = useState("");
  // 編集でも先頭側挿入（front）は明示選択だけを送る（追加と同じ）。
  const [editInsertFront, setEditInsertFront] = useState(false);
  const [editEnd, setEditEnd] = useState("");
  const [editEstStart, setEditEstStart] = useState("");
  const [editEstEnd, setEditEstEnd] = useState("");
  const [editPriority, setEditPriority] = useState("");
  const [editActionId, setEditActionId] = useState("");
  const [editRoute, setEditRoute] = useState("");
  const [editAttempts, setEditAttempts] = useState("1");
  const [editProgress, setEditProgress] = useState("");
  const [editEstMinutes, setEditEstMinutes] = useState("");
  const [editDoneCount, setEditDoneCount] = useState("");
  const [editTotalCount, setEditTotalCount] = useState("");
  const [editIsReturned, setEditIsReturned] = useState(false);
  // 宿題フラグの編集値（item 139 subtask 1019）。
  const [editIsHomework, setEditIsHomework] = useState(false);
  const [editFirstPass, setEditFirstPass] = useState("");
  const [editFailureCause, setEditFailureCause] = useState("");
  const [editRecovery, setEditRecovery] = useState("");
  const [editOutcome, setEditOutcome] = useState("");
  const [editRecoveryDetail, setEditRecoveryDetail] = useState("");
  // 詳しい中身は listSummary に載らない（ポーリング軽量化の方針）ため、
  // 編集フォームを開いたときだけ getFailureRecords で既存値を引く。
  // ユーザーが入力を始めたら、取得値で上書きしない。取得値の反映は
  // 編集セッションにつき最初の1回だけ（editDetailLoadedRef）：開いた
  // 後に別経路で値が変わっても、再取得した最新値でフォームや差分の
  // 基準を書き換えない（2026-11-18、Codex先生の再レビュー対応）。
  const editDetailDirty = useRef(false);
  const editDetailLoadedRef = useRef(false);
  // 差分の比較先は「編集を開いた時点の値」で固定する（2026-11-18、
  // Codex先生の再々レビュー対応）。編集ボタン押下時に、フォームへ
  // 流し込んだのと同じ正規化でスナップショットを取る。submitRename
  // は保存時点の最新行ではなくこのスナップショットと比べるため、
  // 開いた後に別操作で変わった項目（例：終了日時が記録された）は、
  // 利用者がその欄を触っていない限り差分に入らず送信されない。
  const editBaselineRef = useRef<{
    id: number;
    values: Record<string, unknown>;
  } | null>(null);
  const demoMode = useDemoMode();
  const failureRecordsQuery = useQuery({
    queryKey: ["failure-records"],
    queryFn: async () =>
      await withActionTimeout(
        api.getFailureRecords({}),
        READ_ACTION_TIMEOUT_MS,
      ),
    enabled: editingId != null && !demoMode,
    // useFailureRecords と同じ queryKey を共有するため、再試行設定も
    // 揃える（subtask 624）。
    retry: DETAIL_QUERY_RETRY,
    retryDelay: detailQueryRetryDelay,
  });
  useEffect(() => {
    if (
      editingId == null ||
      editDetailDirty.current ||
      editDetailLoadedRef.current
    )
      return;
    const entry = failureRecordsQuery.data?.entries.find(
      (e) => e.subtask.id === editingId,
    );
    if (entry) {
      const detail = entry.subtask.recovery_detail ?? "";
      setEditRecoveryDetail(detail);
      editDetailLoadedRef.current = true;
      // 反映した値を差分の基準（開いた時点の値）にも同期する。基準側
      // がサマリ由来の null のままだと、触っていないのに詳細だけが
      // 差分に入ってしまうため、フォームに流し込んだ値で基準を確定
      // させる。以後の再取得では基準もフォームも書き換えない。
      if (editBaselineRef.current?.id === editingId) {
        editBaselineRef.current.values.recovery_detail = detail || null;
      }
    }
  }, [failureRecordsQuery.data, editingId]);
  // 「キューの先頭側に入れて着手する」のチェックは、編集セッション
  // ごとに初期化する（2026-11-21、再々審査 高3）：編集を開く・取り
  // 消す・保存するたびに editingId が変わるため、その変化で必ず未
  // チェックへ戻す。以前は保存成功時にしか戻しておらず、サブタスク
  // A でチェックして編集を取り消したあと、B の開始日時を保存すると
  // A で選んだ front が B の着手に付いて送られていた。なお、この
  // チェック欄自体は「順位なし・ステータスなし」の案件でだけ表示
  // される（編集フォーム側の表示条件）。順位なしでも完了案件
  // （status="完了"）では出ないことは、その条件で担保されている。
  useEffect(() => {
    setEditInsertFront(false);
  }, [editingId]);
  // 完了操作で失敗記録パネルを出しているサブタスクの id。対象は
  // 共用ストア（failurePanelStore）で持ち、自分の案件に属する
  // open だけを対象として導出する（行内詳細と右ペインで共用し、
  // 別案件の対象が残って並べ替えを塞ぐ事故を防ぐ）。
  // 対象が現在も未完了で存在する場合だけを有効な対象とする
  // （2026-11-21、第3回再審査 中3）：再取得で対象が完了・削除され
  // ると、パネルは s.done の条件で消えるのに、ストアの open が残っ
  // てドラッグ制限だけが残り続けた。パネルとドラッグ制限の両方で
  // 同じ有効な対象を使う。
  const failureOpen = useFailurePanelOpen();
  const skipPendingIds = useFailureSkipPending();
  const recordPendingIds = useFailureRecordPending();
  const rawPendingDoneId =
    failureOpen && failureOpen.itemId === item.id
      ? failureOpen.subtaskId
      : null;
  const pendingDoneId =
    rawPendingDoneId != null &&
    item.subtasks.some((s) => s.id === rawPendingDoneId && !s.done)
      ? rawPendingDoneId
      : null;
  // 対象が完了・削除されたら、ストアの開きっぱなしの対象も閉じる
  // （2026-11-21、第3回再審査 中3）：再取得で対象が消えた後も open
  // が残ると、対象を未完了へ戻したときに古い下書き付きのパネルが
  // いきなり開いてしまう。
  useEffect(() => {
    if (rawPendingDoneId != null && pendingDoneId == null) {
      closeFailurePanelFor(rawPendingDoneId);
    }
  }, [rawPendingDoneId, pendingDoneId]);
  // 【subtask 2042、統合案の排他】失敗記録パネルが開いたら、開いて
  // いた行のインライン展開は閉じる（パネルと展開を同時に開かない）。
  useEffect(() => {
    if (pendingDoneId != null) {
      setOpenRowId(null);
      setConfirmDeleteId(null);
    }
  }, [pendingDoneId]);
  const invalidate = () =>
    void queryClient.invalidateQueries({ queryKey: ["items"] });

  const toggle = useMutation({
    mutationFn: async (v: { id: number; done: boolean }) =>
      await api.updateSubtask(v),
    onSuccess: (_data, v) => {
      // 「記録せず完了」の成功処理はフック側で行う（2026-11-21、第3回
      // 再審査 中3）：呼び出し個別の onSuccess は、幅をまたいで元の
      // 詳細画面が外れると実行されない（TanStack Query はリスナーが
      // 無くなった observer の個別 onSuccess を呼ばない）。フック側の
      // onSuccess は mutation 自身に保存され、外れた後も実行される。
      // 対象IDを照合してから閉じる（その間に別案件のパネルが開いて
      // いたら閉じない）。通常のチェックボックス操作ではパネル・下書
      // きが無ければ何もしない。
      closeFailurePanelFor(v.id);
      clearFailureDraft(v.id);
      invalidate();
    },
    onSettled: (_data, _error, v) => {
      // 送信中の共有表示は成功・失敗のどちらでも下ろす。
      clearFailureSkipPendingFor(v.id);
    },
  });
  // 失敗記録つきで完了する（パネルの「記録して完了」）。
  const completeWithRecord = useMutation({
    mutationFn: async (v: { id: number } & FailureRecord) =>
      await api.updateSubtask({
        id: v.id,
        done: true,
        first_pass: v.first_pass,
        failure_cause:
          v.failure_cause === undefined
            ? undefined
            : (v.failure_cause as (typeof FAILURE_CAUSES)[number] | null),
        recovery_method:
          v.recovery_method === undefined
            ? undefined
            : (v.recovery_method as (typeof RECOVERY_METHODS)[number] | null),
        failure_outcome:
          v.failure_outcome === undefined
            ? undefined
            : (v.failure_outcome as (typeof FAILURE_OUTCOMES)[number] | null),
        recovery_detail: v.recovery_detail,
      }),
    onSuccess: (_data, v) => {
      // 閉じる対象はこの完了のサブタスクだけに照合する（2026-11-21、
      // 再々審査の中指摘）：応答が遅れて返った間に別案件のパネルが
      // 開いていたら、そちらは閉じない。
      closeFailurePanelFor(v.id);
      clearFailureDraft(v.id);
      invalidate();
    },
    onSettled: (_data, _error, v) => {
      // 「記録して完了」の送信中の共有表示は成功・失敗のどちらでも
      // 下ろす（第5回向け指摘3）。
      clearFailureRecordPendingFor(v.id);
    },
  });
  const add = useMutation({
    mutationFn: async (v: {
      title: string;
      people: string | null;
      priority: Priority | null;
      action_id: number | null;
      start_at: string | null;
      end_at: string | null;
      est_start_at: string | null;
      est_end_at: string | null;
      insert_front: boolean;
    }) =>
      await api.createSubtask({
        item_id: item.id,
        title: v.title,
        people: v.people,
        priority: v.priority,
        action_id: v.action_id,
        start_at: v.start_at,
        end_at: v.end_at,
        est_start_at: v.est_start_at,
        est_end_at: v.est_end_at,
        // 着手モード（2026-11-21、着手2モード化＋再レビュー指摘で
        // 明示選択化）：「先頭側に入れて着手」（front）は、本人が
        // フォームでチェックした場合だけ送る。開始日時を入れただ
        // けでは送らない（以前は自動で送っていた）。順位あり・
        // 対応待ち等の案件ではサーバー側で無視される。
        mode: v.start_at != null && v.insert_front ? "front" : undefined,
      }),
    onSuccess: (data) => {
      setDraft("");
      setDraftPriority("");
      setDraftActionId("");
      setDraftPeople("");
      setDraftStart("");
      setDraftInsertFront(false);
      setDraftEnd("");
      setDraftEstStart("");
      setDraftEstEnd("");
      // 確認サブタスクの掲載結果（item 139 subtask 1324、中1）：
      // 保存は成功でも対応待ち一覧へ載せられなかった場合は、そ
      // の理由と対処をフォームのそばに出す。従来は応答を読まず
      // に閉じていたため、本当の衝突が画面から分からなかった。
      const surfaceMessage = data.waiting_surface?.message ?? null;
      setDraftError(surfaceMessage);
      // 【subtask 2042 差し戻し修正】追加できたらフォームは
      // 閉じる（開きっぱなしにしない）。ただし掲載できなかった
      // 理由（surfaceMessage）がある時は、理由がフォームのそば
      // に出ているので開いたままにする（rename の衝突時の扱い
      // と同じ）。
      if (!surfaceMessage) setAddOpen(false);
      invalidate();
    },
    // 固定や競合で拒否された理由はフォームのそばに出す。
    onError: (e) => {
      setDraftError(
        e instanceof Error ? e.message : "追加できませんでした",
      );
    },
  });
  const rename = useMutation({
    // 部分更新：submitRename が「実際に変わった項目だけ」を詰めて
    // 渡すので、全項目 optional（id のみ必須）。
    mutationFn: async (v: {
      id: number;
      title?: string;
      people?: string | null;
      priority?: Priority | null;
      action_id?: number | null;
      start_at?: string | null;
      end_at?: string | null;
      est_start_at?: string | null;
      est_end_at?: string | null;
      route?: "直接" | "サブエージェント" | "ブラウザ" | "ぴーたん" | null;
      attempts?: number;
      progress_pct?: number | null;
      est_minutes?: number | null;
      progress_done_count?: number | null;
      progress_total_count?: number | null;
      is_returned?: boolean;
      is_homework?: boolean;
      first_pass?: boolean | null;
      failure_cause?: (typeof FAILURE_CAUSES)[number] | null;
      recovery_method?: (typeof RECOVERY_METHODS)[number] | null;
      failure_outcome?: (typeof FAILURE_OUTCOMES)[number] | null;
      recovery_detail?: string | null;
      // サーバーへは送らない画面側の選択（下の mode に変換する）。
      insert_front?: boolean;
    }) => {
      const { insert_front, ...rest } = v;
      return await api.updateSubtask({
        ...rest,
        // 着手モード（2026-11-21、着手2モード化＋再レビュー指摘で
        // 明示選択化）：「先頭側に入れて着手」（front）は編集でも
        // 本人がチェックした場合だけ送る。開始日時を含んでいても
        // 自動では送らない。開始遷移でない保存や、順位あり・対応
        // 待ち等の案件ではサーバー側で無視される。
        mode:
          rest.start_at != null && insert_front ? "front" : undefined,
      });
    },
    onSuccess: (data) => {
      // 確認サブタスクの掲載結果（item 139 subtask 1324、中1）：
      // 衝突（対応待ち一覧へ載せられなかった）場合はフォームを
      // 閉じず、理由と対処を編集フォーム内に出す。従来は応答を
      // 読まずに閉じていたため、本当の衝突が画面から分からな
      // かった。衝突でない保存は従来どおり閉じる。
      const surface = data.waiting_surface ?? null;
      if (surface && (surface.conflict || surface.message)) {
        setEditTitleError(
          surface.message ??
            "確認サブタスクを対応待ち一覧へ載せられませんでした",
        );
        invalidate();
        return;
      }
      setEditingId(null);
      setEditInsertFront(false);
      invalidate();
    },
    // 固定や競合で拒否された理由は編集フォームに出す（開いたまま）。
    onError: (e) => {
      setEditTitleError(
        e instanceof Error
          ? `保存できませんでした：${e.message}`
          : "保存できませんでした",
      );
    },
  });
  const remove = useMutation({
    mutationFn: async (id: number) => await api.deleteSubtask({ id }),
    onSuccess: invalidate,
  });
  // 並べ替え（guide45＋ドラッグ）：▲▼とドラッグの保存・並び計算・
  // 状態は useSubtaskReorder に集約（QueueDetail と共用）。完了分が
  // 畳まれて見えていないときも、保存する並びは未完了分だけなので
  // 裏側の完了分には影響しない。編集中・失敗記録パネル表示中は
  // ドラッグを開始できない。
  const {
    orderedSubs: subs,
    displaySubs,
    reorderPending,
    reorderError,
    dragHandleDisabled,
    moveSub,
    subMoveDisabled,
    rowRef,
    rowStyle,
    handlePropsFor,
  } = useSubtaskReorder({
    itemId: item.id,
    subs: item.subtasks,
    dragBlocked: editingId != null || pendingDoneId != null,
  });
  const doneCount = subs.filter((s) => s.done).length;
  const doneSubs = subs.filter((s) => s.done);
  // 【item 69 subtask 2045、ディベート統合案】完了分は件数に関わ
  // らず既定で畳み、「＋追加」の下の静かな1行で開閉する（2026-11-18
  // の「10件未満は常に表示」は統合案で置き換える。記録に明記）。
  // ドラッグ中・保存待ちの間は displaySubs（開始時固定／プレビュー
  // 順）で描く。
  const unfinishedDisplaySubs = displaySubs.filter((s) => !s.done);
  const doneDisplaySubs = displaySubs.filter((s) => s.done);
  // 【item 69 subtask 1881、W3】見出し右の「編集」ボタン。
  // チェック操作・グリップ・▲▼・追加欄は編集モードの間だけ出す
  // ため、ボタン自体は件数に関わらず出す（未完了1件でも0件でも、
  // チェックや追加に入る導線として要る。旧・並べ替えボタンは未完了
  // 2件以上でしか出なかった）。編集中も出さない（モードへ入れない）。
  // 失敗記録パネル表示中はボタン自体を出さない（排他：パネルを出し
  // たまま編集モードへ入るのを防ぐ）。
  // 【item 69 subtask 2045、ディベート統合案】見出し行は「小数字
  // ＋編集ボタン、すぐ下に細バー」（ItemDetailProgress の
  // actions）に寄せる。見出しを出さない呼び出し
  // （hideAggregateHeader：対応待ち詳細）では、同じボタンを右寄
  // せで単独表示する（見出しへ寄せた際に消えていたのを復帰）。
  const editButton =
    editingId == null && pendingDoneId == null ? (
      <button
        type="button"
        aria-expanded={editMode}
        aria-label={
          editMode ? "サブタスクの編集を終える" : "サブタスクの編集を始める"
        }
        onClick={() => {
          setEditMode((v) => !v);
          setOpenRowId(null);
          clearMenuCopyTimer();
          setMenuRowId(null);
          setConfirmDeleteId(null);
          // 編集モードを抜けるときは追加フォームも閉じる（追加欄は
          // 編集モードの中だけのもの。開いたまま残さない）。
          if (editMode) setAddOpen(false);
        }}
        className="inline-flex min-h-11 items-center rounded-md px-2 py-1.5 text-xs font-bold text-[var(--dim)]"
      >
        {editMode ? "完了" : "編集"}
      </button>
    ) : null;

  // 【subtask 2028、処方②】行のタイトルに付く補足表示（作業中・
  // 進行中・担当・優先度・期間・経路・活動文など）。従来はタイトル
  // span の中に直書きしていたが、展開式の行では下段へ移すため
  // ここへ切り出す。中身・条件は従来どおり（情報は落とさない）。
  function subMeta(s: Subtask) {
    return (
      <>
                  {/* 作業中の表示は subtask 2042・統合案でタイトル下の
                      「顔＋名前」行へ一本化した（緑リング＋「作業中」
                      文字だけ、緑点は付けない）。ここには出さない。 */}
                  {(() => {
                    const sEff = subtaskEffectiveStatus(s, now);
                    return sEff === "進行中" ? (
                      <span
                        className="ml-1.5 align-middle text-[11px] font-bold"
                        style={{
                          // 「進行中」は開始日時ベース（中断中にも出る）
                          // ため実稼働の緑ではなく専用の開始済み色にする
                          // （段1レビュー指摘3）。
                          color: "var(--started)",
                          textDecoration: "none",
                        }}
                      >
                        進行中
                      </span>
                    ) : null;
                  })()}
                  {/* 担当名は subtask 2042 の処方でタイトル下の
                      「顔＋名前」行へ移したため、ここには出さない
                      （同じ名前を2か所に出さない）。 */}
                  <span className="ml-1.5 inline-flex align-middle" style={{ textDecoration: "none" }}>
                    <PriorityText priority={s.priority} small />
                  </span>
                  {(() => {
                    const g = s.action_id != null ? groups.find((x) => x.id === s.action_id) : undefined;
                    if (!g) return null;
                    return (
                      <span className="ml-1.5 inline-flex align-middle" style={{ textDecoration: "none" }}>
                        <ActionText group={g} small />
                      </span>
                    );
                  })()}
                  {(() => {
                    const eff = subtaskEffectivePriority(item, s, groups);
                    if (!eff || eff === s.priority) return null;
                    return (
                      <span className="ml-1.5 align-middle text-[11px] font-bold" style={{ color: "var(--dim)", textDecoration: "none" }}>
                        実効：{eff}
                      </span>
                    );
                  })()}
                  {s.start_at ? (
                    <span
                      className="ml-1.5 align-middle text-xs font-medium"
                      style={{ color: "var(--dim)", textDecoration: "none" }}
                    >
                      {subtaskRangeLabel(s)}
                    </span>
                  ) : s.est_start_at ? (
                    <span
                      className="ml-1.5 align-middle text-xs font-medium"
                      style={{ color: "var(--dim)", textDecoration: "none" }}
                    >
                      {subtaskRangeLabel({
                        start_at: s.est_start_at,
                        end_at: s.est_end_at,
                      })}
                      （推定）
                    </span>
                  ) : null}
                  {(() => {
                    const label = doneAtLabel(s);
                    if (!label) return null;
                    return (
                      <span
                        className="ml-1.5 align-middle text-[11px] font-medium"
                        style={{ color: "var(--dim)", textDecoration: "none" }}
                      >
                        {label}
                      </span>
                    );
                  })()}
                  {(s.route != null ||
                    s.attempts !== 1 ||
                    s.first_pass != null ||
                    s.failure_cause != null ||
                    s.recovery_method != null ||
                    s.failure_outcome != null) && (
                    <span
                      className="ml-1.5 align-middle text-[11px]"
                      style={{ color: "var(--dim)", textDecoration: "none" }}
                    >
                      {[
                        s.route != null ? `経路：${s.route}` : null,
                        s.attempts !== 1 ? `試行${s.attempts}回` : null,
                        s.first_pass != null
                          ? s.first_pass
                            ? "初回成功"
                            : "初回失敗"
                          : null,
                        s.failure_cause != null
                          ? `原因：${s.failure_cause}`
                          : null,
                        s.recovery_method != null
                          ? `リカバリ：${s.recovery_method}`
                          : null,
                        s.failure_outcome != null
                          ? `結果：${s.failure_outcome}`
                          : null,
                      ]
                        .filter((x) => x != null)
                        .join("・")}
                    </span>
                  )}
                  {(() => {
                    // 活動文は主担当のものだけを見る。副担当として
                    // 名前が挙がっているだけでは、その人の活動文を
                    // この行に付けない（状態判定は主担当基準）。
                    const { main } = parsePeople(s.people);
                    const act = main ? activityMap?.get(main) : undefined;
                    // その人の活動文は、このサブタスク自身か親案件に
                    // 言及している行にだけ出す。無関係な行にまで同じ
                    // 活動文が機械的に付くと、その行の作業をしている
                    // ように見えてしまうため。完了済みの行にも付けない
                    // （終わった行に「今日の予定」が付くと誤解を招く）。
                    if (!act || s.done) return null;
                    const mentionsSelf = act.includes(s.title);
                    if (!mentionsSelf && !act.includes(item.title))
                      return null;
                    if (!mentionsSelf) {
                      // 親案件への言及だけの場合は、そのサブタスクの
                      // 期間が今日にかかる行にだけ出す（未来の行まで
                      // 「いま作業中」に見せないため）。
                      const own = subtaskOwnRange(s);
                      if (!own) return null;
                      const todayStartMs = startOfDay(now).getTime();
                      if (
                        own.start.getTime() >= todayStartMs + DAY_MS ||
                        own.end.getTime() < todayStartMs
                      )
                        return null;
                    }
                    return (
                      <span
                        className="ml-1.5 align-middle text-xs"
                        style={{ color: "var(--dim)", textDecoration: "none" }}
                      >
                        {act}
                      </span>
                    );
                  })()}
      </>
    );
  }

  // 【subtask 2042、くろにゃんレイアウト処方】行の下段の開閉を
  // 切り替える。開くのは一度に1行だけ（別の行を開くと前の行は
  // 閉じる）。行を閉じたら削除の確認も畳む。
  // 【subtask 2042、統合案の排他】失敗記録パネル表示中は開かない
  // （編集モード中はタイトルがボタンでなくなるため、そもそも
  // 押せない）。
  // 【item 69 subtask 1881、W3】下段を開くときは「…」メニューを
  // 閉じる（補足表示とメニューを同時に開かない）。
  function toggleRowOpen(id: number) {
    if (pendingDoneId != null) return;
    setOpenRowId((prev) => (prev === id ? null : id));
    clearMenuCopyTimer();
    setMenuRowId(null);
    setConfirmDeleteId(null);
  }

  // 【subtask 2028、処方②】編集フォームを開く（従来は編集ボタンの
  // onClick に直書き。展開式の行の下段ボタンと共用するため切り出す）。
  function startEditing(s: Subtask) {
                    setEditingId(s.id);
                    setEditTitleError(null);
                    setEditText(s.title);
                    setEditPriority(s.priority ?? "");
                    setEditActionId(s.action_id != null ? String(s.action_id) : "");
                    setEditPeople(peopleEditText(s.people));
                    setEditStart(s.start_at ?? "");
                    setEditEnd(s.end_at ?? "");
                    setEditEstStart(s.est_start_at ?? "");
                    setEditEstEnd(s.est_end_at ?? "");
                    setEditRoute(s.route ?? "");
                    setEditAttempts(String(s.attempts));
                    setEditProgress(
                      s.progress_pct != null ? String(s.progress_pct) : "",
                    );
                    setEditEstMinutes(
                      s.est_minutes != null ? String(s.est_minutes) : "",
                    );
                    setEditDoneCount(
                      s.progress_done_count != null
                        ? String(s.progress_done_count)
                        : "",
                    );
                    setEditTotalCount(
                      s.progress_total_count != null
                        ? String(s.progress_total_count)
                        : "",
                    );
                    setEditIsReturned(s.is_returned ?? false);
                    setEditIsHomework(s.is_homework ?? false);
                    setEditFirstPass(
                      s.first_pass == null ? "" : s.first_pass ? "yes" : "no",
                    );
                    setEditFailureCause(s.failure_cause ?? "");
                    setEditRecovery(s.recovery_method ?? "");
                    setEditOutcome(s.failure_outcome ?? "");
                    setEditRecoveryDetail(s.recovery_detail ?? "");
                    editDetailDirty.current = false;
                    editDetailLoadedRef.current = false;
                    // 差分の比較先（開いた時点の値）を固定する。
                    // 正規化は submitRename の初期値構築とそろえる。
                    // 詳しい中身はサマリでは null に落ちているため、
                    // ここでは null で仮置きし、開いた直後の非同期
                    // 取得でフォームへ反映するタイミングで基準側にも
                    // 同じ値を同期する（useEffect 側）。
                    editBaselineRef.current = {
                      id: s.id,
                      values: {
                        title: s.title,
                        people: peopleEditText(s.people).trim() || null,
                        priority: s.priority ?? null,
                        action_id: s.action_id ?? null,
                        start_at: s.start_at ?? null,
                        end_at: s.end_at ?? null,
                        est_start_at: s.est_start_at ?? null,
                        est_end_at: s.est_end_at ?? null,
                        route: s.route ?? null,
                        attempts: s.attempts,
                        progress_pct: s.progress_pct ?? null,
                        est_minutes: s.est_minutes ?? null,
                        progress_done_count: s.progress_done_count ?? null,
                        progress_total_count: s.progress_total_count ?? null,
                        is_returned: s.is_returned ?? false,
                        is_homework: s.is_homework ?? false,
                        first_pass: s.first_pass ?? null,
                        failure_cause: s.failure_cause ?? null,
                        recovery_method: s.recovery_method ?? null,
                        failure_outcome: s.failure_outcome ?? null,
                        recovery_detail: s.recovery_detail ?? null,
                      },
                    };
  }

  function submitAdd(e: FormEvent) {
    e.preventDefault();
    const t = draft.trim();
    if (!t) {
      // 空のままでは追加しない。黙って弾かず、理由を欄のそばに出す。
      setDraftError("サブタスク名を入力してください");
      return;
    }
    setDraftError(null);
    add.mutate({
        title: t,
        people: draftPeople.trim() || null,
        priority: (draftPriority === "高" || draftPriority === "中" || draftPriority === "低" ? draftPriority : null) as Priority | null,
        action_id: draftActionId ? Number(draftActionId) : null,
        start_at: draftStart || null,
        end_at: draftEnd || null,
        est_start_at: draftEstStart || null,
        est_end_at: draftEstEnd || null,
        insert_front: draftInsertFront,
      });
  }
  function submitRename(id: number) {
    const t = editText.trim();
    if (t) {
      setEditTitleError(null);
      const fpValue =
        editFirstPass === "yes"
          ? true
          : editFirstPass === "no"
            ? false
            : null;
      const existing = subs.find((x) => x.id === id);
      // 部分更新（2026-11-18、Codex先生の再レビュー対応）：案件
      // フォームと同じく、編集開始時点の値から実際に変わった項目
      // だけを送る。以前は全項目を毎回送っていたため、終了欄が空の
      // 保存では end_at: null が毎回飛び、サーバー側の end_at ⇔ done
      // 連動で「チェックボックスで完了にした行のタイトルを直すだけ
      // で未完了に戻る」回帰が起きた。終了欄を触っていない保存では
      // end_at 自体を送らない（サーバー側も、end_at が保存前の値と
      // 変わっていない場合は done を変更しないよう合わせてある）。
      // 比較先は「編集を開いた時点の値」（editBaselineRef）に固定
      // する（2026-11-18、Codex先生の再々レビュー対応）：以前は
      // 保存時点の最新行から初期値を作り直していたため、終了欄が
      // 空の状態で編集を開いた後に別操作で終了日時が記録されると、
      // フォームの空欄との差分として end_at: null が送られ、完了が
      // 取り消されていた。開いた後に外部で変わった項目は、利用者が
      // 触っていない限り差分に入らない。スナップショットが無い
      // 場合だけ、従来どおり保存時点の行から初期値を作る。
      const baseline =
        editBaselineRef.current?.id === id
          ? editBaselineRef.current.values
          : null;
      type RenameVars = Parameters<typeof rename.mutate>[0];
      const full: Omit<RenameVars, "id"> = {
        title: t,
        people: editPeople.trim() || null,
        priority: (editPriority === "高" || editPriority === "中" || editPriority === "低" ? editPriority : null) as Priority | null,
        action_id: editActionId ? Number(editActionId) : null,
        start_at: editStart || null,
        end_at: editEnd || null,
        est_start_at: editEstStart || null,
        est_end_at: editEstEnd || null,
        route:
          editRoute === "直接" ||
          editRoute === "サブエージェント" ||
          editRoute === "ブラウザ" ||
          editRoute === "ぴーたん"
            ? editRoute
            : null,
        attempts: Math.max(1, Math.floor(Number(editAttempts)) || 1),
        progress_pct:
          editProgress.trim() === ""
            ? null
            : Math.min(
                100,
                Math.max(0, Math.floor(Number(editProgress)) || 0),
              ),
        est_minutes:
          editEstMinutes.trim() === "" || !(Number(editEstMinutes) > 0)
            ? null
            : Number(editEstMinutes),
        progress_done_count:
          editDoneCount.trim() === ""
            ? null
            : Math.max(0, Math.floor(Number(editDoneCount)) || 0),
        progress_total_count:
          editTotalCount.trim() === ""
            ? null
            : Math.max(0, Math.floor(Number(editTotalCount)) || 0),
        is_returned: editIsReturned,
        is_homework: editIsHomework,
        first_pass: fpValue,
        // 失敗記録は初回失敗のときだけ編集欄から書く。それ以外の
        // ときは既存値をそのまま送って消さない（後からの再分類用）。
        // 差分方式では既存値＝初期値になるため、結果として送られず
        // サーバー側で保持される。既存値の出所は比較先と完全に一致
        // させる：スナップショットがあるときは、その値が null でも
        // スナップショットの値をそのまま使う（2026-11-18、Codex
        // 先生の再レビュー対応）。以前は `baseline?.x ?? existing?.x`
        // と書いていたため、開いた時点で null の項目は保存時点の
        // 最新行の値で補完されて差分に入り、開いた後に別経路で記録
        // された新しい値を、タイトルだけの保存で古い値へ戻せて
        // しまった。最新行へのフォールバックはスナップショットが
        // 無い場合だけに限る。
        failure_cause:
          fpValue === false
            ? ((editFailureCause || null) as
                | (typeof FAILURE_CAUSES)[number]
                | null)
            : (((baseline
                ? baseline.failure_cause
                : existing?.failure_cause) ?? null) as
                | (typeof FAILURE_CAUSES)[number]
                | null),
        recovery_method:
          fpValue === false
            ? ((editRecovery || null) as
                | (typeof RECOVERY_METHODS)[number]
                | null)
            : (((baseline
                ? baseline.recovery_method
                : existing?.recovery_method) ?? null) as
                | (typeof RECOVERY_METHODS)[number]
                | null),
        failure_outcome:
          fpValue === false
            ? ((editOutcome || null) as
                | (typeof FAILURE_OUTCOMES)[number]
                | null)
            : (((baseline
                ? baseline.failure_outcome
                : existing?.failure_outcome) ?? null) as
                | (typeof FAILURE_OUTCOMES)[number]
                | null),
        // 詳しい中身は初回失敗のときだけ編集欄から書く。それ以外の
        // ときは送らない（undefined＝サーバー側で変更しない）。サマリ
        // 経由の行は recovery_detail が null に落ちているため、既存値を
        // そのまま送り返すと消してしまう。
        // さらに、詳細欄を実際に触った（変更した）ときだけ送る
        // （2026-11-18、Codex先生の実装レビュー指摘6）：比較基準は
        // 原文のまま、送信値だけ trim() していたため、前後に空白が
        // ある既存文はタイトルだけの編集でも「変わった」ことになり
        // 送信されてしまっていた。触っていない保存では送らない。
        recovery_detail:
          fpValue === false && editDetailDirty.current
            ? editRecoveryDetail.trim() || null
            : undefined,
        // 画面側の明示選択（サーバー項目ではない）。差分には常に
        // 載り、mutationFn が mode へ変換する。
        insert_front: editInsertFront,
      };
      // 比較先の初期値：開いた時点のスナップショットを正とする。
      // スナップショットが無い場合だけ、保存時点の行からフォーム
      // 初期化と同じ正規化で作る（従来の経路）。どちらも無い場合は
      // 差分を取れないので全項目を送る。
      // 詳しい中身の初期値もスナップショットを正とする。スナップ
      // ショットの値は、開いた直後の非同期取得でフォームへ反映した
      // 時点の値に同期済み（useEffect 側）。スナップショットがある
      // ときに保存時点の取得値や最新行で上書きすると、開いた後に
      // 別経路で変わった値が基準へ紛れ込むため、フォールバックは
      // スナップショットが無い場合だけに限る（サマリ経由の行は
      // recovery_detail が null に落ちているため、その場合だけ
      // getFailureRecords の取得値を優先する）。
      const initialDetail = baseline
        ? ((baseline.recovery_detail as string | null | undefined) ?? null)
        : (failureRecordsQuery.data?.entries.find((e) => e.subtask.id === id)
            ?.subtask.recovery_detail ??
          existing?.recovery_detail ??
          null);
      let initial: Record<string, unknown>;
      if (baseline) {
        initial = { ...baseline, recovery_detail: initialDetail };
      } else if (existing) {
        initial = {
          title: existing.title,
          people: peopleEditText(existing.people).trim() || null,
          priority: existing.priority ?? null,
          action_id: existing.action_id ?? null,
          start_at: existing.start_at ?? null,
          end_at: existing.end_at ?? null,
          est_start_at: existing.est_start_at ?? null,
          est_end_at: existing.est_end_at ?? null,
          route: existing.route ?? null,
          attempts: existing.attempts,
          progress_pct: existing.progress_pct ?? null,
          est_minutes: existing.est_minutes ?? null,
          progress_done_count: existing.progress_done_count ?? null,
          progress_total_count: existing.progress_total_count ?? null,
          is_returned: existing.is_returned ?? false,
          is_homework: existing.is_homework ?? false,
          first_pass: existing.first_pass ?? null,
          failure_cause: existing.failure_cause ?? null,
          recovery_method: existing.recovery_method ?? null,
          failure_outcome: existing.failure_outcome ?? null,
          recovery_detail: initialDetail,
        };
      } else {
        rename.mutate({ id, ...full });
        return;
      }
      const diff: Omit<RenameVars, "id"> = {};
      const diffWriter = diff as Record<string, unknown>;
      for (const key of Object.keys(full) as Array<keyof typeof full>) {
        const value = full[key];
        if (value === undefined) continue;
        if (value !== initial[key]) diffWriter[key] = value;
      }
      rename.mutate({ id, ...diff });
    } else {
      // 空の名前では保存しない。以前は黙って編集を閉じていたが、
      // 理由を編集欄のそばに出して開いたままにする。
      setEditTitleError("サブタスク名を入力してください");
    }
  }

  // 【item 69 subtask 2045、行描画は未完了リス
  // トと完了リストで共用する（完了は「＋追加」の下の静かな1行で
  // 畳み、開いたときだけ同じ行を並べる）。
  const renderSubtaskRow = (s: Subtask) => (
        <Fragment key={s.id}>
        <li
          ref={rowRef(s.id)}
          style={rowStyle(s.id)}
          className="flex flex-wrap items-start gap-x-2 gap-y-0 text-sm"
        >
          {/* 【item 69 subtask 1881、W3】左は44pxの欄。通常時は
              状態の印だけ（完了は✓、未完了は○。押しても何も起き
              ない表示）。編集モードの間だけ、その上にグリップ
              （動かせる行だけ）を出し、下にチェックを出す。編集中
              の行はグリップもチェックも出さない（従来の並べ替え
              モードと同じ）。残り全部を本文（タイトル＋担当アイ
              コン）に使う。 */}
          <div className="flex w-11 shrink-0 flex-col items-center self-stretch">
            {editMode ? (
              <>
                {subtaskHandleVisible({
                  done: s.done,
                  isEditing: editingId === s.id,
                  dragDisabled: dragHandleDisabled,
                }) ? (
                  <div
                    role="button"
                    aria-label={`サブタスク「${s.title}」を掴んで並べ替え`}
                    title="掴んで並べ替え"
                    {...handlePropsFor(s)}
                    className={SUBTASK_HANDLE_CLASS}
                  >
                    ⠿
                  </div>
                ) : (
                  <span
                    aria-hidden="true"
                    className={SUBTASK_HANDLE_PLACEHOLDER_CLASS}
                  />
                )}
                {editingId !== s.id && (
                  <label className="flex min-h-11 w-11 cursor-pointer items-center justify-center">
                    <input
                      type="checkbox"
                      checked={s.done}
                      aria-label={`サブタスク「${s.title}」を${s.done ? "未完了に" : "完了に"}する`}
                      onChange={(e) => {
                        // 完了にするとき、初回結果が未記録か初回失敗なら
                        // 失敗記録パネルを先に出す（記録せず完了も選べる）。
                        // 初回成功が記録済みなら従来どおり即完了。
                        if (
                          e.target.checked &&
                          !s.done &&
                          (s.first_pass === false || s.first_pass == null)
                        ) {
                          openFailurePanel(item.id, s.id);
                          return;
                        }
                        toggle.mutate({ id: s.id, done: e.target.checked });
                      }}
                      className="h-4 w-4 shrink-0"
                      style={{ accentColor: "var(--done)" }}
                    />
                  </label>
                )}
              </>
            ) : (
              <span
                role="img"
                aria-label={s.done ? "完了" : "未完了"}
                className="flex min-h-11 w-11 items-center justify-center text-base font-bold"
                style={{
                  color: s.done ? "var(--done)" : "var(--dim)",
                }}
              >
                {s.done ? "✓" : "○"}
              </span>
            )}
          </div>
          {editingId === s.id ? (
            <form
              className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                submitRename(s.id);
              }}
            >
              <input
                {...FIELDS.updateSubtask.title}
                aria-label="サブタスク名を編集"
                className="vis-input min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                autoFocus
              />
              {editTitleError && (
                <span
                  className="w-full text-xs font-bold"
                  style={{ color: "var(--prio-high)" }}
                  role="alert"
                >
                  {editTitleError}
                </span>
              )}
              <input
                aria-label="サブタスクの担当を編集"
                className="w-28 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                value={editPeople}
                onChange={(e) => setEditPeople(e.target.value)}
                list="people-list"
                placeholder="担当（任意）"
              />
              <select
                aria-label="サブタスクの優先度を編集"
                className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                value={editPriority}
                onChange={(e) => setEditPriority(e.target.value)}
              >
                <option value="">優先度：未設定</option>
                {PRIORITY_ORDER.map((p) => (
                  <option key={p} value={p}>優先度：{p}</option>
                ))}
              </select>
              <select
                aria-label="サブタスクの所属アクションを編集"
                className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                value={editActionId}
                onChange={(e) => setEditActionId(e.target.value)}
              >
                <option value="">アクション：なし</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>アクション：{g.name}</option>
                ))}
              </select>
              <input
                aria-label="サブタスクの開始日時を編集"
                type="datetime-local"
                className="w-44 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                value={editStart}
                onChange={(e) => setEditStart(e.target.value)}
              />
              <input
                aria-label="サブタスクの終了日時を編集"
                type="datetime-local"
                className="w-44 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                value={editEnd}
                onChange={(e) => setEditEnd(e.target.value)}
              />
              <input
                aria-label="サブタスクの推定開始日時を編集"
                type="datetime-local"
                className="w-44 rounded-md border border-dashed border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                value={editEstStart}
                onChange={(e) => setEditEstStart(e.target.value)}
              />
              <input
                aria-label="サブタスクの推定終了日時を編集"
                type="datetime-local"
                className="w-44 rounded-md border border-dashed border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                value={editEstEnd}
                onChange={(e) => setEditEstEnd(e.target.value)}
              />
              {editStart !== "" &&
                item.rank == null &&
                !item.rank_restore_pending &&
                (item.status == null || item.status === "完了") && (
                  <label className="flex basis-full items-center gap-1.5 text-xs text-[var(--dim)]">
                    <input
                      type="checkbox"
                      aria-label="キューの先頭側に入れて着手する"
                      className="h-4 w-4 shrink-0"
                      checked={editInsertFront}
                      onChange={(e) =>
                        setEditInsertFront(e.target.checked)
                      }
                    />
                    キューの先頭側に入れて着手する（順位なしの案件を開始する場合は必須。固定順位で入れないときは理由が表示されます）
                  </label>
                )}
              <select
                aria-label="サブタスクの実行経路を編集"
                className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                value={editRoute}
                onChange={(e) => setEditRoute(e.target.value)}
              >
                <option value="">経路なし</option>
                <option value="直接">直接</option>
                <option value="サブエージェント">サブエージェント</option>
                <option value="ブラウザ">ブラウザ</option>
                <option value="ぴーたん">ぴーたん</option>
              </select>
              <label className="flex items-center gap-1 text-xs text-[var(--dim)]">
                試行
                <input
                  {...FIELDS.updateSubtask.attempts}
                  aria-label="サブタスクの試行回数を編集"
                  type="number"
                  className="w-16 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                  value={editAttempts}
                  onChange={(e) => setEditAttempts(e.target.value)}
                />
                回
              </label>
              <label className="flex items-center gap-1 text-xs text-[var(--dim)]">
                進捗
                <input
                  {...FIELDS.updateSubtask.progress_pct}
                  aria-label="サブタスクの進捗率を編集"
                  type="number"
                  className="w-16 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                  value={editProgress}
                  onChange={(e) => setEditProgress(e.target.value)}
                  placeholder="未設定"
                />
                %
              </label>
              <label className="flex items-center gap-1 text-xs text-[var(--dim)]">
                推定
                <input
                  {...FIELDS.updateSubtask.est_minutes}
                  aria-label="サブタスクの推定時間を編集"
                  type="number"
                  className="w-16 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                  value={editEstMinutes}
                  onChange={(e) => setEditEstMinutes(e.target.value)}
                  placeholder="未設定"
                />
                分
              </label>
              <label className="flex items-center gap-1 text-xs text-[var(--dim)]">
                件数
                <input
                  {...FIELDS.updateSubtask.progress_done_count}
                  aria-label="サブタスクの済んだ個数を編集"
                  type="number"
                  className="w-14 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                  value={editDoneCount}
                  onChange={(e) => setEditDoneCount(e.target.value)}
                  placeholder="済"
                />
                /
                <input
                  {...FIELDS.updateSubtask.progress_total_count}
                  aria-label="サブタスクの全個数を編集"
                  type="number"
                  className="w-14 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                  value={editTotalCount}
                  onChange={(e) => setEditTotalCount(e.target.value)}
                  placeholder="全"
                />
                件
              </label>
              <label className="flex items-center gap-1.5 text-xs text-[var(--dim)]">
                <input
                  aria-label="サブタスクの差し戻し中を編集"
                  type="checkbox"
                  className="h-4 w-4 shrink-0"
                  style={{ accentColor: "var(--prio-high)" }}
                  checked={editIsReturned}
                  onChange={(e) => setEditIsReturned(e.target.checked)}
                />
                差し戻し中
              </label>
              <label className="flex items-center gap-1.5 text-xs text-[var(--dim)]">
                <input
                  aria-label="サブタスクの宿題を編集"
                  type="checkbox"
                  className="h-4 w-4 shrink-0"
                  checked={editIsHomework}
                  onChange={(e) => setEditIsHomework(e.target.checked)}
                />
                宿題
              </label>
              <select
                aria-label="サブタスクの初回成功を編集"
                className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                value={editFirstPass}
                onChange={(e) => setEditFirstPass(e.target.value)}
              >
                <option value="">初回：未記録</option>
                <option value="yes">初回成功</option>
                <option value="no">初回失敗</option>
              </select>
              {editFirstPass === "no" && (
                <>
                  <select
                    aria-label="サブタスクの失敗の原因ジャンルを編集"
                    className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                    value={editFailureCause}
                    onChange={(e) => setEditFailureCause(e.target.value)}
                  >
                    <option value="">原因：未記録</option>
                    {FAILURE_CAUSES.map((c) => (
                      <option key={c} value={c}>原因：{c}</option>
                    ))}
                  </select>
                  <select
                    aria-label="サブタスクのリカバリ方法を編集"
                    className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                    value={editRecovery}
                    onChange={(e) => setEditRecovery(e.target.value)}
                  >
                    <option value="">リカバリ：未記録</option>
                    {RECOVERY_METHODS.map((m) => (
                      <option key={m} value={m}>リカバリ：{m}</option>
                    ))}
                  </select>
                  <select
                    aria-label="サブタスクの最終結果を編集"
                    className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                    value={editOutcome}
                    onChange={(e) => setEditOutcome(e.target.value)}
                  >
                    <option value="">結果：成功した</option>
                    {FAILURE_OUTCOMES.map((o) => (
                      <option key={o} value={o}>結果：{o}</option>
                    ))}
                  </select>
                  {RECOVERY_DETAIL_METHODS.includes(editRecovery) && (
                    <textarea
                      aria-label="サブタスクのリカバリの詳しい中身を編集"
                      className="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                      rows={3}
                      value={editRecoveryDetail}
                      onChange={(e) => {
                        editDetailDirty.current = true;
                        setEditRecoveryDetail(e.target.value);
                      }}
                      placeholder="リカバリの詳しい中身（変更前→変更後）"
                    />
                  )}
                </>
              )}
              <button
                type="submit"
                className="shrink-0 rounded-md px-2 py-1 text-xs font-bold vis-btn-primary"
              >
                保存
              </button>
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className="shrink-0 rounded-md px-2 py-1 text-xs text-[var(--dim)]"
              >
                取消
              </button>
            </form>
          ) : (
            <div className="min-w-0 flex-1">
              {/* 【item 69 subtask 1881、W3】通常行に残すのは状態の
                  印・タイトル（2行まで）・担当アイコンだけ。タイトル
                  は通常2行まで、タップで開いたら全文と補足（優先度・
                  期間・経路などの表示だけ）。コピー／編集／削除は
                  行右端の「…」へ移したため、展開の中には置かない。
                  編集モードの間はタップ展開を止める。 */}
              {editMode ? (
                <>
                  <span
                    className="line-clamp-2 block leading-snug"
                    style={
                      s.done
                        ? { color: "var(--dim)", textDecoration: "line-through" }
                        : { color: "var(--text)" }
                    }
                  >
                    {s.title}
                  </span>
                  <SubtaskPeopleLine s={s} now={now} />
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => toggleRowOpen(s.id)}
                  aria-expanded={openRowId === s.id}
                  aria-label={`サブタスク「${s.title}」の詳しい情報を${openRowId === s.id ? "閉じる" : "開く"}`}
                  /* 【item 69 sub 2255、ふーたん指摘 #2】タイトル自体に
                     min-h-11 を付け、1行タイトル・担当アイコン無しの
                     行でも行の高さ（44px）分の当たり判定を確保する。
                     flex-col justify-center で1行のときも状態の印と
                     高さの中心を合わせる。 */
                  className="flex min-h-11 w-full flex-col justify-center text-left leading-snug"
                >
                  <span
                    className={`block${openRowId === s.id ? "" : " line-clamp-2"}`}
                    style={
                      s.done
                        ? { color: "var(--dim)", textDecoration: "line-through" }
                        : { color: "var(--text)" }
                    }
                  >
                    {s.title}
                  </span>
                  {/* 【subtask 2042 差し戻し修正】担当アイコンの行も
                      ボタンの内側に入れる。以前はタイトル文字だけ
                      が当たり判定で、短いタイトルでは高さ約20px
                      しかなく、行の下半分（担当アイコン側）をタップ
                      しても開かなかった。 */}
                  <SubtaskPeopleLine s={s} now={now} />
                </button>
              )}
              {/* 行タップで開くのは補足の表示だけ（優先度・期間・
                  経路・活動文など）。コピー／編集／削除は右端の
                  「…」メニューへ移した。開くのは一度に1行だけ。 */}
              {openRowId === s.id && !editMode && pendingDoneId == null && (
                <div className="min-w-0">
                  <div className="-ml-1.5 flex flex-wrap items-center leading-relaxed">
                    {subMeta(s)}
                  </div>
                </div>
              )}
            </div>
          )}
          {/* 【item 69 subtask 1881、W3】各行のコピー／編集／削除は
              44px角の「…」へ。メニューはヘッダーの「…」と同じ
              作法（外側タップで閉じる・コピーは「コピーしました」
              を出して閉じる・削除は確認を挟む）。編集中の行と失敗
              記録パネル表示中は出さない。 */}
          {editingId !== s.id && (
            <span className="relative shrink-0">
              <button
                type="button"
                disabled={pendingDoneId != null}
                aria-haspopup="menu"
                aria-expanded={menuRowId === s.id}
                aria-label={`サブタスク「${s.title}」の操作を開く`}
                onClick={() => {
                  if (menuRowId === s.id) {
                    clearMenuCopyTimer();
                    setMenuRowId(null);
                    setConfirmDeleteId(null);
                  } else {
                    clearMenuCopyTimer();
                    setMenuRowId(s.id);
                    setConfirmDeleteId(null);
                    setOpenRowId(null);
                    setMenuCopied(false);
                  }
                }}
                className="flex h-11 w-11 items-center justify-center rounded-md text-base font-bold text-[var(--dim)] disabled:opacity-40"
              >
                …
              </button>
              {menuRowId === s.id && (
                <>
                  <button
                    type="button"
                    aria-label="メニューを閉じる"
                    onClick={() => {
                      clearMenuCopyTimer();
                      setMenuRowId(null);
                      setConfirmDeleteId(null);
                    }}
                    className="fixed inset-0 z-10 cursor-default"
                  />
                  <div
                    role="menu"
                    className="absolute right-0 z-20 mt-1 w-44 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-[var(--sheet-shadow)]"
                  >
                    {confirmDeleteId === s.id ? (
                      <>
                        <span className="block px-3 py-2.5 text-left text-sm font-bold text-[var(--text)]">
                          このサブタスクを削除しますか？
                        </span>
                        <button
                          type="button"
                          role="menuitem"
                          aria-label={`サブタスク「${s.title}」を削除する`}
                          onClick={() => {
                            setConfirmDeleteId(null);
                            clearMenuCopyTimer();
                            setMenuRowId(null);
                            remove.mutate(s.id);
                          }}
                          className="block min-h-11 w-full px-3 py-2.5 text-left text-sm font-bold"
                          style={{ color: "var(--prio-high)" }}
                        >
                          削除する
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => setConfirmDeleteId(null)}
                          className="block min-h-11 w-full px-3 py-2.5 text-left text-sm font-bold text-[var(--dim)]"
                        >
                          やめる
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          aria-label={`サブタスク「${s.title}」の確認用テキストをコピー`}
                          onClick={async () => {
                            const ok = await copyToClipboard(
                              subtaskCheckText(item, s, now, groups),
                            );
                            setMenuCopied(ok);
                            clearMenuCopyTimer();
                            menuCopyTimerRef.current = window.setTimeout(
                              () => {
                                setMenuRowId(null);
                                setMenuCopied(false);
                              },
                              1200,
                            );
                          }}
                          className="block min-h-11 w-full px-3 py-2.5 text-left text-sm font-bold text-[var(--text)]"
                        >
                          {menuCopied ? "コピーしました" : "コピー"}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          aria-label={`サブタスク「${s.title}」を編集`}
                          onClick={() => {
                            clearMenuCopyTimer();
                            setMenuRowId(null);
                            setConfirmDeleteId(null);
                            startEditing(s);
                          }}
                          className="block min-h-11 w-full px-3 py-2.5 text-left text-sm font-bold text-[var(--text)]"
                        >
                          編集
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          aria-label={`サブタスク「${s.title}」を削除`}
                          onClick={() => setConfirmDeleteId(s.id)}
                          className="block min-h-11 w-full px-3 py-2.5 text-left text-sm font-bold"
                          style={{ color: "var(--prio-high)" }}
                        >
                          削除
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </span>
          )}
          {/* 編集モードの間だけ、右に▲▼を縦に出す
              （各44px）。通常時は出さない。 */}
          {editMode && !s.done && editingId !== s.id && (
            <span className="flex shrink-0 flex-col">
              <button
                type="button"
                aria-label={`サブタスク「${s.title}」を前へ移動`}
                disabled={subMoveDisabled(s.id, "up")}
                onClick={() => moveSub(s.id, "up")}
                className="flex min-h-11 min-w-11 items-center justify-center rounded px-2.5 text-[var(--dim)] disabled:opacity-40"
              >
                <ChevronUpIcon size={14} />
              </button>
              <button
                type="button"
                aria-label={`サブタスク「${s.title}」を後ろへ移動`}
                disabled={subMoveDisabled(s.id, "down")}
                onClick={() => moveSub(s.id, "down")}
                className="flex min-h-11 min-w-11 items-center justify-center rounded px-2.5 text-[var(--dim)] disabled:opacity-40"
              >
                <ChevronDownIcon size={14} />
              </button>
            </span>
          )}
          {editingId !== s.id && (
            <div className="min-w-0 basis-full">
              <SubtaskProgress s={s} now={now} />
            </div>
          )}
        </li>
        {pendingDoneId === s.id && !s.done && (
          <li>
            <FailureRecordPanel
              subtaskId={s.id}
              subtaskTitle={s.title}
              initialFirstPass={s.first_pass}
              initialCause={s.failure_cause}
              initialRecovery={s.recovery_method}
              initialOutcome={s.failure_outcome}
                initialRecoveryDetail={s.recovery_detail}
              pending={
                // 第4回再審査 中1（2026-11-21）：ローカルの mutation
                // の pending は variables.id で対象に結び付ける（同じ
                // 表示で案件を切り替えると別対象のパネルまで無効に
                // なっていた）。共用ストアはサブタスクIDごとの集合
                // なので has で照合する。
                (completeWithRecord.isPending &&
                  completeWithRecord.variables?.id === s.id) ||
                (toggle.isPending && toggle.variables?.id === s.id) ||
                skipPendingIds.has(s.id) ||
                recordPendingIds.has(s.id)
              }
              onRecord={(rec) => {
                // 第5回向け指摘3：送信中（記録／記録なしのどちらで
                // も）は送信処理自体も止める。送信中の対象IDは共用
                // ストアに立て、幅をまたいでも両表示で同じ pending
                // を読む（ローカルの isPending は送信元のコンポー
                // ネントが外れると読めない）。
                if (failureCompletionPendingFor(s.id)) return;
                setFailureRecordPending(s.id);
                completeWithRecord.mutate({ id: s.id, ...rec });
              }}
              onSkip={() => {
                // パネルを閉じる・下書きを消すのは、完了の通信が
                // 成功してからにする（2026-11-21、再々審査の中
                // 指摘）：以前は送信前に閉じて消していたため、失
                // 敗したら入力が失われていた。成功時は対象を照合
                // してから閉じる（その間に別案件のパネルが開いて
                // いたら閉じない）。成功処理はフック側の onSuccess
                // で行う（第3回再審査 中3）：呼び出し個別の onSuccess
                // は、幅をまたいで元の詳細画面が外れると実行され
                // ない。送信中の対象IDは共用ストアに立て、両表示で
                // 同じ pending を読む。送信中は pending でボタンが
                // 無効になるため、パネルは開いたままになる。
                // 第5回向け指摘3：記録側が送信中の対象へは、記録
                // なし側も送信しない（送信処理側のガード）。
                if (failureCompletionPendingFor(s.id)) return;
                setFailureSkipPending(s.id);
                toggle.mutate({ id: s.id, done: true });
              }}
              onCancel={() => closeFailurePanel()}
            />
          </li>
        )}
        </Fragment>
  );

  return (
    <div
      className={
        hideAggregateHeader
          ? undefined
          : "mt-2.5 border-t border-dashed border-[var(--border)] pt-2"
      }
    >
      {/* 【item 69 subtask 2045、ディベート統合案】見出しは「小数字＋
          編集ボタン、すぐ下に細バー」の ItemDetailProgress に
          一本化する（40px の特大カウンタは廃止）。サブタスクが0件
          のときは見出しだけ出す（追加フォームの置き場を示す）。
          【item 69 subtask 1881、W3】細バーは高さ4px。 */}
      {!hideAggregateHeader && subs.length > 0 && (
        <ItemDetailProgress
          done={doneCount}
          total={subs.length}
          actions={editButton ?? undefined}
        />
      )}
      {/* 見出しを出さない呼び出しでは、編集ボタンを右寄せで
          単独表示する（上記 editButton と同じもの）。 */}
      {hideAggregateHeader && editButton != null && (
        <div className="mt-1.5 flex items-center justify-end">
          {editButton}
        </div>
      )}
      {!hideAggregateHeader && subs.length === 0 && (
        <div className="flex items-center justify-between">
          <p className="text-base font-bold text-[var(--dim)]">サブタスク</p>
          {editButton}
        </div>
      )}
      {editMode && (
        <p className="mt-1 text-[11px] text-[var(--dim)]">
          編集中：左のチェックで完了を切り替え、⠿を掴んでドラッグ、または行の▲▼で順番を入れ替え（「次」の表示と着手順もこの順番になります）。「＋追加」からサブタスクを追加できます。「完了」で通常の表示に戻ります
        </p>
      )}
      {reorderPending && (
        <p className="mt-1.5 text-xs text-[var(--dim)]" role="status">
          並べ替えを保存中…
        </p>
      )}
      {reorderError && (
        <p
          className="mt-1.5 text-xs font-bold"
          style={{ color: "var(--prio-high)" }}
          role="alert"
        >
          {reorderError}
        </p>
      )}
      <ul className="mt-1.5 space-y-1">
        {unfinishedDisplaySubs.map(renderSubtaskRow)}
      </ul>
      {item.rank == null &&
        (item.status == null || item.status === "完了") &&
        !item.rank_restore_pending && (
          /* 着手先の表示（2026-11-21、着手2モード化＋第3回再審査 中4）：
             キュー外の案件で作業を始める場合は、詳細欄の「キューの
             先頭側に入れて着手する」にチェックを入れる必要がある
             （チェックが無いと開始できない。自動では入らない）。
             その行き先を、操作の前に見える場所へ出しておく。 */
          <p className="mt-2 text-xs text-[var(--dim)]">
            キュー外の案件です。開始日時を入れてサブタスクを追加する場合は、詳細欄の「キューの先頭側に入れて着手する」にチェックを入れてください（チェックが無いと開始できません）。
          </p>
        )}
      {item.rank_restore_pending && item.rank == null && (
        <p className="mt-2 text-xs text-[var(--dim)]">
          順位の復帰待ちです。作業を始めても順位は付きません（復帰はキューの並べ替えで配置します）。
        </p>
      )}
      {/* 【subtask 2042、くろにゃんレイアウト処方】追加は一覧末尾
          の「＋追加」から開く。中に「詳細」も残す（開いたフォーム
          側に従来どおりある）。
          【subtask 2042 差し戻し修正】フォームには「閉じる」を
          置き、追加が成功した時も閉じる（開きっぱなしにしない）。
          閉じても下書きは保持する（誤タップで入力が消えない）。
          【item 69 subtask 1881、W3】追加欄と「追加」ボタンは編集
          モードの間だけ出す。通常時は「＋追加」も出さない。 */}
      {editMode &&
        (!addOpen ? (
        <button
          type="button"
          aria-expanded={addOpen}
          aria-label={`「${item.title}」へのサブタスク追加を開く`}
          onClick={() => setAddOpen(true)}
          className="mt-2 inline-flex min-h-11 items-center rounded-md px-2 py-1.5 text-sm font-bold text-[var(--dim)]"
        >
          ＋追加
        </button>
      ) : (
      <form onSubmit={submitAdd} className="mt-2">
        {expandableRows ? (
          <>
            {/* 【subtask 2028、処方②】入力欄は横いっぱい、「追加」は
                欄の右内側、「詳細」はその下。 */}
            <div className="relative">
              <input
                {...FIELDS.createSubtask.title}
                aria-label={`「${item.title}」にサブタスクを追加`}
                className="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 pr-20 text-sm text-[var(--text)]"
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setDraftError(null);
                }}
                placeholder="サブタスクを追加（例：資料を作る）"
              />
              <button
                type="submit"
                disabled={!draft.trim() || add.isPending}
                className="absolute inset-y-1 right-1 rounded-md px-3 text-sm font-bold disabled:opacity-40 vis-btn-primary"
              >
                追加
              </button>
            </div>
            <button
              type="button"
              aria-expanded={draftDetail}
              aria-label={`サブタスク追加の詳細欄を${draftDetail ? "閉じる" : "開く"}`}
              onClick={() => setDraftDetail(!draftDetail)}
              className="mt-1.5 shrink-0 rounded-md px-2 py-1.5 text-xs font-bold text-[var(--dim)]"
            >
              {draftDetail ? "▾ 詳細を閉じる" : "▸ 詳細"}
            </button>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              {...FIELDS.createSubtask.title}
              aria-label={`「${item.title}」にサブタスクを追加`}
              className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm text-[var(--text)]"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setDraftError(null);
              }}
              placeholder="サブタスクを追加（例：資料を作る）"
            />
            <button
              type="submit"
              disabled={!draft.trim() || add.isPending}
              className="shrink-0 rounded-md px-3 py-1.5 text-sm font-bold disabled:opacity-40 vis-btn-primary"
            >
              追加
            </button>
            <button
              type="button"
              aria-expanded={draftDetail}
              aria-label={`サブタスク追加の詳細欄を${draftDetail ? "閉じる" : "開く"}`}
              onClick={() => setDraftDetail(!draftDetail)}
              className="shrink-0 rounded-md px-2 py-1.5 text-xs font-bold text-[var(--dim)]"
            >
              {draftDetail ? "▾ 詳細を閉じる" : "▸ 詳細"}
            </button>
          </div>
        )}
        {draftError && (
          <p
            className="mt-1 text-xs font-bold"
            style={{ color: "var(--prio-high)" }}
            role="alert"
          >
            {draftError}
          </p>
        )}
        {draftDetail && (
          <>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <input
                aria-label="追加するサブタスクの担当"
                className="w-28 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm text-[var(--text)]"
                value={draftPeople}
                onChange={(e) => setDraftPeople(e.target.value)}
                list="people-list"
                placeholder="担当（任意）"
              />
              <select
                aria-label="追加するサブタスクの優先度"
                className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm text-[var(--text)]"
                value={draftPriority}
                onChange={(e) => setDraftPriority(e.target.value)}
              >
                <option value="">優先度：未設定</option>
                {PRIORITY_ORDER.map((p) => (
                  <option key={p} value={p}>優先度：{p}</option>
                ))}
              </select>
              <select
                aria-label="追加するサブタスクの所属アクション"
                className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm text-[var(--text)]"
                value={draftActionId}
                onChange={(e) => setDraftActionId(e.target.value)}
              >
                <option value="">アクション：なし</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>アクション：{g.name}</option>
                ))}
              </select>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-[var(--dim)]">
              <label className="flex items-center gap-1">
                開始
                <input
                  aria-label="追加するサブタスクの開始日時"
                  type="datetime-local"
                  className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                  value={draftStart}
                  onChange={(e) => setDraftStart(e.target.value)}
                />
              </label>
              <label className="flex items-center gap-1">
                終了
                <input
                  aria-label="追加するサブタスクの終了日時"
                  type="datetime-local"
                  className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                  value={draftEnd}
                  onChange={(e) => setDraftEnd(e.target.value)}
                />
              </label>
              <label className="flex items-center gap-1">
                推定開始
                <input
                  aria-label="追加するサブタスクの推定開始日時"
                  type="datetime-local"
                  className="rounded-md border border-dashed border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                  value={draftEstStart}
                  onChange={(e) => setDraftEstStart(e.target.value)}
                />
              </label>
              <label className="flex items-center gap-1">
                推定終了
                <input
                  aria-label="追加するサブタスクの推定終了日時"
                  type="datetime-local"
                  className="rounded-md border border-dashed border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]"
                  value={draftEstEnd}
                  onChange={(e) => setDraftEstEnd(e.target.value)}
                />
              </label>
            </div>
            {draftStart !== "" &&
              item.rank == null &&
              !item.rank_restore_pending &&
              (item.status == null || item.status === "完了") && (
                <label className="mt-1.5 flex items-center gap-1.5 text-xs text-[var(--dim)]">
                  <input
                    type="checkbox"
                    aria-label="キューの先頭側に入れて着手する"
                    className="h-4 w-4 shrink-0"
                    checked={draftInsertFront}
                    onChange={(e) => setDraftInsertFront(e.target.checked)}
                  />
                  キューの先頭側に入れて着手する（順位なしの案件を開始する場合は必須。固定順位で入れないときは理由が表示されます）
                </label>
              )}
          </>
        )}
        {/* 【subtask 2042 差し戻し修正】閉じる導線。間違えて
            開いた時も、追加し終えた後も、フォームを畳めるよう
            にする。下書きは保持する（再び開くと続きから入力で
            きる）。エラーの表示は畳む時に消す。 */}
        <div className="mt-1.5 flex justify-end">
          <button
            type="button"
            aria-label="サブタスク追加フォームを閉じる"
            onClick={() => {
              setAddOpen(false);
              setDraftError(null);
            }}
            className="flex min-h-11 items-center rounded-md px-3 text-xs font-bold text-[var(--dim)]"
          >
            閉じる
          </button>
        </div>
      </form>
        ))}
      {/* 【item 69 subtask 2045、ディベート統合案】完了分は一覧の
          下の静かな1行に畳む。件数に関わらず既定で畳み、タップ
          で開いたときだけ完了分の行を同じ行仕様で並べる。 */}
      {doneSubs.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={showDone}
            aria-label={`完了したサブタスク${doneSubs.length}件を${showDone ? "隠す" : "表示する"}`}
            onClick={() => setShowDone((v) => !v)}
            className={`mt-2 w-full rounded-lg border border-[var(--border)] px-3 py-2 text-left text-xs font-medium text-[var(--dim)]${expandableRows ? "" : " border-dashed"}`}
          >
            {showDone ? "▾" : "▸"} 完了したサブタスク {doneSubs.length}件
          </button>
          {showDone && (
            <ul className="mt-1.5 space-y-1">
              {doneDisplaySubs.map(renderSubtaskRow)}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

/* アクション呼び出しの見切り時間。サーバー側の処理自体は1秒未満で
   終わるが、SDK の fetch にはタイムアウトが無く、スマホ側の通信が
   固まると応答が永遠に返らず、ボタンが「記録しています…」
   「送信しています…」のままキャンセルまで無効化されてしまう
   （2026-11-17 やり直し・2026-11-18 済みで実発生。どちらもサーバー
   側に記録が残らず、リクエスト自体が届いていなかった）。
   一定時間で見切ったうえで、自動リトライ（下記）につなぐ。 */
const WAITING_ACTION_TIMEOUT_MS = 20_000;
/* タイムアウト後の実状態確認（getItemWaitingState）の見切り時間。 */
const WAITING_VERIFY_TIMEOUT_MS = 15_000;
/* 読み取り系アクション（結果報告の遅延取得・5秒ポーリング等）の
   見切り時間（2026-11-19、結果報告の「永遠に読み込み中」対策）。
   書き込み系と同じく SDK の fetch にはタイムアウトが無いため、
   通信が固まると読み取りの Promise も永遠に settle せず、React
   Query が読み込み中のまま固まって再取得も走らなかった（報告本文
   の遅延取得で実発生。ポーリングが固まると画面全体が古いデータの
   まま止まるのも同根）。読み取りは副作用が無いので、見切ったら
   そのまま失敗として扱い、呼び出し側の再取得・再試行に委ねる。 */
const READ_ACTION_TIMEOUT_MS = 15_000;

/* サブタスク並べ替え（guide45）の見切り時間（2026-11-20、subtask
   774 の修正）：並べ替えの mutation は SDK の fetch をそのまま使って
   おり、タイムアウトが無いまま通信が固まると Promise が永遠に
   settle せず、React Query の isPending が立ったままになる。
   ▲▼ボタンは保存中（isPending）すべて無効になる作りのため、
   利用者からは「ボタンを押したら固まった」ように見えた（読み取り系
   で同じ事故が起きて見切りを入れたのと同根）。並べ替えはサーバー
   側で現在の並びと照合してから保存する冪等な操作なので、見切った
   ら失敗として扱い、最新の並びを再取得してから押し直してもらう。 */
const REORDER_ACTION_TIMEOUT_MS = 15_000;

class ActionTimeoutError extends Error {
  constructor() {
    super("action timed out");
    this.name = "ActionTimeoutError";
  }
}

function withActionTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ActionTimeoutError()), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

type WaitingState = ApiResponse<typeof api, "getItemWaitingState">;

/* 応答の操作ID（確認依頼ID方式）：本人の1回の応答操作ごとに発行し、
   自動再送でも同じIDを使い回す。サーバーはこのIDで応答を記録し、
   再送時は記録を再生する（冪等）＋タイムアウト後の結果照会にも
   使える。 */
function newOperationId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `op-${Date.now()}-${Math.random().toString(36).slice(2)}${Math.random()
    .toString(36)
    .slice(2)}`;
}

/* 同期エンジンへのキック：エンジンの所有者は
   PendingWaitingSyncEngine 1か所で、起動時にここへ自分の開始関数を
   登録する。カード側は保存したら kickWaitingSync を呼ぶだけ。
   エンジンが無効（デモ表示中など）の間はキックは空振りで、
   預かりは次回有効化時の再開に委ねられる。 */
let waitingSyncKickFn: ((operationId: string) => void) | null = null;
function kickWaitingSync(operationId: string): void {
  waitingSyncKickFn?.(operationId);
}

type WaitingResponseProps = {
  latestItem: SummaryItem | null;
  // 【item 69 subtask 2045 fix2、くろにゃん指摘4】編集中ピンは
  // 持ち主ごとに数える（waitingEditingStore）。呼び出し側は
  // setWaitingEditing をそのまま渡し、WaitingResponseActions
  // 側で自分の useId を持ち主として結び付ける。一覧と詳細の
  // 別マウントが同じ案件のピンを奪い合わないようにするため。
  onEditingChange: (owner: string, itemId: number, editing: boolean) => void;
  // 【subtask 2028、再レビュー修正】手順末尾の「OKなら済」の一文。
  // 仕切り線（mt-5 border-t pt-3）の内側・ボタン群の直上に置くため、
  // 呼び出し側で外に描かず prop で渡す。外に置くと線が間に挟まって
  // ボタンから30px超離れる。
  okLine?: string | null;
  // 【item 69 subtask 2045、ディベート統合案】カードの展開状態。
  // 構造化質問つき依頼では、畳んだカードでは質問数と「回答する」
  // だけを出し、フォームは展開したカード内に直置きする（別シート
  // は廃止）。渡さないときは展開済みとして扱う（QueueDetail など
  // 常に詳細側の呼び出し）。
  expanded?: boolean;
  // 畳んだカードの「回答する」からカードを展開する導線。
  onExpand?: () => void;
  // 展開したカードを畳む導線（【item 69 subtask 2045、ふーたん
  // レビュー指摘1】一覧カードだけが渡す。質問フォームの送信
  // 完了表示の「閉じる」に使う。詳細側は戻る導線があるため
  // 渡さない）。
  onCollapse?: () => void;
};

/* 対応待ちタブ専用：本人の「済み」「やり直し」応答ボタン。
   「済み」は markWaitingDone、「やり直し」はコメント必須で
   requestWaitingRedo（どちらも実際の送信は同期エンジン側）。
   どちらもステータスがキュー内に戻り、カードは対応待ちタブから
   消える（やり直しも 2026-11-18 の本人指示で消えるように変更）。
   本人の応答は report には書かない（2026-11-18 本人指示「俺が
   やったことは報告に入れなくていい」）。やり直しのコメントは
   status_note（状態メモ）へ記録行として残り、エージェントは
   そちらを読み返す。送信は「端末への預かり保存＋自動再送」方式
   に一本化した（2026-11-19、タイムアウト対策第2弾／Codex先生の
   追加相談の処方）：確定した時点で操作ID・依頼ID・コメントを
   端末に先に保存してパネルを閉じ、実際の送信はバナー側の同期
   エンジンが同じ操作IDで届け直す。預かりストアは
   waitingPendingStore（2026-11-21、subtask 863 で分離）：
   localStorage に保存できない環境ではメモリに保持して送信を
   続ける（従来は保存の例外で送信自体を拒否しており、ストレージ
   制限のあるデスクトップ環境で「送れない」症状になっていた）。以前デモ表示中だけ残って
   いた直接送信（submitWaitingWithRetry 経由の doneMutation /
   redoMutation）は撤去した。デモ表示中は同期エンジン
   （PendingWaitingSyncEngine）が無効で実送信もできないため、
   ボタンを無効化して「ダミー表示中は操作できません」と示し、
   サーバーへは何も送らない（api.markWaitingDone /
   api.requestWaitingRedo がデモ中に呼ばれる経路は残さない）。
   確認依頼ID方式（2026-11-18）：保存には確認依頼IDと、この応答
   操作の操作IDを含める。確認依頼IDはパネル／フォームを開いた
   時点のものを保持して使う（指摘3対応：開いた後にポーリングで
   依頼が差し替わっても、見ていない新しい依頼へは送信しない）。
   サーバーは依頼IDが現在の依頼と一致するときだけ解除し、操作IDで
   応答を記録して再送を冪等にする。依頼が入れ替わった後の古い画面
   からの応答はサーバー側で失敗になり、カードは残る（次のポーリ
   ングで新しい依頼として表示される）。 */
/* 構造化質問への回答フォーム（2026-11-28、本人要望「質問それ
   ぞれに選択と入力欄」）：questions を持つ依頼に、質問を1つず
   つ縦に並べ、各質問に選択チップ（単一選択・再タップで解除）
   と自由入力欄を置き、末尾の「回答を送る」1つで
   answerWaitingRequest へ送る。送信後は依頼が解決してカードが
   一覧から消える。回答はサーバー側で依頼レコードに保存され、
   エージェントが読み取れる。デモ表示中・同期待ちの応答がある
   間は送信できない（既存フローと同じ制約）。
   「その他」チップ（2026-11-28 本人要望「選択肢にその他も。
   自由入力からやる感じで」）：選択肢を持つ質問では末尾に
   「その他」を自動で足して表示する（作成時の選択肢に既に含ま
   れている場合は足さない）。「その他」を選ぶとその質問の自由
   入力欄へフォーカスが移り、入力内容が回答になる
   （selected_option=「その他」＋ free_text で保存される）。
   選択肢の無い質問には影響しない。
   【item 69 subtask 2045（2026-12-01、ディベート統合案）：
   カード内直置き】段7-A-1 で回答専用シートへ移したフォームを、
   統合案でカード内へ戻した。別シートは廃止し、済み側の主ボタ
   ンは「回答して済みにする」1本（済の通常ボタンと「コメント
   を添える」は出さない。質問への自由入力がコメントの代わり
   になる）。「1本」は済み側の話で、「やり直し」は統合案どお
   り並べて残す（sub 2052 決定：やり直しは必須ガードの対象外
   で、未回答が残っていても押せる）。質問データに必須フラグ
   は無いため、全問を必須として扱う：未回答の質問が残ってい
   る間は送信（＝回答による「済」相当の解決）ができない。
   フォームの状態はこの部品側に置き、依頼が差し替わったときは
   key={request.request_id} で破棄する（呼び出し側で付ける）。
   target_version だけ変わったときは key が変わらないため、表示
   版の変化検知の effect で state を整え直す（【fix3】くろにゃん
   再レビュー指摘：知らせ無しで新しい版への回答として送れる穴
   を塞ぐ）。編集中ピンで表示が凍結している間の差し替えは、
   latest との突き合わせのお知らせが担う。解決済みのときは
   latest が無くなるため、effect で入力を破棄してピンを外す。 */
const OTHER_OPTION_LABEL = "その他";

function WaitingQuestionsForm({
  item,
  latestRequest,
  panelOpen,
  expanded = true,
  onExpand,
  onEditingChange,
  onOpenRedo,
  buttonsDisabled,
  okLine,
  onClose,
  idSuffix,
  editingOwnerId,
}: {
  item: SummaryItem;
  /** 【item 69 subtask 2045 fix3、くろにゃん再レビュー指摘】
      最新の依頼（親の latestItem.waiting_request）。表示中の
      依頼（item.waiting_request）と突き合わせ、解決済み・差し
      替えを検知する。表示版は編集中ピンで凍結されるため、最新
      を見ないと依頼が消えた・変わったことに気づけない。 */
  latestRequest: NonNullable<SummaryItem["waiting_request"]> | null;
  /** やり直しパネルが開いている間は、フォーム入力が無くても
      ピンを外さない（パネル側がピンを握る）。 */
  panelOpen: boolean;
  /** 【item 69 subtask 2045 fix2、くろにゃん指摘3】カードの展開
      状態。畳んだときもフォームはマウントしたままティーザーだけ
      を出し、入力 state を保持する。渡さないときは展開済みとして
      扱う（QueueDetail など常に詳細側の呼び出し）。 */
  expanded?: boolean;
  /** 畳んだカードの「回答する」からカードを展開する導線。 */
  onExpand?: () => void;
  onEditingChange: (itemId: number, editing: boolean) => void;
  /** やり直しボタンの挙動（親の done/redo パネルを開く）。 */
  onOpenRedo: () => void;
  /** 親側のボタン群と同じ無効条件（猶予バー表示中など）。 */
  buttonsDisabled: boolean;
  /** 手順末尾の「OKなら済」の一文。ボタン直上に小さく出す。 */
  okLine?: string | null;
  /** 送信完了表示の「閉じる」導線（【item 69 subtask 2045、
      ふーたんレビュー指摘1】一覧カードだけが渡す。詳細側は
      戻る導線があるため渡さない）。 */
  onClose?: () => void;
  /** 【item 69 subtask 2045 fix2、くろにゃん指摘4(c)】一覧と詳細
      で同じ案件のフォームが同時にマウントされたとき、自由入力欄
      の id（q-free-…）が重複しないよう付ける呼び出し側固有の
      接尾辞（WaitingResponseActions の useId 由来）。 */
  idSuffix: string;
  /** 【item 69 subtask 2045 fix5、くろにゃん再レビュー指摘1】
      このフォームの編集中ピンの持ち主（WaitingResponseActions
      の useId）。入力の有無の登録と、案件単位の切り替え
      （waitingEditingStore）の起点・起点判定に使う。 */
  editingOwnerId: string;
}) {
  const queryClient = useQueryClient();
  const demoMode = useDemoMode();
  const pendingOps = usePendingWaitingOps();
  const request = item.waiting_request;
  const questions = request?.questions ?? [];
  // 【item 69 subtask 2045 fix3、くろにゃん再レビュー指摘】
  // 最新の依頼との突き合わせ。表示中の依頼は編集中ピンで凍結
  // されるため、ポーリングで依頼が解決・差し替わっても item 側
  // は古いまま。latest を見て検知する。
  const latestRequestId = latestRequest?.request_id ?? null;
  const latestTargetVersion = latestRequest?.target_version ?? null;
  // 解決済み：やり直し送信・別マウントからの送信・外部での解決
  // で latest の依頼が無くなった状態。latestItem 自体が無い場合
  // （行が最新データから消えた）も同じ扱いで、パネル側の「終了
  // しています」と同じ判定。
  const requestResolved = latestRequest == null;
  // 差し替え：request_id か target_version が変わった。文面だけ
  // の変化はパネル側の検知に任せ、ここでは送り先（ID＋対象版）
  // の変化だけを見る。解決済みのときは差し替えにはしない。
  const requestReplaced =
    !requestResolved &&
    request != null &&
    (latestRequestId !== request.request_id ||
      (latestTargetVersion ?? null) !== (request.target_version ?? null));
  // 版だけの差し替えか（お知らせの文面を分けるため）。
  const versionOnlyReplaced =
    requestReplaced && latestRequestId === request?.request_id;
  const [selections, setSelections] = useState<Array<string | null>>(() =>
    questions.map(() => null),
  );
  const [texts, setTexts] = useState<string[]>(() =>
    questions.map(() => ""),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  // 「その他」を選んだ時にフォーカスを移す自由入力欄の参照。
  const textRefs = useRef<Array<HTMLTextAreaElement | null>>([]);
  // 編集中の間、対象案件の表示版を固定する（WaitingList の
  // displayItems ミラーが編集中の行を最新版で置き換えない）。
  // やり直しパネルが開いている間はピン解除をパネル側に任せ、
  // フォーム入力が無くても外さない。
  // 【item 69 subtask 2045 fix2、くろにゃん指摘3】畳んだカード
  // では入力が残っていてもピンは外す。フォームをマウントしたまま
  // にしたため、畳んでも state は残るが、ピンを握ったままだと
  // 表示版が凍結したまま先頭に固定され続ける。畳んだら表示は
  // 最新版へ追従させ、開き直したときに effect がピンを立て直す。
  const hasAnyInput = questions.some(
    (_, i) => selections[i] != null || (texts[i] ?? "").trim() !== "",
  );
  // アンマウント時のピン解除は、その時点のパネル状態で判定する
  // （【item 69 subtask 2045、あいすたんレビュー指摘6】）。
  // effect のクリーンアップが作られた時点の panelOpen をそのまま
  // 参照すると、やり直しパネルを開く再描画のクリーンアップで古い
  // panelOpen=false を見てピンを外してしまう（パネル側が開いた
  // 直後に立てたピンを消す）。描画時に ref へ写し、クリーンアッ
  // プでは最新の値を読む。
  const panelOpenRef = useRef(panelOpen);
  panelOpenRef.current = panelOpen;
  // 【item 69 subtask 2045 fix5、くろにゃん再レビュー指摘1】
  // 入力の有無を共用ストアへ登録する。もう片方の画面から案件
  // 単位の切り替え（requestWaitingSwitchToLatest）が起きたとき、
  // この画面に下書きがあるかを切り替え側が判定し、破棄を知ら
  // せるために使う。アンマウント時は登録を消す（消えた画面の
  // 入力を「下書きあり」と数え続けない）。
  useEffect(() => {
    setWaitingInputPresence(editingOwnerId, item.id, hasAnyInput);
  }, [editingOwnerId, item.id, hasAnyInput]);
  useEffect(
    () => () => {
      setWaitingInputPresence(editingOwnerId, item.id, false);
    },
    [editingOwnerId, item.id],
  );
  useEffect(() => {
    // 【item 69 subtask 2045 fix3、くろにゃん再レビュー指摘】
    // 依頼が解決済み（やり直し送信・別マウントからの送信・外部
    // での解決で latest の依頼が無くなった）なら、入力を破棄して
    // ピンを外し、最新表示へ進む。解決後は buttonsDisabled が真
    // になり入力欄も無効になるため、入力を消してピンを外す自力
    // の抜け道が無い。ここで外さないと、一覧も詳細も古いフォーム
    // のまま固まる（再レビューの3本：入力してからやり直し／両方
    // に入力して片方から送信／入力中に外部で解決）。やり直しパネ
    // ルが開いている間はパネル側がピンを握るため、解除はパネル
    // が閉じた後の effect 再実行に任せる（パネル側にも変化検知
    // があり、送信は止まっている）。
    if (requestResolved) {
      if (hasAnyInput) {
        setSelections(questions.map(() => null));
        setTexts(questions.map(() => ""));
      }
      if (!panelOpen) onEditingChange(item.id, false);
      return () => {
        if (!panelOpenRef.current) onEditingChange(item.id, false);
      };
    }
    // 差し替えの間は、下の「依頼が変わりました」お知らせを出し
    // ている間だけピンを保持する（古い版を表示し続けるため）。
    // 切り替えボタン・畳む・閉じるのいずれかで外れる。お知らせ
    // 無しでピンを立て続ける従来の形は、解決済みの場合と合わせ
    // てここで止める。
    // 【item 69 subtask 2045 fix4、くろにゃん再レビュー指摘(d)
    // 後半】お知らせが出ている間は入力が無くてもピンを保持する。
    // 従来は hasAnyInput && expanded のときだけ立てていたため、
    // お知らせだけが出て入力が無い間はピンが立たず、一覧が新版
    // に追いついた瞬間に表示版ごと新版へ移ってフォームが再マウ
    // ントされ、お知らせが無言で消えていた。畳んだときは従来ど
    // おり外す（畳むと表示は最新へ追従し、開き直したときに
    // effect がピンを立て直す）。
    if (expanded && (hasAnyInput || requestReplaced))
      onEditingChange(item.id, true);
    else if (!panelOpen) onEditingChange(item.id, false);
    // アンマウント時（または item.id 変更時）に編集中ピンを外す。
    // フォームだけ消えて親が残る場合（別カードへの切替／
    // request_id の差し替え）でも、ピンが残り続けて表示版が凍結
    // したままになるのを防ぐ。パネルが開いている間はパネル側が
    // ピンを握るため外さない。親側（WaitingResponseActions）の
    // アンマウント時解除と整合する。なおカードを畳むだけではこの
    // 部品はアンマウントしない（fix2、指摘3：ティーザー表示へ
    // 切り替えて state を保持する）。畳んだときのピン解除は上の
    // effect（expanded 条件）が担う。
    return () => {
      if (!panelOpenRef.current) onEditingChange(item.id, false);
    };
  }, [hasAnyInput, panelOpen, expanded, item.id, onEditingChange, requestResolved, requestReplaced]);
  // 【item 69 subtask 2045 fix3、くろにゃん再レビュー指摘】
  // 表示中の依頼が変わったときの state の整え直し。key は
  // request_id のままのため、target_version だけ変わったときは
  // 再マウントされず、古い選択・入力が残る。表示が最新へ追従する
  // 間（畳んでいる間・入力が無い間）はここで検知し、入力を空に
  // 戻す。入力があった場合は破棄した旨のお知らせを出す（知らせ
  // 無しで新しい版への回答として送れる穴を塞ぐ）。編集中ピンで
  // 表示が凍結している間は表示の依頼は変わらないため、ここは走
  // らない（差し替えは上の latest 突き合わせのお知らせが担う）。
  const displayRequestKey = request
    ? `${request.request_id}:${request.target_version ?? ""}`
    : "";
  const seenDisplayRequestKeyRef = useRef(displayRequestKey);
  const [versionDiscardNotice, setVersionDiscardNotice] = useState(false);
  // 【item 69 subtask 2045 fix6、あいすたんレビュー指摘2】
  // 切り替えイベントと同時に変わった表示キーの印。下の表示版
  // 変化検知が、切り替え経由の変化ではお知らせを重ねないため
  // に使う（切り替え購読が先に走って印を付ける）。
  const switchHandledKeyRef = useRef<string | null>(null);
  // 【item 69 subtask 2045 fix6、あいすたんレビュー指摘1・2】
  // 切り替えイベントの購読。フォーム起点でもパネル起点でも、
  // 全フォームが同じ契約で処理する：新しい切り替えが来たら自
  // 分の入力をリセットして最新表示へ進み、お知らせは「切り替
  // え時点で入力があった被害側」に自分が含まれていたときだけ
  // 出す（discardedOwners を1回だけ消費する）。
  // fix5 は othersHadInput（真偽値）＋「再マウント後30秒以内
  // なら拾う」ヒューリスティックで、切り替え後に再マウントさ
  // れた入力の無い表示にもお知らせが誤爆した。fix6 では宛先
  // をイベントに正確に持たせ、時間窓を廃止した。起点
  // （byOwner）は集合に含まれないため起点側には絶対に出ず、
  // 片方だけの切り替えでは被害者がいないため出ない（従来どお
  // り）。
  // 版だけの差し替えではフォームは再マウントされず、従来は表
  // 示版の変化検知だけが入力を整えていたため、パネル起点では
  // フォームの入力が残ったまま変化検知が走り、起点側にも破棄
  // お知らせが出得た（request_id が変わる場合と挙動が割れてい
  // た）。ここで先に入力をリセットし、同時に変わった表示キー
  // を switchHandledKeyRef へ印付けすることで、下の変化検知
  // はお知らせを重ねない。宣言順もこの購読を先にし、同じコ
  // ミットでは必ずこちらが先に走る。
  const switchEvent = useWaitingSwitchEvent(item.id);
  const seenSwitchSeqRef = useRef(0);
  useEffect(() => {
    if (!switchEvent || switchEvent.seq <= seenSwitchSeqRef.current)
      return;
    seenSwitchSeqRef.current = switchEvent.seq;
    switchHandledKeyRef.current = displayRequestKey;
    setSelections(questions.map(() => null));
    setTexts(questions.map(() => ""));
    setSent(false);
    setError(null);
    if (consumeWaitingSwitchDiscard(item.id, editingOwnerId))
      setVersionDiscardNotice(true);
    // この effect は切り替えイベントが新しくなったときだけ処
    // 理する。questions はその瞬間の表示中の依頼のものを読む
    // ためのもので、依存には入れない。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [switchEvent, editingOwnerId, item.id, displayRequestKey]);
  useEffect(() => {
    if (seenDisplayRequestKeyRef.current === displayRequestKey) return;
    const hadInput =
      selections.some((v) => v != null) ||
      texts.some((t) => (t ?? "").trim() !== "");
    seenDisplayRequestKeyRef.current = displayRequestKey;
    // 【fix6】切り替えイベントと同時に変わった表示は、上の切
    // り替え購読が既に入力をリセットし、お知らせも
    // discardedOwners の判定で出し分け済み。ここで重ねて立て
    // ない（パネル起点の版だけの差し替えで、起点側にまで破棄
    // お知らせが出ていた不整合の修正）。切り替えと無関係な変
    // 化（畳んでいる間の追従など）は従来どおり知らせる。
    const fromSwitch = switchHandledKeyRef.current === displayRequestKey;
    if (fromSwitch) switchHandledKeyRef.current = null;
    setSelections(questions.map(() => null));
    setTexts(questions.map(() => ""));
    setSent(false);
    setError(null);
    if (hadInput && !fromSwitch) setVersionDiscardNotice(true);
    // この effect は表示中の依頼が変わったときだけ走る。
    // selections／texts／questions は変わった瞬間の値を読むため
    // のもので、依存には入れない（入れると入力のたびに走る）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayRequestKey]);
  // 【fix3】差し替えのお知らせから新しい版へ切り替える。本人の
  // 操作で切り替える形（くろにゃん指定）。入力は破棄し、ピンを
  // 外して最新表示へ進む。表示が新しい依頼に変われば、上の表示版
  // の変化検知が state を新しい依頼向けに整える（既に入力を空に
  // してあるため、破棄のお知らせは出ない）。
  // 【fix5、くろにゃん再レビュー指摘1】ピンの解除は自分の持ち
  // 主分だけでは足りない。一覧と詳細の両方を開いていると、入
  // 力していない側もお知らせ表示のために自分のピンを立ててお
  // り（fix4 のピン条件）、片方の解除ではもう片方が握り続けて
  // 両方の表示が古いまま固まる。ここでは案件単位の切り替え
  // （requestWaitingSwitchToLatest）で全持ち主のピンを外し、
  // どちらの画面のボタンからでも1回で両方を最新へ進める。も
  // う片方に下書きがあれば、切り替えイベント経由でそちらへ破
  // 棄を知らせる（上の購読）。
  const switchToLatest = () => {
    setSelections(questions.map(() => null));
    setTexts(questions.map(() => ""));
    setSent(false);
    setError(null);
    setVersionDiscardNotice(false);
    requestWaitingSwitchToLatest(item.id, editingOwnerId);
  };
  if (!request || questions.length === 0) return null;
  // 猶予中（grace）の「済」も送信予定の応答として扱い、その間
  // は回答の送信を止める（段7-C-2：猶予が明ければ同じ依頼へ
  // 「済」が届くため、二重の解決経路を同時に開かない）。
  const hasPendingOp =
    !demoMode &&
    pendingOps.some(
      (o) =>
        o.itemId === item.id &&
        (o.state === "pending" || o.state === "grace"),
    );
  const unansweredCount = questions.filter(
    (_, i) => selections[i] == null && (texts[i] ?? "").trim() === "",
  ).length;
  const disabled =
    demoMode || buttonsDisabled || hasPendingOp || submitting || sent;
  // 【fix3】差し替えの間は送信ボタンを止める（古い版のまま送ら
  // ない。入力欄は止めないため、書いた文を写してから切り替え
  // られる）。解決済みのときは disabled 側（buttonsDisabled）
  // が既に真のため、ここでは差し替え分だけ足す。
  const submitDisabled = disabled || requestReplaced;
  const submit = async () => {
    // 必須ゲート（段7-A-1、仕様 §10.3）：未回答の質問が残って
    // いる間は送信しない（ボタン側の disabled と二重に守る）。
    if (submitDisabled || unansweredCount > 0) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.answerWaitingRequest({
        item_id: item.id,
        request_id: request.request_id,
        target_version: request.target_version ?? null,
        operation_id: newOperationId(),
        answers: questions.map((_, i) => ({
          index: i,
          selected_option: selections[i] ?? null,
          free_text: (texts[i] ?? "").trim() === "" ? null : (texts[i] ?? "").trim(),
        })),
      });
      setSent(true);
      // 【fix3】破棄のお知らせも消す（送信が通った時点で、古い
      // 版の話は終わっているため）。
      setVersionDiscardNotice(false);
      // 【item 69 subtask 2045 fix2、くろにゃん指摘2】送信成功で
      // 編集中ピンを明示的に外す。入力値が残るため hasAnyInput が
      // 真のままで、effect だけではピンが外れない。親
      // （WaitingResponseActions）が残る一覧カードではアンマウント
      // 時の解除も走らないため、ピンがある行は古い版のまま保持さ
      // れて依頼が解決しても部品が消えない。入力も空に戻し、
      // effect とも一致させる。やり直しパネルが開いている間は
      // パネル側がピンを握るため外さない。
      setSelections(questions.map(() => null));
      setTexts(questions.map(() => ""));
      if (!panelOpenRef.current) onEditingChange(item.id, false);
      void queryClient.invalidateQueries({ queryKey: ["items"] });
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "回答を送信できませんでした。通信状態を確認してもう一度お試しください。",
      );
    } finally {
      setSubmitting(false);
    }
  };
  if (sent) {
    // 送信後は通常、items の再取得で依頼が解決済みになりこの
    // 部品ごと消える（answerWaitingRequest が依頼を解決する）。
    // 再取得が遅れた間も行き止まりにしないため、閉じる導線
    // （一覧カードの畳み）をここにも出す。詳細側は戻る導線が
    // あるため onClose は渡さず、ボタンは出ない。編集中ピンは
    // 親（WaitingResponseActions）のアンマウント時クリーンアッ
    // プで外れる。
    return (
      <div className="mt-2">
        <p className="flex items-center gap-2 px-1 py-2 text-sm font-bold text-[var(--text)]" role="status">
          {/* 送信成功の合図に描画チェックを添える（段7-C-1、
              7C-1 と同じ線描画）。 */}
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="h-6 w-6 shrink-0"
            fill="none"
          >
            <circle cx="12" cy="12" r="10" stroke="var(--waiting)" strokeWidth={2} />
            <path
              className="vis-done-check-path"
              pathLength={1}
              d="M7.5 12.5l3 3 6-6.5"
              stroke="var(--waiting)"
              strokeWidth={2.4}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          回答を送りました。ありがとうございます！
        </p>
        {onClose && (
          <button
            type="button"
            aria-label={`「${item.title}」の確認依頼カードを閉じる`}
            onClick={onClose}
            className="mt-1 min-h-[44px] rounded-full border border-[var(--border)] px-4 text-sm font-bold text-[var(--text)]"
          >
            閉じる
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="mt-2">
      {/* 【item 69 subtask 2045 fix3、くろにゃん再レビュー指摘】
          依頼の差し替えのお知らせ。表示中の依頼が最新の依頼と
          違う（request_id か target_version が変わった）ときは、
          古い版のまま送信できない。黙って消さず、ここで知らせて
          本人の操作で新しい版へ切り替える（パネルの「確認依頼が
          差し替わりました」と同じ文面の系統）。畳んだカードでは
          ピンが外れて表示が最新へ追従するため、このお知らせが出
          るのは編集中ピンで古い版が表示されている間だけ。 */}
      {requestReplaced && (
        <div className="mb-2">
          <p className="text-sm font-bold" style={{ color: "var(--waiting-text)" }} role="alert">
            {versionOnlyReplaced
              ? "対象の版が差し替わりました。この画面からは送信できません。下のボタンから新しい版を表示できます。"
              : "確認依頼が差し替わりました。この画面からは送信できません。下のボタンから新しい依頼を表示できます。"}
          </p>
          <div className="mt-1">
            <button
              type="button"
              aria-label={`「${item.title}」の新しい依頼を表示する`}
              onClick={switchToLatest}
              className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--text)]"
            >
              新しい依頼を表示する
            </button>
          </div>
        </div>
      )}
      {/* 【fix3】畳んでいる間に依頼の版が変わり、入力を破棄した
          ときのお知らせ。表示が最新へ追従する間はピンが無いため、
          版の変化は上の effect で検知して state を整え直す。入力
          があった場合だけ出す（入力が無ければ黙って新しい版へ）。 */}
      {versionDiscardNotice && (
        <div className="mb-2">
          <p className="text-sm font-bold" style={{ color: "var(--waiting-text)" }} role="alert">
            依頼が変わりました。入力していた内容は新しい版では使えないため破棄しました。
          </p>
          <div className="mt-1">
            <button
              type="button"
              aria-label={`「${item.title}」の依頼変更のお知らせを閉じる`}
              onClick={() => setVersionDiscardNotice(false)}
              className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--text)]"
            >
              閉じる
            </button>
          </div>
        </div>
      )}
      {!expanded && (
        <>
          {!panelOpen && (
            <p className="mb-3 text-xs font-bold text-[var(--text)] opacity-80" role="status">
              質問が{questions.length}件あります（全問回答が必要です）。「回答する」を押して答えてください。
            </p>
          )}
          {okLine && (
            <p className="vis-waiting-steps mb-1 text-xs leading-relaxed">
              {okLine}
            </p>
          )}
          <div className="vis-confirm-area">
            <div className="flex gap-2">
              <button
                type="button"
                aria-label={`「${item.title}」のやり直しを依頼する`}
                disabled={buttonsDisabled}
                onClick={onOpenRedo}
                className="vis-redo-btn min-h-[44px] flex-1 rounded-full px-3 text-[15px] font-extrabold disabled:opacity-50"
              >
                ↩ やり直し
              </button>
              <button
                type="button"
                aria-label={`「${item.title}」の質問に回答する`}
                disabled={buttonsDisabled}
                onClick={() => onExpand?.()}
                className="vis-done-btn min-h-[44px] flex-1 rounded-full px-3 text-[15px] font-extrabold disabled:opacity-50"
              >
                回答する
              </button>
            </div>
          </div>
        </>
      )}
      {/* 【item 69 subtask 2045 fix2、くろにゃん指摘3】畳んだカード
          でも質問フォームは隠したままマウントし、入力 state を
          保持する。旧版は畳むとフォームごと消え、選択と自由入力が
          state ごと失われていた（ピンだけ残る退行）。旧シート版は
          閉じても保持していたため、ここで同じ挙動へ戻す。hidden
          の中身は表示されずフォーカスも当たらない。ピンは上の
          effect（expanded 条件）が畳んだ時点で外す。 */}
      <div hidden={!expanded}>
      {/* カード内に直置きするため、シート時代のスクロール枠は
          無くし、カード自体のスクロールに任せる。 */}
      <div className="flex flex-col gap-3">
        {questions.map((q, i) => {
          const unanswered =
            selections[i] == null && (texts[i] ?? "").trim() === "";
          // 表示する選択肢：末尾に「その他」を自動で足す（既に
          // 含まれている場合は足さない）。選択肢なしの質問は
          // そのまま（「その他」も出ない）。
          const displayOptions =
            q.options.length > 0 && !q.options.includes(OTHER_OPTION_LABEL)
              ? [...q.options, OTHER_OPTION_LABEL]
              : q.options;
          const otherSelected = selections[i] === OTHER_OPTION_LABEL;
          return (
            <fieldset
              key={i}
              className="vis-question-card rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-3"
            >
              <legend className="sr-only">
                質問{i + 1}：{q.text}
              </legend>
              <div className="mb-2 flex items-start gap-2">
                <span
                  className="mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-extrabold"
                  style={{
                    background: "var(--waiting-chip-bg)",
                    color: "var(--waiting-text)",
                  }}
                >
                  Q{i + 1}
                </span>
                <span className="min-w-0 flex-1 text-sm font-bold leading-snug text-[var(--text)]">
                  {q.text}
                </span>
                {unanswered && (
                  <span className="shrink-0 rounded-full border border-[var(--border)] px-2 py-0.5 text-[11px] font-bold text-[var(--dim)]">
                    未回答
                  </span>
                )}
              </div>
              {displayOptions.length > 0 && (
                <div
                  className="mb-2 flex flex-wrap gap-2"
                  role="radiogroup"
                  aria-label={`質問${i + 1}の選択肢`}
                >
                  {displayOptions.map((opt) => {
                    const selected = selections[i] === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={`質問${i + 1}で「${opt}」を選ぶ`}
                        disabled={disabled}
                        onClick={() => {
                          const selecting = selections[i] !== opt;
                          setSelections((prev) =>
                            prev.map((v, j) =>
                              j === i ? (v === opt ? null : opt) : v,
                            ),
                          );
                          // 「その他」は自由入力から答える形：選ん
                          // だらその質問の入力欄へフォーカスを移す
                          // （入力欄はこの選択で表示されるため、表
                          // 示後にフォーカスする）。
                          if (selecting && opt === OTHER_OPTION_LABEL) {
                            setTimeout(() => {
                              textRefs.current[i]?.focus();
                            }, 0);
                          }
                        }}
                        className="min-h-[44px] rounded-full border px-4 py-2 text-sm font-bold disabled:opacity-50"
                        style={
                          selected
                            ? {
                                background: "var(--waiting-chip-bg)",
                                borderColor: "var(--waiting)",
                                color: "var(--waiting-text)",
                              }
                            : {
                                background: "var(--surface-raised)",
                                borderColor: "var(--border)",
                                color: "var(--text)",
                              }
                        }
                      >
                        {selected ? "✓ " : ""}
                        {opt}
                      </button>
                    );
                  })}
                </div>
              )}
              {(q.allow_free_text || otherSelected) && (
                <>
                  <label
                    className="mb-1 block text-xs font-bold text-[var(--dim)]"
                    htmlFor={`q-free-${item.id}-${i}-${idSuffix}`}
                  >
                    {otherSelected
                      ? "「その他」の内容（自由入力）"
                      : "自由入力（任意）"}
                  </label>
                  <textarea
                    {...FIELDS.answerWaitingRequest.answers.free_text}
                    ref={(el) => {
                      textRefs.current[i] = el;
                    }}
                    id={`q-free-${item.id}-${i}-${idSuffix}`}
                    value={texts[i] ?? ""}
                    onChange={(e) =>
                      setTexts((prev) =>
                        prev.map((v, j) => (j === i ? e.target.value : v)),
                      )
                    }
                    rows={2}
                    disabled={disabled}
                    placeholder={
                      otherSelected
                        ? "「その他」の内容を入力"
                        : "選んだ理由や補足があれば"
                    }
                    style={
                      otherSelected
                        ? {
                            borderColor: "var(--waiting)",
                            boxShadow: "0 0 0 2px var(--waiting-chip-bg)",
                          }
                        : undefined
                    }
                    className="vis-input w-full rounded-xl border px-3 py-2 text-base disabled:opacity-50"
                  />
                </>
              )}
            </fieldset>
          );
        })}
      </div>
      {unansweredCount > 0 && (
        <p className="mt-2 text-xs font-bold text-[var(--dim)]" role="status">
          未回答の質問が{unansweredCount}件あります。すべての質問に答えると送信できます。
        </p>
      )}
      {error && (
        <p className="mt-2 text-sm font-bold" style={{ color: "var(--waiting-text)" }} role="alert">
          {error}
        </p>
      )}
      {demoMode && (
        <p className="mt-2 text-sm font-bold text-[var(--dim)]" role="status">
          ダミー表示中は操作できません
        </p>
      )}
      {hasPendingOp && (
        <p className="mt-2 text-sm font-bold" style={{ color: "var(--waiting-text)" }} role="status">
          別の応答が同期待ちです。送信が終わってから回答してください。
        </p>
      )}
      {okLine && (
        <p className="vis-waiting-steps mt-2 text-xs leading-relaxed">{okLine}</p>
      )}
      <div className="vis-confirm-area">
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            aria-label={`「${item.title}」のやり直しを依頼する`}
            disabled={buttonsDisabled || requestReplaced}
            onClick={onOpenRedo}
            className="vis-redo-btn min-h-[44px] flex-1 rounded-full px-3 text-[15px] font-extrabold disabled:opacity-50"
          >
            ↩ やり直し
          </button>
          <button
            type="button"
            aria-label={`「${item.title}」の質問への回答を送る`}
            disabled={submitDisabled || unansweredCount > 0}
            onClick={() => void submit()}
            className="vis-done-btn min-h-[50px] flex-1 rounded-full px-3 text-[15px] font-extrabold disabled:opacity-50"
          >
            {submitting ? "送信中…" : "回答して済みにする"}
          </button>
        </div>
      </div>
      </div>
    </div>
  );
}

/* 送れなかった応答の控えをカード上にも出す（item 139 subtask
   1869、2026-11-30：sub 1816 の調査 方針5）。
   stale-request／closed-by-other／comment-unrecorded の預かりは、
   従来は Home のライブ欄と確認タブのバナー
   （PendingWaitingBannerDisplay）にしか出ず、応答したカード自体
   には何も出なかったため、本人には「押したのに消えた」に見えて
   いた。カード上（対応待ちタブ・一覧・詳細）に、バナーと同じ内
   容（種別・コメント・コピー・破棄）と、差し替えられた場合の送り
   直し導線を出す。pending／grace の預かりはカード側の既存の同
   期待ち・猶予表示が担うため、ここでは扱わない。移行未完了の控
   えのうち、預かり一覧に無い表示専用のものもここで拾う（預かり
   一覧にある移行未完了の控えは、停止状態のときに状態表示の代わ
   りに移行の案内を出す）。 */
function WaitingUndeliveredOpNotice({
  item,
  respondRequestId,
  onRespond,
}: {
  item: SummaryItem;
  // 差し替え先の新しい依頼の request_id。stale-request の預か
  // りで、新しい依頼が開いていて onRespond が渡されているとき
  // だけ「新しい依頼に答える」ボタンを出す。カードに
  // WaitingResponseActions が無い場合（waitingResponse なし）
  // は null のままで、送り直しは確認タブのカード側に任せる。
  respondRequestId: string | null;
  onRespond?: (op: PendingWaitingOp) => void;
}) {
  const ops = usePendingWaitingOps();
  const migrationIncomplete = useMigrationIncompleteOps();
  const migrationIncompleteIds = new Set(
    migrationIncomplete.map((op) => op.operationId),
  );
  const undelivered: PendingWaitingOp[] = [];
  for (const op of ops) {
    if (op.itemId !== item.id) continue;
    if (
      op.state === "stale-request" ||
      op.state === "closed-by-other" ||
      op.state === "comment-unrecorded"
    ) {
      undelivered.push(op);
    }
  }
  // 表示専用の移行未完了の控え（従来キーから消えた後に残るもの）
  // は預かり一覧には無いため、別に拾う。
  for (const op of migrationIncomplete) {
    if (op.itemId !== item.id) continue;
    if (undelivered.some((row) => row.operationId === op.operationId))
      continue;
    undelivered.push(op);
  }
  undelivered.sort((a, b) => a.createdAt - b.createdAt);
  if (undelivered.length === 0) return null;
  return (
    <div className="mb-2 space-y-2">
      {undelivered.map((op) => (
        <div key={op.operationId}>
          <p className="text-sm font-bold text-[var(--text)]" role="status">
            送信できなかった「{op.kind === "done" ? "済み" : "やり直し"}」の応答があります
          </p>
          {op.comment && (
            <div className="mt-0.5 flex flex-wrap items-start gap-2">
              <p className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere] text-sm text-[var(--dim)]">
                {op.comment}
              </p>
              <CopyButton
                text={op.comment}
                label="コピー"
                ariaLabel="未送信のコメントをコピーする"
              />
            </div>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span
              className="text-sm font-bold"
              style={{ color: "var(--waiting-text)" }}
              role="status"
            >
              {migrationIncompleteIds.has(op.operationId)
                ? "保存先の移行が完了していません。このページを閉じると控えが失われる場合があります。コメントをコピーして、旧バージョンのタブを閉じてください。"
                : op.state === "stale-request"
                  ? "依頼が更新されたため未送信です。内容は端末に残っています"
                  : op.state === "closed-by-other"
                    ? "この依頼は別の応答で終了しました。内容は端末に残っています"
                    : "応答は確定したがコメントは未記録です。コメントは端末に残っています"}
            </span>
            {op.state === "stale-request" &&
              onRespond &&
              respondRequestId != null &&
              respondRequestId !== op.requestId && (
                <button
                  type="button"
                  aria-label={`「${item.title}」の新しい依頼に答える`}
                  onClick={() => onRespond(op)}
                  className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--text)]"
                >
                  新しい依頼に答える
                </button>
              )}
            {op.state === "stale-request" &&
              !onRespond &&
              item.waiting_request != null &&
              item.waiting_request.request_id !== op.requestId && (
                <span className="text-xs font-bold text-[var(--dim)]">
                  確認タブで新しい依頼に答えられます
                </span>
              )}
            <button
              type="button"
              aria-label={`「${item.title}」の未送信の応答控えを破棄する`}
              onClick={() => removePendingWaitingOp(op.operationId)}
              className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--dim)]"
            >
              破棄
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function WaitingResponseActions({
  item,
  latestItem,
  onEditingChange,
  okLine,
  expanded = true,
  onExpand,
  onCollapse,
}: WaitingResponseProps & { item: SummaryItem }) {
  // 【item 69 subtask 2045 fix4、くろにゃん再レビュー指摘(d)後半】
  // この部品の item は、呼び出し側が渡す表示版（編集中ピンで凍結
  // された版。一覧側は WaitingList の displayItems、詳細側は
  // QueueDetail の displayWaitingItem）。下のフォームの key は
  // この表示版の request_id にする。
  // 【fix5、くろにゃん再レビュー指摘3】ただしこの部品の中では
  // displayWaitingItem は item の別名であり、key の値は従来の
  // item.waiting_request?.request_id と同じになる（key の変更
  // 自体は実質無変化）。key の役割は、表示中の依頼が差し替わっ
  // たときにフォームの state を破棄する同一性の印に留まる。
  // fix4 で実際に効いたのは key ではなくピン条件の方（お知ら
  // せ表示中は入力が無くてもピンを保持し、表示版を凍結し続け
  // る）で、一覧が新版に追いついてもフォームが作り直されな
  // かったのはそのため。
  const displayWaitingItem = item;
  const demoMode = useDemoMode();
  const queryClient = useQueryClient();
  // 【item 69 subtask 2045 fix2、くろにゃん指摘4】この部品の
  // インスタンスを編集中ピンの持ち主にする。useId はマウント
  // ごとに一意のため、一覧カードと詳細カードが同じ案件の応答
  // カードを同時に持っても、片方の false がもう片方のピンを奪わ
  // ない。フォーム・パネル・クリーンアップはすべてこの持ち主付き
  // のコールバックでピンを触る。
  const ownerId = useId();
  // id の接尾辞用に useId の記号を落とす（:r0: → r0）。
  const instanceSuffix = ownerId.replace(/[^a-zA-Z0-9_-]/g, "");
  const setEditing = useCallback(
    (itemId: number, editing: boolean) =>
      onEditingChange(ownerId, itemId, editing),
    [ownerId, onEditingChange],
  );
  // この案件の預かり（端末に保存済みの未送信応答）。pending の
  // 預かりがある間は済み／やり直しボタンを無効化する（その応答は
  // 同期エンジンが届けている最中）。stale-request の預かりだけの
  // 場合は、新しい依頼へ改めて応答できるようボタンは有効に戻す。
  // デモ表示中は預かりの仕組み自体を使わず、ボタンも無効化する。
  const pendingOps = usePendingWaitingOps();
  const hasPendingOp =
    !demoMode &&
    pendingOps.some((o) => o.itemId === item.id && o.state === "pending");
  // 同期待ちの預かりの保存先（item 139 subtask 1869）：端末への
  // 保存ができない環境では、IndexedDB の退避ストアへ逃がした控
  // え（evacPersisted）と、退避もできずメモリ保持だけの控えで
  // 文言を分ける。退避済みならページを閉じても控えは残る。
  const pendingMemoryUnpersisted =
    !demoMode &&
    pendingOps.some(
      (o) =>
        o.itemId === item.id &&
        o.state === "pending" &&
        o.memoryOnly &&
        !o.evacPersisted,
    );
  const pendingMemoryPersisted =
    !demoMode &&
    pendingOps.some(
      (o) =>
        o.itemId === item.id &&
        o.state === "pending" &&
        o.memoryOnly &&
        o.evacPersisted,
    );
  // 「済」の送信猶予（grace）中の預かり（段7-C-2、仕様
  // §10.11(a)）：猶予の間はまだ送信されていないため、ボタンは
  // 同期待ちと同じく無効化するが、表示は同期待ちの文言ではな
  // く専用の取り消しバー（残り秒数＋「取り消す」）にする。
  const graceOp =
    !demoMode
      ? (pendingOps.find(
          (o) => o.itemId === item.id && o.state === "grace",
        ) ?? null)
      : null;
  // 猶予の残り秒数の表示用クロック。grace の預かりがある間だ
  // け 250ms 間隔で進める（表示が1秒単位で減るようにする）。
  const [graceNowMs, setGraceNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!graceOp) return;
    setGraceNowMs(Date.now());
    const timer = setInterval(() => setGraceNowMs(Date.now()), 250);
    return () => clearInterval(timer);
  }, [graceOp]);
  const graceSecondsLeft = graceOp
    ? Math.max(
        0,
        Math.ceil(((graceOp.graceUntil ?? 0) - graceNowMs) / 1000),
      )
    : 0;
  // 猶予中の取り消し：預かりは未送信のため、端末の預かりを消
  // すだけで取り消しが成立する（サーバー側の取り消しは不要。
  // 同期待ちの取り消し（subtask 1779）と違い照会もしない）。
  // 消した後はボタンが再び有効になり、押し直せる。
  // コメント付きで取り消した場合は、コメントを下書きとして
  // 戻しておく（item 139 subtask 1818）：次に済パネルを開いた
  // ときにそのまま復元され、書いた文が取り消しで消えない。
  const cancelGraceResponse = () => {
    if (!graceOp) return;
    if (graceOp.comment) {
      saveDoneDraft(item.id, graceOp.requestId, {
        comment: graceOp.comment,
        revision: newOperationId(),
      });
    }
    removePendingWaitingOp(graceOp.operationId);
  };
  // 応答する依頼は、カードに表示された open な依頼レコード
  // （waiting_request）で決める（対応待ち判定リファイン実装2、
  // subtask 975）。items.waiting_request_id は従来経路（案件が
  // 対応待ち）のときだけ立つため、単独依頼のカードでは null になる。
  // 掲載済み（published）の依頼だけが応答できる。
  const latestRequest = latestItem?.waiting_request ?? null;
  const latestRequestId = latestRequest?.request_id ?? null;
  const latestTargetVersion = latestRequest?.target_version ?? null;
  // カードに表示中の依頼（表示版）のID。【fix7】カード内「コ
  // メントを添える」の下書きキーに使う（パネル側は開いた依頼
  // のIDで復元する。表示と最新が一致する通常時は同じキーにな
  // り、カード内⇔パネルでコメントが引き継がれる）。
  const displayRequestId = item.waiting_request?.request_id ?? null;
  // 表示中の依頼の対象版（【item 69 subtask 2045 fix8】カード
  // 内コメント欄を開いている間の差し替え検知に使う。フォーム
  // 側は表示中の依頼（request）自身と latest を突き合わせる
  // が、こちらは表示版の item から取る）。
  const displayTargetVersion = item.waiting_request?.target_version ?? null;
  // カードに表示されている内容から導出する応答範囲と、その表
  // 示の整合（item 139 subtask 1330、Codex先生の再々々レ
  // ビュー指摘・高1）。照合値（presented_*）は最新の取得値で
  // はなく、本人が実際に見ている表示から作る。表示中の依頼文
  // と導出される対象範囲が食い違う表示（古い文面と新しい対
  // 象の混在）からは、表示が揃うまでパネルを開かない。この導
  // 出は openPanel の中で、基準にする表示（通常は item、差し
  // 替え引き継ぎ時は latestItem）ごとに行う（subtask 1818）。
  const buttonsDisabled =
    hasPendingOp ||
    graceOp != null ||
    demoMode ||
    latestRequest == null ||
    !latestRequest.published;
  // Use the request viewed when opening the sheet, even if the row changes.
  const [opened, setOpened] = useState<{
    kind: PendingWaitingOp["kind"];
    requestId: string;
    targetVersion: string | null;
    // パネルを開いた時点で見た依頼文（item 139 subtask 1324、
    // 高1）。応答はこの文面を presented_instruction としてサー
    // バーへ送り、現在の文面と照合させる。開いた後に確認が追
    // 加・変更されて文面が変わっていたら、この画面からは送信
    // できない（見ていない確認まで完了させない）。
    instruction: string | null;
    // パネルを開いた時点で見た応答範囲（item 139 subtask
    // 1328、高1／高2）：応答方式・単独依頼の対象・従来方式
    // の対象集合（未完了確認のID集合）。文面が同じまま対象
    // や集合だけが変わる変更（対象の付け替え・方式変更・確
    // 認の追加が文面の追随より先に確定した状態）は文面の照
    // 合では検出できないため、範囲もスナップショットして照
    // 合する。
    answerMode: "legacy" | "standalone" | null;
    targetSubtaskId: number | null;
    confirmationIds: number[];
    // パネルを開いた時点で実際に表示した応答範囲（item 139
    // subtask 1330、高1）：「済み」の確認パネルに完了する確
    // 認のタイトルを表示し、照合値はその表示から作る。方式と
    // タイトルは waitingDisplayScope（カード表示からの導出）
    // の結果をそのまま保持する。
    scopeMode: "legacy" | "standalone" | null;
    scopeTitles: string[];
  } | null>(null);
  const confirmingDone = opened?.kind === "done";
  const redoOpen = opened?.kind === "redo";
  // 構造化質問つき依頼（段7-A-1、仕様 §10.3／item 69 subtask
  // 2045 ディベート統合案）：質問フォームはカード内に直置きし、
  // 済み側の主ボタンは「回答して済みにする」1本にする。別シート
  // は廃止（回答中ピンはフォーム側の編集中ピンが握る）。「やり
  // 直し」は統合案どおり並べて残し、必須ガードの対象外とする
  // （sub 2052 決定）。
  const questions = item.waiting_request?.questions ?? [];
  const hasQuestions = questions.length > 0;
  const openedRequestId = opened?.requestId ?? null;
  const openedTargetVersion = opened?.targetVersion ?? null;
  const openedInstruction = opened?.instruction ?? null;
  const latestInstruction = latestRequest?.instruction ?? null;
  const [draft, setDraft] = useState<RedoDraft | null>(null);
  // 済みコメント（INBOX ステージ3、subtask 1632 の本体）：任意入力。
  // 空でも済みにできる。送信に失敗しても、預かり（op）にコメントが
  // 入っているため文面は失われない。
  // 下書き保存（item 139 subtask 1818、2026-11-29）：従来は永続化
  // しておらず、コメントを書いてパネルを閉じる／再描画されると文
  // 面が消えていた（sub 1816 の調査）。やり直しと同じ方式で、入力
  // のたびに端末へ下書き保存し、開くときに復元する。消えるのは確
  // 定送信が保存できたときだけ（閉じる・キャンセルでは消えない）。
  const [doneComment, setDoneComment] = useState("");
  const [doneDraftRevision, setDoneDraftRevision] = useState<string | null>(null);
  const [doneDraftStorageFailed, setDoneDraftStorageFailed] = useState(false);
  // カード内「コメントを添える」の開閉（【item 69 subtask 2045
  // fix7】、ディベート統合案の質問なし仕様）。コメント本文は
  // doneComment の state と下書き保存をパネル側と共有する。
  const [cardCommentOpen, setCardCommentOpen] = useState(false);
  // 【fix8】もう片方の画面からの案件単位の切り替えで、この
  // 画面のカード内コメントが破棄されたときのお知らせ（フォ
  // ーム側の versionDiscardNotice と同じ役割）。切り替えイ
  // ベントの購読が、自分の持ち主が discardedOwners に含ま
  // れていたときだけ立てる。
  const [cardDiscardNotice, setCardDiscardNotice] = useState(false);
  const [otherDrafts, setOtherDrafts] = useState<ReturnType<typeof readOtherRedoDrafts>>([]);
  const [draftStorageFailed, setDraftStorageFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panelOpen = confirmingDone || redoOpen;
  // 済みコメントの入力ハンドラ（【fix7】確認パネルの欄とカー
  // ド内「コメントを添える」の欄で共用）：state（doneComment）
  // と下書き保存を必ず共有し、どちらで書いても同じ文面になる。
  // 下書きのキーは、パネル表示中は開いた依頼（openedRequestId）、
  // カード内入力では表示中の依頼（displayRequestId）。パネルを
  // 開くときは openPanel が下書きから復元するため、カード内で
  // 書いた文はそのままパネル側へ引き継がれ、パネルで直した文
  // も（下書き経由で）カード側へ戻る。確定送信時は従来どおり
  // doneComment がコメント付き済として送られる。
  const handleDoneCommentChange = (text: string) => {
    setDoneComment(text);
    const draftRequestId = confirmingDone ? openedRequestId : displayRequestId;
    if (!draftRequestId) return;
    if (text === "") {
      if (doneDraftRevision) {
        setDoneDraftStorageFailed(
          !clearDoneDraft(item.id, draftRequestId, doneDraftRevision),
        );
        setDoneDraftRevision(null);
      }
      return;
    }
    const revision = newOperationId();
    setDoneDraftRevision(revision);
    setDoneDraftStorageFailed(
      !saveDoneDraft(item.id, draftRequestId, {
        comment: text,
        revision,
      }),
    );
  };
  // カード内「コメントを添える」の開閉（【fix7】）。開くとき
  // は確認パネルと同じく下書きから復元する（表示中の依頼の
  // キー）。開いている間は編集中ピンを持つ（既存のコメント入
  // 力と同じ扱い：パネル表示中は openPanel が握っているため、
  // 閉じる側はパネルが開いていないときだけピンを外す）。パネ
  // ルが開くときは openPanel 側でこちらを閉じ、コメント欄は
  // パネル内に一本化する。
  const toggleCardComment = () => {
    if (cardCommentOpen) {
      setCardCommentOpen(false);
      if (!panelOpen) setEditing(item.id, false);
      return;
    }
    if (displayRequestId) {
      const saved = readDoneDraft(item.id, displayRequestId);
      setDoneComment(saved.draft?.comment ?? "");
      setDoneDraftRevision(saved.draft?.revision ?? null);
      setDoneDraftStorageFailed(saved.draft != null && !saved.persisted);
    }
    setCardCommentOpen(true);
    setEditing(item.id, true);
  };
  const requestChanged =
    panelOpen &&
    (openedRequestId !== latestRequestId ||
      openedTargetVersion !== latestTargetVersion);
  const versionChanged =
    panelOpen &&
    openedRequestId === latestRequestId &&
    openedTargetVersion !== latestTargetVersion;
  // 【item 69 subtask 2045 fix8、あいすたん fix7 レビュー指摘
  // （本丸）】カード内「コメントを添える」を開いている間も、
  // 表示中の依頼と最新の依頼を突き合わせる。fix7 までは差し
  // 替え検知が requestChanged（panelOpen のときだけ）しか無
  // く、カード欄を開いて編集中ピンで表示版（v1）に固定して
  // いる間に依頼が v2 へ差し替わると、告知も切り替えボタン
  // も出ないまま固まっていた。ここで検知し、カード側にも告
  // 知と「新しい依頼を表示する」ボタンを出す（notices 内）。
  // 解決済み（最新の依頼が無い）は差し替えに含めない（フォ
  // ーム側の requestReplaced が requestResolved を除くのと
  // 同じ切り分け。後始末は下の解決時 effect が担う）。
  const cardRequestChanged =
    cardCommentOpen &&
    !panelOpen &&
    latestRequest != null &&
    (displayRequestId !== latestRequestId ||
      displayTargetVersion !== latestTargetVersion);
  // 版だけの差し替えか（告知の文面を分けるため。フォーム側
  // の versionOnlyReplaced と同じ判定）。
  const cardVersionOnlyChanged =
    cardRequestChanged && displayRequestId === latestRequestId;
  // 外部で解決された（最新の依頼が無くなった）状態。フォー
  // ム側の requestResolved と同じ定義（latestItem 自体が無
  // い場合も同じ扱い）。
  const requestResolved = latestRequest == null;
  // 依頼文の変化（subtask 1324、高1）：依頼ID・対象版が同じま
  // ま文面だけが変わっていたら、開いた画面の内容と現在の確認
  // 範囲が食い違っているため、この画面からは送信できない。
  const instructionChanged =
    panelOpen &&
    openedRequestId === latestRequestId &&
    openedTargetVersion === latestTargetVersion &&
    openedInstruction !== latestInstruction;
  // 応答範囲の変化（subtask 1328）：依頼ID・対象版・文面が同
  // じまま、方式・対象・対象集合だけが変わっていたら、開い
  // た画面の応答範囲と現在の範囲が食い違っているため、この
  // 画面からは送信できない。対象集合の現在値は最新の案件
  // （latestItem、無ければ表示中の item）から導出する。
  const latestAnswerMode = latestRequest?.answer_mode ?? null;
  const latestTargetSubtaskId = latestRequest?.target_subtask_id ?? null;
  // 最新の表示範囲のタイトル列（subtask 1332、高3）：開いた
  // 時点のタイトル列（opened.scopeTitles）と同じ形にそろえ
  // る。同じIDのまま改題された変更は、ID集合の比較では検出
  // できないため、タイトルも変化検知に含める。
  const latestScope = waitingDisplayScope(
    latestItem ?? item,
    (latestItem ?? item).status,
  );
  const latestScopeTitles =
    latestScope == null
      ? null
      : latestScope.mode === "legacy"
        ? latestScope.confirmationTitles
        : latestScope.targetTitle != null
          ? [latestScope.targetTitle]
          : [];
  const answerScopeChanged =
    panelOpen &&
    openedRequestId === latestRequestId &&
    openedTargetVersion === latestTargetVersion &&
    opened != null &&
    (opened.answerMode !== latestAnswerMode ||
      opened.targetSubtaskId !== latestTargetSubtaskId ||
      JSON.stringify(opened.confirmationIds) !==
        JSON.stringify(answerScopeSubtaskIds(latestItem ?? item)) ||
      (latestScopeTitles != null &&
        opened.scopeMode === latestScope?.mode &&
        JSON.stringify(opened.scopeTitles) !==
          JSON.stringify(latestScopeTitles)));
  const visibleContentChanged = panelOpen && !requestChanged && latestItem != null &&
    (latestItem.content_updated_at ?? latestItem.updated_at) !==
      (item.content_updated_at ?? item.updated_at);
  const comment = draft?.comment ?? "";

  // baseItem は「表示の基準にする案件スナップショット」。通常の
  // 開く操作ではカード表示（item）、パネル開放中の差し替えから
  // 新しい依頼へ引き継ぐとき（subtask 1818）は最新の案件
  // （latestItem）を渡す。照合値は常に baseItem の表示から作る。
  const openPanel = (
    kind: PendingWaitingOp["kind"],
    baseItem: SummaryItem = item,
    opts?: { force?: boolean },
  ) => {
    // パネルを開く時点の依頼（ID＋対象版）が、カードに表示された
    // 依頼と一致するときだけ開く。ポーリングで差し替わっていたら、
    // 古いカードからは開かない（subtask 975：版の差し替えも防ぐ）。
    // 押し直し（item 139 subtask 1779）：もう一方のパネルが開いて
    // いる間は、キャンセルを挟まずそのまま切り替えられるようにす
    // る（同じ種類の再クリックだけを弾く）。やり直しの下書きは入
    // 力のたびに保存されているため、切り替えても失われない。
    // force は差し替え引き継ぎ専用：同じ種類のパネルが開いたま
    // ま、新しい依頼のスナップショットで開き直す。
    const displayedRequest = baseItem.waiting_request ?? null;
    const baseScope = waitingDisplayScope(baseItem, baseItem.status);
    if (
      ((panelOpen && opened?.kind === kind) && !opts?.force) ||
      buttonsDisabled ||
      !latestRequest ||
      !latestRequest.published ||
      latestRequest.request_id !== displayedRequest?.request_id ||
      (latestRequest.target_version ?? null) !==
        (displayedRequest?.target_version ?? null)
    )
      return;
    // 表示の整合ゲート（subtask 1330、高1）：表示中の依頼文と
    // 表示から導出される応答範囲が食い違う間は、パネルを開か
    // ない。文面の追随が届いて表示が揃えば、次に開くときには
    // 通る。
    if (baseScope && !baseScope.consistent) {
      setError(
        "確認の内容が更新途中です。表示が揃うまで送信できません。少し待ってから開き直してください。",
      );
      return;
    }
    setError(null);
    // 【fix7】パネルを開くときはカード内「コメントを添える」
    // の欄を閉じ、コメント欄をパネル内に一本化する（本文は
    // doneComment と下書きで共有済みのため失われない）。編
    // 集中ピンはこの後の setEditing(true) が引き続き握る。
    setCardCommentOpen(false);
    if (kind === "done") {
      // 済みコメントは下書きから復元する（subtask 1818）：前回
      // 書きかけて閉じた文があればそのまま戻る。下書きが無け
      // れば空から始める。
      const saved = readDoneDraft(item.id, latestRequest.request_id);
      setDoneComment(saved.draft?.comment ?? "");
      setDoneDraftRevision(saved.draft?.revision ?? null);
      setDoneDraftStorageFailed(saved.draft != null && !saved.persisted);
    }
    if (kind === "redo") {
      const saved = readRedoDraft(item.id, latestRequest.request_id);
      setDraft(saved.draft);
      setDraftStorageFailed(saved.draft != null && !saved.persisted);
      setOtherDrafts(readOtherRedoDrafts(item.id, latestRequest.request_id));
    }
    setEditing(item.id, true);
    setOpened({
      kind,
      requestId: latestRequest.request_id,
      targetVersion: latestRequest.target_version ?? null,
      // 照合値は表示された内容から作る（subtask 1330、高1）：
      // 文面・方式・対象はカードに表示された依頼
      // （displayedRequest）から取り、最新の取得値
      // （latestRequest）が表示より先行していても混ぜない。
      // 表示と最新がずれていれば、開いた直後の変化検知
      // （instructionChanged / answerScopeChanged）が送信を止
      // める。
      instruction: displayedRequest?.instruction ?? null,
      // 応答範囲のスナップショット（subtask 1328）：対象集合は
      // 表示中の案件のサブタスクから導出する（本人が見ている
      // 集合がそのまま範囲になる）。
      answerMode: displayedRequest?.answer_mode ?? null,
      targetSubtaskId: displayedRequest?.target_subtask_id ?? null,
      confirmationIds: answerScopeSubtaskIds(baseItem),
      scopeMode: baseScope?.mode ?? null,
      scopeTitles: baseScope
        ? baseScope.mode === "legacy"
          ? baseScope.confirmationTitles
          : baseScope.targetTitle != null
            ? [baseScope.targetTitle]
            : []
        : [],
    });
  };

  // パネルを開いた後に依頼が差し替わった場合の引き継ぎ
  // （item 139 subtask 1818、2026-11-29）：従来は確定ボタンが
  // 無言で無効化されるだけで、閉じて開き直すしかなかった。こ
  // こでは同じ種類のパネルを、最新の案件表示（latestItem）を
  // 基準に開き直して、その場で新しい依頼へ応答し直せるように
  // する。入力中のコメントは下書き（済・やり直しとも保存済み）
  // から復元されるため、引き継ぎで文面は失われない。
  const reopenWithLatestRequest = () => {
    if (!opened || !latestItem) return;
    openPanel(opened.kind, latestItem, { force: true });
    // 【item 69 subtask 2045 fix5、くろにゃん再レビュー指摘2】
    // パネル側のボタンからも、フォーム側と同じ案件単位の切り
    // 替えを行う。従来はパネルを開き直すだけで編集中ピンが残
    // り、フォームの表示は古い版のままだった（パネルが閉じる
    // だけで、フォーム側のボタンをもう一度押す必要があった）。
    // 全持ち主のピンを外して表示を最新へ進め、パネルは最新の
    // スナップショットで開いたままにする。
    // 【fix6、あいすたんレビュー指摘2】フォーム側は切り替えイ
    // ベントを購読し、起点がフォームでもパネルでも同じ契約
    // （入力リセット＋お知らせは discardedOwners のときだけ）
    // で処理する。版だけの差し替え（フォームが再マウントされ
    // ない）でも、パネル起点でフォームの入力が残ったまま変化
    // 検知が走って起点側にお知らせが出る不整合は起きない。
    requestWaitingSwitchToLatest(item.id, ownerId);
  };

  const closePanel = useCallback(() => {
    setOpened(null);
    setEditing(item.id, false);
  }, [item.id, setEditing]);

  // パネル状態の最新値を effect から読むための ref（フォーム
  // 側の panelOpenRef と同じ理由：クリーンアップや購読が作
  // られた時点の値ではなく、実行時点の最新を見るため）。
  const panelOpenRef = useRef(panelOpen);
  panelOpenRef.current = panelOpen;

  // 【item 69 subtask 2045 fix8】カード側の「新しい依頼を表
  // 示する」。フォーム側の switchToLatest と同じ契約：自分
  // の入力（カード内コメント）はその場でリセットし、切り替
  // えは案件単位（requestWaitingSwitchToLatest）で行って全
  // 持ち主のピンを外す。起点は自分（ownerId）のため、こち
  // らに破棄お知らせは出ない。もう片方の画面に下書きがあれ
  // ば、切り替えイベント経由でそちらへ破棄を知らせる。
  const switchCardToLatest = () => {
    setCardCommentOpen(false);
    setDoneComment("");
    setDoneDraftRevision(null);
    setError(null);
    setCardDiscardNotice(false);
    requestWaitingSwitchToLatest(item.id, ownerId);
  };

  // Esc でパネルを閉じる（従来のボトムシートと同じ操作感）。
  useEffect(() => {
    if (!panelOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closePanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panelOpen, closePanel]);

  // W1（subtask 1884）：応答ボタンは展開時の詳細の中へ移ったため、
  // 詳細を閉じるとこのコンポーネントがアンマウントされる。パネルを
  // 開いたまま閉じたときは、編集中のピン（WaitingList の
  // editingIds）を外してから外れる。開いていないときの false 呼び
  // 出しは、WaitingList 側で何もしない（既に外れているため）。
  useEffect(
    () => () => {
      setEditing(item.id, false);
    },
    [item.id, setEditing],
  );

  // 【item 69 subtask 2045 fix8】カード内コメントの入力有無
  // を共用ストアへ登録する（フォーム側の登録と同じ仕組み）。
  // もう片方の画面から案件単位の切り替えが起きたとき、この
  // 画面に下書きがあるかを切り替え側が判定し、破棄を知らせ
  // るために使う。質問ありのときはフォーム側が同じ持ち主
  // （ownerId）で登録を担うため、こちらは登録しない（二重に
  // 触るとフォーム側の登録を消してしまう）。アンマウント時
  // は登録を消す。
  const hasCardCommentInput =
    !hasQuestions && cardCommentOpen && doneComment.trim() !== "";
  useEffect(() => {
    if (hasQuestions) return;
    setWaitingInputPresence(ownerId, item.id, hasCardCommentInput);
  }, [hasQuestions, ownerId, item.id, hasCardCommentInput]);
  useEffect(
    () => () => {
      setWaitingInputPresence(ownerId, item.id, false);
    },
    [ownerId, item.id],
  );

  // 【item 69 subtask 2045 fix8】切り替えイベントの購読（フ
  // ォーム側の購読と同じ契約）：フォーム起点でもパネル起点
  // でも、カード側の入力はリセットして最新表示へ進み、お知
  // らせは「切り替え時点で入力があった被害側」に自分の持ち
  // 主が含まれていたときだけ出す（discardedOwners を1回だ
  // け消費する）。パネルが開いている間はパネル側の従来動作
  // （開き直しと変化検知）に任せ、ここでは触らない（
  // openPanel が下書きから復元したコメントを、切り替えイベ
  // ントで消してしまわないため）。質問ありのときの破棄お知
  // らせはフォーム側の購読が担う（持ち主が同じで、二重に消
  // 費しない）。
  const switchEvent = useWaitingSwitchEvent(item.id);
  const seenSwitchSeqRef = useRef(0);
  useEffect(() => {
    if (!switchEvent || switchEvent.seq <= seenSwitchSeqRef.current)
      return;
    seenSwitchSeqRef.current = switchEvent.seq;
    if (panelOpenRef.current) return;
    setCardCommentOpen(false);
    setDoneComment("");
    setDoneDraftRevision(null);
    setError(null);
    if (!hasQuestions && consumeWaitingSwitchDiscard(item.id, ownerId))
      setCardDiscardNotice(true);
  }, [switchEvent, item.id, ownerId, hasQuestions]);

  // 【item 69 subtask 2045 fix8、あいすたん fix7 レビュー指
  // 摘3への対応】外部で依頼が解決されたときの後始末。fix7
  // 時点の実コードにはこの後始末が無く（フォーム側には
  // requestResolved の effect があるが、こちらには無い）、
  // パネルが開いている間は「終了しています」の告知＋手動で
  // 閉じる従来動作で足りていた一方、カード欄だけを開いてい
  // る最中に外部解決されると、ボタンが無効化されて欄を閉じ
  // る導線自体が無くなり、cardCommentOpen と編集中ピンが残
  // りっぱなしになって表示版が凍結し続けていた。ここでは
  // パネルが開いていない場合に限り、カード欄を閉じてピン
  // を外し、最新表示へ進める（フォーム側の解決時の契約と
  // 同じ。コメント本文は依頼キーの下書きとして端末に残っ
  // ており、state だけを空に戻す）。
  useEffect(() => {
    if (!requestResolved || panelOpen || !cardCommentOpen) return;
    setCardCommentOpen(false);
    setDoneComment("");
    setDoneDraftRevision(null);
    setEditing(item.id, false);
  }, [requestResolved, panelOpen, cardCommentOpen, item.id, setEditing]);

  const submitDisabled =
    buttonsDisabled || requestChanged || instructionChanged || answerScopeChanged;

  /* 済確定の祝福アニメーション（段7-C-1、仕様 §10.15 の 7C-1）：
     保存が成功した時だけ、確定ボタンの上で円形フィル＋チェック
     描画を再生し（約560ms）、その後にパネルを閉じる。保存に
     失敗したらアニメーションは出さず、従来どおりエラー表示と
     入力保持になる。動きを減らす設定では祝福を省いて即時に
     閉じる。 */
  const reducedMotion = usePrefersReducedMotion();
  const [celebrating, setCelebrating] = useState(false);
  const celebrateTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (celebrateTimer.current != null) {
        window.clearTimeout(celebrateTimer.current);
        celebrateTimer.current = null;
      }
    },
    [],
  );
  const confirmDone = () => {
    if (celebrating) return;
    if (reducedMotion) {
      savePendingResponse("done");
      return;
    }
    const saved = savePendingResponse("done", { deferClose: true });
    if (!saved) return;
    setCelebrating(true);
    celebrateTimer.current = window.setTimeout(() => {
      celebrateTimer.current = null;
      setCelebrating(false);
      closePanel();
    }, 560);
  };

  // Persist the operation before attempting network delivery. Keep the exact
  // draft revision until the server acknowledges this operation.
  // deferClose=true の時は保存と送信開始だけ行い、パネルの
  // 閉じは呼び出し側（祝福アニメーション側）へ委ねる。戻り値は
  // 保存できたかどうか（早期リターン・保存失敗は false）。
  const savePendingResponse = (
    kind: PendingWaitingOp["kind"],
    opts?: { deferClose?: boolean },
  ): boolean => {
    if (!opened || opened.kind !== kind || submitDisabled) return false;
    if (kind === "redo" && !comment.trim()) return false;
    const op: PendingWaitingOp = {
      operationId: newOperationId(),
      itemId: item.id,
      itemTitle: item.title,
      kind,
      requestId: opened.requestId,
      // 対象版（subtask 975）：パネルを開いたときに表示されていた版。
      // サーバーは依頼レコードの版と一致するときだけ受け付ける。
      targetVersion: opened.targetVersion,
      // 見た依頼文（subtask 1324、高1）：サーバーは現在の文面と
      // 照合し、開いた後に文面が変わっていたら応答を受け付けない。
      presentedInstruction: opened.instruction,
      // 見た応答範囲（subtask 1328）：サーバーは現在の方式・
      // 対象・対象集合と照合し、開いた後に範囲が変わっていた
      // ら応答を受け付けない。
      presentedAnswerMode: opened.answerMode,
      presentedTargetSubtaskId: opened.targetSubtaskId,
      presentedConfirmationIds: opened.confirmationIds,
      // 見たタイトル（subtask 1332、高3）：パネルに実際に表示
      // したタイトル列（scopeTitles）から作る。従来方式の「済
      // み」は対象集合のタイトル列（表示順）、単独依頼は対象
      // の表示タイトル（表示されなかった場合は null）。
      presentedConfirmationTitles:
        opened.scopeMode === "legacy" && kind === "done"
          ? opened.scopeTitles
          : undefined,
      presentedTargetTitle:
        opened.scopeMode === "standalone"
          ? (opened.scopeTitles[0] ?? null)
          : undefined,
      // 済みコメント（INBOX ステージ3、subtask 1632）：任意入力。空
      // なら null（コメントなしの済み）。waiting_operations.comment
      // にだけ載せ、案件全体のメモ（status_note）へは混ぜない。
      comment:
        kind === "redo"
          ? comment
          : doneComment.trim() === ""
            ? null
            : doneComment.trim(),
      redoDraftRevision: kind === "redo" ? draft?.revision : undefined,
      createdAt: Date.now(),
      // 段7-C-2（仕様 §10.11(a)）：「済」だけは送信を5秒遅らせ、
      // その間だけ取り消せる状態（grace）で保存する。同期エン
      // ジンは grace を送らず、期限が来たら pending へ昇格させ
      // る（エンジン側の昇格 effect）。「やり直し」は従来どお
      // り即 pending で、取り消しは既存の subtask 1779 の機構
      // が担う。
      state: kind === "done" ? "grace" : "pending",
      graceUntil:
        kind === "done" ? Date.now() + WAITING_DONE_GRACE_MS : undefined,
    };
    if (!savePendingWaitingOp(op)) {
      setError(
        "端末に保存できなかったため送信していません。入力はそのまま残してあります。端末の空き容量やブラウザの設定を確認して、もう一度お試しください。",
      );
      return false;
    }
    // 済コメントの下書きは、確定の保存ができた時点で役目を終
    // える（subtask 1818）。revision が一致する下書きだけを消
    // すため、保存の直後に書き足された新しい下書きは残る。
    if (kind === "done" && doneDraftRevision) {
      clearDoneDraft(item.id, opened.requestId, doneDraftRevision);
      setDoneDraftRevision(null);
    }
    setError(null);
    if (!opts?.deferClose) closePanel();
    // 猶予中（grace）の預かりはキックしない：キックは pending
    // の預かりだけが対象で、猶予が明けて昇格した後にエンジン
    // の初見 effect が送信を始める。
    if (op.state === "pending") kickWaitingSync(op.operationId);
    return true;
  };

  // 同期待ちの応答の取り消し（item 139 subtask 1779）：預かりを
  // 取り下げて、反対側へ応答し直せる状態に戻す。サーバーが既に
  // 受領していた場合は記録側の取り消し（revertWaitingResponse）
  // まで行い、依頼を未解決へ戻す。未受領なら預かりを消すだけで
  // 同期は止まる（同期ループは試行のたびに預かりを読み直す）。
  // 取り下げと入れ違いに送信が届く競合を取りこぼさないよう、
  // 未受領の場合は少し置いて再確認し、届いていたら記録側の取
  // り消しへ切り替える。照会自体が失敗したら何も変えずに中断
  // する（受領の有無が分からないまま預かりを消さない）。
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelConfirming, setCancelConfirming] = useState(false);
  const cancelPendingResponse = async () => {
    if (cancelBusy) return;
    setCancelBusy(true);
    setError(null);
    try {
      const targets = pendingOps.filter(
        (o) => o.itemId === item.id && o.state === "pending",
      );
      for (const op of targets) {
        const first = await api.getItemWaitingState({
          item_id: item.id,
          operation_id: op.operationId,
        });
        if (first.operation_found) {
          await api.revertWaitingResponse({
            item_id: item.id,
            operation_id: op.operationId,
          });
          removePendingWaitingOp(op.operationId);
          continue;
        }
        removePendingWaitingOp(op.operationId);
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const second = await api.getItemWaitingState({
          item_id: item.id,
          operation_id: op.operationId,
        });
        if (second.operation_found) {
          await api.revertWaitingResponse({
            item_id: item.id,
            operation_id: op.operationId,
          });
        }
      }
      setCancelConfirming(false);
      void queryClient.invalidateQueries({ queryKey: ["items"] });
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "応答を取り消せませんでした。時間をおいてもう一度お試しください。",
      );
    } finally {
      setCancelBusy(false);
    }
  };

  // パネルを開いた後に依頼側が変わって、この画面から送信でき
  // なくなった状態（item 139 subtask 1818）：理由表示と、新し
  // い依頼へその場で引き継ぐ導線の表示条件に使う。
  const panelStale =
    requestChanged || instructionChanged || answerScopeChanged;
  // 送れなかった応答の送り直し先（item 139 subtask 1869）：新
  // しい依頼が開いていて、応答ボタンが有効なときだけ、カード上
  // の未送信の控えから「新しい依頼に答える」ボタンを出す。
  const staleRespondRequestId =
    latestRequest != null && latestRequest.published
      ? latestRequestId
      : null;

  // エラーの告知。パネルが開いている間はパネル内に、閉じている間は
  // ボタン行の上に出す（同じ告知を二重にマウントしない）。
  // 色は面に応じて読める --waiting-text を使う（subtask 1818）：
  // 従来の白文字（#ffffff）はヒーロー面の外では実質読めず、確
  // 定ボタンが無効化された理由が見えないことがあった。
  const notices = (
    <>
      {error && (
        <p className="mb-2 text-sm font-bold" style={{ color: "var(--waiting-text)" }} role="alert">
          {error}
        </p>
      )}
      {requestChanged && !versionChanged && (
        <p className="mb-2 text-sm font-bold" style={{ color: "var(--waiting-text)" }} role="alert">
          {latestRequestId
            ? latestItem != null
              ? "確認依頼が差し替わりました。この画面からは送信できません。下のボタンから新しい依頼を表示できます。"
              : "確認依頼が差し替わりました。この画面からは送信できません。閉じると新しい依頼を確認できます。"
            : "この確認依頼は終了しています。この画面からは送信できません。"}
        </p>
      )}
      {versionChanged && (
        <p className="mb-2 text-sm font-bold" style={{ color: "var(--waiting-text)" }} role="alert">
          {latestItem != null
            ? "対象の版が差し替わりました。この画面からは送信できません。下のボタンから新しい版を表示できます。"
            : "対象の版が差し替わりました。この画面からは送信できません。閉じると新しい版を確認できます。"}
        </p>
      )}
      {(instructionChanged || answerScopeChanged) && (
        <p className="mb-2 text-sm font-bold" style={{ color: "var(--waiting-text)" }} role="alert">
          {latestItem != null
            ? "確認の内容が変更されました。この画面からは送信できません。下のボタンから最新の内容を表示できます。"
            : "確認の内容が変更されました。この画面からは送信できません。閉じると最新の内容を確認できます。"}
        </p>
      )}
      {/* 【item 69 subtask 2045 fix8】カード内コメント欄を開
          いている間に依頼が差し替わったときの告知と切り替え
          ボタン（フォーム側の差し替えお知らせと同じ文面の系
          統）。パネル側の requestChanged と同じく、この画面
          からは送信できないことを知らせ、本人の操作（案件単
          位の切り替え）で新しい依頼へ進める。検知中は済／や
          り直しの主ボタンも無効化する（下のボタン行）。 */}
      {cardRequestChanged && (
        <p className="mb-2 text-sm font-bold" style={{ color: "var(--waiting-text)" }} role="alert">
          {cardVersionOnlyChanged
            ? "対象の版が差し替わりました。この画面からは送信できません。下のボタンから新しい版を表示できます。"
            : "確認依頼が差し替わりました。この画面からは送信できません。下のボタンから新しい依頼を表示できます。"}
        </p>
      )}
      {cardRequestChanged && latestItem != null && latestRequestId != null && (
        <div className="mb-2">
          <button
            type="button"
            aria-label={`「${item.title}」の新しい依頼を表示する`}
            onClick={switchCardToLatest}
            className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--text)]"
          >
            新しい依頼を表示する
          </button>
        </div>
      )}
      {/* 【fix8】もう片方の画面からの切り替えで、この画面の
          カード内コメントが破棄されたときのお知らせ（フォー
          ム側の versionDiscardNotice と同じ文面）。パネルを
          開いている間は出さない（notices はパネル内にも描画
          されるため、表示先をカード側に限る）。 */}
      {!panelOpen && cardDiscardNotice && (
        <div className="mb-2">
          <p className="text-sm font-bold" style={{ color: "var(--waiting-text)" }} role="alert">
            依頼が変わりました。入力していた内容は新しい版では使えないため破棄しました。
          </p>
          <div className="mt-1">
            <button
              type="button"
              aria-label={`「${item.title}」の依頼変更のお知らせを閉じる`}
              onClick={() => setCardDiscardNotice(false)}
              className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--text)]"
            >
              閉じる
            </button>
          </div>
        </div>
      )}
      {panelOpen && panelStale && latestItem != null && latestRequestId != null && (
        <div className="mb-2">
          <button
            type="button"
            aria-label={`「${item.title}」の新しい依頼を表示する`}
            onClick={reopenWithLatestRequest}
            className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--text)]"
          >
            新しい依頼を表示する
          </button>
        </div>
      )}
      {visibleContentChanged && (
        <p className="mb-2 text-sm text-[var(--dim)]" role="status">
          案件が更新されました。最新の内容はパネルを閉じて確認できます。
        </p>
      )}
      {redoOpen && draftStorageFailed && (
        <p className="mb-2 text-sm font-bold" style={{ color: "var(--waiting-text)" }} role="alert">
          端末に下書きを保存できません。このページを閉じる前に文を控えてください。
        </p>
      )}
      {(confirmingDone || cardCommentOpen) && doneDraftStorageFailed && (
        <p className="mb-2 text-sm font-bold" style={{ color: "var(--waiting-text)" }} role="alert">
          端末に下書きを保存できません。このページを閉じる前に文を控えてください。
        </p>
      )}
      {demoMode && (
        <p className="mb-2 text-sm font-bold" style={{ color: "var(--dim)" }} role="status">
          ダミー表示中は操作できません
        </p>
      )}
      {hasPendingOp && (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <p className="text-sm font-bold" style={{ color: "var(--waiting-text)" }} role="status">
            {pendingMemoryUnpersisted
              ? "この応答は同期待ちです。端末への保存ができない環境のため、このページを開いている間に自動で送信します（画面上部のバナーでも状態を確認できます）。"
              : pendingMemoryPersisted
                ? "この応答は端末に控えを保存済み・同期待ちです。通信が戻り次第、自動で送信します（画面上部のバナーでも状態を確認できます）。"
                : "この応答は端末に保存済み・同期待ちです。通信が戻り次第、自動で送信します（画面上部のバナーでも状態を確認できます）。"}
          </p>
          {/* 手動の再送ボタン（subtask 660）：本人が見ているカードの
              同期待ち表示からも、その場で再送を試みられるようにする。
              実際の再送は同期エンジンが担い、ここではこの案件の
              pending の預かりすべてへ手動再送のキックを送るだけ。 */}
          <button
            type="button"
            aria-label={`「${item.title}」の未送信の応答を今すぐ再送する`}
            onClick={() => {
              for (const o of pendingOps) {
                if (o.itemId === item.id && o.state === "pending") {
                  kickWaitingSync(o.operationId);
                }
              }
            }}
            className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--text)]"
          >
            今すぐ再送
          </button>
          {/* 応答の取り消し（item 139 subtask 1779）：同期待ちの間も
              応答を取り下げて、反対側へ押し直せるようにする。 */}
          {!cancelConfirming ? (
            <button
              type="button"
              aria-label={`「${item.title}」の同期待ちの応答を取り消す`}
              disabled={cancelBusy}
              onClick={() => setCancelConfirming(true)}
              className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--text)] disabled:opacity-50"
            >
              応答を取り消す
            </button>
          ) : (
            <>
              <span className="text-xs font-bold text-[var(--text)]">
                この応答を取り消しますか？
              </span>
              <button
                type="button"
                aria-label={`「${item.title}」の応答の取り消しを確定する`}
                disabled={cancelBusy}
                onClick={() => void cancelPendingResponse()}
                className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--text)] disabled:opacity-50"
              >
                {cancelBusy ? "取り消し中…" : "取り消す"}
              </button>
              <button
                type="button"
                aria-label="応答の取り消しをやめる"
                disabled={cancelBusy}
                onClick={() => setCancelConfirming(false)}
                className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--dim)] disabled:opacity-50"
              >
                やめる
              </button>
            </>
          )}
        </div>
      )}
      {graceOp && (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <p className="text-sm font-bold" style={{ color: "var(--waiting-text)" }} role="status">
            済みにしました。送信まであと{graceSecondsLeft}秒（取り消せます）
          </p>
          {/* 押した直後に分かる表示（item 139 subtask 1869）：端末
              への保存も退避ストアへの逃がしもできず、メモリ保持だ
              けの「済」は、このページを閉じると失われる。猶予の間
              にその場で知らせる（退避が確認できたら文言は消える）。 */}
          {graceOp.memoryOnly && !graceOp.evacPersisted && (
            <p className="w-full text-sm font-bold" style={{ color: "var(--waiting-text)" }} role="alert">
              端末への保存ができない環境のため、このページを閉じるとこの応答は失われます。送信されるまでページを開いたままにしてください。
            </p>
          )}
          <button
            type="button"
            aria-label={`「${item.title}」の済みを取り消す`}
            onClick={cancelGraceResponse}
            className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--text)]"
          >
            取り消す
          </button>
        </div>
      )}
      {/* 送れなかった応答の控えをカード上にも出す（item 139
          subtask 1869：sub 1816 の調査 方針5）。バナーにしか出な
          かった stale／closed-by-other／comment-unrecorded の預
          かりを、応答したカード自体にも出す。 */}
      <WaitingUndeliveredOpNotice
        item={item}
        respondRequestId={staleRespondRequestId}
        onRespond={
          buttonsDisabled
            ? undefined
            : (op) => openPanel(op.kind, latestItem ?? item, { force: true })
        }
      />
    </>
  );
  // 【subtask 2028、くろにゃん処方④】この上の線が、対応待ち詳細
  // で残す唯一の仕切り線（ボタンの上の1本）。細かい仕切り線は
  // 他に無い。まとまりの間は20px（mt-5）。
  return (
    <div className="mt-5 border-t border-[var(--border)] pt-3">
      {!panelOpen && notices}
      {hasQuestions ? (
        /* 構造化質問はカード内に直置き（item 69 subtask 2045、
           ディベート統合案）：フォームと「回答して済みにする」
           ボタンをこの場で出す。「やり直し」もフォーム内に並べ
           て残す（統合案どおり。必須ガードの対象外）。質問なし
           のときだけ下の通常のボタン行（済／やり直し）を使う。
           【fix2、くろにゃん指摘3】畳んだカードでもフォームは
           マウントしたままにし、ティーザー表示への切り替えは
           フォーム側が担う。畳むとフォームごと消えて入力が失わ
           れる退行を直す（旧シート版は閉じても保持していた）。 */
        <WaitingQuestionsForm
          key={displayWaitingItem.waiting_request?.request_id}
          item={displayWaitingItem}
          latestRequest={latestRequest}
          panelOpen={panelOpen}
          expanded={expanded}
          onExpand={onExpand}
          onEditingChange={setEditing}
          onOpenRedo={() => openPanel("redo")}
          buttonsDisabled={buttonsDisabled}
          okLine={okLine}
          onClose={onCollapse}
          idSuffix={instanceSuffix}
          editingOwnerId={ownerId}
        />
      ) : (
        <>
          {/* 【subtask 2028、再レビュー修正】手順末尾の「OKなら済」の一文は、
              仕切り線の内側・ボタン群（vis-confirm-area）の直上に置く。
              外（この div の前）に置くと mt-5 border-t pt-3 が間に挟ま
              ってボタンから30px超離れ、上の detailBody 末尾にも余白0px
              で張り付く。処方①の「ボタンの直上に小さく置く」はこの位置
              が正解。まとまりの間20pxはこの div の mt-5 が担う。 */}
          {okLine && (
            <p className="vis-waiting-steps mb-1 text-xs leading-relaxed">
              {okLine}
            </p>
          )}
          {/* 済み／やり直しのボタン行は常時表示し、確認と入力は
              カード内のインラインパネルで受ける（INBOX ステージ3、
              本人決定C「カード内に開く欄」。開閉は 0.2 秒）。 */}
          {/* ボタンの並びは JSX の順＝画面の順（左＝やり直し、右＝済み）
              にして Tab 順を表示順に合わせる（subtask 1663、レビュー
              指摘9）。
              【対応待ち練り直し・subtask 2007、2026-11-30 本人決定
              B】幅は左右均等、高さは 44px（旧仕様の済み広め
              1.45fr／50px は置き換え）。 */}
          {/* 段5-2（仕様 §6.2／§10.3）：2ピルはカード最下部の独立した
              確認エリア（.vis-confirm-area）の中に置き、本文や質問
              フォームの流れと分離する。様式は theme.css の
              vis-done-btn／vis-redo-btn に統一する。
              【subtask 2007】明るい面のカード（.vis-waiting-card）内
              では確認エリアの面は無効化され、ボタンはカードの面に
              直接並ぶ（箱の中の箱にしない）。 */}
          <div className="vis-confirm-area">
            <div className="flex gap-2">
              {/* 【item 69 subtask 2045 fix8】カード側で差し替
                  えを検知している間は主ボタンを無効化する。検
                  知を素通りして最新版のパネルを開き直すと、
                  request_id が変わった場合はカードで書いたコ
                  メントが無言で消え、版だけ変わった場合は旧版
                  を見て書いたコメントが新版への承認として警告
                  なしで送れてしまう。告知と切り替えボタンで切
                  り替えを促し、パネル側の requestChanged と同
                  じく「この画面からは送信できない」で止める
                  （openPanel 内の表示＝最新チェックも従来どお
                  り最後の砦として残る）。 */}
              <button
                type="button"
                aria-label={`「${item.title}」のやり直しを依頼する`}
                disabled={buttonsDisabled || cardRequestChanged}
                onClick={() => openPanel("redo")}
                className="vis-redo-btn min-h-[44px] flex-1 rounded-full px-3 text-[15px] font-extrabold disabled:opacity-50"
              >
                ↩ やり直し
              </button>
              <button
                type="button"
                aria-label={`「${item.title}」を済みにする`}
                disabled={buttonsDisabled || cardRequestChanged}
                onClick={() => openPanel("done")}
                className="vis-done-btn min-h-[44px] flex-1 rounded-full px-3 text-[15px] font-extrabold disabled:opacity-50"
              >
                ✓ 済み
              </button>
            </div>
          </div>
          {/* 【fix7、ディベート統合案の質問なし仕様】「コメント
              を添える」を、済／やり直しの主ボタンより控えめな
              独立した導線として確認エリアの下に置く。押した時
              だけカード内にコメント欄（任意）が開き、もう一度
              押すと閉じる。入力は確認パネルのコメント欄と
              state・下書きを共有する（handleDoneCommentChange）。
              パネルが開いている間はコメント欄がパネル内に一本
              化されるため、この導線は無効化する。 */}
          <div className="mt-2 flex justify-end px-1">
            <button
              type="button"
              aria-label={`「${item.title}」にコメントを添える`}
              aria-expanded={cardCommentOpen}
              disabled={buttonsDisabled || panelOpen}
              onClick={toggleCardComment}
              className="text-sm font-bold text-[var(--dim)] underline decoration-dotted underline-offset-4 disabled:opacity-50"
            >
              コメントを添える
            </button>
          </div>
          <CollapsibleRegion open={cardCommentOpen} speed="fast">
            <div className="pt-2">
              <label
                className="mb-1 block text-sm font-bold text-[var(--text)]"
                htmlFor={`done-comment-card-${item.id}-${instanceSuffix}`}
              >
                コメント（任意）
              </label>
              <textarea
                id={`done-comment-card-${item.id}-${instanceSuffix}`}
                value={doneComment}
                onChange={(e) => handleDoneCommentChange(e.target.value)}
                rows={3}
                placeholder="例：グローは出ませんでした"
                className="vis-input w-full rounded-xl border px-3 py-2 text-base"
              />
            </div>
          </CollapsibleRegion>
        </>
      )}
      <CollapsibleRegion open={panelOpen} speed="fast">
        <div className="pt-3">
          {notices}
          {confirmingDone && (
            <>
              {/* 確定前に実際の対象を表示する（item 139 subtask
                  1330、Codex先生の再々々レビュー指摘・高1）：この
                  「済み」で完了する確認のタイトルを、パネルを開い
                  た時点の表示そのままに出す。照合値もこの表示から
                  作っているため、ここに出ている範囲と応答範囲は一
                  致する。 */}
              {opened && (
                <p className="mb-2 text-sm text-[var(--text)]">
                  <span className="font-bold">完了する確認：</span>
                  {opened.scopeTitles.length > 0
                    ? opened.scopeTitles.join("、")
                    : "なし（依頼だけが解決されます）"}
                </p>
              )}
              <p className="mb-2 text-sm text-[var(--text)]">
                {item.status === "対応待ち"
                  ? "この対応を「済み」にしますか？（確認系のサブタスクが完了になり、キュー内に戻ります）"
                  : "この対応を「済み」にしますか？（確認系のサブタスクが完了になります）"}
              </p>
              {/* 済みコメント（INBOX ステージ3、subtask 1632 の本体）：
                  任意入力で、空のままでも済みにできる。グローが出た／
                  出なかった等の結果を済みと一緒に残すための欄。
                  入力は下書きとして端末に保存される（subtask 1818）：
                  パネルを閉じても・再描画されても、次に開いたときに
                  復元される。消えるのは確定送信が保存できたときだけ。 */}
              <label
                className="mb-1 block text-sm font-bold text-[var(--text)]"
                htmlFor={`done-comment-${item.id}-${instanceSuffix}`}
              >
                コメント（任意）
              </label>
              <textarea
                id={`done-comment-${item.id}-${instanceSuffix}`}
                value={doneComment}
                onChange={(e) => handleDoneCommentChange(e.target.value)}
                rows={3}
                placeholder="例：グローは出ませんでした"
                className="vis-input w-full rounded-xl border px-3 py-2 text-base"
              />
              <div className="mt-2 flex gap-2">
                {/* 確定ボタンは主ボタンと同じ vis-done-btn に揃える
                    （item 139 subtask 1780）。完了の意味色（--done、
                    暖灰）を背景に使うと、押せるのにグレーアウトして
                    押せないように見えた。高さも段5-2で主ボタンと
                    同じ 50px に統一した。 */}
                <button
                  type="button"
                  aria-label={`「${item.title}」を済みとして確定する`}
                  disabled={!confirmingDone || submitDisabled || celebrating}
                  onClick={confirmDone}
                  className="vis-done-btn relative min-h-[50px] flex-1 overflow-hidden rounded-full px-3 text-base font-extrabold disabled:opacity-50"
                >
                  {celebrating ? (
                    <>
                      {/* 祝福（段7-C-1、7C-1）：円形フィルが広がり、
                          チェックが描画される。再生後にパネルが
                          閉じる（confirmDone 側のタイマー）。 */}
                      <span
                        aria-hidden="true"
                        className="vis-done-fill absolute inset-0"
                        style={{ background: "var(--text)" }}
                      />
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        className="relative mx-auto block h-6 w-6"
                        fill="none"
                      >
                        <path
                          className="vis-done-check-path"
                          pathLength={1}
                          d="M4 12.5l5 5L20 6.5"
                          stroke="var(--surface)"
                          strokeWidth={2.6}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </>
                  ) : (
                    "済みにする"
                  )}
                </button>
                <button
                  type="button"
                  aria-label="済みの確認をやめる"
                  disabled={celebrating}
                  onClick={closePanel}
                  className="min-h-11 flex-1 rounded-full border border-[var(--border)] px-3 text-base font-bold text-[var(--dim)] disabled:opacity-50"
                >
                  キャンセル
                </button>
              </div>
            </>
          )}
          {redoOpen && (
            <>
              {otherDrafts.length > 0 && (
                <details className="mb-2 text-sm">
                  <summary>別の依頼・旧版の下書き</summary>
                  {otherDrafts.map((other) => (
                    <div key={other.key} className="mt-2 rounded-lg border border-[var(--border)] p-2">
                      <p className="whitespace-pre-wrap break-words">{other.comment}</p>
                      <CopyButton
                        text={() => other.comment}
                        label="下書きをコピー"
                        ariaLabel={other.legacy ? "旧版の下書きをコピー" : "別の依頼の下書きをコピー"}
                      />
                    </div>
                  ))}
                </details>
              )}
              <label
                className="mb-1 block text-sm font-bold text-[var(--text)]"
                htmlFor={`redo-comment-${item.id}-${instanceSuffix}`}
              >
                やり直しの内容（何をどう直してほしいか）
              </label>
              <textarea
                id={`redo-comment-${item.id}-${instanceSuffix}`}
                value={comment}
                onChange={(e) => {
                  if (!openedRequestId || !redoOpen) return;
                  const text = e.target.value;
                  if (text === "") {
                    setDraft(null);
                    if (draft) setDraftStorageFailed(!clearRedoDraft(item.id, openedRequestId, draft.revision));
                    return;
                  }
                  const next = { comment: text, revision: newOperationId() };
                  setDraft(next);
                  setDraftStorageFailed(!saveRedoDraft(item.id, openedRequestId, next));
                }}
                rows={3}
                placeholder="例：吹き出しがまだ右端で潰れます"
                className="vis-input w-full rounded-xl border px-3 py-2 text-base"
              />
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  aria-label={`「${item.title}」のやり直しコメントを送信する`}
                  disabled={!redoOpen || submitDisabled || comment.trim() === ""}
                  onClick={() => savePendingResponse("redo")}
                  className="vis-done-btn min-h-[50px] flex-1 rounded-full px-3 text-base font-extrabold disabled:opacity-50"
                >
                  送信
                </button>
                <button
                  type="button"
                  aria-label="やり直し入力をやめる"
                  onClick={() => {
                    if (!redoOpen) return;
                    if (draft && openedRequestId) {
                      clearRedoDraft(item.id, openedRequestId, draft.revision);
                    }
                    setDraft(null);
                    closePanel();
                  }}
                  className="min-h-11 flex-1 rounded-full border border-[var(--border)] px-3 text-base font-bold text-[var(--dim)] disabled:opacity-50"
                >
                  キャンセル
                </button>
              </div>
            </>
          )}
        </div>
      </CollapsibleRegion>
    </div>
  );
}

/* 自動再送の間隔（最大3回）。少しばらつき（ランダムな上乗せ）を
   入れて、再送が一斉に重ならないようにする。 */
const WAITING_RESEND_DELAYS_MS = [2_000, 5_000, 15_000];

/* 定期再開の間隔（subtask 660）：pending の預かりが残っている間は、
   この間隔で同期の再開を試み続ける。再送予算を使い切った預かりや、
   通信断で待機に入った預かりは、画面を開いたまま何もしなくても
   ここで拾い直す（従来はマウント・'online'・画面の再表示でしか
   再開せず、開いたまま通信が回復しただけでは送れなかった）。 */
const WAITING_PERIODIC_RESUME_MS = 30_000;

type WaitingSyncRun = {
  owner: symbol;
  stopped: boolean;
  resumeAfterStop: boolean;
  expedited: boolean;
  wakeRetry: (() => void) | null;
};

// デモ切り替え等でバナーが再マウントされても、同じ画面内では
// 先行の同期試行が抜けるまで同じ操作IDのループを二重に作らない。
const waitingSyncRuns = new Map<string, WaitingSyncRun>();

function waitingSyncOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/* 定期再開の対象選定：pending のうち、同期ループが走っていない
   ものだけを返す。走行中の預かりはループ側が再送を担っているので
   対象に含めない（走行中ループの再送予算にも触らない）。 */
export function selectWaitingOpsForPeriodicResume(
  ops: PendingWaitingOp[],
  runningIds: Pick<ReadonlySet<string>, "has">,
): PendingWaitingOp[] {
  return ops.filter(
    (op) => op.state === "pending" && !runningIds.has(op.operationId),
  );
}

/* 対応待ち応答の同期待ちバナー＋同期エンジン（優先1）。
   エンジンの所有者はこのコンポーネント1か所：useQueryClient を
   持って預かりを届け、一覧（["items"]）の再読み込みまで担う。
   カード側は保存とキックだけを行う。
   同期の手順（操作ごと）：
   1. まず getItemWaitingState（見切り15秒）で受領を確認し、
      operation_found なら成功として預かりを消す。ただしコメント
      付き「済」は、種別・依頼ID・コメントの3点が一致して初めて
      受領済みとする（ステージ7指摘1・高：旧サーバーはコメント
      を無視して「済」だけ確定するため）。3点が揃わなければ預か
      りは消さず comment-unrecorded として残し、バナーで「応答
      は確定したがコメントは未記録」と案内する。
   2. 未受領で、現在の確認依頼IDが預けたものと一致し、ステータスが
      対応待ちなら、保存済みの操作ID・依頼ID・コメントで書き込み
      （見切り20秒）を送る。成功したら預かりを消す。コメント付き
      「済」は書き込み後にも受領確認（3点一致）を行い、確認できる
      まで預かりを消さない（再送は操作IDで冪等）。
   3. 未受領で、依頼IDが違う／対応待ちでない／案件が無い場合は
      stale-request として保存し直し、自動同期から外す。
   4. 照会・書き込みがタイムアウトしたら同じ操作IDのまま自動再送
      する（最大3回、間隔は WAITING_RESEND_DELAYS_MS＋ばらつき）。
      再送の前にも毎回まず受領確認を行い、照会自体がタイムアウト
      しても再送は試みる（照会の成功を再送の前提にしない。安全性
      はサーバーの操作ID冪等性が担保する）。
   通信断（navigator.onLine === false）の間は待機し、'online'
   イベント・画面の再表示・次回マウントで再開する（再開時は再送
   回数の予算をリセットする）。
   定期再開（subtask 660）：pending の預かりが残っている間は
   WAITING_PERIODIC_RESUME_MS（30秒）ごとに、同期ループが止まって
   いる預かりを予算リセット付きで再開する。予算を使い切った預かり
   も、画面を開いたままなら最大でこの間隔分だけ遅れて新しい予算で
   届け直し続ける。短い再送の予算は各ループが持ち、マウント・
   'online'・再表示・定期再開では停止中の操作だけを始める。
   手動再送は、短い待機をループごとに1回だけ前倒しできる。 */
/* 対応待ち応答の同期エンジン（INBOX ステージ4で PendingWaitingBanner
   から分離）。預かり保存された「済み」「やり直し」応答の自動再送を
   担う。表示は持たず、アプリ全体を包む Provider として常駐する。
   enabled が false（デモ表示中）の間はキック登録・再開・定期再開・
   初回自動開始をすべて止め、従来の「バナーが未マウントの間は同期
   しない」と同じ扱いにする。タブを切り替えてもアンマウントされ
   ないため、概要タブ以外にいるときも同期は止まらない。
   表示は inbox/PendingBanner.tsx の PendingWaitingBannerDisplay
   が担い、ライブ欄（InboxLiveActivity の pendingSlot）に収まる。
   成功表示・予算切れ集合・今すぐ再送は PendingWaitingSyncContext
   経由で表示側へ渡す。 */
function PendingWaitingSyncEngine({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const ops = usePendingWaitingOps();
  // 成功の確認表示はメモリ上だけ（預かり自体は削除済み）。
  const [successNotes, setSuccessNotes] = useState<
    { key: number; title: string }[]
  >([]);
  const owner = useRef(Symbol("waiting-sync"));
  // 自動再送の予算を使い切って短い間隔の再送を止めた預かりの
  // 操作ID集合（2026-11-19、Codex先生の追加相談 指摘3）。メモリ上
  // だけの管理で、バナーの文言を「間隔をあけて自動で再送します」
  // に切り替えるために state として持つ。再読み込み・再開
  // （startOp の予算リセット）で予算ごとリセットされる現行仕様は
  // そのまま。予算を使い切っても定期再開（30秒）が新しい予算で
  // 拾い直すため、止まるのは短い間隔の再送だけ（subtask 660）。
  const [exhaustedIds, setExhaustedIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const seenRef = useRef<Set<string>>(new Set());
  const noteSeqRef = useRef(0);

  const noteSuccess = useCallback((title: string) => {
    const key = ++noteSeqRef.current;
    setSuccessNotes((prev) => [...prev, { key, title }]);
    setTimeout(() => {
      setSuccessNotes((prev) => prev.filter((n) => n.key !== key));
    }, 6_000);
  }, []);

  const finishSuccess = useCallback(
    (op: PendingWaitingOp) => {
      // 削除は受領を確認できたこの操作だけに限る（2026-11-19、
      // Codex先生の追加相談 指摘2）。同じ案件・同じ依頼を対象と
      // する他の pending の預かりは、その依頼が別の応答で終了した
      // ため closed-by-other として保存し直し、自動同期から外す
      // （内容は端末に残し、破棄は本人がバナーから行う）。
      removePendingWaitingOp(op.operationId);
      if (op.kind === "redo" && op.redoDraftRevision) {
        clearRedoDraft(op.itemId, op.requestId, op.redoDraftRevision);
      }
      for (const other of readAllPendingWaitingOps()) {
        if (
          other.operationId !== op.operationId &&
          other.itemId === op.itemId &&
          other.requestId === op.requestId &&
          other.state === "pending"
        ) {
          savePendingWaitingOp({ ...other, state: "closed-by-other" });
          setExhaustedIds((prev) => {
            if (!prev.has(other.operationId)) return prev;
            const next = new Set(prev);
            next.delete(other.operationId);
            return next;
          });
        }
      }
      setExhaustedIds((prev) => {
        if (!prev.has(op.operationId)) return prev;
        const next = new Set(prev);
        next.delete(op.operationId);
        return next;
      });
      noteSuccess(op.itemTitle);
      void queryClient.invalidateQueries({ queryKey: ["items"] });
    },
    [queryClient, noteSuccess],
  );

  // 1回の同期試行。戻り値：done=成功として預かりを消す /
  // stale=依頼が更新されていた（自動同期から外す）/ retry=再送する /
  // comment-mismatch=応答は確定したがコメントが未記録（自動同期から
  // 外し、コメントを端末に残して案内する）/ paused=一時停止。
  const attemptSync = useCallback(
    async (
      op: PendingWaitingOp,
      canContinue: () => boolean,
    ): Promise<"done" | "stale" | "retry" | "paused" | "comment-mismatch"> => {
      const verify = async (): Promise<WaitingState | null> => {
        try {
          return await withActionTimeout(
            api.getItemWaitingState({
              item_id: op.itemId,
              operation_id: op.operationId,
            }),
            WAITING_VERIFY_TIMEOUT_MS,
          );
        } catch (e) {
          // 案件が無い（サーバーが not found を返した）場合は stale。
          if (
            e instanceof Error &&
            !(e instanceof ActionTimeoutError) &&
            e.message.includes("not found")
          ) {
            throw e;
          }
          // タイムアウト・通信エラーは「分からなかった」として null。
          return null;
        }
      };
      const write = async (): Promise<"done" | "paused"> => {
        if (!canContinue()) return "paused";
        if (op.kind === "done") {
          await withActionTimeout(
            // 送信引数は waitingPendingStore の組み立てを使う
            // （item 139 subtask 1334、高1）：presented_target_
            // title の null（対象が表示されなかった確定値）を
            // `?? undefined` で省略に潰すと、サーバーのタイト
            // ル照合が省略され、再開された対象まで完了してし
            // まう。組み立て側で null をそのまま保持する。
            api.markWaitingDone(buildWaitingDoneSendArgs(op)),
            WAITING_ACTION_TIMEOUT_MS,
          );
        } else {
          await withActionTimeout(
            api.requestWaitingRedo(buildWaitingRedoSendArgs(op)),
            WAITING_ACTION_TIMEOUT_MS,
          );
        }
        return "done";
      };

      // 応答範囲の照合（subtask 1328）：預けた時点の方式・対象・
      // 対象集合と、照会で得た現在の範囲が食い違っていたら
      // stale（見ていない範囲へは応答しない）。方式の記録が無
      // い旧預かりでは照合しない。対象は単独依頼のとき、対象
      // 集合は従来方式の「済み」のときにだけ意味を持つ（サー
      // バー側の照合範囲と揃える）。
      const scopeStale = (state: WaitingState): boolean => {
        if (
          op.presentedAnswerMode != null &&
          state.open_request_answer_mode !== op.presentedAnswerMode
        ) {
          return true;
        }
        if (
          op.presentedAnswerMode === "standalone" &&
          op.presentedTargetSubtaskId !== undefined &&
          (state.open_request_target_subtask_id ?? null) !==
            (op.presentedTargetSubtaskId ?? null)
        ) {
          return true;
        }
        if (
          op.kind === "done" &&
          op.presentedAnswerMode === "legacy" &&
          op.presentedConfirmationIds != null &&
          JSON.stringify(state.open_request_confirmation_ids ?? []) !==
            JSON.stringify(
              [...op.presentedConfirmationIds].sort((a, b) => a - b),
            )
        ) {
          return true;
        }
        // タイトルの照合（subtask 1332、高3）：同じIDのまま改
        // 題された変更は ID 集合では検出できないため、タイト
        // ル列（従来方式・表示順）と対象タイトル（単独依頼）
        // も現在の状態と照合する。記録の無い旧預かりでは照合
        // しない。
        if (
          op.kind === "done" &&
          op.presentedAnswerMode === "legacy" &&
          op.presentedConfirmationTitles != null &&
          JSON.stringify(state.open_request_confirmation_titles ?? []) !==
            JSON.stringify(op.presentedConfirmationTitles)
        ) {
          return true;
        }
        if (
          op.presentedAnswerMode === "standalone" &&
          op.presentedTargetTitle !== undefined &&
          (state.open_request_target_title ?? null) !==
            (op.presentedTargetTitle ?? null)
        ) {
          return true;
        }
        return false;
      };

      // コメント付き「済み」の受領確認（ステージ7指摘1・高、subtask
      // 1650）：operation_found だけではコメントが保存されたか分から
      // ない。旧サーバーはコメントを無視して「済」だけ確定するため、
      // 種別・依頼ID・コメントの3点が一致して初めて受領済みとする。
      // 照合そのものは waitingPendingStore の commentReceiptMatches
      // に切り出してテストで固定する。
      const commentRecorded = (state: WaitingState): boolean =>
        commentReceiptMatches(op, {
          operation_kind: state.operation_kind,
          operation_request_id: state.operation_request_id,
          operation_comment: state.operation_comment,
        });
      // 書き込み直後の受領確認（同上）：コメント付き「済」は、書き込み
      // の成功だけでは預かりを消さず、照会で3点一致を確認してから消す。
      // 照会できない（タイムアウト等）ときは消さずに再送へ回す（書き込
      // みは操作IDで冪等なため再送しても二重処理にはならない）。
      const confirmWrite = async (): Promise<
        "done" | "comment-mismatch" | "retry" | "stale"
      > => {
        if (op.kind !== "done" || op.comment == null) return "done";
        let confirmed: WaitingState | null;
        try {
          confirmed = await verify();
        } catch {
          // 案件が無い（not found）場合は stale（初回の照会と同じ扱い）。
          return "stale";
        }
        if (confirmed?.operation_found) {
          return commentRecorded(confirmed) ? "done" : "comment-mismatch";
        }
        return "retry";
      };

      let state: WaitingState | null;
      try {
        state = await verify();
      } catch {
        return "stale";
      }
      if (state?.operation_found) {
        return commentRecorded(state) ? "done" : "comment-mismatch";
      }
      if (state) {
        // 照会できた：依頼が預けたもの（依頼ID＋対象版）と一致し掲載
        // 中のときだけ書く（subtask 975：対応待ちステータスではなく
        // open_request_* で照合する。単独依頼もここで拾える）。
        // subtask 1324（高1）：依頼文も照合する。預けた後に確認が
        // 追加・変更されて文面が変わっていたら stale（見ていない
        // 確認へは応答しない）。null と空文字はサーバーと同じく
        // 同等として比べる。
        if (
          state.open_request_id !== op.requestId ||
          (state.open_request_target_version ?? null) !==
            (op.targetVersion ?? null) ||
          (state.open_request_instruction ?? "") !==
            (op.presentedInstruction ?? "") ||
          scopeStale(state)
        ) {
          return "stale";
        }
        try {
          const w = await write();
          if (w === "paused") return "paused";
          return await confirmWrite();
        } catch (e) {
          if (e instanceof ActionTimeoutError) return "retry";
          // タイムアウト以外の書き込みエラー（依頼が書き込み直前に
          // 差し替わった等）は、実状態を再確認してから決める。
          if (!canContinue()) return "paused";
          let after: WaitingState | null;
          try {
            after = await verify();
          } catch {
            return "stale";
          }
          if (after?.operation_found) {
            return commentRecorded(after) ? "done" : "comment-mismatch";
          }
          if (
            after &&
            (after.open_request_id !== op.requestId ||
              (after.open_request_target_version ?? null) !==
                (op.targetVersion ?? null) ||
              (after.open_request_instruction ?? "") !==
                (op.presentedInstruction ?? "") ||
              scopeStale(after))
          ) {
            return "stale";
          }
          return "retry";
        }
      }
      // 照会できなかった（タイムアウト等）：照会の成功を前提にせず、
      // 冪等な書き込みをそのまま試みる。コメント付き「済」は書き込み
      // 後にも受領確認を行い、3点一致が取れるまで預かりを消さない。
      try {
        const w = await write();
        if (w === "paused") return "paused";
        return await confirmWrite();
      } catch {
        return "retry";
      }
    },
    [],
  );

  const runSync = useCallback(
    async (op: PendingWaitingOp, run: WaitingSyncRun): Promise<void> => {
      const id = op.operationId;
      const canContinue = () =>
        !run.stopped && !waitingSyncOffline() &&
        readPendingWaitingOp(id)?.state === "pending";
      let used = 0;
      try {
        while (!run.stopped && !waitingSyncOffline()) {
          const fresh = readPendingWaitingOp(id);
          if (!fresh || fresh.state !== "pending") return;
          const outcome = await attemptSync(fresh, canContinue);
          if (
            run.stopped || outcome === "paused" ||
            readPendingWaitingOp(id)?.state !== "pending"
          ) {
            return;
          }

          if (outcome === "done") {
            finishSuccess(fresh);
            return;
          }
          if (outcome === "stale") {
            savePendingWaitingOp({ ...fresh, state: "stale-request" });
            return;
          }
          if (outcome === "comment-mismatch") {
            // 応答は確定したがコメントだけ未記録（ステージ7指摘1・
            // 高）：預かりは消さず、コメントを端末に残して自動同期
            // から外す。バナーで「応答は確定したがコメントは未記
            // 録」と案内し、破棄は本人が行う。
            savePendingWaitingOp({ ...fresh, state: "comment-unrecorded" });
            return;
          }
          if (waitingSyncOffline()) return;
          if (used >= WAITING_RESEND_DELAYS_MS.length) {
            setExhaustedIds((prev) => {
              if (prev.has(id)) return prev;
              const next = new Set(prev);
              next.add(id);
              return next;
            });
            return;
          }

          const delay = WAITING_RESEND_DELAYS_MS[used]! + Math.random() * 1_000;
          used += 1;
          await new Promise<void>((resolve) => {
            const wake = () => {
              clearTimeout(timer);
              run.wakeRetry = null;
              resolve();
            };
            const timer = setTimeout(wake, delay);
            run.wakeRetry = wake;
          });
        }
      } finally {
        waitingSyncRuns.delete(id);
        // 旧バナー停止中に新しいバナーが開いたら、照会・送信の見切り
        // 後に現在のバナーへ引き継ぐ。
        if (run.resumeAfterStop) kickWaitingSync(id);
      }
    },
    [attemptSync, finishSuccess],
  );

  const startOp = useCallback(
    (op: PendingWaitingOp, manual = false) => {
      if (!enabled) return;
      if (op.state !== "pending" || waitingSyncOffline()) return;
      const id = op.operationId;
      const running = waitingSyncRuns.get(id);
      if (running) {
        if (running.stopped) {
          running.resumeAfterStop = true;
        } else if (manual && running.wakeRetry && !running.expedited) {
          // 送信中の操作には触らず、待機中だけ既存ループを前倒しする。
          running.expedited = true;
          running.wakeRetry();
        }
        return;
      }

      const run: WaitingSyncRun = {
        owner: owner.current,
        stopped: false,
        resumeAfterStop: false,
        expedited: false,
        wakeRetry: null,
      };
      waitingSyncRuns.set(id, run);
      seenRef.current.add(id);
      setExhaustedIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      void runSync(op, run);
    },
    [enabled, runSync],
  );

  // カード側からのキックを受け付ける（所有者はここ1か所）。
  // enabled が false の間は登録しない（従来の未マウント時と同じく
  // キックは空振り）。deps が変わると前回のクリーンアップが先に
  // 走るため、無効化の瞬間にキック登録は外れ、走行中の同期も止まる。
  useEffect(() => {
    if (!enabled) return;
    waitingSyncKickFn = (operationId: string) => {
      const op = readPendingWaitingOp(operationId);
      if (op && op.state === "pending") startOp(op, true);
    };
    const currentOwner = owner.current;
    return () => {
      waitingSyncKickFn = null;
      for (const run of waitingSyncRuns.values()) {
        if (run.owner !== currentOwner) continue;
        run.stopped = true;
        run.wakeRetry?.();
      }
    };
  }, [enabled, startOp]);

  // マウント時・オンライン復帰・画面の再表示で、pending の預かりを
  // すべて再開する（再送回数の予算はリセット）。
  useEffect(() => {
    if (!enabled) return;
    const resumeAll = () => {
      for (const op of readAllPendingWaitingOps()) {
        if (op.state === "pending") startOp(op);
      }
    };
    resumeAll();
    const onOnline = () => resumeAll();
    const onVisibility = () => {
      if (document.visibilityState === "visible") resumeAll();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, startOp]);

  // 定期再開（subtask 660）：pending の預かりが残っている間だけ
  // 30秒ごとのタイマーを張り、同期ループが止まっている預かりを
  // 予算リセット付きで再開する。再開条件は既存のトリガーと揃える
  // （予算リセット付きの startOp）。走行中の預かりは選定から外し、
  // そのループの再送予算には触らない。通信断が分かっている間は
  // 再開しない（復帰は 'online' イベント等が担い、ここで予算だけ
  // リセットして「間隔をあけて再送」の表示を消さないため）。
  // pending が無くなったらタイマー自体を止める。
  const hasPendingOps = ops.some((op) => op.state === "pending");
  useEffect(() => {
    if (!enabled || !hasPendingOps) return;
    const timer = setInterval(() => {
      if (waitingSyncOffline()) return;
      for (const op of selectWaitingOpsForPeriodicResume(
        readAllPendingWaitingOps(),
        waitingSyncRuns,
      )) {
        startOp(op);
      }
    }, WAITING_PERIODIC_RESUME_MS);
    return () => clearInterval(timer);
  }, [enabled, hasPendingOps, startOp]);

  // 「済」の送信猶予（grace）の昇格（段7-C-2、仕様 §10.11(a)）：
  // 猶予中の預かりがある間だけ短いタイマーを張り、期限が来た
  // 預かりを pending へ昇格させる。昇格そのものはストア側の
  // promoteDueGraceWaitingOps が「読み直して grace の時だけ
  // 書き換える」ため、カード側の取り消し（預かりの削除）や別
  // タブの昇格と競合しない。エンジンはアプリ全体に常駐するた
  // め、カードが閉じても・タブを切り替えても昇格と送信は失わ
  // れない。昇格した預かりは下の初見 effect が拾って送信を始
  // める。デモ表示中（enabled=false）は実預かりを動かさない
  // （従来のエンジン停止と揃える。デモを抜けた時点で期限切れ
  // 分は即昇格する）。
  const hasGraceOps = ops.some((op) => op.state === "grace");
  useEffect(() => {
    if (!enabled || !hasGraceOps) return;
    promoteDueGraceWaitingOps();
    const timer = setInterval(() => {
      promoteDueGraceWaitingOps();
    }, 500);
    return () => clearInterval(timer);
  }, [enabled, hasGraceOps, ops]);

  // このセッションで初めて見た pending の預かりは自動で同期を始める
  // （カードのキックがバナーのマウントより先に空振りした場合の保険。
  // 予算を使い切った預かりは seen 済みなので、リストの変化だけでは
  // 再開しない）。
  useEffect(() => {
    if (!enabled) return;
    for (const op of ops) {
      if (op.state === "pending" && !seenRef.current.has(op.operationId)) {
        startOp(op);
      }
    }
  }, [enabled, ops, startOp]);

  // 表示は inbox/PendingBanner.tsx の PendingWaitingBannerDisplay
  // が担う。ここでは成功表示・予算切れ集合・今すぐ再送を Context
  // で渡すだけにする。resend は useMemo で安定化し、表示側の
  // 余計な再描画を抑える。
  const syncValue = useMemo(
    () => ({
      enabled,
      notices: successNotes,
      exhaustedIds,
      resend: (op: PendingWaitingOp) => startOp(op, true),
    }),
    [enabled, successNotes, exhaustedIds, startOp],
  );
  return (
    <PendingWaitingSyncContext.Provider value={syncValue}>
      {children}
    </PendingWaitingSyncContext.Provider>
  );
}

/* 「次」の表示（対応待ちカード・一覧・いま で共通の形）。
   ラベルは独立した行に置き、本文は次の行から始める。本文の行頭に
   ラベルをくっつけると、本文が番号リストのときに「次1. …」と
   1行目へ割り込んで箇条書きが読みづらくなるため（2026-11-18
   本人指摘）。ラベルは「次」だけ（全角コロンなしが本人の希望、
   2026-11-18 追加指示）。 */
/* W2（item 69 subtask 1885、「次」の手順の整理）：「次」は本人
   向けの確認手順だけを出し、Muse の作業手順は案件側（詳細側の
   MuseWorkSteps）へ移す。背景・理由は項目下の「補足」に畳む。
   寸法はくろにゃん案：番号幅20px・本文14px・行高1.6・項目間
   10px。判断に必要な手順は全部見せるため、全文表示の variant
   では2行省略をしない。行分け・役割分けは nextStepSteps が担い、
   描画は inbox/NextStepList が担う。 */
function NextStepText({
  text,
  blocks,
  linkify = false,
  className = "text-sm leading-snug",
  variant = "full",
  bare = false,
}: {
  text: string;
  /** 呼び出し側で split 済みの本人向けブロック。渡されたときは
      ここでテキストを再分割しない（対応待ち詳細・subtask 2028）。 */
  blocks?: NextStepBlock[];
  linkify?: boolean;
  className?: string;
  /** full：「次」の確認画面（本人向けの手順リスト全文）。
      preview：一覧の行の2行プレビュー（旧来どおり原文のまま）。 */
  variant?: "full" | "preview";
  /** bare：対応待ち詳細（subtask 2028、くろにゃん処方①）。
      「次」見出しと紫を廃し、手順を15px／行間1.6／項目間8px・
      .vis-waiting-steps の色で出す。 */
  bare?: boolean;
}) {
  if (variant === "preview") {
    return (
      <span className={`block ${className}`}>
        {/* subtask 2123（2026-12-01 本人✅承認）：詳細側の「次」も
            紫（--next）をやめ、subtask 2113 と同じくラベルは
            --dim の太字、本文は通常の文字階層で表す。 */}
        <span className="block font-bold" style={{ color: "var(--dim)" }}>
          次
        </span>
        {/* 段4：「次」の本文は初期表示2行までで省略する。全文は
            詳細ペインで読める（人向けの一文と作業ログの分離）。 */}
        <span className="line-clamp-2 block whitespace-pre-wrap break-words">
          {linkify ? <LinkifiedText text={text} /> : text}
        </span>
      </span>
    );
  }
  const user = blocks ?? splitNextSteps(text).user;
  // 本人向けが1つも無いとき（Muse 手順だけのとき）は「次」自体を
  // 出さない。Muse 手順は詳細側の MuseWorkSteps で見る。
  if (user.length === 0) return null;
  if (bare) {
    return (
      <span className={`block ${className}`}>
        <NextStepList blocks={user} linkify={linkify} variant="waiting" />
      </span>
    );
  }
  return (
    <span className={`block ${className}`}>
      {/* subtask 2123（2026-12-01 本人✅承認）：詳細側の「次」も
          紫（--next）をやめ、subtask 2113 と同じくラベルは
          --dim の太字、本文は通常の文字階層で表す。
          【item 69 subtask 1905、D1】セクション見出しは16pxへ
          （統合決定の寸法感：セクション見出し16〜18px）。 */}
      <span className="block text-base font-bold" style={{ color: "var(--dim)" }}>
        次
      </span>
      <NextStepList blocks={user} linkify={linkify} />
    </span>
  );
}

/* 対応待ちカードでの依頼内容の優先表示（対応待ち判定リファイン
   実装1のレビュー修正、subtask 1055、Codex先生のレビュー指摘1）：
   単独依頼の構造化項目（対象・版／依頼文／必要なもの／済みの
   条件）を、元案件の作業メモ（next_step / status_note）より優先
   して要約ゾーンに出す。出す内容の決定は waitingCardContent が
   担い、ここは描画だけを行う。 */
/* 確認依頼のライフサイクル表示（item 178 実装ステップ2、
   2026-11-21）。段階はサーバーが構造化レコード
   （waiting_requests）だけから決めた waiting_lifecycle をその
   まま出す。自由文の文面から状態を推測して表示することは
   しない。ライフサイクル表示は未解決依頼 ID（waiting_request）
   を軸にし、カードと対応待ちタブで同じ形になる。
   【W1・item 69 subtask 1884】compact の旧来の箱＋段階ラベル＋
   接続線＋「あなたの番」ピルは廃止し、状態行1回＋ドット1か所
   へ集約した（統合決定「状態は1か所にまとめる」）。
   【2026-11-25 item 139 subtask 1396】「表示と状態の不一致」
   の赤字警告は廃止した。確認事項は通常どおり対応待ちへ
   発行する運用で担保する。
   【対応待ち練り直し・item 69 subtask 2007、2026-11-30 本人
   決定】ドット表示は完全廃止（subtask 2003 を含む）。畳んだ
   カードでは短い文字ラベル（あなたの番 等）＋経過時間だけを
   出し、展開した詳細では4段階を文字ラベルで細い1段に並べる
   （A1：現在地だけ太字＋暖色）。段階名の「応答待ち」は本人の
   視点の「あなたの番」に置き換える。 */
const WAITING_LIFECYCLE_STEPS = ["受付", "あなたの番", "処理中", "完了"] as const;

/* 畳んだ確認依頼カードの1行目に出す短い状態ラベル（subtask
   2007）。中心は本人の番であることを示す「あなたの番」。 */
export function waitingCardStatusLabel(
  lifecycle: NonNullable<SummaryItem["waiting_lifecycle"]>,
): string {
  switch (lifecycle.stage) {
    case "awaiting_response":
      return "あなたの番";
    case "processing":
      return "処理中";
    case "completed":
      return lifecycle.resolved_kind === "done" ||
        lifecycle.resolved_kind === "redo"
        ? "完了"
        : "終了";
  }
}

function waitingLifecycleStepIndex(
  stage: "awaiting_response" | "processing" | "completed",
): number {
  switch (stage) {
    case "awaiting_response":
      return 1;
    case "processing":
      return 2;
    case "completed":
      return 3;
  }
}

/* 記録済み応答の取り消し（item 139 subtask 1779）：ライフサイクル
   表示（処理中／完了）のそばに置き、本人が決定を取り消して依頼を
   未解決へ戻せるようにする。取り消せるかどうか（台帳が処理中か、
   やり直しが処理済みか等）はサーバーの revertWaitingResponse が
   判定し、断られた場合はその文言をそのまま出す。 */
function WaitingRevertButton({
  item,
  variant = "pill",
}: {
  item: SummaryItem;
  /** pill：従来の枠線ピル（対応待ちカード等）。link：item 69
      subtask 1905（D1）の確認結果ブロック用に、同じブロック内の
      小さなテキストリンクへ縮小する（枠線なし・下線付き）。 */
  variant?: "pill" | "link";
}) {
  const demoMode = useDemoMode();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lifecycle = item.waiting_lifecycle;
  if (
    demoMode ||
    !lifecycle ||
    (lifecycle.stage !== "processing" && lifecycle.stage !== "completed") ||
    (lifecycle.resolved_kind !== "done" &&
      lifecycle.resolved_kind !== "redo") ||
    !lifecycle.resolved_operation_id
  )
    return null;
  const operationId = lifecycle.resolved_operation_id;
  const doRevert = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.revertWaitingResponse({
        item_id: item.id,
        operation_id: operationId,
      });
      setConfirming(false);
      void queryClient.invalidateQueries({ queryKey: ["items"] });
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "応答を取り消せませんでした。時間をおいてもう一度お試しください。",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={variant === "link" ? undefined : "mt-1.5"}>
      {!confirming ? (
        <button
          type="button"
          aria-label={`「${item.title}」の確認依頼への応答を取り消す`}
          onClick={() => setConfirming(true)}
          className={
            variant === "link"
              ? "rounded px-1 py-0.5 text-xs font-bold underline text-[var(--dim)]"
              : "rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--text)]"
          }
        >
          応答を取り消す
        </button>
      ) : (
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-[var(--text)]">
            応答を取り消して、確認依頼を未解決に戻しますか？
          </span>
          <button
            type="button"
            aria-label={`「${item.title}」の応答の取り消しを確定する`}
            disabled={busy}
            onClick={() => void doRevert()}
            className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--text)] disabled:opacity-50"
          >
            {busy ? "取り消し中…" : "取り消す"}
          </button>
          <button
            type="button"
            aria-label="応答の取り消しをやめる"
            disabled={busy}
            onClick={() => setConfirming(false)}
            className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--dim)] disabled:opacity-50"
          >
            やめる
          </button>
        </span>
      )}
      {error && (
        <p
          className="mt-1 text-xs font-bold"
          style={{ color: "var(--prio-high)" }}
          role="alert"
        >
          {error}
        </p>
      )}
    </div>
  );
}
/* 確認依頼の状態行（W1・item 69 subtask 1884、統合決定「状態行は
   1回だけ」）：「応答待ち ・ 18分前に受付」の形で、状態と受付／
   応答の時刻を1行にまとめる。旧来の「確認依頼：応答待ち（18分前
   に受付）」の書き方は、確認画面では使わない。表示側の導出は
   ここに一本化する（テスト用に公開）。 */
export function waitingStatusLineText(
  lifecycle: NonNullable<SummaryItem["waiting_lifecycle"]>,
  now: Date,
): string {
  switch (lifecycle.stage) {
    case "awaiting_response":
      return `応答待ち ・ ${relativeAgo(lifecycle.created_at, now)}に受付`;
    case "processing":
      return lifecycle.resolved_at
        ? `処理中 ・ ${relativeAgo(lifecycle.resolved_at, now)}に応答を受け付けました`
        : "処理中 ・ 応答を受け付けました";
    case "completed":
      if (lifecycle.resolved_kind === "done") {
        return lifecycle.resolved_at
          ? `完了 ・ 済み ・ ${relativeAgo(lifecycle.resolved_at, now)}`
          : "完了 ・ 済み";
      }
      if (lifecycle.resolved_kind === "redo") {
        return lifecycle.resolved_at
          ? `完了 ・ やり直し ・ ${relativeAgo(lifecycle.resolved_at, now)}`
          : "完了 ・ やり直し";
      }
      return lifecycle.resolved_at
        ? `終了 ・ ${relativeAgo(lifecycle.resolved_at, now)}`
        : "終了";
  }
}

function WaitingLifecycleDisplay({
  item,
  now,
  compact,
  expanded,
}: {
  item: SummaryItem;
  now: Date;
  compact?: boolean;
  // 対応待ち練り直し（subtask 2007）：畳んだカードでは短いラベル
  // だけ、展開した詳細では A1 の細い1段（4段階の文字ラベル）を
  // 出す。呼び出し側（ItemCard）が展開状態を渡す。
  // 【item 69 subtask 1905、D1】この部品は対応待ちカード専用に
  // なった。キュー詳細の非 compact 表示（「確認依頼：完了（…）」
  // の行）は確認結果ブロック（WaitingResultBlock）へ統合して廃止
  // したため、compact でない呼び出しでは何も出さない。
  expanded?: boolean;
}) {
  const lifecycle = item.waiting_lifecycle;
  if (!lifecycle) return null;
  if (!compact) return null;
  if (lifecycle && compact && !expanded) {
    /* 畳んだカード（subtask 2007）：状態は短い文字ラベル（あな
       たの番 等）＋経過時間の1行だけ。ドットも段階表示も出さな
       い。経過時間の起点は、応答待ちは受付時刻、それ以外は応答
       を受けた時刻（無ければ受付時刻）。 */
    const label = waitingCardStatusLabel(lifecycle);
    const baseAt =
      lifecycle.stage === "awaiting_response"
        ? lifecycle.created_at
        : (lifecycle.resolved_at ?? lifecycle.created_at);
    return (
      <>
        <div className="vis-lifecycle mt-2 flex items-baseline gap-2">
          <span
            className="text-xs font-bold"
            style={{ color: "var(--waiting-text)" }}
          >
            {label}
          </span>
          <span className="text-xs" style={{ color: "var(--lc-label)" }}>
            {relativeAgo(baseAt, now)}
          </span>
        </div>
        <WaitingRevertButton item={item} />
      </>
    );
  }
  if (lifecycle && compact && expanded) {
    /* 展開した詳細（subtask 2007、本人決定 A1）：見出しの下に
       メタ1行（受付時刻・経過時間）を置き、その下に4段階を文
       字ラベルで細い1段に並べる。現在地だけ太字＋暖色
       （--waiting-text）。【subtask 2028、くろにゃん処方④】
       上下の線は外し、文字も小さくして控えめにする（箱には
       しない）。 */
    const current = waitingLifecycleStepIndex(lifecycle.stage);
    const completedAll = lifecycle.stage === "completed";
    const created = new Date(lifecycle.created_at);
    const createdHm = Number.isNaN(created.getTime())
      ? ""
      : `${String(created.getHours()).padStart(2, "0")}:${String(
          created.getMinutes(),
        ).padStart(2, "0")}`;
    return (
      <>
        <p
          className="vis-lifecycle-meta mt-2 text-xs"
          style={{ color: "var(--lc-label)" }}
        >
          受付 {createdHm}・{relativeAgo(lifecycle.created_at, now)}
        </p>
        <div
          className="vis-lifecycle mt-2 flex items-center py-1"
          role="img"
          aria-label={`確認依頼の進み具合：${WAITING_LIFECYCLE_STEPS[current]}`}
        >
          {WAITING_LIFECYCLE_STEPS.map((label, i) => {
            const state =
              completedAll || i < current
                ? "done"
                : i === current
                  ? "current"
                  : "todo";
            return (
              <Fragment key={label}>
                {i > 0 && (
                  <span
                    aria-hidden="true"
                    className="shrink-0 px-0.5 text-[11px]"
                    style={{ color: "var(--lc-todo)" }}
                  >
                    ›
                  </span>
                )}
                <span
                  className="flex-1 text-center text-[11px]"
                  style={
                    state === "current"
                      ? { fontWeight: 700, color: "var(--waiting-text)" }
                      : state === "done"
                        ? { color: "var(--text)", opacity: 0.65 }
                        : { color: "var(--lc-label)" }
                  }
                >
                  {label}
                </span>
              </Fragment>
            );
          })}
        </div>
        <WaitingRevertButton item={item} />
      </>
    );
  }
  // compact でない呼び出しは上の早期 return で null になる
  // （item 69 subtask 1905、D1：旧「確認依頼：完了（…）」行は
  // WaitingResultBlock へ統合したため、この部品には残さない）。
  return null;
}

/* 確認結果ブロック（item 69 subtask 1905、D1：カードと詳細の情報
   量整理の統合決定、構成順の3番目）。解決済みの確認依頼の結果
   だけを1か所にまとめる：チップ「やり直し・44分前」＋本人の
   コメント全文＋日時（小さく）＋「応答を取り消す」（小さな
   テキストリンク）。旧「確認依頼：完了（…）」の行はここへ統合
   して消す（WaitingLifecycleDisplay の非 compact 表示は廃止）。
   コメントは listSummary 同梱の latest_waiting_response から引
   く（解決操作の waiting_operations.comment が保存先。同じ
   request_id の応答のものだけを使う）。応答がまだ無い案件
   （awaiting_response）や、解決種別が done／redo でないものは
   出さない（未回答の依頼は下部の確認依頼カードが担う）。
   【item 69 subtask 2213、D1レビュー指摘2】「処理中」と「完了」は
   区別して表示する（仕様書「過去の確認結果と現在の作業状態は区別
   して表示する」）。処理中はチップに「処理中」を付け、緑系
   （--working-ink）の枠・文字にする。完了した結果は過去の記録
   なので、オレンジ系（--waiting-chip-bg／--waiting-deep）は使わず
   無彩色のチップにする（オレンジ＝本人の対応が必要、の色の役割と
   整合させる）。「確認依頼：終了」表示の欠落は仕様どおり
   （仕様書§3で「確認依頼：完了（…）」の行はここへ統合して消すと
   決定済み）のため対応しない。 */
function WaitingResultBlock({
  item,
  now,
}: {
  item: SummaryItem;
  now: Date;
}) {
  const lifecycle = item.waiting_lifecycle;
  if (
    !lifecycle ||
    (lifecycle.stage !== "completed" && lifecycle.stage !== "processing") ||
    (lifecycle.resolved_kind !== "done" && lifecycle.resolved_kind !== "redo")
  )
    return null;
  const isProcessing = lifecycle.stage === "processing";
  const kindLabel = lifecycle.resolved_kind === "redo" ? "やり直し" : "済み";
  const ago = lifecycle.resolved_at
    ? relativeAgo(lifecycle.resolved_at, now)
    : null;
  const resp = item.latest_waiting_response;
  const comment =
    resp && resp.request_id === lifecycle.request_id
      ? resp.comment
      : null;
  const resolvedDate = lifecycle.resolved_at
    ? new Date(lifecycle.resolved_at)
    : null;
  return (
    <section
      aria-label="確認結果"
      className="mt-2.5 rounded-[var(--radius-md)] border border-[var(--border)] px-3 py-2.5"
    >
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span
          className="shrink-0 rounded-full border px-2 py-px text-[11px] font-bold"
          style={
            isProcessing
              ? {
                  borderColor: "var(--working-ink)",
                  color: "var(--working-ink)",
                }
              : {
                  borderColor: "var(--border)",
                  color: "var(--dim)",
                }
          }
        >
          {kindLabel}
          {ago ? `・${ago}` : ""}
          {isProcessing ? "・処理中" : ""}
        </span>
        {resolvedDate && !Number.isNaN(resolvedDate.getTime()) && (
          <span className="text-xs text-[var(--dim)]">
            {fmtDateTime(resolvedDate)} に応答
          </span>
        )}
      </p>
      {isProcessing && (
        <p className="mt-1 text-xs text-[var(--dim)]">
          応答を受け付け、処理中です。
        </p>
      )}
      {comment != null && comment.trim() !== "" && (
        <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-[var(--text)]">
          {comment}
        </p>
      )}
      <div className="mt-1.5">
        <WaitingRevertButton item={item} variant="link" />
      </div>
    </section>
  );
}

/* キュー掃除の候補と手動待避の表示（item 178 実装ステップ4、
   2026-11-21）。どちらもサーバーが構造化フィールドだけから
   決めた結果（queue_cleanup_candidate／queue_excluded）をその
   まま出す。候補は表示専用で、この表示自体が順位やステータス
   を変えることはない。待避は順位を保持したままの明示状態で、
   自動復帰では解除されない。
   【名称（2026-11-22）】この手動の明示状態は「待避」と呼ぶ。
   順位そのものを捨てる「キューから外す」と名前が似て混同され
   たため、「除外」の呼称は廃止し、状態表示の「待避中」に揃えた。
   ステップ5（2026-11-21）：自動掃除で実際にキューから外された
   案件は queue_cleanup_hold で分かる。元の順位（held_rank）と
   理由を出し、復帰先の区間に空きがなく戻せていない間は
   「順位の復帰待ち（自動掃除）」と出す。 */
function QueueCleanupDisplay({ item }: { item: SummaryItem }) {
  if (item.queue_excluded) {
    return (
      <span
        className="mt-1 block text-xs font-bold"
        style={{ color: "var(--prio-mid)" }}
      >
        待避中（順位は保持されています）
      </span>
    );
  }
  const hold = item.queue_cleanup_hold;
  if (hold) {
    return (
      <span
        className="mt-1 block text-xs font-bold"
        style={{ color: "var(--prio-mid)" }}
      >
        {hold.restore_pending
          ? `順位の復帰待ち（自動掃除）：元の順位${hold.held_rank}位に戻す空きがありません`
          : `自動掃除でキューから待避中（元の順位${hold.held_rank}位・${
              hold.reason === "no_open_subtasks"
                ? "未完了のサブタスクなし"
                : "未来予定だけ"
            }）`}
      </span>
    );
  }
  // 常設ミッション（item 139 subtask 966、2026-11-22）：未完了サブ
  // タスクが無い常設案件は掃除候補ではなく「見直し待ち」になる。
  // 見直し時刻が来ていれば「次の手を決める」作業を開始できる。
  const mission = item.permanent_mission;
  if (mission && item.work_availability.open_count === 0) {
    return (
      <span className="mt-1 block text-xs text-[var(--dim)]">
        常設ミッション：見直し待ち（次の手を決める）
        {mission.remaining_count != null
          ? `・残り${mission.remaining_count}回`
          : ""}
        {mission.review_due
          ? "・見直し時刻が来ています"
          : mission.next_review_at
            ? `・次回見直し：${mission.next_review_at.replace("T", " ").slice(0, 16)}`
            : ""}
      </span>
    );
  }
  const candidate = item.queue_cleanup_candidate;
  if (!candidate) return null;
  return (
    <span className="mt-1 block text-xs text-[var(--dim)]">
      キュー掃除の候補：
      {candidate.reason === "no_open_subtasks"
        ? "未完了のサブタスクがありません"
        : "未来予定だけが残っています"}
    </span>
  );
}

/* 詳細の確認手順（対応待ち練り直し・subtask 2007、本人決定 C）：
   手順の項目数で初期表示を分ける。5項目以下は最初から全開、
   6項目以上は「確認手順を見る（全N項目）」に畳み、タップで
   全文を開く。項目数は本人向けの番号付き手順（step）だけを
   数える。描画そのものは NextStepText（「次」ラベル＋手順
   リスト）に委ねる。
   【item 69 subtask 2091、2026-12-01 本人指示】subtask 2045
   （ディベート統合案）で入れた「確認依頼があるときは初期展開
   にする」は廃止し、この項目数ルールへ復帰した。依頼の有無
   では初期表示を変えない。 */
export function WaitingProcedureText({
  text,
  blocks,
}: {
  text: string;
  /** 呼び出し側で splitWaitingProcedure 済みのブロック。渡された
      ときはここでテキストを再分割しない（subtask 2028）。 */
  blocks?: NextStepBlock[];
}) {
  const [open, setOpen] = useState(false);
  const user = blocks ?? splitNextSteps(text).user;
  const stepCount = user.filter((b) => b.type === "step").length;
  if (user.length === 0) return null;
  if (stepCount >= 6 && !open) {
    return (
      <button
        type="button"
        aria-expanded={false}
        onClick={() => setOpen(true)}
        className="flex min-h-11 items-center gap-1 text-sm font-bold text-[var(--text)]"
      >
        確認手順を見る（全{stepCount}項目）
        <span aria-hidden="true">›</span>
      </button>
    );
  }
  // 【subtask 2028、くろにゃん処方①】対応待ち詳細の手順は
  // bare（「次」見出しと紫なし）で出す。
  return <NextStepText text={text} blocks={user} linkify bare />;
}

/* 詳細の結果報告（subtask 2007）：主役から降ろし、初期は畳む。
   タップで従来どおり LazyReportText の全文を開く。 */
function WaitingReportFold({ item }: { item: SummaryItem }) {
  // 【item 69 subtask 2045、ディベート統合案】結果報告はステー
  // タス連動で開く：完了の案件では初期表示で開き、それ以外では
  // 閉じて1行目だけ見せる。手動の開閉はそのまま残す（初期値
  // のみで、ステータス変化で開閉を上書きしない）。
  const [open, setOpen] = useState(item.status === "完了");
  // 【subtask 2028、くろにゃん処方④】点線の仕切りは廃止し、
  // まとまりの間は20px（mt-5）にする。
  return (
    <div className="mt-5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="text-base font-bold text-[var(--dim)]"
      >
        {open ? "▾" : "▸"} 結果報告
      </button>
      {open ? (
        <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-[var(--text)]">
          <LazyReportText item={item} />
        </p>
      ) : (
        item.has_report && (
          <p className="mt-1 line-clamp-1 text-sm leading-relaxed text-[var(--text)]">
            <LazyReportText item={item} firstLineOnly />
          </p>
        )
      )}
    </div>
  );
}

/* 詳細の管理用メタ（subtask 2007）：確認依頼カードの詳細では、
   順位・状態・カテゴリ・担当・期間・締切・更新は「くわしい
   情報」に畳む（旧来の大きな詳細ヘッダーは、見出しの案件名が
   カードのタイトルと重複するため確認依頼カードでは使わな
   い）。中身は一覧カードのメタ行と同じ部品・同じ値で、情報は
   落とさない。 */
// テスト用に公開（waitingW1_1884.test.ts で「くわしい情報」を
// 開いた状態の描画を確認する）。
export function WaitingDetailMeta({
  item,
  now,
  defaultOpen = false,
}: {
  item: SummaryItem;
  now: Date;
  /** テスト用：初期状態で「くわしい情報」を開いておく。 */
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const effStatus = effectiveStatus(item, now);
  const range = sItemRange(item, now);
  const urgency = item.deadline ? deadlineUrgency(item.deadline, now) : null;
  // 【subtask 2028、くろにゃん処方④】点線の仕切りは廃止し、
  // まとまりの間は20px（mt-5）にする。
  // 【同・処方③】タイトル下の切れた副題を消した代わりに、案件名
  // の全文はここ（くわしい情報）に残す。
  return (
    <div className="mt-5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="text-xs font-bold text-[var(--dim)]"
      >
        {open ? "▾" : "▸"} くわしい情報
      </button>
      {open && (
        <p className="mt-1.5 text-xs text-[var(--dim)]">
          案件名：{item.title}
        </p>
      )}
      {open && (
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--dim)]">
          <InboxStatusLabel status={effStatus} small />
          <span>{item.category}</span>
          {item.people && <span>{canonicalPeopleLabel(item.people)}</span>}
          {item.subtask_count > 0 && (
            <span>
              サブタスク {item.subtask_done_count}/{item.subtask_count}
            </span>
          )}
          <span>
            {rangeLabel(range)}
            {range.estimated ? "（推定）" : ""}
            {effStatus === "完了"
              ? "に完了"
              : effStatus == null
                ? "まで"
                : "の見込み"}
          </span>
          {item.deadline && (
            <span
              className="font-bold"
              style={{
                color:
                  urgency === "overdue"
                    ? "var(--prio-high)"
                    : urgency === "soon"
                      ? "var(--prio-mid)"
                      : "var(--dim)",
              }}
            >
              締切 {deadlineLabel(item.deadline, now)}
            </span>
          )}
          <span>更新 {relativeAgo(item.updated_at, now)}</span>
        </p>
      )}
    </div>
  );
}

// テスト用に公開（段3fix3、高3・中9の描画テスト）。
export function ItemCard({
  item,
  now,
  onEdit,
  activityMap,
  hidden,
  compact,
  waitingUnread,
  rowLeaving,
  rowEnter,
  waitingResponse,
  // W1（subtask 1884）：waitingResolved prop は廃止した
  // （WaitingList 側も外し済み）。展開の外部保持（段7-C-2）は残す。
  expandedOverride,
  onExpandedChange,
}: {
  item: SummaryItem;
  now: Date;
  onEdit: (item: ItemScalars) => void;
  activityMap: Map<string, string>;
  // 展開状態の制御（任意、段7-C-2・仕様 §10.11(b)）：一覧ビュー
  // だけが渡す。一覧はタブ切り替えで再マウントされるため、展開
  // を App 側で保持してタブ往復でも開いていた詳細を保つ。渡さ
  // ない呼び出し（確認タブ等）は従来どおりカード内部の状態で
  // 展開する。
  expandedOverride?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  hidden?: boolean;
  // 対応待ちタブ専用（subtask 642）：未読の対応待ちならタイトル脇に
  // 黄色ポチを出す。WaitingList だけが渡す。
  waitingUnread?: boolean;
  // 対応待ちタブ用：デフォルトは「やること（次ステップ）」だけを表示し、
  // タップで状態メモ・サブタスク・成果物ファイルまで展開する。
  compact?: boolean;
  // 対応待ちリストの行増減アニメーション用（WaitingList が付ける）。
  // rowLeaving はフェードアウト中、rowEnter は出現直後の行。
  rowLeaving?: boolean;
  rowEnter?: boolean;
  waitingResponse?: WaitingResponseProps;
}) {
  const queryClient = useQueryClient();
  // 非表示からの復帰：状態を「ステータスなし」に戻し、実績の終了を
  // 取り消す（終了日時が残っていると実効ステータスが「完了」に
  // 戻ってしまう）。
  // キューの「前へ」「後ろへ」（subtask 2161）：押した瞬間にキャッシュ
  // 内の順位を入れ替える楽観的更新にし、保存は裏で行う。成功後に
  // ["items"] 全体を invalidate しない（数MB級の全件再取得・再描画が
  // 応答の遅さの主因だった）。サマリ・全件とも5秒ポーリングがあるため
  // サーバーの確定値はそちらで追随する。保存に失敗したら元の並びへ
  // 戻してカード内に知らせる。サーバーが moved:false を返した場合
  // （端にいる・固定中の案件との入れ替え）は実際には動いていない
  // ので、エラーにはせず楽観的反映だけを取り消す。
  const [moveRankError, setMoveRankError] = useState<string | null>(null);
  const moveRank = useMutation({
    mutationFn: async (direction: "up" | "down") =>
      await api.moveItemRank({
        id: item.id,
        direction,
        // 手動の並べ替えの学習・第1段階（item 139 subtask 1004）：
        // 1回の並べ替え操作を一意に識別する ID。再送時は同じ ID で
        // 送り直すため、試行ごとに生成する。
        operation_id: crypto.randomUUID(),
      }),
    onMutate: async (direction) => {
      setMoveRankError(null);
      return await beginOptimisticMoveRank(queryClient, item.id, direction);
    },
    onError: (e, _direction, context) => {
      rollbackOptimisticMoveRank(queryClient, context);
      const detail =
        e instanceof Error ? e.message.replace(/^moveItemRank: /, "") : String(e);
      setMoveRankError(
        `並べ替えを保存できませんでした。元の順序に戻しました。${detail ? `（${detail}）` : ""}`,
      );
    },
    onSuccess: (result, _direction, context) => {
      if (!result.moved) rollbackOptimisticMoveRank(queryClient, context);
    },
  });
  const restore = useMutation({
    mutationFn: async () =>
      await api.updateItem({ id: item.id, status: null, end_at: null }),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: ["items"] }),
  });
  const effStatus = effectiveStatus(item, now);
  // 見た目ラウンド §4.2：確認依頼カード（応答フロー付き）は全面
  // オレンジのヒーローカードにする。通常カードは白シート＋影。
  const hero = waitingResponse != null;
  // W1（subtask 1884）：段階表示はタイトルの直下に1か所だけ出す
  // （旧来の「ヒーロー時はカード下部」は廃止）。畳んだ状態でも
  // 展開した状態でも、応答の前後でも同じ位置のため、ノードは
  // 作り直されない。
  const done = effStatus === "完了";
  const urgency = item.deadline ? deadlineUrgency(item.deadline, now) : null;
  const range = sItemRange(item, now);
  const working = sIsWorkingNow(item);
  // 作業中に変わった瞬間だけ背景を一瞬強調する。
  const flash = useWorkingFlash(working);
  const liveSub = working ? sWorkingSubtask(item) : null;
  // サブタスクはサマリに同梱されているので、「表示」を押した瞬間に
  // 追加取得なしで描画できる。
  const [showSubs, setShowSubs] = useState(false);
  // 畳んだ確認依頼カードの「確認手順（N項目）」の展開状態
  // （対応待ち練り直し・subtask 2007）。
  // 【item 69 subtask 2045、ディベート統合案】手順は「対応待ち
  // なら最初は開き、依頼なしの「次」は2行を超えたら続きを開け
  // る」（統合案の手順節）。畳んだカードのこのトグルは、確認
  // 依頼がある案件（waiting_request あり）のときだけ初期展開
  // にし、依頼なしのときは件数だけを出す（全文常時表示は一覧
  // を押し出すため廃止、という 2007 の設計は維持）。
  const [stepsOpen, setStepsOpen] = useState(
    compact && item.waiting_request != null,
  );
  // compact（対応待ちタブ）ではデフォルト折りたたみ。タップで展開する。
  // 展開しても要約ゾーン（次ステップ・締切・リンク）と開閉ボタンの
  // 位置は固定で、詳細はボタンの下へだけ開く（2026-11-18 本人指摘の
  // レイアウトジャンプ修正：以前は展開時に状態メモが「次」の上へ
  // 割り込み、読んでいた本文が下へずれていた）。
  // 展開状態は expandedOverride が渡された場合だけ外（App）
  // で保持し、それ以外は従来どおり内部 state（段7-C-2）。
  const [expandedLocal, setExpandedLocal] = useState(false);
  const expanded = expandedOverride ?? expandedLocal;
  const setExpanded = (next: boolean) => {
    if (onExpandedChange) onExpandedChange(next);
    else setExpandedLocal(next);
  };
  // 操作シートの開閉状態（段6-3、仕様 §9.7）：一覧（非 compact）
  // は ▲▼・「編集」の素ボタンを廃し、キュー行と同じ ⋯ アイコン
  // ボタン（44px）＋操作シートへ統一した。段7-A-1（仕様 §10.3）
  // で、確認依頼カード（ヒーロー）の操作も同じ ⋯＋操作シートへ
  // 移した。残る ▲▼・編集の素ボタンは、応答済みの保持カード
  // （compact かつ非ヒーロー）だけ。
  const [opsOpen, setOpsOpen] = useState(false);  // W1（subtask 1884）：展開時の56pxヘッダーの「…」メニュー。
  // 「確認用にコピー」はここへ移す（フッターからは外す）。既存の
  // 「…」メニュー（検証タブの完了行）と同じ形にする。
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [headerCopied, setHeaderCopied] = useState(false);
  const headerCopyTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (headerCopyTimerRef.current != null) {
        window.clearTimeout(headerCopyTimerRef.current);
      }
    };
  }, []);
  useEffect(() => {
    if (!headerMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setHeaderMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [headerMenuOpen]);
  const fullItem = itemFromSummary(item);
  // 対応待ちカード（compact）の要約に出す内容：依頼の構造化項目が
  // あればそれを優先し、無ければ従来どおり案件文面を使う
  // （subtask 1055、waitingCardContent が決定を担う）。
  const cardContent = waitingCardContent(item);
  // 確認依頼カードの「一文」（見た目ラウンド第2段・段3、仕様
  // §6.2）：要約の本文の第一文を切り出し、カードのいちばん上に
  // 大きく出す。残りは従来の要約表示へ回す（情報を落とさない）。
  const headlineSource =
    cardContent.kind === "request"
      ? cardContent.request.instruction
      : cardContent.kind === "next_step" || cardContent.kind === "status_note"
        ? cardContent.text
        : null;
  const headlineSplit = headlineSource
    ? splitWaitingHeadline(headlineSource)
    : null;
  // 【段3fix1、中7】依頼文が空の構造化依頼では、確認対象
  // （target_label／target_version）を一文の代わりにカード最上部
  // へ出す。要約側の「対象：」行は hideTarget で二重表示を防ぐ。
  const requestTarget =
    cardContent.kind === "request"
      ? [cardContent.request.target_label, cardContent.request.target_version]
          .filter((v): v is string => v != null && v.trim() !== "")
          .join(" / ")
      : "";
  const headlineIsTarget =
    cardContent.kind === "request" &&
    !headlineSource?.trim() &&
    requestTarget !== "";
  const displayHeadline = headlineIsTarget
    ? { headline: requestTarget, rest: null }
    : headlineSplit;
  // W1（subtask 1884）：確認画面のタイトルは依頼内容（instruction
  // の先頭行／確認対象サブタスクのタイトル）。案件名は小さなメタ
  // 1行へ。依頼文も確認対象も無いときだけ案件名をタイトルにする。
  const titleText =
    compact && displayHeadline?.headline
      ? displayHeadline.headline
      : item.title;
  // W1（subtask 1884）：畳んだヒーローに出す「次」の1行。全文は
  // 展開時の要約ゾーンへ回し、ヒーローでは最初の1行だけにする
  // （160〜200pxの目安に収めるため）。URLはリンクチップ側で拾う
  // ため、ここはプレーンテキストでよい。
  const heroPreviewSource =
    cardContent.kind === "request"
      ? (headlineSplit?.rest ?? cardContent.supplement ?? null)
      : cardContent.kind === "next_step" ||
          cardContent.kind === "status_note"
        ? (headlineSplit?.rest ?? null)
        : null;
  // W2（subtask 1885）：畳んだヒーローの「次」1行は、本人向けの
  // 先頭行にする。先頭行が Muse 手順のときは飛ばし、Muse 手順
  // だけのときは出さない。
  const heroPreview = heroPreviewSource
    ? firstUserLine(heroPreviewSource)
    : null;
  // W2（subtask 1885）：「次」の出所テキスト。要約ゾーンと詳細側
  // で共通。Muse 手順の分離はこのテキストに対して行い、分離された
  // 側は詳細側（案件側）の MuseWorkSteps で出す。
  const nextSourceText =
    !compact
      ? item.next_step
      : cardContent.kind === "request"
        ? (cardContent.supplement ?? null)
        : cardContent.kind === "next_step"
          ? (headlineSplit?.rest ?? null)
          : null;
  // 畳んだ確認依頼カードの「確認手順（N項目）」（subtask 2007）：
  // 手順の出所は要約ゾーンと同じ nextSourceText。本人向けブロッ
  // クのうち番号付き手順（step）の件数を数え、1件以上あるとき
  // だけ件数行を出す。手順が無いときは従来の「次」1行プレ
  // ビュー（heroPreview）に倒す。
  // 【subtask 2028、くろにゃん処方①】対応待ち詳細の手順は、
  // ここで1回だけ splitWaitingProcedure し、ブロックと「OKなら済」
  // の一文に分けて下へ渡す（表示側でテキストを再分割しない）。
  // 「OKなら済」は手順リストから抜き、済み／やり直しボタンの直上へ
  // 小さく出す。件数は抜いた後の番号付き手順で数える。
  const { blocks: procedureBlocks, okLine: procedureOkLine } =
    nextSourceText
      ? splitWaitingProcedure(nextSourceText)
      : { blocks: [], okLine: null };
  const procedureStepCount = procedureBlocks.filter(
    (b) => b.type === "step",
  ).length;
  // 詳細側の本体（状態メモ・サブタスク・成果物・フッター）。compact
  // （対応待ちタブ）では CollapsibleRegion に入れて高さと透明度を
  // 遷移させ、一覧（非 compact）では従来どおり即時表示する。中身の
  // compact 条件分岐は従来のまま。
  const detailBody = (
    <>
          {/* 案件メタの移設先（段7-A-1、仕様 §10.3）：ヒーロー
              （確認依頼カード）では順位・状態・カテゴリ・担当・
              期間・締切をカードの表側から外し、詳細側の先頭に
              まとめて出す（移設先は仕様の「詳細ヘッダー・概要／
              詳細の概要・予定」に相当する、このカードの詳細部）。
              カードの表側に残すのは依頼文と案件名1行だけ。
              【段7-A-4、subtask 1808 の判断】移設先の形は、詳細
              ヘッダー（ItemDetailHeader）が正の置き場になるため、
              段7-A-1 で置いたメタ行をヘッダーへ寄せた。メタの
              中身（順位・状態チップ・カテゴリ・担当・期間・締切・
              更新）はヘッダーの大きい形が全部引き継ぐ。
              【対応待ち練り直し・subtask 2007、2026-11-30 本人
              決定】確認依頼カードの詳細では大きなヘッダーを使わ
              ない。ヘッダーの案件名（26px）がカードのタイトルと
              重複し、管理用メタが主役を圧迫するため、メタは詳細
              の末尾の「くわしい情報」（WaitingDetailMeta）へ畳む。
              案件詳細（QueueDetail）側のヘッダーは従来どおり。 */}
          {/* 状態メモ：compact では要約ゾーンに出ていないときだけ
              詳細側の先頭に出す（要約が「次」表示のとき）。要約が
              状態メモそのもののときは重複させない。一覧（非 compact）
              では従来どおりここに出す。以前は compact の展開時に
              状態メモが「次」の上へ割り込んでいたのが、展開時の
              レイアウトジャンプの原因だった。要約が依頼の構造化
              項目（subtask 1055）のときも、状態メモは要約に出て
              いないのでここに出す。 */}
          {item.status_note && (!compact || cardContent.kind !== "status_note") && (
            <p className="mt-1.5 whitespace-pre-wrap text-sm leading-snug text-[var(--text)]">
              <LinkifiedText text={item.status_note} />
            </p>
          )}
          {/* 「次」は重複整理（subtask 2011、本人決定 C案1）で
              一覧カードから外し、詳細に集約した。詳細側
              （QueueDetail／QueueRowView の展開詳細）には残る。
              compact（対応待ちカード）の要約ゾーンの「次」は
              従来どおり。next_step のデータ自体は変更しない。 */}
          {/* W2（subtask 1885）：「次」から分離した Muse の作業手順
              は、案件側（この詳細側）に出す。無いときは何も出ない。
              compact では要約ゾーンの出所（supplement／rest）と
              同じテキストから分離する。 */}
          {nextSourceText && (
            <MuseWorkSteps text={nextSourceText} linkify />
          )}
          {/* W1（subtask 1884）：「確認依頼 1件」の見出し（ジャンプ）
              は廃止した。応答ボタンは展開した詳細の中に直接ある
              ため、ジャンプする先が無い。案件詳細（QueueDetail）
              側のジャンプは D1（sub 1905）の範囲で残す。 */}
          {/* サブタスク（INBOX ステージ5、確定事項10）：進捗は上部の
              1か所だけ（開閉に関わらず常時表示）。キュー詳細では見出
              し＋集計バーは ItemDetailProgress が担い、展開時の
              SubtaskList 側の集計ヘッダーは hideAggregateHeader で
              抑止して二重に出さない。対応待ち詳細（compact）では
              【subtask 2028、くろにゃん処方③】特大の 0/1 と空っぽ
              のバーを消し、「サブタスク 0/1 ›」の開閉行1つに集約
              する。点線の仕切りも廃止し、まとまりの間は20px
              （処方④）。報告はサブタスクの中から出し、成果物の
              後ろへ移す。 */}
          {compact && (
            <div className="mt-5">
              {/* 【subtask 2028、くろにゃん処方③・再レビュー修正】
                  0 件のときも開閉行を出す。0 件で「サブタスク」の
                  文字だけにすると SubtaskList（追加フォーム）に
                  到達できなくなるため、件数に関わらず同じボタンで
                  開閉する。 */}
              <button
                type="button"
                aria-expanded={showSubs}
                aria-label={`「${item.title}」のサブタスク（${item.subtask_done_count}/${item.subtask_count}）を${showSubs ? "隠す" : "表示"}`}
                onClick={() => setShowSubs(!showSubs)}
                className="flex min-h-11 w-full items-center gap-1 text-sm font-bold text-[var(--text)]"
              >
                サブタスク {item.subtask_done_count}/
                {item.subtask_count}
                <span aria-hidden="true">{showSubs ? "▾" : "›"}</span>
              </button>
              {/* 【item 69 subtask 1881、W3】開閉行の下に「0/1」と
                  高さ4pxの細いバーを残す（統合決定）。0件のときは
                  空のバーを出さない（subtask 2028 の処方③で消した
                  「特大の 0/1 と空っぽのバー」へ戻さない）。 */}
              {item.subtask_count > 0 && (
                <SubtaskProgressBar
                  done={item.subtask_done_count}
                  total={item.subtask_count}
                />
              )}
              {showSubs && (
                <SubtaskList
                  item={fullItem}
                  activityMap={activityMap}
                  now={now}
                  hideAggregateHeader
                  // 【subtask 2028、処方②／subtask 2042で改訂】
                  // 行レイアウトは 2042 の処方で統一済み。この指定は
                  // 対応待ち詳細だけの差分（追加フォーム変種・点線
                  // なし）のために残す。
                  expandableRows={compact}
                />
              )}
            </div>
          )}
          {!compact && (
            <div className="mt-2.5 border-t border-dashed border-[var(--border)] pt-2">
              {item.subtask_count > 0 ? (
                <ItemDetailProgress
                  done={item.subtask_done_count}
                  total={item.subtask_count}
                />
              ) : (
                <p className="text-xs font-bold text-[var(--dim)]">
                  サブタスク
                </p>
              )}
              {showSubs ? (
                <>
                  {/* 「隠す」はサブタスク欄の上側（＝畳んだときに「表示」が
                      あった位置）にも出す。リストの一番下までスクロール
                      しなくても畳めるようにするため（2026-11-18 本人希望）。
                      下側のボタンは、サブタスクが多い時だけ追加で出す
                      （少ない時は上の1個だけ。成果物ファイルの下部トグル
                      と同じ扱い。2026-11-23 本人指示、subtask 1320）。 */}
                  <button
                    type="button"
                    aria-label={`「${item.title}」のサブタスクを隠す`}
                    onClick={() => setShowSubs(false)}
                    className="mt-2.5 rounded-md px-2 py-1 text-xs font-bold text-[var(--dim)]"
                  >
                    ▾ サブタスクを隠す
                  </button>
                  {/* 【subtask 2028、再レビュー修正】この分岐は
                      !compact のため expandableRows は常に false。
                      死んだ指定（コピペの残り）なので外す。 */}
                  <SubtaskList
                    item={fullItem}
                    activityMap={activityMap}
                    now={now}
                    hideAggregateHeader
                  />
                  {showsBottomSubtaskHideToggle(item.subtask_count) && (
                    <button
                      type="button"
                      aria-label={`「${item.title}」のサブタスクを隠す`}
                      onClick={() => setShowSubs(false)}
                      className="mt-1.5 rounded-md px-2 py-1 text-xs font-bold text-[var(--dim)]"
                    >
                      ▾ サブタスクを隠す
                    </button>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  aria-label={`「${item.title}」のサブタスクを表示`}
                  onClick={() => setShowSubs(true)}
                  className="mt-1.5 rounded-md px-2 py-1 text-xs font-bold text-[var(--dim)]"
                >
                  ▸ サブタスクを表示
                  {item.subtask_count > 0
                    ? `（${item.subtask_count}件）`
                    : ""}
                </button>
              )}
            </div>
          )}
          {/* 【subtask 2028、くろにゃん処方④・再レビュー修正】
              対応待ち詳細（compact）では ItemFiles の間隔と点線
              も処方④に寄せるため compact を渡す。 */}
          <ItemFiles item={item} now={now} compact={compact} />
          {/* 結果報告（INBOX ステージ5、確定事項10）：並びは
              「サブタスク → 成果物 → 報告」。従来はサブタスク展開時
              のみ表示だったが、詳細のセクションとして常時出す。
              【対応待ち練り直し・subtask 2007】報告は主役から降ろ
              し、初期は畳む（WaitingReportFold）。 */}
          {item.has_report && <WaitingReportFold item={item} />}
          {/* 管理用メタ（subtask 2007）：確認依頼カードでは詳細の
              末尾に「くわしい情報」として畳む。【subtask 2028、
              処方③】タイトル下の副題を消した代わりに案件名の全文
              をここに残すため、対応待ち詳細（compact）ではヒー
              ローでなくても出す。 */}
          {(hero || compact) && <WaitingDetailMeta item={item} now={now} />}
          <div
            className={`${compact ? "mt-5" : "mt-2"} flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs`}
          >
            {/* compact では締切は要約ゾーンに常時出ているので、
                詳細側のフッターでは重複させない。 */}
            {!compact && item.deadline && (
              <span
                className="font-bold"
                style={{
                  color:
                    urgency === "overdue"
                      ? "var(--prio-high)"
                      : urgency === "soon"
                        ? "var(--prio-mid)"
                        : "var(--dim)",
                }}
              >
                締切 {deadlineLabel(item.deadline, now)}
              </span>
            )}
            {/* W1（subtask 1884）：対応待ちカードでは「確認用にコピー」
                は展開時のヘッダーの「…」へ移したため、フッターには
                出さない。一覧（非 compact）では従来どおり出す。 */}
            {!compact && (
              <CopyButton text={() => itemCheckTextSummary(item, now)} label="確認用にコピー" ariaLabel={`${item.title}の確認用テキストをコピー`} />
            )}
            {/* compact では成果物URLは要約ゾーンのリンクチップに
                常時出ているので、詳細側では重複させない（ラベルのみの
                成果物はチップに出ないため、そちらは従来どおり出す）。 */}
            {(!compact || !item.deliverable_url) &&
              (item.deliverable_url ? (
                <a
                  href={item.deliverable_url}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium underline"
                  style={{ color: "var(--link)" }}
                >
                  {item.deliverable_label ?? "成果物を開く"}
                </a>
              ) : item.deliverable_label ? (
                <span className="text-[var(--dim)]">成果物：{item.deliverable_label}</span>
              ) : null)}
            {hidden && (
              <button
                type="button"
                disabled={restore.isPending}
                onClick={() => restore.mutate()}
                aria-label={`${item.title}を表示に戻す`}
                className="rounded-md px-2 py-1 font-bold disabled:opacity-50 vis-btn-primary"
              >
                {restore.isPending ? "戻しています…" : "表示に戻す"}
              </button>
            )}
          </div>
    </>
  );
  // W1（subtask 1884）：タイトルは依頼内容の先頭行（18px・太字）。
  // ヒーロー／保持カード共通。タイトル行の両分岐から使う。
  const titleButton = (
    <button
      type="button"
      aria-expanded={expanded}
      aria-label={`「${titleText}」の内容を${expanded ? "閉じる" : "確認する"}`}
      onClick={() => setExpanded(!expanded)}
      className="min-w-0 flex-1 text-left"
    >
      <span
        className={`block text-[18px] font-bold leading-[1.4] text-[var(--text)] ${expanded ? "" : "line-clamp-2"}`}
        style={{ overflowWrap: "anywhere" }}
      >
        {waitingUnread && (
          <span
            className="mr-1.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full align-middle"
            style={{
              // 未読の印：ヒーロー（橙地、subtask 2051 で復帰）
              // では白、保持カード等の通常面では暖色で出す
              // （h3 側の印と同じ分岐）。
              background: hero ? "#ffffff" : "var(--waiting)",
              boxShadow: "0 0 0 1px rgba(0,0,0,0.22)",
            }}
            role="img"
            aria-label="未読の対応待ち"
          />
        )}
        {titleText}
      </span>
      {/* 【subtask 2028、くろにゃん処方③】タイトル下の切れた副題
          （案件名の truncate）は消す。案件名の全文は「くわしい情報」
          （WaitingDetailMeta）に残す。非表示の印だけは残す。
          【再レビュー確認】この削除が !compact に波及することは
          ない。titleText は !compact では定義上 item.title と同じ
          になるため、副題の条件は !compact ではそもそも成り立た
          ない。!compact && !hero の画面では h3 が案件名の全文を出す。 */}
      {hidden && (
        <span className="mt-0.5 block text-xs font-bold text-[var(--dim)]">
          非表示中
        </span>
      )}
    </button>
  );
  return (
    <li
      data-flip-key={item.id}
      aria-hidden={rowLeaving || undefined}
      inert={rowLeaving || undefined}
      // 【subtask 2028、くろにゃん処方④】ヒーローカードの内側は
      // 左右16px・上12pxまで詰める（px-4 pt-3、下は従来の20px）。
      className={`min-w-0 ${hero ? "vis-waiting-card rounded-[var(--radius-lg)] px-4 pb-5 pt-3" : "vis-row-surface border border-transparent p-4"}${working ? " working-card" : ""}${flash ? " working-flash" : ""}${rowLeaving ? " waiting-row-leaving" : ""}${rowEnter ? " waiting-row-enter" : ""}`}
      style={done ? { opacity: 0.72 } : undefined}
    >
      {/* W1（item 69 subtask 1884）：展開時の56pxヘッダー（戻る＋
          「…」）。nav_more統合決定に従い、戻るはシェブロン＋直前
          画面名（詳細→「〈 対応待ち」）、高さ56px。
          閉じる操作はここに統合し、旧来の開閉ボタンは廃止する。
          【subtask 2028、くろにゃん処方③】「…」はこの行の右上
          1個に集約する。タイトル行の ⋯ の項目（前へ／後ろへ／
          編集）もここへ移す。
          【同・処方④】ヘッダーの下境界（細かい仕切り線）は廃止。 */}
      {compact && expanded && (
        <div className="mb-3 flex h-14 items-center justify-between">
          <button
            type="button"
            onClick={() => setExpanded(false)}
            aria-label="対応待ち一覧へ戻る"
            className="flex min-h-12 items-center gap-1 rounded-lg px-2 text-[15px] font-bold text-[var(--text)]"
          >
            <span aria-hidden="true">〈</span> 対応待ち
          </button>
          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={headerMenuOpen}
              aria-label="その他の操作"
              onClick={() => setHeaderMenuOpen((v) => !v)}
              className="grid min-h-12 min-w-12 place-items-center rounded-lg text-lg font-bold text-[var(--text)]"
            >
              …
            </button>
            {headerMenuOpen && (
              <>
                <button
                  type="button"
                  aria-label="メニューを閉じる"
                  onClick={() => setHeaderMenuOpen(false)}
                  className="fixed inset-0 z-10 cursor-default"
                />
                <div
                  role="menu"
                  className="absolute right-0 z-20 mt-1 w-44 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-[var(--sheet-shadow)]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={async () => {
                      const ok = await copyToClipboard(
                        itemCheckTextSummary(item, now),
                      );
                      setHeaderCopied(ok);
                      if (headerCopyTimerRef.current != null) {
                        window.clearTimeout(headerCopyTimerRef.current);
                      }
                      headerCopyTimerRef.current = window.setTimeout(() => {
                        setHeaderMenuOpen(false);
                        setHeaderCopied(false);
                      }, 1200);
                    }}
                    className="block w-full px-3 py-2.5 text-left text-sm font-bold text-[var(--text)]"
                  >
                    {headerCopied ? "コピーしました" : "確認用にコピー"}
                  </button>
                  {/* 【subtask 2028、くろにゃん処方③】タイトル行の
                      ⋯（操作シート）にあった項目をここへ移す。前へ／
                      後ろへは押してもメニューを閉じない（操作シート
                      と同じ扱い）。編集はメニューを閉じてから開く。 */}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={moveRank.isPending}
                    onClick={() => moveRank.mutate("up")}
                    className="block w-full px-3 py-2.5 text-left text-sm font-bold text-[var(--text)] disabled:opacity-40"
                  >
                    前へ
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={moveRank.isPending}
                    onClick={() => moveRank.mutate("down")}
                    className="block w-full px-3 py-2.5 text-left text-sm font-bold text-[var(--text)] disabled:opacity-40"
                  >
                    後ろへ
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setHeaderMenuOpen(false);
                      onEdit(item);
                    }}
                    className="block w-full px-3 py-2.5 text-left text-sm font-bold text-[var(--text)]"
                  >
                    編集
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {/* 並べ替えの保存失敗（subtask 2161）：楽観的更新を取り消した
          ことをカードの先頭で知らせる。押した入口（操作シート／
          ヘッダーメニュー／▲▼）によらずここへ出す。 */}
      {moveRankError && (
        <p
          className="mb-2 text-xs font-bold"
          style={{ color: "var(--prio-high)" }}
          role="alert"
        >
          {moveRankError}
        </p>
      )}
      <div className="flex items-start gap-2.5">
        {/* 順位数字の大きさ（段6-3、仕様 §9.7）：一覧ではキュー行と
            同じ 52px に統一する。確認依頼カード（ヒーロー）では
            段7-A-1（仕様 §10.3）で順位をカードの表側から外し、
            詳細側のメタ行へ移したため出さない。応答済みの保持
            カード（compact かつ非ヒーロー）は従来どおり 28px。 */}
        {!hero && (
          <InboxRankNumber rank={item.rank} status={effStatus} size={compact ? "compact" : "queue"} tone="ink" />
        )}
        <div className="min-w-0 flex-1">
          {hero ? (
            /* ヒーローの操作入口（段7-A-1）：右端の ⋯ から操作シートへ。
               待ち時間チップ（heroWaitMinutes）は W1 で廃止し、状態行
               （応答待ち ・ N分前に受付）へ一本化した。
               【subtask 2028、くろにゃん処方③】展開時はヘッダーの
               「…」が右上1個あるため、タイトル行の ⋯ は出さない。
               畳んだ時だけここが唯一の「…」になる。 */
            <div className="flex items-center gap-1.5">
              {titleButton}
              {!expanded && (
                <span className="shrink-0">
                  <IconButton
                    label={`「${item.title}」の操作を開く`}
                    expanded={opsOpen}
                    onClick={() => setOpsOpen(true)}
                  >
                    <MoreIcon size={20} />
                  </IconButton>
                </span>
              )}
            </div>
          ) : (
            <div className="flex items-start gap-1.5">
              {compact ? (
                titleButton
              ) : (
                <h3 className="min-w-0 flex-1 break-words text-base font-bold leading-snug text-[var(--text)]">
                  {waitingUnread && (
                    <span
                      className="mr-1.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full align-middle"
                      style={{
                        background: hero ? "#ffffff" : "var(--waiting)",
                        boxShadow: "0 0 0 1px rgba(0,0,0,0.22)",
                      }}
                      role="img"
                      aria-label="未読の対応待ち"
                    />
                  )}
                  {item.title}
                  {hidden && (
                    <span className="ml-1.5 align-middle text-[11px] font-bold text-[var(--dim)]">
                      非表示中
                    </span>
                  )}
                </h3>
              )}
              {/* 【subtask 2028、くろにゃん処方③・再レビュー修正】
                  応答済みの保持カード（compact かつ非ヒーロー）の
                  ▲▼・編集は、畳んだ時だけタイトル行に出す。展開
                  時は56pxヘッダーの「…」に同じ3項目があるため、
                  ここは出さない（操作の入口が2か所残るのを防ぐ）。 */}
              {compact && !expanded ? (
                <>
                  <span className="flex shrink-0 flex-col">
                    <button
                      type="button"
                      aria-label={`${item.title}をキューの前へ移動`}
                      disabled={moveRank.isPending}
                      onClick={() => moveRank.mutate("up")}
                      className="flex items-center justify-center rounded px-2.5 text-[var(--dim)] disabled:opacity-40"
                    >
                      <ChevronUpIcon size={14} />
                    </button>
                    <button
                      type="button"
                      aria-label={`${item.title}をキューの後ろへ移動`}
                      disabled={moveRank.isPending}
                      onClick={() => moveRank.mutate("down")}
                      className="flex items-center justify-center rounded px-2.5 text-[var(--dim)] disabled:opacity-40"
                    >
                      <ChevronDownIcon size={14} />
                    </button>
                  </span>
                  <button
                    type="button"
                    aria-label={`${item.title}を編集`}
                    onClick={() => onEdit(item)}
                    className="shrink-0 rounded-md px-2 py-1 text-sm text-[var(--dim)]"
                  >
                    編集
                  </button>
                </>
              ) : null}
              {/* 一覧の操作入口（…）は subtask 1837 でタイトル行の
                  右端から下のメタ行の中へ移した（この後のメタ行側に
                  実体がある）。 */}
            </div>
          )}
          {compact ? (
            /* W1（subtask 1884）：状態表示はタイトルの直下に1か所
               だけ。旧来のカード下部の段階表示と、メタ行の状態チッ
               プ・カテゴリ・担当・期間・更新の重複は廃止する（案
               件名はタイトル下の小さなメタ1行へ集約済み）。
               【subtask 2007】ドットは廃止し、畳んだ状態では短い
               ラベル＋経過時間、展開した詳細では A1 の細い1段
               （文字ラベル4段階）へ切り替える。 */
            <WaitingLifecycleDisplay
              item={item}
              now={now}
              compact
              expanded={expanded}
            />
          ) : (
            <>
              {/* メタ情報は1行に集約：状態（色）・カテゴリ・担当・期間・更新 */}
              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--dim)]">
                {/* 状態チップの様式（段6-3、仕様 §9.7）：一覧では
                    キュー行と同じチップ（InboxStatusLabel）に統一
                    する。 */}
                <InboxStatusLabel status={effStatus} small />
                <span>{item.category}</span>
                {item.people && <span>{canonicalPeopleLabel(item.people)}</span>}
                {/* 進捗の出し方（段6-3、仕様 §9.7）：一覧の行頭でも
                    キュー行のメタと同じ「サブタスク done/total」の
                    小さい文字で出す。 */}
                {item.subtask_count > 0 && (
                  <span>
                    サブタスク {item.subtask_done_count}/{item.subtask_count}
                  </span>
                )}
                <span>
                  {rangeLabel(range)}
                  {range.estimated ? "（推定）" : ""}
                  {effStatus === "完了"
                    ? "に完了"
                    : effStatus == null
                      ? "まで"
                      : "の見込み"}
                </span>
                {!working && <span>更新 {relativeAgo(item.updated_at, now)}</span>}
                {/* 一覧の操作入口（段6-3、仕様 §9.7）：▲▼と「編集」の
                    素ボタンは廃し、キュー行と同じ ⋯ アイコンボタン
                    （44px）＋操作シート（この後の ActionSheet）へ
                    統一した。 */}
                <span className="-my-3 ml-auto shrink-0">
                  <IconButton
                    label={`「${item.title}」の操作を開く`}
                    expanded={opsOpen}
                    flat
                    onClick={() => setOpsOpen(true)}
                  >
                    <MoreIcon size={20} />
                  </IconButton>
                </span>
              </p>
              {/* 確認依頼の状態行と「応答を取り消す」は重複整理
                  （subtask 2011、三者一致2・6）で一覧カードから
                  外した。経過と取り消しは詳細（QueueDetail／
                  QueueRowView の展開詳細）にだけ残る。compact
                  （対応待ちカード）の A1 表示は subtask 2007 の
                  本人決定のため対象外で、上の分岐に残っている。 */}
            </>
          )}
          <QueueCleanupDisplay item={item} />
          {/* 作業中サブタスクの表示：ヒーロー（確認依頼カード）では
              段7-A-1（仕様 §10.3）でカードから外した（移設先は
              ライブ・キュー・詳細のサブタスク欄）。 */}
          {working && !hero && (
            <p
              className="vis-working-chip mt-1.5 flex items-center gap-1.5 text-sm font-bold"
              style={{ color: "var(--working-ink)" }}
            >
              <span
                className="live-dot inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ background: "var(--working-ink)" }}
                aria-hidden="true"
              />
              {liveSub ? `作業中：${liveSub.title}` : "作業中"}
            </p>
          )}
          {compact && (
            /* W1（subtask 1884）：畳んだヒーローでは「次」の1行だけ、
               展開した詳細では要約全文を出す。どちらも状態行の直下
               の同じ位置。旧来の開閉ボタンは廃止し、開閉はタイトル
               （上）とヘッダーの戻る（展開時）で行う。 */
            <div className="mt-1">
              {expanded ? (
                <>
                  {cardContent.kind === "request" ? (
                    <>
                      <WaitingRequestSummary
                        request={cardContent.request}
                        instructionText={
                          headlineSplit ? headlineSplit.rest : undefined
                        }
                        hideTarget={headlineIsTarget}
                      />
                      {/* instruction が短いタイトルだけのときは、案件の
                          next_step（確認手順）も要約に併記する
                          （subtask 1319、中4）。手順が要約から消える
                          と、畳んだままでは何を確認するか分からない。
                          【subtask 2007、本人決定 C】手順の開閉は項目数
                          で分ける（5項目以下は全開、6項目以上は畳む）
                          ため、描画は WaitingProcedureText へ委ねる。 */}
                      {cardContent.supplement && (
                        <div className="mt-1.5">
                          <WaitingProcedureText
                            text={cardContent.supplement}
                            blocks={procedureBlocks}
                          />
                        </div>
                      )}
                    </>
                  ) : cardContent.kind === "next_step" ? (
                    headlineSplit?.rest ? (
                      <WaitingProcedureText
                        text={headlineSplit.rest}
                        blocks={procedureBlocks}
                      />
                    ) : null
                  ) : cardContent.kind === "status_note" ? (
                    headlineSplit?.rest ? (
                      <span className="block whitespace-pre-wrap text-sm leading-snug text-[var(--text)]">
                        <LinkifiedText text={headlineSplit.rest} />
                      </span>
                    ) : null
                  ) : null}
                </>
              ) : procedureStepCount > 0 ? (
                /* 畳んだカードの手順（subtask 2007）：一覧では件数
                   だけを出し、タップでカード内に手順を展開する
                   （全文常時表示は一覧を押し出すため廃止）。 */
                <div>
                  <button
                    type="button"
                    aria-expanded={stepsOpen}
                    aria-label={`「${item.title}」の確認手順（${procedureStepCount}項目）を${stepsOpen ? "閉じる" : "見る"}`}
                    onClick={() => setStepsOpen(!stepsOpen)}
                    className="flex min-h-11 items-center gap-1 text-[13px] font-bold text-[var(--text)]"
                  >
                    確認手順（{procedureStepCount}項目）
                    <span aria-hidden="true">{stepsOpen ? "▾" : "›"}</span>
                  </button>
                  {stepsOpen && (
                    <div className="mt-1">
                      <NextStepList
                        blocks={procedureBlocks}
                        linkify
                        variant="waiting"
                      />
                    </div>
                  )}
                </div>
              ) : (
                heroPreview && (
                  <p className="block line-clamp-2 break-words text-sm leading-snug text-[var(--text)]">
                    {heroPreview}
                  </p>
                )
              )}
              {/* 締切は案件メタとして、ヒーローでは詳細側の
                  メタ行へ移した（段7-A-1、仕様 §10.3）。 */}
              {item.deadline && !hero && (
                <span
                  className="mt-1 block text-xs font-bold"
                  style={{
                    color:
                      urgency === "overdue"
                        ? "var(--prio-high)"
                        : urgency === "soon"
                          ? "var(--prio-mid)"
                          : "var(--dim)",
                  }}
                >
                  締切 {deadlineLabel(item.deadline, now)}
                </span>
              )}
              <CollapsedItemLinks item={item} now={now} />
            </div>
          )}
          {compact ? (
            <>
              <CollapsibleRegion open={expanded}>
                {detailBody}
              </CollapsibleRegion>
              {/* 対応待ち練り直し（subtask 2007）：済み／やり直しは
                  一覧カードにも置く（W1 の「一覧に回答ボタンは置か
                  ない」は本人の決定で置き換え）。畳んだカードでは
                  カード最下段のボタン行として、展開した詳細では
                  詳細の末尾のボタン行として、同じ場所（詳細領域の
                  直下）に出る。押下後の挙動は従来の回答フロー
                  （カード内パネル／回答シート）のまま。 */}
              {waitingResponse && (
                /* 【item 69 subtask 2045 fix2、くろにゃん指摘4(c)】
                   一覧側のラッパーにはアンカー id を付けない。
                   確認依頼セクションのアンカー
                   （itemDetailWaitingAnchorId）は ItemDetailJump
                   の行き先で、詳細側（QueueDetail）だけが持つ。
                   一覧側にも同じ id があると、ホームで一覧と詳細
                   を同時に開いたときに getElementById が一覧側を
                   拾ってジャンプ先がずれる。 */
                <div>
                  {/* 【subtask 2028、くろにゃん処方①・再レビュー修正】
                      手順末尾の「OKなら済」の一文は、手順リストから
                      抜いてボタンの直上に小さく置く。ボタン自体（寸法・
                      比率）は変えない。W4（sub 1882）の回答バーには
                      触らない。WaitingResponseActions の prop で渡し、
                      仕切り線の内側・ボタン群の直上に置く（外に置くと
                      線が間に挟まってボタンから離れる）。 */}
                  <WaitingResponseActions
                    item={item}
                    {...waitingResponse}
                    okLine={procedureOkLine}
                    expanded={expanded}
                    onExpand={() => setExpanded(true)}
                    onCollapse={() => setExpanded(false)}
                  />
                </div>
              )}
              {/* 送れなかった応答の控え（item 139 subtask 1869）：応答
                  ボタンの無いカード（一覧タブ等）でも、stale 等の預か
                  りはカード上に直接出す。送り直しは確認タブのカード側
                  に任せるため、ここでは送り直しボタンは出さない。 */}
              {!waitingResponse && (
                <WaitingUndeliveredOpNotice item={item} respondRequestId={null} />
              )}
            </>
          ) : (
            detailBody
          )}
        </div>
      </div>
      {/* 操作シート（段6-3、仕様 §9.7）：ヘッダーの ⋯ から開く。
          項目はキュー行の操作シートと同じシート行の形に統一す
          る。前へ／後ろへは押してもシートを閉じず、ヘッダーの
          現在順位表示が押すたびに更新される。編集はシートを閉じ
          てから編集画面へ渡す。段7-A-1（仕様 §10.3）で確認依頼
          カード（ヒーロー）にも同じシートを出すようにした（入
          口はヒーローの案件名行の ⋯）。応答済みの保持カード
          （compact かつ非ヒーロー）では出さない。 */}
      {(!compact || hero) && (
        <ActionSheet
          open={opsOpen}
          onClose={() => setOpsOpen(false)}
          ariaLabel={`「${item.title}」の操作`}
          header={
            <>
              {item.rank != null && (
                <InboxRankNumber rank={item.rank} status={effStatus} size="compact" tone="ink" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-bold leading-snug text-[var(--text)]">
                  {item.title}
                </span>
                {item.rank != null && (
                  <span className="block text-xs text-[var(--dim)]">
                    いま{item.rank}位
                  </span>
                )}
              </span>
            </>
          }
        >
          <SheetRow
            icon={<ChevronUpIcon size={20} />}
            label="前へ"
            note="順位を1つ前に動かします（シートは閉じません）"
            disabled={moveRank.isPending}
            onClick={() => moveRank.mutate("up")}
            ariaLabel={`${item.title}をキューの前へ移動`}
          />
          <SheetRow
            icon={<ChevronDownIcon size={20} />}
            label="後ろへ"
            note="順位を1つ後ろに動かします（シートは閉じません）"
            disabled={moveRank.isPending}
            onClick={() => moveRank.mutate("down")}
            ariaLabel={`${item.title}をキューの後ろへ移動`}
          />
          <SheetRow
            icon={<PencilIcon size={20} />}
            label="編集"
            note="案件の内容を編集します"
            onClick={() => {
              setOpsOpen(false);
              onEdit(item);
            }}
            ariaLabel={`${item.title}を編集`}
          />
        </ActionSheet>
      )}
    </li>
  );
}

/* 対応待ちタブ専用のリスト（第2段階の行増減モーション）。
   親から渡る items はサーバー状態そのものだが、表示は displayItems
   で一段挟む：
   - 消えた行は即座に消さず「leaving」にして 0.24 秒フェードアウト
     させてから取り除く。取り除かれた瞬間、残りの行は useFlipList
     の FLIP で旧位置から滑らかに詰まる。
   - 増えた行は waiting-row-enter で下から薄く入る。初回マウントの
     行は対象外（開いた時点の並びは「変化」ではない）。
   - 応答で消えた行のうち、最新状態のライフサイクルが処理中／
     完了へ進んでいるものは、応答済みカードとして約6秒間その場に
     残してからフェードアウトさせる（段3fix1、高3）。
   - 並びは items の順（rank 順）を正とし、leaving の行だけ旧位置に
     残す。データ自体（済み・やり直しの記録）は従来どおりサーバー
     側で確定済みで、ここは見た目の引き継ぎだけを担う。
   reduced-motion では引き継ぎをせず即座に items と一致させる。 */
// 応答済みカードの保持対象の決定（段3fix1、高3）：掲載対象から外れた
// 直後の行のうち、最新状態でライフサイクルが応答待ちより先へ進んで
// いるものを、最新状態の姿で約6秒間その場に残す。最新状態は非表示
// フィルタ適用前の全件（allItems）から引くこと（段3fix2、高3）：
// 応答と同じ更新で案件が非表示条件を満たすと、表示件数分の索引には
// 残らないため、そちらだけを参照元にすると保持に必要な最新状態を
// 取れない。テスト用に純関数として切り出す。
export function waitingResolvedKeepCandidates(
  prev: SummaryItem[],
  displayById: Map<number, SummaryItem>,
  freshById: Map<number, SummaryItem>,
  editingIds: ReadonlySet<number>,
): Map<number, SummaryItem> {
  const resolvedCandidates = new Map<number, SummaryItem>();
  for (const p of prev) {
    if (displayById.has(p.id) || editingIds.has(p.id)) continue;
    const fresh = freshById.get(p.id);
    const stage = fresh?.waiting_lifecycle?.stage;
    if (fresh && stage && stage !== "awaiting_response") {
      resolvedCandidates.set(p.id, fresh);
    }
  }
  return resolvedCandidates;
}

// 応答済みカードの保持対象の決定（段3fix4、高3・検出力）：索引の構築
// まで含めて純関数化する。WaitingList が最新状態の索引を全件
// （allItems）ではなく表示分（items）だけから作り直すと、非表示に
// なった案件の最新状態が取れず保持できなくなるが、索引を外から渡す
// 従来のテストでは検出できなかった。この関数は表示分と全件の両方を
// 受け取り、索引の構築から検証する。テスト用に公開する。
export function waitingResolvedKeepCandidatesFromLists(
  prev: SummaryItem[],
  items: readonly SummaryItem[],
  allItems: readonly SummaryItem[] | undefined,
  editingIds: ReadonlySet<number>,
): Map<number, SummaryItem> {
  const displayById = new Map(items.map((item) => [item.id, item]));
  const freshById = new Map(
    (allItems ?? items).map((item) => [item.id, item]),
  );
  return waitingResolvedKeepCandidates(
    prev,
    displayById,
    freshById,
    editingIds,
  );
}

// テスト用に公開（waitingEditing2045fix4.test.tsx で一覧の表示版
// ピン留めを通しで確認する）。
export function WaitingList({
  items,
  allItems,
  now,
  onEdit,
  activityMap,
  isUnread,
  onDisplayed,
  onDisplayCountChange,
  suppressEmptyMessage,
}: {
  items: SummaryItem[];
  // 表示件数と最新状態の参照元を分ける（ステージ7指摘2・中、subtask
  // 1650）：items は表示する件数分（概要は先頭3件だけ、タブ集約
  // T1・subtask 1975）だが、最新
  // 状態の照合には全案件を使う。応答で掲載対象から外れた案件も、
  // 全案件側に残る waiting_lifecycle で処理中／完了を追える
  // （段3fix1、高3）。
  allItems?: readonly SummaryItem[];
  now: Date;
  onEdit: (item: ItemScalars) => void;
  activityMap: Map<string, string>;
  isUnread: (item: SummaryItem) => boolean;
  onDisplayed?: (items: readonly SummaryItem[]) => void;
  // 表示中の行数（応答直後の処理状態カードを含む）の通知。
  // ホーム側が「確認依頼はありません」を出すかどうかの判定に使う。
  onDisplayCountChange?: (count: number) => void;
  // 空状態の文面を呼び出し側が担う場合は true（ホーム）。
  suppressEmptyMessage?: boolean;
}) {
  // 【item 69 subtask 2045】編集中ピンはモジュール共用のストア
  // （waitingEditingStore）で持つ。詳細内の応答カード（QueueDetail）
  // から開いたパネルも、同じ集合で一覧側の表示を固定する。
  const editingIds = useWaitingEditingIds();
  const onEditingChange = setWaitingEditing;
  // 【item 69 subtask 2045】複数件あるときは1件目だけ既定で展開
  // する（確認依頼カードの1枚への統合）。ユーザーが開閉を触った
  // 後はその選択を保つ（触る前は先頭のカードが展開対象）。
  // 変数名は WaitingList 側のものと分かる形にする（キューの展開
  // 行は App が queueExpandedId で持ち NowNext へ渡す、段7-C-2）。
  const [waitingExpandedId, setWaitingExpandedId] = useState<
    number | null
  >(null);
  const [expandedTouched, setExpandedTouched] = useState(false);
  // 最新状態の索引は全掲載依頼から作る（概要の先頭1件だけでは、編
  // 集中に新着が先頭に来ただけで最新状態が null になり「終了してい
  // ます」と誤表示される）。表示の有無（復活・離脱の判定）は表示
  // 件数分の items から作る別索引で見る。
  const freshById = useMemo(
    () => new Map((allItems ?? items).map((item) => [item.id, item])),
    [allItems, items],
  );
  const displayById = useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items],
  );
  const reduced = usePrefersReducedMotion();
  const [displayItems, setDisplayItems] = useState<SummaryItem[]>(items);
  const [leavingIds, setLeavingIds] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [enterIds, setEnterIds] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  // 応答済みカードの保持（段3fix1、高3）：掲載対象から外れた直後の
  // 行を、最新状態（処理中／完了）の姿で約6秒間その場に残す。
  const [resolvedIds, setResolvedIds] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const resolvedRef = useRef<ReadonlySet<number>>(new Set());
  const timersRef = useRef<Map<number, number>>(new Map());
  const mountedRef = useRef(false);
  // displayItems のミラー（同期処理は updater の外で計算する）。
  const displayRef = useRef<SummaryItem[]>(items);
  const leavingRef = useRef<ReadonlySet<number>>(leavingIds);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  useLayoutEffect(() => {
    const firstSync = !mountedRef.current;
    mountedRef.current = true;
    const prev = displayRef.current;
    // 再掲載された応答済みカードは通常表示へ戻す（保持タイマーも解除）。
    const relistedResolved = [...resolvedRef.current].filter((id) =>
      displayById.has(id),
    );
    if (relistedResolved.length > 0) {
      const after = new Set(resolvedRef.current);
      for (const id of relistedResolved) {
        after.delete(id);
        for (const key of [10_000_000 + id, 20_000_000 + id]) {
          const t = timersRef.current.get(key);
          if (t != null) {
            window.clearTimeout(t);
            timersRef.current.delete(key);
          }
        }
      }
      resolvedRef.current = after;
      setResolvedIds(after);
    }
    // 応答で掲載対象から外れた行のうち、最新状態でライフサイクルが
    // 応答待ちより先へ進んでいるものは「応答済み」として保持する。
    // 索引の構築まで含めた純関数で判定する（段3fix4、高3・検出力）。
    const resolvedCandidates = waitingResolvedKeepCandidatesFromLists(
      prev,
      items,
      allItems,
      editingIds,
    );
    const newlyResolved = [...resolvedCandidates.keys()].filter(
      (id) => !resolvedRef.current.has(id),
    );
    if (newlyResolved.length > 0) {
      const after = new Set(resolvedRef.current);
      for (const id of newlyResolved) after.add(id);
      resolvedRef.current = after;
      setResolvedIds(after);
      for (const id of newlyResolved) {
        const fadeKey = 10_000_000 + id;
        const removeKey = 20_000_000 + id;
        for (const key of [fadeKey, removeKey]) {
          const old = timersRef.current.get(key);
          if (old != null) window.clearTimeout(old);
        }
        const fadeTimer = window.setTimeout(() => {
          timersRef.current.delete(fadeKey);
          if (reduced) return;
          const nextLeaving = new Set(leavingRef.current);
          nextLeaving.add(id);
          leavingRef.current = nextLeaving;
          setLeavingIds(nextLeaving);
        }, 6000);
        timersRef.current.set(fadeKey, fadeTimer);
        const removeTimer = window.setTimeout(() => {
          timersRef.current.delete(removeKey);
          const afterResolved = new Set(resolvedRef.current);
          afterResolved.delete(id);
          resolvedRef.current = afterResolved;
          setResolvedIds(afterResolved);
          const afterLeaving = new Set(leavingRef.current);
          afterLeaving.delete(id);
          leavingRef.current = afterLeaving;
          setLeavingIds(afterLeaving);
          if (itemsRef.current.some((i) => i.id === id)) return;
          displayRef.current = displayRef.current.filter(
            (i) => i.id !== id,
          );
          setDisplayItems(displayRef.current);
        }, reduced ? 6000 : 6240);
        timersRef.current.set(removeKey, removeTimer);
      }
    }
    // フェードアウト中の行が復活したら、leaving を取り消す。
    const revived = [...leavingRef.current].filter((id) =>
      displayById.has(id) || editingIds.has(id) || reduced,
    );
    if (revived.length > 0) {
      const after = new Set(leavingRef.current);
      for (const id of revived) {
        after.delete(id);
        const t = timersRef.current.get(id);
        if (t != null) {
          window.clearTimeout(t);
          timersRef.current.delete(id);
        }
      }
      leavingRef.current = after;
      setLeavingIds(after);
    }
    // Editing pins the displayed version. Live request status is passed to
    // the sheet separately so a replaced or closed request cannot be submitted.
    const prevById = new Map(prev.map((p) => [p.id, p]));
    let merged = items.map((item) => editingIds.has(item.id)
      ? prevById.get(item.id) ?? item
      : item);
    const newlyLeaving: number[] = [];
    prev.forEach((p, idx) => {
      if (displayById.has(p.id)) return;
      if (editingIds.has(p.id)) {
        // 編集中の行は、サーバー側から消えていても取り除きを保留
        // する（subtask 643）。reduced-motion でも同じく残す。
        merged.splice(Math.min(idx, merged.length), 0, p);
        return;
      }
      const resolvedFresh = resolvedCandidates.get(p.id);
      if (resolvedFresh) {
        // 応答済みカードは最新状態の姿で旧位置に保持する。応答
        // ボタンは渡さない（ItemCard 側の判定で通常表示になる）。
        merged.splice(Math.min(idx, merged.length), 0, resolvedFresh);
        return;
      }
      if (reduced) return;
      // 消えた行は旧位置に差し戻してフェードアウトさせる。
      merged.splice(Math.min(idx, merged.length), 0, p);
      if (!leavingRef.current.has(p.id)) newlyLeaving.push(p.id);
    });
    // 編集中のカードは閉じるまで先頭に固定する（ステージ7指摘2・
    // 中）：新しい依頼が先頭に来ても、編集中の行は表示の先頭に残す。
    // 本当に取り下げられた場合（最新状態が無い）は、既存の送信停止
    // （latestItem=null →「終了しています」表示とボタン無効）を維持
    // するため、固定するのは表示順だけで照合の参照元は変えない。
    if (editingIds.size > 0) {
      const editingRows = merged.filter((m) => editingIds.has(m.id));
      if (editingRows.length > 0 && merged[0] != null && !editingIds.has(merged[0].id)) {
        merged = [
          ...editingRows,
          ...merged.filter((m) => !editingIds.has(m.id)),
        ];
      }
    }
    displayRef.current = merged;
    setDisplayItems(merged);
    if (firstSync || reduced) return;
    const prevIds = new Set(prev.map((p) => p.id));
    const entering = items
      .filter((i) => !prevIds.has(i.id))
      .map((i) => i.id);
    if (entering.length > 0) {
      setEnterIds((s) => new Set([...s, ...entering]));
      for (const id of entering) {
        const key = -id;
        const old = timersRef.current.get(key);
        if (old != null) window.clearTimeout(old);
        const t = window.setTimeout(() => {
          timersRef.current.delete(key);
          setEnterIds((s) => {
            const next = new Set(s);
            next.delete(id);
            return next;
          });
        }, 350);
        timersRef.current.set(key, t);
      }
    }
    if (newlyLeaving.length > 0) {
      const nextLeaving = new Set([...leavingRef.current, ...newlyLeaving]);
      leavingRef.current = nextLeaving;
      setLeavingIds(nextLeaving);
      for (const id of newlyLeaving) {
        const old = timersRef.current.get(id);
        if (old != null) window.clearTimeout(old);
        const t = window.setTimeout(() => {
          timersRef.current.delete(id);
          const after = new Set(leavingRef.current);
          after.delete(id);
          leavingRef.current = after;
          setLeavingIds(after);
          // フェードアウト中に同じ行が復活していたら消さない。
          if (itemsRef.current.some((i) => i.id === id)) return;
          displayRef.current = displayRef.current.filter(
            (i) => i.id !== id,
          );
          setDisplayItems(displayRef.current);
        }, 240);
        timersRef.current.set(id, t);
      }
    }
  }, [items, allItems, reduced, editingIds]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const t of timers.values()) window.clearTimeout(t);
      timers.clear();
    };
  }, []);

  useLayoutEffect(() => {
    onDisplayed?.(displayItems);
  }, [displayItems, onDisplayed]);

  useEffect(() => {
    onDisplayCountChange?.(displayItems.length);
  }, [displayItems.length, onDisplayCountChange]);

  const idsKey = displayItems.map((i) => i.id).join(",");
  const listRef = useFlipList(idsKey);
  // ユーザーが開閉を触る前は先頭のカードを展開対象にする。
  // 【item 69 subtask 2045、あいすたんレビュー指摘7】展開対象は
  // 「先頭の未解決カード」にする。解決済み保持カードが先頭に残っ
  // ている間はそれを指したままにせず、次の未解決を開く。手動で開
  // いたカードが解決して displayItems から消えた時も、存在しない
  // ID を指し続けず次の未解決へ移る。ユーザーが明示的に閉じた
  // （waitingExpandedId == null）時は閉じたままにする。
  const isKeptResolved = (id: number) =>
    resolvedIds.has(id) && !displayById.has(id);
  const firstUnresolvedId =
    displayItems.find((i) => !isKeptResolved(i.id))?.id ?? null;
  const effectiveExpandedId = !expandedTouched
    ? firstUnresolvedId
    : waitingExpandedId == null
      ? null
      : displayItems.some((i) => i.id === waitingExpandedId) &&
          !isKeptResolved(waitingExpandedId)
        ? waitingExpandedId
        : firstUnresolvedId;

  if (displayItems.length === 0) {
    if (suppressEmptyMessage) return null;
    return (
      <p className="py-6 text-center text-sm text-[var(--dim)]">
        対応待ちはありません。
      </p>
    );
  }
  // 対応待ちカードの並び（抜本改修 stage 2、subtask 451）：lg 以上では
  // 2カラムのグリッドに流す。1カラムのまま幅だけ広げると行が横に長く
  // なりすぎるため、ワイド骨格（max-w-6xl）の幅を2列で活かす。
  // スマホ幅では従来どおり縦1列。items-start で、展開して伸びた
  // カードの隣が空きで引き伸ばされないようにする。行増減の FLIP
  // （useFlipList）は縦横両方向を見るため、カードが消えて残りが左列へ
  // 横に詰まる分にもアニメーションがかかる（レビュー第1回指摘4の修正）。
  return (
    <ul
      ref={listRef}
      className="space-y-2 lg:grid lg:grid-cols-2 lg:items-start lg:gap-2 lg:space-y-0"
    >
      {displayItems.map((item) => (
        <ItemCard
          key={item.id}
          item={item}
          now={now}
          onEdit={onEdit}
          activityMap={activityMap}
          compact
          waitingUnread={isUnread(item)}
          rowLeaving={leavingIds.has(item.id)}
          rowEnter={enterIds.has(item.id)}
          expandedOverride={effectiveExpandedId === item.id}
          onExpandedChange={(next) => {
            setExpandedTouched(true);
            setWaitingExpandedId(next ? item.id : null);
          }}
          waitingResponse={
            resolvedIds.has(item.id) && !displayById.has(item.id)
              ? undefined
              : {
                  latestItem: freshById.get(item.id) ?? null,
                  onEditingChange,
                }
          }
          /* W1（subtask 1884）：waitingResolved prop は廃止した。
             段階表示の置き場所がヒーロー／保持カードで同じ（タイトル
             直下）になったため、区別が要らなくなった。 */
        />
      ))}
    </ul>
  );
}

/* ---- 確認用コピー（クリップボード経由でチャットに貼る） ---- */

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

// サマリ版の確認用コピー（未完了タイトルは open_titles で代替し、
// 詳細を読み込まなくても従来と同じ文面になる）。
function itemCheckTextSummary(item: SummaryItem, now: Date): string {
  const lines: string[] = [];
  lines.push("【確認お願い】進捗ボードの案件を確認してほしい");
  lines.push(`■ ${item.title}（${item.category} / ${statusLabelText(effectiveStatus(item, now))}）`);
  lines.push(`キュー：${item.rank != null ? `${item.rank}番目` : "未設定"}`);
  if (item.status_note) lines.push(`状態メモ：${item.status_note}`);
  if (item.next_step) lines.push(`次にやること：${item.next_step}`);
  if (item.people) lines.push(`担当：${canonicalPeopleLabel(item.people)}`);
  if (item.deadline) lines.push(`締切：${deadlineLabel(item.deadline, now)}`);
  if (item.open_titles.length > 0) {
    lines.push("未完了のサブタスク：");
    for (const t of item.open_titles) lines.push(`- ${t}`);
  }
  return lines.join("\n");
}

// サマリ版のアクション確認用コピー（所属サブタスクは
// action_subtasks で代替する）。
function actionCheckTextSummary(
  group: ActionGroup,
  items: SummaryItem[],
): string {
  const lines: string[] = [];
  lines.push("【確認お願い】進捗ボードのアクションを確認してほしい");
  lines.push(`■ アクション：${group.name}`);
  lines.push(`優先度：${group.priority ?? "未設定"}`);
  const members: Array<{ item: SummaryItem; s: SubtaskT }> = [];
  for (const item of items)
    for (const s of item.action_subtasks)
      if (s.action_id === group.id) members.push({ item, s });
  // コピー文面内の並びも画面表示と統一（未完了は手動順、完了は新しい順）。
  members.sort((a, b) => compareSubtaskOrder(a.s, b.s));
  if (members.length > 0) {
    lines.push("所属サブタスク：");
    for (const m of members)
      lines.push(
        `- ${m.s.title}（${m.item.title} / ${m.s.done ? "完了" : "未完了"}）`,
      );
  }
  return lines.join("\n");
}

function subtaskStatusText(s: Subtask, now: Date): string {
  if (s.done) return "完了";
  const eff = subtaskEffectiveStatus(s, now);
  if (eff === "進行中") return "進行中";
  if (eff === "完了") return "完了";
  return "未完了";
}

function subtaskCheckText(item: Item, s: Subtask, now: Date, groups: ActionGroup[] = []): string {
  const lines: string[] = [];
  lines.push("【確認お願い】進捗ボードのサブタスクを確認してほしい");
  lines.push(
    `■ ${item.title}（${item.category} / ${statusLabelText(effectiveStatus(item, now))}）`,
  );
  lines.push(`キュー：${item.rank != null ? `${item.rank}番目` : "未設定"}`);
  lines.push(`サブタスク：${s.title}`);
  lines.push(`サブタスク優先度：${s.priority ?? "未設定"}`);
  const grp = s.action_id != null ? groups.find((g) => g.id === s.action_id) : undefined;
  if (grp) lines.push(`アクション：${grp.name}（優先度：${grp.priority ?? "未設定"}）`);
  const effP = subtaskEffectivePriority(item, s, groups);
  lines.push(`実効優先度：${effP ?? "未設定"}（アクション＞サブ＞メインの順で一番細かい設定）`);
  lines.push(`状態：${subtaskStatusText(s, now)}`);
  if (s.people) {
    lines.push(`担当：${canonicalPeopleLabel(s.people)}`);
  } else if (item.people) {
    lines.push(`担当：${canonicalPeopleLabel(item.people)}（親案件の担当）`);
  }
  // 期間：実績があれば実績、推定だけなら推定と明示する。両方ある場合は
  // 両方出す。サブタスク自身に日時が無い場合は、タイムラインで表示
  // される親案件の期間を「親案件の期間」として添える。
  const hasReal = s.start_at != null || s.end_at != null;
  const hasEst = s.est_start_at != null || s.est_end_at != null;
  if (hasReal) {
    lines.push(`期間：${subtaskRangeLabel(s)}`);
    if (hasEst) {
      lines.push(
        `期間（推定）：${subtaskRangeLabel({ start_at: s.est_start_at, end_at: s.est_end_at })}（推定）`,
      );
    }
  } else if (hasEst) {
    lines.push(
      `期間：${subtaskRangeLabel({ start_at: s.est_start_at, end_at: s.est_end_at })}（推定）`,
    );
  } else {
    const parentRange = itemRange(item, now);
    lines.push(
      `期間：${rangeLabel(parentRange)}${parentRange.estimated ? "（推定・親案件の期間）" : "（親案件の期間）"}`,
    );
  }
  if (item.status_note) lines.push(`親案件の状態メモ：${item.status_note}`);
  if (item.next_step) lines.push(`親案件の次にやること：${item.next_step}`);
  if (item.deadline)
    lines.push(`親案件の締切：${deadlineLabel(item.deadline, now)}`);
  return lines.join("\n");
}

function waitingCheckTextSummary(
  list: SummaryItem[],
  now: Date,
): string {
  const head = `【確認お願い】進捗ボードの「対応待ち」${list.length}件を確認してほしい`;
  const bodies = list.map((i) =>
    itemCheckTextSummary(i, now).split("\n").slice(1).join("\n"),
  );
  return [head, ...bodies].join("\n\n");
}

/* ---- 成果物ファイル一覧 ----
   案件に登録されたダウンロードリンクの一覧。本体は外部ストレージ
   （Muse の共有リンク等）にあり、リンクには有効期限がある（多くは
   48時間）。期限切れはグレーアウトしてダウンロード不可にし、期限と
   残り時間は常時表示する。削除はリンクの登録だけを消す（本体には
   触れない）。
   行の形は段7-B-2（仕様 §10.14 の 7B-3）でモック形（沈んだ面＋
   ファイル種アイコン＋名前＋サイズ、theme.css の .vis-file-row）
   に寄せた。確認依頼カード（ヒーロー）・詳細・報告の各置き場所で
   同じ行を使う。 */
function formatFileSize(bytes: number | null): string | null {
  if (bytes == null) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function ItemFiles({
  item,
  now,
  compact,
}: {
  item: { files: Item["files"] };
  now: Date;
  // 【subtask 2028、くろにゃん処方④・再レビュー修正】対応待ち
  // 詳細（compact）のときだけ、まとまりの間を20pxにし、古い
  // ファイルのトグルの点線をやめる。他の呼び出し（キュー詳細
  // など）は従来のまま。
  compact?: boolean;
}) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: async (fileId: number) =>
      await api.removeItemFile({ file_id: fileId }),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: ["items"] }),
    // 【item 69 subtask 2213、D1レビュー指摘1】削除の失敗は黙って
    // 再送せず、すぐ onError へ回してメニュー内に理由を出す
    // （既定の再試行だと失敗表示まで数秒かかる）。
    retry: false,
  });
  const [showOlder, setShowOlder] = useState(false);
  // 【item 69 subtask 1905、D1】ファイルごとの「…」メニュー。
  // 「削除」はカード内の「…」へ移し、常時露出しない。開くのは
  // 一度に1ファイルだけ。削除は押してすぐ消さず確認を挟む
  // （サブタスク行と同じ作法）。
  const [menuFileId, setMenuFileId] = useState<number | null>(null);
  const [confirmDeleteFileId, setConfirmDeleteFileId] = useState<
    number | null
  >(null);
  // 【item 69 subtask 2213、D1レビュー指摘1】削除の失敗文面。
  // 成否が分かるまでメニューは閉じないため、失敗時はこの文面を
  // メニュー内に残して再試行できるようにする。
  const [removeError, setRemoveError] = useState<string | null>(null);
  // 【item 69 subtask 2213、D1レビュー指摘1】メニューを閉じる時は
  // 削除確認と失敗文面も一緒にリセットする（確認表示のまま閉じて
  // 開き直すと、いきなり削除確認から始まる事故を防ぐ）。外側タップ
  // はサブタスク行の「…」と同じ fixed オーバーレイの作法で受ける。
  const closeFileMenu = () => {
    setMenuFileId(null);
    setConfirmDeleteFileId(null);
    setRemoveError(null);
  };
  // 【item 69 subtask 2213、D1レビュー指摘1】Esc でもメニューを閉じる。
  useEffect(() => {
    if (menuFileId == null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeFileMenu();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuFileId]);
  if (item.files.length === 0) return null;
  const sortedFiles = filesNewestFirst(item.files);
  const olderCount = sortedFiles.length - 1;
  const renderFileRow = (f: (typeof sortedFiles)[number]) => {
          const expDate = f.expires_at ? parseDeadline(f.expires_at) : null;
          const expired = expDate != null && expDate.getTime() <= now.getTime();
          const remainH =
            expDate != null
              ? (expDate.getTime() - now.getTime()) / 3_600_000
              : null;
          const expiringSoon = !expired && remainH != null && remainH <= 6;
          const size = formatFileSize(f.size_bytes);
          return (
            <li
              key={f.id}
              className="vis-file-row"
              style={expired ? { opacity: 0.55 } : undefined}
            >
              <FileTypeIcon name={f.name} />
              <div className="min-w-0 flex-1">
              <div className="flex items-start gap-2">
                <span
                  className="min-w-0 flex-1 break-all text-[13px] font-bold leading-snug"
                  style={{ color: expired ? "var(--dim)" : "var(--text)" }}
                >
                  {f.name}
                </span>
                {expired ? (
                  <span
                    className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-bold"
                    style={{
                      color: "var(--dim)",
                      border: "1px solid var(--border)",
                    }}
                  >
                    期限切れ
                  </span>
                ) : (
                  <a
                    href={f.url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`${f.name}をダウンロード`}
                    className="shrink-0 rounded-full px-3 py-1.5 text-xs font-bold vis-btn-primary"
                  >
                    ダウンロード
                  </a>
                )}
                {/* 【item 69 subtask 1905、D1】「削除」はカード内の
                    「…」へ。メニューを開いて「削除」を押すと確認
                    を挟み、確定で登録を消す（押してすぐ消さない）。 */}
                <span className="relative shrink-0">
                  <button
                    type="button"
                    disabled={remove.isPending}
                    aria-expanded={menuFileId === f.id}
                    aria-label={`${f.name}の操作を開く`}
                    onClick={() => {
                      // 【item 69 subtask 2213、D1レビュー指摘1】
                      // 閉じる時も別ファイルへ移る時も、削除確認と
                      // 失敗文面をリセットする（残ったままだと次回
                      // いきなり削除確認画面から始まる）。
                      if (menuFileId === f.id) {
                        closeFileMenu();
                      } else {
                        setMenuFileId(f.id);
                        setConfirmDeleteFileId(null);
                        setRemoveError(null);
                      }
                    }}
                    className="rounded-md px-1.5 py-1 text-xs font-bold text-[var(--dim)] disabled:opacity-50"
                  >
                    …
                  </button>
                  {menuFileId === f.id && (
                    <>
                      <button
                        type="button"
                        aria-label="メニューを閉じる"
                        onClick={closeFileMenu}
                        className="fixed inset-0 z-10 cursor-default"
                      />
                      <span className="absolute right-0 top-full z-10 mt-1 flex min-w-36 flex-col rounded-md border border-[var(--border)] bg-[var(--surface)] p-1 shadow-[var(--sheet-shadow)]">
                        {removeError != null && (
                          <span
                            role="alert"
                            className="px-2 py-1.5 text-xs font-bold"
                            style={{ color: "var(--prio-high)" }}
                          >
                            {removeError}
                          </span>
                        )}
                        {confirmDeleteFileId === f.id ? (
                          <>
                            <span className="px-2 py-1.5 text-xs font-bold text-[var(--text)]">
                              このファイルを削除しますか？
                            </span>
                            <button
                              type="button"
                              disabled={remove.isPending}
                              onClick={() => {
                                // 【item 69 subtask 2213、D1レビュー
                                // 指摘1】成否を待ってから閉じる。成功
                                // したらメニューを閉じ、失敗したら
                                // メニューを開いたまま理由を出す。
                                remove.mutate(f.id, {
                                  onSuccess: () => {
                                    closeFileMenu();
                                  },
                                  onError: () => {
                                    setRemoveError(
                                      "削除できませんでした。もう一度お試しください。",
                                    );
                                  },
                                });
                              }}
                              aria-label={`${f.name}の登録の削除を確定する`}
                              className="rounded px-2 py-1.5 text-left text-xs font-bold disabled:opacity-50"
                              style={{ color: "var(--prio-high)" }}
                            >
                              {remove.isPending ? "削除中…" : "削除する"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteFileId(null)}
                              aria-label={`${f.name}の削除をやめる`}
                              className="rounded px-2 py-1.5 text-left text-xs font-bold text-[var(--dim)]"
                            >
                              やめる
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={remove.isPending}
                            onClick={() => setConfirmDeleteFileId(f.id)}
                            aria-label={`${f.name}の登録を削除`}
                            className="rounded px-2 py-1.5 text-left text-xs font-bold text-[var(--dim)] disabled:opacity-50"
                          >
                            削除
                          </button>
                        )}
                      </span>
                    </>
                  )}
                </span>
              </div>
              <p className="mt-1 flex flex-wrap gap-x-2 text-[11px] text-[var(--dim)]">
                {size && <span>{size}</span>}
                <span>登録 {relativeAgo(f.created_at, now)}</span>
                {f.expires_at && (
                  <span
                    className={expiringSoon || expired ? "font-bold" : undefined}
                    style={
                      expired
                        ? { color: "var(--dim)" }
                        : expiringSoon
                          ? { color: "var(--prio-mid)" }
                          : undefined
                    }
                  >
                    {expired
                      ? `期限 ${expDate ? `${expDate.getMonth() + 1}/${expDate.getDate()} ${String(expDate.getHours()).padStart(2, "0")}:${String(expDate.getMinutes()).padStart(2, "0")}` : f.expires_at} に切れました`
                      : `期限 ${deadlineLabel(f.expires_at, now)}`}
                  </span>
                )}
              </p>
              </div>
            </li>
          );
  };
  const olderToggle =
    olderCount > 0 ? (
      <button
        type="button"
        aria-expanded={showOlder}
        aria-label={`古い成果物ファイル${olderCount}件を${showOlder ? "隠す" : "表示する"}`}
        onClick={() => setShowOlder((v) => !v)}
        className={`mt-2 w-full rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium text-[var(--dim)]${compact ? "" : " border-dashed"}`}
      >
        古い成果物ファイル {olderCount}件を{showOlder ? "隠す" : "表示"}
      </button>
    ) : null;
  return (
    <div className={compact ? "mt-5" : "mt-2.5"}>
      {/* item 69 subtask 1905（D1）：セクション見出しは16pxへ
          （統合決定の寸法感）。 */}
      <p className="text-base font-bold text-[var(--dim)]">
        成果物ファイル {item.files.length}件
      </p>
      <ul className="mt-1.5 space-y-1.5">
        {sortedFiles.slice(0, 1).map(renderFileRow)}
      </ul>
      {olderToggle}
      {showOlder && olderCount > 0 && (
        <>
          <ul className="mt-1.5 space-y-1.5">
            {sortedFiles.slice(1).map(renderFileRow)}
          </ul>
          {/* 下側のトグルは古いファイルが多いときだけ出す（完了サブ
              タスクの畳みトグルと同じ扱い。少ない時は上の1個だけ。
              2026-11-23 本人指示、subtask 1218）。 */}
          {showsBottomOlderFilesToggle(olderCount, showOlder) && olderToggle}
        </>
      )}
    </div>
  );
}

function CopyButton({
  text,
  label,
  ariaLabel,
  className,
}: {
  text: string | (() => string);
  label: string;
  ariaLabel?: string;
  /** 追加のクラス（subtask 2028：展開式の行では min-h-11 を付ける）。 */
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "ok" | "ng">("idle");
  return (
    <button
      type="button"
      aria-label={ariaLabel ?? label}
      onClick={async () => {
        const t = typeof text === "function" ? text() : text;
        const ok = await copyToClipboard(t);
        setState(ok ? "ok" : "ng");
        window.setTimeout(() => setState("idle"), 2000);
      }}
      className={`rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs font-bold text-[var(--text)]${className ? ` ${className}` : ""}`}
    >
      {state === "ok"
        ? "コピーしました"
        : state === "ng"
          ? "コピーできませんでした"
          : label}
    </button>
  );
}

/* ---- 対応待ちタブ（全件画面）の ⋯ と操作シート（段5、subtask 1799） ----
   まとめてコピー（棚卸し35）は、見出し横に常設した専用ボタンから、
   全件画面の ⋯（操作シート）の中へ移設した（§10.9 の確定形）。
   確認依頼の一括コピーは複数AIへ情報を渡す手段なので、手段その
   ものは無くさない。コピーは状態を変える操作ではないためシート
   は閉じず、結果は行のラベルで知らせる（CopyButton と同じ作法）。 */
function WaitingBulkActions({
  items,
  now,
}: {
  items: SummaryItem[];
  now: Date;
}) {
  const [open, setOpen] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "ok" | "ng">("idle");
  return (
    <>
      <IconButton
        label="対応待ちの操作を開く"
        expanded={open}
        onClick={() => setOpen(true)}
      >
        <MoreIcon size={20} />
      </IconButton>
      <ActionSheet
        open={open}
        onClose={() => setOpen(false)}
        ariaLabel="対応待ちの操作"
        header={
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-bold leading-snug text-[var(--text)]">
              対応待ち
            </span>
            <span className="block text-xs text-[var(--dim)]">
              全{items.length}件
            </span>
          </span>
        }
      >
        <SheetRow
          icon={<CopyIcon size={20} />}
          label={
            copyState === "ok"
              ? "コピーしました"
              : copyState === "ng"
                ? "コピーできませんでした"
                : "まとめてコピー"
          }
          note="対応待ち全件分の確認文をコピーします。チャットに貼るとそのまま確認できます"
          onClick={async () => {
            const ok = await copyToClipboard(
              waitingCheckTextSummary(items, now),
            );
            setCopyState(ok ? "ok" : "ng");
            window.setTimeout(() => setCopyState("idle"), 2000);
          }}
          ariaLabel="対応待ちをまとめてコピー"
        />
      </ActionSheet>
    </>
  );
}

/* ---- 日付ユーティリティ ---- */

const DAY_MS = 86_400_000;

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function timeLabel(iso: string): string {
  const d = parseDeadline(iso);
  if (!d) return iso;
  return `${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes(),
  ).padStart(2, "0")}`;
}

// サブタスクの期間ラベル。同じ日の時刻バーは「11/18 21:15–21:45」、
// 終日バーは「11/17」、複数日バーは「11/16–11/21」の形にする。
function subtaskRangeLabel(s: {
  start_at: string | null;
  end_at: string | null;
}): string {
  if (!s.start_at) return "";
  const start = parseDeadline(s.start_at);
  if (!start) return s.start_at;
  const end = s.end_at ? parseDeadline(s.end_at) : null;
  const md = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;
  const hm = (d: Date) =>
    `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (!end) {
    return start.getHours() === 0 && start.getMinutes() === 0
      ? md(start)
      : `${md(start)} ${hm(start)}`;
  }
  if (sameDay(start, end)) {
    const startMidnight = start.getHours() === 0 && start.getMinutes() === 0;
    const endEod = end.getHours() === 23 && end.getMinutes() >= 59;
    if (startMidnight && endEod) return md(start);
    return `${md(start)} ${hm(start)}–${hm(end)}`;
  }
  return `${md(start)}–${md(end)}`;
}

// 完了したサブタスクの完了日時ラベル。「完了 11/19 09:41」の形。
// 未完了、または終了日時が無いサブタスクには出さない（null）。
function doneAtLabel(s: {
  done: boolean;
  end_at: string | null;
}): string | null {
  if (!s.done || !s.end_at) return null;
  const d = parseDeadline(s.end_at);
  if (!d) return null;
  return `完了 ${d.getMonth() + 1}/${d.getDate()} ${timeLabel(s.end_at)}`;
}

/* ---- 実績＋推定の期間（タイムラインとカードで共通） ---- */

interface EffRange {
  start: Date;
  end: Date;
  // 開始・終了のどちらか（または両方）が推定ベースか
  estimated: boolean;
  // 実績の日時が一切なく、状態からの暫定推定でしかないか
  provisional: boolean;
}

// 状態だけから作る暫定推定（実績も保存済み推定も無い新規行用）。
function provisionalRange(status: Status | null, now: Date): EffRange {
  const today = startOfDay(now);
  const at = (base: Date, days: number, h: number) => {
    const d = new Date(base.getTime() + days * DAY_MS);
    d.setHours(h, 0, 0, 0);
    return d;
  };
  switch (status) {
    case "完了":
      return {
        start: at(today, -1, 9),
        end: at(today, 0, 18),
        estimated: true,
        provisional: true,
      };
    case "対応待ち":
    case "結果待ち":
      return {
        start: at(today, -3, 9),
        end: at(today, 4, 18),
        estimated: true,
        provisional: true,
      };
    default:
      return {
        start: at(today, 0, 9),
        end: at(today, 2, 18),
        estimated: true,
        provisional: true,
      };
  }
}

type Subtask = Item["subtasks"][number];

// サブタスク自身だけの実効期間（親は見ない）。開始は実績・推定のうち
// 最も早いもの、終了は最も遅いもの。片側しか日時が無い場合は、もう
// 片側を補って（開始のみ→+2時間、終了のみ→-2時間）期間として返す。
// 日時が一切無ければ null。
function subtaskOwnRange(s: Subtask): EffRange | null {
  const starts: number[] = [];
  const ends: number[] = [];
  for (const iso of [s.start_at, s.est_start_at]) {
    const d = iso ? parseDeadline(iso) : null;
    if (d) starts.push(d.getTime());
  }
  for (const iso of [s.end_at, s.est_end_at]) {
    const d = iso ? parseDeadline(iso) : null;
    if (d) ends.push(d.getTime());
  }
  if (starts.length === 0 && ends.length === 0) return null;
  const estimated = s.est_start_at != null || s.est_end_at != null;
  let start: Date;
  let end: Date;
  if (starts.length > 0) {
    start = new Date(Math.min(...starts));
    end =
      ends.length > 0
        ? new Date(Math.max(...ends))
        : new Date(start.getTime() + 2 * 3_600_000);
  } else {
    end = new Date(Math.max(...ends));
    start = new Date(end.getTime() - 2 * 3_600_000);
  }
  if (end.getTime() <= start.getTime())
    end = new Date(start.getTime() + 2 * 3_600_000);
  return { start, end, estimated, provisional: false };
}

// 案件の実効期間：開始は実績・推定・サブタスク日時のうち最も早いもの、
// 終了は最も遅いもの。つまりサブタスクがメインより前にも後ろにも
// 伸びたら、メインの期間もその分だけ前後とも伸びる（未来のサブタスク
// の推定終了までメインの終了も延ばす）。実績だけでは期間が作れない
// 場合は推定で補う。
function itemRange(item: Item, now: Date): EffRange {
  const starts: number[] = [];
  const ends: number[] = [];
  let estimated = false;
  const pushStart = (iso: string | null, isEst: boolean) => {
    if (!iso) return;
    const d = parseDeadline(iso);
    if (!d) return;
    starts.push(d.getTime());
    if (isEst) estimated = true;
  };
  const pushEnd = (iso: string | null, isEst: boolean) => {
    if (!iso) return;
    const d = parseDeadline(iso);
    if (!d) return;
    ends.push(d.getTime());
    if (isEst) estimated = true;
  };
  pushStart(item.start_at, false);
  pushStart(item.est_start_at, true);
  pushEnd(item.end_at, false);
  pushEnd(item.est_end_at, true);
  // サブタスクの日時は期間の幅には使うが、「推定」かどうかは案件自身の
  // 日時で決める（実績期間が確定している案件が、サブタスクの推定の
  // せいで推定扱いにならないように）。片側だけのサブタスクは補った
  // 期間（subtaskOwnRange）ごと取り込むので、開始だけ入った未来の
  // サブタスクでもメインがその先まで伸びる。
  for (const s of item.subtasks) {
    const own = subtaskOwnRange(s);
    if (!own) continue;
    starts.push(own.start.getTime());
    ends.push(own.end.getTime());
  }
  if (starts.length === 0) return provisionalRange(item.status, now);
  const start = new Date(Math.min(...starts));
  let end =
    ends.length > 0
      ? new Date(Math.max(...ends))
      : new Date(start.getTime() + 2 * DAY_MS);
  if (item.deadline) {
    const dl = parseDeadline(item.deadline);
    if (dl && dl.getTime() > end.getTime()) end = dl;
  }
  if (end.getTime() <= start.getTime())
    end = new Date(start.getTime() + DAY_MS);
  return { start, end, estimated, provisional: false };
}

/* ---- 実効ステータス ----
   状態の表示・絞り込み・グルーピングは、保存されている状態そのもの
   を使う。期間（実績・推定の開始〜終了）が現在にかかっていても、
   保存した状態を別の状態に化けさせたりはしない。期間はタイム
   ラインの表示範囲だけに使う。ステータスなしは null のまま返す。 */

function effectiveStatus(
  item: Pick<Item, "status">,
  _now: Date,
): Status | null {
  return item.status;
}

// サブタスク版：チェック済み／実績の終了を過ぎたら完了、実績の開始を
// 過ぎたら進行中。推定だけでは何も付けない。
function subtaskEffectiveStatus(
  s: Subtask,
  now: Date,
): "進行中" | "完了" | null {
  if (s.done) return "完了";
  const end = s.end_at ? parseDeadline(s.end_at) : null;
  const own = subtaskOwnRange(s);
  if (
    end &&
    end.getTime() <= now.getTime() &&
    own != null &&
    own.end.getTime() <= now.getTime()
  )
    return "完了";
  const start = s.start_at ? parseDeadline(s.start_at) : null;
  if (start && start.getTime() <= now.getTime()) return "進行中";
  return null;
}

/* ---- 作業中（ライブ）判定 ----
   点灯条件は作業記録だけに一本化する（2026-11-18、Codex先生の
   処方で根本修正）：その案件に、開始済み（実績の start_at が現在
   以前）で、終了も中断もしていないサブタスクが1件以上あること。
   「中断」は start_at を外して推定に戻す既存運用なので、開始記録
   が無いものは当然ここに数えない。完了したサブタスクも数えない。
   計画的な中断（2026-11-19、item 97）：paused_at が記録された
   サブタスクも点灯に数えない（開始記録は残したまま「中断中」と
   表示し、進捗は保持する）。定義はサーバー側 live_subtasks と
   一致させ、「開始済み・未完了・paused_at が空」とする。
   終了日時は実績・推定とも一切見ない（推定終了を過ぎても、未完了
   なら作業中。実績の終了が入るような作業は通常 done になるため、
   未完了かどうかで判定すれば足りる）。推定（est_*）の開始だけで
   は「開始済み」とはみなさないので、未来のサブタスクを登録・編集
   しただけで親案件が作業中になることはない。
   活動文（people_activities）は表示専用：文面や案件リンク
   （item_id）は点灯判定に一切使わない。かつて条件2として活動文
   ベースの点灯があった（2026-11-18 追加）が、「着手するところ」
   と書いただけで何も始まっていない案件が光る誤点灯が繰り返し
   起きたため、同日の処方で廃止した。人の「作業中／待機中」も
   活動文の文面ではなく、その人が担当する開始済み・未完了サブ
   タスクの有無で決める（PeopleStrip の workingAssignments）。
   案件やサブタスクを作っただけ・文言を直しただけでは点灯しない
   （旧条件「内容の最終変更が直近5分以内」は 2026-11-16 に本人の
   指示で廃止。作成・編集の直後にバッジだけが付いて枠が光らない
   不整合と、登録しただけの案件が一斉に光るノイズが理由）。
   案件自身の start_at だけでも点灯しない（開始を記録したまま終了が
   未記録だと点きっぱなしになるため）。
   開始記録の外し忘れ対策として自動消灯はしない。その代わり、
   長時間更新のない開始済みサブタスクには「確認が必要」を付ける
   （subtaskNeedsCheck）。
   バッジと枠の発光はこの条件で統一し、同時に光る件数の上限は
   付けない（サブエージェント等と並行して複数案件が進行中になる
   のは通常の使い方なので、条件を満たす案件はすべて同時に光る）。 */

// 最近の動きフィードで「直近の更新」を強調するためだけの窓。
// 作業中判定とは無関係。
const RECENT_WINDOW_MS = 60 * 60_000;

// 実績の開始が入っていて、開始時刻が現在以前か。終了日時（実績・
// 推定とも）は作業中判定では一切見ない。
function startedOnly(startAt: string | null, now: Date): boolean {
  if (!startAt) return false;
  const start = parseDeadline(startAt);
  if (!start || start.getTime() > now.getTime()) return false;
  return true;
}

function isSubtaskWorking(s: Subtask, now: Date): boolean {
  if (s.done) return false;
  // 計画的な中断中は「作業中」に数えない（2026-11-19、item 97）。
  // サーバー側 live_subtasks の点灯条件と一致させる。
  if (s.paused_at != null) return false;
  return startedOnly(s.start_at, now);
}

/* ---- サマリ版の判定（初期表示用） ----
   live_subtasks はサーバーが作業中として絞り込んだサブタスク。 */
export type LiveSub = SummaryItem["live_subtasks"][number];

/** 作業中サブタスクのうち最も遅く開始したもの（同時なら ID が小さいもの）。
    ItemCard の作業中表示、キュー行、作業中タイルで同じ物差しを使う。 */
function latestStartedLiveSub(subs: readonly LiveSub[]): LiveSub | null {
  let best: LiveSub | null = null;
  let bestStart = -Infinity;
  for (const s of subs) {
    const st = timelinePoint(s.start_at)?.ms ?? -Infinity;
    if (best == null || st > bestStart || (st === bestStart && s.id < best.id)) {
      bestStart = st;
      best = s;
    }
  }
  return best;
}

function sWorkingSubtask(item: SummaryItem): LiveSub | null {
  return latestStartedLiveSub(item.live_subtasks);
}

// 作業中（開始済み・未完了）のサブタスク全件。折りたたみ行で複数件を
// 1件ずつ並べて出すために使う。表示順はサブタスク一覧と統一の手動順。
function sWorkingSubtasks(item: SummaryItem): LiveSub[] {
  return subtasksInOrder(item.live_subtasks);
}

function sIsWorkingNow(item: SummaryItem): boolean {
  return item.status !== "完了" && item.live_subtasks.length > 0;
}

// 「止まってる」案件の共有判定（段3fix1、中4）：要約帯の件数と
// 一覧フィルタで同じ条件を使う。開始済み・未完了で、最終更新から
// 3時間以上経ったサブタスクを1件以上持つ作業中の案件。
function sIsStaleWorking(item: SummaryItem, now: Date): boolean {
  return (
    sIsWorkingNow(item) &&
    sWorkingSubtasks(item).some((s) =>
      subtaskNeedsCheck({ ...s, done: false }, now),
    )
  );
}

// 案件の作業中割り当て数（2026-11-19、レビュー指摘1）：作業中件数の
// 単位をキュー側でも「案件×担当者」の割り当てに統一するための数え
// 方。App の workingAssignments と同じ帰属規則（サブタスクに担当が
// 無ければ案件の主担当、同じ担当の作業中サブタスクが複数あっても
// 1件、ひろむは数えない）で、この案件で作業中の担当者を重複なしに
// 数える。これにより「同一案件・同一担当で2サブタスク」ではキュー
// 側も1件、「同一案件に2人」ではキュー側も2件となり、「いま動いて
// いる人」の作業中カード枚数と常に一致する。
function sWorkingAssignmentCount(item: SummaryItem): number {
  if (item.status === "完了") return 0;
  const itemMain = parsePeople(item.people).main;
  const mains = new Set<string>();
  for (const s of item.live_subtasks) {
    const main = parsePeople(s.people).main ?? itemMain;
    if (!main || main === PEOPLE_STRIP_EXCLUDED) continue;
    mains.add(main);
  }
  return mains.size;
}

// 案件ごとの「開始記録に裏付けられた割り当て数」を、共通状態
// （workingAssignments）から数える（subtask 2107 のレビュー
// 修正、2026-12-02、第2ゲーム最終仕様の項目9・8）：
// sWorkingAssignmentCount は live_subtasks の主担当しか数え
// ないため、プレゼンス経由で開始記録へ参加している外部AIが
// キュー側の件数から落ちていた。タイル側（PeopleStrip）と
// 同じ割り当て一覧から、live なサブタスクを持つ割り当てだけ
// を案件ごとに数えることで、参加者も含めて両側の件数を揃
// える。liveSubs を持たない割り当て（プレゼンスだけの所在）
// は、仕様項目2（開始記録のない稼働は作業中件数に入れない）
// に従い数えない。その所在のタイル自体は、別枠（「作業記録
// の確認中」）の実装までは従来どおりライブ面に出る。
export function linkedAssignmentCountByItem(
  assignments: readonly WorkingAssignment[],
): Map<number, number> {
  const counts = new Map<number, number>();
  for (const a of assignments) {
    if (a.liveSubs.length === 0) continue;
    counts.set(a.itemId, (counts.get(a.itemId) ?? 0) + 1);
  }
  return counts;
}

function sItemRange(item: SummaryItem, now: Date): EffRange {
  const starts: number[] = [];
  const ends: number[] = [];
  let estimated = false;
  const pushStart = (iso: string | null, isEst: boolean) => {
    if (!iso) return;
    const d = parseDeadline(iso);
    if (!d) return;
    starts.push(d.getTime());
    if (isEst) estimated = true;
  };
  const pushEnd = (iso: string | null, isEst: boolean) => {
    if (!iso) return;
    const d = parseDeadline(iso);
    if (!d) return;
    ends.push(d.getTime());
    if (isEst) estimated = true;
  };
  pushStart(item.start_at, false);
  pushStart(item.est_start_at, true);
  pushEnd(item.end_at, false);
  pushEnd(item.est_end_at, true);
  if (item.sub_range_start) {
    const d = parseDeadline(item.sub_range_start);
    if (d) starts.push(d.getTime());
  }
  if (item.sub_range_end) {
    const d = parseDeadline(item.sub_range_end);
    if (d) ends.push(d.getTime());
  }
  if (starts.length === 0) return provisionalRange(item.status, now);
  const start = new Date(Math.min(...starts));
  let end =
    ends.length > 0
      ? new Date(Math.max(...ends))
      : new Date(start.getTime() + 2 * DAY_MS);
  if (item.deadline) {
    const dl = parseDeadline(item.deadline);
    if (dl && dl.getTime() > end.getTime()) end = dl;
  }
  if (end.getTime() <= start.getTime())
    end = new Date(start.getTime() + DAY_MS);
  return { start, end, estimated, provisional: false };
}

function sIsHiddenItem(item: SummaryItem): boolean {
  if (item.status !== "完了") return false;
  // 完了・固定の案件は順位を保持してキューに残るため隠さない
  // （item 128）。
  if (item.rank_locked && item.rank != null) return false;
  if (item.next_step && item.next_step.trim() !== "") return false;
  if (item.deadline) return false;
  if (item.subtask_done_count < item.subtask_count) return false;
  if (item.has_nonpast_subtask) return false;
  return true;
}

// 「12分前に更新」「たった今更新」の形のラベル。担当者の活動欄など、
// 「いつ設定・更新されたか」を添える場所でのみ使う（作業中判定には
// 使わない）。
function updatedLabel(touchedAt: number, now: Date): string {
  const ago = relativeAgo(new Date(touchedAt).toISOString(), now);
  return ago === "たった今" ? "たった今更新" : `${ago}に更新`;
}

function rangeLabel(r: EffRange): string {
  const md = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;
  if (sameDay(r.start, r.end)) return md(r.start);
  return `${md(r.start)}–${md(r.end)}`;
}

/* ---- 完了＋予定なしの自動非表示 ----
   「一旦終わって、次の予定が何も無い」案件は既定の表示から外す。
   判定はサマリ版の sIsHiddenItem（サーバー計算の
   has_nonpast_subtask を使う）で行う。 */

// ステータス順：ステータスなし→対応待ち→結果待ち→完了。
// ステータスなし（旧「進行中」相当＝キュー内の通常の案件）を先頭に
// 置くことで、状態で並べ替えてもキューの実作業が埋もれない。
function statusPriority(s: Status | null): number {
  switch (s) {
    case null:
      return 0;
    case "対応待ち":
      return 1;
    case "結果待ち":
      return 2;
    case "完了":
      return 3;
  }
}

/* ---- いま・次にやること（今日の分＋作業中の「いま → 次」） ---- */

/* ---- アクション（サブタスクの束） ---- */
/* ---- アクション（サブタスクの束） ----
   案件をまたぐ作業の束を1ブロックとして見せる：見出し行に名前と
   進捗バー、配下に所属サブタスクのチェックリスト。 */
function ActionGroupsSection({
  items,
  now,
}: {
  items: SummaryItem[];
  now: Date;
}) {
  const queryClient = useQueryClient();
  const groups = useActionGroups();
  const [name, setName] = useState("");
  // 作成フォームの開閉（subtask 1999、統合案 §4 第5章）：普段は
  // 「＋ 新しいアクション」の静かな1行だけを出し、タップで入力欄
  // を開く。閉じても name／priority の下書きは state に残るため、
  // 入力途中で閉じても内容は失われない。
  const [createOpen, setCreateOpen] = useState(false);
  // 空のまま作成しようとしたときの理由表示（黙って弾かない）。
  const [nameError, setNameError] = useState<string | null>(null);
  const [priority, setPriority] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [editPriority, setEditPriority] = useState("");
  const [assignSel, setAssignSel] = useState<Record<number, string>>({});
  // グループ内の完了した所属サブタスクは既定で畳む（行自体を描か
  // ない）。完了分を開いているグループの id だけを持つ（2026-11-18、
  // 他の完了分の折りたたみと同じ方針）。
  const [doneOpenIds, setDoneOpenIds] = useState<ReadonlySet<number>>(
    new Set(),
  );
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ["items"] });
  const create = useMutation({
    mutationFn: async () => await api.createActionGroup({ name: name.trim(), priority: (priority === "高" || priority === "中" || priority === "低" ? priority : null) as Priority | null }),
    onSuccess: () => { setName(""); setPriority(""); setCreateOpen(false); invalidate(); },
  });
  const update = useMutation({
    mutationFn: async (g: ActionGroup) => await api.updateActionGroup({ id: g.id, name: editName.trim() || g.name, priority: (editPriority === "高" || editPriority === "中" || editPriority === "低" ? editPriority : null) as Priority | null }),
    onSuccess: () => { setEditingId(null); invalidate(); },
  });
  const remove = useMutation({
    mutationFn: async (id: number) => await api.deleteActionGroup({ id }),
    onSuccess: invalidate,
  });
  const assign = useMutation({
    mutationFn: async (v: { subtask_id: number; action_id: number | null }) => await api.setSubtaskAction(v),
    onSuccess: invalidate,
  });
  const toggleSub = useMutation({
    mutationFn: async (v: { id: number; done: boolean }) => await api.updateSubtask(v),
    onSuccess: invalidate,
  });
  // アクション内での優先度の即時変更（編集フォームを開かずに保存する）。
  const setGroupPriority = useMutation({
    mutationFn: async (v: { id: number; priority: Priority | null }) => await api.updateActionGroup(v),
    onSuccess: invalidate,
  });
  const setSubPriority = useMutation({
    mutationFn: async (v: { id: number; priority: Priority | null }) => await api.updateSubtask(v),
    onSuccess: invalidate,
  });
  const sorted = [...groups].sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.name.localeCompare(b.name));
  // 所属サブタスクの表示も割り当て用ドロップダウンの全件リストも、
  // サマリが全サブタスクを含むようになったので追加取得なしで賄える
  // （以前はドロップダウン操作時に listItems を遅延読み込みしていた）。
  const memberSubs: Array<{ item: SummaryItem; s: SubtaskT }> = [];
  for (const item of items)
    for (const s of item.action_subtasks) memberSubs.push({ item, s });
  const allSubs: Array<{ item: SummaryItem; s: SubtaskT }> = items.flatMap(
    (item) => item.subtasks.map((s) => ({ item, s })),
  );
  return (
    <section aria-label="アクション" className="mb-7">
      {/* 段5（§8.5、subtask 1797）：見出しの説明「案件をまたいで
          束ねた作業」と、空状態の作り方の案内は ⓘ の説明シートへ
          移す。見出しには名前だけ、空状態は一文だけを残す。 */}
      <h2 className="flex flex-wrap items-center gap-x-1 text-[22px] font-bold tracking-tight text-[var(--text)]">
        アクション
        <InfoButton
          label="アクションの説明を開く"
          title="アクションとは"
          lines={[
            "案件をまたいで束ねた作業のグループです。",
            "下の欄から作れます（例：記事まとめて口調変更）。",
          ]}
        />
      </h2>
      {sorted.length === 0 && (
        <p className="mt-2 text-sm text-[var(--dim)]">まだアクションはありません。</p>
      )}
      <div className="mt-3 space-y-3">
        {sorted.map((g) => {
          const members = allSubs
            .filter((m) => m.s.action_id === g.id)
            .sort((a, b) => compareSubtaskOrder(a.s, b.s));
          const doneCount = members.filter((m) => m.s.done).length;
          const openCount = members.length - doneCount;
          // 畳みトグルは完了が DONE_COLLAPSE_THRESHOLD 件以上のとき
          // だけ。未満では完了分も常に表示する（2026-11-18 本人指示）。
          const canCollapseDone = doneCount >= DONE_COLLAPSE_THRESHOLD;
          const showDoneMembers = !canCollapseDone || doneOpenIds.has(g.id);
          const visibleMembers = showDoneMembers
            ? members
            : members.filter((m) => !m.s.done);
          return (
            <div
              key={g.id}
              className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5"
              style={{ borderLeft: "4px solid var(--action)" }}
            >
              {editingId === g.id ? (
                <form className="flex flex-wrap items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); update.mutate(g); }}>
                  <input {...FIELDS.updateActionGroup.name} aria-label="アクション名を編集" className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]" value={editName} onChange={(e) => setEditName(e.target.value)} autoFocus />
                  <select aria-label="アクションの優先度を編集" className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]" value={editPriority} onChange={(e) => setEditPriority(e.target.value)}>
                    <option value="">優先度：未設定</option>
                    {PRIORITY_ORDER.map((p) => (<option key={p} value={p}>優先度：{p}</option>))}
                  </select>
                  <button type="submit" disabled={update.isPending} className="rounded-md px-2 py-1 text-xs font-bold disabled:opacity-50 vis-btn-primary">保存</button>
                  <button type="button" onClick={() => setEditingId(null)} className="rounded-md px-2 py-1 text-xs text-[var(--dim)]">取消</button>
                </form>
              ) : (
                <>
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="text-base font-bold text-[var(--text)]">
                      <span style={{ color: "var(--action)" }}>⚑ </span>
                      {g.name}
                    </span>
                    <select
                      aria-label={`アクション「${g.name}」の優先度`}
                      className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-xs font-bold"
                      style={{ color: g.priority === "高" ? "var(--prio-high)" : g.priority === "中" ? "var(--prio-mid)" : "var(--dim)" }}
                      value={g.priority ?? ""}
                      disabled={setGroupPriority.isPending}
                      onChange={(e) => {
                        const v = e.target.value;
                        setGroupPriority.mutate({ id: g.id, priority: (v === "高" || v === "中" || v === "低" ? v : null) as Priority | null });
                      }}
                    >
                      <option value="">優先度：未設定</option>
                      {PRIORITY_ORDER.map((p) => (<option key={p} value={p}>優先度：{p}</option>))}
                    </select>
                    <span className="ml-auto flex items-center gap-1">
                      <CopyButton text={() => actionCheckTextSummary(g, items)} label="コピー" ariaLabel={`アクション「${g.name}」の確認用テキストをコピー`} />
                      <button type="button" aria-label={`アクション「${g.name}」を編集`} onClick={() => { setEditingId(g.id); setEditName(g.name); setEditPriority(g.priority ?? ""); }} className="rounded-md px-1.5 py-0.5 text-xs text-[var(--dim)]">編集</button>
                      <button type="button" aria-label={`アクション「${g.name}」を削除`} onClick={() => remove.mutate(g.id)} className="rounded-md px-1.5 py-0.5 text-xs" style={{ color: "var(--prio-high)" }}>削除</button>
                    </span>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <div
                      className="h-1.5 flex-1 overflow-hidden rounded-full"
                      style={{ background: "var(--bg)" }}
                      role="progressbar"
                      aria-valuenow={doneCount}
                      aria-valuemax={members.length}
                      aria-label={`アクション「${g.name}」の進捗 ${doneCount}/${members.length}`}
                    >
                      <AnimatedBarFill
                        pct={
                          members.length > 0
                            ? (doneCount / members.length) * 100
                            : 0
                        }
                        background="var(--action)"
                      />
                    </div>
                    <span className="shrink-0 text-xs font-bold tabular-nums text-[var(--dim)]">
                      {doneCount}/{members.length} 完了
                      {openCount > 0 ? `・残り${openCount}` : ""}
                    </span>
                  </div>
                </>
              )}
              {canCollapseDone && (
                <button
                  type="button"
                  aria-expanded={showDoneMembers}
                  aria-label={`アクション「${g.name}」の完了したサブタスク${doneCount}件を${showDoneMembers ? "隠す" : "表示する"}`}
                  onClick={() =>
                    setDoneOpenIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(g.id)) next.delete(g.id);
                      else next.add(g.id);
                      return next;
                    })
                  }
                  className="mt-2 w-full rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-sm font-medium text-[var(--dim)]"
                >
                  完了したサブタスク {doneCount}件を
                  {showDoneMembers ? "隠す" : "表示"}
                </button>
              )}
              {members.length > 0 && (
                <ul className="mt-2.5 space-y-1.5">
                  {visibleMembers.map(({ item, s }) => (
                    <Fragment key={s.id}>
                    <li className="flex flex-wrap items-center gap-x-2 gap-y-0 text-sm">
                      <input type="checkbox" checked={s.done} aria-label={`サブタスク「${s.title}」を${s.done ? "未完了に" : "完了に"}する`} onChange={(e) => toggleSub.mutate({ id: s.id, done: e.target.checked })} className="h-4 w-4 shrink-0" style={{ accentColor: "var(--done)" }} />
                      <span className="min-w-0 flex-1 leading-snug" style={s.done ? { color: "var(--dim)", textDecoration: "line-through" } : { color: "var(--text)" }}>
                        {s.title}
                        <span className="ml-1.5 text-xs text-[var(--dim)]" style={{ textDecoration: "none" }}>「{item.title}」{item.rank != null ? `・${item.rank}位` : ""}</span>
                      </span>
                      <select
                        aria-label={`サブタスク「${s.title}」の優先度`}
                        className="shrink-0 rounded-md border border-[var(--border)] bg-[var(--surface)] px-1 py-0.5 text-xs font-bold"
                        style={{ color: s.priority === "高" ? "var(--prio-high)" : s.priority === "中" ? "var(--prio-mid)" : "var(--dim)" }}
                        value={s.priority ?? ""}
                        disabled={setSubPriority.isPending}
                        onChange={(e) => {
                          const v = e.target.value;
                          setSubPriority.mutate({ id: s.id, priority: (v === "高" || v === "中" || v === "低" ? v : null) as Priority | null });
                        }}
                      >
                        <option value="">優先度：未設定</option>
                        {PRIORITY_ORDER.map((p) => (<option key={p} value={p}>優先度：{p}</option>))}
                      </select>
                      <button type="button" aria-label={`サブタスク「${s.title}」をアクション「${g.name}」から外す`} onClick={() => assign.mutate({ subtask_id: s.id, action_id: null })} className="shrink-0 rounded-md px-1.5 py-0.5 text-xs text-[var(--dim)]">外す</button>
                      <div className="min-w-0 basis-full">
                        <SubtaskProgress s={s} now={now} />
                      </div>
                    </li>
                    </Fragment>
                  ))}
                </ul>
              )}
              {/* 下側のトグルは展開中だけ出す（畳んでいる時は上側の
                  1個だけ。2026-11-18 本人指示）。 */}
              {canCollapseDone && showDoneMembers && (
                <button
                  type="button"
                  aria-expanded={showDoneMembers}
                  aria-label={`アクション「${g.name}」の完了したサブタスク${doneCount}件を${showDoneMembers ? "隠す" : "表示する"}`}
                  onClick={() =>
                    setDoneOpenIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(g.id)) next.delete(g.id);
                      else next.add(g.id);
                      return next;
                    })
                  }
                  className="mt-2 w-full rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-sm font-medium text-[var(--dim)]"
                >
                  完了したサブタスク {doneCount}件を
                  {showDoneMembers ? "隠す" : "表示"}
                </button>
              )}
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <select aria-label={`アクション「${g.name}」に追加するサブタスク`} className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]" value={assignSel[g.id] ?? ""} onChange={(e) => setAssignSel({ ...assignSel, [g.id]: e.target.value })}>
                  <option value="">サブタスクを追加…</option>
                  {allSubs.filter((m) => m.s.action_id !== g.id).map(({ item, s }) => (
                    <option key={s.id} value={s.id}>{item.title}：{s.title}</option>
                  ))}
                </select>
                <button type="button" disabled={!assignSel[g.id]} onClick={() => { const sid = Number(assignSel[g.id]); if (sid) assign.mutate({ subtask_id: sid, action_id: g.id }); setAssignSel({ ...assignSel, [g.id]: "" }); }} className="shrink-0 rounded-md px-2 py-1 text-xs font-bold disabled:opacity-40 vis-btn-primary">追加</button>
              </div>
            </div>
          );
        })}
      </div>
      {/* 作成の入口（subtask 1999、統合案 §4 第5章）：普段は
          「＋ 新しいアクション」の静かな1行。タップで全幅の凹み
          入力欄（角丸10px）が開き、次段に優先度と作成ボタンを
          出す。入力途中で閉じても下書き（name／priority）は
          残る。既存アクションの一覧と空表示は従来どおり。 */}
      {!createOpen ? (
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          aria-expanded={false}
          aria-label="新しいアクションを作る"
          className="mt-3 flex min-h-[48px] w-full items-center gap-2 text-left text-sm font-semibold text-[var(--dim)]"
        >
          <span aria-hidden="true" className="text-base leading-none">
            ＋
          </span>
          新しいアクション
          {name.trim() !== "" && (
            <span className="min-w-0 flex-1 truncate text-xs font-medium">
              下書き：{name}
            </span>
          )}
        </button>
      ) : (
        <form className="mt-3" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) { setNameError("アクション名を入力してください"); return; } setNameError(null); create.mutate(); }}>
          <input {...FIELDS.createActionGroup.name} aria-label="新しいアクション名" className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2.5 text-sm text-[var(--text)]" value={name} onChange={(e) => { setName(e.target.value); setNameError(null); }} placeholder="新しいアクション（例：記事まとめて口調変更）" autoFocus />
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <select aria-label="新しいアクションの優先度" className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm text-[var(--text)]" value={priority} onChange={(e) => setPriority(e.target.value)}>
              <option value="">優先度：未設定</option>
              {PRIORITY_ORDER.map((p) => (<option key={p} value={p}>優先度：{p}</option>))}
            </select>
            <button type="submit" disabled={!name.trim() || create.isPending} className="shrink-0 rounded-md px-3 py-1.5 text-sm font-bold disabled:opacity-40 vis-btn-primary">アクションを作る</button>
            <button type="button" onClick={() => setCreateOpen(false)} className="rounded-md px-2 py-1.5 text-sm text-[var(--dim)]">閉じる</button>
          </div>
          {nameError && (
            <p className="mt-1.5 w-full text-xs font-bold" style={{ color: "var(--prio-high)" }} role="alert">
              {nameError}
            </p>
          )}
        </form>
      )}
    </section>
  );
}


/* ---- 詳細ヘッダー（段7-A-4 で共通化、subtask 1834 で統合案イへ
   作り直し。仕様の正は sub1821 の統合案、2026-11-29 本人確定） ----
   案件詳細の上部に置く全詳細共通のヘッダー。段7-A-4 の形
   （順位112pxと案件名27pxの横並び）は本人の実機で却下された
   （数字の列が中身の幅を食い、タイトルが3〜4行に折れる）ため、
   統合案イに作り替えた：
   - 大きい形：1段目に順位数字（56px／800）を左上に積み、右端に
     下揃えで状態チップを1個だけ置く。12px 下から案件名を全幅
     26px／800・行間1.3で置き、その下にメタを2行（13px）に
     圧縮する（①カテゴリ・担当 ②期間・締切・更新）。状態表示は
     このチップ1個に統一する（行側との二重表示の解消は
     QueueRowView 側の展開時の置き換えと対）。
   - 縮小形：スクロール連動（センチネル＋IntersectionObserver、
     段7-A-4 の仕組みを維持）で高さ56pxの1本バーへ切り替える。
     数字24px＋案件名16px／700を1行省略＋状態ドットのみ。
     確認依頼がある時だけ暖色の「確認1」を出す。
   順位なし案件には架空の数字を出さず、数字自体を置かない
   （InboxRankNumber が null を返す）ため案件名が主役になる。
   操作ボタン群はここには並べない（行・カードの ⋯ の操作シートが
   担当。§10.6）。ワイドペインでは閉じるボタンだけを onClose で
   受けて右端に出す。
   hero（確認依頼カードの詳細部）では状態チップをヒーロー用に
   差し替え、地色は橙グラデーション（theme.css の
   .vis-detail-header-hero）。段7-A-1 でヒーロー詳細の先頭へ移した
   案件メタは、このヘッダーのメタ行が正の置き場になるため、
   そちらへ寄せた（subtask 1808 の判断）。 */
export function ItemDetailHeader({
  item,
  now,
  hero,
  onClose,
}: {
  item: SummaryItem;
  now: Date;
  hero?: boolean;
  onClose?: () => void;
}) {
  const effStatus = effectiveStatus(item, now);
  const range = sItemRange(item, now);
  const urgency = item.deadline ? deadlineUrgency(item.deadline, now) : null;
  const [shrunk, setShrunk] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) setShrunk(!e.isIntersecting);
      },
      // ヒステリシス（subtask 1835、キューのスクロール引っ
      // かかり対策）：縮小するとヘッダーの高さが約130px減
      // り、ブラウザのスクロールアンカリングで表示位置が
      // 約100px跳ねる。境界付近ではその跳ねだけでセンチネ
      // ルが再び出入りし、縮小⇔展開が往復してスクロール
      // と喧嘩する。rootMargin で判定ラインを上端から
      // 180px下げ、高さ変化分（約130px）より広い不感帯を
      // 作ることで、境界での往復を止める。縮小が少し深く
      // スクロールしてからになるだけで、縮小形自体は維持。
      { threshold: 0, rootMargin: "-180px 0px 0px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const closeButton = onClose ? (
    <button
      type="button"
      aria-label="詳細を閉じる"
      onClick={onClose}
      className="shrink-0 rounded px-2 py-1 text-sm text-[var(--dim)]"
    >
      {/* item 69 subtask 1905（D1）：閉じる印は ▾（畳む）にする。
          行側の展開表示も ▾／▸ で、詳細を閉じる＝行へ畳むのと
          同じ操作であることを見た目で揃える。 */}
      ▾
    </button>
  ) : null;
  return (
    <>
      <div ref={sentinelRef} aria-hidden="true" className="h-px" />
      <div
        className={`vis-detail-header${hero ? " vis-detail-header-hero" : ""}`}
        data-shrunk={shrunk || undefined}
      >
        {shrunk ? (
          /* 縮小形（統合案イ）：高さ56pxの1本バー。数字24px＋
             案件名16px／700を1行省略（絶対に折り返さない）＋
             状態ラベル。カテゴリ・担当・期間・更新は消す。
             確認依頼がある時だけ暖色の「確認1」も出す。
             【item 69 subtask 1905、D1】意味の分からないグレー
             丸ドットは廃止し、状態はラベル付き表示へ統合する
             （大きい形と同じ InboxStatusLabel の小さい版）。 */
          <div className="vis-detail-bar flex items-center gap-3">
            <InboxRankNumber
              rank={item.rank}
              status={effStatus}
              size="detailBar"
            />
            <h3
              className="min-w-0 flex-1 truncate font-bold text-[var(--text)]"
              style={{ fontSize: 16 }}
            >
              {item.title}
            </h3>
            {item.waiting_request && (
              <span
                className="shrink-0 rounded-full px-2 py-px text-[11px] font-bold"
                style={{
                  background: "var(--waiting-chip-bg)",
                  color: "var(--waiting-deep)",
                }}
              >
                確認1
              </span>
            )}
            <InboxStatusLabel status={effStatus} small />
            {closeButton}
          </div>
        ) : (
          /* 大きい形（item 69 subtask 1905、D1：統合案イの56px
             積み上げ形を改める）：順位はタイトルより小さく
             （16px）、タイトル行の先頭にインラインで置く。案件名
             は全幅26px／800で折り返し表示（切らない）。右端に
             状態チップ1個＋閉じる ▾。顔アイコンと担当名はメタ
             1行目に小さくまとめる。 */
          <>
            <div className="flex items-baseline gap-2">
              <InboxRankNumber
                rank={item.rank}
                status={effStatus}
                size="detailSmall"
              />
              <h3
                className="vis-detail-title min-w-0 flex-1 break-words font-extrabold text-[var(--text)]"
                style={{ fontSize: 26 }}
              >
                {item.title}
              </h3>
              <span className="flex shrink-0 items-center gap-2">
                {hero ? (
                  <InboxHeroStatusChip status={effStatus} />
                ) : (
                  <InboxStatusLabel status={effStatus} />
                )}
                {item.rank_locked && item.rank != null && (
                  /* subtask 2113：固定まわりは色相を持たせず
                     --dim の無彩色へ寄せる（--accent は使わない）。 */
                  <span
                    className="text-xs font-bold"
                    style={{ color: "var(--dim)" }}
                  >
                    固定中
                  </span>
                )}
                {closeButton}
              </span>
            </div>
            <div
              className="mt-2 space-y-0.5 text-[var(--dim)]"
              style={{ fontSize: 13 }}
            >
              <p className="flex flex-wrap items-center gap-x-2">
                <span>{item.category}</span>
                {item.people && (
                  <span className="inline-flex items-center gap-1">
                    {splitPeople(item.people).map((name) => (
                      <PersonAvatar
                        key={name}
                        name={name}
                        variant="idle"
                        size={20}
                      />
                    ))}
                    <span>{canonicalPeopleLabel(item.people)}</span>
                  </span>
                )}
              </p>
              <p className="flex flex-wrap items-center gap-x-2">
                <span>
                  {rangeLabel(range)}
                  {range.estimated ? "（推定）" : ""}
                  {effStatus === "完了"
                    ? "に完了"
                    : effStatus == null
                      ? "まで"
                      : "の見込み"}
                </span>
                {item.deadline && (
                  <span
                    className="font-bold"
                    style={{
                      color:
                        urgency === "overdue"
                          ? "var(--prio-high)"
                          : urgency === "soon"
                            ? "var(--prio-mid)"
                            : "var(--dim)",
                    }}
                  >
                    締切 {deadlineLabel(item.deadline, now)}
                  </span>
                )}
                <span>更新 {relativeAgo(item.updated_at, now)}</span>
              </p>
            </div>
          </>
        )}
      </div>
    </>
  );
}

/* ---- 展開式の詳細（いまタブの行を開いたとき） ----
   状態メモ・期間・サブタスクのチェックリスト・操作ボタン。
   サブタスクの追加や編集は一覧タブのカード側で行う。 */
// テスト用に公開（waitingDetail2028.test.tsx でキュー詳細側の
// サブタスク行・並べ替えボタンの描画を確認する）。
export function QueueDetail({
  item,
  now,
  onEdit,
  alignHeader: _alignHeader,
  onClose,
}: {
  item: SummaryItem;
  now: Date;
  onEdit: (item: ItemScalars) => void;
  // ワイドペインから開くときだけ渡す閉じる操作（詳細ヘッダーの
  // 右端に出る。段7-A-4 でペイン独自ヘッダーを共通ヘッダーへ
  // 一本化したため、閉じる導線はヘッダー側が持つ）。
  onClose?: () => void;
  // 詳細の左右余白（subtask 1834、統合案イの共通修正で変更）：
  // 従来は行ヘッダーの内容幅に合わせて左44px・右52px（キュー外は
  // 8px）空けていたが、カードの入れ子で詳細が画面幅の3分の2まで
  // 痩せる「謎の狭さ」の主因だったため、入れ子の余白を剥がして
  // 左右とも 20px（px-5）に統一し、詳細は画面幅を使う形にした。
  // 行ヘッダー側のバーとの左右端の一致（2026-11-19 本人指摘）は、
  // 詳細側を全幅化する今回の作り直しで意図的に手放す。
  // alignHeader は呼び出し側の互換のため残す（余白は出し分けない）。
  alignHeader?: boolean;
}) {
  // サブタスクはサマリ（5秒ポーリング）に同梱されているので、詳細を
  // 開いた瞬間に追加取得なしで表示でき、更新もポーリングで反映される。
  const fullItem = itemFromSummary(item);
  // 【item 69 subtask 2045、あいすたんレビュー指摘5】詳細内の応答
  // カードは、編集中は表示版を固定しつつ最新版を latestItem で渡す
  // （WaitingList と同じ形）。ライブの item を両方へそのまま渡すと、
  // ポーリングで依頼が差し替わった瞬間にフォームが再マウントされ、
  // 入力中の回答が吹き飛ぶ。編集中でない間は常にライブへ追従し、
  // 別案件へ切り替わった時もライブへ戻す（id が変わったら同期）。
  const editingIds = useWaitingEditingIds();
  const waitingDisplayRef = useRef(item);
  if (
    !editingIds.has(item.id) ||
    waitingDisplayRef.current.id !== item.id
  ) {
    waitingDisplayRef.current = item;
  }
  const displayWaitingItem = waitingDisplayRef.current;
  // 詳細の先頭に出す「次」（subtask 1844）：行側の「次」は行を
  // 畳んだ時の要約（次のサブタスク名優先）だが、詳細では次の一手
  // （next_step）そのものを優先し、無い時だけ次のサブタスク名へ
  // 落とす（行で見えていた情報を詳細で落とさないため）。
  const detailNextText = item.next_step ?? item.next_title ?? null;
  // 【item 69 subtask 2045、ディベート統合案】手順末尾の「OKなら済」
  // は、詳細内の応答カードのボタン直上へ回す（ItemCard と同じ
  // splitWaitingProcedure の1回切り）。確認依頼が無い案件では
  // 「次」に全文を出す（OK文を消さない）。
  const { blocks: detailProcedureBlocks, okLine: detailOkLine } =
    detailNextText != null
      ? splitWaitingProcedure(detailNextText)
      : { blocks: [], okLine: null };
  return (
    <div className="px-5 pb-3 pt-1">
      {/* 詳細ヘッダー（段7-A-4、仕様 §10.6）：順位・案件名・状態・
          メタ（カテゴリ・担当・期間・締切・更新）はここが担う。
          従来この直下にあった「期間：… ・ 担当：…」の1行は、
          ヘッダーのメタ行へ畳んだ（情報は落とさない）。 */}
      <ItemDetailHeader item={item} now={now} onClose={onClose} />
      {item.status_note && (
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--text)]">
          <LinkifiedText text={item.status_note} />
        </p>
      )}
      {/* 構成順（item 69 subtask 1905、D1：カードと詳細の情報量整理
          の統合決定）：タイトル全文（ヘッダー）→ 次 → 確認結果
          ブロック → サブタスク → 成果物 → 結果報告。状態メモと
          掃除表示はヘッダー直下の控えめな行のまま残す（タイトル
          直下の状況把握のため）。未回答の確認依頼カードは従来
          どおり報告の下（ジャンプの行き先）。 */}
      <QueueCleanupDisplay item={item} />
      {detailNextText && (
        <NextStepText
          text={detailNextText}
          linkify
          className="mt-1.5 text-sm leading-snug"
          blocks={item.waiting_request ? detailProcedureBlocks : undefined}
        />
      )}
      {/* W2（subtask 1885）：「次」から分離した Muse の作業手順は、
          案件側（この詳細の直下）に出す。無いときは何も出ない。 */}
      {detailNextText && (
        <MuseWorkSteps text={detailNextText} linkify />
      )}
      {/* 確認依頼へのジャンプ（INBOX ステージ5、確定事項10）：
          open な依頼がある案件だけ詳細の上部に出し、押すと詳細内の
          確認依頼セクションへ移動する。 */}
      {item.waiting_request && (
        <ItemDetailJump itemId={item.id} count={1} />
      )}
      {/* 確認結果ブロック（item 69 subtask 1905、D1）：解決済み
          応答のチップ＋コメント全文＋日時＋取り消しを1か所に。
          旧「確認依頼：完了（…）」の行はここへ統合して消した。 */}
      <WaitingResultBlock item={item} now={now} />
      {/* 【item 69 subtask 2045、ディベート統合案】サブタスク欄は
          SubtaskList へ委譲する（一のの行のく、タップ展開の操作、
          追加フォーム、完了の畳みを共通化）。サブタスク
          0件のときも見出し＋追加フォームを出す。 */}
      <SubtaskList item={fullItem} now={now} />
      <ItemFiles item={item} now={now} />
      {/* 結果報告（INBOX ステージ5、確定事項10）：並びは「サブタスク
          → 成果物 → 報告」にし、報告はその案件分のみ（横断は
          ステージ6の報告タブ）。【item 69 subtask 2045】ステータス
          連動の WaitingReportFold にする（完了＝開く、それ以外＝
          閉じて1行目だけ）。 */}
      {item.has_report && <WaitingReportFold item={item} />}
      {/* 確認依頼セクション（INBOX ステージ5）：ジャンプの行き先。
          【item 69 subtask 2045】表示専用セクションを廃し、確認タブ
          と同じ応答カード（WaitingResponseActions）を共用する。
          構造化質問・済／やり直し・猶予バーは同じ部品で動き、編集
          中ピンは共用ストア（waitingEditingStore）で一覧側と協調
          する。
          【あいすたんレビュー指摘1】旧セクションが持っていた「確認
          依頼」見出し＋依頼文（WaitingRequestSummary）を戻す。
          依頼文は detailNextText（next_step）とは別物のため、ここ
          で出さないと質問なしの依頼や next_step と異なる依頼の内容
          が詳細に出ない。「回答は確認タブで」の案内は、応答カード
          がここにあるため復活させない。見出し・依頼文・応答カード
          は編集中の表示版（displayWaitingItem）で揃える。
          【item 69 subtask 2045 fix3、くろにゃん再レビュー指摘】
          見出し・依頼文・応答カードを一覧のヒーローカードと同じ
          暖色カード（.vis-waiting-card）で包む。見出しの色は暖色
          面で読める --waiting-text にする（旧セクションの
          --waiting は暖色面では読めない）。 */}
      {displayWaitingItem.waiting_request && (
        <div
          id={itemDetailWaitingAnchorId(item.id)}
          style={{ scrollMarginTop: 150 }}
          className="vis-waiting-card mt-2.5 rounded-[var(--radius-lg)] px-4 pb-5 pt-3"
        >
          <p
            className="text-[13px] font-bold"
            style={{ color: "var(--waiting-text)" }}
          >
            確認依頼
          </p>
          <div className="mt-1">
            <WaitingRequestSummary
              request={displayWaitingItem.waiting_request}
            />
          </div>
          <WaitingResponseActions
            item={displayWaitingItem}
            latestItem={item}
            onEditingChange={setWaitingEditing}
            okLine={detailOkLine}
          />
        </div>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <CopyButton
          text={() => itemCheckTextSummary(item, now)}
          label="確認用にコピー"
          ariaLabel={`${item.title}の確認用テキストをコピー`}
        />
        {item.deliverable_url ? (
          <a
            href={item.deliverable_url}
            target="_blank"
            rel="noreferrer"
            className="text-xs font-medium underline"
            style={{ color: "var(--link)" }}
          >
            {item.deliverable_label ?? "成果物を開く"}
          </a>
        ) : item.deliverable_label ? (
          <span className="text-xs text-[var(--dim)]">
            成果物：{item.deliverable_label}
          </span>
        ) : null}
        <button
          type="button"
          aria-label={`${item.title}を編集`}
          onClick={() => onEdit(item)}
          className="rounded-md px-2 py-1 text-xs font-bold text-[var(--dim)]"
        >
          編集
        </button>
      </div>
    </div>
  );
}

/* ---- いまタブの1行（キュー／対応待ち／その他 共通） ----
   キュー番号（あれば大きく）＋タイトル＋メタ1行。タップで展開。
   キューではドラッグハンドル（⠿）と▲▼が付き、掴んで並べ替え
   できる。ドラッグはハンドルからのみ開始し、縦スクロールと競合
   しない。開始済みで未完了のサブタスクがある案件は行ごと光る。
   段6-3（仕様 §9.7／§10.1）の責務分離：この行が担当するのは
   情報（順位・案件名・状態・メタ）と操作（開閉・ドラッグ・
   操作シート）だけであり、外観（背景・角丸・影）は面の側が
   担当する。段7-A-2（仕様 §10.4）でキューは1枚シート化し、
   キューの行（inSheet）は面クラスを付けず、シート
   （.vis-queue-sheet）が面を持ち行同士は区切り線で分ける。
   キュー外の各欄（転職活動・対応待ち・その他）の行は従来どおり
   .vis-row-surface のカード面を受ける。一覧の ItemCard も
   同じ面と同じ階層を共有する。
   ポーリング差分（第3段階）：QueueRow は memo 化し、queueRowProps
   Equal が「実質的な差分なし」と判定した再レンダーを止める。
   コールバックは item ID を受け取る形に統一し、呼び出し側
   （NowNext）が useCallback で安定させる。 */
type QueueRowProps = {
  item: SummaryItem;
  now: Date;
  expanded: boolean;
  onToggle: (id: number) => void;
  onEdit: (item: ItemScalars) => void;
  displayRank?: number;
  draggable?: boolean;
  isDragging?: boolean;
  /** ドラッグ中の視覚オフセット（px、第4段階）。掴んだ行はポインタ
      追従分、他の行は挿入位置へ詰める／広がる分。ドラッグ中でない
      行は undefined（transform なし）。 */
  dragY?: number;
  /** dragY の変化に 210ms のスプリング寄り transition を付けるか
      （他の行のみ。掴んだ行と reduced-motion では付けない）。 */
  dragTransition?: boolean;
  /** キュー初回表示のスタッガー対象なら 0 始まりの行番号。それ以外は undefined。 */
  introIndex?: number;
  onMove?: (id: number, direction: "up" | "down") => void;
  moveUpDisabled?: boolean;
  moveDownDisabled?: boolean;
  /** ▲／▼が固定行のために押せないかどうか（stage 1：操作前に
      越えられないことが分かるよう、ボタンの title と見た目に使う）。 */
  moveUpBlockedByLock?: boolean;
  moveDownBlockedByLock?: boolean;
  /** 次に着手できる案件（保存順位で最も上位の、作業中でなく
      ステータスなしの案件）かどうか。行内に印を出す（stage 1）。 */
  isNextCandidate?: boolean;
  /** ワイド詳細列がある幅では、行内の展開詳細を出さず右列の
      詳細ペインに一本化する（同じ詳細を二重に描かない）。 */
  suppressInlineDetail?: boolean;
  /** 作業中バッジの割り当て件数の上書き（subtask 2107 の
      レビュー修正、2026-12-02）：共通状態（workingAssignments）
      から数えた、その案件の開始記録に裏付けられた割り当て数
      （プレゼンス経由の参加者を含む）。未指定なら従来どおり
      sWorkingAssignmentCount（live_subtasks の主担当数）で数える。 */
  workingAssignCountOverride?: number;
  /** キューの1枚シート（段7-A-2、仕様 §10.4）の中の行か。
      true のとき行は面クラス（.vis-row-surface）を付けず、面は
      シート側が持つ。⋯ の入口も浮く円形ボタンではなく flat
      （地に馴染む形）になる。キュー外の各欄の行は渡さない。 */
  inSheet?: boolean;
  /** 順位の固定／解除（item 128）。キュー行にだけ渡す。 */
  onToggleRankLock?: (id: number, locked: boolean, expectedRank: number) => void;
  /** 手動の待避／解除（item 178 ステップ4）。キュー行に
      だけ渡す。順位は書き換えない明示状態の切り替え。 */
  onToggleQueueExcluded?: (id: number, excluded: boolean) => void;
  /** キューの手動の出し入れ（2026-11-22、本人の希望で両方向）：
      queued=true でその他の案件をキューの末尾へ追加し、
      queued=false でキューの案件の順位を外してその他の案件側へ
      戻す。「待避」（順位を保持したまま隠す明示状態）とは別操作。 */
  onSetQueueMembership?: (id: number, queued: boolean) => void;
  /** 待避・追加・外すの直列化中（item 195 レビュー中）：先の操作の
      再取得が済むまで、この3操作のボタンは押せない。 */
  queueOpsDisabled?: boolean;
  onHandlePointerDown?: (
    e: ReactPointerEvent<HTMLDivElement>,
    id: number,
  ) => void;
  onHandlePointerMove?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onHandlePointerUp?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onHandlePointerCancel?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  rowRef?: (id: number, el: HTMLElement | null) => void;
};

/** QueueRow の再描画が要るのは「その行の見た目が変わり得る差分」が
    ある時だけ。item は React Query の構造共有で内容が同じなら参照
    が保たれるので参照比較で足りる。畳んだ行は同じ分の中では進捗率
    が変わった時だけ描画を更新する。展開中の詳細は各サブタスクの
    進捗を揃えるため、ルートと同じ5秒単位で更新する。 */
export function queueRowPropsEqual(
  prev: QueueRowProps,
  next: QueueRowProps,
): boolean {
  if (!(
    prev.item === next.item &&
    prev.expanded === next.expanded &&
    prev.displayRank === next.displayRank &&
    prev.draggable === next.draggable &&
    prev.isDragging === next.isDragging &&
    prev.dragY === next.dragY &&
    prev.dragTransition === next.dragTransition &&
    prev.introIndex === next.introIndex &&
    prev.onToggle === next.onToggle &&
    prev.onEdit === next.onEdit &&
    prev.onMove === next.onMove &&
    prev.moveUpDisabled === next.moveUpDisabled &&
    prev.moveDownDisabled === next.moveDownDisabled &&
    prev.moveUpBlockedByLock === next.moveUpBlockedByLock &&
    prev.moveDownBlockedByLock === next.moveDownBlockedByLock &&
    prev.isNextCandidate === next.isNextCandidate &&
    prev.suppressInlineDetail === next.suppressInlineDetail &&
    prev.workingAssignCountOverride === next.workingAssignCountOverride &&
    prev.inSheet === next.inSheet &&
    prev.onToggleRankLock === next.onToggleRankLock &&
    prev.onToggleQueueExcluded === next.onToggleQueueExcluded &&
    prev.onSetQueueMembership === next.onSetQueueMembership &&
    prev.queueOpsDisabled === next.queueOpsDisabled &&
    prev.onHandlePointerDown === next.onHandlePointerDown &&
    prev.onHandlePointerMove === next.onHandlePointerMove &&
    prev.onHandlePointerUp === next.onHandlePointerUp &&
    prev.onHandlePointerCancel === next.onHandlePointerCancel &&
    prev.rowRef === next.rowRef
  )) return false;

  const prevMs = prev.now.getTime();
  const nextMs = next.now.getTime();
  if (prevMs === nextMs) return true;
  if (prev.expanded && !prev.suppressInlineDetail) return false;
  if (Math.floor(prevMs / 60_000) !== Math.floor(nextMs / 60_000)) return false;
  return (
    (prev.displayRank ?? prev.item.rank) == null ||
    queueRowProgress(prev.item, prev.now)?.pct ===
      queueRowProgress(next.item, next.now)?.pct
  );
}

/** 順位ロック切替ボタンの鍵アイコン（guide43、2026-11-20 本人希望）：
    鍵の開閉でロック状態を示す。ロック中は錠の腕が閉じた形、
    未ロックは腕が開いた形。色は currentColor で呼び出し側が決める。
    guide46（2026-11-20）で、カードのメタ行に出る固定中表示は
    アイコンから小さい横書きテキスト「固定中」に戻したため、
    このアイコンは右列の固定／解除の切替ボタン専用になった
    （切替操作自体は現行のまま維持）。 */
function RankLockIcon({
  locked,
  size = 16,
}: {
  locked: boolean;
  size?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="11" width="16" height="10" rx="2" />
      {locked ? (
        <path d="M8 11V7a4 4 0 0 1 8 0v4" />
      ) : (
        <path d="M8 11V7a4 4 0 0 1 7.5-2" />
      )}
    </svg>
  );
}

/** キュー行の代表を先に決めてから、その1件の進捗を計算する。
    作業中は最新着手、作業中がなければ詳細一覧の先頭の未完了
    （全件完了なら先頭の完了済み）。完了済みを代表にすると、
    未完了が残っていてもバーが100%満タンに見えてしまうため、
    未完了が1件でもあれば完了済みは代表にしない（subtask 2328
    のあいすたんレビュー指摘で明示化。subtasksInOrder も完了
    済みを後ろへ送るが、この前提だけに依存させない）。 */
export function queueRowProgress(
  item: Pick<SummaryItem, "live_subtasks" | "subtasks">,
  now: Date,
) {
  const working = latestStartedLiveSub(item.live_subtasks);
  const ordered = subtasksInOrder(item.subtasks ?? []);
  const primary =
    working ?? ordered.find((s) => s.done !== true) ?? ordered[0];
  if (primary == null) return null;
  return {
    ...subtaskProgress(primary, now),
    label: working
      ? "作業中のサブタスクの進捗"
      : `サブタスク「${primary.title}」の進捗`,
  };
}

/** 「次」の1行表示用の先頭行（C1）。複数行の次ステップ文は先頭
    の空でない行だけを使い、残りは出さない（全文は詳細の「次」
    セクションへ）。空文字・空白だけ・null のときは null。 */
export function firstNextLine(text: string | null | undefined): string | null {
  if (text == null) return null;
  for (const line of text.split(/\r\n|\n|\r/)) {
    const trimmed = line.trim();
    if (trimmed !== "") return trimmed;
  }
  return null;
}

/** 畳んだキュー行には代表サブタスクの進捗を細いバーで表示する。
    代表は queueRowProgress（作業中は最新着手、無ければ詳細一覧の
    先頭の未完了）で、進捗は共通の subtaskProgress（記録が無ければ
    そのサブタスク自身の目安）。数字は出さない。展開時は詳細側の
    表示が担うため、呼び出し側で出さない。 */
function QueueRowProgressBar({
  item,
  now,
}: {
  item: SummaryItem;
  now: Date;
}) {
  const progress = queueRowProgress(item, now);
  if (progress == null) return null;
  const { pct, estimated, label } = progress;
  const description = `${label} ${pct}%${estimated ? "（目安）" : ""}`;
  return (
    <span
      className="relative mt-1.5 block h-1 w-full overflow-hidden rounded-full"
      style={{ background: "var(--track)" }}
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={description}
      title={estimated ? description : undefined}
    >
      <span
        className="absolute inset-y-0 left-0 [transition:width_.5s_ease]"
        style={{
          width: `${pct}%`,
          background:
            "linear-gradient(90deg, var(--working), var(--working-2))",
        }}
      />
    </span>
  );
}

function QueueRowView({
  item,
  now,
  expanded,
  onToggle,
  onEdit,
  displayRank,
  draggable,
  isDragging,
  dragY,
  dragTransition,
  introIndex,
  onMove,
  moveUpDisabled,
  moveDownDisabled,
  moveUpBlockedByLock,
  moveDownBlockedByLock,
  isNextCandidate,
  suppressInlineDetail,
  workingAssignCountOverride,
  inSheet,
  onToggleRankLock,
  onToggleQueueExcluded,
  onSetQueueMembership,
  queueOpsDisabled,
  onHandlePointerDown,
  onHandlePointerMove,
  onHandlePointerUp,
  onHandlePointerCancel,
  rowRef,
}: QueueRowProps) {
  const eff = effectiveStatus(item, now);
  // 操作シートの開閉状態（行ごと）。Z-6 の「行内に畳む」から、
  // 段5（subtask 1799）で ⋯ アイコンボタン＋操作シートへ移行した。
  const [opsOpen, setOpsOpen] = useState(false);
  const hasOps = Boolean(
    onMove || onToggleRankLock || onToggleQueueExcluded || onSetQueueMembership,
  );
  // バッジと枠の発光は同じ条件（sIsWorkingNow）で点ける。
  const working = sIsWorkingNow(item);
  // 作業中に変わった瞬間だけ背景を一瞬強調する（常時アニメーション
  // ではなく遷移の通知）。
  const flash = useWorkingFlash(working);
  const workingSubs = sWorkingSubtasks(item);
  // Z-4：開始から3時間以上更新のない作業中サブタスクがある行は、
  // メタ行に「⚠ 確認が必要」の文字で気づけるようにする（段4で
  // 左端バーの色分けは廃止したため）。C1 で畳んだキューカード
  // のメタ行は無くなったため、キューカード側ではこの表示は出ず、
  // 順位なしの行のメタ行にだけ残る。キューカード側の陳腐化は
  // 詳細のサブタスクごとの表示と顔のパルス停止で伝える。
  const checkNeeded =
    working && workingSubs.some((s) => subtaskNeedsCheck({ ...s, done: false }, now));
  // 作業中バッジの件数は割り当て単位（案件×担当者）で出す
  // （2026-11-19、レビュー指摘1）。1件のときは従来どおりバッジだけ。
  // 共通状態から数えた上書き（プレゼンス経由の参加者を含む）が
  // 渡されていればそちらを使う（subtask 2107 のレビュー修正）。
  const workingAssignCount = working
    ? (workingAssignCountOverride ?? sWorkingAssignmentCount(item))
    : 0;
  // 作業中サブタスク名の主（subtask 2199、item 291 フェーズ2）：
  // タイル側・行の進捗バーと同じ物差し（最も遅く開始した live
  // サブタスク）で1件に絞る。行への表示は下の描画側。
  const leadWorkingSub = working
    ? latestStartedLiveSub(workingSubs)
    : null;
  // 行の「次」（C1）：1行だけ出す。未開始サブタスクの先頭
  // （next_title）で、「次に着手」の印が付く行は着手可の先頭
  // （next_startable_title）を優先し、印と「次」が同じタスクを
  // 指す。未開始が無ければ次ステップ文（next_step）に落とす。
  // 表示は先頭の1行だけ（firstNextLine）。全文は詳細
  // （QueueDetail）の「次」セクションへ。
  const rowNextText = isNextCandidate
    ? (item.next_startable_title ?? item.next_title ?? item.next_step ?? null)
    : (item.next_title ?? item.next_step ?? null);
  const rowNextLine = firstNextLine(rowNextText);
  const urgency = item.deadline ? deadlineUrgency(item.deadline, now) : null;
  const shownRank = displayRank ?? item.rank;
  // 行内詳細を展開中かどうか（subtask 1834）：展開中は行側の
  // 順位・案件名・状態の表示を詳細ヘッダーへ置き換える。
  // suppressInlineDetail（ワイドペイン表示）の時は行側を残す。
  const detailOpen = expanded && !suppressInlineDetail;
  // キューの手動の出し入れの可否（2026-11-22）：追加は順位なし・
  // ステータスなしの案件だけ（順位の復帰待ちは配置経路が別にある
  // ため出さない。待避中も先に解除が要る）。外す操作は固定中・
  // 作業中・完了では押せない理由を title で先に示す（サーバー側
  // でも同じ条件で拒否する）。
  const canAddToQueue =
    item.rank == null &&
    eff == null &&
    !item.rank_restore_pending &&
    !item.queue_excluded;
  const removeFromQueueBlockedReason =
    item.rank == null
      ? null
      : item.rank_locked
        ? "固定中はキューから外せません（先に固定を解除してください）"
        : working
          ? "作業中はキューから外せません"
          : eff === "完了"
            ? "完了した案件はキューから外せません"
            : null;
  // 操作シートの入口（…）を出す条件（従来どおり：キュー行は操作が
  // 1つでもある時、キュー外行は出し入れ操作がある時）。
  // subtask 1837 で置き場所だけを右端の列から順位数字の下へ移した。
  const showOps = draggable
    ? hasOps
    : Boolean(onSetQueueMembership) &&
      (item.rank == null ? canAddToQueue : true);
  return (
    <li
      ref={
        rowRef ? (el: HTMLElement | null) => rowRef(item.id, el) : undefined
      }
      data-flip-key={item.id}
      className={
        [
          "vis-queue-row",
          // 段7-A-2（§10.4）：シート内の行は面を持たない（面は
          // .vis-queue-sheet 側が持つ）。キュー外の各欄の行は
          // 従来どおり .vis-row-surface のカード面を受ける。
          inSheet ? "" : "vis-row-surface",
          working ? "working-row" : "",
          flash ? "working-flash" : "",
          introIndex != null ? "queue-row-enter" : "",
        ]
          .filter(Boolean)
          .join(" ") || undefined
      }
      style={{
        ...(dragY != null
          ? { transform: `translateY(${dragY}px)` }
          : undefined),
        ...(dragTransition
          ? {
              transition:
                "transform 210ms cubic-bezier(0.34, 1.3, 0.64, 1)",
            }
          : undefined),
        ...(isDragging
          ? {
              opacity: 0.97,
              position: "relative",
              zIndex: 5,
              // 掴んでいる間は行を1枚の浮いた面として見せる。
              // 段7-A-2 で作業中の特大カード（深緑面）を廃止した
              // ため、全行 --surface で統一していたが、subtask
              // 1841 で作業中行のヘッダー部が緑面（.working-face、
              // 白文字）になったため、作業中行だけは浮いた面も
              // 緑グラデーションにして白文字のまま読めるように
              // する（浮き上がりは boxShadow で表現する）。
              background: working ? "var(--live-grad)" : "var(--surface)",
              borderRadius: 18,
              boxShadow: "0 10px 28px rgba(0, 0, 0, 0.22)",
            }
          : undefined),
        ...(introIndex != null
          ? { animationDelay: `${introIndex * 65}ms` }
          : undefined),
      }}
    >
      {/* 行のヘッダー部（subtask 1841）：作業中は「いま動いている
          人」と同じ緑面（.working-face、theme.css）で塗り、文字色
          を白系へ寄せる。面を li ではなくこのヘッダー部に付ける
          のは、展開した詳細（QueueDetail）を通常面のままにする
          ため。表示の中身（担当アイコン＋作業中バッジだけ）は
          subtask 1827 の決定のまま変えない。
          subtask 2327（2026-12-05 本人実機指摘）：展開時
          （detailOpen）は帯の中身（左列・タイトル・顔・「次」・
          掃除表示・進捗バー）がすべて詳細側へ移って帯には ▾ と
          … しか残らないため、緑面を付けたままだと「中身の無い
          緑の帯＝謎の空間」に見える。subtask 1844 の受け入れ
          条件（詳細側に緑面を持ち込まない）に合わせ、展開時は
          緑面自体を付けない（▾ と … は通常面に残す）。畳んだ
          作業中行の緑面（subtask 1841）は従来どおり。 */}
      <div
        className={`flex items-stretch${working && !detailOpen ? " working-face" : ""}`}
      >
        {/* 左列（subtask 1837、2026-11-29 本人指示）：順位数字と
            操作シートの入口（…）を置く。従来は … が
            行の右端に縦中央の列として浮いていて、タイトル側の横幅を
            44px 食っていた。本人が「数字の下とかにやって文字の
            スペース広げよう」と指示したため、左列へ寄せて右端を
            空け、タイトル・メタに横幅を回す。… は浮く丸ボタン
            （地・枠・影）をやめ flat（地に馴染む形）に統一する
            （シート内・シート外とも）。当たり判定44pxと開く先の
            操作シートは変えない。
            展開時（detailOpen）は順位・案件名・状態を詳細ヘッダー
            へ置き換える subtask 1834 の形を維持し、左列自体を
            出さない（… は従来の右端の置き場に残す。下の右列側）。
            subtask 1842（2026-11-29 本人指示）で、順位の下に
            ドラッグハンドル（6点グリップ、クリリンの額マーク風。
            本人の愛称「グリリン」）を常時表示で追加した。
            subtask 1887（2026-11-29 三者面談で決定、2026-11-30
            本人指示で実施）で左列の並びを上から「…」→順位→
            グリリンの順へ入れ替えた。あわせて
            段7-A-2／subtask 1820 の「並べ替えモード」（見出しの
            点々トグルで入り、モード中だけ行の左端にハンドルを出す
            方式）は廃止し、グリリンを掴めばそのままドラッグで
            並べ替えできる形にした。ドラッグ開始はグリリンの掴み
            操作だけに限定する（行の他の部分はタップ・スクロール
            用で、グリリンは touch-none のためスクロールとも競合
            しない）。固定中の行は従来どおり掴めないが、subtask
            2113（2026-12-01 本人✅承認）でグリリン自体は消さず、
            --faint 色＋掴めないカーソルの「掴めない見た目」で
            残す形に変えた（消えたように見せないため。ポインタ
            操作は付けない）。グリフは文字の「⠿」ではなく SVG の
            グリップ（§8.2）。 */}
        {!detailOpen && (
          <span className="flex w-[70px] shrink-0 flex-col items-center pt-2">
            {showOps && (
              <span>
                <IconButton
                  label={`「${item.title}」の操作を開く`}
                  expanded={opsOpen}
                  flat
                  onClick={() => setOpsOpen(true)}
                >
                  <MoreIcon size={20} />
                </IconButton>
              </span>
            )}
            {shownRank != null ? (
              <InboxRankNumber
                rank={shownRank}
                status={eff}
                size="queue"
                tone="ink"
              />
            ) : (
              <InboxStatusDot status={eff} />
            )}
            {draggable && !item.rank_locked && (
              <div
                role="button"
                aria-label={`「${item.title}」を掴んで並べ替え`}
                title="掴んで並べ替え"
                onPointerDown={(e) => onHandlePointerDown?.(e, item.id)}
                onPointerMove={onHandlePointerMove}
                onPointerUp={onHandlePointerUp}
                onPointerCancel={onHandlePointerCancel}
                onLostPointerCapture={onHandlePointerCancel}
                className="flex h-11 w-11 shrink-0 cursor-grab touch-none select-none items-center justify-center text-[var(--dim)] active:cursor-grabbing"
              >
                <GripIcon size={20} />
              </div>
            )}
            {draggable && item.rank_locked && (
              /* subtask 2113（2026-12-01 本人✅承認）：固定行でも
                 グリリンを消さず、「掴めない見た目」（--faint 色＋
                 cursor-not-allowed）で残す。ポインタ操作は付けず、
                 ドラッグ不可の挙動は従来どおり変えない。 */
              <div
                aria-hidden="true"
                title="固定中のため掴めません"
                className="flex h-11 w-11 shrink-0 cursor-not-allowed select-none items-center justify-center text-[var(--faint)]"
              >
                <GripIcon size={20} />
              </div>
            )}
          </span>
        )}
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={`「${item.title}」の詳細を${expanded ? "閉じる" : "開く"}`}
          onClick={() => onToggle(item.id)}
          className="flex min-w-0 flex-1 flex-col py-2 pr-2 text-left"
        >
          <span className="flex w-full items-start gap-2.5">
          {/* 展開時の表示の置き換え（subtask 1834、統合案イの共通
              修正）：詳細を開いている間は、行側の順位・案件名・
              状態は詳細ヘッダー（QueueDetail 先頭の
              ItemDetailHeader）が担うため、行側では出さない
              （順位・案件名・状態の二重表示の解消）。トグル自体
              （▾）だけを残し、閉じる導線は維持する。順位数字は
              subtask 1837 で左列（上の span）へ移した。 */}
          {detailOpen && <span className="flex-1" />}
          {!detailOpen && (
          <span className="min-w-0 flex-1">
            {/* 抜本改修 stage 2 の残り（subtask 451、既知の問題の修正）：
                空白なしの長い案件名が詳細ペインへはみ出していた。
                ItemCard の見出しと同じく break-words で行内に収める。
                外側の span の min-w-0 だけでは、折り返せない単語の
                最小内容幅で縮めず、はみ出しは消えなかった。
                段7-A-2（§10.4）で先頭の作業中行の特大カード扱い
                （太さ・ピルの出し分け）は廃止し、全行で同じ階層に
                統一した。作業中はタイトル横のバッジで伝える。 */}
            <span className="block break-words text-base font-bold leading-snug text-[var(--text)]">
              {item.title}
              {working && (
                <span className="ml-2 inline-block align-middle">
                  <InboxWorkingBadge assignCount={workingAssignCount} />
                </span>
              )}
              {isNextCandidate && !working && (
                /* C1：稼働状況の印（「次に着手」）はタイトル行へ。
                   メタ行に置くと2段目が増えるため。 */
                <span className="ml-2 inline-block align-middle">
                  {/* subtask 2113：「次に着手」バッジの紫（--accent
                      経由）はやめ、--border の枠＋ --dim の文字で
                      文字階層だけで表す。 */}
                  <span
                    className="rounded-full border px-1.5 py-px text-[11px] font-bold"
                    style={{
                      borderColor: "var(--border)",
                      color: "var(--dim)",
                    }}
                  >
                    次に着手
                  </span>
                </span>
              )}
              {shownRank != null && item.waiting_request != null && (
                /* C1：未回答の確認依頼がある時だけ、タイトル横に
                   小さな「確認待ち」の印を出す。全文と日時は展開
                   時の確認依頼セクションへ。順位なしの行はメタ行
                   に「対応待ち」が出るため、ここでは出さない
                   （二重表示防止。subtask 1904 再レビュー指摘）。 */
                <span
                  className="ml-2 inline-block shrink-0 rounded-full px-2 py-px align-middle text-[11px] font-bold"
                  style={{
                    background: "var(--waiting-chip-bg)",
                    color: "var(--waiting-deep)",
                  }}
                >
                  確認待ち
                </span>
              )}
            </span>
          </span>
          )}
          <span
            className="mt-1 shrink-0 text-sm text-[var(--dim)]"
            aria-hidden="true"
          >
            {expanded ? "▾" : "▸"}
          </span>
          </span>
            {/* 作業中の担当の顔アイコンだけをタイトル行の真下に
                並べる（subtask 1827、2026-11-29 本人指示）：作業中
                表示は色＋アイコンだけに絞り、名前・作業文・進捗は
                「いま動いている人」側に一本化した。subtask 1824 で
                入れたタイル同形のブロック（QueueRowWorkingSub）は
                二重になるため廃止。 */}
            {workingSubs.length > 0 && !detailOpen && (
              <QueueRowWorkingFaces item={item} subs={workingSubs} now={now} />
            )}
            {/* 作業中サブタスク名の1行（subtask 2199、item 291
                フェーズ2、2026-12-02）：畳んだキュー行には「次」
                しか出ず、いま何を作業中かが行から読めないという
                本人の指摘への対応。出すのは名前だけで、作業文・
                進捗数字・推定は subtask 1827 の決定どおり行には
                出さない（顔アイコンの並びも従来どおり）。複数件
                作業中の時は、タイル側・行の進捗バーと同じ物差し
                （最も遅く開始した1件）を主にし、残りは「ほか
                ◯件」で示す。順位なし行は C1 の従来形を保つため、
                「次」行・進捗バーと同じく順位あり行だけに出す。 */}
            {!detailOpen && shownRank != null && leadWorkingSub && (
              <span className="mt-1 flex min-w-0 items-baseline gap-1 text-xs leading-snug">
                <span
                  className="shrink-0 font-bold"
                  style={{ color: "var(--working)" }}
                >
                  作業中：
                </span>
                <span className="min-w-0 flex-1 truncate text-[var(--text)]">
                  {leadWorkingSub.title}
                </span>
                {workingSubs.length > 1 && (
                  <span className="shrink-0 text-[var(--dim)]">
                    ほか{workingSubs.length - 1}件
                  </span>
                )}
              </span>
            )}
            {/* C1：畳んだキューカード（順位あり）は2段だけ（タイトル行＋
                「次」1行＋バー）にするため、メタ行は順位なしの行
                （その他の案件）だけに残す。「次に着手」はタイトル行
                へ移し、「固定中」は展開時の詳細ヘッダーへ（情報は
                落とさない）。順位なし行の薄い一覧化は 2026-11-30
                の相談 回答④の範囲で、ここでは変えない。 */}
            {!detailOpen && shownRank == null && (
            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--dim)]">
              <InboxStatusLabel status={eff} small />
              {checkNeeded && (
                /* 段4：左端バーの代わりに文字＋アイコンで出す
                   （§10.4 の異常チップの常時表示に相当）。 */
                <span
                  className="font-bold"
                  style={{ color: "var(--prio-mid)" }}
                >
                  ⚠ 確認が必要
                </span>
              )}
              {item.rank_restore_pending && item.rank == null && (
                <span
                  className="font-bold"
                  style={{ color: "var(--prio-mid)" }}
                >
                  順位の復帰待ち
                </span>
              )}
              {item.deadline && (
                <span
                  className="font-bold"
                  style={{
                    color:
                      urgency === "overdue"
                        ? "var(--prio-high)"
                        : urgency === "soon"
                          ? "var(--prio-mid)"
                          : undefined,
                  }}
                >
                  締切 {deadlineLabel(item.deadline, now)}
                </span>
              )}
              {item.subtask_count > 0 && (
                <span>
                  サブタスク {item.subtask_done_count}/{item.subtask_count}
                </span>
              )}
            </span>
            )}
            {/* 確認依頼のライフサイクル状態行（応答待ち／完了
                などの1行表示）と、その部品が持つ「応答を取り消す」
                は、重複整理（subtask 2013、三者一致 2・6＋本人決定
                C案1）で行から外し、詳細（QueueDetail）へ集約した。
                行には出さない（未回答の依頼がある時だけタイトル横
                に小さな「確認待ち」の印を出す。C1）。
                「次」は C1 で1行だけ行へ戻した（全文は詳細へ）。
                subtask 1824 のヒーロー例外と 1844 の展開時抑制は、
                この全面集約で役割を終えたため配線ごと廃止した。
                掃除表示（待避・復帰待ちの明示）は状態表示として
                行に残す。 */}
            {/* C1：畳んだキューカードの2段目。「次」は1行だけ
                （先頭行を切り詰め表示。全文は詳細の「次」セク
                ションへ）。順位なしの行には出さない。 */}
            {!detailOpen && shownRank != null && rowNextLine && (
              <span className="mt-1 flex min-w-0 items-baseline gap-1 text-xs leading-snug">
                <span
                  className="shrink-0 font-bold"
                  style={{ color: "var(--dim)" }}
                >
                  次：
                </span>
                <span className="min-w-0 flex-1 truncate text-[var(--text)]">
                  {rowNextLine}
                </span>
              </span>
            )}
            {!detailOpen && <QueueCleanupDisplay item={item} />}
            {/* キュー行の進捗バー：畳んだキューカードのときだけ
                出す。順位なしの行には出さない。展開時は詳細側の
                表示が担う。 */}
            {!detailOpen && shownRank != null && (
              <QueueRowProgressBar item={item} now={now} />
            )}
          </button>
        {/* 操作の入口（…）の置き場所（subtask 1837）：通常時は
            左列の順位数字の下へ移した（上の左列側）。ここに残るのは
            展開時（detailOpen）だけ：展開時は左列自体を出さず、
            順位・案件名・状態は詳細ヘッダーが担うため、… の置き場
            として従来の右端の列を残す（flat で出す。当たり判定
            44pxと開く先の操作シートは変えない）。 */}
        {detailOpen && showOps && (
          <span className="flex w-11 shrink-0 flex-col items-center justify-center py-2">
            <IconButton
              label={`「${item.title}」の操作を開く`}
              expanded={opsOpen}
              flat
              onClick={() => setOpsOpen(true)}
            >
              <MoreIcon size={20} />
            </IconButton>
          </span>
        )}
      </div>
      {/* 段5（§8.3、subtask 1799）：行内操作帯（様式のバラバラな
          ピルの寄せ集め）は廃止し、⋯ から開く操作シートへ移した。
          項目は全て同じシート行の形（アイコンタイル＋ラベル＋
          補足1行）に統一する。前へ／後ろへは押してもシートを
          閉じず、ヘッダーの現在順位表示（いま◯位）が押すたびに
          更新される。固定・待避・出し入れは状態が変わる操作なの
          で、押したら閉じて結果をリスト側で見せる。使えない項目
          は消さず、薄くして理由を補足に出す。 */}
      <ActionSheet
        open={opsOpen}
        onClose={() => setOpsOpen(false)}
        ariaLabel={`「${item.title}」の操作`}
        header={
          <>
            {shownRank != null && (
              <InboxRankNumber rank={shownRank} status={eff} size="compact" tone="ink" />
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-bold leading-snug text-[var(--text)]">
                {item.title}
              </span>
              {shownRank != null && (
                <span className="block text-xs text-[var(--dim)]">
                  いま{shownRank}位
                </span>
              )}
            </span>
          </>
        }
      >
          {draggable && onMove && (
            <>
              <SheetRow
                icon={<ChevronUpIcon size={20} />}
                label="前へ"
                note={
                  moveUpBlockedByLock
                    ? "固定された行は越えられません"
                    : moveUpDisabled
                      ? "キューの先頭です"
                      : "順位を1つ前に動かします（シートは閉じません）"
                }
                disabled={moveUpDisabled}
                onClick={() => onMove(item.id, "up")}
                ariaLabel={`${item.title}をキューの前へ移動`}
              />
              <SheetRow
                icon={<ChevronDownIcon size={20} />}
                label="後ろへ"
                note={
                  moveDownBlockedByLock
                    ? "固定された行は越えられません"
                    : moveDownDisabled
                      ? "キューの末尾です"
                      : "順位を1つ後ろに動かします（シートは閉じません）"
                }
                disabled={moveDownDisabled}
                onClick={() => onMove(item.id, "down")}
                ariaLabel={`${item.title}をキューの後ろへ移動`}
              />
            </>
          )}
          {draggable && onToggleRankLock && item.rank != null && (
            <SheetRow
              icon={
                <span
                  style={{
                    /* subtask 2113：鍵アイコンも固定まわりとして
                       --dim の無彩色へ寄せる。 */
                    color: item.rank_locked ? "var(--dim)" : undefined,
                  }}
                >
                  <RankLockIcon locked={item.rank_locked} size={20} />
                </span>
              }
              label={item.rank_locked ? "固定を解除" : "固定する"}
              note={
                item.rank_locked
                  ? "順位を動かせるようにします"
                  : "この順位番号を固定します"
              }
              onClick={() => {
                onToggleRankLock(item.id, !item.rank_locked, item.rank!);
                setOpsOpen(false);
              }}
              ariaLabel={
                item.rank_locked
                  ? `${item.title}の順位の固定を解除`
                  : `${item.title}の順位を固定`
              }
              pressed={item.rank_locked}
            />
          )}
          {draggable && onToggleQueueExcluded && item.rank != null && (
            <SheetRow
              icon={<HideIcon size={20} />}
              label={item.queue_excluded ? "待避を解除" : "順位を保持して待避"}
              note={
                item.queue_excluded
                  ? "保持した順位のままキューに戻します"
                  : "順位を残したままキューから隠します"
              }
              disabled={queueOpsDisabled}
              onClick={() => {
                onToggleQueueExcluded(item.id, !item.queue_excluded);
                setOpsOpen(false);
              }}
              ariaLabel={
                item.queue_excluded
                  ? `${item.title}の待避を解除`
                  : `${item.title}を待避する（順位は保持されます）`
              }
              pressed={item.queue_excluded}
            />
          )}
          {/* キューから外すはキュー行・キュー外行で共通の1行に
              一本化した（旧操作帯では両経路に同じボタンが重複して
              いた）。ラベルは §10.9 の確定形で、待避との違いが
              読めるよう「（順位を解除）」を添える。 */}
          {onSetQueueMembership && item.rank != null && (
            <SheetRow
              icon={<QueueOutIcon size={20} />}
              label="キューから外す（順位を解除）"
              note={
                removeFromQueueBlockedReason ??
                "順位を消してその他の案件へ戻します"
              }
              disabled={
                removeFromQueueBlockedReason != null || queueOpsDisabled
              }
              onClick={() => {
                onSetQueueMembership(item.id, false);
                setOpsOpen(false);
              }}
              ariaLabel={`${item.title}をキューから外す（順位は消えます）`}
            />
          )}
          {!draggable && onSetQueueMembership && item.rank == null && canAddToQueue && (
            <SheetRow
              icon={<QueueInIcon size={20} />}
              label="キューに追加"
              note="キューの末尾に追加します"
              disabled={queueOpsDisabled}
              onClick={() => {
                onSetQueueMembership(item.id, true);
                setOpsOpen(false);
              }}
              ariaLabel={`${item.title}をキューに追加`}
            />
          )}
      </ActionSheet>
      {expanded && !suppressInlineDetail && (
        <>
          {item.rank_restore_pending && item.rank == null && (
            <p className="px-3 pt-2 text-xs text-[var(--dim)]">
              配置できる状態になったら、編集の「キュー」に空いている順位を入力してください。
            </p>
          )}
          <QueueDetail
            item={item}
            now={now}
            onEdit={onEdit}
            alignHeader={Boolean(draggable && onMove)}
          />
        </>
      )}
    </li>
  );
}

/** 回帰テスト用に公開（queueRowC1_1904.test.ts で畳んだ行の
    描画を確認する）。 */
export const QueueRow = memo(QueueRowView, queueRowPropsEqual);

/** キューのスタッガーをこのセッションで既に出したかどうか。
    NowNext はタブ切り替えで再マウントされるため、コンポーネント
    の状態ではなくモジュール側に置き、「初回表示でのみ」を保証する。 */
let queueIntroPlayed = false;

/* ---- ドラッグ並べ替え（第4段階）の計算材料 ----
   DragGeom はドラッグ開始時に固定する幾何情報：掴んだ行の id、
   開始時のポインタ Y と最新 Y、開始時の表示順（startOrder）と
   各行の実測高さ（heights、行全体＝ヘッダー＋操作帯）と各スロット
   の直前の空き（slotGaps、行間と固定境界の帯を含む実測）。
   ドラッグ中の並び計算と transform はこの材料だけで行い、DOM の
   再実測はしない。幾何計算の本体は ./queueDragGeom（純粋関数、
   bun test 済み）。
   以前はヘッダーだけを測っていたため、操作帯を開いた行があると
   表示位置と保存位置がずれていた（subtask 1663、レビュー指摘1）。
   行内展開（詳細）を開いた行も、開始時に詳細を閉じてから実測
   する（閉じた後の高さで固定する。再レビュー指摘1、subtask
   1666）。
   空きは行ではなく並びの位置（スロット）にひもづける。固定境界
   の帯は、行が入れ替わっても固定ブロックの末尾という位置に
   残るため、空きを行と一緒に移動させるとプレビューと着地で
   位置がずれる（再レビュー2巡目の中指摘、subtask 1669）。 */
type QueueRankSnapshot = { id: number; rank: number; rank_locked: boolean }[];

type DragGeom = QueueDragGeomCore<SummaryItem> & {
  pointerId: number;
  expectedRankSnapshot: QueueRankSnapshot;
};

/** ドラッグ／ボタン並べ替えのプレビュー（キュー全体の一列分）。 */
type QueuePreview = {
  items: SummaryItem[];
  fullStartOrder: SummaryItem[];
  expectedRankSnapshot: QueueRankSnapshot;
  // 手動の並べ替えの学習・第1段階（item 139 subtask 963）：
  // ドラッグ／▲▼で動かした案件の id。保存時に moved_item_id
  // としてサーバーへ送り、学習イベントの記録対象を申告する。
  movedItemId: number;
};

function sameQueueOrder(a: SummaryItem[], b: SummaryItem[]): boolean {
  return a.length === b.length && a.every((row, index) => row.id === b[index]?.id);
}

function queueRankSnapshot(items: SummaryItem[]): QueueRankSnapshot {
  return items.flatMap(({ id, rank, rank_locked }) =>
    rank == null ? [] : [{ id, rank, rank_locked }],
  ).sort((a, b) => a.id - b.id);
}

function sameQueueRanks(snapshot: QueueRankSnapshot, items: SummaryItem[]): boolean {
  const current = queueRankSnapshot(items);
  return snapshot.length === current.length && snapshot.every((row, index) => {
    const fresh = current[index];
    return fresh?.id === row.id && fresh.rank === row.rank && fresh.rank_locked === row.rank_locked;
  });
}

/* ---- いま・次にやること ----
   構成は上から：
   1. キュー：キュー入り（順位つき）案件を全て（先頭も含む）同じ行形式で、
      表示順（作業中を先に、その後は消化順位順。subtask 964）の一列に
      並べる（subtask 612 で、item 139 ステップ2の「作業中／そのほか」
      ブロック分けを廃止）。順位（rank）そのものは書き換えず、順位番号
      の表示も保存されている rank のまま。作業中かどうかは行の発光と
      「● 作業中」バッジだけで区別する（QueueRow の sIsWorkingNow
      判定）。ハンドル（⠿）を掴んだドラッグと▲▼の並べ替えはキュー全体
      に対して効き、reorderItems で rank を並べ替える。作業はキューの
      上から順に進める前提。
   2. いま動いている人（peopleSlot）：キューの直下に差し込む
      （2026-11-18 本人指示。ページ末尾ではなく上から2番目）。
   3. 対応待ち／その他のキュー外案件：別のまとまりで簡素に。
   キューには「手を付ける実作業」だけが入る前提なので、キュー外案件を
   キューに混ぜない。
   レスポンシブ（第3段階）：lg 以上では 1 を左の主カラム、2・3 を
   右のサイドカラムに置く2カラム構成にする（DOM 順・スマホの積み
   順は従来どおり）。
   ※「今日の予定」（推定時刻ベースの予定一覧）は 2026-11-18 の本人
   指示で表示から外した。サーバー側の listTodayEntries とデータは
   残してあるので、戻したくなったら表示だけ復活できる。 */
function NowNext({
  items,
  now,
  onEdit,
  peopleSlot,
  workingAssignments,
  setQueueMembership,
  toggleQueueExcluded,
  queueOpsBusy,
  membershipErrorNotice,
  expandedId,
  onExpandedIdChange,
}: {
  items: SummaryItem[];
  now: Date;
  onEdit: (item: ItemScalars) => void;
  peopleSlot?: ReactNode;
  // 共通の作業状態（App の workingAssignments、第2ゲーム最終
  // 仕様の項目9）：キュー側の作業中件数（見出しの合計と行の
  // バッジ）は、タイル側と同じこの割り当て一覧から数える
  // （subtask 2107 のレビュー修正）。未指定なら従来どおり
  // live_subtasks の主担当数（sWorkingAssignmentCount）で数える。
  workingAssignments?: readonly WorkingAssignment[];
  // 展開行（詳細を開いている案件）の状態は App から受け取る
  // （段7-C-2、仕様 §10.11(b)）：NowNext はタブ切り替えで再
  // マウントされるため、内部 state だとタブ往復で開いていた
  // 詳細が閉じてしまう。キュー操作の状態と同じ方針で App に
  // 置く。
  expandedId: number | null;
  onExpandedIdChange: Dispatch<SetStateAction<number | null>>;
  // キュー操作（待避・追加・外す）の処理中状態・楽観的パッチ・
  // mutation は App 側にある（2026-11-22、item 195 再レビュー中2：
  // NowNext はタブ切り替えで再マウントされるため、ここに置くと
  // タブ往復で直列化が解除される）。App からコールバックと表示用
  // の状態を受け取る。
  setQueueMembership: (id: number, queued: boolean) => void;
  toggleQueueExcluded: (id: number, excluded: boolean) => void;
  queueOpsBusy: boolean;
  membershipErrorNotice: ReactNode;
}) {
  const queryClient = useQueryClient();
  // ワイド詳細列（stage 1）：幅が十分な時だけ詳細を右列に出す。
  // 選択は expandedId の一本で、行内展開と右列ペインが共用する。
  const wideDetail = useWideDetailPane();
  // 展開行の setter は props のものをそのまま使う（内部の
  // 呼び出しは従来どおり setExpandedId の名前で統一する）。
  const setExpandedId = onExpandedIdChange;
  // ドラッグ並べ替え（subtask 1842 でモードレス化）：段7-A-2／
  // subtask 1820 の「並べ替えモード」（見出しの点々トグルで
  // 入り、モード中だけ行のハンドルを出す方式）は、本人の指示で
  // 廃止した。行の左列のグリップ（グリリン、QueueRowView 側）を
  // 掴めば、そのままドラッグで並べ替えできる。▲▼（操作
  // シート）も従来どおり常時使える。
  // QueueRow の memo を効かせるため、コールバックは ID 受け取り＋
  // useCallback で安定させる（中身は ref 経由で最新の状態を読む）。
  const toggleRow = useCallback(
    (id: number) => setExpandedId((cur) => (cur === id ? null : id)),
    [],
  );
  // スタッガー（第3段階）：このセッションでキューを最初に表示した
  // 時だけ有効。モジュール側の記録（queueIntroPlayed）で、タブの
  // 切り替えによる再マウントでも二度は付けない。アニメーションが
  // 終わる頃（約1秒後）に introLive を下ろし、クラスを外す（見た目
  // は最終状態のまま変わらない）。
  const [introLive, setIntroLive] = useState<boolean>(
    () => !queueIntroPlayed,
  );
  useEffect(() => {
    if (!introLive) return;
    queueIntroPlayed = true;
    const t = window.setTimeout(() => setIntroLive(false), 1_000);
    return () => window.clearTimeout(t);
  }, [introLive]);

  /* キュー操作の楽観的反映（overlay）は App 側にある（2026-11-22、
     item 195 再レビュー中2）：NowNext はタブ切り替えで再マウント
     されるため、ここに置くとタブ往復で処理中状態とパッチが消える。
     App から overlay 適用済みの items を受け取るので、ここでは
     そのまま使う。 */
  const viewItems = items;

  /* -- 案件の仕分け -- */
  const openItems = viewItems.filter(
    (i) => effectiveStatus(i, now) !== "完了",
  );
  const byRank = (a: SummaryItem, b: SummaryItem): number =>
    compareByRank(a, b) ||
    (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999");
  // 完了・固定の案件も、順位と固定を保持したままキューに残る
  // （item 128）。それ以外の完了案件は従来どおりキューに出ない。
  const rankedAll = viewItems
    .filter(
      (i) =>
        i.rank != null &&
        (effectiveStatus(i, now) !== "完了" || i.rank_locked),
    )
    .sort((a, b) => compareByRank(a, b) || a.id - b.id);
  /* 転職活動の案件はキューの一列から分けて出す（2026-11-20 の
     本人の希望、subtask 675）：転職系・本人がやる系の案件を、
     みゅーちゃんの作業案件のキューとは別のまとまり（サイドの
     「転職活動」欄）で表示する。ドラッグ並べ替えや順位プレビューの
     対象は ranked（転職活動を除いた一列）だけになる。転職活動側の
     行は保存済みの順位番号をそのまま表示する。 */
  /* 表示順と消化順位の分離（2026-11-22、item 139 subtask 964、
     Codex先生への相談3）：rank は本人が決めた消化順のまま書き換え
     ない。表示だけ「作業中を先に（作業中同士は消化順位順）、その
     後は消化順位順」にする。順位番号の表示は保存されている rank の
     まま。作業が終われば isWorking が false になり、表示は元の消化
     順位に戻る。ドラッグ・▲▼・保存もこの表示順で動く：手動の並べ
     替えは消化順位そのものを変更するので、保存は表示順どおりに
     rank を振り直す。 */
  const ranked = queueDisplayItems(
    rankedAll.filter((i) => i.category !== "転職活動"),
    sIsWorkingNow,
  );
  const rankedCareer = rankedAll.filter((i) => i.category === "転職活動");
  /* メイン列に出ない固定行による境界（2026-11-21、再レビュー指摘
     対応）：転職活動の案件はメイン列（ranked）から除かれるため、
     その中に固定行があると、メイン列で隣り合う2行の間にも全順位
     の側では固定の境界が存在し、保存時にサーバーが拒否する。境界
     帯の表示・▲▼の可否・ドラッグの可動域は、この隠れた境界も
     含めて操作前に判定する。値は「その行の直下に隠れた固定境界が
     ある」メイン列の行 id の集合。表示順が作業中を先にした並びに
     なっても、固定行の直前にあるメイン案件の顔ぶれは変わらない
     ため、境界は表示順の k 番目の行の直後に置く（queueDisplayOrder
     の hiddenLockBoundaryAfterIds。subtask 964）。 */
  const hiddenLockBoundaryAfter = hiddenLockBoundaryAfterIds(
    ranked,
    rankedAll,
  );
  /* 順位なしの転職活動案件も転職活動欄で扱う（2026-11-20 の
     実画面確認での本人指摘、subtask 743）：guide39 では転職活動欄の
     対象が順位付き案件（rankedCareer）だけだったため、順位なしの
     転職活動案件（DAL 等）が「その他の案件」欄に混入していた。
     ここでは、その他欄に出ていたのと同じ条件（順位なし・ステータス
     なし・締切か開始予定日あり）の転職活動案件を転職活動欄側へ
     回す。対応待ちの転職活動案件は従来どおり対応待ち欄で扱い、
     順位なし案件を並べ替え対象には混ぜない（rankedAll／ranked は
     従来どおり順位付きだけなので、reorderItems の合体方式にも
     影響しない）。 */
  const unrankedCareer = openItems
    .filter(
      (i) =>
        i.rank == null &&
        i.category === "転職活動" &&
        effectiveStatus(i, now) === null &&
        (i.deadline != null || i.est_start_at != null),
    )
    .sort(byRank);
  const careerDisplay = [...rankedCareer, ...unrankedCareer].sort(byRank);
  /* -- キュー外案件の扱い --
     キュー内（ranked）は作業中でも仕分けせず、表示順（作業中を
     先に、その後は消化順位順）の一列のまま（subtask 612 の
     ブロック分け廃止は維持。subtask 964）。
     順位なし・対応待ちの案件をサイドに並べる「対応待ち」セク
     ションは重複整理（subtask 2011、三者一致1）で廃止した。
     到達手段はホーム上部の対応待ちエリアと一覧ビューが担う。
     「その他」は 2026-11-20 の本人の決定（subtask 675）で表示条件を
     絞った：順位なし・ステータスなしで、締切（deadline）か開始予定日
     （est_start_at）のどちらかが入っている案件だけを出す。着手予定の
     決まっていない案件や、結果待ちの案件はここには出さない。
     転職活動カテゴリは subtask 743 で除外した（転職活動欄で扱う）。
     置き場は重複整理（subtask 2011、本人決定 A案2）でサイドの
     別セクションからキューの並びの末尾へ統合した（見出しは付け
     ず、余白だけで区切る。識別は順位数字の有無が担う）。 */
  const noRankOther = openItems
    .filter(
      (i) =>
        i.rank == null &&
        i.category !== "転職活動" &&
        effectiveStatus(i, now) === null &&
        (i.deadline != null || i.est_start_at != null),
    )
    .sort(byRank);

  /* -- ドラッグ並べ替え（第4段階：ポインタイベント／ハンドルからのみ開始） --
     ハンドラは useCallback で安定させ、中身は ref 経由で最新の
     並びを読む（QueueRow の memo を効かせるため。第3段階）。
     - 追従と隙間：ドラッグ中、DOM の並びは開始時のまま固定し、見た目
       だけを transform で動かす。掴んだ行はポインタの移動量そのままに
       追従し、他の行は「掴んだ行を取り除いて挿入位置へ入れた並び」
       との差分だけずれ、210ms のスプリング寄りイージング
       （cubic-bezier(0.34, 1.3, 0.64, 1)）で詰める／広がる。空いた
       挿入位置がそのまま隙間として見える。行の高さはドラッグ開始時
       にヘッダー部分だけを実測して固定し、並び計算はその高さだけで
       行う（展開の開閉やポーリングで高さが変わっても計算は安定する）。
     - ドラッグ中にキュー順の顔ぶれが変わった場合は、
       最新の行を表示し、古いドラッグを取り消す。
     - 保存中は再取得までプレビューを表示する。保存に失敗した場合は
       プレビューを破棄して再取得し、エラーを表示する。 */
  const reducedMotion = usePrefersReducedMotion();
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const queueListRef = useRef<HTMLUListElement | null>(null);
  // 並べ替え FLIP（段7-C-1）の除外行：ドラッグ確定のコミットでは
  // プレビュー位置がそのまま確定位置になるため、関係行を一時的に
  // 除外して二重の動きを避ける（settleDraggedRow が登録する）。
  const queueFlipSkip = useRef<Set<string>>(new Set());
  const rowRefs = useRef(new Map<number, HTMLElement>());
  const pointerYInList = useCallback((clientY: number) =>
    clientY - (queueListRef.current?.getBoundingClientRect().top ?? 0), []);
  const dragGeomRef = useRef<DragGeom | null>(null);
  const previewRef = useRef<QueuePreview | null>(null);
  const reorderPendingRef = useRef(false);
  const [preview, setPreview] = useState<QueuePreview | null>(null);
  const [dragGeom, setDragGeom] = useState<DragGeom | null>(null);
  const [reorderError, setReorderError] = useState(false);
  // 再取得まで成功したかどうか（2026-11-21、再レビュー指摘対応）：
  // 「最新の順序を表示している」と案内するのは再取得が成功した
  // ときだけにし、失敗したときは表示が古い可能性を正直に出す。
  const [reorderErrorStale, setReorderErrorStale] = useState(false);
  const flagReorderError = useCallback(async () => {
    // 再取得の前後で dataUpdatedAt を比べ、「今回の再取得で実際に
    // 更新された」ことを確認できた場合だけ「最新」と言う
    // （2026-11-21、再々審査の低指摘）：オフライン等で再取得が保留
    // になると、TanStack Query では前回の status: "success" が残っ
    // たまま fetchStatus が "paused" になり得て、状態だけ見ると古
    // い一覧を「最新」と誤認する。対象は表示に使われている
    // （購読者がいる）クエリだけに絞る。
    const cache = queryClient.getQueryCache();
    const activeItemsQueries = () =>
      cache
        .findAll({ queryKey: ["items"] })
        .filter((q) => q.getObserversCount() > 0);
    const before = new Map(
      activeItemsQueries().map((q) => [q.queryHash, q.state.dataUpdatedAt]),
    );
    await queryClient.refetchQueries({ queryKey: ["items"] });
    const queries = activeItemsQueries();
    const refreshed =
      queries.length > 0 &&
      queries.every(
        (q) =>
          q.state.status === "success" &&
          q.state.fetchStatus !== "paused" &&
          q.state.dataUpdatedAt > (before.get(q.queryHash) ?? 0),
      );
    setReorderErrorStale(!refreshed);
    setReorderError(true);
  }, [queryClient]);
  const setQueuePreview = useCallback((next: QueuePreview | null) => {
    previewRef.current = next;
    setPreview(next);
  }, []);
  const clearDrag = useCallback(() => {
    dragGeomRef.current = null;
    setDragGeom(null);
  }, []);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const reorder = useMutation({
    mutationFn: (next: QueuePreview) => {
      // サーバー側の照合は順位を持つ全案件（転職活動を含む）が対象
      // なので、保存は全順序で送る。転職活動の案件は今の枠（位置）を
      // そのまま保ち、メイン列の枠にだけプレビューの新しい順序を
      // 流し込む（subtask 675 の分割表示に合わせた合体）。
      const fullStart = rankedAllRef.current;
      const mainIds = new Set(next.fullStartOrder.map((i) => i.id));
      let cursor = 0;
      const merged = fullStart.map((row) =>
        mainIds.has(row.id) ? next.items[cursor++]! : row,
      );
      return api.reorderItems({
        ordered_ids: merged.map((i) => i.id),
        expected_ordered_ids: fullStart.map((i) => i.id),
        expected_rank_snapshot: next.expectedRankSnapshot,
        // 手動の並べ替えの学習・第1段階（item 139 subtask 963）：
        // 動かした案件を申告する。サーバーはこの案件の移動だけを
        // 1イベントとして記録する。
        moved_item_id: next.movedItemId,
        // 手動の並べ替えの学習・第1段階（item 139 subtask 1004）：
        // 1回の並べ替え操作を一意に識別する ID。再送時は同じ ID で
        // 送り直すため、試行ごとに生成する。
        operation_id: crypto.randomUUID(),
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["items"] });
      setQueuePreview(null);
    },
    onError: () => {
      setQueuePreview(null);
      void flagReorderError();
    },
  });
  reorderPendingRef.current = reorder.isPending;
  const reorderMutateRef = useRef(reorder.mutate);
  reorderMutateRef.current = reorder.mutate;
  const savePreview = useCallback((next: QueuePreview) => {
    reorderPendingRef.current = true;
    setReorderError(false);
    setReorderErrorStale(false);
    reorderMutateRef.current(next);
  }, []);

  const rankedRef = useRef(ranked);
  rankedRef.current = ranked;
  const rankedAllRef = useRef(rankedAll);
  rankedAllRef.current = rankedAll;
  const hiddenLockBoundaryRef = useRef(hiddenLockBoundaryAfter);
  hiddenLockBoundaryRef.current = hiddenLockBoundaryAfter;
  const freshById = new Map(ranked.map((i) => [i.id, i]));
  // プレビューの顔ぶれと最新のキューが食い違うと、移動した案件が
  // 二重に出たり消えたりする。顔ぶれが変わった描画から直ちに
  // 最新順へ戻す。
  const validPreview =
    preview != null &&
    preview.items.length === ranked.length &&
    preview.fullStartOrder.length === ranked.length &&
    (dragGeom
      ? sameQueueRanks(preview.expectedRankSnapshot, items)
      : preview.fullStartOrder.every((row) => freshById.has(row.id))) &&
    preview.items.every((it) => freshById.has(it.id))
      ? preview
      : null;
  useEffect(() => {
    if (dragGeom && !validPreview) {
      clearDrag();
      setQueuePreview(null);
      void flagReorderError();
    }
  }, [dragGeom, validPreview, clearDrag, setQueuePreview, flagReorderError]);

  const renderedDrag = validPreview ? dragGeom : null;
  const displayOrder = validPreview
    ? validPreview.items.map((row) => freshById.get(row.id)!)
    : ranked;
  // reorderItems assigns dense ranks. A preview that has returned to its
  // original order will not save, so it should still show the stored ranks.
  const orderChanged = validPreview != null &&
    !sameQueueOrder(validPreview.items, validPreview.fullStartOrder);
  // プレビューの番号と境界は、保存に送る全順位へ合成した順序から計算
  // する（2026-11-21、再々審査の中指摘）：メイン列だけ（ranked）で
  // 番号を振ると、転職活動欄へ分かれた固定行（メイン列では見えない）
  // の分だけ番号がずれ、固定2位の後ろの行が一時的に2位・3位と表示
  // されていた。境界帯も移動前の行IDにひもづいていた。ここでは保存
  // 時（reorder の mutationFn）とまったく同じ合体（全順位の枠にメ
  // イン列の新順序を流し込む）を行い、その合成順に対してサーバー
  // （saveRankOrder）と同じ規則で番号を振り直す：固定行は自分の番
  // 号を保持し、その直後から詰める。あわせて、メイン列の隣り合う
  // 2行の間に隠れた固定行が挟まる位置（境界）も合成順から導く。
  const mergedPreview = (() => {
    if (!validPreview || !orderChanged) return null;
    const mainIds = new Set(validPreview.fullStartOrder.map((i) => i.id));
    let fill = 0;
    const merged = rankedAll.map((row) =>
      mainIds.has(row.id) ? validPreview.items[fill++]! : row,
    );
    const rankById = new Map<number, number | null>();
    const boundaryAfter = new Set<number>();
    let rankCursor = 1;
    let lastMainId: number | null = null;
    let hiddenLockedBetween = false;
    for (const row of merged) {
      if (row.rank_locked && row.rank != null) {
        rankById.set(row.id, row.rank);
        rankCursor = row.rank + 1;
      } else {
        rankById.set(row.id, rankCursor++);
      }
      if (mainIds.has(row.id)) {
        if (lastMainId != null && hiddenLockedBetween) {
          boundaryAfter.add(lastMainId);
        }
        lastMainId = row.id;
        hiddenLockedBetween = false;
      } else if (row.rank_locked) {
        hiddenLockedBetween = true;
      }
    }
    return { rankById, boundaryAfter };
  })();
  // 固定行の次はその番号の直後から詰める。固定の手前には欠番が残り得る。
  const previewRankById = new Map<number, number | null>();
  if (!orderChanged) {
    for (const row of displayOrder) {
      previewRankById.set(row.id, row.rank);
    }
  } else if (mergedPreview) {
    for (const row of displayOrder) {
      previewRankById.set(
        row.id,
        mergedPreview.rankById.get(row.id) ?? row.rank,
      );
    }
  } else {
    let cursor = 1;
    for (const row of displayOrder) {
      if (row.rank_locked && row.rank != null) {
        previewRankById.set(row.id, row.rank);
        cursor = row.rank + 1;
      } else {
        previewRankById.set(row.id, cursor++);
      }
    }
  }
  // 境界帯・▲▼の可否に使う「隠れた固定境界」：プレビュー表示中
  // （ドラッグ中を除く）は合成順から導いた境界を使い、移動前の隣接
  // 関係に引きずられないようにする。ドラッグ中は DOM の並びが開始
  // 時のまま固定されるため、開始時の境界のままにする。
  const effectiveHiddenBoundaryAfter =
    !renderedDrag && mergedPreview
      ? mergedPreview.boundaryAfter
      : hiddenLockBoundaryAfter;
  // 一列表示の行（subtask 612）：ドラッグ中は DOM の並びを開始時の
  // 順序に固定し、見た目だけ transform で動かす（従来どおり）。
  const renderedRows = (
    renderedDrag
      ? renderedDrag.startOrder.map((row) => freshById.get(row.id)!)
      : displayOrder
  ).map((item, displayIndex) => ({ item, displayIndex }));

  // 並べ替え時の FLIP（段7-C-1、仕様 §10.15 の 7C-4）：▲▼や
  // ポーリングで順位が変わった時、行が新しい位置へ滑らかに
  // 移る。ドラッグ中は renderedRows が開始順に固定されるため
  // 発火せず、ドラッグ確定のコミットは queueFlipSkip で除外
  // される（吸着アニメーションと二重にしない）。
  const queueFlipRef = useFlipList(
    renderedRows.map((r) => r.item.id).join(","),
    queueFlipSkip,
  );

  // ドロップ／キャンセル時に、ポインタ追従していた行を確定位置の
  // スロットへ滑らかに吸着させる（WAAPI、180ms）。transform の
  // インライン指定は React 側で外れるが、WAAPI のアニメーションは
  // それより上に合成されるため、吸着だけが独立して再生される。
  const settleDraggedRow = useCallback((
    geom: DragGeom,
    landedOrder: SummaryItem[],
  ) => {
    // この確定コミットでは FLIP（段7-C-1）を重ねない：関係行を
    // 除外登録しておく（除外は直後のレイアウト効果で消費され、
    // 少し後に掃除する）。
    const skipIds = new Set<string>();
    for (const row of geom.startOrder) skipIds.add(String(row.id));
    for (const row of landedOrder) skipIds.add(String(row.id));
    skipIds.forEach((id) => queueFlipSkip.current.add(id));
    window.setTimeout(() => {
      skipIds.forEach((id) => queueFlipSkip.current.delete(id));
    }, 600);
    if (reducedMotionRef.current) return;
    const el = rowRefs.current.get(geom.id);
    if (!el) return;
    const visualTop =
      queueTopInOrder(geom.startOrder, geom.heights, geom.slotGaps, geom.id) +
      queueDragDelta(geom);
    const slotTop = queueTopInOrder(landedOrder, geom.heights, geom.slotGaps, geom.id);
    const fromY = visualTop - slotTop;
    if (fromY === 0) return;
    el.animate(
      [
        { transform: `translateY(${fromY}px)` },
        { transform: "translateY(0px)" },
      ],
      { duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
  }, []);

  const commitDrag = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const geom = dragGeomRef.current;
    if (!geom || e.pointerId !== geom.pointerId) return;
    clearDrag();
    if (!sameQueueRanks(geom.expectedRankSnapshot, itemsRef.current)) {
      setQueuePreview(null);
      void flagReorderError();
      return;
    }
    const finalGeom = { ...geom, currentY: pointerYInList(e.clientY) };
    const items = queueOrderAtPointer(finalGeom);
    settleDraggedRow(finalGeom, items);
    if (sameQueueOrder(geom.startOrder, items)) {
      setQueuePreview(null);
      return;
    }
    const pending = {
      items,
      fullStartOrder: geom.startOrder,
      expectedRankSnapshot: geom.expectedRankSnapshot,
      movedItemId: geom.id,
    };
    setQueuePreview(pending);
    savePreview(pending);
  }, [clearDrag, pointerYInList, savePreview, setQueuePreview, settleDraggedRow, flagReorderError]);
  const cancelDrag = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const geom = dragGeomRef.current;
    if (!geom || e.pointerId !== geom.pointerId) return;
    settleDraggedRow(geom, geom.startOrder);
    clearDrag();
    setQueuePreview(null);
  }, [clearDrag, setQueuePreview, settleDraggedRow]);
  const onHandlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, id: number) => {
      if (reorderPendingRef.current || dragGeomRef.current) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const base = rankedRef.current;
      const index = base.findIndex((row) => row.id === id);
      if (base.length < 2 || index < 0 || base[index]?.rank_locked) return;
      // 詳細（行内展開）を開いたまま実測すると、開始直後に詳細が
      // 閉じて行高が変わり、実測した高さ・空きと実際の並びがずれる
      // （再レビュー指摘1）。詳細を閉じる更新を flushSync で先に
      // 同期反映してから実測する。ワイド幅では詳細は右列ペイン側
      // で行高に影響しないが、従来どおり閉じる挙動は揃える。
      flushSync(() => {
        setExpandedId(null);
      });
      // 行全体（ヘッダー＋開いている操作帯）と、各位置（スロット）
      // の直前の空き（行間＋固定境界の帯）を実測する。操作帯は
      // ドラッグ中も開いたまま残るため、ヘッダーだけで測ると表示
      // 位置と保存位置がずれる（subtask 1663、レビュー指摘1）。
      // 空きは連続する行同士の矩形の差から取るので、境界帯も自然
      // に含まれる。空きは行ではなくスロットにひもづける（帯は
      // 行が入れ替わってもその位置に残る。再レビュー2巡目の中
      // 指摘、subtask 1669）。
      const heights = new Map<number, number>();
      const slotGaps: number[] = [];
      let prevBottom: number | null = null;
      for (const row of base) {
        const el = rowRefs.current.get(row.id);
        if (!el) return;
        const rect = el.getBoundingClientRect();
        if (rect.height <= 0) return;
        heights.set(row.id, rect.height);
        slotGaps.push(
          prevBottom == null ? 0 : Math.max(0, rect.top - prevBottom),
        );
        prevBottom = rect.bottom;
      }
      const originalTop = queueTopInOrder(base, heights, slotGaps, id);
      // 掴んだ行全体を固定行の内側に収め、見た目と保存順の境界をそろえる。
      // 固定の境界は、メイン列に見えている固定行だけでなく、転職
      // 活動欄へ分かれた固定行（メイン列では隣接行の間に隠れる）も
      // 含めて判定する（2026-11-21、再レビュー指摘対応）。
      const hiddenBoundary = hiddenLockBoundaryRef.current;
      // 上方向の可動域は純粋関数で決める（queueDragGeom.ts）。
      // 帯は固定ブロックの末尾にあるため、上限は固定行の下端
      // ではなく帯の直後の最初の移動可能な行の上端にする
      // （visual5、Codex 確認レビュー指摘）。固定行の下端まで
      // 許すと、掴んだ行の上端が帯の上端と同じ高さになって
      // 帯に重なった。
      const { firstPosition, minDelta } = queueUpwardLimit({
        order: base,
        heights,
        slotGaps,
        index,
        isLocked: (row) => row.rank_locked,
        hasHiddenBoundary: (row) => hiddenBoundary.has(row.id),
      });
      let lastPosition = base.length - 1;
      let maxDelta = Infinity;
      for (let j = index + 1; j < base.length; j++) {
        if (base[j]!.rank_locked) {
          lastPosition = j - 1;
          maxDelta =
            queueTopInOrder(base, heights, slotGaps, base[j]!.id) -
            heights.get(id)! -
            originalTop;
          break;
        }
        if (hiddenBoundary.has(base[j - 1]!.id)) {
          lastPosition = j - 1;
          maxDelta =
            queueTopInOrder(base, heights, slotGaps, base[j]!.id) -
            heights.get(id)! -
            originalTop;
          break;
        }
      }
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const y = pointerYInList(e.clientY);
      const geom: DragGeom = {
        id,
        pointerId: e.pointerId,
        startY: y,
        currentY: y,
        minDelta,
        maxDelta,
        firstPosition,
        lastPosition,
        heights,
        slotGaps,
        startOrder: base,
        expectedRankSnapshot: queueRankSnapshot(itemsRef.current),
      };
      dragGeomRef.current = geom;
      setDragGeom(geom);
      setQueuePreview({
        items: base,
        fullStartOrder: base,
        expectedRankSnapshot: geom.expectedRankSnapshot,
        movedItemId: id,
      });
      // 詳細（行内展開）は計測前に閉じ済み（上の flushSync）。
      setIntroLive(false);
      setReorderError(false);
      setReorderErrorStale(false);
    },
    [pointerYInList, setQueuePreview],
  );
  const onHandlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const geom = dragGeomRef.current;
      const current = previewRef.current;
      if (!geom || !current || e.pointerId !== geom.pointerId) return;
      const y = pointerYInList(e.clientY);
      if (y === geom.currentY) return;
      const nextGeom = { ...geom, currentY: y };
      dragGeomRef.current = nextGeom;
      setDragGeom(nextGeom);
      const items = queueOrderAtPointer(nextGeom);
      if (!sameQueueOrder(items, current.items)) {
        setQueuePreview({ ...current, items });
      }
    },
    [pointerYInList, setQueuePreview],
  );
  const moveByButton = useCallback(
    (id: number, direction: "up" | "down") => {
      if (reorderPendingRef.current || dragGeomRef.current) return;
      const fullStartOrder = rankedRef.current;
      const idx = fullStartOrder.findIndex((i) => i.id === id);
      const swap = direction === "up" ? idx - 1 : idx + 1;
      if (idx === -1 || swap < 0 || swap >= fullStartOrder.length) return;
      // 固定中の行とは入れ替えない（item 128）。
      if (
        fullStartOrder[idx]?.rank_locked ||
        fullStartOrder[swap]?.rank_locked
      ) {
        return;
      }
      // メイン列に出ない固定行（転職活動欄の固定行）を挟んだ入れ
      // 替えも、保存時にサーバーが拒否するので操作前に止める
      // （2026-11-21、再レビュー指摘対応）。
      if (
        direction === "up"
          ? hiddenLockBoundaryRef.current.has(fullStartOrder[swap]!.id)
          : hiddenLockBoundaryRef.current.has(fullStartOrder[idx]!.id)
      ) {
        return;
      }
      const next = [...fullStartOrder];
      [next[idx], next[swap]] = [next[swap]!, next[idx]!];
      const pending = {
        items: next,
        fullStartOrder,
        expectedRankSnapshot: queueRankSnapshot(itemsRef.current),
        movedItemId: id,
      };
      setIntroLive(false);
      setQueuePreview(pending);
      savePreview(pending);
    },
    [savePreview, setQueuePreview],
  );
  /* -- 順位の固定／解除（item 128） -- */
  const [lockError, setLockError] = useState(false);
  const rankLock = useMutation({
    mutationFn: (args: { id: number; locked: boolean; expected_rank: number }) =>
      api.setItemRankLock(args),
    onSuccess: async () => {
      setLockError(false);
      await queryClient.invalidateQueries({ queryKey: ["items"] });
    },
    onError: () => {
      setLockError(true);
      return queryClient.invalidateQueries({ queryKey: ["items"] });
    },
  });
  const rankLockMutateRef = useRef(rankLock.mutate);
  rankLockMutateRef.current = rankLock.mutate;
  const toggleRankLock = useCallback((id: number, locked: boolean, expectedRank: number) => {
    rankLockMutateRef.current({ id, locked, expected_rank: expectedRank });
  }, []);


  const setRowRef = useCallback(
    (id: number, el: HTMLElement | null) => {
      if (el) rowRefs.current.set(id, el);
      else rowRefs.current.delete(id);
    },
    [],
  );

  // 作業中件数（案件ごと）。rowList が描画時に参照するため、
  // rowList の定義（と、それを呼ぶ otherRows）より前に初期化
  // する。後方に置くと、初期化前に rowList 経由で触れて TDZ
  // （Cannot access before initialization）で画面全体が落ちる。
  const linkedAssignCountByItem = useMemo(
    () =>
      workingAssignments != null
        ? linkedAssignmentCountByItem(workingAssignments)
        : null,
    [workingAssignments],
  );

  const rowList = (list: SummaryItem[]) => (
    <ul className="space-y-2">
      {list.map((item) => (
        <QueueRow
          key={item.id}
          item={item}
          now={now}
          expanded={expandedId === item.id}
          onToggle={toggleRow}
          onEdit={onEdit}
          onSetQueueMembership={setQueueMembership}
          queueOpsDisabled={queueOpsBusy}
          suppressInlineDetail={wideDetail}
          workingAssignCountOverride={linkedAssignCountByItem?.get(item.id)}
        />
      ))}
    </ul>
  );

  /* その他の案件の行（重複整理 subtask 2011、本人決定 A案2）：
     旧来はサイドの「その他の案件」セクションに出していたが、
     キューの並びの末尾へ統合した。見出しは付けず、置く場所側で
     余白だけを空けて区切る。順位数字が無いことでキュー外と
     分かる（QueueRow は rank=null の案件に数字を出さない）。 */
  const otherRows = noRankOther.length > 0 ? rowList(noRankOther) : null;

  // 作業中件数は割り当て単位（案件×担当者）で数え、「いま動いて
  // いる人」の作業中カード枚数と一致させる（2026-11-19、レビュー
  // 指摘1）。数える母集団は順位の有無にかかわらず未完了の全案件
  // （openItems）：順位なしの対応待ち案件は着手しても順位が付かな
  // い（サーバー側の規則）ため、順位付きだけを数えると人物欄（全
  // 案件から集計）とズレる（2026-11-19、再審査指摘1）。定義を両側
  // で完全に一致させる。キュー見出しの表示と空状態の出し分けにも
  // この件数を使う（再々審査指摘2）：順位付き案件が0件でも、順位
  // なし案件だけが作業中なら見出しに作業中件数を出し、「作業は
  // ありません」とは表示しない。
  // 数え方（subtask 2107 のレビュー修正、2026-12-02）：共通状態
  // （workingAssignments）が渡されていれば、案件ごとの件数は
  // linkedAssignmentCountByItem（開始記録に裏付けられた割り当て
  // 数、プレゼンス経由の参加者を含む）から引く。共通状態の対象
  // 外の案件（非表示で人物欄の集計から外れている案件など）は、
  // 従来どおり sWorkingAssignmentCount で数える。
  // （linkedAssignCountByItem の実体は rowList の定義前に置く：
  // rowList が描画時に参照するため。）
  const assignmentCountFor = (item: SummaryItem): number =>
    linkedAssignCountByItem?.get(item.id) ?? sWorkingAssignmentCount(item);
  const workingAssignmentTotal = openItems.reduce(
    (acc, i) => acc + assignmentCountFor(i),
    0,
  );

  const hasAside =
    Boolean(peopleSlot) || careerDisplay.length > 0;

  /* 次に着手できる案件（stage 1）：表示順（ranked は作業中を先に
     した並び）の中で、ステータスなし（キュー内の通常案件）かつ作業中でなく、
     サーバーの作業可能性（work_availability）で着手できると判定され
     たサブタスクを持つ最も上位の1件。対応待ち・結果待ち・完了・作業
     中の案件と、未来予定しかない案件は「いま着手できる」対象ではな
     いので飛ばす。画面の独自判定ではなくサーバーの work_availability
     を使う（2026-11-21、第3回再審査 中5）：独自判定では、ひろむ担
     当の未開始作業だけの案件にも「次に着手」が付いてしまい、サーバー
     が blocked と分類する作業可能性と食い違っていた。行内の印は
     QueueRow の isNextCandidate が出す。 */
  const nextCandidateId =
    ranked.find(
      (i) =>
        effectiveStatus(i, now) === null &&
        !sIsWorkingNow(i) &&
        // 第5回向け指摘4（2026-11-21）：候補はサーバー分類の
        // reason === "ready"（未着手で今すぐ開始できる）を持つ案件
        // だけにする。has_startable は開始済み・未完了
        // （already_started、中断中を含む）も含むため、中断中の
        // サブタスクしかない案件が「次に着手」を取ってしまった。
        (i.work_availability?.subtasks ?? []).some(
          (s) => s.reason === "ready",
        ),
    )?.id ?? null;

  /* ワイド詳細列に出す選択中の案件。キュー・転職活動・キュー外の
     どの行から選んでも同じ expandedId で引く（選択は一本化）。 */
  const selectedItem =
    wideDetail && expandedId != null
      ? (viewItems.find((i) => i.id === expandedId) ?? null)
      : null;

  return (
    <section aria-label="いま・次にやること" className="mb-7">
      {/* レスポンシブ（stage 1 で組み替え）：lg 以上ではキュー一覧
          （左・主カラム）と右カラム（選択中案件の詳細ペイン＋サイド）
          の2カラムにする。二列の条件は幅そのもの（主列 340px＋
          詳細列 360px＋余白が読める 1024px 以上、useWideDetailPane
          と一致）。スマホ幅では従来どおりキュー → サイドの順に
          1カラムで積み、詳細は行内に展開する（DOM 順は同じで、
          一覧のデータと行コンポーネントは単一のまま）。 */}
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(360px,430px)] lg:items-start lg:gap-8">
      {/* キュー：先頭も含め全て同じ行形式。掴んで並べ替え。
          rank 順の一列で出し、作業中かどうかは行の発光とバッジ
          だけで区別する（subtask 612）。ブロック分けの小見出しは
          付けない。 */}
      {ranked.length > 0 ? (
        <div className="min-w-0">
          {/* 段5（§8.5、subtask 1797）：見出しの長い説明文は ⓘ の
              説明シートへ移し、見出しには件数だけを残す（「キュー
              ◯件」は要約帯から外した分を引き続きここに置く。§6.1）。
              外す／待避の詳しい説明は行の操作シート側にもある。 */}
          {/* 【見出し整理・subtask 2005／2007、2026-11-30 本人
              訂正】「キュー」の見出し文字は付けない。件数の情報と
              ⓘ（キューの見方）だけを小さい行に残し、区切りは
              余白と行の面で分かる形にする。subtask 1842 で見出し
              左の点々トグルは廃止済み。 */}
          <div className="mb-2 flex flex-wrap items-center gap-x-1">
            <span className="ml-1 text-xs font-medium text-[var(--dim)]">
              全{ranked.length}件
              {workingAssignmentTotal > 0
                ? `・作業中 ${workingAssignmentTotal}件`
                : ""}
            </span>
            <InfoButton
              label="キューの見方・操作の説明を開く"
              title="キューの見方"
              lines={[
                "順位の上から順に取りかかる並びです。",
                "行をタップすると詳細が開きます。",
                "前へ／後ろへ・固定・待避・キューから外すは、行の「…」の操作シートからできます。",
                "ドラッグでの並べ替えは、行の左端の点々（グリップ）を掴んでそのまま動かせます。",
                "行の進捗バーは代表サブタスクの進み具合です。件数や進捗の記録がないときは、着手や実働時間をもとにした目安を表示します。",
              ]}
            />
          </div>
          <ul
            ref={(el) => {
              queueListRef.current = el;
              queueFlipRef.current = el;
            }}
            className="vis-queue-sheet"
          >
            {renderedRows.map(({ item, displayIndex }) => {
              // ドラッグ中の視覚オフセット（第4段階）：掴んだ行は
              // ポインタ移動量そのまま、他の行はプレビュー並びとの
              // 差分。順位番号はプレビュー全体順（previewRankById）
              // で出す。
              let dragY: number | undefined;
              let dragTransition = false;
              if (renderedDrag) {
                if (item.id === renderedDrag.id) {
                  dragY = queueDragDelta(renderedDrag);
                } else if (validPreview) {
                  dragY =
                    queueTopInOrder(
                      validPreview.items,
                      renderedDrag.heights,
                      renderedDrag.slotGaps,
                      item.id,
                    ) -
                    queueTopInOrder(
                      renderedDrag.startOrder,
                      renderedDrag.heights,
                      renderedDrag.slotGaps,
                      item.id,
                    );
                  dragTransition = !reducedMotion;
                }
              }
              // 固定の境界（stage 1）：固定行に接する行間は、ドラッグ
              // でも▲▼でも越えられない。そのことを操作前に行間の帯で
              // 示す（ドラッグ中も開始時の並びのまま帯は残る）。プレ
              // ビュー表示中は、合成順から導いた境界
              // （effectiveHiddenBoundaryAfter）で位置を決める
              // （2026-11-21、再々審査の中指摘）。
              // 帯は固定中ブロックの末尾に1本だけ出す（2026-11-21、
              // subtask 888、本人指摘）：連続する固定行のあいだや
              // 固定ブロックの先頭には出さない。固定行の直後に固定
              // でない行が来るときだけ、その行の直前に帯を置く。
              // 固定ブロックが一覧の末尾にある場合は、後ろに行が
              // ないので帯は出ない。転職活動欄の固定行による隠れた
              // 境界も、固定ブロックの末尾として同じ扱いにする。
              const prevRow = renderedRows[displayIndex - 1]?.item;
              const lockBoundary =
                prevRow != null &&
                !item.rank_locked &&
                (prevRow.rank_locked ||
                  effectiveHiddenBoundaryAfter.has(prevRow.id));
              return (
                <Fragment key={item.id}>
                {lockBoundary && (
                  /* subtask 2113（2026-12-01 本人✅承認）：太いピル帯
                     （--accent の地＋文字）はやめ、1px ヘアライン＋
                     小さな鍵アイコン＋控えめな注記を地に直接置く形へ。
                     固定まわりは色相を持たせず --dim 系の無彩色に寄せる。 */
                  <li
                    aria-hidden="true"
                    className="flex items-center gap-2 px-3 py-0.5"
                    style={{ color: "var(--dim)" }}
                  >
                    <span
                      className="h-px flex-1"
                      style={{ background: "var(--border)" }}
                    />
                    <RankLockIcon locked size={11} />
                    <span className="text-[10px]">
                      固定の境界 — この線はドラッグ／▲▼では越えられません
                    </span>
                    <span
                      className="h-px flex-1"
                      style={{ background: "var(--border)" }}
                    />
                  </li>
                )}
                <QueueRow
                  item={item}
                  now={now}
                  expanded={expandedId === item.id}
                  onToggle={toggleRow}
                  onEdit={onEdit}
                  displayRank={previewRankById.get(item.id) ?? undefined}
                  isNextCandidate={item.id === nextCandidateId}
                  suppressInlineDetail={wideDetail}
                  workingAssignCountOverride={linkedAssignCountByItem?.get(item.id)}
                  inSheet
                  draggable
                  isDragging={renderedDrag?.id === item.id}
                  dragY={dragY}
                  dragTransition={dragTransition}
                  introIndex={
                    introLive && displayIndex < 6
                      ? displayIndex
                      : undefined
                  }
                  onMove={moveByButton}
                  onToggleRankLock={toggleRankLock}
                  onToggleQueueExcluded={toggleQueueExcluded}
                  onSetQueueMembership={setQueueMembership}
                  queueOpsDisabled={queueOpsBusy}
                  moveUpDisabled={
                    displayIndex === 0 ||
                    item.rank_locked ||
                    (displayOrder[displayIndex - 1]?.rank_locked ??
                      false) ||
                    (displayOrder[displayIndex - 1] != null &&
                      effectiveHiddenBoundaryAfter.has(
                        displayOrder[displayIndex - 1]!.id,
                      ))
                  }
                  moveDownDisabled={
                    displayIndex === ranked.length - 1 ||
                    item.rank_locked ||
                    (displayOrder[displayIndex + 1]?.rank_locked ??
                      false) ||
                    effectiveHiddenBoundaryAfter.has(item.id)
                  }
                  moveUpBlockedByLock={Boolean(
                    item.rank_locked ||
                      displayOrder[displayIndex - 1]?.rank_locked ||
                      (displayOrder[displayIndex - 1] != null &&
                        effectiveHiddenBoundaryAfter.has(
                          displayOrder[displayIndex - 1]!.id,
                        )),
                  )}
                  moveDownBlockedByLock={Boolean(
                    item.rank_locked ||
                      displayOrder[displayIndex + 1]?.rank_locked ||
                      effectiveHiddenBoundaryAfter.has(item.id),
                  )}
                  onHandlePointerDown={onHandlePointerDown}
                  onHandlePointerMove={onHandlePointerMove}
                  onHandlePointerUp={commitDrag}
                  onHandlePointerCancel={cancelDrag}
                  rowRef={setRowRef}
                />
                </Fragment>
              );
            })}
          </ul>
          {reorder.isPending && (
            <p className="mt-1.5 text-xs text-[var(--dim)]" role="status">
              キューを保存中…
            </p>
          )}
          {reorderError && !reorder.isPending && (
            <p
              className="mt-1.5 text-xs font-bold"
              style={{ color: "var(--prio-high)" }}
              role="alert"
            >
              {reorderErrorStale
                ? "並べ替えを保存できませんでした（ほかの更新と競合した可能性があります）。最新の順序を取得できなかったため、いま表示している順序は古い可能性があります。通信が回復したら読み直してください。"
                : "並べ替えを保存できませんでした（ほかの更新と競合した可能性があります）。いま表示しているのは保存されている最新の順序です。この順序からやり直してください。"}
            </p>
          )}
          {lockError && (
            <p
              className="mt-1.5 text-xs font-bold"
              style={{ color: "var(--prio-high)" }}
              role="alert"
            >
              順位の固定／解除を保存できませんでした。最新の状態でやり直してください。
            </p>
          )}
          {membershipErrorNotice}
          {/* その他の案件はキューの末尾に続ける（A案2）。区切り
              は見出しではなく余白だけ。 */}
          {otherRows && <div className="mt-6">{otherRows}</div>}
        </div>
      ) : workingAssignmentTotal > 0 ? (
        // 順位付き案件は無いが、順位なし案件だけが作業中の状態
        // （2026-11-19、再々審査指摘2）：作業中件数を人物欄と
        // 一致させる。行のリストは無いので並べ替え等の案内は
        // 付けない。「作業はありません」の空状態は、作業中の
        // 割り当てが本当に無いときだけ出す。
        <div className="min-w-0">
          {/* 【見出し整理・subtask 2005／2007】「キュー」の見出し
              文字は付けない。作業中件数の情報だけを残す。 */}
          <p className="mb-2 text-xs font-medium text-[var(--dim)]">
            作業中 {workingAssignmentTotal}件
          </p>
          {otherRows && <div className="mt-6">{otherRows}</div>}
        </div>
      ) : otherRows ? (
        // キューは空でも、その他の案件があればその行だけを出す
        // （空状態の文言と並べない）。
        <div className="min-w-0">{otherRows}</div>
      ) : (
        <p className="rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] p-4 text-base text-[var(--dim)]">
          いま手を付けている作業はありません。
        </p>
      )}

      {/* サイド：いま動いている人（キューの直下に差し込む peopleSlot）
          → 転職活動の順。スマホではキューの下に積まれ、lg では
          右カラムになる。PeopleStrip 自身の mb-6 は間隔
          （space-y-6）と二重になるので打ち消す。 */}
      {(wideDetail || hasAside) && (
        <div className="mt-6 min-w-0 space-y-6 lg:mt-0">
          {/* 詳細ペイン（stage 1、ワイドのみ）：選択中の案件の詳細を
              右列に出す。行を選び直しても一覧（左列）は一切動かない
              ので、スクロール位置は保たれる。詳細の中身はスマホの
              行内展開と同じ QueueDetail で、サブタスクの操作・着手・
              編集まで一覧との往復なしにここで完結する。ペイン自体が
              長い場合はペイン内をスクロールする。
              【2026-11-21、subtask 867 で sticky を廃止】以前は
              lg:sticky で画面内に残そうとしたが、ペインとサイド欄は
              同じ右カラムの通常フローに積まれているため、ページを
              スクロールすると stuck したペインの表示箱が下のサイド欄
              （いま動いている人）へ滑り込んで重なった（本人の実画面
              で確認）。右カラム内では通常フローの積み重ねを基本とし、
              sticky は使わない。 */}
          {wideDetail && (
            <section
              aria-label="選択中の案件の詳細"
              className="rounded-[var(--radius-md)] border border-transparent bg-[var(--surface)] pb-[calc(52px+max(12px,env(safe-area-inset-bottom,0px)))] shadow-[var(--sheet-shadow)] lg:max-h-[calc(100vh-1.5rem)] lg:overflow-y-auto"
            >
              {selectedItem ? (
                <>
                  {/* ペイン独自の見出し（順位52px＋案件名＋状態ラベル）
                      は段7-A-4 で廃し、QueueDetail 先頭の共通詳細
                      ヘッダー（ItemDetailHeader）へ一本化した。
                      閉じるボタンと「固定中」表示もヘッダー側が担う。 */}
                  {selectedItem.rank_restore_pending &&
                    selectedItem.rank == null && (
                      <p className="px-3 pt-2 text-xs text-[var(--dim)]">
                        配置できる状態になったら、編集の「キュー」に空いている順位を入力してください。
                      </p>
                    )}
                  {/* 詳細の切り替えにだけ入場の動きを付ける
                      （段7-C-1）。key は案件 ID で、ポーリング
                      更新では再実行しない。ヘッダーのレイアウト
                      自体は sub 1821 の範囲なので触らない。 */}
                  <div key={selectedItem.id} className="vis-screen-enter">
                    <QueueDetail
                      item={selectedItem}
                      now={now}
                      onEdit={onEdit}
                      onClose={() => setExpandedId(null)}
                    />
                  </div>
                </>
              ) : (
                <p className="px-4 py-5 text-sm leading-relaxed text-[var(--dim)]">
                  キューから案件を選ぶと、ここに詳細（サブタスクと操作）が表示されます。
                </p>
              )}
            </section>
          )}
          {hasAside && (
            <>
          {peopleSlot && <div className="[&>section]:mb-0">{peopleSlot}</div>}

          {/* 転職活動：キューの一列とは別のまとまり（subtask 675）。
              順位は保持したまま、サイドに簡素な行で出す。並べ替えは
              メイン列側の保存に合体されるため、ここの行は掴めない。 */}
          {careerDisplay.length > 0 && (
            <div>
              <h2 className="mb-2 text-xl font-extrabold tracking-tight text-[var(--text)]">
                転職活動
                <span className="ml-2 text-xs font-medium text-[var(--dim)]">
                  キューとは別枠 {careerDisplay.length}件
                </span>
              </h2>
              {membershipErrorNotice}
              {rowList(careerDisplay)}
            </div>
          )}

          {/* キュー外の「対応待ち」セクションと「その他の案件」
              セクションは重複整理（subtask 2011）で廃止した。
              対応待ち案件は上部の対応待ちエリアと一覧ビューから、
              その他の案件はキューの並びの末尾（主カラム側）から
              辿れる。 */}
            </>
          )}
        </div>
      )}
      </div>
    </section>
  );
}

/* ---- 最近の動き（実際の更新記録） ----
   案件とサブタスクの updated_at を新しい順に並べた実績フィード。
   期間からの推測ではなく「いつ・何が実際に更新されたか」そのもの。
   サブタスク更新とほぼ同時刻に案件側も触られた場合は、具体的な
   サブタスク側の行を残して案件の行は落とす（重複表示の防止）。 */
/* ---- 「手が空いたら」プール（item 139 subtask 1852、2026-11-29） ----
   3AI相談で決定した名称。宿題シートを控えプールの表示場所にし、
   宿題サブタスクとその他欄の案件を1枚のシートに統合する。旧
   HomeworkSection（SummaryItem から組み立てる宿題一覧）の置き換え。
   データは sub 1851 の listReservePool から取る。行の組み立て
   （分類・並び・文言）は reservePoolSheet.ts に寄せ、ここは描画だけ。
   見出しタップで畳む／開く。開いた直後は合計5行まで＋「ほかn件」
   で、閉じると「ほかn件」の展開は5行へ戻る。7日以内の締切がある行
   は各グループの先頭へ固定され（組み立て側）、最も早い締切は畳んだ
   見出しにも出す。行タップで案件の詳細（編集フォーム）を開く。
   【subtask 1999、統合案 §4 第3章／§5-2】見た目は統合案へ作り
   直した：セクション全体を1枚の面（角丸12px・内部余白16px）で
   囲み、見出し行は全体48pxで開閉、右に件数と直近の締切。
   着手可／待機中は色でなく形（縦バー＋沈んだ地／中抜きドット＋
   破線）で区別する。組み立て（分類・並び・文言）は従来どおり
   reservePoolSheet.ts のまま。
   【sub 1913：sub 1852 の Codex レビュー指摘1・2の修正（稼働版へ
   差分移植）】
   - 行タップの開き先は、呼び出し側（概要タブ）が listSummary の
     案件を ID で引いて openEdit へ渡す（openSummaryItem）。従来は
     予定タブで初めて取得する fullBaseItems 前提の openPlanItem を
     使っていたため、新規セッションで予定タブ未訪問だと行が見え
     ていてもタップが無反応だった。
   - 鮮度：表示中は30秒ごとに定期再取得し、アプリ内の更新（ミュー
     テーション）が成功するたびに ["reserve-pool"] を無効化して
     再取得する。開始予定を過ぎても「待機中」のまま、着手・完了・
     キュー移動の結果が反映されない、という古さを防ぐ。
   - 初回取得に失敗したときは、シートを消さずに見出しと再試行
     ボタンを出す（従来は失敗でも空でもシートごと消えていた）。
     データ取得済みの後の再取得失敗では、手元の行をそのまま出す。 */
const RESERVE_POOL_REFETCH_INTERVAL_MS = 30_000;

function ReservePoolSheet({
  now,
  onOpenItem,
  // 表示行数の上限（既定は RESERVE_POOL_VISIBLE_ROWS）。タブ集約
  // T1（subtask 1975）で、キューが空のときに第2章へ出すプールの
  // 先頭だけを絞るときに使う。
  maxRows,
}: {
  now: Date;
  onOpenItem: (id: number) => void;
  maxRows?: number;
}) {
  const demoMode = useDemoMode();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(true);
  const [showAll, setShowAll] = useState(false);
  // 更新成功時の無効化（指摘2）：アプリ内のどの更新が成功しても、
  // 表示中のプールは着手可否が変わりうるため再取得する。ミューテー
  // ションキャッシュの購読はこのシートがマウントされている間だけ
  // 生かす（概要タブ表示中＝プール表示中と一致する）。
  useEffect(() => {
    const unsubscribe = queryClient.getMutationCache().subscribe((event) => {
      if (
        event.type === "updated" &&
        event.mutation.state.status === "success"
      ) {
        void queryClient.invalidateQueries({
          queryKey: ["reserve-pool"],
        });
      }
    });
    return unsubscribe;
  }, [queryClient]);
  const poolQuery = useQuery({
    queryKey: ["reserve-pool"],
    queryFn: async () =>
      await withActionTimeout(
        api.listReservePool({}),
        READ_ACTION_TIMEOUT_MS,
      ),
    enabled: !demoMode,
    // 失敗時の再試行は詳細クエリと同じ設定（subtask 624 の流儀）。
    retry: DETAIL_QUERY_RETRY,
    retryDelay: detailQueryRetryDelay,
    // 表示中の定期再取得（指摘2）：開始予定の経過などで着手可否が
    // 時刻だけでも変わるため、開いたまま古くならないようにする。
    refetchInterval: RESERVE_POOL_REFETCH_INTERVAL_MS,
  });
  const poolGroups = useMemo(
    () =>
      poolQuery.data != null
        ? buildReservePoolRows(poolQuery.data.entries, now)
        : null,
    [poolQuery.data, now],
  );
  if (demoMode) return null;
  // 初回取得の失敗（指摘2）：データが無いのに失敗したときは、
  // シートを消さず見出し＋再試行導線を残す。空のプール（取得成功
  // で0件）は従来どおり欄ごと出さない。
  if (poolQuery.data == null && poolQuery.isError) {
    return (
      <section
        aria-label="手が空いたら"
        className="mb-6 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-4"
      >
        <span className="text-[17px] font-semibold tracking-tight text-[var(--text)]">
          手が空いたら
        </span>
        <p className="mt-1.5 text-sm text-[var(--dim)]">
          読み込みに失敗しました
        </p>
        <button
          type="button"
          onClick={() => void poolQuery.refetch()}
          className="mt-1 min-h-[44px] text-sm font-bold text-[var(--text)]"
        >
          再試行 ›
        </button>
      </section>
    );
  }
  if (poolGroups == null || poolGroups.total === 0) return null;
  const { visibleReady, visibleWaiting, hiddenCount } =
    visibleReservePoolRows(
      poolGroups,
      showAll,
      maxRows ?? RESERVE_POOL_VISIBLE_ROWS,
    );
  const toggleOpen = () => {
    if (open) setShowAll(false);
    setOpen((v) => !v);
  };
  // 着手可と待機中は色でなく形で区別する（subtask 1999、統合案
  // §4 第3章）：着手可＝左端の縦バー＋一段沈んだ地、待機中＝
  // 中抜きドット＋破線・薄トーン。白黒でも形で見分けられる。
  const renderGroup = (
    label: string,
    rows: ReservePoolRow[],
    ready: boolean,
  ) => {
    if (rows.length === 0) return null;
    return (
      <div key={label} className="mt-3">
        <p className="text-xs font-bold text-[var(--dim)]">{label}</p>
        <ul className="mt-1.5 space-y-2">
          {rows.map((row) => (
            <li key={row.key}>
              <button
                type="button"
                onClick={() => onOpenItem(row.entry.item_id)}
                className={
                  ready
                    ? "relative block min-h-16 w-full overflow-hidden rounded-lg bg-[var(--bg)] py-2 pl-4 pr-3 text-left"
                    : "block min-h-16 w-full rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-left"
                }
              >
                {ready && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-0 left-0 w-[3px]"
                    style={{ background: "var(--working)" }}
                  />
                )}
                <span className="line-clamp-2 block text-[15px] font-semibold leading-snug text-[var(--text)] [overflow-wrap:anywhere]">
                  {!ready && (
                    <span
                      aria-hidden="true"
                      className="mr-1.5 inline-block h-2 w-2 rounded-full border-2 align-middle"
                      style={{ borderColor: "var(--dim)" }}
                    />
                  )}
                  {row.title}
                </span>
                {/* 2行目（レビュー指摘3）：省略対象は親案件名だけ。
                    由来・種別＋親案件名の span だけを truncate し、
                    状態と締切は shrink-0 で常に読める幅を確保する。
                    状態は締切に置き換えず両方出す。 */}
                <span className="mt-0.5 flex items-baseline text-xs text-[var(--dim)]">
                  <span className="min-w-0 truncate">
                    {row.secondLinePrefix}
                    {row.parentTitle != null && (
                      <>・{row.parentTitle}</>
                    )}
                  </span>
                  {row.stateLabel != null && (
                    <span className="shrink-0">・{row.stateLabel}</span>
                  )}
                  {row.deadlineLabel != null && (
                    <span className="shrink-0 font-bold">
                      ・{row.deadlineLabel}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  };
  return (
    <section
      aria-label="手が空いたら"
      className="mb-6 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      {/* 見出し行全体（48px）で開閉（subtask 1999、統合案 §4
          第3章）：右に着手可・待機中の件数と直近の締切を通常
          サイズの文字で出す（巨大タイポは不採用）。面で囲む
          対象（§5-2 の本人決定 Y）のため、セクション全体を
          1枚の面にする。 */}
      <button
        type="button"
        aria-expanded={open}
        onClick={toggleOpen}
        className="flex min-h-[48px] w-full items-center gap-2 text-left"
      >
        <span aria-hidden="true" className="shrink-0 text-[var(--dim)]">
          {open ? "▾" : "▸"}
        </span>
        <span className="shrink-0 text-[17px] font-semibold tracking-tight text-[var(--text)]">
          手が空いたら
        </span>
        <span className="ml-auto text-right text-xs font-medium leading-relaxed text-[var(--dim)]">
          着手可 {poolGroups.readyCount}件・待機中 {poolGroups.waitingCount}件
          {poolGroups.nearestUrgentDeadlineLabel != null
            ? `・${poolGroups.nearestUrgentDeadlineLabel}`
            : ""}
        </span>
      </button>
      {open && (
        <>
          {renderGroup("着手可", visibleReady, true)}
          {renderGroup("待機中", visibleWaiting, false)}
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="mt-2 min-h-[44px] text-sm font-bold text-[var(--text)]"
            >
              ほか{hiddenCount}件 ›
            </button>
          )}
          {showAll && poolGroups.total > RESERVE_POOL_VISIBLE_ROWS && (
            <button
              type="button"
              onClick={() => setShowAll(false)}
              className="mt-2 min-h-[44px] text-sm font-bold text-[var(--text)]"
            >
              折りたたむ
            </button>
          )}
        </>
      )}
    </section>
  );
}

/* 最近の動きの初期表示件数（subtask 1999、統合案 §4「最近の
   動き」）：直近24時間分は全部残し、初期表示を超える分は
   「ほか○件」で開く。 */
const RECENT_VISIBLE_COUNT = 5;

/* 最近の動きの1行分（subtask 1999、統合案 §4「最近の動き」で
   作り直し。旧 subtask 1766 の3段構造＋シート型は廃止）：
   巨大な背景カードはやめ、背景に直接並べるタイムラインにする。
   左44pxの列に等幅の時刻（HH:MM）を1回だけ出し、列の右端に
   行の高さへ追従する細い縦線を引く（線自体は RecentActivity
   側の ul に敷く）。右側は実施内容14px（最大2行、行タップで
   全文）。種類は形＋文字で区別する：完了＝塗りの丸＋「完了」、
   更新＝中抜きの丸＋「更新」。連続する同一案件は、案件名を
   12px補足でラン先頭の1回だけ出す（showItemName。時系列で
   連続した場合のみで、離れたログはまとめない）。
   【時刻の二重表示の解消（統合案 §6）】旧行は relativeAgo
   （「今日 11:43」を含む）と timeLabel を並べたため「今日
   11:43 11:43」と時刻が二重に出ていた。新しい行は左列の
   HH:MM だけに統一する。 */
function RecentActivityRow({
  entry,
  now,
  showItemName,
}: {
  entry: RecentEntry;
  now: Date;
  showItemName: boolean;
}) {
  const isSub = entry.action !== "item-update";
  const [expanded, setExpanded] = useState(false);
  const fresh = now.getTime() - entry.at <= RECENT_WINDOW_MS;
  const atIso = new Date(entry.at).toISOString();
  const done = entry.action === "subtask-done";
  // 実施内容：サブタスク行はサブタスク名、案件行は context
  // （「○○の案件を更新」）。
  const content = isSub ? entry.title : entry.context;
  return (
    <li className="relative flex gap-3 py-3">
      <span className="w-11 shrink-0 pt-0.5 text-center">
        <span
          className="text-xs font-bold tabular-nums"
          style={{ color: fresh ? "var(--text)" : "var(--dim)" }}
        >
          {timeLabel(atIso)}
        </span>
      </span>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-label={`「${entry.item_title}」の動き（${content}）を${expanded ? "畳む" : "全文で見る"}`}
        className="min-w-0 flex-1 text-left"
      >
        {showItemName && (
          <span className="block truncate text-xs text-[var(--dim)]">
            {entry.item_title}
          </span>
        )}
        <span className="mt-0.5 flex items-center gap-1.5 text-xs font-bold text-[var(--text)]">
          {done ? (
            <span
              aria-hidden="true"
              className="inline-block h-2 w-2 shrink-0 rounded-full"
              style={{ background: "var(--text)" }}
            />
          ) : (
            <span
              aria-hidden="true"
              className="inline-block h-2 w-2 shrink-0 rounded-full border-2 border-[var(--text)]"
            />
          )}
          {done ? "完了" : "更新"}
        </span>
        <span
          className={`mt-1 block whitespace-pre-wrap text-sm font-medium leading-relaxed text-[var(--text)] [overflow-wrap:anywhere]${expanded ? "" : " line-clamp-2"}`}
        >
          {content}
        </span>
      </button>
    </li>
  );
}

function RecentActivity({
  entries,
  visibleIds,
  now,
}: {
  entries: RecentEntry[];
  visibleIds: ReadonlySet<number>;
  now: Date;
}) {
  const [showAll, setShowAll] = useState(false);
  // サマリ取得時にサーバー側で同じ規則（24時間・重複除き・最大8件）
  // で組み立てたものを、表示中の案件の分だけに絞って使う。
  const recent = entries.filter((e) => visibleIds.has(e.item_id));
  if (recent.length === 0) return null;
  const visible = showAll ? recent : recent.slice(0, RECENT_VISIBLE_COUNT);
  const hiddenCount = recent.length - visible.length;
  return (
    <section aria-label="最近の動き" className="mb-6">
      <h2 className="flex flex-wrap items-baseline gap-x-2 text-[22px] font-bold tracking-tight text-[var(--text)]">
        最近の動き
        <span className="text-xs font-medium text-[var(--dim)]">
          直近24時間
        </span>
      </h2>
      {/* 背景に直接並べるタイムライン（subtask 1999、統合案 §4）：
          面は使わない。縦線は時刻列（44px）の右端に敷き、行の
          高さ全体へ追従させる。 */}
      <ul className="relative mt-1">
        <span
          aria-hidden="true"
          className="absolute bottom-3 left-[43px] top-3 w-px bg-[var(--border)]"
        />
        {visible.map((e, i) => (
          <RecentActivityRow
            key={e.key}
            entry={e}
            now={now}
            showItemName={i === 0 || visible[i - 1]?.item_id !== e.item_id}
          />
        ))}
      </ul>
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="mt-1 min-h-[44px] text-sm font-bold text-[var(--text)]"
        >
          ほか{hiddenCount}件 ›
        </button>
      )}
      {showAll && recent.length > RECENT_VISIBLE_COUNT && (
        <button
          type="button"
          onClick={() => setShowAll(false)}
          className="mt-1 min-h-[44px] text-sm font-bold text-[var(--text)]"
        >
          折りたたむ
        </button>
      )}
    </section>
  );
}

/* ---- タイムライン（ガント風・時間〜月まで拡大縮小、サブタスク展開つき） ---- */

type ZoomKey = "時間" | "日" | "週" | "月";
const ZOOMS: Array<{ key: ZoomKey; label: string; days: number }> = [
  { key: "時間", label: "時間 · 1日", days: 1 },
  { key: "日", label: "日 · 3日", days: 3 },
  { key: "週", label: "週 · 3週間", days: 21 },
  { key: "月", label: "月 · 3か月", days: 92 },
];

// 完了の案件・サブタスクは、2026-11-17 の本人指示で新旧を問わず
// デフォルトで畳む（以前は直近14日以内の完了サブタスクを初期表示
// していた）。畳み方は Timeline 内の showCompleted / showOldDoneIds。

// タイムラインの区間バーへ渡す opts の決定（段3fix4、中9・検出力）：
// 完了かどうかの判定を呼び出し側の JSX から切り出し、テストで固定
// する。呼び出し側で done を渡し忘れると完了バーが薄くならない
// （.vis-tl-done が付かない）ため、判定そのものをここで検証する。
// テスト用に公開する。
export function timelineItemTrackOpts(
  effStatus: Status | null,
  pillFg: string | undefined,
): { done: boolean; pillFg: string | undefined } {
  return { done: effStatus === "完了", pillFg };
}

export function timelineSubtaskTrackOpts(
  done: boolean,
  pillFg: string | undefined,
): { thin: boolean; done: boolean; pillFg: string | undefined } {
  return { thin: true, done, pillFg };
}

// タイムラインの区間バー描画（段3fix3、中9）：Timeline 内のクロージャ
// だった renderTrack を verbatim で切り出した。描画側の適用漏れ
// （完了バーへの .vis-tl-done 付与）をテストで検知できるようにする
// ための切り出しで、本体挙動の変更はない（1680fix4/fix5 と同じ流儀）。
// テスト用に公開する。
export function renderTimelineTrack(
  segments: TimelineSegment[],
  deadline: ReturnType<typeof timelinePoint>,
  color: string,
  win: {
    winStart: number;
    winEnd: number;
    showNow: boolean;
    nowPct: number;
    gridStyle: CSSProperties;
  },
  opts?: { thin?: boolean; done?: boolean; pillFg?: string },
) {
  const { winStart, winEnd, showNow, nowPct, gridStyle } = win;
  const pct = (ms: number) =>
    Math.min(100, Math.max(0, ((ms - winStart) / (winEnd - winStart)) * 100));
  const thin = opts?.thin ?? false;
  const visible = segments.filter((seg) => timelineIntersects(seg, winStart, winEnd));
  const pastEnd = Math.max(...segments.filter((seg) => seg.end <= winStart)
    .map((seg) => seg.end - (seg.dateOnly ? 1 : 0)));
  const futureStart = Math.min(...segments.filter((seg) => seg.start >= winEnd)
    .map((seg) => seg.start));
  // 期間外ピルの文字色：既定は白。バーの灰（キュー内）の上では
  // 白が読めないため、呼び出し側が pillFg で濃色を渡せるように
  // する（段2fix1、Codex レビュー指摘1）。
  const pillCls = `absolute top-1/2 -translate-y-1/2 rounded-full font-bold ${
    thin ? "px-1.5 py-px text-[9px]" : "px-2 py-0.5 text-[11px]"
  }`;
  const pillColor = opts?.pillFg ?? "#ffffff";
  const chevronCls = "px-px text-[9px] font-bold text-white";
  return (
    <div
      className={`relative rounded-md ${thin ? "h-4" : "h-6"}`}
      style={{ backgroundColor: "var(--bg)", ...gridStyle }}
    >
      {visible.length === 0 && pastEnd !== -Infinity && (
        <span className={pillCls} style={{ left: "2px", background: color, color: pillColor }}>
          ◂ {timelineDateLabel(pastEnd)}まで
        </span>
      )}
      {visible.length === 0 && futureStart !== Infinity && (
        <span className={pillCls} style={{ right: "2px", background: color, color: pillColor }}>
          {timelineDateLabel(futureStart)}から ▸
        </span>
      )}
      {visible.map((seg) => {
        const marker = seg.start === seg.end;
        const label = seg.estimated ? "推定" : seg.open ? "作業中の経過（終了未記録）" : "記録";
        const format = (ms: number) =>
          timelinePointLabel({ ms, dateOnly: seg.dateOnly });
        const description = marker
          ? `${label} ${format(seg.start)}`
          : `${label} ${format(seg.start)}〜${format(seg.end - (seg.dateOnly ? 1 : 0))}${seg.dateOnly ? "（時刻未記録）" : ""}`;
        return (
          <div
            key={`${seg.start}:${seg.estimated}:${seg.dateOnly}:${seg.open ?? false}`}
            className={`absolute top-1/2 flex -translate-y-1/2 items-center justify-between rounded-full ${thin ? "h-2.5" : "h-4"}${opts?.done ? " vis-tl-done" : ""}`}
            style={{
              left: marker
                ? `clamp(0px, calc(${pct(seg.start)}% - 3px), calc(100% - 6px))`
                : `${pct(seg.start)}%`,
              width: marker ? "6px" : `${pct(seg.end) - pct(seg.start)}%`,
              // 期間の種類は色だけでなく形でも区別する【subtask
              // 1847】：記録＝塗りつぶし、作業中の経過＝薄い塗り
              // ＋実線の輪郭、推定＝斜線＋破線の輪郭、日付のみ＝
              // 塗りなし＋点線の輪郭（従来は作業中の経過と日付
              // のみが同じ薄い塗りで、輪郭の線種だけで区別して
              // いたため判別しづらかった）。
              background: seg.estimated
                ? `repeating-linear-gradient(45deg, ${color} 0, ${color} 4px, transparent 4px, transparent 8px)`
                : seg.dateOnly
                  ? "transparent"
                  : seg.open
                    ? `color-mix(in srgb, ${color} 25%, transparent)`
                    : color,
              border: seg.estimated ? `1px dashed ${color}`
                : seg.dateOnly ? `1.5px dotted ${color}`
                  : seg.open ? `1px solid ${color}` : undefined,
              // 完了バーの薄さはテーマ依存の --bar-done-opacity
              // （.vis-tl-done、theme.css）で決める（段3fix2、中9）。
            }}
            title={description}
            aria-label={description}
          >
            {/* 日付のみの区間は塗りが無いため、はみ出し印は
                バーの色で出す（白では地に埋もれる）。 */}
            <span className={chevronCls} style={seg.dateOnly ? { color } : undefined} aria-hidden="true">{seg.start < winStart ? "◂" : ""}</span>
            <span className={chevronCls} style={seg.dateOnly ? { color } : undefined} aria-hidden="true">{seg.end > winEnd ? "▸" : ""}</span>
          </div>
        );
      })}
      {deadline && deadline.ms >= winStart && deadline.ms < winEnd && (
        <span
          className="absolute top-1/2 inline-block h-2.5 w-2.5 -translate-y-1/2 rounded-full border-2 border-white"
          style={{ left: `${pct(deadline.ms)}%`, background: "var(--prio-high)" }}
          title={`締切 ${timelinePointLabel(deadline)}`}
        />
      )}
      {showNow && (
        <span
          className="absolute top-0 h-full w-px"
          style={{ left: `${nowPct}%`, background: "var(--prio-high)", opacity: 0.55 }}
        />
      )}
    </div>
  );
}

// テスト用に公開（段3fix3、中9の描画テスト）。
export function Timeline({
  items,
  now,
  hiddenIds,
}: {
  items: Item[];
  now: Date;
  hiddenIds: ReadonlySet<number>;
}) {
  const groups = useActionGroups();
  const [zoom, setZoom] = useState<ZoomKey>("時間");
  const [offsetDays, setOffsetDays] = useState(0);
  const [periodFilter, setPeriodFilter] = useState<"全部" | TimelinePeriod>(
    "全部",
  );
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  // 案件ごとに「過去の完了分」を展開しているかどうか。
  const [showOldDoneIds, setShowOldDoneIds] = useState<ReadonlySet<number>>(
    new Set(),
  );
  const toggleOldDone = (id: number) =>
    setShowOldDoneIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // タイムラインの完了案件はデフォルトで畳む（2026-11-17 本人指示）。
  // 完了セクションの見出しをタップしたときだけ展開する。
  const [showCompleted, setShowCompleted] = useState(false);
  const zoomDef =
    ZOOMS.find((z) => z.key === zoom) ??
    ({ key: "日", label: "日 · 3日", days: 3 } as const);
  const days = zoomDef.days;
  const isHour = zoom === "時間";
  // Storage and axes share the board's Tokyo calendar, including on devices
  // set to a different time zone.
  const clockNow = timelineClock(now).getTime();
  const today = timelineDayStart(clockNow);
  const tomorrow = today + TIMELINE_DAY_MS;
  const winStart = today + offsetDays * TIMELINE_DAY_MS;
  const winEnd = winStart + days * TIMELINE_DAY_MS;
  const span = winEnd - winStart;
  const pct = (ms: number): number =>
    Math.min(100, Math.max(0, ((ms - winStart) / span) * 100));
  const windowHasToday = today >= winStart && today < winEnd;

  const timelineRows = items.map((item) => {
    const deadline = timelinePoint(item.deadline);
    const subtasks = item.subtasks.map((task) => ({
      task,
      working: timelineIsWorking(task, clockNow),
      segments: timelineSegments(task, clockNow, task),
    }));
    const childSegments = subtasks.flatMap(({ segments }) => segments);
    const ownSegments = timelineSegments(item, clockNow);
    // Parent dates can contain old, automatically expanded child bounds. Draw
    // dated children directly and keep the saved parent dates separately visible.
    const segments = childSegments.length > 0
      ? mergeTimelineSegments(childSegments)
      : ownSegments;
    const liveSub = item.status === "完了" ? undefined : subtasks
      .filter((sub) => sub.working)
      .sort((a, b) =>
        (timelinePoint(b.task.start_at)?.ms ?? 0) -
        (timelinePoint(a.task.start_at)?.ms ?? 0),
      )[0]?.task;
    const todayPlan = item.status !== "完了" && (
      (deadline != null && deadline.ms >= today && deadline.ms < tomorrow) ||
      subtasks.some(({ task, segments }) =>
        !task.done && segments.some((seg) =>
          seg.estimated && timelineIntersects(seg, today, tomorrow),
        ),
      ) ||
      (subtasks.length === 0 && ownSegments.some((seg) =>
        timelineIntersects(seg, today, tomorrow),
      ))
    );
    const periods = new Set(segments.map((seg) => timelinePeriod(seg, today)));
    if (deadline) {
      periods.add(timelinePeriod({
        start: deadline.ms,
        end: deadline.ms,
        estimated: false,
        dateOnly: deadline.dateOnly,
      }, today));
    }
    return {
      item, subtasks, deadline, segments, ownSegments, liveSub, todayPlan, periods,
      fromSubtasks: childSegments.length > 0,
      first: Math.min(...segments.map((seg) => seg.start), deadline?.ms ?? Infinity),
      priority: liveSub ? 0 : todayPlan ? 1 : 2,
    };
  });
  const periodCounts = { 全部: items.length, 過去: 0, 現在: 0, 未来: 0 };
  for (const row of timelineRows) {
    for (const period of row.periods) periodCounts[period] += 1;
  }
  const visibleRows = timelineRows.filter((row) => {
    if (periodFilter !== "全部") return row.periods.has(periodFilter);
    return row.segments.some((seg) => timelineIntersects(seg, winStart, winEnd)) ||
      (row.deadline != null && row.deadline.ms >= winStart && row.deadline.ms < winEnd) ||
      (windowHasToday && (
        row.priority < 2 || (row.segments.length === 0 && row.deadline == null)
      ));
  }).sort((a, b) =>
    a.priority - b.priority ||
    statusPriority(a.item.status) - statusPriority(b.item.status) ||
    compareByRank(a.item, b.item) ||
    (a.first === b.first ? 0 : a.first - b.first),
  );
  // 完了案件は別セクションに分けてデフォルトで畳む。並び順は
  // visibleRows のソート（ステータス順で完了は最後）をそのまま使う。
  const activeRows = visibleRows.filter(({ item }) => item.status !== "完了");
  const completedRows = visibleRows.filter(({ item }) => item.status === "完了");
  if (items.length === 0) return null;
  const showNow = clockNow >= winStart && clockNow < winEnd;
  const nowPct = pct(clockNow);
  const gridDivisions = isHour ? 24 : days > 40 ? Math.floor(days / 7) : days;
  const gridStyle: CSSProperties = {
    backgroundImage: `repeating-linear-gradient(to right, var(--border) 0, var(--border) 1px, transparent 1px, transparent calc(100% / ${gridDivisions}))`,
  };
  const ticks: Array<{ p: number; label: string; isToday: boolean }> = [];
  if (isHour) {
    for (const h of [0, 3, 6, 9, 12, 15, 18, 21]) {
      ticks.push({ p: pct(winStart + h * 3_600_000), label: `${h}時`, isToday: false });
    }
  } else {
    const tickCount = days <= 3 ? days : 6;
    for (let i = 0; i < tickCount; i++) {
      const off = Math.round((i * (days - 1)) / (tickCount - 1));
      const tick = winStart + off * TIMELINE_DAY_MS;
      ticks.push({ p: pct(tick), label: timelineDateLabel(tick), isToday: tick === today });
    }
  }
  const winLabel = isHour
    ? timelineDateLabel(winStart)
    : `${timelineDateLabel(winStart)}〜${timelineDateLabel(winEnd - TIMELINE_DAY_MS)}`;
  const toggleExpand = (id: number) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // 案件行リストの描画（未完了分と、畳んだ完了セクションで共用）。
  const renderRowList = (rows: typeof timelineRows) => (
      <ul className="mt-2 space-y-2.5">
        {rows.map(({ item, segments, ownSegments, fromSubtasks, deadline, subtasks, liveSub, todayPlan }) => {
          const effStatus = item.status;
          const color = statusStyle(effStatus).bar;
          // 期間外ピルの文字色はバーの地ごとに専用トークンで
          // 確保する：キュー内は --queue-pill-fg（段2fix1）、
          // 結果待ちは --result-pill-fg【subtask 1847】（バーの
          // 紫が濃くなった／ダークで明るくなったため両テーマで
          // 読み分ける）。完了のピルは白文字を指定する
          // （段3fix1、中9：ダークの完了バー #5f6270 でも
          // 約6.1:1 を確保する組み合わせ）。
          const pillFg =
            effStatus === null
              ? "var(--queue-pill-fg)"
              : effStatus === "結果待ち"
                ? "var(--result-pill-fg)"
                : effStatus === "完了"
                  ? "#ffffff"
                  : undefined;
          const headerParts = [fromSubtasks || ownSegments.length === 0
            ? timelineRangeLabel(segments)
            : `案件の登録期間 ${timelineRangeLabel(ownSegments)}`];
          if (fromSubtasks && ownSegments.length > 0) {
            headerParts.push(`案件の登録期間 ${timelineRangeLabel(ownSegments)}`);
          }
          if (deadline) headerParts.push(`締切 ${timelinePointLabel(deadline)}`);

          const isOpen = expanded.has(item.id);
          const periodSubs = subtasks.filter(({ segments }) =>
            periodFilter === "全部" ||
            segments.some((seg) => timelinePeriod(seg, today) === periodFilter),
          );
          const oldDoneCount = periodSubs.filter(({ task }) => task.done).length;
          const showOldDone = showOldDoneIds.has(item.id);
          const visibleSubs = periodSubs
            .filter(({ task }) => showOldDone || !task.done)
            .sort((a, b) => {
              const group = (row: typeof a) => row.task.done ? 2 : row.working ? 0 : 1;
              const first = (row: typeof a) => Math.min(...row.segments.map((seg) => seg.start));
              return group(a) - group(b) || first(a) - first(b) || a.task.id - b.task.id;
            });
          return (
            // 段4：行はすべて同じ柔らかいカード（モック
            // stage2_timeline と同じ形）。作業中行は .working-card
            // の薄い染み＋緑ピル＋「作業中：」行で区別し、左端バー
            // は使わない（Z-23 の左バー方式は段4で廃止）。
            <li
              key={item.id}
              className={`rounded-[var(--radius-md)] bg-[var(--surface)] p-3 shadow-[var(--sheet-shadow)]${liveSub ? " working-card" : ""}`}
            >
              <div className="text-base font-bold leading-snug text-[var(--text)]">
                <span className="line-clamp-2">{item.title}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs">
                {item.subtasks.length > 0 && (
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-label={`「${item.title}」のサブタスクを${isOpen ? "閉じる" : "展開する"}`}
                    onClick={() => toggleExpand(item.id)}
                    className="shrink-0 rounded px-1 py-0.5 font-bold text-[var(--dim)]"
                  >
                    {isOpen ? "▾" : "▸"} サブタスク{item.subtasks.length}
                  </button>
                )}
                <RankText rank={item.rank} small />
                <span className="text-[var(--dim)]">{item.category}</span>
                <span
                  className="font-bold"
                  style={{ color: statusStyle(effStatus).label }}
                >
                  {statusLabelText(effStatus)}
                </span>
                {hiddenIds.has(item.id) && (
                  <span className="font-bold text-[var(--dim)]">非表示中</span>
                )}
                {segments.some((seg) => seg.estimated) && (
                  <span className="font-bold text-[var(--dim)]">推定を含む</span>
                )}
                {segments.some((seg) => seg.dateOnly) && (
                  <span className="font-bold text-[var(--dim)]">時刻未記録</span>
                )}
                {windowHasToday && (liveSub ? (
                  <span
                    className="inline-flex items-center gap-1 font-bold"
                    style={{ color: "var(--working-ink)" }}
                  >
                    <span
                      className="live-dot inline-block h-1.5 w-1.5 rounded-full"
                      style={{ background: "var(--working-ink)" }}
                      aria-hidden="true"
                    />
                    作業中：{liveSub.title}
                  </span>
                ) : todayPlan ? (
                  <span className="text-[var(--dim)]">今日の予定</span>
                ) : null)}
              </div>
              <p className="mt-0.5 text-xs text-[var(--dim)]">
                {headerParts.join(" ・ ")}
              </p>
              <div className="mt-1">
                {renderTimelineTrack(segments, deadline, color, {
                  winStart,
                  winEnd,
                  showNow,
                  nowPct,
                  gridStyle,
                }, timelineItemTrackOpts(effStatus, pillFg))}
              </div>
              {isOpen && (
                <>
                <ul className="mt-1.5 space-y-1.5 border-l-2 border-dashed border-[var(--border)] pl-2.5">
                  {visibleSubs.map(({ task: s, segments: subSegments, working }, idx) => (
                    <Fragment key={s.id}>
                      {/* 展開時は「完了分を隠す」を完了分の先頭（＝畳んだ
                          ときに「完了分を表示」があった位置）にも出す。
                          一番下までスクロールしなくても畳めるようにする
                          ため（2026-11-18 本人希望）。ただし、この上の
                          コピーは完了分が多い時だけ追加で出す（少ない
                          時は下側の既存ボタン1個だけ。サブタスク欄の
                          「隠す」と同じ扱い。2026-11-23 本人指示、
                          subtask 1320）。 */}
                      {showOldDone && oldDoneCount >= DUPLICATE_TOGGLE_MIN_COUNT && s.done && visibleSubs[idx - 1]?.task.done !== true && (
                        <li>
                          <button
                            type="button"
                            aria-expanded={showOldDone}
                            aria-label={`「${item.title}」の完了分を隠す`}
                            onClick={() => toggleOldDone(item.id)}
                            className="rounded-md px-2 py-1 text-[11px] font-bold text-[var(--dim)] underline"
                          >
                            完了分を隠す
                          </button>
                        </li>
                      )}
                    <li>
                      <div className="flex flex-wrap items-baseline gap-x-2 text-[11px]">
                        <span
                          className="min-w-0 font-medium"
                          style={
                            s.done
                              ? {
                                  color: "var(--dim)",
                                  textDecoration: "line-through",
                                }
                              : { color: "var(--text)" }
                          }
                        >
                          {s.done ? "✓ " : ""}
                          {s.title}
                        </span>
                        {working && (
                          <span
                            className="inline-flex items-center gap-1 font-bold"
                            style={{ color: "var(--working-ink)" }}
                          >
                            <span
                              className="live-dot inline-block h-1.5 w-1.5 rounded-full"
                              style={{ background: "var(--working-ink)" }}
                              aria-hidden="true"
                            />
                            作業中
                          </span>
                        )}
                        {s.people && (
                          <span className="text-[var(--dim)]">
                            {canonicalPeopleLabel(s.people)}
                          </span>
                        )}
                        <PriorityText priority={subtaskEffectivePriority(item, s, groups)} small />
                        {(() => {
                          const g = s.action_id != null ? groups.find((x) => x.id === s.action_id) : undefined;
                          return g ? <ActionText group={g} small /> : null;
                        })()}
                        {!s.done && s.paused_at != null && (
                          <span className="font-bold text-[var(--dim)]">中断中</span>
                        )}
                        {s.done && !s.end_at && (
                          <span className="text-[var(--dim)]">終了時刻未記録</span>
                        )}
                        {subSegments.some((seg) => seg.estimated) && (
                          <span className="font-bold text-[var(--dim)]">推定を含む</span>
                        )}
                        {subSegments.some((seg) => seg.dateOnly) && (
                          <span className="font-bold text-[var(--dim)]">時刻未記録</span>
                        )}
                        <span className="ml-auto text-[var(--dim)]">
                          {timelineRangeLabel(subSegments)}
                        </span>
                        <span className="shrink-0">
                          <CopyButton
                            text={() => subtaskCheckText(item, s, now, groups)}
                            label="コピー"
                            ariaLabel={`サブタスク「${s.title}」の確認用テキストをコピー`}
                          />
                        </span>
                      </div>
                      <SubtaskProgress s={s} now={now} />
                      <div
                        className="mt-0.5"
                        style={
                          working
                            ? {
                                outline: "1.5px solid var(--working)",
                                outlineOffset: "1px",
                                borderRadius: "6px",
                              }
                            : undefined
                        }
                      >
                        {renderTimelineTrack(subSegments, null, color, {
                          winStart,
                          winEnd,
                          showNow,
                          nowPct,
                          gridStyle,
                        }, timelineSubtaskTrackOpts(s.done, pillFg))}
                      </div>
                    </li>
                    </Fragment>
                  ))}
                </ul>
                {oldDoneCount > 0 && (
                  <button
                    type="button"
                    aria-expanded={showOldDone}
                    aria-label={`「${item.title}」の${showOldDone ? "完了分を隠す" : "完了分を表示"}`}
                    onClick={() => toggleOldDone(item.id)}
                    className="mt-1.5 rounded-md px-2 py-1 text-[11px] font-bold text-[var(--dim)] underline"
                  >
                    {showOldDone
                      ? "完了分を隠す"
                      : `完了分を表示（${oldDoneCount}件）`}
                  </button>
                )}
                </>
              )}
            </li>
          );
        })}
      </ul>
  );
  return (
    <section
      aria-label="タイムライン"
      className="mb-5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-extrabold tracking-tight text-[var(--text)]">
          タイムライン（{winLabel}・日本時間）
        </h2>
        <div
          className="ml-auto flex items-center gap-1"
          role="group"
          aria-label="タイムラインの表示単位"
        >
          <button
            type="button"
            aria-label="前の期間へ移動"
            onClick={() => setOffsetDays(offsetDays - days)}
            className="rounded-md border border-[var(--border)] px-2 py-1 text-sm font-bold text-[var(--dim)]"
          >
            ‹
          </button>
          {ZOOMS.map((z) => (
            <button
              key={z.key}
              type="button"
              aria-pressed={zoom === z.key}
              onClick={() => {
                setZoom(z.key);
                setOffsetDays(0);
              }}
              className="rounded-md px-2 py-1 text-xs font-bold"
              style={
                zoom === z.key
                  ? { background: "var(--text)", color: "var(--bg)" }
                  : {
                      background: "var(--bg)",
                      color: "var(--dim)",
                      border: "1px solid var(--border)",
                    }
              }
            >
              {z.label}
            </button>
          ))}
          <button
            type="button"
            aria-label="次の期間へ移動"
            onClick={() => setOffsetDays(offsetDays + days)}
            className="rounded-md border border-[var(--border)] px-2 py-1 text-sm font-bold text-[var(--dim)]"
          >
            ›
          </button>
          {offsetDays !== 0 && (
            <button
              type="button"
              onClick={() => setOffsetDays(0)}
              className="rounded-md px-2 py-1 text-xs font-medium text-[var(--dim)] underline"
            >
              今日に戻す
            </button>
          )}
        </div>
      </div>
      <div
        className="mt-2 flex flex-wrap items-center gap-1"
        role="group"
        aria-label="過去・現在・未来で絞り込み"
      >
        <span className="mr-0.5 text-xs font-bold text-[var(--dim)]">
          期間で絞り込み：
        </span>
        {(["全部", "過去", "現在", "未来"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={periodFilter === k}
            aria-label={`タイムラインを${k}で絞り込む`}
            onClick={() => setPeriodFilter(k)}
            className="rounded-full px-2.5 py-1 text-xs font-bold"
            style={
              periodFilter === k
                ? { background: "var(--text)", color: "var(--bg)" }
                : {
                    background: "var(--bg)",
                    color: "var(--dim)",
                    border: "1px solid var(--border)",
                  }
            }
          >
            {k} {periodCounts[k]}
          </button>
        ))}
      </div>
      {/* バーの色の凡例：色の意味はここで常時読めるようにする
          （以前は凡例が無く、グレーの濃淡で判別するしかなかった）。 */}
      <div
        className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[var(--border)] pt-2 text-[11px] font-bold text-[var(--dim)]"
        role="group"
        aria-label="バーの色の凡例"
      >
        <span className="text-[var(--text)]">色は案件の状態</span>
        {(
          [
            { label: "キュー内", bar: "var(--bar-queue)" },
            { label: "対応待ち", bar: "var(--bar-waiting)" },
            { label: "結果待ち", bar: "var(--bar-result)" },
            { label: "完了", bar: "var(--bar-done)" },
          ] as const
        ).map((s) => (
          <span key={s.label} className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-3 w-7 rounded-full"
              style={{
                background: s.bar,
                // 【段3fix1、中9】完了は灰色化を保ったまま、凡例では
                // 輪郭でキュー内と区別できるようにする。
                border:
                  s.label === "完了" ? "1px solid var(--dim)" : undefined,
              }}
              aria-hidden="true"
            />
            {s.label}
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5">
          <span
            className="inline-block h-3 w-7 rounded-full bg-[var(--bar-queue)]"
            aria-hidden="true"
          />
          記録上の期間
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="inline-block h-3 w-7 rounded-full"
            style={{
              background: "color-mix(in srgb, var(--bar-queue) 25%, transparent)",
              border: "1px solid var(--bar-queue)",
            }}
            aria-hidden="true"
          />
          作業中の経過（終了未記録）
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="inline-block h-3 w-7 rounded-full"
            style={{
              background:
                "repeating-linear-gradient(45deg, var(--bar-queue) 0, var(--bar-queue) 4px, color-mix(in srgb, var(--bar-queue) 32%, transparent) 4px, color-mix(in srgb, var(--bar-queue) 32%, transparent) 8px)",
              border: "1.5px dashed var(--bar-queue)",
            }}
            aria-hidden="true"
          />
          推定の期間（斜線）
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="inline-block h-3 w-7 rounded-full"
            style={{ border: "1.5px dotted var(--bar-queue)" }}
            aria-hidden="true"
          />
          日付のみ（時刻未記録）
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="relative inline-block h-3 w-7"
            aria-hidden="true"
          >
            <span
              className="absolute left-1/2 top-0 h-full w-0.5 -translate-x-1/2"
              style={{ background: "var(--prio-high)" }}
            />
          </span>
          現在時刻
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="inline-block h-3 w-3 rounded-full border-2 border-white"
            style={{ background: "var(--prio-high)" }}
            aria-hidden="true"
          />
          締切
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="inline-block h-3 w-7 rounded"
            style={{
              boxShadow:
                "0 0 0 2px var(--working), 0 0 8px 0 var(--working)",
            }}
            aria-hidden="true"
          />
          作業中（光る枠）
        </span>
      </div>
      <div className="relative mt-2 h-9 border-b border-[var(--border)] pb-1" aria-label="日付と現在時刻（日本時間）">
        {ticks.map((t) => (
          <span
            key={`${t.label}-${t.p}`}
            className="absolute text-[10px]"
            style={{
              left: `${t.p}%`,
              transform:
                t.p < 8
                  ? "none"
                  : t.p > 92
                    ? "translateX(-100%)"
                    : "translateX(-50%)",
              color: t.isToday ? "var(--prio-high)" : "var(--dim)",
              fontWeight: t.isToday ? 700 : 400,
            }}
          >
            {t.isToday ? `今日 ${t.label}` : t.label}
          </span>
        ))}
        {showNow && (
          <span
            className="absolute top-4 whitespace-nowrap text-[10px] font-bold"
            style={{
              left: `${nowPct}%`,
              transform: nowPct < 8 ? "none" : nowPct > 92 ? "translateX(-100%)" : "translateX(-50%)",
              color: "var(--prio-high)",
            }}
          >
            いま {timelineTimeLabel(clockNow)}
          </span>
        )}
      </div>
      {visibleRows.length === 0 && (
        <p className="mt-2 text-sm text-[var(--dim)]">
          {periodFilter !== "全部"
            ? `「${periodFilter}」に分類される予定はありません。`
            : "この期間に表示できる予定はありません。‹ › で期間を移動できます。"}
        </p>
      )}
      {renderRowList(activeRows)}
      {completedRows.length > 0 && (
        <div className="mt-3 border-t border-[var(--border)] pt-2">
          <button
            type="button"
            aria-expanded={showCompleted}
            aria-label={`完了の案件を${showCompleted ? "閉じる" : "展開する"}（${completedRows.length}件）`}
            onClick={() => setShowCompleted((v) => !v)}
            className="flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-left text-sm font-bold"
            style={{ color: "var(--done)" }}
          >
            <span aria-hidden="true">{showCompleted ? "▾" : "▸"}</span>
            完了（{completedRows.length}件）
            <span className="text-xs font-medium text-[var(--dim)]">
              {showCompleted ? "タップで畳む" : "タップで表示"}
            </span>
          </button>
          {showCompleted && renderRowList(completedRows)}
        </div>
      )}
    </section>
  );
}

/* ---- データ検証（クライアント側で都度計算） ----
   ボードデータの不整合を洗い出す。DBは触らず、表示時に items から
   そのまま計算する。 */
interface ValidationIssue {
  key: string;
  kind: string;
  itemId?: number;
  itemTitle: string;
  subtaskTitle?: string;
  detail: string;
}

function fmtDateTime(d: Date): string {
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/* 検証タブの集計対象は「自動タスクのみ」：本人の受検・面接参加や
   相手の返信待ちで進む「転職活動」カテゴリは、AIの自動実行の成功率を
   測る母数に入れない（他タブの表示・データ自体は対象外にしない）。 */
const VALIDATION_EXCLUDED_CATEGORY = "転職活動";

function verificationScopeItems(items: Item[]): Item[] {
  return items.filter((i) => i.category !== VALIDATION_EXCLUDED_CATEGORY);
}

function computeValidationIssues(
  allItemsInput: Item[],
  now: Date,
): ValidationIssue[] {
  const allItems = verificationScopeItems(allItemsInput);
  const issues: ValidationIssue[] = [];
  const nowMs = now.getTime();
  for (const item of allItems) {
    const eff = effectiveStatus(item, now);
    // 1. 対応待ち／結果待ちなのに開始済み・未完了のサブタスクがある
    // （ステータスなしの案件に作業中サブタスクがあるのは正常）。
    if (eff === "対応待ち" || eff === "結果待ち") {
      for (const s of item.subtasks) {
        if (isSubtaskWorking(s, now)) {
          issues.push({
            key: `v1-${s.id}`,
            kind: "状態と作業中の矛盾",
            itemId: item.id,
            itemTitle: item.title,
            subtaskTitle: s.title,
            detail: `状態は「${eff}」ですが、サブタスクは開始済み（${s.start_at ? fmtDateTime(parseDeadline(s.start_at) ?? now) : ""}開始）で未完了のため「作業中」と表示されます`,
          });
        }
      }
    }
    // 2. 完了なのに未完了サブタスクが残っている
    if (eff === "完了") {
      const open = item.subtasks.filter((s) => !s.done);
      for (const s of open) {
        issues.push({
          key: `v2-${s.id}`,
          kind: "完了なのに未完了あり",
          itemId: item.id,
          itemTitle: item.title,
          subtaskTitle: s.title,
          detail: "案件は「完了」ですが、このサブタスクは未完了のまま残っています",
        });
      }
    }
    // 3. 実績の終了日時が入っているのに未完了（終了を記録したのに
    // 完了になっていない不整合。「作業中」表示とも食い違う）。
    for (const s of item.subtasks) {
      if (s.done || !s.end_at) continue;
      const en = parseDeadline(s.end_at);
      if (en && en.getTime() <= nowMs) {
        issues.push({
          key: `v1b-${s.id}`,
          kind: "状態と作業中の矛盾",
          itemId: item.id,
          itemTitle: item.title,
          subtaskTitle: s.title,
          detail: `実績の終了日時 ${fmtDateTime(en)} が入っていますが、未完了のままです（終了が記録されたのに完了になっていない不整合）`,
        });
      }
    }
    // 4. 全サブタスクが完了しているのに、案件が未完了のまま開いている
    if (
      item.subtasks.length > 0 &&
      item.subtasks.every((s) => s.done) &&
      eff !== "完了"
    ) {
      issues.push({
        key: `v7-${item.id}`,
        kind: "全完了なのに未完了",
        itemId: item.id,
        itemTitle: item.title,
        detail: `サブタスクは全て完了（${item.subtasks.length}/${item.subtasks.length}）していますが、案件の状態は「${statusLabelText(eff)}」のまま開いています`,
      });
    }
    // 5. 開始したまま24時間以上、内容の更新がない放置サブタスク
    for (const s of item.subtasks) {
      if (!isSubtaskWorking(s, now)) continue;
      const touchedIso = s.content_updated_at ?? s.updated_at;
      const touched = new Date(touchedIso).getTime();
      if (Number.isNaN(touched)) continue;
      const idleMs = nowMs - touched;
      if (idleMs >= 24 * 3_600_000) {
        const st = s.start_at ? parseDeadline(s.start_at) : null;
        issues.push({
          key: `v8-${s.id}`,
          kind: "放置サブタスク",
          itemId: item.id,
          itemTitle: item.title,
          subtaskTitle: s.title,
          detail: `${st ? `${fmtDateTime(st)}に開始` : "開始済み"}のまま、${fmtDurationMs(idleMs)}更新がありません（開始済み・未完了）`,
        });
      }
    }
    // 6. 完了サブタスクの記録漏れ（統計の母数が腐るもの）
    // 実行記録（経路・初回成否）が未記録のものは、完了日時や理由を
    // 問わず問題として数えない（2026-11-18 本人決定）。統計側の母数
    // や計算は変えず、問題としての数え方だけを外している。
    for (const s of item.subtasks) {
      if (!s.done) continue;
      if (s.first_pass === false) {
        if (s.failure_cause == null) {
          issues.push({
            key: `v10-${s.id}`,
            kind: "原因未記録",
            itemId: item.id,
            itemTitle: item.title,
            subtaskTitle: s.title,
            detail:
              "初回で完了しませんでしたが、失敗の原因ジャンルが未記録です",
          });
        } else if (s.failure_cause === "不明") {
          issues.push({
            key: `v10-${s.id}`,
            kind: "原因未記録",
            itemId: item.id,
            itemTitle: item.title,
            subtaskTitle: s.title,
            detail:
              "初回で完了しませんでしたが、原因ジャンルは「不明」のままです（記録からは特定できなかったもの）",
          });
        }
      }
    }
    // 7. 期限切れ未完了
    if (item.deadline && eff !== "完了") {
      const dl = parseDeadline(item.deadline);
      if (dl && dl.getTime() < nowMs) {
        issues.push({
          key: `v6-${item.id}`,
          kind: "期限切れ",
          itemId: item.id,
          itemTitle: item.title,
          detail: `締切 ${deadlineLabel(item.deadline, now)} を過ぎていますが、状態は「${statusLabelText(eff)}」です`,
        });
      }
    }
  }
  // 3. キューの重複・欠番（キュー入り案件全体で）
  const rankedAll = allItems.filter((i) => i.rank != null);
  if (rankedAll.length > 0) {
    const byRankVal = new Map<number, Item[]>();
    for (const i of rankedAll) {
      const r = i.rank as number;
      const list = byRankVal.get(r) ?? [];
      list.push(i);
      byRankVal.set(r, list);
    }
    for (const [r, list] of byRankVal) {
      if (list.length > 1) {
        issues.push({
          key: `v3dup-${r}`,
          kind: "キューの重複",
          itemTitle: list.map((i) => i.title).join("、"),
          detail: `${r}番目が${list.length}件あります（${list.map((i) => `「${i.title}」`).join("、")}）`,
        });
      }
    }
    const maxRank = Math.max(...rankedAll.map((i) => i.rank as number));
    const missing: number[] = [];
    for (let r = 1; r <= maxRank; r++) {
      if (!byRankVal.has(r)) missing.push(r);
    }
    // 固定の手前に残る欠番は仕様どおり（item 128：区間内だけで
    // 詰めるため、固定番号の直前は空き得る）。区間の末尾に説明が
    // つく欠番は異常から外し、それ以外だけを欠番として出す。
    const legitimate = new Set<number>();
    {
      let base = 0;
      let count = 0;
      const sorted = [...rankedAll].sort(
        (a, b) => (a.rank as number) - (b.rank as number) || a.id - b.id,
      );
      for (const i of sorted) {
        if (i.rank_locked) {
          for (let r = base + count + 1; r < (i.rank as number); r++) {
            legitimate.add(r);
          }
          base = i.rank as number;
          count = 0;
        } else {
          count++;
        }
      }
    }
    const anomalous = missing.filter((r) => !legitimate.has(r));
    if (anomalous.length > 0) {
      issues.push({
        key: "v3gap",
        kind: "キューの欠番",
        itemTitle: "キュー全体",
        detail: `欠けている番号：${anomalous.map((r) => `${r}番目`).join("、")}（最大 ${maxRank}番目・キュー入り ${rankedAll.length}件）`,
      });
    }
  }
  return issues;
}

/* ---- 集計グラフ（検証タブ上部） ----
   サマリ（listSummary、全サブタスク同梱）のデータからクライアント側で
   都度集計する。DB・アクションは追加しない。横棒はすべて同じ作りで、
   トラック（背景）は常に全幅、塗りの長さは「値 ÷ 分母 × 100%」に統一
   する（最大値スケールはしない）。
   値は必ず実データから計算する（固定値は置かない）。 */

const ROUTE_ORDER = ["直接", "サブエージェント", "ブラウザ", "ぴーたん"] as const;

/* ---- 計測データ（所要時間・中央値） ----
   サブタスクの所要時間は実績の開始・終了（start_at / end_at）が両方
   入っているものだけから取る。推定日時（est_*）は混ぜない。 */

/** サブタスクの実所要時間（ミリ秒）。実績の開始・終了が両方あり、
    終了が開始以降のときだけ返す。それ以外は null。 */
function subtaskDurationMs(s: Subtask): number | null {
  if (!s.start_at || !s.end_at) return null;
  const st = parseDeadline(s.start_at);
  const en = parseDeadline(s.end_at);
  if (!st || !en) return null;
  const d = en.getTime() - st.getTime();
  return d >= 0 ? d : null;
}

/** Wilson スコア法の95%信頼区間（2026-11-19、検証タブ統計改善）。
    k=成功件数、n=分母、z=1.96。戻り値は％（0〜100）の下限・上限で、
    n=0 のときは null（表示側は「—」にする）。件数が少ないほど区間が
    広くなるのが正しい挙動で、率の点推定だけが独り歩きしないように
    分母 n と必ず併記する。 */
function wilsonInterval(
  k: number,
  n: number,
): { lo: number; hi: number } | null {
  if (n <= 0) return null;
  const z = 1.96;
  const z2 = z * z;
  const p = k / n;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const margin =
    (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return {
    lo: Math.max(0, (center - margin) * 100),
    hi: Math.min(100, (center + margin) * 100),
  };
}

/** 信頼区間の表示：「81〜98%」。null（n=0）は「—」。 */
function fmtWilson(ci: { lo: number; hi: number } | null): string {
  if (!ci) return "—";
  return `${Math.round(ci.lo)}〜${Math.round(ci.hi)}%`;
}

/** alt_routes（経路名の JSON 配列文字列）を配列として読む。
    未記録・解釈できない値は null。 */
function parseAltRoutes(s: Subtask): string[] | null {
  if (s.alt_routes == null) return null;
  try {
    const v: unknown = JSON.parse(s.alt_routes);
    if (!Array.isArray(v)) return null;
    return v.filter((x): x is string => typeof x === "string");
  } catch {
    return null;
  }
}

/** 中央値。空なら null。 */
function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const lo = sorted[mid - 1];
  const hi = sorted[mid];
  if (lo == null || hi == null) return null;
  return (lo + hi) / 2;
}

/** 所要時間の表示：「1分未満」「25分」「1時間5分」「2日3時間」。 */
function fmtDurationMs(ms: number): string {
  const totalMin = Math.round(ms / 60_000);
  if (totalMin < 1) return "1分未満";
  if (totalMin < 60) return `${totalMin}分`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h < 24) return m > 0 ? `${h}時間${m}分` : `${h}時間`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh > 0 ? `${d}日${rh}時間` : `${d}日`;
}

interface RouteStat {
  route: (typeof ROUTE_ORDER)[number];
  n: number;
  avgAttempts: number | null;
  firstPassRate: number | null;
  firstPassSample: number;
  // 初回成功率の Wilson 95%信頼区間（分母 firstPassSample が0なら null）。
  firstPassCi: { lo: number; hi: number } | null;
  medianDurationMs: number | null;
  durationSample: number;
}

function computeRouteStats(itemsInput: Item[]): RouteStat[] {
  const items = verificationScopeItems(itemsInput);
  const doneSubs = items.flatMap((i) => i.subtasks).filter((s) => s.done);
  return ROUTE_ORDER.map((route) => {
    const subs = doneSubs.filter((s) => s.route === route);
    const n = subs.length;
    const avgAttempts =
      n > 0
        ? subs.reduce((sum, s) => sum + s.attempts, 0) / n
        : null;
    // 初回成功率は first_pass が記録されているものだけを分母にする。
    const fp = subs.filter((s) => s.first_pass != null);
    const fpSuccess = fp.filter((s) => s.first_pass === true).length;
    const firstPassRate =
      fp.length > 0 ? (fpSuccess / fp.length) * 100 : null;
    const durations = subs
      .map(subtaskDurationMs)
      .filter((d): d is number => d != null);
    return {
      route,
      n,
      avgAttempts,
      firstPassRate,
      firstPassSample: fp.length,
      firstPassCi: wilsonInterval(fpSuccess, fp.length),
      medianDurationMs: medianOf(durations),
      durationSample: durations.length,
    };
  });
}

/* ---- ジャンル別集計（検証タブ追加分） ----
   母集団は経路別集計と同じ：転職活動カテゴリを除く、route が記録された
   完了済みサブタスク。ジャンルはスキーマに持たず、表示時に「親案件の
   カテゴリ＋サブタスクタイトル」から下の順序ルールで推定する（最初に
   マッチしたものを採用）。既存サブタスクにも遡って付く。 */

const GENRES = [
  "計測・実験",
  "記事編集",
  "データ処理",
  "運用・手続き",
  "調査・レビュー",
  "開発・実装",
  "その他",
] as const;
type Genre = (typeof GENRES)[number];

function titleIncludesAny(title: string, words: string[]): boolean {
  return words.some((w) => title.includes(w));
}

function inferGenre(category: string, title: string): Genre {
  // 1. 計測・実験
  if (titleIncludesAny(title, ["実験", "計測", "比較レポート"]))
    return "計測・実験";
  // 2. 記事編集
  if (
    category === "note記事" ||
    titleIncludesAny(title, [
      "フォーマット",
      "口調",
      "引用ブロック",
      "マーカー",
      "アイキャッチ",
      "話者",
      "継続行",
      "キャプション",
      "言い直し",
      "原稿",
      "セリフ",
    ])
  )
    return "記事編集";
  // 3. データ処理
  if (titleIncludesAny(title, ["照合", "反映", "取得", "取り込み"]))
    return "データ処理";
  // 4. 運用・手続き
  if (
    titleIncludesAny(title, [
      "投稿",
      "ルール",
      "ランキングに追加",
      "ボードに記載",
    ])
  )
    return "運用・手続き";
  // 5. 調査・レビュー
  if (titleIncludesAny(title, ["相談", "レビュー", "調査", "確認"]))
    return "調査・レビュー";
  // 6. 開発・実装
  if (
    titleIncludesAny(title, [
      "実装",
      "修正",
      "改修",
      "追加",
      "変更",
      "削除",
      "廃止",
      "統一",
      "改善",
      "構築",
      "作り直し",
      "拡充",
      "配線",
      "並べ替え",
      "表示",
      "高速化",
      "点灯",
      "発光",
      "バッジ",
      "キュー",
      "レイアウト",
      "タブ",
      "直す",
      "見直し",
      "機能",
      "折りたたみ",
      "併記",
      "絞る",
      "ランキング化",
    ]) ||
    category === "ボード・運用" ||
    category === "マスコットアプリ" ||
    category === "スポット・地図"
  )
    return "開発・実装";
  // 7. その他
  return "その他";
}

/** 検証集計の母集団：route が記録された完了済みサブタスクを親案件つきで。 */
interface RecordedSub {
  item: Item;
  sub: Subtask;
}

function recordedDoneSubs(items: Item[]): RecordedSub[] {
  const out: RecordedSub[] = [];
  for (const item of items) {
    for (const s of item.subtasks) {
      if (s.done && s.route != null) out.push({ item, sub: s });
    }
  }
  return out;
}

/* ---- 失敗の記録（2026-11-18、検証タブ作り替え） ----
   first_pass=false の完了サブタスクについて、原因ジャンル・リカバリ
   方法・最終結果を集計する。母集団は経路別集計と違い route の記録を
   問わない（原因の統計は初回失敗の全件が対象）。転職活動カテゴリは
   従来どおり検証スコープ外。値は schema の FAILURE_CAUSES /
   RECOVERY_METHODS / FAILURE_OUTCOMES と一致させる。 */

const FAILURE_CAUSES = [
  "外部ツールの挙動",
  "依頼・前提の不足",
  "相手側の状態変化",
  "検品での差し戻し",
  "通信・タイムアウト",
  "みゅーちゃんの判断ミス",
  "不明",
] as const;

/** 原因ジャンルの色（月次推移の積み上げバーと凡例で共通）。 */
const FAILURE_CAUSE_COLORS: Record<string, string> = {
  "外部ツールの挙動": "#f97316",
  "依頼・前提の不足": "#3b82f6",
  "相手側の状態変化": "#a855f7",
  "検品での差し戻し": "#ec4899",
  "通信・タイムアウト": "#06b6d4",
  "みゅーちゃんの判断ミス": "#ef4444",
  "不明": "#84cc16",
};

function failureCauseColor(cause: string): string {
  return FAILURE_CAUSE_COLORS[cause] ?? "var(--dim)";
}

const RECOVERY_METHODS = [
  "手順・やり方を変えた",
  "依頼・前提を直した",
  "時間を置いたら通った",
  "経路・担当を変えた",
  "本人が引き取った",
  "仕様やツールを直した",
  "その他",
  "不明",
] as const;

const FAILURE_OUTCOMES = ["打ち切り", "別案変更", "対象消滅"] as const;

/** 初回で完了しなかった完了サブタスク（親案件つき、検証スコープ内）。 */
function failedFirstDoneSubs(itemsInput: Item[]): RecordedSub[] {
  const out: RecordedSub[] = [];
  for (const item of verificationScopeItems(itemsInput)) {
    for (const s of item.subtasks) {
      if (s.done && s.first_pass === false) out.push({ item, sub: s });
    }
  }
  return out;
}

/** 原因ジャンルの表示値：未記録（null）は「不明」に畳む。 */
function causeOf(s: Subtask): string {
  return s.failure_cause ?? "不明";
}

type FailureRecordEntry =
  ApiResponse<typeof api, "getFailureRecords">["entries"][number];

/* 検証タブの内訳（失敗記録・ブラウザ作業一覧）の遅延取得の再試行
   設定（2026-11-20、subtask 624）。読み取りは副作用が無いので、
   15秒の見切り（READ_ACTION_TIMEOUT_MS）を含む一過性の失敗では
   即エラーにせず、間隔を広げながら2回まで自動で再試行する。
   それでも失敗したら、呼び出し側が DetailLoadError の再読み込み
   ボタンで手動の再取得へつなぐ。 */
const DETAIL_QUERY_RETRY = 2;
const detailQueryRetryDelay = (attemptIndex: number): number =>
  Math.min(1_000 * 2 ** attemptIndex, 5_000);

/** 内訳の取得失敗表示：文言＋再読み込みボタン（結果報告の遅延取得と
    同じ流儀）。再取得中は呼び出し側が読み込み中表示を優先するため、
    この表示が出ているのは再試行まで尽きて止まったときだけになる。 */
function DetailLoadError({
  message,
  ariaLabel,
  onRetry,
}: {
  message: string;
  ariaLabel: string;
  onRetry: () => void;
}) {
  return (
    <p className="text-xs text-[var(--dim)]">
      {message}
      <button
        type="button"
        aria-label={ariaLabel}
        onClick={onRetry}
        className="ml-2 font-bold underline"
        style={{ color: "var(--accent)" }}
      >
        再読み込み
      </button>
    </p>
  );
}

/** 失敗記録の詳細行（recovery_detail 込み）を遅延取得する。
    listSummary には詳しい中身を載せない方針なので、ドリルダウンを
    開いたときだけ getFailureRecords を叩く。原因ブロックとリカバリ
    ブロックで queryKey を共有し、取得は1回で済ませる。 */
function useFailureRecords(enabled: boolean) {
  const demoMode = useDemoMode();
  return useQuery({
    queryKey: ["failure-records"],
    queryFn: async () =>
      await withActionTimeout(
        api.getFailureRecords({}),
        READ_ACTION_TIMEOUT_MS,
      ),
    enabled: enabled && !demoMode,
    retry: DETAIL_QUERY_RETRY,
    retryDelay: detailQueryRetryDelay,
  });
}

/** ドリルダウンのサブタスク行：タップでリカバリの詳しい中身
    （変更前→変更後）を開く。 */
function FailureRecordRow({
  entry,
  open,
  onToggle,
}: {
  entry: FailureRecordEntry;
  open: boolean;
  onToggle: () => void;
}) {
  const s = entry.subtask;
  return (
    <li className="rounded-lg border border-[var(--border)] bg-[var(--bg)]">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`「${s.title}」のリカバリの詳しい中身を${open ? "閉じる" : "開く"}`}
        onClick={onToggle}
        className="flex w-full items-baseline gap-2 px-2.5 py-2 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-bold text-[var(--dim)]">
            {entry.item_title}
          </span>
          <span className="block text-sm leading-snug text-[var(--text)]">
            {s.title}
          </span>
        </span>
        {s.recovery_method != null && (
          <span className="shrink-0 text-[11px] font-bold text-[var(--dim)]">
            {s.recovery_method}
          </span>
        )}
        <span className="shrink-0 text-xs text-[var(--dim)]" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
      </button>
      {open && (
        <div className="border-t border-dashed border-[var(--border)] px-2.5 py-2">
          {s.recovery_detail ? (
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--text)]">
              {s.recovery_detail}
            </p>
          ) : (
            <p className="text-xs text-[var(--dim)]">
              詳しい中身は未記録です（リカバリ方法のみ記録されています）
            </p>
          )}
        </div>
      )}
    </li>
  );
}

/** 符号つき所要時間：「+25分」「-1時間5分」「±0分」。 */
function fmtSignedDurationMs(ms: number): string {
  if (Math.abs(ms) < 60_000) return "±0分";
  return `${ms > 0 ? "+" : "-"}${fmtDurationMs(Math.abs(ms))}`;
}

/** 失敗が記録された月（YYYY-MM）：実績の終了月、無ければ更新月。 */
function subtaskMonthKey(s: Subtask): string | null {
  const d = s.end_at ? parseDeadline(s.end_at) : null;
  const dt = d ?? new Date(s.updated_at);
  if (Number.isNaN(dt.getTime())) return null;
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
}

/** 原因ジャンル別の集計：件数・割合・追加コスト（追加試行と所要時間）。
    ジャンル行をタップすると内訳が開き、その原因で過去に成功した
    直し方（リカバリ方法＋詳しい中身）と全サブタスクのドリルダウンが
    読める（統計を改善に使うための表示、2026-11-18）。追加コストの
    2項目には、ジャンル間の最大値でスケールした横棒も付ける
    （2026-11-23、subtask 1243）。 */
function FailureCauseBlock({ items }: { items: Item[] }) {
  const failed = failedFirstDoneSubs(items);
  const total = failed.length;
  const unknownCount = failed.filter((r) => causeOf(r.sub) === "不明").length;
  const [openCause, setOpenCause] = useState<string | null>(null);
  const [openSubId, setOpenSubId] = useState<number | null>(null);
  const recordsQuery = useFailureRecords(openCause != null);
  const records = recordsQuery.data?.entries ?? [];
  const rows = FAILURE_CAUSES.map((cause, causeIndex) => {
    const subs = failed
      .filter((r) => causeOf(r.sub) === cause)
      .map((r) => r.sub);
    const durations = subs
      .map(subtaskDurationMs)
      .filter((d): d is number => d != null);
    return {
      cause,
      color:
        cause === "不明" ? "var(--dim)" : shareColorAt(causeIndex),
      n: subs.length,
      addAttempts: subs.reduce((sum, s) => sum + Math.max(0, s.attempts - 1), 0),
      totalDurationMs: durations.reduce((sum, d) => sum + d, 0),
      durationSample: durations.length,
    };
  }).filter((r) => r.n > 0);
  // 追加コストの横棒のスケール：ジャンル間の最大値で比べる（2026-11-23、
  // subtask 1243。割合の分母が無いので EfficiencyBars の所要時間と同じ
  // 最大値スケール）。
  const maxAddAttempts = Math.max(0, ...rows.map((r) => r.addAttempts));
  const maxTotalDurationMs = Math.max(
    0,
    ...rows.map((r) => r.totalDurationMs),
  );
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
      <h3 className="mb-1 text-sm font-extrabold tracking-tight text-[var(--text)]">
        初回失敗の原因ジャンル
        <span className="ml-2 text-xs font-medium text-[var(--dim)]">
          対象{total}件
        </span>
      </h3>
      <p className="mb-2 text-xs text-[var(--dim)]">
        初回で完了しなかった完了サブタスクの内訳。不明は{unknownCount}件
        {total > 0
          ? `（${Math.round((unknownCount / total) * 100)}%）`
          : ""}
        で、完了時の記録と後からの再分類で減らしていきます。ジャンルをタップすると、その原因で過去に成功した直し方と、各サブタスクの詳しい中身が開きます。
      </p>
      {total === 0 ? (
        <p className="text-xs text-[var(--dim)]">記録なし</p>
      ) : (
        <>
          {total > 0 && (
            <div className="mb-3">
              <StackedShareBar
                data={rows.map((r) => ({
                  name: r.cause,
                  value: r.n,
                  color: r.color,
                }))}
                total={total}
                showLegend={false}
              />
            </div>
          )}
          <ul className="space-y-2.5">
            {rows.map((r) => {
              const pct = Math.round((r.n / total) * 100);
              const open = openCause === r.cause;
            const causeRecords = open
              ? records.filter((e) => causeOf(e.subtask) === r.cause)
              : [];
            // この原因で最終的に成功した直し方：最終結果が付いて
            // いない（＝成功）もので、リカバリ方法か詳しい中身の
            // どちらかが記録されているもの。
            const successFixes = causeRecords.filter(
              (e) =>
                e.subtask.failure_outcome == null &&
                (e.subtask.recovery_method != null ||
                  e.subtask.recovery_detail != null),
            );
            return (
              <li key={r.cause}>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-label={`原因「${r.cause}」の内訳を${open ? "閉じる" : "開く"}`}
                  onClick={() => {
                    setOpenCause(open ? null : r.cause);
                    setOpenSubId(null);
                  }}
                  className="block w-full text-left"
                >
                  <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                    <span
                      className="h-2.5 w-2.5 shrink-0 self-center rounded-sm"
                      style={{ background: r.color }}
                      aria-hidden="true"
                    />
                    <span className="font-bold text-[var(--text)]">
                      {r.cause}
                    </span>
                    <span className="text-xs font-bold text-[var(--text)]">
                      {r.n}件（{pct}%）
                    </span>
                    <span className="text-xs text-[var(--dim)]">
                      追加試行 {r.addAttempts}回
                    </span>
                    <span className="text-xs text-[var(--dim)]">
                      所要時間の合計{" "}
                      {r.durationSample > 0
                        ? fmtDurationMs(r.totalDurationMs)
                        : "—"}
                      {r.durationSample > 0 &&
                        r.durationSample < r.n &&
                        `（${r.durationSample}件分）`}
                    </span>
                    <span
                      className="ml-auto shrink-0 text-xs text-[var(--dim)]"
                      aria-hidden="true"
                    >
                      {open ? "▾" : "▸"}
                    </span>
                  </p>
                </button>
                {/* 追加コストの横棒：どのジャンルが追加試行・所要時間を
                    食っているかを、数字だけでなく長さでも比べられる
                    ようにする（2026-11-23、subtask 1243）。 */}
                <div className="mt-1.5 space-y-1">
                  <div className="flex h-5 items-center gap-2">
                    <span className="w-14 shrink-0 text-right text-[11px] text-[var(--dim)]">
                      追加試行
                    </span>
                    <div
                      className="h-3 flex-1 overflow-hidden rounded bg-[var(--border)]"
                      role="img"
                      aria-label={`${r.cause}の追加試行 ${r.addAttempts}回`}
                    >
                      <div
                        className="h-full rounded"
                        style={{
                          width: `${barPct(r.addAttempts, maxAddAttempts)}%`,
                          background: r.color,
                        }}
                      />
                    </div>
                    <span className="w-36 shrink-0 whitespace-nowrap text-xs font-bold text-[var(--text)]">
                      {r.addAttempts}回
                    </span>
                  </div>
                  {r.durationSample > 0 && (
                    <div className="flex h-5 items-center gap-2">
                      <span className="w-14 shrink-0 text-right text-[11px] text-[var(--dim)]">
                        所要時間
                      </span>
                      <div
                        className="h-3 flex-1 overflow-hidden rounded bg-[var(--border)]"
                        role="img"
                        aria-label={`${r.cause}の所要時間の合計 ${fmtDurationMs(r.totalDurationMs)}`}
                      >
                        <div
                          className="h-full rounded"
                          style={{
                            width: `${barPct(r.totalDurationMs, maxTotalDurationMs)}%`,
                            background: r.color,
                          }}
                        />
                      </div>
                      <span className="w-36 shrink-0 whitespace-nowrap text-xs font-bold text-[var(--text)]">
                        合計 {fmtDurationMs(r.totalDurationMs)}
                      </span>
                    </div>
                  )}
                </div>
                {open && (
                  <div className="mt-2 space-y-3">
                    {recordsQuery.data == null &&
                    (recordsQuery.isPending || recordsQuery.isFetching) ? (
                      <p className="text-xs text-[var(--dim)]">
                        内訳を読み込み中…
                      </p>
                    ) : recordsQuery.data == null && recordsQuery.isError ? (
                      <DetailLoadError
                        message="内訳を読み込めませんでした"
                        ariaLabel="失敗記録の内訳を再読み込みする"
                        onRetry={() => {
                          void recordsQuery.refetch();
                        }}
                      />
                    ) : (
                      <>
                        <div>
                          <p className="mb-1.5 text-xs font-bold text-[var(--text)]">
                            この原因で成功した直し方（過去の事例）
                          </p>
                          {successFixes.length === 0 ? (
                            <p className="text-xs text-[var(--dim)]">
                              成功した直し方の記録はまだありません
                            </p>
                          ) : (
                            <ul className="space-y-2">
                              {successFixes.map((e) => (
                                <li
                                  key={e.subtask.id}
                                  className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2"
                                >
                                  <p className="flex flex-wrap items-baseline gap-x-2">
                                    <span className="text-xs font-bold text-[var(--dim)]">
                                      {e.item_title}
                                    </span>
                                    {e.subtask.recovery_method != null && (
                                      <span
                                        className="text-[11px] font-bold"
                                        style={{ color: "var(--done)" }}
                                      >
                                        {e.subtask.recovery_method}
                                      </span>
                                    )}
                                  </p>
                                  <p className="text-sm leading-snug text-[var(--text)]">
                                    {e.subtask.title}
                                  </p>
                                  {e.subtask.recovery_detail ? (
                                    <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-[var(--text)]">
                                      {e.subtask.recovery_detail}
                                    </p>
                                  ) : (
                                    <p className="mt-1 text-xs text-[var(--dim)]">
                                      詳しい中身は未記録です
                                    </p>
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                        <div>
                          <p className="mb-1.5 text-xs font-bold text-[var(--text)]">
                            この原因のサブタスク（タップで詳しい中身）
                          </p>
                          {causeRecords.length === 0 ? (
                            <p className="text-xs text-[var(--dim)]">
                              記録なし
                            </p>
                          ) : (
                            <ul className="space-y-1.5">
                              {causeRecords.map((e) => (
                                <FailureRecordRow
                                  key={e.subtask.id}
                                  entry={e}
                                  open={openSubId === e.subtask.id}
                                  onToggle={() =>
                                    setOpenSubId(
                                      openSubId === e.subtask.id
                                        ? null
                                        : e.subtask.id,
                                    )
                                  }
                                />
                              ))}
                            </ul>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </li>
            );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

/** リカバリ方法の集計＋やり直してもダメだった事例。
    方法の行をタップするとその方法のサブタスク一覧が開き、各行を
    タップするとリカバリの詳しい中身（変更前→変更後）が読める
    （ドリルダウン、2026-11-18）。 */
function RecoveryBlock({ items }: { items: Item[] }) {
  const failed = failedFirstDoneSubs(items);
  const total = failed.length;
  const methodRows = RECOVERY_METHODS.map((m, methodIndex) => ({
    name: m,
    n: failed.filter((r) => r.sub.recovery_method === m).length,
    color: shareColorAt(methodIndex),
  })).filter((r) => r.n > 0);
  const unrecorded = failed.filter(
    (r) => r.sub.recovery_method == null && r.sub.failure_outcome == null,
  ).length;
  const recoveryShareData: { name: string; value: number; color: string }[] = [
    ...methodRows.map((r) => ({
      name: r.name,
      value: r.n,
      color: r.color,
    })),
    ...(unrecorded > 0
      ? [{ name: "リカバリ未記録", value: unrecorded, color: "var(--dim)" }]
      : []),
  ];
  const recoveryRemainder =
    total -
    recoveryShareData.reduce((sum, d) => sum + d.value, 0);
  if (recoveryRemainder > 0) {
    recoveryShareData.push({
      name: "その他（方法の記録なし）",
      value: recoveryRemainder,
      color: "#64748b",
    });
  }
  // 開いている方法（"__unrecorded__" はリカバリ未記録の行）。
  const [openMethod, setOpenMethod] = useState<string | null>(null);
  const [openSubId, setOpenSubId] = useState<number | null>(null);
  // ダメだった事例アコーディオンで開いている結果ジャンル（単一オープン）。
  const [openOutcome, setOpenOutcome] = useState<string | null>(null);
  const recordsQuery = useFailureRecords(openMethod != null);
  const records = recordsQuery.data?.entries ?? [];
  const recordsFor = (key: string): FailureRecordEntry[] =>
    key === "__unrecorded__"
      ? records.filter(
          (e) =>
            e.subtask.recovery_method == null &&
            e.subtask.failure_outcome == null,
        )
      : records.filter((e) => e.subtask.recovery_method === key);
  const renderDrilldown = (key: string) => {
    if (openMethod !== key) return null;
    const list = recordsFor(key);
    return (
      <div className="mt-2">
        {recordsQuery.data == null &&
        (recordsQuery.isPending || recordsQuery.isFetching) ? (
          <p className="text-xs text-[var(--dim)]">内訳を読み込み中…</p>
        ) : recordsQuery.data == null && recordsQuery.isError ? (
          <DetailLoadError
            message="内訳を読み込めませんでした"
            ariaLabel="失敗記録の内訳を再読み込みする"
            onRetry={() => {
              void recordsQuery.refetch();
            }}
          />
        ) : list.length === 0 ? (
          <p className="text-xs text-[var(--dim)]">記録なし</p>
        ) : (
          <ul className="space-y-1.5">
            {list.map((e) => (
              <FailureRecordRow
                key={e.subtask.id}
                entry={e}
                open={openSubId === e.subtask.id}
                onToggle={() =>
                  setOpenSubId(
                    openSubId === e.subtask.id ? null : e.subtask.id,
                  )
                }
              />
            ))}
          </ul>
        )}
      </div>
    );
  };
  const toggleMethod = (key: string) => {
    setOpenMethod(openMethod === key ? null : key);
    setOpenSubId(null);
  };
  // ダメだった事例：最終結果（打ち切り等）が記録されたもの。
  // 完了扱いで閉じたものに限らず、結果が付いた全サブタスクを拾う。
  const gaveUp: RecordedSub[] = [];
  for (const item of verificationScopeItems(items)) {
    for (const s of item.subtasks) {
      if (s.failure_outcome != null) gaveUp.push({ item, sub: s });
    }
  }
  const outcomeRows = FAILURE_OUTCOMES.map((o) => ({
    name: o,
    n: gaveUp.filter((r) => r.sub.failure_outcome === o).length,
  })).filter((r) => r.n > 0);
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
      <h3 className="mb-1 text-sm font-extrabold tracking-tight text-[var(--text)]">
        リカバリ方法（どうやって成功したか）
        <span className="ml-2 text-xs font-medium text-[var(--dim)]">
          対象{total}件
        </span>
      </h3>
      <p className="mb-2 text-xs text-[var(--dim)]">
        方法をタップするとその方法のサブタスクが開き、各行をタップすると詳しい中身（何をどう変えたか）が読めます。
      </p>
      {total === 0 ? (
        <p className="text-xs text-[var(--dim)]">記録なし</p>
      ) : (
        <>
          {total > 0 && (
            <div className="mb-3">
              <StackedShareBar
                data={recoveryShareData}
                total={total}
                showLegend={false}
              />
            </div>
          )}
          {methodRows.length === 0 && unrecorded === 0 ? (
            <p className="text-xs text-[var(--dim)]">記録なし</p>
          ) : (
            <ul className="space-y-2">
              {methodRows.map((r) => {
                const pct = Math.round((r.n / total) * 100);
                const open = openMethod === r.name;
                return (
                  <li key={r.name}>
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-label={`リカバリ方法「${r.name}」のサブタスクを${open ? "閉じる" : "開く"}`}
                      onClick={() => toggleMethod(r.name)}
                      className="block w-full text-left"
                    >
                      <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                        <span
                          className="h-2.5 w-2.5 shrink-0 self-center rounded-sm"
                          style={{ background: r.color }}
                          aria-hidden="true"
                        />
                        <span className="font-bold text-[var(--text)]">
                          {r.name}
                        </span>
                        <span className="text-xs font-bold text-[var(--text)]">
                          {r.n}件（{pct}%）
                        </span>
                        <span
                          className="ml-auto shrink-0 text-xs text-[var(--dim)]"
                          aria-hidden="true"
                        >
                          {open ? "▾" : "▸"}
                        </span>
                      </p>
                    </button>
                    {renderDrilldown(r.name)}
                  </li>
                );
              })}
              {unrecorded > 0 && (
                <li>
                  <button
                    type="button"
                    aria-expanded={openMethod === "__unrecorded__"}
                    aria-label={`リカバリ未記録のサブタスクを${openMethod === "__unrecorded__" ? "閉じる" : "開く"}`}
                    onClick={() => toggleMethod("__unrecorded__")}
                    className="block w-full text-left"
                  >
                    <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                      <span
                        className="h-2.5 w-2.5 shrink-0 self-center rounded-sm"
                        style={{ background: "var(--dim)" }}
                        aria-hidden="true"
                      />
                      <span className="font-bold text-[var(--text)]">
                        リカバリ未記録
                      </span>
                      <span className="text-xs font-bold text-[var(--text)]">
                        {unrecorded}件（{Math.round((unrecorded / total) * 100)}
                        %）
                      </span>
                      <span className="text-xs text-[var(--dim)]">
                        完了時の記録が始まる前の分が中心です
                      </span>
                      <span
                        className="ml-auto shrink-0 text-xs text-[var(--dim)]"
                        aria-hidden="true"
                      >
                        {openMethod === "__unrecorded__" ? "▾" : "▸"}
                      </span>
                    </p>
                  </button>
                  {renderDrilldown("__unrecorded__")}
                </li>
              )}
            </ul>
          )}
        </>
      )}
      <p className="mb-1 mt-4 text-xs font-bold text-[var(--dim)]">
        やり直してもダメだった事例
        <span className="ml-1.5 font-medium">{gaveUp.length}件</span>
      </p>
      {gaveUp.length === 0 ? (
        <p className="text-xs text-[var(--dim)]">
          記録なし（打ち切り・別案変更・対象消滅と記録されたものはまだありません）
        </p>
      ) : (
        <>
          <p className="text-xs text-[var(--dim)]">
            結果ジャンルをタップすると、そのジャンルの事例だけが開きます。
          </p>
          <ul className="mt-1.5 space-y-1.5">
            {outcomeRows.map((r) => {
              const open = openOutcome === r.name;
              const cases = gaveUp.filter(
                (g) => g.sub.failure_outcome === r.name,
              );
              return (
                <li key={r.name}>
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-label={`結果ジャンル「${r.name}」の事例${r.n}件を${open ? "閉じる" : "開く"}`}
                    onClick={() =>
                      setOpenOutcome(open ? null : r.name)
                    }
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left"
                  >
                    <span
                      className="text-sm font-bold"
                      style={{ color: "var(--prio-high)" }}
                    >
                      {r.name}
                    </span>
                    <span className="text-xs font-bold text-[var(--text)]">
                      {r.n}件
                    </span>
                    <span
                      className="ml-auto shrink-0 text-xs text-[var(--dim)]"
                      aria-hidden="true"
                    >
                      {open ? "▾" : "▸"}
                    </span>
                  </button>
                  {open && (
                    <ul className="mt-1.5 space-y-2 px-2">
                      {cases.map((c) => (
                        <li key={c.sub.id} className="text-sm">
                          <p className="flex flex-wrap items-baseline gap-x-2">
                            <span className="font-bold text-[var(--text)]">
                              {c.item.title}
                            </span>
                            <span
                              className="text-xs font-bold"
                              style={{ color: "var(--prio-high)" }}
                            >
                              {c.sub.failure_outcome}
                            </span>
                            <span className="text-xs text-[var(--dim)]">
                              原因：{causeOf(c.sub)}
                            </span>
                          </p>
                          <p className="text-[var(--text)]">
                            {c.sub.title}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

/** 推定のズレ（統計）：カテゴリ別に、所要時間の比率（実績÷推定）と
    開始・終了のズレの中央値を出す。推定・実績の両方が揃った
    サブタスクだけが対象。比率が1より大きい＝実績の方が長く、
    見積もりが楽観的だったということ。 */
function EstimateGapBlock({ items }: { items: Item[] }) {
  const byCategory = new Map<
    string,
    { ratios: number[]; startLags: number[]; endLags: number[] }
  >();
  for (const item of verificationScopeItems(items)) {
    for (const s of item.subtasks) {
      if (!s.est_start_at || !s.est_end_at || !s.start_at || !s.end_at)
        continue;
      const es = parseDeadline(s.est_start_at);
      const ee = parseDeadline(s.est_end_at);
      const st = parseDeadline(s.start_at);
      const en = parseDeadline(s.end_at);
      if (!es || !ee || !st || !en) continue;
      const estDur = ee.getTime() - es.getTime();
      const actDur = en.getTime() - st.getTime();
      if (estDur <= 0 || actDur < 0) continue;
      const bucket = byCategory.get(item.category) ?? {
        ratios: [],
        startLags: [],
        endLags: [],
      };
      bucket.ratios.push(actDur / estDur);
      bucket.startLags.push(st.getTime() - es.getTime());
      bucket.endLags.push(en.getTime() - ee.getTime());
      byCategory.set(item.category, bucket);
    }
  }
  const rows = [...byCategory.entries()]
    .map(([category, b]) => ({
      category,
      n: b.ratios.length,
      ratioMedian: medianOf(b.ratios),
      startLagMedian: medianOf(b.startLags),
      endLagMedian: medianOf(b.endLags),
    }))
    .sort((a, b) => b.n - a.n);
  // 比率バーのスケール：1.0の基準線が必ず画面内に入るよう、最大比率と
  // 1.25の大きい方を上限にする。
  const ratioScaleMax = Math.max(
    1.25,
    ...rows.map((r) => r.ratioMedian ?? 0),
  );
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
      <h3 className="mb-1 text-sm font-extrabold tracking-tight text-[var(--text)]">
        推定のズレ（カテゴリ別・中央値）
      </h3>
      <p className="mb-2 text-xs text-[var(--dim)]">
        推定と実績の両方があるサブタスクだけが対象。比率は「実績の所要時間
        ÷ 推定の所要時間」で、1.0がぴったり、大きいほど実績が長く
        （見積もりが楽観的）、小さいほど実績が短い（見積もりが悲観的）。
        バーの縦線が1.0（ぴったり）の位置です。
      </p>
      {rows.length === 0 ? (
        <p className="text-xs text-[var(--dim)]">記録なし</p>
      ) : (
        <ul className="space-y-2.5">
          {rows.map((r) => {
            const tendency =
              r.ratioMedian == null
                ? ""
                : r.ratioMedian > 1.15
                  ? "実績が長め（見積もり楽観的）"
                  : r.ratioMedian < 0.85
                    ? "実績が短め（見積もり悲観的）"
                    : "ほぼぴったり";
            return (
              <li key={r.category}>
                <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="font-bold text-[var(--text)]">
                    {r.category}
                  </span>
                  <span className="text-xs text-[var(--dim)]">
                    n={r.n}
                  </span>
                  <span className="text-xs font-bold text-[var(--text)]">
                    比率{" "}
                    {r.ratioMedian != null
                      ? `${r.ratioMedian.toFixed(2)}×`
                      : "—"}
                  </span>
                  <span className="text-xs text-[var(--dim)]">
                    {tendency}
                  </span>
                </p>
                {r.ratioMedian != null && (
                  <div
                    className="relative mt-1 h-3 overflow-hidden rounded bg-[var(--border)]"
                    role="img"
                    aria-label={`${r.category} 比率 ${r.ratioMedian.toFixed(2)}倍（1.0がぴったり）`}
                  >
                    <div
                      className="h-full rounded"
                      style={{
                        width: `${Math.min(100, (r.ratioMedian / ratioScaleMax) * 100)}%`,
                        background:
                          r.ratioMedian > 1.15
                            ? "var(--prio-high)"
                            : r.ratioMedian < 0.85
                              ? // グラフ専用色（段1レビュー指摘2）。
                                // 状態色の --working とは分ける。
                                "var(--graph-short)"
                              : "var(--done)",
                      }}
                    />
                    <div
                      className="absolute inset-y-0 w-0.5 bg-[var(--text)]"
                      style={{
                        left: `calc(${(1 / ratioScaleMax) * 100}% - 1px)`,
                      }}
                      aria-hidden="true"
                    />
                  </div>
                )}
                <p className="mt-0.5 text-xs text-[var(--dim)]">
                  開始のズレ中央値{" "}
                  {r.startLagMedian != null
                    ? fmtSignedDurationMs(r.startLagMedian)
                    : "—"}
                  （+は推定より遅く開始） ・ 終了のズレ中央値{" "}
                  {r.endLagMedian != null
                    ? fmtSignedDurationMs(r.endLagMedian)
                    : "—"}
                  （+は推定より遅く終了）
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** 待ち時間と実作業時間：登録（created_at）→開始が「着手までの
    待ち」、開始→終了が「実作業」。全体の中央値＋カテゴリ別。 */
function TimingBlock({ items }: { items: Item[] }) {
  const scoped = verificationScopeItems(items);
  const collect = (
    list: Item[],
  ): { waitMedian: number | null; waitN: number; workMedian: number | null; workN: number } => {
    const waits: number[] = [];
    const works: number[] = [];
    for (const item of list) {
      for (const s of item.subtasks) {
        if (s.start_at) {
          const st = parseDeadline(s.start_at);
          const created = new Date(s.created_at).getTime();
          if (st && !Number.isNaN(created)) {
            const w = st.getTime() - created;
            // 登録より前に始まっている記録（後から登録した分）は
            // 待ち時間として数えない。30日超も記録の都合とみて外す。
            if (w >= 0 && w <= 30 * 24 * 3_600_000) waits.push(w);
          }
        }
        const d = subtaskDurationMs(s);
        if (d != null) works.push(d);
      }
    }
    return {
      waitMedian: medianOf(waits),
      waitN: waits.length,
      workMedian: medianOf(works),
      workN: works.length,
    };
  };
  const overall = collect(scoped);
  const categories = [...new Set(scoped.map((i) => i.category))]
    .map((category) => ({
      category,
      ...collect(scoped.filter((i) => i.category === category)),
    }))
    .filter((r) => r.waitN > 0 || r.workN > 0)
    .sort((a, b) => b.workN - a.workN);
  // カテゴリ別バーの共通スケール（待ち・実作業を通じた中央値の最大）。
  const timingScaleMax = Math.max(
    1,
    ...categories.flatMap((r) => [r.waitMedian ?? 0, r.workMedian ?? 0]),
  );
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
      <h3 className="mb-1 text-sm font-extrabold tracking-tight text-[var(--text)]">
        待ち時間と実作業時間（中央値）
      </h3>
      <p className="mb-2 text-xs text-[var(--dim)]">
        着手までの待ち＝登録→開始、実作業＝開始→完了。並行作業の重なりは
        含まれます。
      </p>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-lg bg-[var(--bg)] p-3 text-center">
          <p className="text-[11px] font-bold text-[var(--dim)]">
            着手までの待ち
          </p>
          <p className="vis-num mt-1 text-2xl font-black leading-none text-[var(--text)]">
            {overall.waitMedian != null
              ? fmtDurationMs(overall.waitMedian)
              : "—"}
          </p>
          <p className="mt-1 text-[11px] text-[var(--dim)]">
            中央値（{overall.waitN}件）
          </p>
        </div>
        <div className="rounded-lg bg-[var(--bg)] p-3 text-center">
          <p className="text-[11px] font-bold text-[var(--dim)]">実作業</p>
          <p className="vis-num mt-1 text-2xl font-black leading-none text-[var(--text)]">
            {overall.workMedian != null
              ? fmtDurationMs(overall.workMedian)
              : "—"}
          </p>
          <p className="mt-1 text-[11px] text-[var(--dim)]">
            中央値（{overall.workN}件）
          </p>
        </div>
      </div>
      {categories.length > 0 && (
        <ul className="mt-2.5 space-y-2.5">
          {categories.map((r) => (
            <li key={r.category}>
              <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className="font-bold text-[var(--text)]">
                  {r.category}
                </span>
                <span className="text-xs text-[var(--dim)]">
                  待ち{" "}
                  {r.waitMedian != null ? fmtDurationMs(r.waitMedian) : "—"}
                  （{r.waitN}件）
                </span>
                <span className="text-xs text-[var(--dim)]">
                  実作業{" "}
                  {r.workMedian != null ? fmtDurationMs(r.workMedian) : "—"}
                  （{r.workN}件）
                </span>
              </p>
              <div className="mt-1 space-y-1">
                <div className="flex h-4 items-center gap-2">
                  <span className="w-10 shrink-0 text-right text-[11px] text-[var(--dim)]">
                    待ち
                  </span>
                  <div
                    className="h-2.5 flex-1 overflow-hidden rounded bg-[var(--border)]"
                    role="img"
                    aria-label={`${r.category} 待ち中央値 ${r.waitMedian != null ? fmtDurationMs(r.waitMedian) : "記録なし"}`}
                  >
                    <div
                      className="h-full rounded"
                      style={{
                        width: `${((r.waitMedian ?? 0) / timingScaleMax) * 100}%`,
                        // グラフ専用色（段1レビュー指摘2）。対応待ちの
                        // 文字色 --waiting-text とは分ける。
                        background: "var(--graph-wait)",
                      }}
                    />
                  </div>
                </div>
                <div className="flex h-4 items-center gap-2">
                  <span className="w-10 shrink-0 text-right text-[11px] text-[var(--dim)]">
                    実作業
                  </span>
                  <div
                    className="h-2.5 flex-1 overflow-hidden rounded bg-[var(--border)]"
                    role="img"
                    aria-label={`${r.category} 実作業中央値 ${r.workMedian != null ? fmtDurationMs(r.workMedian) : "記録なし"}`}
                  >
                    <div
                      className="h-full rounded"
                      style={{
                        width: `${((r.workMedian ?? 0) / timingScaleMax) * 100}%`,
                        background: "var(--accent)",
                      }}
                    />
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 再発の見える化：原因ジャンルを月ごとの積み上げバーで見せる。
    同じジャンルが複数月に出ていれば「再発あり」と出す。 */
function RecurrenceBlock({ items }: { items: Item[] }) {
  const failed = failedFirstDoneSubs(items);
  const monthsSet = new Set<string>();
  for (const r of failed) {
    const m = subtaskMonthKey(r.sub);
    if (m) monthsSet.add(m);
  }
  const months = [...monthsSet].sort().slice(-6);
  const rows = FAILURE_CAUSES.map((cause) => {
    const counts = months.map(
      (m) =>
        failed.filter(
          (r) => causeOf(r.sub) === cause && subtaskMonthKey(r.sub) === m,
        ).length,
    );
    return { cause, counts, total: counts.reduce((a, b) => a + b, 0) };
  }).filter((r) => r.total > 0);
  // 月ごとの合計（積み上げバーの長さの基準は最大の月）。
  const monthTotals = months.map((_, i) =>
    rows.reduce((sum, r) => sum + (r.counts[i] ?? 0), 0),
  );
  const maxMonthTotal = Math.max(1, ...monthTotals);
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
      <h3 className="mb-1 text-sm font-extrabold tracking-tight text-[var(--text)]">
        原因ジャンルの月次推移（再発チェック）
      </h3>
      <p className="mb-2 text-xs text-[var(--dim)]">
        初回失敗の発生月ごとの件数。同じジャンルが複数月に現れる＝
        同じ失敗が繰り返されているサインです。
      </p>
      {rows.length === 0 || months.length === 0 ? (
        <p className="text-xs text-[var(--dim)]">記録なし</p>
      ) : (
        <>
          {/* 月ごとの積み上げバー：1行＝1か月、色の区切りが原因ジャンル。 */}
          <ul className="space-y-1.5">
            {months.map((m, mi) => {
              const total = monthTotals[mi] ?? 0;
              const segs = rows.filter((r) => (r.counts[mi] ?? 0) > 0);
              const ariaText =
                `${m} 合計${total}件。` +
                segs
                  .map((r) => `${r.cause} ${r.counts[mi] ?? 0}件`)
                  .join("、");
              return (
                <li key={m} className="flex h-6 items-center gap-2">
                  <span className="w-12 shrink-0 text-right text-xs font-bold text-[var(--dim)]">
                    {m.slice(2)}
                  </span>
                  <div
                    className="flex h-3.5 flex-1 overflow-hidden rounded bg-[var(--border)]"
                    role="img"
                    aria-label={ariaText}
                  >
                    <div
                      className="flex h-full"
                      style={{
                        width: `${(total / maxMonthTotal) * 100}%`,
                      }}
                    >
                      {segs.map((r) => (
                        <div
                          key={r.cause}
                          className="h-full"
                          style={{
                            width: `${
                              total > 0
                                ? ((r.counts[mi] ?? 0) / total) * 100
                                : 0
                            }%`,
                            background: failureCauseColor(r.cause),
                          }}
                        />
                      ))}
                    </div>
                  </div>
                  <span className="w-12 shrink-0 whitespace-nowrap text-xs font-bold text-[var(--text)]">
                    {total}件
                  </span>
                </li>
              );
            })}
          </ul>
          {/* 凡例＋ジャンル別の内訳と再発判定。 */}
          <ul className="mt-3 space-y-1 border-t border-[var(--border)] pt-2.5">
            {rows.map((r) => {
              const activeMonths = r.counts.filter((c) => c > 0).length;
              const monthlyText = months
                .map((m, i) =>
                  (r.counts[i] ?? 0) > 0
                    ? `${m.slice(2)} ${(r.counts[i] ?? 0).toLocaleString()}件`
                    : null,
                )
                .filter((t): t is string => t != null)
                .join(" ・ ");
              return (
                <li
                  key={r.cause}
                  className="flex flex-wrap items-baseline gap-x-2 text-xs"
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 translate-y-px rounded-sm"
                    style={{ background: failureCauseColor(r.cause) }}
                    aria-hidden="true"
                  />
                  <span className="font-bold text-[var(--text)]">
                    {r.cause}
                  </span>
                  <span className="text-[var(--dim)]">{monthlyText}</span>
                  <span
                    className="ml-auto shrink-0 font-bold"
                    style={{
                      color:
                        activeMonths >= 2
                          ? "var(--prio-high)"
                          : "var(--dim)",
                    }}
                  >
                    {activeMonths >= 2
                      ? `再発あり（${activeMonths}か月）`
                      : "—"}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

interface GenreStat {
  genre: Genre;
  n: number;
  avgAttempts: number | null;
  firstPassRate: number | null;
  firstPassSample: number;
  medianDurationMs: number | null;
  durationSample: number;
}

function computeGenreStats(items: Item[]): GenreStat[] {
  const recorded = recordedDoneSubs(items);
  const stats = GENRES.map((genre) => {
    const subs = recorded
      .filter((r) => inferGenre(r.item.category, r.sub.title) === genre)
      .map((r) => r.sub);
    const n = subs.length;
    const avgAttempts =
      n > 0 ? subs.reduce((sum, s) => sum + s.attempts, 0) / n : null;
    const fp = subs.filter((s) => s.first_pass != null);
    const firstPassRate =
      fp.length > 0
        ? (fp.filter((s) => s.first_pass === true).length / fp.length) * 100
        : null;
    const durations = subs
      .map(subtaskDurationMs)
      .filter((d): d is number => d != null);
    return {
      genre,
      n,
      avgAttempts,
      firstPassRate,
      firstPassSample: fp.length,
      medianDurationMs: medianOf(durations),
      durationSample: durations.length,
    };
  });
  // 件数の多い順。同数はジャンル定義順を保つ（安定ソート）。
  return stats.filter((s) => s.n > 0).sort((a, b) => b.n - a.n);
}

const SHARE_PALETTE = [
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
  "#f97316",
  "#14b8a6",
  "#84cc16",
  "#06b6d4",
  "#ef4444",
  "#eab308",
  "#6366f1",
] as const;

function shareColorAt(index: number): string {
  return SHARE_PALETTE[index % SHARE_PALETTE.length] ?? "#3b82f6";
}

// 経路色：割当は ROUTE_ORDER 順に --graph-1〜4。
// 【subtask 1847、2026-11-29】段6-2（subtask 1804）で統一
// した灰の濃淡4段は隣同士が近く判別しづらかったため、彩度を
// 抑えた色相の違い（藍→紫→黄土→桃灰）＋明度の差で分ける
// 配色へ変えた。区別は StackedShareBar の凡例（色チップ＋
// 経路名＋件数＋割合）の文字も引き続き担う。
const ROUTE_SHARE_COLORS: Record<string, string> = {
  "直接": "var(--graph-1)",
  "サブエージェント": "var(--graph-2)",
  "ブラウザ": "var(--graph-3)",
  "ぴーたん": "var(--graph-4)",
};

// セグメント上の割合文字の色：濃淡化で淡いセグメントが
// 増えたため、全経路ぶんを専用トークン（--graph-N-fg、
// テーマごとに定義）で指定する（段6-2。段2fix1 の
// 「ブラウザ」だけの専用指定を全経路へ拡張した形）。
const ROUTE_SHARE_TEXT_COLORS: Record<string, string> = {
  "直接": "var(--graph-1-fg)",
  "サブエージェント": "var(--graph-2-fg)",
  "ブラウザ": "var(--graph-3-fg)",
  "ぴーたん": "var(--graph-4-fg)",
};

/** 合計100%の積み上げ帯グラフ：内訳を1本の帯で見せる。 */
function StackedShareBar({
  data,
  total,
  valueLabel,
  showLegend = true,
}: {
  data: { name: string; value: number; color: string; textColor?: string }[];
  total: number;
  valueLabel?: (d: { name: string; value: number; color: string }) => string;
  showLegend?: boolean;
}) {
  const ariaLabel =
    `全${total}件の内訳。` +
    data
      .map((d) => {
        const pct = total > 0 ? Math.round((d.value / total) * 100) : 0;
        return `${d.name} ${d.value}件（${pct}%）`;
      })
      .join("、");
  return (
    <div>
      <div
        className="flex h-5 overflow-hidden rounded bg-[var(--border)]"
        role="img"
        aria-label={ariaLabel}
      >
        {data
          .filter((d) => d.value > 0)
          .map((d) => {
            const pct = total > 0 ? (d.value / total) * 100 : 0;
            const pctRounded = Math.round(pct);
            return (
              <div
                key={d.name}
                className="flex h-full items-center justify-center overflow-hidden"
                style={{ width: `${pct}%`, background: d.color }}
              >
                {pctRounded >= 10 && (
                  <span
                    className="text-[11px] font-bold"
                    style={{ color: d.textColor ?? "#ffffff" }}
                  >
                    {pctRounded}%
                  </span>
                )}
              </div>
            );
          })}
      </div>
      {showLegend && (
        <ul className="mt-2 space-y-1">
          {data.map((d) => {
            const pct = total > 0 ? Math.round((d.value / total) * 100) : 0;
            return (
              <li key={d.name} className="flex items-center gap-2 text-xs">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-sm"
                  style={{ background: d.color }}
                  aria-hidden="true"
                />
                <span className="min-w-0 truncate text-[var(--text)]">
                  {d.name}
                </span>
                <span className="ml-auto shrink-0 whitespace-nowrap font-bold text-[var(--text)]">
                  {valueLabel ? valueLabel(d) : `${d.value}件`}（{pct}%）
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** 件数の内訳（合計100%の積み上げ帯グラフ）。 */
function CountBars({
  data,
  total,
}: {
  data: { name: string; value: number; color?: string }[];
  total: number;
}) {
  const colored = data.map((d, i) => ({
    name: d.name,
    value: d.value,
    color: d.color ?? shareColorAt(i),
  }));
  return (
    <StackedShareBar
      data={colored}
      total={total}
      valueLabel={(d) => `全${total}件中 ${d.value}件`}
    />
  );
}

/** 「初回成功率＋所要時間の中央値＋平均試行回数」3本バー（経路別・
    ジャンル別共通）。件数の内訳は親ブロック側の積み上げ帯が担う。
    初回成功率は割合スケール。所要時間と平均試行回数だけは割合の
    分母が無いので、比較対象グループの最大値でスケールする。平均
    試行回数のバーは2026-11-23（subtask 1243）で追加した。 */
function EfficiencyBars({
  name,
  n,
  avgAttempts,
  firstPassRate,
  firstPassSample,
  firstPassCi,
  medianDurationMs,
  maxMedianDurationMs,
  maxAvgAttempts,
}: {
  name: string;
  n: number;
  avgAttempts: number | null;
  firstPassRate: number | null;
  // 初回成功率の分母 n と Wilson 95%信頼区間（2026-11-19 追加、経路別
  // 表示だけが渡す）。未指定なら従来どおり率だけを出す。
  firstPassSample?: number;
  firstPassCi?: { lo: number; hi: number } | null;
  medianDurationMs?: number | null;
  maxMedianDurationMs?: number;
  // 平均試行回数のバーのスケール：比較対象グループの最大値
  // （2026-11-23、subtask 1243）。
  maxAvgAttempts?: number;
}) {
  return (
    <li>
      <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="font-bold text-[var(--text)]">{name}</span>
        <span className="text-xs text-[var(--dim)]">n={n}</span>
        <span className="text-xs text-[var(--dim)]">
          平均試行 {avgAttempts != null ? avgAttempts.toFixed(1) : "—"}回
        </span>
        <span className="text-xs text-[var(--dim)]">
          初回成功率{" "}
          {firstPassRate != null
            ? firstPassSample != null
              ? `${Math.round(firstPassRate)}%（n=${firstPassSample}、95%信頼区間 ${fmtWilson(firstPassCi ?? null)}）`
              : `${Math.round(firstPassRate)}%`
            : "—"}
        </span>
        <span className="text-xs text-[var(--dim)]">
          所要時間の中央値{" "}
          {medianDurationMs != null ? fmtDurationMs(medianDurationMs) : "—"}
        </span>
      </p>
      <div className="mt-1 space-y-1">
        <div className="flex h-5 items-center gap-2">
          <span className="w-14 shrink-0 text-right text-[11px] text-[var(--dim)]">
            初回成功率
          </span>
          <div
            className="h-3 flex-1 overflow-hidden rounded bg-[var(--border)]"
            role="img"
            aria-label={`${name}の初回成功率 ${firstPassRate != null ? (firstPassSample != null ? `${Math.round(firstPassRate)}%（n=${firstPassSample}、95%信頼区間 ${fmtWilson(firstPassCi ?? null)}）` : `${Math.round(firstPassRate)}%`) : "記録なし"}`}
          >
            <div
              className="h-full rounded"
              style={{
                width: `${firstPassRate ?? 0}%`,
                background: "var(--done)",
              }}
            />
          </div>
          <span className="w-36 shrink-0 whitespace-nowrap text-xs font-bold text-[var(--text)]">
            {firstPassRate != null ? `${Math.round(firstPassRate)}%` : "—"}
          </span>
        </div>
        {medianDurationMs != null && (
          <div className="flex h-5 items-center gap-2">
            <span className="w-14 shrink-0 text-right text-[11px] text-[var(--dim)]">
              所要時間
            </span>
            <div
              className="h-3 flex-1 overflow-hidden rounded bg-[var(--border)]"
              role="img"
              aria-label={`${name}の所要時間の中央値 ${fmtDurationMs(medianDurationMs)}`}
            >
              <div
                className="h-full rounded"
                style={{
                  width: `${
                    maxMedianDurationMs != null && maxMedianDurationMs > 0
                      ? (medianDurationMs / maxMedianDurationMs) * 100
                      : 0
                  }%`,
                  background: "var(--action)",
                }}
              />
            </div>
            <span className="w-36 shrink-0 whitespace-nowrap text-xs font-bold text-[var(--text)]">
              中央値 {fmtDurationMs(medianDurationMs)}
            </span>
          </div>
        )}
        {avgAttempts != null && (
          <div className="flex h-5 items-center gap-2">
            <span className="w-14 shrink-0 text-right text-[11px] text-[var(--dim)]">
              平均試行
            </span>
            <div
              className="h-3 flex-1 overflow-hidden rounded bg-[var(--border)]"
              role="img"
              aria-label={`${name}の平均試行回数 ${avgAttempts.toFixed(1)}回`}
            >
              <div
                className="h-full rounded"
                style={{
                  width: `${barPct(avgAttempts, maxAvgAttempts ?? 0)}%`,
                  background: "var(--accent)",
                }}
              />
            </div>
            <span className="w-36 shrink-0 whitespace-nowrap text-xs font-bold text-[var(--text)]">
              平均 {avgAttempts.toFixed(1)}回
            </span>
          </div>
        )}
      </div>
    </li>
  );
}

/** 追加1：ジャンル別の効率（件数・初回成功率・平均試行回数・所要時間の中央値）。 */
function GenreStatsBlock({ items }: { items: Item[] }) {
  const genreStats = computeGenreStats(items);
  const total = genreStats.reduce((sum, g) => sum + g.n, 0);
  const maxMedian = Math.max(
    0,
    ...genreStats.map((g) => g.medianDurationMs ?? 0),
  );
  const maxAvgAttempts = Math.max(
    0,
    ...genreStats.map((g) => g.avgAttempts ?? 0),
  );
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
      <h3 className="mb-2 text-sm font-extrabold tracking-tight text-[var(--text)]">
        ジャンル別の効率（完了サブタスク）
      </h3>
      {genreStats.length === 0 ? (
        <p className="text-xs text-[var(--dim)]">記録なし</p>
      ) : (
        <>
          <p className="mb-1 text-xs font-bold text-[var(--dim)]">
            完了件数の内訳（ジャンル別）
          </p>
          <div className="mb-3">
            <StackedShareBar
              data={genreStats.map((g, i) => ({
                name: g.genre,
                value: g.n,
                color: shareColorAt(i),
              }))}
              total={total}
            />
          </div>
          <ul className="space-y-3">
            {genreStats.map((g) => (
              <EfficiencyBars
                key={g.genre}
                name={g.genre}
                n={g.n}
              avgAttempts={g.avgAttempts}
              firstPassRate={g.firstPassRate}
              medianDurationMs={g.medianDurationMs}
              maxMedianDurationMs={maxMedian}
              maxAvgAttempts={maxAvgAttempts}
            />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** 並べ替えの学習（第2段階＝集計、2026-11-22、subtask 1048）。
    手動の並べ替えの記録（第1段階）をサーバー側で集計した結果を
    「並べ替えの学習」という見出しで出す（先生の相談5の置き場）。
    有効操作数30回未満は「まだ学習中です。操作回数X回／30回」だけ
    を出し、集計は表示しない。30回以上でカテゴリ別の傾向・相手
    との比較・移動履歴（根拠と反例）を出し、本人の訂正（操作の
    除外／傾向の使用停止／傾向の説明の書き換え）をその場でできる。
    訂正の結果は件数の変化としてその場で示す。除外した操作の一覧
    は段階と独立に常時出し（subtask 1120）、除外で学習中へ戻って
    もその場で復元できる。提案（stage3、subtask 1049）は有効操作
    数50回以上のときだけ、このブロック内に別セクション
    （ReorderProposalsSection）として出す。 */
const REORDER_OPERATION_LABELS: Record<string, string> = {
  move_up: "上げ",
  move_down: "下げ",
  move_to_top: "先頭へ",
  move_to_bottom: "後回し",
};

type ReorderLearningEntry = {
  event_id: number;
  item_id: number;
  item_title: string | null;
  category: string;
  operation: string;
  from_rank: number | null;
  to_rank: number;
  overtaken_item_titles: string[];
  overtaken_count: number;
  excluded: boolean;
  created_at: string;
};

/** 除外した操作の一覧（subtask 1120、stage2 レビューの処方）。
    段階（学習中／集計）と独立に表示する：除外で有効操作数が30を
    割って学習中へ戻っても、直前に外した操作を同じ画面から復元
    できる。履歴（直近50件）より古い除外もここから戻せる。 */
function ExcludedReorderOperations({
  entries,
  onRestore,
}: {
  entries: ReorderLearningEntry[];
  onRestore: (eventId: number) => void;
}) {
  if (entries.length === 0) return null;
  return (
    <>
      <p className="mb-1 mt-4 text-xs font-bold text-[var(--dim)]">
        除外した操作（{entries.length}件）
      </p>
      <ul className="space-y-2">
        {entries.map((h) => (
          <li key={h.event_id} className="text-sm">
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-bold text-[var(--text)]">
                {h.item_title ?? `案件${h.item_id}`}
              </span>
              <span className="text-xs text-[var(--dim)]">
                {h.from_rank ?? "—"}位→{h.to_rank}位（
                {REORDER_OPERATION_LABELS[h.operation] ?? h.operation}）
              </span>
              <span className="text-xs text-[var(--dim)]">
                {new Date(h.created_at).toLocaleString("ja-JP")}
              </span>
            </p>
            {h.overtaken_count > 0 && (
              <p className="text-xs text-[var(--dim)]">
                追い越した案件：{h.overtaken_item_titles.join("、")}
                {h.overtaken_item_titles.length < h.overtaken_count
                  ? `ほか${h.overtaken_count - h.overtaken_item_titles.length}件`
                  : ""}
              </p>
            )}
            <p className="mt-1">
              <button
                type="button"
                className="rounded-md border border-[var(--border)] px-2 py-1 text-xs text-[var(--dim)]"
                onClick={() => onRestore(h.event_id)}
              >
                学習対象へ戻す
              </button>
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}

/** 並べ替えの学習・第3段階（個別提案、subtask 1049、2026-11-23）。
    有効操作数50回から、新規案件のキュー投入位置の提案を出す。
    提案ごとに「この位置で入れる／別の位置で入れる／やめておく」
    で回答する。承認はサーバー側で前提（生成時点のキューの並び）
    を再照合し、変わっていれば反映せず候補を更新して返す
    （premise_changed）ので、その旨をその場で示す。採用率（同じ
    位置で承認÷回答済み）もここに出す。提案の生成は明示ボタン
    （サーバー側の generateReorderProposals）で行う。 */
function ReorderProposalsSection() {
  const queryClient = useQueryClient();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [elsewhereFor, setElsewhereFor] = useState<number | null>(null);
  const [elsewhereIndex, setElsewhereIndex] = useState(0);
  const query = useQuery({
    queryKey: ["reorder-proposals"],
    queryFn: async () =>
      await withActionTimeout(
        api.getReorderProposals({}),
        READ_ACTION_TIMEOUT_MS,
      ),
    retry: DETAIL_QUERY_RETRY,
    retryDelay: detailQueryRetryDelay,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["reorder-proposals"] });
    void queryClient.invalidateQueries({ queryKey: ["reorder-learning"] });
    void queryClient.invalidateQueries({ queryKey: ["items"] });
  };
  const generateMutation = useMutation({
    mutationFn: async () => await api.generateReorderProposals({}),
    onSuccess: (res) => {
      setFeedback(
        res.created_count > 0
          ? `提案を${res.created_count}件作りました`
          : "新しい提案はありませんでした",
      );
      refresh();
    },
    onError: () => setFeedback("提案を作れませんでした"),
  });
  const respondMutation = useMutation({
    mutationFn: async (args: {
      proposal_id: number;
      response: "approved" | "elsewhere" | "rejected";
      position_index?: number;
    }) => await api.respondReorderProposal(args),
    onSuccess: (res) => {
      setElsewhereFor(null);
      if (res.outcome === "saved") {
        setFeedback(`キューへ入れました（${res.applied_rank ?? "—"}位）`);
      } else if (res.outcome === "rejected") {
        setFeedback("提案をやめておきました");
      } else if (res.outcome === "premise_changed") {
        setFeedback(
          "順位の状況が変わっていたため反映せず、候補を更新しました。新しい候補を確認してください",
        );
      } else {
        setFeedback("回答済みの提案でした");
      }
      refresh();
    },
    onError: (e) =>
      setFeedback(
        e instanceof Error ? e.message : "回答を保存できませんでした",
      ),
  });
  const data = query.data;
  if (data == null) {
    return (
      <>
        <p className="mb-1 mt-4 text-xs font-bold text-[var(--dim)]">
          キュー投入位置の提案
        </p>
        <p className="text-xs text-[var(--dim)]">
          {query.isError ? "読み込めませんでした" : "読み込み中…"}
        </p>
      </>
    );
  }
  const recentLabel = (r: (typeof data.recent)[number]): string => {
    switch (r.status) {
      case "approved":
        return `提案どおり${r.applied_rank ?? "—"}位で承認`;
      case "approved_elsewhere":
        return `別の位置（${r.applied_rank ?? "—"}位）で承認`;
      case "rejected":
        return "却下";
      case "expired":
        return r.save_result === "conflict"
          ? "保存が競合して失効"
          : "前提が変わって失効";
    }
  };
  return (
    <>
      <p className="mb-1 mt-4 flex flex-wrap items-baseline gap-x-3">
        <span className="text-xs font-bold text-[var(--dim)]">
          キュー投入位置の提案
        </span>
        <span className="text-xs text-[var(--dim)]">
          採用率{" "}
          {data.adoption_rate == null
            ? "—"
            : `${Math.round(data.adoption_rate * 100)}%`}
          （同じ位置で承認{data.approved_same_count}件／回答済み
          {data.answered_count}件）
        </span>
        <button
          type="button"
          className="rounded-md border border-[var(--border)] px-2 py-1 text-xs text-[var(--dim)]"
          onClick={() => generateMutation.mutate()}
        >
          提案を作る
        </button>
      </p>
      {feedback != null && (
        <p className="mb-2 text-xs font-bold text-[var(--accent)]">
          {feedback}
        </p>
      )}
      {data.pending.length === 0 ? (
        <p className="text-xs text-[var(--dim)]">
          いま出せる提案はありません
        </p>
      ) : (
        <ul className="space-y-3">
          {data.pending.map((p) => (
            <li key={p.id} className="text-sm">
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-bold text-[var(--text)]">
                  {p.item_title ?? `案件${p.item_id}`}
                </span>
                <span className="text-xs text-[var(--dim)]">
                  {p.proposed_rank}位への投入を提案
                </span>
              </p>
              <p className="text-xs text-[var(--dim)]">
                前：
                {p.before_item_title ?? "（先頭）"}／後：
                {p.after_item_title ?? "（末尾）"}
              </p>
              <p className="text-xs text-[var(--dim)]">
                根拠：{p.basis_category}は
                {p.basis_direction === "up" ? "繰り上げ" : "繰り下げ"}
                方向に{p.basis_total_count}件・逆向き
                {p.basis_reverse_count}件（参照操作
                {p.reference_event_count}件）
              </p>
              {!p.premise_matches && (
                <p className="text-xs font-bold text-[var(--accent)]">
                  生成後に順位が変わっています（承認すると候補が更新されます）
                </p>
              )}
              <p className="mt-1 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="rounded-md border border-[var(--border)] px-2 py-1 text-xs text-[var(--dim)]"
                  onClick={() =>
                    respondMutation.mutate({
                      proposal_id: p.id,
                      response: "approved",
                    })
                  }
                >
                  この位置で入れる
                </button>
                <button
                  type="button"
                  className="rounded-md border border-[var(--border)] px-2 py-1 text-xs text-[var(--dim)]"
                  onClick={() => {
                    setElsewhereFor(p.id);
                    setElsewhereIndex(p.proposed_index);
                  }}
                >
                  別の位置で入れる
                </button>
                <button
                  type="button"
                  className="rounded-md border border-[var(--border)] px-2 py-1 text-xs text-[var(--dim)]"
                  onClick={() =>
                    respondMutation.mutate({
                      proposal_id: p.id,
                      response: "rejected",
                    })
                  }
                >
                  やめておく
                </button>
              </p>
              {elsewhereFor === p.id && (
                <p className="mt-1 flex flex-wrap items-center gap-2">
                  <select
                    value={elsewhereIndex}
                    onChange={(e) =>
                      setElsewhereIndex(Number(e.target.value))
                    }
                    className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text)]"
                    aria-label="投入する位置"
                  >
                    {data.queue_items.map((q, i) => (
                      <option key={`pos-${i}`} value={i}>
                        {i === 0
                          ? `先頭（「${q.title}」の前）`
                          : `「${data.queue_items[i - 1]!.title}」の後`}
                      </option>
                    ))}
                    <option value={data.queue_items.length}>
                      末尾
                    </option>
                  </select>
                  <button
                    type="button"
                    className="rounded-md border border-[var(--border)] px-2 py-1 text-xs text-[var(--dim)]"
                    onClick={() =>
                      respondMutation.mutate({
                        proposal_id: p.id,
                        response: "elsewhere",
                        position_index: elsewhereIndex,
                      })
                    }
                  >
                    この位置で入れる
                  </button>
                  <button
                    type="button"
                    className="rounded-md border border-[var(--border)] px-2 py-1 text-xs text-[var(--dim)]"
                    onClick={() => setElsewhereFor(null)}
                  >
                    やめる
                  </button>
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.recent.length > 0 && (
        <>
          <p className="mb-1 mt-4 text-xs font-bold text-[var(--dim)]">
            提案の結果（最近{data.recent.length}件）
          </p>
          <ul className="space-y-1">
            {data.recent.map((r) => (
              <li key={r.id} className="text-xs text-[var(--text)]">
                {r.item_title ?? `案件${r.item_id}`}：{recentLabel(r)}
                {r.responded_at != null
                  ? `（${new Date(r.responded_at).toLocaleString("ja-JP")}）`
                  : ""}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/* ---- 再確認の登録待ち（subtask 1046、2026-11-23） ----
   「反映後に再確認を出す」予定（waiting_recheck_plans）のうち
   まだ掲載されていない（planned）ものを、保留理由と最終照合
   つきで出す。自動掲載の照合そのものはサーバー側の共通処理
   （processWaitingRecheckPlan／reconcileWaitingRecheckPlans）
   が行い、ここは状態の表示だけ。登録待ちが長引いた時に、未
   反映・対象版未記録・一時エラー・対象版の差し替えを見分け
   られるようにするのが目的。 */
const RECHECK_HOLD_REASON_LABELS: Record<string, string> = {
  version_unrecorded: "対象版未記録",
  destination_unrecorded: "確認先未記録",
  not_yet_live: "未反映",
  superseded: "対象版が差し替わった",
  check_error: "一時エラー",
  stale_observation: "観測が古い・確認先が違う",
  expectation_changed: "ひもづけ変更で再照合待ち",
  live_version_unresolvable: "現行版をサーバー側で取得できない",
};

function WaitingRecheckPlansBlock({ items }: { items: Item[] }) {
  const demoMode = useDemoMode();
  const query = useQuery({
    queryKey: ["waiting-recheck-plans"],
    queryFn: async () =>
      await withActionTimeout(
        api.listWaitingRecheckPlans({ state: "planned" }),
        READ_ACTION_TIMEOUT_MS,
      ),
    enabled: !demoMode,
    retry: DETAIL_QUERY_RETRY,
    retryDelay: detailQueryRetryDelay,
  });
  const data = query.data;
  // レビュー第1回（subtask 451）指摘2の修正：見出しと一覧を1つの div
  // にまとめ、検証グリッドの1セルに収める。フラグメント返しだと見出し
  // と一覧が別々のセルに入り、1280px幅で見出しが右列・一覧が次の行の
  // 左列に分離する。読み込み中・エラー時も同じく1セルに収める。
  if (data == null) {
    return (
      <div className="min-w-0">
        <p className="mb-1 mt-4 text-xs font-bold text-[var(--dim)]">
          再確認の登録待ち
        </p>
        <p className="text-xs text-[var(--dim)]">
          {query.isError ? "読み込めませんでした" : "読み込み中…"}
        </p>
      </div>
    );
  }
  if (data.plans.length === 0) return null;
  const titleOf = (itemId: number): string =>
    items.find((i) => i.id === itemId)?.title ?? `案件${itemId}`;
  return (
    <div className="min-w-0">
      <p className="mb-1 mt-4 text-xs font-bold text-[var(--dim)]">
        再確認の登録待ち（{data.plans.length}件）
      </p>
      <ul className="space-y-2">
        {data.plans.map((p) => (
          <li key={p.plan_id} className="text-sm">
            <p className="flex flex-wrap items-baseline gap-x-2">
              {/* レビュー第2回（subtask 451）中1の修正：案件名の span に
                  折り返し指定が無く、空白なしの長い案件名が検証グリッドの
                  セルの右端を越えていた。break-words で行内に収める。
                  レビュー第3回で同指摘が残存：break-words は最小内容幅の
                  計算に効かず、flex アイテムの自動最小幅で span が縮めない
                  ため、min-w-0 を追加して縮小を許可する。 */}
              <span className="min-w-0 break-words font-bold text-[var(--text)]">
                {titleOf(p.item_id)}
              </span>
              <span className="text-xs text-[var(--dim)]">
                {p.expected_target_version != null
                  ? `期待版 ${p.expected_target_version}`
                  : "期待版は未記録"}
                {p.target_environment != null
                  ? `／対象環境 ${p.target_environment}`
                  : ""}
              </span>
              <span className="text-xs font-bold text-[var(--accent)]">
                {p.hold_reason != null
                  ? (RECHECK_HOLD_REASON_LABELS[p.hold_reason] ??
                    p.hold_reason)
                  : "照合待ち"}
              </span>
            </p>
            <p className="text-xs text-[var(--dim)]">
              {p.last_checked_at != null
                ? `最終照合 ${new Date(p.last_checked_at).toLocaleString("ja-JP")}${p.last_checked_version != null ? `（照合した版 ${p.last_checked_version}）` : ""}`
                : "まだ照合していません"}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReorderLearningBlock() {
  const queryClient = useQueryClient();
  const demoMode = useDemoMode();
  const query = useQuery({
    queryKey: ["reorder-learning"],
    queryFn: async () =>
      await withActionTimeout(
        api.getReorderLearning({}),
        READ_ACTION_TIMEOUT_MS,
      ),
    enabled: !demoMode,
    retry: DETAIL_QUERY_RETRY,
    retryDelay: detailQueryRetryDelay,
  });
  const [feedback, setFeedback] = useState<string | null>(null);
  const [editingCategory, setEditingCategory] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");

  const applyEffect = (before: number | undefined) => ({
    onSuccess: (res: { valid_operation_count: number }) => {
      if (before != null && res.valid_operation_count !== before) {
        setFeedback(
          `根拠が${before}件から${res.valid_operation_count}件になりました`,
        );
      } else {
        setFeedback("訂正を反映しました");
      }
      void queryClient.invalidateQueries({ queryKey: ["reorder-learning"] });
    },
    onError: () => setFeedback("訂正を保存できませんでした"),
  });
  const excludeMutation = useMutation({
    mutationFn: async (args: { event_id: number; excluded: boolean }) =>
      await api.setReorderEventExcluded(args),
    ...applyEffect(query.data?.valid_operation_count),
  });
  const disabledMutation = useMutation({
    mutationFn: async (args: { category: string; disabled: boolean }) =>
      await api.setReorderTendencyDisabled(args),
    ...applyEffect(query.data?.valid_operation_count),
  });
  const noteMutation = useMutation({
    mutationFn: async (args: { category: string; note: string | null }) =>
      await api.setReorderTendencyNote(args),
    ...applyEffect(query.data?.valid_operation_count),
    onSuccess: (res: { valid_operation_count: number }) => {
      setEditingCategory(null);
      if (query.data && res.valid_operation_count !== query.data.valid_operation_count) {
        setFeedback(
          `根拠が${query.data.valid_operation_count}件から${res.valid_operation_count}件になりました`,
        );
      } else {
        setFeedback("訂正を反映しました");
      }
      void queryClient.invalidateQueries({ queryKey: ["reorder-learning"] });
    },
  });

  const data = query.data;
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
      <h3 className="mb-2 text-sm font-extrabold tracking-tight text-[var(--text)]">
        並べ替えの学習
      </h3>
      {demoMode ? (
        <p className="text-xs text-[var(--dim)]">デモでは表示しません</p>
      ) : data == null ? (
        query.isError ? (
          <DetailLoadError
            message="読み込めませんでした"
            ariaLabel="並べ替えの学習を再読み込みする"
            onRetry={() => {
              void query.refetch();
            }}
          />
        ) : (
          <p className="text-xs text-[var(--dim)]">読み込み中…</p>
        )
      ) : data.stage === "learning" ? (
        <>
          <p className="text-xs text-[var(--dim)]">
            まだ学習中です。操作回数{data.valid_operation_count}回／
            {data.aggregate_threshold}回
            {data.excluded_operation_count > 0
              ? `（除外${data.excluded_operation_count}件）`
              : ""}
          </p>
          {feedback != null && (
            <p className="mt-2 text-xs font-bold text-[var(--accent)]">
              {feedback}
            </p>
          )}
          <ExcludedReorderOperations
            entries={data.excluded_operations}
            onRestore={(eventId) =>
              excludeMutation.mutate({ event_id: eventId, excluded: false })
            }
          />
        </>
      ) : (
        <>
          <p className="mb-2 text-xs text-[var(--dim)]">
            操作回数{data.valid_operation_count}回（全
            {data.total_operation_count}件・除外
            {data.excluded_operation_count}件）
            {data.proposal_enabled
              ? "・提案が可能な段階です"
              : `・提案まではあと${
                  data.proposal_threshold - data.valid_operation_count
                }回`}
          </p>
          {feedback != null && (
            <p className="mb-2 text-xs font-bold text-[var(--accent)]">
              {feedback}
            </p>
          )}
          {data.proposal_enabled && <ReorderProposalsSection />}
          <p className="mb-1 text-xs font-bold text-[var(--dim)]">
            カテゴリ別の傾向
          </p>
          <ul className="space-y-2">
            {data.tendencies.map((t) => (
              <li key={t.category} className="text-sm">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-bold text-[var(--text)]">
                    {t.category}
                  </span>
                  <span className="text-xs text-[var(--dim)]">
                    繰り上げ{t.up_count}回、繰り下げ{t.down_count}回
                  </span>
                  <span className="text-xs text-[var(--dim)]">
                    根拠{t.total_count}件・対象案件
                    {t.distinct_item_count}件・逆向き{t.reverse_count}件
                  </span>
                  <span className="text-xs text-[var(--dim)]">
                    最終観測{" "}
                    {new Date(t.last_observed_at).toLocaleDateString("ja-JP")}
                  </span>
                  {t.proposal_disabled && (
                    <span className="text-xs font-bold text-[var(--accent)]">
                      提案に使わない
                    </span>
                  )}
                </p>
                {t.note != null && (
                  <p className="text-xs text-[var(--text)]">{t.note}</p>
                )}
                <p className="mt-1 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="rounded-md border border-[var(--border)] px-2 py-1 text-xs text-[var(--dim)]"
                    onClick={() =>
                      disabledMutation.mutate({
                        category: t.category,
                        disabled: !t.proposal_disabled,
                      })
                    }
                  >
                    {t.proposal_disabled
                      ? "提案に使うへ戻す"
                      : "提案に使わない"}
                  </button>
                  <button
                    type="button"
                    className="rounded-md border border-[var(--border)] px-2 py-1 text-xs text-[var(--dim)]"
                    onClick={() => {
                      setEditingCategory(t.category);
                      setNoteDraft(t.note ?? "");
                    }}
                  >
                    傾向の説明を書き換える
                  </button>
                </p>
                {editingCategory === t.category && (
                  <p className="mt-1 flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      className="min-w-52 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text)]"
                      aria-label={`${t.category}の傾向の説明`}
                    />
                    <button
                      type="button"
                      className="rounded-md border border-[var(--border)] px-2 py-1 text-xs text-[var(--dim)]"
                      onClick={() =>
                        noteMutation.mutate({
                          category: t.category,
                          note: noteDraft.trim() === "" ? null : noteDraft,
                        })
                      }
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      className="rounded-md border border-[var(--border)] px-2 py-1 text-xs text-[var(--dim)]"
                      onClick={() => setEditingCategory(null)}
                    >
                      やめる
                    </button>
                  </p>
                )}
              </li>
            ))}
          </ul>

          <p className="mb-1 mt-4 text-xs font-bold text-[var(--dim)]">
            相手との比較（追い越した相手のカテゴリ）
          </p>
          {data.opponent_pairs.length === 0 ? (
            <p className="text-xs text-[var(--dim)]">記録なし</p>
          ) : (
            <ul className="space-y-1">
              {data.opponent_pairs.map((p) => (
                <li
                  key={`${p.category}-${p.direction}-${p.overtaken_category}`}
                  className="text-xs text-[var(--text)]"
                >
                  {p.category}を{p.direction === "up" ? "上げ" : "下げ"}たとき、
                  {p.overtaken_category}を追い越した：{p.count}回
                </li>
              ))}
            </ul>
          )}
          {data.unknown_opponent_event_count > 0 && (
            <p className="mt-1 text-xs text-[var(--dim)]">
              相手の属性が記録されていない操作が
              {data.unknown_opponent_event_count}件あります（比較には含めていません）
            </p>
          )}

          <p className="mb-1 mt-4 text-xs font-bold text-[var(--dim)]">
            移動履歴（最近{data.history.length}件）
          </p>
          <ul className="space-y-2">
            {data.history.map((h) => (
              <li key={h.event_id} className="text-sm">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-bold text-[var(--text)]">
                    {h.item_title ?? `案件${h.item_id}`}
                  </span>
                  <span className="text-xs text-[var(--dim)]">
                    {h.from_rank ?? "—"}位→{h.to_rank}位（
                    {REORDER_OPERATION_LABELS[h.operation] ?? h.operation}）
                  </span>
                  <span className="text-xs text-[var(--dim)]">
                    {new Date(h.created_at).toLocaleString("ja-JP")}
                  </span>
                  {h.excluded && (
                    <span className="text-xs font-bold text-[var(--accent)]">
                      除外中
                    </span>
                  )}
                </p>
                {h.overtaken_count > 0 && (
                  <p className="text-xs text-[var(--dim)]">
                    追い越した案件：{h.overtaken_item_titles.join("、")}
                    {h.overtaken_item_titles.length < h.overtaken_count
                      ? `ほか${h.overtaken_count - h.overtaken_item_titles.length}件`
                      : ""}
                  </p>
                )}
                <p className="mt-1">
                  <button
                    type="button"
                    className="rounded-md border border-[var(--border)] px-2 py-1 text-xs text-[var(--dim)]"
                    onClick={() =>
                      excludeMutation.mutate({
                        event_id: h.event_id,
                        excluded: !h.excluded,
                      })
                    }
                  >
                    {h.excluded ? "学習対象へ戻す" : "学習対象から外す"}
                  </button>
                </p>
              </li>
            ))}
          </ul>
          <ExcludedReorderOperations
            entries={data.excluded_operations}
            onRestore={(eventId) =>
              excludeMutation.mutate({ event_id: eventId, excluded: false })
            }
          />
        </>
      )}
    </div>
  );
}

/** 追加2：ブラウザ作業の内訳（ジャンル別件数＋実施した作業の一覧＋
    初回で完了しなかったもの）。
    件数とジャンル別バーは集計値だけなのでサマリから即時に出す。
    一覧のほうは完了分が無限に溜まっていくので既定では畳み、開いた
    ときに getBrowserWorkList で初めて取得する（サマリからは読まない
    ＝開くまでロードしない。2026-11-18 本人指示）。 */
function BrowserBreakdownBlock({
  items,
}: {
  items: Item[];
}) {
  const summarySubs = recordedDoneSubs(items).filter(
    (r) => r.sub.route === "ブラウザ",
  );
  const genreCounts = new Map<Genre, number>();
  for (const r of summarySubs) {
    const g = inferGenre(r.item.category, r.sub.title);
    genreCounts.set(g, (genreCounts.get(g) ?? 0) + 1);
  }
  const genreData = [...genreCounts.entries()]
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
  const [listOpen, setListOpen] = useState(false);
  const demoMode = useDemoMode();
  const listQuery = useQuery({
    queryKey: ["browser-work-list"],
    queryFn: async () =>
      await withActionTimeout(
        api.getBrowserWorkList({}),
        READ_ACTION_TIMEOUT_MS,
      ),
    enabled: listOpen && !demoMode,
    // 失敗記録の内訳（useFailureRecords）と同じ再試行設定（subtask 624）。
    retry: DETAIL_QUERY_RETRY,
    retryDelay: detailQueryRetryDelay,
  });
  // 一覧も他のサブタスク表示と統一の順序。ここは完了済みだけが
  // 対象なので全件が完了が新しい順に並ぶ。
  const browserSubs = (listQuery.data?.entries ?? [])
    .map((e) => ({ itemTitle: e.item_title, sub: e.subtask }))
    .sort((a, b) => compareSubtaskOrder(a.sub, b.sub));
  const failedFirst = browserSubs.filter((r) => r.sub.first_pass === false);
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
      <h3 className="mb-2 text-sm font-extrabold tracking-tight text-[var(--text)]">
        ブラウザ作業の内訳
        <span className="ml-2 text-xs font-medium text-[var(--dim)]">
          全{summarySubs.length}件
        </span>
      </h3>
      {summarySubs.length === 0 ? (
        <p className="text-xs text-[var(--dim)]">記録なし</p>
      ) : (
        <>
          <p className="mb-1 text-xs font-bold text-[var(--dim)]">
            ジャンル別
          </p>
          <CountBars data={genreData} total={summarySubs.length} />
          <button
            type="button"
            aria-expanded={listOpen}
            aria-label={`ブラウザ作業の一覧${summarySubs.length}件を${listOpen ? "閉じる" : "表示する"}`}
            onClick={() => setListOpen((v) => !v)}
            className="mt-4 flex w-full items-center gap-2 rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-left text-sm font-medium text-[var(--dim)]"
          >
            <span aria-hidden="true">{listOpen ? "▾" : "▸"}</span>
            <span>
              実施した作業の一覧（全{summarySubs.length}件）
            </span>
            <span className="ml-auto text-xs">
              {listOpen ? "タップで畳む" : "タップで表示"}
            </span>
          </button>
          {listOpen &&
            (listQuery.data == null &&
            (listQuery.isPending || listQuery.isFetching) ? (
              <p className="mt-3 text-xs text-[var(--dim)]">読み込み中…</p>
            ) : listQuery.data == null && listQuery.isError ? (
              <div className="mt-3">
                <DetailLoadError
                  message="読み込めませんでした"
                  ariaLabel="ブラウザ作業の一覧を再読み込みする"
                  onRetry={() => {
                    void listQuery.refetch();
                  }}
                />
              </div>
            ) : listQuery.data == null ? (
              <p className="mt-3 text-xs text-[var(--dim)]">読み込み中…</p>
            ) : (
              <>
                <p className="mb-1 mt-4 text-xs font-bold text-[var(--dim)]">
                  実施した作業
                </p>
                <ul className="space-y-2">
                  {browserSubs.map((r) => (
                    <li key={r.sub.id} className="text-sm">
                      <p className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-bold text-[var(--text)]">
                          {r.itemTitle}
                        </span>
                        <span className="text-xs text-[var(--dim)]">
                          試行{r.sub.attempts}回
                        </span>
                        <span className="text-xs text-[var(--dim)]">
                          {r.sub.first_pass == null
                            ? "初回成功：記録なし"
                            : r.sub.first_pass
                              ? "初回成功"
                              : "初回で完了せず"}
                        </span>
                      </p>
                      <p className="text-[var(--text)]">{r.sub.title}</p>
                    </li>
                  ))}
                </ul>
                <p className="mb-1 mt-4 text-xs font-bold text-[var(--dim)]">
                  初回で完了しなかったもの
                  <span className="ml-1.5 font-medium">
                    {failedFirst.length}件
                  </span>
                </p>
                {failedFirst.length === 0 ? (
                  <p className="text-xs text-[var(--dim)]">なし</p>
                ) : (
                  <ul className="space-y-2">
                    {failedFirst.map((r) => (
                      <li key={r.sub.id} className="text-sm">
                        <p className="flex flex-wrap items-baseline gap-x-2">
                          <span className="font-bold text-[var(--text)]">
                            {r.itemTitle}
                          </span>
                          <span className="text-xs text-[var(--dim)]">
                            試行{r.sub.attempts}回
                          </span>
                        </p>
                        <p className="text-[var(--text)]">{r.sub.title}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ))}
        </>
      )}
    </div>
  );
}

/* ---- 計測データのダッシュボード（検証タブ、2026-11-18 本人指示） ----
   サブタスクごとに記録している計測データ（経路・所要時間・試行回数・
   初回成功）を全部見られる形にする。母集団は従来の検証集計と同じ：
   転職活動カテゴリを除く、経路が記録された完了済みサブタスク。
   上に大きな数字のKPIカード3枚、その下に経路ごとの比較。ジャンル別は
   GenreStatsBlock が担う。すべてサマリ同梱データからの都度計算で、
   DB・アクションは追加しない。 */
function MeasurementDashboard({ items }: { items: Item[] }) {
  const recorded = recordedDoneSubs(items);
  const allSubs = recorded.map((r) => r.sub);
  const durations = allSubs
    .map(subtaskDurationMs)
    .filter((d): d is number => d != null);
  const medianDuration = medianOf(durations);
  const fp = allSubs.filter((s) => s.first_pass != null);
  const fpSuccess = fp.filter((s) => s.first_pass === true).length;
  const firstPassRate =
    fp.length > 0 ? (fpSuccess / fp.length) * 100 : null;
  const firstPassCi = wilsonInterval(fpSuccess, fp.length);
  const routeStats = computeRouteStats(items);
  const totalRouteN = routeStats.reduce((sum, r) => sum + r.n, 0);
  const maxRouteMedian = Math.max(
    0,
    ...routeStats.map((r) => r.medianDurationMs ?? 0),
  );
  const maxRouteAvgAttempts = Math.max(
    0,
    ...routeStats.map((r) => r.avgAttempts ?? 0),
  );
  // レビュー第1回（subtask 451）指摘3の修正：KPIと経路別比較を1つの
  // div にまとめ、検証グリッドの1セルに収める。フラグメント返しだと
  // KPIが左列・比較が右列に分かれ、KPIカードが半分の幅に縮む。分離は
  // 意図したレイアウトではなく、stage 2 前は上下に並んでいた。
  return (
    <div className="min-w-0 space-y-4">
      {/* KPIカード：計測済みタスク総数／所要時間の中央値／初回成功率 */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center">
          <p className="text-[11px] font-bold text-[var(--dim)]">
            計測済みタスク
          </p>
          <p className="vis-num mt-1 text-3xl font-black leading-none text-[var(--text)]">
            {recorded.length}
            <span className="ml-0.5 text-sm font-bold">件</span>
          </p>
          <p className="mt-1.5 text-[11px] leading-tight text-[var(--dim)]">
            経路が記録された完了サブタスク
          </p>
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center">
          <p className="text-[11px] font-bold text-[var(--dim)]">
            1タスクの所要時間
          </p>
          <p className="vis-num mt-1 text-3xl font-black leading-none text-[var(--text)]">
            {medianDuration != null ? fmtDurationMs(medianDuration) : "—"}
          </p>
          <p className="mt-1.5 text-[11px] leading-tight text-[var(--dim)]">
            中央値（開始・終了のある{durations.length}件）
          </p>
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center">
          <p className="text-[11px] font-bold text-[var(--dim)]">初回成功率</p>
          <p className="vis-num mt-1 text-3xl font-black leading-none text-[var(--text)]">
            {firstPassRate != null ? `${Math.round(firstPassRate)}%` : "—"}
          </p>
          <p className="mt-1.5 text-[11px] leading-tight text-[var(--dim)]">
            {fp.length > 0
              ? `n=${fp.length}（95%信頼区間 ${fmtWilson(firstPassCi)}）`
              : "初回成功の記録がある0件"}
          </p>
        </div>
      </div>

      {/* 経路ごとの比較：件数・初回成功率・所要時間の中央値 */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
        <h3 className="mb-2 text-sm font-extrabold tracking-tight text-[var(--text)]">
          経路別の効率（完了サブタスク）
        </h3>
        {totalRouteN > 0 && (
          <>
            <p className="mb-1 text-xs font-bold text-[var(--dim)]">
              完了件数の内訳（経路別）
            </p>
            <div className="mb-3">
              <StackedShareBar
                data={routeStats
                  .filter((r) => r.n > 0)
                  .map((r) => ({
                    name: r.route,
                    value: r.n,
                    color: ROUTE_SHARE_COLORS[r.route] ?? "var(--dim)",
                    textColor: ROUTE_SHARE_TEXT_COLORS[r.route],
                  }))}
                total={totalRouteN}
              />
            </div>
          </>
        )}
        <ul className="space-y-3">
          {routeStats.map((r) =>
            r.n === 0 ? (
              <li key={r.route}>
                <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="font-bold text-[var(--text)]">
                    {r.route}
                  </span>
                  <span className="text-xs text-[var(--dim)]">記録なし</span>
                </p>
              </li>
            ) : (
              <EfficiencyBars
                key={r.route}
                name={r.route}
                n={r.n}
                avgAttempts={r.avgAttempts}
                firstPassRate={r.firstPassRate}
                firstPassSample={r.firstPassSample}
                firstPassCi={r.firstPassCi}
                medianDurationMs={r.medianDurationMs}
                maxMedianDurationMs={maxRouteMedian}
                maxAvgAttempts={maxRouteAvgAttempts}
              />
            ),
          )}
        </ul>
      </div>
    </div>
  );
}

/* ---- 記録の状態（2026-11-19、検証タブ統計改善） ----
   統計の数字がどれだけの記録に基づいているかを見せる区分。母集団は
   検証スコープ（転職活動カテゴリを除く）の全サブタスクで、着手・
   結果確定・未確定・作業中・打ち切りの内訳と、経路未記録の件数、
   着手時に記録する4フィールド（作業種別／難度／代替経路／初回経路）
   の記録率を並べる。各行には分母が分かる書き方を付け、数字だけが
   独り歩きしないようにする。各行の数字には、分母に対する割合の
   横棒も付ける（2026-11-23、subtask 1243）。 */
function RecordingStatusBlock({ items }: { items: Item[] }) {
  const allSubs = items.flatMap((i) => i.subtasks);
  const started = allSubs.filter((s) => s.start_at != null);
  const doneTotal = allSubs.filter((s) => s.done).length;
  const confirmed = allSubs.filter(
    (s) => s.done && s.first_pass != null,
  ).length;
  const pending = allSubs.filter(
    (s) => s.done && s.first_pass == null,
  ).length;
  const working = allSubs.filter(
    (s) => s.start_at != null && !s.done,
  ).length;
  const aborted = countAbortedDone(allSubs);
  const routeMissing = allSubs.filter(
    (s) => s.done && s.route == null,
  ).length;
  const fieldRates = [
    {
      label: "作業種別",
      count: started.filter((s) => s.work_type != null).length,
    },
    {
      label: "難度",
      count: started.filter((s) => s.difficulty != null).length,
    },
    {
      label: "代替経路",
      count: started.filter((s) => parseAltRoutes(s) != null).length,
    },
    {
      label: "初回経路",
      count: started.filter((s) => s.initial_route != null).length,
    },
  ];
  const rows: { label: string; value: string; count: number; denom: number }[] = [
    {
      label: "着手件数（開始日時が記録されたもの）",
      value: `${started.length}件（全サブタスク${allSubs.length}件中）`,
      count: started.length,
      denom: allSubs.length,
    },
    {
      label: "結果確定（完了＋初回成否の記録あり）",
      value: `${confirmed}件（完了${doneTotal}件中）`,
      count: confirmed,
      denom: doneTotal,
    },
    {
      label: "検品待ち・未確定（完了だが初回成否が未記録）",
      value: `${pending}件（完了${doneTotal}件中）`,
      count: pending,
      denom: doneTotal,
    },
    {
      label: "作業中・未完了（開始済みで未完了）",
      value: `${working}件（着手${started.length}件中）`,
      count: working,
      denom: started.length,
    },
    {
      label: "打ち切り（やり直してもダメだった最終結果）",
      value: `${aborted}件（完了${doneTotal}件中）`,
      count: aborted,
      denom: doneTotal,
    },
    {
      label: "経路未記録（完了だが経路の記録なし）",
      value: `${routeMissing}件（完了${doneTotal}件中）`,
      count: routeMissing,
      denom: doneTotal,
    },
  ];
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
      <h3 className="mb-2 text-sm font-extrabold tracking-tight text-[var(--text)]">記録の状態</h3>
      <ul className="space-y-2.5">
        {rows.map((r) => {
          const pct = barPct(r.count, r.denom);
          return (
            <li key={r.label}>
              <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="text-[var(--dim)]">{r.label}</span>
                <span className="font-bold text-[var(--text)]">{r.value}</span>
              </p>
              <div
                className="mt-1 h-3 overflow-hidden rounded bg-[var(--border)]"
                role="img"
                aria-label={`${r.label} ${r.value}（${Math.round(pct)}%）`}
              >
                <div
                  className="h-full rounded"
                  style={{ width: `${pct}%`, background: "var(--accent)" }}
                />
              </div>
            </li>
          );
        })}
      </ul>
      <h4 className="mb-1.5 mt-4 text-xs font-bold text-[var(--text)]">
        フィールド別の記録率（分母は着手件数 {started.length}件）
      </h4>
      <ul className="space-y-2.5">
        {fieldRates.map((f) => {
          const pct = barPct(f.count, started.length);
          return (
            <li key={f.label}>
              <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="text-[var(--dim)]">{f.label}</span>
                <span className="font-bold text-[var(--text)]">
                  記録済み {f.count}件／着手 {started.length}件（{Math.round(pct)}%）
                </span>
              </p>
              <div
                className="mt-1 h-3 overflow-hidden rounded bg-[var(--border)]"
                role="img"
                aria-label={`${f.label}の記録率 ${Math.round(pct)}%（${f.count}件／着手${started.length}件）`}
              >
                <div
                  className="h-full rounded"
                  style={{ width: `${pct}%`, background: "var(--accent)" }}
                />
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-[11px] leading-tight text-[var(--dim)]">
        経路未記録の完了があると、経路別の合計は全体の完了件数より少なくなります。着手時の記録（作業種別・難度・代替経路・初回経路）はこれからの分から貯まっていきます。
      </p>
    </div>
  );
}

/* ---- 経路を比べられる作業だけ（2026-11-19、検証タブ統計改善） ----
   代替経路（alt_routes）が記録されたサブタスクだけを対象に、初回経路
   （initial_route、未記録なら実際に使った route で代替）ごとに件数・
   初回成功率・Wilson 95%信頼区間を出す。「他にもやり方があった作業」
   だけに絞ることで、経路同士を条件の近い土俵で比べるための区分。 */
function ComparableRoutesBlock({ items }: { items: Item[] }) {
  const allSubs = items.flatMap((i) => i.subtasks);
  const targets = allSubs.filter((s) => {
    const alt = parseAltRoutes(s);
    return alt != null && alt.length > 0;
  });
  const groups = ROUTE_ORDER.map((route) => {
    const subs = targets.filter(
      (s) => (s.initial_route ?? s.route) === route,
    );
    const fp = subs.filter((s) => s.first_pass != null);
    const k = fp.filter((s) => s.first_pass === true).length;
    return {
      route,
      total: subs.length,
      n: fp.length,
      rate: fp.length > 0 ? (k / fp.length) * 100 : null,
      ci: wilsonInterval(k, fp.length),
    };
  }).filter((g) => g.total > 0);
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
      <h3 className="mb-2 text-sm font-extrabold tracking-tight text-[var(--text)]">
        経路を比べられる作業だけ（他に使えた経路の記録あり）
      </h3>
      {targets.length === 0 ? (
        <p className="text-xs leading-relaxed text-[var(--dim)]">
          まだ記録がありません。これから着手時に記録すると、ここで比べられるようになります。
        </p>
      ) : (
        <ul className="space-y-1.5">
          {groups.map((g) => (
            <li
              key={g.route}
              className="flex flex-wrap items-baseline gap-x-2 text-sm"
            >
              <span className="font-bold text-[var(--text)]">{g.route}</span>
              <span className="text-xs text-[var(--dim)]">
                対象{g.total}件・初回成功率{" "}
                {g.rate != null
                  ? `${Math.round(g.rate)}%（n=${g.n}、95%信頼区間 ${fmtWilson(g.ci)}）`
                  : "—"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* 全体の進捗サマリ（タブ集約T3・subtask 1857：StatsSection から
   切り出し。検証の4グループ化で「今の振り返り」へ入れるため）。 */
function ProgressSummaryBlock({ items, now }: { items: Item[]; now: Date }) {
  const STATUS_CHART_ORDER: Status[] = ["対応待ち", "結果待ち", "完了"];
  const statusData = [
    {
      name: "キュー内",
      value: items.filter((i) => effectiveStatus(i, now) === null).length,
      color: NO_STATUS_STYLE.color,
    },
    ...STATUS_CHART_ORDER.map((st) => ({
      name: st,
      value: items.filter((i) => effectiveStatus(i, now) === st).length,
      color: STATUS_STYLE[st].color,
    })),
  ];
  const allSubs = items.flatMap((i) => i.subtasks);
  const doneSubsCount = allSubs.filter((s) => s.done).length;
  const completionPct =
    allSubs.length > 0
      ? Math.round((doneSubsCount / allSubs.length) * 100)
      : 0;
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
      <h3 className="mb-2 text-sm font-extrabold tracking-tight text-[var(--text)]">進捗サマリ</h3>
      <CountBars data={statusData} total={items.length} />
      <div className="mt-3">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-bold text-[var(--text)]">サブタスク完了率</span>
          <span className="text-xs text-[var(--dim)]">
            {doneSubsCount} / {allSubs.length}件（{completionPct}%）
          </span>
        </p>
        <div
          className="mt-1 h-3 overflow-hidden rounded bg-[var(--border)]"
          role="progressbar"
          aria-valuenow={completionPct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`サブタスク完了率 ${completionPct}%`}
        >
          <AnimatedBarFill
            pct={completionPct}
            background="var(--accent)"
            className="block h-full rounded"
          />
        </div>
      </div>
    </div>
  );
}

/* 検証の集計ブロックを、4グループのうち渡された1つ分だけ出す
   （タブ集約T3・subtask 1857）。グループの組み立ては
   VerificationGroups が担い、ここはブロックの振り分けだけをする。
   集計ブロックの並び（抜本改修 stage 2、subtask 451）：lg 以上では
   2カラムのグリッドに流す。1カラムのまま幅だけ広げると各ブロックが
   横に長くなりすぎるため、ワイド骨格（max-w-6xl）の幅を2列で活かす。
   スマホ幅では従来どおり縦1列。items-start で、高さの違うブロック
   が隣の空きで引き伸ばされないようにする。各ブロックは1つのルート
   要素を返すこと（レビュー第1回指摘2・3の修正）。フラグメント返し
   だと中身が別々のセルに分かれる。各ブロックは表を持たず、
   文言は折り返し、リンクは break-all、グラフは ResponsiveContainer
   で幅に追従するため、半分の列幅でも横にはみ出さない。 */
type StatsGroup = "now" | "failure" | "history";
function StatsSection({
  items: itemsInput,
  now,
  group,
}: {
  items: Item[];
  now: Date;
  group: StatsGroup;
}) {
  const items = verificationScopeItems(itemsInput);
  const labels: Record<StatsGroup, string> = {
    now: "今の振り返りの集計",
    failure: "失敗記録・学びの集計",
    history: "履歴・月次の集計",
  };
  return (
    <section
      aria-label={labels[group]}
      className="space-y-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-4 lg:space-y-0"
    >
      {group === "now" && (
        <>
          <p className="text-xs text-[var(--dim)] lg:col-span-2">
            集計対象：自動タスクのみ（転職活動カテゴリを除く）
          </p>
          {/* 1. 計測データのダッシュボード（KPI＋経路別比較） */}
          <MeasurementDashboard items={items} />

          {/* 2. 全体の進捗サマリ */}
          <ProgressSummaryBlock items={items} now={now} />

          {/* 1a2. 記録の状態（2026-11-19 追加） */}
          <RecordingStatusBlock items={items} />

          {/* 1a3. 経路を比べられる作業だけ（2026-11-19 追加） */}
          <ComparableRoutesBlock items={items} />
        </>
      )}
      {group === "failure" && (
        <>
          {/* 1b. 初回失敗の原因ジャンル集計（2026-11-18 追加） */}
          <FailureCauseBlock items={items} />

          {/* 1c. リカバリ方法の集計＋ダメだった事例（2026-11-18 追加） */}
          <RecoveryBlock items={items} />

          {/* 2b. 推定のズレ（統計として出す。2026-11-18 追加） */}
          <EstimateGapBlock items={items} />

          {/* 2c. 待ち時間と実作業時間の切り分け（2026-11-18 追加） */}
          <TimingBlock items={items} />

          {/* 3. ジャンル別の効率 */}
          <GenreStatsBlock items={items} />
        </>
      )}
      {group === "history" && (
        <>
          {/* 3b. 原因ジャンルの月次推移＝再発チェック（2026-11-18 追加） */}
          <RecurrenceBlock items={items} />

          {/* 4. ブラウザ作業の内訳 */}
          <BrowserBreakdownBlock items={items} />

          {/* 4b. 並べ替えの学習（第2段階＝集計、subtask 1048） */}
          <ReorderLearningBlock />

          {/* 4c. 再確認の登録待ち（subtask 1046） */}
          <WaitingRecheckPlansBlock items={items} />
        </>
      )}
    </section>
  );
}

/* ---- 問題の種類ごとの色（「その他の確認」のカードで共通） ----
   種類は computeValidationIssues が出す kind 文字列。未知の種類は
   グレーに落とす。並び順は ISSUE_KIND_ORDER。 */
const ISSUE_KIND_ORDER = [
  "期限切れ",
  "状態と作業中の矛盾",
  "放置サブタスク",
  "完了なのに未完了あり",
  "全完了なのに未完了",
  "キューの重複",
  "キューの欠番",
  "原因未記録",
] as const;

const ISSUE_KIND_COLORS: Record<string, string> = {
  "期限切れ": "#ec4899",
  "状態と作業中の矛盾": "#8b5cf6",
  "放置サブタスク": "#f97316",
  "完了なのに未完了あり": "#06b6d4",
  "全完了なのに未完了": "#14b8a6",
  "キューの重複": "#3b82f6",
  "キューの欠番": "#84cc16",
  "原因未記録": "#ef4444",
};

function issueKindColor(kind: string): string {
  return ISSUE_KIND_COLORS[kind] ?? "var(--dim)";
}

/* 確認・修正（2026-11-23、item 181 subtask 965、Codex先生への相談6）：
   旧「データ検証」の種類別ドーナツ＋凡例アコーディオンを外し、対応が
   必要な項目だけを一覧で出す。見出し「問題」は「確認・修正」に変えた。
   - 案件の完了確認：サブタスク全完了なのに案件が未完了のもの。案件名・
     サブタスクの完了数・案件の現在状態を出し、完了・継続・次の作業追加
     をその場で選べる。
   - 失敗原因の記録待ち：初回で完了しなかった完了サブタスクのうち原因
     未記録のもの。サブタスク名・案件名・失敗日時を出し、原因をその場で
     入力できる。「不明」と記録したものは記録待ちから外れる
     （verificationReview.ts の「不明」の扱いを参照）。
   小見出しは該当件数0なら省く。欄の表示は表示中の2一覧の件数で決め、
   両方0なら「確認・修正」欄を出さない（subtask 1178、完成品レビュー
   指摘1の修正）。集計グラフは増やさず、一覧から対象を開いて処理
   できることを優先する。
   2つ以外の種類（期限切れ・放置サブタスク等）は、表示から落とさない
   よう独立した「その他の確認」欄に従来のカードで出す（同じく指摘1：
   「その他の確認」の有無は「確認・修正」欄の表示に使わない）。
   ※要確認：設計書は2つの一覧だけを挙げており、他種類の扱いは明記
   されていない。
   「継続する」はこの画面での一時的な非表示で、次回また表示される。
   永続の「確認済み」にするにはサーバー側の記録が要る。※要確認。
   隠した案件がある間は、完了確認の一覧のすぐ下に一時非表示の案内と
   再表示を出し、ほかの確認項目が残っている時でもその場で戻せる。
   同じ行の「完了にする」と「次の作業を追加」は保存操作として相互に
   無効化し、保存後の一覧の再取得まで待つ（subtask 1178、指摘2の修正）。
   そうしないと完了した案件に未完了の作業が残る。
   ロックは行の中ではなく、タブ切替で破棄されない App で案件IDごと
   に持つ（subtask 1180、再レビュー指摘2の修正）。再取得に失敗した
   らロックは立てたまま「一覧を再取得」を出し、最新の一覧が取れた
   時点で解除する（同じく指摘1の修正）。
   getFailureRecords・getBrowserWorkList はこの欄では使わない：
   ドーナツの集計元は computeValidationIssues（サマリからのクライア
   ント集計）で、2つの一覧に要る項目も全てサマリに載っているため。
   getFailureRecords は下の失敗原因ブロック（詳しい中身の遅延取得）
   が従来どおり使う。 */
/** 案件の完了確認の1行：案件名・サブタスクの完了数・案件の現在状態と、
    完了・継続・次の作業追加の操作。完了と追加はこの場で保存し、成功
    したら一覧から消える（サマリの再取得で対象から外れる）。 */
function CompletionReviewRow({
  target,
  onEdit,
  onContinue,
  demoMode,
  lock,
  onLockEvent,
  onRefresh,
}: {
  target: {
    item: Item;
    doneCount: number;
    totalCount: number;
  };
  onEdit: (item: Item) => void;
  onContinue: (itemId: number) => void;
  demoMode: boolean;
  /** 親（App）で案件IDごとに持つ保存ロック。 */
  lock: CompletionRowLock;
  /** ロックの遷移を親へ伝える。 */
  onLockEvent: (event: CompletionRowLockEvent) => void;
  /** 保存後の一覧再取得の開始・再試行・再マウント時の再確認。実体は
      親（App）に置く（下のコメントを参照）。保存の成功時は、保存を
      開始した時点の種別（demo/real）を渡す（2026-11-23、item 181
      subtask 1207、subtask 965 の9回目レビュー指摘（中2件）のうち
      中2の修正）。 */
  onRefresh: (saveOriginKind?: "demo" | "real") => void;
}) {
  const { item, doneCount, totalCount } = target;
  const [completeError, setCompleteError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addTitle, setAddTitle] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  // ボタンの畳み（タブ集約T2・subtask 1980）：主ボタン「完了に
  // する」1つだけを出し、残り（次の作業を追加・継続する・コピー・
  // 編集）は「…」メニューへ畳む。メニュー内のコピーは CopyButton
  // ではなくこの行で直接写す（メニュー項目の見た目に合わせる）。
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  // AI Studioレビュー・低⑥（subtask 1985）：「コピーしました」の
  // 戻しタイマーの ID は捨てずに ref で持ち、アンマウント時と再
  // コピー時に掃除する。行は検証タブを離れるとアンマウントされる
  // ため、掃除しないと消えた行の setState が残る。
  const copyTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (copyTimerRef.current != null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);
  // AI Studioレビュー・低⑥（subtask 1985）＋後方互換(b)：コピーに
  // 失敗したときは「コピー」のまま何も出なかったため、失敗時は
  // 完了・追加の失敗と同じ形の赤文字で出す。
  const [copyError, setCopyError] = useState(false);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);
  // 保存ロックは行の中ではなく、タブ切替で破棄されない親（App）で
  // 案件IDごとに持つ（subtask 1180、再レビュー指摘2の修正）。行は
  // 検証タブを離れるとアンマウントされ、戻ると useMutation も
  // useState も初期状態から始まるため、行の中だけでは「保存中に
  // タブを離れて戻る」抜け道を塞げない。保存の応答（onMutate・
  // onSuccess・onError）は Mutation オブジェクト自身で await される
  // ため、行が無い間に保存が終わっても発火し、親のロックは更新される。
  // saving は保存開始時（onMutate）に立て、応答が返るまで下ろさない。
  // そうしないと、作り直された行の isPending は false に戻り、保存中
  // なのにボタンが押せてしまう。
  // 一覧の再取得（2026-11-23、item 181 subtask 1185、再々々レビュー
  // 指摘（中1件）の修正）：再取得の開始と監視も行の中には置かない。
  // 保存の応答が来た時点で、行のクロージャが掴んでいる
  // summaryQueryKey は古いままになり得る。報告タブを経由すると
  // reportLastSeenMs が変わってキーが切り替わり、旧クエリは非
  // アクティブで既定の invalidateQueries では再取得されないため、
  // 旧キーを監視し続ける行側の仕組みではロックが解けない。そこで
  // 再取得の開始と監視は親（App）に置き、保存成功時点で画面が
  // 使っている現在のキーを対象にし、待機中にキーが変わったら新しい
  // キーへ監視を付け替えする（App の startCompletionRefreshWatch・
  // nextCompletionRefreshWatch・retargetCompletionRefreshWatch を
  // 参照）。解除条件は「保存後に始まった取得の成功」だけ。行は
  // 保存の応答が来たら onRefresh を呼ぶだけで、クエリキャッシュの
  // 購読は持たない。再接続後の取得成功まで両ボタンは無効のままに
  // し、paused の間だけ「保存しました。接続が戻ると一覧を更新
  // します」と出す。
  // 保存元の種別の引き継ぎ（2026-11-23、item 181 subtask 1207、
  // subtask 965 の9回目レビュー指摘（中2件）のうち中2の修正）：
  // 「保存成功時点で画面が使っている現在のキー」を対象にすると、
  // 実データで保存を開始して応答前にデモ表示へ切り替えた場合に、
  // 監視がデモキーで作られてしまう。デモには定期取得がなく、
  // 実データ⇔デモ間の付け替えも禁止されているため、その監視は
  // 実データの取得成功を永遠に拾えない。そこで保存の種別は、
  // ボタンを押した時点（＝保存開始時点）の demoMode を保存の
  // 変数として成功コールバックまで引き継ぎ、onRefresh へ渡す。
  // 変数は Mutation オブジェクト自身に残るため、行がアンマウント
  // されても値は失われない。親はその種別のキーで監視を始める
  // （completionRefreshWatchKey を参照）。「一覧を再取得」と
  // 再マウント時の再確認は、種別を渡さず従来どおり現在の画面
  // キーを対象にする。
  // 再マウント時の再確認：戻ってきた時にロックが残っていたら、保存は
  // 終わっている（saving が false）ため、ここで親へ再取得を頼む。
  // ロックを付け直す。保存中の再マウント（saving が true）では触ら
  // ない。保存の応答が来たら onSuccess が onRefresh を呼ぶ。
  // 再取得が成功すればロックは解け、失敗すれば「一覧を再取得」が残る。
  // 初回マウント時のロックだけを見る（以後のロック変化は onSuccess
  // などが処理する）。
  const lockAtMountRef = useRef(lock);
  useEffect(() => {
    const initial = lockAtMountRef.current;
    if (initial.refreshing && !initial.saving) {
      onRefresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const complete = useMutation({
    // 保存の変数は、保存を開始した時点の種別（demo/real）。応答が
    // 返る前に表示が切り替わっても、成功コールバックはこの種別を
    // 受け取り、保存元のキーで再取得の監視を始められる
    // （subtask 1207、9回目レビュー指摘の中2の修正）。
    mutationFn: async (_saveOriginKind: "demo" | "real") =>
      await api.updateItem({
        id: item.id,
        status: "完了",
        // 対応待ちの案件を完了にする保存は、確認依頼ID方式の対象：
        // フォームと同じく、開いた時点（＝サマリ）の依頼IDを送る。
        ...(item.status === "対応待ち" && item.waiting_request_id != null
          ? { waiting_request_id: item.waiting_request_id }
          : {}),
      }),
    onMutate: () => {
      onLockEvent("save-start");
    },
    onSuccess: (_data, saveOriginKind) => {
      setCompleteError(null);
      onRefresh(saveOriginKind);
    },
    onError: (e) => {
      setCompleteError(e instanceof Error ? e.message : String(e));
      onLockEvent("save-error");
    },
  });
  const addSubtask = useMutation({
    // 変数にタイトルと、保存を開始した時点の種別（demo/real）を
    // 持たせる（complete と同じ引き継ぎ。subtask 1207、中2の修正）。
    mutationFn: async (vars: {
      title: string;
      saveOriginKind: "demo" | "real";
    }) => await api.createSubtask({ item_id: item.id, title: vars.title }),
    onMutate: () => {
      onLockEvent("save-start");
    },
    onSuccess: (_data, vars) => {
      setAddTitle("");
      setAddOpen(false);
      setAddError(null);
      onRefresh(vars.saveOriginKind);
    },
    onError: (e) => {
      setAddError(e instanceof Error ? e.message : String(e));
      onLockEvent("save-error");
    },
  });
  // 「完了にする」と「次の作業を追加」は同じ行の保存操作として相互に
  // 無効化する（指摘2）。どちらか一方が保存中、または保存成功後の一覧
  // の再取得待ちの間は、両方とも押せない。行の isPending に加えて親の
  // ロックの saving も混ぜる：行が作り直された直後は isPending が
  // false に戻るため、親の saving が無いと保存中のタブ切替で抜ける。
  const saveDisabled = completionRowButtonDisabled({
    demoMode,
    completePending: complete.isPending || lock.saving,
    addPending: addSubtask.isPending || lock.saving,
    refreshing: lock.refreshing,
    addTitleEmpty: addTitle.trim() === "",
  });
  return (
    <li className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="min-w-0 flex-1 font-bold text-[var(--text)]">
          {item.title}
        </span>
        <span className="shrink-0 text-xs font-bold text-[var(--dim)]">
          サブタスク {doneCount}/{totalCount} 完了
        </span>
        <span className="shrink-0 text-xs font-bold text-[var(--dim)]">
          現在：{statusLabelText(item.status)}
        </span>
      </p>
      {/* ボタンの畳み（タブ集約T2・subtask 1980）：主ボタンは「完了に
          する」1つだけ。緑は使わず墨色にする（完了ボタンに緑を使わ
          ない）。残りの操作（次の作業を追加・継続する・コピー・編集）
          は「…」メニューへ畳む。保存ロックの無効化は従来どおり
          （次の作業を追加＝addToggle、継続する＝continue）。コピー
          は保存ボタンとは独立した操作で、保存ロックの影響を受け
          ない（2026-11-23、item 181 subtask 1239）。 */}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={saveDisabled.complete}
          onClick={() => complete.mutate(demoMode ? "demo" : "real")}
          className="rounded-lg px-2.5 py-1.5 text-xs font-bold disabled:opacity-40"
          style={{ background: "var(--text)", color: "var(--surface)" }}
        >
          {complete.isPending || lock.saving || lock.refreshing
            ? "保存中…"
            : "完了にする"}
        </button>
        <div className="relative ml-auto">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="その他の操作"
            onClick={() => setMenuOpen((v) => !v)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs font-bold text-[var(--text)]"
          >
            …
          </button>
          {menuOpen && (
            <>
              <button
                type="button"
                aria-label="メニューを閉じる"
                onClick={() => setMenuOpen(false)}
                className="fixed inset-0 z-10 cursor-default"
              />
              <div
                role="menu"
                className="absolute right-0 z-20 mt-1 w-44 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-[var(--sheet-shadow)]"
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled={saveDisabled.addToggle}
                  aria-expanded={addOpen}
                  onClick={() => {
                    setMenuOpen(false);
                    // 追加フォームの開閉は従来のトグルと同じにする
                    // （フォーム自体に閉じるボタンは無いため）。
                    setAddOpen((v) => !v);
                    setAddError(null);
                  }}
                  className="block w-full px-3 py-2 text-left text-sm font-bold text-[var(--text)] disabled:opacity-40"
                >
                  次の作業を追加
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={saveDisabled.continue}
                  onClick={() => {
                    setMenuOpen(false);
                    onContinue(item.id);
                  }}
                  className="block w-full px-3 py-2 text-left text-sm font-bold text-[var(--text)] disabled:opacity-40"
                >
                  継続する
                </button>
                <button
                  type="button"
                  role="menuitem"
                  aria-label={`「${item.title}」の完了確認のテキストをコピー`}
                  onClick={async () => {
                    const ok = await copyToClipboard(
                      completionReviewCopyText(
                        { item, doneCount, totalCount },
                        statusLabelText(item.status),
                      ),
                    );
                    setCopied(ok);
                    setCopyError(!ok);
                    if (ok) {
                      if (copyTimerRef.current != null) {
                        window.clearTimeout(copyTimerRef.current);
                      }
                      copyTimerRef.current = window.setTimeout(
                        () => setCopied(false),
                        2000,
                      );
                    }
                  }}
                  className="block w-full px-3 py-2 text-left text-sm font-bold text-[var(--text)]"
                >
                  {copied ? "コピーしました" : "コピー"}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  aria-label={`${item.title}を編集`}
                  onClick={() => {
                    setMenuOpen(false);
                    onEdit(item);
                  }}
                  className="block w-full px-3 py-2 text-left text-sm font-bold text-[var(--text)]"
                >
                  編集
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      {addOpen && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <input
            {...FIELDS.createSubtask.title}
            value={addTitle}
            onChange={(e) => setAddTitle(e.target.value)}
            placeholder="次の作業のタイトル"
            aria-label="次の作業のタイトル"
            className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-sm text-[var(--text)]"
          />
          <button
            type="button"
            disabled={saveDisabled.addSubmit}
            onClick={() =>
              addSubtask.mutate({
                title: addTitle.trim(),
                saveOriginKind: demoMode ? "demo" : "real",
              })
            }
            className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-white disabled:opacity-40"
            style={{ background: "var(--accent)" }}
          >
            {addSubtask.isPending || lock.saving || lock.refreshing
              ? "追加中…"
              : "追加する"}
          </button>
        </div>
      )}
      {completeError && (
        <p className="mt-2 text-xs font-bold text-red-500">
          完了にできませんでした：{completeError}
        </p>
      )}
      {copyError && (
        <p className="mt-2 text-xs font-bold text-red-500">
          コピーできませんでした
        </p>
      )}
      {addError && (
        <p className="mt-2 text-xs font-bold text-red-500">
          追加できませんでした：{addError}
        </p>
      )}
      {/* 一覧の再取得に失敗した時は、保存ボタンは止めたまま「一覧を
          再取得」を出す（再レビュー指摘1の修正）。最新の一覧が取れた
          時点でロックは解ける。 */}
      {lock.refreshFailed && (
        <p className="mt-2 text-xs font-bold text-red-500">
          一覧の再取得に失敗しました。最新の状態が確認できるまで保存はできません。
          <button
            type="button"
            onClick={() => onRefresh()}
            className="ml-2 text-xs font-bold underline"
            style={{ color: "var(--accent)" }}
          >
            一覧を再取得
          </button>
        </p>
      )}
      {/* 保存後の再取得がオフラインで一時停止している間だけ、保存が
          済んだことと、接続が戻れば一覧が更新されることを出す
          （2026-11-23、item 181 subtask 1185、再々々レビューの
          質問(4)への回答）。再接続で自動で再開するため、停止中の
          再取得ボタンは出さない。 */}
      {lock.refreshing && lock.paused && !lock.refreshFailed && (
        <p className="mt-2 text-xs text-[var(--dim)]">
          保存しました。接続が戻ると一覧を更新します
        </p>
      )}
    </li>
  );
}

/** 失敗原因の記録待ちの1行：サブタスク名・案件名・失敗日時と、原因
    ジャンルの選択＋記録ボタン。記録したら一覧から消える（サマリの
    再取得で対象から外れる）。「不明」を選んで記録したものも外れる。 */
function FailureCauseReviewRow({
  target,
  demoMode,
}: {
  target: {
    item: Item;
    sub: VerificationReviewSubtask;
  };
  demoMode: boolean;
}) {
  const queryClient = useQueryClient();
  const { item, sub } = target;
  const [cause, setCause] = useState("");
  const [recordError, setRecordError] = useState<string | null>(null);
  const failedAt = parseDeadline(failureDateIso(sub));
  const record = useMutation({
    mutationFn: async (failure_cause: (typeof FAILURE_CAUSES)[number]) =>
      await api.updateSubtask({ id: sub.id, failure_cause }),
    onSuccess: () => {
      setCause("");
      setRecordError(null);
      void queryClient.invalidateQueries({ queryKey: ["items"] });
    },
    onError: (e) =>
      setRecordError(e instanceof Error ? e.message : String(e)),
  });
  return (
    <li className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
      <p className="text-sm font-bold text-[var(--text)]">{sub.title}</p>
      <p className="mt-1 text-xs text-[var(--dim)]">
        {item.title}
        <span className="mx-1.5" aria-hidden="true">
          ・
        </span>
        失敗日時：{failedAt ? fmtDateTime(failedAt) : "日時不明"}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <select
          value={cause}
          onChange={(e) => setCause(e.target.value)}
          aria-label="失敗の原因ジャンル"
          className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-sm text-[var(--text)]"
        >
          <option value="">原因を選ぶ</option>
          {FAILURE_CAUSES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={
            demoMode ||
            cause === "" ||
            record.isPending ||
            !FAILURE_CAUSES.includes(
              cause as (typeof FAILURE_CAUSES)[number],
            )
          }
          onClick={() =>
            record.mutate(cause as (typeof FAILURE_CAUSES)[number])
          }
          className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-white disabled:opacity-40"
          style={{ background: "var(--accent)" }}
        >
          {record.isPending ? "記録中…" : "記録する"}
        </button>
        {/* 1行ごとのコピー（2026-11-23、item 181 subtask 1239）：行に
            表示している確認内容（サブタスク名・案件名・失敗日時）を
            クリップボードへ写す。記録ボタンとは独立した操作。 */}
        <CopyButton
          text={() =>
            failureCauseReviewCopyText(
              { item, sub },
              failedAt ? fmtDateTime(failedAt) : "日時不明",
            )
          }
          label="コピー"
          ariaLabel={`サブタスク「${sub.title}」の失敗原因の確認テキストをコピー`}
        />
      </div>
      {recordError && (
        <p className="mt-2 text-xs font-bold text-red-500">
          記録できませんでした：{recordError}
        </p>
      )}
    </li>
  );
}

/* 案件の完了確認の一覧（タブ集約T3・subtask 1857：ValidationSection
   から切り出し。検証の4グループ化で「完了確認レビュー」へ入れる）。
   「継続する」で隠した分は、再表示の案内と一緒にここで出す。 */
function CompletionReviewList({
  completion,
  hiddenCompletionCount,
  onShowHidden,
  onEdit,
  demoMode,
  completionRowLocks,
  onCompletionRowLock,
  onCompletionRefresh,
  onContinue,
}: {
  completion: Array<{ item: Item; doneCount: number; totalCount: number }>;
  hiddenCompletionCount: number;
  onShowHidden: () => void;
  onEdit: (item: Item) => void;
  demoMode: boolean;
  /** 親（App）で持つ、完了確認の行の保存ロック（案件IDごと）。 */
  completionRowLocks: Readonly<Record<number, CompletionRowLock>>;
  /** ロックの遷移を親へ伝える。 */
  onCompletionRowLock: (itemId: number, event: CompletionRowLockEvent) => void;
  /** 完了確認の行の保存後の一覧再取得の開始・再試行・再マウント
      時の再確認。実体は親（App）に置く。 */
  onCompletionRefresh: (
    itemId: number,
    saveOriginKind?: "demo" | "real",
  ) => void;
  onContinue: (itemId: number) => void;
}) {
  return (
    <>
      {completion.length > 0 && (
        <div className="mb-4">
          <h3 className="mb-2 text-sm font-extrabold tracking-tight text-[var(--text)]">
            案件の完了確認 · {completion.length}件
          </h3>
          <ul className="space-y-2">
            {completion.map((t) => (
              <CompletionReviewRow
                key={t.item.id}
                target={t}
                onEdit={onEdit}
                onContinue={onContinue}
                demoMode={demoMode}
                lock={
                  completionRowLocks[t.item.id] ??
                  EMPTY_COMPLETION_ROW_LOCK
                }
                onLockEvent={(event) =>
                  onCompletionRowLock(t.item.id, event)
                }
                onRefresh={(saveOriginKind) =>
                  onCompletionRefresh(t.item.id, saveOriginKind)
                }
              />
            ))}
          </ul>
        </div>
      )}
      {/* 「継続する」で一時非表示にした完了確認がある間は、完了確認
          の一覧のすぐ下でその旨と再表示を出す。ほかの確認項目が
          残っている時でも、ここからその場で戻せる。 */}
      {hiddenCompletionCount > 0 && (
        <p className="mb-4 text-xs text-[var(--dim)]">
          一時非表示にしている完了確認：
          {hiddenCompletionCount}件
          <button
            type="button"
            onClick={onShowHidden}
            className="ml-2 text-xs font-bold underline"
            style={{ color: "var(--accent)" }}
          >
            再表示
          </button>
        </p>
      )}
    </>
  );
}

/* 失敗原因の記録待ちの一覧（タブ集約T3・subtask 1857：
   ValidationSection から切り出し。検証の4グループ化で
   「失敗記録・学び」へ入れる）。 */
function FailureCauseReviewList({
  failure,
  demoMode,
}: {
  failure: Array<{ item: Item; sub: VerificationReviewSubtask }>;
  demoMode: boolean;
}) {
  if (failure.length === 0) return null;
  return (
    <div className="mb-4">
      <h3 className="mb-2 text-sm font-extrabold tracking-tight text-[var(--text)]">
        失敗原因の記録待ち · {failure.length}件
      </h3>
      <ul className="space-y-2">
        {failure.map(({ item, sub }) => (
          <FailureCauseReviewRow
            key={sub.id}
            target={{ item, sub }}
            demoMode={demoMode}
          />
        ))}
      </ul>
    </div>
  );
}

/* 「その他の確認」の一覧（タブ集約T3・subtask 1857：
   ValidationSection から切り出し。検証の4グループ化で
   「履歴・月次・その他」へ入れる）。カードの描画は従来のまま
   （検証タブの「その他の確認」カード：空白なしの長い案件名が
   行をはみ出さないよう break-words を付ける）。 */
function OtherIssuesList({
  otherIssues,
  onEdit,
  items,
}: {
  otherIssues: ValidationIssue[];
  onEdit: (item: Item) => void;
  items: Item[];
}) {
  if (otherIssues.length === 0) return null;
  const byId = new Map(items.map((i) => [i.id, i]));
  return (
    <div className="mb-4">
      <h3 className="mb-2 text-sm font-extrabold tracking-tight text-[var(--text)]">
        その他の確認 · {otherIssues.length}件
      </h3>
      <ul className="space-y-2">
        {otherIssues.map((iss) => {
          const target =
            iss.itemId != null ? byId.get(iss.itemId) : undefined;
          return (
            <li
              key={iss.key}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5"
            >
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span
                  className="shrink-0 text-xs font-black"
                  style={{ color: issueKindColor(iss.kind) }}
                >
                  {iss.kind}
                </span>
                <span className="min-w-0 break-words font-bold text-[var(--text)]">
                  {iss.itemTitle}
                </span>
                {target && (
                  <button
                    type="button"
                    aria-label={`${target.title}を編集`}
                    onClick={() => onEdit(target)}
                    className="ml-auto shrink-0 rounded-md px-2 py-1 text-xs font-bold text-[var(--dim)]"
                  >
                    編集
                  </button>
                )}
              </p>
              {iss.subtaskTitle && (
                <p className="mt-1 text-sm text-[var(--text)]">
                  サブタスク：{iss.subtaskTitle}
                </p>
              )}
              <p className="mt-1 text-sm leading-snug text-[var(--dim)]">
                {iss.detail}
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* 検証の4グループの折りたたみ1つ分（タブ集約T3・subtask 1857）。
   既存の折りたたみ（待機中の人など）と同じく ▾／▸＋aria-expanded
   で開閉する。見出しは <h2> でボタンの外側に置く：role="heading"
   を button の内側に置くと、スクリーンリーダーによっては見出し
   として拾われない（AI Studio再レビュー・低⑥、subtask 1990。
   subtask 1985 では role="heading" で代替していた）。中身の
   小見出しは h3 のため、レベルが飛ばない。 */
export function VerificationGroup({
  title,
  count,
  defaultOpen,
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen ?? false);
  // AI Studioレビュー・中④（subtask 1985）：ポーリングで対象が増えて
  // defaultOpen が false→true に変わった回だけ自動で開く。利用者が
  // 手で閉じたまま（defaultOpen が true のまま）のときは開き直さない。
  // 前回の defaultOpen は ref で持ち、遷移だけを拾う。
  const prevDefaultOpenRef = useRef(defaultOpen ?? false);
  useEffect(() => {
    const prev = prevDefaultOpenRef.current;
    prevDefaultOpenRef.current = defaultOpen ?? false;
    if (shouldAutoOpenVerificationGroup(prev, defaultOpen ?? false)) {
      setOpen(true);
    }
  }, [defaultOpen]);
  return (
    <section aria-label={title} className="mb-7">
      {/* 見出しは稼働版の階梯（段6-4・§9.8）に合わせ .vis-heading
          （18px／800）を使う。subtask 1992 の移植で統一。 */}
      <h2 className="mb-2 vis-heading text-[var(--text)]">
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${title}を${open ? "閉じる" : "開く"}`}
          onClick={() => setOpen(!open)}
          className="flex w-full items-baseline gap-2 text-left"
        >
          <span
            aria-hidden="true"
            className="text-base font-normal text-[var(--dim)]"
          >
            {open ? "▾" : "▸"}
          </span>
          <span>{title}</span>
          {count != null && (
            <span className="text-sm font-medium text-[var(--dim)]">
              {count}件
            </span>
          )}
        </button>
      </h2>
      {open && children}
    </section>
  );
}

/* 検証の内部ビュー（タブ集約T3・subtask 1857）：検証タブの中身を
   4グループに分けて折りたたみにする。仕様の正は
   sub1850_tab_merge_integration_20261129.md（くろにゃん案）：
   ①今の振り返り ②完了確認レビュー ③失敗記録・学び
   ④履歴・月次・その他。デフォルトで開くのは完了確認レビューだけ
   （対象がある時。verificationGroupDefaultOpen の純関数で決める）。
   中身（行・集計ブロック）は従来の ValidationSection／StatsSection
   と同じで、並び替えただけ。「確認・修正」欄の旧表示ルール
   （reviewSectionVisibility）はグループ化で不要になったため廃止。 */
export function VerificationGroups({
  items,
  now,
  onEdit,
  completionRowLocks,
  onCompletionRowLock,
  onCompletionRefresh,
}: {
  items: Item[];
  now: Date;
  onEdit: (item: Item) => void;
  /** 親（App）で持つ、完了確認の行の保存ロック（案件IDごと）。 */
  completionRowLocks: Readonly<Record<number, CompletionRowLock>>;
  /** ロックの遷移を親へ伝える。 */
  onCompletionRowLock: (itemId: number, event: CompletionRowLockEvent) => void;
  /** 完了確認の行の保存後の一覧再取得の開始・再試行・再マウント
      時の再確認。実体は親（App）に置く（CompletionReviewRow の
      コメントを参照）。行へは案件IDごとに束ねて渡す。保存の成功
      時は、保存を開始した時点の種別（demo/real）も受け取り、
      保存元のキーで監視を始めさせる（2026-11-23、item 181
      subtask 1207、subtask 965 の9回目レビュー指摘の中2の修正）。 */
  onCompletionRefresh: (
    itemId: number,
    saveOriginKind?: "demo" | "real",
  ) => void;
}) {
  const demoMode = useDemoMode();
  // 「継続する」を選んだ案件はこの画面では隠す（次回また表示される。
  // 永続の確認済みではない。冒頭のコメントを参照）。
  const [continuedIds, setContinuedIds] = useState<Set<number>>(new Set());
  const reviewInputs = items.map((i) => ({
    ...i,
    isPermanentMission: i.permanent_mission != null,
  }));
  const completionAll = completionReviewTargets(reviewInputs);
  const completion = completionAll.filter(
    (t) => !continuedIds.has(t.item.id),
  );
  const failure = failureCauseReviewTargets(reviewInputs);
  // 2つの一覧のどちらでもない種類は、表示から落とさず同じ欄の
  // 「その他の確認」に出す。computeValidationIssues の「全完了なのに
  // 未完了」「原因未記録」は上の2つの一覧で扱うため、ここでは除く。
  const issues = computeValidationIssues(items, now);
  const kindOrderIndex = (kind: string) => {
    const idx = (ISSUE_KIND_ORDER as readonly string[]).indexOf(kind);
    return idx >= 0 ? idx : ISSUE_KIND_ORDER.length;
  };
  const otherIssues = issues
    .filter(
      (iss) =>
        iss.kind !== "全完了なのに未完了" && iss.kind !== "原因未記録",
    )
    .sort(
      (a, b) => kindOrderIndex(a.kind) - kindOrderIndex(b.kind) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
  const hiddenCompletionCount = completionAll.length - completion.length;
  return (
    <>
      <VerificationGroup
        title="今の振り返り"
        defaultOpen={verificationGroupDefaultOpen("now", completionAll.length)}
      >
        <StatsSection items={items} now={now} group="now" />
      </VerificationGroup>
      <VerificationGroup
        title="完了確認レビュー"
        // 完了確認レビューは一覧だけが中身なので、0件でも件数を出す
        // （AI Studioレビュー・中④、subtask 1985）。
        count={verificationGroupCount(completion.length, true)}
        defaultOpen={verificationGroupDefaultOpen(
          "completion",
          completionAll.length,
        )}
      >
        {completion.length === 0 && hiddenCompletionCount === 0 ? (
          <p className="text-sm text-[var(--dim)]">確認待ちはありません</p>
        ) : (
          <>
          {/* 説明文は稼働版の「確認・修正」欄から引き継ぐ（移植時に
              落とさない）。 */}
          {completion.length > 0 && (
            <p className="mb-3 text-xs text-[var(--dim)]">
              対応が必要なものだけを出します。完了確認は案件を完了にするか継続するか次の作業を追加するか、失敗原因はその場で記録できます。
            </p>
          )}
          <CompletionReviewList
            completion={completion}
            hiddenCompletionCount={hiddenCompletionCount}
            onShowHidden={() => setContinuedIds(new Set())}
            onEdit={onEdit}
            demoMode={demoMode}
            completionRowLocks={completionRowLocks}
            onCompletionRowLock={onCompletionRowLock}
            onCompletionRefresh={onCompletionRefresh}
            onContinue={(itemId) =>
              setContinuedIds((prev) => new Set(prev).add(itemId))
            }
          />
          </>
        )}
      </VerificationGroup>
      <VerificationGroup
        title="失敗記録・学び"
        // 集計グラフも入っているため、対象0件のときは「0件」と出さない
        // （AI Studioレビュー・中④、subtask 1985）。
        count={verificationGroupCount(failure.length, false)}
        defaultOpen={verificationGroupDefaultOpen(
          "failure",
          completionAll.length,
        )}
      >
        <FailureCauseReviewList failure={failure} demoMode={demoMode} />
        <StatsSection items={items} now={now} group="failure" />
      </VerificationGroup>
      <VerificationGroup
        title="履歴・月次・その他"
        // 集計グラフも入っているため、対象0件のときは「0件」と出さない
        // （AI Studioレビュー・中④、subtask 1985）。
        count={verificationGroupCount(otherIssues.length, false)}
        defaultOpen={verificationGroupDefaultOpen(
          "history",
          completionAll.length,
        )}
      >
        <StatsSection items={items} now={now} group="history" />
        <OtherIssuesList
          otherIssues={otherIssues}
          onEdit={onEdit}
          items={items}
        />
      </VerificationGroup>
    </>
  );
}
/* ---- 報告タブ：結果報告の読み物一覧 ----
   report が入っている案件だけを、報告の新しい順に並べる。
   並び替え・日付表示はどちらも報告を書いた日時（report_updated_at）
   を基準にする。end_at は未来の見込み日が入っていることがあり、
   実際の完了日時と食い違うため使わない。report_updated_at が無い
   場合、並び替えだけ案件の更新日時で代用する（ラベルは空）。 */
function reportSortMs(item: SummaryItem): number {
  if (item.report_updated_at) {
    const t = new Date(item.report_updated_at).getTime();
    if (!Number.isNaN(t)) return t;
  }
  return new Date(item.updated_at).getTime();
}

function reportCompletionLabel(item: SummaryItem): string {
  if (item.report_updated_at) {
    const d = new Date(item.report_updated_at);
    if (!Number.isNaN(d.getTime())) return `${fmtDateTime(d)} 完了`;
  }
  return "";
}

/* 報告タブの未読管理：最後に報告タブを見た時刻（ミリ秒）を
   localStorage に保存するキー。サーバー側に設定保存の仕組みが
   無いため、端末・ブラウザごとの記録になる。 */
const REPORT_LAST_SEEN_KEY = "jin-bu-bodo:report-last-seen";

/* スクショ用ダミー表示の ON/OFF を端末に覚えるキー（2026-11-18）。
   ON の間はサーバーの実データではなく demoData のダミーを表示する
   だけ（書き込みは一切しない）。URL の ?demo=1 でも開始できる。 */
const DEMO_MODE_KEY = "jin-bu-bodo:demo-mode";

/* 1件の報告が未読かどうか：報告を書いた日時が、最後に報告タブを
   見た時刻より新しければ未読。report_updated_at が無い報告は
   未読にしない（タブバーのポッチ判定と同じ基準）。 */
function reportIsUnread(item: SummaryItem, lastSeenMs: number): boolean {
  if (!item.report_updated_at) return false;
  const t = new Date(item.report_updated_at).getTime();
  return !Number.isNaN(t) && t > lastSeenMs;
}

/* 報告本文の遅延表示：サマリに本文が同梱されている（未読の）報告は
   そのまま描く。本文が落ちている（既読の）報告は、コンポーネントが
   表示されたタイミングで getItemReports から1件分だけ取得する
   （「出してから読み込み」）。案件詳細の展開表示でも使う。 */
function LazyReportText({
  item,
  firstLineOnly,
}: {
  item: SummaryItem;
  /** 閉じた折りたたみで冒頭1行だけ見せるときに使う（統合案：
      結果報告は「閉でも冒頭1行は見せる」）。 */
  firstLineOnly?: boolean;
}) {
  const needsFetch = item.has_report && item.report == null;
  const q = useQuery({
    queryKey: ["report-body", item.id],
    queryFn: async () =>
      (await withActionTimeout(
        api.getItemReports({ ids: [item.id] }),
        READ_ACTION_TIMEOUT_MS,
      )).reports[0]?.report ?? null,
    enabled: needsFetch,
  });
  const text = item.report ?? q.data ?? null;
  // 冒頭1行だけのときは、2行目以降を DOM にも出さない（line-clamp
  // だけだと静的描画や読み上げで全文が見えてしまうため）。
  // 冒頭が空行の報告では空行を読み飛ばし、最初の非空行を見せる
  // （【item 69 subtask 2045、あいすたんレビュー指摘4の補足】。
  // 従来は先頭行が空文字になり、閉じた状態で1行目が見えなかった）。
  const displayText =
    firstLineOnly && text != null
      ? (text.split(/\r?\n/).find((line) => line.trim() !== "") ?? "")
      : text;
  if (displayText != null) return <LinkifiedText text={displayText} />;
  // 取得が失敗した（見切り時間切れ含む）か、取得できたのに本文が
  // 無かった場合は「読み込み中…」のままにせず、失敗として打ち切り
  // 再試行ボタンを出す（2026-11-19、永遠に読み込み中になる対策）。
  // 取得が終わったのに本文が無いケースを読み込み中と誤認したまま
  // 固まるのも、この分岐が無いと同じ症状になる。
  const failed =
    needsFetch && (q.isError || (q.isSuccess && q.data == null));
  if (failed) {
    return (
      <span className="text-[var(--dim)]">
        読み込めませんでした
        <button
          type="button"
          aria-label={`案件「${item.title}」の結果報告を再読み込みする`}
          onClick={() => {
            void q.refetch();
          }}
          className="ml-2 font-bold underline"
          style={{ color: "var(--accent)" }}
        >
          再読み込み
        </button>
      </span>
    );
  }
  return <span className="text-[var(--dim)]">読み込み中…</span>;
}

/* 報告タブの1件分（重複整理 subtask 2011、三者一致5で受信箱型
   に作り替え）：畳んだ状態は「未読ドット・案件名（件名）・報告
   日時」の1行だけにし、行タップで本文・成果物・添付ファイルを
   その場で展開する。本文は body で受け取り、呼び出し側が
   未読＝サマリ同梱、既読＝遅延取得の出し分けをする（展開して
   初めて body が描画されるため、遅延取得は開いた時点で始まる）。
   カテゴリは展開側の小さい行に残し、情報は落とさない。 */
function ReportCard({
  item,
  now,
  lastSeenMs,
  body,
}: {
  item: SummaryItem;
  now: Date;
  lastSeenMs: number;
  body: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const unread = reportIsUnread(item, lastSeenMs);
  const dateLabel = (() => {
    if (!item.report_updated_at) return "";
    const d = new Date(item.report_updated_at);
    return Number.isNaN(d.getTime()) ? "" : fmtDateTime(d);
  })();
  return (
    <li className="rounded-[var(--radius-md)] border border-transparent bg-[var(--surface)] shadow-[var(--sheet-shadow)]">
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={`案件「${item.title}」の結果報告を${expanded ? "畳む" : "開く"}`}
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 px-4 py-3 text-left"
      >
        {unread && (
          <span
            className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
            style={{
              background: "var(--unread-report)",
              boxShadow: "0 0 0 1px rgba(0,0,0,0.22)",
            }}
            role="img"
            aria-label="未読"
          />
        )}
        <span
          className={`min-w-0 flex-1 truncate text-sm leading-snug text-[var(--text)] ${unread ? "font-bold" : "font-medium"}`}
        >
          {item.title}
        </span>
        {dateLabel && (
          <span className="shrink-0 text-xs text-[var(--dim)]">
            {dateLabel}
          </span>
        )}
        <span aria-hidden="true" className="shrink-0 text-xs text-[var(--dim)]">
          {expanded ? "▾" : "▸"}
        </span>
      </button>
      {expanded && (
        <div className="px-4 pb-4">
          <p className="text-xs text-[var(--dim)]">
            {item.category}
            {reportCompletionLabel(item)
              ? ` ・ ${reportCompletionLabel(item)}`
              : ""}
          </p>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[var(--text)]">
            {body}
          </p>
          {item.deliverable_url && (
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
          )}
          {!item.deliverable_url && item.deliverable_label && (
            <p className="mt-2.5 text-sm text-[var(--dim)]">
              成果物：{item.deliverable_label}
            </p>
          )}
          <ItemFiles item={item} now={now} />
        </div>
      )}
    </li>
  );
}

/* 報告タブ本体（2026-11-18 本人指示）：報告は無限に溜まっていくので、
   既定で出すのは未読だけにし、既読分は下部の「既読の報告」セクション
   に畳む。既読の本文はサマリ（5秒ポーリング）に載っておらず、
   セクションを開いたときにまとめて遅延取得する（出してから読み込み）。
   未読が1件も無いときは、その旨だけを出して既読を畳んだままにする。 */
function ReportsSection({
  items,
  now,
  lastSeenMs,
  showRead,
  onShowReadChange,
}: {
  items: SummaryItem[];
  now: Date;
  lastSeenMs: number;
  // 既読表示条件（「既読の報告」セクションを開いているか）は
  // App から受け取る（段7-C-2、仕様 §10.11(b)）：このコンポー
  // ネントはタブ切り替えで再マウントされるため、内部 state
  // だとタブ往復で表示条件が初期化されてしまう。
  showRead: boolean;
  onShowReadChange: Dispatch<SetStateAction<boolean>>;
}) {
  const setShowRead = onShowReadChange;
  const unreadItems = items.filter((i) => reportIsUnread(i, lastSeenMs));
  const readItems = items.filter((i) => !reportIsUnread(i, lastSeenMs));
  // 既読セクションを開いたときだけ、本文がサマリに無い既読分を
  // まとめて取得する。queryKey は対象IDの集合で、ポーリングで
  // 既読が増えても開いていない間は取得しない。
  const missingReadIds = readItems
    .filter((i) => i.report == null)
    .map((i) => i.id);
  const bodiesQuery = useQuery({
    queryKey: ["report-bodies", missingReadIds.join(",")],
    queryFn: () =>
      withActionTimeout(
        api.getItemReports({ ids: missingReadIds }),
        READ_ACTION_TIMEOUT_MS,
      ),
    enabled: showRead && missingReadIds.length > 0,
  });
  const fetchedBodies = useMemo(
    () =>
      new Map(
        (bodiesQuery.data?.reports ?? []).map((r) => [r.id, r.report]),
      ),
    [bodiesQuery.data],
  );
  const readBody = (item: SummaryItem): ReactNode => {
    const text = item.report ?? fetchedBodies.get(item.id) ?? null;
    if (text != null) return <LinkifiedText text={text} />;
    // 個別取得（LazyReportText）と同じく、失敗・見切り時間切れ・
    // 取得済みなのに本文が無い場合は読み込み中と表示し続けず、
    // 失敗として打ち切って再試行できるようにする（2026-11-19）。
    const failed = bodiesQuery.isError || bodiesQuery.isSuccess;
    if (failed) {
      return (
        <span className="text-[var(--dim)]">
          読み込めませんでした
          <button
            type="button"
            aria-label="既読の結果報告を再読み込みする"
            onClick={() => {
              void bodiesQuery.refetch();
            }}
            className="ml-2 font-bold underline"
            style={{ color: "var(--accent)" }}
          >
            再読み込み
          </button>
        </span>
      );
    }
    return <span className="text-[var(--dim)]">読み込み中…</span>;
  };

  if (items.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-[var(--dim)]">
        結果報告はまだありません。
      </p>
    );
  }
  return (
    <section aria-label="結果報告">
      {unreadItems.length > 0 ? (
        <ul className="space-y-2">
          {unreadItems.map((item) => (
            <ReportCard
              key={item.id}
              item={item}
              now={now}
              lastSeenMs={lastSeenMs}
              body={<LazyReportText item={item} />}
            />
          ))}
        </ul>
      ) : (
        <p className="py-4 text-center text-sm text-[var(--dim)]">
          未読の報告はありません。
        </p>
      )}
      {readItems.length > 0 && (
        <div className="mt-4">
          <button
            type="button"
            aria-expanded={showRead}
            aria-label={`既読の報告${readItems.length}件を${showRead ? "閉じる" : "表示する"}`}
            onClick={() => setShowRead((v) => !v)}
            className="flex w-full items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-left"
          >
            <span aria-hidden="true" className="text-[var(--dim)]">
              {showRead ? "▾" : "▸"}
            </span>
            <span className="text-sm font-bold text-[var(--text)]">
              既読の報告（{readItems.length}件）
            </span>
            <span className="ml-auto text-xs text-[var(--dim)]">
              {showRead ? "タップで畳む" : "タップで表示"}
            </span>
          </button>
          {showRead && (
            <>
              <ul className="mt-3 space-y-2">
                {readItems.map((item) => (
                  <ReportCard
                    key={item.id}
                    item={item}
                    now={now}
                    lastSeenMs={lastSeenMs}
                    body={readBody(item)}
                  />
                ))}
              </ul>
              {/* 「隠す」ボタンは展開内容の一番下に置く。以前はリストの
                  先頭（ヘッダーのトグルの真下）にも出していたが、同じ
                  機能のボタンが上に2つ並んで重複して見えるため、読み
                  終わった後にその場で畳める一番下へ寄せた（2026-11-18
                  本人指示）。文言・機能は従来どおり。既読が少なくても
                  長文の報告は画面数枚分になるため、この下部ボタンは
                  件数で制限せず常時出す（2026-11-23、subtask 1320 で
                  一度「10件以上の時だけ」にしたが、Codex先生のレビュー
                  で読み終えた位置から畳めなくなる後退と指摘され、
                  subtask 1325 で撤回）。 */}
              <button
                type="button"
                aria-expanded={showRead}
                aria-label={`既読の報告${readItems.length}件を隠す`}
                onClick={() => setShowRead(false)}
                className="mt-3 w-full rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-sm font-medium text-[var(--dim)]"
              >
                既読の報告 {readItems.length}件を隠す
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}

/* ---- 状態フィルタ ---- */

type Filter = "全部" | Status | "なし" | "止まってる";
const FILTERS: Filter[] = ["全部", ...STATUS_ORDER, "なし", "止まってる"];

function matchesFilter(
  item: Pick<SummaryItem, "status" | "live_subtasks">,
  f: Filter,
  now: Date,
): boolean {
  if (f === "全部") return true;
  if (f === "止まってる") return sIsStaleWorking(item as SummaryItem, now);
  if (f === "なし") return effectiveStatus(item, now) === null;
  return effectiveStatus(item, now) === f;
}

/* スクロール主体の解決（subtask 1839）：実際のスクロールは
   window ではなくシェル側コンテナ（[data-generated-space-root]、
   position:fixed の overflow:auto）が担う（subtask 1835 の調査で
   確定）。位置の記録・復元はこのコンテナの scrollTop を対象に
   する。コンテナが見つからない環境（テスト等）では window の
   スクロールへフォールバックする。 */
export function spaceScrollContainer(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    "[data-generated-space-root]",
  );
}

export function readPageScrollTop(): number {
  const el = spaceScrollContainer();
  return el ? el.scrollTop : window.scrollY;
}

export function writePageScrollTop(y: number): void {
  const el = spaceScrollContainer();
  if (el) {
    el.scrollTop = y;
  } else {
    window.scrollTo(0, y);
  }
}

export function App() {
  // 現在時刻は5秒ごとに進める（開きっぱなしでも「いま」が古びず、
  // サブタスクの開始・終了の境界で作業中バッジもほぼ即時に切り替わる）。
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 5_000);
    return () => clearInterval(id);
  }, []);
  const [form, setForm] = useState<FormState | null>(null);
  const [filter, setFilter] = useState<Filter>("全部");
  // 一覧（内部ビュー）の検索語（段6-5・§10.10、subtask 1801）：
  // 一覧は「状態フィルタ＋検索」の簡素な全案件リストに作り替え、
  // カテゴリ絞り込み（多段フィルタ）と3表示モードは廃止した。
  const [listQuery, setListQuery] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  // ビューの切り替え状態。ホーム（概要）が本体で、確認・予定・
  // 一覧・検証・報告・成果物はホームの章の入口から開く内部
  // ビュー（各ビューの先頭に戻る導線がある）。下部タブバーは
  // 重複整理（subtask 2011、本人決定 E案2）で廃止し、画面移動
  // は章レールと各章の入口に一本化した。
  const [tab, setTab] = useState<
    "概要" | "確認" | "予定" | "一覧" | "検証" | "報告" | "成果物"
  >("概要");
  // 報告の全文一覧シート（タブ集約T2・subtask 1980）：第4章「報告」
  // の「全文一覧」ボタンから開く。タブへの切り替えではないため
  // tab とは独立した開閉状態で持つ。
  const [reportSheetOpen, setReportSheetOpen] = useState(false);
  // ホームの報告行タップから開くときの初期展開対象（subtask 2021）。
  // 要約帯の数字タップ／第4章「全文一覧」から開くときは使わず、
  // 未読すべてのIDを reportSheetInitialExpandedIds へ入れる
  // （subtask 2246、item 293 のやり直し）。未読が無ければ null
  // （何も展開しない）。シートを閉じたら null へ戻す。
  const [reportSheetFocusId, setReportSheetFocusId] = useState<
    number | null
  >(null);
  // 要約帯の数字タップ／第4章「全文一覧」から開くときの初期展開
  // 対象（subtask 2246、item 293 のやり直し）：未読の報告すべて。
  // 未読が無ければ null（何も展開しない）。シートを閉じたら null
  // へ戻す。ホームの報告行タップから開くときは使わない
  // （reportSheetFocusId だけを使う）。
  const [reportSheetInitialExpandedIds, setReportSheetInitialExpandedIds] =
    useState<readonly number[] | null>(null);
  // ホームの報告行（第1章の未読報告・第4章の本日の報告）のタップ
  // 先（subtask 2021）：報告シートをその報告の展開状態で開き、
  // 本文を見せる。以前は openSummaryItem（案件の編集フォーム）へ
  // 直結していて、報告を開くと編集画面が出てしまっていた。案件の
  // 詳細（編集フォーム）へは、シート内の展開表示にある
  // 「案件の詳細を開く」ボタンから移る。
  const openReportInSheet = useCallback((id: number) => {
    setReportSheetFocusId(id);
    setReportSheetInitialExpandedIds(null);
    setReportSheetOpen(true);
  }, []);

  // タブごとのスクロール位置の保持（段7-C-2、仕様 §10.11(b)）：
  // 詳細を開く・別タブへ移るなどして戻ってきたときに、元の閲
  // 覧位置へ戻れるようにする。スクロールするたびに現在のタブ
  // の位置を記録し（requestAnimationFrame で間引く）、タブが
  // 切り替わったら記録済みの位置へ戻す。復元は描画直後
  // （layout effect）に行い、データの遅延描画で高さが後から
  // 伸びるタブ向けに、目標へ届くまで数フレーム再試行する。
  // 【subtask 1839 で対象を差し替え】段7-C-2 の当初実装は
  // window.scrollY／window.scrollTo を対象にしていたが、実際
  // のスクロール主体はシェル側コンテナ（[data-generated-space-
  // root]）で window.scrollY は常時0のため、実機では復元が
  // 実質効いていなかった（subtask 1835 の申し送り）。記録・
  // 復元ともコンテナの scrollTop（readPageScrollTop／
  // writePageScrollTop）へ変更した。コンテナの scroll イベン
  // トは window へバブルしないため、リスナーはコンテナ自体
  // へ付け、window 側はフォールバック用に残す。
  // 【同・復元の実効化】対象を差し替えただけでは戻らなかった
  // （稼働版 dist＋Playwright 実測）：切り替え直後はタブの
  // 中身の高さがまだ伸びきっておらず、復元の書き込みが最大
  // 値に丸められて消えるうえ、その丸めで発生した scroll
  // イベントを記録側が拾って保存位置を 0 で上書きしていた。
  // 対策は2つ：(1) 復元中は scrollRestoreRef に目標を置き、
  // 記録側は目標と違う値（＝丸めのノイズ）を記録しない。
  // (2) 復元は目標へ届くまで数フレーム書き直し続ける。
  // 利用者が自分でスクロールし始めたら（wheel／touch／
  // pointer）復元はその場でやめる。
  const tabScrollPositionsRef = useRef<
    Partial<Record<typeof tab, number>>
  >({});
  const currentTabForScrollRef = useRef(tab);
  const scrollRestoreRef = useRef<{ tab: typeof tab; y: number } | null>(
    null,
  );
  useEffect(() => {
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const current = currentTabForScrollRef.current;
        const y = readPageScrollTop();
        const restoring = scrollRestoreRef.current;
        if (restoring && restoring.tab === current) {
          if (Math.abs(y - restoring.y) <= 1) {
            // 復元が届いた。以後は通常どおり記録する。
            scrollRestoreRef.current = null;
          } else {
            // 復元中の丸めノイズは保存位置を上書きしない。
            return;
          }
        }
        tabScrollPositionsRef.current[current] = y;
      });
    };
    const container = spaceScrollContainer();
    container?.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      container?.removeEventListener("scroll", onScroll);
      window.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  useLayoutEffect(() => {
    currentTabForScrollRef.current = tab;
    const y = tabScrollPositionsRef.current[tab];
    if (y == null) return;
    const target = y;
    scrollRestoreRef.current = { tab, y: target };
    writePageScrollTop(y);
    // タブ帰還直後は中身の再取得などで高さが一時的に縮み、
    // 届いたはずの書き込みがブラウザのクランプで 0 に戻さ
    // れることがある（subtask 1839 で実測）。目標に留まり
    // 高さが安定するまで書き直し続ける。そのため即時書き込
    // みが届いた場合でも再試行ループは常時開始し、毎フレー
    // ム、現在値が目標からずれたら書き直して安定カウンタを
    // 戻し、目標に一致してコンテナの高さ（scrollHeight）
    // も前フレームと同じなら安定カウンタを増やす。フレー
    // ム数が 20 以上かつ安定カウンタが 12 以上、またはフ
    // レーム数が 200 に達したら復元ロックを解除して終了
    // する。
    let frames = 0;
    let stableFrames = 0;
    let lastScrollHeight = spaceScrollContainer()?.scrollHeight ?? 0;
    let cancelled = false;
    let raf = 0;
    const container = spaceScrollContainer();
    const finish = () => {
      if (scrollRestoreRef.current?.tab === tab) {
        scrollRestoreRef.current = null;
      }
    };
    const abort = () => {
      // 利用者が自分で動かし始めたら復元は譲る。
      cancelled = true;
      finish();
    };
    container?.addEventListener("wheel", abort, { passive: true });
    container?.addEventListener("touchstart", abort, { passive: true });
    container?.addEventListener("pointerdown", abort, { passive: true });
    const retry = () => {
      if (cancelled) return;
      if (currentTabForScrollRef.current !== tab) return;
      frames += 1;
      const scrollHeight = spaceScrollContainer()?.scrollHeight ?? 0;
      if (Math.abs(readPageScrollTop() - target) > 1) {
        writePageScrollTop(target);
        stableFrames = 0;
      } else if (scrollHeight === lastScrollHeight) {
        stableFrames += 1;
      } else {
        stableFrames = 0;
      }
      lastScrollHeight = scrollHeight;
      if ((frames >= 20 && stableFrames >= 12) || frames >= 200) {
        finish();
        return;
      }
      raf = requestAnimationFrame(retry);
    };
    raf = requestAnimationFrame(retry);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      container?.removeEventListener("wheel", abort);
      container?.removeEventListener("touchstart", abort);
      container?.removeEventListener("pointerdown", abort);
      finish();
    };
  }, [tab]);

  // スクロール中フラグ（subtask 1835、キューのスクロール
  // カクつき対策）：実際のスクロール主体はシェル側コンテナ
  // （[data-generated-space-root]、position:fixed の
  // overflow:auto）で、scroll はバブルしないため capture で
  // 拾う。スクロールしている間だけ <html data-scrolling> を
  // 立て、theme.css 側で再描画の重い常時アニメーション
  // （アバターのリング脈動など）を一時停止する。最後の
  // scroll から 180ms 静かになったら下ろす。
  useEffect(() => {
    let timer = 0;
    const onScroll = () => {
      document.documentElement.setAttribute("data-scrolling", "true");
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = 0;
        document.documentElement.removeAttribute("data-scrolling");
      }, 180);
    };
    window.addEventListener("scroll", onScroll, {
      capture: true,
      passive: true,
    });
    return () => {
      window.removeEventListener("scroll", onScroll, {
        capture: true,
      });
      if (timer) window.clearTimeout(timer);
      document.documentElement.removeAttribute("data-scrolling");
    };
  }, []);

  // キューの展開行（詳細を開いている案件）の保持（段7-C-2、
  // 仕様 §10.11(b)）：NowNext はタブ切り替えで再マウントされ
  // るため、内部 state だとタブ往復で開いていた詳細が閉じて
  // しまう。キュー操作の状態を App に置く従来の方針（NowNext
  // の props のコメント参照）と揃えてここに置く。
  const [queueExpandedId, setQueueExpandedId] = useState<number | null>(
    null,
  );

  // 報告タブの既読表示条件の保持（段7-C-2、仕様 §10.11(b)）：
  // 「既読の報告」セクションを開いているかどうか。Reports
  // Section はタブ切り替えで再マウントされるため、内部 state
  // だとタブ往復で畳まれてしまう。
  const [reportShowRead, setReportShowRead] = useState(false);

  // 一覧ビューで詳細を展開している案件の保持（段7-C-2、仕様
  // §10.11(b)）：ItemCard はタブ切り替えで再マウントされるた
  // め、一覧の展開だけ App で保持する（確認タブのカードは従
  // 来どおりカード内部の状態のまま）。
  const [listExpandedId, setListExpandedId] = useState<number | null>(
    null,
  );

  // 検証タブ「確認・修正」の完了確認の行の保存ロック（2026-11-23、
  // item 181 subtask 1180、再レビュー指摘2の修正）。保存開始から
  // 一覧への反映確認までのロックを、タブ切替で破棄されないこの
  // App で案件IDごとに持つ。行は検証タブを離れるとアンマウント
  // されるため、行の中に置くと保存中のタブ切替でロックが失われる。
  const [completionRowLocks, setCompletionRowLocks] = useState<
    Record<number, CompletionRowLock>
  >({});
  const handleCompletionRowLock = useCallback(
    (itemId: number, event: CompletionRowLockEvent) => {
      setCompletionRowLocks((prev) =>
        updateCompletionRowLocks(prev, itemId, event),
      );
    },
    [],
  );
  // ホームの確認依頼スロットに表示中の行数（応答直後の処理状態
  // カードを含む。段3fix1、高3）。WaitingList が通知する。
  const [homeWaitingDisplayCount, setHomeWaitingDisplayCount] = useState(0);

  // スクショ用ダミー表示（2026-11-18）：ON の間、3つの読み取りクエリは
  // サーバーではなく demoData のダミーを返し、ポーリングも止まる。
  // 実データ（企業名・締切など）を写さずにボード画面を撮るための
  // 手段で、切り替えはこの端末の localStorage にだけ残る。
  const [demoMode, setDemoMode] = useState<boolean>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("demo") === "1" || params.get("screenshot") === "1")
        return true;
      return window.localStorage.getItem(DEMO_MODE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggleDemoMode = (on: boolean) => {
    setDemoMode(on);
    try {
      window.localStorage.setItem(DEMO_MODE_KEY, on ? "1" : "0");
    } catch {
      /* 保存できない環境では今回の表示だけ切り替わる */
    }
  };

  // スクショ用ダミーの切り替えボタンの出し分け（2026-11-20、subtask 659）：
  // 本人の通常表示ではボタンを出さず、URL に ?shot=1（または既存の
  // ?demo=1 / ?screenshot=1）を付けて開いた時だけ出す。ダミー表示中の
  // バナー（「実データに戻る」ボタン付き）はこの判定の対象外で、ON の
  // 間は常に出す（戻る手段と、実データでないことの警告を兼ねるため）。
  // ボタンの置き場所は段5（2026-11-29、subtask 1798、仕様 §10.9）で
  // 画面上部から検証タブの末尾へ退避した。出し分けと挙動は従来どおり。
  const [demoToggleVisible] = useState<boolean>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return (
        params.get("shot") === "1" ||
        params.get("demo") === "1" ||
        params.get("screenshot") === "1"
      );
    } catch {
      return false;
    }
  });

  // 報告タブの未読ポッチ用：最後に報告タブを見た時刻（ミリ秒）。
  // 初回（localStorage に記録なし）は現在時刻で初期化し、過去分の
  // 報告はすべて既読扱いにする（初回からポッチが点灯しない）。
  const [reportLastSeenMs, setReportLastSeenMs] = useState<number>(() => {
    try {
      const raw = window.localStorage.getItem(REPORT_LAST_SEEN_KEY);
      if (raw != null) {
        const n = Number(raw);
        if (Number.isFinite(n)) return n;
      }
      const t = Date.now();
      window.localStorage.setItem(REPORT_LAST_SEEN_KEY, String(t));
      return t;
    } catch {
      return Date.now();
    }
  });

  // 既読化は報告タブを「離れた」時点で行う。開いた瞬間に既読にして
  // しまうと、どの報告が未読だったのか（記事ごとの青ポチ）が表示
  // できなくなるため、閲覧中は未読ポチを残し、別タブへ移った時に
  // その時点の時刻を「最後に見た時刻」として保存して一括で既読に
  // する（タブバーのポッチもそこで消える）。
  const prevTabRef = useRef(tab);
  useEffect(() => {
    const prev = prevTabRef.current;
    prevTabRef.current = tab;
    if (prev !== "報告" || tab === "報告") return;
    const t = Date.now();
    setReportLastSeenMs(t);
    try {
      window.localStorage.setItem(REPORT_LAST_SEEN_KEY, String(t));
    } catch {
      /* 保存できない環境ではポッチが残るだけ */
    }
  }, [tab]);

  // 全文一覧シートでの既読化（タブ集約T2・subtask 1980、subtask
  // 1986 で閉じる時の一度だけに修正）：シートを閉じるときに、閉じる
  // までに本文を開いた報告のうち最も新しい書いた日時まで「最後に
  // 見た時刻」を進める。その報告とそれ以前が既読になり、より新しい
  // 報告は未読のまま残る。閲覧中に進めるとサマリのクエリキーが切り
  // 替わり、itemsQuery.data が一瞬 undefined になってシートとホーム
  // が丸ごとアンマウントされる（AI Studioレビュー・高①）。その保険
  // として itemsQuery には placeholderData: keepPreviousData を付け、
  // キーが変わっても前回のデータを残す。
  const handleReportSheetMarkRead = useCallback((ms: number) => {
    setReportLastSeenMs((prev) => Math.max(prev, ms));
    try {
      const cur = Number(
        window.localStorage.getItem(REPORT_LAST_SEEN_KEY) ?? 0,
      );
      if (ms > cur) {
        window.localStorage.setItem(REPORT_LAST_SEEN_KEY, String(ms));
      }
    } catch {
      /* 保存できない環境ではポッチが残るだけ */
    }
  }, []);

  // 既読化の保存タイミング（2026-11-17 改訂）：以前は報告タブを
  // 2.5秒見たらその場で既読化していたが、「読んでいる間はずっと
  // どの報告が新しいか分かるように、青ポチを消さないで」という
  // 本人の希望で廃止した。閲覧中は state（reportLastSeenMs）を一切
  // 動かさずポチを表示し続け、訪問を終えたタイミング——別タブへ
  // 切り替え（上の effect）／ページが隠れた（visibilitychange
  // hidden）／ページが閉じられた（pagehide）——でのみ既読時刻を
  // 保存する。hidden / pagehide では localStorage へだけ書き、
  // state は更新しない：アプリに戻ってきたら同じ訪問の続きとして
  // ポチが残り、次回起動時（state が localStorage から初期化され
  // る）には消えている。
  useEffect(() => {
    if (tab !== "報告") return;
    const persistRead = () => {
      try {
        window.localStorage.setItem(REPORT_LAST_SEEN_KEY, String(Date.now()));
      } catch {
        /* 保存できない環境ではポッチが残るだけ */
      }
    };
    const onHidden = () => {
      if (document.visibilityState === "hidden") persistRead();
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", persistRead);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", persistRead);
    };
  }, [tab]);

  const { isUnread: waitingIsUnread, recordDisplayed: recordWaitingDisplayed } =
    useWaitingUnread(tab === "確認" && !demoMode, !demoMode);

  // 5秒ごとに自動で再取得する（誰かがボードを更新したら、開いて
  // いる画面にもほぼ即時に反映される）。サマリは全サブタスクを含む
  // ので、展開中の詳細もこのポーリングでそのまま更新される。
  // 結果報告の本文は未読分だけが同梱される（report_seen_ms に報告の
  // 最終閲覧時刻を渡す）。既読の本文はポーリングに載せず、開いた
  // ときに getItemReports で遅延取得する（報告は無限に溜まるため）。
  // reportLastSeenMs が変わる（報告タブを離れて既読化する）と
  // queryKey ごと切り替わり、既読化された本文が次の取得から落ちる。
  // サマリのクエリキー。useMemo で同一性を持たせ、完了確認の行の
  // 保存後の一覧再取得の監視（下の startCompletionRefreshWatch）の
  // キー付け替え effect が、描画のたびに誤って走らないようにする。
  // 型は verificationReview.ts の SummaryQueryKey（2026-11-23、
  // item 181 subtask 1198 で明示し、subtask 1201 で型定義を
  // verificationReview.ts 側へ移して共有）。数値要素は
  // reportSeenMs だけであることを型で保証する点は
  // verificationReview.ts の型定義側の説明を参照。
  // サマリの取得関数をキーから作る（2026-11-23、item 181
  // subtask 1215、subtask 965 の10回目レビュー指摘（中）の修正）：
  // 監視の対象キーがキャッシュに存在しない場合（保存元の種別と
  // 現在の reportSeenMs の組み合わせが未作成のキーになる場合）
  // に、保存元の queryFn としてそのキーのクエリを明示的に作成
  // するために使う。画面のサマリ取得（itemsQuery）も同じ関数を
  // 使う（キーの種別・reportSeenMs はキー自身から取るため、
  // demoMode・reportLastSeenMs の現在値とは独立に正しい）。
  const summaryQueryFnForKey = useCallback(
    (key: SummaryQueryKey) => () => {
      const at = new Date();
      if (key[1] === "demo") return buildDemoSummary(at);
      const todayStart = startOfDay(at);
      // 見切り時間を付けないと、通信が固まった回の取得が永遠に
      // 終わらず、以降のポーリングも画面更新も止まって古い表示の
      // まま固まる（2026-11-19、結果報告の読み込み中対策と同根）。
      // 見切った回は失敗扱いで、前回のデータが残ったまま次の
      // ポーリングで再取得される。
      return withActionTimeout(
        api.listSummary({
          now_local: naiveLocal(at),
          now_ms: at.getTime(),
          today_start_local: naiveLocal(todayStart),
          today_end_local: naiveLocal(
            new Date(todayStart.getTime() + DAY_MS),
          ),
          report_seen_ms: key[2],
        }),
        READ_ACTION_TIMEOUT_MS,
      );
    },
    [],
  );
  const summaryQueryKey = useMemo<SummaryQueryKey>(
    () => ["items", demoMode ? "demo" : "real", reportLastSeenMs],
    [demoMode, reportLastSeenMs],
  );
  const itemsQuery = useQuery({
    queryKey: summaryQueryKey,
    queryFn: summaryQueryFnForKey(summaryQueryKey),
    // 前回のデータを残す（subtask 1986）：reportLastSeenMs が変わると
    // クエリキーが切り替わるが、再取得中に data が undefined になる
    // と `{reportSheetOpen && itemsQuery.data && ...}` のガードで
    // シートとホームが丸ごとアンマウントされる（AI Studioレビュー・
    // 高①）。前回データを残せば、キー切替の瞬間の消滅が起きない。
    placeholderData: keepPreviousData,
    // refetchIntervalInBackground（subtask 643）：React Query の
    // refetchInterval は既定ではフォーカスがある間しか発火しない
    // （フォーカス判定は focusManager）。アプリ内ブラウザ等で
    // 画面を開いたままフォーカスだけ外れると、ポーリングが静かに
    // 止まって「自分で更新しないと変わらない」状態になっていた。
    // 背景扱いでも間隔どおり再取得させる。
    refetchInterval: demoMode ? false : 5_000,
    refetchIntervalInBackground: !demoMode,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // 完了確認の行の保存後の一覧再取得の監視（2026-11-23、item 181
  // subtask 1185、再々々レビュー指摘（中1件）の修正）。再取得の開始と
  // 監視は、タブ切替で破棄されないこの App に置く。保存の応答
  // （onSuccess）は行の Mutation が返すため、行がアンマウントされた
  // 後に保存が終わると、行のクロージャが掴んでいる summaryQueryKey
  // は古いままになる。報告タブを経由すると reportLastSeenMs が変わって
  // キーが切り替わり、旧クエリは非アクティブで既定の
  // invalidateQueries では再取得されないため、旧キーを監視し続ける
  // 行側の仕組みではロックが解けない。保存成功時点で画面が使っている
  // 現在のキーを対象にし、待機中にキーが変わったら新しいキーへ監視を
  // 付け替える。解除条件は「保存後に始まった取得の成功」だけ
  // （nextCompletionRefreshWatch／retargetCompletionRefreshWatch）。
  // ただし対象キーは、保存を開始した時点の種別（demo/real）が
  // 行から渡された場合はその種別のキーにする（2026-11-23、
  // item 181 subtask 1207、9回目レビュー指摘の中2の修正。
  // completionRefreshWatchKey を参照）。
  // 開始時は対象キーの進行中の取得を明示的にキャンセルしてから再取得
  // する（2026-11-23、item 181 subtask 1187、再々々々レビュー指摘
  // （中1件）の修正。invalidateQueries だけでは、キャッシュにデータ
  // が無い初回取得は進行中のリクエストを再利用してしまい、保存前に
  // 始まった取得の応答でロックが解ける。beginCompletionRefresh
  // を参照）。
  // 対象キーと準備中フラグ（2026-11-23、item 181 subtask 1190、
  // 再々々々々レビュー（5回目）指摘（中1件・軽微1件）の修正）：監視は
  // 対象キーを持ち、判定は対象キーの状態だけで行う。以前は購読が
  // その時点の現在のキーの状態を旧キーの基準時刻で判定していたため、
  // 付け替えの最中や、実データの保存後にデモ表示へ切り替えた場合に、
  // 別キーの取得成功で実データ側のロックが解除され得た。開始時と
  // 付け替え時は、まず準備中（ready=false）の監視を同期的に立て、
  // 対象キーのキャンセルと基準値の設定が終わってから判定を始める。
  // 付け替えは reportSeenMs（数値の要素）の位置を除く全ての要素が
  // 同じキー同士だけに限り、実データ⇔デモの切り替えでは付け替えない
  // （isRetargetableSummaryKey）。
  // 監視は ref で持ち、クエリキャッシュの購読で判定を回す（行の
  // アンマウントでは消えない）。
  const queryClient = useQueryClient();
  const completionRefreshWatchRef = useRef<
    Record<number, CompletionRefreshWatch>
  >({});
  const summaryQueryKeyRef = useRef(summaryQueryKey);
  summaryQueryKeyRef.current = summaryQueryKey;

  // 対象キーの取得の連番の数え上げと、成否の帰属の記録
  // （2026-11-23、item 181 subtask 1198 で取得開始回数の数え上げ
  // として新設し、subtask 1201 で連番方式へ拡張）。開始時と
  // 付け替え時の準備の完了時点で境界（最新の連番）を取り、
  // 判定では現在の成否がどの取得のものかを連番で見分ける
  // ために使う（createSummaryFetchCounter を参照）。
  const [summaryFetchCounter] = useState<SummaryFetchCounter>(() =>
    createSummaryFetchCounter(queryClient),
  );
  // 境界確定後の再取得の開始は、開始側・付け替え側ともこの
  // スターターでキー単位に共通管理する（2026-11-23、item 181
  // subtask 1215、subtask 965 の10回目レビュー指摘（軽微）の
  // 修正）。対象クエリがキャッシュに無い場合は保存元の
  // queryFn で明示的に作成する（同レビュー指摘（中）の修正。
  // createCompletionRefreshSettleFetchStarter を参照）。
  const [completionRefreshSettleFetchStarter] =
    useState<CompletionRefreshSettleFetchStarter>(() =>
      createCompletionRefreshSettleFetchStarter(queryClient),
    );
  useEffect(() => {
    return () => {
      summaryFetchCounter.stop();
    };
  }, [summaryFetchCounter]);

  // 保存後の一覧再取得の準備を、対象キーの id（queryHash）単位で
  // 1本にまとめるための記録（2026-11-23、item 181 subtask 1198、
  // subtask 965 の7回目レビュー指摘（軽微3）の修正）。二重起動
  // 防止を watch の id（案件ID）で管理すると、
  // beginCompletionRefreshWatch の再作成（同じ行の再保存や
  // 「一覧を再取得」）で新しい start が立っても、古い start の
  // 準備が新しい監視を完了させてしまったり、新しい start の
  // 準備が古い準備に止められたりする。キー単位で準備を1本化し、
  // 完了時はそのキーの準備中の監視をまとめて ready 化する
  // ため、再作成された監視も現在のものが完了する。
  const completionRefreshPreparingKeyIdsRef = useRef<Set<string>>(
    new Set(),
  );

  // 待機中の監視を1回判定する。購読のコールバックとキー付け替えの
  // 両方から呼ぶ。判定は純粋関数（nextCompletionRefreshWatch）に任せ、
  // ここでは監視の出し入れとロックへの伝達だけをする。状態は監視の
  // 対象キーのものだけを読む（現在の画面のキーではない）。準備中の
  // 監視は判定しない。
  const settleCompletionRefreshWatch = useCallback(
    (itemId?: number) => {
      const watches = completionRefreshWatchRef.current;
      const ids =
        itemId != null ? [itemId] : Object.keys(watches).map(Number);
      for (const id of ids) {
        const w = watches[id];
        if (w == null) continue;
        // 対象キーでの準備（beginCompletionRefresh）が終わって
        // いるか。準備中の監視は判定しない（2026-11-23、item 181
        // subtask 1198、subtask 965 の7回目レビュー指摘（軽微1）
        // の命名：isReadyForCurrentCompletionRefreshWatch）。
        const isReadyForCurrentCompletionRefreshWatch = w.ready;
        if (!isReadyForCurrentCompletionRefreshWatch) continue;
        const rawState = queryClient.getQueryState(w.queryKey);
        // 判定には対象キーの状態に加えて、その成否を作った取得の
        // 連番も渡す（2026-11-23、item 181 subtask 1201、8回目
        // レビュー指摘（中）の修正）。境界より後に始まった取得の
        // 成否だけで監視を終えるための材料。
        const state =
          rawState == null
            ? rawState
            : {
                fetchStatus: rawState.fetchStatus,
                status: rawState.status,
                dataUpdatedAt: rawState.dataUpdatedAt,
                successFetchSeq: summaryFetchCounter.successFetchSeq(
                  w.queryKey,
                ),
                errorFetchSeq: summaryFetchCounter.errorFetchSeq(w.queryKey),
              };
        const result = nextCompletionRefreshWatch(w, state);
        if (result.watch == null) {
          delete completionRefreshWatchRef.current[id];
        } else {
          completionRefreshWatchRef.current[id] = result.watch;
        }
        if (result.lockEvent != null) {
          handleCompletionRowLock(id, result.lockEvent);
        }
      }
    },
    [queryClient, handleCompletionRowLock, summaryFetchCounter],
  );

  // 保存後の一覧再取得を開始する（保存の応答・「一覧を再取得」・
  // 再マウント時の再確認から呼ぶ）。保存成功時点で画面が使っている
  // 現在のキーを対象にする。まず準備中（ready=false）の監視を
  // 同期的に立て、対象キーの進行中の取得を明示的にキャンセルして
  // から再取得し、基準値が決まってから判定を始める（2026-11-23、
  // item 181 subtask 1190、再々々々々レビュー（5回目）指摘（中1件）
  // の修正。準備の間も購読は走るため、準備中の監視を先に立てないと、
  // 購読が別キーの状態で判定してしまう。キャンセルの必要性は
  // subtask 1187 の修正と同じ：invalidateQueries だけでは、キャッシュ
  // にデータが無い初回取得は進行中のリクエストを再利用してしまい、
  // 保存前に始まった取得の応答でロックが解ける。
  // beginCompletionRefresh を参照）。キャンセルは非同期のため、
  // 準備の間に監視の対象キーが付け替えられていたら、新しい対象
  // キーで準備し直す。追いかけるのは画面のキーではなく監視自身
  // の対象キーで、対象キーの準備が終わるまでは ready を立て
  // ない。以前は画面のキーを追いかけていたため、準備の間に画面
  // がデモ表示へ切り替わると、対象キーでないキーの準備を終えて
  // 戻ってしまい、監視が ready=false のまま残った（2026-11-23、
  // item 181 subtask 1193、再々々々々々レビュー（6回目）指摘
  // の中の修正）。Promise は使わない：再取得がオフラインで
  // paused になると成功を待たずに解決するため（subtask 1182
  // の実地確認）。
  // 準備の1本化（2026-11-23、item 181 subtask 1198、subtask 965
  // の7回目レビュー指摘（軽微3）の修正）：準備は対象キーの id
  // （queryHash）単位で1本にまとめ、完了時はそのキーの準備中の
  // 監視をまとめて ready 化する。watch の id（案件ID）単位で
  // 準備を回すと、beginCompletionRefreshWatch の再作成で新しい
  // start が立った時に、古い start の準備が新しい監視を完了
  // させてしまったり、新しい start の準備が進まなくなったり
  // する。同じキーの準備が既に走っていれば、新しい start は
  // 監視を立てるだけにして、走っている準備の完了に合流する。
  // 取得の開始連番と境界（2026-11-23、item 181 subtask 1201、
  // 7回目レビュー指摘（中）の修正8を置き換える、8回目レビュー
  // 指摘（中2件）の修正）：準備の完了時点の取得連番を境界として
  // 監視に記録し、境界より後に始まった取得の成否だけで監視を
  // 終える。準備開始前に始まった取得は、いつ成功してもロックを
  // 解かない。準備の最中に始まった取得（準備自身の invalidate
  // 由来を含む）も解かない。修正8の「準備の前後で取得開始回数を
  // 比べ、準備自身の分を超えたら準備をやり直す」方式は、「準備
  // 自身が始める取得は0回または1回」という仕様保証のない前提に
  // 依存し、開始前に走っていた取得と準備自身の取得を区別でき
  // ない抜けがあったため、境界方式へ置き換えた。付け替え側の
  // 準備でも同じ境界の取り方をする。
  // 境界確定後の再取得（2026-11-23、item 181 subtask 1207、
  // subtask 965 の9回目レビュー指摘（中2件）のうち中1の修正）：
  // 境界は準備の完了時点で取るため、準備自身が始めた再取得の
  // 成否は必ず判定から外れる。そのままでは境界より後の取得が
  // いつ来るか保証がない（実データでは5秒ポーリングが担うが、
  // デモには定期取得がなく、保存後の再取得だけでは監視が完結
  // しない）。そこで境界の確定直後に、解除判定に使える再取得を
  // 処理自身が明示的に1回開始する（startCompletionRefreshSettleFetch。
  // 付け替え側も同じ）。その取得は境界より後に始まるため、その
  // 成否で監視が完結する。準備はキー id 単位で1本化されている
  // ため、準備の完了ごとに1回だけ開始され、二重開始にはならない。
  // 対象キーは保存元の種別で決める（2026-11-23、item 181
  // subtask 1207、9回目レビュー指摘の中2の修正）：保存の成功
  // コールバックが保存を開始した時点の種別（demo/real）を渡して
  // きた場合は、その種別のキーで監視を始める
  // （completionRefreshWatchKey）。応答前に表示が切り替わって
  // いても、監視は保存元のキーのままになる。種別が渡されない
  // 呼び出し（「一覧を再取得」・再マウント時の再確認）は、
  // 従来どおり現在の画面キーを対象にする。
  const startCompletionRefreshWatch = useCallback(
    (itemId: number, saveOriginKind?: "demo" | "real") => {
      handleCompletionRowLock(itemId, "refresh-start");
      const startKey = completionRefreshWatchKey(
        summaryQueryKeyRef.current,
        saveOriginKind,
      );
      completionRefreshWatchRef.current = {
        ...completionRefreshWatchRef.current,
        [itemId]: beginCompletionRefreshWatch(startKey),
      };
      // 二重起動防止は対象キーの id で管理する（軽微3）。同じ
      // キーの準備が既に走っていれば、その準備の完了時にこの
      // 監視もまとめて ready 化されるため、ここでは開始しない。
      const startKeyId = hashKey(startKey);
      if (completionRefreshPreparingKeyIdsRef.current.has(startKeyId)) {
        return;
      }
      completionRefreshPreparingKeyIdsRef.current.add(startKeyId);
      void (async () => {
        let keyId = startKeyId;
        try {
          for (;;) {
            // 準備の対象は、キー id が keyId の準備中の監視。
            const pending = Object.values(
              completionRefreshWatchRef.current,
            ).find((w) => !w.ready && hashKey(w.queryKey) === keyId);
            if (pending == null) return;
            const key = pending.queryKey;
            const prevUpdatedAt = await beginCompletionRefresh(
              queryClient,
              key,
            );
            // 準備完了時点の取得連番を境界として取る（2026-11-23、
            // item 181 subtask 1201、8回目レビュー指摘（中）の
            // 修正）。この時点までに始まった取得（準備開始前に
            // 始まっていたもの・準備自身の invalidate で始まった
            // もの・準備中に割り込んだもの）の成否では、監視は
            // 終わらない。境界は準備の完了と同時に取るため、
            // 準備のやり直しは要らない。
            const fetchSeqBoundary = summaryFetchCounter.fetchCount(key);
            // このキーの準備中の監視をまとめて ready 化する。
            let completedAny = false;
            const watches = completionRefreshWatchRef.current;
            const nextWatches: Record<number, CompletionRefreshWatch> = {
              ...watches,
            };
            for (const [idStr, w] of Object.entries(watches)) {
              if (w.ready) continue;
              if (!summaryQueryKeysEqual(w.queryKey, key)) continue;
              nextWatches[Number(idStr)] = {
                ...w,
                ready: true,
                prevUpdatedAt,
                minSettleFetchSeq: fetchSeqBoundary,
              };
              completedAny = true;
            }
            if (!completedAny) {
              // 準備の間に全ての監視が別のキーへ付け替えられた
              // 等。残っている準備中の監視のキーでやり直す。
              // そのキーの準備が既に走っていれば合流して終える。
              const next = Object.values(
                completionRefreshWatchRef.current,
              ).find((w) => !w.ready);
              if (next == null) return;
              const nextKeyId = hashKey(next.queryKey);
              if (
                completionRefreshPreparingKeyIdsRef.current.has(nextKeyId)
              ) {
                return;
              }
              completionRefreshPreparingKeyIdsRef.current.delete(keyId);
              completionRefreshPreparingKeyIdsRef.current.add(nextKeyId);
              keyId = nextKeyId;
              continue;
            }
            completionRefreshWatchRef.current = nextWatches;
            // 完了したキーは先に記録から外す（settle の下流で
            // 新しい start が呼ばれても、終わった準備に合流して
            // しまわないように）。
            completionRefreshPreparingKeyIdsRef.current.delete(keyId);
            // 境界が確定したので、解除判定に使える再取得を処理
            // 自身が明示的に開始する（2026-11-23、item 181
            // subtask 1207、9回目レビュー指摘の中1の修正。
            // startCompletionRefreshSettleFetch を参照）。この
            // 取得は境界より後に始まるため、その成否で監視が
            // 完結する。準備の完了ごとに1回だけ開始する（判定
            // の側からは開始しないため、繰り返しにはならない）。
            void completionRefreshSettleFetchStarter.start(key, {
              minSettleFetchSeq: fetchSeqBoundary,
              queryFn: summaryQueryFnForKey(key),
            });
            settleCompletionRefreshWatch();
            return;
          }
        } finally {
          completionRefreshPreparingKeyIdsRef.current.delete(keyId);
        }
      })();
    },
    [
      queryClient,
      handleCompletionRowLock,
      settleCompletionRefreshWatch,
      summaryFetchCounter,
      completionRefreshSettleFetchStarter,
      summaryQueryFnForKey,
    ],
  );

  const handleCompletionRefresh = useCallback(
    (itemId: number, saveOriginKind?: "demo" | "real") => {
      startCompletionRefreshWatch(itemId, saveOriginKind);
    },
    [startCompletionRefreshWatch],
  );

  // クエリキャッシュの購読：待機中の監視があれば、現在のキーの状態で
  // 判定する。購読は outcome が決まった時点で監視を外す（行の
  // アンマウントでは外さない）。
  useEffect(() => {
    const unsubscribe = queryClient.getQueryCache().subscribe(() => {
      settleCompletionRefreshWatch();
    });
    return unsubscribe;
  }, [queryClient, settleCompletionRefreshWatch]);

  // 待機中にサマリのクエリキーが変わったら（報告タブを離れて既読化
  // する等）、監視を新しいキーへ付け替える。付け替えは
  // reportSeenMs（数値の要素）の位置を除く全ての要素が同じキー
  // 同士だけに限る
  // （2026-11-23、item 181 subtask 1190、再々々々々レビュー（5回目）
  // 指摘（中1件）の修正）。実データ⇔デモの切り替えでは付け替えず、
  // 監視は対象キーのまま待つ（実データの保存ロックは実データの
  // サマリ取得だけで解除する）。付け替え対象の監視は、まず準備中
  // （ready=false）として新しいキーへ付け替え、対象キーのキャンセル
  // と基準値の設定が終わるまで判定しない。付け替え先のキーでも、
  // 保存前に始まった初回取得の再利用を防ぐため、明示的なキャンセル
  // を経てから再取得する（subtask 1187 の修正と同じ。
  // beginCompletionRefresh を参照）。キャンセル待ちの間にキーが
  // また変わったら、新しいキーでやり直す。付け替えの完了時点で
  // 新キーが取得中なら、行の paused も解除する
  // （retargetCompletionRefreshWatch が "refresh-resumed" を返す。
  // subtask 1190、軽微の修正）。付け替えで境界が確定したら、
  // 開始側と同じく解除判定に使える再取得を処理自身が明示的に
  // 開始し、その成否で監視を完結させる（2026-11-23、item 181
  // subtask 1207、9回目レビュー指摘の中1の修正）。
  useEffect(() => {
    const watches = completionRefreshWatchRef.current;
    const ids = Object.keys(watches).map(Number);
    if (ids.length === 0) return;
    const key = summaryQueryKey;
    const targets: number[] = [];
    for (const id of ids) {
      const w = watches[id];
      if (w == null) continue;
      if (summaryQueryKeysEqual(w.queryKey, key)) continue;
      if (!isRetargetableSummaryKey(w.queryKey, key)) continue;
      targets.push(id);
      completionRefreshWatchRef.current = {
        ...completionRefreshWatchRef.current,
        [id]: { ...w, queryKey: key, ready: false },
      };
    }
    if (targets.length === 0) return;
    void (async () => {
      let currentKey: typeof summaryQueryKey = key;
      for (;;) {
        const prevUpdatedAt = await beginCompletionRefresh(
          queryClient,
          currentKey,
        );
        // 付け替えの準備でも、開始側と同じく準備完了時点の取得
        // 連番を境界として取る（2026-11-23、item 181 subtask
        // 1201、8回目レビュー指摘（中）の修正）。境界以前に
        // 始まった取得（準備開始前に始まっていたもの・準備自身
        // の invalidate で始まったもの・準備中に割り込んだもの）
        // の成否では、監視は終わらない。境界は準備の完了と
        // 同時に取るため、準備のやり直しは要らない。
        const fetchSeqBoundary = summaryFetchCounter.fetchCount(currentKey);
        // 準備が終わったら、画面のキーが先へ進んでいても、対象が
        // currentKey の監視はここで付け替えを完了させる
        // （retargetCompletionRefreshWatch が ready=true の監視
        // を返す）。以前は画面のキーが currentKey と一致する時
        // だけ完了させていたため、準備の間にキーが付け替え
        // できないキー（実データ⇔デモ等）へ変わると、完了させ
        // ないまま抜けて監視が ready=false のまま残り続けた
        // （2026-11-23、item 181 subtask 1193、再々々々々々
        // レビュー（6回目）指摘の中の修正）。
        const state = queryClient.getQueryState(currentKey);
        let retargetCompletedAny = false;
        for (const id of targets) {
          const w = completionRefreshWatchRef.current[id];
          if (w == null) continue;
          // 対象キーでの準備（beginCompletionRefresh）が終わって
          // いるか（subtask 1198、7回目レビュー指摘（軽微1）の
          // 命名：isReadyForCurrentCompletionRefreshWatch）。
          // 終わっている監視は付け替え側では触らない。
          const isReadyForCurrentCompletionRefreshWatch = w.ready;
          if (isReadyForCurrentCompletionRefreshWatch) continue;
          if (!summaryQueryKeysEqual(w.queryKey, currentKey)) continue;
          const result = retargetCompletionRefreshWatch({
            queryKey: currentKey,
            newKeyDataUpdatedAt: prevUpdatedAt,
            newKeyFetchSeqBoundary: fetchSeqBoundary,
            newKeyFetchStatus: state?.fetchStatus ?? "idle",
            wasPausedNotified: w.pausedNotified,
          });
          completionRefreshWatchRef.current = {
            ...completionRefreshWatchRef.current,
            [id]: result.watch,
          };
          retargetCompletedAny = true;
          if (result.lockEvent != null) {
            handleCompletionRowLock(id, result.lockEvent);
          }
        }
        settleCompletionRefreshWatch();
        // 付け替えで境界が確定した監視がある場合は、開始側と
        // 同じく、解除判定に使える再取得を処理自身が明示的に
        // 開始する（2026-11-23、item 181 subtask 1207、9回目
        // レビュー指摘の中1の修正）。この取得は境界より後に
        // 始まるため、その成否で付け替え後の監視が完結する。
        // 付け替えの完了ごとに1回だけ開始する。
        if (retargetCompletedAny) {
          void completionRefreshSettleFetchStarter.start(currentKey, {
            minSettleFetchSeq: fetchSeqBoundary,
            queryFn: summaryQueryFnForKey(currentKey),
          });
        }
        if (summaryQueryKeyRef.current === currentKey) return;
        // キーがまた変わった。まだ準備中の監視があれば、新しい
        // キーへ付け替え直してからやり直す。付け替えできない
        // キーへの変化（実データ⇔デモ等）なら、その監視は対象
        // キーのまま待つため、ここでは触らない（上の完了処理で
        // ready は立っている）。
        const nextKey = summaryQueryKeyRef.current;
        let moved = false;
        for (const id of targets) {
          const w = completionRefreshWatchRef.current[id];
          if (w == null || w.ready) continue;
          if (summaryQueryKeysEqual(w.queryKey, nextKey)) {
            moved = true;
            continue;
          }
          if (!isRetargetableSummaryKey(w.queryKey, nextKey)) continue;
          completionRefreshWatchRef.current = {
            ...completionRefreshWatchRef.current,
            [id]: { ...w, queryKey: nextKey, ready: false },
          };
          moved = true;
        }
        if (!moved) return;
        currentKey = nextKey;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summaryQueryKey, summaryFetchCounter]);

  // 旧版検知（タイムアウト対策第2弾、2026-11-19、Codex先生の追加
  // 相談の処方）：5秒ポーリングの listSummary 応答に含まれる
  // client_build_id を、起動時に保持した自前の CLIENT_BUILD_ID と
  // 比べる。差を検知したら画面上部にバナーを出す。再読み込みは
  // 自動では行わず、本人のボタン操作で行う（入力中のコメントを
  // 守るため）。一度表示したバナーは、同じ差のままでは消さない
  // （検知はラッチする）。デモ表示中はポーリングが止まっている
  // ため、この検知は通常モードでのみ働く。
  const [staleBuild, setStaleBuild] = useState(false);
  const serverBuildId = itemsQuery.data?.client_build_id;
  useEffect(() => {
    if (demoMode) return;
    if (serverBuildId && serverBuildId !== CLIENT_BUILD_ID) {
      setStaleBuild(true);
    }
  }, [serverBuildId, demoMode]);

  // 全サブタスク詳細（listItems）は、必要とするタブ（予定）を
  // 開いたときにだけ取得する。開いている間は5秒ごとに再取得してほぼ
  // 即時に自動反映する。検証タブはサマリ（全サブタスク同梱）から集計
  // できるため、ここでは取得しない（タブを開いてから listItems の
  // 到着を待つ「読み込み中…」が長かったという本人の指摘を受けて
  // 2026-11-17 に変更）。
  const needsFull = tab === "予定";
  const fullQuery = useQuery({
    queryKey: ["items", "full", demoMode ? "demo" : "real"],
    queryFn: () =>
      demoMode
        ? buildDemoFull(new Date())
        : withActionTimeout(api.listItems({}), READ_ACTION_TIMEOUT_MS),
    enabled: needsFull,
    refetchInterval: needsFull && !demoMode ? 5_000 : false,
    // サマリと同じく、フォーカスを失っても間隔どおり再取得する
    // （subtask 643）。
    refetchIntervalInBackground: needsFull && !demoMode,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const refetchSummary = itemsQuery.refetch;
  const refetchFull = fullQuery.refetch;
  useEffect(() => {
    if (demoMode) return;
    let timer: number | undefined;
    const refresh = () => {
      if (timer !== undefined) return;
      // visibilitychange / focus / pageshow / online can arrive together.
      timer = window.setTimeout(() => {
        timer = undefined;
        if (navigator.onLine === false) return;
        void refetchSummary({ cancelRefetch: false });
        if (needsFull) void refetchFull({ cancelRefetch: false });
      }, 100);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [demoMode, needsFull, refetchSummary, refetchFull]);

  const fullItems = useMemo(
    () => fullQuery.data?.items ?? [],
    [fullQuery.data],
  );

  const items = useMemo(() => itemsQuery.data?.items ?? [], [itemsQuery.data]);

  /* -- キュー操作の楽観的反映と直列化（2026-11-22、item 195） --
     待避・追加・外すの処理中状態・楽観的パッチ・mutation は App 側
     に置く（NowNext はタブ切り替えで再マウントされるため、ここに置
     くとタブ往復で直列化が解除される。再レビュー中2）。queryClient
     は上の完了確認の監視の節で宣言済みのものを使う。 */
  const queueItemsRef = useRef(items);
  queueItemsRef.current = items;
  /* -- キュー操作の楽観的反映（2026-11-22） --
     待避の切り替えとキューの出し入れ（追加／外す）は、サーバーの
     応答と全体の再取得を待たずに、操作した行へ即時に反映する。
     再取得（listSummary）は全サブタスク同梱で重く、応答＋再取得の
     二往復が「反映が遅い」体感の主因だった。overlay は操作単位
     （op）でパッチを持ち、保存の確定（成功・失敗とも再取得が
     終わった時点）でその op の分だけ外す。正は再取得後の実
     データで、overlay はその間の見た目だけを担う。 */
  const [queueOverlay, setQueueOverlay] = useState<
    ReadonlyMap<
      number,
      { rank?: number | null; queue_excluded?: boolean; op: number }
    >
  >(new Map());
  const overlayOpRef = useRef(0);
  const patchQueueOverlay = useCallback(
    (
      patches: ReadonlyMap<
        number,
        { rank?: number | null; queue_excluded?: boolean }
      >,
    ) => {
      const op = ++overlayOpRef.current;
      setQueueOverlay((cur) => {
        const next = new Map(cur);
        for (const [id, patch] of patches) next.set(id, { ...patch, op });
        return next;
      });
      return op;
    },
    [],
  );
  const clearQueueOverlayOp = useCallback((op: number) => {
    if (op <= 0) return;
    setQueueOverlay((cur) => {
      let changed = false;
      const next = new Map(cur);
      for (const [id, entry] of next) {
        if (entry.op === op) {
          next.delete(id);
          changed = true;
        }
      }
      return changed ? next : cur;
    });
  }, []);
  const nowNextItems = useMemo(() => {
    if (queueOverlay.size === 0) return items;
    return items.map((i) => {
      const o = queueOverlay.get(i.id);
      if (!o) return i;
      return {
        ...i,
        ...(o.rank !== undefined ? { rank: o.rank } : {}),
        ...(o.queue_excluded !== undefined
          ? { queue_excluded: o.queue_excluded }
          : {}),
      };
    });
  }, [items, queueOverlay]);

  // 待避・追加・外すの直列化（2026-11-22、item 195 の Codex レビュー
  // 中）：この3操作は共通の処理中状態で1件ずつ実行する。処理中状態
  // と楽観的パッチは App 側に置く：NowNext は「いま」タブを離れると
  // 再マウントされるため、ここに置くとタブ往復で直列化が解除され、
  // 通信中や再取得中に戻った新しい NowNext が操作可能な状態で始ま
  // ってしまった（2026-11-22、item 195 再レビュー中2）。App はタブ
  // 切り替えでもマウントされたままなので、処理中フラグ・パッチ・
  // mutation がタブ往復をまたいで維持される。楽観的反映
  // で逆操作（追加→外す等）がすぐ押せると、リクエストの到着順に
  // よっては最後に押した操作が保存されず、案件IDごとに1件しか持て
  // ない楽観的パッチも、別案件の外す際の詰め直しが同じ行の待避
  // パッチを上書きできた。先の操作の再取得（invalidateQueries）が
  // 済むまで次の操作は受け付けない（押した操作自体の即時表示は
  // 従来どおり楽観的反映で行う）。
  const queueOpsBusyRef = useRef(false);
  const [queueOpsBusy, setQueueOpsBusy] = useState(false);
  const releaseQueueOp = useCallback(() => {
    queueOpsBusyRef.current = false;
    setQueueOpsBusy(false);
  }, []);

  // 手動の待避／解除（item 178 ステップ4）：順位は書き換えず、
  // 待避の明示状態だけを切り替える。操作した行は楽観的に即時
  // 反映し、確定は再取得で行う（楽観的反映の項を参照）。
  const queueExcluded = useMutation({
    mutationFn: (args: { id: number; excluded: boolean }) =>
      api.setQueueExcluded(args),
    onMutate: (args) => {
      const op = patchQueueOverlay(
        new Map([[args.id, { queue_excluded: args.excluded }]]),
      );
      return { op };
    },
    onSuccess: async (_data, _args, context) => {
      await queryClient.invalidateQueries({ queryKey: ["items"] });
      if (context) clearQueueOverlayOp(context.op);
      releaseQueueOp();
    },
    onError: async (_e, _args, context) => {
      await queryClient.invalidateQueries({ queryKey: ["items"] });
      if (context) clearQueueOverlayOp(context.op);
      releaseQueueOp();
    },
  });
  const queueExcludedMutateRef = useRef(queueExcluded.mutate);
  queueExcludedMutateRef.current = queueExcluded.mutate;
  const toggleQueueExcluded = useCallback((id: number, excluded: boolean) => {
    if (queueOpsBusyRef.current) return;
    queueOpsBusyRef.current = true;
    setQueueOpsBusy(true);
    queueExcludedMutateRef.current({ id, excluded });
  }, []);

  // キューの手動の出し入れ（2026-11-22、両方向）：その他の案件を
  // 末尾へ追加する／キューの案件をその他の案件側へ戻す。失敗理由
  // （固定中・作業中・待避中など）はサーバーの文面をそのまま
  // キュー欄とその他の案件欄の両方に出す（押した場所の近くで
  // 理由が読めるように）。
  const [membershipError, setMembershipError] = useState<string | null>(null);
  const queueMembership = useMutation({
    mutationFn: (args: { id: number; queued: boolean }) =>
      api.setQueueMembership(args),
    onMutate: (args) => {
      // 楽観的反映：追加は末尾の順位を付け、外すは順位を落として
      // 残りをサーバーの詰め直し（saveRankOrder）と同じ規則で
      // 詰める（固定行は番号を保持し、その直後から詰め直す）。
      const rows = queueItemsRef.current;
      const patches = new Map<number, { rank?: number | null }>();
      if (args.queued) {
        const tail =
          rows.reduce((max, i) => Math.max(max, i.rank ?? 0), 0) + 1;
        patches.set(args.id, { rank: tail });
      } else {
        const target = rows.find((i) => i.id === args.id);
        if (target && target.rank != null) {
          patches.set(args.id, { rank: null });
          const rest = rows
            .filter((i) => i.rank != null && i.id !== args.id)
            .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
          let cursor = 1;
          for (const row of rest) {
            if (row.rank_locked && row.rank != null) {
              cursor = row.rank + 1;
            } else {
              if (row.rank !== cursor) {
                patches.set(row.id, { rank: cursor });
              }
              cursor += 1;
            }
          }
        }
      }
      return { op: patches.size > 0 ? patchQueueOverlay(patches) : 0 };
    },
    onSuccess: async (_data, _args, context) => {
      setMembershipError(null);
      await queryClient.invalidateQueries({ queryKey: ["items"] });
      if (context) clearQueueOverlayOp(context.op);
      releaseQueueOp();
    },
    onError: async (e, _args, context) => {
      setMembershipError(
        (e instanceof Error ? e.message : String(e)).replace(
          /^setQueueMembership: /,
          "",
        ),
      );
      await queryClient.invalidateQueries({ queryKey: ["items"] });
      if (context) clearQueueOverlayOp(context.op);
      releaseQueueOp();
    },
  });
  const queueMembershipMutateRef = useRef(queueMembership.mutate);
  queueMembershipMutateRef.current = queueMembership.mutate;
  const setQueueMembership = useCallback((id: number, queued: boolean) => {
    if (queueOpsBusyRef.current) return;
    queueOpsBusyRef.current = true;
    setQueueOpsBusy(true);
    queueMembershipMutateRef.current({ id, queued });
  }, []);
  const membershipErrorNotice = membershipError ? (
    <p
      className="mt-1.5 text-xs font-bold"
      style={{ color: "var(--prio-high)" }}
      role="alert"
    >
      {membershipError}
    </p>
  ) : null;
  // 検証タブ用の全詳細：サマリは案件の全項目と全サブタスクを含むので、
  // 追加取得なしで Item 形に合成でき、タブを開いた瞬間に表示できる。
  const summaryFullItems = useMemo(
    () => items.map(itemFromSummary),
    [items],
  );
  const actionGroups = useMemo(
    () => itemsQuery.data?.action_groups ?? [],
    [itemsQuery.data],
  );

  // 完了＋予定なしの案件は既定では表示から外す（sIsHiddenItem）。
  // 「非表示 N件を表示」を開いたときだけ、バッジ付きで全画面に戻す。
  const hiddenItems = useMemo(
    () => items.filter((i) => sIsHiddenItem(i)),
    [items],
  );
  const hiddenIds = useMemo(
    () => new Set(hiddenItems.map((i) => i.id)),
    [hiddenItems],
  );
  const baseItems = useMemo(
    () => (showHidden ? items : items.filter((i) => !hiddenIds.has(i.id))),
    [items, hiddenIds, showHidden],
  );
  const baseIds = useMemo(
    () => new Set(baseItems.map((i) => i.id)),
    [baseItems],
  );
  // タイムライン／検証タブ用の全詳細データにも、同じ非表示ルールを
  // 適用する（非表示の切り替えはサマリ側の状態で共有）。
  const fullBaseItems = useMemo(
    () =>
      showHidden
        ? fullItems
        : fullItems.filter((i) => !hiddenIds.has(i.id)),
    [fullItems, hiddenIds, showHidden],
  );

  // (person, item) scopes stay independent in both indexes. Prefer an
  // exact canonical row to legacy spellings of the same person and scope.
  const { storedGeneric, storedByAssignment, storedNames } = useMemo(() => {
    type Entry = { activity: string; updated_at: string; exact: boolean };
    const generic = new Map<string, Entry>();
    const assignments = new Map<string, Entry>();
    const names = new Set<string>();
    for (const a of itemsQuery.data?.activities ?? []) {
      const name = storedActivityKey(a.name);
      if (!name) continue;
      names.add(name);
      const map = a.item_id == null ? generic : assignments;
      const key = a.item_id == null ? name : `${name}#${a.item_id}`;
      const previous = map.get(key);
      const exact = a.name === name;
      if (previous && (previous.exact && !exact ||
        previous.exact === exact && previous.updated_at >= a.updated_at)) {
        continue;
      }
      map.set(key, { activity: a.activity, updated_at: a.updated_at, exact });
    }
    return { storedGeneric: generic, storedByAssignment: assignments, storedNames: names };
  }, [itemsQuery.data]);

  // 「いま動いている人」の状態判定・集計の材料：開始済み・未完了の
  // サブタスクの担当割り当て（タスク×担当者）の一覧（2026-11-18に
  // 作業記録だけへ一本化、2026-11-19に集計単位を人から割り当てへ
  // 統一）。サブタスクに担当が付いていなければ親案件の主担当を
  // 担当とみなす。同じ案件で同じ担当の作業中サブタスクが複数あっ
  // ても割り当ては1件（キューの作業中タスク数と一致させるため、
  // 単位は案件×担当者）。活動文の文面・案件リンクはここでは一切
  // 見ない（活動文は表示専用）。本人（ひろむ）は名簿にも集計にも
  // 入れない（PEOPLE_STRIP_EXCLUDED）。各割り当てには作業中サブ
  // タスクの経路（route）も集めて載せる（当初は種別ラベルの判定
  // 材料だったが、subtask 2122 でラベルは役割だけに一本化し、
  // 経路は channels として別表示に使う）。
  const workingAssignments = useMemo(() => {
    const list: WorkingAssignment[] = [];
    const byKey = new Map<string, WorkingAssignment>();
    for (const item of baseItems) {
      if (item.status === "完了") continue;
      const itemParsed = parsePeople(item.people);
      for (const s of item.live_subtasks) {
        const subtaskParsed = parsePeople(s.people);
        const main = subtaskParsed.main ?? itemParsed.main;
        if (!main || main === PEOPLE_STRIP_EXCLUDED) continue;
        // 同じ案件×同じ担当の作業中サブタスクが複数あっても割り
        // 当ては1件（件数をキューの作業中タスク数と一致させる）。
        // 2件目以降は件数に数えず、経路だけを種別ラベルの判定
        // 材料として既存の割り当てに集める（2026-11-20、
        // subtask 670）。
        const key = `${main}#${item.id}`;
        const secondaryNames = [
          ...subtaskParsed.subs,
          ...(main === itemParsed.main ? itemParsed.subs : []),
        ].filter((name) => name !== main && name !== PEOPLE_STRIP_EXCLUDED);
        const existing = byKey.get(key);
        if (existing) {
          existing.routes.push(s.route);
          const ch = channelFromRoute(s.route);
          if (ch != null && !existing.channels.includes(ch))
            existing.channels.push(ch);
          existing.liveSubs.push(s);
          for (const name of secondaryNames) existing.secondaryNames.add(name);
          continue;
        }
        // 活動文は割り当てごとに用意する：この割り当て自身の保存分
        // （storedByAssignment）がある場合だけその文面を使い、それ
        // 以外は案件名で示す。汎用行や他案件の保存分は、どのカード
        // にも配らない（2026-11-19、レビュー指摘2）。
        const storedEntry = storedByAssignment.get(key);
        const firstChannel = channelFromRoute(s.route);
        const assignment: WorkingAssignment = {
          name: main,
          itemId: item.id,
          title: item.title,
          activity:
            storedEntry != null
              ? storedEntry.activity
              : `「${item.title}」作業中`,
          routes: [s.route],
          channels: firstChannel != null ? [firstChannel] : [],
          secondaryNames: new Set(secondaryNames),
          liveSubs: [s],
          // プレゼンスの裏付けは mergeAutoWorkingAssignments が
          // 取り込む。所在確認中も同関数が立てる。
          presenceStale: false,
          presenceHeartbeatAt: null,
          locating: false,
          // タイル文は useMemo の末尾で組み立て直す（subtask 2114）。
          // ここでは仮置きの false。
          activityStale: false,
        };
        byKey.set(key, assignment);
        list.push(assignment);
      }
    }
    // 自動作業中プレゼンス（subtask 2056）：開始記録が無い実働
    // （ブラウザ経由の外部AI・みゅーちゃんの直接作業など）を、
    // 重ならない範囲で割り当てへ足す。開始記録側が常に正で、
    // プレゼンスは表示の補助に留まる。
    const merged = mergeAutoWorkingAssignments(
      list,
      itemsQuery.data?.auto_working ?? [],
      baseItems,
      storedByAssignment,
    );
    // （subtask 2114、第2ゲーム最終仕様の項目5）プレゼンス行の吸収
    // が終わった後で、タイル文を live から組み立て直す。組み立て時
    // に解決することで、1件目 subtask_id: null → 2件目ありの順で
    // も live のサブタスク名が出る。古い活動文は使わず、更新漏れは
    // activityStale として残す。
    return resolveWorkingAssignmentActivities(merged, storedByAssignment);
  }, [baseItems, storedByAssignment, itemsQuery.data?.auto_working]);

  // 「いま動いている人」に人物として並ぶのは主担当だけ（2026-11-18）。
  // 副担当は独立した人物に数えないので、結合名の謎の人物も出ない。
  // 本人（ひろむ）は待機中にも作業中にも並べない（2026-11-19）。
  // 通常メンバーの固定名簿（REGULAR_ROSTER）は、担当・活動文の
  // 有無によらず常時合算する（2026-11-20、subtask 731）。これが
  // 無いと、動的収集だけが根拠になり担当ゼロの常連が待機中から
  // 消えてしまう。並び順は末尾の PEOPLE_SUGGESTIONS 順のソートが
  // 決める（従来の動的収集分と同じ規則）。
  const peopleList = useMemo(() => {
    const names: string[] = [...REGULAR_ROSTER];
    const push = (raw: string | null) => {
      const { main } = parsePeople(raw);
      if (main && main !== PEOPLE_STRIP_EXCLUDED && !names.includes(main))
        names.push(main);
    };
    for (const item of baseItems) {
      push(item.people);
      for (const raw of item.subtask_people) push(raw);
    }
    for (const name of [...storedNames, ...workingAssignments.map((entry) => entry.name)]) {
      if (name !== PEOPLE_STRIP_EXCLUDED && !names.includes(name))
        names.push(name);
    }
    const rank = (n: string) => {
      const i = PEOPLE_SUGGESTIONS.indexOf(n);
      return i === -1 ? 999 : i;
    };
    return names.sort((a, b) => rank(a) - rank(b));
  }, [baseItems, storedNames, workingAssignments]);

  // 表示用の活動マップ：保存済みの活動が最優先。無い人は、実際に
  // 開始済みで未完了の案件（作業中）→今日のサブタスク→今日の予定の
  // 案件→待機中 の順で案件から自動で組み立てる。未来・過去のサブ
  // タスクや、期間中というだけの案件では「取り組み中」にしない。
  // 「作業中」「取り組み中」は、その人自身の開始済み・未完了サブ
  // タスクからだけ生成する（2026-11-18）：同僚が着手した案件の
  // 主担当全員に配ることはしない。
  // 状態の判定は主担当基準（2026-11-18）：その人が主担当になって
  // いる案件・サブタスクの状況だけで決め、副担当として名前が挙がっ
  // ているだけでは状態に影響させない。副担当がいる案件・サブタスク
  // の活動文には「（副：…）」を添えて、主担当のカード内で分かる
  // ようにする。
  const activityMap = useMemo(() => {
    const rank = new Map<string, number>();
    const map = new Map<string, string>();
    const offer = (name: string, text: string, r: number) => {
      if ((rank.get(name) ?? -1) < r) {
        rank.set(name, r);
        map.set(name, text);
      }
    };
    for (const name of peopleList) offer(name, "待機中", 0);
    for (const item of baseItems) {
      if (effectiveStatus(item, now) === "完了") continue;
      const itemParsed = parsePeople(item.people);
      // 案件レベルの状態を受け取るのは、案件の主担当と、各サブ
      // タスクの主担当だけ。
      const mains = new Set<string>();
      if (itemParsed.main) mains.add(itemParsed.main);
      for (const raw of item.subtask_people) {
        const m = parsePeople(raw).main;
        if (m) mains.add(m);
      }
      const liveIds = new Set(item.live_subtasks.map((s) => s.id));
      const liveItem = sIsWorkingNow(item);
      if (liveItem) {
        // 「作業中」は、その人自身が開始済み・未完了のサブタスクを
        // この案件に持っている人だけに配る（2026-11-18、Codex先生
        // の実装レビュー対応）。案件が動いているという理由だけで、
        // まだ着手していない主担当にまで配ると、待機中の人に
        // 「作業中」と出てしまう。担当の付いていない作業中サブ
        // タスクは案件の主担当の作業とみなす（workingAssignments と
        // 同じ帰属規則）。
        const workingMains = new Set<string>();
        for (const s of item.subtasks) {
          if (!liveIds.has(s.id)) continue;
          const m = parsePeople(s.people).main ?? itemParsed.main;
          if (m) workingMains.add(m);
        }
        for (const p of workingMains)
          offer(
            p,
            `「${item.title}」作業中${p === itemParsed.main ? subPeopleNote(itemParsed.subs) : ""}`,
            3,
          );
      } else if (item.has_work_today) {
        for (const p of mains)
          offer(
            p,
            `「${item.title}」今日の予定${p === itemParsed.main ? subPeopleNote(itemParsed.subs) : ""}`,
            1,
          );
      }
      // 「取り組み中」も、その人自身のサブタスクが開始済み・未完了
      // のときだけ（案件全体が動いているかでは判定しない）。
      for (const s of item.subtasks) {
        if (!liveIds.has(s.id)) continue;
        const sp = parsePeople(s.people);
        const main = sp.main ?? itemParsed.main;
        if (!main) continue;
        offer(main, `「${s.title}」に取り組み中${subPeopleNote(sp.subs)}`, 2);
      }
      // 今日の未完了サブタスクはサーバーが today_open_subtasks に
      // 絞り込み済み（実効期間が今日にかかるものだけ）。着手して
      // いないものは「今日の予定」とだけ言う。
      for (const s of item.today_open_subtasks) {
        const sp = parsePeople(s.people);
        if (!sp.main) continue;
        offer(sp.main, `「${s.title}」今日の予定${subPeopleNote(sp.subs)}`, 2);
      }
    }
    // 人単位の表示（ロスター・待機中行など）に効くのは汎用行だけ。
    // 割り当て行の文面は作業中カード専用で、ここには混ぜない
    // （2026-11-19、レビュー指摘2）。
    for (const [name, entry] of storedGeneric)
      map.set(name, entry.activity);
    return map;
  }, [baseItems, peopleList, storedGeneric, now]);

  const counts = useMemo(() => {
    const c: Record<Status | "なし" | "止まってる", number> = {
      対応待ち: 0,
      結果待ち: 0,
      完了: 0,
      なし: 0,
      止まってる: 0,
    };
    for (const item of baseItems) {
      const s = effectiveStatus(item, now);
      if (s === null) c["なし"] += 1;
      else c[s] += 1;
      if (sIsStaleWorking(item, now)) c["止まってる"] += 1;
    }
    return c;
  }, [baseItems, now]);

  // 対応待ちタブの表示対象は、本人への依頼（waiting_requests の
  // open レコード）単位で決める（対応待ち判定リファイン実装1、
  // subtask 974、2026-11-22）。サーバー側の waiting_listed
  // （未解決かつ掲載済み＝納品され本人が今すぐ実行できる依頼が
  // ある）が立つ案件だけを出す。案件のステータスは見ないため、
  // 元案件にエージェント側の作業が残っていても実行可能な依頼は
  // 出るし、未納品の依頼は open でも出ない。
  // 並び順は INBOX ステージ3（2026-11-27、本人決定A）で新しい順に
  // した（waitingNewestFirst：inbox/WaitingCard.tsx）。ホームの
  // 先頭3件もこの順で決まる（タブ集約T1・subtask 1975）。
  // 出るし、未納品の依頼は open でも出ない。
  const waitingItems = useMemo(
    () => waitingNewestFirst(baseItems.filter((i) => i.waiting_listed)),
    [baseItems],
  );

  // 要約帯の脇の「結果待ち ◯件」チップは 2026-11-29 本人決定
  // （subtask 1840）で表示ごと削除したため、件数の集計も外した。
  // 一覧側の「結果待ち」フィルタとステータス自体は残る。

  // 要約帯の「作業中 ◯件」（見た目ラウンド第2段・段3、仕様 §6.1／
  // R3-3）：案件数で数える（担当×サブタスクの割り当て数ではない。
  // 割り当て単位の数はライブ欄の PeopleStrip 側で使う）。
  const workingItemCount = useMemo(
    () => baseItems.filter(sIsWorkingNow).length,
    [baseItems],
  );

  // 確認依頼の最長待ち（仕様 §6.1。表示先は段7-A-5・§10.8で
  // 確認依頼セクションの見出しへ移設）：受付時刻
  // （waiting_request.created_at）が最も古い依頼の案件名と経過分。
  // 【段3fix1、低10】選出は受付時刻そのもので比較し、分への丸めは
  // 表示値を作るときだけにする（分へ切り捨ててから比べると、同分
  // 内の前後が入れ替わり得る）。
  const longestWaiting = useMemo(() => {
    let best: { title: string; createdMs: number } | null = null;
    for (const i of waitingItems) {
      const r = i.waiting_request;
      if (!r) continue;
      const t = Date.parse(r.created_at);
      if (Number.isNaN(t)) continue;
      if (!best || t < best.createdMs) {
        best = { title: i.title, createdMs: t };
      }
    }
    return best
      ? {
          title: best.title,
          minutes: Math.max(
            0,
            Math.floor((now.getTime() - best.createdMs) / 60000),
          ),
        }
      : null;
  }, [waitingItems, now]);

  // 報告タブ用：結果報告が入っている案件だけを、報告を書いた日時
  // （report_updated_at）の新しい順に。
  // 完了案件は既定で非表示（baseItems から外れる）だが、報告は
  // 読むためのものなので非表示フィルタは適用しない。
  const reportItems = useMemo(
    () =>
      items
        .filter((i) => i.has_report)
        .sort((a, b) => reportSortMs(b) - reportSortMs(a)),
    [items],
  );

  // 報告タブの未読判定：最後に報告タブを見た時刻より新しい
  // report_updated_at の報告が1件以上あるかどうか。
  const unreadReportCount = useMemo(
    () => reportItems.filter((i) => reportIsUnread(i, reportLastSeenMs)).length,
    [reportItems, reportLastSeenMs],
  );

  // 要約帯の数字タップ／第4章「全文一覧」から報告シートを開く
  // とき（subtask 2246、item 293 のやり直し）：未読の報告すべてを
  // 初期展開の対象（initialExpandedIds）として渡す。subtask 2223
  // では最新の未読1件だけだったが、本人が実機で「１件目しか展開
  // されてない」とやり直しを出したため全未読へ広げた。未読が無け
  // れば null（何も展開しない従来どおり）。閉じるときの既読化は
  // 現行ルール（本文を開いた報告とそれ以前が既読）のまま変えない。
  // 初期展開の未読はすべて「開いた」扱いで既読化候補に入る。
  const openReportsSheet = useCallback(() => {
    const ids = unreadReportIds(reportItems, reportLastSeenMs);
    setReportSheetFocusId(null);
    setReportSheetInitialExpandedIds(ids.length > 0 ? ids : null);
    setReportSheetOpen(true);
  }, [reportItems, reportLastSeenMs]);

  // タブ集約T1（subtask 1975）の第1章「いま」・第3章「今日」・
  // 第4章「報告」の材料。本日の報告は report_updated_at が
  // 今日のものだけ、今日の予定は記録済み日付だけから抽出する
  // （collectTodayPlans）。第1章の未読報告タイトル一覧は
  // subtask 2039 で撤去したため、未読先頭3件の抽出は不要。
  const todayReportItems = useMemo(
    () => reportItems.filter((i) => isReportToday(i, now)),
    [reportItems, now],
  );
  const todayPlans = useMemo(
    () => collectTodayPlans(baseItems, now),
    [baseItems, now],
  );
  // 第2章「進行中」のプール先頭の出し分け用：NowNext のキュー
  // （rankedAll）と同じ条件で数える。rank 付きで、完了でないか
  // 順位ロック付きの案件が1件でもあればキューは空ではない。
  const queueItemCount = useMemo(
    () =>
      nowNextItems.filter(
        (i) =>
          i.rank != null &&
          (effectiveStatus(i, now) !== "完了" || i.rank_locked),
      ).length,
    [nowNextItems, now],
  );

  // 予定タブの「その他の予定」：順位なし・ステータスなしで締切か
  // 開始予定日が入っているキュー外案件（otherPlans.ts の規則）。
  // ホームのキュー下にある「その他の案件」欄と同じ顔ぶれ。
  const otherPlans = useMemo(
    () => collectOtherPlans(fullBaseItems),
    [fullBaseItems],
  );

  const upcoming = useMemo(
    () =>
      baseItems
        .filter((i) => i.deadline != null && effectiveStatus(i, now) !== "完了")
        .sort((a, b) =>
          (a.deadline ?? "").localeCompare(b.deadline ?? ""),
        ),
    [baseItems, now],
  );

  // 一覧の表示対象：状態フィルタと検索（案件名・カテゴリへの
  // 部分一致）で絞る（段6-5・§10.10、subtask 1801）。カテゴリ
  // 絞り込みのチップ群は廃止し、カテゴリは検索の対象に含める
  // ことで到達手段を残した。
  const visibleItems = useMemo(() => {
    const q = listQuery.trim();
    return baseItems.filter(
      (i) =>
        matchesFilter(i, filter, now) &&
        (q === "" || i.title.includes(q) || i.category.includes(q)),
    );
  }, [baseItems, filter, listQuery, now]);

  // 一覧（内部ビュー）の単一リストの並び（段6-5・§10.10、
  // subtask 1801）：ステータス順（ステータスなし→対応待ち→
  // 結果待ち→完了）を最優先にし、同じステータス同士は順位順
  // にする。3表示モードの廃止に伴い、これが一覧の唯一の並び。
  const prioritySorted = useMemo(
    () =>
      [...visibleItems].sort(
        (a, b) =>
          statusPriority(effectiveStatus(a, now)) -
            statusPriority(effectiveStatus(b, now)) || compareByRank(a, b),
      ),
    [visibleItems, now],
  );

  // QueueRow の memo（第3段階）を効かせるため、編集コールバックは
  // useCallback で安定させる（中身は従来どおり）。
  const openEdit = useCallback((item: ItemScalars) => {
    // ダミー表示中は編集を開かない（ダミーの id は実在しないため、
    // 開いても保存先が無い。スクショ用途は見るだけに限定する）。
    if (demoMode) return;
    setForm({
      id: item.id,
      category: item.category,
      title: item.title,
      status: item.status ?? "",
      waiting_request_id: item.waiting_request_id,
      priority: item.priority ?? "",
      rank: item.rank != null ? String(item.rank) : "",
      status_note: item.status_note ?? "",
      next_step: item.next_step ?? "",
      people: peopleEditText(item.people),
      deliverable_label: item.deliverable_label ?? "",
      deliverable_url: item.deliverable_url ?? "",
      deadline: item.deadline ?? "",
      start_at: item.start_at ?? "",
      end_at: item.end_at ?? "",
      est_start_at: item.est_start_at ?? "",
      est_end_at: item.est_end_at ?? "",
    });
  }, [demoMode]);

  // 予定タブの「その他の予定」の行タップで案件の詳細（編集フォーム）
  // を開く。openEdit は ItemScalars を受けるため、fullBaseItems から
  // 探した実体を渡す（見つからなければ何もしない）。
  const openPlanItem = useCallback(
    (id: number) => {
      const item = fullBaseItems.find((i) => i.id === id);
      if (item) openEdit(item);
    },
    [fullBaseItems, openEdit],
  );

  // 概要タブの行タップ用（sub 1913、レビュー指摘1）：fullBaseItems は
  // 予定タブで初めて取得する全詳細に依存するため、新規セッションで
  // 予定タブ未訪問だと空で、行タップが無反応になる。概要タブは常時
  // 取得済みの listSummary（items）から ID で引いて openEdit へ渡す
  // （SummaryItem は ItemScalars の全項目を持つ）。「手が空いたら」
  // プールの行タップはこの経路を使う。
  const openSummaryItem = useCallback(
    (id: number) => {
      const item = items.find((i) => i.id === id);
      if (item) openEdit(item);
    },
    [items, openEdit],
  );

  // レスポンシブ（第3段階＋抜本改修 stage 2、subtask 451）：ワイド骨格
  // （lg 以上でコンテンツ列を max-w-6xl まで広げる）を使うのは、いまタブ
  // に加えて対応待ち（確認）・ガント（タイムライン）・検証タブ。報告・
  // 一覧タブは stage 2 の対象外で、スマホ幅とあわせて従来の max-w-3xl
  // のまま。判定と幅クラスは wideLayoutTabs.ts に一本化する（本体と
  // 下部バーは同じ wideLayoutContainerClass を使う）。

  return (
    <PendingWaitingSyncEngine enabled={!demoMode}>
    <ActionGroupsContext.Provider value={actionGroups}>
    <DemoModeContext.Provider value={demoMode}>
    <div
      className="min-h-screen bg-[var(--bg)]"
      // 【subtask 2042】subtask 2028 で確認タブの間だけ最外枠・
      // セーフエリア・main の地を画面専用の濃色に切り替えていた
      // 色分岐は、本人の「元のオレンジでよい」で全廃し、2028
      // 以前の全タブ共通の地（--bg-grad）に戻した。
      style={{ backgroundImage: "var(--bg-grad)" }}
    >
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main
        className={`mx-auto w-full px-5 pb-20 pt-3 ${wideLayoutContainerClass(tab)}`}
      >
        {/* 旧版検知バナー（2026-11-19）：サーバーのビルドIDと自前の
            CLIENT_BUILD_ID に差を検知したら表示する。再読み込みは
            自動では行わず、本人のボタン操作で行う。ボタンの遷移は
            通常の reload ではなく、URL に _build=<サーバー側ビルドID>
            を付けて location.replace するキャッシュ回避つき遷移：
            通常の reload ではキャッシュされた古い index.html が
            再利用され、古いバンドルのまま戻ってきてバナーが消えない
            ことがある（2026-11-19 実機で確認）。文書URL自体が変わる
            ため、そのURLのHTTPキャッシュは存在せず、新しい
            index.html が必ず取得でき、新しいHTMLが指すハッシュ付き
            新バンドルへ切り替わる。デモ表示中は検知自体が働かない。 */}
        {staleBuild && !demoMode && (
          <div
            role="alert"
            className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2"
            style={{
              borderColor: "var(--accent)",
              background: "var(--surface)",
            }}
          >
            <span className="text-sm font-bold text-[var(--text)]">
              新しい版が公開されています
            </span>
            <button
              type="button"
              onClick={() => {
                const url = new URL(window.location.href);
                url.searchParams.set(
                  "_build",
                  serverBuildId ?? String(Date.now()),
                );
                window.location.replace(url.toString());
              }}
              aria-label="新しい版を開く（キャッシュを避けて新しい版へ移動する）"
              className="ml-auto rounded-full px-3 py-1.5 text-xs font-bold"
              style={{ background: "var(--accent)", color: "var(--on-accent)" }}
            >
              新しい版を開く
            </button>
          </div>
        )}
        {/* スクショ用ダミー表示のバナー（2026-11-18）：ON の間は
            実データでないことが一目で分かるバナーと「実データに
            戻る」ボタンを出す。ON にする入口は段5（2026-11-29、
            subtask 1798）で検証タブの末尾へ退避したため、ここには
            バナーだけが残る。
            【subtask 1829、2026-11-29】OFF の時に画面上部へ常時
            出していたビルド番号の表示行は、初期表示から外して
            検証タブ末尾の「撮影用」セクションへ移した（版の確認
            自体はそこで常時できる）。ダミーバナー内のビルド表記
            は、ON の間の目印としてここに残す。 */}
        {demoMode ? (
          <div
            role="status"
            className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2"
            style={{
              borderColor: "var(--prio-mid)",
              background: "var(--surface)",
            }}
          >
            <span className="text-sm font-bold text-[var(--text)]">
              ダミーデータ表示中（スクショ用）
            </span>
            <span className="text-xs text-[var(--dim)]">
              実データは表示されていません
            </span>
            <span className="text-xs text-[var(--dim)]">
              ビルド {CLIENT_BUILD_ID}
            </span>
            <button
              type="button"
              onClick={() => toggleDemoMode(false)}
              aria-label="ダミー表示をやめて実データに戻る"
              className="ml-auto rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--text)]"
            >
              実データに戻る
            </button>
          </div>
        ) : null}
        {/* 対応待ち応答の同期エンジン（INBOX ステージ4）：表示と分離
            し、アプリ全体を包む PendingWaitingSyncEngine として常駐
            する（デモ表示中は enabled=false で止まる）。表示は
            ライブ欄（InboxLiveActivity の pendingSlot）に収めた
            PendingWaitingBannerDisplay が担う。タブを切り替えても
            エンジンは止まらない。 */}
        {/* INBOXホーム（概要タブ、ステージ1＋タブ集約T1）：並びは
            要約帯 → 第1章「いま」（確認依頼・未読報告）→ 第2章
            「進行中」（動いている人・キュー）→ 第3章「今日」
            （今日の予定・手が空いたらプール）→ 第4章「報告」
            （本日の報告・全文一覧）→ 第5章「案件と検証」
            （全案件リスト・検証・記録・タイムライン・成果物ファイル）
            → その他の欄。タブは「概要」だけに集約し、予定・報告・
            確認・一覧・検証・成果物タブは第1〜第5章の入口と要約帯
            から開く内部ビューとして残す（タブ集約T1・subtask
            1975）。ライブ欄はステージ4で InboxLiveActivity へ
            統合した（稼働中の担当・ブラウザ担当・未処理バナー、
            E決定）。宿題一覧はライブ欄から第3章のプールへ移した。
            「今日の予定」は記録済みの日付だけから抽出する
            （collectTodayPlans。推定ベースの表示は 2026-11-18
            本人指示で外したまま）。
            ホームの確認依頼カードには onDisplayed を渡さない：未読の
            既読化は従来どおり全件一覧（確認ビュー）の表示で行う。 */}
        {tab === "概要" && itemsQuery.data && (
          <InboxHome
            waitingCount={waitingItems.length}
            workingCount={workingItemCount}
            unreadReportCount={unreadReportCount}
            longestWaiting={longestWaiting}
            onOpenWaiting={() => setTab("確認")}
            // 要約帯の数字タップ／第4章「全文一覧」から報告シート
            // を開く（タブ集約T2・subtask 1980）。報告タブへの切り
            // 替えではない。開くときは最新の未読1件を初期展開の
            // 対象として渡す（subtask 2223、item 293）。
            onOpenReports={openReportsSheet}
            // 第4章のもう1つの入口：報告ビュー（未読・既読の管理）。
            // 下部タブバーの廃止（重複整理 subtask 2011、E案2）で
            // タブから移設した。
            onOpenReportsTab={() => setTab("報告")}
            onOpenList={() => setTab("一覧")}
            onOpenValidation={() => setTab("検証")}
            onOpenPlans={() => setTab("予定")}
            onOpenFiles={() => setTab("成果物")}
            totalReportCount={reportItems.length}
            waitingHasDisplay={homeWaitingDisplayCount > 0}
            // タブ集約T4・subtask 1861：報告シートか案件フォームが
            // 開いている間は章レールを隠す。
            overlayOpen={reportSheetOpen || form !== null}
            waitingSlot={
              <WaitingList
                key={demoMode ? "demo" : "real"}
                items={waitingItems.slice(0, 3)}
                allItems={items}
                now={now}
                onEdit={openEdit}
                activityMap={activityMap}
                isUnread={waitingIsUnread}
                onDisplayCountChange={setHomeWaitingDisplayCount}
                suppressEmptyMessage
              />
            }
            liveSlot={
              <InboxLiveActivity
                peopleSlot={
                  <PeopleStrip
                    people={peopleList}
                    activityMap={activityMap}
                    stored={storedGeneric}
                    storedByAssignment={storedByAssignment}
                    workingAssignments={workingAssignments}
                    now={now}
                  />
                }
                pendingSlot={<PendingWaitingBannerDisplay />}
              />
            }
            queueSlot={
              <NowNext
                items={nowNextItems}
                now={now}
                onEdit={openEdit}
                workingAssignments={workingAssignments}
                setQueueMembership={setQueueMembership}
                toggleQueueExcluded={toggleQueueExcluded}
                queueOpsBusy={queueOpsBusy}
                membershipErrorNotice={membershipErrorNotice}
                expandedId={queueExpandedId}
                onExpandedIdChange={setQueueExpandedId}
              />
            }
            // 第2章：キューが空のときにだけプールの先頭（最大3行）を
            // 出す。キューがあるときは出さない（Home 側で判定）。
            poolHeadSlot={
              <ReservePoolSheet
                now={now}
                onOpenItem={openSummaryItem}
                maxRows={3}
              />
            }
            queueCount={queueItemCount}
            todayPlansSlot={
              <TodayPlanRows
                plans={todayPlans}
                onOpenItem={openSummaryItem}
                emptyText="今日の予定はありません"
              />
            }
            // 第3章：キューがあるときにだけプール（全件）を出す。
            // キューが空のときは出さない（Home 側で判定）。第2章の
            // 先頭と両方出すと ReservePoolSheet が2つ同時マウント
            // になる（AI Studioレビュー・中③、subtask 1985）。
            poolSlot={
              <ReservePoolSheet now={now} onOpenItem={openSummaryItem} />
            }
            todayReportsSlot={
              <LatestReportBlock
                items={todayReportItems}
                now={now}
                // 報告行のタップは報告シートをその報告の展開状態で
                // 開く（subtask 2021）。編集フォームへは飛ばない。
                onOpenItem={openReportInSheet}
                emptyText="本日の報告はまだありません"
              />
            }
            // 第3章先頭の「次の締切」1行（subtask 1999、統合案
            // §5-1 の本人決定 C）：upcoming は締切の早い順なので
            // 先頭が最も近い1件。日付は保存値の文字列から読み、
            // 残り日数は暦日ベース（calendarDaysUntil）。
            nextDeadline={(() => {
              const next = upcoming[0];
              if (next == null || next.deadline == null) return null;
              const days = calendarDaysUntil(next.deadline, now);
              if (days == null) return null;
              const dateKey = isoDateKey(next.deadline);
              const [, mo = "", d = ""] = (dateKey ?? "").split("-");
              const time = isoTime(next.deadline);
              return {
                dateLabel: `${Number(mo)}/${Number(d)}${time != null ? ` ${time}` : ""}`,
                title: next.title,
                daysLabel: deadlineDaysLabel(days),
              };
            })()}
            onOpenDeadlines={() => {
              const el = document.getElementById("home-deadlines");
              if (!el) return;
              const reduced = window.matchMedia(
                "(prefers-reduced-motion: reduce)",
              ).matches;
              el.scrollIntoView({
                behavior: reduced ? "auto" : "smooth",
                block: "start",
              });
            }}
            sectionsSlot={
              <div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-8">
                {/* アクション（サブタスクの束） */}
                <div className="min-w-0 lg:col-span-2">
                  <ActionGroupsSection items={baseItems} now={now} />
                </div>

                {/* 最近の動き（実際の更新記録） */}
                <RecentActivity
                  entries={itemsQuery.data.recent_entries}
                  visibleIds={baseIds}
                  now={now}
                />

                {/* 締切が近い（subtask 1999、統合案 §4「締切が
                    近い」／§5-1 の本人決定 C で現位置のまま作り
                    直し）：面で囲まず背景に直接置く。左52pxに
                    日付ボックス（等幅太字の日付＋下に時刻）、
                    案件名15px、メタ行に種別と残り日数（右端固定
                    にはしない）。残り日数は暦日ベース
                    （calendarDaysUntil）で、近いほど太く濃くし、
                    暖色は使わない。超過だけ「超過」と文字で出す。
                    第3章先頭の「次の締切」行の飛び先として
                    id="home-deadlines" を持つ。 */}
                {upcoming.length > 0 && (
              <section
                id="home-deadlines"
                aria-label="締切が近い案件"
                className="mb-6"
                style={{ scrollMarginTop: 12 }}
              >
                <h2 className="text-[22px] font-bold tracking-tight text-[var(--text)]">
                  締切が近い
                </h2>
                <ul className="mt-1 divide-y divide-[var(--border)]">
                  {upcoming.map((item) => {
                    const days =
                      item.deadline != null
                        ? calendarDaysUntil(item.deadline, now)
                        : null;
                    const dateKey = isoDateKey(item.deadline);
                    const [, mo = "", d = ""] = (dateKey ?? "").split("-");
                    const time = isoTime(item.deadline);
                    // 近いほど太く濃く（暖色は使わない）：超過・
                    // 今日は800、明日は700、2〜3日は600、それ
                    // 以遠は500＋一段薄い文字にする。
                    const weight =
                      days == null || days > 3
                        ? 500
                        : days <= 0
                          ? 800
                          : days === 1
                            ? 700
                            : 600;
                    const tone =
                      days == null || days > 3
                        ? "var(--dim)"
                        : "var(--text)";
                    return (
                      <li key={item.id} className="flex gap-3 py-3">
                        <span className="w-[52px] shrink-0 text-center">
                          <span
                            className="block text-[15px] tabular-nums leading-tight"
                            style={{ fontWeight: weight, color: tone }}
                          >
                            {dateKey != null
                              ? `${Number(mo)}/${Number(d)}`
                              : ""}
                          </span>
                          <span className="mt-0.5 block text-xs tabular-nums text-[var(--dim)]">
                            {time ?? "終日"}
                          </span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className="block text-[15px] leading-snug [overflow-wrap:anywhere]"
                            style={{
                              fontWeight: weight,
                              color:
                                days == null || days > 3
                                  ? "var(--sub)"
                                  : "var(--text)",
                            }}
                          >
                            {item.title}
                          </span>
                          <span className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs text-[var(--dim)]">
                            <span>{item.category}</span>
                            {days != null && (
                              <span
                                className="tabular-nums"
                                style={{
                                  fontWeight: days <= 1 ? 700 : 500,
                                  color: tone,
                                }}
                              >
                                {deadlineDaysLabel(days)}
                              </span>
                            )}
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
                )}
              </div>
            }
          />
        )}

        {/* 予定タブ（INBOXステージ6）：並びは「その他の予定 →
            タイムライン」（確定事項12）。タイムライン（ガント風）の
            中身は現行のまま。全詳細をこのタブで初めて取得。
            タブ集約T3・subtask 1857：下部バーから予定の枠を外した
            ため、概要へ戻るボタンを先頭に付ける（検証・一覧と
            同じ導線）。 */}
        {tab === "予定" && itemsQuery.data && (
          <InboxBackButton onBack={() => setTab("概要")} />
        )}
        {tab === "予定" && itemsQuery.data && !fullQuery.data && (
          <p className="py-10 text-center text-sm text-[var(--dim)]">
            読み込み中…
          </p>
        )}
        {tab === "予定" && fullQuery.data && (
          <InboxPlansTab
            plans={otherPlans}
            now={now}
            onOpenItem={openPlanItem}
            timelineSlot={
              <Timeline
                items={fullBaseItems}
                now={now}
                hiddenIds={hiddenIds}
              />
            }
          />
        )}

        {/* 検証タブ：中身は4グループに分けた折りたたみ
            （VerificationGroups。タブ集約T3・subtask 1857）。
            ①今の振り返り ②完了確認レビュー ③失敗記録・学び
            ④履歴・月次・その他。デフォルトで開くのは完了確認
            レビューだけ（対象がある時）。中身（行・集計ブロック）は
            従来のまま（B決定）。概要へ戻るボタンは一覧タブと共通の
            導線。 */}
        {tab === "検証" && itemsQuery.data && (
          <InboxBackButton onBack={() => setTab("概要")} />
        )}
        {tab === "検証" && itemsQuery.data && (
          <div className="vis-screen-enter">
            <VerificationGroups
              items={summaryFullItems}
              now={now}
              onEdit={openEdit}
              completionRowLocks={completionRowLocks}
              onCompletionRowLock={handleCompletionRowLock}
              onCompletionRefresh={handleCompletionRefresh}
            />
            {/* スクショ用ダミー表示の入口（段5、2026-11-29、
                subtask 1798、仕様 §10.9）：画面上部の通常表示から
                検証タブの末尾へ退避した。出し分け（?shot=1 等の
                パラメータ付きで開いた時だけ）と切り替えの挙動は
                従来どおり。ダミー表示中は画面上部のバナーから実
                データへ戻れるため、ここには ON にする入口だけを
                置く。
                【subtask 1829、2026-11-29】ビルド番号の表示は画面
                上部の常時表示行からこのセクションへ移した。版の
                確認（旧版検知の目印）はここで常時できるよう、
                セクション自体は常時出し、ビルド番号の行は出し
                分け（demoToggleVisible）の対象外にする。ダミー
                表示の説明とボタンは従来どおり出し分けの対象。 */}
            <section
              aria-label="撮影用"
              className="mt-8 border-t border-[var(--border)] pt-4"
            >
              <h3 className="text-sm font-extrabold tracking-tight text-[var(--dim)]">
                撮影用
              </h3>
              <p className="mt-1 text-xs text-[var(--dim)]">
                ビルド {CLIENT_BUILD_ID}
              </p>
              {demoToggleVisible && !demoMode && (
                <>
                  <p className="mt-1 text-xs text-[var(--dim)]">
                    記事のスクショ用に、実データの代わりにダミーデータを表示します。
                  </p>
                  <button
                    type="button"
                    onClick={() => toggleDemoMode(true)}
                    aria-label="スクショ用ダミーデータ表示に切り替える"
                    className="mt-2 rounded-full border border-dashed border-[var(--border)] px-3 py-2 text-xs font-bold text-[var(--dim)]"
                  >
                    📷 スクショ用ダミー表示
                  </button>
                </>
              )}
            </section>
            {/* 一覧への導線（段6・§9.4、subtask 1800）：検証タブ
                末尾のテキストリンク。第5章「案件と検証」の
                全案件リスト入口と同じ行き先だが、検証ビューから
                直接辿る導線として残す。 */}
            <div className="mt-8 border-t border-[var(--border)] pt-4">
              <button
                type="button"
                onClick={() => setTab("一覧")}
                aria-label="一覧を開く"
                className="text-sm font-bold text-[var(--accent)] underline underline-offset-4"
              >
                全案件の一覧を開く
              </button>
              <p className="mt-1 text-xs text-[var(--dim)]">
                順位なし・完了を含む全案件のリストです。
              </p>
            </div>
          </div>
        )}

        {/* 報告ビュー（INBOXステージ6）：未読はサマリ同梱の本文で
            即時表示、既読は畳んで開いたときに本文を遅延取得する。
            並びは新しい順、既読管理と末尾の「隠す」常時表示は現行
            のまま。下部タブバーの廃止（重複整理 subtask 2011、
            E案2）で、ホーム第4章「報告」から開く内部ビューに
            移ったため、先頭に戻る導線を置く。 */}
        {tab === "報告" && itemsQuery.data && (
          <InboxBackButton onBack={() => setTab("概要")} />
        )}
        {tab === "報告" && itemsQuery.data && (
          <InboxReportsTab
            unreadCount={unreadReportCount}
            totalCount={reportItems.length}
          >
            <ReportsSection
              items={reportItems}
              now={now}
              lastSeenMs={reportLastSeenMs}
              showRead={reportShowRead}
              onShowReadChange={setReportShowRead}
            />
          </InboxReportsTab>
        )}

        {/* 成果物ビュー（INBOXステージ1＋6）：全案件のファイル一覧。
            横断検索の入口はステージ6で整えた。完了＋予定なしで通常
            非表示の案件も、ファイルの検索対象に含める（ステージ7
            指摘3・中）：baseItems ではなく全件の items を渡す。
            段6（§9.1／§9.3、subtask 1800）で下部バーからは外れた
            ため、通常の画面移動では開かない内部ビューとして残る。
            ファイルの登録・ダウンロードは案件詳細の成果物セク
            ションが受け皿（§9.3）。 */}
        {tab === "成果物" && itemsQuery.data && (
          <InboxBackButton onBack={() => setTab("概要")} />
        )}
        {tab === "成果物" && itemsQuery.data && (
          <InboxFilesTab items={items} now={now} />
        )}

        {/* 対応待ちタブ：まとめてコピーは見出し横の ⋯（操作シート）
            の中へ移設した（段5、subtask 1799。WaitingBulkActions）。
            同期結果・未送信の控えもこの画面で追えるよう、概要の
            ライブ欄と同じバナーを置く（ステージ7指摘4・中）。
            同期エンジン自体は常駐のため、表示をここに置くだけで
            よい。戻る導線は subtask 1863 の受け入れ条件（ビュー
            側で持つ形は稼働版のタブ側配線に合わせて、予定・検証・
            一覧と同じタブ先頭のボタンで満たす）。 */}
        {tab === "確認" && itemsQuery.data && (
          <InboxBackButton onBack={() => setTab("概要")} />
        )}
        {tab === "確認" && itemsQuery.data && (
          <section aria-label="対応待ちの確認" className="vis-screen-enter">
            <PendingWaitingBannerDisplay />
            {/* 段5（§8.5、subtask 1797）：見出し下の説明「コピー
                した文をチャットに貼ると…」は、まとめてコピーの
                操作シートの補足と重複するため見出しの場からは
                外した（説明はシート側に残る）。 */}
            <div className="mb-3 flex flex-wrap items-center gap-2">
              {/* 【見出し整理・subtask 2005／2007、2026-11-30 本人
                  訂正】「対応待ち」の見出し文字は付けない（タブ自体
                  が行き先を示す）。件数の数字だけを情報として残す。 */}
              <div className="flex items-baseline gap-2">
                <span
                  className="vis-num font-extrabold leading-none"
                  style={{ fontSize: 40, color: "var(--ink)" }}
                >
                  {waitingItems.length}
                </span>
                <span className="text-sm font-bold">件</span>
              </div>
              {waitingItems.length > 0 && (
                <WaitingBulkActions items={waitingItems} now={now} />
              )}
            </div>
            <WaitingList
              key={demoMode ? "demo" : "real"}
              items={waitingItems}
              allItems={items}
              now={now}
              onEdit={openEdit}
              activityMap={activityMap}
              isUnread={waitingIsUnread}
              onDisplayed={demoMode ? undefined : recordWaitingDisplayed}
            />
          </section>
        )}

        {/* 一覧（内部ビュー、段6-5・§10.10、subtask 1801）：
            状態フィルタ＋検索だけの簡素な全案件リストに作り
            替えた。3表示モード（カテゴリ別／状態別／キュー順）
            とカテゴリ絞り込みは廃止。アクションの作成・編集は
            概要タブの ActionGroupsSection が受け皿で、この画面
            には複製を置かない。概要へ戻るボタンは検証タブと
            共通の導線。 */}
        {tab === "一覧" && itemsQuery.data && (
          <InboxBackButton onBack={() => setTab("概要")} />
        )}

        {/* 一覧の見出し・検索・状態フィルタ（段6-5・§10.10、
            subtask 1801）：フィルタは状態の1段だけにし、説明は
            ⓘ へ畳む。検索は案件名・カテゴリへの部分一致。 */}
        {tab === "一覧" && itemsQuery.data && (
          <div className="vis-screen-enter mb-3">
            <h2 className="mb-2 flex flex-wrap items-center gap-2 vis-heading text-[var(--text)]">
              全案件
              <span className="text-sm font-medium text-[var(--dim)]">
                {visibleItems.length}件
              </span>
              <InfoButton
                label="一覧の説明を開く"
                title="一覧の見方"
                lines={[
                  "順位なし・完了を含む全案件のリストです。",
                  "並びは状態順（キュー内→対応待ち→結果待ち→完了）で、同じ状態の中では順位順です。",
                  "カードの ⋯ から順位の前後や編集ができます。",
                ]}
              />
            </h2>
            <input
              type="search"
              value={listQuery}
              onChange={(e) => setListQuery(e.target.value)}
              placeholder="案件名・カテゴリで検索"
              aria-label="案件を検索"
              className="mb-2 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]"
            />
            <div className="flex flex-wrap items-center gap-1.5">
            {FILTERS.map((f) => {
              const isActive = filter === f;
              const n = f === "全部" ? baseItems.length : counts[f];
              const label = f === "なし" ? "キュー内" : f;
              return (
                <button
                  key={f}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setFilter(f)}
                  className={`rounded-full px-2.5 py-1 text-xs font-bold${isActive ? " vis-btn-primary" : ""}`}
                  style={
                    isActive
                      ? undefined
                      : {
                          background: "var(--surface)",
                          color: "var(--dim)",
                          border: "1px solid var(--border)",
                        }
                  }
                >
                  {label} {n}
                </button>
              );
            })}
            {hiddenItems.length > 0 && (
              <button
                type="button"
                aria-pressed={showHidden}
                aria-label={`非表示中の案件${hiddenItems.length}件を${showHidden ? "隠す" : "表示する"}`}
                onClick={() => setShowHidden(!showHidden)}
                className="rounded-full border border-dashed border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-bold text-[var(--dim)]"
              >
                非表示 {hiddenItems.length}件を{showHidden ? "隠す" : "表示"}
              </button>
            )}
            </div>
          </div>
        )}

        {/* 初回読み込み時のみスケルトンで領域を確保する（isPending
            はデータ未取得の間だけ true。再取得・ポーリング更新では
            出ない）。キュー閲覧（いまタブ）は実際のキュー行に近い
            形の QueueSkeleton、それ以外は BoardSkeleton。どちらも
            200ms 以内に取得できれば表示自体を省く。 */}
        {itemsQuery.isPending &&
          (tab === "概要" ? <QueueSkeleton /> : <BoardSkeleton />)}
        {itemsQuery.error && (
          <div className="py-10 text-center">
            <p className="text-sm" style={{ color: "var(--prio-high)" }}>
              読み込めませんでした
            </p>
            <button
              type="button"
              onClick={() => void itemsQuery.refetch()}
              className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--text)]"
            >
              再読み込み
            </button>
          </div>
        )}
        {itemsQuery.data && items.length === 0 && (
          <p className="py-10 text-center text-sm text-[var(--dim)]">
            まだ案件がありません。
          </p>
        )}

        {tab === "一覧" && itemsQuery.data && items.length > 0 && visibleItems.length === 0 && (
          <p className="py-10 text-center text-sm text-[var(--dim)]">
            {filter === "全部" && listQuery.trim() === "" && hiddenItems.length > 0 && !showHidden
              ? `表示できる案件はありません（非表示 ${hiddenItems.length}件）。`
              : `「${[filter !== "全部" ? (filter === "なし" ? "キュー内" : filter) : null, listQuery.trim() !== "" ? `検索：${listQuery.trim()}` : null]
                  .filter(Boolean)
                  .join("・")}」の案件はありません。`}
          </p>
        )}

        {/* 全案件リスト（段6-5・§10.10、subtask 1801）：単一の
            フラットなリスト。並びは prioritySorted（状態順→
            順位順）。行は段6-3でキュー行と統一した ItemCard。 */}
        {tab === "一覧" && itemsQuery.data && (
          <section aria-label="全案件" className="vis-screen-enter mb-5">
            <ul className="space-y-2">
              {prioritySorted.map((item) => (
                <ItemCard
                  key={item.id}
                  item={item}
                  now={now}
                  onEdit={openEdit}
                  activityMap={activityMap}
                  hidden={hiddenIds.has(item.id)}
                  expandedOverride={listExpandedId === item.id}
                  onExpandedChange={(next) =>
                    setListExpandedId(next ? item.id : null)
                  }
                />
              ))}
            </ul>
          </section>
        )}
      </main>

      {/* 下部タブバーは重複整理（subtask 2011、本人決定 E案2）で
          廃止した。画面移動はホームの章レール（下端バー）と各章の
          入口に一本化し、報告・成果物も確認・一覧・検証・予定と
          同じ内部ビューとして章から開く（戻る導線は各ビューの
          先頭の戻るボタンが担う）。タブのドット（作業中・未読）
          も要約帯の数字への一本化（三者一致3）で合わせて廃止。 */}
      {form && <ItemForm form={form} onClose={() => setForm(null)} />}
      {/* 報告の全文一覧シート（タブ集約T2・subtask 1980）：第4章
          「報告」の「全文一覧」ボタンから開く。未読・既読の管理が
          要る場合は、同じく第4章の入口から報告ビューを開く。 */}
      {reportSheetOpen && itemsQuery.data && (
        <ReportListSheet
          items={reportItems}
          now={now}
          lastSeenMs={reportLastSeenMs}
          initialExpandedId={reportSheetFocusId}
          initialExpandedIds={reportSheetInitialExpandedIds}
          onMarkRead={handleReportSheetMarkRead}
          onOpenItem={(id) => {
            setReportSheetOpen(false);
            setReportSheetFocusId(null);
            setReportSheetInitialExpandedIds(null);
            openSummaryItem(id);
          }}
          renderBody={(sheetItem) => {
            const full = reportItems.find((i) => i.id === sheetItem.id);
            return full ? <LazyReportText item={full} /> : null;
          }}
          // 後方互換(a)（subtask 1985）：展開表示に添付ファイル一覧も
          // 出す。旧 ReportCard と同じく ItemFiles を使う。
          renderFiles={(sheetItem) => {
            const full = reportItems.find((i) => i.id === sheetItem.id);
            return full ? (
              <ItemFiles item={{ ...full, files: full.files ?? [] }} now={now} />
            ) : null;
          }}
          onClose={() => {
            setReportSheetOpen(false);
            setReportSheetFocusId(null);
            setReportSheetInitialExpandedIds(null);
          }}
        />
      )}
    </div>
    </DemoModeContext.Provider>
    </ActionGroupsContext.Provider>
    </PendingWaitingSyncEngine>
  );
}
