// Actions for the progress board (進捗ボード).
//
// Muse keeps this board current as work progresses: createItem /
// updateItem / deleteItem are the write path, listItems is what the
// dashboard renders. seedInitialItems imports the snapshot the user handed
// over when the board was created (2026-11-16); it is a no-op once any
// item exists, so it never overwrites later edits.

import {
defineAction,
z,
type ActionsModule,
type Ctx,
type SpaceDb,
} from "@hatch/space-sdk";
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema";
import { adoptLesson, caseLessons, learningBoard, lessonsForSubtask, recordCompletionRedo } from "./learningLoop";
import { boardProgressShape, estimateAtStart, insertStepPlan, readBoardProgress, stepPlan, stepTitle, writeStepPlan } from "./subtaskBoardProgress";
import {
  planQueueStart,
  queueOrderedIds,
  type QueueStartMode,
  type QueueStartPlan,
} from "./queueStart";
import { privileged } from "@space/privileged";
import {
  summarizeReorderLearning,
  type ReorderLearningCorrection,
  type ReorderLearningEvent,
} from "./reorderLearning";
import {
  computeReorderProposal,
  feasibleReorderInsertionIndices,
  isReorderTendencyUsable,
} from "./reorderProposal";
import {
  cancelCompletion,
  getCompletionLedger,
  recordCompletionForSubtask,
  reconcileCompletionLedger,
  registerCompletionReport,
} from "./completionLedger";

// Shared identity for the display and the activity reset of known aliases.
// Codex先生はぴーたんとは別の人（2026-11-20、subtask 735。本人が
// item 159 のやり直しで決定し、従来の別名統合を覆した）。表記ゆれ
// は「先頭の名前が本人」という規則で寄せる：ぴーたん（…）は
// ぴーたんの別名、Codex 系の表記は Codex先生の別名として扱う。
// 「Codex先生」自体は正規名なので、どちらの集合にも載せない。
const PIITAN_ACTIVITY_ALIASES: ReadonlySet<string> = new Set([
  "ぴーたん（Codex）",
  "ぴーたん（Codex先生）",
]);

const CODEX_SENSEI_ACTIVITY_ALIASES: ReadonlySet<string> = new Set([
  "Codex",
  "Codex（ぴーたん）",
]);

// 別名 → 本人の正規名。どちらの別名でもなければ null（= その名前
// 自体が正規名）。
function activityAliasCanonical(name: string): string | null {
  if (PIITAN_ACTIVITY_ALIASES.has(name)) return "ぴーたん";
  if (CODEX_SENSEI_ACTIVITY_ALIASES.has(name)) return "Codex先生";
  return null;
}

// 保存されるステータスはこの3つだけ。ステータスなしは null で表す
// （statusEnum.nullable()）。旧「進行中」はライブ表示の「作業中」
// バッジと重複するため廃止し、旧「後回し」はキューの下位であること
// 自体が表すため廃止した（migration 0016 で既存行は null へ移行）。
const statusEnum = z.enum(["対応待ち", "結果待ち", "完了"]);
const priorityEnum = z.enum(["高", "中", "低"]);

// 着手モード（2026-11-21、item 139／subtask 848、キューの着手2モード
// 化）：front＝キュー外の案件を先頭側（作業中ブロックの直後）へ入れ
// て着手、keep＝現在の順位を維持して着手。順位なし案件への着手では
// 必須（未指定は末尾へ自動登録せずエラー）。詳細は queueStart.ts。
const queueStartModeEnum = z.enum(["front", "keep"]);

// 実行記録の経路（PoC）: そのサブタスクをどの経路で実行したか。
const routeEnum = z.enum(["直接", "サブエージェント", "ブラウザ", "ぴーたん"]);

// 難度（2026-11-19、検証タブ統計改善）: 着手時に記録する作業の難しさ。
// 値は schema.ts の DIFFICULTIES と一致。
const difficultyEnum = z.enum(["通常", "難しい"]);
const waitingRoleEnum = z.enum(["confirmation", "parallel"]);

// クライアントの旧版検知用ビルドID（2026-11-19、タイムアウト対策第2弾）。
// クライアント側 App.tsx の同名定数と一致させる前提の値で、
// listSummary の応答に同梱して返す。更新するときはクライアントと
// サーバーの両方を同じ値に更新すること（片方だけ変えると旧版判定が
// ずれる）。
// subtask 1046 以降は、再確認の自動掲載の照合でも「対象環境が
// このボード自身（self）の場合の現行版」として使う（稼働中の
// プロセスのこの定数こそが、本人が開く稼働版の版そのもの）。
export const CLIENT_BUILD_ID = "20261209-grandchildren-2483fdc";

// alt_routes の保存形（2026-11-19）：他に使えた経路の配列を、重複を
// 除いて JSON 配列文字列にする。null / undefined は未記録（null）。
// 要素の値域は routeEnum が受付時に保証する。
function encodeAltRoutes(
  routes: readonly string[] | null | undefined,
): string | null {
  if (routes == null) return null;
  return JSON.stringify([...new Set(routes)]);
}

// 失敗の記録（2026-11-18、検証タブ作り替え）: first_pass=false のときに
// 埋める原因ジャンル／リカバリ方法／最終結果。値は schema.ts の定数と一致。
const failureCauseEnum = z.enum([
  "外部ツールの挙動",
  "依頼・前提の不足",
  "相手側の状態変化",
  "検品での差し戻し",
  "通信・タイムアウト",
  "みゅーちゃんの判断ミス",
  "不明",
]);
const recoveryMethodEnum = z.enum([
  "手順・やり方を変えた",
  "依頼・前提を直した",
  "時間を置いたら通った",
  "経路・担当を変えた",
  "本人が引き取った",
  "仕様やツールを直した",
  "その他",
  "不明",
]);
const failureOutcomeEnum = z.enum(["打ち切り", "別案変更", "対象消滅"]);

const actionGroupShape = z.object({
  id: z.number(),
  name: z.string(),
  priority: priorityEnum.nullable(),
  subtask_ids: z.array(z.number()),
  updated_at: z.string(),
});

const subtaskShape = z.object({
  board_progress: boardProgressShape.optional(),
  id: z.number(),
  title: z.string(),
  people: z.string().nullable(),
  priority: priorityEnum.nullable(),
  action_id: z.number().nullable(),
  done: z.boolean(),
  start_at: z.string().nullable(),
  end_at: z.string().nullable(),
  // 計画的な中断（2026-11-19、item 97）：paused_at = 中断に入った
  // 日時（中断中でなければ null）、active_since = 今回の稼働区間の
  // 開始日時（再開時に記録。未記録なら start_at が起点）、
  // worked_seconds = 中断・完了で区切られた完了済み稼働区間の
  // 合計秒。現在の実働合計は worked_seconds +（中断中でなければ
  // now −（active_since ?? start_at）、中断中なら +0）。
  paused_at: z.string().nullable(),
  active_since: z.string().nullable(),
  worked_seconds: z.number(),
  est_start_at: z.string().nullable(),
  est_end_at: z.string().nullable(),
  // 進捗バー（2026-11-18、item 97）：進捗率 0〜100（未記録は null）と
  // 開始時に記録する推定時間（分、未記録は null）。
  progress_pct: z.number().nullable(),
  est_minutes: z.number().nullable(),
  progress_done_count: z.number().nullable(),
  progress_total_count: z.number().nullable(),
  // 進捗バーの時間目安の起点（2026-11-19、item 97）：最後に実績が
  // 記録された時点／再開・開始の時点（naive local datetime 文字列）。
  // サーバーが規則でのみ設定し、クライアントからは書けない。
  // クライアントはこの時点から推定ペースで伸びる淡い部分を描く。
  progress_anchor_at: z.string().nullable(),
  // 差し戻し中フラグ（現在状態）。first_pass（過去の初回結果）とは別。
  is_returned: z.boolean(),
  // 宿題フラグ（item 139 subtask 1019、2026-11-22）：ステータスと
  // 独立で、「空き時間に消化してよい」サブタスクを示す。
  // homework_ready_at は着手可能になった時刻（naive local 文字
  // 列）。保存値そのままで、startable でなくなった行・宿題オフの
  // 行は null。実効値（待機理由とあわせた判定）は listHomework が
  // 分類と一緒に返す。
  is_homework: z.boolean(),
  homework_ready_at: z.string().nullable(),
  route: z.string().nullable(),
  attempts: z.number(),
  first_pass: z.boolean().nullable(),
  // 比較のための着手時記録（2026-11-19、検証タブ統計改善）：作業種別
  // （自由文字列）／最初に割り当てた経路／他に使えた経路（経路名の
  // JSON 配列文字列のまま返す。クライアントは JSON.parse して使う）
  // ／難度。いずれも未記録は null。
  work_type: z.string().nullable(),
  initial_route: routeEnum.nullable(),
  alt_routes: z.string().nullable(),
  difficulty: difficultyEnum.nullable(),
  // 確認依頼に紐づく役割（subtask 640、2026-11-20）：confirmation =
  // 済で完了にする確認タスク、parallel = 回答前に進められる作業の
  // 明示、未指定は null（未指定も進められる作業として扱う）。
  waiting_role: waitingRoleEnum.nullable(),
  // 手動の並び順（guide45、2026-11-20）：同一案件内での表示・着手順。
  // reorderSubtasks / moveSubtaskRank が書き、未操作の案件では登録順
  // （createSubtask が兄弟数で採番）がそのまま入る。
  sort_order: z.number(),
  failure_cause: failureCauseEnum.nullable(),
  recovery_method: recoveryMethodEnum.nullable(),
  failure_outcome: failureOutcomeEnum.nullable(),
  // リカバリの詳しい中身（変更前→変更後の自由文）。listItems 等の
  // 完全な形では返すが、listSummary では null に落としてポーリング
  // のペイロードに載せない（検証タブは getFailureRecords で取得）。
  recovery_detail: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  // 内容の最終変更時刻（整理操作では進まない）。記録がなければ null。
  content_updated_at: z.string().nullable(),
});

const activityShape = z.object({
  name: z.string(),
  activity: z.string(),
  // この活動文が指す案件の id（無ければ null）。表示・リンク専用で、
  // 作業中の点灯判定には使わない（2026-11-18 に活動文ベースの点灯
  // 条件を廃止し、点灯は開始済み・未完了サブタスクの有無だけに
  // 一本化した）。
  item_id: z.number().nullable(),
  updated_at: z.string(),
});

// 自動作業中プレゼンスの1件（item 139 subtask 2056、2026-12-01）：
// work_presence テーブルのうち、終了しておらずハートビートが
// 保持上限（30分）以内の行を listSummary が auto_working として
// 返す形。TTL（15分）以内の行は稼働確認済み、それを超えた行は
// stale（稼働未確認）として区別する（item 291、第2ゲーム最終
// 仕様の項目4）。開始記録（live_subtasks）由来の作業中表示とは
// 別経路で、クライアントが「案件×担当」が重ならないものだけを
// タイルへ足す。点灯判定の正はあくまで開始記録で、これは実働
// の見える化専用の補助表示。
const autoWorkingShape = z.object({
  name: z.string(),
  item_id: z.number(),
  // source の external は、自前のコンピューターで動く外部AI
  // （ぴーたんdot 等、item 139 subtask 2293）。ブラウザ委託でも
  // サブエージェントでもメインの直接作業でもないため、既存の
  // 3値では表せず新設した。
  source: z.enum(["browser", "subagent", "main", "external"]),
  label: z.string().nullable(),
  // プレゼンスの開始時刻（ISO文字列）。タイルの経過表示には
  // 使わない（進捗バーは開始記録のサブタスクだけが持つ）。
  started_at: z.string(),
  // 経路（channel、第2ゲーム最終仕様の項目8）：source と同じ
  // 材料だが、意味は「どの経路で手を動かしているか」であって
  // 役割ではない。main は direct と表し、external はそのまま
  // external と表す。バッジ（役割）はクライアントが担当者の
  // 役割からだけ作り、この channel は小さな別表示にだけ使う
  // （subtask 2122：経由＝ブラウザを「ブラウザ担当」のバッジと
  // 混同しない）。
  channel: z.enum(["browser", "subagent", "direct", "external"]),
  // 担当サブタスクへの紐付け（subtask 2107、項目1・9）：
  // 書き手が報告した subtask_id のうち、その案件の live な
  // サブタスクを実際に指している場合だけその id が入り、
  // それ以外（未報告・指す先が完了／中断／不在）は null。
  // クライアントは、非 null の行を「その開始記録への参加」
  // として live_subtasks と結合し、null の行は案件単位の
  // 所在として扱う。サーバー側で実在確認まで済ませることで、
  // タイルとキュー行が同じ結合結果を見る。
  subtask_id: z.number().nullable(),
  // 最終ハートビート時刻（ISO文字列）と鮮度：TTL（15分）を
  // 過ぎた行は stale=true で返る（項目4「稼働未確認」）。
  // タイルは消さず「稼働未確認（最終確認 ○分前）」に切り替え
  // るための材料。第2段階の仮置き閾値（30分）を超えた行は
  // 従来どおり auto_working から落とす。
  heartbeat_at: z.string(),
  stale: z.boolean(),
});

// プレゼンスの鮮度（ミリ秒）：書き手（委託漏れ照合は約5分間隔）
// がこの間隔より長くハートビートを欠いたら「稼働確認済み」と
// はみなさない。照合2回分＋余裕を見た15分。
const WORK_PRESENCE_TTL_MS = 15 * 60_000;

// 稼働未確認の保持上限（ミリ秒、第2ゲーム最終仕様の項目4）：
// TTL を過ぎてもタイルは消さず「稼働未確認」表示に切り替える
// が、第2段階の仮置き閾値（30分、実測後に確定）を超えた行は
// auto_working から落とす（落とした件数は落とす前の段階では
// 数えない。監査側の集計は照合ワーカーの記録が担う）。
const WORK_PRESENCE_STALE_WINDOW_MS = 30 * 60_000;

// 補償が0行だった後に残っていた行の現況（2026-11-18、第7ラウンド
// 指摘2）：補償の削除・復元が版トークン不一致で0行になった場合、
// 対象行を ID（活動文は担当者名）で読み直し、「後続の版が残って
// いる」のか「別操作ですでに削除された」のかを呼び出し側が区別
// できるよう、残存行の ID と現在の状態を応答に含める。行が残って
// いなければ null（rollback の文面でも「すでに削除済み」と明示
// する）で、補償が効いた場合・成功時も null。
const survivingSubtaskStateShape = z.object({
  id: z.number(),
  title: z.string(),
  done: z.boolean(),
  start_at: z.string().nullable(),
});
const survivingActivityStateShape = z.object({
  name: z.string(),
  activity: z.string(),
  item_id: z.number().nullable(),
});

// startWork の戻り値。成功時は ok=true で作られたサブタスクと設定した
// 活動文を返す。失敗時は ok=false で、failed_stage（item_check /
// create_subtask / set_activity / expand_item のどこで失敗したか）、
// error（内容）、rollback（巻き戻しの結果：残った subtask_id の有無と
// 活動文の状態）を必ず埋めるので、呼び出し側が中途半端な状態を
// そのまま検出できる。
// 確認サブタスクの対応待ち掲載結果（item 139 subtask 1319）：
// createSubtask / updateSubtask / startWork の応答に別項目として載せる。
// listed = 本人の対応待ち一覧に出る状態になったか、conflict = 1案件
// 1依頼の衝突で載せられなかったか（その場合 message に理由と対処が
// 入る）。保存自体の失敗とは切り離し、確定後に例外で返さない。
const waitingSurfaceShape = z.object({
  listed: z.boolean(),
  conflict: z.boolean(),
  message: z.string().nullable(),
});

const lessonRefShape = z.object({ id: z.number(), text: z.string() });
const lessonText = z.string().trim().min(1).max(120);
const lessonScope = z.array(z.string().trim().min(1));
const learningBoardShape = z.object({
  weekStart: z.number(),
  redoneSubtaskIds: z.array(z.number()),
  weeks: z.array(z.object({ ratio: z.number().nullable(), added: z.boolean() })),
  numbers: z.object({
    replyMinutes: z.number().nullable(), pauses: z.number(), estimateDelta: z.number().nullable(),
  }),
  failures: z.array(z.object({
    id: z.number(), title: z.string(), item: z.string(), person: z.string().nullable(),
    draft: z.string().nullable(), recovery: z.string().nullable(),
  })),
  lessons: z.array(lessonRefShape.extend({
    status: z.enum(["active", "retired"]), source: z.string().nullable(),
    categories: lessonScope, workTypes: lessonScope, keywords: lessonScope,
    used: z.number(), recurred: z.number(), cases: z.array(z.string()),
    signal: z.enum(["様子見", "再発あり", "効いてる"]),
  })),
});

const startWorkResponse = z.object({
  lessons: z.array(lessonRefShape),
  ok: z.boolean(),
  subtask_id: z.number().nullable(),
  item_id: z.number(),
  people: z.string(),
  start_at: z.string().nullable(),
  activity: z.string().nullable(),
  activity_item_id: z.number().nullable(),
  error: z.string().nullable(),
  failed_stage: z.string().nullable(),
  rollback: z.string().nullable(),
  // 自動キュー入り（2026-11-18）：この開始で完了案件を再オープンしたか
  // どうかと、開始後の案件の順位（末尾追加された場合はその値、対応
  // 待ち・結果待ちで順位を付けなかった場合は null）。
  reopened: z.boolean(),
  rank: z.number().nullable(),
  status: statusEnum.nullable(),
  // 補償0行時の残存行の現況（第7ラウンド指摘2）：着手の取り消しで
  // 削除・復元が0行だった対象について、読み直した実状態を返す。
  // サブタスクが残っていた場合は subtask_id にも null ではなく
  // その行の ID が入る。両方とも、残存行が無い（補償が効いた／
  // すでに削除済み／成功時）場合は null。
  subtask_state: survivingSubtaskStateShape.nullable(),
  activity_state: survivingActivityStateShape.nullable(),
  // 確認不能フラグ（第8ラウンド指摘2）：補償の後段（活動文の復元・
  // 再読込など）が例外で失敗しても、先に取得済みの残存情報は上の
  // フィールドにそのまま載せて返す。確認処理自体が例外で終わり
  // 状態を取得できなかった対象だけ、こちらのフラグを true にして
  // 「確認不能」と区別する（state が null なのは「行が無い／補償が
  // 効いた」場合と「確認できなかった」場合の両方あり得るため、
  // null だけでは区別できない）。通常経路では常に false。
  subtask_state_unknown: z.boolean(),
  activity_state_unknown: z.boolean(),
  // 着手の順位競合時の最新順（2026-11-21、着手2モード化）：順位なし
  // 案件への着手がモード不足・固定・並べ替え競合で失敗した場合に、
  // 現在のキューの順番（キュー行の id を順位順に並べたもの）を返し、
  // 呼び出し側が再選択できるようにする。それ以外の応答では null。
  current_ordered_ids: z.array(z.number()).nullable(),
  // 確認サブタスクの対応待ち掲載結果（item 139 subtask 1319、2026-11-23、
  // Codex先生の完成品レビュー指摘・高3）：着手で作った確認サブタスクが
  // 対応待ち一覧へ載ったかどうかを、保存の成否とは別の項目で返す。
  waiting_surface: waitingSurfaceShape.nullable().optional(),
});

// 成果物ファイル: 本体は外部ストレージ（Muse の共有リンク、48時間で
// 失効）にあり、ボードはリンクとメタ情報だけを持つ。expires_at は
// deadline と同じ naive local datetime 文字列（null = 期限なし）。
const fileShape = z.object({
  id: z.number(),
  name: z.string(),
  url: z.string(),
  size_bytes: z.number().nullable(),
  expires_at: z.string().nullable(),
  created_at: z.string(),
});

// 未解決の確認依頼（item 178 実装ステップ1、subtask 871、
// 2026-11-21）：waiting_requests の open レコードの表示形。
// 案件が確認カード（対応待ちタブ）の表示対象かどうかは、この
// レコードの有無で決める（解決済み・終了した依頼は open では
// ないため、ここには載らない）。waiting_request_id は従来互換の
// 生IDで、こちらは依頼の種別と作成時刻を持つ構造化した形。
// 構造化質問（2026-11-28、本人要望）：質問1件分。options は
// 選択肢（空配列＝選択肢なし・自由入力のみ）、allow_free_text
// は自由入力欄を出すか（既定 true）。
const waitingQuestionShape = z.object({
  text: z.string(),
  options: z.array(z.string()),
  allow_free_text: z.boolean(),
});

type WaitingQuestion = z.infer<typeof waitingQuestionShape>;

// 質問への回答1件分：質問番号（0始まり）、選んだ選択肢（未選
// 択は null）、自由入力（未入力は null）。
const waitingAnswerEntryShape = z.object({
  index: z.number(),
  selected_option: z.string().nullable(),
  free_text: z.string().nullable(),
});

type WaitingAnswerEntry = z.infer<typeof waitingAnswerEntryShape>;

// 解決済みの最新応答（item 139 subtask 1818、2026-11-29）：
// 「済」コメントの保存先は waiting_operations.comment だけで、
// 解決後にエージェント側が読み返す通常経路が無かった（sub
// 1816 の調査：本人の「gitでいい」のような指示性のコメントが
// 後続判断に届かない）。getItemWaitingState と listItemDetail
// が共通で返す読み取り専用の形。resolved_at は ISO 文字列。
const latestWaitingResponseShape = z.object({
  request_id: z.string(),
  kind: z.enum(["done", "redo"]),
  comment: z.string().nullable(),
  resolved_at: z.string().nullable(),
});

type LatestWaitingResponse = z.infer<typeof latestWaitingResponseShape>;

// 「その他」チップ（2026-11-28 本人要望「次から選択肢にその他
// も。自由入力からやる感じで」）：選択肢を持つ質問では、クライ
// アントが選択チップの末尾に「その他」を自動で追加表示する
// （作成時の options に含まれている場合は追加しない）。保存済
// み options に無くても回答として受け付け、内容は free_text
// に入る（selected_option=「その他」＋ free_text が answered_
// answers にそのまま残る）。
const WAITING_OTHER_OPTION = "その他";

function parseWaitingQuestions(
  raw: string | null | undefined,
): WaitingQuestion[] | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return null;
    const out: WaitingQuestion[] = [];
    for (const q of v) {
      if (typeof q !== "object" || q === null) return null;
      const rec = q as Record<string, unknown>;
      if (typeof rec.text !== "string") return null;
      const options = Array.isArray(rec.options)
        ? rec.options.filter((o): o is string => typeof o === "string")
        : [];
      out.push({
        text: rec.text,
        options,
        allow_free_text: rec.allowFreeText !== false,
      });
    }
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

function parseWaitingAnswers(
  raw: string | null | undefined,
): WaitingAnswerEntry[] | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return null;
    const out: WaitingAnswerEntry[] = [];
    for (const a of v) {
      if (typeof a !== "object" || a === null) return null;
      const rec = a as Record<string, unknown>;
      if (typeof rec.index !== "number") return null;
      out.push({
        index: rec.index,
        selected_option:
          typeof rec.selected_option === "string"
            ? rec.selected_option
            : null,
        free_text:
          typeof rec.free_text === "string" ? rec.free_text : null,
      });
    }
    return out;
  } catch {
    return null;
  }
}

// 回答を人が読める1つのコメント文へ整形する（waiting_operations
// .comment に記録し、getItemWaitingState の operation_comment
// からも読めるようにする）。未回答の質問は「（未回答）」と明記
// する。
function formatWaitingAnswersComment(
  questions: WaitingQuestion[],
  answers: WaitingAnswerEntry[],
): string {
  const byIndex = new Map(answers.map((a) => [a.index, a]));
  const lines = questions.map((q, i) => {
    const a = byIndex.get(i);
    const parts: string[] = [];
    if (a?.selected_option) parts.push(a.selected_option);
    if (a?.free_text?.trim()) parts.push(a.free_text.trim());
    const body = parts.length > 0 ? parts.join("／") : "（未回答）";
    return `Q${i + 1}. ${q.text}\n回答：${body}`;
  });
  return `【質問への回答】\n${lines.join("\n")}`;
}

const waitingRequestShape = z.object({
  request_id: z.string(),
  kind: z.string(),
  state: z.string(),
  created_at: z.string(),
  // 依頼が持つべき情報（対応待ち判定リファイン実装1、subtask 974、
  // migration 0055）：本人にしてほしいこと、対象物・確認先、
  // 対象の版、着手に必要なもの、「済」の条件。従来経路（ステータス
  // 遷移）で生まれた依頼では未設定（null）のことがある。
  instruction: z.string().nullable(),
  // 依頼文の生成元（item 139 subtask 1328、migration 0074）：
  // true = サーバーの自動充填・追随が書いた文面。カードの補
  // 足手順の採否はこの生成元で決める（文字列一致では決めな
  // い）。
  instruction_auto: z.boolean(),
  // 応答方式と対象（item 139 subtask 1328）：応答シートが開
  // いた時点の方式・対象をスナップショットし、応答時にサー
  // バーへ送り返して照合するために公開する。answer_mode は
  // 記録された方式そのもの（NULL の旧行だけ null になり得
  // る。その場合の解決はサーバー側の応答照合と同じく案件ス
  // テータス依存になるため、クライアントは null を「記録な
  // し」として照合を省略する）。
  answer_mode: z.enum(["legacy", "standalone"]).nullable(),
  target_subtask_id: z.number().nullable(),
  target_label: z.string().nullable(),
  target_version: z.string().nullable(),
  // 元のやり直し操作への参照（subtask 1047、migration 0063）：
  // 再確認として発行された依頼だけが持ち、それ以外は null。
  source_operation_id: z.string().nullable(),
  prerequisites: z.string().nullable(),
  done_criteria: z.string().nullable(),
  // 構造化質問と回答（2026-11-28）：questions が非 null の依頼
  // では、カードに質問ごとの選択チップ＋自由入力欄が出る。
  // answers は回答済みの依頼だけが持つ（open の間は null）。
  questions: z.array(waitingQuestionShape).nullable(),
  answers: z.array(waitingAnswerEntryShape).nullable(),
  // 掲載状態（subtask 974）：published_at が非 null の open 依頼
  // だけが本人の一覧（対応待ち）に出る。未納品の間は published
  // = false で、本人の一覧には出ない。
  published: z.boolean(),
  published_at: z.string().nullable(),
});

type WaitingRequestRow = typeof schema.waitingRequests.$inferSelect;

function toWaitingRequest(
  row: WaitingRequestRow,
): z.infer<typeof waitingRequestShape> {
  return {
    request_id: row.requestId,
    kind: row.kind,
    state: row.state,
    created_at: row.createdAt.toISOString(),
    instruction: row.instruction ?? null,
    instruction_auto: row.instructionAuto === 1,
    answer_mode:
      row.answerMode === "legacy" || row.answerMode === "standalone"
        ? row.answerMode
        : null,
    target_subtask_id: row.targetSubtaskId ?? null,
    target_label: row.targetLabel ?? null,
    target_version: row.targetVersion ?? null,
    source_operation_id: row.sourceOperationId ?? null,
    prerequisites: row.prerequisites ?? null,
    done_criteria: row.doneCriteria ?? null,
    questions: parseWaitingQuestions(row.questions),
    answers: parseWaitingAnswers(row.answers),
    published: row.publishedAt != null,
    published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
  };
}

// 掲載判定（subtask 974）：依頼が本人の一覧（対応待ち）に出る
// 条件は、未解決（open）で、かつ掲載済み（published_at が非
// null）であること。案件のステータスや進行状態は見ない（元案件
// にエージェント側の作業が残っていても、実行可能な依頼は出す）。
function isWaitingRequestListed(row: WaitingRequestRow): boolean {
  return row.state === "open" && row.publishedAt != null;
}

// 再確認の登録予定の表示形（subtask 1047、migration 0063）：
// 「反映後に再確認を出す」予定1件分。planned のまま残っている
// 予定が「反映済み・再確認の登録待ち」で、登録の再試行と、通知
// 欠落時の照合（予定と発行済み依頼の突き合わせ）の材料になる。
const waitingRecheckPlanShape = z.object({
  plan_id: z.number(),
  item_id: z.number(),
  source_request_id: z.string(),
  source_operation_id: z.string(),
  target_subtask_id: z.number().nullable(),
  state: z.string(),
  registered_request_id: z.string().nullable(),
  registered_target_version: z.string().nullable(),
  created_at: z.string(),
  registered_at: z.string().nullable(),
  // 自動掲載のひもづけと照合状態（subtask 1046、migration 0066）。
  target_environment: z.string().nullable(),
  expected_target_version: z.string().nullable(),
  expected_target_label: z.string().nullable(),
  expected_instruction: z.string().nullable(),
  expected_prerequisites: z.string().nullable(),
  expected_done_criteria: z.string().nullable(),
  baseline_version: z.string().nullable(),
  last_checked_at: z.string().nullable(),
  last_checked_version: z.string().nullable(),
  hold_reason: z.string().nullable(),
  expectation_note: z.string().nullable(),
  // 起動経路・クライアント版照合・リビジョン（subtask 1154、
  // migration 0067）。
  deploy_subtask_id: z.number().nullable(),
  expected_client_version: z.string().nullable(),
  baseline_client_version: z.string().nullable(),
  last_checked_client_version: z.string().nullable(),
  expectation_revision: z.number(),
});

type WaitingRecheckPlanRow = typeof schema.waitingRecheckPlans.$inferSelect;

function toWaitingRecheckPlan(
  row: WaitingRecheckPlanRow,
): z.infer<typeof waitingRecheckPlanShape> {
  return {
    plan_id: row.id,
    item_id: row.itemId,
    source_request_id: row.sourceRequestId,
    source_operation_id: row.sourceOperationId,
    target_subtask_id: row.targetSubtaskId ?? null,
    state: row.state,
    registered_request_id: row.registeredRequestId ?? null,
    registered_target_version: row.registeredTargetVersion ?? null,
    created_at: row.createdAt.toISOString(),
    registered_at: row.registeredAt ? row.registeredAt.toISOString() : null,
    target_environment: row.targetEnvironment ?? null,
    expected_target_version: row.expectedTargetVersion ?? null,
    expected_target_label: row.expectedTargetLabel ?? null,
    expected_instruction: row.expectedInstruction ?? null,
    expected_prerequisites: row.expectedPrerequisites ?? null,
    expected_done_criteria: row.expectedDoneCriteria ?? null,
    baseline_version: row.baselineVersion ?? null,
    last_checked_at: row.lastCheckedAt
      ? row.lastCheckedAt.toISOString()
      : null,
    last_checked_version: row.lastCheckedVersion ?? null,
    hold_reason: row.holdReason ?? null,
    expectation_note: row.expectationNote ?? null,
    deploy_subtask_id: row.deploySubtaskId ?? null,
    expected_client_version: row.expectedClientVersion ?? null,
    baseline_client_version: row.baselineClientVersion ?? null,
    last_checked_client_version: row.lastCheckedClientVersion ?? null,
    expectation_revision: row.expectationRevision,
  };
}

// 再確認の自動掲載の共通照合処理（subtask 1046、2026-11-23、
// Codex先生の設計 codex_consult_item139_sub1046_20261123.md）：
// 即時経路は二つある。反映サブタスクの完了（updateSubtask の
// 完了遷移が、予定の deploy_subtask_id と一致した時に起動す
// る）と、反映完了の記録からの明示起動（processWaitingRecheck
// Plan）。定期経路（reconcileWaitingRecheckPlans：5分間隔の
// 専用ジョブ）は記録漏れを拾う。どの入口もこの共通処理を呼ぶ。
// 「反映完了の正は、本人が使う環境での対象版の確認」：
// - 対象環境が "self"（このボード自身）なら、サーバー側の現
//   行版は自プロセスの CLIENT_BUILD_ID が正（稼働中のサーバー
//   自身が返す版こそ、本人が開く稼働版の版である）。加えて、
//   期待クライアント版がひもづく予定（画面の確認依頼）では、
//   確認先で配信中のクライアント版の観測も照合する（サーバー
//   が新版でも画面が旧版のままなら掲載しない。完成品レビュー
//   高2、subtask 1154）。
// - 外部環境の現行版は呼び出し側の観測で渡す。観測は版だけ
//   でなく確認先と観測時刻をひもづけた形（RecheckObservation）
//   で受け取り、鮮度（観測から10分以内）と確認先の一致を確か
//   めてからでなければ掲載の根拠にしない（高2）。観測自体が
//   無ければ取得できないものとして一時エラーに倒し、推測で
//   掲載許可は出さない。
// - 期待版と現行版が一致した時だけ、登録の直前に行ったこの
//   照合をもって 1047 の登録処理（registerWaitingRecheck）を
//   呼ぶ。その際、照合に使った予定のリビジョン（expectation
//   Revision）を登録処理へ渡し、登録の書き込みはリビジョン
//   が一致する時だけ着地させる（中1）。照合の後にひもづけが
//   変更されていたら、その照合では登録せず保留する。
//   一致しなければ保留し、理由を予定へ記録する：現行版がひ
//   もづけ時点の版（baselineVersion）のままなら「未反映」、
//   期待版とも基準版とも違えば「対象版が差し替わった」（期待
//   版はもう開けないため、旧版の依頼は発行しない）。クライア
//   ント版の軸でも基準版（baselineClientVersion）で同じ切り
//   分けをする。
// 再レビュー指摘への対応（subtask 1158、2026-11-23）：
// - 確認先の必須化（高2）：観測が必要な予定（外部環境の予定
//   と、self で期待クライアント版がひもづく予定）では、確認
//   先ラベル（expectedTargetLabel）が未記録だと観測の確認先
//   を照合できないため、掲載に進めず hold_reason =
//   "destination_unrecorded" で保留する。ひもづけ保存の時点
//   では失敗させない：ひもづけは createWaitingRecheckPlan の
//   無ひもづけ状態から項目ごとに段階的に行える設計（省略した
//   項目は保存値を保持する）で、途中の保存を失敗させると段
//   階的なひもづけ自体ができなくなるため、未記録の間は対象
//   版未記録（version_unrecorded）と同じく「照合で保留し、
//   理由を記録して見える化する」に統一する。
// - 登録直前の再観測（高2）：観測で版を確かめる軸では、登
//   録へ進む直前に取り直した観測（confirm）でもう一度確か
//   めてからでなければ登録しない、という形で実装した。た
//   だし再々レビュー（subtask 1164）で、初回観測と confirm
//   が同じ呼び出しで渡される以上、切り替え前に取得した観
//   測を両方へ使い回せば再観測なしで旧版を掲載できてしま
//   うと指摘されたため、この仕組みは下記のサーバー側取得
//   へ置き換えた（confirm の入力自体も廃止した）。
// 再々レビュー指摘への対応（subtask 1164、2026-11-23）：
// - 登録直前のサーバー側取得（高）：掲載の可否を決める最後
//   の照合は、呼び出し側から渡された観測では行わない。照合
//   を通った軸について、登録を呼ぶ直前に、このサーバープ
//   ロセス自身が現在の配信版を取得して期待版と比べる。取
//   得方法は環境ごとにサーバー側へ登録する仕組み
//   （registerRecheckLiveVersionResolver／
//   registerRecheckSelfClientVersionResolver）で、self の
//   サーバー版の軸は稼働中の自プロセスの CLIENT_BUILD_ID
//   が取得結果そのものになる（組み込み）。版を固定した確
//   認先でも扱いは同じで、サーバーがその確認先で今取得し
//   た版が固定版（＝期待版）と一致することが「本人がその
//   版を開ける」ことの掲載条件になる。
// - 取得方法が登録されていない軸（外部環境・self のクラ
//   イアント版）は、呼び出し側の観測がどれだけ一致してい
//   ても掲載まで進めず、保留理由 live_version_unresolvable
//   で保留する。呼び出し側の観測は、照合の入力（未反映／
//   差し替えの切り分けと照合状態の記録）としては従来どお
//   り使うが、掲載の決定打にはならない。以前の一致観測を
//   再利用して渡しても、登録直前にサーバーが取得した現在
//   の配信が別版なら、旧版の依頼は掲載されない。
// 照合のたびに lastCheckedAt／lastCheckedVersion／
// lastCheckedClientVersion／holdReason を予定へ記録する（登録
// 済みの予定には書き込まない。登録に成功した直後の記録だけ
// は、登録で state が進んだ行へ照合結果を残すため state を問
// わず書く）。

// 観測の形：版・確認先・観測時刻の3点セット。確認先は予定の
// 確認先ラベル（expectedTargetLabel）と一致すること。観測が
// 必要な予定では確認先ラベル自体が必須で、未記録なら照合が
// 保留になるため（subtask 1158）、ここで検証する観測は常
// にラベルと突き合わせる。
const recheckObservationShape = z.object({
  version: z.string().min(1),
  destination: z.string().min(1),
  observed_at: z.string().min(1),
});
type RecheckObservation = z.infer<typeof recheckObservationShape>;

// 照合に使う観測一式：current は対象環境の現行版の観測（外部
// 環境用。self のサーバー版は自プロセスが正なので使わない）、
// client は self の確認先で配信中のクライアント版の観測。
// これらは照合の入力であって、掲載の決定打ではない：登録の
// 直前には、サーバー自身が取得した現在の配信版で改めて確か
// める（subtask 1164。下記のサーバー側取得を参照）。
type RecheckObservations = {
  current?: RecheckObservation;
  client?: RecheckObservation;
};

// 観測の鮮度の上限（subtask 1154 で確定）：観測時刻から10分を
// 超えた観測は、確認先で「今開ける」ことの根拠にしない。未
// 来の観測時刻は時計のずれとして1分まで許す。
const RECHECK_OBSERVATION_MAX_AGE_MS = 10 * 60_000;
const RECHECK_OBSERVATION_FUTURE_SKEW_MS = 60_000;

function validateRecheckObservation(
  obs: RecheckObservation,
  expectedDestination: string | null,
  now: Date,
): { ok: true } | { ok: false; detail: string } {
  const t = Date.parse(obs.observed_at);
  if (Number.isNaN(t)) {
    return {
      ok: false,
      detail: `観測時刻「${obs.observed_at}」を解釈できないため、鮮度を確認できませんでした`,
    };
  }
  if (t - now.getTime() > RECHECK_OBSERVATION_FUTURE_SKEW_MS) {
    return {
      ok: false,
      detail: `観測時刻「${obs.observed_at}」が未来のため、鮮度を確認できませんでした`,
    };
  }
  if (now.getTime() - t > RECHECK_OBSERVATION_MAX_AGE_MS) {
    return {
      ok: false,
      detail: `観測時刻「${obs.observed_at}」が古すぎるため（鮮度の上限は10分）、確認先で今開けることを確かめられませんでした`,
    };
  }
  if (
    expectedDestination != null &&
    obs.destination !== expectedDestination
  ) {
    return {
      ok: false,
      detail: `観測の確認先「${obs.destination}」が予定の確認先「${expectedDestination}」と一致しないため、確認先で今開けることを確かめられませんでした`,
    };
  }
  return { ok: true };
}

// サーバー側の現行版取得（subtask 1164、再々レビュー高）：
// 登録の可否を決める最後の照合は、呼び出し側から渡された観
// 測ではなく、このサーバープロセス自身が登録の直前に取得し
// た現在の配信版で行う。取得方法（リゾルバ）は、確認先ラベ
// ルを受け取り、その確認先で今配信されている版を返す関数
// で、外部環境については環境の識別子ごとに、self のクライ
// アント版の軸については専用の登録口から、サーバー側に登録
// する。self のサーバー版の軸はリゾルバ不要で、稼働中の自
// プロセスの CLIENT_BUILD_ID が取得結果そのものになる。
// リゾルバが登録されていない・確認先が無い・取得に失敗し
// た場合は null（取得できない）になり、その軸は呼び出し側
// の観測だけでは掲載まで進めず保留になる（安全側に倒す）。
// 起動経路への接続（subtask 1167、2026-11-23、再々々レビュー
// 高）：1164 の時点では登録口だけがあり、稼働時に実際の配信
// 版を読む実装がサーバー側に無かった（登録していたのはテス
// トのスタブだけ）。このため、このモジュールの読み込み時（＝
// アクションが動くサーバープロセスの起動経路。サーバーのビ
// ルド入口はこのファイルで、ワーカは起動時に一度だけ読み込
// む）に installRecheckLiveVersionResolvers() で組み込みのリ
// ゾルバを登録する：
// - self のクライアント版の軸：このサーバーが配信しているク
//   ライアント資産（client/dist）に、クライアントのビルド時
//   に刻まれる版識別子ファイル（build-id.txt。client/build
//   .mjs が App.tsx の CLIENT_BUILD_ID 定数から生成する）を
//   読む。配信物そのものに刻まれた版を読むため、ソースの定
//   数やサーバー側の定数とはずれ得ない。ファイルが無い（未
//   ビルド）環境では取得できないものとして保留する。
// - 外部環境：環境別の登録が無い場合の既定のリゾルバとして、
//   確認先（destination）の URL から配信物を取得して版識別
//   子を取り出す汎用リゾルバを使う。取り出しは、配信物に版
//   を示す目印（client-build-id の meta タグ／client_build
//   _id の JSON キー／CLIENT_BUILD_ID の代入）がある場合と、
//   確認先と同じ階層の build-id.txt が読める場合に限る。確
//   認先が URL でない・取得に失敗した・目印が無い環境は、従
//   来どおり取得できないものとして保留する（安全側）。
// 環境別の明示登録（テストのスタブを含む）は既定のリゾルバ
// より優先する。
// 再レビュー（修正4分）指摘への対応（subtask 1169、
// 2026-11-23）：
// - 高1（任意の宛先へのアクセス）：既定リゾルバの取得先を、
//   サーバー構成で許可した配信元（origin の許可リスト）に限
//   定した。予定に保存された確認先は入力データであり、http
//   (s) であることだけを根拠にサーバーが任意の宛先へ出て行
//   くことはしない。リダイレクトは自動追従せず、転送先ごと
//   に同じ許可判定をかけ直してから手でたどる。許可リストは
//   モジュール状態として持ち、サーバー構成（起動経路）とテ
//   ストから差し替えられる（setRecheckLiveVersionAllowed
//   Origins）。初期状態は空＝外部への取得は一切しない。
// - 高2（確認先が開けなくても版ファイルだけで掲載でき
//   る）：版識別子ファイル（build-id.txt）へのフォールバッ
//   クは、確認先の文書そのものが正常に取得できた場合に限
//   る。確認先が 404・403・取得失敗の場合は、隣に版ファイ
//   ルがあっても取得できないものとして保留する。フォール
//   バック先は、正常に取得できた文書の最終 URL と同じ階層
//   （＝本人が開いたその配信物と同じ置き場所）のファイルに
//   限るため、そのファイルが同じ配信物の版を示すことが置
//   き場所で対応づく。
// - 中1（self の確認先とローカル資産の対応）：self のクラ
//   イアント版リゾルバを確認先対応にした。確認先が URL な
//   ら、その配信先自身から版を取得する（既定リゾルバと同
//   じ許可リストつき取得）。ラベルなら、このスペース自身を
//   指すと明示的に対応づけられる場合（space.json の name /
//   slug、またはサーバー構成で登録したラベル）に限り、
//   ローカルの配信資産をその確認先の配信物として扱う。対
//   応づけられない確認先ではローカル資産を根拠にしない。
export type RecheckLiveVersionResolver = (
  destination: string,
  ctx?: Ctx,
) => Promise<string | null>;

const recheckLiveVersionResolvers = new Map<
  string,
  RecheckLiveVersionResolver
>();
let recheckSelfClientVersionResolver: RecheckLiveVersionResolver | null =
  null;

export function registerRecheckLiveVersionResolver(
  environment: string,
  resolver: RecheckLiveVersionResolver | null,
): void {
  if (resolver == null)
    recheckLiveVersionResolvers.delete(environment);
  else recheckLiveVersionResolvers.set(environment, resolver);
}

export function registerRecheckSelfClientVersionResolver(
  resolver: RecheckLiveVersionResolver | null,
): void {
  recheckSelfClientVersionResolver = resolver;
}

// 取得先の許可リスト（subtask 1169、高1）：既定リゾルバと
// self の URL 取得が配信物を取りに行く先は、サーバー構成
// で許可した配信元（origin）に限る。許可リストはモジュー
// ル状態として持ち、サーバー構成（起動経路）とテストから
// 差し替える。初期状態は空で、その間は外部への取得を一切
// しない（安全側）。環境別の明示登録リゾルバはサーバー側
// のコードそのものであり、入力データではないため、この許
// 可リストの対象外（従来どおり優先される）。
const recheckLiveVersionAllowedOrigins = new Set<string>();

function normalizeRecheckOrigin(value: string): string | null {
  try {
    const u = new URL(value);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.origin;
  } catch {
    return null;
  }
}

export function setRecheckLiveVersionAllowedOrigins(
  origins: Iterable<string> | null,
): void {
  recheckLiveVersionAllowedOrigins.clear();
  if (origins == null) return;
  for (const o of origins) {
    const n = normalizeRecheckOrigin(o);
    if (n != null) recheckLiveVersionAllowedOrigins.add(n);
  }
}

function isRecheckFetchOriginAllowed(url: URL): boolean {
  return recheckLiveVersionAllowedOrigins.has(url.origin);
}

async function fetchRecheckLiveVersion(
  resolver: RecheckLiveVersionResolver | null,
  destination: string | null,
  ctx?: Ctx,
): Promise<string | null> {
  if (resolver == null || destination == null) return null;
  try {
    const v = await resolver(destination, ctx);
    return typeof v === "string" && v.length > 0 ? v : null;
  } catch {
    return null;
  }
}

// 組み込みリゾルバ（subtask 1167）：起動経路で登録する、実
// 際の配信版を読む実装。どちらも読めなければ null を返し、
// その軸は従来どおり保留になる（安全側）。

// 外部環境の汎用リゾルバの取得期限：確認先の応答が止まって
// も照合全体を止めないよう、1回の取得は5秒で打ち切る。
const RECHECK_LIVE_VERSION_FETCH_TIMEOUT_MS = 5_000;

// 配信物から版識別子を取り出す目印：このボード自身のクライ
// アント資産が build-id.txt と meta タグで版を示すのと同じ
// 形式を、外部の配信物にも求める。
function extractRecheckBuildIdFromDocument(
  text: string,
): string | null {
  const patterns = [
    /<meta[^>]*name=["']client-build-id["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]*content=["']([^"']+)["'][^>]*name=["']client-build-id["']/i,
    /"client_build_id"\s*:\s*"([^"]+)"/,
    /CLIENT_BUILD_ID\s*[:=]\s*["']([^"']+)["']/,
  ];
  for (const pattern of patterns) {
    const m = pattern.exec(text);
    if (m && m[1] != null && m[1].length > 0) return m[1];
  }
  return null;
}

// 許可した配信元だけへの取得（subtask 1169、高1）：確認先
// の文書を、許可リストにある配信元からのみ取得する。リダ
// イレクトは自動追従せず、転送先ごとに同じ許可判定をかけ
// 直してから手でたどる（上限5回）。許可されていない宛先・
// 転送先と、取得失敗（404・403 を含む）はすべて null（取
// 得できない）。制限時間は転送の連鎖全体で1回分とする。
const RECHECK_LIVE_VERSION_MAX_REDIRECTS = 5;

async function fetchRecheckAllowedDocument(
  url: string,
): Promise<{ finalUrl: string; text: string } | null> {
  let current: URL;
  try {
    current = new URL(url);
  } catch {
    return null;
  }
  if (current.protocol !== "http:" && current.protocol !== "https:")
    return null;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    RECHECK_LIVE_VERSION_FETCH_TIMEOUT_MS,
  );
  try {
    for (let hop = 0; ; hop++) {
      if (!isRecheckFetchOriginAllowed(current)) return null;
      const res = await fetch(current.toString(), {
        signal: controller.signal,
        redirect: "manual",
      });
      if (res.status >= 300 && res.status < 400) {
        // 転送本文は読まずに破棄する。
        try {
          await res.body?.cancel();
        } catch {
          // 破棄に失敗しても判定には影響しない。
        }
        const location = res.headers.get("location");
        if (location == null || hop >= RECHECK_LIVE_VERSION_MAX_REDIRECTS)
          return null;
        let next: URL;
        try {
          next = new URL(location, current);
        } catch {
          return null;
        }
        if (next.protocol !== "http:" && next.protocol !== "https:")
          return null;
        current = next;
        continue;
      }
      if (!res.ok) return null;
      return { finalUrl: current.toString(), text: await res.text() };
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// 版識別子ファイル（build-id.txt）の中身の検証：版は空白を
// 含まない1語であること。
function parseRecheckBuildIdStamp(text: string): string | null {
  const v = text.trim();
  return v.length > 0 && !/\s/.test(v) ? v : null;
}

// 外部環境の既定のリゾルバ：確認先が http(s) URL の場合に、
// 許可した配信元からのみ、その URL の配信物を取得して版識
// 別子を取り出す。配信物自体に目印が無ければ、取得できた
// 文書と同じ階層の build-id.txt を読む（subtask 1169、高
// 2：フォールバックは確認先が正常に取得できた場合に限
// る。確認先が開けない状態では、隣の版ファイルだけを根拠
// に掲載しない）。確認先が URL でない・許可されていない・
// 取得に失敗した・目印が無い場合は取得できない（null）。
// 再レビュー（修正5分）指摘への対応（subtask 1171、
// 2026-11-23、中）：版ファイルの取得でも転送をたどるため、
// 取得結果の最終 URL が、確認先に対応する版ファイルの URL
// と一致する場合だけ版を採用する。版ファイルだけが同じ許
// 可済み origin 内の別リリースへ転送された場合は、転送先
// の版をこの確認先の版として扱わず、取得できないものとし
// て保留する（安全側）。方式として最終 URL 照合を選んだ理
// 由は、文書側の取得（許可リスト＋転送先ごとの許可判定）
// の挙動を変えずに、フォールバック先が意図したファイルそ
// のものであることだけを厳密に確かめられるため。
async function defaultRecheckExternalLiveVersionResolver(
  destination: string,
): Promise<string | null> {
  const doc = await fetchRecheckAllowedDocument(destination);
  if (doc == null) return null;
  const v = extractRecheckBuildIdFromDocument(doc.text);
  if (v != null) return v;
  const expectedStampUrl = new URL(
    "build-id.txt",
    doc.finalUrl,
  ).toString();
  const stamp = await fetchRecheckAllowedDocument(expectedStampUrl);
  if (stamp != null && stamp.finalUrl === expectedStampUrl)
    return parseRecheckBuildIdStamp(stamp.text);
  return null;
}

// 環境別の登録が無い外部環境に使う既定のリゾルバ。起動経路
// の install で設定する。
let recheckDefaultLiveVersionResolver: RecheckLiveVersionResolver | null =
  null;

// self の画面確認でローカル資産を根拠にできる確認先ラベ
// ル（subtask 1169、中1）：このスペース自身を指すラベルだ
// けを明示的に対応づけるための登録口。サーバー構成（起動
// 経路）とテストから差し替える。space.json の name / slug
// （このスペース自身の識別）は登録なしでも対応づく。
const recheckSelfClientDestinationLabels = new Set<string>();

export function setRecheckSelfClientDestinationLabels(
  labels: Iterable<string> | null,
): void {
  recheckSelfClientDestinationLabels.clear();
  if (labels == null) return;
  for (const l of labels) recheckSelfClientDestinationLabels.add(l);
}

// このスペース自身の識別（space.json の name / slug）：読
// み取りは初回だけ行い、結果を保持する。アクションコード
// はホストのファイルを読めないため、読み取りは特権ハンド
// ラ（readRecheckSpaceIdentity、ctx.spaceDir 直下の
// space.json を読む）が担う。ctx が無い経路（解決のしよう
// がない呼び出し）では空集合を返し、読めない環境では登録
// 済みラベルだけで対応づける（安全側）。
let recheckOwnSpaceIdentityCache: Promise<ReadonlySet<string>> | null =
  null;
function recheckOwnSpaceIdentity(
  ctx?: Ctx,
): Promise<ReadonlySet<string>> {
  if (ctx == null) return Promise.resolve(new Set<string>());
  if (recheckOwnSpaceIdentityCache == null) {
    recheckOwnSpaceIdentityCache = (async () => {
      const ids = new Set<string>();
      try {
        const identity = await ctx.executePrivileged(
          privileged.readRecheckSpaceIdentity,
          { space_dir: ctx.spaceDir },
        );
        if (identity.name != null) ids.add(identity.name);
        if (identity.slug != null) ids.add(identity.slug);
      } catch {
        // space.json が読めない場合は登録済みラベルだけで対
        // 応づける。
      }
      return ids;
    })();
  }
  return recheckOwnSpaceIdentityCache;
}

// self のクライアント版の組み込みリゾルバ：確認先に対応し
// た配信版を返す（subtask 1169、中1）。
// - 確認先が URL なら、その配信先自身から版を取得する
//   （既定リゾルバと同じ、許可リストつきの取得）。ローカ
//   ル資産が新版でも、確認先が旧版を配信していれば旧版が
//   返り、掲載条件を通らない。
// - 確認先がラベルなら、そのラベルがこのスペース自身を指
//   すと明示的に対応づけられる場合（space.json の name /
//   slug、またはサーバー構成で登録したラベル）に限り、
//   このサーバーが配信しているクライアント資産（client/
//   dist）の版識別子ファイルを読む。読み取りは特権ハンド
//   ラ（readRecheckClientBuildId）がスペースのルート
//   （ctx.spaceDir）直下の client/dist から行うため、ctx
//   の無い経路ではローカル資産を根拠にしない。対応づけら
//   れない確認先でも、取得できないものとする。
async function builtInRecheckSelfClientVersionResolver(
  destination: string,
  ctx?: Ctx,
): Promise<string | null> {
  if (/^https?:\/\//i.test(destination)) {
    return defaultRecheckExternalLiveVersionResolver(destination);
  }
  if (ctx == null) return null;
  const own = await recheckOwnSpaceIdentity(ctx);
  if (
    !recheckSelfClientDestinationLabels.has(destination) &&
    !own.has(destination)
  ) {
    return null;
  }
  try {
    const stamp = await ctx.executePrivileged(
      privileged.readRecheckClientBuildId,
      { space_dir: ctx.spaceDir },
    );
    if (stamp.text == null) return null;
    return parseRecheckBuildIdStamp(stamp.text);
  } catch {
    return null;
  }
}

// 起動経路への接続：組み込みリゾルバを登録する。このモジュ
// ールの読み込み時（サーバープロセスの起動時）に下で一度だ
// け呼ぶ。テストはこの関数を呼び直すことで、スタブで上書き
// した後の稼働時と同じ登録状態を再現できる。
export function installRecheckLiveVersionResolvers(): void {
  recheckDefaultLiveVersionResolver =
    defaultRecheckExternalLiveVersionResolver;
  registerRecheckSelfClientVersionResolver(
    builtInRecheckSelfClientVersionResolver,
  );
}

installRecheckLiveVersionResolvers();

// ひもづけ変更の競合を表すエラーの接頭辞（subtask 1154、中
// 1）：registerWaitingRecheck が、照合に使ったリビジョンと
// 登録時点のリビジョンの不一致を検知した時に投げる。共通照
// 合処理はこの接頭辞で見分け、失敗ではなく保留として扱う。
const RECHECK_EXPECTATION_CHANGED_PREFIX =
  "registerWaitingRecheck: 期待版のひもづけが照合の後に変更されました";
function isRecheckExpectationChangedError(e: unknown): boolean {
  return (
    e instanceof Error &&
    e.message.startsWith(RECHECK_EXPECTATION_CHANGED_PREFIX)
  );
}
type WaitingRecheckProcessResult = {
  outcome: "registered" | "already_registered" | "held";
  request_id: string | null;
  hold_reason: schema.WaitingRecheckHoldReason | null;
  checked_version: string | null;
  checked_at: string;
  detail: string | null;
};

async function recordRecheckCheck(
  ctx: Ctx,
  planId: number,
  holdReason: schema.WaitingRecheckHoldReason | null,
  checkedVersion: string | null,
  checkedClientVersion: string | null,
  now: Date,
  onlyWhilePlanned: boolean,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const conds = [eq(schema.waitingRecheckPlans.id, planId)];
  if (onlyWhilePlanned)
    conds.push(eq(schema.waitingRecheckPlans.state, "planned"));
  await db
    .update(schema.waitingRecheckPlans)
    .set({
      lastCheckedAt: now,
      lastCheckedVersion: checkedVersion,
      lastCheckedClientVersion: checkedClientVersion,
      holdReason,
      updatedAt: now,
    })
    .where(and(...conds));
}

async function processWaitingRecheckPlanCore(
  ctx: Ctx,
  plan: WaitingRecheckPlanRow,
  observations: RecheckObservations,
): Promise<WaitingRecheckProcessResult> {
  const now = new Date();
  const checkedAt = now.toISOString();
  if (plan.state === "registered") {
    return {
      outcome: "already_registered",
      request_id: plan.registeredRequestId ?? null,
      hold_reason: null,
      checked_version: plan.lastCheckedVersion ?? null,
      checked_at: checkedAt,
      detail: null,
    };
  }
  if (!plan.targetEnvironment || !plan.expectedTargetVersion) {
    // 対象版未記録：期待版または対象環境がひもづいていない予定
    // は、照合のしようがないため自動掲載を保留する。
    await recordRecheckCheck(
      ctx,
      plan.id,
      "version_unrecorded",
      null,
      null,
      now,
      true,
    );
    return {
      outcome: "held",
      request_id: null,
      hold_reason: "version_unrecorded",
      checked_version: null,
      checked_at: checkedAt,
      detail:
        "期待版または対象環境が未記録のため、自動掲載を保留しました",
    };
  }
  const isSelf =
    plan.targetEnvironment === schema.WAITING_RECHECK_SELF_ENVIRONMENT;
  // 確認先の必須化（subtask 1158、高2）：観測が必要な予定
  // （外部環境の予定と、self で期待クライアント版がひもづく
  // 予定）では、確認先ラベルが未記録だと観測の確認先を照合
  // できず、古い観測が別の確認先のものか見分けられないため、
  // 掲載に進めず保留する。self のサーバー版だけの予定は観測
  // 自体が不要で、確認先も要らない。
  const needsObservation = !isSelf || plan.expectedClientVersion != null;
  if (needsObservation && !plan.expectedTargetLabel) {
    await recordRecheckCheck(
      ctx,
      plan.id,
      "destination_unrecorded",
      null,
      null,
      now,
      true,
    );
    return {
      outcome: "held",
      request_id: null,
      hold_reason: "destination_unrecorded",
      checked_version: null,
      checked_at: checkedAt,
      detail:
        "確認先が未記録のため、観測の確認先を照合できず自動掲載を保留しました（観測が必要な予定では確認先のひもづけが必須です）",
    };
  }
  // 対象環境の現行版の解決：self は自プロセスの版が常に正。
  // 外部環境は、確認先と観測時刻をひもづけた観測だけを根拠に
  // する（鮮度・確認先を確認できない観測では掲載しない）。
  let current: string | null = null;
  if (isSelf) {
    current = CLIENT_BUILD_ID;
  } else if (observations.current == null) {
    await recordRecheckCheck(ctx, plan.id, "check_error", null, null, now, true);
    return {
      outcome: "held",
      request_id: null,
      hold_reason: "check_error",
      checked_version: null,
      checked_at: checkedAt,
      detail:
        "対象環境の現行版を取得できませんでした（観測が渡されていません）",
    };
  } else {
    const v = validateRecheckObservation(
      observations.current,
      plan.expectedTargetLabel,
      now,
    );
    if (!v.ok) {
      await recordRecheckCheck(
        ctx,
        plan.id,
        "stale_observation",
        observations.current.version,
        null,
        now,
        true,
      );
      return {
        outcome: "held",
        request_id: null,
        hold_reason: "stale_observation",
        checked_version: observations.current.version,
        checked_at: checkedAt,
        detail: v.detail,
      };
    }
    current = observations.current.version;
  }
  if (current !== plan.expectedTargetVersion) {
    const reason: schema.WaitingRecheckHoldReason =
      plan.baselineVersion != null && current !== plan.baselineVersion
        ? "superseded"
        : "not_yet_live";
    await recordRecheckCheck(ctx, plan.id, reason, current, null, now, true);
    return {
      outcome: "held",
      request_id: null,
      hold_reason: reason,
      checked_version: current,
      checked_at: checkedAt,
      detail:
        reason === "superseded"
          ? `現行版「${current}」は期待版「${plan.expectedTargetVersion}」とも、ひもづけ時点の版「${plan.baselineVersion ?? ""}」とも違うため、対象版が差し替わったとみなして発行を保留しました`
          : `現行版「${current}」はまだ期待版「${plan.expectedTargetVersion}」になっていません`,
    };
  }
  // クライアント版の照合（高2）：self で期待クライアント版が
  // ひもづく予定（画面の確認依頼）では、サーバー版が一致して
  // も、確認先で配信中のクライアント版が期待と一致するまで
  // 掲載しない。観測はサーバー版の軸と同じく、確認先と観測
  // 時刻をひもづけた新鮮なものだけを根拠にする。
  let checkedClientVersion: string | null = null;
  if (isSelf && plan.expectedClientVersion != null) {
    if (observations.client == null) {
      await recordRecheckCheck(
        ctx,
        plan.id,
        "check_error",
        current,
        null,
        now,
        true,
      );
      return {
        outcome: "held",
        request_id: null,
        hold_reason: "check_error",
        checked_version: current,
        checked_at: checkedAt,
        detail:
          "配信中のクライアント版の観測が渡されていないため、画面の確認先で対象版が開けることを確かめられませんでした",
      };
    }
    const v = validateRecheckObservation(
      observations.client,
      plan.expectedTargetLabel,
      now,
    );
    if (!v.ok) {
      await recordRecheckCheck(
        ctx,
        plan.id,
        "stale_observation",
        current,
        observations.client.version,
        now,
        true,
      );
      return {
        outcome: "held",
        request_id: null,
        hold_reason: "stale_observation",
        checked_version: current,
        checked_at: checkedAt,
        detail: v.detail,
      };
    }
    checkedClientVersion = observations.client.version;
    if (checkedClientVersion !== plan.expectedClientVersion) {
      const reason: schema.WaitingRecheckHoldReason =
        plan.baselineClientVersion != null &&
        checkedClientVersion !== plan.baselineClientVersion
          ? "superseded"
          : "not_yet_live";
      await recordRecheckCheck(
        ctx,
        plan.id,
        reason,
        current,
        checkedClientVersion,
        now,
        true,
      );
      return {
        outcome: "held",
        request_id: null,
        hold_reason: reason,
        checked_version: current,
        checked_at: checkedAt,
        detail:
          reason === "superseded"
            ? `配信中のクライアント版「${checkedClientVersion}」は期待クライアント版「${plan.expectedClientVersion}」とも、ひもづけ時点のクライアント版「${plan.baselineClientVersion ?? ""}」とも違うため、対象版が差し替わったとみなして発行を保留しました`
            : `配信中のクライアント版「${checkedClientVersion}」はまだ期待クライアント版「${plan.expectedClientVersion}」になっていません（サーバー版は一致しています）`,
      };
    }
  }
  // 登録直前のサーバー側取得（subtask 1164、再々レビュー
  // 高）：照合を通った軸は、登録へ進む直前に、このサーバー
  // プロセス自身が取得した現在の配信版でもう一度確かめる。
  // 呼び出し側の観測は照合の入力ではあっても掲載の決定打に
  // はならない：切り替え前に取得した一致観測を再利用して渡
  // しても、登録直前にサーバーが取得した現在の配信が別版な
  // ら、旧版の依頼は掲載されない。取得方法がサーバーに登録
  // されていない軸は、観測だけでは掲載せず保留する。self
  // のサーバー版の軸は、自プロセスの CLIENT_BUILD_ID が取
  // 得結果そのもの（この場で読み直す）。
  type LiveAxis = {
    isClientAxis: boolean;
    expected: string;
    baseline: string | null;
    live: string | null;
  };
  const liveAxes: LiveAxis[] = [
    {
      isClientAxis: false,
      expected: plan.expectedTargetVersion,
      baseline: plan.baselineVersion,
      live: isSelf
        ? CLIENT_BUILD_ID
        : await fetchRecheckLiveVersion(
            recheckLiveVersionResolvers.get(plan.targetEnvironment) ??
              recheckDefaultLiveVersionResolver,
            plan.expectedTargetLabel,
            ctx,
          ),
    },
  ];
  if (isSelf && plan.expectedClientVersion != null) {
    liveAxes.push({
      isClientAxis: true,
      expected: plan.expectedClientVersion,
      baseline: plan.baselineClientVersion,
      live: await fetchRecheckLiveVersion(
        recheckSelfClientVersionResolver,
        plan.expectedTargetLabel,
        ctx,
      ),
    });
  }
  for (const axis of liveAxes) {
    if (axis.live == null) {
      await recordRecheckCheck(
        ctx,
        plan.id,
        "live_version_unresolvable",
        current,
        checkedClientVersion,
        now,
        true,
      );
      return {
        outcome: "held",
        request_id: null,
        hold_reason: "live_version_unresolvable",
        checked_version: current,
        checked_at: checkedAt,
        detail: axis.isClientAxis
          ? "登録直前にサーバー側で配信中のクライアント版を取得できなかったため、呼び出し側の観測だけでは掲載しませんでした"
          : "登録直前にサーバー側で対象環境の現行版を取得できなかったため、呼び出し側の観測だけでは掲載しませんでした",
      };
    }
    if (axis.live !== axis.expected) {
      const reason: schema.WaitingRecheckHoldReason =
        axis.baseline != null && axis.live !== axis.baseline
          ? "superseded"
          : "not_yet_live";
      await recordRecheckCheck(
        ctx,
        plan.id,
        reason,
        axis.isClientAxis ? current : axis.live,
        axis.isClientAxis ? axis.live : checkedClientVersion,
        now,
        true,
      );
      return {
        outcome: "held",
        request_id: null,
        hold_reason: reason,
        checked_version: axis.isClientAxis ? current : axis.live,
        checked_at: checkedAt,
        detail:
          reason === "superseded"
            ? `照合の後に確認先の配信版が「${axis.live}」へ変わっていたため、期待版「${axis.expected}」の依頼は掲載しませんでした（対象版が差し替わったとみなします）`
            : `照合の後に確認先の配信版が「${axis.live}」になっていたため、期待版「${axis.expected}」の依頼は掲載しませんでした`,
      };
    }
    // 一致：その軸の「照合した版」は、サーバーが登録直前に
    // 取得した現在の配信版として記録し直す。
    if (axis.isClientAxis) checkedClientVersion = axis.live;
    else current = axis.live;
  }
  // 許可：登録の直前の照合で、予定した版が今開けることを確認
  // した。1047 の登録処理を、予定にひもづけたペイロードで呼ぶ
  // （対象サブタスクは登録時の指定を省略し、予定のひもづけに
  // フォールバックさせる）。照合に使ったリビジョンを渡し、
  // 照合の後にひもづけが変更されていたら登録させない（中1）。
  let registered: { request_id: string; already_registered: boolean };
  try {
    registered = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: plan.itemId,
      plan_id: plan.id,
      target_version: plan.expectedTargetVersion,
      target_label: plan.expectedTargetLabel ?? undefined,
      instruction: plan.expectedInstruction ?? undefined,
      prerequisites: plan.expectedPrerequisites ?? undefined,
      done_criteria: plan.expectedDoneCriteria ?? undefined,
      expected_plan_revision: plan.expectationRevision,
    });
  } catch (e) {
    if (isRecheckExpectationChangedError(e)) {
      // 照合の後にひもづけが変更された：この照合の結果では登
      // 録せず、保留として記録する（次回の照合が新しいひもづ
      // けで判定し直す）。失敗ではないので呼び出し側へは投げ
      // ない。
      await recordRecheckCheck(
        ctx,
        plan.id,
        "expectation_changed",
        current,
        checkedClientVersion,
        now,
        true,
      );
      return {
        outcome: "held",
        request_id: null,
        hold_reason: "expectation_changed",
        checked_version: current,
        checked_at: checkedAt,
        detail:
          "照合の後に期待版のひもづけが変更されたため、この照合では登録しませんでした（次回の照合で新しいひもづけで判定し直します）",
      };
    }
    // 登録の失敗は一時エラーとして記録し、予定は登録待ちのまま
    // 残す（定期照合が再試行する）。呼び出し側には失敗を伝える。
    await recordRecheckCheck(
      ctx,
      plan.id,
      "check_error",
      current,
      checkedClientVersion,
      now,
      true,
    );
    throw e;
  }
  await recordRecheckCheck(
    ctx,
    plan.id,
    null,
    current,
    checkedClientVersion,
    now,
    false,
  );
  return {
    outcome: registered.already_registered
      ? "already_registered"
      : "registered",
    request_id: registered.request_id,
    hold_reason: null,
    checked_version: current,
    checked_at: checkedAt,
    detail: null,
  };
}

// 反映サブタスクの完了からの即時起動（subtask 1154、高1）：
// updateSubtask の完了遷移が確定した時に、そのサブタスクへ
// ひもづく（deploy_subtask_id）planned な予定の共通照合を走
// らせる。完了の記録がそのまま起動になるため、完了フローが
// 別途 processWaitingRecheckPlan を呼ばなくても掲載まで進む。
// 観測は渡せない（完了の記録の場に観測者はいない）ため、self
// のサーバー版の軸だけで判定でき、外部環境と self のクライ
// アント版の軸は観測なしとして保留になる（定期照合が観測を
// 持って拾う）。照合の失敗で完了の記録自体を失敗にはしない：
// 共通処理が照合状態を予定へ記録済みで、定期照合が再試行する。
async function processRecheckPlansForCompletedSubtask(
  ctx: Ctx,
  subtaskId: number,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const plans = await db
    .select()
    .from(schema.waitingRecheckPlans)
    .where(
      and(
        eq(schema.waitingRecheckPlans.deploySubtaskId, subtaskId),
        eq(schema.waitingRecheckPlans.state, "planned"),
      ),
    )
    .orderBy(schema.waitingRecheckPlans.id);
  for (const plan of plans) {
    try {
      await processWaitingRecheckPlanCore(ctx, plan, {});
    } catch {
      // 照合状態は共通処理が予定へ記録済み。ここでは握りつぶし、
      // 完了の保存を成功として返す（定期照合が再試行する）。
    }
  }
}

// 未解決（open）の確認依頼を案件ID→レコードで引く Map を作る。
// 一覧系のアクションが holdRows と同じ流儀で1回だけ読み、案件
// ごとの表示形に流し込む。open は案件に最大1件（現在の依頼IDと
// 一致するものだけが open でいられる）だが、万一複数あれば
// 新しい方を採る。
async function loadOpenWaitingRequests(
  ctx: Ctx,
): Promise<Map<number, WaitingRequestRow>> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.waitingRequests)
    .where(eq(schema.waitingRequests.state, "open"))
    .orderBy(asc(schema.waitingRequests.id));
  const map = new Map<number, WaitingRequestRow>();
  for (const r of rows) map.set(r.itemId, r);
  return map;
}

// 手動のキュー除外（item 178 実装ステップ4）：除外中の案件IDの
// 集合を読む。一覧系のアクションが holdRows と同じ流儀で1回
// だけ読み、案件ごとの表示形に流し込む。
async function loadQueueExcludedIds(ctx: Ctx): Promise<Set<number>> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select({ itemId: schema.queueExclusions.itemId })
    .from(schema.queueExclusions);
  return new Set(rows.map((r) => r.itemId));
}

// 自動掃除の待避（item 178 実装ステップ5、subtask 873、
// 2026-11-21、migration 0048）：掃除でキューから外された案件の
// 待避レコードを案件ID→表示形で引く Map を作る。待避中は
// items.rank が NULL で、元の順位は held_rank に残る。
// restore_pending が立っていれば「順位の復帰待ち」。
async function loadQueueCleanupHolds(
  ctx: Ctx,
): Promise<Map<number, QueueCleanupHold>> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.queueCleanupHolds);
  const map = new Map<number, QueueCleanupHold>();
  for (const r of rows) map.set(r.itemId, toQueueCleanupHold(r));
  return map;
}

// 順位の復帰待ちの統合判定（2026-11-21、第6回再審査 中1）：
// 復帰待ちは対応待ち側（waiting_queue_holds）と自動掃除側
// （queue_cleanup_holds）の両方に立つ。サーバーの着手計画
// （restorePendingExistsSql）は両方を見るのに、表示側の
// rank_restore_pending は対応待ち側だけから計算していたため、
// 掃除側の復帰待ちの案件に「先頭側に入れて着手する」と案内
// してしまう食い違いがあった。一覧・サマリーの表示はこの
// ヘルパーで着手計画と同じ判定を使う。
async function loadRestorePendingIds(ctx: Ctx): Promise<Set<number>> {
  const db = ctx.db<typeof schema>();
  const ids = new Set<number>();
  const waitingRows = await db
    .select({
      itemId: schema.waitingQueueHolds.itemId,
      restorePending: schema.waitingQueueHolds.restorePending,
    })
    .from(schema.waitingQueueHolds);
  for (const h of waitingRows) {
    if (h.restorePending !== 0) ids.add(h.itemId);
  }
  const cleanupRows = await db
    .select({
      itemId: schema.queueCleanupHolds.itemId,
      restorePending: schema.queueCleanupHolds.restorePending,
    })
    .from(schema.queueCleanupHolds);
  for (const h of cleanupRows) {
    if (h.restorePending !== 0) ids.add(h.itemId);
  }
  return ids;
}

// 依頼のライフサイクル表示（item 178 実装ステップ2、subtask 875、
// 2026-11-21）：最新（最後に生まれた）依頼レコードを案件ごとに
// 引く。表示の段階は構造化レコードだけから決める：
// - open → 応答待ち（awaiting_response）。受付時刻は created_at。
// - resolved で、解決操作の引き継ぎ台帳（waiting_done_deliveries
//   ／waiting_redo_deliveries）がまだ delivered になっていない
//   → 処理中（processing）。応答は確定済みだが、後続処理
//   （済みなら後始末、やり直しなら修正の開始）がまだ届いて
//   いない状態。
// - resolved で引き継ぎが届いた、または closed（応答なしに
//   終了）→ 完了（completed）。
// 依頼レコードが1件も無い案件は null（ライフサイクル表示なし）。
const waitingLifecycleShape = z.object({
  stage: z.enum(["awaiting_response", "processing", "completed"]),
  request_id: z.string(),
  kind: z.string(),
  created_at: z.string(),
  resolved_at: z.string().nullable(),
  // "done"（済み）／"redo"（やり直し）。closed では null。
  resolved_kind: z.string().nullable(),
  // 解決した応答の操作ID（item 139 subtask 1779、2026-11-29）：
  // 「応答を取り消す」（revertWaitingResponse）の対象指定に使う。
  // resolved のときだけ非 null（closed・open では null）。
  resolved_operation_id: z.string().nullable(),
});

type WaitingLifecycle = z.infer<typeof waitingLifecycleShape>;

async function loadLatestWaitingRequests(
  ctx: Ctx,
): Promise<Map<number, WaitingRequestRow>> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.waitingRequests)
    .orderBy(asc(schema.waitingRequests.id));
  const map = new Map<number, WaitingRequestRow>();
  // id 昇順に読んで上書きすれば、案件ごとの最新レコードが残る。
  for (const r of rows) map.set(r.itemId, r);
  return map;
}

// 応答の引き継ぎがまだ届いていない操作IDの集合。「処理中」の
// 判定に使う。台帳の終端は delivered だけなので、それ以外
// （pending／claimed／failed）は未処理として数える。
async function loadUnprocessedWaitingOperationIds(
  ctx: Ctx,
): Promise<Set<string>> {
  const db = ctx.db<typeof schema>();
  const ids = new Set<string>();
  const doneRows = await db
    .select({ operationId: schema.waitingDoneDeliveries.operationId })
    .from(schema.waitingDoneDeliveries)
    .where(ne(schema.waitingDoneDeliveries.status, "delivered"));
  for (const r of doneRows) ids.add(r.operationId);
  const redoRows = await db
    .select({ operationId: schema.waitingRedoDeliveries.operationId })
    .from(schema.waitingRedoDeliveries)
    .where(ne(schema.waitingRedoDeliveries.status, "delivered"));
  for (const r of redoRows) ids.add(r.operationId);
  return ids;
}

function toWaitingLifecycle(
  latest: WaitingRequestRow,
  unprocessedOperationIds: Set<string>,
): WaitingLifecycle {
  const stage: WaitingLifecycle["stage"] =
    latest.state === "open"
      ? "awaiting_response"
      : latest.state === "resolved" &&
          latest.resolvedOperationId != null &&
          unprocessedOperationIds.has(latest.resolvedOperationId)
        ? "processing"
        : "completed";
  return {
    stage,
    request_id: latest.requestId,
    kind: latest.kind,
    created_at: latest.createdAt.toISOString(),
    resolved_at: latest.resolvedAt
      ? latest.resolvedAt.toISOString()
      : null,
    resolved_kind: latest.resolvedKind ?? null,
    resolved_operation_id: latest.resolvedOperationId ?? null,
  };
}


// 作業可能性判定（item 178 実装ステップ3、subtask 872、
// 2026-11-21、813の設計）：サブタスクを「今すぐ着手可能
// （startable）」「未来予定（future）」「対応待ち／外部ブロック中
// （blocked）」「完了（done）」の4分類に、サーバー側で判定する。
// 判定は構造化フィールドだけから行い、タイトル・状態メモ・
// 次ステップ等の自由文からは一切推測しない。使用フィールドは
// 次のとおり：
// - done（完了フラグ）
// - waiting_role（"confirmation" は本人の確認待ち）
// - people（担当。区切り「、」「・」で分割し「ひろむ」を含めば
//   本人の対応待ち）
// - 親案件の status（"結果待ち" は相手先の結果待ち＝外部
//   ブロック。ただし waiting_role="parallel" のサブタスクは
//   回答・結果を待たずに進められる明示指定なので対象外。
//   "対応待ち" の案件では、confirmation でも本人の担当でも
//   ないサブタスクは migration 0040 以来「回答なしで進められる
//   作業」として扱われてきたため、ステータスだけではブロック
//   しない）
// - est_start_at（サブタスク自身と親案件の開始予定。未来なら
//   未来予定）
// - start_at（実績開始。未来の値は予定として保存されない設計
//   だが、旧データ等で未来なら未来予定として扱う）
// 前提条件（サブタスク間の依存）はスキーマに構造化フィールドが
// 存在しないため、判定材料は無い（無いことを根拠に「前提待ち」
// とはしない）。分類の優先順は done → blocked → future →
// startable：未来予定でも本人の確認・担当が要るものは、開始日に
// なっても本人が要るので blocked を先に立てる。
// このステップでは分類と判定の提供までで、順位の自動変更
// （キューからの自動掃除）はしない（ステップ5の範囲）。
const subtaskAvailabilityShape = z.object({
  id: z.number(),
  category: z.enum(["startable", "future", "blocked", "done"]),
  // 分類の根拠（どのフィールドで判定したか）：
  // done=完了フラグ／confirmation_role=waiting_role が
  // confirmation／user_assignee=担当に本人を含む／
  // item_result_waiting=親案件が結果待ち（parallel 指定は除く）
  // ／future_est_start=開始予定（自身または親案件）が未来／
  // future_start=開始日時が未来／already_started=開始済みで
  // 進行中／paused=計画的に中断中で「次に着手」の対象ではない
  // （第5回再審査 中2：work_availability が paused_at を見る）
  // ／ready=上記のどれにも当たらず着手可能。
  reason: z.enum([
    "done",
    "confirmation_role",
    "user_assignee",
    "item_result_waiting",
    "future_est_start",
    "future_start",
    "already_started",
    "paused",
    "ready",
  ]),
});

const workAvailabilityShape = z.object({
  // 今すぐ着手可能なサブタスクが1件以上あるか。
  has_startable: z.boolean(),
  // 未完了が未来予定だけで、着手可能もブロック中も無い
  // （＝この案件は今すぐのキュー対象ではない）。
  only_future: z.boolean(),
  open_count: z.number(),
  startable_count: z.number(),
  future_count: z.number(),
  blocked_count: z.number(),
  done_count: z.number(),
  subtasks: z.array(subtaskAvailabilityShape),
});

type SubtaskAvailability = z.infer<typeof subtaskAvailabilityShape>;
type WorkAvailability = z.infer<typeof workAvailabilityShape>;

function peopleIncludesUser(people: string | null): boolean {
  if (!people) return false;
  return people
    .split(/[、・]/)
    .map((p) => p.trim())
    .includes("ひろむ");
}

function classifySubtaskAvailability(args: {
  itemStatus: string | null;
  itemEstStartAt: string | null;
  sub: SubtaskRow;
  nowMs: number;
}): SubtaskAvailability {
  const { sub } = args;
  if (sub.done !== 0)
    return { id: sub.id, category: "done", reason: "done" };
  // 第5回再審査 中2：中断中（paused_at あり）は開始済みでも着手
  // 可能には数えない。「次に着手」の候補・印は ready だけが根拠
  // だが、has_startable まで開始済みで立ってしまうと、止まって
  // いる作業しかない案件が着手可能に見えてしまう。
  if (sub.pausedAt != null)
    return { id: sub.id, category: "blocked", reason: "paused" };
  if (sub.waitingRole === "confirmation")
    return { id: sub.id, category: "blocked", reason: "confirmation_role" };
  if (peopleIncludesUser(sub.people))
    return { id: sub.id, category: "blocked", reason: "user_assignee" };
  if (args.itemStatus === "結果待ち" && sub.waitingRole !== "parallel")
    return {
      id: sub.id,
      category: "blocked",
      reason: "item_result_waiting",
    };
  const itemEstStartMs = parseNaiveMs(args.itemEstStartAt);
  if (itemEstStartMs != null && itemEstStartMs > args.nowMs)
    return { id: sub.id, category: "future", reason: "future_est_start" };
  const estStartMs = parseNaiveMs(sub.estStartAt);
  if (estStartMs != null && estStartMs > args.nowMs)
    return { id: sub.id, category: "future", reason: "future_est_start" };
  const startMs = parseNaiveMs(sub.startAt);
  if (startMs != null && startMs > args.nowMs)
    return { id: sub.id, category: "future", reason: "future_start" };
  if (startMs != null)
    return { id: sub.id, category: "startable", reason: "already_started" };
  return { id: sub.id, category: "startable", reason: "ready" };
}

function computeWorkAvailability(args: {
  itemStatus: string | null;
  itemEstStartAt: string | null;
  subs: SubtaskRow[];
  nowMs: number;
}): WorkAvailability {
  const subtasks = args.subs.map((sub) =>
    classifySubtaskAvailability({
      itemStatus: args.itemStatus,
      itemEstStartAt: args.itemEstStartAt,
      sub,
      nowMs: args.nowMs,
    }),
  );
  const count = (c: SubtaskAvailability["category"]) =>
    subtasks.filter((s) => s.category === c).length;
  const open = count("startable") + count("future") + count("blocked");
  return {
    has_startable: count("startable") > 0,
    only_future:
      open > 0 && count("future") === open,
    open_count: open,
    startable_count: count("startable"),
    future_count: count("future"),
    blocked_count: count("blocked"),
    done_count: count("done"),
    subtasks,
  };
}

// 宿題の着手可能時刻（homework_ready_at）の維持（item 139
// subtask 1019、2026-11-22、Codex先生の設計相談の導入ステップ1）：
// サブタスクの書き込み（createSubtask / updateSubtask）が確定した
// 後に呼び、保存後の状態を既存の4分類で判定し直して ready_at を
// そろえる。規則：
// - 宿題で、分類が startable の間だけ値を持つ。値が無ければ「いま
//   着手可能になった」として現在時刻を記録し、既にある値は保持
//   する（着手可能になった時刻は最初の1回だけが意味を持つ）。
// - 宿題でない・完了・blocked・future のいずれかなら null に戻す。
// 時間の経過だけで startable になった行は書き込みが無いため、こ
// こでは拾えない。その場合の実効値は読み取り側
// （homeworkEffectiveReadyAt）が補う。更新は帳簿付けだけなので
// updated_at / content_updated_at は進めない（「確認が必要」の
// 鮮度判定に影響させない）。
//
// レビュー指摘の修正（中2・中3、2026-11-22）：
// - 中2：保存値が無いまま時間の経過だけで startable になっていた
//   行を編集すると、従来は NULL が編集時刻で埋まり、着手可能に
//   なった時刻が後ろへずれていた。呼び出し側が保存前の状態
//   （before）を渡した場合、その状態でも startable だった行は
//   保存前の実効時刻（homeworkEffectiveReadyAt）を保持し、保存
//   自体が遷移の原因（再開・ゲート解除・親の状態変更など）の行
//   だけを現在時刻で記録する。
// - 中3：親案件のステータス・開始予定の変更では子の書き込みが起
//   きないため、従来は保存値が残ったまま復活していた。
//   updateItem が maintainHomeworkReadyAtForItemChildren 経由で
//   配下の宿題へも維持を伝える（before の親は変更前の値）。
//
// 再レビュー指摘の修正（中2・中3・中4、2026-11-22、subtask 1112）：
// - 中2（指定時刻）：時刻の保持は「保存前も宿題フラグが有効だっ
//   た行」に限る。初めて宿題に指定された行（オフ→オンの再指定
//   を含む）は、候補になったのは指定の瞬間なので現在時刻を記
//   録する（作成時刻や開始ゲートへさかのぼらない）。
// - 中3（伝播の共有）：親の分類条件（status / est_start_at）を
//   変える書き込みは updateItem だけではない。expandItemToSubtasks
//   が親の est_start_at を前倒しする経路でも、変更前の親を
//   before として配下の宿題へ維持を伝える。その他の経路（順位
//   の付け外し・並べ替え等）は分類条件を変えないため対象外。
// - 中4（競合照合）：維持の UPDATE は子の状態スナップショット
//   と親の分類条件を書き込み条件に含め、0件なら最新状態から
//   計算し直す（上限3回）。
//
// 再々レビュー指摘の修正（中2、2026-11-23、subtask 1119）：
// - before は「呼び出し側の保存が作った版」にひもづける。呼び
//   出し側は保存直後の行の write_token（savedWriteToken）を渡
//   し、維持の読み取り時点でトークンが変わっていたら（別操作
//   が保存後に行を進めている）、before はその版のものではな
//   いので新規指定・保持の判定に使わない。従来は再試行で最新
//   行を読み直しても古い before から newlyFlagged を再び真と
//   判定し、後続操作（宿題の外し→再指定）が保存した
//   homework_ready_at を再計算時刻で上書きできた。あわせて維
//   持 UPDATE の照合条件に write_token も加え、読み取り後の
//   あらゆる書き込みで条件が外れて再計算へ回るようにする。
//
// レビュー4回目指摘の修正（中、2026-11-23、subtask 1122）：
// - savedWriteToken の出どころを、保存確定後の別 SELECT によ
//   る読み直しから、保存を確定した文自身の RETURNING へ変え
//   た。読み直しでは、確定から取得までの間に操作Bが割り込む
//   とBのトークンを自分の保存結果として取り込んでしまい、
//   トークンが一致して古い before が使われ、Bが確定した時刻
//   を上書きできた。通常経路は新しい write_token を明示的に
//   書いて RETURNING で受け取り（明示的に書くため migration
//   0029 のトリガーは発火しない）、着手バッチ経路は試行トー
//   クンを書いて RETURNING で受け取る。
//
// レビュー5回目指摘の修正（中、2026-11-23、subtask 1127）：
// - 新規指定時の時刻は、維持処理ではなく指定する保存自身が
//   フラグと同じ書き込みで確定させる（updateSubtask の patch
//   構築側で、保存後の行が startable なら homework_ready_at
//   に指定時刻を入れる）。フラグだけが先に確定すると、維持
//   が走るまでの間に割り込んだ別操作（タイトルだけの編集な
//   ど）が「保存前から宿題で着手可能、保存時刻は未設定」と
//   読んで、作成時刻や開始ゲートから導出した古い時刻を保存
//   し、指定側の維持はトークンの前進で before を捨てるた
//   め、その古い時刻が残ってしまっていた。
//
// レビュー6回目指摘の修正（中、2026-11-23、subtask 1133）：
// - 1127 の同時確定は、保存前スナップショットの親条件で分類
//   した結果を patch に入れる。読み取りの後に親の状態が変
//   わると（操作Aが親を結果待ちと読んだ後、子の保存前に操作
//   Bが結果待ちを解除するケース）、Aは古い親状態で「着手可
//   能でない」と判定したまま、子の照合が一致すればフラグだ
//   けを確定できた。解除時点では子はまだ宿題でないため親側
//   の維持対象にも入らず、フラグ確定からAの維持までの間に
//   割り込んだタイトルだけの編集が、作成時刻などから導出し
//   た古い時刻を保存できた。そこで新規指定の保存では、時刻
//   の判定に使った親の status と est_start_at も書き込み条
//   件に含める（updateSubtask の casConditions 側）。変化し
//   ていれば書き込みは0行になり、保存は読み直し・再判定に
//   回る。再試行では新しい親状態で分類し直すため、着手可能
//   なら指定時刻がフラグと同じ書き込みで確定する。
// null 安全な等値条件（値が null なら IS NULL、そうでなければ
// 等値）。維持書き込みの競合照合（再レビュー 中4）に使う。
function eqOrNull<T>(column: T, value: string | number | null) {
  return value == null
    ? isNull(column as never)
    : eq(column as never, value as never);
}

async function maintainHomeworkReadyAt(
  ctx: Ctx,
  subtaskId: number,
  before?: {
    sub: SubtaskRow;
    itemStatus: string | null;
    itemEstStartAt: string | null;
    // 呼び出し側の保存が作った版の write_token（再々レビュー
    // 中2、subtask 1119）。渡された場合、維持の読み取り時点で
    // 行のトークンがこれと違う＝保存後に別操作が行を進めた、
    // ということなので、before は判定に使わない。
    savedWriteToken?: string | null;
  },
): Promise<void> {
  const db = ctx.db<typeof schema>();
  // 再レビュー指摘の修正（中4）：維持の書き込みは「読み取った子
  // の状態スナップショット（分類に効く列と、置き換える
  // homeworkReadyAt 自身）と親の分類条件（status /
  // est_start_at）が、書き込み時点でも一致すること」を条件にす
  // る。読み直しと書き込みの間に別操作（中断・再開、親の結果待
  // ちの出入り、ゲートの移動など）が入ると条件が外れて0件にな
  // るため、その場合は最新状態を読み直して計算からやり直す
  // （上限3回）。上限を超えたら帳簿付けは諦める（次の書き込み
  // か読み取り側の導出でそろう。利用者の保存自体は失敗させな
  // い）。
  const MAX_MAINTAIN_ATTEMPTS = 3;
  for (let attempt = 0; attempt < MAX_MAINTAIN_ATTEMPTS; attempt++) {
    const rows = await db
      .select()
      .from(schema.subtasks)
      .where(eq(schema.subtasks.id, subtaskId))
      .limit(1);
    const sub = rows[0];
    if (!sub) return;
    const itemRows = await db
      .select({
        status: schema.items.status,
        estStartAt: schema.items.estStartAt,
      })
      .from(schema.items)
      .where(eq(schema.items.id, sub.itemId))
      .limit(1);
    const item = itemRows[0];
    const now = new Date();
    const nowMs = parseNaiveMs(tokyoNowNaive(now)) ?? now.getTime();
    const availability = classifySubtaskAvailability({
      itemStatus: item?.status ?? null,
      itemEstStartAt: item?.estStartAt ?? null,
      sub,
      nowMs,
    });
    // 再々レビュー指摘の修正（中2、subtask 1119）：before は呼
    // び出し側の保存が作った版にひもづける。保存直後のトーク
    // ン（savedWriteToken）と現在の行のトークンが違う場合、
    // 保存後に別操作（宿題の外し→再指定など）が行を進めてお
    // り、before はもうこの行の保存前ではない。その場合は
    // before を判定に使わず、最新行の状態だけで決める（保存
    // 済みの homework_ready_at があれば保持の分岐が拾う）。
    const effectiveBefore =
      before != null &&
      before.savedWriteToken !== undefined &&
      (sub.writeToken ?? null) !== (before.savedWriteToken ?? null)
        ? undefined
        : before;
    let next: string | null = null;
    if (sub.isHomework !== 0 && availability.category === "startable") {
      // 再レビュー指摘の修正（中2）：今回の保存で初めて宿題に指
      // 定された行（保存前は宿題フラグが無効）は、保存前の実効
      // 時刻を保持しない。宿題候補になったのは指定された瞬間な
      // ので、その時点を記録する（通常タスクとして作られた時刻
      // や開始ゲートへさかのぼらない）。オフ→オンの再指定も同
      // じ扱い。
      const newlyFlagged =
        effectiveBefore != null &&
        effectiveBefore.sub.isHomework === 0 &&
        effectiveBefore.sub.id === sub.id;
      if (newlyFlagged) {
        next = tokyoNowNaive(now);
      } else if (sub.homeworkReadyAt) {
        next = sub.homeworkReadyAt;
      } else {
        // 保存値が無いのに startable：保存前から startable だった
        // （時間の経過だけで到達していた）なら保存前の実効時刻を
        // 保持し、保存が遷移の原因なら現在時刻を記録する（中2）。
        // 保持は保存前も宿題フラグが有効だった行に限る（再レ
        // ビュー 中2：newlyFlagged は上で分岐済み）。
        let preserved: string | null = null;
        if (effectiveBefore && effectiveBefore.sub.isHomework !== 0) {
          const beforeAvailability = classifySubtaskAvailability({
            itemStatus: effectiveBefore.itemStatus,
            itemEstStartAt: effectiveBefore.itemEstStartAt,
            sub: effectiveBefore.sub,
            nowMs,
          });
          if (beforeAvailability.category === "startable") {
            preserved = homeworkEffectiveReadyAt({
              sub: effectiveBefore.sub,
              itemEstStartAt: effectiveBefore.itemEstStartAt,
              availability: beforeAvailability,
            });
          }
        }
        next = preserved ?? tokyoNowNaive(now);
      }
    }
    if (next === (sub.homeworkReadyAt ?? null)) return;
    const updated = await db
      .update(schema.subtasks)
      .set({ homeworkReadyAt: next })
      .where(
        and(
          eq(schema.subtasks.id, subtaskId),
          // 子の版：分類に効く列と置き換え対象の現在値が、読み
          // 取ったスナップショットのままであること。
          eq(schema.subtasks.isHomework, sub.isHomework),
          eq(schema.subtasks.done, sub.done),
          eqOrNull(schema.subtasks.pausedAt, sub.pausedAt),
          eqOrNull(schema.subtasks.waitingRole, sub.waitingRole),
          eqOrNull(schema.subtasks.people, sub.people),
          eqOrNull(schema.subtasks.estStartAt, sub.estStartAt),
          eqOrNull(schema.subtasks.startAt, sub.startAt),
          eqOrNull(schema.subtasks.homeworkReadyAt, sub.homeworkReadyAt),
          // 行の版そのもの（再々レビュー 中2、subtask 1119）：
          // 分類に効く列が同値でも、別操作が書き込んでいれば
          // トークンが進んでいるので条件が外れる。
          eqOrNull(schema.subtasks.writeToken, sub.writeToken),
          // 親の分類条件：読み取った時点の status /
          // est_start_at のままであること（SQLite の IS は
          // null 安全な等値）。
          sql`EXISTS (SELECT 1 FROM ${schema.items} WHERE ${schema.items.id} = ${sub.itemId} AND ${schema.items.status} IS ${item?.status ?? null} AND ${schema.items.estStartAt} IS ${item?.estStartAt ?? null})`,
        ),
      )
      .returning({ id: schema.subtasks.id });
    if (updated.length > 0) return;
    // 0件＝読み取り後に別操作が状態を進めた。最新状態で計算し
    // 直す（次の周回）。
  }
}

// 親案件の変更（ステータス・開始予定）に配下の宿題の着手可能時刻
// を追随させる（中3）：子の行自体は親の更新では変わらないので、
// before の子には現在の行、before の親には変更前の値を渡す。分類
// が関わる親の変更（結果待ちの出入り・開始予定ゲートの移動）で
// 子の ready_at が下り／立て直される。
async function maintainHomeworkReadyAtForItemChildren(
  ctx: Ctx,
  itemId: number,
  beforeItem: {
    itemStatus: string | null;
    itemEstStartAt: string | null;
  },
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.subtasks)
    .where(
      and(
        eq(schema.subtasks.itemId, itemId),
        eq(schema.subtasks.isHomework, 1),
      ),
    );
  for (const sub of rows) {
    await maintainHomeworkReadyAt(ctx, sub.id, {
      sub,
      itemStatus: beforeItem.itemStatus,
      itemEstStartAt: beforeItem.itemEstStartAt,
      // この読み取り時点の行の版に before をひもづける（再々
      // レビュー 中2、subtask 1119）。維持までの間に別操作が
      // 子を書き換えたら、before は使われない。
      savedWriteToken: sub.writeToken ?? null,
    });
  }
}

// 宿題の着手可能時刻の実効値（読み取り側）：分類が startable の
// ときだけ意味を持つ。保存値があればそれを使い、無ければ（時間
// の経過だけで startable になった行）「作成時刻」と「過ぎた開始
// 予定ゲート」のうち最も遅いものを、着手可能になった時刻とし
// て補う。ゲートは分類（classifySubtaskAvailability）が見る時
// 刻条件と揃える：親案件の est_start_at・自身の est_start_at・
// 自身の start_at の3つ（レビュー指摘 中2 で start_at を追加）。
// startable でない行は null（待機理由は分類側が持つ）。
function homeworkEffectiveReadyAt(args: {
  sub: SubtaskRow;
  itemEstStartAt: string | null;
  availability: SubtaskAvailability;
}): string | null {
  if (args.availability.category !== "startable") return null;
  if (args.sub.homeworkReadyAt) return args.sub.homeworkReadyAt;
  let best = tokyoNowNaive(args.sub.createdAt);
  for (const gate of [
    args.sub.estStartAt,
    args.itemEstStartAt,
    args.sub.startAt,
  ]) {
    if (gate && cmpNaive(gate, best) > 0) best = gate;
  }
  return best;
}

// 常設ミッションの見直し間隔（item 139 subtask 966、2026-11-22、
// Codex先生の相談2の設計）：最低6時間・最大24時間。範囲外の値は
// この範囲に丸める。
const MISSION_REVIEW_INTERVAL_MIN_HOURS = 6;
const MISSION_REVIEW_INTERVAL_MAX_HOURS = 24;

function clampMissionReviewIntervalHours(
  value: number | null,
): number | null {
  if (value == null) return null;
  return Math.min(
    MISSION_REVIEW_INTERVAL_MAX_HOURS,
    Math.max(MISSION_REVIEW_INTERVAL_MIN_HOURS, value),
  );
}

// naive local datetime 文字列に時間を足す（サーバーのタイムゾーン
// に依存しないよう、構成要素を UTC として計算する）。
function addHoursToNaive(naive: string, hours: number): string | null {
  const m = naive.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/,
  );
  if (!m) return null;
  const [, y, mo, day, h, mi, sec] = m;
  if (y == null || mo == null || day == null || h == null || mi == null)
    return null;
  const ms =
    Date.UTC(+y, +mo - 1, +day, +h, +mi, +(sec ?? 0)) + hours * 3600_000;
  const dt = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${dt.getUTCFullYear()}-${p(dt.getUTCMonth() + 1)}-${p(dt.getUTCDate())}T${p(dt.getUTCHours())}:${p(dt.getUTCMinutes())}:${p(dt.getUTCSeconds())}`;
}

// 次回見直し時刻の導出（「最後の見直し時刻＋間隔」）。どちらか一
// 方が無ければ導出できないので null を返す。
function deriveMissionNextReviewAt(args: {
  lastReviewAt: string | null;
  intervalHours: number | null;
}): string | null {
  if (args.lastReviewAt == null || args.intervalHours == null) return null;
  return addHoursToNaive(args.lastReviewAt, args.intervalHours);
}

// キュー掃除の候補（item 178 実装ステップ4、subtask 874、
// 2026-11-21、834の設計）：キューに残すべきでない案件を、理由
// 付きで「表示だけ」するためのサーバー側判定。条件は構造化
// フィールドだけから決める（自由文は見ない）：
// - 対象はキュー内（rank があり status が null）の案件だけ。
// - no_open_subtasks：未完了サブタスクが0件（サブタスク自体が
//   無い場合と、全て完了済みの場合の両方を含む）。
// - only_future：未完了が未来予定だけ（ステップ3の
//   work_availability.only_future）。
// 手動除外済み（queue_excluded）の案件は、既に本人が判断済み
// なので候補には出さない。常設ミッションの案件も候補には出さない
// （item 139 subtask 966：未完了サブタスクが0件になっても自動掃
// 除の対象ではなく「見直し待ち」になるため。掃除条件そのものも
// migration 0053 のビューで常設を除外している）。
// この判定は表示専用で、順位・ステータスは一切変えない（自動で
// 外すのはステップ5）。
const queueCleanupCandidateShape = z.object({
  reason: z.enum(["only_future", "no_open_subtasks"]),
});

type QueueCleanupCandidate = z.infer<typeof queueCleanupCandidateShape>;

function computeQueueCleanupCandidate(args: {
  rank: number | null;
  status: string | null;
  queueExcluded: boolean;
  isPermanentMission: boolean;
  workAvailability: WorkAvailability;
}): QueueCleanupCandidate | null {
  if (args.queueExcluded) return null;
  if (args.isPermanentMission) return null;
  if (args.rank == null || args.status != null) return null;
  if (args.workAvailability.open_count === 0)
    return { reason: "no_open_subtasks" };
  if (args.workAvailability.only_future) return { reason: "only_future" };
  return null;
}

// 常設ミッションの表示形（item 139 subtask 966、2026-11-22、
// Codex先生の相談2の設計）：常設でない案件は null。review_due は
// 「見直し時刻が来た」こと（常設かつ未完了サブタスクが無く、次回
// 見直し時刻が現在以前）で、「次の手を決める」作業の開始条件。
// 完了条件は remaining_count が 0 になることで、0 になったら
// migration 0053 のトリガーが自動で完了にする。
const permanentMissionShape = z.object({
  purpose: z.string().nullable(),
  completion_condition: z.string().nullable(),
  scope: z.string().nullable(),
  review_interval_hours: z.number().nullable(),
  last_review_at: z.string().nullable(),
  next_review_at: z.string().nullable(),
  remaining_count: z.number().nullable(),
  review_due: z.boolean(),
});

type PermanentMission = z.infer<typeof permanentMissionShape>;

function toPermanentMission(args: {
  row: ItemRow;
  workAvailability: WorkAvailability;
  nowMs: number;
}): PermanentMission | null {
  if (args.row.isPermanentMission === 0) return null;
  const nextMs = parseNaiveMs(args.row.missionNextReviewAt);
  return {
    purpose: args.row.missionPurpose ?? null,
    completion_condition: args.row.missionCompletionCondition ?? null,
    scope: args.row.missionScope ?? null,
    review_interval_hours: args.row.missionReviewIntervalHours ?? null,
    last_review_at: args.row.missionLastReviewAt ?? null,
    next_review_at: args.row.missionNextReviewAt ?? null,
    remaining_count: args.row.missionRemainingCount ?? null,
    review_due:
      args.workAvailability.open_count === 0 &&
      nextMs != null &&
      nextMs <= args.nowMs,
  };
}

// 自動掃除の待避（item 178 実装ステップ5、subtask 873、
// 2026-11-21、834の設計、migration 0048）：ステップ4の候補条件に
// 当たった案件は、条件を変える書き込みと同じトランザクション内
// （DBトリガー）で自動的にキューから外され、順位は
// queue_cleanup_holds に待避される。held_rank が元の順位、
// restore_pending が「順位の復帰待ち」。条件が解消されれば元の
// 区間への復帰が試みられ、成功すれば待避レコードごと消える。
// 手動除外中の案件・待ちステータス・固定中・作業中の案件は
// 対象にならない（担保は migration 0048 側）。
const queueCleanupHoldShape = z.object({
  reason: z.enum(["only_future", "no_open_subtasks"]),
  held_rank: z.number(),
  restore_pending: z.boolean(),
});

type QueueCleanupHold = z.infer<typeof queueCleanupHoldShape>;

type QueueCleanupHoldRow = typeof schema.queueCleanupHolds.$inferSelect;

function toQueueCleanupHold(row: QueueCleanupHoldRow): QueueCleanupHold {
  return {
    reason: row.reason === "only_future" ? "only_future" : "no_open_subtasks",
    held_rank: row.heldRank,
    restore_pending: row.restorePending !== 0,
  };
}

const itemShape = z.object({
  id: z.number(),
  category: z.string(),
  title: z.string(),
  status: statusEnum.nullable(),
  // 確認依頼ID（対応待ちの間だけ非 null）。応答処理はこのIDを
  // 提示して現在の依頼と照合する。
  waiting_request_id: z.string().nullable(),
  // 未解決の確認依頼（構造化レコード）。解決済みの依頼は載らない。
  waiting_request: waitingRequestShape.nullable(),
  // 対応待ちへの掲載（対応待ち判定リファイン実装1、subtask 974）：
  // 本人の一覧（対応待ちタブ）に出すかどうかは、案件のステータス
  // ではなく依頼レコードで決める。未解決かつ掲載済み（納品され、
  // 本人が今すぐ実行できる）の依頼がある案件だけ true。未納品の
  // 依頼は open でも false で、本人の一覧には出ない。
  waiting_listed: z.boolean(),
  // 最新の確認依頼のライフサイクル段階（ステップ2）。依頼
  // レコードが無い案件は null。
  waiting_lifecycle: waitingLifecycleShape.nullable(),
  // 最新の解決済み応答（item 69 subtask 1905、D1）：詳細の
  // 確認結果ブロックで本人のコメント全文を出すためのもの。種別
  // （done／redo）・コメント・解決時刻。解決済み応答が無い案件は
  // null。listSummary では一括読み取りで同梱する。
  latest_waiting_response: latestWaitingResponseShape.nullable(),
  // 作業可能性判定（ステップ3）：サブタスクの4分類と案件単位の
  // 集計。構造化フィールドだけからサーバー側で判定する。
  work_availability: workAvailabilityShape,
  // 手動のキュー除外（ステップ4）：本人が手動でキューから外す
  // と決めた案件に立つ明示状態（queue_exclusions の行の有無）。
  // 順位そのものとは独立で、自動復帰では解除されない。
  queue_excluded: z.boolean(),
  // キュー掃除の候補（ステップ4）：キュー内に残っているが
  // 外すべき候補と、その理由。この表示自体は表示専用（ステップ5
  // の自動掃除は migration 0048 のトリガーが同じ条件で行う）。
  queue_cleanup_candidate: queueCleanupCandidateShape.nullable(),
  // 自動掃除の待避（ステップ5）：掃除でキューから外された案件の
  // 元の順位と復帰待ち状態。待避が無ければ null。
  queue_cleanup_hold: queueCleanupHoldShape.nullable(),
  // 常設ミッション（item 139 subtask 966）：常設でない案件は
  // null。常設の案件は自動掃除の対象外で、未完了サブタスクが無く
  // なると「見直し待ち」になる。review_due が true なら見直し時
  // 刻が来ており、「次の手を決める」作業を開始できる。
  permanent_mission: permanentMissionShape.nullable(),
  // 宿題の初期値（item 139 subtask 1019、2026-11-22）：この案件
  // に新しく作るサブタスクの is_homework の初期値。既存サブタス
  // クへは波及しない。
  homework_default: z.boolean(),
  priority: priorityEnum.nullable(),
  rank: z.number().nullable(),
  // 順位の固定（item 128）：true の間、自動処理はこの順位番号を
  // 動かさない。完了しても順位と固定は残る。
  rank_locked: z.boolean(),
  // 順位の復帰待ち（item 128）：自動復帰先の区間に空きがなく、
  // 待避が残ったまま順位なしになっている状態。待避は対応待ち側
  // （waiting_queue_holds）と自動掃除側（queue_cleanup_holds）の
  // 両方にあり、判定は両方の restore_pending を統合する
  // （第6回再審査 中1：着手計画の restorePendingExistsSql と同じ）。
  rank_restore_pending: z.boolean(),
  status_note: z.string().nullable(),
  deliverable_label: z.string().nullable(),
  deliverable_url: z.string().nullable(),
  next_step: z.string().nullable(),
  // 結果報告（複数行テキスト）とその最終更新日時。未記入は null。
  report: z.string().nullable(),
  report_updated_at: z.string().nullable(),
  people: z.string().nullable(),
  deadline: z.string().nullable(),
  start_at: z.string().nullable(),
  end_at: z.string().nullable(),
  est_start_at: z.string().nullable(),
  est_end_at: z.string().nullable(),
  updated_at: z.string(),
  // 内容の最終変更時刻（整理操作では進まない）。記録がなければ null。
  content_updated_at: z.string().nullable(),
  subtasks: z.array(subtaskShape),
  files: z.array(fileShape),
});

type ItemRow = typeof schema.items.$inferSelect;
type SubtaskRow = typeof schema.subtasks.$inferSelect;
type FileRow = typeof schema.itemFiles.$inferSelect;

function toFile(row: FileRow): z.infer<typeof fileShape> {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    size_bytes: row.sizeBytes ?? null,
    expires_at: row.expiresAt ?? null,
    created_at: row.createdAt.toISOString(),
  };
}

function toSubtask(row: SubtaskRow): z.infer<typeof subtaskShape> {
  return {
    id: row.id,
    title: row.title,
    people: row.people,
    priority: row.priority ?? null,
    action_id: row.actionId ?? null,
    done: row.done !== 0,
    start_at: row.startAt,
    end_at: row.endAt,
    paused_at: row.pausedAt ?? null,
    active_since: row.activeSince ?? null,
    worked_seconds: row.workedSeconds ?? 0,
    est_start_at: row.estStartAt,
    est_end_at: row.estEndAt,
    progress_pct: row.progressPct ?? null,
    est_minutes: row.estMinutes ?? null,
    progress_done_count: row.progressDoneCount ?? null,
    progress_total_count: row.progressTotalCount ?? null,
    progress_anchor_at: row.progressAnchorAt ?? null,
    is_returned: row.isReturned != null ? row.isReturned !== 0 : false,
    is_homework: row.isHomework != null ? row.isHomework !== 0 : false,
    homework_ready_at: row.homeworkReadyAt ?? null,
    route: row.route,
    attempts: row.attempts,
    first_pass: row.firstPass == null ? null : row.firstPass !== 0,
    work_type: row.workType ?? null,
    initial_route: row.initialRoute ?? null,
    alt_routes: row.altRoutes ?? null,
    difficulty: row.difficulty ?? null,
    waiting_role: row.waitingRole ?? null,
    sort_order: row.sortOrder,
    failure_cause: row.failureCause ?? null,
    recovery_method: row.recoveryMethod ?? null,
    failure_outcome: row.failureOutcome ?? null,
    recovery_detail: row.recoveryDetail ?? null,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
    content_updated_at: row.contentUpdatedAt
      ? row.contentUpdatedAt.toISOString()
      : null,
  };
}

// listSummary 用のサブタスク形：リカバリの詳しい中身（長文になり得る
// 自由文）だけを落とす。5秒ポーリングのペイロードに完了サブタスクの
// 詳細本文を混ぜないための既存方針（報告本文・ブラウザ作業の内訳と
// 同じ）で、詳しい中身は検証タブが getFailureRecords で遅延取得する。
function toSummarySubtask(row: SubtaskRow): z.infer<typeof subtaskShape> {
  return { ...toSubtask(row), recovery_detail: null };
}

function toItem(
  row: ItemRow,
  subs: SubtaskRow[] = [],
  files: FileRow[] = [],
  rankRestorePending = false,
  openRequest: WaitingRequestRow | null = null,
  waitingDisplay: {
    lifecycle: WaitingLifecycle | null;
  } | null = null,
  workAvailability: WorkAvailability | null = null,
  queueExcluded = false,
  cleanupHold: QueueCleanupHold | null = null,
  // 最新の解決済み応答（item 69 subtask 1905、D1）。渡さない
  // 呼び出しでは null（単発経路は getItemWaitingState 等が
  // 別途トップレベルで返す）。
  latestWaitingResponse: LatestWaitingResponse | null = null,
): z.infer<typeof itemShape> {
  // 呼び出し側が渡さない場合は、その場の現在時刻（日本時間）で
  // 分類する（listItemDetail 等の単発経路向けの既定）。
  const nowMs = parseNaiveMs(tokyoNowNaive(new Date())) ?? Date.now();
  const work_availability =
    workAvailability ??
    computeWorkAvailability({
      itemStatus: row.status,
      itemEstStartAt: row.estStartAt,
      subs,
      nowMs,
    });
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    status: row.status,
    waiting_request_id: row.waitingRequestId ?? null,
    waiting_request: openRequest ? toWaitingRequest(openRequest) : null,
    waiting_listed: openRequest ? isWaitingRequestListed(openRequest) : false,
    waiting_lifecycle: waitingDisplay?.lifecycle ?? null,
    latest_waiting_response: latestWaitingResponse,
    work_availability,
    queue_excluded: queueExcluded,
    queue_cleanup_candidate: computeQueueCleanupCandidate({
      rank: row.rank ?? null,
      status: row.status,
      queueExcluded,
      isPermanentMission: row.isPermanentMission !== 0,
      workAvailability: work_availability,
    }),
    queue_cleanup_hold: cleanupHold,
    permanent_mission: toPermanentMission({
      row,
      workAvailability: work_availability,
      nowMs,
    }),
    homework_default: row.homeworkDefault != null ? row.homeworkDefault !== 0 : false,
    priority: row.priority ?? null,
    rank: row.rank ?? null,
    rank_locked: row.rankLocked !== 0,
    rank_restore_pending: rankRestorePending,
    status_note: row.statusNote,
    deliverable_label: row.deliverableLabel,
    deliverable_url: row.deliverableUrl,
    next_step: row.nextStep,
    report: row.report ?? null,
    report_updated_at: row.reportUpdatedAt
      ? row.reportUpdatedAt.toISOString()
      : null,
    people: row.people,
    deadline: row.deadline,
    start_at: row.startAt,
    end_at: row.endAt,
    est_start_at: row.estStartAt,
    est_end_at: row.estEndAt,
    updated_at: row.updatedAt.toISOString(),
    content_updated_at: row.contentUpdatedAt
      ? row.contentUpdatedAt.toISOString()
      : null,
    subtasks: subs.map(toSubtask),
    files: files.map(toFile),
  };
}

// ---- 優先度スナップショット（priority-snapshot.json）の書き出し ----
// ボードの優先度まわりの現在状態（案件の順位、サブタスクの優先度と
// アクション所属、アクショングループの優先度）を、スペースのディレクトリ
// 直下の priority-snapshot.json に書き出す。トークンを使わない外部の
// 見張りスクリプトがこのファイルを約30秒間隔で読み、順位・優先度の変更が
// あったときだけエージェントを起こすための仕組み。ファイル書き込み自体は
// 特権ハンドラ（server/src/privileged.ts）が担う。
type PrioritySnapshot = {
  version: 1;
  updated_at: string;
  items: Array<{ id: number; rank: number | null }>;
  subtasks: Array<{
    id: number;
    item_id: number;
    title: string;
    done: boolean;
    start_at: string | null;
    end_at: string | null;
    priority: schema.ItemPriority | null;
    action_id: number | null;
  }>;
  action_groups: Array<{ id: number; priority: schema.ItemPriority | null }>;
  // 30秒フック向けの、処理が完了していない「済」の通知候補。
  // 有効な claim も残す。期限が来てもファイルには更新が入らないため、
  // フックは同じ集合を再通知し、ワーカーは DB で再取得可否を判定する。
  pending_waiting_done: Array<{
    operation_id: string;
    item_id: number;
    request_id: string;
    created_at: string;
    // 構造化質問への回答（answerWaitingRequest）で解決した行か
    // どうか（2026-11-28、回答の検知の是正）：通常の「済み」と
    // 同じ台帳・同じ claim → resolve の流れに乗るが、この印で
    // 「回答が送信された行」だと受け手が判別でき、回答本文を
    // getItemWaitingState の answered_questions /
    // answered_answers から読みにいける。通常の「済み」と「や
    // り直し」の行は false。
    has_answers: boolean;
  }>;
  // Wake hints only. The redo comment stays in the delivery ledger and
  // is read by workers through listPendingWaitingRedo.
  pending_waiting_redo: PrioritySnapshot["pending_waiting_done"];
};

type WaitingDeliverySnapshot = Pick<
  PrioritySnapshot,
  "pending_waiting_done" | "pending_waiting_redo"
>;

async function readWaitingDeliverySnapshot(ctx: Ctx): Promise<WaitingDeliverySnapshot> {
  const db = ctx.db<typeof schema>();
  const done = schema.waitingDoneDeliveries;
  const redo = schema.waitingRedoDeliveries;
  const now = new Date();
  // Read both ledgers at the same point in time, including during export
  // verification. Fresh claims remain eligible as wake hints after expiry.
  const [doneRows, redoRows] = await db.batch([
    db.select({
      operationId: done.operationId,
      itemId: done.itemId,
      requestId: done.requestId,
      createdAt: done.createdAt,
    }).from(done)
      .where(ne(done.status, "delivered"))
      .orderBy(
        sql`CASE WHEN ${waitingDoneActionableWhere(now)} THEN 0 ELSE 1 END`,
        asc(done.createdAt), asc(done.id),
      )
      .limit(100),
    db.select({
      operationId: redo.operationId,
      itemId: redo.itemId,
      requestId: redo.requestId,
      createdAt: redo.createdAt,
    }).from(redo)
      .where(ne(redo.status, "delivered"))
      .orderBy(
        sql`CASE WHEN ${waitingRedoActionableWhere(now)} THEN 0 ELSE 1 END`,
        asc(redo.createdAt), asc(redo.id),
      )
      .limit(100),
  ]);
  // 構造化質問への回答で解決した「済」行の判別（2026-11-28）：
  // 回答は依頼レコード（waiting_requests.answers）にだけ書かれ
  // るため、その有無がそのまま「回答が送信された行」の印にな
  // る。対象はこのスナップショットに載る行の依頼IDだけに絞る。
  const doneRequestIds = [...new Set(doneRows.map((r) => r.requestId))];
  const answeredRequestIds = new Set<string>();
  if (doneRequestIds.length > 0) {
    const answeredRows = await db
      .select({ requestId: schema.waitingRequests.requestId })
      .from(schema.waitingRequests)
      .where(
        and(
          inArray(schema.waitingRequests.requestId, doneRequestIds),
          sql`${schema.waitingRequests.answers} IS NOT NULL`,
        ),
      );
    for (const r of answeredRows) answeredRequestIds.add(r.requestId);
  }
  const toSnapshot = (
    row: (typeof doneRows)[number],
    hasAnswers: boolean,
  ) => ({
    operation_id: row.operationId,
    item_id: row.itemId,
    request_id: row.requestId,
    created_at: row.createdAt.toISOString(),
    has_answers: hasAnswers,
  });
  return {
    pending_waiting_done: doneRows.map((r) =>
      toSnapshot(r, answeredRequestIds.has(r.requestId)),
    ),
    pending_waiting_redo: redoRows.map((r) => toSnapshot(r, false)),
  };
}

async function buildPrioritySnapshot(ctx: Ctx): Promise<PrioritySnapshot> {
  const db = ctx.db<typeof schema>();
  const itemRows = await db
    .select({ id: schema.items.id, rank: schema.items.rank })
    .from(schema.items)
    .orderBy(asc(schema.items.id));
  const subRows = await db
    .select({
      id: schema.subtasks.id,
      itemId: schema.subtasks.itemId,
      title: schema.subtasks.title,
      done: schema.subtasks.done,
      startAt: schema.subtasks.startAt,
      endAt: schema.subtasks.endAt,
      priority: schema.subtasks.priority,
      actionId: schema.subtasks.actionId,
    })
    .from(schema.subtasks)
    .orderBy(asc(schema.subtasks.id));
  const groupRows = await db
    .select({
      id: schema.actionGroups.id,
      priority: schema.actionGroups.priority,
    })
    .from(schema.actionGroups)
    .orderBy(asc(schema.actionGroups.id));
  const deliverySnapshot = await readWaitingDeliverySnapshot(ctx);
  return {
    version: 1,
    updated_at: new Date().toISOString(),
    items: itemRows.map((r) => ({ id: r.id, rank: r.rank ?? null })),
    subtasks: subRows.map((r) => ({
      id: r.id,
      item_id: r.itemId,
      title: r.title,
      done: r.done !== 0,
      start_at: r.startAt ?? null,
      end_at: r.endAt ?? null,
      priority: r.priority ?? null,
      action_id: r.actionId ?? null,
    })),
    action_groups: groupRows.map((r) => ({
      id: r.id,
      priority: r.priority ?? null,
    })),
    ...deliverySnapshot,
  };
}

async function writePrioritySnapshot(ctx: Ctx): Promise<PrioritySnapshot> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const snapshot = await buildPrioritySnapshot(ctx);
    await ctx.executePrivileged(privileged.writePrioritySnapshot, {
      space_dir: ctx.spaceDir,
      contents: JSON.stringify(snapshot),
    });

    // 並行したワーカーが後から取得した内容を先に書くことがある。
    // ファイル公開後に DB を再構築して全体を照合し、ずれている方が
    // 書き直す。照合範囲は 2026-11-22 の凍結事故を受けて台帳だけから
    // 全体（案件の順位・サブタスク・アクショングループ）へ広げた：
    // 以前は通知候補しか照合していなかったため、古い DB コピー由来の
    // スナップショットが新しいファイル時刻で上書きされても、件数や
    // 最大サブタスクIDの遅れを検出できなかった。スナップショットは
    // 常にこのサーバーの DB（ctx.db）からのみ生成され、書き出しの
    // 完了時点では DB の実状態と一致していることをここで保証する。
    const current = await buildPrioritySnapshot(ctx);
    const sameRows = (a: unknown, b: unknown) =>
      JSON.stringify(a) === JSON.stringify(b);
    const sameOperations = (key: keyof WaitingDeliverySnapshot) =>
      current[key].length === snapshot[key].length &&
      current[key].every((row, index) => row.operation_id === snapshot[key][index]?.operation_id);
    if (
      sameRows(current.items, snapshot.items) &&
      sameRows(current.subtasks, snapshot.subtasks) &&
      sameRows(current.action_groups, snapshot.action_groups) &&
      sameOperations("pending_waiting_done") &&
      sameOperations("pending_waiting_redo")
    ) {
      return snapshot;
    }
  }
  throw new Error("priority-snapshot: 書き出し中にボードの内容が更新されました。");
}

// 変更系アクションの末尾で呼ぶ共通ヘルパー。スナップショットは補助的な
// 書き出しなので、失敗してもボード側の変更自体は失敗させない（変更は
// すでにコミット済み）。明示的に書き出す exportPrioritySnapshot は
// 失敗をそのまま返すので、そちらで健全性を確認できる。
async function refreshPrioritySnapshot(ctx: Ctx): Promise<void> {
  try {
    await writePrioritySnapshot(ctx);
  } catch {
    // best-effort: never fail a board mutation over the snapshot export.
  }
}

// Asia/Tokyo の現在時刻を「YYYY-MM-DD HH:mm:ss」で返す（対応待ちの
// 「済み」「やり直し」記録行の日時に使う）。秒まで含めるのは、記録
// 行の日時も他の日時と同じ精度に揃えるため（指摘4）。
function tokyoNowLabel(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}`;
}

// Asia/Tokyo の現在時刻を、案件・サブタスクの期間と同じ naive local
// datetime 形式「YYYY-MM-DDTHH:mm:ss」で返す（startWork の start_at
// 用）。秒まで含める（2026-11-18、Codex先生のレビュー第4ラウンド
// 指摘4）：分精度の現在時刻と秒付きの開始日時を比べると、同じ分の
// 中で既に過ぎた秒付き開始（例：現在 21:00:45 に対する 21:00:30）
// が未来扱いになってしまう。精度を秒に統一し、比較は日時として
// 行う（cmpNaive）。
function tokyoNowNaive(now: Date): string {
  return tokyoNowLabel(now).replace(" ", "T");
}

// naive local datetime の正規化（2026-11-18、Codex先生のレビュー第3
// ラウンド指摘4＋第4ラウンド指摘4＋第5ラウンド指摘3）：このAPIは
// タイムゾーンなしの日本時間（Asia/Tokyo）の壁時計を前提とする。
// - 日付と時刻の区切りを「T」に統一し、秒が無い値には ":00" を
//   補って秒精度「YYYY-MM-DDTHH:mm:ss」に揃える。文字列のまま
//   比較すると、空白区切り（"2026-11-18 23:00"）は「T」より前に
//   並ぶため未来の開始が「過去・現在」と誤判定されて未来判定を
//   すり抜けてしまうし、分精度の値と秒付きの値では同じ分の中の
//   前後が逆転してしまう。
// - オフセット付きの入力（"+09:00"、"Z"、"+00:00" 等）は、その
//   オフセットで表される瞬間を日本時間の壁時計に変換したタイム
//   ゾーンなし形式にしてから返す（第5ラウンド指摘3）。以前は
//   オフセットを保持したまま保存していたため、JavaScript 側の
//   比較（オフセットを解釈する）と SQL 側の完了ガード
//   （substr でオフセットを落として比較する）で同じ入力の解釈が
//   食い違っていた。受付で一律に変換することで、開始判定・保存・
//   完了ガードを含む全ての日時比較が、同じ正規化済みの値を同じ
//   解釈で使う。
// 日付だけの値や想定外の形式はそのまま返す（日付だけの値は従来
// どおり解釈する）。
function normalizeNaiveDatetime(
  value: string | null | undefined,
): string | null {
  if (value == null) return null;
  const m = value.match(
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?$/i,
  );
  if (!m) {
    // 末尾に想定外のサフィックスが付いた値などは、従来どおり
    // 「T」区切り・秒精度への整形だけを行い、残りは保持する。
    const p = value.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?/);
    if (!p) return value;
    return `${p[1]}T${p[2]}:${p[3] ?? "00"}${value.slice(p[0].length)}`;
  }
  const [, date, hh, mm, ss, frac, offset] = m;
  const base = `${date}T${hh}:${mm}:${ss ?? "00"}`;
  if (offset == null) {
    // タイムゾーンなしは日本時間の壁時計としてそのまま採用する
    // （小数秒は従来どおり保持する）。
    return frac ? `${base}${frac}` : base;
  }
  // オフセット付き：その瞬間を日本時間の壁時計へ変換する。
  const offsetIso =
    offset.toUpperCase() === "Z"
      ? "Z"
      : offset.includes(":")
        ? offset
        : offset.length === 5
          ? `${offset.slice(0, 3)}:${offset.slice(3)}`
          : `${offset}:00`;
  const ms = Date.parse(`${base}${frac ?? ""}${offsetIso}`);
  if (Number.isNaN(ms)) return `${base}${frac ?? ""}${offset}`;
  return tokyoNowNaive(new Date(ms));
}

// 2つの naive datetime 文字列の比較（両辺を「日時として」解釈して
// 比較する：正規化で秒精度・T区切りに揃えてから時刻として比べる
// ため、分精度・秒付き・空白区切りが混ざっても前後が正しく判定
// できる）。戻り値は Array.sort の比較関数と同じ符号規則。片方
// でも日時として解釈できない場合は、正規化した文字列で比較する
// （日付だけの値など、解釈できない形式同士の順序を壊さないため）。
function cmpNaive(a: string, b: string): number {
  const ma = parseNaiveMs(a);
  const mb = parseNaiveMs(b);
  if (ma != null && mb != null) return ma < mb ? -1 : ma > mb ? 1 : 0;
  const na = normalizeNaiveDatetime(a) ?? a;
  const nb = normalizeNaiveDatetime(b) ?? b;
  return na < nb ? -1 : na > nb ? 1 : 0;
}

// （旧 appendReportLine ヘルパーは 2026-11-18 の指摘3(b)対応で
// 廃止：やり直し行のメモ追記は、読み取り時点のメモ全体を書き戻す
// のではなく、書き込み時点のメモへ SQL 側で連結する形に替えた。
// 追記の規則は requestWaitingRedo の消費 UPDATE 内の CASE 式が
// 唯一の実装場所。）

// ---- 確認依頼ID方式（2026-11-18、Codex先生の設計処方） ----
// 対応待ちに設定した案件の status がいつの間にか null に戻ってしまう
// 事象への構造的な対策。発生元を追うのではなく、「正規の応答以外
// では対応待ちを解除できない」構造にする：
// - 案件が対応待ちに入るたびに確認依頼IDを発行し、items 行に保持
//   する（入り直したら新IDを発行し、旧IDは無効）。
// - 対応待ちの解除（「済み」「やり直し」応答、および updateItem に
//   よるステータス変更）は、提示されたIDが現在の依頼IDと一致する
//   場合にだけ成功する。不一致・IDなしは状態を変えずに失敗させる。
// - 応答には操作ID（クライアント発行）を持たせ、応答の記録
//   （waiting_operations）とステータス変更を同じ DB バッチで確定
//   させる。再送は同じ操作IDで記録を再生し、二重処理にしない。
function newWaitingRequestId(): string {
  return crypto.randomUUID();
}

// ---- guide42（2026-11-20、item 162 / subtask 745、本人の決定） ----
// サブタスクの完了で「残りの未完了が本人の確認（waiting_role =
// 'confirmation'）だけ」になった案件を、自動で対応待ちへ移す。
// item 159 が、分離サブタスクの完了後に残りが確認だけになっても
// 手で移すまでキューに残ったのが実例。条件の線引きは guide40
// subtask 738（確認済での自動完了）と同じ：
// - 案件のステータスが null（キュー内／その他欄の状態。すでに
//   対応待ち・結果待ち・完了の案件は対象外）
// - 未完了サブタスクが1件以上残っている（0件は対象外：完了寄りの
//   扱いは別仕組みの範囲）
// - 残っている未完了が全部 waiting_role = 'confirmation'（role
//   未指定のレガシーを含め、confirmation 以外が1件でも残れば移行
//   しない。本人の追加指示：対応待ちサブタスクを飛ばして進められる
//   サブタスクがある案件は、そのまま次を進める＝キューに残す）
// 移行の書き込みは、手動で対応待ちへ変える updateItem と同じ
// （status = '対応待ち' ＋ 確認依頼IDの設定）で、順位の待避
// （waiting_queue_holds への前後アンカー保存と rank = null 化）と
// 復帰は migration 0040 の DB トリガーが同じ書き込みの中で確定
// させるため、ここでは rank に触らない。確認依頼IDは、案件に
// 既存の open な依頼がある場合はその依頼IDを引き継ぎ、無い場合
// にだけ新しいIDを発行する（item 139 subtask 1263、Codex先生の
// 完成品レビュー指摘1・高：新しいIDを発行すると migration 0056
// の差し替えトリガーが既存の単独依頼を閉じて版情報を失わせる
// ため）。条件は UPDATE の WHERE にも SQL 条件として埋め込み、
// 読み取りの後に状態が変わっていたら移行しない（書き込み時点
// 条件、他の書き込み経路と同じ規則）。移行したら true を返す。
// 呼び出し元（item 139 subtask 1244、2026-11-23）：完了遷移だけ
// でなく、サブタスク構成や順位が変わる書き込みの確定後にも呼ぶ。
// 対象は updateSubtask（完了遷移に限らず保存全般）・deleteSubtask・
// createSubtask（通常・着手の両経路）・startWork・markWaitingDone・
// updateItem（順位だけを付ける保存）・setQueueMembership（キューへ
// の追加）・backfillItemRanks。status の変更だけの保存（対応待ち
// からの明示の復帰・やり直し後の復帰など）は、呼び出し側の明示の
// 意思決定として再評価しない。掃除用の reconcileConfirmationOnlyQueueItems
// も同じヘルパーで既存の漏れを回収する。
async function moveItemToWaitingIfOnlyConfirmationsRemain(
  ctx: Ctx,
  itemId: number,
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const itemRows = await db
    .select({ status: schema.items.status })
    .from(schema.items)
    .where(eq(schema.items.id, itemId))
    .limit(1);
  const item = itemRows[0];
  if (!item || item.status !== null) return false;
  const openRows = await db
    .select({ waitingRole: schema.subtasks.waitingRole })
    .from(schema.subtasks)
    .where(
      and(eq(schema.subtasks.itemId, itemId), eq(schema.subtasks.done, 0)),
    );
  if (openRows.length === 0) return false;
  if (openRows.some((r) => r.waitingRole !== "confirmation")) return false;
  // 既存の open な確認依頼の保持（item 139 subtask 1263、2026-11-23、
  // Codex先生の完成品レビュー指摘1・高）：案件に単独依頼
  // （createWaitingRequest で作られ、掲載済み・未掲載を問わず open
  // のままのもの）がある場合、新しい依頼IDを発行すると migration
  // 0056 の差し替えトリガーがその依頼を closed にして、対象版・
  // 指示・対象サブタスクを引き継がない別依頼を作ってしまう。本人
  // が開いていたカードからは応答できなくなるため、既存の open
  // 依頼がある場合はその依頼IDを引き継ぎ、親の状態・順位だけを
  // 移す。トリガーは request_id が新しい値と一致する行を閉じない
  // ため、依頼の内容（instruction・target_version・
  // target_subtask_id）と掲載状態（published_at）はそのまま残る。
  // 未掲載の依頼も、この移行だけでは掲載されない（published_at
  // は NULL のまま）。open は案件ごとに最大1件（migration 0056
  // の部分ユニークインデックス）のため、見つかればそれが唯一の
  // 候補。並びは念のための優先順位（掲載済み＞新しいもの）で、
  // 0056 の後片付けと同じ考え方。
  //
  // 引き継ぐ依頼の選択は UPDATE 文の中で行う（item 139 subtask
  // 1267、Codex先生の再レビュー指摘2・高）：従来は別の SELECT で
  // 読んでから UPDATE していたため、読んだ直後に新版の依頼が発行
  // されると、古いIDを親に設定し、差し替えトリガーが新版を閉じて
  // しまった（古いIDの依頼行はすでに存在するため INSERT OR
  // IGNORE でも開き直らない）。書き込み時点の副問い合わせで選べ
  // ば、読んだ後に差し替わった依頼を親に設定することはない。
  // 「済」のバッチ内の移行と同じ形（COALESCE＋副問い合わせ）。
  const now = new Date();
  const updated = await db
    .update(schema.items)
    .set({
      status: "対応待ち",
      waitingRequestId: sql<string>`COALESCE(
        (SELECT request_id FROM ${schema.waitingRequests}
         WHERE item_id = ${itemId} AND state = 'open'
         ORDER BY published_at IS NULL, created_at DESC, id DESC LIMIT 1),
        ${newWaitingRequestId()}
      )`,
      updatedAt: now,
      contentUpdatedAt: now,
    })
    .where(
      and(
        eq(schema.items.id, itemId),
        isNull(schema.items.status),
        sql`EXISTS (SELECT 1 FROM subtasks WHERE item_id = ${itemId} AND done = 0)`,
        sql`NOT EXISTS (SELECT 1 FROM subtasks WHERE item_id = ${itemId} AND done = 0 AND (waiting_role IS NULL OR waiting_role <> 'confirmation'))`,
      ),
    )
    .returning({ id: schema.items.id });
  if (updated.length === 0) return false;
  // item 139 subtask 1316（2026-11-23）：移行で生まれた確認依頼は
  // instruction が空のままだと、対応待ちカードに「何を確認する
  // のか」が出ない。open な依頼の instruction が空なら、未完了の
  // 確認サブタスク（並び順の先頭）のタイトルで埋める。掲載状態
  // （published_at）は触らない：移行で新規に生まれた依頼は
  // migration 0055/0056 のトリガーが掲載済みで作るため自動で
  // 一覧に出るし、引き継いだ未掲載の単独依頼は従来どおり移行
  // だけでは掲載しない（T14 の前提を維持）。
  await fillWaitingInstructionFromConfirmation(ctx, itemId);
  return true;
}

// 確認サブタスクの対応待ち掲載結果（item 139 subtask 1319、
// 2026-11-23、Codex先生の完成品レビュー指摘・高3）：保存の成否と
// は別に返す構造化結果。listed = 本人の対応待ち一覧に出る状態、
// conflict = 1案件1依頼の衝突で載せられなかった、message = 理由
// と対処（衝突時のみ）。
interface WaitingSurfaceResult {
  listed: boolean;
  conflict: boolean;
  message: string | null;
}

const WAITING_SURFACE_NEUTRAL: WaitingSurfaceResult = {
  listed: false,
  conflict: false,
  message: null,
};

// 棚卸し範囲（migration 0073 が記録した適用時点の最大行ID）を
// 読む。記録が無い DB では null（範囲を限定しない側に倒す、
// listAmbiguousWaitingRequestModes と同じ読み方）。
async function readWaitingInventoryScopeMax(
  ctx: Ctx,
): Promise<number | null> {
  const db = ctx.db<typeof schema>();
  try {
    const scope = await db
      .select({
        maxRequestRowId:
          schema.waitingRequestModeInventoryScope.maxRequestRowId,
      })
      .from(schema.waitingRequestModeInventoryScope)
      .limit(1);
    return scope[0]?.maxRequestRowId ?? null;
  } catch {
    return null;
  }
}

// その依頼が migration 0073 の棚卸し（listAmbiguousWaiting
// RequestModes）の対象になり得るか。棚卸しの定義と一致させる：
// open であることは呼び出し側が保証し、ここでは「範囲内（0073
// 適用時点に存在した行）」「直接作成だけが書く属性が全て NULL」
// 「個別判定がまだ記録されていない」を判定する。instruction が
// NULL であること自体が判定材料のため、対象になり得る依頼へ自
// 動で instruction を書くと棚卸しから消えて個別判定を素通りし
// てしまう（subtask 1319、レビュー指摘・高1）。
async function isWaitingModeInventoryCandidate(
  ctx: Ctx,
  req: typeof schema.waitingRequests.$inferSelect,
): Promise<boolean> {
  if (
    req.instruction != null ||
    req.targetLabel != null ||
    req.targetVersion != null ||
    req.prerequisites != null ||
    req.doneCriteria != null ||
    req.targetSubtaskId != null ||
    req.sourceOperationId != null
  ) {
    return false;
  }
  const scopeMax = await readWaitingInventoryScopeMax(ctx);
  if (scopeMax != null && req.id > scopeMax) return false;
  const db = ctx.db<typeof schema>();
  const judged = await db
    .select({ requestId: schema.waitingRequestModeJudgments.requestId })
    .from(schema.waitingRequestModeJudgments)
    .where(
      eq(schema.waitingRequestModeJudgments.requestId, req.requestId),
    )
    .limit(1);
  return judged.length === 0;
}

// 未完了の確認サブタスクを表示順（sort_order、id）で返す。
async function openConfirmationSubtasks(
  ctx: Ctx,
  itemId: number,
): Promise<Array<{ id: number; title: string; sortOrder: number }>> {
  const db = ctx.db<typeof schema>();
  return await db
    .select({
      id: schema.subtasks.id,
      title: schema.subtasks.title,
      sortOrder: schema.subtasks.sortOrder,
    })
    .from(schema.subtasks)
    .where(
      and(
        eq(schema.subtasks.itemId, itemId),
        eq(schema.subtasks.done, 0),
        eq(schema.subtasks.waitingRole, "confirmation"),
      ),
    )
    .orderBy(asc(schema.subtasks.sortOrder), asc(schema.subtasks.id));
}

// 従来方式（legacy）の自動文面の組み立て（item 139 subtask
// 1319、レビュー指摘・高2）：従来方式の「済み」は未完了の確
// 認を全て完了させるため、表示も応答範囲と一致させる。確認
// が1件ならそのタイトル、複数なら全件のタイトルを並べて
// 「全件まとめての回答になる」旨を明記する。この書式はクラ
// イアント側（waitingCardContent.ts の自動文面判定）と同じ
// 文面でなければならない（片方を変えたらもう片方も変える）。
function buildConfirmationInstructionText(titles: string[]): string | null {
  if (titles.length === 0) return null;
  if (titles.length === 1) return titles[0]!;
  return `確認が${titles.length}件あります（「済み」は全件まとめての回答になります）：${titles.join("／")}`;
}

// 単独依頼の対象サブタスクの資格検証（item 139 subtask 1330、
// 2026-11-23、Codex先生の再々々レビュー指摘・中1）：新規の作
// 成（createWaitingRequest）と再確認登録
// （registerWaitingRecheck）で、ひもづける対象が「未完了かつ
// waiting_role='confirmation'」であることを検証する。従来は
// 案件への所属だけを見ていたため、役割未設定の未完了サブタ
// スクにもひもづけられ、「済み」で依頼だけが解決して対象が
// 未完了のまま残る形が作れた。所属の検証は呼び出し側の既存
// メッセージで行い、ここでは資格だけを判定する。既に掲載済
// みの旧データ（対象の役割が未設定のまま残った依頼）は作り
// 直さず、応答時点の資格照合（subtask 1328）で対象を完了さ
// せない形で扱う（依頼自体への応答・解決は従来どおり）。
function assertWaitingTargetEligible(
  action: string,
  sub: { done: number; waitingRole: string | null } | undefined,
): void {
  if (!sub || sub.done !== 0 || sub.waitingRole !== "confirmation") {
    throw new Error(
      `${action}: 対象サブタスクは未完了の確認サブタスクではありません。状態は変更しませんでした`,
    );
  }
}

// 未完了の確認サブタスクのタイトル列（表示順）を、
// json_group_array の JSON 文字列で返す標量副問い合わせ
// （item 139 subtask 1334、Codex先生の6回目レビュー指摘・
// 高2）：自動文面の生成元集合（openConfirmationSubtasks）と
// 定義を完全に一致させる。自動文面の書き込み条件に含めるこ
// とで、生成に使った対象・順序が書き込み時点でも現在の状態
// と一致する場合にだけ書き込める（古い計算結果が新しい状態
// を上書きしない）。
function openConfirmationTitlesJsonSql(itemId: number) {
  return sql<string>`(SELECT json_group_array(title) FROM (
    SELECT s.title
    FROM subtasks s
    WHERE s.item_id = ${itemId} AND s.done = 0 AND s.waiting_role = 'confirmation'
    ORDER BY s.sort_order, s.id
  ))`;
}

// excludeSubtaskId を渡すと、その確認を除いた集合での文面を返
// す（追加直後の再計算で「追加前の自動文面」と照合するため）。
async function confirmationInstructionText(
  ctx: Ctx,
  itemId: number,
  excludeSubtaskId?: number,
): Promise<string | null> {
  const confs = await openConfirmationSubtasks(ctx, itemId);
  return buildConfirmationInstructionText(
    confs.filter((c) => c.id !== excludeSubtaskId).map((c) => c.title),
  );
}

// 対応待ちの open な確認依頼の instruction が空なら、表示と応
// 答範囲が一致する文面で埋める（item 139 subtask 1316、subtask
// 1319 でレビュー指摘・高1／高2／中2へ対応）：
// - 棚卸し対象になり得る旧依頼（0073 の範囲内の素の依頼）は埋
//   めない。個別判定を維持する（高1）。
// - 単独依頼（target_subtask_id あり）は、ひもづけ先の確認サ
//   ブタスクのタイトルで埋める。先頭の別の確認を入れない
//   （高2）。対象なしの単独依頼は、応答がサブタスクを完了さ
//   せないため、確認のタイトルで埋めない（表示と応答範囲を
//   誤らせない）。
// - 従来方式は confirmationInstructionText（全件分）で埋める。
// 書き込みは書き込み時点の条件（open・instruction 空欄・対象
// 一致）つき UPDATE で行い、並行して確定した依頼文（再確認の
// 登録など）は上書きしない（中2）。埋めたら true を返す。
async function fillWaitingInstructionFromConfirmation(
  ctx: Ctx,
  itemId: number,
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const [req] = await db
    .select()
    .from(schema.waitingRequests)
    .where(
      and(
        eq(schema.waitingRequests.itemId, itemId),
        eq(schema.waitingRequests.state, "open"),
      ),
    )
    .limit(1);
  if (!req || (req.instruction != null && req.instruction !== "")) {
    return false;
  }
  if (await isWaitingModeInventoryCandidate(ctx, req)) return false;
  // 方式判定は単一のヘルパーで決める（subtask 1324、高3）：対
  // 象を保持したまま legacy へ判定変更された依頼は、対象1件
  // の文面ではなく従来方式の全件文面で埋める（応答範囲と一
  // 致させる）。従来は target の有無を先に見ていたため、この
  // 形の依頼で補完だけが単独方式の解釈になっていた。
  const [item] = await db
    .select({ status: schema.items.status })
    .from(schema.items)
    .where(eq(schema.items.id, itemId))
    .limit(1);
  const mode = resolveWaitingAnswerMode(req, item?.status ?? null);
  if (mode === "standalone") {
    // 単独依頼はひもづけ先の確認のタイトルで埋める。対象なし
    // の単独依頼は、応答がサブタスクを完了させないため、確認
    // のタイトルで埋めない（表示と応答範囲を誤らせない）。対
    // 象が未完了の確認でなくなっていたら埋めない。
    if (req.targetSubtaskId == null) return false;
    const [sub] = await db
      .select({
        title: schema.subtasks.title,
        done: schema.subtasks.done,
        waitingRole: schema.subtasks.waitingRole,
      })
      .from(schema.subtasks)
      .where(eq(schema.subtasks.id, req.targetSubtaskId))
      .limit(1);
    if (!sub || sub.done !== 0 || sub.waitingRole !== "confirmation") {
      return false;
    }
    const updated = await db
      .update(schema.waitingRequests)
      .set({
        instruction: sub.title,
        // 充填した文面は自動生成として記録する（subtask 1328）。
        instructionAuto: 1,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.waitingRequests.id, req.id),
          eq(schema.waitingRequests.state, "open"),
          sql`(${schema.waitingRequests.instruction} IS NULL OR ${schema.waitingRequests.instruction} = '')`,
          eq(schema.waitingRequests.targetSubtaskId, req.targetSubtaskId),
          waitingAnswerModePin(req),
          // 書き込み時点でも対象が資格を持ち、タイトルが生成
          // に使った値のままであることを照合する（subtask
          // 1334、高2）：読み取りの後に対象が完了・改題され
          // ていたら、古いタイトルで充填しない。
          sql`EXISTS (SELECT 1 FROM subtasks s WHERE s.id = ${req.targetSubtaskId} AND s.done = 0 AND s.waiting_role = 'confirmation' AND s.title = ${sub.title})`,
        ),
      )
      .returning({ id: schema.waitingRequests.id });
    return updated.length > 0;
  }
  const confsForFill = await openConfirmationSubtasks(ctx, itemId);
  const text = buildConfirmationInstructionText(
    confsForFill.map((c) => c.title),
  );
  if (text == null) return false;
  const updated = await db
    .update(schema.waitingRequests)
    .set({
      instruction: text,
      // 充填した文面は自動生成として記録する（subtask 1328）。
      instructionAuto: 1,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.waitingRequests.id, req.id),
        eq(schema.waitingRequests.state, "open"),
        sql`(${schema.waitingRequests.instruction} IS NULL OR ${schema.waitingRequests.instruction} = '')`,
        // 書き込み時点の方式も読み取りと一致させる（高3）：従
        // 来は対象なしを条件にしていたため、対象を保持した
        // legacy 依頼は補完できなかった。方式の固定は
        // answer_mode の一致で担保する。
        waitingAnswerModePin(req),
        // 書き込み時点でも生成に使った対象・順序が現在の状
        // 態と一致することを照合する（subtask 1334、高2）。
        sql`COALESCE(${openConfirmationTitlesJsonSql(itemId)}, '[]') = ${JSON.stringify(confsForFill.map((c) => c.title))}`,
      ),
    )
    .returning({ id: schema.waitingRequests.id });
  return updated.length > 0;
}

// 確認の集合が変わったとき（追加・改題・役割解除・完了・削
// 除）、依頼の instruction が自動生成の文面なら、変更後の集
// 合での自動文面へ更新する（item 139 subtask 1319 で追加時
// の照合として導入し、subtask 1324 のレビュー指摘・高1で変
// 更全般へ一般化）。古い文面が残ると、表示される確認範囲と
// 実際の応答範囲が食い違う（改題前のタイトルが残る／外れた
// 確認が残る）。
// 追随の対象は、文面の生成元（instruction_auto = 1）で決め
// る（item 139 subtask 1328、Codex先生の再々レビュー指摘・
// 中）：subtask 1324 までは「変更前の自動文面との文字列一
// 致」で判定していたため、並べ替えで保存済み文面のタイトル
// 順がずれると自動文面でも追随が止まり、手書き文面が確認タ
// イトルと偶然一致すると書き換え対象になる誤判定があった。
// 生成元が自動の文面だけを、現在の集合から組み直した文面へ
// 更新する（手で書かれた文面は生成元が 0 のため触らない）。
// prev は呼び出し側が組み立てた変更前の文面で、追随の要否
// の当たり付け（どちらの方式の文面が変わり得たか）にだけ使
// う。書き換えの可否そのものは生成元で決める。
// あわせて単独依頼では、対象の資格（未完了かつ
// waiting_role='confirmation'）もここで揃える（subtask
// 1328、指摘・中）：未完了のまま役割を失った対象は、文面だ
// けを消して対象を残すことはせず、ひもづけ自体を外して対
// 象なしの単独依頼にする（対象なしの単独依頼は「応答がサ
// ブタスクを完了させない」既存の形で、依頼自体の解決だけ
// を行う）。自動文面は対象と一緒に消し、手書き文面は依頼
// 自体の文面として残す。対象が完了した・削除された場合は
// ひもづけを保持する（対象の版・文面と一体の記録として残
// す既存仕様で、応答は依頼自体の解決だけを行う。T13・
// subtask 1275 で固定）：自動文面だけを消す。
async function refreshWaitingInstructionForConfirmationChange(
  ctx: Ctx,
  itemId: number,
  prev: { setText: string | null; targetTitle: string | null },
): Promise<void> {
  if (prev.setText == null && prev.targetTitle == null) return;
  const db = ctx.db<typeof schema>();
  const [req] = await db
    .select()
    .from(schema.waitingRequests)
    .where(
      and(
        eq(schema.waitingRequests.itemId, itemId),
        eq(schema.waitingRequests.state, "open"),
      ),
    )
    .limit(1);
  if (!req) return;
  const [item] = await db
    .select({ status: schema.items.status })
    .from(schema.items)
    .where(eq(schema.items.id, itemId))
    .limit(1);
  const mode = resolveWaitingAnswerMode(req, item?.status ?? null);
  if (mode === "standalone") {
    if (req.targetSubtaskId == null) return;
    const [sub] = await db
      .select({
        title: schema.subtasks.title,
        done: schema.subtasks.done,
        waitingRole: schema.subtasks.waitingRole,
      })
      .from(schema.subtasks)
      .where(eq(schema.subtasks.id, req.targetSubtaskId))
      .limit(1);
    const eligible =
      sub != null && sub.done === 0 && sub.waitingRole === "confirmation";
    if (!eligible) {
      if (sub != null && sub.done === 0) {
        // 未完了のまま役割を失った対象（subtask 1328、指摘・
        // 中の対象ケース）：ひもづけを外す。書き込み時点でも
        // 対象と方式を条件に含め、並行して付け替えられた対象
        // は外さない。自動文面は対象と一緒に消し、手書き文面
        // は依頼自体の文面として残す。自動文面を消す場合は、
        // 書き込み時点の生成元と文面も条件に含める（item 139
        // subtask 1330、レビュー指摘・中2）：読み取りの直後に
        // 同版の再確認登録が同じ文字列を明示指定して手書きへ
        // 切り替えていたら、この切り離しは文面に触らない。
        await db
          .update(schema.waitingRequests)
          .set({
            targetSubtaskId: null,
            ...(req.instructionAuto === 1
              ? { instruction: null, instructionAuto: 0 }
              : {}),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(schema.waitingRequests.id, req.id),
              eq(schema.waitingRequests.state, "open"),
              eq(schema.waitingRequests.targetSubtaskId, req.targetSubtaskId),
              waitingAnswerModePin(req),
              // 書き込み時点でも対象が「未完了のまま役割を失っ
              // た」状態であることを照合する（item 139 subtask
              // 1332、中1）：読み取りの後に確認役割が復元されて
              // いたら、有効に戻った対象を外さない。
              sql`EXISTS (SELECT 1 FROM subtasks s WHERE s.id = ${req.targetSubtaskId} AND s.done = 0 AND (s.waiting_role IS NULL OR s.waiting_role <> 'confirmation'))`,
              ...(req.instructionAuto === 1
                ? [
                    eq(schema.waitingRequests.instructionAuto, 1),
                    req.instruction == null
                      ? isNull(schema.waitingRequests.instruction)
                      : eq(
                          schema.waitingRequests.instruction,
                          req.instruction,
                        ),
                  ]
                : []),
            ),
          );
      } else if (
        req.instructionAuto === 1 &&
        req.instruction != null &&
        req.instruction !== ""
      ) {
        // 対象が完了した・削除された場合：ひもづけは保持する
        // （対象の版・文面と一体の記録として残し、応答は依頼
        // 自体の解決だけを行う既存仕様。T13・subtask 1275 で
        // 固定）。自動文面だけは、応答範囲に無い確認を表示し
        // 続けないため消す。消去も書き込み時点の生成元と対象
        // を条件に含める（subtask 1330、中2）：読み取りの後に
        // 対象が付け替えられていたら、その依頼の文面は消さな
        // い。
        await db
          .update(schema.waitingRequests)
          .set({ instruction: null, instructionAuto: 0, updatedAt: new Date() })
          .where(
            and(
              eq(schema.waitingRequests.id, req.id),
              eq(schema.waitingRequests.state, "open"),
              eq(schema.waitingRequests.instruction, req.instruction),
              eq(schema.waitingRequests.instructionAuto, 1),
              eq(schema.waitingRequests.targetSubtaskId, req.targetSubtaskId),
              waitingAnswerModePin(req),
              // 書き込み時点でも対象が未完了でないことを照合す
              // る（subtask 1332、中1）：読み取りの後に対象が再
              // 開（未完了へ復帰）していたら、その対象の文面は
              // 消さない。
              sql`NOT EXISTS (SELECT 1 FROM subtasks s WHERE s.id = ${req.targetSubtaskId} AND s.done = 0)`,
            ),
          );
      }
      return;
    }
    // 単独依頼の自動文面は対象のタイトルそのもの。対象の改題
    // だけが追随対象になる。更新は書き込み時点の生成元と対象
    // も条件に含める（subtask 1330、中2）。あわせて、書き込
    // み時点でも対象が未完了の確認であることを照合する
    // （subtask 1332、中1）：読み取りの後に資格を失った対象
    // のタイトルへは追随しない（切り離し側の処理に委ねる）。
    if (req.instructionAuto !== 1) return;
    if (req.instruction == null || req.instruction === "") return;
    if (sub.title === req.instruction) return;
    await db
      .update(schema.waitingRequests)
      .set({
        instruction: sub.title,
        instructionAuto: 1,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.waitingRequests.id, req.id),
          eq(schema.waitingRequests.state, "open"),
          eq(schema.waitingRequests.instruction, req.instruction),
          eq(schema.waitingRequests.instructionAuto, 1),
          eq(schema.waitingRequests.targetSubtaskId, req.targetSubtaskId),
          waitingAnswerModePin(req),
          // 書き込み時点でも対象が資格を持ち、タイトルが生成
          // に使った値のままであることを照合する（subtask
          // 1334、高2）：読み取りの後に改題されていたら、古
          // いタイトルへは追随しない（次の変更で新しいタイト
          // ルへ追随する）。
          sql`EXISTS (SELECT 1 FROM subtasks s WHERE s.id = ${req.targetSubtaskId} AND s.done = 0 AND s.waiting_role = 'confirmation' AND s.title = ${sub.title})`,
        ),
      );
    return;
  }
  // 従来方式：生成元が自動の文面だけを、現在の集合で組み直
  // した文面へ更新する。集合が空になれば文面は残さない（生
  // 成元も 0 へ戻す）。更新は書き込み時点の生成元も条件に含
  // める（item 139 subtask 1330、レビュー指摘・中2）：読み取
  // りの直後に同版の再確認登録が同じ文字列を明示指定して手
  // 書きへ切り替えていたら、その文面は上書きしない。
  if (req.instructionAuto !== 1) return;
  if (req.instruction == null || req.instruction === "") return;
  const confsForRefresh = await openConfirmationSubtasks(ctx, itemId);
  const nextTitles = confsForRefresh.map((c) => c.title);
  const nextText = buildConfirmationInstructionText(nextTitles);
  if (nextText === req.instruction) return;
  await db
    .update(schema.waitingRequests)
    .set({
      instruction: nextText,
      instructionAuto: nextText == null ? 0 : 1,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.waitingRequests.id, req.id),
        eq(schema.waitingRequests.state, "open"),
        eq(schema.waitingRequests.instruction, req.instruction),
        eq(schema.waitingRequests.instructionAuto, 1),
        waitingAnswerModePin(req),
        // 生成に使った対象・順序が書き込み時点でも現在の状
        // 態と一致することを照合する（item 139 subtask
        // 1334、Codex先生の6回目レビュー指摘・高2）：並べ替
        // えの並行更新で、先の処理が計算した古い並びの文面
        // が、後の処理が省いた更新を上書きして残る経路が
        // あった。タイトル列（表示順）が生成時点から変わっ
        // ていたら書き込まない（その変更を起こした処理側の
        // 追随が正しい文面を書く）。
        sql`COALESCE(${openConfirmationTitlesJsonSql(itemId)}, '[]') = ${JSON.stringify(nextTitles)}`,
      ),
    );
}

// 確認サブタスクを対応待ち一覧へ確実に載せる（item 139 subtask
// 1316、2026-11-23。subtask 1319 で Codex先生の完成品レビュー
// 指摘・高3／中1へ対応し、結果を構造化して返す形へ改めた）。
// 背景：item 139 の subtask 1248 のように、実行可能なサブタス
// クが残る案件へ確認サブタスクを足しても、guide42 の移行条件
// （残りが確認だけ）には当たらず、依頼が作られないまま本人の
// 対応待ちタブに出なかった（確認がキュー案件の中に埋もれる
// 事故）。ここでは createSubtask / updateSubtask / startWork の
// 確定後に、対象の確認サブタスクについて掲載状態を照合する。
// 保存は既に確定しているため、衝突しても例外では返さない：
// 保存したサブタスクの ID と掲載結果は呼び出し側が応答の別項
// 目で返し、保存後の更新処理（クエリ無効化・優先順位スナップ
// ショット）も通常どおり通る。再送しても、ID が応答で分かる
// ため重複作成にはならない（高3）。
// - 親が対応待ち： instruction の空埋めに加え、既存依頼の対象
//   にこの確認が含まれるか照合する（中1）。従来方式なら含まれ
//   る（「済み」が全確認を完了させる）ため、自動文面は追加後
//   の集合で更新する。単独依頼が別の対象を指している場合は含
//   まれないため、衝突として結果に返す。
// - 親がキュー内（status null）で、別の未解決依頼が既にある
//   場合は新規依頼を作れない（1案件1依頼、migration 0056）。
//   新規に確認化したサブタスクについては衝突を結果に返し、
//   呼び出し側が専用の対応待ち案件を立てる判断ができるように
//   する。既に確認だったサブタスクのタイトル・担当だけの編集
//   は、新規の掲載ではないため衝突にしない（中1の誤検知側）。
// - 未解決依頼が無いキュー内案件では自動で依頼を作らない（理
//   由は関数末尾のコメント参照：明示作成の前提を守るため）。
// opts.alreadyConfirmation は、保存前から未完了の確認だったサ
// ブタスクへの保存（updateSubtask）であることを示す。
async function surfaceConfirmationSubtaskRequest(
  ctx: Ctx,
  itemId: number,
  subtaskId: number,
  opts?: { alreadyConfirmation?: boolean },
): Promise<WaitingSurfaceResult> {
  const db = ctx.db<typeof schema>();
  const [sub] = await db
    .select({
      title: schema.subtasks.title,
      done: schema.subtasks.done,
      waitingRole: schema.subtasks.waitingRole,
      itemId: schema.subtasks.itemId,
    })
    .from(schema.subtasks)
    .where(eq(schema.subtasks.id, subtaskId))
    .limit(1);
  if (!sub || sub.itemId !== itemId) return WAITING_SURFACE_NEUTRAL;
  if (sub.done !== 0 || sub.waitingRole !== "confirmation") {
    return WAITING_SURFACE_NEUTRAL;
  }
  const [item] = await db
    .select({ status: schema.items.status })
    .from(schema.items)
    .where(eq(schema.items.id, itemId))
    .limit(1);
  if (!item) return WAITING_SURFACE_NEUTRAL;
  // open な依頼を1件読む（掲載結果と対象判定の実測用）。
  const loadOpenRequest = async () =>
    (
      await db
        .select({
          targetSubtaskId: schema.waitingRequests.targetSubtaskId,
          answerMode: schema.waitingRequests.answerMode,
          publishedAt: schema.waitingRequests.publishedAt,
        })
        .from(schema.waitingRequests)
        .where(
          and(
            eq(schema.waitingRequests.itemId, itemId),
            eq(schema.waitingRequests.state, "open"),
          ),
        )
        .limit(1)
    )[0];
  if (item.status === "対応待ち") {
    await fillWaitingInstructionFromConfirmation(ctx, itemId);
    const req = await loadOpenRequest();
    // 掲載結果は実際の一覧と同じ条件で返す（item 139 subtask
    // 1324、レビュー指摘・高2）：open な依頼が無い・未掲載の
    // 場合は listed: false で、「掲載済み」とは偽らない。従来
    // は依頼の有無や掲載状態を見ずに listed: true を返してい
    // た。対象判定は方式の単一判定（高3）で行う：従来方式は
    // 全確認が対象、単独依頼はひもづけ先だけが対象。
    if (!req) return { listed: false, conflict: false, message: null };
    const mode = resolveWaitingAnswerMode(req, item.status);
    if (!waitingRequestCoversSubtask(mode, req, subtaskId)) {
      // 既存依頼が別の対象への単独依頼で、この確認はその応答の
      // 対象に含まれない。ただし保存前から確認だったサブタスク
      // の編集（タイトル・担当等）は新規の掲載ではないため衝突
      // にしない（レビュー指摘・中1：alreadyConfirmation はこ
      // の分岐でも参照する。従来はキュー内分岐でしか見ていな
      // かった）。
      if (opts?.alreadyConfirmation) return WAITING_SURFACE_NEUTRAL;
      return {
        listed: false,
        conflict: true,
        message: `確認サブタスク「${sub.title}」は、対応待ちの既存の確認依頼の対象に含まれていません（既存の依頼は別の対象への単独依頼です）。サブタスク自体は保存済みですが、このままでは本人の確認に含まれません。専用の対応待ち案件を立ててください`,
      };
    }
    return {
      listed: req.publishedAt != null,
      conflict: false,
      message: null,
    };
  }
  if (item.status !== null) return WAITING_SURFACE_NEUTRAL;
  const open = await loadOpenRequest();
  if (open) {
    const mode = resolveWaitingAnswerMode(open, item.status);
    if (waitingRequestCoversSubtask(mode, open, subtaskId)) {
      // この確認を対象に含む依頼が既にある：instruction の空埋め
      // だけして終わる（掲載状態は作成側の指定を尊重し、結果は
      // 実測で返す）。
      await fillWaitingInstructionFromConfirmation(ctx, itemId);
      return {
        listed: open.publishedAt != null,
        conflict: false,
        message: null,
      };
    }
    if (opts?.alreadyConfirmation) {
      // 保存前から確認だったサブタスクの編集（タイトル・担当
      // 等）は新規の掲載ではないため、既存依頼との衝突にはし
      // ない（レビュー指摘・中1の誤検知側）。
      return WAITING_SURFACE_NEUTRAL;
    }
    return {
      listed: false,
      conflict: true,
      message: `確認サブタスク「${sub.title}」を対応待ち一覧へ載せられませんでした：この案件には既に未解決の確認依頼があります（1案件1依頼のため新規の依頼を作れません）。サブタスク自体は保存済みですが、このままでは本人の対応待ちに表示されません。専用の対応待ち案件を立ててください`,
    };
  }
  // 未解決依頼が無い場合は、ここでは新規依頼を作らない。既存の
  // 前提（waitingStandaloneResponse / waitingRecheck のテスト群）：
  // キュー内の案件への単独依頼は、呼び出し側が createWaitingRequest
  // や registerWaitingRecheck で対象・版・掲載可否を明示して作る
  // もので、サブタスク作成だけで自動発行すると、その後の明示作成
  // が「既に未解決の確認依頼があります」で失敗し、版照合や未掲載
  // の前提が崩れる。したがって自動掲載は、残りが確認だけになって
  // 対応待ちへ移る経路（guide42。依頼はトリガーが掲載済みで作り、
  // instruction は fillWaitingInstructionFromConfirmation が埋める）
  // に一本化し、キュー内での衝突だけをここで結果として返す。
  return WAITING_SURFACE_NEUTRAL;
}

// 版トークン（2026-11-18、第5ラウンド指摘2）：着手が作った行を
// 「着手が書いた版そのもの」として識別するための一意なトークン。
// startWork / createSubtask は、作成するサブタスク行と設定する
// 活動文にこのトークンを保存する。対象行への後続の書き込みは、
// DB トリガー（migration 0029）がトークンを自動で別値へ更新する
// ため、補償は「ID＋トークンが着手時のものと一致する行」だけを
// 対象にすれば、作成後に編集された行や、別操作が同じ値で書き
// 直した活動文を誤って巻き戻すことがない。
function newWriteToken(): string {
  return crypto.randomUUID();
}

// 補償0行時の残存確認（2026-11-18、第7ラウンド指摘2）：版トークン
// 照合つきの削除・復元が0行になったとき、その理由は「後続の版が
// 残っている（トークンが進んだ）」と「別操作ですでに削除された」
// の2通りあり、行数だけでは区別できない。そこで対象行を ID
// （活動文は担当者名）で読み直し、残っていれば現況を、無ければ
// null を返す。呼び出し側はこの結果で応答（残存行の ID・状態の
// 提示／「すでに削除済み」の明示）を組み分ける。
async function readSurvivingSubtaskState(
  ctx: Ctx,
  subtaskId: number,
): Promise<z.infer<typeof survivingSubtaskStateShape> | null> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select({
      id: schema.subtasks.id,
      title: schema.subtasks.title,
      done: schema.subtasks.done,
      startAt: schema.subtasks.startAt,
    })
    .from(schema.subtasks)
    .where(eq(schema.subtasks.id, subtaskId))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    done: row.done !== 0,
    start_at: row.startAt ?? null,
  };
}

async function readSurvivingActivityState(
  ctx: Ctx,
  name: string,
  itemId?: number | null,
): Promise<z.infer<typeof survivingActivityStateShape> | null> {
  const db = ctx.db<typeof schema>();
  // 割り当て単位の分離（2026-11-19、指摘2）：同じ名前の行が案件ごとに
  // 複数あり得るため、itemId が渡されたらその割り当ての行だけを読む。
  // 省略時は従来どおり名前で引く（汎用行などの呼び出し用）。
  const rows = await db
    .select({
      name: schema.peopleActivities.name,
      activity: schema.peopleActivities.activity,
      itemId: schema.peopleActivities.itemId,
    })
    .from(schema.peopleActivities)
    .where(
      itemId === undefined
        ? eq(schema.peopleActivities.name, name)
        : and(
            eq(schema.peopleActivities.name, name),
            itemId == null
              ? isNull(schema.peopleActivities.itemId)
              : eq(schema.peopleActivities.itemId, itemId),
          ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    name: row.name,
    activity: row.activity,
    item_id: row.itemId ?? null,
  };
}

// 補償の対象別結果（2026-11-18、第8ラウンド指摘2）：補償は対象
// （サブタスク／活動文）ごとに独立した try/catch で実行し、結果を
// この形で保持する。後段の対象で例外が出ても、先に確定した対象の
// 結果（削除できた／残存行の現況を取得できた）はそのまま応答へ
// 載せ、例外で終わった対象だけを "unknown"（確認不能）として
// 区別する。従来は補償全体を1つの try で囲んでいたため、後段の
// 例外で先に取得済みの残存情報まで応答から落ちていた。
type SubtaskCompensationOutcome =
  | { kind: "deleted" }
  | {
      kind: "surviving";
      state: z.infer<typeof survivingSubtaskStateShape>;
    }
  | { kind: "gone" }
  | { kind: "unknown"; error: string };

type ActivityCompensationOutcome =
  | { kind: "applied" }
  | {
      kind: "surviving";
      state: z.infer<typeof survivingActivityStateShape>;
    }
  | { kind: "gone" }
  | { kind: "unknown"; error: string };

// 活動文の補償結果に「どの割り当て（担当者名）の結果か」を付けた形
// （2026-11-19、審査7回目指摘1）：試行をまたいだ記録は割り当て単位
// で分離して保持するため、補償結果は名前と組で運ぶ。案件IDは
// startWork の呼び出し内では固定（args.item_id）なので、割り当ての
// 識別は名前で足りる。
type NamedActivityOutcome = {
  name: string;
  outcome: ActivityCompensationOutcome;
  // 補償が効いた（applied）場合に、その補償で確定した割り当ての
  // 現況（2026-11-19、審査8回目指摘1）：既存行があった場合は復元
  // したスナップショットそのもの（{name, activity, item_id}）、無
  // かった場合は補償の削除で「行は存在しない」ことが確定するた
  // め null。applied 以外の結果では使わない（undefined のまま）。
  // 試行をまたぐ記録は、この確定した現況で先行試行の古い観測を上
  // 書きするために使う（noteActivityRestoreOutcomes）。
  appliedState?: z.infer<typeof survivingActivityStateShape> | null;
};

function compensationErrText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// 作成したサブタスクの補償削除（ID＋版トークン照合つき）。削除が
// 効けば "deleted"、0行なら行を読み直して「残っている（現況つき）」
// か「すでに削除済み」かを返し、削除・読み直しのどちらかで例外が
// 出たら "unknown"（確認不能）を返す。この関数自体は throw しない。
async function deleteCreatedSubtaskGuarded(
  ctx: Ctx,
  subtaskId: number,
  token: string,
): Promise<SubtaskCompensationOutcome> {
  const db = ctx.db<typeof schema>();
  let deleted = false;
  try {
    const deletedRows = await db
      .delete(schema.subtasks)
      .where(
        and(
          eq(schema.subtasks.id, subtaskId),
          eq(schema.subtasks.writeToken, token),
        ),
      )
      .returning({ id: schema.subtasks.id });
    deleted = deletedRows.length > 0;
  } catch (e) {
    return { kind: "unknown", error: compensationErrText(e) };
  }
  if (deleted) return { kind: "deleted" };
  try {
    const surviving = await readSurvivingSubtaskState(ctx, subtaskId);
    return surviving
      ? { kind: "surviving", state: surviving }
      : { kind: "gone" };
  } catch (e) {
    return { kind: "unknown", error: compensationErrText(e) };
  }
}

// 活動文の補償（着手前の行があった場合は値＋トークン照合つきで
// 復元、無かった場合は同じ照合で削除）。効けば "applied"、0行なら
// 行を読み直して残存／削除済みを返し、例外が出たら "unknown"
// （確認不能）を返す。この関数自体は throw しない。
async function compensateActivityGuarded(
  ctx: Ctx,
  people: string,
  written: { activity: string; itemId: number },
  token: string,
  prev: { activity: string; itemId: number | null } | null,
): Promise<ActivityCompensationOutcome> {
  const db = ctx.db<typeof schema>();
  let applied = false;
  try {
    if (prev) {
      const restoredRows = await db
        .update(schema.peopleActivities)
        .set({
          activity: prev.activity,
          itemId: prev.itemId,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(schema.peopleActivities.name, people),
            eq(schema.peopleActivities.activity, written.activity),
            eq(schema.peopleActivities.itemId, written.itemId),
            eq(schema.peopleActivities.writeToken, token),
          ),
        )
        .returning({ name: schema.peopleActivities.name });
      applied = restoredRows.length > 0;
    } else {
      const deletedRows = await db
        .delete(schema.peopleActivities)
        .where(
          and(
            eq(schema.peopleActivities.name, people),
            eq(schema.peopleActivities.activity, written.activity),
            eq(schema.peopleActivities.itemId, written.itemId),
            eq(schema.peopleActivities.writeToken, token),
          ),
        )
        .returning({ name: schema.peopleActivities.name });
      applied = deletedRows.length > 0;
    }
  } catch (e) {
    return { kind: "unknown", error: compensationErrText(e) };
  }
  if (applied) return { kind: "applied" };
  try {
    const surviving = await readSurvivingActivityState(
      ctx,
      people,
      written.itemId,
    );
    return surviving
      ? { kind: "surviving", state: surviving }
      : { kind: "gone" };
  } catch (e) {
    return { kind: "unknown", error: compensationErrText(e) };
  }
}

// 複数名の活動文補償の結果統合（2026-11-19、再審査指摘3）：startWork が
// 複数名の活動文を書いた場合、補償は名前ごとに compensateActivityGuarded
// を実行し、応答用に1件へ統合する。代表の優先順位は「確認不能
// （unknown）＞残存（surviving）＞適用済み（applied）＞削除済み
// （gone）」で、最も注意が要る結果を代表にする（1人でも確認不能や
// 残存があれば、全体がきれいに巻き戻ったとは言わない）。
function mergeActivityOutcomes(
  outcomes: ActivityCompensationOutcome[],
): ActivityCompensationOutcome {
  const unknown = outcomes.find((o) => o.kind === "unknown");
  if (unknown) return unknown;
  const surviving = outcomes.find((o) => o.kind === "surviving");
  if (surviving) return surviving;
  if (outcomes.some((o) => o.kind === "applied")) return { kind: "applied" };
  // 空の結果集合は gone ではない（2026-11-19、審査7回目指摘2）：
  // 巻き戻し対象が空（この試行が一度も書き込んでいない）場合、結果
  // が何も無いことは「上書きが残っていない」ことだけを意味し、削
  // 除確認にはならない。従来は空集合が gone に落ち、着手が一度も
  // 触っていない行を「上書きした後に別操作で削除された」と応答が
  // 報告する退行があった。
  if (outcomes.length === 0) return { kind: "applied" };
  return { kind: "gone" };
}

// 応答文面への削除確認の反映（2026-11-19、審査9回目指摘2）：複数名
// の補償結果から代表文面を作ると、統合の代表（確認不能＞残存＞適用
// 済み＞削除済み）に選ばれなかった割り当ての削除確認（gone）が文
// 面から落ちる。事後検証の取り消しで、ある担当者は別操作による削
// 除を確認し、別の担当者は元の文面へ復元した場合、従来は「復元し
// ました」とだけ出て、削除された割り当ての存在が応答から消えてい
// た。代表が gone 自体（全員分が削除確認）の場合は元の文面がその
// 旨を既に伝えているため何も足さず、一部だけ gone の場合に限り、
// 削除済みの一文を足して割り当てごとの結果を文面へ集約する。
function appendPartialGoneNote(
  base: string,
  outcomes: ActivityCompensationOutcome[],
): string {
  if (
    mergeActivityOutcomes(outcomes).kind !== "gone" &&
    outcomes.some((o) => o.kind === "gone")
  ) {
    return `${base}。また、一部の活動文はすでに別操作で削除済みでした`;
  }
  return base;
}

// 巻き戻し結果の解釈替え（2026-11-19、審査5回目指摘2）：バッチ結果が
// 欠けて、その試行が対象行を上書きしたかどうか分からない場合、版
// トークン照合つき補償が0行で既存行が残った（surviving）結果は、
// 「この試行が上書きした後に別操作が書き直した」のか「この試行は
// 一度も上書きしておらず、別操作の版がそのまま残っている」のか判別
// できない。surviving のまま代表にすると、後者でも実際には起きてい
// ない上書きを応答が断定してしまうため、判別不能（unknown）として
// 扱う。補償が効いた（applied）場合はトークン照合が通ったこと自体
// が着地の証拠であるため、そのまま返す。
// 審査8回目指摘2（2026-11-19）：行が無い（gone）場合も判別不能とし
// て扱うように改めた。従来は「どちらの経緯でも『別操作で削除済み』
// で食い違わない」として gone をそのまま返していたが、更新結果が
// 欠けている以上、その行が「この試行が上書きした後に別操作で削除
// された」のか「この試行の上書きが着地する前に別操作で削除されて
// いた（更新は実際には0行）」のかは判別できない。gone のまま代表
// や記録にすると、後者のケースでも応答が「試行で上書きした後に別
// 操作で削除された」と、この試行の上書きまで断定してしまう。行の
// 不在という事実だけでは上書きの着地は確定しないため、surviving
// と同じく unknown として返す（更新結果が取れている名前にはこの
// 解釈替えは適用されず、gone は従来どおり削除確認になる）。
function activityOutcomeForUnknownLanding(
  outcome: ActivityCompensationOutcome,
): ActivityCompensationOutcome {
  if (outcome.kind === "surviving") {
    return {
      kind: "unknown",
      error:
        "活動文の更新結果が欠落しており、巻き戻しも0行だったため、この試行が対象の行を上書きしたかどうか判別できません",
    };
  }
  if (outcome.kind === "gone") {
    return {
      kind: "unknown",
      error:
        "活動文の更新結果が欠落しており、対象の行が存在しないことは確認できましたが、この試行が上書きした後に削除されたのか、上書きが着地する前に削除されていたのか判別できません",
    };
  }
  return outcome;
}

type WaitingOperationRow = typeof schema.waitingOperations.$inferSelect;

async function findWaitingOperation(
  ctx: Ctx,
  operationId: string,
): Promise<WaitingOperationRow | undefined> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.waitingOperations)
    .where(eq(schema.waitingOperations.operationId, operationId))
    .limit(1);
  return rows[0];
}

// 解決済み応答の共通の組み立て（item 69 subtask 1905、D1）：
// 解決レコード（waiting_requests）と解決操作（waiting_operations）
// から latestWaitingResponseShape の1件を作る。種別は操作記録を
// 正とし、無ければレコードの解決種別へ落とす（単発の
// latestWaitingResponse と listSummary の一括読み取りで共用）。
function toLatestWaitingResponse(
  req: Pick<
    WaitingRequestRow,
    "requestId" | "resolvedKind" | "resolvedOperationId" | "resolvedAt"
  >,
  op: WaitingOperationRow | undefined,
): LatestWaitingResponse | null {
  const kind = op?.kind ?? req.resolvedKind;
  if (kind !== "done" && kind !== "redo") return null;
  return {
    request_id: req.requestId,
    kind,
    comment: op?.comment ?? null,
    resolved_at: req.resolvedAt ? req.resolvedAt.toISOString() : null,
  };
}

// 解決操作の一括読み取り（item 69 subtask 1905、D1）：
// listSummary のポーリングで、案件ごとの最新解決応答のコメントを
// N+1 にせず1回の IN 問い合わせで引くためのもの。空なら問い合わせ
// なしで空の対応表を返す。
async function loadWaitingOperationsByIds(
  ctx: Ctx,
  ids: string[],
): Promise<Map<string, WaitingOperationRow>> {
  const map = new Map<string, WaitingOperationRow>();
  if (ids.length === 0) return map;
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.waitingOperations)
    .where(inArray(schema.waitingOperations.operationId, ids));
  for (const r of rows) map.set(r.operationId, r);
  return map;
}

// 案件ごとの最新解決応答の一括読み取り（item 69 subtask 1905、
// D1）：resolved の依頼レコードだけを集め、案件ごとに（解決時刻・
// id）の最新を1件に絞ってから操作記録を一括で引く。単発の
// latestWaitingResponse と同じ「最新の解決済み応答」を返す
// （最新の依頼が open の案件でも、古い解決済み応答があれば拾う）。
async function loadLatestWaitingResponses(
  ctx: Ctx,
): Promise<Map<number, LatestWaitingResponse>> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.waitingRequests)
    .where(eq(schema.waitingRequests.state, "resolved"))
    .orderBy(asc(schema.waitingRequests.id));
  const latest = new Map<number, WaitingRequestRow>();
  for (const r of rows) {
    const cur = latest.get(r.itemId);
    if (!cur) {
      latest.set(r.itemId, r);
      continue;
    }
    const curMs = cur.resolvedAt ? cur.resolvedAt.getTime() : 0;
    const rMs = r.resolvedAt ? r.resolvedAt.getTime() : 0;
    if (rMs > curMs || (rMs === curMs && r.id > cur.id)) {
      latest.set(r.itemId, r);
    }
  }
  const opIds = [...latest.values()]
    .map((r) => r.resolvedOperationId)
    .filter((x): x is string => x != null);
  const ops = await loadWaitingOperationsByIds(ctx, opIds);
  const map = new Map<number, LatestWaitingResponse>();
  for (const [itemId, req] of latest) {
    const resp = toLatestWaitingResponse(
      req,
      req.resolvedOperationId
        ? ops.get(req.resolvedOperationId)
        : undefined,
    );
    if (resp) map.set(itemId, resp);
  }
  return map;
}

// 解決済みの最新応答の読み取り（item 139 subtask 1818、
// 2026-11-29）：waiting_requests の resolved レコード（解決
// 時刻が最新のもの）を正とし、応答種別とコメントは解決操作
// の waiting_operations レコードから引く（コメントの保存先
// はそこだけ）。応答が取り消されると依頼は open に戻り操作
// 記録も削除されるため、取り消し済みの応答はここには出ない。
// 解決レコードが無い案件では null。
async function latestWaitingResponse(
  ctx: Ctx,
  itemId: number,
): Promise<LatestWaitingResponse | null> {
  const db = ctx.db<typeof schema>();
  const [req] = await db
    .select({
      requestId: schema.waitingRequests.requestId,
      resolvedKind: schema.waitingRequests.resolvedKind,
      resolvedOperationId: schema.waitingRequests.resolvedOperationId,
      resolvedAt: schema.waitingRequests.resolvedAt,
    })
    .from(schema.waitingRequests)
    .where(
      and(
        eq(schema.waitingRequests.itemId, itemId),
        eq(schema.waitingRequests.state, "resolved"),
      ),
    )
    .orderBy(
      desc(schema.waitingRequests.resolvedAt),
      desc(schema.waitingRequests.id),
    )
    .limit(1);
  if (!req) return null;
  const op = req.resolvedOperationId
    ? await findWaitingOperation(ctx, req.resolvedOperationId)
    : undefined;
  return toLatestWaitingResponse(req, op);
}

// 再送の対象版照合（subtask 1067 で記録時の版へ変更、1071 で記録済み
// フラグを追加）：同じ operation_id の再送でも、提示された対象版が応答
// を確定した時点の版と違う場合は、別のカードからの流用としてエラーに
// する。版は応答記録（waiting_operations.target_version）に保存してある
// ため、依頼の版が後から変わっても、依頼レコードが削除されても照合
// できる。版を記録済みかどうかは targetVersionRecorded で区別する：
// 1 のときは targetVersion が確定値で、NULL も「版なし」の提示そのもの
// として照合する。0 のときだけ、2026-11-22 より前の未記録の旧記録と
// して、従来どおり依頼レコードの現在値で照合する（後方互換の
// フォールバック。依頼レコードが削除済みの場合は照合材料がないため
// 通す）。
async function assertWaitingOperationTargetVersion(
  ctx: Ctx,
  action: "markWaitingDone" | "requestWaitingRedo" | "answerWaitingRequest",
  op: WaitingOperationRow,
  targetVersion: string | null,
): Promise<void> {
  if (op.targetVersionRecorded === 1) {
    if ((op.targetVersion ?? null) !== (targetVersion ?? null)) {
      throw new Error(
        `${action}: operation_id は別の対象版の応答に使われています`,
      );
    }
    return;
  }
  const db = ctx.db<typeof schema>();
  const [reqRow] = await db
    .select({ targetVersion: schema.waitingRequests.targetVersion })
    .from(schema.waitingRequests)
    .where(eq(schema.waitingRequests.requestId, op.requestId))
    .limit(1);
  if (
    reqRow &&
    (reqRow.targetVersion ?? null) !== (targetVersion ?? null)
  ) {
    throw new Error(
      `${action}: operation_id は別の対象版の応答に使われています`,
    );
  }
}

// 対応待ち応答の照合（対応待ち判定リファイン実装2、item 139 subtask 975、
// 2026-11-22、Codex先生の設計 codex_waiting_refine_20261122.md §4）：
// 「済み」「やり直し」は依頼ID＋対象版で照合する。照合の正は
// waiting_requests のレコード自身で、案件のステータスや
// items.waiting_request_id ではない。応答できるのは、open かつ掲載済み
// （published_at 非 null）で、対象版が提示と一致する依頼だけ：
// - 従来経路は mode "legacy"。消費 UPDATE は従来どおり対応待ちの
//   解除（ステータスをキュー内へ／完了、waiting_request_id を破棄）
//   を行う。
// - 単独依頼は mode "standalone"。消費 UPDATE は案件のステータスを
//   変えない（完了条件を満たす場合の「完了」化だけは「済み」の一般則
//   どおり行う）。ただし subtask 1267 から、対応待ちにいる案件への
//   単独依頼の応答では、残りの確認だけなら新しい依頼を発行して
//   対応待ちに留め、実作業が残ればキューへ戻す（markWaitingDone
//   のバッチ内の後続文。「やり直し」も対称で、対応待ちの案件への
//   単独依頼のやり直しはキューへ戻す）。
// 応答方式は依頼レコード自身の answer_mode で決める（item 139
// subtask 1267、2026-11-23、Codex先生の再レビュー指摘1・高）。
// 従来は案件のステータスで決めていたため、単独依頼を引き継いで
// 対応待ちへ移った案件で「済」を押すと legacy と判定され、確認A
// だけにひもづいた依頼なのに単独Bまで完了してしまった。
// answer_mode が NULL の行だけ、従来どおり案件のステータスで決める
// （後方互換の安全網。0069 は列に DEFAULT 'legacy' を付けて追加
// するため、適用後に NULL の行は生まれない）。
//   ただし subtask 1067（2026-11-22）から、単独依頼の「済」は依頼の
//   target_subtask_id だけを完了し（ひもづけ無しはサブタスクを完了
//   しない）、常設ミッションは残数が正の間は完了にしない。さらに
//   subtask 1071（2026-11-22）から、対象なしの単独依頼では未完了が
//   もともと0件でも親は完了しない（この応答で実際に完了したときに限る）。
// 依頼が無い・別案件のもの・解決／終了済み・未掲載・版が違う場合は
// 失敗し、何も変えない。呼び出し側は catch でこの判定を読み直し、
// 同じ文面で失敗させる。
type WaitingAnswerMode = "legacy" | "standalone";

type AnswerableWaitingRequest = {
  request: WaitingRequestRow;
  mode: WaitingAnswerMode;
};

// 応答方式の単一判定（item 139 subtask 1324、2026-11-23、
// Codex先生の再レビュー指摘・高3）：方式の解釈が fill（文面
// 補完）・surface（掲載結果）・応答処理で食い違うと、対象を
// 保持したまま legacy へ判定変更された依頼で「補完は対象1件
// 分・応答は全件完了」のようなずれが起きる。方式はこの関数
// だけで決める：依頼レコードの answer_mode が正で、NULL の
// 旧行だけ案件のステータスで決める（subtask 1267 の規則）。
function resolveWaitingAnswerMode(
  req: { answerMode: string | null },
  itemStatus: string | null,
): WaitingAnswerMode {
  if (req.answerMode === "legacy" || req.answerMode === "standalone") {
    return req.answerMode;
  }
  return itemStatus === "対応待ち" ? "legacy" : "standalone";
}

// その依頼の応答が、指定の確認サブタスクを対象に含むか（方式
// と同じく単一の判定にする）：従来方式は未完了の確認全件が
// 対象、単独依頼はひもづけ先だけが対象。
function waitingRequestCoversSubtask(
  mode: WaitingAnswerMode,
  req: { targetSubtaskId: number | null },
  subtaskId: number,
): boolean {
  return mode === "legacy" ? true : req.targetSubtaskId === subtaskId;
}

// UPDATE の書き込み時点で、読み取り時点の answer_mode と一致
// することを条件に含めるための部品（NULL は IS NULL で照合
// する）。方式判定は（answer_mode, 案件ステータス）から決ま
// るため、answer_mode を固定すれば、少なくとも記録済みの方式
// が読み取りの後に個別判定で書き換わった書き込みは止められる。
function waitingAnswerModePin(req: {
  answerMode: WaitingAnswerMode | null;
}) {
  return req.answerMode == null
    ? isNull(schema.waitingRequests.answerMode)
    : eq(schema.waitingRequests.answerMode, req.answerMode);
}

// 棚卸しの範囲内で、0073 の直接作成の証拠も個別判定もない依頼を保留する。
function waitingAnswerJudgmentPendingSql() {
  const req = schema.waitingRequests;
  const scope = schema.waitingRequestModeInventoryScope;
  const judgments = schema.waitingRequestModeJudgments;
  return sql<boolean>`(
    EXISTS (SELECT 1 FROM ${scope} WHERE ${req.id} <= ${scope.maxRequestRowId})
    AND ${req.instruction} IS NULL
    AND ${req.targetLabel} IS NULL
    AND ${req.targetVersion} IS NULL
    AND ${req.prerequisites} IS NULL
    AND ${req.doneCriteria} IS NULL
    AND ${req.targetSubtaskId} IS NULL
    AND ${req.sourceOperationId} IS NULL
    AND NOT EXISTS (SELECT 1 FROM ${judgments} WHERE ${judgments.requestId} = ${req.requestId})
  )`;
}

// 本人が応答画面を開いた時点で見た応答範囲（item 139 subtask
// 1328、Codex先生の再々レビュー指摘・高1／高2）：ラウンド2の
// presented_instruction（見た依頼文）を拡張し、方式・対象・
// 対象集合も一緒に送り返して照合する。文面だけでは「文面が
// 同じまま対象や集合が変わった」変更（再確認登録の同版更新
// による対象の付け替え、個別判定による方式変更、確認の追加
// が文面の追随より先に確定した中間状態）を検出できないため。
// 各項目は省略時（undefined）に照合しない＝後方互換。
type PresentedAnswerScope = {
  answerMode?: WaitingAnswerMode | null;
  targetSubtaskId?: number | null;
  confirmationIds?: number[];
  // 本人が見たタイトル（item 139 subtask 1332、Codex先生の
  // 再々々々レビュー指摘・高3）：従来方式は対象集合のタイト
  // ル列（表示順）、単独依頼は対象の表示タイトル（資格がな
  // く表示されなかった場合は null）。同じIDのまま改題され
  // た変更は、文面・方式・対象・対象集合の照合では検出でき
  // ないため、タイトルも読み取りと書き込みの両時点で照合す
  // る。各項目は省略時（undefined）に照合しない＝後方互換。
  confirmationTitles?: string[];
  targetTitle?: string | null;
};

// 従来方式の「済み」が完了させる確認サブタスクのID集合を、
// json_group_array の JSON 文字列で返す標量副問い合わせ
// （subtask 1328）。対象の定義は markWaitingDone の
// completedSubtaskIds（従来方式の副問い合わせ）と完全に一致
// させること：未完了で、明示の確認役割を持つもの。役割が全
// て未設定の旧データだけ、従来のタイトル判定で拾う。
function legacyAnswerScopeJsonSql(itemId: number) {
  return sql<string>`(SELECT json_group_array(id) FROM (
    SELECT s.id
    FROM subtasks s
    WHERE s.item_id = ${itemId} AND s.done = 0 AND (
      s.waiting_role = 'confirmation' OR (
        s.waiting_role IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM subtasks r
          WHERE r.item_id = s.item_id AND r.waiting_role IS NOT NULL
        )
        AND (instr(s.title, '確認') > 0 OR instr(s.title, 'お願い') > 0 OR instr(s.title, '対応待ち') > 0)
      )
    )
    ORDER BY s.id
  ))`;
}

// 従来方式の応答が完了させる対象集合の現在値（ID昇順）。
async function answerScopeConfirmationIds(
  ctx: Ctx,
  itemId: number,
): Promise<number[]> {
  const db = ctx.db<typeof schema>();
  const rows = (await db.all(
    sql`SELECT ${legacyAnswerScopeJsonSql(itemId)} AS ids`,
  )) as unknown as Array<{ ids: string | null }>;
  const raw = rows[0]?.ids;
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v)
      ? v.filter((x): x is number => typeof x === "number")
      : [];
  } catch {
    return [];
  }
}

// 従来方式の応答範囲のタイトル列（表示順）を、json_group_array
// の JSON 文字列で返す標量副問い合わせ（item 139 subtask
// 1332、Codex先生の再々々々レビュー指摘・高3）：対象の定義は
// legacyAnswerScopeJsonSql と完全に一致させ、並びだけ表示順
// （sort_order、id）にする。同じIDのまま確認が改題された変
// 更は、ID集合・依頼文・方式・対象IDの照合では検出できない
// （改題後も依頼文の追随がまだなら全て一致してしまう）ため、
// タイトル列そのものも読み取りと書き込みの両時点で照合する。
function legacyAnswerScopeTitlesJsonSql(itemId: number) {
  return sql<string>`(SELECT json_group_array(title) FROM (
    SELECT s.title
    FROM subtasks s
    WHERE s.item_id = ${itemId} AND s.done = 0 AND (
      s.waiting_role = 'confirmation' OR (
        s.waiting_role IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM subtasks r
          WHERE r.item_id = s.item_id AND r.waiting_role IS NOT NULL
        )
        AND (instr(s.title, '確認') > 0 OR instr(s.title, 'お願い') > 0 OR instr(s.title, '対応待ち') > 0)
      )
    )
    ORDER BY s.sort_order, s.id
  ))`;
}

// json_group_array で組み立てたタイトル列（JSON文字列）を
// 読む。壊れた値でも照合・照会が落ちないよう、読めなければ
// 空配列にする。
function parseScopeTitles(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v)
      ? v.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

// 従来方式の応答範囲のタイトル列の現在値（表示順）。
async function answerScopeConfirmationTitles(
  ctx: Ctx,
  itemId: number,
): Promise<string[]> {
  const db = ctx.db<typeof schema>();
  const rows = (await db.all(
    sql`SELECT ${legacyAnswerScopeTitlesJsonSql(itemId)} AS titles`,
  )) as unknown as Array<{ titles: string | null }>;
  return parseScopeTitles(rows[0]?.titles ?? null);
}

// 単独依頼の対象が「表示されるタイトル」（item 139 subtask
// 1332、高1／高3）：対象が未完了の確認である間だけそのタイ
// トルを返し、それ以外（対象なし・完了済み・役割喪失・別案
// 件のサブタスク）は null を返す。クライアント側の表示導出
// （client/src/waitingCardContent.ts の waitingDisplayScope）
// と一致させること：表示と照合値は同じ対象行から作る。
async function displayedWaitingTargetTitle(
  ctx: Ctx,
  itemId: number,
  targetSubtaskId: number | null,
): Promise<string | null> {
  if (targetSubtaskId == null) return null;
  const db = ctx.db<typeof schema>();
  const [sub] = await db
    .select({
      title: schema.subtasks.title,
      done: schema.subtasks.done,
      waitingRole: schema.subtasks.waitingRole,
    })
    .from(schema.subtasks)
    .where(
      and(
        eq(schema.subtasks.id, targetSubtaskId),
        eq(schema.subtasks.itemId, itemId),
      ),
    )
    .limit(1);
  return sub != null && sub.done === 0 && sub.waitingRole === "confirmation"
    ? sub.title
    : null;
}

async function loadAnswerableWaitingRequest(
  ctx: Ctx,
  action: "markWaitingDone" | "requestWaitingRedo" | "answerWaitingRequest",
  itemId: number,
  requestId: string,
  targetVersion: string | null,
  // 本人が応答画面を開いた時点で見た依頼文（item 139 subtask
  // 1324、Codex先生の再レビュー指摘・高1）：渡された場合だけ
  // 照合する（省略時は従来どおり照合しない＝後方互換）。開い
  // た後に確認が追加・変更されて文面が変わっていたら、見て
  // いない確認まで応答に含めてしまうため、内容の変更として
  // 明確に失敗させる。NULL と空文字は同じ「文面なし」として
  // 照合する。
  presentedInstruction?: string | null,
  // 本人が見た応答範囲（subtask 1328）：方式・対象・対象集
  // 合。渡された項目だけを、解決した現在の方式・対象・集合
  // と照合する。
  presentedScope?: PresentedAnswerScope,
): Promise<AnswerableWaitingRequest> {
  const db = ctx.db<typeof schema>();
  const [item] = await db
    .select()
    .from(schema.items)
    .where(eq(schema.items.id, itemId))
    .limit(1);
  if (!item) {
    throw new Error(`${action}: item ${itemId} not found`);
  }
  const [row] = await db
    .select({
      request: schema.waitingRequests,
      // 単一テーブルの SELECT で Drizzle が相関副問い合わせ内の修飾を外さないようにする。
      judgmentPending: sql<boolean>`${waitingAnswerJudgmentPendingSql()}`,
    })
    .from(schema.waitingRequests)
    .where(eq(schema.waitingRequests.requestId, requestId))
    .limit(1);
  const request = row?.request;
  if (!request || request.itemId !== itemId) {
    throw new Error(
      `${action}: 確認依頼IDが現在の依頼と一致しません（古い依頼への応答では解除できません）。状態は変更しませんでした`,
    );
  }
  if (request.state !== "open") {
    throw new Error(
      `${action}: この確認依頼は既に応答済みです。状態は変更しませんでした`,
    );
  }
  if (request.publishedAt == null) {
    throw new Error(
      `${action}: この確認依頼は未掲載です（納品前・取り下げ中の依頼には応答できません）。状態は変更しませんでした`,
    );
  }
  if ((request.targetVersion ?? null) !== (targetVersion ?? null)) {
    throw new Error(
      `${action}: 対象版が現在の版と一致しません（画面を開いた後に版が差し替わった可能性があります）。状態は変更しませんでした`,
    );
  }
  if (presentedInstruction !== undefined) {
    // 依頼文の照合（subtask 1324、高1）：依頼ID・対象版が同じ
    // でも、開いた後に確認が追加・改題されて文面（＝確認範囲
    // の表示）が変わっていれば、開いていた画面からの応答は見
    // ていない確認まで完了させてしまう。一致しない場合は内
    // 容の変更として失敗させ、最新の内容で応答し直させる。
    if ((presentedInstruction ?? "") !== (request.instruction ?? "")) {
      throw new Error(
        `${action}: 確認依頼の内容が画面を開いた後に変更されています（確認の追加・変更があった可能性があります）。状態は変更しませんでした。最新の内容を確認してから応答し直してください`,
      );
    }
  }
  if (item.status === "対応待ち") {
    if (item.waitingRequestId !== requestId) {
      throw new Error(
        `${action}: 確認依頼IDが現在の依頼と一致しません（古い依頼への応答では解除できません）。状態は変更しませんでした`,
      );
    }
  }
  // 応答方式は依頼レコード自身に保持する（subtask 1267、再レビュー
  // 指摘1・高）：案件のステータスでは決めない。単独依頼を引き継い
  // で対応待ちへ移った案件でも、依頼が standalone なら対象だけを
  // 完了する。判定は単一のヘルパーに集約する（subtask 1324、高3：
  // fill・surface と同じ判定を使う）。
  const mode: WaitingAnswerMode = resolveWaitingAnswerMode(
    request,
    item.status,
  );
  if (row.judgmentPending) {
    throw new Error(
      `${action}: 確認依頼の応答方式の個別判定が未確定です。判定が確定してから応答し直してください`,
    );
  }
  if (presentedScope) {
    // 応答範囲の照合（subtask 1328、高1／高2）：依頼ID・対象
    // 版・文面が全て一致していても、開いた後に方式・対象・
    // 対象集合が変わっていれば、開いていた画面からの応答は
    // 見ていない範囲まで完了させてしまう。一致しない場合は
    // 範囲の変更として失敗させ、最新の内容で応答し直させる。
    if (
      presentedScope.answerMode != null &&
      presentedScope.answerMode !== mode
    ) {
      throw new Error(
        `${action}: 応答方式が画面を開いた後に変更されています（開いた時点：${presentedScope.answerMode}、現在：${mode}）。状態は変更しませんでした。最新の内容を確認してから応答し直してください`,
      );
    }
    if (
      mode === "standalone" &&
      presentedScope.targetSubtaskId !== undefined &&
      (presentedScope.targetSubtaskId ?? null) !==
        (request.targetSubtaskId ?? null)
    ) {
      throw new Error(
        `${action}: 確認依頼の応答対象が画面を開いた後に変更されています。状態は変更しませんでした。最新の内容を確認してから応答し直してください`,
      );
    }
    if (
      mode === "legacy" &&
      action === "markWaitingDone" &&
      presentedScope.confirmationIds !== undefined
    ) {
      const currentIds = await answerScopeConfirmationIds(ctx, itemId);
      const presentedIds = [...presentedScope.confirmationIds].sort(
        (a, b) => a - b,
      );
      if (JSON.stringify(currentIds) !== JSON.stringify(presentedIds)) {
        throw new Error(
          `${action}: 確認の対象が画面を開いた後に変更されています（確認の追加・変更があった可能性があります）。状態は変更しませんでした。最新の内容を確認してから応答し直してください`,
        );
      }
    }
    if (
      mode === "legacy" &&
      action === "markWaitingDone" &&
      presentedScope.confirmationTitles !== undefined
    ) {
      // タイトル列の照合（subtask 1332、高3）：ID集合が同じで
      // も、同じIDの確認が改題されていれば、本人が見た確認と
      // 完了する確認の意味が変わっている。表示順のタイトル列
      // そのものを現在の対象行と照合する。
      const currentTitles = await answerScopeConfirmationTitles(
        ctx,
        itemId,
      );
      if (
        JSON.stringify(currentTitles) !==
        JSON.stringify(presentedScope.confirmationTitles)
      ) {
        throw new Error(
          `${action}: 確認のタイトルが画面を開いた後に変更されています（確認の改題があった可能性があります）。状態は変更しませんでした。最新の内容を確認してから応答し直してください`,
        );
      }
    }
    if (
      mode === "standalone" &&
      presentedScope.targetTitle !== undefined
    ) {
      // 対象タイトルの照合（subtask 1332、高3）：単独依頼でも、
      // 対象の改題は対象IDの照合では検出できない。照合する対
      // 象タイトルは「表示されるタイトル」（資格がある間だけ
      // タイトル、それ以外は null）で、クライアントの表示導
      // 出と一致させる。
      const currentTargetTitle = await displayedWaitingTargetTitle(
        ctx,
        itemId,
        request.targetSubtaskId ?? null,
      );
      if ((presentedScope.targetTitle ?? null) !== currentTargetTitle) {
        throw new Error(
          `${action}: 確認の対象タイトルが画面を開いた後に変更されています（対象の改題・完了・役割変更があった可能性があります）。状態は変更しませんでした。最新の内容を確認してから応答し直してください`,
        );
      }
    }
  }
  if (presentedInstruction !== undefined && request.instructionAuto === 1) {
    // 提示された文面と応答範囲の整合（item 139 subtask 1330、
    // Codex先生の再々々レビュー指摘・高1）：照合値は「本人に
    // 実際に表示された内容」から作られなければならない。自動
    // 文面は応答範囲そのものの表示（従来方式では対象集合から
    // 組み立てた文面、単独依頼では対象のタイトル）なので、提
    // 示された文面が提示された範囲から組み立て直した文面と一
    // 致しなければ、その組み合わせは実在の表示からは作れない
    // （古い文面と新しい対象の混在）。個別の照合（文面・対象・
    // 集合がそれぞれ現在値と一致）だけでは、確認Bの行が確定
    // し文面の追随がまだ走っていない中間状態で「文面は確認A・
    // 対象集合はAとB」の提示が通ってしまうため、組み合わせ自
    // 体の整合もここで見る。手書き文面は範囲の組み立て規則を
    // 持たないため対象外（応答シートが実際の対象タイトルを表
    // 示し、提示対象はその表示から作られる）。
    const presentedText = presentedInstruction ?? "";
    let mismatch = false;
    if (
      mode === "legacy" &&
      action === "markWaitingDone" &&
      presentedScope?.confirmationIds !== undefined
    ) {
      const ids = presentedScope.confirmationIds;
      const rows =
        ids.length === 0
          ? []
          : await db
              .select({
                id: schema.subtasks.id,
                title: schema.subtasks.title,
                sortOrder: schema.subtasks.sortOrder,
              })
              .from(schema.subtasks)
              .where(
                and(
                  eq(schema.subtasks.itemId, itemId),
                  inArray(schema.subtasks.id, ids),
                ),
              );
      if (rows.length !== ids.length) {
        mismatch = true;
      } else {
        const titles = [...rows]
          .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
          .map((r) => r.title);
        mismatch =
          (buildConfirmationInstructionText(titles) ?? "") !== presentedText;
      }
    } else if (
      mode === "standalone" &&
      presentedScope?.targetSubtaskId !== undefined &&
      presentedScope.targetSubtaskId != null
    ) {
      const [sub] = await db
        .select({ title: schema.subtasks.title })
        .from(schema.subtasks)
        .where(
          and(
            eq(schema.subtasks.id, presentedScope.targetSubtaskId),
            eq(schema.subtasks.itemId, itemId),
          ),
        )
        .limit(1);
      mismatch = !sub || sub.title !== presentedText;
    }
    if (mismatch) {
      throw new Error(
        `${action}: 確認依頼の表示内容と応答対象が一致していません（表示が更新途中の可能性があります）。状態は変更しませんでした。最新の内容を確認してから応答し直してください`,
      );
    }
  }
  return { request, mode };
}

// 応答の書き込み時点ガード（subtask 975）：応答記録の operation_id を、
// 提示された依頼が書き込み時点でも応答可能（open かつ掲載済みで対象版
// が一致）な場合にだけ非 NULL になる標量副問い合わせで与える。依頼が
// 差し替わっていれば NULL が入り、NOT NULL 制約でバッチ全体が失敗して
// 巻き戻る（従来の items ベースのガードと同じ流儀で、照合対象を
// waiting_requests へ移したもの）。targetVersion が null の依頼には
// null の提示だけが通り、版がある依頼には同じ版の提示だけが通る。
// subtask 1294（2026-11-23、Codex先生の再々々々々々レビュー指摘1・
// 高）：answer_mode の一致も書き込み時点で照合する。応答方式は読み取
// り時点（loadAnswerableWaitingRequest）で決めてバッチを組み立てる
// ため、読み取りの後・バッチの確定前に setWaitingRequestAnswerMode
// の個別判定が方式を変えると、旧方式で組み立てたバッチがそのまま確
// 定してしまう競合があった。expectedAnswerMode（バッチを組み立てた
// 方式）との一致をガードに含めることで、方式が変わっていればガー
// ドが NULL になってバッチ全体が巻き戻り、呼び出し側は方式変更と
// して明確に失敗させる（応答し直せば判定後の方式で処理される）。
// 判定が同じ方式を記録しただけの場合は列の値が変わらないため、ガー
// ドは通り、判定と応答が同じ方式でそろう。
function waitingAnswerGuardSql(
  operationId: string,
  itemId: number,
  requestId: string,
  targetVersion: string | null,
  expectedAnswerMode: WaitingAnswerMode,
  // 本人が見た依頼文（item 139 subtask 1324、高1）：渡された
  // 場合だけ、書き込み時点の文面との一致もガードに含める。
  // 読み取り（loadAnswerableWaitingRequest）の後・バッチ確定
  // 前に確認が追加・変更されて文面が変わっていたら、ガード
  // が NULL になってバッチ全体が巻き戻る。NULL と空文字は
  // 同じ「文面なし」として照合する（COALESCE）。
  expectedInstruction?: string | null,
  // 本人が見た応答範囲（item 139 subtask 1328、高1／高2）：
  // 渡された項目だけ、書き込み時点の対象・対象集合との一致
  // もガードに含める。読み取りの後に再確認登録の同版更新が
  // 対象を付け替えた／確認が追加された（文面の追随前）場合
  // に、旧い範囲で組み立てたバッチがそのまま確定するのを止
  // める。targetSubtaskId は単独依頼のときに呼び出し側が渡
  // し、confirmationIds は従来方式の「済み」のときに渡す。
  // subtask 1332（高3）：タイトルも書き込み時点で照合する。
  // 読み取り時点の照合（loadAnswerableWaitingRequest）を通過
  // した直後に同じIDの確認が改題され、依頼文の追随がまだ終
  // わっていないと、文面・方式・対象IDは全て一致したまま確
  // 定してしまうため、confirmationTitles（従来方式のタイト
  // ル列、表示順）と targetTitle（単独依頼の表示タイトル）
  // の一致もガードに含める。targetTitle の照合は「表示され
  // るタイトル」の定義どおり：タイトルがある提示は「対象が
  // 書き込み時点でも未完了の確認で、そのタイトルであるこ
  // と」、null の提示は「対象が書き込み時点で完了資格を持た
  // ないこと」で照合する。
  expectedScope?: {
    targetSubtaskId?: number | null;
    confirmationIds?: number[];
    confirmationTitles?: string[];
    targetTitle?: string | null;
  },
) {
  return sql<string>`(SELECT ${operationId} FROM ${schema.waitingRequests} WHERE ${schema.waitingRequests.requestId} = ${requestId} AND ${schema.waitingRequests.itemId} = ${itemId} AND ${schema.waitingRequests.state} = ${"open"} AND ${schema.waitingRequests.publishedAt} IS NOT NULL AND ${schema.waitingRequests.answerMode} = ${expectedAnswerMode} AND NOT ${waitingAnswerJudgmentPendingSql()} AND ${
    targetVersion == null
      ? sql`${schema.waitingRequests.targetVersion} IS NULL`
      : sql`${schema.waitingRequests.targetVersion} = ${targetVersion}`
  }${
    expectedInstruction === undefined
      ? sql``
      : sql` AND COALESCE(${schema.waitingRequests.instruction}, '') = ${expectedInstruction ?? ""}`
  }${
    expectedScope?.targetSubtaskId === undefined
      ? sql``
      : expectedScope.targetSubtaskId == null
        ? sql` AND ${schema.waitingRequests.targetSubtaskId} IS NULL`
        : sql` AND ${schema.waitingRequests.targetSubtaskId} = ${expectedScope.targetSubtaskId}`
  }${
    expectedScope?.confirmationIds === undefined
      ? sql``
      : sql` AND COALESCE(${legacyAnswerScopeJsonSql(itemId)}, '[]') = ${JSON.stringify(
          [...expectedScope.confirmationIds].sort((a, b) => a - b),
        )}`
  }${
    expectedScope?.confirmationTitles === undefined
      ? sql``
      : sql` AND COALESCE(${legacyAnswerScopeTitlesJsonSql(itemId)}, '[]') = ${JSON.stringify(
          expectedScope.confirmationTitles,
        )}`
  }${
    expectedScope?.targetTitle === undefined ||
    expectedScope?.targetSubtaskId == null
      ? sql``
      : expectedScope.targetTitle != null
        ? sql` AND EXISTS (SELECT 1 FROM subtasks s WHERE s.id = ${expectedScope.targetSubtaskId} AND s.done = 0 AND s.waiting_role = 'confirmation' AND s.title = ${expectedScope.targetTitle})`
        : sql` AND NOT EXISTS (SELECT 1 FROM subtasks s WHERE s.id = ${expectedScope.targetSubtaskId} AND s.done = 0 AND s.waiting_role = 'confirmation')`
  })`;
}

// バッチ内の後続文の条件（subtask 975）：応答記録の挿入が先行文で確定
// していれば、依頼はその時点で応答可能だったことが確定している。挿入
// 時のトリガーが依頼を resolved にするため、後続文では state='open'
// ではなく応答記録の存在で照合する（バッチは原子的なため、挿入と後続
// 文の間に別の書き込みが割り込むことはない）。
function waitingAnswerRecordedExists(operationId: string) {
  return sql`EXISTS (SELECT 1 FROM ${schema.waitingOperations} WHERE ${schema.waitingOperations.operationId} = ${operationId})`;
}

// 受け渡し台帳の operation_id（subtask 975）：応答記録の挿入が先行文で
// 確定していれば、同じバッチ内の後続文では応答記録の存在で照合する。
// 依頼レコードは挿入時のトリガーで resolved になるため、waiting_requests
// の state を読むガード（waitingAnswerGuardSql）を後続文で使うと
// NULL になってしまう（先行文の効果が後続文に見えるため）。応答記録
// が無ければ NULL になり、NOT NULL 制約でバッチ全体が巻き戻る。
function waitingAnswerRecordedOperationIdSql(operationId: string) {
  return sql<string>`(SELECT ${operationId} FROM ${schema.waitingOperations} WHERE ${schema.waitingOperations.operationId} = ${operationId})`;
}

// waiting_operations.completedSubtaskIds（JSON文字列）を読む。
// 壊れた値でも応答再生が落ちないよう、読めなければ空配列にする。
function parseCompletedSubtaskIds(raw: string | null): number[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v)
      ? v.filter((x): x is number => typeof x === "number")
      : [];
  } catch {
    return [];
  }
}

// ---- 「済」の後続処理への受け渡し（item 139 ステップ3） ----
// 一覧と取得で、期限ちょうどと時刻欠損を含め同じ条件を使う。
const WAITING_DELIVERY_CLAIM_STALE_MS = 10 * 60 * 1000;

function waitingDoneActionableWhere(now: Date) {
  const deliveries = schema.waitingDoneDeliveries;
  const staleBefore = new Date(now.getTime() - WAITING_DELIVERY_CLAIM_STALE_MS);
  return or(
    inArray(deliveries.status, ["pending", "failed"]),
    and(
      eq(deliveries.status, "claimed"),
      or(isNull(deliveries.claimedAt), lte(deliveries.claimedAt, staleBefore)),
    ),
  );
}

// 「やり直し」の受け渡し（item 139 subtask 611）も同じ条件で判定する。
function waitingRedoActionableWhere(now: Date) {
  const deliveries = schema.waitingRedoDeliveries;
  const staleBefore = new Date(now.getTime() - WAITING_DELIVERY_CLAIM_STALE_MS);
  return or(
    inArray(deliveries.status, ["pending", "failed"]),
    and(
      eq(deliveries.status, "claimed"),
      or(isNull(deliveries.claimedAt), lte(deliveries.claimedAt, staleBefore)),
    ),
  );
}

// 応答処理の書き込み一式を1つの DB バッチで確定させるための型付き
// ヘルパー（batch は空でないタプルを要求するため、先頭と残りに
// 分けて渡す）。応答の記録とステータス変更が片方だけ保存される
// 中間状態を作らない。
async function runWaitingBatch(
  ctx: Ctx,
  statements: BatchItem<"sqlite">[],
): Promise<unknown[]> {
  const [first, ...rest] = statements;
  if (!first) return [];
  const db = ctx.db<typeof schema>();
  return await db.batch([first, ...rest]);
}

// ---- 作業開始の単一入口と自動キュー入り（2026-11-18、Codex設計助言） ----
// 作業開始に伴う案件側の状態変更（完了の再オープン／末尾への順位付与）
// の規則は次のとおりで、実際の判定は着手バッチ内の書き込み時点条件
// 付き UPDATE（buildWorkStartBatchItemUpdate）が書き込み時点の現在
// 値に対して行う（第4ラウンド指摘1）。この buildWorkStartItemPatch
// は、読み取り時点の行から「期間拡張の候補値」と応答用の想定値を
// 計算する補助に役割を縮小した（再オープン／順位の要否は読み取り
// では決めない）。
// 規則：
// - 完了案件 → 再オープン（status=null）し、順位が無ければ末尾に付ける。
// - ステータスなし案件 → 順位が無ければ末尾に付ける。
// - 対応待ち・結果待ち案件 → ステータス・順位・確認依頼IDに一切触ら
//   ない（従来どおり順位なしが原則で、裏側の作業開始で確認依頼を
//   消したり勝手にキューへ入れたりしない）。
// - 既存の順位は絶対に変えない。自動付与は「現在の最大順位+1」への
//   末尾追加だけで、番号の振り直し（dense 化）は一切しない。
// - あわせて、開始したサブタスクの実績開始が案件の開始より前なら、
//   案件の開始もそこまで広げる（従来の expandItemToSubtasks の実績
//   開始分のうち、この開始で生じる分だけを同じ書き込みに含める）。
function isStartedUnfinishedRow(
  row: { done: number; startAt: string | null },
  nowNaive: string,
): boolean {
  // 保存値の区切り文字が「T」でなくても開始判定がぶれないよう、
  // 比較は正規化した値で行う（指摘4）。
  return (
    row.done === 0 &&
    row.startAt != null &&
    cmpNaive(row.startAt, nowNaive) <= 0
  );
}

async function hasStartedUnfinishedSubtask(
  ctx: Ctx,
  itemId: number,
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const nowNaive = tokyoNowNaive(new Date());
  const subs = await db
    .select({ done: schema.subtasks.done, startAt: schema.subtasks.startAt })
    .from(schema.subtasks)
    .where(eq(schema.subtasks.itemId, itemId));
  return subs.some((s) => isStartedUnfinishedRow(s, nowNaive));
}

// listSummary と順位保存で同じ作業中判定を使う。保存日時は原則 JST
// の壁時計。旧データの明示オフセットも扱い、DB の現在時刻と比較する。
const workStartTextSql = sql`trim(${schema.subtasks.startAt})`;
const liveSubtaskSql = sql`
  ${schema.subtasks.done} = 0
  AND ${schema.subtasks.pausedAt} IS NULL
  AND CASE
    WHEN upper(substr(${workStartTextSql}, -1)) = 'Z'
      OR instr(substr(${workStartTextSql}, 11), '+') > 0
      OR instr(substr(${workStartTextSql}, 11), '-') > 0
    THEN julianday(${workStartTextSql})
    ELSE julianday(${workStartTextSql}, '-9 hours')
  END <= julianday('now')
`;
// 開始済み・未完了の判定（事前判定 hasStartedUnfinishedSubtask と
// 同じ条件）。中断中も含む点が「作業中表示」用の liveSubtaskSql
// と異なる：liveSubtaskSql は pausedAt IS NULL を要求するため、
// 事前判定の後で着手と中断が入ると、順位が変わらないまま書き込み
// 時のガードを通ってしまった（2026-11-22、item 195 再レビュー
// 高1）。外す操作の書き込み時照合はこちらを使う。
const startedUnfinishedSql = sql`
  ${schema.subtasks.done} = 0
  AND CASE
    WHEN upper(substr(${workStartTextSql}, -1)) = 'Z'
      OR instr(substr(${workStartTextSql}, 11), '+') > 0
      OR instr(substr(${workStartTextSql}, 11), '-') > 0
    THEN julianday(${workStartTextSql})
    ELSE julianday(${workStartTextSql}, '-9 hours')
  END <= julianday('now')
`;
// Drizzle が SELECT の列名からテーブル名を外しても、外側の id を参照する。
const queueItemWorkingSql = sql<number>`EXISTS (
  SELECT 1 FROM ${schema.subtasks}
  WHERE ${schema.subtasks.itemId} = ${schema.items}.${sql.identifier(schema.items.id.name)}
    AND ${liveSubtaskSql}
)`;

// ---- 並べ替えの順位スナップショットと原子的な保存 ----
type RankRow = {
  id: number;
  status: string | null;
  rank: number | null;
  // 順位の固定（item 128）：0 以外なら固定中。固定行は順位番号その
  // ものを保持し、自動の割り当てでは番号を予約して飛ばす。
  rankLocked: number;
};

const rankColumns = {
  id: schema.items.id,
  status: schema.items.status,
  rank: schema.items.rank,
  rankLocked: schema.items.rankLocked,
};
const rankedOpenSql = sql`${schema.items.rank} IS NOT NULL AND ${schema.items.status} IS NOT '完了'`;
// キュー行の母集団（isQueueRankRow と同じ定義）：順位を持ち、完了済み
// は固定中のものだけが残る。着手計画の作業中スナップショットと、
// 書き込み時の照合はこの母集団で揃える。
const queueRowSql = sql`${schema.items.rank} IS NOT NULL AND (${schema.items.status} IS NOT '完了' OR ${schema.items.rankLocked} <> 0)`;

async function readRankRows(ctx: Ctx): Promise<RankRow[]> {
  return await ctx.db<typeof schema>().select(rankColumns).from(schema.items);
}

function isQueueRankRow(row: RankRow): boolean {
  return row.rank != null && (row.status !== "完了" || row.rankLocked !== 0);
}

function compareRankThenId(a: RankRow, b: RankRow): number {
  return (
    (a.rank ?? Number.MAX_SAFE_INTEGER) -
      (b.rank ?? Number.MAX_SAFE_INTEGER) || a.id - b.id
  );
}

const rankConflictError = "キューの順位が変わりました。最新の状態を読み直してから並べ替えてください";

async function saveRankOrder(
  ctx: Ctx,
  ordered: RankRow[],
  original: RankRow[],
  block?: { slots: number[]; workingIds: ReadonlySet<number> },
  // 「キューから外す」専用（2026-11-22、item 195 の Codex レビュー高1・
  // 高2）：対象の順位解除（rank = NULL）を、残りの詰め直しと同じ
  // 1文の UPDATE で確定させる。以前は詰め直しを先に確定させてから
  // 対象の順位を別文で外していたため、途中で対象の順位・固定状態が
  // 変わると詰め直しだけが残り、対象と別案件が同じ順位を持つ中間
  // 状態まで DB に通っていた。スナップショット照合（対象を含む
  // 全順位行の id／rank／rank_locked）が文の条件に入るため、対象の
  // 状態が読み取りから変わっていれば文全体が0行になり何も書かれ
  // ない。あわせて作業中・完了の対象は書き込み時点でも照合する
  // （高2：事前読み取りだけでは、読み取り後に着手した案件の順位を
  // 外せてしまった）。removal.rank／rankLocked は呼び出し側が
  // スナップショットから読んだ対象の前提値で、UPDATE 文の条件でも
  // 対象行がその順位と固定状態を持つことを照合する（2026-11-22、
  // item 195 再レビュー中1）。
  removal?: { targetId: number; rank: number; rankLocked: number },
): Promise<void> {
  return saveRankOrderOn(
    ctx.db<typeof schema>(),
    ordered,
    original,
    block,
    removal,
  );
}

// 順位保存の本体。db には通常の DB ハンドルかトランザクションを渡す
// （手動の並べ替えの学習イベントと同一トランザクションで確定させる
// 場合、トランザクションを渡す。2026-11-22、item 139 subtask 963
// の Codex レビュー高）。
type RankOrderDb = { all<T>(query: SQL): Promise<T[]> };

async function saveRankOrderOn(
  db: RankOrderDb,
  ordered: RankRow[],
  original: RankRow[],
  block?: { slots: number[]; workingIds: ReadonlySet<number> },
  removal?: { targetId: number; rank: number; rankLocked: number },
): Promise<void> {
  if (block) {
    // 旧ブロック保存（reorderQueueBlock 専用）：スロットの付け替え。
    // 固定行の移動は呼び出し側で拒否済み。
    const changes = ordered.flatMap((row, index) => {
      const rank = block.slots[index]!;
      return row.rank === rank ? [] : [[row.id, rank]];
    });
    if (changes.length === 0) return;
    const expected = ordered
      .slice()
      .sort((a, b) => a.id - b.id)
      .map((row) => [row.id, row.rank, Number(block.workingIds.has(row.id))]);
    const updated = await db.all(sql`
      UPDATE ${schema.items}
      SET rank = assignments.new_rank
      FROM (
        SELECT
          json_extract(value, '$[0]') AS item_id,
          json_extract(value, '$[1]') AS new_rank
        FROM json_each(${JSON.stringify(changes)})
        WHERE (
          SELECT json_group_array(json_array(id, rank, working))
          FROM (
            SELECT id, rank, ${queueItemWorkingSql} AS working FROM ${schema.items}
            WHERE ${rankedOpenSql}
            ORDER BY id
          )
        ) = ${JSON.stringify(expected)}
        AND NOT EXISTS (SELECT 1 FROM items WHERE rank_locked <> 0)
      ) AS assignments
      WHERE ${schema.items.id} = assignments.item_id
      RETURNING id
    `);
    if (updated.length === 0) {
      throw new Error(
        "キューの順位またはブロックの顔ぶれが変わりました。最新の状態を読み直してから並べ替えてください",
      );
    }
    return;
  }

  const segmentById = new Map<number, number>();
  let segment = 0;
  for (const row of original.filter(isQueueRankRow).sort(compareRankThenId)) {
    if (row.rankLocked) segment = row.rank!;
    else segmentById.set(row.id, segment);
  }
  const changes: (number | null)[][] = [];
  const pending: number[] = [];
  let cursor = 1;
  segment = 0;
  for (const row of ordered) {
    if (row.rankLocked) {
      if (row.rank == null || row.rank < cursor) {
        throw new Error("固定順位の手前に空きがありません。並べ替えは保存しませんでした");
      }
      segment = row.rank;
      cursor = segment + 1;
      continue;
    }
    if (row.rank == null) pending.push(row.id);
    else if (segmentById.get(row.id) !== segment) {
      throw new Error("固定順位をまたぐ並べ替えはできません");
    }
    if (row.rank !== cursor) changes.push([row.id, cursor]);
    cursor++;
  }
  // 外す対象の順位解除も同じ文の割り当てに入れる（詰め直しだけが
  // 先に確定する中間状態を作らない）。
  if (removal) changes.push([removal.targetId, null]);
  // 外す対象の前提照合（2026-11-22、item 195 再レビュー中1）：
  // 対象がスナップショットに存在し、順位を持ち、呼び出し側の前提
  // （順位・固定状態）と一致すること。対象が取得後に削除されたり
  // 順位なしになったり、固定状態が変わったりしていれば、他案件の
  // 詰め直しを書き込む前に競合として失敗させる。順位なしの冪等
  // 成功は呼び出し側が saveRankOrder を呼ばずに返すため、ここで
  // 順位なしは競合扱いにする。
  if (removal) {
    const targetRow = original.find((row) => row.id === removal.targetId);
    if (
      !targetRow ||
      targetRow.rank == null ||
      targetRow.rank !== removal.rank ||
      targetRow.rankLocked !== removal.rankLocked
    ) {
      throw new Error(rankConflictError);
    }
  }
  if (changes.length === 0) return;
  const expected = original
    .filter((row) => row.rank != null)
    .sort((a, b) => a.id - b.id)
    .map((row) => [row.id, row.rank, row.rankLocked !== 0 ? 1 : 0]);
  // 外す場合の書き込み時点の追加照合（高2・再レビュー高1）：対象が
  // 開始済みで未完了のサブタスクを持つ（中断中も含む。事前判定
  // hasStartedUnfinishedSubtask と同じ条件の startedUnfinishedSql
  // を使う。liveSubtaskSql は中断中を作業中に数えないため、開始
  // 直後に中断された案件がここを通ってしまった）または完了に変わっ
  // ていたら、詰め直しも順位解除も一切書かない。あわせて対象行が
  // 前提の順位と固定状態をまだ持つことも文の条件にする（再レビュー
  // 中1：スナップショット取得から UPDATE までの間に対象の順位・
  // 固定が変わっても、文全体が不成立になる）。
  const removalGuard = removal
    ? sql`
      AND NOT EXISTS (
        SELECT 1 FROM subtasks
        WHERE subtasks.item_id = ${removal.targetId}
          AND ${startedUnfinishedSql}
      )
      AND NOT EXISTS (
        SELECT 1 FROM items removal_target
        WHERE removal_target.id = ${removal.targetId}
          AND removal_target.status = '完了'
      )
      AND EXISTS (
        SELECT 1 FROM items removal_target
        WHERE removal_target.id = ${removal.targetId}
          AND removal_target.rank = ${removal.rank}
          AND removal_target.rank_locked = ${removal.rankLocked}
      )`
    : sql``;
  const updated = await db.all(sql`
    UPDATE ${schema.items}
    SET rank = assignments.new_rank
    FROM (
      SELECT
        json_extract(value, '$[0]') AS item_id,
        json_extract(value, '$[1]') AS new_rank
      FROM json_each(${JSON.stringify(changes)})
      WHERE (
        SELECT json_group_array(json_array(id, rank, rank_locked))
        FROM (
          SELECT id, rank, rank_locked FROM ${schema.items}
          WHERE rank IS NOT NULL
          ORDER BY id
        )
      ) = ${JSON.stringify(expected)}
      AND NOT EXISTS (
        SELECT 1 FROM json_each(${JSON.stringify(pending)}) candidate
        WHERE NOT EXISTS (
          SELECT 1 FROM items i
          JOIN waiting_queue_holds h ON h.item_id = i.id
          WHERE i.id = candidate.value AND i.rank IS NULL
            AND h.restore_pending = 1 AND h.restore_rank IS NULL
            AND (i.status IS NULL OR (i.status = '対応待ち'
              AND EXISTS (SELECT 1 FROM waiting_queue_runnable_items r WHERE r.item_id = i.id)))
        )
      )${removalGuard}
    ) AS assignments
    WHERE ${schema.items.id} = assignments.item_id
    RETURNING id
  `);
  if (updated.length === 0) {
    throw new Error(rankConflictError);
  }
}

// ---- 手動の並べ替えの学習・第1段階（item 139 subtask 963、2026-11-22、
// Codex先生の相談4の設計。subtask 1004 で Codex レビュー指摘を修正） ----
// 手動の並べ替え1回＝ queue_reorder_events に1行だけ記録する
// （第1段階は「記録のみ」。集計・提案・自動適用は後の段階）。
// 順位の保存とイベントの挿入は、saveRankOrderWithReorderEvent が
// 同じトランザクションで確定させる（2026-11-22、subtask 963 の
// Codex レビュー高：以前は保存の後に別文で挿入しており、挿入の失敗で
// 順位だけが残ったり、保存と読み直しの間に挟まった別の並べ替えの
// 結果を拾ったりした）。イベントは、保存に使った変更前後の順序から
// 作る。保存後に順位を読み直して作ることはしない。
// - 記録するのは「動かした案件」1件だけ。追い越されたことで順位が
//   ずれただけの案件（1操作で複数件の順位が変わる場合の、動かされた
//   側）には行を作らない。追い越した案件は、その1イベントに含まれる
//   比較（overtaken_item_ids）として記録し、先頭への移動で20件追い
//   越しても独立した20回の判断としては集計しない。追い越した案件は、
//   保存前後で対象との相対順が逆転した案件から求める（2026-11-22、
//   subtask 963 の Codex レビュー中1：欠番を詰めながら移動しても
//   取りこぼさない。順位の範囲では判定しない）。
// - 動かした案件を除いた残りの相対順が保存前後で変わっていたら、
//   申告された1件の移動として説明できない並べ替えなので、順位は
//   保存するがイベントは作らない（学習に混ぜない）。
// - 動かした案件は呼び出し側が申告する：moveItemRank は args.id、
//   reorderItems／reorderQueueBlock はクライアントが送る
//   moved_item_id（ドラッグした行・▲▼で動かした行）。申告が無い
//   保存では、どれが意図的に動かした案件か順位だけでは区別できない
//   （1段のドラッグでは動かした側と追い越された側がどちらも1段
//   ずれる）ため、誤って記録するより記録しない。
// - 自動の順位変更はここを通らない：startWork の採番、対応待ち・
//   自動掃除の待避／復帰、完了時の詰め直し、backfillItemRanks は
//   saveRankOrder を直接呼ぶか別経路のため、記録されない。updateItem
//   の順位指定や setQueueMembership のキュー出し入れも並べ替え操作
//   ではないため対象外。
// - 属性は構造化されたものだけ（computeWorkAvailability と同じ分類
//   で数えたサブタスク件数＋案件の category／priority／deadline／
//   est_start_at）。ブロック／未来の理由別件数も理由別に保存する
//   （blocked_reason_counts／future_reason_counts。2026-11-22、
//   subtask 963 の Codex レビュー中2）。依頼元はボードに構造化
//   フィールドが無いため常に NULL。NULL は「依頼元なし」ではなく
//   「不明・未収集」を意味し、依頼元や明示的な依存関係を使う集計は
//   データが揃ってから有効にする（第2段階以降）。
// - operation_id：1回の手動並べ替え操作を一意に識別する ID
//   （クライアント発行。無い場合はサーバーが生成する）。応答が失われて
//   再送された場合も、同じ operation_id では1イベントだけが残る。
//   再送は、ハンドラ先頭の再生チェックで記録済みのイベントを返して
//   成功扱いにする。再生チェックは案件と経路に加えて、リクエスト
//   内容の指紋（request_fingerprint：方向や要求順序を含むリクエスト
//   内容からサーバーが作る文字列）まで一致を要求する（2026-11-22、
//   subtask 1021、Codex 再レビュー中②：同じ operation_id で同じ
//   案件への逆操作を送っても成功として再生されていた）。内容の
//   違うリクエストは流用として失敗させる。同じ操作が並行送信され、
//   冒頭の再生チェックを両方とも通過した後に保存が競合で失敗した
//   場合も、記録済みイベントを再照合して同じ扱いにする
//   （saveManualReorderWithReplayRecheck）。
//   再照合は保存の失敗だけでなく、保存前の競合・早期返却にも適用
//   する（2026-11-22、subtask 1023、Codex 再々レビュー中①）：
//   先行リクエストが冒頭の再生チェックと順位の読み取りの間に確定
//   すると、後続は変更後の順位を読んで expected_ordered_ids や
//   expected_rank_snapshot の照合で保存前に競合になったり、
//   moveItemRank では対象が端に着いていて moved:false の早期返却に
//   なったりして、同一の再送でも成功を返せなかった。再照合の共通
//   処理は recheckRecordedReorderEvent。
//   指紋には reorderItems の expected_rank_snapshot（順位と固定
//   状態の前提）も含める（2026-11-22、subtask 1023、Codex
//   再々レビュー中②）。指紋が無い旧行（0054 以前、
//   request_fingerprint が NULL）は、同じリクエストかどうか内容を
//   確認できないため、再送としては扱わない（流用と同じく失敗
//   させる）。
// - 移動の有無・方向（move_up／move_down）・先頭／末尾の判定は、
//   保存前後の並びの中での位置（インデックス）で行う（2026-11-22、
//   subtask 1021、Codex 再レビュー中①）。順位番号は詰め直しで
//   動くため方向の判定には使わない：欠番のある並びで1つ下げると、
//   詰め直し後の順位番号が移動前より小さくなり、番号の比較では
//   繰り下げが繰り上げに化けた。from_rank／to_rank は履歴の表示値
//   として保存するだけにし、順位番号が偶然同じでも並びの中の
//   位置が変わっていれば移動として記録する。

// 保存前後の順序で、対象との相対順が逆転した案件（追い越した案件）。
function overtakenByInversion(
  beforeIds: number[],
  afterIds: number[],
  movedItemId: number,
): number[] {
  const beforePos = new Map(beforeIds.map((id, i) => [id, i] as const));
  const afterPos = new Map(afterIds.map((id, i) => [id, i] as const));
  const movedBefore = beforePos.get(movedItemId);
  const movedAfter = afterPos.get(movedItemId);
  if (movedBefore == null || movedAfter == null) return [];
  return beforeIds.filter((id) => {
    if (id === movedItemId) return false;
    const wasBefore = beforePos.get(id)! < movedBefore;
    const isBefore = afterPos.get(id)! < movedAfter;
    return wasBefore !== isBefore;
  });
}

// 動かした案件を除いた残りの相対順が、保存前後で同じか。
function restOrderUnchanged(
  beforeIds: number[],
  afterIds: number[],
  movedItemId: number,
): boolean {
  const before = beforeIds.filter((id) => id !== movedItemId);
  const after = afterIds.filter((id) => id !== movedItemId);
  return (
    before.length === after.length &&
    before.every((id, i) => id === after[i])
  );
}

// work_availability のサブタスク分類を、理由別の件数に集計する。
// blocked／future の理由だけを数える（startable／done の理由は
// 件数列に既にあるため、ここでは扱わない）。
function countAvailabilityReasons(subtasks: SubtaskAvailability[]): {
  blocked: Record<string, number>;
  future: Record<string, number>;
} {
  const blocked: Record<string, number> = {};
  const future: Record<string, number> = {};
  for (const sub of subtasks) {
    if (sub.category === "blocked") {
      blocked[sub.reason] = (blocked[sub.reason] ?? 0) + 1;
    } else if (sub.category === "future") {
      future[sub.reason] = (future[sub.reason] ?? 0) + 1;
    }
  }
  // キーを並べ替えて、JSON の見た目を安定させる。
  const sorted = (counts: Record<string, number>) =>
    Object.fromEntries(
      Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
  return { blocked: sorted(blocked), future: sorted(future) };
}

// operation_id で記録済みの並べ替えイベントを探す（再送の再生用）。
// 見つからなければ null を返す。
async function findQueueReorderEventByOperationId(
  ctx: Ctx,
  operationId: string,
): Promise<{
  itemId: number;
  source: schema.QueueReorderSource;
  requestFingerprint: string | null;
} | null> {
  const rows = await ctx
    .db<typeof schema>()
    .select({
      itemId: schema.queueReorderEvents.itemId,
      source: schema.queueReorderEvents.source,
      requestFingerprint: schema.queueReorderEvents.requestFingerprint,
    })
    .from(schema.queueReorderEvents)
    .where(eq(schema.queueReorderEvents.operationId, operationId))
    .limit(1);
  return rows[0] ?? null;
}

// リクエスト内容の指紋（subtask 1021）：経路ごとに、方向や要求順序
// を含むリクエストの内容から作る。operation_id とあわせてイベント
// に保存し、再生チェックで「同じ操作の再送か」を内容まで含めて
// 判定するために使う。サーバー生成の operation_id は再送と衝突
// しないため、指紋が意味を持つのはクライアント発行の
// operation_id を使う場合だけ。
function moveItemRankRequestFingerprint(
  id: number,
  direction: "up" | "down",
): string {
  return ["move_item_rank", String(id), direction].join("\n");
}

function reorderItemsRequestFingerprint(
  movedItemId: number,
  orderedIds: number[],
  expectedOrderedIds: number[],
  expectedRankSnapshot:
    | { id: number; rank: number; rank_locked: boolean }[]
    | undefined,
): string {
  // expected_rank_snapshot（順位と固定状態の前提）も指紋に含める
  // （2026-11-22、subtask 1023、Codex 再々レビュー中②：同じ希望順
  // でも前提を変えた要求が再生成功になっていた）。スナップショット
  // の並びはクライアントが送った順のまま直列化する（同じ読み取り
  // から作った同じ内容の要求は、同じ文字列になる）。
  const snapshot = (expectedRankSnapshot ?? [])
    .map((s) => `${s.id}:${s.rank}:${s.rank_locked ? 1 : 0}`)
    .join(",");
  return [
    "reorder_items",
    String(movedItemId),
    orderedIds.join(","),
    expectedOrderedIds.join(","),
    snapshot,
  ].join("\n");
}

function reorderQueueBlockRequestFingerprint(
  block: "working" | "rest",
  movedItemId: number,
  orderedIds: number[],
  expectedOrderedIds: number[],
): string {
  return [
    "reorder_queue_block",
    block,
    String(movedItemId),
    orderedIds.join(","),
    expectedOrderedIds.join(","),
  ].join("\n");
}

// 記録済みイベントが、今回のリクエストの再生として扱えるか。
// 案件と経路が一致し、指紋まで一致する場合だけ true。指紋が無い
// 旧行（0054 以前）は、同じリクエストかどうか内容を確認できない
// ため、再送としては扱わない（2026-11-22、subtask 1023、Codex
// 再々レビュー中②：従来は案件と経路の一致だけで再生成功になって
// いた）。呼び出し側は false を「内容の違うリクエスト」と同じく
// 流用として失敗させる。
function queueReorderEventMatchesRequest(
  prior: {
    itemId: number;
    source: schema.QueueReorderSource;
    requestFingerprint: string | null;
  },
  request: {
    itemId: number;
    source: schema.QueueReorderSource;
    requestFingerprint: string;
  },
): boolean {
  if (prior.itemId !== request.itemId || prior.source !== request.source) {
    return false;
  }
  if (prior.requestFingerprint == null) return false;
  return prior.requestFingerprint === request.requestFingerprint;
}

// 順位の保存と学習イベントの挿入を、同じトランザクションで確定させる。
// イベントは保存に使った変更前後の順序から作り、保存後に順位を読み直して
// 作ることはしない（保存と読み直しの間に挟まった別の並べ替えの結果を
// 拾わないため）。トランザクション内では、順位保存の直後に同じ
// トランザクションから保存後の順序を読む（他の書き込みは挟まらない）。
// 順位が変わらなかった・残りの相対順が変わっていた等、1件の移動として
// 説明できない保存では、順位だけを保存してイベントは作らない
// （recorded: false）。
async function saveRankOrderWithReorderEvent(
  ctx: Ctx,
  args: {
    ordered: RankRow[];
    original: RankRow[];
    block?: { slots: number[]; workingIds: ReadonlySet<number> };
    before: RankRow[];
    movedItemId: number;
    source: schema.QueueReorderSource;
    operationId: string;
    // operation_id が識別するリクエスト内容の指紋（再生チェック用）。
    requestFingerprint: string;
  },
): Promise<{ recorded: boolean }> {
  // SpaceDb の型は transaction を含まない（select／insert／update／
  // delete／run／all／get／batch のみ）。実行時の実体は drizzle の
  // LibSQLDatabase で transaction を持つため、ここだけ型を広げて使う。
  const db = ctx.db<typeof schema>() as unknown as LibSQLDatabase<
    typeof schema
  >;
  return await db.transaction(async (tx) => {
    await saveRankOrderOn(tx, args.ordered, args.original, args.block);
    const beforeOrdered = args.before
      .filter(isQueueRankRow)
      .sort(compareRankThenId);
    const beforeRow = beforeOrdered.find(
      (row) => row.id === args.movedItemId,
    );
    if (!beforeRow || beforeRow.rank == null) return { recorded: false };
    const afterRows = (await tx.select(rankColumns).from(schema.items))
      .filter(isQueueRankRow)
      .sort(compareRankThenId);
    const afterRow = afterRows.find((row) => row.id === args.movedItemId);
    if (!afterRow || afterRow.rank == null) return { recorded: false };
    // 移動の有無・方向・先頭／末尾は、保存前後の並びの中での位置
    // （インデックス）で判定する（subtask 1021、Codex 再レビュー
    // 中①）。順位番号は詰め直しで動くため方向の判定には使わない
    // （欠番のある並びで1つ下げると、詰め直し後の順位番号が移動前
    // より小さくなり、番号の比較では繰り下げが繰り上げに化ける）。
    // from_rank／to_rank は履歴の表示値として保存するだけにし、
    // 順位番号が偶然同じでも、並びの中の位置が変わっていれば移動
    // として記録する。
    const beforeIds = beforeOrdered.map((row) => row.id);
    const afterIds = afterRows.map((row) => row.id);
    const fromIndex = beforeIds.indexOf(args.movedItemId);
    const toIndex = afterIds.indexOf(args.movedItemId);
    if (fromIndex === -1 || toIndex === -1) return { recorded: false };
    if (fromIndex === toIndex) return { recorded: false };
    if (!restOrderUnchanged(beforeIds, afterIds, args.movedItemId)) {
      return { recorded: false };
    }
    const overtaken = overtakenByInversion(
      beforeIds,
      afterIds,
      args.movedItemId,
    );
    // 追い越した相手のカテゴリ（第2段階の相手比較用、subtask
    // 1048）：移動時点のカテゴリを overtaken と同じ並びで保存
    // する。相手が今は存在しない場合はその位置を落とすのでは
    // なく、並びの対応を保つためカテゴリ不明として空文字では
    // なく対象外にする――実際には overtaken は同じトランザク
    // ション内の現行の並びから求めているため相手は必ず存在
    // する。存在しない id が混ざった場合だけ、その位置は
    // overtaken_item_ids との対応がずれないよう "不明" を入れる。
    let overtakenCategories: string[] = [];
    if (overtaken.length > 0) {
      const overtakenRows = await tx
        .select({ id: schema.items.id, category: schema.items.category })
        .from(schema.items)
        .where(inArray(schema.items.id, overtaken));
      const categoryById = new Map(
        overtakenRows.map((r) => [r.id, r.category]),
      );
      overtakenCategories = overtaken.map(
        (id) => categoryById.get(id) ?? "不明",
      );
    }
    const fromRank = beforeRow.rank;
    const toRank = afterRow.rank;
    // 先頭・末尾への移動は上げ／下げよりそちらを優先する。
    const operation: schema.QueueReorderOperation =
      toIndex === 0
        ? "move_to_top"
        : toIndex === afterIds.length - 1
          ? "move_to_bottom"
          : toIndex < fromIndex
            ? "move_up"
            : "move_down";
    const itemRows = await tx
      .select()
      .from(schema.items)
      .where(eq(schema.items.id, args.movedItemId))
      .limit(1);
    const item = itemRows[0];
    if (!item) return { recorded: false };
    const subs = await tx
      .select()
      .from(schema.subtasks)
      .where(eq(schema.subtasks.itemId, args.movedItemId));
    const availability = computeWorkAvailability({
      itemStatus: item.status,
      itemEstStartAt: item.estStartAt,
      subs,
      nowMs: Date.now(),
    });
    const reasons = countAvailabilityReasons(availability.subtasks);
    const confirmationCount = subs.filter(
      (s) => s.done === 0 && s.waitingRole === "confirmation",
    ).length;
    await tx.insert(schema.queueReorderEvents).values({
      operationId: args.operationId,
      requestFingerprint: args.requestFingerprint,
      itemId: args.movedItemId,
      fromRank,
      toRank,
      operation,
      source: args.source,
      overtakenItemIds: JSON.stringify(overtaken),
      overtakenCategories: JSON.stringify(overtakenCategories),
      category: item.category,
      priority: item.priority,
      deadline: item.deadline,
      estStartAt: item.estStartAt,
      // 依頼元：ボードに構造化フィールドが無いため常に NULL（予約列）。
      // NULL は「不明・未収集」を意味する。
      requester: null,
      openSubtaskCount: availability.open_count,
      startableSubtaskCount: availability.startable_count,
      futureSubtaskCount: availability.future_count,
      blockedSubtaskCount: availability.blocked_count,
      confirmationSubtaskCount: confirmationCount,
      blockedReasonCounts: JSON.stringify(reasons.blocked),
      futureReasonCounts: JSON.stringify(reasons.future),
      executable: availability.has_startable ? 1 : 0,
    });
    return { recorded: true };
  });
}

// 記録済みイベントの再照合（再送の再生判定の共通処理）。
// clientOperationId（クライアント発行の operation_id）で記録済み
// イベントを探し、今回のリクエストと内容まで一致すれば true を
// 返す。記録が無ければ false（呼び出し側は元の結果・失敗をその
// まま使う）。記録があるのに内容が違えば（指紋が無い旧行を含
// む）、流用として例外を投げる。サーバー生成の operation_id は
// 再送と衝突しないため、clientOperationId が null なら常に false。
async function recheckRecordedReorderEvent(
  ctx: Ctx,
  args: {
    clientOperationId: string | null;
    itemId: number;
    source: schema.QueueReorderSource;
    requestFingerprint: string;
  },
): Promise<boolean> {
  if (args.clientOperationId == null) return false;
  const prior = await findQueueReorderEventByOperationId(
    ctx,
    args.clientOperationId,
  );
  if (!prior) return false;
  if (
    !queueReorderEventMatchesRequest(prior, {
      itemId: args.itemId,
      source: args.source,
      requestFingerprint: args.requestFingerprint,
    })
  ) {
    throw new Error("operation_id は別の並べ替え操作に使われています");
  }
  return true;
}

// 手動の並べ替えの保存（順位＋イベント）を、競合時の再照合つきで
// 実行する（subtask 1021、Codex 再レビュー中②）。同じ operation_id
// の操作が並行送信され、両方ともハンドラ冒頭の再生チェックを通過
// すると、後続の保存は順位競合や operation_id の一意制約で失敗
// しうる。その場合は記録済みイベントを再照合し、同じリクエストの
// ものが確定済みなら再送として成功扱いにし、別のリクエストの
// ものなら流用として失敗させる。記録が無ければ元の失敗をそのまま
// 返す。clientOperationId はクライアント発行の operation_id
// （サーバー生成の ID は並行送信と衝突しないため null）。
// 保存前の競合・早期返却への再照合（subtask 1023）も、同じ
// recheckRecordedReorderEvent を使う。
async function saveManualReorderWithReplayRecheck(
  ctx: Ctx,
  args: Parameters<typeof saveRankOrderWithReorderEvent>[1] & {
    clientOperationId: string | null;
  },
): Promise<void> {
  try {
    await saveRankOrderWithReorderEvent(ctx, args);
  } catch (err) {
    if (
      await recheckRecordedReorderEvent(ctx, {
        clientOperationId: args.clientOperationId,
        itemId: args.movedItemId,
        source: args.source,
        requestFingerprint: args.requestFingerprint,
      })
    ) {
      return;
    }
    throw err;
  }
}

// ---- キュー着手の順位計画（2026-11-21、item 139／subtask 848） ----
// 計画の純粋計算は queueStart.ts（planQueueStart）。ここは DB から
// の読み取り（待避情報・順位行・作業中集合）と、計画を実行する照合
// つき UPDATE 文の組み立てを担う。
async function readQueueOrderedIds(ctx: Ctx): Promise<number[]> {
  return queueOrderedIds(await readRankRows(ctx));
}

async function planQueueStartForItem(
  ctx: Ctx,
  item: {
    id: number;
    status: string | null;
    rank: number | null;
    rankLocked: number;
  },
  mode: QueueStartMode | undefined,
): Promise<{ plan: QueueStartPlan; restorePending: boolean }> {
  const db = ctx.db<typeof schema>();
  // 順位あり・待避中は順位に触らないため、追加の読み取りはしない。
  if (
    item.rank != null ||
    item.status === "対応待ち" ||
    item.status === "結果待ち"
  ) {
    return {
      plan: planQueueStart({
        item: { ...item, restorePending: false },
        mode,
        rows: [],
        workingIds: new Set(),
      }),
      restorePending: false,
    };
  }
  const holdRows = await db
    .select({ restorePending: schema.waitingQueueHolds.restorePending })
    .from(schema.waitingQueueHolds)
    .where(eq(schema.waitingQueueHolds.itemId, item.id))
    .limit(1);
  // 第5回再審査 高1：自動掃除側の復帰待ちも同じ根拠として読む。
  const cleanupHoldRows = await db
    .select({ restorePending: schema.queueCleanupHolds.restorePending })
    .from(schema.queueCleanupHolds)
    .where(eq(schema.queueCleanupHolds.itemId, item.id))
    .limit(1);
  const restorePending =
    (holdRows[0]?.restorePending ?? 0) !== 0 ||
    (cleanupHoldRows[0]?.restorePending ?? 0) !== 0;
  if (restorePending) {
    return {
      plan: planQueueStart({
        item: { ...item, restorePending },
        mode,
        rows: [],
        workingIds: new Set(),
      }),
      restorePending,
    };
  }
  const rows = await readRankRows(ctx);
  const workingRows = (await db.all(sql`
    SELECT ${schema.items.id} AS id FROM ${schema.items}
    WHERE ${queueRowSql} AND ${queueItemWorkingSql}
  `)) as Array<{ id: number }>;
  return {
    plan: planQueueStart({
      item: { ...item, restorePending },
      mode,
      rows,
      workingIds: new Set(workingRows.map((r) => r.id)),
    }),
    restorePending,
  };
}

// 計画どおりの順位挿入を実行する UPDATE 文。reorderItems の
// saveRankOrder と同じ照合方式に、着手計画が依存する前提を全部
// 同じ書き込みで照合する（2026-11-21、再レビュー指摘1対応）：
// - 順位を持つ全行の (id, rank, rank_locked) が読み取り時点と一致
// - 対象案件がまだ順位なしで、ステータスがステータスなし／完了
//   （待避中でない）かつ順位の復帰待ちでない
// - キュー行のうち作業中の行の顔ぶれが計画時点と一致（挿入位置は
//   作業中ブロックで決まるため。順位だけの照合では、計画後に1位が
//   作業中になると古い位置へ入って押し下げてしまった）
// 前提が変わっていたら0行になり、呼び出し側は開始自体を確定させ
// ない。extraGuard は呼び出し側の追加条件（startWork の活動文
// ゲート、updateSubtask のサブタスク CAS 照合）で、着手の他の
// 書き込みと原子性を揃えるために同じ WHERE へ合成する。
// 着手の対象が待避状態でないことの照合（対象行への EXISTS）：
// ステータスがステータスなし／完了で、順位の復帰待ちでもない。
// 挿入文（順位なしの確認と併せて）と、挿入に続く書き込みのゲート
// （挿入後は順位が付いているため順位の条件は付けない）で共用する。
// 順位の復帰待ちの統合判定（2026-11-21、第5回再審査 高1）：復帰待ちは
// 対応待ち側（waiting_queue_holds）と自動掃除側
// （queue_cleanup_holds）の両方に立つ。着手の計画・照合・前提は
// 両方を同じ「復帰待ち」として扱わないと、掃除側の復帰待ちだけが
// front 挿入で上書きされてしまう。
function restorePendingExistsSql(itemId: number) {
  return sql`(EXISTS (SELECT 1 FROM ${schema.waitingQueueHolds} WHERE ${schema.waitingQueueHolds.itemId} = ${itemId} AND ${schema.waitingQueueHolds.restorePending} = 1) OR EXISTS (SELECT 1 FROM ${schema.queueCleanupHolds} WHERE ${schema.queueCleanupHolds.itemId} = ${itemId} AND ${schema.queueCleanupHolds.restorePending} = 1))`;
}

function queueTargetNotShelvedSql(itemId: number) {
  return sql`EXISTS (
    SELECT 1 FROM ${schema.items}
    WHERE ${schema.items.id} = ${itemId}
      AND (${schema.items.status} IS NULL OR ${schema.items.status} = ${"完了"})
      AND NOT ${restorePendingExistsSql(itemId)}
  )`;
}
function buildQueueInsertStatement(
  ctx: Ctx,
  plan: Extract<QueueStartPlan, { kind: "insert" }>,
  extraGuard?: ReturnType<typeof sql>,
) {
  const db = ctx.db<typeof schema>();
  return db.all(sql`
    UPDATE ${schema.items}
    SET rank = assignments.new_rank
    FROM (
      SELECT
        json_extract(value, '$[0]') AS item_id,
        json_extract(value, '$[1]') AS new_rank
      FROM json_each(${JSON.stringify(plan.changes)})
      WHERE ${queueInsertPreconditionSql(plan)}${extraGuard ? sql` AND ${extraGuard}` : sql``}
    ) AS assignments
    WHERE ${schema.items.id} = assignments.item_id
    RETURNING id
  `);
}

// 着手時の順位ゲート（2026-11-21、再レビュー指摘1で全面照合へ
// 変更）：挿入文と同じバッチの後続の書き込み（親 UPDATE・子の
// 作成／更新）に付ける条件。以前は「対象が目標順位にいる」だけを
// 見ていたため、挿入が0行でも順位が偶然一致すると後続が通って
// しまった。ここでは挿入成立後の順位スナップショット全体
// （expectedAfter）が実際に成立し、対象が待避状態でないことまで
// 照合し、その試行で挿入と開始記録がそろった場合だけ後続を進める。
function queueInsertLandedGate(
  plan: Extract<QueueStartPlan, { kind: "insert" }>,
) {
  return sql`(
    SELECT json_group_array(json_array(id, rank, rank_locked))
    FROM (
      SELECT id, rank, rank_locked FROM ${schema.items}
      WHERE rank IS NOT NULL
      ORDER BY id
    )
  ) = ${JSON.stringify(plan.expectedAfter)}
  AND ${queueTargetNotShelvedSql(plan.itemId)}`;
}

// 挿入が「この試行で」成立したことの証明ゲート（2026-11-21、再々
// 審査 高1）：expectedAfter の一致だけでは、バッチ直前に別操作が
// まったく同じ順位状態を先に作った場合と区別できない（挿入文は
// 前提照合で0行になるのに、成立後スナップショットは偶然一致し、
// 後続の親・子が通ってしまった）。そこで、挿入文の直後に置かれる
// 文の条件に SQLite の changes()（直前の文が変更した行数）を組み
// 込み、挿入文が計画どおりの行数（plan.changes の件数）を実際に
// 書き換えた場合だけ後続を進める。libSQL のバッチ内では文が同じ
// 接続で順に実行され、changes() は直前の文の更新件数を返すことを
// 実験と回帰テスト（queueStartRace.test.ts の高1ケース）で確認済
// み。前提が崩れた試行では挿入は0行になり、このゲートで親・子も
// 一切書かれない（一括で拒否され、呼び出し側の競合処理に回る）。
function queueInsertProofGate(
  plan: Extract<QueueStartPlan, { kind: "insert" }>,
) {
  return sql`(SELECT changes()) = ${plan.changes.length}`;
}

// 子の書き込みがこの試行で実際に書かれたことの証明ゲート（2026-11-21、
// 第4回再審査 高1）：文順を「活動文→挿入→子→親」へ変えたため、親
// UPDATE の直前の文は子の INSERT になった。子の INSERT がちょうど
// 1行書いた場合だけ親を進めることで、「挿入→子→親」の連鎖をバッチ
// 内で証明する。子が書けなかった試行では親も書かれない。文順を変えた
// のは、完了案件の再オープンで migration 0048 の自動掃除が順位を外し、
// 子の順位ゲートが外れる事故を根本で防ぐためでもある（子が先にあれば
// 掃除の条件は成立しない）。
function queueChildWroteGate() {
  return sql`(SELECT changes()) = 1`;
}

// 「順位維持（keep）」の前提ゲート（2026-11-21、再々審査 高2）：
// 計画時点で順位ありだった着手は、その順位が書き込み時点でもその
// ままであることを親・子の書き込み条件にする。バッチ直前に本人
// が順位を外すと前提が崩れ、親 UPDATE（開始日時・更新時刻の前進）
// も子の作成も一切書かれないため、失敗した着手が親に痕跡を残さ
// ない。前提が崩れた着手の扱いは呼び出し側の競合処理に委ね、事後
// 修復（ensureWorkStartParentConsistent）でも挿入へは切り替えな
// い（allowInsertRepair は当初の計画が挿入だった場合だけ渡す）。
function queueKeepPremiseGate(itemId: number, plannedRank: number) {
  return sql`EXISTS (SELECT 1 FROM ${schema.items} WHERE ${schema.items.id} = ${itemId} AND ${schema.items.rank} = ${plannedRank})`;
}

// 「順位なしの待避・復帰待ち」の前提ゲート（2026-11-21、第3回再審査
// 高1）：順位なしの待避・復帰待ちを根拠に着手を許した場合も、書き
// 込み前にその根拠を照合する。バッチ直前に待避が解除されたり復帰
// 待ちが解消されたりしたら、親 UPDATE（開始日時・更新時刻の前進）
// も子の作成も活動文の書き込みも一切書かれず、着手全体が競合とし
// て失敗する。順位ありの場合は従来どおり queueKeepPremiseGate を
// 使う（待避が解除されても keep として成立するのが正しい挙動）。
function queueNonePremiseGate(
  itemId: number,
  basis: "waiting" | "restore",
) {
  if (basis === "waiting") {
    return sql`EXISTS (SELECT 1 FROM ${schema.items} WHERE ${schema.items.id} = ${itemId} AND ${schema.items.status} IN ('対応待ち', '結果待ち'))`;
  }
  return sql`${restorePendingExistsSql(itemId)}`;
}

// 着手の前提の根拠（2026-11-21、第3回再審査 高1）：計画時点の状態
// から、書き込み時点で照合する前提を決める。順位ありなら keep
// （その順位のまま）、順位なし・待避中なら waiting（まだ待避中）、
// 順位なし・復帰待ちなら restore（まだ復帰待ち）。順位あり・待避中
// の案件では待避が解除されても keep として成立するのが正しい挙動
// のため、keep のみでよい。根拠がない場合（順位なし・待避なし・
// 復帰待ちなし）は null（通常の着手。mode front なら挿入計画の前提
// が別途付く）。
type QueueStartPremiseBasis = "keep" | "waiting" | "restore" | null;
function queueStartPremiseBasis(
  rank: number | null,
  status: string | null,
  restorePending: boolean,
): QueueStartPremiseBasis {
  if (rank != null) return "keep";
  if (status === "対応待ち" || status === "結果待ち") return "waiting";
  if (restorePending) return "restore";
  return null;
}

// 着手の前提ゲート（2026-11-21、第3回再審査 高1）：根拠に応じた
// 前提ゲートを返す。親・子・活動文のすべての書き込み条件へ合成し、
// 失敗した着手が親・子・活動文に一切残らない形にする。
function queueStartPremiseGate(
  itemId: number,
  rank: number | null,
  status: string | null,
  restorePending: boolean,
): ReturnType<typeof sql> | null {
  const basis = queueStartPremiseBasis(rank, status, restorePending);
  if (basis === "keep") return queueKeepPremiseGate(itemId, rank!);
  if (basis === "waiting" || basis === "restore") {
    return queueNonePremiseGate(itemId, basis);
  }
  return null;
}

// none 前提（待避・復帰待ち）がバッチ直前に崩れたかどうかの判定
// （2026-11-21、第3回再審査 高1）：createSubtask のエラー文面を
// 順位競合として正しくするための読み直し。keep 前提の崩壊判定と
// 同じ考え方で、根拠がもう成立していない場合に true を返す。
async function queueNonePremiseCollapsed(
  ctx: Ctx,
  itemId: number,
  basis: "waiting" | "restore",
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  try {
    if (basis === "waiting") {
      const rows = await db
        .select({ status: schema.items.status })
        .from(schema.items)
        .where(eq(schema.items.id, itemId))
        .limit(1);
      const status = rows[0]?.status ?? null;
      return status !== "対応待ち" && status !== "結果待ち";
    }
    const rows = await db
      .select({
        restorePending: schema.waitingQueueHolds.restorePending,
      })
      .from(schema.waitingQueueHolds)
      .where(eq(schema.waitingQueueHolds.itemId, itemId))
      .limit(1);
    if ((rows[0]?.restorePending ?? 0) !== 0) return false;
    // 第5回再審査 高1：掃除側の復帰待ちも根拠に含める。
    const cleanupRows = await db
      .select({
        restorePending: schema.queueCleanupHolds.restorePending,
      })
      .from(schema.queueCleanupHolds)
      .where(eq(schema.queueCleanupHolds.itemId, itemId))
      .limit(1);
    return (cleanupRows[0]?.restorePending ?? 0) === 0;
  } catch {
    // 第5回再審査 高3：照合クエリが失敗した場合は「崩壊なし」と
    // して進めない。前提を確認できない以上、崩壊したものとして
    // 扱い、呼び出し側に競合として失敗させる（fail closed）。
    return true;
  }
}

// 挿入計画の前提条件（2026-11-21、第3回再審査 中1）：挿入文の FROM
// 副問い合わせにある4条件（計画時点の順位スナップショット全体との
// 一致、対象が順位なし、対象が待避でないこと、作業中の顔ぶれの一致）
// を切り出したもの。挿入文と共用する。活動文は挿入文より先に書かれ
// るため、挿入文の着地証明（changes()）は使えず、前提条件そのもの
// を活動文の書き込み条件へ入れる。こうして、失敗した着手では活動文
// も含め何も書かれない形にする。
function queueInsertPreconditionSql(
  plan: Extract<QueueStartPlan, { kind: "insert" }>,
) {
  return sql`(
      SELECT json_group_array(json_array(id, rank, rank_locked))
      FROM (
        SELECT id, rank, rank_locked FROM ${schema.items}
        WHERE rank IS NOT NULL
        ORDER BY id
      )
    ) = ${JSON.stringify(plan.expected)}
    AND EXISTS (
      SELECT 1 FROM ${schema.items}
      WHERE ${schema.items.id} = ${plan.itemId} AND ${schema.items.rank} IS NULL
    )
    AND ${queueTargetNotShelvedSql(plan.itemId)}
    AND (
      SELECT json_group_array(id)
      FROM (
        SELECT ${schema.items.id} AS id FROM ${schema.items}
        WHERE ${queueRowSql} AND ${queueItemWorkingSql}
        ORDER BY id
      )
    ) = ${JSON.stringify(plan.workingSnapshot)}`;
}

// ---- サブタスクの並び順（guide45、2026-11-20） ----
// 案件キューの saveRankOrder と同じ作法：並び順だけの整理操作では
// updated_at / content_updated_at を進めない（sort_order 列だけを
// 書く）。保存は「書き込み時点で現在の (id, sort_order) 集合が
// 読み取り時点と一致すること」を UPDATE 文内の条件にし、競合して
// いたら0行＝衝突として呼び出し側でエラーにする。
// 2026-11-21、item 174 やり直し：手動順の対象は未完了だけ。完了済み
// は sort_order を持ったまま表示では完了が新しい順に自動整列する
// ため、並べ替えの読み取り・保存・競合判定のすべてから外す。
type SubtaskOrderRow = { id: number; sortOrder: number };

const subtaskOrderConflictError =
  "サブタスクの並び順が変わりました。最新の状態を読み直してから並べ替えてください";

async function readSubtaskOrderRows(
  ctx: Ctx,
  itemId: number,
): Promise<SubtaskOrderRow[]> {
  return await ctx
    .db<typeof schema>()
    .select({
      id: schema.subtasks.id,
      sortOrder: schema.subtasks.sortOrder,
    })
    .from(schema.subtasks)
    .where(
      and(
        eq(schema.subtasks.itemId, itemId),
        eq(schema.subtasks.done, 0),
      ),
    )
    .orderBy(asc(schema.subtasks.sortOrder), asc(schema.subtasks.id));
}

async function saveSubtaskOrder(
  ctx: Ctx,
  itemId: number,
  current: SubtaskOrderRow[],
  orderedIds: number[],
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const byId = new Map(current.map((row) => [row.id, row]));
  const assignments = orderedIds.map((id, index) => [id, index] as const);
  const changes = assignments.filter(
    ([id, order]) => byId.get(id)?.sortOrder !== order,
  );
  if (changes.length === 0) return;
  // 並べ替え前の自動文面（従来方式の集合文面）。順序の保存が
  // 確定したら、依頼文の追随に使う（item 139 subtask 1332、
  // Codex先生の再々々々レビュー指摘・高2）：従来方式の自動
  // 文面はタイトル列が表示順そのものなので、並べ替えで順序
  // だけが変わると文面と表示が食い違い、表示の整合ゲートが
  // 二度と通らず依頼が応答不能になる。順序の保存と同じ操作
  // で文面を新しい並びへ同期する。
  const prevSetText = await confirmationInstructionText(ctx, itemId);
  const expected = current
    .slice()
    .sort((a, b) => a.id - b.id)
    .map((row) => [row.id, row.sortOrder]);
  const updated = await db.all(sql`
    UPDATE ${schema.subtasks}
    SET sort_order = assignments.new_order
    FROM (
      SELECT
        json_extract(value, '$[0]') AS subtask_id,
        json_extract(value, '$[1]') AS new_order
      FROM json_each(${JSON.stringify(changes)})
      WHERE (
        SELECT json_group_array(json_array(id, sort_order))
        FROM (
          SELECT id, sort_order FROM ${schema.subtasks}
          WHERE ${schema.subtasks.itemId} = ${itemId}
            AND ${schema.subtasks.done} = 0
          ORDER BY id
        )
      ) = ${JSON.stringify(expected)}
    ) AS assignments
    WHERE ${schema.subtasks.id} = assignments.subtask_id
      AND ${schema.subtasks.itemId} = ${itemId}
    RETURNING id
  `);
  if (updated.length !== changes.length) {
    throw new Error(subtaskOrderConflictError);
  }
  // 順序の保存が確定したので、自動文面を新しい並びへ同期す
  // る（subtask 1332、高2）。対象集合自体は変わらないため、
  // 従来方式では文面の組み直し、単独依頼では対象タイトルの
  // 確認（並べ替えでは変わらないため no-op）になる。
  await refreshWaitingInstructionForConfirmationChange(ctx, itemId, {
    setText: prevSetText,
    targetTitle: null,
  });
}

// 末尾順位の採番を、書き込み文そのものの中で行うための SQL 式
// （2026-11-18、Codex先生の実装レビュー指摘4対応）。最大順位を事前に
// JS で読んで +1 すると、順位なしの2案件が同時に着手したときに同じ
// 順位を両方へ保存できてしまう。採番を UPDATE / INSERT 文内の副問い
// 合わせにすれば、文の実行時点で確定している最大値から採番され、
// 同時書き込みでも重複しない。SQLite の書き込みは直列化されるため、
// この式を使う経路同士で重複は生じない。
const nextRankSql = sql<number>`(SELECT COALESCE(MAX(${schema.items.rank}), 0) + 1 FROM ${schema.items})`;

function buildWorkStartItemPatch(
  item: ItemRow,
  startAt: string,
  now: Date,
): {
  patch: Partial<typeof schema.items.$inferInsert>;
  reopened: boolean;
  // 読み取り時点では順位付与が必要な状態か（情報用）。順位の付与
  // 自体は着手計画（planQueueStartForItem の挿入文）だけが担い、
  // この patch は順位に触らない（2026-11-21、再レビュー指摘2で
  // 親 UPDATE の末尾採番を廃止）。rank は付与しない場合の確定値
  // （既存順位）で、付与する場合は null（確定後に読み直す）。
  assignRank: boolean;
  rank: number | null;
} {
  const patch: Partial<typeof schema.items.$inferInsert> = {};
  const reopened = item.status === "完了";
  const rank = item.rank ?? null;
  let assignRank = false;
  if (reopened) {
    patch.status = null;
    // 完了案件の確認依頼IDは元々 null だが、再オープンと同時に
    // 破棄を確定させて不変条件（対応待ち以外は ID なし）を保つ。
    patch.waitingRequestId = null;
    if (rank == null) assignRank = true;
  } else if (item.status == null) {
    if (rank == null) assignRank = true;
  }
  // 対応待ち・結果待ちは上記のどちらの分岐にも入らないため、
  // status / rank / waitingRequestId は patch に載らない（保持される）。
  // 開始日時の比較・保存は正規化した値で行う（指摘4：区切り文字の
  // 違いで比較がぶれないようにする）。
  const normalizedStartAt = normalizeNaiveDatetime(startAt) ?? startAt;
  if (item.startAt == null || cmpNaive(normalizedStartAt, item.startAt) < 0) {
    patch.startAt = normalizedStartAt;
  }
  // ステータス変更・期間拡張は内容変更なので時刻を進める。順位だけの
  // patch では進めない（順位のみの整理操作は時刻を進めない既存規則）。
  if (patch.status !== undefined || patch.startAt !== undefined) {
    patch.updatedAt = now;
    patch.contentUpdatedAt = now;
  }
  return { patch, reopened, assignRank, rank: assignRank ? null : rank };
}

// 着手時の親案件 UPDATE は、条件を UPDATE 文そのものの中に持つ
// （2026-11-18、Codex先生のレビュー第4ラウンド指摘1）。第3ラウンド
// までは「読み取り時点の状態から計算した patch ＋ WHERE の書き込み
// 時点ガード」で、条件不一致なら UPDATE 全体が0行になる作りだった
// ため、読み取りの後に別操作で順位を外されると（読み取りでは順位
// あり→再採番なし、書き込み時点では status 条件だけ一致）再オー
// プンだけが効いて「順位なしのまま作業中サブタスクが残る」状態が
// 作れた。そこで SET の各列を、書き込み時点の現在値を見る CASE 式
// に替える：
// - status：書き込み時点で完了の場合だけ NULL へ（再オープン）。
//   それ以外（対応待ち・結果待ち・ステータスなし）は現在値を保持
//   するので、読み取りの後に付いた確認依頼を古い読み取りで消す
//   ことはない。
// - waiting_request_id：再オープン（書き込み時点で完了）の場合
//   だけ NULL へ。それ以外は現在値を保持する。
// - rank：この UPDATE では一切触らない（2026-11-21、再レビュー
//   指摘2対応）。以前は「書き込み時点で rank が NULL かつ status
//   がステータスなし／完了なら末尾を採番する」CASE があり、順位
//   あり案件の keep 着手で書き込み直前に本人が順位を外すと、末尾
//   へ入り直して成功してしまった。順位の付与は着手計画（front の
//   挿入文）だけが担い、keep の前提が崩れた場合は事後検証
//   （ensureWorkStartParentConsistent）が計画の立て直しを試み、
//   直らなければ着手自体を競合として取り消す。
// - start_at（期間拡張）：書き込み時点の開始より前へ広げる場合
//   だけ patch の値を採用する（比較は datetime() で日時として
//   行う、指摘4）。
// この UPDATE は WHERE が id のみで常に行に当たるため、バッチ内
// で「親の更新だけ条件不一致で消え、子の開始だけ確定する」経路が
// 構造的に残らない。読み取り時点の状態は start_at 拡張の候補値の
// 計算（buildWorkStartItemPatch）にだけ使い、再オープン／順位の
// 要否は一切読み取りに依存しない。SQLite の UPDATE では SET の
// 式は更新前の行の値で評価されるため、各 CASE が見る status /
// rank はすべて「書き込み時点の現在値」で揃う。
// updated_at / content_updated_at は着手という内容イベントに合わ
// せて常に進める（従来は patch に status / start_at が載った場合
// のみ進めていたが、作業中サブタスクが生まれること自体が案件の
// 内容変更であるため、書き込み時点で何も変わらなかった場合でも
// 進めてよい、と規則を単純化した）。
function buildWorkStartBatchItemUpdate(
  ctx: Ctx,
  item: ItemRow,
  startAt: string,
  now: Date,
  // 追加の書き込み時点条件（任意）：updateSubtask の着手遷移では、
  // 同じバッチで先行するサブタスク更新が実際に適用された場合に
  // だけ親を直すため、「サブタスクが開始状態になっていて、かつ
  // この試行が書いた版トークンを保持していること」の EXISTS
  // 条件を渡す（第6ラウンド指摘1：値だけだと先行操作が作った
  // 同じ開始状態の行に一致してしまう）。startWork /
  // createSubtask（サブタスクを新規作成する経路）は渡さない。
  extraCondition?: ReturnType<typeof sql>,
) {
  const db = ctx.db<typeof schema>();
  const { patch } = buildWorkStartItemPatch(item, startAt, now);
  const set: Record<string, unknown> = {
    status: sql<string | null>`CASE WHEN ${schema.items.status} = ${"完了"} THEN NULL ELSE ${schema.items.status} END`,
    waitingRequestId: sql<string | null>`CASE WHEN ${schema.items.status} = ${"完了"} THEN NULL ELSE ${schema.items.waitingRequestId} END`,
    updatedAt: now,
    contentUpdatedAt: now,
  };
  if (patch.startAt !== undefined) {
    set.startAt = sql<string | null>`CASE WHEN ${schema.items.startAt} IS NULL OR datetime(${schema.items.startAt}) > datetime(${patch.startAt}) THEN ${patch.startAt} ELSE ${schema.items.startAt} END`;
  }
  const update = db
    .update(schema.items)
    .set(set as Partial<typeof schema.items.$inferInsert>);
  return extraCondition
    ? update.where(and(eq(schema.items.id, item.id), extraCondition))
    : update.where(eq(schema.items.id, item.id));
}

// 作業開始の書き込み一式（案件 patch・サブタスク作成・活動文など）を
// 1つの DB バッチで確定させる。途中で失敗したら全体が巻き戻り、
// 「再オープンだけ済んでサブタスクが無い」等の中間状態を作らない。
async function runWorkBatch(
  ctx: Ctx,
  statements: BatchItem<"sqlite">[],
): Promise<unknown[]> {
  const [first, ...rest] = statements;
  if (!first) return [];
  const db = ctx.db<typeof schema>();
  return await db.batch([first, ...rest]);
}

// 着手の事後検証と修復（2026-11-18、Codex先生のレビュー第3ラウンド
// 指摘1＋第4ラウンド指摘1）：着手バッチ内の親 UPDATE は書き込み
// 時点条件付き（buildWorkStartBatchItemUpdate）になったため、通常
// は確定時点で既に整合している。この検証は二重の安全網として残す：
// 確定後に親を読み直し、不整合が残っていたら、書き込み時点条件付
// き UPDATE を実状態から再試行する（最大3回）。不整合の定義は
// 第4ラウンドで拡張した：
// - 親が完了のまま（再オープンされていない）
// - 親がステータスなしなのに順位なしのまま（自動キュー入りが
//   効いていない。第3ラウンドまでの検証は「未完了なら rank=null
//   のまま成功」を返してしまい、読み取り後に順位を外される競合を
//   見逃していた）
// 対応待ち・結果待ちの親は、順位なし・ステータスの保持が正しい
// 状態なので不整合に数えない。それでも解消しなければ
// consistent=false を返し、呼び出し側は着手自体を取り消す（作っ
// た／開始したサブタスクを戻す）。
// 順位スナップショットの復元（2026-11-21、第5回再審査 高2）：
// 現在の順位スナップショットが expectedCurrent と完全一致する
// 場合だけ、changes（[id, newRank]）を一括で書き戻す。照合が
// 外れたら何も書かない。
async function restoreRankSnapshot(
  ctx: Ctx,
  changes: Array<readonly [number, number]>,
  expectedCurrent: Array<readonly [number, number, number]>,
): Promise<boolean> {
  if (changes.length === 0) return true;
  const db = ctx.db<typeof schema>();
  const updated = await db.all(sql`
    UPDATE ${schema.items}
    SET rank = assignments.new_rank
    FROM (
      SELECT
        json_extract(value, '$[0]') AS item_id,
        json_extract(value, '$[1]') AS new_rank
      FROM json_each(${JSON.stringify(changes)})
      WHERE (
        SELECT json_group_array(json_array(id, rank, rank_locked))
        FROM (
          SELECT id, rank, rank_locked FROM ${schema.items}
          WHERE rank IS NOT NULL
          ORDER BY id
        )
      ) = ${JSON.stringify(expectedCurrent)}
    ) AS assignments
    WHERE ${schema.items.id} = assignments.item_id
    RETURNING id
  `);
  return updated.length === changes.length;
}

async function readRankSnapshot(
  ctx: Ctx,
): Promise<Array<readonly [number, number, number]>> {
  const rows = await readRankRows(ctx);
  return rows
    .filter((r) => r.rank != null)
    .slice()
    .sort((a, b) => a.id - b.id)
    .map(
      (r) =>
        [r.id, r.rank!, r.rankLocked !== 0 ? 1 : 0] as const,
    );
}

function workStartParentInconsistent(parent: ItemRow & { restorePending: number }): boolean {
  if (parent.status === "完了") return true;
  if (parent.status == null && parent.rank == null && !parent.restorePending) return true;
  return false;
}

async function ensureWorkStartParentConsistent(
  ctx: Ctx,
  itemId: number,
  startAt: string,
  now: Date,
  // 呼び出し側の着手モード。順位の不整合は親 UPDATE では直らない
  // ため、このモードで計画を立て直して挿入文で修復する（2026-11-21、
  // 再レビュー指摘2）。mode 未指定（keep 前提）の修復では計画が
  // error になり、修復不能＝競合として呼び出し側が着手を取り消す。
  mode?: QueueStartMode,
  // 挿入による修復を許すかどうか（2026-11-21、再々審査 高2）：当初の
  // 計画が「挿入」だった着手だけ true を渡す。当初「順位維持」と判定
  // した着手（順位あり案件への着手）では、修復で計画を立て直して先頭
  // 側へ挿入することはしない。前提（順位）が崩れていたら修復不能＝
  // 競合として返し、呼び出し側が着手自体を取り消す（本人の変更を保持
  // する）。順位の前提そのものは、バッチ内の前提ゲート
  // （queueKeepPremiseGate）が書き込み前に照合するため、この修復に
  // 到達するのは従来経路の安全網としてだけになる。
  options?: {
    allowInsertRepair?: boolean;
    // 第5回再審査 高2：当初の挿入計画。事後検証で順位が外れて
    // いた場合に「挿入が着地した後の本人の順位解除」と「挿入が
    // 着地しなかった」をスナップショットで区別するために使う。
    insertPlan?: Extract<QueueStartPlan, { kind: "insert" }> | null;
    // 第6回再審査 高：着手バッチ自体が「子の書き込み」と「挿入
    // 文が計画どおりの行数を書き換えたこと」をゲートで証明して
    // いる試行では true。挿入の着地がバッチで確認できている以
    // 上、事後検証時点で順位が挿入前の状態に戻っていても、それ
    // は「着地しなかった」のではなく、着地の後に割り込んだ後続
    // 操作（例：最後の未完了サブタスクの完了に伴う自動掃除の待
    // 避）が挿入の効果を取り消した結果である。後続操作の状態を
    // 保持し、事後検証から再挿入して取り消すことはしない。
    // 第7回再審査 高・中でも同じ前提を使う：親自体が後続操作で
    // 完了された場合の保持（修復 UPDATE による再オープンの回
    // 避）と、スナップショット判定で expected との一致を
    // afterMinus との一致より先に評価する根拠になる。
    insertLandedConfirmed?: boolean;
    // 第8回再審査 高：着手バッチで子の書き込みが確定しているこ
    // と（挿入の有無にかかわらない）。呼び出し側の3経路はいず
    // れも、子の書き込みが確定した試行だけがここへ到達する
    // （createSubtask は作成した子の特定後、startWork は子ID
    // 必須のガード後、updateSubtask はサブタスク更新の確定
    // 後）。親が完了になっている場合の保持判定は、挿入の着地
    // 確認（insertLandedConfirmed）ではなくこの確定で判定す
    // る：順位維持（keep）の着手でも、バッチ確定後に別操作で
    // 完了された親を修復 UPDATE で再オープンしてはいけない。
    startConfirmed?: boolean;
  },
): Promise<{
  consistent: boolean;
  status: z.infer<typeof statusEnum> | null;
  rank: number | null;
}> {
  const db = ctx.db<typeof schema>();
  const readParent = async () => {
    const rows = await db
      .select({
        ...getTableColumns(schema.items),
        restorePending: sql<number>`(EXISTS (SELECT 1 FROM waiting_queue_holds h WHERE h.item_id = ${schema.items.id} AND h.restore_pending = 1) OR EXISTS (SELECT 1 FROM queue_cleanup_holds c WHERE c.item_id = ${schema.items.id} AND c.restore_pending = 1))`,
      })
      .from(schema.items)
      .where(eq(schema.items.id, itemId))
      .limit(1);
    return rows[0] ?? null;
  };
  let parent = await readParent();
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!parent) return { consistent: false, status: null, rank: null };
    if (!workStartParentInconsistent(parent)) {
      return {
        consistent: true,
        status: parent.status ?? null,
        rank: parent.rank ?? null,
      };
    }
    // 第7回再審査 高：着手バッチで子と挿入の着地が確認できている
    // 試行（insertLandedConfirmed）では、親が完了になっているの
    // は「再オープンが効いていない」のではなく、着地の後に別操
    // 作で最後のサブタスクと案件自体が完了された後続操作の結果
    // である。下の修復 UPDATE は status = 完了 を無条件に再オー
    // プン（NULL へ戻す）してしまうため、この場合は修復に進ま
    // ず、後続の完了を識別してその状態を保持し、整合として返す
    // （着手の取り消し対象も無い）。着地が確認できていない試行
    // では従来どおり修復を試みる。
    // 第8回再審査 高：この保持は挿入の有無にかかわらない。順位
    // 維持（keep）の着手では insertLandedConfirmed が立たないた
    // め、従来は親の読み取り前に完了していても同じ再オープンに
    // 進んでいた。着手バッチで子の書き込みが確定している試行
    // （startConfirmed。insertLandedConfirmed が立つ試行は子
    // の書き込み条件に挿入の証明ゲートが含まれるため、こちら
    // も確定している）では、完了はすべて後続操作の結果として
    // 保持する。
    if (
      parent.status === "完了" &&
      (options?.startConfirmed || options?.insertLandedConfirmed)
    ) {
      return {
        consistent: true,
        status: parent.status,
        rank: parent.rank ?? null,
      };
    }
    // 不整合が残っている → 書き込み時点条件付き UPDATE を実状態
    // から再試行し、読み直して再判定する。修復 UPDATE 自体が書き
    // 込み時点の現在値で判定するため、再試行の合間に状態が進んで
    // いても古い読み取りで上書きすることはない。
    // 第8回再審査 高：修復 UPDATE には、読み取り時点の親の状態
    // （status／rank）を前提条件として持たせる（楽観的な照合）。
    // 親を読み取った直後・修復 UPDATE の直前に別操作で案件が完
    // 了すると、従来の無条件 UPDATE は書き込み時点の CASE で完
    // 了を再オープン（NULL へ戻す）してしまった。前提が崩れて
    // いたら UPDATE は0行になるため、その場合は後続操作が作っ
    // た状態として親を再読込して保持し、修復も着手の取り消し
    // もしない（上の完了保持の分岐に到達する前に状態が進んだ
    // ケースも、ここで同じ扱いになる）。
    const repairPremise = sql`${schema.items.status} IS ${parent.status} AND ${schema.items.rank} IS ${parent.rank}`;
    const repaired = await buildWorkStartBatchItemUpdate(
      ctx,
      parent,
      startAt,
      now,
      repairPremise,
    ).returning({ id: schema.items.id });
    if (repaired.length === 0) {
      parent = await readParent();
      if (!parent) return { consistent: false, status: null, rank: null };
      return {
        consistent: true,
        status: parent.status ?? null,
        rank: parent.rank ?? null,
      };
    }
    parent = await readParent();
    if (parent && !workStartParentInconsistent(parent)) {
      return {
        consistent: true,
        status: parent.status ?? null,
        rank: parent.rank ?? null,
      };
    }
    // 順位の不整合（ステータスなし・順位なし・復帰待ちでない）は
    // 親 UPDATE では直らない。着手モードで計画を立て直し、挿入
    // できる場合だけ挿入文で直す。計画が error / none なら前提が
    // 崩れた競合として修復不能を返し、呼び出し側が着手自体を
    // 取り消す（本人の変更を保持する）。
    // 当初「順位維持」と判定した着手では、ここで挿入へ切り替えない
    // （2026-11-21、再々審査 高2）：allowInsertRepair が無い場合は
    // 修復不能として即座に返す。
    if (
      parent &&
      parent.status == null &&
      parent.rank == null &&
      !parent.restorePending
    ) {
      if (!options?.allowInsertRepair) {
        return {
          consistent: false,
          status: parent.status ?? null,
          rank: parent.rank ?? null,
        };
      }
      // 判定の順序（第7回再審査 中で組み替え）：
      // 0. 着手バッチで挿入の着地が確認できている試行では、対
      //    象の掃除ホールドが着地の証拠になる：対象が現在順位
      //    なしで掃除ホールドを持てば、対象は着地した後に自動
      //    掃除で待避されたと確定できる。待避時の詰め直しは区
      //    間の既存の欠番まで閉じるため、空き順位を使った配置
      //    では現在のスナップショットが expected とも
      //    afterMinus とも一致しない。ホールドは掃除条件（未
      //    完了サブタスクなし等）が成立した時しか作られず、開
      //    始直後のサブタスクが開いている間の手動の順位解除で
      //    は作られないため、第5回再審査 高2 のケース（本人
      //    が順位を外した）とは区別できる。後続操作（掃除）が
      //    作った状態を保持し、整合として返す。
      //    第8回再審査 中：ホールドの前後案件（prev／next）の
      //    一致は必須条件から外した。掃除までに隣の案件が完了
      //    等でキューを離れていると、ホールドの前後は計画時の
      //    並びと一致しないが、挿入の着地はすでにバッチで確認
      //    できており、held_rank の一致とホールドの存在自体が
      //    着地の証拠として十分である（隣接が変わっていても証
      //    拠として扱う）。
      //    第9回再審査 中：held_rank と計画の目標順位の一致も
      //    必須条件から外した。対象自身が待避される前に、着手
      //    後に外れた先行案件の詰め直しで繰り上がっていること
      //    がある（例：目標2位で着地した対象が、先行案件の掃
      //    除で1位へ詰まってから held_rank=1 で待避される）。
      //    その場合でも、着地がバッチで確認できており対象が
      //    現在順位なしでホールドを持つこと自体が、着地後の
      //    待避である証拠として十分である。
      // 1. スナップショットが挿入前の状態（expected）と一致し、
      //    着手バッチで挿入の着地が確認できている試行では、着地
      //    →後続操作（自動掃除の待避など）による取り消しだと確
      //    定できるため、後続操作の状態を保持して整合として返
      //    す（第6回再審査 高）。挿入が他の行を動かさなかった
      //    配置（空のキューへの挿入）では afterMinus と
      //    expected が同じ値になるため、この判定を afterMinus
      //    より先に行わないと、自動掃除の競合でも着手が失敗扱
      //    いになってしまう。
      // 2. 現在のスナップショットが「挿入成立後の状態から対象
      //    だけが抜けた形」（expectedAfter から対象行を除いた
      //    もの）と一致すれば、挿入が着地した後に本人が対象の
      //    順位を外したケースだと断定できる（第5回再審査
      //    高2）：再挿入はせず、挿入でずらした他の行だけを挿
      //    入前の順位（expected）へ戻して不整合として返す
      //    （呼び出し側が着手自体を取り消す）。
      // 3. スナップショットが挿入前の状態（expected）と一致す
      //    る場合は挿入が着地しなかったケースなので、従来どお
      //    り計画を立て直して修復する。それ以外（別の変更が混
      //    ざっている）場合は順位には触らず不整合として返す。
      if (options.insertPlan) {
        const plan0 = options.insertPlan;
        if (options.insertLandedConfirmed) {
          const holdRows = await db
            .select()
            .from(schema.queueCleanupHolds)
            .where(eq(schema.queueCleanupHolds.itemId, plan0.itemId))
            .limit(1);
          const hold = holdRows[0];
          // 第9回再審査 中：held_rank は着手時の目標順位と一
          // 致しなくてよい（対象自身が詰め直しで繰り上がって
          // から待避されることがある）。この分岐に入っている
          // 時点で親はステータスなし・順位なし・復帰待ちでな
          // いことが確定しており、着地がバッチで確認できてい
          // る以上、ホールドの存在自体が着地後の待避の証拠に
          // なる。
          if (hold) {
            return {
              consistent: true,
              status: parent.status ?? null,
              rank: parent.rank ?? null,
            };
          }
        }
        const snap = await readRankSnapshot(ctx);
        const snapJson = JSON.stringify(snap);
        const expectedJson = JSON.stringify(plan0.expected);
        const afterMinusJson = JSON.stringify(
          plan0.expectedAfter.filter((e) => e[0] !== plan0.itemId),
        );
        if (snapJson === expectedJson && options.insertLandedConfirmed) {
          return {
            consistent: true,
            status: parent.status ?? null,
            rank: parent.rank ?? null,
          };
        }
        if (snapJson === afterMinusJson) {
          const restoreChanges = plan0.expected.filter(
            (e) =>
              e[0] !== plan0.itemId &&
              snap.find((c) => c[0] === e[0])?.[1] !== e[1],
          );
          await restoreRankSnapshot(
            ctx,
            restoreChanges.map(
              (e) => [e[0], e[1]] as const,
            ),
            snap,
          );
          return {
            consistent: false,
            status: parent.status ?? null,
            rank: null,
          };
        }
        if (snapJson !== expectedJson) {
          return {
            consistent: false,
            status: parent.status ?? null,
            rank: parent.rank ?? null,
          };
        }
        // ここへ来るのは、スナップショットが expected と一致し、
        // かつ着地が確認できていない試行だけ（着地が確認できて
        // いる場合は冒頭の判定で整合として返している）。挿入が
        // 着地しなかったケースとして、従来どおり下で計画を立て
        // 直して修復する。
      }
      const { plan } = await planQueueStartForItem(ctx, parent, mode);
      if (plan.kind !== "insert") {
        return {
          consistent: false,
          status: parent.status ?? null,
          rank: parent.rank ?? null,
        };
      }
      await buildQueueInsertStatement(ctx, plan);
      parent = await readParent();
      if (parent && !workStartParentInconsistent(parent)) {
        return {
          consistent: true,
          status: parent.status ?? null,
          rank: parent.rank ?? null,
        };
      }
    }
  }
  if (!parent) return { consistent: false, status: null, rank: null };
  return {
    consistent: !workStartParentInconsistent(parent),
    status: parent.status ?? null,
    rank: parent.rank ?? null,
  };
}

// ---- サブタスクに合わせてメイン（案件）の期間を伸ばす ----
// サブタスクがメインより前にも後ろにも伸びたら、メインの保存済み期間も
// 同じだけ伸ばす。実績のサブタスクは実績側を、推定のサブタスクは推定側を
// 伸ばす（推定で実績を汚さない）。未来のサブタスクの終了（実績・推定とも）
// がメインの終了より遅ければ、メインの終了もその日まで延ばす。縮める
// ことはしない。戻り値は実際に広げたかどうか。
async function expandItemToSubtasks(
  ctx: Ctx,
  itemId: number,
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const itemRows = await db
    .select()
    .from(schema.items)
    .where(eq(schema.items.id, itemId))
    .limit(1);
  const item = itemRows[0];
  if (!item) return false;
  const subs = await db
    .select()
    .from(schema.subtasks)
    .where(eq(schema.subtasks.itemId, itemId));
  if (subs.length === 0) return false;
  // 日時の比較は正規化してから行い、返す値（＝案件へ保存される値）
  // も正規化形に揃える（指摘4）。
  const cmp = cmpNaive;
  const minOf = (vals: Array<string | null>): string | null => {
    const v = vals
      .map((x) => normalizeNaiveDatetime(x))
      .filter((x): x is string => x != null);
    return v.length > 0 ? v.reduce((m, x) => (cmp(x, m) < 0 ? x : m)) : null;
  };
  const maxOf = (vals: Array<string | null>): string | null => {
    const v = vals
      .map((x) => normalizeNaiveDatetime(x))
      .filter((x): x is string => x != null);
    return v.length > 0 ? v.reduce((m, x) => (cmp(x, m) > 0 ? x : m)) : null;
  };
  const patch: Partial<typeof schema.items.$inferInsert> = {};
  // 実績：最も早い開始／最も遅い終了に合わせる
  const realStart = minOf(subs.map((s) => s.startAt));
  if (realStart && (item.startAt == null || cmp(realStart, item.startAt) < 0))
    patch.startAt = realStart;
  const realEnd = maxOf(subs.map((s) => s.endAt));
  if (realEnd && (item.endAt == null || cmp(realEnd, item.endAt) > 0))
    patch.endAt = realEnd;
  // 推定：メインの実効の端（実績と推定のうち早い／遅い方）より外側に
  // 出たときだけ、推定側をそこまで伸ばす
  const estStart = minOf(subs.map((s) => s.estStartAt));
  if (estStart) {
    const effEarliest = minOf([item.startAt, item.estStartAt, patch.startAt ?? null]);
    if (effEarliest == null || cmp(estStart, effEarliest) < 0)
      patch.estStartAt = estStart;
  }
  const estEnd = maxOf(subs.map((s) => s.estEndAt));
  if (estEnd) {
    const effLatest = maxOf([item.endAt, item.estEndAt, patch.endAt ?? null]);
    if (effLatest == null || cmp(estEnd, effLatest) > 0)
      patch.estEndAt = estEnd;
  }
  if (Object.keys(patch).length === 0) return false;
  // 期間の拡張は案件の内容変更なので、内容変更時刻も一緒に進める。
  const now = new Date();
  patch.updatedAt = now;
  patch.contentUpdatedAt = now;
  await db.update(schema.items).set(patch).where(eq(schema.items.id, itemId));
  // 宿題の着手可能時刻の伝播（再レビュー指摘 中3、subtask
  // 1112）：この経路は updateItem を通らずに親の est_start_at
  // （分類の開始ゲート）を前倒ししうる。たとえば親ゲート待ちの
  // 宿題がある案件へ、より早い開始予定のサブタスクが追加され
  // ると、既存の宿題はその時点で着手可能になる。分類条件が変
  // わる書き込みでは維持処理を共有し、変更前の親を before と
  // して配下の宿題の ready_at を遷移に合わせる（立て直しは現
  // 在時刻。読み取り側の導出で作成時刻や前倒し後のゲートから
  // 拾わせない）。
  if (patch.estStartAt !== undefined && patch.estStartAt !== item.estStartAt) {
    await maintainHomeworkReadyAtForItemChildren(ctx, itemId, {
      itemStatus: item.status,
      itemEstStartAt: item.estStartAt,
    });
  }
  return true;
}

const itemFields = {
  category: z.string().min(1),
  title: z.string().min(1),
  status: statusEnum.nullable(),
  priority: priorityEnum.nullable().optional(),
  status_note: z.string().nullable().optional(),
  deliverable_label: z.string().nullable().optional(),
  deliverable_url: z.string().nullable().optional(),
  next_step: z.string().nullable().optional(),
  people: z.string().nullable().optional(),
  deadline: z.string().nullable().optional(),
  start_at: z.string().nullable().optional(),
  end_at: z.string().nullable().optional(),
  est_start_at: z.string().nullable().optional(),
  est_end_at: z.string().nullable().optional(),
  rank: z.number().int().positive().nullable().optional(),
  sort_order: z.number().int().optional(),
  // 常設ミッション（item 139 subtask 966、2026-11-22）：createItem /
  // updateItem の両方で受け付ける。見直し間隔は 6〜24 時間に丸める。
  is_permanent_mission: z.boolean().optional(),
  mission_purpose: z.string().nullable().optional(),
  mission_completion_condition: z.string().nullable().optional(),
  mission_scope: z.string().nullable().optional(),
  mission_review_interval_hours: z.number().int().nullable().optional(),
  mission_last_review_at: z.string().nullable().optional(),
  mission_next_review_at: z.string().nullable().optional(),
  mission_remaining_count: z.number().int().nullable().optional(),
  // 宿題の初期値（item 139 subtask 1019、2026-11-22）：この案件に
  // 新しく作るサブタスクの is_homework の初期値。既存サブタスク
  // へは波及しない。
  homework_default: z.boolean().optional(),
};

// Sample data bundled with the board for first-run seeding: a handful
// of neutral example items. Deadlines are naive local (Asia/Tokyo)
// datetimes.
const INITIAL_ITEMS: Array<{
  category: string;
  title: string;
  status: schema.ItemStatus | null;
  status_note?: string;
  deliverable_label?: string;
  deliverable_url?: string;
  next_step?: string;
  people?: string;
  deadline?: string;
  start_at?: string;
  end_at?: string;
}> = [
  {
    category: "サンプル記事",
    title: "サンプル記事の執筆",
    status: null,
    people: "みゅーちゃん",
    status_note: "下書きを作成中",
    next_step: "構成を決める",
    deadline: "2026-01-10T00:00",
    start_at: "2026-01-05T10:00",
  },
  {
    category: "サンプル記事",
    title: "サンプル記事の校正",
    status: "対応待ち",
    people: "みゅーちゃん、ぴーたん",
    status_note: "レビュー待ち",
    next_step: "指摘を反映する",
    deliverable_label: "サンプルを開く",
    deliverable_url: "https://example.com/sample-article",
  },
  {
    category: "サンプルアプリ",
    title: "サンプルアプリの改修",
    status: null,
    people: "みゅーちゃん",
    status_note: "画面の表示を調整中",
    next_step: "テストを書く",
    start_at: "2026-01-06T09:00",
  },
  {
    category: "サンプルアプリ",
    title: "サンプルアプリのリリース",
    status: "完了",
    people: "みゅーちゃん",
    status_note: "公開済み",
    end_at: "2026-01-08T18:00",
  },
  {
    category: "サンプル雑務",
    title: "サンプル資料の整理",
    status: "対応待ち",
    people: "ひろむ",
    status_note: "確認待ち",
    next_step: "フォルダを分ける",
  },
];

// Timeline (Gantt) dates for the sample items above, matched by title.
// Applied by syncBoardData only where start_at is still empty, so later
// edits are never overwritten.
const TIMELINE_BACKFILL: Array<{
  title: string;
  start_at: string;
  end_at?: string;
}> = [
  { title: "サンプル記事の執筆", start_at: "2026-01-05T10:00", end_at: "2026-01-09T18:00" },
  { title: "サンプルアプリの改修", start_at: "2026-01-06T09:00" },
  { title: "サンプルアプリのリリース", start_at: "2026-01-07T09:00", end_at: "2026-01-08T18:00" },
];

// Involved-people backfill for the sample items above, matched by title.
// Applied by syncBoardData only where people is still empty, so later
// edits are never overwritten.
const PEOPLE_BACKFILL: Array<{ title: string; people: string }> = [
  { title: "サンプル記事の執筆", people: "みゅーちゃん" },
  { title: "サンプル記事の校正", people: "みゅーちゃん、ぴーたん" },
  { title: "サンプルアプリの改修", people: "みゅーちゃん" },
  { title: "サンプルアプリのリリース", people: "みゅーちゃん" },
  { title: "サンプル資料の整理", people: "ひろむ" },
];

// Subtask breakdown of the sample items above. Applied by seedSubtasks
// only to items that still have no subtasks, so later edits are never
// overwritten.
const SUBTASK_SEED: Array<{
  item_title: string;
  subtasks: Array<{
    title: string;
    people?: string;
    done?: boolean;
    start_at?: string;
    end_at?: string;
  }>;
}> = [
  {
    item_title: "サンプル記事の執筆",
    subtasks: [
      { title: "構成メモを作る", people: "みゅーちゃん" },
      {
        title: "本文の初稿を書く",
        people: "みゅーちゃん",
        start_at: "2026-01-05T13:00",
        end_at: "2026-01-05T15:00",
      },
      { title: "読み合わせをする", people: "みゅーちゃん、ぴーたん" },
    ],
  },
  {
    item_title: "サンプルアプリの改修",
    subtasks: [
      { title: "表示崩れを直す", people: "みゅーちゃん" },
      { title: "テストを追加する", people: "みゅーちゃん" },
      { title: "動作確認をする", people: "ひろむ" },
    ],
  },
  {
    item_title: "サンプルアプリのリリース",
    subtasks: [
      {
        title: "公開手順を確認",
        people: "みゅーちゃん",
        done: true,
        start_at: "2026-01-08T10:00",
        end_at: "2026-01-08T11:00",
      },
    ],
  },
];

// Estimated spans (推定) for the sample items above. Applied by
// backfillEstimates only where the est fields are still empty.
const ITEM_ESTIMATES: Array<{
  title: string;
  est_start_at: string;
  est_end_at: string;
}> = [
  { title: "サンプル記事の執筆", est_start_at: "2026-01-05T09:00", est_end_at: "2026-01-09T18:00" },
  { title: "サンプル記事の校正", est_start_at: "2026-01-09T09:00", est_end_at: "2026-01-12T18:00" },
  { title: "サンプルアプリの改修", est_start_at: "2026-01-06T09:00", est_end_at: "2026-01-09T18:00" },
  { title: "サンプルアプリのリリース", est_start_at: "2026-01-07T09:00", est_end_at: "2026-01-08T18:00" },
  { title: "サンプル資料の整理", est_start_at: "2026-01-06T09:00", est_end_at: "2026-01-13T18:00" },
];

// Estimated spans for specific sample subtasks whose generic estimate
// would contradict the time stated in their own seed entry.
const SUBTASK_EST_OVERRIDES: Array<{
  title: string;
  est_start_at: string;
  est_end_at: string;
}> = [
  {
    title: "本文の初稿を書く",
    est_start_at: "2026-01-05T13:00",
    est_end_at: "2026-01-05T15:00",
  },
];

// Timeline dates for the sample subtasks above, matched by subtask
// title. Applied by backfillSubtaskDates only where start_at is still
// empty, so later edits are never overwritten.
const SUBTASK_DATE_BACKFILL: Array<{
  title: string;
  start_at: string;
  end_at?: string;
}> = [
  { title: "本文の初稿を書く", start_at: "2026-01-05T13:00", end_at: "2026-01-05T15:00" },
  { title: "公開手順を確認", start_at: "2026-01-08T10:00", end_at: "2026-01-08T11:00" },
];

// ---- 初期表示用の軽量サマリ（listSummary）のための期間計算 ----
// クライアント側の subtaskOwnRange / itemRange / hasWorkToday /
// provisionalRange と同じ計算を、naive local datetime 文字列のまま
// サーバー側で行うための移植。日付はすべて「クライアントのローカル
// 時刻の壁時計」として解釈し、今日の範囲はクライアントが渡した
// today_start_local / today_end_local で決める（サーバーのタイム
// ゾーンには依存しない）。返す日時は naive 文字列に戻す。
const DAY_MS_S = 86_400_000;

function parseNaiveMs(iso: string | null): number | null {
  if (!iso) return null;
  // 区切り文字・秒の有無で解釈がぶれないよう、正規化してから解釈
  // する（指摘4）。日付だけの値は、その日の 00:00:00 として解釈
  // する（Date.parse は日付だけだと UTC 解釈になり、時刻付きの
  // ローカル解釈とずれるため、明示的に時刻を補う）。
  const normalized = normalizeNaiveDatetime(iso) ?? iso;
  const withTime = /^\d{4}-\d{2}-\d{2}$/.test(normalized)
    ? `${normalized}T00:00:00`
    : normalized;
  const ms = Date.parse(withTime);
  return Number.isNaN(ms) ? null : ms;
}

function fmtNaive(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

interface FrameRange {
  start: number;
  end: number;
  estimated: boolean;
  provisional: boolean;
}

function subtaskOwnRangeMs(s: SubtaskRow): FrameRange | null {
  const starts: number[] = [];
  const ends: number[] = [];
  for (const iso of [s.startAt, s.estStartAt]) {
    const ms = parseNaiveMs(iso);
    if (ms != null) starts.push(ms);
  }
  for (const iso of [s.endAt, s.estEndAt]) {
    const ms = parseNaiveMs(iso);
    if (ms != null) ends.push(ms);
  }
  if (starts.length === 0 && ends.length === 0) return null;
  const estimated = s.estStartAt != null || s.estEndAt != null;
  let start: number;
  let end: number;
  if (starts.length > 0) {
    start = Math.min(...starts);
    end =
      ends.length > 0
        ? Math.max(...ends)
        : start + 2 * 3_600_000;
  } else {
    end = Math.max(...ends);
    start = end - 2 * 3_600_000;
  }
  if (end <= start) end = start + 2 * 3_600_000;
  return { start, end, estimated, provisional: false };
}

// サブタスクの表示順（クライアントの compareSubtaskOrder と統一、
// 2026-11-17 本人決定）：未完了は手動の並び順（sort_order 昇順、
// 同点は id 昇順）を1本で使う。2026-11-21、item 174 やり直しで
// 旧仕様の「作業中を先頭に」するグループ分けを廃止したため、開始
// 済み・未開始の区別は並びに使わない（並べ替えていない案件では
// 登録順＝従来の作成順がそのまま出る）。開始日時の昇順は
// sort_order が同点のときの補助に残す。開始は実績 startAt を
// 優先し、無ければ推定 estStartAt、どちらも無いものは最後尾。
// listSummary の open_titles（確認用コピーの未完了一覧）と
// next_title（「次」表示用、未開始の先頭）の並びに使う。対象は
// 未完了サブタスクだけなので done は見ない。
function compareSubtaskOrderMs() {
  return (a: SubtaskRow, b: SubtaskRow): number => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    const aStart = parseNaiveMs(a.startAt) ?? parseNaiveMs(a.estStartAt);
    const bStart = parseNaiveMs(b.startAt) ?? parseNaiveMs(b.estStartAt);
    if (aStart != null && bStart != null && aStart !== bStart)
      return aStart - bStart;
    if (aStart != null && bStart == null) return -1;
    if (aStart == null && bStart != null) return 1;
    return a.id - b.id;
  };
}

function provisionalRangeMs(
  status: string | null,
  todayStartMs: number,
): FrameRange {
  const at = (days: number, h: number): number => {
    const d = new Date(todayStartMs + days * DAY_MS_S);
    d.setHours(h, 0, 0, 0);
    return d.getTime();
  };
  switch (status) {
    case "完了":
      return { start: at(-1, 9), end: at(0, 18), estimated: true, provisional: true };
    case "対応待ち":
    case "結果待ち":
      return { start: at(-3, 9), end: at(4, 18), estimated: true, provisional: true };
    default:
      return { start: at(0, 9), end: at(2, 18), estimated: true, provisional: true };
  }
}

function itemRangeMs(
  row: ItemRow,
  subs: SubtaskRow[],
  todayStartMs: number,
): FrameRange {
  const starts: number[] = [];
  const ends: number[] = [];
  let estimated = false;
  const pushStart = (iso: string | null, isEst: boolean) => {
    const ms = parseNaiveMs(iso);
    if (ms == null) return;
    starts.push(ms);
    if (isEst) estimated = true;
  };
  const pushEnd = (iso: string | null, isEst: boolean) => {
    const ms = parseNaiveMs(iso);
    if (ms == null) return;
    ends.push(ms);
    if (isEst) estimated = true;
  };
  pushStart(row.startAt, false);
  pushStart(row.estStartAt, true);
  pushEnd(row.endAt, false);
  pushEnd(row.estEndAt, true);
  for (const s of subs) {
    const own = subtaskOwnRangeMs(s);
    if (!own) continue;
    starts.push(own.start);
    ends.push(own.end);
  }
  if (starts.length === 0) return provisionalRangeMs(row.status, todayStartMs);
  const start = Math.min(...starts);
  let end =
    ends.length > 0 ? Math.max(...ends) : start + 2 * DAY_MS_S;
  const dl = parseNaiveMs(row.deadline);
  if (dl != null && dl > end) end = dl;
  if (end <= start) end = start + DAY_MS_S;
  return { start, end, estimated, provisional: false };
}

function hasWorkTodayMs(
  row: ItemRow,
  subs: SubtaskRow[],
  todayStartMs: number,
  todayEndMs: number,
): boolean {
  // 「今日の予定」は完了以外の全ステータス（なし含む）が対象。
  // 旧仕様では「進行中」だけが対象だったが、そのステータスは廃止した。
  if (row.status === "完了") return false;
  const hitsToday = (start: number, end: number): boolean =>
    start < todayEndMs && end >= todayStartMs;
  const dl = parseNaiveMs(row.deadline);
  if (dl != null && dl >= todayStartMs && dl < todayEndMs) return true;
  for (const s of subs) {
    if (s.done !== 0) continue;
    const own = subtaskOwnRangeMs(s);
    if (own && hitsToday(own.start, own.end)) return true;
  }
  if (subs.length === 0) {
    const aStart = parseNaiveMs(row.startAt);
    const aEnd = parseNaiveMs(row.endAt);
    if (aStart != null && hitsToday(aStart, aEnd ?? aStart)) return true;
  }
  return false;
}

function timeLabelMs(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function subtaskRangeLabelMs(
  startIso: string | null,
  endIso: string | null,
): string {
  if (!startIso) return "";
  const start = parseNaiveMs(startIso);
  if (start == null) return startIso;
  const end = parseNaiveMs(endIso);
  const md = (ms: number) => {
    const d = new Date(ms);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  };
  const hm = (ms: number) => timeLabelMs(ms);
  const isMidnight = (ms: number) => {
    const d = new Date(ms);
    return d.getHours() === 0 && d.getMinutes() === 0;
  };
  if (end == null) {
    return isMidnight(start) ? md(start) : `${md(start)} ${hm(start)}`;
  }
  const sameDay = (() => {
    const a = new Date(start);
    const b = new Date(end);
    return (
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate()
    );
  })();
  if (sameDay) {
    const endD = new Date(end);
    const endEod = endD.getHours() === 23 && endD.getMinutes() >= 59;
    if (isMidnight(start) && endEod) return md(start);
    return `${md(start)} ${hm(start)}–${hm(end)}`;
  }
  return `${md(start)}–${md(end)}`;
}

const liveSubtaskShape = z.object({
  board_progress: boardProgressShape.optional(),
  id: z.number(),
  title: z.string(),
  people: z.string().nullable(),
  start_at: z.string().nullable(),
  end_at: z.string().nullable(),
  // 進捗バー用（2026-11-18、item 97）：キューの折りたたみ行に出る
  // 作業中サブタスク名の下にもバーを出すため、最小形にも載せる。
  progress_pct: z.number().nullable(),
  est_minutes: z.number().nullable(),
  progress_done_count: z.number().nullable(),
  progress_total_count: z.number().nullable(),
  // 時間目安の起点（2026-11-19、item 97）：キューの折りたたみ行の
  // バーにも淡い部分を描くため、最小形にも載せる。
  progress_anchor_at: z.string().nullable(),
  // 経路（2026-11-19、subtask 514）：キューの折りたたみ行でも
  // ブラウザ経路の進捗推定を出すため、最小形にも載せる。
  route: z.string().nullable(),
  first_pass: z.boolean().nullable(),
  is_returned: z.boolean(),
  // 計画的な中断（2026-11-19）：live_subtasks は点灯判定の材料なの
  // で中断中の行は含めない（listSummary 側で除外する）が、進捗バー
  // の稼働合計判定と「中断中」表示のために3項目を最小形にも載せる
  // （中断中の行が将来ここに混ざっても判定できる形にしておく）。
  paused_at: z.string().nullable(),
  active_since: z.string().nullable(),
  worked_seconds: z.number(),
  // 「確認が必要」判定の材料（2026-11-18）：開始済みサブタスクの
  // 最終更新時刻。開始記録の外し忘れを自動消灯せずに気付けるよう、
  // 最小形にも更新時刻（行の updated_at と内容変更時刻）を載せる。
  updated_at: z.string(),
  content_updated_at: z.string().nullable(),
});

const todayOpenShape = z.object({
  title: z.string(),
  people: z.string().nullable(),
});

const summaryItemShape = z.object({
  id: z.number(),
  category: z.string(),
  title: z.string(),
  status: statusEnum.nullable(),
  // 確認依頼ID（対応待ちの間だけ非 null）。対応待ちタブの応答送信が
  // 表示中の依頼IDを一緒に送るためにサマリにも載せる。
  waiting_request_id: z.string().nullable(),
  // 未解決の確認依頼（構造化レコード、itemShape と同じ）。
  // 対応待ちタブの表示対象はこの open レコードで決める。
  waiting_request: waitingRequestShape.nullable(),
  // 対応待ちへの掲載（itemShape と同じ、subtask 974）：未解決
  // かつ掲載済みの依頼がある案件だけ true。
  waiting_listed: z.boolean(),
  // 最新の確認依頼のライフサイクル段階
  // （itemShape と同じ、item 178 実装ステップ2）。
  waiting_lifecycle: waitingLifecycleShape.nullable(),
  // 最新の解決済み応答（itemShape と同じ、item 69 subtask 1905、
  // D1）。詳細の確認結果ブロックで使うコメント。
  latest_waiting_response: latestWaitingResponseShape.nullable(),
  // 作業可能性判定（itemShape と同じ、item 178 実装ステップ3）。
  work_availability: workAvailabilityShape,
  // 手動のキュー除外とキュー掃除の候補（itemShape と同じ、
  // item 178 実装ステップ4）。候補は表示専用。
  queue_excluded: z.boolean(),
  queue_cleanup_candidate: queueCleanupCandidateShape.nullable(),
  // 自動掃除の待避（itemShape と同じ、item 178 実装ステップ5）。
  queue_cleanup_hold: queueCleanupHoldShape.nullable(),
  // 常設ミッション（itemShape と同じ、item 139 subtask 966）。
  // 常設でない案件は null。
  permanent_mission: permanentMissionShape.nullable(),
  // 宿題の初期値（itemShape と同じ、item 139 subtask 1019）。
  homework_default: z.boolean(),
  priority: priorityEnum.nullable(),
  rank: z.number().nullable(),
  // 順位の固定と復帰待ち（item 128）。itemShape と同じ意味。
  rank_locked: z.boolean(),
  rank_restore_pending: z.boolean(),
  status_note: z.string().nullable(),
  deliverable_label: z.string().nullable(),
  deliverable_url: z.string().nullable(),
  next_step: z.string().nullable(),
  // 結果報告の本文とその最終更新日時。本文は「未読」のものだけを
  // サマリに同梱する（2026-11-18 本人指示：報告は無限に溜まるので、
  // 既読の本文まで5秒ポーリングに載せると転送量が増え続ける）。
  // 既読・未記入では report は null になり、本文があるかどうかは
  // has_report で区別する。既読の本文は、報告タブの既読セクションや
  // 案件詳細の展開を開いたときに getItemReports で遅延取得する。
  report: z.string().nullable(),
  has_report: z.boolean(),
  report_updated_at: z.string().nullable(),
  people: z.string().nullable(),
  deadline: z.string().nullable(),
  start_at: z.string().nullable(),
  end_at: z.string().nullable(),
  est_start_at: z.string().nullable(),
  est_end_at: z.string().nullable(),
  updated_at: z.string(),
  // 案件自身の content_updated_at（内容の最終変更時刻）。記録が
  // なければ null。
  content_updated_at: z.string().nullable(),
  // 案件自身と配下サブタスクの content_updated_at（内容の最終変更
  // 時刻）の最大値（ISO文字列）。整理操作では進まない時刻。旧「作業中」
  // 判定の鮮度条件（直近5分以内の内容変更）は 2026-11-16 に廃止され、
  // 現在の判定は live_subtasks（開始済み・未完了サブタスク）だけに
  // 一本化されているため、この値は参考情報として返しているだけ。
  // 内容変更の記録が一切なければ null。
  last_touched_at: z.string().nullable(),
  files: z.array(fileShape),
  subtask_count: z.number(),
  subtask_done_count: z.number(),
  open_titles: z.array(z.string()),
  // 「次」表示専用：未完了サブタスクのうち、まだ開始していない
  // （実績の開始が無い、または未来）ものの先頭タイトル。open_titles は
  // 手動順に並べるため、その先頭が作業中の場合は「次」には入れず、
  // 未開始のものだけを同じ順序で走査して先頭を取る（2026-11-18
  // 本人指摘）。未開始が無ければ null。
  next_title: z.string().nullable(),
  // 「次に着手」の印と整合する「次」表示専用：未完了サブタスクのうち、
  // work_availability で startable に分類されたものの先頭タイトル。
  // next_title は未開始の先頭を取るため、手動順の先頭が blocked（例：
  // ひろむ担当）で2番目が startable の案件では、印が付くのに「次」
  // には blocked のタスク名が出て食い違う。印を出す行ではこちらを
  // 表示する（第4回再審査 中3、2026-11-21）。startable が無ければ null。
  next_startable_title: z.string().nullable(),
  live_subtasks: z.array(liveSubtaskShape),
  today_open_subtasks: z.array(todayOpenShape),
  subtask_people: z.array(z.string()),
  sub_range_start: z.string().nullable(),
  sub_range_end: z.string().nullable(),
  has_work_today: z.boolean(),
  has_nonpast_subtask: z.boolean(),
  action_subtasks: z.array(subtaskShape),
  // 全サブタスクの完全な一覧。以前は展開時に listItemDetail で案件ごと
  // に遅延読み込みしていたが、タップしてから表示まで待たされるのが
  // 遅いという本人の指摘（2026-11-17）を受けてサマリに同梱するよう
  // 変更した。サーバー側では元々全行を読んで集計しているため追加の
  // クエリはなく、増えるのはポーリングの転送量だけ（実測で約31KB→
  // 約55KB）。展開は追加リクエストなしで即時表示になる。
  subtasks: z.array(subtaskShape),
});

const todayEntryShape = z.object({
  key: z.string(),
  item_id: z.number(),
  when: z.string(),
  title: z.string(),
  detail: z.string().nullable(),
  people: z.string().nullable(),
  done: z.boolean(),
  rank: z.number().nullable(),
});

const recentEntryShape = z.object({
  key: z.string(),
  item_id: z.number(),
  at: z.number(),
  title: z.string(),
  context: z.string(),
  // item 69 subtask 1766（段5・6の詰め）：モックの行と同じ3段構造
  // （案件名／サブタスク名／完了・更新の区別）を描くための表示用
  // フィールド。context は案件自体の更新行の3段目
  // （「○○の案件を更新」）にだけ使う。
  item_title: z.string(),
  action: z.enum(["subtask-done", "subtask-update", "item-update"]),
});

// 陳腐化候補の通知権（claim）の有効期間（item 139 subtask 1080、
// 2026-11-22、Codex先生の完成品レビュー指摘 中1件目への対応）：
// claimStaleCheckNotification で取得した通知権は、送信成功後に
// recordStaleCheckConfirmation で confirmed へ進めるのが前提。
// 送信に失敗する等で進まなかった claim が候補を永久に塞がない
// よう、取得からこの時間を過ぎた claim は失効したものとして
// evaluateStaleCandidates が due（claim_expired）に戻し、
// claimStaleCheckNotification の再取得も許可する。
const STALE_CHECK_CLAIM_TTL_MS = 10 * 60_000;

// 陳腐化候補の対象検証（subtask 973 で recordStaleCheckConfirmation
// にあった検証を、subtask 1080 で claimStaleCheckNotification と
// 共用するために切り出したもの）：subtask_id と request_id は
// どちらか一方だけ、candidate_key は由来と一致し、対象はその
// 案件のものでなければならない。エラーメッセージは呼び出し側の
// アクション名（label）を接頭辞にする（973 のテストが文面の
// 部分一致で固定しているため、文面自体は変えない）。
async function validateStaleCandidateTarget(
  ctx: Ctx,
  label: string,
  args: {
    candidate_key: string;
    item_id: number;
    subtask_id?: number | null;
    request_id?: string | null;
  },
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const hasSubtask = args.subtask_id != null;
  const hasRequest = args.request_id != null;
  if (hasSubtask === hasRequest) {
    throw new Error(
      `${label}: subtask_id と request_id はどちらか一方だけを指定してください`,
    );
  }
  const expectedKey = hasSubtask
    ? `subtask:${args.subtask_id}`
    : `request:${args.request_id}`;
  if (args.candidate_key !== expectedKey) {
    throw new Error(
      `${label}: candidate_key は ${expectedKey} でなければなりません`,
    );
  }
  const itemRows = await db
    .select({ id: schema.items.id })
    .from(schema.items)
    .where(eq(schema.items.id, args.item_id))
    .limit(1);
  if (!itemRows[0]) throw new Error(`${label}: 案件が存在しません`);
  if (hasSubtask) {
    const [sub] = await db
      .select({ itemId: schema.subtasks.itemId })
      .from(schema.subtasks)
      .where(eq(schema.subtasks.id, args.subtask_id!))
      .limit(1);
    if (!sub || sub.itemId !== args.item_id) {
      throw new Error(
        `${label}: 対象サブタスクがこの案件のものではありません`,
      );
    }
  } else {
    const [req] = await db
      .select({ itemId: schema.waitingRequests.itemId })
      .from(schema.waitingRequests)
      .where(eq(schema.waitingRequests.requestId, args.request_id!))
      .limit(1);
    if (!req || req.itemId !== args.item_id) {
      throw new Error(
        `${label}: 対象の確認依頼がこの案件のものではありません`,
      );
    }
  }
}

// 手動の並べ替えの学習・第2段階（集計、subtask 1048）の読み取り
// 材料：全イベントと全訂正を読み、集計は reorderLearning.ts の
// 純粋関数で行う（集計テーブルは作らない）。
async function loadReorderLearningData(
  ctx: Ctx,
  dbOverride?: SpaceDb<typeof schema>,
) {
  const db = dbOverride ?? ctx.db<typeof schema>();
  const eventRows = await db.select().from(schema.queueReorderEvents);
  const correctionRows = await db
    .select()
    .from(schema.queueReorderCorrections);
  const events: ReorderLearningEvent[] = eventRows.map((e) => ({
    id: e.id,
    itemId: e.itemId,
    fromRank: e.fromRank,
    toRank: e.toRank,
    operation: e.operation,
    overtakenItemIds: e.overtakenItemIds,
    overtakenCategories: e.overtakenCategories,
    category: e.category,
    createdAtMs: e.createdAt.getTime(),
  }));
  const corrections: ReorderLearningCorrection[] = correctionRows.map(
    (c) => ({
      kind: c.kind,
      eventId: c.eventId,
      tendencyKey: c.tendencyKey,
      note: c.note,
    }),
  );
  return { events, corrections, eventRows };
}

// 履歴・除外一覧の1件分の形（getReorderLearning の応答）。
const reorderLearningEntryShape = z.object({
  event_id: z.number(),
  item_id: z.number(),
  item_title: z.string().nullable(),
  category: z.string(),
  operation: z.string(),
  from_rank: z.number().nullable(),
  to_rank: z.number(),
  overtaken_item_titles: z.array(z.string()),
  overtaken_count: z.number(),
  excluded: z.boolean(),
  created_at: z.string(),
});

// 訂正アクションの応答（訂正の効果をその場で示すための件数と段階）。
const reorderLearningEffectShape = z.object({
  ok: z.literal(true),
  total_operation_count: z.number(),
  excluded_operation_count: z.number(),
  valid_operation_count: z.number(),
  stage: z.enum(["learning", "aggregating", "proposal_ready"]),
});

async function reorderLearningEffect(ctx: Ctx) {
  const summary = summarizeReorderLearning(
    await loadReorderLearningData(ctx),
  );
  return {
    ok: true as const,
    total_operation_count: summary.total_operation_count,
    excluded_operation_count: summary.excluded_operation_count,
    valid_operation_count: summary.valid_operation_count,
    stage: summary.stage,
  };
}

// ---- 手動の並べ替えの学習・第3段階（個別提案、subtask 1049、
// 2026-11-23、Codex先生の stage2/3 相談の設計） ----
// stage2 の集計から「新規案件をキューへ入れる位置」の提案を作り、
// 本人が選んで反映する。提案と結果は queue_reorder_proposals に
// 残す（前提＝生成時点のキューの並びの指紋と根拠傾向・参照操作、
// 結果＝回答と保存の成否）。提案由来の投入は queue_reorder_
// events に記録しない（学習根拠に足さない＝自己強化の防止）。
// 計算自体は reorderProposal.ts の純粋関数が行う。

// 現在のキューの並び（順位順、カテゴリ付き）と、その指紋。
// 指紋は提案の前提として保存し、承認時に再照合する。あわせて
// 同じ読み取りの全行（rankRows）も返す：承認処理では指紋の比
// 較・固定順位の判定・採番・書き込み時の照合をすべてこの1回
// のスナップショットで揃える（レビュー高、subtask 1130。二度
// 読みすると、その間に本人が並べ替えた変更を取りこぼして、
// 確認した位置と違う場所へ投入してしまう）。
// dbOverride を渡すと、そのハンドル（承認の書き込みトランザ
// クション）経由で読む。あわせて全案件のカテゴリ表（category
// ById）も返す：承認時の再評価では、対象案件と比較相手のカ
// テゴリを読み取り時点のものではなく現在のものとして照合す
// る必要があるため（再々レビュー中、subtask 1141。指紋にはカ
// テゴリが含まれていないので、カテゴリ変更は指紋照合では検
// 知できない）。
async function loadReorderProposalQueue(
  ctx: Ctx,
  dbOverride?: SpaceDb<typeof schema>,
) {
  const db = dbOverride ?? ctx.db<typeof schema>();
  const itemRows = await db
    .select({
      id: schema.items.id,
      category: schema.items.category,
      status: schema.items.status,
      rank: schema.items.rank,
      rankLocked: schema.items.rankLocked,
    })
    .from(schema.items);
  const queue = itemRows
    .filter(
      (r) => r.rank != null && (r.status !== "完了" || r.rankLocked !== 0),
    )
    .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0) || a.id - b.id)
    .map((r) => ({
      id: r.id,
      category: r.category,
      rank: r.rank as number,
      rankLocked: r.rankLocked !== 0,
    }));
  const fingerprint = JSON.stringify(
    queue.map((r) => [r.id, r.rank, r.rankLocked ? 1 : 0]),
  );
  const rankRows: RankRow[] = itemRows.map((r) => ({
    id: r.id,
    status: r.status,
    rank: r.rank,
    rankLocked: r.rankLocked,
  }));
  const categoryById = new Map(itemRows.map((r) => [r.id, r.category]));
  return { queue, fingerprint, rankRows, categoryById };
}

// 提案の対象にできない案件（手動キュー除外・対応待ちの順位保持・
// 自動掃除の待避のいずれかがあるもの）。順位なし＋ステータスなし
// という案件側の条件と合わせて適格判定に使う（キューへの手動
// 追加 setQueueMembership の禁止条件と揃える）。
async function loadReorderProposalIneligibleIds(
  ctx: Ctx,
): Promise<Set<number>> {
  const db = ctx.db<typeof schema>();
  const ids = new Set<number>();
  for (const r of await db
    .select({ itemId: schema.queueExclusions.itemId })
    .from(schema.queueExclusions)) {
    ids.add(r.itemId);
  }
  for (const r of await db
    .select({ itemId: schema.waitingQueueHolds.itemId })
    .from(schema.waitingQueueHolds)) {
    ids.add(r.itemId);
  }
  for (const r of await db
    .select({ itemId: schema.queueCleanupHolds.itemId })
    .from(schema.queueCleanupHolds)) {
    ids.add(r.itemId);
  }
  return ids;
}

function isReorderProposalCandidate(
  item: { rank: number | null; status: string | null },
  ineligible: Set<number>,
  itemId: number,
): boolean {
  return item.rank == null && item.status == null && !ineligible.has(itemId);
}

// 確認だけの案件（item 139 subtask 1263、2026-11-23、Codex先生の
// 完成品レビュー指摘2・中）：残りの未完了サブタスクが1件以上あり、
// 全部 waiting_role='confirmation' の案件。こうした案件はキューに
// 入れてはいけない（guide42 と subtask 1244 の不変条件）ため、
// 学習提案の対象から外す。生成時の除外と承認時の再確認（書き込み
// トランザクション内を含む）の両方で使う。未完了0件の案件はここ
// には含めない（確認だけとは別の状態で、自動掃除の管轄）。
// dbOverride を渡すと、そのハンドル（承認の書き込みトランザク
// ション）経由で読む。
async function loadConfirmationOnlyItemIds(
  ctx: Ctx,
  dbOverride?: SpaceDb<typeof schema>,
): Promise<Set<number>> {
  const db = dbOverride ?? ctx.db<typeof schema>();
  const rows = await db
    .select({
      itemId: schema.subtasks.itemId,
      waitingRole: schema.subtasks.waitingRole,
    })
    .from(schema.subtasks)
    .where(eq(schema.subtasks.done, 0));
  const unfinishedCount = new Map<number, number>();
  const nonConfirmation = new Set<number>();
  for (const r of rows) {
    unfinishedCount.set(r.itemId, (unfinishedCount.get(r.itemId) ?? 0) + 1);
    if (r.waitingRole !== "confirmation") nonConfirmation.add(r.itemId);
  }
  const ids = new Set<number>();
  for (const itemId of unfinishedCount.keys()) {
    if (!nonConfirmation.has(itemId)) ids.add(itemId);
  }
  return ids;
}

// 参照操作に使う有効な（除外されていない）操作の一覧。生成と
// 承認時の再評価で同じ算出を使う（片方だけ除外の扱いが違うと、
// 生成できた提案が承認時に別物として判定されてしまう）。
function reorderLearningValidEvents(data: {
  events: ReorderLearningEvent[];
  corrections: ReorderLearningCorrection[];
}): ReorderLearningEvent[] {
  const excludedEventIds = new Set(
    data.corrections
      .filter((c) => c.kind === "event_exclusion" && c.eventId != null)
      .map((c) => c.eventId as number),
  );
  return data.events.filter((e) => !excludedEventIds.has(e.id));
}

// 提案の生成（と失効の掃除）。generateReorderProposals と、承認時
// に前提が変わっていた場合の候補更新（respondReorderProposal）
// の両方から使う。
// - 前提（キューの並び）が現行と違う未回答の提案と、対象が対象
//   でなくなった未回答の提案は失効させる。
// - 却下済みの提案と同じ前提では再提案しない（本人が同じ状況で
//   「やめておく」と言ったものを蒸し返さない。前提が変われば
//   再提案してよい）。
async function generateReorderProposalsInternal(
  ctx: Ctx,
): Promise<{ created: number; expired: number; pending: number }> {
  const db = ctx.db<typeof schema>();
  const data = await loadReorderLearningData(ctx);
  const summary = summarizeReorderLearning(data);
  if (!summary.proposal_enabled) {
    return { created: 0, expired: 0, pending: 0 };
  }
  const now = new Date();
  const { queue, fingerprint } = await loadReorderProposalQueue(ctx);
  const ineligible = await loadReorderProposalIneligibleIds(ctx);
  // 確認だけの案件は提案の対象外（item 139 subtask 1263、Codex先生の
  // 完成品レビュー指摘2・中）：生成時に対象から外し、発行済みの
  // 提案も、対象が確認だけになった時点で失効させる。
  const confirmationOnly = await loadConfirmationOnlyItemIds(ctx);
  const itemRows = await db
    .select({
      id: schema.items.id,
      category: schema.items.category,
      status: schema.items.status,
      rank: schema.items.rank,
    })
    .from(schema.items);
  const itemById = new Map(itemRows.map((r) => [r.id, r]));
  let expired = 0;
  const pendingRows = await db
    .select()
    .from(schema.queueReorderProposals)
    .where(eq(schema.queueReorderProposals.status, "pending"));
  const pendingItemIds = new Set<number>();
  for (const p of pendingRows) {
    const item = itemById.get(p.itemId);
    const eligible =
      item != null &&
      isReorderProposalCandidate(item, ineligible, p.itemId) &&
      !confirmationOnly.has(p.itemId);
    if (p.premiseQueue !== fingerprint || !eligible) {
      const updated = await db
        .update(schema.queueReorderProposals)
        .set({ status: "expired", respondedAt: now })
        .where(
          and(
            eq(schema.queueReorderProposals.id, p.id),
            eq(schema.queueReorderProposals.status, "pending"),
          ),
        )
        .returning({ id: schema.queueReorderProposals.id });
      if (updated.length > 0) expired++;
    } else {
      pendingItemIds.add(p.itemId);
    }
  }
  const rejectedRows = await db
    .select({
      itemId: schema.queueReorderProposals.itemId,
      premiseQueue: schema.queueReorderProposals.premiseQueue,
    })
    .from(schema.queueReorderProposals)
    .where(eq(schema.queueReorderProposals.status, "rejected"));
  const rejectedPremises = new Set(
    rejectedRows.map((r) => `${r.itemId}:${r.premiseQueue}`),
  );
  // 参照操作には有効な（除外されていない）操作だけを使う。
  const validEvents = reorderLearningValidEvents(data);
  let created = 0;
  const candidates = itemRows
    .filter(
      (r) =>
        isReorderProposalCandidate(r, ineligible, r.id) &&
        !confirmationOnly.has(r.id) &&
        !pendingItemIds.has(r.id),
    )
    .sort((a, b) => a.id - b.id);
  for (const item of candidates) {
    if (rejectedPremises.has(`${item.id}:${fingerprint}`)) continue;
    const computed = computeReorderProposal({
      summary,
      events: validEvents,
      queue,
      candidate: { id: item.id, category: item.category },
    });
    if (!computed.ok) continue;
    await db.insert(schema.queueReorderProposals).values({
      itemId: item.id,
      itemCategory: item.category,
      proposedIndex: computed.index,
      beforeItemId: computed.beforeItemId,
      afterItemId: computed.afterItemId,
      basisCategory: computed.basis.category,
      basisDirection: computed.basis.direction,
      basisTotalCount: computed.basis.total_count,
      basisReverseCount: computed.basis.reverse_count,
      referenceEventIds: JSON.stringify(computed.referenceEventIds),
      premiseQueue: fingerprint,
    });
    created++;
  }
  const pendingCount = (
    await db
      .select({ id: schema.queueReorderProposals.id })
      .from(schema.queueReorderProposals)
      .where(eq(schema.queueReorderProposals.status, "pending"))
  ).length;
  return { created, expired, pending: pendingCount };
}

async function findPendingReorderProposal(ctx: Ctx, itemId: number) {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.queueReorderProposals)
    .where(
      and(
        eq(schema.queueReorderProposals.itemId, itemId),
        eq(schema.queueReorderProposals.status, "pending"),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

// 承認時点の根拠の再照合（レビュー中1、subtask 1130）：提案の
// 生成条件が今も満たされているかを、現在の集計（訂正込み）
// で確認する。段階が提案可能のままで、根拠カテゴリの傾向が
// 今も使える状態（「提案に使わない」でない・厚みの条件を満
// たす・主方向が提案に記録された方向と一致）であること。根
// 拠の操作が除外されて有効操作数が50回を割ったり傾向が薄
// くなったり、傾向が「提案に使わない」に変わったりした提案
// は、生成条件を満たさなくなったものとして承認時に失効さ
// せる（開いていた画面からの承認で素通りさせない）。
async function reorderProposalBasisStillValid(
  ctx: Ctx,
  proposal: { basisCategory: string; basisDirection: "up" | "down" },
  dbOverride?: SpaceDb<typeof schema>,
): Promise<boolean> {
  const summary = summarizeReorderLearning(
    await loadReorderLearningData(ctx, dbOverride),
  );
  if (!summary.proposal_enabled) return false;
  const tendency = summary.tendencies.find(
    (t) => t.category === proposal.basisCategory,
  );
  if (!tendency) return false;
  if (tendency.direction !== proposal.basisDirection) return false;
  return isReorderTendencyUsable(tendency);
}

// 承認時点の提案位置の再評価（再レビュー中1、subtask 1138）：
// 生成と同じ計算（computeReorderProposal）を、現在の集計（訂
// 正込み）と現在のキューでもう一度回し、提案が今も生成される
// ことと、推奨位置が提案に記録された位置のままであることを確
// 認する。1130 の根拠再照合は有効操作数とカテゴリ全体の傾向
// しか見ておらず、位置を決めた相手比較のエビデンスが（有効操
// 作数50回以上と傾向を保ったまま）除外で薄くなったり、推奨位
// 置が別の場所へ移ったりしても、発行済みの提案を承認できてし
// まっていた。相手比較が根拠不足になった場合と推奨位置が変
// わった場合は、どちらも生成条件を満たさなくなったものとし
// て承認時に失効させる。
//
// カテゴリも現在の値で照合する（再々レビュー中、subtask
// 1141）：キューと対象案件のカテゴリは、この関数が渡された
// ハンドル（承認の書き込みトランザクション内ではそのトラン
// ザクション）で読み直す。対象案件の現在のカテゴリが提案に
// 記録されたカテゴリと異なれば、旧カテゴリの根拠で承認させ
// ず失効させる。比較相手についても現在のカテゴリで推奨位置
// を再計算する（事前照合の後に相手のカテゴリが変わって推奨
// 位置がずれていれば失効させる）。以前は提案に保存した
// itemCategory と事前に読み取ったキューのスナップショットで
// 再計算していたため、カテゴリ変更を取りこぼしていた。指紋
// にはカテゴリが含まれていない点も同じで、順位の照合では検
// 知できない。
async function reorderProposalPositionStillValid(
  ctx: Ctx,
  proposal: {
    itemId: number;
    itemCategory: string;
    proposedIndex: number;
  },
  dbOverride?: SpaceDb<typeof schema>,
): Promise<boolean> {
  const { queue, categoryById } = await loadReorderProposalQueue(
    ctx,
    dbOverride,
  );
  const currentCategory = categoryById.get(proposal.itemId);
  if (currentCategory == null || currentCategory !== proposal.itemCategory) {
    return false;
  }
  const data = await loadReorderLearningData(ctx, dbOverride);
  const summary = summarizeReorderLearning(data);
  const computed = computeReorderProposal({
    summary,
    events: reorderLearningValidEvents(data),
    queue,
    candidate: { id: proposal.itemId, category: currentCategory },
  });
  return computed.ok && computed.index === proposal.proposedIndex;
}

// 提案1件分の表示形（getReorderProposals の pending）。
const reorderProposalShape = z.object({
  id: z.number(),
  item_id: z.number(),
  item_title: z.string().nullable(),
  item_category: z.string(),
  proposed_index: z.number(),
  proposed_rank: z.number(),
  before_item_id: z.number().nullable(),
  before_item_title: z.string().nullable(),
  after_item_id: z.number().nullable(),
  after_item_title: z.string().nullable(),
  basis_category: z.string(),
  basis_direction: z.enum(["up", "down"]),
  basis_total_count: z.number(),
  basis_reverse_count: z.number(),
  reference_event_count: z.number(),
  premise_matches: z.boolean(),
  created_at: z.string(),
});

// 回答済みの提案1件分の表示形（getReorderProposals の recent）。
const reorderProposalRecentShape = z.object({
  id: z.number(),
  item_id: z.number(),
  item_title: z.string().nullable(),
  status: z.enum([
    "approved",
    "approved_elsewhere",
    "rejected",
    "expired",
  ]),
  applied_index: z.number().nullable(),
  applied_rank: z.number().nullable(),
  save_result: z.enum(["saved", "conflict"]).nullable(),
  responded_at: z.string().nullable(),
});

// 宿題プール行の共通組み立て（item 139 subtask 1851、2026-11-29、
// 控えプール統一取得 listReservePool の新設に伴う切り出し）。
// listHomework と listReservePool が同じ行・同じ候補判定を返すた
// めの単一の組み立て場所：未完了の宿題サブタスクを全件読み、分類
// （classifySubtaskAvailability）・着手可能時刻
// （homeworkEffectiveReadyAt）・候補判定（is_candidate：未開始で
// 着手可能・親案件がキュー外・手動待避でない）を付ける。並び替え
// や件数の数え方は呼び出し側（各アクションの handler）が決める。
// createdMs は並び替え用の内部値で、応答には含めないこと。
type HomeworkPoolEntry = {
  item_id: number;
  item_title: string;
  category: string;
  item_status: ItemRow["status"];
  item_rank: number | null;
  item_queue_excluded: boolean;
  subtask: z.infer<typeof subtaskShape>;
  availability: SubtaskAvailability;
  ready_at: string | null;
  paused: boolean;
  is_candidate: boolean;
  createdMs: number;
};

async function loadHomeworkPoolEntries(
  ctx: Ctx,
  nowMs: number,
): Promise<HomeworkPoolEntry[]> {
  const db = ctx.db<typeof schema>();
  // 案件の手動待避（queue_exclusions。再々レビュー 中1、
  // subtask 1119）：サブタスクの paused_at（作業の中断）と
  // は別の状態なので、候補判定にはこちらも要る。
  const excludedIds = await loadQueueExcludedIds(ctx);
  const rows = await db
    .select({ item: schema.items, sub: schema.subtasks })
    .from(schema.subtasks)
    .innerJoin(schema.items, eq(schema.subtasks.itemId, schema.items.id))
    .where(
      and(
        eq(schema.subtasks.isHomework, 1),
        eq(schema.subtasks.done, 0),
      ),
    );
  return rows.map((r) => {
    const availability = classifySubtaskAvailability({
      itemStatus: r.item.status,
      itemEstStartAt: r.item.estStartAt,
      sub: r.sub,
      nowMs,
    });
    const paused = r.sub.pausedAt != null;
    const itemQueueExcluded = excludedIds.has(r.item.id);
    // 新規着手候補の厳密な定義（再レビュー指摘 中1、subtask
    // 1112＋再々レビュー 中1、subtask 1119）：未開始で着手
    // 可能（reason === "ready"）・親案件がキュー外（rank
    // なし）・手動待避でない、の条件をすべて満たす行だけ。
    // 手動待避は2種類ある：サブタスクの paused（作業の中
    // 断）と、案件の手動キュー除外（queue_exclusions）。
    // 後者は分類には出てこないため、ここで明示的に外す。
    // 順位のある案件の ready な宿題は通常のキュー作業であ
    // り、空き時間の候補には数えない（queued として別に
    // 数える）。paused は分類上 ready にならないが、見張り
    // が応答だけで区別できるよう明示フラグとしても返す。
    const isCandidate =
      availability.reason === "ready" &&
      (r.item.rank ?? null) == null &&
      !paused &&
      !itemQueueExcluded;
    return {
      item_id: r.item.id,
      item_title: r.item.title,
      category: r.item.category,
      item_status: r.item.status,
      item_rank: r.item.rank ?? null,
      item_queue_excluded: itemQueueExcluded,
      subtask: toSubtask(r.sub),
      availability,
      ready_at: homeworkEffectiveReadyAt({
        sub: r.sub,
        itemEstStartAt: r.item.estStartAt,
        availability,
      }),
      paused,
      is_candidate: isCandidate,
      createdMs: r.sub.createdAt.getTime(),
    };
  });
}

// 控えプール行の表示形（listReservePool の1行分）。宿題はサブタ
// スク単位、その他は案件単位で、行の単位は「着手できる最小単位」
// （サブタスク、または未完了サブタスク0件の案件は案件そのもの）。
// createdMs / createdId は並び替え用の内部値で、応答には含めな
// いこと。
type ReservePoolEntry = {
  origin: "homework" | "other" | "both";
  item_id: number;
  item_title: string;
  category: string;
  item_status: ItemRow["status"];
  item_rank: number | null;
  item_queue_excluded: boolean;
  item_deadline: string | null;
  item_est_start_at: string | null;
  item_status_note: string | null;
  item_next_step: string | null;
  item_report: string | null;
  open_subtask_count: number;
  subtask: z.infer<typeof subtaskShape> | null;
  availability: SubtaskAvailability | null;
  ready_at: string | null;
  paused: boolean;
  is_candidate: boolean;
  needs_decomposition: boolean;
  createdMs: number;
  createdId: number;
};

export const Actions = {
  listItems: defineAction({
    description:
      "Lists every progress-board item (category, title, status, note, deliverable, next step, involved people, deadline), grouped ordering preserved.",
    request: z.object({}),
    response: z.object({
      items: z.array(itemShape),
      activities: z.array(activityShape),
      action_groups: z.array(actionGroupShape),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.items)
        .orderBy(asc(schema.items.sortOrder), asc(schema.items.id));
      const subRows = await db
        .select()
        .from(schema.subtasks)
        .orderBy(asc(schema.subtasks.sortOrder), asc(schema.subtasks.id));
      const byItem = new Map<number, SubtaskRow[]>();
      for (const s of subRows) {
        const list = byItem.get(s.itemId) ?? [];
        list.push(s);
        byItem.set(s.itemId, list);
      }
      const fileRows = await db
        .select()
        .from(schema.itemFiles)
        .orderBy(desc(schema.itemFiles.createdAt), desc(schema.itemFiles.id));
      const filesByItem = new Map<number, FileRow[]>();
      for (const f of fileRows) {
        const list = filesByItem.get(f.itemId) ?? [];
        list.push(f);
        filesByItem.set(f.itemId, list);
      }
      const actRows = await db
        .select()
        .from(schema.peopleActivities)
        .orderBy(asc(schema.peopleActivities.id));
      const groupRows = await db
        .select()
        .from(schema.actionGroups)
        .orderBy(asc(schema.actionGroups.sortOrder), asc(schema.actionGroups.id));
      const groupSubs = new Map<number, number[]>();
      for (const s of subRows) {
        if (s.actionId == null) continue;
        const list = groupSubs.get(s.actionId) ?? [];
        list.push(s.id);
        groupSubs.set(s.actionId, list);
      }
      // 順位の復帰待ちは対応待ち側・自動掃除側の両方を統合して
      // 判定する（第6回再審査 中1、loadRestorePendingIds）。
      const restorePendingIds = await loadRestorePendingIds(ctx);
      // 未解決の確認依頼（構造化レコード）。確認カードの表示対象は
      // この open レコードで決める（item 178 ステップ1）。
      const openRequests = await loadOpenWaitingRequests(ctx);
      // ライフサイクル表示（item 178 ステップ2）：
      // 最新の依頼レコードと、未処理の引き継ぎ操作を読む。
      const latestRequests = await loadLatestWaitingRequests(ctx);
      const unprocessedOps = await loadUnprocessedWaitingOperationIds(ctx);
      // 最新の解決済み応答（item 69 subtask 1905、D1）：詳細の
      // 確認結果ブロックで使うコメントを一括で読む。
      const latestWaitingResponses = await loadLatestWaitingResponses(ctx);
      // 手動のキュー除外（item 178 ステップ4）。
      const excludedIds = await loadQueueExcludedIds(ctx);
      // 自動掃除の待避（item 178 ステップ5）。
      const cleanupHolds = await loadQueueCleanupHolds(ctx);
      return {
        items: rows.map((r) => {
          const openRequest = openRequests.get(r.id) ?? null;
          const latestRequest = latestRequests.get(r.id) ?? null;
          return toItem(
            r,
            byItem.get(r.id) ?? [],
            filesByItem.get(r.id) ?? [],
            r.rank == null && restorePendingIds.has(r.id),
            openRequest,
            {
              lifecycle: latestRequest
                ? toWaitingLifecycle(latestRequest, unprocessedOps)
                : null,
            },
            null,
            excludedIds.has(r.id),
            cleanupHolds.get(r.id) ?? null,
            latestWaitingResponses.get(r.id) ?? null,
          );
        }),
        activities: actRows.map((a) => ({
          name: a.name,
          activity: a.activity,
          item_id: a.itemId ?? null,
          updated_at: a.updatedAt.toISOString(),
        })),
        action_groups: groupRows.map((g) => ({
          id: g.id,
          name: g.name,
          priority: g.priority ?? null,
          subtask_ids: groupSubs.get(g.id) ?? [],
          updated_at: g.updatedAt.toISOString(),
        })),
      };
    },
  }),

  listSummary: defineAction({
    description:
      "Summary for the board's initial display (いま/一覧 tabs) and its 5-second polling: every item's own fields plus files, subtask counts, open subtask titles, next_title (the first not-yet-started open subtask's title for the queue row's 「次」 line, null when every open subtask has already started — open_titles follows the manual order, so its head may be a working subtask and must not be presented as 'next'), next_startable_title (the first ready-classified (reason 'ready') open subtask's title, shown on the 「次に着手」-badged row so the badge and the 「次」 line name the same subtask; null when no open subtask is ready — started-but-unfinished (already_started, e.g. paused) subtasks do not count), the minimal subtask data the working-now judgment needs (live_subtasks; the judgment is only \"has a started, unfinished subtask\" — stored activity lines and their item links are display-only and never light an item, since 2026-11-18; since 2026-11-19 a planned-paused subtask (paused_at set) is also excluded from live_subtasks, so pausing never lights an item, while the full subtasks list still carries paused_at / active_since / worked_seconds for the detail display and the worked-time overrun judgment; since 2026-11-19 both live_subtasks and the full subtasks list also carry progress_anchor_at, the server-managed anchor from which the client grows the progress bar's pale time-guide segment — see updateSubtask for its update rules), plus last_touched_at = the newest content_updated_at across the item and its subtasks (content-change time only, never advanced by reordering or other organizing operations, null when no content change is recorded; informational only since the 5-minute freshness condition was abolished), today's open subtasks, aggregated subtask range, server-computed has_work_today / has_nonpast_subtask flags, AND each item's full subtask list (subtasks) so expanding an item renders instantly with no extra request — the handler already reads every subtask row for its aggregates, so this costs payload size only, not queries (the per-item lazy fetch via listItemDetail was retired from the client on 2026-11-17 because the tap-to-display wait felt slow). One exception: each subtask's recovery_detail (the free-text 詳しい中身 of a recovery) is nulled out here — long detail bodies stay out of the poll payload and the 検証 tab fetches them lazily via getFailureRecords. Also returns ready-made recent_entries (最近の動き, last 24h, max 8). The 今日の予定 list is served separately by listTodayEntries. `now_local` / `today_start_local` / `today_end_local` are naive local datetime strings in the viewer's timezone; `now_ms` is the viewer's current epoch milliseconds (for updated_at comparisons). `report_seen_ms` is the viewer's report last-seen epoch milliseconds: a result report's body is included only when it is unread for that viewer (report_updated_at after report_seen_ms); already-read bodies are omitted (report=null, has_report=true) and fetched lazily via getItemReports when the user expands them, so the 5-second poll payload does not grow with the ever-accumulating read reports. Also returns client_build_id (the server's CLIENT_BUILD_ID constant), which the client compares against its own build id to detect that it is running a stale build and prompt a reload. Each item also carries waiting_lifecycle (item 178 step 2: the latest confirmation request's stage — awaiting_response while its waiting_requests record is open, processing while the resolving response's hand-off delivery is not yet delivered, completed afterwards — derived only from the structured records, never from free text). Each item also carries work_availability (item 178 step 3: a server-side classification of every subtask as startable / future / blocked / done, judged ONLY from structured fields — done, waiting_role, people (an assignee list containing ひろむ means blocked), the parent item's status (結果待ち blocks non-parallel subtasks) and est_start_at / start_at against `now_local` — never from free text; plus per-item aggregates has_startable and only_future, the latter marking items whose only remaining work is future-scheduled and which are therefore not immediate queue targets. Classification only: it never changes ranks or statuses). Each item also carries queue_excluded (item 178 step 4: the manual queue-exclusion flag, held in the queue_exclusions table as an explicit state independent of the item's rank — setting or clearing it never rewrites rank, and no automatic path, including the waiting hold/auto-restore triggers, ever touches that table, so an exclusion is only ever lifted by an explicit setQueueExcluded call) and queue_cleanup_candidate (item 178 step 4: a display-only cleanup candidate with its reason — no_open_subtasks when a queued item has no unfinished subtask left, only_future when only future-scheduled work remains; computed only for items currently in the queue (rank set, status null) and suppressed for manually excluded items; showing it changes nothing — automatic removal is step 5's scope) and queue_cleanup_hold (item 178 step 5: the auto-cleanup hold — when an item met a cleanup condition, DB triggers in migration 0048 removed it from the queue inside the same transaction as the write that established the condition, saving its decided rank as held_rank together with its neighbours; the item's rank itself is never rewritten by the cleanup, only parked. When the condition clears, the restore is attempted against the saved neighbours and locked-rank segments; if the original segment has no room, restore_pending=true marks the item as 順位の復帰待ち instead of placing it somewhere arbitrary. Manually excluded items, 対応待ち/結果待ち items, rank-locked items and items with a started subtask are never auto-removed and never auto-restored; a manual rank placement consumes the hold). Each item also carries permanent_mission (item 139 subtask 966: null unless the item is a permanent mission — a standing item such as the invite-code distribution that stays in the queue with no unfinished subtask and becomes review-waiting (\"次の手を決める\") instead of a cleanup candidate; review_due is true when its next review time has arrived, and its remaining count reaching 0 auto-completes it via a DB trigger).",
    request: z.object({
      now_local: z.string(),
      now_ms: z.number(),
      today_start_local: z.string(),
      today_end_local: z.string(),
      report_seen_ms: z.number(),
    }),
    response: z.object({
      items: z.array(summaryItemShape),
      active_delegations: z.array(z.object({
        id: z.number(),
        itemId: z.number(),
        subtaskId: z.number(),
      })).optional(),
      today_progress: z.object({ hands: z.array(z.number()), done: z.number(), start_at: z.number() }).optional(),
      activities: z.array(activityShape),
      action_groups: z.array(actionGroupShape),
      recent_entries: z.array(recentEntryShape),
      auto_working: z.array(autoWorkingShape),
      client_build_id: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const nowMs = parseNaiveMs(args.now_local) ?? args.now_ms;
      const todayStartMs =
        parseNaiveMs(args.today_start_local) ?? nowMs;
      const todayEndMs = parseNaiveMs(args.today_end_local) ?? todayStartMs + DAY_MS_S;
      const rows = await db
        .select()
        .from(schema.items)
        .orderBy(asc(schema.items.sortOrder), asc(schema.items.id));
      const subRows = await db
        .select({
          ...getTableColumns(schema.subtasks),
          live: sql<number>`CASE WHEN ${liveSubtaskSql} THEN 1 ELSE 0 END`,
        })
        .from(schema.subtasks)
        .orderBy(asc(schema.subtasks.sortOrder), asc(schema.subtasks.id));
      const byItem = new Map<number, typeof subRows>();
      for (const s of subRows) {
        const list = byItem.get(s.itemId) ?? [];
        list.push(s);
        byItem.set(s.itemId, list);
      }
      const fileRows = await db
        .select()
        .from(schema.itemFiles)
        .orderBy(desc(schema.itemFiles.createdAt), desc(schema.itemFiles.id));
      const filesByItem = new Map<number, FileRow[]>();
      for (const f of fileRows) {
        const list = filesByItem.get(f.itemId) ?? [];
        list.push(f);
        filesByItem.set(f.itemId, list);
      }
      const actRows = await db
        .select()
        .from(schema.peopleActivities)
        .orderBy(asc(schema.peopleActivities.id));
      const groupRows = await db
        .select()
        .from(schema.actionGroups)
        .orderBy(asc(schema.actionGroups.sortOrder), asc(schema.actionGroups.id));
      const groupSubs = new Map<number, number[]>();
      for (const s of subRows) {
        if (s.actionId == null) continue;
        const list = groupSubs.get(s.actionId) ?? [];
        list.push(s.id);
        groupSubs.set(s.actionId, list);
      }
      // 順位の復帰待ち（item 128）：restore_pending が立った待避が
      // 残っている案件の集合。表示側はこの印で「順位の復帰待ち」を
      // 出す（順位は持っていない）。復帰待ちは対応待ち側だけで
      // なく自動掃除側にも立つため、着手計画と同じ統合判定を使う
      // （第6回再審査 中1、loadRestorePendingIds）。
      const restorePendingIds = await loadRestorePendingIds(ctx);
      // 未解決の確認依頼（構造化レコード）。確認カードの表示対象は
      // この open レコードで決める（item 178 ステップ1）。
      const openRequests = await loadOpenWaitingRequests(ctx);
      // ライフサイクル表示（item 178 ステップ2）。
      const latestRequests = await loadLatestWaitingRequests(ctx);
      const unprocessedOps = await loadUnprocessedWaitingOperationIds(ctx);
      // 最新の解決済み応答（item 69 subtask 1905、D1）：詳細の
      // 確認結果ブロックで使うコメントを一括で読む。
      const latestWaitingResponses = await loadLatestWaitingResponses(ctx);
      // 手動のキュー除外（item 178 ステップ4）。
      const excludedIds = await loadQueueExcludedIds(ctx);
      // 自動掃除の待避（item 178 ステップ5）。
      const cleanupHolds = await loadQueueCleanupHolds(ctx);

      const progress = await readBoardProgress(db, undefined, todayStartMs);
      const summarizeSubtask = (row: SubtaskRow) => ({ ...toSummarySubtask(row), board_progress: progress.forSubtask(row) });
      const items = rows.map((r) => {
        const subs = byItem.get(r.id) ?? [];
        // 未完了サブタスクは表示順（手動順）に並べる。
        // open_titles（コピー文面）・next_title（「次」）・
        // live_subtasks・today_open_subtasks はすべてこの並びから作る。
        const openSubs = subs
          .filter((s) => s.done === 0)
          .sort(compareSubtaskOrderMs());
        // サブタスク全体の実効期間の集約（最も早い開始／最も遅い終了）。
        let subRangeStart: number | null = null;
        let subRangeEnd: number | null = null;
        for (const s of subs) {
          const own = subtaskOwnRangeMs(s);
          if (!own) continue;
          if (subRangeStart == null || own.start < subRangeStart)
            subRangeStart = own.start;
          if (subRangeEnd == null || own.end > subRangeEnd)
            subRangeEnd = own.end;
        }
        const range = itemRangeMs(r, subs, todayStartMs);
        const hasNonpast = subs.some((s) => {
          const own = subtaskOwnRangeMs(s);
          const end = own ? own.end : range.end;
          return end >= todayStartMs;
        });
        const people: string[] = [];
        for (const s of subs) {
          if (s.people && !people.includes(s.people)) people.push(s.people);
        }
        // 作業可能性判定（item 178 ステップ3）：閲覧者の現在
        // 時刻（now_local）基準で分類する。順位は変えない。
        // ステップ4の掃除候補もこの分類から決める。
        const workAvailability = computeWorkAvailability({
          itemStatus: r.status,
          itemEstStartAt: r.estStartAt,
          subs,
          nowMs,
        });
        return {
          id: r.id,
          category: r.category,
          title: r.title,
          status: r.status,
          waiting_request_id: r.waitingRequestId ?? null,
          waiting_request: (() => {
            const open = openRequests.get(r.id);
            return open ? toWaitingRequest(open) : null;
          })(),
          waiting_listed: (() => {
            const open = openRequests.get(r.id);
            return open ? isWaitingRequestListed(open) : false;
          })(),
          waiting_lifecycle: (() => {
            const latest = latestRequests.get(r.id);
            return latest
              ? toWaitingLifecycle(latest, unprocessedOps)
              : null;
          })(),
          // 最新の解決済み応答（item 69 subtask 1905、D1）。
          latest_waiting_response:
            latestWaitingResponses.get(r.id) ?? null,
          work_availability: workAvailability,
          // 手動のキュー除外と掃除候補（item 178 ステップ4）。
          // 候補は表示専用で、順位・ステータスは変えない。
          queue_excluded: excludedIds.has(r.id),
          queue_cleanup_candidate: computeQueueCleanupCandidate({
            rank: r.rank ?? null,
            status: r.status,
            queueExcluded: excludedIds.has(r.id),
            isPermanentMission: r.isPermanentMission !== 0,
            workAvailability,
          }),
          // 自動掃除の待避（item 178 ステップ5）：待避中は元の
          // 順位が held_rank に残り、rank は null。
          queue_cleanup_hold: cleanupHolds.get(r.id) ?? null,
          // 常設ミッション（item 139 subtask 966）。
          permanent_mission: toPermanentMission({
            row: r,
            workAvailability,
            nowMs,
          }),
          // 宿題の初期値（item 139 subtask 1019）。
          homework_default: r.homeworkDefault !== 0,
          priority: r.priority ?? null,
          rank: r.rank ?? null,
          rank_locked: r.rankLocked !== 0,
          rank_restore_pending: r.rank == null && restorePendingIds.has(r.id),
          status_note: r.statusNote,
          deliverable_label: r.deliverableLabel,
          deliverable_url: r.deliverableUrl,
          next_step: r.nextStep,
          // 結果報告の本文は未読分だけ同梱する。既読分は本文を落とし
          // （has_report=true のまま）、開いたときに遅延取得させる。
          // report_updated_at が無い報告はクライアント側でも未読に
          // ならないため、同じく本文を落とす。
          report:
            r.report != null &&
            r.reportUpdatedAt != null &&
            r.reportUpdatedAt.getTime() > args.report_seen_ms
              ? r.report
              : null,
          has_report: r.report != null && r.report.trim() !== "",
          report_updated_at: r.reportUpdatedAt
            ? r.reportUpdatedAt.toISOString()
            : null,
          people: r.people,
          deadline: r.deadline,
          start_at: r.startAt,
          end_at: r.endAt,
          est_start_at: r.estStartAt,
          est_end_at: r.estEndAt,
          updated_at: r.updatedAt.toISOString(),
          content_updated_at: r.contentUpdatedAt
            ? r.contentUpdatedAt.toISOString()
            : null,
          last_touched_at: (() => {
            const times = [
              r.contentUpdatedAt?.getTime(),
              ...subs.map((s) => s.contentUpdatedAt?.getTime()),
            ].filter((t): t is number => t != null);
            return times.length > 0
              ? new Date(Math.max(...times)).toISOString()
              : null;
          })(),
          files: (filesByItem.get(r.id) ?? []).map(toFile),
          subtask_count: subs.length,
          subtask_done_count: subs.length - openSubs.length,
          open_titles: openSubs.map((s) => s.title),
          // 「次」用：openSubs は手動順の並びなので、未開始の
          // ものだけを同じ順序で走査すれば、未開始同士の手動順のまま
          // 先頭が取れる。開始済み（作業中）は「次」には入れない。
          next_title:
            openSubs.find((s) => {
              const st = parseNaiveMs(s.startAt);
              return st == null || st > nowMs;
            })?.title ?? null,
          // 「次に着手」の印と整合する「次」用：openSubs を手動順のまま
          // 走査し、work_availability で reason === "ready" の先頭タイ
          // トルを取る。next_title と違い、blocked／future の先頭は飛
          // ばす。第5回向け指摘4（2026-11-21）：startable には開始済み
          // ・未完了（already_started、中断中）も含まれるため、カテゴ
          // リではなく reason で絞る（候補選びと根拠を一致させる）。
          next_startable_title: (() => {
            const startableIds = new Set(
              workAvailability.subtasks
                .filter((s) => s.reason === "ready")
                .map((s) => s.id),
            );
            return (
              openSubs.find((s) => startableIds.has(s.id))?.title ?? null
            );
          })(),
          // 作業中の実績のみ。終了日時や推定日時は判定に使わない。
          live_subtasks: openSubs
            .filter((s) => s.live === 1)
            .map((s) => ({
              board_progress: progress.forSubtask(s),
              id: s.id,
              title: s.title,
              people: s.people ?? null,
              start_at: s.startAt,
              end_at: s.endAt,
              progress_pct: s.progressPct ?? null,
              est_minutes: s.estMinutes ?? null,
              progress_done_count: s.progressDoneCount ?? null,
              progress_total_count: s.progressTotalCount ?? null,
              progress_anchor_at: s.progressAnchorAt ?? null,
              route: s.route ?? null,
              first_pass: s.firstPass == null ? null : s.firstPass !== 0,
              is_returned: s.isReturned != null ? s.isReturned !== 0 : false,
              paused_at: s.pausedAt ?? null,
              active_since: s.activeSince ?? null,
              worked_seconds: s.workedSeconds ?? 0,
              updated_at: s.updatedAt.toISOString(),
              content_updated_at: s.contentUpdatedAt
                ? s.contentUpdatedAt.toISOString()
                : null,
            })),
          today_open_subtasks: openSubs
            .filter((s) => {
              const own = subtaskOwnRangeMs(s);
              return (
                own != null &&
                own.start < todayEndMs &&
                own.end >= todayStartMs
              );
            })
            .map((s) => ({ title: s.title, people: s.people })),
          subtask_people: people,
          sub_range_start:
            subRangeStart == null ? null : fmtNaive(subRangeStart),
          sub_range_end: subRangeEnd == null ? null : fmtNaive(subRangeEnd),
          has_work_today: hasWorkTodayMs(r, subs, todayStartMs, todayEndMs),
          has_nonpast_subtask: hasNonpast,
          action_subtasks: subs
            .filter((s) => s.actionId != null)
            .map(summarizeSubtask),
          subtasks: subs.map(summarizeSubtask),
        };
      });

      // 最近の動き（クライアントの RecentActivity と同じ組み立て）。
      const recentAll: z.infer<typeof recentEntryShape>[] = [];
      const itemTitleById = new Map(rows.map((r) => [r.id, r.title]));
      for (const s of subRows) {
        const at = s.updatedAt.getTime();
        recentAll.push({
          key: `sub-${s.id}`,
          item_id: s.itemId,
          at,
          title: s.title,
          context: `「${itemTitleById.get(s.itemId) ?? ""}」のサブタスクを${s.done !== 0 ? "完了" : "更新"}`,
          item_title: itemTitleById.get(s.itemId) ?? "",
          action: s.done !== 0 ? "subtask-done" : "subtask-update",
        });
      }
      for (const r of rows) {
        const itemAt = r.updatedAt.getTime();
        const dup = recentAll.some(
          (e) =>
            e.key.startsWith("sub-") &&
            byItem.get(r.id)?.some((s) => `sub-${s.id}` === e.key) &&
            Math.abs(e.at - itemAt) <= 10_000,
        );
        if (!dup) {
          recentAll.push({
            key: `item-${r.id}`,
            item_id: r.id,
            at: itemAt,
            title: r.title,
            context: `${r.category}の案件を更新`,
            item_title: r.title,
            action: "item-update",
          });
        }
      }
      const recentEntries = recentAll
        .filter((e) => e.at >= args.now_ms - 24 * 3_600_000)
        .sort((a, b) => b.at - a.at)
        .slice(0, 8);

      // 自動作業中プレゼンス（subtask 2056）：終了しておらず、
      // ハートビートが保持上限（30分）以内で、案件に紐づく行を
      // 返す。鮮度の基準はサーバー時刻（書き手もサーバー時刻で
      // 打つ）。案件が実在しない行は、タイルの出し先が無いため
      // 落とす。TTL（15分）を超えた行は消さず stale=true（稼働
      // 未確認）で返す（item 291、第2ゲーム最終仕様の項目4）。
      const presenceNowMs = Date.now();
      const presenceRows = await db
        .select()
        .from(schema.workPresence)
        .where(isNull(schema.workPresence.endedAtMs));
      // 開始記録への参加の実在確認（subtask 2107、項目1・9）：
      // プレゼンスの subtask_id は、上の items 組み立てで確定した
      // live_subtasks（開始済み・未完了・中断中でない）に実在する
      // 場合だけ生かす。完了済み・中断中・他案件のサブタスクを
      // 指す行は、参加として扱わず未紐付け（null）に倒す。結合
      // 判定をサーバー側のこの1か所に閉じることで、タイルと
      // キュー行が同じスナップショットから同じ参加者集合を見る。
      const liveSubIdsByItem = new Map<number, Set<number>>();
      for (const it of items) {
        liveSubIdsByItem.set(
          it.id,
          new Set(it.live_subtasks.map((s) => s.id)),
        );
      }
      const autoWorking = presenceRows
        .filter(
          (p) =>
            p.itemId != null &&
            itemTitleById.has(p.itemId) &&
            presenceNowMs - p.heartbeatAtMs <= WORK_PRESENCE_STALE_WINDOW_MS,
        )
        .map((p) => ({
          name: p.personName,
          item_id: p.itemId as number,
          source: p.source,
          label: p.label ?? null,
          started_at: new Date(p.startedAtMs).toISOString(),
          channel: (p.source === "main"
            ? "direct"
            : p.source) as "browser" | "subagent" | "direct" | "external",
          subtask_id:
            p.subtaskId != null &&
            liveSubIdsByItem.get(p.itemId as number)?.has(p.subtaskId)
              ? p.subtaskId
              : null,
          heartbeat_at: new Date(p.heartbeatAtMs).toISOString(),
          stale: presenceNowMs - p.heartbeatAtMs > WORK_PRESENCE_TTL_MS,
        }));

      const activeDelegations = await db.select({
        id: schema.delegationRecords.id,
        itemId: schema.subtasks.itemId,
        subtaskId: schema.subtasks.id,
      })
        .from(schema.delegationRecords)
        .innerJoin(schema.subtasks, eq(schema.delegationRecords.subtaskId, schema.subtasks.id))
        .where(and(eq(schema.delegationRecords.state, "active"), eq(schema.subtasks.done, 0)))
        .orderBy(asc(schema.delegationRecords.registeredAtMs), asc(schema.delegationRecords.id));

      return {
        items,
        active_delegations: activeDelegations,
        today_progress: progress.today,
        activities: actRows.map((a) => ({
          name: a.name,
          activity: a.activity,
          item_id: a.itemId ?? null,
          updated_at: a.updatedAt.toISOString(),
        })),
        auto_working: autoWorking,
        action_groups: groupRows.map((g) => ({
          id: g.id,
          name: g.name,
          priority: g.priority ?? null,
          subtask_ids: groupSubs.get(g.id) ?? [],
          updated_at: g.updatedAt.toISOString(),
        })),
        recent_entries: recentEntries,
        client_build_id: CLIENT_BUILD_ID,
      };
    },
  }),


  getItemReports: defineAction({
    description:
      "Full result-report bodies for the given item ids, fetched lazily by the board client: listSummary ships report bodies only for unread reports, so already-read bodies are loaded on demand through this action when the user expands them (the 報告 tab's folded 既読 section, or an item detail expansion showing a read report). Returns one row per requested id that exists, with the report body (null when the item has no report) and its report_updated_at.",
    request: z.object({
      ids: z.array(z.number()).max(500),
    }),
    response: z.object({
      reports: z.array(
        z.object({
          id: z.number(),
          report: z.string().nullable(),
          report_updated_at: z.string().nullable(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (args.ids.length === 0) return { reports: [] };
      const rows = await db
        .select({
          id: schema.items.id,
          report: schema.items.report,
          reportUpdatedAt: schema.items.reportUpdatedAt,
        })
        .from(schema.items)
        .where(inArray(schema.items.id, args.ids));
      return {
        reports: rows.map((r) => ({
          id: r.id,
          report: r.report ?? null,
          report_updated_at: r.reportUpdatedAt
            ? r.reportUpdatedAt.toISOString()
            : null,
        })),
      };
    },
  }),

  getItemWaitingState: defineAction({
    description:
      "Lightweight real-state check for ONE item, used by the 対応待ち tab's 「済み」/「やり直し」 delivery sync (端末への預かり保存＋自動再送): the client fetches this to learn whether a response it parked on the device was actually recorded server-side before deciding whether to (re)send it. With `operation_id` (the client-issued id of the response attempt), the receipt record (waiting_operations) and the item state (items) are fetched together in ONE SQL statement (a UNION ALL over the two tables, distinguished by a src column), so the two reads can never straddle a commit of that same operation — the previous two-step read could see no record on the first read and an already-released 対応待ち on the second, making a recorded response look stale (未送信). If a record exists AND its item_id matches `item_id`, the action returns receipt-confirmed — operation_found=true, operation_kind / operation_request_id / operation_comment carry the recorded values, and status / status_note / waiting_request_id are null — regardless of whether the item row still exists: even when the item has been deleted, an existing receipt record still proves the response was recorded, so receipt is returned without requiring the item row. If there is no record, or the record belongs to a different item, the item row obtained from that same statement is returned as before with operation_found=false and the three operation_* fields null; if there is no item row either, the call fails as not found. Without `operation_id` the behavior is unchanged (only the item row is read; the three operation_* fields are null). Caveat: when no record is found, all that is known is that no receipt record was visible at that moment — a submission that never reached the server at all cannot be detected. Also returns the item's current waiting_request_id (the live 確認依頼ID, null when not 対応待ち), status and status_note (the legacy landed-heuristics inputs: status left 対応待ち; for a redo, the comment line was appended to status_note). SUBTASK 975 (2026-11-22): also returns open_request_id / open_request_target_version — the currently listed (open and published) request for the item, or null when there is none — so the delivery sync can verify a parked response against the request ID + target version without relying on the item's status. Never returns the report (the user's own responses are no longer written to the report). LATEST RESPONSE (item 139 subtask 1818, 2026-11-29): also returns latest_waiting_response — the most recently resolved request's response (kind done/redo, its comment from waiting_operations.comment, and the resolution time) — so an agent WITHOUT the device-issued operation_id can still read back a resolved 「済み」 comment after the fact (previously the comment was only reachable via operation_comment with the operation_id, or by the hand-off worker at claim time). Null when the item has no resolved response. NOTE for agents: whether a response arrived must be judged from waiting_lifecycle / latest_waiting_response, never from operation_found without an operation_id (that is false by design).",
    request: z.object({
      item_id: z.number().int().positive(),
      operation_id: z.string().min(1).optional(),
    }),
    response: z.object({
      status: statusEnum.nullable(),
      status_note: z.string().nullable(),
      waiting_request_id: z.string().nullable(),
      // 掲載中の open な依頼（対応待ち判定リファイン実装2、subtask 975）：
      // 応答できる依頼の依頼IDと対象版。open かつ掲載済み
      // （published_at 非 null）の依頼が無い場合は両方 null。受領済み
      // （operation_found）の場合も null（受領の有無だけが意味を持つ）。
      open_request_id: z.string().nullable(),
      open_request_target_version: z.string().nullable(),
      // 掲載中の open な依頼の現在の文面（item 139 subtask
      // 1324、高1）：預けた応答が見た文面と現在の文面が一致す
      // るかの照合に使う。依頼が無い・受領済みの場合は null。
      open_request_instruction: z.string().nullable(),
      // 掲載中の open な依頼の応答範囲（item 139 subtask
      // 1328）：記録された応答方式・単独依頼の対象・従来方式
      // の対象集合（この応答が完了させる未完了確認のID集合、
      // ID昇順）。預けた応答が見た範囲と現在の範囲が一致する
      // かの照合に使う。依頼が無い・受領済みの場合は null。
      open_request_answer_mode: z
        .enum(["legacy", "standalone"])
        .nullable(),
      open_request_target_subtask_id: z.number().nullable(),
      open_request_confirmation_ids: z.array(z.number()).nullable(),
      // 掲載中の open な依頼の応答範囲のタイトル（item 139
      // subtask 1332、高3）：従来方式の対象集合のタイトル列
      // （表示順）と、単独依頼の対象の表示タイトル（資格があ
      // る間だけ。対象なし・完了済み・役割喪失では null）。
      // 預けた応答が見たタイトルと現在のタイトルが一致するか
      // の照合に使う。依頼が無い・受領済みの場合は null。
      open_request_confirmation_titles: z.array(z.string()).nullable(),
      open_request_target_title: z.string().nullable(),
      operation_found: z.boolean(),
      operation_kind: z.enum(["done", "redo"]).nullable(),
      operation_request_id: z.string().nullable(),
      operation_comment: z.string().nullable(),
      // 構造化質問への最新の回答（2026-11-28）：answerWaitingRequest
      // で解決した直近の依頼の質問と回答。回答が無い案件は全て
      // null。open な依頼が消えた後も、エージェントはここから
      // 回答内容を読み取れる。
      answered_request_id: z.string().nullable(),
      answered_questions: z.array(waitingQuestionShape).nullable(),
      answered_answers: z.array(waitingAnswerEntryShape).nullable(),
      // 解決済みの最新応答（item 139 subtask 1818、2026-11-29）：
      // 直近に解決した依頼への応答の種別（done／redo）・コメン
      // ト・解決時刻。「済」コメントは waiting_operations.comment
      // にしか残らないため、operation_id を持たないエージェント
      // が解決後にコメントを読み返す経路はこれだけになる。解
      // 決済みの応答が無い案件では null。
      latest_waiting_response: latestWaitingResponseShape.nullable(),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{
      status: z.infer<typeof statusEnum> | null;
      status_note: string | null;
      waiting_request_id: string | null;
      open_request_id: string | null;
      open_request_target_version: string | null;
      open_request_instruction: string | null;
      open_request_answer_mode: "legacy" | "standalone" | null;
      open_request_target_subtask_id: number | null;
      open_request_confirmation_ids: number[] | null;
      open_request_confirmation_titles: string[] | null;
      open_request_target_title: string | null;
      operation_found: boolean;
      operation_kind: "done" | "redo" | null;
      operation_request_id: string | null;
      operation_comment: string | null;
      answered_request_id: string | null;
      answered_questions: WaitingQuestion[] | null;
      answered_answers: WaitingAnswerEntry[] | null;
      latest_waiting_response: LatestWaitingResponse | null;
    }> {
      const db = ctx.db<typeof schema>();
      // 解決済みの最新応答（subtask 1818）：表示・照合とは独
      // 立の読み取りで、全ての返却経路に同じ値を載せる。
      const latestResponseFields = {
        latest_waiting_response: await latestWaitingResponse(
          ctx,
          args.item_id,
        ),
      };
      // 構造化質問への最新の回答（表示・照合とは独立の読み取り）。
      const [answeredRow] = await db
        .select({
          requestId: schema.waitingRequests.requestId,
          questions: schema.waitingRequests.questions,
          answers: schema.waitingRequests.answers,
        })
        .from(schema.waitingRequests)
        .where(
          and(
            eq(schema.waitingRequests.itemId, args.item_id),
            eq(schema.waitingRequests.state, "resolved"),
            isNotNull(schema.waitingRequests.answers),
          ),
        )
        .orderBy(
          desc(schema.waitingRequests.resolvedAt),
          desc(schema.waitingRequests.id),
        )
        .limit(1);
      const answeredFields = {
        answered_request_id: answeredRow?.requestId ?? null,
        answered_questions: parseWaitingQuestions(answeredRow?.questions),
        answered_answers: parseWaitingAnswers(answeredRow?.answers),
      };
      // 原子化（2026-11-19、タイムアウト対策第2弾・Codex先生指摘1）：
      // operation_id がある場合は、操作記録（waiting_operations）と
      // 案件状態（items）を1本のSQL文（UNION ALL、src 列で枝を区別）
      // で取得する。別々に読むと「最初の読取で記録がなく、その直後に
      // 同じ操作が確定して対応待ちが解除される」という食い違いが起き、
      // 受領済みの応答を stale（未送信）と誤表示し得るため、2つの
      // 読取が同じ操作の確定をまたがないようにする。
      if (args.operation_id) {
        type WaitingStateUnionRow = {
          src: string;
          op_item_id: number | null;
          op_kind: string | null;
          op_request_id: string | null;
          op_comment: string | null;
          item_status: string | null;
          item_status_note: string | null;
          item_waiting_request_id: string | null;
          req_request_id: string | null;
          req_target_version: string | null;
          req_instruction: string | null;
          req_answer_mode: string | null;
          req_target_subtask_id: number | null;
          req_scope_ids: string | null;
          req_scope_titles: string | null;
          req_target_title: string | null;
        };
        const unionRows = (await db.all(sql`
          SELECT
            'op' AS src,
            item_id AS op_item_id,
            kind AS op_kind,
            request_id AS op_request_id,
            comment AS op_comment,
            NULL AS item_status,
            NULL AS item_status_note,
            NULL AS item_waiting_request_id,
            NULL AS req_request_id,
            NULL AS req_target_version,
            NULL AS req_instruction,
            NULL AS req_answer_mode,
            NULL AS req_target_subtask_id,
            NULL AS req_scope_ids,
            NULL AS req_scope_titles,
            NULL AS req_target_title
          FROM ${schema.waitingOperations}
          WHERE operation_id = ${args.operation_id}
          UNION ALL
          SELECT
            'item' AS src,
            NULL AS op_item_id,
            NULL AS op_kind,
            NULL AS op_request_id,
            NULL AS op_comment,
            status AS item_status,
            status_note AS item_status_note,
            waiting_request_id AS item_waiting_request_id,
            NULL AS req_request_id,
            NULL AS req_target_version,
            NULL AS req_instruction,
            NULL AS req_answer_mode,
            NULL AS req_target_subtask_id,
            NULL AS req_scope_ids,
            NULL AS req_scope_titles,
            NULL AS req_target_title
          FROM ${schema.items}
          WHERE id = ${args.item_id}
          UNION ALL
          SELECT
            'req' AS src,
            NULL AS op_item_id,
            NULL AS op_kind,
            NULL AS op_request_id,
            NULL AS op_comment,
            NULL AS item_status,
            NULL AS item_status_note,
            NULL AS item_waiting_request_id,
            request_id AS req_request_id,
            target_version AS req_target_version,
            instruction AS req_instruction,
            answer_mode AS req_answer_mode,
            target_subtask_id AS req_target_subtask_id,
            ${legacyAnswerScopeJsonSql(args.item_id)} AS req_scope_ids,
            ${legacyAnswerScopeTitlesJsonSql(args.item_id)} AS req_scope_titles,
            (SELECT s.title FROM subtasks s WHERE s.id = target_subtask_id AND s.done = 0 AND s.waiting_role = 'confirmation') AS req_target_title
          FROM ${schema.waitingRequests}
          WHERE item_id = ${args.item_id}
            AND state = 'open'
            AND published_at IS NOT NULL
        `)) as unknown as WaitingStateUnionRow[];
        const opRow = unionRows.find((r) => r.src === "op");
        const itemRow = unionRows.find((r) => r.src === "item");
        const reqRow = unionRows.find((r) => r.src === "req");
        // 操作記録があり、その item_id が引数の item_id と一致すれば、
        // 案件行の有無にかかわらず受領済みとして返す（案件が削除
        // 済みでも操作記録があれば受領済みを返す）。
        if (opRow != null && opRow.op_item_id === args.item_id) {
          return {
            status: null,
            status_note: null,
            waiting_request_id: null,
            open_request_id: null,
            open_request_target_version: null,
            open_request_instruction: null,
            open_request_answer_mode: null,
            open_request_target_subtask_id: null,
            open_request_confirmation_ids: null,
            open_request_confirmation_titles: null,
            open_request_target_title: null,
            operation_found: true,
            operation_kind:
              opRow.op_kind === "done" || opRow.op_kind === "redo"
                ? opRow.op_kind
                : null,
            operation_request_id: opRow.op_request_id ?? null,
            operation_comment: opRow.op_comment ?? null,
            ...answeredFields,
            ...latestResponseFields,
          };
        }
        // 操作記録が無い、または item_id が一致しない場合は、同じ
        // クエリで得た案件行から従来どおり返す。案件行も無い場合は
        // 従来どおり not found エラー。
        if (!itemRow)
          throw new Error(
            `getItemWaitingState: item ${args.item_id} not found`,
          );
        return {
          status:
            (itemRow.item_status as z.infer<typeof statusEnum> | null) ??
            null,
          status_note: itemRow.item_status_note ?? null,
          waiting_request_id: itemRow.item_waiting_request_id ?? null,
          open_request_id: reqRow?.req_request_id ?? null,
          open_request_target_version: reqRow?.req_target_version ?? null,
          open_request_instruction: reqRow?.req_instruction ?? null,
          open_request_answer_mode:
            reqRow?.req_answer_mode === "legacy" ||
            reqRow?.req_answer_mode === "standalone"
              ? reqRow.req_answer_mode
              : null,
          open_request_target_subtask_id:
            reqRow?.req_target_subtask_id ?? null,
          open_request_confirmation_ids: reqRow
            ? parseCompletedSubtaskIds(reqRow.req_scope_ids)
            : null,
          open_request_confirmation_titles: reqRow
            ? parseScopeTitles(reqRow.req_scope_titles)
            : null,
          open_request_target_title: reqRow?.req_target_title ?? null,
          operation_found: false,
          operation_kind: null,
          operation_request_id: null,
          operation_comment: null,
          ...answeredFields,
          ...latestResponseFields,
        };
      }
      const rows = await db
        .select({
          status: schema.items.status,
          statusNote: schema.items.statusNote,
          waitingRequestId: schema.items.waitingRequestId,
        })
        .from(schema.items)
        .where(eq(schema.items.id, args.item_id))
        .limit(1);
      const row = rows[0];
      if (!row)
        throw new Error(`getItemWaitingState: item ${args.item_id} not found`);
      const [openReq] = await db
        .select({
          requestId: schema.waitingRequests.requestId,
          targetVersion: schema.waitingRequests.targetVersion,
          instruction: schema.waitingRequests.instruction,
          answerMode: schema.waitingRequests.answerMode,
          targetSubtaskId: schema.waitingRequests.targetSubtaskId,
        })
        .from(schema.waitingRequests)
        .where(
          and(
            eq(schema.waitingRequests.itemId, args.item_id),
            eq(schema.waitingRequests.state, "open"),
            isNotNull(schema.waitingRequests.publishedAt),
          ),
        )
        .limit(1);
      return {
        status: row.status ?? null,
        status_note: row.statusNote ?? null,
        waiting_request_id: row.waitingRequestId ?? null,
        open_request_id: openReq?.requestId ?? null,
        open_request_target_version: openReq?.targetVersion ?? null,
        open_request_instruction: openReq?.instruction ?? null,
        open_request_answer_mode:
          openReq?.answerMode === "legacy" ||
          openReq?.answerMode === "standalone"
            ? openReq.answerMode
            : null,
        open_request_target_subtask_id: openReq?.targetSubtaskId ?? null,
        open_request_confirmation_ids: openReq
          ? await answerScopeConfirmationIds(ctx, args.item_id)
          : null,
        open_request_confirmation_titles: openReq
          ? await answerScopeConfirmationTitles(ctx, args.item_id)
          : null,
        open_request_target_title: openReq
          ? await displayedWaitingTargetTitle(
              ctx,
              args.item_id,
              openReq.targetSubtaskId ?? null,
            )
          : null,
        operation_found: false,
        operation_kind: null,
        operation_request_id: null,
        operation_comment: null,
        ...answeredFields,
        ...latestResponseFields,
      };
    },
  }),

  getBrowserWorkList: defineAction({
    description:
      "Detailed rows for the 検証 tab's ブラウザ作業の内訳 lists: every completed subtask whose execution route is ブラウザ (verification scope: the 転職活動 category is excluded, mirroring the client-side aggregates), each with its parent item's id/title/category and the full subtask record. The board client fetches this ONLY when the user expands the folded lists in the verification tab — those lists are deliberately not fed from the listSummary payload, so the ever-growing completed browser-work history costs no fetch and no rendering until it is actually opened (the same lazy pattern as getItemReports). The block's counts and genre bars are aggregates computed from the summary and do not use this action.",
    request: z.object({}),
    response: z.object({
      entries: z.array(
        z.object({
          item_id: z.number(),
          item_title: z.string(),
          category: z.string(),
          subtask: subtaskShape,
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({
          itemId: schema.items.id,
          itemTitle: schema.items.title,
          category: schema.items.category,
          sub: schema.subtasks,
        })
        .from(schema.subtasks)
        .innerJoin(schema.items, eq(schema.subtasks.itemId, schema.items.id))
        .where(
          and(
            eq(schema.subtasks.done, 1),
            eq(schema.subtasks.route, "ブラウザ"),
            ne(schema.items.category, "転職活動"),
          ),
        );
      return {
        entries: rows.map((r) => ({
          item_id: r.itemId,
          item_title: r.itemTitle,
          category: r.category,
          subtask: toSubtask(r.sub),
        })),
      };
    },
  }),

  listHomework: defineAction({
    description:
      "Homework list (item 139 subtask 1019, 2026-11-22, step 1 of the Codex-designed homework rollout): every unfinished subtask flagged is_homework, across all items, each with its parent item's id/title/category/status/rank, the full subtask record, its work-availability classification (the same 4-way classification as work_availability: startable / future / blocked with the reason), ready_at — the time it became actionable — and the watchdog-candidate material (paused flag and is_candidate verdict). ready_at is the stored homework_ready_at maintained on writes; when a subtask became startable purely by time passing (no write), it is derived from the creation time and the passed start gates (the same time conditions the classification inspects: the item's and the subtask's est_start_at and the subtask's start_at). NEW-START CANDIDATES (re-review fix, 2026-11-22, subtask 1112) are exactly the entries with is_candidate=true: unstarted and actionable (classification reason 'ready'), OUTSIDE the queue (parent item has no rank — a ranked parent's ready homework is ordinary queue work, counted separately as queued_count, not as spare-time candidates), and not manually shelved (paused — the classification already keeps paused rows out of 'ready', and the explicit paused flag is shipped so the watchdog never has to infer shelving from the record). RE-RE-REVIEW FIX (2026-11-23, subtask 1119, 中1): 'manually shelved' ALSO means the parent item's manual queue exclusion (queue_exclusions — a different state from a subtask's paused_at, which is a work interruption): an unranked, queue-excluded item's ready homework is NOT a candidate either, each entry ships item_queue_excluded so the watchdog and the screen can tell the two kinds of shelving apart, and queued_count counts exactly the ready rows whose parent HAS a rank, so an excluded unranked row can no longer leak into the queued group (it falls into waiting_count, and the four counts still add up to the entry count). The startable category also contains already-started subtasks (reason 'already_started'), which are in progress, not candidates. Entries are ordered candidates first by ready_at ascending (ties by creation order), then queued ready rows by ready_at ascending, then in-progress (already_started) by ready_at ascending, then waiting ones by creation order, so the head of the candidate block is the longest-waiting actionable homework. candidate_count / queued_count / in_progress_count / waiting_count summarize the four groups and add up to the entry count. This action only REPORTS: it never starts anything and never changes ranks or statuses (auto-starting homework is step 2, and the watchdog reads this list to judge 'no startable queue work, homework available' from candidate_count). Completed and unflagged subtasks are excluded.",
    request: z.object({}),
    response: z.object({
      entries: z.array(
        z.object({
          item_id: z.number(),
          item_title: z.string(),
          category: z.string(),
          item_status: statusEnum.nullable(),
          item_rank: z.number().nullable(),
          item_queue_excluded: z.boolean(),
          subtask: subtaskShape,
          availability: subtaskAvailabilityShape,
          ready_at: z.string().nullable(),
          paused: z.boolean(),
          is_candidate: z.boolean(),
        }),
      ),
      candidate_count: z.number(),
      queued_count: z.number(),
      in_progress_count: z.number(),
      waiting_count: z.number(),
    }),
    async handler(ctx) {
      const nowMs = parseNaiveMs(tokyoNowNaive(new Date())) ?? Date.now();
      // 行の組み立ては listReservePool と共通の
      // loadHomeworkPoolEntries に寄せ、並び順と件数の数え方
      // だけをここで決める（subtask 1851 の切り出し。応答の
      // 中身は切り出し前と同一）。
      const entries = await loadHomeworkPoolEntries(ctx, nowMs);
      // 並び順（Codex先生の設計＋レビュー指摘 中1 の修正＋再レ
      // ビュー 中1 の厳密化）：新規着手の候補（is_candidate）を
      // 先に、その中では着手可能になった時刻が古い順（同点は作
      // 成順）。続いてキュー内の ready（通常のキュー作業）を
      // ready_at の古い順、作業中（already_started）を同じく古
      // い順、最後に待機中を作成順。見張りは候補ブロックの先頭
      // から拾う。開始済み・キュー内は一覧には残るが候補には数
      // えない。
      // キュー内グループは「ready かつ順位あり」で明示的に数
      // える（再々レビュー 中1、subtask 1119）。候補から外し
      // た順位なし・手動待避中の ready は、キュー内には混ぜ
      // ず待機側（グループ3）へ落とす。件数はすべてグループ
      // から数え、4件数の合計が全件と一致するようにする。
      const groupOf = (e: (typeof entries)[number]) =>
        e.is_candidate
          ? 0
          : e.availability.reason === "ready" && e.item_rank != null
            ? 1
            : e.availability.reason === "already_started"
              ? 2
              : 3;
      entries.sort((a, b) => {
        const ga = groupOf(a);
        const gb = groupOf(b);
        if (ga !== gb) return ga - gb;
        if (ga !== 3) {
          const cmp = cmpNaive(a.ready_at ?? "", b.ready_at ?? "");
          if (cmp !== 0) return cmp;
        }
        if (a.createdMs !== b.createdMs) return a.createdMs - b.createdMs;
        return a.subtask.id - b.subtask.id;
      });
      return {
        entries: entries.map(({ createdMs: _createdMs, ...rest }) => rest),
        candidate_count: entries.filter((e) => groupOf(e) === 0).length,
        queued_count: entries.filter((e) => groupOf(e) === 1).length,
        in_progress_count: entries.filter((e) => groupOf(e) === 2).length,
        waiting_count: entries.filter((e) => groupOf(e) === 3).length,
      };
    },
  }),

  listReservePool: defineAction({
    description:
      "Reserve-pool unified read (item 139 subtask 1851, 2026-11-29, 控えプールの一本化・ドラフト sub1846_homework_sonoichi_draft_20261129.md の 2.1 / 2.3): the union of listHomework and the その他 column in ONE call, so the queue-idle-watchdog can replace its two reads — step 2.5 (listHomework) and step 3.7a (the その他 scan that finds items to decompose into subtasks) — with a single read. Each row is the smallest startable unit: a subtask (homework rows, and the unfinished subtasks of その他 items), or the item itself when an その他 item has ZERO unfinished subtasks (subtask null, needs_decomposition=true — the step-3.7a decomposition target, shipped with the decomposition material item_status_note / item_next_step / item_report / item_deadline / item_est_start_at so the watchdog can split it without a second read). Rows carry an origin tag (homework / other / both); a subtask that is BOTH homework and under an その他 item is merged into ONE row with origin 'both' instead of appearing twice (the same item appearing in both sides, e.g. item 233, is likewise one row). The その他 side uses the board's established その他 definition — the same condition as the client's noRankOther and the server's computeWaitingMismatch ('その他欄の定義'): rank null, status null, category other than 転職活動, and a deadline or an est_start_at. Items that reach the その他 display only through the item-138 display exceptions (no date, ordered / user-specified) have no structured field and are NOT included here; that display question belongs to subtask 1853. 対応待ち / 結果待ち items never enter the pool (same exclusion as the queue judgment). is_candidate keeps listHomework's exact meaning (homework rows only: unstarted and actionable with reason 'ready', parent outside the queue, not paused, not queue-excluded) so candidate_count stays comparable with listHomework; その他 subtask rows are NOT candidates in that sense — the watchdog picks pool rows by ready_at order instead (see below). Rows are ordered inside the pool by ready_at ascending (the time they became actionable; ties by creation order), with rows that have no ready_at (waiting rows and zero-subtask item rows) last by creation order — the 2026-11-22 Codex rule from the draft (2.3). Queue priority itself is NOT decided here: the watchdog still takes startable queue work first and only then takes from this pool. candidate_count counts the is_candidate rows; decomposition_count counts the needs_decomposition rows. This action only REPORTS: it never starts anything, never creates subtasks, and never changes ranks or statuses. Completed subtasks are excluded; その他 items with unfinished subtasks ship one row per unfinished subtask (with its own availability and ready_at) plus open_subtask_count, so the watchdog can tell startable work from decomposition targets in this one payload.",
    request: z.object({}),
    response: z.object({
      entries: z.array(
        z.object({
          origin: z.enum(["homework", "other", "both"]),
          item_id: z.number(),
          item_title: z.string(),
          category: z.string(),
          item_status: statusEnum.nullable(),
          item_rank: z.number().nullable(),
          item_queue_excluded: z.boolean(),
          item_deadline: z.string().nullable(),
          item_est_start_at: z.string().nullable(),
          item_status_note: z.string().nullable(),
          item_next_step: z.string().nullable(),
          item_report: z.string().nullable(),
          open_subtask_count: z.number(),
          subtask: subtaskShape.nullable(),
          availability: subtaskAvailabilityShape.nullable(),
          ready_at: z.string().nullable(),
          paused: z.boolean(),
          is_candidate: z.boolean(),
          needs_decomposition: z.boolean(),
        }),
      ),
      candidate_count: z.number(),
      decomposition_count: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const nowMs = parseNaiveMs(tokyoNowNaive(new Date())) ?? Date.now();
      const excludedIds = await loadQueueExcludedIds(ctx);
      // 宿題側は listHomework と共通の組み立て（同じ行・同じ
      // 候補判定）。並び替えはプール全体で後から行う。
      const homework = await loadHomeworkPoolEntries(ctx, nowMs);
      // その他欄の案件（クライアントの noRankOther および
      // computeWaitingMismatch の「その他欄の定義」と揃える：
      // 順位なし・ステータスなし・転職活動以外・締切か開始予
      // 定日のどちらかあり）。
      const otherItems = await db
        .select()
        .from(schema.items)
        .where(
          and(
            isNull(schema.items.rank),
            isNull(schema.items.status),
            ne(schema.items.category, "転職活動"),
            or(
              isNotNull(schema.items.deadline),
              isNotNull(schema.items.estStartAt),
            ),
          ),
        );
      const otherItemIds = new Set(otherItems.map((i) => i.id));
      // 未完了サブタスクを、宿題行の親とその他案件の和集合の
      // 親IDでまとめて読む（重複まとめ・未完了数の数え上げ・
      // その他側の行組み立てに使う）。
      const parentIds = [
        ...new Set([
          ...otherItemIds,
          ...homework.map((e) => e.item_id),
        ]),
      ];
      const openSubs =
        parentIds.length === 0
          ? []
          : await db
              .select({ item: schema.items, sub: schema.subtasks })
              .from(schema.subtasks)
              .innerJoin(
                schema.items,
                eq(schema.subtasks.itemId, schema.items.id),
              )
              .where(
                and(
                  inArray(schema.subtasks.itemId, parentIds),
                  eq(schema.subtasks.done, 0),
                ),
              );
      const openByItem = new Map<
        number,
        { item: ItemRow; sub: SubtaskRow }[]
      >();
      const itemRowById = new Map<number, ItemRow>();
      for (const row of openSubs) {
        const list = openByItem.get(row.item.id) ?? [];
        list.push(row);
        openByItem.set(row.item.id, list);
        itemRowById.set(row.item.id, row.item);
      }
      for (const item of otherItems) itemRowById.set(item.id, item);
      const itemMaterial = (item: ItemRow) => ({
        item_deadline: item.deadline ?? null,
        item_est_start_at: item.estStartAt ?? null,
        item_status_note: item.statusNote ?? null,
        item_next_step: item.nextStep ?? null,
        item_report: item.report ?? null,
      });
      const entries: ReservePoolEntry[] = homework.map((e) => {
        const item = itemRowById.get(e.item_id)!;
        return {
          origin: (otherItemIds.has(e.item_id)
            ? "both"
            : "homework") as ReservePoolEntry["origin"],
          item_id: e.item_id,
          item_title: e.item_title,
          category: e.category,
          item_status: e.item_status,
          item_rank: e.item_rank,
          item_queue_excluded: e.item_queue_excluded,
          ...itemMaterial(item),
          open_subtask_count: openByItem.get(e.item_id)?.length ?? 0,
          subtask: e.subtask,
          availability: e.availability,
          ready_at: e.ready_at,
          paused: e.paused,
          is_candidate: e.is_candidate,
          needs_decomposition: false,
          createdMs: e.createdMs,
          createdId: e.subtask.id,
        };
      });
      const bySubtaskId = new Map(
        entries.map((e) => [e.subtask!.id, e] as const),
      );
      for (const item of otherItems) {
        const open = openByItem.get(item.id) ?? [];
        if (open.length === 0) {
          // 未完了サブタスク0件のその他案件：手順3.7aの分解
          // 対象として案件そのものを1行にする（subtask null）。
          entries.push({
            origin: "other",
            item_id: item.id,
            item_title: item.title,
            category: item.category,
            item_status: item.status,
            item_rank: item.rank ?? null,
            item_queue_excluded: excludedIds.has(item.id),
            ...itemMaterial(item),
            open_subtask_count: 0,
            subtask: null,
            availability: null,
            ready_at: null,
            paused: false,
            is_candidate: false,
            needs_decomposition: true,
            createdMs: item.createdAt.getTime(),
            createdId: item.id,
          });
          continue;
        }
        for (const { sub } of open) {
          // 宿題でもある行は既に1行あるので重ねない（由来タ
          // グは組み立て時に "both" へ済ませてある）。
          if (bySubtaskId.has(sub.id)) continue;
          const availability = classifySubtaskAvailability({
            itemStatus: item.status,
            itemEstStartAt: item.estStartAt,
            sub,
            nowMs,
          });
          const row: ReservePoolEntry = {
            origin: "other",
            item_id: item.id,
            item_title: item.title,
            category: item.category,
            item_status: item.status,
            item_rank: item.rank ?? null,
            item_queue_excluded: excludedIds.has(item.id),
            ...itemMaterial(item),
            open_subtask_count: open.length,
            subtask: toSubtask(sub),
            availability,
            ready_at: homeworkEffectiveReadyAt({
              sub,
              itemEstStartAt: item.estStartAt,
              availability,
            }),
            paused: sub.pausedAt != null,
            // 候補（is_candidate）は listHomework と同じ宿題
            // だけの意味を守るため、その他側の行は false。見
            // 張りはプール内の拾い順に ready_at を使う。
            is_candidate: false,
            needs_decomposition: false,
            createdMs: sub.createdAt.getTime(),
            createdId: sub.id,
          };
          entries.push(row);
          bySubtaskId.set(sub.id, row);
        }
      }
      // 並び順（ドラフト2.3・2026-11-22のCodex指針）：プール
      // 内は着手可能になった時刻（ready_at）の古い順。時刻が
      // 同じなら作成順。ready_at が無い行（待機中・分解対象
      // の案件行）は後ろに置き、その中では作成順。
      entries.sort((a, b) => {
        if (a.ready_at != null && b.ready_at != null) {
          const cmp = cmpNaive(a.ready_at, b.ready_at);
          if (cmp !== 0) return cmp;
        } else if (a.ready_at != null) {
          return -1;
        } else if (b.ready_at != null) {
          return 1;
        }
        if (a.createdMs !== b.createdMs) return a.createdMs - b.createdMs;
        return a.createdId - b.createdId;
      });
      return {
        entries: entries.map(
          ({ createdMs: _createdMs, createdId: _createdId, ...rest }) =>
            rest,
        ),
        candidate_count: entries.filter((e) => e.is_candidate).length,
        decomposition_count: entries.filter((e) => e.needs_decomposition)
          .length,
      };
    },
  }),

  getReorderLearning: defineAction({
    description:
      "Stage 2 (aggregation) of the manual-reorder learning (item 139 subtask 1048, 2026-11-22, Codex design in codex_queue_refine_20261122.md consultations 4-5 and codex_stage23_waitingrecheck_consult_20261122.md): an on-read aggregation over queue_reorder_events (stage 1's records) — there is NO aggregate table; the only stored additions are the user's corrections (queue_reorder_corrections). One manual move counts as exactly ONE vote, however many items it overtook (overtaken items stay comparisons inside the single event). The stage gate runs on the VALID operation count (all events minus user-excluded ones): 0-29 = 'learning' (aggregates are NOT returned — only the stage and the counts, so the client shows まだ学習中です。操作回数X回／30回), 30+ = 'aggregating', 50+ = 'proposal_ready' with proposal_enabled=true (proposals themselves are stage 3, subtask 1049 — this action only reports the gate). Tendencies are per category with the evidence thickness the design requires: operation counts split by direction (move_up/move_to_top = up, move_down/move_to_bottom = down), the main direction and its reverse (opposite-direction) count, the distinct item count, and the last observed time; each tendency also carries the user's corrections — proposal_disabled (tendency-level 'do not use for proposals', which does NOT change the vote counts) and note (the user's rewritten tendency description). opponent_pairs compare against the overtaken side: for events recorded since migration 0063, the categories of the overtaken items are stored on the event; a pair (moved category x direction x overtaken category) counts each operation at most once per overtaken category (the one-operation-one-vote rule applies to comparisons too). Events from before 0063 have no opponent attributes and are counted separately as unknown_opponent_event_count, never mixed into the pairs. history lists the most recent 50 events (newest first) with the moved item's title, from/to ranks, the overtaken items' titles and the exclusion flag, so the user can open the evidence and the counterexamples; it is returned only once the aggregate stage is reached. excluded_operations, by contrast, lists EVERY excluded event (newest first, no 50-item cap) at every stage, so an exclusion can always be undone from the screen — including right after excluding one operation drops the valid count below 30 back into the learning stage, and including exclusions older than the recent-50 history window (subtask 1120, fixing the stage-2 review finding). This action never writes anything and never changes ranks.",
    request: z.object({}),
    response: z.object({
      stage: z.enum(["learning", "aggregating", "proposal_ready"]),
      total_operation_count: z.number(),
      excluded_operation_count: z.number(),
      valid_operation_count: z.number(),
      aggregate_threshold: z.number(),
      proposal_threshold: z.number(),
      proposal_enabled: z.boolean(),
      tendencies: z.array(
        z.object({
          category: z.string(),
          total_count: z.number(),
          up_count: z.number(),
          down_count: z.number(),
          direction: z.enum(["up", "down"]),
          reverse_count: z.number(),
          distinct_item_count: z.number(),
          last_observed_at: z.string(),
          proposal_disabled: z.boolean(),
          note: z.string().nullable(),
        }),
      ),
      opponent_pairs: z.array(
        z.object({
          category: z.string(),
          direction: z.enum(["up", "down"]),
          overtaken_category: z.string(),
          count: z.number(),
        }),
      ),
      unknown_opponent_event_count: z.number(),
      history: z.array(reorderLearningEntryShape),
      excluded_operations: z.array(reorderLearningEntryShape),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const data = await loadReorderLearningData(ctx);
      const summary = summarizeReorderLearning(data);
      const itemRows = await db
        .select({ id: schema.items.id, title: schema.items.title })
        .from(schema.items);
      const titleById = new Map(itemRows.map((r) => [r.id, r.title]));
      const excludedIds = new Set(
        data.corrections
          .filter((c) => c.kind === "event_exclusion" && c.eventId != null)
          .map((c) => c.eventId as number),
      );
      type Entry = {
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
      const toEntry = (e: (typeof data.eventRows)[number]): Entry => {
        let overtakenIds: number[] = [];
        try {
          const parsed: unknown = JSON.parse(e.overtakenItemIds);
          if (Array.isArray(parsed)) {
            overtakenIds = parsed.filter(
              (v): v is number => typeof v === "number",
            );
          }
        } catch {
          overtakenIds = [];
        }
        return {
          event_id: e.id,
          item_id: e.itemId,
          item_title: titleById.get(e.itemId) ?? null,
          category: e.category,
          operation: e.operation,
          from_rank: e.fromRank,
          to_rank: e.toRank,
          overtaken_item_titles: overtakenIds
            .map((id) => titleById.get(id))
            .filter((t): t is string => t != null),
          overtaken_count: overtakenIds.length,
          excluded: excludedIds.has(e.id),
          created_at: e.createdAt.toISOString(),
        };
      };
      const byNewest = [...data.eventRows].sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
      );
      // 履歴（根拠と反例）は集計段階でのみ・直近50件まで（従来どおり）。
      const history: Entry[] =
        summary.stage === "learning"
          ? []
          : byNewest.slice(0, 50).map(toEntry);
      // 除外した操作の一覧は段階と独立に全件返す（subtask 1120、
      // stage2 レビューの処方）：除外で有効操作数が30を割って学習中
      // へ戻っても、直前に外した操作を同じ画面から復元できる。
      // 直近50件の履歴より古い除外にも届くよう、上限は付けない。
      const excluded_operations: Entry[] = byNewest
        .filter((e) => excludedIds.has(e.id))
        .map(toEntry);
      return { ...summary, history, excluded_operations };
    },
  }),

  setReorderEventExcluded: defineAction({
    description:
      "Stage-2 correction, operation level (item 139 subtask 1048): exclude one recorded manual-reorder operation from the learning aggregation, or restore it. Exclusion is stored as a queue_reorder_corrections row (kind=event_exclusion) — the event itself is never deleted or rewritten — and restoring deletes that row. An excluded operation stops counting toward the valid operation count (so it can move the stage gate) and toward every tendency and opponent pair. This is deliberately distinct from the tendency-level 'do not use for proposals' switch (setReorderTendencyDisabled), which leaves the votes untouched. Fails when the event does not exist. Returns the post-change counts and stage so the client can show the effect on the spot (e.g. 根拠が6件から5件になりました).",
    request: z.object({
      event_id: z.number().int().positive(),
      excluded: z.boolean(),
    }),
    response: reorderLearningEffectShape,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ id: schema.queueReorderEvents.id })
        .from(schema.queueReorderEvents)
        .where(eq(schema.queueReorderEvents.id, args.event_id))
        .limit(1);
      if (rows.length === 0) {
        throw new Error("対象の並べ替え操作が見つかりません");
      }
      if (args.excluded) {
        await db
          .insert(schema.queueReorderCorrections)
          .values({ kind: "event_exclusion", eventId: args.event_id })
          .onConflictDoNothing();
      } else {
        await db
          .delete(schema.queueReorderCorrections)
          .where(
            and(
              eq(schema.queueReorderCorrections.kind, "event_exclusion"),
              eq(schema.queueReorderCorrections.eventId, args.event_id),
            ),
          );
      }
      return reorderLearningEffect(ctx);
    },
  }),

  setReorderTendencyDisabled: defineAction({
    description:
      "Stage-2 correction, tendency level (item 139 subtask 1048): mark one category tendency as 'do not use for proposals' (stage 3), or clear that mark. Stored as a queue_reorder_corrections row (kind=tendency_disabled, tendency_key=category). Unlike operation exclusion, this NEVER changes the vote counts or the stage gate — the tendency stays fully visible in the aggregation, flagged proposal_disabled. Fails when the category has no recorded operations at all (there is no tendency to mark). Returns the post-change counts and stage.",
    request: z.object({
      category: z.string().min(1),
      disabled: z.boolean(),
    }),
    response: reorderLearningEffectShape,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ id: schema.queueReorderEvents.id })
        .from(schema.queueReorderEvents)
        .where(eq(schema.queueReorderEvents.category, args.category))
        .limit(1);
      if (rows.length === 0) {
        throw new Error("対象の傾向が見つかりません");
      }
      if (args.disabled) {
        await db
          .insert(schema.queueReorderCorrections)
          .values({ kind: "tendency_disabled", tendencyKey: args.category })
          .onConflictDoNothing();
      } else {
        await db
          .delete(schema.queueReorderCorrections)
          .where(
            and(
              eq(schema.queueReorderCorrections.kind, "tendency_disabled"),
              eq(schema.queueReorderCorrections.tendencyKey, args.category),
            ),
          );
      }
      return reorderLearningEffect(ctx);
    },
  }),

  setReorderTendencyNote: defineAction({
    description:
      "Stage-2 correction, tendency description (item 139 subtask 1048): let the user rewrite one category tendency's description. Stored as a queue_reorder_corrections row (kind=tendency_note, tendency_key=category, note=text); the aggregation returns it as the tendency's note, replacing the derived description in the client. Passing an empty or null note deletes the row (the rewrite is undone). This changes neither the vote counts nor the proposal flag. Fails when the category has no recorded operations at all. Returns the post-change counts and stage.",
    request: z.object({
      category: z.string().min(1),
      note: z.string().nullable(),
    }),
    response: reorderLearningEffectShape,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ id: schema.queueReorderEvents.id })
        .from(schema.queueReorderEvents)
        .where(eq(schema.queueReorderEvents.category, args.category))
        .limit(1);
      if (rows.length === 0) {
        throw new Error("対象の傾向が見つかりません");
      }
      const note = args.note?.trim() ?? "";
      if (note === "") {
        await db
          .delete(schema.queueReorderCorrections)
          .where(
            and(
              eq(schema.queueReorderCorrections.kind, "tendency_note"),
              eq(schema.queueReorderCorrections.tendencyKey, args.category),
            ),
          );
      } else {
        // 部分ユニークインデックスへの ON CONFLICT 推論は避け、
        // 既存行の有無で更新／挿入を分ける（訂正は本人の単発操作
        // で、競合する同時書き込みは想定しない）。
        const existing = await db
          .select({ id: schema.queueReorderCorrections.id })
          .from(schema.queueReorderCorrections)
          .where(
            and(
              eq(schema.queueReorderCorrections.kind, "tendency_note"),
              eq(schema.queueReorderCorrections.tendencyKey, args.category),
            ),
          )
          .limit(1);
        if (existing[0]) {
          await db
            .update(schema.queueReorderCorrections)
            .set({ note, updatedAt: new Date() })
            .where(eq(schema.queueReorderCorrections.id, existing[0].id));
        } else {
          await db.insert(schema.queueReorderCorrections).values({
            kind: "tendency_note",
            tendencyKey: args.category,
            note,
          });
        }
      }
      return reorderLearningEffect(ctx);
    },
  }),

  generateReorderProposals: defineAction({
    description:
      "Stage 3 (individual proposals) of the manual-reorder learning (item 139 subtask 1049, 2026-11-23, Codex design in codex_stage23_waitingrecheck_consult_20261122.md): generate queue-entry position proposals for rank-less items from the stage-2 aggregation. Runs only when the stage gate is proposal_ready (50+ valid operations). Each proposal is scoped to 'where a NEW item enters the queue' and records its premise (a fingerprint of the current queue order) plus its basis (the item category's tendency and the reference operation ids) in queue_reorder_proposals. Pending proposals whose premise no longer matches the current queue, or whose item is no longer a candidate (ranked, waiting, manually excluded, holding a saved rank, or confirmation-only — item 139 subtask 1263: an item whose only remaining unfinished subtasks are the user's confirmations must never enter the queue), are expired here. An item already answered 'rejected' under the SAME premise is not re-proposed. Candidate eligibility mirrors setQueueMembership's refusals: no rank, no status, no manual queue exclusion, no waiting/cleanup rank hold. The position itself is computed by the pure function in reorderProposal.ts: the category tendency must be usable (repeated across 2+ distinct items, main direction 3+ votes, reverse votes at most a third of the main direction, not marked 'do not use for proposals'), the opponent-pair evidence against the current queue must total 2+, and positions that would move a locked (rank_locked) item's rank number are never proposed. This action never changes any rank.",
    request: z.object({}),
    response: z.object({
      ok: z.literal(true),
      proposal_enabled: z.boolean(),
      stage: z.enum(["learning", "aggregating", "proposal_ready"]),
      valid_operation_count: z.number(),
      created_count: z.number(),
      expired_count: z.number(),
      pending_count: z.number(),
    }),
    async handler(ctx) {
      const summary = summarizeReorderLearning(
        await loadReorderLearningData(ctx),
      );
      const result = await generateReorderProposalsInternal(ctx);
      return {
        ok: true as const,
        proposal_enabled: summary.proposal_enabled,
        stage: summary.stage,
        valid_operation_count: summary.valid_operation_count,
        created_count: result.created,
        expired_count: result.expired,
        pending_count: result.pending,
      };
    },
  }),

  getReorderProposals: defineAction({
    description:
      "Stage 3 read side (item 139 subtask 1049): the pending queue-entry proposals with their target item, the proposed position (index and rank), the neighbouring items, the basis tendency and reference-operation count, and whether the recorded premise still matches the current queue (premise_matches — approval re-verifies strictly, so a stale proposal is never applied as-is). Also returns the current queue order (queue_items, for the 'insert elsewhere' position picker), the most recent 20 answered/expired proposals, and the adoption stats: answered_count (approved + approved_elsewhere + rejected; expired is NOT an answer and stays out of the denominator) and approved_same_count, with adoption_rate = approved at the proposed position / answered (null while unanswered). Read-only: expiring stale proposals happens in generateReorderProposals and in the approval path, never here. While the stage gate is below proposal_ready, proposal_enabled=false and the lists are empty.",
    request: z.object({}),
    response: z.object({
      proposal_enabled: z.boolean(),
      stage: z.enum(["learning", "aggregating", "proposal_ready"]),
      valid_operation_count: z.number(),
      pending: z.array(reorderProposalShape),
      recent: z.array(reorderProposalRecentShape),
      queue_items: z.array(
        z.object({ id: z.number(), title: z.string() }),
      ),
      answered_count: z.number(),
      approved_same_count: z.number(),
      adoption_rate: z.number().nullable(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const summary = summarizeReorderLearning(
        await loadReorderLearningData(ctx),
      );
      const { queue, fingerprint } = await loadReorderProposalQueue(ctx);
      const itemRows = await db
        .select({ id: schema.items.id, title: schema.items.title })
        .from(schema.items);
      const titleById = new Map(itemRows.map((r) => [r.id, r.title]));
      const queue_items = queue.map((r) => ({
        id: r.id,
        title: titleById.get(r.id) ?? "",
      }));
      if (!summary.proposal_enabled) {
        return {
          proposal_enabled: false,
          stage: summary.stage,
          valid_operation_count: summary.valid_operation_count,
          pending: [],
          recent: [],
          queue_items,
          answered_count: 0,
          approved_same_count: 0,
          adoption_rate: null,
        };
      }
      const all = await db.select().from(schema.queueReorderProposals);
      const pending = all
        .filter((p) => p.status === "pending")
        .sort(
          (a, b) =>
            a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id,
        )
        .map((p) => {
          let referenceCount = 0;
          try {
            const parsed: unknown = JSON.parse(p.referenceEventIds);
            if (Array.isArray(parsed)) referenceCount = parsed.length;
          } catch {
            referenceCount = 0;
          }
          return {
            id: p.id,
            item_id: p.itemId,
            item_title: titleById.get(p.itemId) ?? null,
            item_category: p.itemCategory,
            proposed_index: p.proposedIndex,
            proposed_rank: p.proposedIndex + 1,
            before_item_id: p.beforeItemId,
            before_item_title:
              p.beforeItemId != null
                ? (titleById.get(p.beforeItemId) ?? null)
                : null,
            after_item_id: p.afterItemId,
            after_item_title:
              p.afterItemId != null
                ? (titleById.get(p.afterItemId) ?? null)
                : null,
            basis_category: p.basisCategory,
            basis_direction: p.basisDirection,
            basis_total_count: p.basisTotalCount,
            basis_reverse_count: p.basisReverseCount,
            reference_event_count: referenceCount,
            premise_matches: p.premiseQueue === fingerprint,
            created_at: p.createdAt.toISOString(),
          };
        });
      const recent = all
        .filter((p) => p.status !== "pending")
        .sort(
          (a, b) =>
            (b.respondedAt?.getTime() ?? 0) - (a.respondedAt?.getTime() ?? 0) ||
            b.id - a.id,
        )
        .slice(0, 20)
        .map((p) => ({
          id: p.id,
          item_id: p.itemId,
          item_title: titleById.get(p.itemId) ?? null,
          status: p.status as
            | "approved"
            | "approved_elsewhere"
            | "rejected"
            | "expired",
          applied_index: p.appliedIndex,
          applied_rank: p.appliedRank,
          save_result: p.saveResult,
          responded_at: p.respondedAt?.toISOString() ?? null,
        }));
      const answered = all.filter(
        (p) =>
          p.status === "approved" ||
          p.status === "approved_elsewhere" ||
          p.status === "rejected",
      );
      const approvedSame = all.filter((p) => p.status === "approved").length;
      return {
        proposal_enabled: true,
        stage: summary.stage,
        valid_operation_count: summary.valid_operation_count,
        pending,
        recent,
        queue_items,
        answered_count: answered.length,
        approved_same_count: approvedSame,
        adoption_rate:
          answered.length > 0 ? approvedSame / answered.length : null,
      };
    },
  }),

  respondReorderProposal: defineAction({
    description:
      "Stage 3 answer (item 139 subtask 1049): respond to one queue-entry proposal — 'approved' (insert at the proposed position), 'elsewhere' (insert at position_index chosen by the user), or 'rejected' (record only). Approval re-verifies the premise at write time: the proposal must still be pending, the current queue fingerprint must equal the premise recorded at generation, and the item must still be a candidate; if anything moved, NOTHING is inserted — the proposal is expired, fresh proposals are generated, and the outcome is 'premise_changed' with the new pending proposal's id (new_proposal_id) so the user re-confirms against the updated candidate. The fingerprint comparison, the locked-rank feasibility check, the rank numbering and the write-time snapshot all come from ONE read of the items table (review 高, subtask 1130): reading the queue twice let a reorder land between the two reads and silently applied the confirmed index to the new order. Approval also re-verifies the proposal's generation conditions against the CURRENT aggregation and corrections (review 中1, subtask 1130): the stage must still be proposal_ready and the basis tendency must still be usable in the recorded direction — if basis operations were excluded (dropping the valid count below 50 or thinning the tendency) or the tendency was marked 'do not use for proposals', the proposal is expired without inserting. The insert itself is a dedicated snapshot-guarded UPDATE (the same style as setQueueMembership's tail assignment and startWork's insert statement — saveRankOrder's pending path is reserved for rank-restoration placements and refuses hold-less items), committed in ONE transaction with the proposal's result row (status, applied index/rank, save_result='saved'); the statement's WHERE re-checks the full rank snapshot and the item's candidacy at write time, and a mismatch expires the proposal with save_result='conflict' and likewise returns 'premise_changed'. Inserting at a position that would move a locked rank number is refused. CRITICALLY, the insert writes NO queue_reorder_events row: proposal-derived moves never become learning evidence (no self-reinforcement). Re-answering an already-answered proposal with the same response is idempotent ('already_responded', returning the recorded result); for 'elsewhere' the re-sent position_index must also equal the recorded applied_index — a different position is a different answer and fails (review 中2, subtask 1130). Approval additionally re-runs the generation computation itself against the current aggregation and queue (re-review 中1, subtask 1138): the tendency check alone cannot vouch for the position, whose basis is the opponent-pair evidence — if the events behind the pair comparisons were excluded (even while the valid count stays at 50+ and the tendency remains usable) so the pair evidence runs thin, or the recommended position moved, the proposal is expired without inserting. And the basis/position re-verification runs once more INSIDE the insert transaction (re-review 中2, subtask 1138): a correction committed after the pre-checks but before the write (a tendency marked 'do not use for proposals', or a basis operation excluded) changes neither the ranks nor the item's candidacy, so the write-time rank snapshot cannot see it — the in-transaction re-read can, and a failed re-verification aborts the transaction and expires the proposal. The position re-verification also compares CATEGORIES at their current values (re-re-review 中, subtask 1141): the queue and the target item's category are re-read through the same handle (inside the transaction, the transaction itself), the proposal expires if the item's current category differs from the category recorded on the proposal, and the recommended position is recomputed against the opponents' current categories — neither the queue fingerprint nor the write-time rank snapshot contains categories, so a category change (the item re-categorised into a category with no usable tendency, or an opponent re-categorised after the pre-checks so the recommended position shifts) is invisible to every other guard. A different response to an answered proposal fails. Confirmation-only guard (item 139 subtask 1263, Codex review 中2): an item whose only remaining unfinished subtasks are the user's confirmations is excluded from proposal generation, and approval re-checks it both before the write and inside the insert transaction — if the item became confirmation-only after the proposal was issued, the proposal is expired without assigning a rank, instead of putting a confirmation-only item back into the queue.",
    request: z.object({
      proposal_id: z.number().int().positive(),
      response: z.enum(["approved", "elsewhere", "rejected"]),
      position_index: z.number().int().min(0).optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      outcome: z.enum([
        "saved",
        "rejected",
        "premise_changed",
        "already_responded",
      ]),
      proposal_id: z.number(),
      status: z.enum([
        "pending",
        "approved",
        "approved_elsewhere",
        "rejected",
        "expired",
      ]),
      applied_index: z.number().nullable(),
      applied_rank: z.number().nullable(),
      save_result: z.enum(["saved", "conflict"]).nullable(),
      new_proposal_id: z.number().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.queueReorderProposals)
        .where(eq(schema.queueReorderProposals.id, args.proposal_id))
        .limit(1);
      const proposal = rows[0];
      if (!proposal) throw new Error("対象の提案が見つかりません");
      const recordedResponse =
        proposal.status === "approved"
          ? "approved"
          : proposal.status === "approved_elsewhere"
            ? "elsewhere"
            : proposal.status === "rejected"
              ? "rejected"
              : null;
      if (proposal.status !== "pending") {
        if (recordedResponse != null && recordedResponse === args.response) {
          // 「別の位置で入れる」の再送は、位置も記録済みの適用
          // 位置と照合する（レビュー中2、subtask 1130）。種別が
          // 一致するだけでは同じ回答として扱わない：違う位置の
          // 要求は別の回答なので失敗させる。
          if (
            args.response === "elsewhere" &&
            args.position_index !== proposal.appliedIndex
          ) {
            throw new Error("この提案には回答済みです");
          }
          return {
            ok: true as const,
            outcome: "already_responded" as const,
            proposal_id: proposal.id,
            status: proposal.status,
            applied_index: proposal.appliedIndex,
            applied_rank: proposal.appliedRank,
            save_result: proposal.saveResult,
            new_proposal_id: null,
          };
        }
        if (proposal.status === "expired") {
          await generateReorderProposalsInternal(ctx);
          const fresh = await findPendingReorderProposal(ctx, proposal.itemId);
          return {
            ok: true as const,
            outcome: "premise_changed" as const,
            proposal_id: proposal.id,
            status: "expired" as const,
            applied_index: null,
            applied_rank: null,
            save_result: proposal.saveResult,
            new_proposal_id: fresh?.id ?? null,
          };
        }
        throw new Error("この提案には回答済みです");
      }
      if (args.response === "rejected") {
        const updated = await db
          .update(schema.queueReorderProposals)
          .set({ status: "rejected", respondedAt: new Date() })
          .where(
            and(
              eq(schema.queueReorderProposals.id, proposal.id),
              eq(schema.queueReorderProposals.status, "pending"),
            ),
          )
          .returning({ id: schema.queueReorderProposals.id });
        if (updated.length === 0) {
          throw new Error(
            "提案の状態が変わりました。最新の状態を読み直してください",
          );
        }
        return {
          ok: true as const,
          outcome: "rejected" as const,
          proposal_id: proposal.id,
          status: "rejected" as const,
          applied_index: null,
          applied_rank: null,
          save_result: null,
          new_proposal_id: null,
        };
      }
      // approved／elsewhere：承認時点の再照合。指紋・対象行・
      // 採番の材料はすべて同じ1回の読み取りのスナップショット
      // （rankRows）で揃える（レビュー高、subtask 1130）。
      const targetIndex =
        args.response === "approved"
          ? proposal.proposedIndex
          : args.position_index;
      if (targetIndex == null) {
        throw new Error("別の位置で入れる場合は位置を指定してください");
      }
      const { queue, fingerprint, rankRows } =
        await loadReorderProposalQueue(ctx);
      const ineligible = await loadReorderProposalIneligibleIds(ctx);
      const item = rankRows.find((r) => r.id === proposal.itemId);
      // 確認だけの案件は承認しない（item 139 subtask 1263、Codex先生の
      // 完成品レビュー指摘2・中）：提案の発行後に残りが確認だけに
      // なった場合は、順位を付けず失効させる。ここでの照合に加え、
      // 書き込みトランザクション内でも読み直す（下記）。
      const confirmationOnly = await loadConfirmationOnlyItemIds(ctx);
      const eligibleNow =
        item != null &&
        isReorderProposalCandidate(item, ineligible, proposal.itemId) &&
        !confirmationOnly.has(proposal.itemId);
      // 根拠の再照合（レビュー中1、subtask 1130）：生成条件が
      // 現在の集計と訂正でも満たされているか。
      const basisValid = await reorderProposalBasisStillValid(ctx, proposal);
      // 提案位置の再評価（再レビュー中1、subtask 1138）：生成
      // と同じ計算を現在の集計とキューで回し直し、相手比較の
      // 根拠が残っていることと、推奨位置が記録どおりであるこ
      // とまで照合する（傾向だけでは位置の根拠を担保できない）。
      // カテゴリも現在の値で照合する（再々レビュー中、subtask
      // 1141）：対象案件のカテゴリが提案時と変わっていれば、
      // 順位とステータスがそのままでも失効させる。
      const positionValid =
        basisValid &&
        (await reorderProposalPositionStillValid(ctx, proposal));
      const expireAndRefresh = async (
        saveResult: "conflict" | null,
      ) => {
        await db
          .update(schema.queueReorderProposals)
          .set({
            status: "expired",
            saveResult,
            respondedAt: new Date(),
          })
          .where(
            and(
              eq(schema.queueReorderProposals.id, proposal.id),
              eq(schema.queueReorderProposals.status, "pending"),
            ),
          );
        await generateReorderProposalsInternal(ctx);
        const fresh = await findPendingReorderProposal(ctx, proposal.itemId);
        return {
          ok: true as const,
          outcome: "premise_changed" as const,
          proposal_id: proposal.id,
          status: "expired" as const,
          applied_index: null,
          applied_rank: null,
          save_result: saveResult,
          new_proposal_id: fresh?.id ?? null,
        };
      };
      if (
        fingerprint !== proposal.premiseQueue ||
        !eligibleNow ||
        !basisValid ||
        !positionValid
      ) {
        return expireAndRefresh(null);
      }
      if (targetIndex < 0 || targetIndex > queue.length) {
        throw new Error("指定された位置がキューの範囲外です");
      }
      if (
        !feasibleReorderInsertionIndices(queue).includes(targetIndex)
      ) {
        throw new Error("固定順位のため、その位置には入れられません");
      }
      // 採番の材料も指紋と同じスナップショット（rankRows）を
      // 使う。ここで読み直すと、その間に並べ替えが入った場合
      // に指紋の照合をすり抜けて新しい並びへ同じ位置で投入し
      // てしまう（レビュー高、subtask 1130）。
      const original = rankRows;
      const queueRankRows = original
        .filter(isQueueRankRow)
        .sort(compareRankThenId);
      const candidateRow = original.find((r) => r.id === proposal.itemId);
      if (!candidateRow || candidateRow.rank != null) {
        return expireAndRefresh(null);
      }
      const ordered = [
        ...queueRankRows.slice(0, targetIndex),
        candidateRow,
        ...queueRankRows.slice(targetIndex),
      ];
      // 採番は saveRankOrderOn と同じ規則（固定行は番号を保持し、
      // 非固定行は区間内で連番）。ただし保存経路は saveRankOrder
      // の pending 経路を使わない：あの経路は順位の復帰待ち
      // （waiting_queue_holds の restore_pending）の配置専用で、
      // 保持を持たない新規のキュー投入は末尾追加（setQueue
      // Membership）や着手挿入（startWork）と同じく、スナップ
      // ショット照合つきの専用 UPDATE で確定させるのがこの
      // コードベースの流儀。書き込み時点の照合として、順位を持
      // つ全行のスナップショット一致と、対象が今も候補である
      // こと（順位なし・ステータスなし・除外も保持も無い）を
      // 文の条件に入れる。
      const changes: [number, number][] = [];
      let cursor = 1;
      for (const row of ordered) {
        if (row.rankLocked) {
          cursor = (row.rank ?? cursor) + 1;
          continue;
        }
        if (row.rank !== cursor) changes.push([row.id, cursor]);
        cursor++;
      }
      const expected = original
        .filter((r) => r.rank != null)
        .sort((a, b) => a.id - b.id)
        .map((r) => [r.id, r.rank, r.rankLocked !== 0 ? 1 : 0]);
      // 順位の保存と提案の結果記録は同一トランザクションで確定
      // させる。学習イベントは作らない（提案由来の移動は学習根拠
      // に足さない）。
      const widenedDb = ctx.db<typeof schema>() as unknown as LibSQLDatabase<
        typeof schema
      >;
      const premiseMarker = "__reorder_proposal_premise_changed__";
      let appliedRank: number | null = null;
      try {
        await widenedDb.transaction(async (tx) => {
          // 根拠の再評価は、順位保存と同じ書き込みトランザク
          // ションの中で行う（再レビュー中2、subtask 1138）。
          // 事前の照合（トランザクションの外）と保存の間に別画
          // 面で確定した訂正（「提案に使わない」や根拠操作の除
          // 外）は、順位や対象案件の状態を変えないため、書き込
          // み時の順位スナップショット照合では検知できない。ト
          // ランザクション内の読み取りで根拠と提案位置を再評価
          // し、生成条件を満たさなくなっていれば、何も書かず
          // に失効へ回す（premiseMarker）。
          const txDb = tx as unknown as SpaceDb<typeof schema>;
          const basisOkInTx = await reorderProposalBasisStillValid(
            ctx,
            proposal,
            txDb,
          );
          // 提案位置の再評価もトランザクション内で行い、対象
          // 案件と比較相手のカテゴリはトランザクションのハン
          // ドル経由で現在の値を読む（再々レビュー中、subtask
          // 1141）。事前照合の後に確定したカテゴリ変更は、順
          // 位も対象案件の状態も変えないため、書き込み時の順
          // 位スナップショット照合では検知できない。
          const positionOkInTx =
            basisOkInTx &&
            (await reorderProposalPositionStillValid(ctx, proposal, txDb));
          if (!positionOkInTx) throw new Error(premiseMarker);
          // 確認だけの再確認（item 139 subtask 1263、Codex先生の完成品
          // レビュー指摘2・中）：事前照合と保存の間に確認サブタスク
          // が増えて残りが確認だけになっても、順位もステータスも
          // 変わらないため、書き込み時の順位スナップショット照合で
          // は検知できない。トランザクション内で読み直し、確認だけ
          // になっていれば順位を付けず失効へ回す（premiseMarker）。
          const confirmationOnlyInTx =
            await loadConfirmationOnlyItemIds(ctx, txDb);
          if (confirmationOnlyInTx.has(proposal.itemId)) {
            throw new Error(premiseMarker);
          }
          const updated = await tx.all(sql`
            UPDATE ${schema.items}
            SET rank = assignments.new_rank
            FROM (
              SELECT
                json_extract(value, '$[0]') AS item_id,
                json_extract(value, '$[1]') AS new_rank
              FROM json_each(${JSON.stringify(changes)})
              WHERE (
                SELECT json_group_array(json_array(id, rank, rank_locked))
                FROM (
                  SELECT id, rank, rank_locked FROM ${schema.items}
                  WHERE rank IS NOT NULL
                  ORDER BY id
                )
              ) = ${JSON.stringify(expected)}
              AND EXISTS (
                SELECT 1 FROM ${schema.items}
                WHERE ${schema.items.id} = ${proposal.itemId}
                  AND ${schema.items.rank} IS NULL
                  AND ${schema.items.status} IS NULL
              )
              AND NOT EXISTS (
                SELECT 1 FROM queue_exclusions
                WHERE queue_exclusions.item_id = ${proposal.itemId}
              )
              AND NOT EXISTS (
                SELECT 1 FROM waiting_queue_holds
                WHERE waiting_queue_holds.item_id = ${proposal.itemId}
              )
              AND NOT EXISTS (
                SELECT 1 FROM queue_cleanup_holds
                WHERE queue_cleanup_holds.item_id = ${proposal.itemId}
              )
            ) AS assignments
            WHERE ${schema.items.id} = assignments.item_id
            RETURNING id
          `);
          if (updated.length !== changes.length) {
            throw new Error(rankConflictError);
          }
          const recorded = await tx
            .update(schema.queueReorderProposals)
            .set({
              status:
                args.response === "approved"
                  ? "approved"
                  : "approved_elsewhere",
              appliedIndex: targetIndex,
              saveResult: "saved",
              respondedAt: new Date(),
            })
            .where(
              and(
                eq(schema.queueReorderProposals.id, proposal.id),
                eq(schema.queueReorderProposals.status, "pending"),
              ),
            )
            .returning({ id: schema.queueReorderProposals.id });
          if (recorded.length === 0) throw new Error(premiseMarker);
          const after = await tx
            .select({ rank: schema.items.rank })
            .from(schema.items)
            .where(eq(schema.items.id, proposal.itemId))
            .limit(1);
          appliedRank = after[0]?.rank ?? null;
          await tx
            .update(schema.queueReorderProposals)
            .set({ appliedRank })
            .where(eq(schema.queueReorderProposals.id, proposal.id));
        });
      } catch (e) {
        if (e instanceof Error && e.message === rankConflictError) {
          return expireAndRefresh("conflict");
        }
        if (e instanceof Error && e.message === premiseMarker) {
          return expireAndRefresh(null);
        }
        throw e;
      }
      return {
        ok: true as const,
        outcome: "saved" as const,
        proposal_id: proposal.id,
        status: (args.response === "approved"
          ? "approved"
          : "approved_elsewhere") as "approved" | "approved_elsewhere",
        applied_index: targetIndex,
        applied_rank: appliedRank,
        save_result: "saved" as const,
        new_proposal_id: null,
      };
    },
  }),

  getFailureRecords: defineAction({
    description:
      "Detailed rows for the 検証 tab's failure-record drill-downs: every completed subtask recorded as first-pass-failed (first_pass=false), in verification scope (the 転職活動 category is excluded, mirroring the client-side aggregates), each with its parent item's id/title/category and the FULL subtask record — including recovery_detail (the free-text 詳しい中身 of the recovery), which listSummary deliberately nulls out so the 5-second poll payload never carries completed subtasks' detail bodies. The board client fetches this ONLY when the user expands a cause or recovery-method row in the 検証 tab (the same lazy pattern as getBrowserWorkList); the blocks' counts and bars are aggregates computed from the summary and do not use this action.",
    request: z.object({}),
    response: z.object({
      entries: z.array(
        z.object({
          item_id: z.number(),
          item_title: z.string(),
          category: z.string(),
          subtask: subtaskShape,
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({
          itemId: schema.items.id,
          itemTitle: schema.items.title,
          category: schema.items.category,
          sub: schema.subtasks,
        })
        .from(schema.subtasks)
        .innerJoin(schema.items, eq(schema.subtasks.itemId, schema.items.id))
        .where(
          and(
            eq(schema.subtasks.done, 1),
            eq(schema.subtasks.firstPass, 0),
            ne(schema.items.category, "転職活動"),
          ),
        );
      return {
        entries: rows.map((r) => ({
          item_id: r.itemId,
          item_title: r.itemTitle,
          category: r.category,
          subtask: toSubtask(r.sub),
        })),
      };
    },
  }),

  listTodayEntries: defineAction({
    description:
      "Ready-made entries for the board's 今日の予定 list (items and subtasks whose real or estimated period touches today), built server-side with the same rules the client used to apply to the full listItems data. Kept out of listSummary so the initial display does not wait for it; the client loads it in parallel and polls it every 30 seconds alongside the summary. Arguments are the same naive-local frame as listSummary (now_ms is unused here and accepted only for a uniform call shape).",
    request: z.object({
      now_local: z.string(),
      today_start_local: z.string(),
      today_end_local: z.string(),
    }),
    response: z.object({
      entries: z.array(todayEntryShape),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const nowMs = parseNaiveMs(args.now_local) ?? Date.now();
      const todayStartMs =
        parseNaiveMs(args.today_start_local) ?? nowMs;
      const todayEndMs =
        parseNaiveMs(args.today_end_local) ?? todayStartMs + DAY_MS_S;
      const rows = await db
        .select()
        .from(schema.items)
        .orderBy(asc(schema.items.sortOrder), asc(schema.items.id));
      const subRows = await db
        .select()
        .from(schema.subtasks)
        .orderBy(asc(schema.subtasks.sortOrder), asc(schema.subtasks.id));
      const byItem = new Map<number, SubtaskRow[]>();
      for (const s of subRows) {
        const list = byItem.get(s.itemId) ?? [];
        list.push(s);
        byItem.set(s.itemId, list);
      }
      const overlapsToday = (
        startIso: string | null,
        endIso: string | null,
      ): boolean => {
        const s = parseNaiveMs(startIso);
        if (s == null) return false;
        const e = parseNaiveMs(endIso) ?? s;
        return e >= todayStartMs && s < todayEndMs;
      };

      // 今日の予定（クライアントの NowNext と同じ組み立て）。
      const todayEntries: Array<z.infer<typeof todayEntryShape> & { sort_key: number }> = [];
      for (const r of rows) {
        if (r.status === "完了") continue;
        const subs = byItem.get(r.id) ?? [];
        const itemStart = parseNaiveMs(r.startAt);
        const itemEnd = parseNaiveMs(r.endAt);
        let itemPushed = false;
        if (overlapsToday(r.startAt, r.endAt)) {
          const multiDay =
            itemStart != null &&
            itemEnd != null &&
            fmtNaive(itemStart).slice(0, 10) !== fmtNaive(itemEnd).slice(0, 10);
          todayEntries.push({
            key: `item-${r.id}`,
            item_id: r.id,
            when: multiDay
              ? "期間中"
              : r.startAt
                ? timeLabelMs(itemStart ?? todayStartMs)
                : "",
            sort_key: itemStart ?? todayStartMs,
            title: r.title,
            detail: r.category,
            people: r.people,
            done: false,
            rank: r.rank ?? null,
          });
          itemPushed = true;
        } else {
          const dl = parseNaiveMs(r.deadline);
          if (dl != null && dl >= todayStartMs && dl < todayEndMs) {
            todayEntries.push({
              key: `item-dl-${r.id}`,
              item_id: r.id,
              when: `締切 ${timeLabelMs(dl)}`,
              sort_key: dl,
              title: r.title,
              detail: r.category,
              people: r.people,
              done: false,
              rank: r.rank ?? null,
            });
            itemPushed = true;
          }
        }
        if (
          !itemPushed &&
          hasWorkTodayMs(r, subs, todayStartMs, todayEndMs)
        ) {
          const range = itemRangeMs(r, subs, todayStartMs);
          if (range.start < todayEndMs && range.end >= todayStartMs) {
            todayEntries.push({
              key: `item-est-${r.id}`,
              item_id: r.id,
              when: "期間中（推定）",
              sort_key: nowMs,
              title: r.title,
              detail: r.category,
              people: r.people,
              done: false,
              rank: r.rank ?? null,
            });
          }
        }
        for (const s of subs) {
          const effS = s.startAt ?? s.estStartAt;
          const effE = s.endAt ?? s.estEndAt;
          if (!overlapsToday(effS, effE)) continue;
          const sd = parseNaiveMs(effS);
          todayEntries.push({
            key: `sub-${s.id}`,
            item_id: r.id,
            when: subtaskRangeLabelMs(effS, effE),
            sort_key: sd ?? todayStartMs,
            title: s.title,
            detail: `「${r.title}」のサブタスク`,
            people: s.people ?? r.people,
            done: s.done !== 0,
            rank: r.rank ?? null,
          });
        }
      }
      todayEntries.sort((a, b) => a.sort_key - b.sort_key);

      todayEntries.sort((a, b) => a.sort_key - b.sort_key);
      return {
        entries: todayEntries.map(({ sort_key: _sk, ...rest }) => rest),
      };
    },
  }),

  lessonsFor: defineAction({
    description: "Returns up to five active lessons for the subtask and records each read once.",
    request: z.object({ subtaskId: z.number().int().positive() }),
    response: z.array(lessonRefShape),
    async handler(ctx: Ctx, args: { subtaskId: number }) {
      const lessons = await lessonsForSubtask(ctx.db(), args.subtaskId);
      if (lessons.length) ctx.invalidateQueries();
      return lessons;
    },
  }),

  getLearningBoard: defineAction({
    description: "Returns the board’s weekly first-pass figures, unadopted failures and lesson ledger.",
    request: z.object({}),
    response: learningBoardShape,
    async handler(ctx: Ctx) {
      return learningBoard(ctx.db());
    },
  }),

  adoptLesson: defineAction({
    description: "Adds one lesson from a recorded first-pass failure.",
    request: z.object({ subtaskId: z.number().int().positive(), text: lessonText }),
    response: z.object({ id: z.number() }),
    async handler(ctx: Ctx, args: { subtaskId: number; text: string }) {
      const lesson = await adoptLesson(ctx.db(), args.subtaskId, args.text);
      ctx.invalidateQueries();
      return lesson;
    },
  }),

  editLesson: defineAction({
    description: "Updates lesson text and matching scopes, or retires a lesson.",
    request: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("edit"), id: z.number().int().positive(), text: lessonText,
        categories: lessonScope, workTypes: lessonScope, keywords: lessonScope }),
      z.object({ kind: z.literal("retire"), id: z.number().int().positive() }),
    ]),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx: Ctx, args: { kind: "retire"; id: number } | {
      kind: "edit"; id: number; text: string; categories: string[]; workTypes: string[]; keywords: string[];
    }) {
      const db: LibSQLDatabase<typeof schema> = ctx.db();
      const updatedAt = Date.now();
      const patch = args.kind === "retire" ? { status: "retired" as const, retiredAt: updatedAt }
        : { text: args.text, scopeCategories: args.categories,
          scopeWorkTypes: args.workTypes, scopeKeywords: args.keywords };
      const rows = await db.update(schema.lessons).set({ ...patch, updatedAt })
        .where(and(eq(schema.lessons.id, args.id), eq(schema.lessons.status, "active")))
        .returning({ id: schema.lessons.id });
      if (rows.length) ctx.invalidateQueries();
      return { ok: rows.length > 0 };
    },
  }),

  recordCompletionRedo: defineAction({
    description: "Marks a completed subtask as a first-pass failure during completion review.",
    request: z.object({ itemId: z.number().int().positive(), subtaskId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx: Ctx, args: { itemId: number; subtaskId: number }) {
      const result = await recordCompletionRedo(ctx.db(), args.itemId, args.subtaskId);
      if (result.ok) ctx.invalidateQueries();
      return result;
    },
  }),

  getBoardCaseHistory: defineAction({
    description: "Recorded confirmation requests and replies, and next steps cleared by a completed subtask, for one board case.",
    request: z.object({ item_id: z.number().int().positive() }),
    response: z.object({
      requests: z.array(z.object({ id: z.string(), at: z.string(), text: z.string().nullable() })),
      replies: z.array(z.object({ id: z.string(), at: z.string(), kind: z.enum(["done", "redo"]), comment: z.string().nullable() })),
      next_steps: z.array(z.object({ id: z.number(), at: z.string(), text: z.string() })),
      lessons: z.array(lessonRefShape),
    }),
    async handler(ctx: Ctx, args: { item_id: number }) {
      const db: LibSQLDatabase<typeof schema> = ctx.db();
      const requests = schema.waitingRequests;
      const replies = schema.waitingOperations;
      const clears = schema.nextStepClears;
      const [requestRows, replyRows, nextSteps, lessons] = await Promise.all([
        db.select({ id: requests.requestId, at: requests.createdAt, text: requests.instruction })
          .from(requests).where(and(eq(requests.itemId, args.item_id),
            or(isNotNull(requests.publishedAt), eq(requests.state, "resolved")))),
        db.select({ id: replies.operationId, at: replies.createdAt, kind: replies.kind, comment: replies.comment })
          .from(replies).where(eq(replies.itemId, args.item_id)),
        db.select({ id: clears.id, at: clears.clearedAt, text: clears.oldNextStep })
          .from(clears).where(eq(clears.itemId, args.item_id))
          .orderBy(desc(clears.clearedAt), desc(clears.id)),
        caseLessons(db, args.item_id),
      ]);
      return {
        requests: requestRows.map((row) => ({ ...row, at: row.at.toISOString() })),
        replies: replyRows.map((row) => ({ ...row, at: row.at.toISOString() })),
        lessons,
        next_steps: nextSteps.map((row) => ({ ...row, at: new Date(row.at).toISOString() })),
      };
    },
  }),

  listItemDetail: defineAction({
    description:
      "Full subtask details (and files) for ONE progress-board item. The board client no longer calls this (listSummary now carries every item's full subtask list so expansions render instantly); kept for callers that need just one item's details without the whole board. Also returns latest_waiting_response (item 139 subtask 1818): the most recently resolved confirmation request's response — kind (done/redo), the response comment (a 「済み」 comment lives only in waiting_operations.comment; this is the agent-side read-back path after resolution), and the resolution time; null when no response has resolved yet.",
    request: z.object({ item_id: z.number().int().positive() }),
    response: z.object({
      item_id: z.number(),
      subtasks: z.array(subtaskShape),
      files: z.array(fileShape),
      // 構造化質問への最新の回答（2026-11-28）：解決済み依頼に
      // 残る質問と回答。回答が無ければ null。
      latest_waiting_answers: z
        .object({
          request_id: z.string(),
          questions: z.array(waitingQuestionShape).nullable(),
          answers: z.array(waitingAnswerEntryShape).nullable(),
        })
        .nullable(),
      // 解決済みの最新応答（item 139 subtask 1818、2026-11-29）：
      // getItemWaitingState と同じ latest_waiting_response。済
      // コメントを含む応答の読み返し経路。無ければ null。
      latest_waiting_response: latestWaitingResponseShape.nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const subs = await db
        .select()
        .from(schema.subtasks)
        .where(eq(schema.subtasks.itemId, args.item_id))
        .orderBy(asc(schema.subtasks.sortOrder), asc(schema.subtasks.id));
      const files = await db
        .select()
        .from(schema.itemFiles)
        .where(eq(schema.itemFiles.itemId, args.item_id))
        .orderBy(desc(schema.itemFiles.createdAt), desc(schema.itemFiles.id));
      const [answeredRow] = await db
        .select({
          requestId: schema.waitingRequests.requestId,
          questions: schema.waitingRequests.questions,
          answers: schema.waitingRequests.answers,
        })
        .from(schema.waitingRequests)
        .where(
          and(
            eq(schema.waitingRequests.itemId, args.item_id),
            eq(schema.waitingRequests.state, "resolved"),
            isNotNull(schema.waitingRequests.answers),
          ),
        )
        .orderBy(
          desc(schema.waitingRequests.resolvedAt),
          desc(schema.waitingRequests.id),
        )
        .limit(1);
      const progress = await readBoardProgress(db, args.item_id);
      return {
        item_id: args.item_id,
        subtasks: subs.map((row) => ({ ...toSubtask(row), board_progress: progress.forSubtask(row) })),
        files: files.map(toFile),
        latest_waiting_answers: answeredRow
          ? {
              request_id: answeredRow.requestId,
              questions: parseWaitingQuestions(answeredRow.questions),
              answers: parseWaitingAnswers(answeredRow.answers),
            }
          : null,
        latest_waiting_response: await latestWaitingResponse(
          ctx,
          args.item_id,
        ),
      };
    },
  }),

  addItemFile: defineAction({
    description:
      "Registers one downloadable deliverable file on an existing progress-board item. The file body stays in external storage (e.g. a Muse share link that expires after ~48h); the board stores only the name, download URL, optional size in bytes, and the link's expiry as a naive local datetime string (expires_at, e.g. \"2026-11-18T18:00\"; null = no expiry).",
    request: z.object({
      item_id: z.number().int().positive(),
      name: z.string().min(1),
      url: z.string().min(1),
      size_bytes: z.number().int().nonnegative().nullable().optional(),
      expires_at: z.string().nullable().optional(),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const result = await db
        .insert(schema.itemFiles)
        .values({
          itemId: args.item_id,
          name: args.name,
          url: args.url,
          sizeBytes: args.size_bytes ?? null,
          // 有効期限も他の日時と同じく受付時に正規化する（第5
          // ラウンド指摘3：オフセット付きは日本時間へ変換）。
          expiresAt: normalizeNaiveDatetime(args.expires_at),
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: schema.itemFiles.id });
      const inserted = result[0];
      if (!inserted) throw new Error("addItemFile: insert returned no rows");
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  removeItemFile: defineAction({
    description:
      "Removes one registered deliverable file (its download link entry) from a progress-board item. Only the board's link record is deleted; the external file itself is untouched.",
    request: z.object({ file_id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.itemFiles)
        .where(eq(schema.itemFiles.id, args.file_id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setActivity: defineAction({
    description:
      "Sets (or, with activity=null, clears) a stored activity line shown in the board's 「いま動いている人」 strip, keyed by ASSIGNMENT: the pair (display name, item_id). Since the 2026-11-19 per-assignment rework (Codex review of f2dce38, 指摘2; migration 0036), a person can hold one stored line per item plus one generic line (item_id null). Pass item_id (a positive item id) to read/write that assignment's line only: setting, updating or clearing it never touches the same person's lines for other items or their generic line. Pass item_id=null (or omit it) to target the generic line only. The board's working-card editor always sends the card's item_id, so editing one task's card can no longer preload, overwrite or delete another task's stored line. The line is display text only: neither its wording nor its item_id link ever affects the 作業中 lighting of the queue or the person's working/idle state — both are decided solely by started, unfinished subtasks (since the 2026-11-18 rework). A newly created line always carries a fresh unique write_token, like every other creation path (startWork) — a token-less (NULL) row could be deleted and recreated by another operation and still match a stale startWork attempt's IS NULL compare-and-swap, letting the old attempt overwrite the new row; migration 0035 backfilled the existing NULL tokens the same way. Legacy combined-name rows (2026-11-19, re-review 指摘3(b)): clearing (activity=null) with an item_id also deletes that item's legacy rows whose stored name is a combined multi-person name (split on 、 or ・) whose FIRST name is the given person — older startWork versions saved multi-person lines under the combined string, which an exact (name × item_id) delete from the card's 「自動表示に戻す」 could never reach. A combined row is displayed on its first name's card only (the client's storedActivityKey), so only that owner's reset may delete it (2026-11-19, review round 4 指摘3: previously any listed person could delete it — resetting from a non-first person's own card on the same item erased the first person's line). The cleanup is scoped strictly to rows of that item whose combined name starts with that person; other items' rows, generic lines, and rows not starting with the person are never touched.",
    request: z.object({
      name: z.string().min(1),
      activity: z.string().min(1).nullable(),
      item_id: z.number().int().positive().nullable().optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      // 対象行は割り当て（名前×案件ID）で特定する。item_id 省略時は
      // 汎用行（item_id NULL）を対象にする（従来の「省略時は文が同じ
      // ならリンク維持、変わればリンク解除」という名前単位の解決は、
      // 別案件のカード編集で保存済み文が混線する原因だったため廃止）。
      const itemId = args.item_id ?? null;
      const scope = itemId == null
        ? isNull(schema.peopleActivities.itemId)
        : eq(schema.peopleActivities.itemId, itemId);
      const target = and(eq(schema.peopleActivities.name, args.name), scope);
      if (args.activity == null) {
        // Reset every spelling displayed as this owner in this scope. For
        // legacy combined names only the first name owns the note.
        const rows = await db
          .select({ name: schema.peopleActivities.name })
          .from(schema.peopleActivities)
          .where(scope);
        const names = new Set([args.name]);
        for (const row of rows) {
          const owner = row.name.split(/[、・]/)[0]?.trim() || row.name;
          if (owner === args.name ||
            activityAliasCanonical(owner) === args.name) {
            names.add(row.name);
          }
        }
        await db.delete(schema.peopleActivities).where(and(
          scope,
          inArray(schema.peopleActivities.name, [...names]),
        ));
      } else {
        const existing = await db
          .select({ id: schema.peopleActivities.id })
          .from(schema.peopleActivities)
          .where(target)
          .limit(1);
        const prev = existing[0];
        if (prev) {
          await db
            .update(schema.peopleActivities)
            .set({
              activity: args.activity,
              updatedAt: new Date(),
            })
            .where(eq(schema.peopleActivities.id, prev.id));
        } else {
          // 版トークン（2026-11-19、第10ラウンド指摘2）：新規作成でも
          // 必ず固有のトークンを付ける。以前はここだけ NULL のまま
          // 作られ、startWork がトークン NULL の活動文を読んだ後に
          // 別操作が削除→再作成すると、新しい行も NULL になって古い
          // 試行の CAS（IS NULL）が通ってしまう穴があった。更新側は
          // migration 0029 のトリガーがトークンを自動で進めるため、
          // ここで付ける必要があるのは作成時だけ。
          await db.insert(schema.peopleActivities).values({
            name: args.name,
            activity: args.activity,
            itemId,
            writeToken: newWriteToken(),
            updatedAt: new Date(),
          });
        }
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  // 自動作業中プレゼンスの報告（item 139 subtask 2056、2026-12-01）：
  // ランタイム側（委託漏れ照合ワーカー・メイン）が、ブラウザ経由で
  // 実働している外部AIや、開始記録を作らずに直接作業している人の
  // 所在を external_ref 単位で upsert する。生存中は同じ呼び出しを
  // 繰り返すことがハートビートになる。listSummary は TTL 以内の
  // 行だけを auto_working として返し、タイル表示にだけ使う（順位・
  // 掃除・作業中判定には影響しない）。本人（ひろむ）はタイルの
  // 集計対象外のため、報告されても保存しない。
  reportWorkPresence: defineAction({
    description:
      "Reports (upserts) an automatic work-presence row keyed by external_ref: who is actually working on which item right now, outside the subtask start-record system. Repeated calls act as heartbeats; listSummary surfaces fresh rows as auto_working for the live tiles only.",
    request: z.object({
      external_ref: z.string().min(1).max(200),
      person_name: z.string().min(1).max(100),
      item_id: z.number().nullable().optional(),
      // external は自前のコンピューターで動く外部AI（ぴーたんdot
      // 等、item 139 subtask 2293）。dot-board-watch が書き手。
      source: z.enum(["browser", "subagent", "main", "external"]),
      label: z.string().max(500).nullable().optional(),
      // 担当サブタスクの紐付け（item 291 subtask 2107）：書き手が
      // 「どのサブタスクの作業か」を特定できた場合にだけ渡す。
      // 省略した再報告（ハートビート）では既存の紐付けを消さない
      // （handler 側で、キーが渡された時だけ set に含める）。
      // 明示的に null を渡すと紐付けを外す。
      subtask_id: z.number().int().positive().nullable().optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      id: z.number().nullable(),
      started_at_ms: z.number().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const canonical = activityAliasCanonical(args.person_name);
      const name = (canonical ?? args.person_name).trim();
      if (!name || name === "ひろむ") {
        return { ok: true as const, id: null, started_at_ms: null };
      }
      const nowMs = Date.now();
      // 原子アップサート（subtask 2056 レビュー指摘1、2026-12-01）：
      // 従来は select → update／insert の2段で、同じ external_ref
      // が同時に飛ぶと競合・二重登録の余地があった。external_ref
      // のユニークインデックスへ onConflictDoUpdate を当て、1文で
      // 寄せる。競合時は startedAtMs を set に含めないため初回報告
      // の開始時刻が保たれ、endedAtMs: null で終了済み行も復活する。
      // subtask_id（subtask 2107）は、引数でキーが渡された時だけ
      // set に含める：ハートビートの再報告が紐付けを消さないため
      // （label のような無条件の上書きにすると、紐付けを知らない
      // 再報告のたびに参加の結合が切れてしまう）。
      const conflictSet: {
        personName: string;
        itemId: number | null;
        source: "browser" | "subagent" | "main" | "external";
        label: string | null;
        heartbeatAtMs: number;
        endedAtMs: null;
        updatedAt: Date;
        subtaskId?: number | null;
      } = {
        personName: name,
        itemId: args.item_id ?? null,
        source: args.source,
        label: args.label ?? null,
        heartbeatAtMs: nowMs,
        endedAtMs: null,
        updatedAt: new Date(),
      };
      if (args.subtask_id !== undefined) {
        conflictSet.subtaskId = args.subtask_id;
      }
      const upserted = await db
        .insert(schema.workPresence)
        .values({
          personName: name,
          itemId: args.item_id ?? null,
          source: args.source,
          externalRef: args.external_ref,
          label: args.label ?? null,
          subtaskId: args.subtask_id ?? null,
          startedAtMs: nowMs,
          heartbeatAtMs: nowMs,
          endedAtMs: null,
        })
        .onConflictDoUpdate({
          target: schema.workPresence.externalRef,
          set: conflictSet,
        })
        .returning({
          id: schema.workPresence.id,
          startedAtMs: schema.workPresence.startedAtMs,
        });
      ctx.invalidateQueries();
      return {
        ok: true as const,
        id: upserted[0]?.id ?? null,
        started_at_ms: upserted[0]?.startedAtMs ?? nowMs,
      };
    },
  }),

  // プレゼンスの明示終了（subtask 2056）：実働の終了が分かった
  // 時点で呼ぶ。呼ばれなくても TTL で自動的に消えるため、これは
  // 消灯を早めるための任意の経路。
  // subtask_id の紐付けも同時に外す（subtask 2107 のレビュー
  // 修正、2026-12-02）：終了した行が同じ external_ref の再報告
  // で復活したとき、旧い紐付けが残っていると、別人の作業に
  // なったプレゼンスが元のサブタスク（まだ live な場合）へ
  // 誤って参加として結合してしまう。復活側が同じサブタスクの
  // 作業なら、書き手は subtask_id を渡し直して再び紐付ける。
  endWorkPresence: defineAction({
    description:
      "Ends an automatic work-presence row by external_ref so its live tile turns off immediately instead of waiting for the heartbeat TTL. Also clears the row's subtask link, so a later revival of the same external_ref cannot silently re-join the previously linked subtask.",
    request: z.object({
      external_ref: z.string().min(1).max(200),
    }),
    response: z.object({
      ok: z.literal(true),
      ended: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const nowMs = Date.now();
      const changed = await db
        .update(schema.workPresence)
        .set({ endedAtMs: nowMs, subtaskId: null, updatedAt: new Date() })
        .where(
          and(
            eq(schema.workPresence.externalRef, args.external_ref),
            isNull(schema.workPresence.endedAtMs),
          ),
        )
        .returning({ id: schema.workPresence.id });
      if (changed.length > 0) ctx.invalidateQueries();
      return { ok: true as const, ended: changed.length > 0 };
    },
  }),

  createSubtask: defineAction({
    description:
      "Adds one subtask (a small step, with its own optional assignee in `people`, separate from the parent item's, plus its own optional `priority` 高/中/低 and optional `action_id` belonging to at most one action group) under an existing progress-board item. Optionally records how it was executed: `route` (直接/サブエージェント/ブラウザ/ぴーたん), `attempts` (default 1) and `first_pass` (whether it succeeded on the first try), plus `is_returned` (whether it is currently in a sent-back / 差し戻し中 state — a current-state flag distinct from the historical `first_pass` record; defaults to false and is never auto-set from `first_pass`). If the subtask's period (real or estimated, including a future end) extends beyond the parent item's period in either direction, the parent item's stored period is expanded to cover it. Work-start unification (2026-11-18): creating a subtask already started and unfinished (start_at at/before now, no end_at) counts as starting work, so it goes through the same single-entry helper as startWork — a completed parent is reopened and an unranked parent is appended to the queue tail in the same DB batch; a 対応待ち/結果待ち parent's status, rank and waiting request id are untouched. A FUTURE real start (start_at after now, subtask not done) is a plan, not an actual: it is stored as est_start_at instead and start_at is left empty, so the mere arrival of that time can never turn the subtask 「作業中」 without a real work start (2026-11-18 review fix). Datetime inputs are normalized on intake to second precision with the 'T' separator and every future/start comparison parses both sides as datetimes, so a space-separated future start cannot slip past the future check and a seconds-carrying start inside the current minute (e.g. 21:00:30 when it is 21:00:45) is correctly treated as past (2026-11-18 round-3 + round-4 fixes). The parent's reopen / tail-rank assignment is decided INSIDE the committing batch from the write-time current values (conditional CASE expressions in the parent UPDATE itself), so a rank removed after the pre-read cannot leave a started subtask under an unranked parent; after the batch commits, the parent is still re-read and verified as a second safety net, or the creation is rolled back (round-4 fix). The rollback delete is guarded by the creation's write token (round-5 fix, 指摘2): the created subtask carries a unique write_token, any later write to the row replaces it via a DB trigger, and compensation deletes only a row whose token still equals the creation token, so a subtask edited after creation is never deleted by the rollback. Round-6 fix (指摘2): the rollback checks how many rows the guarded delete actually removed, and when it removed none because the row's version had advanced, the error honestly reports that the later version was preserved instead of claiming the subtask was not created. Round-7 fix (指摘2): when the guarded delete removes 0 rows, the created row is re-read by id — if it still exists, the error names it as a preserved later version and includes its current state (id, title, done, start_at); if it is already gone, the error explicitly says the subtask was already deleted by another operation, so the two 0-row outcomes are distinguishable. Round-8 fix (指摘2): the compensation delete and the surviving-row re-read run through a shared non-throwing helper that returns a per-target outcome, so if the delete or the re-read itself throws, the thrown error still carries the facts already obtained and names the created subtask's id with an explicit 「確認不能」 (state could not be confirmed) instead of dropping them behind a raw exception. Progress-anchor (2026-11-19, item 97): when the subtask is created already started and unfinished, the server also records progress_anchor_at = the start time (the start-transition rule for the progress bar's pale time-guide segment), whether or not a progress_pct is recorded with it (the with-progress requirement was dropped on 2026-11-19, subtask 508: starts without a recorded progress never got an anchor, so the bar stayed at 0% and never grew). See updateSubtask for the full anchor rules. Comparison record fields (2026-11-19, 検証タブ統計改善): the optional `work_type` (作業種別, free string), `initial_route` (最初に割り当てた経路: 直接/サブエージェント/ブラウザ/ぴーたん), `alt_routes` (他に使えた経路, an array of route names — stored deduplicated as a JSON array string) and `difficulty` (難度: 通常/難しい) are stored as given; all are optional and stay unrecorded (null) when omitted. Round-13 fix (指摘3): both creation paths (the work-start batch and the plain creation) now insert through a conditional INSERT gated on the parent item existing at write time (an EXISTS on items, the same raw-SQL INSERT ... SELECT ... WHERE pattern startWork uses for its child), so a deleted item_id can no longer produce a parent-less subtask and a parent deleted after the pre-read no longer slips through the work-start path; when the insert lands 0 rows, the parent is re-read and, if it is gone, the error says the item does not exist instead of the generic no-rows error. Round-14 fix: the work-start path's identification of the created subtask now follows the same rules as startWork — an empty insert result means the subtask was definitely not created, an unobtainable result falls back to a lookup by this creation's unique write token (never by item/title/start time, which could return a different call's subtask created in the same second with the same title), and if the row still cannot be identified the error reports the outcome as unconfirmable rather than guessing an id. Queue-start modes (2026-11-21, item 139): a work-start creation under an unranked parent now requires `mode` — \"front\" inserts the parent at the front side of the queue (right after the leading block of working items) inside the same batch, \"keep\" is rejected for unranked parents, and omitting mode is an error instead of the former automatic tail append; ranked or waiting parents ignore mode and keep their rank and status exactly as before.",
    request: z.object({
      item_id: z.number().int().positive(),
      title: z.string().min(1),
      people: z.string().nullable().optional(),
      priority: priorityEnum.nullable().optional(),
      action_id: z.number().int().positive().nullable().optional(),
      start_at: z.string().nullable().optional(),
      end_at: z.string().nullable().optional(),
      est_start_at: z.string().nullable().optional(),
      est_end_at: z.string().nullable().optional(),
      // 進捗バーの入力（2026-11-18、item 97）：進捗率は 0〜100 の整数、
      // 推定時間は正の数（分）。どちらも null で未設定に戻せる。
      progress_pct: z.number().int().min(0).max(100).nullable().optional(),
      est_minutes: z.number().positive().nullable().optional(),
      // 件数方式の入力：済んだ個数・全個数（どちらも0以上の整数）。
      // どちらかが設定されたサブタスクは件数方式になり、割合は
      // 保存値ではなく done/total から導出される。
      progress_done_count: z.number().int().min(0).nullable().optional(),
      progress_total_count: z.number().int().min(0).nullable().optional(),
      is_returned: z.boolean().optional(),
      // 宿題フラグ（item 139 subtask 1019、2026-11-22）：未指定な
      // ら親案件の homework_default（宿題の初期値）を引き継ぐ。作
      // 成時点で着手可能（4分類で startable）なら、着手可能になっ
      // た時刻（homework_ready_at）も作成時刻で記録する。
      is_homework: z.boolean().optional(),
      route: routeEnum.nullable().optional(),
      attempts: z.number().int().min(1).optional(),
      first_pass: z.boolean().nullable().optional(),
      failure_cause: failureCauseEnum.nullable().optional(),
      recovery_method: recoveryMethodEnum.nullable().optional(),
      failure_outcome: failureOutcomeEnum.nullable().optional(),
      recovery_detail: z.string().nullable().optional(),
      // 比較のための着手時記録（2026-11-19、検証タブ統計改善）：すべて
      // 任意で、未指定なら未記録（null）のまま。alt_routes は経路名の
      // 配列で受け、重複を除いて JSON 配列文字列で保存する。
      work_type: z.string().nullable().optional(),
      initial_route: routeEnum.nullable().optional(),
      alt_routes: z.array(routeEnum).nullable().optional(),
      difficulty: difficultyEnum.nullable().optional(),
      waiting_role: waitingRoleEnum.nullable().optional(),
      // 着手モード（2026-11-21、着手2モード化）：開始済み・未完了と
      // して作る場合にだけ意味を持つ。順位なしの親では必須で、未指
      // 定なら末尾へ自動登録せずエラーになる。詳細は startWork の
      // mode と同じ（queueStart.ts）。
      mode: queueStartModeEnum.optional(),
    }),
    response: z.object({
      id: z.number(),
      // 確認サブタスクの対応待ち掲載結果（subtask 1319、高3）。
      waiting_surface: waitingSurfaceShape.optional(),
    }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      // 親案件の読み取り（宿題の初期値の引き継ぎと、作成時点の着
      // 手可能性の分類に使う）。親が無ければ下の条件付き INSERT が
      // 0行になり、従来のエラー経路に乗る。
      const parentRows = await db
        .select()
        .from(schema.items)
        .where(eq(schema.items.id, args.item_id))
        .limit(1);
      const parentForHomework = parentRows[0] ?? null;
      const siblings = await db
        .select({ id: schema.subtasks.id })
        .from(schema.subtasks)
        .where(eq(schema.subtasks.itemId, args.item_id));
      const subtaskValues = {
        itemId: args.item_id,
        title: args.title,
        people: args.people ?? null,
        priority: args.priority ?? null,
        actionId: args.action_id ?? null,
        // 版トークン（第5ラウンド指摘2）：この作成が書いた版の
        // 識別子。着手の補償は ID＋このトークンで削除するため、
        // 作成後に編集された行（トークンが別値に変わっている）は
        // 補償で消えない。
        writeToken: newWriteToken(),
        // 実績の終了日時が入った行は完了として作る（updateSubtask の
        // end_at ⇔ done 連動と同じ規則）。
        done: args.end_at ? 1 : 0,
        // 日時は受付時に正規化する（指摘4：空白区切り等が残ると、
        // 後段の未来判定・開始判定の文字列比較をすり抜ける）。
        startAt: normalizeNaiveDatetime(args.start_at),
        endAt: normalizeNaiveDatetime(args.end_at),
        estStartAt: normalizeNaiveDatetime(args.est_start_at),
        estEndAt: normalizeNaiveDatetime(args.est_end_at),
        progressPct: null,
        estMinutes: args.est_minutes ?? null,
        progressDoneCount: args.progress_done_count ?? null,
        progressTotalCount: args.progress_total_count ?? null,
        // 時間目安の起点（2026-11-19、item 97）：開始済み・未完了
        // として作られる場合は、実績（progress_pct）の有無によらず
        // 開始時刻を起点として下で設定する（開始遷移の規則。
        // 2026-11-19、subtask 508 で実績必須の条件を外した：
        // 実績未記録の開始では起点が立たず、開始直後の進捗バーが
        // 0% のまま動かなかったため）。
        progressAnchorAt: null as string | null,
        isReturned: args.is_returned ? 1 : 0,
        // 宿題フラグ（item 139 subtask 1019）：明示指定が無ければ
        // 親案件の初期値を引き継ぐ。着手可能になった時刻は、未来
        // 開始の推定への寄せ（下記）が終わった後の最終値で分類し
        // てから決めるため、ここでは仮置きする。
        isHomework:
          (args.is_homework ??
          (parentForHomework != null &&
            parentForHomework.homeworkDefault === 1))
            ? 1
            : 0,
        homeworkReadyAt: null as string | null,
        route: args.route ?? null,
        attempts: args.attempts ?? 1,
        firstPass:
          args.first_pass == null ? null : args.first_pass ? 1 : 0,
        failureCause: args.failure_cause ?? null,
        recoveryMethod: args.recovery_method ?? null,
        failureOutcome: args.failure_outcome ?? null,
        recoveryDetail: args.recovery_detail ?? null,
        workType: args.work_type ?? null,
        initialRoute: args.initial_route ?? null,
        altRoutes: encodeAltRoutes(args.alt_routes),
        difficulty: args.difficulty ?? null,
        waitingRole: args.waiting_role ?? null,
        sortOrder: siblings.length,
        createdAt: now,
        updatedAt: now,
        contentUpdatedAt: now,
      };
      // 未来の実績開始は推定へ寄せる（2026-11-18、Codex先生の実装
      // レビュー指摘5）：実績の開始に未来日時が入ったままだと、
      // 時刻の到来だけで「作業中」に化け、その時点で自動キュー
      // 入りも走らない。未来の開始は計画なので、保存時に推定欄
      // （est_start_at）へ移し、実績の開始は空にする。
      if (
        subtaskValues.done === 0 &&
        subtaskValues.startAt != null &&
        cmpNaive(subtaskValues.startAt, tokyoNowNaive(now)) > 0
      ) {
        subtaskValues.estStartAt = subtaskValues.startAt;
        subtaskValues.startAt = null;
      }
      // 作業開始の単一入口（2026-11-18）：開始済み・未完了として作る
      // サブタスクは「作業開始」そのものなので、startWork と同じ
      // ヘルパーで案件の再オープン／末尾順位を計算し、サブタスク
      // 作成と同じDBバッチで確定させる。開始していない（未開始・
      // 未来開始・作成時点で完了）サブタスクは対象外。
      const isWorkStart =
        subtaskValues.done === 0 &&
        subtaskValues.startAt != null &&
        cmpNaive(subtaskValues.startAt, tokyoNowNaive(now)) <= 0;
      // 開始遷移の anchor 規則：作業開始として作る作成では、
      // 実績の有無によらず時間目安の起点を開始時刻にそろえる。
      if (isWorkStart) {
        subtaskValues.progressAnchorAt = subtaskValues.startAt;
      }
      // 宿題の着手可能になった時刻（item 139 subtask 1019）：作成
      // 時点の最終値で既存の4分類を行い、startable なら作成時刻を
      // 記録する。それ以外は null のままにする（後から着手可能に
      // なった場合は updateSubtask 側の維持処理が立て、時間の経過
      // だけで着手可能になった場合は読み取り側の導出が補う）。
      if (subtaskValues.isHomework === 1) {
        const availability = classifySubtaskAvailability({
          itemStatus: parentForHomework?.status ?? null,
          itemEstStartAt: parentForHomework?.estStartAt ?? null,
          sub: {
            id: 0,
            done: subtaskValues.done,
            pausedAt: null,
            waitingRole: subtaskValues.waitingRole,
            people: subtaskValues.people,
            estStartAt: subtaskValues.estStartAt,
            startAt: subtaskValues.startAt,
          } as SubtaskRow,
          nowMs: parseNaiveMs(tokyoNowNaive(now)) ?? now.getTime(),
        });
        if (availability.category === "startable") {
          subtaskValues.homeworkReadyAt = tokyoNowNaive(now);
        }
      }
      // 第13ラウンド指摘3：サブタスク作成を、書き込み時点で親案件
      // が存在することの EXISTS でゲートした条件付き INSERT に
      // 替える（startWork の子の条件付き INSERT と同じ方式）。従来
      // は開始遷移経路・通常作成経路とも無条件 INSERT で、削除済み
      // の案件IDを渡すだけで親のない子が作れたし、開始遷移でも親
      // の事前読み取り後に削除が完了すると同じ穴が残った。今は
      // 書き込み時点で親が存在しなければ INSERT は0行になり、
      // 呼び出し側は親を読み直して「案件が存在しません」と返す。
      // 列は subtaskValues の全フィールドに対応する列を名前で明示
      // し（位置依存にしない）、作成した行の id は RETURNING で
      // 受け取る。日時列は timestamp_ms なので数値（ミリ秒）で
      // 渡す。省略した列（paused_at / active_since /
      // worked_seconds）は DB の既定値が入り、従来の .values()
      // 挿入と同じ行になる。
      const subtaskParentGate = sql`EXISTS (SELECT 1 FROM ${schema.items} WHERE ${schema.items.id} = ${args.item_id})`;
      const subtaskInsertColumns = sql.join(
        [
          schema.subtasks.itemId,
          schema.subtasks.title,
          schema.subtasks.people,
          schema.subtasks.priority,
          schema.subtasks.actionId,
          schema.subtasks.writeToken,
          schema.subtasks.done,
          schema.subtasks.startAt,
          schema.subtasks.endAt,
          schema.subtasks.estStartAt,
          schema.subtasks.estEndAt,
          schema.subtasks.progressPct,
          schema.subtasks.estMinutes,
          schema.subtasks.progressDoneCount,
          schema.subtasks.progressTotalCount,
          schema.subtasks.progressAnchorAt,
          schema.subtasks.isReturned,
          schema.subtasks.isHomework,
          schema.subtasks.homeworkReadyAt,
          schema.subtasks.route,
          schema.subtasks.attempts,
          schema.subtasks.firstPass,
          schema.subtasks.failureCause,
          schema.subtasks.recoveryMethod,
          schema.subtasks.failureOutcome,
          schema.subtasks.recoveryDetail,
          schema.subtasks.workType,
          schema.subtasks.initialRoute,
          schema.subtasks.altRoutes,
          schema.subtasks.difficulty,
          schema.subtasks.waitingRole,
          schema.subtasks.sortOrder,
          schema.subtasks.createdAt,
          schema.subtasks.updatedAt,
          schema.subtasks.contentUpdatedAt,
        ].map((col) => sql.identifier(col.name)),
        sql`, `,
      );
      const buildConditionalSubtaskInsert = (
        gate: ReturnType<typeof sql> = subtaskParentGate,
      ) =>
        db.all(sql`
          INSERT INTO ${schema.subtasks} (${subtaskInsertColumns})
          SELECT
            ${subtaskValues.itemId},
            ${subtaskValues.title},
            ${subtaskValues.people},
            ${subtaskValues.priority},
            ${subtaskValues.actionId},
            ${subtaskValues.writeToken},
            ${subtaskValues.done},
            ${subtaskValues.startAt},
            ${subtaskValues.endAt},
            ${subtaskValues.estStartAt},
            ${subtaskValues.estEndAt},
            ${subtaskValues.progressPct},
            ${subtaskValues.estMinutes},
            ${subtaskValues.progressDoneCount},
            ${subtaskValues.progressTotalCount},
            ${subtaskValues.progressAnchorAt},
            ${subtaskValues.isReturned},
            ${subtaskValues.isHomework},
            ${subtaskValues.homeworkReadyAt},
            ${subtaskValues.route},
            ${subtaskValues.attempts},
            ${subtaskValues.firstPass},
            ${subtaskValues.failureCause},
            ${subtaskValues.recoveryMethod},
            ${subtaskValues.failureOutcome},
            ${subtaskValues.recoveryDetail},
            ${subtaskValues.workType},
            ${subtaskValues.initialRoute},
            ${subtaskValues.altRoutes},
            ${subtaskValues.difficulty},
            ${subtaskValues.waitingRole},
            ${subtaskValues.sortOrder},
            ${subtaskValues.createdAt.getTime()},
            ${subtaskValues.updatedAt.getTime()},
            ${subtaskValues.contentUpdatedAt.getTime()}
          WHERE ${gate}
          RETURNING ${sql.identifier(schema.subtasks.id.name)}
        `);
      if (isWorkStart) {
        const itemRows = await db
          .select()
          .from(schema.items)
          .where(eq(schema.items.id, args.item_id))
          .limit(1);
        const parentItem = itemRows[0];
        if (parentItem) {
          // 着手の順位計画（2026-11-21、着手2モード化）：順位なしの
          // 親への着手は、書き込みの前に計画（queueStart.ts）を通
          // す。mode 未指定・keep 指定・固定で挿入不可の場合は、こ
          // こでエラーにして何も作らない。挿入が必要な場合は挿入
          // 文を同じバッチの先頭に入れ、親 UPDATE と子の INSERT
          // には順位ゲート（対象案件が計画どおりの順位にいること）
          // を付ける：挿入が照合で外れた試行では親も子も書かれな
          // い。親の再オープン／順位付与の書き込み時点 CASE
          // （buildWorkStartBatchItemUpdate）は安全網として残る
          // が、順位なし親の着手は必ずこの計画を通るため、末尾へ
          // の自動登録は起きない。
          const { plan: queuePlan, restorePending: queueRestorePending } =
            await planQueueStartForItem(ctx, parentItem, args.mode);
          if (queuePlan.kind === "error") {
            throw new Error(
              `createSubtask: ${queuePlan.error}（現在のキューの順番: ${queuePlan.currentOrderedIds.join(", ")}）`,
            );
          }
          const insertPlan =
            queuePlan.kind === "insert" ? queuePlan : null;
          const rankGate = insertPlan
            ? queueInsertLandedGate(insertPlan)
            : null;
          // 再々審査 高1・高2（2026-11-21）：startWork と同じく、挿入
          // の証明ゲートと順位維持の前提ゲートを合成する。第4回再審
          // 査 高1（2026-11-21）で文順を「挿入→子→親」へ変えたため、
          // 子用は「挿入文が計画どおりの行数を書き換えたこと」（直前
          // の文＝挿入文の changes()）、親用は「子が実際に1行書かれた
          // こと」（直前の文＝子の INSERT の changes()）まで条件にし、
          // 挿入→子→親の連鎖をバッチ内で証明する。計画時点で順位
          // ありだった親には前提ゲート（その順位のまま）を付け、
          // バッチ直前に順位を外されたら親・子とも書かれない。
          // 第3回再審査 高1（2026-11-21）：順位なしの待避・復帰待ち
          // を根拠にした着手にも、同じ前提ゲートを付ける。根拠が
          // バッチ直前に崩れたら親・子とも書かれず、着手全体が競合
          // として失敗する。
          const keepPremiseRank = parentItem.rank ?? null;
          const nonePremiseBasis = queueStartPremiseBasis(
            parentItem.rank,
            parentItem.status,
            queueRestorePending,
          );
          const premiseGate = queueStartPremiseGate(
            args.item_id,
            parentItem.rank,
            parentItem.status,
            queueRestorePending,
          );
          // 第4回再審査 高1（2026-11-21）：親用ゲートは「子がこの試行
          // で1行書いたこと」（queueChildWroteGate、直前の文＝子の
          // INSERT の changes()）で、子の用は「挿入文が計画どおりの
          // 行数を書き換えたこと」（queueInsertProofGate、直前の文＝
          // 挿入文の changes()）。文順を「挿入→子→親」へ変えたため、
          // 親 UPDATE は子の直後、子は挿入文の直後になる。子が書け
          // なければ親も書かれず、完了案件の再オープンで migration
          // 0048 の自動掃除が順位を外す前に子が存在する形になる。
          const parentGateParts: Array<ReturnType<typeof sql>> = [];
          if (rankGate) parentGateParts.push(rankGate);
          parentGateParts.push(queueChildWroteGate());
          if (premiseGate) parentGateParts.push(premiseGate);
          const parentGate =
            parentGateParts.length > 0
              ? sql.join(parentGateParts, sql` AND `)
              : undefined;
          const subtaskGateParts: Array<ReturnType<typeof sql>> = [
            subtaskParentGate,
          ];
          if (rankGate) subtaskGateParts.push(rankGate);
          if (insertPlan) subtaskGateParts.push(queueInsertProofGate(insertPlan));
          if (premiseGate) subtaskGateParts.push(premiseGate);
          const statements: BatchItem<"sqlite">[] = [];
          let queueInsertIndex = -1;
          if (insertPlan) {
            queueInsertIndex = statements.length;
            statements.push(buildQueueInsertStatement(ctx, insertPlan));
          }
          const insertIndex = statements.length;
          // 第13ラウンド指摘3：開始遷移経路の子の INSERT も、書き
          // 込み時点で親が存在することの EXISTS でゲートした条件
          // 付き INSERT に差し替える（親 UPDATE との文順・本数は
          // 変えない）。書き込み時点で親が削除されていれば子は
          // 0行になり、下の特定処理で親を読み直してその旨を返す。
          // 着手2モード化（2026-11-21）：順位挿入が要る着手では、
          // ゲートに順位ゲートも合成し、挿入が外れた試行では子も
          // 作られないようにする（文の本数は変えない）。
          // 第4回再審査 高1（2026-11-21）：子の INSERT を親 UPDATE
          // より先に置く。旧順（挿入→親→子）では、親の再オープン
          // で migration 0048 の自動掃除が順位を外し、子の順位ゲー
          // トが外れて子が作られないのに親の再オープンと開始日時・
          // 更新時刻だけが残った。子が先にあれば掃除の条件は成立
          // せず、子が書けなければ親 UPDATE も子の証明ゲートで
          // 0行になる。
          statements.push(
            buildConditionalSubtaskInsert(
              sql.join(subtaskGateParts, sql` AND `),
            ),
          );
          statements.push(
            buildWorkStartBatchItemUpdate(
              ctx,
              parentItem,
              subtaskValues.startAt as string,
              now,
              parentGate,
            ),
          );
          const results = await runWorkBatch(ctx, statements);
          const insertResult = results[insertIndex] as
            | Array<{ id: number }>
            | undefined;
          // 第14ラウンド指摘：作成したサブタスクの特定を startWork
          // と同じ扱いに統一する。条件付き INSERT の結果は3通り：
          // - id が返った → その行がこの作成の子。
          // - 空配列が返った → 書き込み時点で親が存在せず、子は
          //   作られていないことが確定している
          //   （subtaskNotCreated）。
          // - 結果自体が取れなかった → この作成の版トークンで
          //   引き直す。トークンは作成ごとに一意で作成行に保存
          //   されるため、同じ秒に同じタイトルで別の作成が走って
          //   いてもその行と取り違えることはない。従来の代替検索
          //   は案件・タイトル・秒単位の開始時刻が同じ行のうち
          //   最新を選んでいたため、先の呼び出しが後の子の ID を
          //   返し得た（第13ラウンド再レビュー指摘）。
          let newId: number | null = null;
          let subtaskNotCreated = false;
          // 第6回再審査 高：挿入の着地判定（下の insertPlan ブロック
          // で確定する）を事後検証へ渡すための保持変数。
          let insertLandedConfirmed = false;
          if (Array.isArray(insertResult)) {
            if (insertResult.length > 0) {
              newId = insertResult[0]?.id ?? null;
            } else {
              subtaskNotCreated = true;
            }
          }
          if (newId == null && !subtaskNotCreated) {
            try {
              const found = await db
                .select({ id: schema.subtasks.id })
                .from(schema.subtasks)
                .where(
                  and(
                    eq(schema.subtasks.itemId, args.item_id),
                    eq(schema.subtasks.writeToken, subtaskValues.writeToken),
                  ),
                )
                .orderBy(desc(schema.subtasks.id))
                .limit(1);
              newId = found[0]?.id ?? null;
            } catch {
              newId = null;
            }
          }
          if (insertPlan) {
            // 順位挿入の着地判定（2026-11-21、着手2モード化＋第3回
            // 再審査 高2）：挿入文の結果が計画どおりの行数なら着地
            // 確定。結果が取れず、子が作られていれば子の順位ゲート
            // が通った証拠として着地扱いにする。子が作られていな
            // いことが確定している場合は、対象案件の順位を読み直
            // して判定しない（第3回再審査 高2）：別操作が先に計画
            // どおりの順位を保存していた場合、子0件でも順位が一致
            // して着地と誤認し、成功を返してしまう。子0件が確定し
            // たら着地していないものとして、最新順を添えて競合と
            // して返す（親 UPDATE も順位ゲートで0行のため、この着
            // 手では何も書かれていない）。子の特定不能は前段で確認
            // 不能として返しているため、ここには到達しない。
            const queueInsertResult = results[queueInsertIndex] as
              | Array<{ id: number }>
              | undefined;
            let insertionLanded: boolean;
            if (Array.isArray(queueInsertResult)) {
              insertionLanded =
                queueInsertResult.length === insertPlan.changes.length;
            } else if (newId != null) {
              insertionLanded = true;
            } else {
              insertionLanded = false;
            }
            // 第6回再審査 高：事後検証へ渡すため、このブロックの
            // 外でも着地判定を保持する。
            insertLandedConfirmed = insertionLanded;
            if (!insertionLanded && subtaskNotCreated) {
              let latestIds = insertPlan.currentOrderedIds;
              try {
                latestIds = await readQueueOrderedIds(ctx);
              } catch {
                // 読み直せなければ計画時点の順番で返す。
              }
              throw new Error(
                `createSubtask: キューの順位が変わりました。最新の状態を読み直してから着手してください（現在のキューの順番: ${latestIds.join(", ")}）。サブタスクは作成していません`,
              );
            }
          }
          if (newId == null) {
            if (!subtaskNotCreated) {
              // バッチは確定済みなのに、作成したはずのサブタスクを
              // 特定できない（第14ラウンド指摘）：バッチが巻き戻っ
              // たとは言わず「確認不能」として返す。書き込みは成功
              // している可能性があるため「作成していない」とも言
              // わない（startWork の確認不能分岐と同じ扱い）。
              throw new Error(
                "createSubtask: 作成したサブタスクを特定できなかったため、作成が確定したか判断できません（確認不能です）。バッチは確定済みのため、サブタスクは作成されている可能性があります",
              );
            }
            // 再々審査 高2（2026-11-21）：前提ゲートで子が作られな
            // かった場合は、削除ではなく順位の前提崩壊として区別し
            // て競合エラーを返す（親の更新時刻も進んでいない）。
            if (keepPremiseRank != null) {
              let currentRank: number | null | undefined;
              try {
                const rowsNow = await db
                  .select({ rank: schema.items.rank })
                  .from(schema.items)
                  .where(eq(schema.items.id, args.item_id))
                  .limit(1);
                currentRank = rowsNow[0]?.rank ?? null;
              } catch {
                currentRank = undefined;
              }
              if (
                currentRank !== undefined &&
                currentRank !== keepPremiseRank
              ) {
                let latestIds = queuePlan.currentOrderedIds;
                try {
                  latestIds = await readQueueOrderedIds(ctx);
                } catch {
                  // 読み直せなければ計画時点の順番で返す。
                }
                throw new Error(
                  `createSubtask: キューの順位が変わりました。最新の状態を読み直してから着手してください（現在のキューの順番: ${latestIds.join(", ")}）。サブタスクは作成していません`,
                );
              }
            }
            // 第3回再審査 高1（2026-11-21）：順位なしの待避・復帰待ち
            // を根拠にした着手で、その根拠がバッチ直前に崩れた場合
            // も、順位の前提崩壊として区別して競合エラーを返す
            // （親の更新時刻も進んでいない）。
            if (
              nonePremiseBasis === "waiting" ||
              nonePremiseBasis === "restore"
            ) {
              if (
                await queueNonePremiseCollapsed(
                  ctx,
                  args.item_id,
                  nonePremiseBasis,
                )
              ) {
                let latestIds = queuePlan.currentOrderedIds;
                try {
                  latestIds = await readQueueOrderedIds(ctx);
                } catch {
                  // 読み直せなければ計画時点の順番で返す。
                }
                throw new Error(
                  `createSubtask: キューの順位が変わりました。最新の状態を読み直してから着手してください（現在のキューの順番: ${latestIds.join(", ")}）。サブタスクは作成していません`,
                );
              }
            }
            // 第13ラウンド指摘3：条件付き INSERT が0行だった場合は、
            // 書き込み時点で親案件が削除されていた可能性がある。
            // 親を読み直し、存在しなければその旨を正直に伝える
            // （読み直し自体が失敗したら従来のエラーを投げる）。
            let parentGone = false;
            try {
              const parentRows = await db
                .select({ id: schema.items.id })
                .from(schema.items)
                .where(eq(schema.items.id, args.item_id))
                .limit(1);
              parentGone = parentRows.length === 0;
            } catch {
              parentGone = false;
            }
            if (parentGone) {
              throw new Error(
                `createSubtask: item_id=${args.item_id} の案件が存在しません（書き込み時点で親案件が削除されていたため、サブタスクは作成していません）`,
              );
            }
            throw new Error("createSubtask: insert returned no rows");
          }
          // 着手の事後検証（指摘1、二重の安全網）：親の再オー
          // プン／順位付与はバッチ内の書き込み時点条件付き
          // UPDATE が既に書き込み時点の現在値で判定しているが、
          // 確定後の親の実状態も必ず読み直して検証する。不整合
          // （完了のまま／ステータスなしで順位なし）が残って
          // いたら条件付き UPDATE で修復を試み、それでも解消
          // しなければ作ったサブタスクを削除して着手自体を
          // 取り消す。
          const check = await ensureWorkStartParentConsistent(
            ctx,
            args.item_id,
            subtaskValues.startAt as string,
            now,
            args.mode,
            // 挿入による修復は、当初の計画が挿入だった場合だけに
            // 許す（2026-11-21、再々審査 高2）。
            // 第6回再審査 高：挿入の着地は直前の着地判定で
            // 確認済みの値をそのまま渡す。着地が確認できていない
            // 試行では従来どおり修復する。
            // 第8回再審査 高：ここへ到達した試行は作成した子の
            // 特定が済んでおり、着手バッチの確定は挿入の有無に
            // かかわらず確認できている。
            {
              allowInsertRepair: insertPlan != null,
              insertPlan,
              insertLandedConfirmed,
              startConfirmed: true,
            },
          );
          if (!check.consistent) {
            // 補償の削除は ID＋版トークン（第5ラウンド指摘2）：
            // 作成後に別操作が編集した行はトークンが変わって
            // いるため削除せず、その編集を残す。第6ラウンド
            // 指摘2：削除が実際に何行効いたかを確認し、0行
            // （版が進んでいて消せなかった）なら「作成して
            // いない」とは言わず、後続の版を保持した旨を正直
            // に伝える。第7ラウンド指摘2：0行の場合は行を ID
            // で読み直し、「後続の版が残っている（現況つき）」
            // と「別操作ですでに削除済み」を文面で区別する。
            // 第8ラウンド指摘2：削除と残存確認は対象別の結果を
            // 返す共有ヘルパー（deleteCreatedSubtaskGuarded、
            // throw しない）で行い、削除自体や読み直しで例外が
            // 出ても、取得済みの事実がエラー文面から落ちない
            // ようにする。確認できなかった場合は「確認不能」と
            // 明示し、対象の ID は必ず文面に残す。
            const outcome = await deleteCreatedSubtaskGuarded(
              ctx,
              newId,
              subtaskValues.writeToken,
            );
            if (outcome.kind === "deleted") {
              throw new Error(
                "createSubtask: 親案件が完了のまま着手を確定できませんでした（書き込み時点の状態が読み取りと競合しています）。サブタスクは作成していません",
              );
            }
            if (outcome.kind === "surviving") {
              const surviving = outcome.state;
              throw new Error(
                `createSubtask: 親案件が完了のまま着手を確定できませんでした（書き込み時点の状態が読み取りと競合しています）。作成したサブタスクはその後に別操作で編集されていたため削除せず、後続の版を保持しました（着手は確定していません。残存サブタスク: id=${surviving.id}、タイトル「${surviving.title}」、done=${surviving.done}、start_at=${surviving.start_at ?? "なし"}）`,
              );
            }
            if (outcome.kind === "gone") {
              throw new Error(
                "createSubtask: 親案件が完了のまま着手を確定できませんでした（書き込み時点の状態が読み取りと競合しています）。作成したサブタスクはすでに別操作で削除済みでした（着手は確定していません）",
              );
            }
            throw new Error(
              `createSubtask: 親案件が完了のまま着手を確定できませんでした（書き込み時点の状態が読み取りと競合しています）。補償の削除または残存確認が失敗したため、作成したサブタスク（id=${newId}）の状態は確認不能です: ${outcome.error}`,
            );
          }
          await expandItemToSubtasks(ctx, args.item_id);
          // item 139 subtask 1244：着手で作ったサブタスクが確認
          // だけ（waiting_role = 'confirmation'）で、残りも確認
          // だけなら、順位が付いたままキューに入らないよう対応
          // 待ちへ移す（移行先の状態でスナップショットを出すため、
          // 評価は再出力より先。条件外では no-op）。
          await moveItemToWaitingIfOnlyConfirmationsRemain(
            ctx,
            args.item_id,
          );
          // subtask 1316／1319：確認サブタスクの掲載結果は、保
          // 存の成否とは別の項目（waiting_surface）で返す。衝突
          // でも例外にはせず、保存後の更新処理も通常どおり通す
          // （レビュー指摘・高3）。
          const waitingSurface = await surfaceConfirmationSubtaskRequest(
            ctx,
            args.item_id,
            newId,
          );
          // subtask 1324（高1）：追加前の自動文面を渡し、従来方
          // 式の依頼文が追加後の確認集合へ追随するようにする。
          await refreshWaitingInstructionForConfirmationChange(ctx, args.item_id, {
            setText: await confirmationInstructionText(
              ctx,
              args.item_id,
              newId,
            ),
            targetTitle: null,
          });
          ctx.invalidateQueries();
          await refreshPrioritySnapshot(ctx);
          return { id: newId, waiting_surface: waitingSurface };
        }
      }
      // 第13ラウンド指摘3：通常作成経路も同じ条件付き INSERT に
      // 差し替え、1文のバッチとして実行する。書き込み時点で親が
      // 存在しなければ0行になるため、削除済みの案件IDでは親の
      // ない子は作られない。
      const normalResults = await runWorkBatch(ctx, [
        buildConditionalSubtaskInsert(),
      ]);
      const inserted = (
        normalResults[0] as Array<{ id: number }> | undefined
      )?.[0];
      if (!inserted) {
        // 0行は書き込み時点で親が存在しなかった可能性が高い。
        // 親を読み直して区別し、存在しなければその旨を伝える
        // （読み直し自体が失敗したら従来のエラーを投げる）。
        let parentGone = false;
        try {
          const parentRows = await db
            .select({ id: schema.items.id })
            .from(schema.items)
            .where(eq(schema.items.id, args.item_id))
            .limit(1);
          parentGone = parentRows.length === 0;
        } catch {
          parentGone = false;
        }
        if (parentGone) {
          throw new Error(
            `createSubtask: item_id=${args.item_id} の案件が存在しません（サブタスクは作成していません）`,
          );
        }
        throw new Error("createSubtask: insert returned no rows");
      }
      // サブタスクがメインより伸びたら、メインの期間も伸ばす。
      await expandItemToSubtasks(ctx, args.item_id);
      // item 139 subtask 1244：通常作成で確認サブタスクを追加し、
      // 残りが確認だけになった案件は、順位付きのままキューに残さ
      // ず対応待ちへ移す（item 205 が実例：確認サブタスクの追加
      // だけで確認だけになったのに順位が付いたままだった）。
      await moveItemToWaitingIfOnlyConfirmationsRemain(ctx, args.item_id);
      // subtask 1316／1319：掲載結果は応答の別項目で返す（高3）。
      const waitingSurface = await surfaceConfirmationSubtaskRequest(
        ctx,
        args.item_id,
        inserted.id,
      );
      // subtask 1324（高1）：追加前の自動文面で依頼文を追随させる。
      await refreshWaitingInstructionForConfirmationChange(ctx, args.item_id, {
        setText: await confirmationInstructionText(
          ctx,
          args.item_id,
          inserted.id,
        ),
        targetTitle: null,
      });
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { id: inserted.id, waiting_surface: waitingSurface };
    },
  }),

  startWork: defineAction({
    description:
      "作業開始の単一入口（2026-11-18、自動キュー入り）： サブタスク作成+開始記録+活動文設定に加え、案件の自動キュー入り／完了案件の再オープンを、1つのDBバッチで原子的に確定させる。クライアントや外部からの作業開始もこの経路（および同じヘルパーを使う createSubtask / updateSubtask の開始遷移）を通る。規則： (1) 順位は着手モード（mode）で決まる（2026-11-21、着手2モード化で規則を冒頭に集約。旧来の「順位なしは末尾に追加」は廃止）： mode=\"front\" は、順位なし案件を先頭から連続する作業中案件の直後へ挿入して着手する（作業中案件がなければ1位）。挿入は順位・固定フラグ・作業中の顔ぶれ・対象のステータスと待避状態を書き込み時点で照合し、挿入と開始記録が同じバッチでそろった場合だけ確定する。固定順位のため挿入できなければ末尾に入れず、開始自体を拒否する（開始記録は書かない）。mode=\"keep\" は順位あり案件の順位維持専用で、順位なし案件には使えない。順位なし案件で mode 未指定の場合は末尾へ自動登録せず failed_stage=queue_start のエラーを返し、順位の競合時は current_ordered_ids に最新順を載せる。expected_ordered_ids を渡すと、挿入前に現在のキュー順と照合する。(2) 例外（順位に触らない着手）： 順位あり案件は mode の値によらず現在の順位を維持して開始でき、mode なしでも従来どおり開始できる。対応待ち・結果待ち（待避中）と順位の復帰待ち（restore_pending）の案件で開始しても、ステータス・順位・確認依頼ID（waiting_request_id）は一切変えず、勝手にキューへも入れない。(3) 完了案件で開始したら「再開して開始」を単一操作にする： ステータスを再オープン（null）し、サブタスク作成と開始記録を同じバッチで確定させる（順位は (1) の計画に従う。どれか1つだけ成功した中間状態は作らない）。親案件への UPDATE は順位に一切触らず、再オープンの要否は UPDATE 文の中の CASE 式が書き込み時点の現在値から判定する（書き込み時点で status が完了の場合だけ再オープン）ので、読み取りの後に付いた確認依頼を古い読み取りで上書きすることはない（createSubtask / updateSubtask の開始遷移も同じ条件付き UPDATE と同じ着手計画を使う）。(4) サブタスクは `people` を担当に、`title`、任意の `est_minutes`、done=false、start_at=サーバーの現在時刻（Asia/Tokyo、秒精度）で作られ、案件は既存の作業中条件（開始済み・未完了サブタスクあり）を即座に満たす。(5) 活動文は `activity`（省略時は title）を item_id リンク付きで設定する。バッチが失敗したら全体が巻き戻る。(6) 着手の確定後は親案件を読み直して検証する（二重の安全網）： 「完了のまま」または「ステータスなしで順位なしのまま」の不整合が残っていたら、条件付き UPDATE と着手モードでの計画の立て直しで修復を試み（keep の前提が崩れていたら本人の変更を保持して修復不能とする）、それでも解消しなければ着手自体を取り消して失敗を返す。取り消し（補償処理）は条件付き（2026-11-18 第4ラウンド指摘2＋第5ラウンド指摘2）： 作成したサブタスクの削除と活動文の復元・削除は、値の一致に加えて「版トークン（write_token）がこの着手のものと一致する行」だけを対象にする。着手は作成したサブタスクと設定した活動文に一意なトークンを保存し、対象行への後続の書き込みはDBトリガーがトークンを別値へ自動更新するため、作成後に編集されたサブタスクや、別操作が同じ文面・同じリンクで書き直した活動文は、値が一致しても補償対象にならない。取り消し処理自体が失敗した場合は成功に見せず、failed_stage=start_work_rollback で失敗として返す。第6ラウンド指摘2：補償の各削除・復元が実際に効いた行数を確認し、版が進んでいて0行だった対象については「削除した／復元した」とは言わず、後続の版を保持した旨を rollback に正直に返す。第7ラウンド指摘2：補償が0行だった対象は ID（活動文は担当者名）で読み直し、行が残っていればその ID と現況（サブタスクはタイトル・done・start_at、活動文は文面・案件リンク）を subtask_state / activity_state に載せて返し（サブタスクが残った場合は subtask_id にも null ではなく残存行の ID を返す）、行がすでに削除されていれば rollback の文面で「すでに削除済み」と明示するので、0行の2つの理由が応答で区別できる。第8ラウンド指摘1：活動文の更新にも、読み取り時点の版トークン（write_token）の CAS 条件を付ける。読み取りの後に別操作が活動文を更新していたら更新は0行になり（バッチ結果の .returning() で検出する）、別操作の版は上書きされない。その場合は作成したサブタスクだけを版トークン照合つきで取り消し、活動文を含む全てを読み直して着手全体を再試行する（上限3回、サブタスク側の CAS 再試行と同じ水準。超えたら競合として失敗を返す）。バッチ自体が例外で失敗した場合も、活動文の版が読み取りから変わっていた場合だけ競合として再試行する。再試行時の復元元スナップショットは読み直し後の版（割り込んだ編集を含む状態）になるため、補償が復元するのは常に実際に上書きした版であり、着手前に入った活動文の編集が補償で失われることはない。第8ラウンド指摘2：補償は対象（サブタスク／活動文）ごとに独立して実行し結果を保持する。後段の対象で例外が出ても、先に取得済みの残存情報（subtask_id / subtask_state / activity_state）は失敗応答にそのまま載せ、例外で確認できなかった対象だけを新しい応答フィールド subtask_state_unknown / activity_state_unknown = true で「確認不能」と示す（どちらも通常は false）。結果は常に何が起きたかを返す： 成功時は ok=true で subtask_id / start_at / activity / reopened（再オープンしたか）/ rank（開始後の順位、付けなかった場合は null）/ status（開始後のステータス）、失敗時は ok=false で failed_stage / error / rollback を埋める。第9ラウンド指摘1：着手バッチの文順は「活動文→親→サブタスク」とし、親 UPDATE の WHERE に「活動文の行がこの試行の版トークンを保持していること」の EXISTS 条件を付ける。活動文の CAS が0行だった試行では親 UPDATE も0行になるため、再試行を打ち切って着手が最終的に失敗しても、親のステータス・順位・更新時刻に一切の痕跡が残らない（サブタスク作成は従来どおり、版トークン照合つきの補償削除で試行内に取り消す）。第9ラウンド指摘2：活動文の着地判定は3値（着地確定／CAS不成立／確認不能）で扱う。バッチ結果から更新行数が取得できない場合、読み直してこの試行のトークンが残っている場合だけ着地確定とし、トークンが残っていない／行が無い／読み取りが失敗した場合は「CAS成功直後に別操作が活動文を更新した」可能性と区別できないため CAS 不成立とはせず、activity_state_unknown=true の確認不能として返す。この場合、成功したかもしれない着手は巻き戻さない（作成したサブタスクを削除せず、再試行もしない）。第10ラウンド指摘1：サブタスク作成も、親 UPDATE と同じ「活動文の行がこの試行の版トークンを保持していること」の EXISTS ゲートを持つ条件付き INSERT（INSERT ... SELECT ... WHERE EXISTS）に替えた。第9ラウンドまでは子の INSERT だけが無条件で、活動文 CAS が0行の試行でも子だけは作業中として確定し、補償削除までの間に別操作から読め、先に子が編集されて版が進むと補償が削除を見送ってその状態が残った。今は CAS 不成立の試行では親も子も一切書き込まれず、バッチ結果が空配列で返れば「子は作られていない」ことが確定するため、cas_failed 分岐は取り消し無しで再試行に回る（取り消し側の分岐は結果が部分的にしか取れなかった場合の安全網として残す）。第10ラウンド指摘3：バッチ結果から子の id が取れなかった場合の代替検索は、案件・タイトル・秒単位の開始時刻ではなく、この試行の版トークンで引く（トークンは試行ごとに一意で作成行に保存されるため、同じ秒に同じタイトルで別の着手が走っていても取り違えない）。それでも特定できなければ、バッチは確定済みである以上「全体が巻き戻る」とは言わず、subtask_state_unknown=true の確認不能として返す（巻き戻しも取り消しもしない）。第10ラウンド指摘2：活動文の新規作成はすべての経路で固有の版トークンを付ける（setActivity の作成にも付け、既存の NULL は migration 0035 が固有値で補った）。以前は setActivity の作成だけがトークン NULL で、startWork が NULL の活動文を読んだ後に別操作が削除→再作成すると新しい行も NULL になり、古い試行の CAS（IS NULL）が新しい行に通って上書きできてしまった。Comparison record fields (2026-11-19, 検証タブ統計改善): the optional `work_type` (作業種別, free string), `initial_route` (最初に割り当てた経路: 直接/サブエージェント/ブラウザ/ぴーたん), `alt_routes` (他に使えた経路, an array of route names — stored deduplicated as a JSON array string) and `difficulty` (難度: 通常/難しい) are stored on the created subtask as given; all are optional and stay unrecorded (null) when omitted. 第12ラウンド指摘1：着手バッチの親 UPDATE と子の条件付き INSERT の書き込み条件に、活動文トークンの EXISTS ゲートに加えて「親案件が存在すること」の EXISTS ゲートも合成した（batchGate）。従来は親の存在が書き込み時点の条件に入っておらず、親の読取直後・バッチ実行前に deleteItem が完了すると、活動文 CAS は通り、親 UPDATE は0行になり、子の INSERT は活動文トークンだけを見るため、親のない子が作られてしまった。書き込み時点で親が存在しなければ親も子も書き込まれないため、親のない子は作られない（deleteItem 側も親と子を1つのバッチで一括削除する形に変更済み）。第12ラウンド指摘2：活動文の着地判定の読み直しフォールバック（バッチ結果から行数が取れなかった場合）で、読み直し自体は成功したがトークンが一致しなかった場合でも、この試行のサブタスクが特定できていれば「着地確定」として扱い、通常どおり親の事後検証へ進める。子の条件付き INSERT が通ったこと自体が、同じバッチ内で活動文のトークン条件（EXISTS ゲート）を通った証拠であり、トークンの不一致は CAS 成功直後に別操作が活動文を更新したことで説明できるためである。読み直し自体が失敗した場合と、子が特定できていない場合は従来どおり確認不能のまま（守りは弱めない）。第13ラウンド指摘1：活動文の書き込み（既存行 UPDATE の CAS・新規行の INSERT）にも親の存在条件を付けた。従来は活動文だけが無条件で、親の事前読み取り後に deleteItem が完了すると、親も子も0行なのに削除済み案件を指す活動文だけが確定してしまった。今は既存行 UPDATE の WHERE に親の存在の EXISTS を追加し、新規作成も子の条件付き INSERT と同じ方式に替えたため、書き込み時点で親が存在しなければ全書き込みが見送られる。バッチ結果で子が作られていないことが確定した場合は親を読み直し、存在しなければ CAS 競合として再試行せず failed_stage=item_check で「案件は削除済みです」と返す（読み直しが例外で失敗した場合は親が存在するものとして従来の判定に進める）。第13ラウンド指摘2：活動文の着地判定フォールバックの順序を入れ替え、先に子の特定結果を使う。subtaskId が特定できていれば活動文を読み直さずに着地確定とし（子の条件付き INSERT が通ったこと自体が、同じバッチ内で活動文のトークン条件を通った証拠であるため）、読み直しは子が特定できない場合にのみ行う（トークン一致で着地確定、それ以外と読み直しの例外は従来どおり確認不能で、守りは弱めない）。再審査指摘3（2026-11-19）：`people` が「、」区切りの複数名の場合、活動文は結合文字列を名前として保存せず、名前ごとに割り当て（名前×案件ID）の行へ分けて保存する（CAS・ゲート・補償も名前ごとに適用し、ゲートは全員の行がこの試行のトークンを保持していることの AND）。これにより各人のカードの「自動表示に戻す」（主担当名×案件IDでの setActivity 削除）が、その割り当てに保存された活動文を確実に消せる。サブタスクの people は従来どおり結合文字列のまま記録する。再々審査指摘1（2026-11-19）：複数名の試行では活動文の書き込みは名前ごとに独立した文のため、一部の名前だけ CAS が通ると、ゲートが親・子を止めてもその名前の行は上書きされたままバッチが確定し得た（着手が最終的に失敗しても上書きが残り、応答は「一度も上書きしていません」と実態と食い違っていた）。今は CAS 不成立の試行を再試行に回す前に、この試行で着地した活動文をすべて版トークン照合つきで試行前の状態へ巻き戻し（既存行は読み取り時点のスナップショットへ復元、新規作成は削除）、巻き戻しが効かなかった名前（後続の版が残った／確認不能）があれば記録して、最終失敗の応答で activity_state／activity_state_unknown とともに「上書きが残った／試行前の文面に戻っていない」旨を正直に返す。再々審査指摘3：people の分割は、画面の担当パース（splitPeople）が受け付ける「、」と「・」の両区切りに対応する。審査4回目指摘1（2026-11-19）：バッチ結果が部分的にしか取れなかった場合の扱いを改めた。サブタスクが作られていないことが確定している試行（子の INSERT 結果が空配列、または0行が確定した更新がありゲート不成立が確定する場合）では、個別の活動文の更新結果が欠けていても「確認不能」とはせず CAS 不成立として扱い、着地した可能性のある活動文をすべて巻き戻し対象にする（restoreLandedActivityWrites は0行が確定した名前だけを対象外とし、結果が欠けた名前は版トークン照合つき補償の対象に含める。補償はこの試行が実際に上書きした行にだけ効く）。「確認不能」で諦めるのは、サブタスク作成の成否自体が分からない場合に限る。審査4回目指摘2：試行をまたいで記録した活動文の状態（巻き戻し切れなかった上書き／確認不能）は、後続の試行が早期のエラー終了を含むどの経路で final を返しても、応答へ必ず引き継ぐ（withActivityRestoreIssue：応答自身の現況を優先し、記録は欠けた分だけを補い、rollback 文面にも一文を足す）。従来は再試行を使い切った経路でしか反映されず、後続試行が別エラーで終わると先行試行の上書きが残っていても activity_state_unknown=false で返っていた。審査5回目指摘1（2026-11-19）：試行をまたいだ活動文の記録を、最初の記録で固定せず、最も悪い状態が勝つ形で累積させる（現況は読み直しの新しい方へ差し替え、確認不能は一度立ったら落とさない。applied／gone は先行試行の記録を消す根拠にならないため記録を変えない）。従来は1回目の試行の記録が残り続け、2回目の試行で上書きとその巻き戻し失敗が起きても、最終応答は1回目の文面を現況として activity_state_unknown=false で返していた。審査5回目指摘2：バッチ結果が欠けた名前について、巻き戻し（版トークン照合つき補償）が0行で既存行が残った場合は、その行が「この試行が上書きした後に別操作が書き直した」ものか「この試行は一度も上書きしていない」ものか判別できないため、上書きを断定せず判別不能（unknown）として返す（activityOutcomeForUnknownLanding）。更新結果が取れている名前と新規作成のみの名前は従来どおりの解釈。審査6回目指摘（2026-11-19）：試行をまたいだ活動文の記録で、後続の試行が「行が削除済み（gone）」と確認した結果を現況の最新観測として扱い、先行試行が記録した文面を空へ上書きするようにした（削除済みの文面を最終応答の activity_state に現存として載せない。再試行を使い切った応答の注記も、現況が削除済みと確認できている場合はその旨に分けた）。あわせて確認不能（unknown）が新たに立った場合は、それより前の観測を現況として断定せず観測を無効化する（stateKnown=false。現況は null で返し、確認不能である旨だけを伝える）。その後に確認済みの観測（surviving／gone）が来れば現況はその観測へ差し替わる（確認不能フラグは落とさない）。事後検証の取り消し経路でも補償結果を記録へ流して観測を一元化し、引き継ぎ（withActivityRestoreIssue）は応答自身が確認不能を返している場合に現況の引き継ぎを行わない。審査7回目指摘1（2026-11-19）：試行をまたいだ活動文の記録を割り当て（担当者名×案件ID）単位で分離し、名前ごとに最新の観測だけを保持するようにした。従来は全名分を1件へ統合してから記録していたため、ある担当者の復元成功（applied）が別担当者の削除確認（gone）を消し、削除済みの文面が最終応答に現存として残ることがあった。応答の activity_state は、対象担当者について最後に確認できた現況（割り当てごとの最新観測）と一致させる。審査7回目指摘2：gone（削除確認）の記録は、その割り当ての行をこの着手が実際に上書きし、その行が消えたことを補償で確認できた場合に限る。巻き戻し対象が空（更新結果が0行で確定した名前だけの試行など、この着手が一度も書き込んでいない場合）は削除確認として扱わず、空の結果集合から削除確認を合成しない（mergeActivityOutcomes の空集合も gone ではなく「上書きは残っていない」として扱う）。審査8回目指摘1（2026-11-19）：同じ担当者の後続試行で復元が成功（applied）したら、その割り当ての現況記録を、復元で確定した新しい文面（既存行が無かった場合は「行は存在しない」）で上書きするようにした。従来は applied が記録を変えなかったため、先行試行で記録した古い文面が現況として残り続け、後続試行が新しい文面を読み直してその文面へ復元しても最終応答は1回目の文面を返し、試行間に削除されたケースではDBに存在しない文面が返ることもあった。現況の差し替えは先行試行の記録がある割り当てに限る（記録自体と確認不能フラグは落とさない）。審査8回目指摘2：更新結果が欠けた名前については、巻き戻しの結果が行の不在（gone）でも、その行が「この試行が上書きした後に別操作で削除された」のか「上書きが着地する前に別操作で削除されていた（更新は実際には0行）」のか判別できないため、行の不在だけを根拠に上書き後の削除と断定せず、判別不能（unknown）として扱う（activityOutcomeForUnknownLanding で surviving と gone の両方を unknown へ解釈替えする。更新結果が取れている名前の gone は従来どおり削除確認）。審査9回目指摘1（2026-11-19）：最終試行で更新結果が明示的に0行だった名前は、その試行では補償の対象から外れるため、先行試行が記録した現況がそのまま最終応答へ残っていた（試行の間に別操作で削除された割り当てについて、DBに存在しない文面を activity_state_unknown=false で現況として返した）。今は0行が確定した名前について、その割り当ての現在の行を読み直した観測（行が無ければ gone、あればその文面、読み直しが例外なら unknown）を、先行試行の記録がある割り当てに限り記録へ反映する（observeZeroRowActivityStates。観測は記録の現況を差し替えるだけで、記録が無い割り当てに新規の記録は作らない）。これにより、0行が確定した名前については先行試行の古い観測が現況として残らず、更新結果が欠けた場合の判別不能（unknown）とも区別される。審査9回目指摘2：事後検証の取り消しなど、複数名の補償結果から応答の代表文面を作る経路では、一部の割り当てで削除確認（gone）が出ても、代表に選ばれた復元成功の文面だけが返り、削除が文面に反映されなかった。今は代表が gone 自体の場合を除き、一部でも gone があれば「一部の活動文はすでに別操作で削除済みでした」の一文を足して、割り当てごとの結果を文面へ集約する（appendPartialGoneNote。試行をまたいだ記録の引き継ぎ文と再試行を使い切った応答の注記でも、要約に削除確認が混ざる場合は同じ一文を足す）。着手モードの規則は冒頭の規則 (1)(2) に集約した。第4回再審査 高1（2026-11-21）：着手バッチの文順を「活動文→挿入→子→親」へ変えた。完了案件の再オープンで migration 0048 の自動掃除が順位を外し、子の順位ゲートが外れる事故を根本で防ぐため（子が先にあれば掃除の条件は成立しない）。親 UPDATE は子の直後に置き、子の証明ゲート（直前の文＝子の INSERT の changes()）で子が書けた試行でだけ親が進む。成功判定は今回の子IDが必須で、子が書けない場合は親・順位・活動文も確定しない。",
    request: z.object({
      item_id: z.number().int().positive(),
      people: z.string().min(1),
      title: z.string().min(1),
      est_minutes: z.number().positive().optional(),
      steps: stepPlan.optional(),
      activity: z.string().min(1).optional(),
      // 比較のための着手時記録（2026-11-19、検証タブ統計改善）：すべて
      // 任意で、未指定なら未記録（null）のまま作成する。alt_routes は
      // 経路名の配列で受け、重複を除いて JSON 配列文字列で保存する。
      work_type: z.string().nullable().optional(),
      initial_route: routeEnum.nullable().optional(),
      alt_routes: z.array(routeEnum).nullable().optional(),
      difficulty: difficultyEnum.nullable().optional(),
      waiting_role: waitingRoleEnum.nullable().optional(),
      // 着手モード（2026-11-21、着手2モード化）：順位なし案件への
      // 着手では必須。front＝先頭側（作業中ブロックの直後）へ入れ
      // て着手、keep＝順位を維持して着手（順位あり案件専用）。順位
      // なし案件で未指定なら、末尾へ自動登録せずエラーで返す。順
      // 位あり・対応待ち・結果待ち・復帰待ちの案件では無視され、
      // 従来どおり開始できる。
      mode: queueStartModeEnum.optional(),
      // 挿入前の照合（任意）：呼び出し側が見ているキューの順番。
      // 挿入が要る着手で現在の順番と一致しなければ、最新順を
      // current_ordered_ids に載せて競合として返す。
      expected_ordered_ids: z
        .array(z.number().int().positive())
        .optional(),
    }),
    response: startWorkResponse,
    privileged: [privileged.writePrioritySnapshot],
    async handler(
      ctx,
      args,
    ): Promise<z.infer<typeof startWorkResponse>> {
      const db = ctx.db<typeof schema>();
      const estimate = args.est_minutes == null
        ? await estimateAtStart(db, args.initial_route, args.work_type, Date.now())
        : { minutes: args.est_minutes, source: "manual" as const };
      const activityText = args.activity ?? args.title;
      // 複数名の分割（2026-11-19、再審査指摘3）：people が「みゅー
      // ちゃん、ぴーたん」のような複数名の場合、活動文は結合文字列
      // 全体を1人の名前として保存せず、名前ごとに割り当て（名前×
      // 案件ID）の行へ分けて保存する。結合名のまま保存すると、その
      // 行はクライアント側で主担当名のキーに寄せて表示される一方、
      // カードの「自動表示に戻す」は主担当名×案件IDで削除を依頼す
      // るため対象行に一致せず、消せないまま残ってしまった。サブ
      // タスクの people 自体は従来どおり結合文字列のままにする
      // （担当の記録としては複数名が正しい）。区切りは画面の担当
      // パース（クライアントの splitPeople）が受け付ける「、」と
      // 「・」の両方（2026-11-19、再々審査指摘3(a)：従来は「、」だけ
      // で、「・」区切りは分割されず結合名のまま保存されていた）。
      // 空白は除き、重複は1つにまとめる。分割できなければ元の文字
      // 列をそのまま1名として扱う。
      const peopleNames: string[] = [];
      for (const part of args.people.split(/[、・]/)) {
        const t = part.trim();
        if (t.length > 0 && !peopleNames.includes(t)) peopleNames.push(t);
      }
      if (peopleNames.length === 0) peopleNames.push(args.people);
      // 応答用の活動文現況：名前ごとに（名前×案件ID）で読み、最初に
      // 見つかった割り当ての現況を返す。応答の activity_state は
      // 1件分しか載せられないため、複数名では代表1件で報告する
      // （読み取りに失敗した名前があれば unknown=true も併せて返す）。
      const readFirstActivityState = async (): Promise<{
        state: z.infer<typeof survivingActivityStateShape> | null;
        unknown: boolean;
      }> => {
        let unknown = false;
        for (const name of peopleNames) {
          try {
            const st = await readSurvivingActivityState(
              ctx,
              name,
              args.item_id,
            );
            if (st) return { state: st, unknown: false };
          } catch {
            unknown = true;
          }
        }
        return { state: null, unknown };
      };
      const fail = (
        patch: Partial<z.infer<typeof startWorkResponse>>,
      ): z.infer<typeof startWorkResponse> => ({
        ok: false,
        lessons: [],
        subtask_id: null,
        item_id: args.item_id,
        people: args.people,
        start_at: null,
        activity: null,
        activity_item_id: null,
        error: null,
        failed_stage: null,
        rollback: null,
        reopened: false,
        rank: null,
        status: null,
        subtask_state: null,
        activity_state: null,
        subtask_state_unknown: false,
        activity_state_unknown: false,
        current_ordered_ids: null,
        ...patch,
      });
      const errText = (e: unknown) =>
        e instanceof Error ? e.message : String(e);

      // 着手の1試行の結果：final はそのまま返す応答（成功・失敗とも）、
      // conflict は「活動文の版が読み取りから進んでいた」ため、作成した
      // サブタスクを取り消し済みの状態で読み直しからやり直せることを
      // 示す（第8ラウンド指摘1）。
      type StartAttempt =
        | {
            kind: "final";
            response: z.infer<typeof startWorkResponse>;
            activityDeletionReported?: boolean;
          }
        | { kind: "conflict" };
      const finalFail = ({
        activityDeletionReported = false,
        ...patch
      }: Partial<z.infer<typeof startWorkResponse>> & {
        activityDeletionReported?: boolean;
      }): StartAttempt => ({
        kind: "final",
        response: fail(patch),
        activityDeletionReported,
      });

      // 初回試行で読んだ案件ステータス（再試行をまたいだ reopened の
      // 判定用：再試行では親が既に再オープン済みのため、試行内の読み
      // だけでは「この呼び出しが再オープンしたか」を判定できない）。
      let initialStatus: ItemRow["status"] | undefined;
      let lastStatus: z.infer<typeof statusEnum> | null = null;
      let lastRank: number | null = null;
      // 最後の試行が順位挿入の競合で終わった場合の最新順（2026-11-21、
      // 着手2モード化）：試行ごとに計画の前に null へ戻し、挿入競合
      // の戻りでのみ最新順を入れる。再試行を使い切った場合は、活動文
      // 競合の汎用文面ではなく順位競合として最新順つきで返す。
      let lastQueueConflictIds: number[] | null = null;
      // 最初の試行で下した着手の判定（2026-11-21、再々審査 高1・高2）：
      // 再試行は読み直しからやり直すが、当初の判定の前提が崩れたら
      // 判定自体を切り替えない。具体的には、当初「挿入」と判定した
      // 着手の対象が別操作で順位ありになっていたら、この呼び出しの
      // 挿入は成立していないものとして全体を競合で失敗させる（別操
      // 作が作った順位に便乗して成功にしない）。当初「順位維持」と
      // 判定した着手（順位あり案件）の対象から順位が外れていたら、
      // 挿入へ切り替えず競合で失敗させる。第4回再審査 高2
      // （2026-11-21）：順位なしの待避・復帰待ちを根拠にした着手
      // についても、その根拠（basis）を最初の試行で記録し、再試行
      // で照合する。待避だけが解除されて挿入へ切り替わるのを防ぐ。
      let firstPlanShape: {
        kind: QueueStartPlan["kind"];
        ranked: boolean;
        basis: QueueStartPremiseBasis;
      } | null = null;
      // 部分的に着地した活動文の巻き戻しの記録（2026-11-19、再々審査
      // 指摘1）：CAS 不成立の試行で着地した活動文を巻き戻した結果、
      // 後続の版が残った（surviving）／確認できなかった（unknown）
      // 名前があった場合に、その事実を試行をまたいで保持する。最終
      // 的に着手が失敗したときの応答は、この記録がある限り「活動文
      // は一度も上書きしていません」とは言わず、上書きが残った旨と
      // 現況（または確認不能）を正直に返す。記録は消さない（後続の
      // 試行で全名の巻き戻しが効いても、先行試行で失われた試行前の
      // 文面は戻らないため）。着手が成功すれば活動文は正しい最終状
      // 態になるので、この記録は失敗応答でだけ使う。
      // 記録は割り当て（担当者名×案件ID。案件IDはこの呼び出し内で
      // 固定）単位で分離して保持する（2026-11-19、審査7回目指摘
      // 1）：従来は全名分を1件へ統合（mergeActivityOutcomes）して
      // から記録していたため、ある担当者の復元成功（applied）が別
      // 担当者の削除確認（gone）を消してしまい、削除済みの文面が
      // 最終応答に現存として残ることがあった。今は名前ごとに最新
      // の観測だけを保持し、ある割り当ての観測が別割り当ての観測
      // を上書きすることはない。
      // 割り当てごとの現況（state）は「その割り当てについて最後に
      // 確認できた現況」だけを保持する（審査6回目指摘）：stateKnown
      // は state が確認済みの観測（surviving の読み直し、または
      // gone＝行が存在しないことの確認）であることを示し、確認不能
      // （unknown）が新たに立った時点で false になり、それより前
      // の観測はその割り当ての現況として断定しない（state も null
      // に戻す）。確認不能は一度立ったら落とさない（審査5回目指摘
      // 1）。applied（その割り当ての上書きは残っていないことが確
      // 定）は、先行試行の記録がある場合に限り、その割り当ての現
      // 況だけを復元で確定した状態へ差し替える（審査8回目指摘
      // 1）：先行試行で残った上書きの「有無」と確認不能は、別試行
      // の巻き戻しが効いても解消しない（記録自体と unknown フラ
      // グは残す）が、現況の文面は同じ担当者の新しい確認済み観測
      // が常に優先する。
      // gone（削除確認）として記録するのは、その割り当ての行をこ
      // の着手が実際に上書きし、その行が消えたことを補償で確認で
      // きた場合だけ（審査7回目指摘2）：巻き戻し対象が空（更新結
      // 果が0行で確定した名前は補償対象から外れ、結果集合が空な
      // ら記録自体を残さない）場合は、削除確認として扱わない。
      // 観測による現況の差し替え（2026-11-19、審査9回目指摘1）：
      // 更新結果が明示的に0行だった名前は補償の対象から外れるた
      // め、そのままでは先行試行の観測が最終応答まで残ってしまう
      // （試行の間に削除された割り当ての文面が現況として返る）。
      // そこで、0行が確定した名前については読み直した現在の状態
      // を「観測」（observation）として記録へ反映し、その割り当
      // ての現況だけを最新化する。観測は削除確認の合成ではない：
      // 先行試行の記録がある割り当てについてだけ現況を差し替え、
      // 記録が無い割り当てには記録を作らない（その割り当てについ
      // てこの着手の上書きが残った事実は無いため）。
      // 保持はホルダー経由にする（代入がすべてクロージャ内で起きる
      // ため、素の let では TS の制御フロー解析が「常に null」に
      // 狭めてしまう）。
      type ActivityRestoreRecord = {
        state: z.infer<typeof survivingActivityStateShape> | null;
        stateKnown: boolean;
        unknown: boolean;
      };
      const activityRestoreIssue: {
        byName: Map<string, ActivityRestoreRecord>;
      } = { byName: new Map() };
      const noteActivityRestoreOutcomes = (
        entries: NamedActivityOutcome[],
      ): void => {
        // 割り当て単位の累積（2026-11-19、審査7回目指摘1）：結果は
        // 名前ごとに、その割り当ての記録だけへ反映する。統合
        // （mergeActivityOutcomes）してから記録することはしない：
        // 統合の代表（surviving／applied）が別割り当ての gone
        // （削除確認）を消してしまうため。割り当てごとの意味は従
        // 来どおり：surviving は現況の最新観測として差し替え、
        // gone は現況を空へ上書き（審査6回目指摘：削除済みの文面
        // を現存として載せない）、unknown はその割り当ての観測を
        // 無効化し（state=null・stateKnown=false。古い観測を現況
        // として断定しない）、確認不能は一度立ったら落とさない
        // （審査5回目指摘1）。applied は、先行試行の記録がある割
        // り当てについてだけ、現況を復元で確定した状態
        // （appliedState）へ差し替える（審査8回目指摘1）。
        // 結果が空の呼び出しは記録を変えない（審査7回目指摘2）：
        // 巻き戻し対象が空＝この着手が一度も書き込んでいない場合
        // に、空の結果集合から削除確認を合成しない。
        for (const entry of entries) {
          const { name, outcome } = entry;
          const prev = activityRestoreIssue.byName.get(name);
          if (outcome.kind === "applied") {
            // 後続試行でその割り当て自身の復元が成功したら、現況記
            // 録を復元で確定した新しい文面で上書きする（2026-11-19、
            // 審査8回目指摘1）：従来は applied を「記録を変えない」
            // として扱っていたため、先行試行が記録した古い文面
            // （surviving の観測）が残り続け、後続試行が新しい文面
            // を読み直してその文面へ復元しても、最終応答は1回目の
            // 文面を現況として返していた（試行間に別操作で削除さ
            // れたケースでは、DBに存在しない文面が返ることもあっ
            // た）。補償が効いた時点で、その割り当ての現況は復元
            // 先スナップショット（既存行が無かった場合は「行は存
            // 在しない」）に確定しているため、それを最新観測とし
            // て記録する。ただし記録の更新は、先行試行の記録が既
            // にある割り当てに限る：記録が無い割り当てについては
            // この試行自身の結果を応答が直接伝えるため、新規に記
            // 録を作ると引き継ぎ（withActivityRestoreIssue）が応
            // 答の現況を二重に埋めてしまう。確認不能フラグは従来
            // どおり落とさない。
            if (prev && entry.appliedState !== undefined) {
              activityRestoreIssue.byName.set(name, {
                state: entry.appliedState,
                stateKnown: true,
                unknown: prev.unknown,
              });
            }
          } else if (outcome.kind === "surviving") {
            activityRestoreIssue.byName.set(name, {
              state: outcome.state,
              stateKnown: true,
              unknown: prev?.unknown ?? false,
            });
          } else if (outcome.kind === "gone") {
            activityRestoreIssue.byName.set(name, {
              state: null,
              stateKnown: true,
              unknown: prev?.unknown ?? false,
            });
          } else if (outcome.kind === "unknown") {
            activityRestoreIssue.byName.set(name, {
              state: null,
              stateKnown: false,
              unknown: true,
            });
          }
        }
      };

      // 先行試行の記録だけを現在の行で更新する。更新0行やバッチ例外
      // の観測だけで、着手による上書きの記録は作らない。
      const refreshRecordedActivityStates = async (
        names: readonly string[],
      ): Promise<void> => {
        const entries: NamedActivityOutcome[] = [];
        for (const name of names) {
          if (!activityRestoreIssue.byName.has(name)) continue;
          try {
            const current = await readSurvivingActivityState(
              ctx,
              name,
              args.item_id,
            );
            entries.push({
              name,
              outcome: current
                ? { kind: "surviving", state: current }
                : { kind: "gone" },
            });
          } catch (e) {
            entries.push({
              name,
              outcome: { kind: "unknown", error: compensationErrText(e) },
            });
          }
        }
        noteActivityRestoreOutcomes(entries);
      };

      // 記録全体の要約（2026-11-19、審査7回目指摘1）：失敗応答に載
      // せる代表の現況と確認不能フラグを、割り当てごとの記録から
      // 導く。代表の現況（state）は、確認済みの観測（stateKnown）
      // を持ち文面が残っている割り当てのうち、peopleNames の順で
      // 最初のものの state（その割り当てについて最後に確認できた
      // 現況そのもの）。削除確認だけの割り当てや、観測が無効化さ
      // れた割り当ての文面が代表に混ざることはない。unknown は立
      // っている割り当てが1つでもあれば true。anyGone は削除確認
      // 済みの割り当てがあるかを示す。
      const summarizeActivityRestoreIssue = (): {
        hasRecord: boolean;
        state: z.infer<typeof survivingActivityStateShape> | null;
        unknown: boolean;
        anyGone: boolean;
      } => {
        let state: z.infer<typeof survivingActivityStateShape> | null =
          null;
        let unknown = false;
        let anyGone = false;
        for (const name of peopleNames) {
          const rec = activityRestoreIssue.byName.get(name);
          if (!rec) continue;
          if (rec.unknown) unknown = true;
          if (rec.stateKnown && rec.state != null && state == null) {
            state = rec.state;
          }
          if (rec.stateKnown && rec.state == null) anyGone = true;
        }
        return {
          hasRecord: activityRestoreIssue.byName.size > 0,
          state,
          unknown,
          anyGone,
        };
      };

      // 試行をまたいだ活動文の記録の引き継ぎ（2026-11-19、審査
      // 4回目指摘2）：先行する試行で巻き戻し切れなかった活動文の
      // 記録（activityRestoreIssue）は、後続の試行がどの経路で
      // 終了しても失敗応答へ必ず引き継ぐ。従来はこの記録を反映
      // するのは再試行を使い切った経路だけで、後続の試行が早期の
      // エラー（読み取り失敗・バッチ例外など）で final を返すと、
      // 先行試行の上書きが残っているのに応答は activity_state=
      // null・activity_state_unknown=false の初期値のままになり、
      // 記録が応答から消えていた。ここでは応答自身が持っている
      // 活動文の現況・確認不能フラグを優先し、記録は欠けている分
      // だけを補う（現況が null なら記録の現況を入れ、確認不能は
      // 記録側が true なら立てる）。あわせて rollback 文面にも引
      // き継ぎの一文を足し、フラグと文面が食い違わないようにする。
      // 成功応答には付けない（成功時は活動文が正しい最終状態に
      // なっているため、過去の試行の巻き戻し失敗は利用者に残る
      // 問題ではない）。
      // 審査6回目指摘（2026-11-19）：現況の引き継ぎは、応答自身が
      // 確認不能（activity_state_unknown=true）を返している場合は
      // 行わない。その試行では記録の観測より後に確認できない出来
      // 事が起きているため、記録の文面を現況として載せると古い観
      // 測の断定になる。記録側の現況が「削除済み（gone）」の場合
      // は state 自体が null で保持されているため、削除済みの文
      // 面が引き継がれることもない（noteActivityRestoreOutcomes
      // の観測 semantics と対）。
      const activityDeletionNote =
        "一部の活動文はすでに別操作で削除済みで、現在は存在しません";

      const withActivityRestoreIssue = (
        response: z.infer<typeof startWorkResponse>,
        activityDeletionReported = false,
      ): z.infer<typeof startWorkResponse> => {
        // 記録は割り当て単位で保持されているため、引き継ぐ現況は
        // 要約（summarizeActivityRestoreIssue）から取る（2026-11-19、
        // 審査7回目指摘1）。要約の state は割り当てごとの最新観測
        // そのもので、削除確認済み・観測無効化済みの割り当ての文面
        // は混ざらない。
        const issue = summarizeActivityRestoreIssue();
        if (!issue.hasRecord || response.ok) return response;
        const merged = { ...response };
        let carried = false;
        if (
          merged.activity_state == null &&
          issue.state != null &&
          !merged.activity_state_unknown
        ) {
          merged.activity_state = issue.state;
          carried = true;
        }
        if (issue.unknown && !merged.activity_state_unknown) {
          merged.activity_state_unknown = true;
          carried = true;
        }
        const notes: string[] = [];
        if (carried) {
          notes.push(
            issue.unknown
              ? "なお、先行する試行の活動文の一部は巻き戻しを確認できておらず、上書きが残っている可能性があります（試行が上書きしたかどうか自体を判別できないものを含みます）"
              : "なお、先行する試行で上書きした活動文の一部は試行前の文面に戻っておらず、上書きが残っています（現在の文面は後続の編集のものです）",
          );
        }
        // 削除の確認は割り当てごとの事実なので、別の割り当てが
        // 確認不能でも伝える。この試行の文面に含まれる場合は重ねない。
        if (issue.anyGone && !activityDeletionReported) {
          notes.push(activityDeletionNote);
        }
        if (notes.length > 0) {
          const note = notes.join("。");
          merged.rollback =
            merged.rollback == null ? note : `${merged.rollback}。${note}`;
        }
        return merged;
      };

      const attemptStart = async (): Promise<StartAttempt> => {
        // 1. 案件の存在確認。無ければ何も作らずに失敗を返す。完了案件は
        // 以前は入口で拒否していたが、再開フロー（下記）に置き換えた
        // ため、ここでは拒否しない。
        const itemRows = await db
          .select()
          .from(schema.items)
          .where(eq(schema.items.id, args.item_id))
          .limit(1);
        const itemRow = itemRows[0];
        if (!itemRow) {
          return finalFail({
            error: `startWork: item_id=${args.item_id} の案件が存在しません`,
            failed_stage: "item_check",
            rollback:
              "何も作成していないため巻き戻し不要（サブタスク・活動文とも未変更）",
          });
        }
        if (initialStatus === undefined) initialStatus = itemRow.status;
        lastStatus = itemRow.status ?? null;
        lastRank = itemRow.rank ?? null;

        // 当初の判定の前提崩壊チェック（2026-11-21、再々審査 高1・
        // 高2）：2回目以降の試行で、最初の試行の判定前提（挿入対象
        // が順位なし／順位維持の対象が順位あり）が別操作で崩れて
        // いたら、判定を切り替えずに競合として失敗を返す。まだこ
        // の試行では何も書いていない。
        if (firstPlanShape !== null) {
          // 第4回再審査 高2（2026-11-21）：waiting／restore の根拠も
          // 再試行で照合する。初回計画が待避・復帰待ちを根拠に順位な
          // しの着手を計画し、バッチ直前に待避だけが解除されていた場
          // 合、初回の書き込みは新しいゲートで止まるが、従来は再試行
          // で根拠の変化を検出できず、挿入計画へ切り替えて着手に成功
          // した。根拠が崩れていたら、順位の前提崩壊と同じく競合で
          // 失敗させる。読み直しが失敗した場合は崩壊なしとして扱う
          // （queueNonePremiseCollapsed と同じ考え方）。なお逆方向
          // （挿入計画→再試行で待避になった場合）は basis が null の
          // ため発火せず、従来どおり待避のまま順位を付けずに着手する。
          let basisCollapsed = false;
          if (
            firstPlanShape.basis === "waiting" ||
            firstPlanShape.basis === "restore"
          ) {
            basisCollapsed = await queueNonePremiseCollapsed(
              ctx,
              args.item_id,
              firstPlanShape.basis,
            );
          }
          const premiseCollapsed =
            (firstPlanShape.kind === "insert" && itemRow.rank != null) ||
            (firstPlanShape.ranked && itemRow.rank == null) ||
            basisCollapsed;
          if (premiseCollapsed) {
            let currentIds: number[] | null = null;
            try {
              currentIds = await readQueueOrderedIds(ctx);
            } catch {
              currentIds = null;
            }
            return finalFail({
              error: `startWork: ${rankConflictError}（着手の前提だった順位の状態が別の操作で変わったため、当初の判定のままでは開始できません）`,
              failed_stage: "queue_start",
              rollback:
                "当初の判定（挿入／順位維持）の前提が崩れたため、判定を切り替えずに着手を中止しました。この試行では順位・親案件・サブタスク・活動文のいずれも書き込んでいません",
              status: itemRow.status ?? null,
              rank: itemRow.rank ?? null,
              current_ordered_ids: currentIds,
            });
          }
        }

        // 着手の順位計画（2026-11-21、着手2モード化）：書き込みの
        // 前に計画（queueStart.ts）を通す。順位なし案件で mode 未
        // 指定・keep 指定・固定で挿入不可の場合は、ここで失敗とし
        // て返し、開始記録は一切書かない。挿入が要る場合は、呼び
        // 出し側の expected_ordered_ids と現在の順番を照合し、食い
        // 違っていれば最新順を載せて競合として返す。計画の読み取
        // り自体が失敗した場合も、まだ何も書いていないので失敗と
        // して返す。
        lastQueueConflictIds = null;
        let queuePlan: QueueStartPlan;
        let queueRestorePending = false;
        try {
          const planned = await planQueueStartForItem(
            ctx,
            itemRow,
            args.mode,
          );
          queuePlan = planned.plan;
          queueRestorePending = planned.restorePending;
        } catch (e) {
          return finalFail({
            error: `startWork: 着手の順位計画の読み取りに失敗しました: ${errText(e)}`,
            failed_stage: "queue_start",
            rollback:
              "まだ何も書いていないため巻き戻し不要（サブタスク・活動文・案件とも未変更）",
            status: itemRow.status ?? null,
            rank: itemRow.rank ?? null,
          });
        }
        if (queuePlan.kind === "error") {
          return finalFail({
            error: `startWork: ${queuePlan.error}`,
            failed_stage: "queue_start",
            rollback:
              "順位の変更もサブタスクの作成もしていません（開始は記録していません）",
            status: itemRow.status ?? null,
            rank: itemRow.rank ?? null,
            current_ordered_ids: queuePlan.currentOrderedIds,
          });
        }
        // 第5回再審査 高3：再試行では、計画を立て直した時点でも
        // 当初の根拠が生きているかを照合する。冒頭の崩壊チェック
        // と計画の読み取りの間に根拠が解消された場合、従来は新し
        // い計画（front 挿入）へ切り替わって着手が成功してしまっ
        // た。根拠が変わっていたら、当初の判定を保持して競合と
        // して失敗させる（前提は計画だけでなく、この後の書き込
        // み条件＝前提ゲートまで当初の根拠で引き継ぐ）。
        if (
          firstPlanShape !== null &&
          (firstPlanShape.basis === "waiting" ||
            firstPlanShape.basis === "restore") &&
          queueStartPremiseBasis(
            itemRow.rank,
            itemRow.status,
            queueRestorePending,
          ) !== firstPlanShape.basis
        ) {
          let currentIds: number[] | null = null;
          try {
            currentIds = await readQueueOrderedIds(ctx);
          } catch {
            currentIds = null;
          }
          return finalFail({
            error: `startWork: ${rankConflictError}（着手の前提だった待避・復帰待ちの状態が別の操作で変わったため、当初の判定のままでは開始できません）`,
            failed_stage: "queue_start",
            rollback:
              "当初の判定（待避・復帰待ちを根拠に順位を付けない着手）の前提が崩れたため、挿入計画へ切り替えずに着手を中止しました。この試行では順位・親案件・サブタスク・活動文のいずれも書き込んでいません",
            status: itemRow.status ?? null,
            rank: itemRow.rank ?? null,
            current_ordered_ids: currentIds,
          });
        }
        // 最初の試行の判定を記録する（再試行での前提崩壊チェック用。
        // 2026-11-21、再々審査 高1・高2）。第4回再審査 高2：待避・
        // 復帰待ちの根拠（basis）も一緒に記録する。
        if (firstPlanShape === null) {
          firstPlanShape = {
            kind: queuePlan.kind,
            ranked: itemRow.rank != null,
            basis: queueStartPremiseBasis(
              itemRow.rank,
              itemRow.status,
              queueRestorePending,
            ),
          };
        }
        if (queuePlan.kind === "insert" && args.expected_ordered_ids) {
          const expectedIds = args.expected_ordered_ids;
          const currentIds = queuePlan.currentOrderedIds;
          if (
            expectedIds.length !== currentIds.length ||
            expectedIds.some((id, i) => id !== currentIds[i])
          ) {
            return finalFail({
              error: `startWork: ${rankConflictError}`,
              failed_stage: "queue_start",
              rollback:
                "順位の変更もサブタスクの作成もしていません（開始は記録していません）",
              status: itemRow.status ?? null,
              rank: itemRow.rank ?? null,
              current_ordered_ids: currentIds,
            });
          }
        }

        // 活動文の既存行・兄弟サブタスク数を読む（順位の採番は書き込み
        // 文の中で行うため、最大順位はここでは読まない）。活動文は版
        // トークンも含めて読む（第8ラウンド指摘1：書き込み時の CAS
        // 照合と、補償の復元元スナップショットの版を揃えるため）。
        // 取得自体が失敗したら、まだ何も書いていないのでそのまま失敗。
        // 割り当て単位の分離（2026-11-19、指摘2）＋複数名の分割
        // （再審査指摘3）：活動文の既存行は名前ごとに（名前×案件ID）
        // で読む。着手が上書きするのは、この案件に対する各担当者の
        // 行だけ。同じ人の他案件の行や汎用行は読みも書きもしない
        // （prevActivities は各割り当ての行の版だけを指す）。
        const prevActivities = new Map<
          string,
          {
            activity: string;
            itemId: number | null;
            writeToken: string | null;
          } | null
        >();
        let siblingCount: number;
        try {
          for (const name of peopleNames) {
            const prevRows = await db
              .select({
                activity: schema.peopleActivities.activity,
                itemId: schema.peopleActivities.itemId,
                writeToken: schema.peopleActivities.writeToken,
              })
              .from(schema.peopleActivities)
              .where(
                and(
                  eq(schema.peopleActivities.name, name),
                  eq(schema.peopleActivities.itemId, args.item_id),
                ),
              )
              .limit(1);
            prevActivities.set(name, prevRows[0] ?? null);
          }
          const siblings = await db
            .select({ id: schema.subtasks.id })
            .from(schema.subtasks)
            .where(eq(schema.subtasks.itemId, args.item_id));
          siblingCount = siblings.length;
        } catch (e) {
          return finalFail({
            error: `startWork: 開始前の読み取りに失敗しました: ${errText(e)}`,
            failed_stage: "item_check",
            rollback:
              "まだ何も書いていないため巻き戻し不要（サブタスク・活動文・案件とも未変更）",
            status: itemRow.status ?? null,
            rank: itemRow.rank ?? null,
          });
        }

        // 2. 案件側の状態変更（再オープン／末尾順位／期間拡張）は、
        // バッチ内の書き込み時点条件付き UPDATE
        // （buildWorkStartBatchItemUpdate）が書き込み時点の現在値
        // から判定する（指摘1）。読み取り時点の想定は応答の初期値
        // にだけ使い、確定後に事後検証の実状態で上書きする。
        const now = new Date();
        const startAt = tokyoNowNaive(now);
        // 版トークン（第5ラウンド指摘2）：この試行が作るサブタスクと
        // 設定する活動文に保存し、補償は「このトークンのままの行」
        // だけを対象にするための識別子。試行ごとに新規発行する。
        const startToken = newWriteToken();
        const { reopened, rank: preRank } = buildWorkStartItemPatch(
          itemRow,
          startAt,
          now,
        );
        // 順位を付けた場合は、確定後に実値を読み直して返す（採番は
        // 書き込み文の中で行われるため、事前には数値が決まらない）。
        let nextRank = preRank;
        let nextStatus = reopened ? null : (itemRow.status ?? null);

        // 3. 活動文設定・案件の条件付き UPDATE・サブタスク作成を
        // 1つのDBバッチで確定させる。途中で失敗したら全体が巻き
        // 戻る。親 UPDATE は SET 内の CASE が書き込み時点の現在値
        // で再オープン／順位付与を判定するため、読み取りの後に
        // 順位を外されたり確認依頼が付いたりしても、古い読み取り
        // で上書きせず、順位なしのまま着手が確定することもない。
        // 活動文の UPDATE には読み取り時点の版トークンの CAS 条件を
        // 付ける（第8ラウンド指摘1）：読み取りの後に別操作が活動文
        // を更新していたら（トークンはトリガーで必ず進む）、この
        // UPDATE は0行になり、別操作の版を上書きしない。0行は
        // バッチ結果の .returning() で検出し、着手全体を読み直し
        // から再試行する。これにより、補償の復元元スナップショット
        // （prevActivities）は「実際に上書きした版」と必ず揃う。
        // 文の実行順は「活動文 → 子 → 親」とし、子 INSERT には
        // 追加の書き込み時点条件として「活動文の行がこの試行
        // の版トークンを保持していること」の EXISTS を付ける
        // （第9ラウンド指摘1。第4回再審査 高1（2026-11-21）で
        // 文順を「活動文→挿入→親→子」から「活動文→挿入→子→親」
        // へ変えた。親 UPDATE は子の直後に置き、子の証明ゲートで
        // 子が書けた試行でだけ親が進む）。活動文の CAS が0行だった
        // 試行ではその時点でトークンは活動文の行に載っていないため
        // 子 INSERT も親 UPDATE も0行になり、再オープン・末尾採番・
        // 更新時刻の前進といった親への痕跡は、再試行を打ち切って着手
        // が最終的に失敗しても一切残らない。CAS が通った試行では
        // 従来どおり、親の再オープン／採番・子の作成・活動文の
        // 更新が一括で確定する。
        // 第10ラウンド指摘1：サブタスク作成にも同じ EXISTS ゲート
        // を付ける。第9ラウンドまでは子の INSERT だけが無条件で、
        // CAS 不成立の試行でも子だけは作業中として確定してしまい、
        // 補償削除までの間に別操作から読め、先に子が編集されて版
        // が進むと補償が削除を見送ってその状態が残った。INSERT を
        // 「活動文の行がこの試行のトークンを保持している場合だけ
        // 行を選ぶ INSERT ... SELECT ... WHERE EXISTS」に替えた
        // ことで、CAS 不成立の試行では親も子も一切書き込まれない
        // （補償は事後検証で不整合が残った場合の安全網としてだけ
        // 残る）。
        // 第12ラウンド指摘1：親 UPDATE と子の条件付き INSERT の
        // 書き込み条件に、活動文トークンの EXISTS ゲートに加えて
        // 「親案件が存在すること」の EXISTS ゲートも合成する
        // （batchGate）。従来は親の存在が書き込み時点の条件に入って
        // おらず、親を読んだ後・バッチ実行前に deleteItem が完了
        // すると、活動文 CAS は通り、親 UPDATE は0行になり、子の
        // INSERT は活動文トークンだけを見るため、親のない子が作ら
        // れてしまった。書き込み時点で親が存在しなければ親も子も
        // 書き込まれないため、親のない子は作られない（deleteItem
        // 側も親と子を1つのバッチで一括削除する形に変更済み）。
        // 第13ラウンド指摘1：先頭の活動文の書き込み（既存行 UPDATE
        // の CAS・新規行の INSERT）にも親の存在条件を付ける。従来
        // は活動文だけが無条件で、親の事前読み取り後に deleteItem
        // が完了すると、親 UPDATE・子 INSERT は batchGate で0行に
        // なるのに、削除済み案件を指す活動文だけが確定してしまっ
        // た。今は既存行 UPDATE の WHERE に parentExistsGate を
        // 追加条件として加え、新規作成も子の条件付き INSERT と
        // 同じ方式（INSERT ... SELECT ... WHERE parentExistsGate）
        // に替えたため、書き込み時点で親が存在しなければ活動文も
        // 含め全書き込みが見送られる。バッチ結果で子が作られてい
        // ないことが確定した場合は親を読み直し、存在しなければ
        // CAS 競合として再試行せず「案件は削除済み」として失敗を
        // 返す（後段の結果判定を参照）。
        // ゲート（再審査指摘3で複数名対応）：名前ごとの EXISTS の
        // AND。全員の行がこの試行の版トークンを保持している場合だ
        // け親・子を書き込む（1人でも CAS が外れた試行では、親も子
        // も一切書き込まれない）。1名の場合は従来と同一の SQL。
        const activityGateFor = (name: string) =>
          sql`EXISTS (SELECT 1 FROM ${schema.peopleActivities} WHERE ${schema.peopleActivities.name} = ${name} AND ${schema.peopleActivities.writeToken} = ${startToken})`;
        const activityGate = sql.join(
          peopleNames.map(activityGateFor),
          sql` AND `,
        );
        const parentExistsGate = sql`EXISTS (SELECT 1 FROM ${schema.items} WHERE ${schema.items.id} = ${args.item_id})`;
        const batchGate = sql`${activityGate} AND ${parentExistsGate}`;
        // 着手2モード化（2026-11-21）：順位挿入が要る試行では、親
        // UPDATE と子の INSERT のゲートに順位ゲート（挿入成立後の
        // 順位スナップショット全体の照合）を合成する。
        // 挿入文自体は活動文ゲートを条件に含めるため、活動文 CAS
        // が外れた試行では挿入も着地せず、順位だけが先に動くこと
        // はない。挿入文は活動文の書き込みの後・子の INSERT の前
        // に置く（文順：活動文→挿入→子→親）。
        // 再々審査 高1・高2（2026-11-21）：ゲートを親用と子用に分け、
        // 挿入の証明と順位維持の前提も書き込み時点で照合する。
        // - 子用（subtaskBatchGate）：挿入が要る試行では、順位ゲート
        //   に加えて「挿入文が計画どおりの行数を書き換えたこと」
        //   （queueInsertProofGate、直前の文＝挿入文の changes()）
        //   を条件にする。別操作が先に同じ順位状態を作っていた場
        //   合、挿入は0行で証明が立たず、子は書かれない。
        // - 親用（parentBatchGate）：子が実際に1行書かれたこと
        //   （queueChildWroteGate、直前の文＝子の INSERT の
        //   changes()）も条件にし、挿入→子→親の連鎖を証明する。
        //   第4回再審査 高1（2026-11-21）で文順を変えたのは、完了
        //   案件の再オープンで migration 0048 の自動掃除が順位を
        //   外し、子の順位ゲートが外れる事故を根本で防ぐため（子が
        //   先にあれば掃除の条件は成立しない）。子が書けなければ
        //   親も書かれない。
        // - 順位維持の試行（計画時点で順位あり）では、前提ゲート
        //   （queueKeepPremiseGate：対象が計画時点の順位のまま）を
        //   親・子の両方に付け、バッチ直前に順位を外されたら親の
        //   開始日時・更新時刻も子の作成も一切書かれないようにする。
        // - 第3回再審査 高1・中1（2026-11-21）：順位なしの待避・
        //   復帰待ちを根拠にした着手にも、同じ前提ゲートを付ける。
        //   活動文の書き込み（更新・新規作成）にも、順位維持の前
        //   提ゲートと挿入計画の前提条件を適用する。活動文は挿入文
        //   より先に書かれるため、挿入文の着地証明（changes()）は
        //   使えず、前提条件そのものを条件へ入れる。失敗した試行
        //   では活動文も含め何も書かれない形にする。
        const insertPlan =
          queuePlan.kind === "insert" ? queuePlan : null;
        const rankGate = insertPlan
          ? queueInsertLandedGate(insertPlan)
          : null;
        const premiseGate = queueStartPremiseGate(
          args.item_id,
          itemRow.rank,
          itemRow.status,
          queueRestorePending,
        );
        const activityPremiseParts: Array<ReturnType<typeof sql>> = [];
        if (premiseGate) activityPremiseParts.push(premiseGate);
        if (insertPlan) {
          activityPremiseParts.push(queueInsertPreconditionSql(insertPlan));
        }
        const activityWriteGate =
          activityPremiseParts.length > 0
            ? sql.join(activityPremiseParts, sql` AND `)
            : null;
        const parentBatchGate = sql`${batchGate}${rankGate ? sql` AND ${rankGate}` : sql``} AND ${queueChildWroteGate()}${premiseGate ? sql` AND ${premiseGate}` : sql``}`;
        const subtaskBatchGate = sql`${batchGate}${rankGate ? sql` AND ${rankGate}` : sql``}${insertPlan ? sql` AND ${queueInsertProofGate(insertPlan)}` : sql``}${premiseGate ? sql` AND ${premiseGate}` : sql``}`;
        const statements: BatchItem<"sqlite">[] = [];
        // 既存行の更新（CAS）を行った名前→文の位置。着地判定は
        // この名前分の結果だけを見る（新規作成はゲート経由で判定
        // する。従来は activityUpdateIndex 単一だった）。
        const activityUpdateIndexByName = new Map<string, number>();
        // 新規作成（条件付き INSERT）を行った名前→文の位置（第5回
        // 向け指摘5）：INSERT の結果（0行かどうか）を補償処理の判定
        // に使うため、更新と同じく名前ごとに結果を引けるようにする。
        const activityInsertIndexByName = new Map<string, number>();
        // 第13ラウンド指摘1：活動文の新規作成も無条件 INSERT から、
        // 子の条件付き INSERT と同じ方式の条件付き INSERT に替え
        // る（書き込み時点で親案件が存在する場合だけ行が作られ
        // る）。列は名前で明示し、updated_at は timestamp_ms なの
        // で数値（ミリ秒）で渡す。文の順序（活動文→挿入→子→親）は
        // 変えない（複数名では活動文の文が名前の数だけ並ぶ）。
        const activityInsertColumns = sql.join(
          [
            schema.peopleActivities.name,
            schema.peopleActivities.activity,
            schema.peopleActivities.itemId,
            schema.peopleActivities.writeToken,
            schema.peopleActivities.updatedAt,
          ].map((col) => sql.identifier(col.name)),
          sql`, `,
        );
        for (const name of peopleNames) {
          const prev = prevActivities.get(name) ?? null;
          if (prev) {
            activityUpdateIndexByName.set(name, statements.length);
            statements.push(
              db
                .update(schema.peopleActivities)
                .set({
                  activity: activityText,
                  itemId: args.item_id,
                  writeToken: startToken,
                  updatedAt: now,
                })
                .where(
                  and(
                    eq(schema.peopleActivities.name, name),
                    // 割り当て単位の分離（2026-11-19、指摘2）：更新
                    // 対象はこの案件の割り当て行だけに限定する
                    // （トークン照合と併せて、他案件の行は決して
                    // 巻き込まない）。
                    eq(schema.peopleActivities.itemId, args.item_id),
                    prev.writeToken == null
                      ? isNull(schema.peopleActivities.writeToken)
                      : eq(
                          schema.peopleActivities.writeToken,
                          prev.writeToken,
                        ),
                    // 第13ラウンド指摘1：書き込み時点で親案件が存在
                    // することも条件に加える（親が削除済みなら活動
                    // 文も更新しない）。
                    parentExistsGate,
                    // 第3回再審査 高1・中1（2026-11-21）：順位維持
                    // の前提ゲートと挿入計画の前提条件も条件に加え
                    // る。根拠が崩れた試行では活動文も更新しない。
                    ...(activityWriteGate ? [activityWriteGate] : []),
                  ),
                )
                .returning({ name: schema.peopleActivities.name }),
            );
          } else {
            activityInsertIndexByName.set(name, statements.length);
            statements.push(
              db.all(sql`
                INSERT INTO ${schema.peopleActivities} (${activityInsertColumns})
                SELECT
                  ${name},
                  ${activityText},
                  ${args.item_id},
                  ${startToken},
                  ${now.getTime()}
                WHERE ${parentExistsGate}${activityWriteGate ? sql` AND ${activityWriteGate}` : sql``}
              `),
            );
          }
        }
        if (queuePlan.kind === "insert") {
          statements.push(
            buildQueueInsertStatement(ctx, queuePlan, activityGate),
          );
        }
        // 第4回再審査 高1（2026-11-21）：子の INSERT を親 UPDATE
        // より先に置く。旧順（活動文→挿入→親→子）では、親の再オー
        // プンで migration 0048 の自動掃除が順位を外し、子の順位ゲー
        // トが外れて子が作られないのに親の再オープンと開始日時・更新
        // 時刻・活動文だけが残った。子が先にあれば掃除の条件は成立
        // せず、子が書けなければ親 UPDATE も子の証明ゲートで0行に
        // なる。文順は活動文→挿入→子→親。
        const insertIndex = statements.length;
        // サブタスク作成は INSERT ... SELECT ... WHERE EXISTS の
        // 条件付き INSERT（第10ラウンド指摘1）：活動文の行がこの
        // 試行の版トークンを保持している場合だけ行が作られる。
        // バッチ内の文は順に実行されるため、先行する活動文の書き
        // 込みが CAS で0行だった試行では、この時点で活動文の行は
        // トークンを保持しておらず、子は1行も作られない（親
        // UPDATE の EXISTS ゲートと同じ条件・同じ効果）。CAS が
        // 通った試行（既存行の更新・新規作成とも）では活動文の行
        // がトークンを保持しているため、従来どおり子が作られる。
        // 第12ラウンド指摘1：WHERE は親 UPDATE と同じ batchGate
        // （活動文トークン AND 親の存在）で、書き込み時点で親が
        // 削除されていれば子は作られない。
        // 列は名前で明示し（位置依存にしない）、作成した行の id
        // は RETURNING で受け取る。省略した列（attempts /
        // worked_seconds / is_returned 等）は DB の既定値が入り、
        // 従来の .values() 挿入と同じ行になる。
        const nowMs = now.getTime();
        // 列リストと RETURNING は修飾なしの識別子で書く（列オブ
        // ジェクトをそのまま埋めると "subtasks"."item_id" の修飾形
        // になり、INSERT の列リストでは構文エラーになるため、
        // 列名だけを sql.identifier で埋める）。
        const insertColumns = sql.join(
          [
            schema.subtasks.itemId,
            schema.subtasks.title,
            schema.subtasks.people,
            schema.subtasks.estMinutes,
            schema.subtasks.estSource,
            schema.subtasks.workType,
            schema.subtasks.initialRoute,
            schema.subtasks.altRoutes,
            schema.subtasks.difficulty,
            schema.subtasks.waitingRole,
            // 宿題の初期値（item 139 subtask 1019）：案件側の
            // homework_default を副問い合わせで引き継ぐ（作成時点
            // で親が存在することはバッチのゲートが保証する）。
            // homework_ready_at はここでは入れず、読み取り側の
            // 導出（作成時刻＝開始時刻）に委ねる。
            schema.subtasks.isHomework,
            schema.subtasks.done,
            schema.subtasks.startAt,
            // 時間目安の起点（2026-11-19、subtask 508）：startWork
            // は実績（progress_pct）を記録しないため、従来は起点が
            // 立たず開始直後のバーが動かなかった。開始遷移の規則に
            // 合わせ、起点＝開始時刻で作る。
            schema.subtasks.progressAnchorAt,
            schema.subtasks.writeToken,
            schema.subtasks.sortOrder,
            schema.subtasks.createdAt,
            schema.subtasks.updatedAt,
            schema.subtasks.contentUpdatedAt,
          ].map((col) => sql.identifier(col.name)),
          sql`, `,
        );
        statements.push(
          db.all(sql`
            INSERT INTO ${schema.subtasks} (${insertColumns})
            SELECT
              ${args.item_id},
              ${args.title},
              ${args.people},
              ${estimate.minutes},
              ${estimate.source},
              ${args.work_type ?? null},
              ${args.initial_route ?? null},
              ${encodeAltRoutes(args.alt_routes)},
              ${args.difficulty ?? null},
              ${args.waiting_role ?? null},
              (SELECT ${schema.items.homeworkDefault} FROM ${schema.items} WHERE ${schema.items.id} = ${args.item_id}),
              0,
              ${startAt},
              ${startAt},
              ${startToken},
              ${siblingCount},
              ${nowMs},
              ${nowMs},
              ${nowMs}
            WHERE ${subtaskBatchGate}
            RETURNING ${sql.identifier(schema.subtasks.id.name)}
          `),
        );
        // 親 UPDATE は子の直後に置く（第4回再審査 高1）。子の証明ゲー
        // ト（直前の文＝子の INSERT の changes()）で、子が書けた試行
        // でだけ親が進む。
        statements.push(
          buildWorkStartBatchItemUpdate(
            ctx,
            itemRow,
            startAt,
            now,
            parentBatchGate,
          ),
        );

        if (args.steps) {
          statements.push(db.all(insertStepPlan(
            sql`target.write_token = ${startToken} AND target.item_id = ${args.item_id}`,
            args.steps, nowMs, false,
          )));
        }

        let subtaskId: number | null = null;
        let results: unknown[];
        try {
          results = await runWorkBatch(ctx, statements);
        } catch (e) {
          // バッチは原子的で、失敗時は全体が巻き戻っている。活動文の
          // 版が読み取り時点から変わっていた場合（別操作が先に活動文
          // を作ったための一意制約違反など）は競合として再試行し、
          // 変わっていなければ従来どおりのバッチ失敗として返す
          // （第8ラウンド指摘1）。
          let activityChanged = false;
          try {
            // 複数名対応（再審査指摘3）：名前ごとに読み取り時点の版と
            // 比較し、1人でも変わっていれば競合として扱う。
            for (const name of peopleNames) {
              const prev = prevActivities.get(name) ?? null;
              const nowRows = await db
                .select({
                  writeToken: schema.peopleActivities.writeToken,
                })
                .from(schema.peopleActivities)
                .where(
                  and(
                    eq(schema.peopleActivities.name, name),
                    eq(schema.peopleActivities.itemId, args.item_id),
                  ),
                )
                .limit(1);
              const nowRow = nowRows[0] ?? null;
              if (
                (prev == null) !== (nowRow == null) ||
                (prev != null &&
                  nowRow != null &&
                  prev.writeToken !== (nowRow.writeToken ?? null))
              ) {
                activityChanged = true;
                break;
              }
            }
          } catch {
            activityChanged = false;
          }
          // バッチが例外で終わると更新行数は得られない。先行試行
          // で記録した割り当ては、削除や変更を反映してから終了する。
          await refreshRecordedActivityStates(peopleNames);
          if (activityChanged) return { kind: "conflict" };
          return finalFail({
            error: `startWork: 作業開始の書き込みに失敗しました: ${errText(e)}`,
            failed_stage: "start_work_batch",
            rollback:
              "単一のDBバッチで書き込むため、失敗時は全体が巻き戻ります（再オープン・順位付与・サブタスク・活動文のどれか1つだけが残ることはありません）",
            status: itemRow.status ?? null,
            rank: itemRow.rank ?? null,
          });
        }
        // 作成したサブタスクの特定（第10ラウンド指摘1・指摘3）。
        // 条件付き INSERT の結果は3通りに分かれる：
        // - id が返った → その行がこの試行の子。
        // - 空配列が返った → ゲート不成立（活動文の CAS が0行）で
        //   子は作られていないことが確定している
        //   （subtaskNotCreated）。この場合は後の CAS 判定で再試行
        //   に回すため、ここでは失敗にしない。活動文の更新結果が
        //   空配列で取れている場合も、ゲートの条件は同じ文・同じ
        //   トークンなので、子が作られていないことが確定する。
        // - 結果自体が取れなかった → 版トークンで引き直す。
        //   トークンは試行ごとに一意で作成行に保存されるため、
        //   同じ秒に同じタイトルで別の着手が走っていても、その
        //   行と取り違えることはない（第10ラウンド指摘3。従来の
        //   代替検索は案件・タイトル・秒単位の開始時刻で最新行を
        //   選んでおり、別の試行の子を拾い得た）。
        // 既存行の更新（CAS）を行った名前ごとのバッチ結果（複数名
        // 対応、再審査指摘3）。更新しなかった名前（新規作成のみ）は
        // ここには入らない。
        const actResults = new Map<
          string,
          Array<{ name: string }> | undefined
        >();
        for (const [name, idx] of activityUpdateIndexByName) {
          actResults.set(
            name,
            results[idx] as Array<{ name: string }> | undefined,
          );
        }
        // 新規作成（条件付き INSERT）の名前ごとのバッチ結果。
        const actInsertResults = new Map<
          string,
          Array<{ name: string }> | undefined
        >();
        for (const [name, idx] of activityInsertIndexByName) {
          actInsertResults.set(
            name,
            results[idx] as Array<{ name: string }> | undefined,
          );
        }
        const insertResult = results[insertIndex] as
          | Array<{ id: number }>
          | undefined;
        let subtaskNotCreated = false;
        if (Array.isArray(insertResult)) {
          if (insertResult.length > 0) {
            subtaskId = insertResult[0]?.id ?? null;
          } else {
            subtaskNotCreated = true;
          }
        }
        if (
          !subtaskNotCreated &&
          [...actResults.values()].some(
            (r) => Array.isArray(r) && r.length === 0,
          )
        ) {
          // 更新した名前のうち1人でも0行なら、その名前の行はこの
          // 試行のトークンを保持しておらず、ゲート不成立で子は作ら
          // れていないことが確定する（ゲートは全員分の AND）。
          subtaskNotCreated = true;
        }
        if (subtaskId == null && !subtaskNotCreated) {
          try {
            const found = await db
              .select({ id: schema.subtasks.id })
              .from(schema.subtasks)
              .where(
                and(
                  eq(schema.subtasks.itemId, args.item_id),
                  eq(schema.subtasks.writeToken, startToken),
                ),
              )
              .orderBy(desc(schema.subtasks.id))
              .limit(1);
            subtaskId = found[0]?.id ?? null;
          } catch {
            subtaskId = null;
          }
        }
        if (subtaskId == null && subtaskNotCreated) {
          // 第13ラウンド指摘1：子が作られていないことが確定した
          // 試行では、親案件を読み直す。第13ラウンドで活動文の
          // 書き込みにも親の存在条件が付いたため、書き込み時点で
          // 親が存在しなければ活動文・親・子の全書き込みが見送ら
          // れてこの状態になる。その場合は CAS 競合として再試行
          // しても成功しないので、「案件は削除済み」として失敗を
          // 返す。親が存在すれば従来どおり後段の判定・再試行に
          // 進める。読み直し自体が例外で失敗した場合は「親は存在
          // する」ものとして従来経路に進める（守りを弱めない）。
          let parentGone = false;
          try {
            const parentRows = await db
              .select({ id: schema.items.id })
              .from(schema.items)
              .where(eq(schema.items.id, args.item_id))
              .limit(1);
            parentGone = parentRows.length === 0;
          } catch {
            parentGone = false;
          }
          if (parentGone) {
            return finalFail({
              error: `startWork: item_id=${args.item_id} の案件は削除済みです（開始前の読み取りの後に削除されたため、作業開始は確定していません）`,
              failed_stage: "item_check",
              rollback:
                "書き込み時点で親案件が存在しなかったため、活動文・親案件・サブタスクの書き込みはすべて見送りました（何も作成・変更していません）",
            });
          }
        }
        if (subtaskId == null && !subtaskNotCreated) {
          // バッチは確定済みなのに、作成したはずのサブタスクを
          // 特定できない（第10ラウンド指摘3）：バッチが巻き戻った
          // とは言わず「確認不能」として返す。書き込みは成功して
          // いる可能性があるため巻き戻しも取り消しもせず、読み
          // 直せた範囲の親の現況だけを載せる。
          let currentStatus: z.infer<typeof statusEnum> | null =
            itemRow.status ?? null;
          let currentRank: number | null = itemRow.rank ?? null;
          try {
            const parentRows = await db
              .select({
                status: schema.items.status,
                rank: schema.items.rank,
              })
              .from(schema.items)
              .where(eq(schema.items.id, args.item_id))
              .limit(1);
            const parentNow = parentRows[0];
            if (parentNow) {
              currentStatus = parentNow.status ?? null;
              currentRank = parentNow.rank ?? null;
            }
          } catch {
            // 読み直せなくても、読み取り時点の値で応答する。
          }
          try {
            ctx.invalidateQueries();
            await refreshPrioritySnapshot(ctx);
          } catch {
            // 優先度スナップショットの再出力は best-effort：
            // 失敗しても確認不能の応答自体は返す。
          }
          return finalFail({
            error:
              "startWork: 作成したサブタスクを特定できなかったため、作業開始が確定したか判断できません（確認不能です）",
            failed_stage: "start_work_batch",
            rollback:
              "バッチは確定済みのため巻き戻しは行っていません。親案件の再オープン／順位・活動文・サブタスクの書き込みは成功している可能性がありますが、作成したサブタスクを特定できないため取り消しも行っていません",
            status: currentStatus,
            rank: currentRank,
            start_at: startAt,
            subtask_state_unknown: true,
          });
        }

        // 部分的に着地した活動文の巻き戻し（2026-11-19、再々審査
        // 指摘1）：複数名の試行では活動文の書き込みは名前ごとに独立
        // した文であり、全員のトークンの AND ゲートが親・子を止め
        // ても、CAS が通った名前の行は上書きされたままバッチが確定
        // する。着手を原子的に保つため、CAS 不成立の試行を再試行に
        // 回す前に、この試行で実際に着地した名前の活動文だけを、版
        // トークン照合つきで試行前の状態へ巻き戻す（既存行は
        // prevActivities のスナップショットへ復元、新規作成は削除。
        // compensateActivityGuarded が流用できる）。既存行の更新は
        // バッチ結果が1行以上の名前だけが着地確定。新規作成は条件
        // 付き INSERT の結果が取れる名前については0行確定なら対象
        // 外とし（第5回向け指摘5：書いていない行の不在を削除と報告
        // しない）、結果が欠けた名前だけを対象にする。トークン照合
        // によりこの試行が作った行以外は一切触れない。
        // 結果が欠けた名前も対象に含める（2026-11-19、審査4回目
        // 指摘1）：バッチ結果が部分的にしか取れなかった場合、更新
        // 結果が欠けている名前は「着地したかどうか分からない」で
        // あって「着地していない」ではない。0行が確定している名前
        // だけを対象外とし、結果が欠けた名前は着地した可能性があ
        // るものとして巻き戻し対象に含める。補償は版トークン＋
        // 書き込んだ値の照合つきなので、この試行が実際に上書きし
        // た行にだけ効き、着地していなかった行（別操作の版のまま
        // の行）は0行で終わって現況報告（surviving／gone）になる
        // だけで、誤って巻き戻すことはない。
        const restoreLandedActivityWrites =
          async (): Promise<NamedActivityOutcome[]> => {
            const outcomes: NamedActivityOutcome[] = [];
            for (const name of peopleNames) {
              const hasUpdate = activityUpdateIndexByName.has(name);
              if (hasUpdate) {
                const r = actResults.get(name);
                if (Array.isArray(r) && r.length === 0) continue;
              } else {
                // 第5回向け指摘5：新規作成の条件付き INSERT が0行と
                // 確定した名前は、この試行が一度も書いていない。行の
                // 不在は当初の状態（活動文なし）であって「別操作で
                // 削除された」のではないため、補償（存在チェックで
                // gone を作る処理）の対象にしない。結果が欠けた名前
                // は従来どおり補償の対象にする（着地した可能性が
                // あるため）。
                const ir = actInsertResults.get(name);
                if (Array.isArray(ir) && ir.length === 0) continue;
              }
              const prev = prevActivities.get(name) ?? null;
              const outcome = await compensateActivityGuarded(
                ctx,
                name,
                { activity: activityText, itemId: args.item_id },
                startToken,
                prev
                  ? { activity: prev.activity, itemId: prev.itemId }
                  : null,
              );
              // 更新結果が欠けた名前は、この試行が上書きしたかどう
              // か分からない（2026-11-19、審査5回目指摘2）：補償が
              // 0行で既存行が残った場合に「この試行で上書きした後
              // に別操作の編集が入った」と断定せず、判別不能として
              // 記録する（activityOutcomeForUnknownLanding）。結果
              // が配列で取れている名前（0行は上で除外済みのため1行
              // 以上＝着地確定）と、新規作成のみの名前（従来どおり
              // の扱い）は解釈を変えない。
              // 審査8回目指摘2（2026-11-19）：行が存在しない
              // （gone）場合も同じ解釈替えの対象にした。更新結果
              // が欠けている以上、その行が上書き後に削除されたの
              // か、上書きが着地する前に削除されていたのか判別で
              // きず、行の不在だけでは上書きを断定できないため。
              // 結果は名前と組で返す（2026-11-19、審査7回目指摘
              // 1）：試行をまたいだ記録は割り当て単位で分離するた
              // め、呼び出し側は統合せず名前ごとに記録する。0行が
              // 確定した名前はここに含まれないため、全名が0行の試
              // 行では結果が空になり、削除確認は記録されない（審
              // 査7回目指摘2）。
              const finalOutcome =
                hasUpdate && !Array.isArray(actResults.get(name))
                  ? activityOutcomeForUnknownLanding(outcome)
                  : outcome;
              outcomes.push({
                name,
                outcome: finalOutcome,
                // 補償が効いた（applied）場合は、復元先スナップ
                // ショットがその割り当ての確定した現況になる
                // （2026-11-19、審査8回目指摘1）：既存行があった
                // 場合は復元した文面そのもの、無かった場合は補償
                // の削除で「行は存在しない」ことが確定するため
                // null を渡し、試行をまたぐ記録の現況差し替えに使
                // う（記録がある割り当てだけが差し替わる）。
                appliedState:
                  finalOutcome.kind === "applied"
                    ? prev
                      ? {
                          name,
                          activity: prev.activity,
                          item_id: prev.itemId ?? null,
                        }
                      : null
                    : undefined,
              });
            }
            return outcomes;
          };

        // 更新が0行と確定した名前の現況を、先行試行の記録へ反映する。
        // 結果が欠けた名前は、着地が不明なので補償と判別不能の経路へ回す。
        const refreshZeroRowActivityStates = () =>
          refreshRecordedActivityStates(
            peopleNames.filter((name) => {
              const result = actResults.get(name);
              return Array.isArray(result) && result.length === 0;
            }),
          );

        // 第4回再審査 高1（2026-11-21）：子ID必須の一般ガード。子が作られ
        // ていないことが確定している試行（subtaskNotCreated）では、挿入計画
        // か順位維持かにかかわらず、事後検証・修復に進まず、着地した活動文
        // を巻き戻して競合として返す。旧順（活動文→挿入→親→子）では、完了
        // 案件の再オープンで migration 0048 の自動掃除が順位を外し、子の順
        // 位ゲートが外れて子0件になったのに、親の再オープン・開始日時・更新
        // 時刻・活動文だけが残り、事後修復が順位を付け直して ok:true・
        // subtask_id:null を返した。文順を「挿入→子→親」へ変えた今、子が書
        // けなければ親も書かれないが、念のため成功判定に今回の子IDを必須
        // とし、子が書けない場合は親・順位・活動文も確定しない形にする。
        // 子0件が確定したら順位の読み直しで着地と判断しない（第3回再審査
        // 高2）：別操作が先に計画どおりの順位を保存していた場合、子0件
        // でも順位が一致して着地と誤認し、ok:true・subtask_id:null で成功
        // を返してしまう。
        if (subtaskId == null && subtaskNotCreated) {
          const restoreOutcomes = await restoreLandedActivityWrites();
          noteActivityRestoreOutcomes(restoreOutcomes);
          await refreshZeroRowActivityStates();
          if (queuePlan.kind === "insert") {
            try {
              lastQueueConflictIds = await readQueueOrderedIds(ctx);
            } catch {
              lastQueueConflictIds = queuePlan.currentOrderedIds;
            }
          }
          return { kind: "conflict" };
        }

        // 活動文 CAS の結果確認（第8ラウンド指摘1）：既存行への
        // UPDATE が0行だった場合、読み取りの後に別操作が活動文を
        // 更新（または削除）しており、この試行は活動文を上書きして
        // いない。作成したサブタスクだけを取り消して（版トークン
        // 照合つき）、読み直しから再試行する。再試行時のスナップ
        // ショットは別操作の編集を含む最新の版になるため、その版が
        // 補償の復元元として正しく使われる。取り消しが効かなければ
        // （作成したサブタスクが既に別操作で編集されていた／確認
        // 不能）、再試行すると二重にサブタスクが残るため、取得済み
        // の状態を載せて失敗として返す（第8ラウンド指摘2と同方針）。
        // 第10ラウンド指摘1以降、CAS 不成立の試行では条件付き
        // INSERT のゲートで子自体が作られていない
        // （subtaskNotCreated）ため、cas_failed 分岐は原則として
        // 取り消し無しで再試行に回る。取り消し側の分岐は、バッチ
        // 結果が部分的にしか取れず作成の有無を確定できなかった
        // 場合の安全網として残している。
        // 結果は3値で扱う（第9ラウンド指摘2）：CAS の成否を確定的
        // に示せるのはバッチ結果の .returning() 行数だけである。
        // バッチ結果から行数が取れない場合、読み直してこの試行の
        // トークンが残っていれば着地確定だが、トークンが残って
        // いない／行が無い／読み取り自体が失敗した場合は「CAS が
        // 成功した直後に別操作が活動文を更新した」可能性と区別
        // できないため、CAS 不成立とはせず「確認不能」として扱う。
        // 確認不能の場合は成功したかもしれない着手を巻き戻さない
        // （作成したサブタスクを削除しない・再試行しない）。
        // 第12ラウンド指摘2：読み直しフォールバックでは、読み直し
        // 自体は成功したがトークンが一致しなかった場合でも、この
        // 試行のサブタスクが特定できていれば着地確定とする。子の
        // 条件付き INSERT が通ったこと自体が、同じバッチ内で活動文
        // のトークン条件（EXISTS ゲート）を通った証拠であり、トー
        // クンの不一致は「CAS 成功直後に別操作が活動文を更新した」
        // ことで説明できるためである。読み直し自体の失敗（例外）
        // と、子が特定できていない場合は従来どおり確認不能のまま
        // （守りは弱めない）。
        // 第13ラウンド指摘2：フォールバックの判定順序自体を入れ替
        // え、先に子の特定結果を使う形に改めた。従来は先に活動文
        // を読み直していたため、読み直しの例外で、子が特定済みの
        // 試行まで確認不能になっていた。今は子が特定できていれば
        // 読み直さずに着地確定とし、読み直しは子が特定できない
        // 場合にのみ行う。
        if (activityUpdateIndexByName.size > 0) {
          let activityLanding: "landed" | "cas_failed" | "unknown";
          const updateResults = [...actResults.values()];
          if (updateResults.every((r) => Array.isArray(r))) {
            // 全員の更新結果が行数で判定できる（複数名対応、再審査
            // 指摘3）：1人でも0行なら CAS 不成立、全員1行以上なら
            // 着地確定。
            activityLanding = updateResults.some(
              (r) => (r as Array<{ name: string }>).length === 0,
            )
              ? "cas_failed"
              : "landed";
          } else if (subtaskNotCreated) {
            // サブタスクが作られていないことが確定している試行は
            // CAS 不成立として扱う（2026-11-19、審査4回目指摘1）。
            // 子の条件付き INSERT は全員の活動文トークンの AND
            // ゲート＋親の存在ゲートで止まっており、親の存在は前段
            // の読み直しで確認済み（削除済みなら item_check で返し
            // ている）ため、子が作られなかったのは活動文の CAS が
            // どこかで外れたからだと確定できる。個別の更新結果が
            // 欠けていても「確認不能」にはせず CAS 不成立として
            // 巻き戻し＋再試行に回す（着地した可能性のある活動文は
            // restoreLandedActivityWrites が版トークン照合で全名分
            // 巻き戻す）。「確認不能」で諦めるのは、サブタスク作成
            // の成否自体が分からない場合（結果が取れずトークンでも
            // 特定できない場合）に限る。
            activityLanding = "cas_failed";
          } else {
            // バッチ結果から判定できない場合の保険：活動文を読み
            // 直し、この試行のトークンが残っている場合だけ着地
            // 確定とする。それ以外は確認不能（第9ラウンド指摘2）。
            // 第12ラウンド指摘2：読み直しは成功したがトークンが
            // 一致しなかった場合でも、この試行のサブタスクが特定
            // できていれば着地確定とする（子の作成自体が、同じ
            // バッチ内で活動文のトークン条件を通った証拠）。読み
            // 直し自体の失敗と、子が特定できていない場合は従来
            // どおり確認不能。
            // 第13ラウンド指摘2：判定順序を入れ替え、先に子の特定
            // 結果を使う。従来は先に活動文を読み直しており、読み
            // 直しが例外になると、この試行のサブタスクが特定済み
            // でも確認不能になってしまった。今は subtaskId が特定
            // できていれば、子の条件付き INSERT が通ったこと自体
            // が同じバッチ内で活動文のトークン条件を通った証拠で
            // あるため、活動文を読み直さずに着地確定とする。活動
            // 文の読み直しは子が特定できない場合にのみ行い、トー
            // クンが一致すれば着地確定、一致しなければ確認不能、
            // 読み直しが例外なら確認不能（従来どおり確認不能で、
            // 守りは弱めない）。
            if (subtaskId != null) {
              activityLanding = "landed";
            } else {
              try {
                // 割り当て単位の分離（2026-11-19、指摘2）＋複数名対応
                // （再審査指摘3）：着地判定は、この試行のトークンを
                // 保持する行が全員分そろっているかで見る。トークンは
                // 試行ごとに一意なので、トークンだけで引いても他試行
                // の行と混ざらない。全員の名前がそろえば着地確定、
                // 1人でも欠ければ確認不能（CAS 成功直後に別操作が
                // 更新した可能性と区別できないため、従来どおり
                // CAS 不成立とはしない）。
                const rows = await db
                  .select({
                    name: schema.peopleActivities.name,
                  })
                  .from(schema.peopleActivities)
                  .where(
                    eq(schema.peopleActivities.writeToken, startToken),
                  );
                const landedNames = new Set(rows.map((r) => r.name));
                activityLanding = peopleNames.every((n) =>
                  landedNames.has(n),
                )
                  ? "landed"
                  : "unknown";
              } catch {
                activityLanding = "unknown";
              }
            }
          }
          if (activityLanding === "unknown") {
            // 確認不能（第9ラウンド指摘2）：着手が成功している
            // 可能性があるため、作成したサブタスクは削除せず、
            // 再試行もしない。読み直せた範囲の現況（親のステータス
            // ・順位、作成したサブタスクと活動文の現況）を応答に
            // 載せ、activity_state_unknown = true で CAS 不成立と
            // 区別できる形で返す（第8ラウンド指摘2の確認不能
            // フラグの流儀と揃える）。
            let currentStatus: z.infer<typeof statusEnum> | null =
              itemRow.status ?? null;
            let currentRank: number | null = itemRow.rank ?? null;
            try {
              const parentRows = await db
                .select({
                  status: schema.items.status,
                  rank: schema.items.rank,
                })
                .from(schema.items)
                .where(eq(schema.items.id, args.item_id))
                .limit(1);
              const parentNow = parentRows[0];
              if (parentNow) {
                currentStatus = parentNow.status ?? null;
                currentRank = parentNow.rank ?? null;
              }
            } catch {
              // 読み直せなくても、読み取り時点の値で応答する。
            }
            let survivingSubtask: z.infer<
              typeof survivingSubtaskStateShape
            > | null = null;
            let subtaskUnknown = false;
            // 子が作られていないことが確定している試行
            // （subtaskNotCreated）では読み直す対象自体が無い
            // （state=null・unknown=false が実態どおり）。
            if (subtaskId != null) {
              try {
                survivingSubtask = await readSurvivingSubtaskState(
                  ctx,
                  subtaskId,
                );
              } catch {
                subtaskUnknown = true;
              }
            }
            // 複数名対応（再審査指摘3）：現況は名前ごとに読み、最初に
            // 見つかった割り当てのものを代表として載せる。
            const { state: currentActivity } =
              await readFirstActivityState();
            try {
              ctx.invalidateQueries();
              await refreshPrioritySnapshot(ctx);
            } catch {
              // 優先度スナップショットの再出力は best-effort：
              // 失敗しても確認不能の応答自体は返す。
            }
            return finalFail({
              error:
                "startWork: 活動文の書き込み結果を確認できなかったため、作業開始が確定したか判断できません（確認不能です。CAS不成立ではありません）",
              failed_stage: "start_work_batch",
              rollback:
                "確認不能のため巻き戻しは行っていません。作成したサブタスク・親案件の再オープン／順位・活動文の書き込みは成功している可能性があり、そのまま残しています",
              status: currentStatus,
              rank: currentRank,
              subtask_id: subtaskId,
              start_at: startAt,
              subtask_state: survivingSubtask,
              subtask_state_unknown: subtaskUnknown,
              activity_state: currentActivity,
              activity_state_unknown: true,
            });
          }
          if (activityLanding === "cas_failed") {
            // 第10ラウンド指摘1：CAS 不成立の試行では条件付き
            // INSERT のゲートにより子は作られていないことが確定
            // している（subtaskNotCreated）。ただし複数名の試行では
            // 活動文の上書き自体は名前ごとに独立に着地し得る
            // （2026-11-19、再々審査指摘1）：CAS が通った名前の行
            // は、ゲートで親・子が止まっても上書きされたまま確定
            // する。着手を原子的に保つため、再試行に回す前に、この
            // 試行で着地した活動文をすべて試行前の状態へ巻き戻し
            // （restoreLandedActivityWrites）、巻き戻しが効かな
            // かった名前があれば試行をまたいで記録する
            // （noteActivityRestoreOutcomes）。従来は巻き戻し自体
            // が無く、最終失敗の応答も「一度も上書きしていません」
            // と実態と食い違っていた。
            if (subtaskNotCreated) {
              noteActivityRestoreOutcomes(
                await restoreLandedActivityWrites(),
              );
              // 0行が確定した名前は補償対象から外れているため、現
              // 況の観測だけを記録へ反映する（2026-11-19、審査9回
              // 目指摘1：先行試行の古い観測を最終応答の現況として
              // 残さない）。
              await refreshZeroRowActivityStates();
              return { kind: "conflict" };
            }
            const createdSubtaskId = subtaskId;
            if (createdSubtaskId == null) {
              // 到達しないはずの防御分岐：子が作られていないことは
              // subtaskNotCreated で確定済みで、特定できない場合は
              // 前段で確認不能として返している。それでも ID 無しで
              // 補償には進まず、再試行に回す（着地した活動文の巻き
              // 戻しだけはここでも行う）。
              noteActivityRestoreOutcomes(
                await restoreLandedActivityWrites(),
              );
              await refreshZeroRowActivityStates();
              return { kind: "conflict" };
            }
            const removal = await deleteCreatedSubtaskGuarded(
              ctx,
              createdSubtaskId,
              startToken,
            );
            if (removal.kind === "deleted" || removal.kind === "gone") {
              noteActivityRestoreOutcomes(
                await restoreLandedActivityWrites(),
              );
              await refreshZeroRowActivityStates();
              return { kind: "conflict" };
            }
            // サブタスクが残る（または確認できない）ため着手自体を
            // 失敗として返す。この分岐に来る試行ではゲートが通って
            // いるため活動文は全名分着地しており、巻き戻しを試みた
            // 結果をそのまま文面へ反映する（再々審査指摘1：従来は
            // ここでも「活動文はこの着手では上書きしていません」と
            // 返していたが、実際には上書きが確定していた）。
            // 応答文面用の代表は従来どおり統合で決めるが、試行をま
            // たぐ記録へは名前ごとの結果をそのまま渡す（2026-11-19、
            // 審査7回目指摘1：統合した代表を記録すると、別割り当て
            // の削除確認が代表に消されてしまうため）。
            const restoreOutcomes = await restoreLandedActivityWrites();
            const activityOutcomes = restoreOutcomes.map((e) => e.outcome);
            const actOutcome = mergeActivityOutcomes(activityOutcomes);
            noteActivityRestoreOutcomes(restoreOutcomes);
            // 観測は記録専用に足す（応答文面の代表は従来どおり補償
            // 結果だけで決める）。
            await refreshZeroRowActivityStates();
            // 複数名対応（再審査指摘3）：現況は名前ごとに読み、最初に
            // 見つかった割り当てのものを代表として載せる。読み取りに
            // 失敗した名前があれば確認不能フラグも立てる。巻き戻しが
            // 後続の版を保持した場合は、その残存行の現況を優先する。
            const actState = await readFirstActivityState();
            const currentActivity =
              actOutcome.kind === "surviving"
                ? actOutcome.state
                : actState.state;
            const activityUnknown =
              actOutcome.kind === "unknown" || actState.unknown;
            const anyPrevActivity = peopleNames.some(
              (n) => (prevActivities.get(n) ?? null) != null,
            );
            const activityPartBase =
              actOutcome.kind === "applied"
                ? anyPrevActivity
                  ? "活動文は試行前の状態へ復元しました"
                  : "設定した活動文は削除しました"
                : actOutcome.kind === "surviving"
                  ? "活動文はこの試行で上書きした後、別操作で書き直されていたため試行前の文面へは復元せず、後続の版を保持しました"
                  : actOutcome.kind === "gone"
                    ? "活動文はすでに別操作で削除済みでした"
                    : "活動文の巻き戻しを確認できませんでした";
            // 一部の割り当てだけ削除確認（gone）の場合は、代表文
            // 面に削除の一文を足す（2026-11-19、審査9回目指摘
            // 2：復元成功の文面だけで削除を隠さない）。
            const activityPart = appendPartialGoneNote(
              activityPartBase,
              activityOutcomes,
            );
            const activityDeletionReported = activityOutcomes.some(
              (outcome) => outcome.kind === "gone",
            );
            if (removal.kind === "surviving") {
              return finalFail({
                error:
                  "startWork: 活動文の版が読み取り後に変わっていたため着手を再試行しようとしましたが、作成したサブタスクがその後に別操作で編集されていたため取り消せず、再試行を中止しました",
                failed_stage: "start_work_rollback",
                rollback: `作成したサブタスクは後続の版を保持しました。${activityPart}（作業開始は確定していません）`,
                status: itemRow.status ?? null,
                rank: itemRow.rank ?? null,
                subtask_id: removal.state.id,
                subtask_state: removal.state,
                activity_state: currentActivity,
                activity_state_unknown: activityUnknown,
                activityDeletionReported,
              });
            }
            return finalFail({
              error: `startWork: 活動文の版が読み取り後に変わっていたため着手を再試行しようとしましたが、作成したサブタスクの取り消しに失敗しました: ${removal.error}`,
              failed_stage: "start_work_rollback",
              rollback: `作成したサブタスクの状態は確認不能です。${activityPart}（作業開始は確定していません）`,
              status: itemRow.status ?? null,
              rank: itemRow.rank ?? null,
              subtask_state_unknown: true,
              activity_state: currentActivity,
              activity_state_unknown: activityUnknown,
              activityDeletionReported,
            });
          }
        }

        // 着手の事後検証（2026-11-18、Codex先生のレビュー第3ラウンド
        // 指摘1＋第4ラウンド指摘1、二重の安全網）：親の再オープン／
        // 順位付与はバッチ内の書き込み時点条件付き UPDATE が書き込み
        // 時点の現在値で判定済みだが、確定後にも必ず親を読み直して
        // 「完了のまま」「ステータスなしで順位なしのまま」の不整合が
        // 無いか検証する。不整合があれば条件付き UPDATE で修復し
        // （ensureWorkStartParentConsistent）、それでも解消しなけ
        // れば作ったサブタスクの削除と活動文の復元で着手自体を
        // 取り消して失敗を返す。応答の rank / status / reopened は
        // 読み取り時点の想定ではなく検証後の実状態から返す。
        const check = await ensureWorkStartParentConsistent(
          ctx,
          args.item_id,
          startAt,
          now,
          args.mode,
          // 挿入による修復は、当初の計画が挿入だった試行だけに許す
          // （2026-11-21、再々審査 高2：順位維持の着手を修復で挿入へ
          // 切り替えない）。
          {
            allowInsertRepair: queuePlan.kind === "insert",
            insertPlan:
              queuePlan.kind === "insert" ? queuePlan : null,
            // 第6回再審査 高：ここへ到達した試行は、このバッチで
            // 子が書けたことが確定している（子ID必須の一般ガー
            // ド済み）。子の書き込み条件には挿入の証明ゲート
            // （挿入文が計画どおりの行数を書き換えたこと）が含ま
            // れるため、挿入計画があった試行では着地がバッチで
            // 確認できている。
            insertLandedConfirmed: queuePlan.kind === "insert",
            // 第8回再審査 高：着手の確定は挿入の有無にかかわら
            // ない。keep の試行でも、バッチ確定後の後続操作によ
            // る完了を保持するため startConfirmed を渡す。
            startConfirmed: true,
          },
        );
        if (!check.consistent) {
          // 取り消し（補償処理）は条件付きで行う（2026-11-18、
          // Codex先生のレビュー第4ラウンド指摘2＋第5ラウンド指摘2）：
          // 値の一致に加えて「版トークンがこの着手のものと一致する
          // こと」を条件にする。サブタスクは ID＋トークンで削除し、
          // 活動文の復元・削除は担当者名＋活動文の内容＋案件リンク
          // ＋トークンがすべて一致する場合だけ行う。バッチ確定後に
          // 別操作が編集した行（トークンが別値に変わっている）や、
          // 別操作が同じ文面・同じリンクで書き直した活動文（値は
          // 一致してもトークンが違う）は、補償では一切触らない。
          // 第8ラウンド指摘2：補償は対象ごとに独立して実行し、結果
          // を対象ごとに保持する。後段の対象で例外が出ても、先に
          // 取得済みの残存情報（残存サブタスクの ID と現況など）は
          // 応答にそのまま載せ、例外で確認できなかった対象だけを
          // subtask_state_unknown / activity_state_unknown = true
          // として「確認不能」と区別する。取り消し処理の一部でも
          // 失敗した場合は成功に見せず、failed_stage=
          // start_work_rollback で失敗として返す（第6ラウンド指摘2
          // の実績行数ベースの正直な文面、第7ラウンド指摘2の残存行
          // の読み直しと区別も維持する）。
          // ここへ到達する試行では活動文が着地しており、条件付き
          // INSERT のゲートも通っているため子は特定できている
          // はずだが、特定できていない場合は削除対象を誤らない
          // よう「確認不能」として扱う（第10ラウンド指摘3の防御）。
          const subOutcome: SubtaskCompensationOutcome =
            subtaskId != null
              ? await deleteCreatedSubtaskGuarded(ctx, subtaskId, startToken)
              : {
                  kind: "unknown",
                  error: "作成したサブタスクを特定できませんでした",
                };
          // 複数名対応（再審査指摘3）：補償は名前ごとに実行し、結果
          // を1件へ統合する（mergeActivityOutcomes：確認不能＞残存
          // ＞適用済み＞削除済みの優先で代表を決める）。統合はこの
          // 応答の文面用の代表を決めるためだけに使い、試行をまたぐ
          // 記録へは名前ごとの結果をそのまま渡す（2026-11-19、審査
          // 7回目指摘1）。
          const actOutcomes: NamedActivityOutcome[] = [];
          for (const name of peopleNames) {
            const prev = prevActivities.get(name) ?? null;
            const actOutcomeOne = await compensateActivityGuarded(
              ctx,
              name,
              { activity: activityText, itemId: args.item_id },
              startToken,
              prev
                ? {
                    activity: prev.activity,
                    itemId: prev.itemId,
                  }
                : null,
            );
            actOutcomes.push({
              name,
              outcome: actOutcomeOne,
              // 補償が効いた（applied）場合は復元先スナップショッ
              // トがその割り当ての確定した現況（2026-11-19、審査
              // 8回目指摘1）。試行をまたぐ記録の現況差し替えに使
              // う（既存行が無かった場合は null＝行は存在しない）。
              appliedState:
                actOutcomeOne.kind === "applied"
                  ? prev
                    ? {
                        name,
                        activity: prev.activity,
                        item_id: prev.itemId ?? null,
                      }
                    : null
                  : undefined,
            });
          }
          const activityOutcomes = actOutcomes.map((e) => e.outcome);
          const actOutcome = mergeActivityOutcomes(activityOutcomes);
          const survivingSubtask =
            subOutcome.kind === "surviving" ? subOutcome.state : null;
          const survivingActivity =
            actOutcome.kind === "surviving" ? actOutcome.state : null;
          const anyUnknown =
            subOutcome.kind === "unknown" || actOutcome.kind === "unknown";
          const subtaskPart =
            subOutcome.kind === "deleted"
              ? "作成したサブタスクを削除しました"
              : subOutcome.kind === "surviving"
                ? "作成したサブタスクはその後に別操作で編集されていたため削除せず、後続の版を保持しました"
                : subOutcome.kind === "gone"
                  ? "作成したサブタスクはすでに別操作で削除済みでした"
                  : "作成したサブタスクの削除を確認できませんでした";
          // 復元／削除の文面の出し分けは「着手前に活動文があったか」
          // で決める。複数名では1人でも既存行があれば復元側の文面を
          // 代表にする（混在時は近似になるが、成否そのものは
          // actOutcome の統合結果が正しく伝える）。
          const anyPrevActivity = peopleNames.some(
            (n) => (prevActivities.get(n) ?? null) != null,
          );
          const activityPartBase = anyPrevActivity
            ? actOutcome.kind === "applied"
              ? "活動文を着手前の状態へ復元しました"
              : actOutcome.kind === "surviving"
                ? "活動文はその後に別操作で書き直されていたため復元せず、後続の版を保持しました"
                : actOutcome.kind === "gone"
                  ? "活動文はすでに別操作で削除済みでした"
                  : "活動文の復元を確認できませんでした"
            : actOutcome.kind === "applied"
              ? "設定した活動文を削除しました"
              : actOutcome.kind === "surviving"
                ? "活動文はその後に別操作で書き直されていたため削除せず、後続の版を保持しました"
                : actOutcome.kind === "gone"
                  ? "設定した活動文はすでに別操作で削除済みでした"
                  : "設定した活動文の削除を確認できませんでした";
          // 一部の割り当てだけ削除確認（gone）の場合は、代表文面
          // に削除の一文を足す（2026-11-19、審査9回目指摘2）：従
          // 来は統合の代表が復元成功（applied）になると「復元しま
          // した」とだけ出て、別操作で削除された割り当ての存在が
          // 文面から消えていた。割り当てごとの結果を集約し、一部
          // でも gone があればその旨を反映する。
          const activityPart = appendPartialGoneNote(
            activityPartBase,
            activityOutcomes,
          );
          const unknownParts: string[] = [];
          if (subOutcome.kind === "unknown") {
            unknownParts.push(
              `サブタスクの状態は確認不能です（${subOutcome.error}）`,
            );
          }
          if (actOutcome.kind === "unknown") {
            unknownParts.push(
              `活動文の状態は確認不能です（${actOutcome.error}）`,
            );
          }
          // 試行をまたいだ記録にも、この試行の補償結果を反映する
          // （2026-11-19、審査6回目指摘）：この経路の応答は自身の
          // 観測（survivingActivity）で組み立てるが、記録側に先行
          // 試行の古い現況が残っていると、withActivityRestoreIssue
          // がそれを応答の空きへ引き継ぎ、削除済み（gone）と確認
          // した文面や、確認不能より前の文面が現存として戻ってし
          // まう。補償の観測はすべて記録へ流し、現況の最新観測を
          // 一元化する。記録へは統合した代表ではなく名前ごとの結
          // 果を渡す（審査7回目指摘1）。
          noteActivityRestoreOutcomes(actOutcomes);
          return finalFail({
            error: anyUnknown
              ? "startWork: 親案件の不整合を解消できず、着手の取り消し処理の一部が失敗しました（書き込み時点の状態が読み取りと競合しています）"
              : "startWork: 親案件が完了のまま着手を確定できませんでした（書き込み時点の状態が読み取りと競合しています）",
            failed_stage: anyUnknown
              ? "start_work_rollback"
              : "start_work_batch",
            rollback: `${subtaskPart}。${activityPart}${
              unknownParts.length > 0 ? `。${unknownParts.join("。")}` : ""
            }（作業開始は確定していません）`,
            status: itemRow.status ?? null,
            rank: itemRow.rank ?? null,
            subtask_id: survivingSubtask ? survivingSubtask.id : null,
            subtask_state: survivingSubtask,
            activity_state: survivingActivity,
            subtask_state_unknown: subOutcome.kind === "unknown",
            activity_state_unknown: actOutcome.kind === "unknown",
            activityDeletionReported: activityOutcomes.some(
              (outcome) => outcome.kind === "gone",
            ),
          });
        }
        nextRank = check.rank;
        nextStatus = check.status;
        const didReopen = initialStatus === "完了" && check.status == null;

        // 期間拡張の残り（推定側など、この開始だけでは決まらない分）は
        // 従来どおりの拡張処理に任せる。実績開始分はバッチ内の条件付き UPDATE に含めて
        // バッチで確定済みなので、ここで広がるのは追加分だけ。
        try {
          await expandItemToSubtasks(ctx, args.item_id);
        } catch {
          // best-effort: 開始自体は確定済みなので、拡張の失敗で開始を
          // 失敗にはしない。
        }

        // item 139 subtask 1244：waiting_role='confirmation' で着手
        // し、残りも確認だけになった案件は、順位が付いたままキュー
        // に入らないよう対応待ちへ移す。移行したら応答の順位・
        // ステータスを移行後の実状態へ読み直す（応答の rank は「開
        // 始後の順位」のため）。条件外では no-op。
        if (
          await moveItemToWaitingIfOnlyConfirmationsRemain(
            ctx,
            args.item_id,
          )
        ) {
          const [afterStart] = await db
            .select({ rank: schema.items.rank, status: schema.items.status })
            .from(schema.items)
            .where(eq(schema.items.id, args.item_id))
            .limit(1);
          if (afterStart) {
            nextRank = afterStart.rank ?? null;
            nextStatus = afterStart.status ?? null;
          }
        }

        // subtask 1316／1319：確認サブタスクとして着手した場合
        // も、対応待ち一覧への掲載を照合し、結果は応答の別項目
        // （waiting_surface）で返す（対象外の着手では中立値）。
        // 衝突でも例外にはせず、保存後の更新処理も通す（高3）。
        let waitingSurface: WaitingSurfaceResult | null = null;
        if (subtaskId != null) {
          waitingSurface = await surfaceConfirmationSubtaskRequest(
            ctx,
            args.item_id,
            subtaskId,
          );
          // subtask 1324（高1）：追加前の自動文面で依頼文を追随
          // させる（確認として着手した場合だけ意味を持つ）。
          await refreshWaitingInstructionForConfirmationChange(
            ctx,
            args.item_id,
            {
              setText: await confirmationInstructionText(
                ctx,
                args.item_id,
                subtaskId,
              ),
              targetTitle: null,
            },
          );
        }

        const lessons = subtaskId == null ? [] : await lessonsForSubtask(db, subtaskId);
        ctx.invalidateQueries();
        await refreshPrioritySnapshot(ctx);
        return {
          kind: "final",
          response: {
            ok: true,
            lessons,
            subtask_id: subtaskId,
            item_id: args.item_id,
            people: args.people,
            start_at: startAt,
            activity: activityText,
            activity_item_id: args.item_id,
            error: null,
            failed_stage: null,
            rollback: null,
            reopened: didReopen,
            rank: nextRank,
            status: nextStatus,
            subtask_state: null,
            activity_state: null,
            subtask_state_unknown: false,
            activity_state_unknown: false,
            current_ordered_ids: null,
            waiting_surface: waitingSurface,
          },
        };
      };

      // 着手の試行ループ（第8ラウンド指摘1）：活動文の版競合が検出
      // された試行は、作成したサブタスクを取り消し、部分的に着地
      // した活動文を巻き戻したうえで読み直しから再試行する
      // （サブタスク側の CAS 再試行と同じ上限3回）。上限を超えたら
      // 競合として失敗を返し、活動文については巻き戻しの実績どおり
      // に伝える（2026-11-19、再々審査指摘1：全試行で巻き戻しが
      // 効いていれば「復元済み」、後続の版が残った／確認不能な名前
      // があればその旨。従来の「一度も上書きしていません」は、複数
      // 名で一部だけ着地した試行では実態と食い違っていた）。
      const MAX_START_ATTEMPTS = 3;
      for (let attempt = 0; attempt < MAX_START_ATTEMPTS; attempt++) {
        const outcome = await attemptStart();
        // どの終了経路でも、先行試行の活動文の記録（巻き戻し切れ
        // なかった上書き）を応答へ引き継ぐ（2026-11-19、審査
        // 4回目指摘2）。再試行を使い切った経路は下で同じ記録を
        // 既に反映している。
        if (outcome.kind === "final") {
          return withActivityRestoreIssue(
            outcome.response,
            outcome.activityDeletionReported,
          );
        }
      }
      // 記録は割り当て単位で保持されているため、注記と現況は要約
      // （summarizeActivityRestoreIssue）から導く（2026-11-19、審査
      // 7回目指摘1）：代表の現況は割り当てごとの最新観測そのもの
      // で、ある担当者の削除確認が別担当者の復元成功に消されるこ
      // とはない。記録が無い（巻き戻し対象が空だった試行だけの場
      // 合を含む）ときは、削除確認があったとは言わない（審査7回
      // 目指摘2）。
      const restoreSummary = summarizeActivityRestoreIssue();
      if (lastQueueConflictIds) {
        // 順位挿入の競合で再試行を使い切った（2026-11-21、着手2
        // モード化）：活動文の競合とは区別し、最新順を添えて返す。
        // 呼び出し側は current_ordered_ids を見て挿入先を再選択で
        // きる。
        return fail({
          error: `startWork: ${rankConflictError}（着手時の先頭側挿入が、別の並べ替えや着手と競合しました）`,
          failed_stage: "queue_start",
          rollback:
            "順位挿入が確定しなかった試行では、親案件もサブタスクも書き込まれていません（順位ゲートによる）。着地した活動文は試行前の状態へ巻き戻し済みです（作業開始は確定していません）",
          status: lastStatus,
          rank: lastRank,
          current_ordered_ids: lastQueueConflictIds,
          activity_state: restoreSummary.state,
          activity_state_unknown: restoreSummary.unknown,
        });
      }
      const activityRollbackNoteBase =
        !restoreSummary.hasRecord
          ? "試行で一時的に上書きした活動文は、すべて試行前の状態へ復元済みです"
          : restoreSummary.unknown
            ? "一部の活動文は巻き戻しを確認できておらず、上書きが残っている可能性があります（試行が上書きしたかどうか自体を判別できないものを含みます）"
            : restoreSummary.state == null
              ? "一部の活動文は、試行で上書きした後に別操作で削除されたため、現在は存在しません"
              : "一部の活動文は、試行で上書きした後に別操作の編集が入ったため、試行前の文面には戻っていません（現在の文面は後続の編集のものです）";
      // 確認不能や残存が別の割り当てにあっても、確認済みの削除を伝える。
      const activityRollbackNote =
        restoreSummary.anyGone &&
        (restoreSummary.unknown || restoreSummary.state != null)
          ? `${activityRollbackNoteBase}。また、${activityDeletionNote}`
          : activityRollbackNoteBase;
      return fail({
        error:
          "startWork: 活動文の版の競合が解消せず、作業開始を確定できませんでした（読み取り後に活動文が更新され続けています）",
        failed_stage: "start_work_batch",
        rollback: `活動文のCASが不成立だった試行では、親案件もサブタスクも書き込まれていません（条件付きINSERTのゲートによる）。それ以外の試行で作成したサブタスクは取り消し済みです。${activityRollbackNote}。親案件は活動文のCASが成功した試行でのみ更新される構造のため、ステータス・順位・更新時刻も一切変更していません（作業開始は確定していません）`,
        status: lastStatus,
        rank: lastRank,
        // 現況は「対象担当者について最後に確認できた観測」だけを
        // 載せる（2026-11-19、審査6回目指摘＋審査7回目指摘1）：要
        // 約の state は、確認済みの観測を持ち文面が残っている割り
        // 当ての最新観測そのもの。確認不能で観測が無効化された割
        // り当てや、削除済み（gone）を確認した割り当ての文面は載
        // らない。
        activity_state: restoreSummary.state,
        activity_state_unknown: restoreSummary.unknown,
      });
    },
  }),

  planSteps: defineAction({
    description: "Declares 1–12 steps for a started subtask.",
    request: z.object({ subtask_id: z.number().int().positive(), steps: stepPlan }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const ok = await writeStepPlan(ctx.db<typeof schema>(), args.subtask_id, args.steps, Date.now(), false);
      if (ok) ctx.invalidateQueries();
      return { ok };
    },
  }),
  addStep: defineAction({
    description: "Adds a step to a started subtask, up to twelve steps.",
    request: z.object({ subtask_id: z.number().int().positive(), title: stepTitle }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const ok = await writeStepPlan(ctx.db<typeof schema>(), args.subtask_id, [args.title], Date.now(), true);
      if (ok) ctx.invalidateQueries();
      return { ok };
    },
  }),
  checkStep: defineAction({
    description: "Checks a step. A repeated check keeps the original completion time.",
    request: z.object({ subtask_id: z.number().int().positive(), step_id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.update(schema.subtaskSteps)
        .set({ doneAt: sql`COALESCE(done_at, ${Date.now()})` })
        .where(and(eq(schema.subtaskSteps.id, args.step_id),
          eq(schema.subtaskSteps.subtaskId, args.subtask_id),
          sql`EXISTS (SELECT 1 FROM subtasks WHERE id = ${args.subtask_id} AND done = 0)`))
        .returning({ id: schema.subtaskSteps.id });
      if (rows.length > 0) ctx.invalidateQueries();
      return { ok: rows.length > 0 };
    },
  }),
  continueSubtask: defineAction({
    description: "Confirms that a started subtask is continuing.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean(), lessons: z.array(lessonRefShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.update(schema.subtasks)
        .set({ contentUpdatedAt: new Date() })
        .where(and(eq(schema.subtasks.id, args.id), eq(schema.subtasks.done, 0),
          isNull(schema.subtasks.pausedAt), sql`stage <> 'todo'`))
        .returning({ id: schema.subtasks.id });
      const lessons = rows.length ? await lessonsForSubtask(db, args.id) : [];
      if (rows.length > 0) ctx.invalidateQueries();
      return { ok: rows.length > 0, lessons };
    },
  }),

  updateSubtask: defineAction({
    description:
      "Updates one subtask: renames it, changes its assignee (`people`), its own `priority` (高/中/低 or null), its belonging action (`action_id`, at most one group, null to unassign), its timeline start/end datetimes, its progress-bar fields (`progress_pct`: integer 0–100 or null — the display treats null as 0% when not started and 100% when done; `est_minutes`: positive number of estimated minutes recorded at start, or null; `progress_done_count` / `progress_total_count`: non-negative integer counts or null — when either is set the subtask is count-based and the displayed percentage is derived from done/total instead of the stored `progress_pct`, with no percentage shown while the total is null or 0), its current sent-back state (`is_returned`: boolean — true while the subtask is 差し戻し中; the progress bar's 差し戻し color/reason reads ONLY this flag, never the historical `first_pass` record), its execution record (`route`: 直接/サブエージェント/ブラウザ/ぴーたん, `attempts`, `first_pass`), its failure record for first-pass failures (`failure_cause`: 外部ツールの挙動/依頼・前提の不足/相手側の状態変化/検品での差し戻し/通信・タイムアウト/みゅーちゃんの判断ミス/不明, `recovery_method`: 手順・やり方を変えた/依頼・前提を直した/時間を置いたら通った/経路・担当を変えた/本人が引き取った/仕様やツールを直した, `failure_outcome`: 打ち切り/別案変更/対象消滅 — set only when a retry ultimately failed, plus `recovery_detail`: the free-text 詳しい中身 of what was changed (変更前→変更後), recorded mainly when the recovery method is 手順・やり方を変えた or 仕様やツールを直した), and/or toggles its done flag. The real end datetime and the done flag are linked ONLY when `end_at` flips between empty and filled in the save: empty→a value also sets done=true, a value→empty sets done=false, and a save that clears done without sending `end_at` also clears `end_at` — but a date→date correction (both sides filled) never touches done, and resending `end_at` with its unchanged stored value never touches done either (regression fix: the edit form resends every field, so a title-only edit used to un-complete checkbox-completed subtasks). A future datetime still counts as filled and completes immediately: `end_at` is the actuals field, so a recorded value is itself the statement that the work ended. By contrast, a FUTURE real start_at on an unfinished subtask is a plan, not an actual: the save moves it to est_start_at and clears start_at, so the mere arrival of that time never turns the subtask 作業中 without a real work start (2026-11-18 review fix; createSubtask applies the same rule, and a legacy future start stored earlier is migrated to est_start_at on the next save of that subtask). A save whose effective diff is empty (e.g. only `id` passed, or every sent value identical to the stored one) returns success immediately — no write, no parent-period expansion, no snapshot re-export, no timestamp advance. The row's updated/content-updated timestamps advance only when a content value actually differs from the stored one — the edit form resends every field, so a no-change save must not refresh them (it would silently clear the 「確認が必要」 stale-work chip). If the subtask's period (real or estimated, including a future end) extends beyond the parent item's period in either direction, the parent item's stored period is expanded to cover it. Datetime inputs are normalized on intake to second precision with the 'T' separator and the future-start check compares both sides as datetimes, so a seconds-carrying start inside the current minute is not misjudged as future (2026-11-18 round-3 + round-4 fixes). When a save starts the subtask, the parent's reopen / tail-rank assignment is decided inside the same batch from the write-time current values (conditional CASE expressions in the parent UPDATE), and the parent is verified again after the batch commits; if the inconsistency cannot be cleared, the save is rolled back — per field, and only for fields whose current value still equals what this save wrote, so a later edit by another operation is never erased by the compensation (round-4 fix). Round-5 fix (指摘1): every write of an existing subtask's done / start_at carries a compare-and-swap condition that the read-time done AND start_at still match at write time; a mismatch aborts that write (the work-start batch's parent update is additionally gated on the subtask actually having reached the started state, so it cannot apply alone), the row is re-read, and the whole save — including the start-transition judgement — is retried up to 3 times; beyond that the call fails as a conflict and changes nothing. Two edits composed against the same pre-save state (one setting only a past start_at on a done subtask, the other setting only done=false) therefore can no longer combine into a started, unfinished subtask under a completed, unranked parent: the second write either re-enters the work-start batch on retry or fails as a conflict. Round-6 fix (指摘1): the work-start batch's child update writes a unique per-attempt write token, and the parent update's EXISTS gate requires the subtask row to carry THAT token in addition to the started done/start_at values — so when the child CAS matches 0 rows because an earlier operation already put the subtask into the identical started state, the parent is not updated at all (not even its timestamps); the parent moves only when this attempt's child write actually landed. Round-6 fix (指摘2): the rollback of a started save is guarded by the same write token — it restores the pre-save values only while the row still carries the token this save wrote; a later operation that saved identical values has advanced the token via the DB trigger, so its version is never reverted, and the error then honestly reports that the later version was preserved instead of claiming a restore. Round-7 fix (指摘1): the CAS condition of every write of an existing subtask now also includes the read-time write_token, not only done / start_at — an intervening title-only edit (which leaves done / start_at untouched but advances the token via the trigger) therefore also aborts the write into the re-read / retry path, so the pre-save snapshot a later compensation restores from is always the version this save actually overwrote (including any intervening edit), never the staler first read. Round-7 fix (指摘2): when that token-guarded restore matches 0 rows, the row is re-read by id — if it still exists, the error names it as a preserved later version and includes its current state (id, title, done, start_at); if it is already gone, the error explicitly says the subtask was already deleted by another operation. Round-8 fix (指摘2): the compensation restore write and the surviving-row re-read are individually guarded, so if either throws, the error still carries the facts already obtained (e.g. that the restore matched 0 rows) and names the subtask's id with an explicit 「確認不能」 instead of letting a raw exception drop them. Planned pause/resume (2026-11-19, item 97): `pause_at` / `resume_at` are the ONLY entry points for the planned-pause state — `paused_at` / `active_since` / `worked_seconds` are never writable as generic fields. Send either one alone (never both together, never combined with other fields). `pause_at` is accepted only on a started, unfinished, not-yet-paused subtask: it adds the current work segment (pause_at − (active_since ?? start_at), clamped at 0 seconds) into worked_seconds and records paused_at, leaving start_at (the first-start time) untouched. `resume_at` is accepted only on a paused, unfinished subtask: it clears paused_at and sets active_since = resume_at. Both inputs pass through the same datetime normalization as every other datetime field. Neither goes through the work-start batch, the parent reopen/rank logic, or compensation, and neither touches the parent item's status or rank. Completing a subtask (a done=false→true transition in a normal save) first adds the final work segment (end_at − (active_since ?? start_at); the save's current time when no end_at is recorded) into worked_seconds and clears the pause state — unless the subtask is completed while paused, which adds nothing. A paused subtask is not \"working\": it is excluded from live_subtasks and from every working-now judgment, but it still counts as unfinished for the parent-completion guard. Progress-bar time-guide anchor (2026-11-19, item 97): every subtask carries a server-managed `progress_anchor_at` (naive local datetime, null when unset) — the moment the progress bar's pale time-guide segment starts growing from. It is NEVER accepted as an input field; the server sets it inside the same UPDATE/batch as the progress write under exactly these rules: (1) when a save actually changes progress_pct / progress_done_count / progress_total_count, the anchor becomes the write time (the normalized server now); resending an unchanged progress value does NOT move it; (2) on a resume (`resume_at`), the anchor becomes the resume time, so it always sits inside the current work segment together with active_since and paused time never leaks into the elapsed-since-anchor; (3) on a start transition (this save, createSubtask, or startWork), the anchor becomes the start time, whether or not a progress_pct is recorded (the non-null requirement was dropped on 2026-11-19, subtask 508). Pausing and completing never move it. The client grows the pale segment from the recorded progress (unrecorded counts as 0) at the estimated pace (est_minutes = 100%) starting at the anchor, capped at min(next milestone − 1, recorded + 5, 79); rows without an anchor fall back to the current work segment's start (active_since ?? start_at). For ブラウザ-route subtasks (subtask 514) the pale segment instead shows an elapsed-based estimate — total worked time ÷ est_minutes × 100, saturating at 79 and never disappearing past the estimate — because browser work gets no milestone write-backs while running. The solid part and the % number always show the recorded progress only. Comparison record fields (2026-11-19, 検証タブ統計改善): `work_type` (作業種別, free string), `initial_route` (最初に割り当てた経路: 直接/サブエージェント/ブラウザ/ぴーたん), `alt_routes` (他に使えた経路, an array of route names — stored deduplicated as a JSON array string) and `difficulty` (難度: 通常/難しい) follow the same partial-update rule as the other fields — changed only when the key is present, null clears; they count as content changes for the content-updated timestamp. GUIDE42 (2026-11-20, item 162, the user's decision): when a save completes a subtask (a done false→true transition) and the parent item's remaining unfinished subtasks are ALL the user's confirmation subtasks (waiting_role='confirmation'), the parent item is automatically moved to 対応待ち within the same request — the waiting request id is kept when an open request already exists on the item (item 139 subtask 1263: a fresh id would close the published standalone request and lose its version), otherwise a fresh id is issued exactly as updateItem does when entering 対応待ち, and the rank evacuation / restore stays with the migration 0040 DB triggers, so the move is indistinguishable from a manual one. The evaluation runs only on completion transitions of this action (plus deleteSubtask, which shares the helper); it never fires while any proceedable unfinished subtask remains (legacy role-unset subtasks count as proceedable — items that can skip the waiting subtask and proceed stay in the queue), when no unfinished subtask remains, or when the parent is already 対応待ち / 結果待ち / 完了. Recheck auto-publication trigger (subtask 1154, review 高1): on a completion transition, any 'planned' recheck plan bound to this subtask as its deployment work (deploy_subtask_id) immediately runs the shared verification (processWaitingRecheckPlanCore) from the completion record itself — a self plan whose server version already matches is registered on the spot; axes that need a caller's observation (external environments, the served client build) are recorded as held and left for the periodic reconciliation, and a verification failure never fails the completion save. Queue-start modes (2026-11-21, item 139): a start transition under an unranked parent requires `mode` exactly like startWork — \"front\" inserts the parent at the front side of the queue inside the same batch, \"keep\" and an omitted mode are errors for unranked parents instead of the former automatic tail append; ranked or waiting parents ignore mode. Homework flag (item 139 subtask 1019, 2026-11-22): `is_homework` is an ordinary partial-update field, independent of status; after a save lands (including the pause/resume path), the server re-classifies the subtask and maintains `homework_ready_at` — the time it became actionable — from the post-save state: recorded while the subtask classifies as startable, cleared otherwise. Review fix (中2): when the subtask was already startable before the save (it became actionable purely by time passing, with no stored value), the save preserves the pre-save effective time instead of stamping the edit time; only saves that themselves cause the transition into startable (resume, gate removal, a parent change) record the current time. Re-review fix (中2, subtask 1112): the preservation applies only when the subtask was already flagged as homework before the save — a save that newly flags a subtask (including re-flagging after it was turned off) always stamps the flagging time, never an earlier creation or gate time. Re-review fix (中4): the maintenance write is conditional on the read snapshot of the subtask and the parent's classification inputs, and recomputes from fresh state when another operation intervened (up to 3 attempts). Re-re-review fix (中2, subtask 1119): the pre-save snapshot is bound to the version the save itself produced — the caller passes the row's write_token read right after the save, and the maintenance ignores the snapshot once the row's token has moved on (a later operation unflagged and re-flagged the subtask and stamped its own homework_ready_at); the maintenance write's condition also includes the row's write_token, so any intervening write forces a recompute from the fresh row instead of letting the stale snapshot's newly-flagged verdict overwrite the later operation's saved time. Review-4 fix (中, subtask 1122): the token bound to the snapshot is taken from the save statement's own RETURNING — the normal path writes a fresh write_token explicitly (so the migration 0029 bump trigger does not fire) and the work-start batch path writes its attempt token — never from a separate post-save SELECT, which in the window between the save's commit and the re-read could pick up a later operation's token and adopt it as this save's version, re-enabling the stale snapshot's newly-flagged verdict over the later operation's saved time. Review-5 fix (中, subtask 1127): a save that newly flags a subtask as homework writes homework_ready_at (the flagging time) in the very same statement as the flag whenever the post-save row classifies as startable — previously the flag landed alone, and an edit intervening before the maintenance ran (e.g. a title-only edit) read the row as 'already flagged and startable, no stored time' and derived a backdated ready_at from the creation time or the start gates, which then survived because the flagging save's own maintenance discarded its snapshot on the token advance, so the homework candidate had effectively been waiting since before it was ever flagged and the candidate order changed. Review-6 fix (中, subtask 1133): a newly-flagging save also carries, as a write-time condition, the parent item's status / est_start_at it classified against — if the parent moved after the read (e.g. it left 結果待ち before the write landed), the write matches 0 rows and the save retries against the fresh parent state and re-classifies, instead of landing the flag under a stale not-startable verdict with no stamped time (the child is not yet flagged at that moment, so the parent's own maintenance does not cover it either, and an edit intervening before the flagging save's maintenance could again derive a backdated ready_at).",
    request: z.object({
      id: z.number().int().positive(),
      title: z.string().min(1).optional(),
      people: z.string().nullable().optional(),
      priority: priorityEnum.nullable().optional(),
      action_id: z.number().int().positive().nullable().optional(),
      done: z.boolean().optional(),
      start_at: z.string().nullable().optional(),
      end_at: z.string().nullable().optional(),
      est_start_at: z.string().nullable().optional(),
      est_end_at: z.string().nullable().optional(),
      // 進捗バーの入力（2026-11-18、item 97）：進捗率は 0〜100 の整数、
      // 推定時間は正の数（分）。どちらも null で未設定に戻せる。
      progress_pct: z.number().int().min(0).max(100).nullable().optional(),
      est_minutes: z.number().positive().nullable().optional(),
      // 件数方式の入力：済んだ個数・全個数（どちらも0以上の整数）。
      // どちらかが設定されたサブタスクは件数方式になり、割合は
      // 保存値ではなく done/total から導出される。
      progress_done_count: z.number().int().min(0).nullable().optional(),
      progress_total_count: z.number().int().min(0).nullable().optional(),
      is_returned: z.boolean().optional(),
      // 宿題フラグ（item 139 subtask 1019、2026-11-22）：ステータ
      // スと独立したフラグ。保存が確定したら、着手可能になった時
      // 刻（homework_ready_at）を保存後の分類に合わせて維持する
      // （maintainHomeworkReadyAt）。
      is_homework: z.boolean().optional(),
      route: routeEnum.nullable().optional(),
      attempts: z.number().int().min(1).optional(),
      first_pass: z.boolean().nullable().optional(),
      failure_cause: failureCauseEnum.nullable().optional(),
      recovery_method: recoveryMethodEnum.nullable().optional(),
      failure_outcome: failureOutcomeEnum.nullable().optional(),
      recovery_detail: z.string().nullable().optional(),
      lesson_draft: z.string().trim().max(120).nullable().optional(),
      // 比較のための着手時記録（2026-11-19、検証タブ統計改善）：既存
      // フィールドと同じ流儀（キーがある時だけ変更、null でクリア可）。
      // alt_routes は経路名の配列で受け、重複を除いて JSON 配列文字列
      // で保存する。
      work_type: z.string().nullable().optional(),
      initial_route: routeEnum.nullable().optional(),
      alt_routes: z.array(routeEnum).nullable().optional(),
      difficulty: difficultyEnum.nullable().optional(),
      waiting_role: waitingRoleEnum.nullable().optional(),
      // 計画的な中断・再開（2026-11-19、item 97）：中断・再開の唯一
      // の入口。paused_at / active_since / worked_seconds 自体は
      // 汎用フィールドとして公開しない。どちらか一方だけを単独で
      // 送る（他の項目との併用はエラー）。
      pause_at: z.string().optional(),
      suspend_reason: z.string().trim().min(1).max(120).optional(),
      resume_at: z.string().optional(),
      // 着手モード（2026-11-21、着手2モード化）：開始遷移（未開始→
      // 開始済み）の場合にだけ意味を持つ。順位なしの親では必須で、
      // 未指定なら末尾へ自動登録せずエラーになる。詳細は startWork
      // の mode と同じ（queueStart.ts）。
      mode: queueStartModeEnum.optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      lessons: z.array(lessonRefShape),
      // 確認サブタスクの対応待ち掲載結果（subtask 1319、高3）。
      waiting_surface: waitingSurfaceShape.optional(),
    }),
    privileged: [
      privileged.writePrioritySnapshot,
      privileged.readRecheckSpaceIdentity,
      privileged.readRecheckClientBuildId,
    ],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // 計画的な中断・再開（2026-11-19、item 97 / subtask 388、
      // Codex先生の推奨案）：pause_at / resume_at が送られた保存は
      // 中断・再開専用の経路で処理し、通常保存の処理（着手判定・
      // CAS再試行・親の期間拡張）には入らない。中断・再開は開始
      // 遷移ではないので、着手バッチ・親の再オープン・順位付け・
      // 補償の経路を通さず、親アイテムの status / rank は一切
      // 変更しない。書き込み時点照合は通常保存と同じ基準（読み
      // 取り時点の done / start_at / 版トークン＋中断状態）で行い、
      // 競合したら何も書かずにエラーにする。
      if (args.pause_at !== undefined || args.resume_at !== undefined) {
        if (args.pause_at !== undefined && args.resume_at !== undefined) {
          throw new Error(
            "updateSubtask: pause_at と resume_at は同時に指定できません",
          );
        }
        const otherFieldSent = (
          Object.keys(args) as Array<keyof typeof args>
        ).some(
          (k) =>
            k !== "id" &&
            k !== "pause_at" &&
            (k !== "suspend_reason" || args.pause_at === undefined) &&
            k !== "resume_at" &&
            args[k] !== undefined,
        );
        if (otherFieldSent) {
          throw new Error(
            "updateSubtask: pause_at / resume_at は他の項目と同時に指定できません（中断・再開は単独で送ってください）",
          );
        }
        const pauseRows = await db
          .select()
          .from(schema.subtasks)
          .where(eq(schema.subtasks.id, args.id))
          .limit(1);
        const row = pauseRows[0];
        if (!row) {
          throw new Error("updateSubtask: 対象のサブタスクが見つかりません");
        }
        const nowDate = new Date();
        const casBase = [
          eq(schema.subtasks.id, args.id),
          eq(schema.subtasks.done, row.done),
          row.startAt == null
            ? isNull(schema.subtasks.startAt)
            : eq(schema.subtasks.startAt, row.startAt),
          row.writeToken == null
            ? isNull(schema.subtasks.writeToken)
            : eq(schema.subtasks.writeToken, row.writeToken),
        ];
        if (args.pause_at !== undefined) {
          // 中断：開始済み・未完了・中断中でない行だけ受理する。
          // 今回の稼働区間（pause_at −（active_since ?? start_at））
          // を worked_seconds へ加算してから paused_at を記録する。
          // start_at（初回開始時刻）は変更しない。
          if (row.startAt == null || row.done !== 0 || row.pausedAt != null) {
            throw new Error(
              "updateSubtask: 中断できるのは、開始済み・未完了・中断中でないサブタスクだけです",
            );
          }
          const pauseAt = normalizeNaiveDatetime(args.pause_at);
          const basisIso = row.activeSince ?? row.startAt;
          const basisMs = basisIso ? parseNaiveMs(basisIso) : null;
          const pauseMs = pauseAt ? parseNaiveMs(pauseAt) : null;
          const addSec =
            basisMs != null && pauseMs != null
              ? Math.max(0, Math.floor((pauseMs - basisMs) / 1000))
              : 0;
          const updated = await db
            .update(schema.subtasks)
            .set({
              pausedAt: pauseAt,
              suspendReason: args.suspend_reason ?? null,
              workedSeconds: (row.workedSeconds ?? 0) + addSec,
              updatedAt: nowDate,
              contentUpdatedAt: nowDate,
            })
            .where(and(...casBase, isNull(schema.subtasks.pausedAt)))
            .returning({ id: schema.subtasks.id });
          if (updated.length === 0) {
            throw new Error(
              "updateSubtask: 他の操作との競合のため、中断を記録できませんでした。状態は変更していません",
            );
          }
        } else {
          // 再開：中断中・未完了の行だけ受理する。paused_at を解除
          // し、今回の稼働区間の開始として active_since を記録する。
          if (row.pausedAt == null || row.done !== 0) {
            throw new Error(
              "updateSubtask: 再開できるのは、中断中・未完了のサブタスクだけです",
            );
          }
          const resumeAt = normalizeNaiveDatetime(args.resume_at ?? null);
          const updated = await db
            .update(schema.subtasks)
            .set({
              pausedAt: null,
              suspendReason: null,
              activeSince: resumeAt,
              // 時間目安の起点も再開時刻へそろえる（2026-11-19、
              // item 97）：anchor と active_since が同時に再開時刻
              // になるため、中断期間が anchor からの経過に混ざらず、
              // 稼働中は「現在時刻 − anchor」がそのまま稼働経過と
              // 一致する。
              progressAnchorAt: resumeAt,
              updatedAt: nowDate,
              contentUpdatedAt: nowDate,
            })
            .where(and(...casBase, eq(schema.subtasks.pausedAt, row.pausedAt)))
            .returning({ id: schema.subtasks.id });
          if (updated.length === 0) {
            throw new Error(
              "updateSubtask: 他の操作との競合のため、再開を記録できませんでした。状態は変更していません",
            );
          }
        }
        // 宿題の着手可能になった時刻の維持（item 139 subtask
        // 1019）：中断は blocked、再開は startable への遷移なの
        // で、通常保存と同じ維持処理を通す。
        await maintainHomeworkReadyAt(ctx, args.id);
        const lessons = args.resume_at !== undefined ? await lessonsForSubtask(db, args.id) : [];
        ctx.invalidateQueries();
        await refreshPrioritySnapshot(ctx);
        return { ok: true as const, lessons };
      }
      // 書き込み時点照合と再試行（2026-11-18、Codex先生のレビュー
      // 第5ラウンド指摘1＋第7ラウンド指摘1）：done / start_at を
      // 書き換える全ての書き込みに、「読み取り時点の done /
      // start_at と版トークン（write_token）が保存時にも一致する
      // こと」を条件として含める（CAS）。版トークンまで含めるの
      // は、タイトルだけの編集のような done / start_at を変えない
      // 割り込みも検出するためで、これにより補償が使う保存前
      // スナップショットが、実際に上書きする版と必ず揃う。2つの操作が同じ
      // 保存前の状態（done=true・開始なし）を読んで順に書く場合、
      // 片方ずつは着手遷移に見えなくても、後から書く側は先行する
      // 書き込みで done / start_at が変わっているため条件不一致に
      // なり、その書き込みは確定しない。attemptSave は行を読み
      // 直して着手判定（開始遷移かどうか）からやり直し、開始遷移
      // なら着手バッチ（親の再オープン／末尾採番／依頼保持）を通
      // す。再試行は上限3回で、超えたら競合として失敗を返す。
      // これにより「親が完了・順位なしのまま、開始済み・未完了の
      // サブタスクが残る」最終状態は作られない。
      const MAX_CAS_ATTEMPTS = 3;
      // guide42（2026-11-20、item 162）：この保存でサブタスクが
      // 完了へ遷移したら、その親案件IDを記録する。保存の確定後に
      // 「残りが本人の確認だけになった案件の自動対応待ち移行」の
      // 評価へ渡す（競合で再試行した場合は、最終的に確定した試行の
      // 判定だけが残るよう、試行のたびに上書きする）。
      let startedWork = false;
      let completionTransitionItemId: number | null = null;
      // item 139 subtask 1244：保存が確定したサブタスクの親案件
      // （完了遷移でなくても）。保存後の再評価はこの ID で行う。
      let savedParentItemId: number | null = null;
      // subtask 1319（高3）：確認サブタスクの対応待ち掲載結果。
      // 保存の成否とは別に、応答の waiting_surface へ載せて返す。
      let waitingSurfaceResult: WaitingSurfaceResult | null = null;
      // 宿題 ready_at 維持のための保存前スナップショット（レビュー
      // 指摘 中2）：確定した試行が読み取った保存前の行と、その時点
      // の親案件のステータス・開始予定。保存後も startable な行に
      // ついて、保存前から startable だったかを maintain 側で判定
      // するために使う（試行のたびに上書きし、確定した試行の値だ
      // けが残る）。
      let homeworkBefore:
        | {
            sub: SubtaskRow;
            itemStatus: string | null;
            itemEstStartAt: string | null;
            savedWriteToken?: string | null;
          }
        | undefined;
      // 確定した試行の保存文自身が作った版トークン（レビュー4回
      // 目指摘の修正、subtask 1122）：保存を確定した UPDATE の
      // RETURNING から取る（通常経路は新しい write_token を明
      // 示的に書いてその値を、着手バッチ経路は試行トークンを書
      // いてその値を返す）。保存確定後に別 SELECT で読み直す
      // と、その間に割り込んだ後続操作のトークンを自分の保存
      // 結果として取り込んでしまう窓が残るため、読み直しはし
      // ない。試行のたびにリセットし、書き込みが着地した試行
      // の値だけが残る。
      let savedAttemptToken: string | null | undefined;
      // 開始遷移の当初の判定（2026-11-21、再々審査 高1・高2）：最初の
      // 試行の判定前提が再試行の読み直しで崩れていたら、判定を切り替
      // えずに競合として失敗させるための記録。null は未記録。
      // - startPremiseRanked: 最初の試行で親が順位あり（＝順位維持の
      //   着手）だったか。後続の試行で順位が外れていたら失敗（高2）。
      // - startPremiseInsert: 最初の試行の計画が「挿入」だったか。後
      //   続の試行で親が別操作により順位ありになっていたら、この呼
      //   び出しの挿入は成立していないものとして失敗（高1。別操作が
      //   作った順位に便乗して順位維持の着手として成功させない）。
      // - startPremiseBasis: 最初の試行の着手の根拠（第4回再審査
      //   高2、2026-11-21）：順位なしの待避・復帰待ちを根拠にした
      //   着手で、その根拠が再試行で崩れていたら、挿入へ切り替え
      //   ずに競合として失敗させる。
      let startPremiseRanked: boolean | null = null;
      let startPremiseInsert: boolean | null = null;
      let startPremiseBasis: QueueStartPremiseBasis | null = null;
      const attemptSave = async (): Promise<
        "saved" | "noop" | "conflict"
      > => {
        savedAttemptToken = undefined;
        // 保存前の行を読む。終了日時と done の連動（下記）と、値が
        // 実際に変わったときだけ更新時刻を進める判定、書き込み時点
        // 照合の基準値（読み取り時点の done / start_at）の全てに
        // 現在値が要る。
        const existingRows = await db
          .select()
          .from(schema.subtasks)
          .where(eq(schema.subtasks.id, args.id))
          .limit(1);
        const existing = existingRows[0];
        // 宿題 ready_at の保存前スナップショット（中2）：この試行
        // が読んだ保存前の行と親の状態を記録する。再試行では読み
        // 直した値で上書きされ、確定した試行のスナップショットだ
        // けが maintain へ渡る。
        if (existing) {
          const beforeItemRows = await db
            .select({
              status: schema.items.status,
              estStartAt: schema.items.estStartAt,
            })
            .from(schema.items)
            .where(eq(schema.items.id, existing.itemId))
            .limit(1);
          homeworkBefore = {
            sub: existing,
            itemStatus: beforeItemRows[0]?.status ?? null,
            itemEstStartAt: beforeItemRows[0]?.estStartAt ?? null,
          };
        }
        const patch: Partial<typeof schema.subtasks.$inferInsert> = {};
        if (args.title !== undefined) patch.title = args.title;
        if (args.people !== undefined) patch.people = args.people;
        if (args.priority !== undefined) patch.priority = args.priority;
        if (args.action_id !== undefined) patch.actionId = args.action_id;
        if (args.done !== undefined) patch.done = args.done ? 1 : 0;
        // 日時は受付時に正規化する（指摘4：createSubtask と同じ）。
        if (args.start_at !== undefined)
          patch.startAt = normalizeNaiveDatetime(args.start_at);
        if (args.end_at !== undefined)
          patch.endAt = normalizeNaiveDatetime(args.end_at);
        if (args.est_start_at !== undefined)
          patch.estStartAt = normalizeNaiveDatetime(args.est_start_at);
        if (args.est_end_at !== undefined)
          patch.estEndAt = normalizeNaiveDatetime(args.est_end_at);
        if (args.est_minutes !== undefined)
          patch.estMinutes = args.est_minutes;
        if (args.progress_done_count !== undefined)
          patch.progressDoneCount = args.progress_done_count;
        if (args.progress_total_count !== undefined)
          patch.progressTotalCount = args.progress_total_count;
        if (args.is_returned !== undefined)
          patch.isReturned = args.is_returned ? 1 : 0;
        if (args.is_homework !== undefined)
          patch.isHomework = args.is_homework ? 1 : 0;
        if (args.route !== undefined) patch.route = args.route;
        if (args.attempts !== undefined) patch.attempts = args.attempts;
        if (args.first_pass !== undefined)
          patch.firstPass =
            args.first_pass == null ? null : args.first_pass ? 1 : 0;
        if (args.failure_cause !== undefined)
          patch.failureCause = args.failure_cause;
        if (args.recovery_method !== undefined)
          patch.recoveryMethod = args.recovery_method;
        if (args.failure_outcome !== undefined)
          patch.failureOutcome = args.failure_outcome;
        if (args.recovery_detail !== undefined)
          patch.recoveryDetail = args.recovery_detail;
        if (args.lesson_draft !== undefined) patch.lessonDraft = args.lesson_draft;
        if (args.work_type !== undefined) patch.workType = args.work_type;
        if (args.initial_route !== undefined)
          patch.initialRoute = args.initial_route;
        if (args.alt_routes !== undefined)
          patch.altRoutes = encodeAltRoutes(args.alt_routes);
        if (args.difficulty !== undefined)
          patch.difficulty = args.difficulty;
        if (args.waiting_role !== undefined)
          patch.waitingRole = args.waiting_role;
        // 実績の終了日時（end_at）と done の連動（2026-11-18、Codex
        // 先生の実装レビュー対応）：end_at に値が入る保存では done=true
        // も同時に確定し、done を外す保存では end_at も一緒に外す。
        // これをしないと、終了日時だけ入れた行が「完了」と「作業中」を
        // 同時に出してしまう。end_at と done の両方が明示された場合は
        // end_at の有無を正とする。
        // ただし連動は「end_at の値が実際に変わったとき」だけに限る
        // （2026-11-18、Codex先生の再レビュー対応・回帰修正）：編集
        // フォームは終了欄が空だと毎回 end_at: null を送ってくるため、
        // 値が変わっていないのに連動させると、チェックボックスで完了に
        // した行のタイトルを直すだけで done=false に戻ってしまう。
        // さらに連動の発動条件は「空欄⇔入力済み」の切り替わりだけに
        // 限定する（2026-11-18、Codex先生の再々レビュー対応）：日時→
        // 別の日時への訂正は「終了した事実」自体は変わらないので、
        // done は触らない（未完了のまま終了日時だけ先に記録した行を、
        // 日時の訂正で勝手に完了にしない）。空→日時ありで done=true、
        // 日時あり→空で done=false。未来の日時も「入力済み」として
        // 扱い即完了にする：end_at は実績欄であり、値が入ったこと
        // 自体が「終わった」という記録なので、未来かどうかで完了を
        // 保留すると「終了日時が入っているのに未完了」の不整合が
        // 残る（当日の 23:59 など、その日の実績を先に書く運用とも
        // 整合しない）。行が読めなかった場合は従来どおり end_at の
        // 有無で決める。
        const endAtFlipsEmptiness =
          patch.endAt !== undefined &&
          (!existing || (existing.endAt == null) !== (patch.endAt == null));
        if (endAtFlipsEmptiness) {
          patch.done = patch.endAt != null ? 1 : 0;
        } else if (patch.endAt === undefined && patch.done === 0) {
          patch.endAt = null;
        }
        // 未来の実績開始は推定へ寄せる（2026-11-18、Codex先生の実装
        // レビュー指摘5、createSubtask と同じ規則）：保存後の状態が
        // 「未完了かつ実績開始が未来」になる場合は、実績の開始を
        // 空にして、その日時を推定欄（est_start_at）へ移す。時刻の
        // 到来だけで「作業中」に化け、その時点で自動キュー入りも
        // 走らない経路を塞ぐため。開始日時がこの保存で送られてきた
        // 場合は推定欄をその値で置き換え、保存前の行から来ただけの
        // 場合（旧データの未来開始）は推定欄が空のときだけ移す
        // （既にある推定は壊さない）。
        {
          const mergedDone =
            patch.done !== undefined ? patch.done : existing?.done;
          // 未来判定は正規化した値同士で比較する（指摘4：保存前の行
          // に空白区切りが残っていてもすり抜けないようにする）。
          const mergedStart = normalizeNaiveDatetime(
            patch.startAt !== undefined ? patch.startAt : existing?.startAt,
          );
          if (
            mergedDone === 0 &&
            mergedStart != null &&
            cmpNaive(mergedStart, tokyoNowNaive(new Date())) > 0
          ) {
            const startCameFromSave = patch.startAt !== undefined;
            patch.startAt = null;
            if (
              startCameFromSave ||
              (patch.estStartAt === undefined && existing?.estStartAt == null)
            ) {
              patch.estStartAt = mergedStart;
            }
          }
        }
        // 計画的な中断まわりの保存時調整（2026-11-19、item 97）：
        // - 完了への遷移（未完了→完了）では、中断中でなければ最後の
        //   稼働区間（end_at −（active_since ?? start_at）。end_at の
        //   記録が無ければ保存時刻）を worked_seconds へ加算してから
        //   閉じ、中断状態（paused_at / active_since）は解除する。
        //   中断中のまま完了する場合は加算しない（中断区間は実働
        //   ではない）。
        // - 完了→未完了へ戻す（再オープン）保存では、新しい稼働区間
        //   の起点として active_since に保存時刻を記録し直す（前回
        //   の区間は worked_seconds に積算済みなので、起点を初回
        //   開始のままにすると二重に数えてしまう）。
        // - 実績の開始をクリアする保存では、中断状態も一緒に解除
        //   する（開始が無い行に paused_at / active_since が残ら
        //   ないようにする不変条件）。
        if (existing) {
          const resultDoneAdj =
            patch.done !== undefined ? patch.done : existing.done;
          if (existing.done === 0 && resultDoneAdj === 1) {
            if (existing.pausedAt == null) {
              const basisIso = existing.activeSince ?? existing.startAt;
              const basisMs = basisIso ? parseNaiveMs(basisIso) : null;
              if (basisMs != null) {
                const endIso =
                  patch.endAt !== undefined ? patch.endAt : existing.endAt;
                const endMs =
                  endIso != null
                    ? parseNaiveMs(endIso)
                    : parseNaiveMs(tokyoNowNaive(new Date()));
                if (endMs != null) {
                  const addSec = Math.max(
                    0,
                    Math.floor((endMs - basisMs) / 1000),
                  );
                  if (addSec > 0) {
                    patch.workedSeconds =
                      (existing.workedSeconds ?? 0) + addSec;
                  }
                }
              }
            }
            patch.pausedAt = null;
            patch.activeSince = null;
          } else if (
            existing.done === 1 &&
            resultDoneAdj === 0 &&
            existing.pausedAt == null
          ) {
            const resultStartAdj =
              patch.startAt !== undefined ? patch.startAt : existing.startAt;
            if (resultStartAdj != null) {
              patch.activeSince = tokyoNowNaive(new Date());
            }
          }
          if (patch.startAt === null) {
            patch.pausedAt = null;
            patch.activeSince = null;
          }
        }
        // 実効差分が空なら、後続処理の前に成功を返す（2026-11-18、
        // Codex先生の再々レビュー対応）：updateSubtask({id}) のような
        // 差分ゼロの呼び出しや、全項目が保存前の値と同値の再送では、
        // 本体の更新を飛ばすだけでなく、親案件の期間拡張・スナップ
        // ショット再出力・更新時刻の前進も一切行わない。判定は
        // 「項目が送られたか」ではなく保存前の値との比較で行う
        // （同値の再送は差分ではない）。行が読めなかった場合は、
        // 送られた項目が1つでもあれば差分ありとして従来どおり進む。
        const hasEffectiveDiff = (
          Object.keys(patch) as Array<keyof typeof patch>
        ).some((key) => {
          const next = patch[key];
          if (next === undefined) return false;
          if (!existing) return true;
          return next !== existing[key as keyof typeof existing];
        });
        if (!hasEffectiveDiff) return "noop";
        // サブタスクの内容変更時刻は「内容が本当に変わった時刻」の記録
        // として残す。内容の変更（タイトル・完了・期間・実行記録など）
        // のときだけ updatedAt と一緒に進め、優先度・アクション所属
        // だけの変更（整理操作）ではどちらも進めない。判定は「項目が
        // 送られたか」ではなく保存前の値との比較で行う（2026-11-18、
        // Codex先生の実装レビュー対応）：編集フォームは全項目を毎回
        // 送信するため、項目の有無で判定すると無変更保存でも時刻が
        // 進み、「確認が必要」（開始・更新から3時間）が開いて保存する
        // だけで消えてしまう。行が存在しない場合は従来どおり項目の
        // 有無で判定する。
        const contentKeys = [
          "title",
          "people",
          "done",
          "startAt",
          "endAt",
          "estStartAt",
          "estEndAt",
          "progressPct",
          "estMinutes",
          "progressDoneCount",
          "progressTotalCount",
          "isReturned",
          "isHomework",
          "route",
          "attempts",
          "firstPass",
          "failureCause",
          "recoveryMethod",
          "failureOutcome",
          "recoveryDetail",
          "lessonDraft",
          "workType",
          "initialRoute",
          "altRoutes",
          "difficulty",
        ] as const;
        const contentChanged = contentKeys.some((key) => {
          const next = patch[key];
          if (next === undefined) return false;
          if (!existing) return true;
          return next !== existing[key];
        });
        if (contentChanged) {
          const now = new Date();
          patch.updatedAt = now;
          patch.contentUpdatedAt = now;
        }
        // 宿題への新規指定は、フラグと着手可能時刻を同じ書き込み
        // で確定させる（レビュー5回目指摘の修正、subtask 1127）：
        // この保存で初めて宿題に指定される行について、保存後の
        // 状態が startable なら homework_ready_at に指定時刻
        // （この保存の時刻）を patch へ入れて、フラグと一緒に書
        // き込む。従来はフラグだけが先に確定し、保存後の維持処
        // 理が走るまでの間に割り込んだ別操作（タイトルだけの編
        // 集など）が「保存前から宿題で着手可能、保存時刻は未設
        // 定」と読んで、作成時刻や開始ゲートから導出した古い時
        // 刻を保存してしまい、指定側の維持はトークンの前進を検
        // 知して before を使わないため、その古い時刻が残って候
        // 補の並び順が変わっていた。同じ書き込みで確定していれ
        // ば、割り込んだ操作の維持は「保存済みの時刻を保持す
        // る」分岐で拾うため、古い時刻が入り込む余地が無い。
        // startable でない行（完了・未来予定・中断中など）は従
        // 来どおり保存後の維持処理が null にそろえる。判定は保
        // 存前スナップショットの親条件と、保存後の行（existing
        // に patch を重ねたもの）で行う。
        if (
          existing &&
          homeworkBefore &&
          existing.isHomework === 0 &&
          patch.isHomework === 1
        ) {
          const mergedSub = {
            ...existing,
            ...patch,
          } as unknown as SubtaskRow;
          const stampNow = new Date();
          const mergedAvailability = classifySubtaskAvailability({
            itemStatus: homeworkBefore.itemStatus,
            itemEstStartAt: homeworkBefore.itemEstStartAt,
            sub: mergedSub,
            nowMs:
              parseNaiveMs(tokyoNowNaive(stampNow)) ??
              stampNow.getTime(),
          });
          if (mergedAvailability.category === "startable") {
            patch.homeworkReadyAt = tokyoNowNaive(stampNow);
          }
        }
        // 差分が空（id だけの呼び出し等）なら書き込み自体をしない
        // （2026-11-18、Codex先生の再レビュー対応）：空の patch を
        // そのまま set() に渡すと更新処理がエラーになるため、成功
        // として返す。
        if (Object.keys(patch).length > 0) {
          // 作業開始の単一入口（2026-11-18）：この保存でサブタスクが
          // 「開始済み・未完了」へ新たに遷移する場合は作業開始なの
          // で、startWork と同じヘルパーで親案件の再オープン／末尾
          // 順位を計算し、サブタスク更新と同じDBバッチで確定させる。
          // 既に開始済みだったサブタスクの通常編集では発動しない。
          const nowNaive = tokyoNowNaive(new Date());
          const resultDone =
            patch.done !== undefined ? patch.done : existing?.done;
          const resultStart =
            patch.startAt !== undefined ? patch.startAt : existing?.startAt;
          const wasStarted = existing
            ? isStartedUnfinishedRow(existing, nowNaive)
            : false;
          // 開始判定は日時として比較する（指摘4：秒付きの開始を分
          // 精度の現在時刻と文字列比較すると誤判定する）。
          const isStarted =
            resultDone === 0 &&
            resultStart != null &&
            cmpNaive(resultStart, nowNaive) <= 0;
          // 時間目安の起点（progress_anchor_at）の更新規則
          // （2026-11-19、item 97）：サーバーがこの保存と同じ
          // UPDATE／バッチで設定する（updateSubtask の引数としては
          // 公開しない、paused_at 等と同じ扱い）。
          // - 進捗フィールド（progress_pct／progress_done_count／
          //   progress_total_count）のいずれかが実際に変化したら、
          //   書き込み時刻（正規化を通したサーバー現在時刻）に
          //   する。項目が含まれていても値が変わらない再送では
          //   動かさない。
          // - この保存が開始遷移なら、書き込み後の progress_pct
          //   の有無によらず開始時刻にする（2026-11-19、subtask
          //   508 で実績必須の条件を外した：実績未記録の開始では
          //   起点が立たず、開始直後の進捗バーが 0% のまま動か
          //   なかったため）。進捗の変化と開始が同じ保存で重なっ
          //   たら、記録時点である書き込み時刻を優先する。
          // - 中断（pause_at 経路）では変更せず、再開（resume_at
          //   経路）では再開時刻へそろえる。完了では変更しない。
          startedWork = Boolean(existing && !wasStarted && isStarted);
          if (existing) {
            const progressChanged = (
              [
                "progressPct",
                "progressDoneCount",
                "progressTotalCount",
              ] as const
            ).some(
              (key) =>
                patch[key] !== undefined && patch[key] !== existing[key],
            );
            if (progressChanged) {
              patch.progressAnchorAt = nowNaive;
            } else if (!wasStarted && isStarted) {
              if (resultStart != null) {
                patch.progressAnchorAt =
                  normalizeNaiveDatetime(resultStart) ?? resultStart;
              }
            }
          }
          // 書き込み時点照合（第5ラウンド指摘1＋第7ラウンド指摘1）：
          // この試行が読み取った done / start_at に加えて、読み取り
          // 時点の版トークン（write_token）も、書き込みの瞬間に
          // 一致していることを全ての書き込み経路の条件にする。
          // done / start_at だけの照合では、読み取りの後に別操作が
          // タイトルだけを保存しても（done / start_at は不変だが
          // トークンはトリガーで進む）この試行の書き込みが通って
          // しまい、その後の補償（保存前の値への復元）が割り込んだ
          // 編集ごと巻き戻してしまう。トークンまで含めれば、間に
          // 何かしらの書き込みが挟まった時点で条件不一致になり、
          // 書き込みは0行になって "conflict" として読み直し・着手
          // 判定のやり直しに回る。読み直した行が補償の保存前
          // スナップショットになるため、スナップショットは実際に
          // 上書きする版（割り込んだ編集を含む状態）と必ず揃う。
          // 行が読めなかった場合は従来どおり ID だけの条件で書く
          // （更新は0行でも成功扱いの従来挙動を維持する）。
          const casConditions: Array<
            ReturnType<typeof eq> | ReturnType<typeof sql>
          > = [eq(schema.subtasks.id, args.id)];
          if (existing) {
            casConditions.push(eq(schema.subtasks.done, existing.done));
            casConditions.push(
              existing.startAt == null
                ? isNull(schema.subtasks.startAt)
                : eq(schema.subtasks.startAt, existing.startAt),
            );
            casConditions.push(
              existing.writeToken == null
                ? isNull(schema.subtasks.writeToken)
                : eq(schema.subtasks.writeToken, existing.writeToken),
            );
          }
          // 宿題への新規指定では、指定時刻の判定に使った親の分
          // 類条件（status / est_start_at）も保存条件に含める
          // （レビュー6回目指摘の修正、subtask 1133）：1127 の同
          // 時確定は「保存前スナップショットの親条件で分類した
          // 結果」を patch に入れるが、その読み取りの後に親の状
          // 態が変わると（操作Aが親を結果待ちと読んだ後、子の
          // 保存前に操作Bが結果待ちを解除するケース）、Aは古い
          // 親状態で「着手可能でない」と判定したままフラグだけ
          // を確定できてしまう。解除時点では子はまだ宿題でない
          // ため親側の維持対象にも入らず、フラグ確定からAの維
          // 持までの間に割り込んだタイトルだけの編集が、作成時
          // 刻などから導出した古い時刻を保存して候補順がずれ
          // る。親条件まで含めれば、親が変わった保存は子の照合
          // が一致していても0行になり、読み直し・再判定に回
          // る。再試行では新しい親状態で分類し直すため、着手可
          // 能なら指定時刻がフラグと同じ書き込みで確定する。
          if (
            existing &&
            homeworkBefore &&
            existing.isHomework === 0 &&
            patch.isHomework === 1
          ) {
            casConditions.push(
              sql`EXISTS (SELECT 1 FROM ${schema.items} WHERE ${schema.items.id} = ${existing.itemId} AND ${schema.items.status} IS ${homeworkBefore.itemStatus} AND ${schema.items.estStartAt} IS ${homeworkBefore.itemEstStartAt})`,
            );
          }
          let batched = false;
          if (existing && !wasStarted && isStarted) {
            const itemRows = await db
              .select()
              .from(schema.items)
              .where(eq(schema.items.id, existing.itemId))
              .limit(1);
            const parentItem = itemRows[0];
            if (parentItem) {
              // 親の再オープン／末尾順位は、バッチ内の書き込み時点
              // 条件付き UPDATE（buildWorkStartBatchItemUpdate）が
              // 書き込み時点の現在値から判定する（指摘1）。加えて
              // 親 UPDATE には「サブタスクが開始状態になっている
              // こと」の EXISTS 条件を付ける：照合不一致でサブタスク
              // 更新が0行だった場合、親だけが再オープン／採番され
              // ることもない（writtenStart は、この保存の適用後に
              // サブタスクが持つはずの start_at）。
              // 第6ラウンド指摘1：EXISTS には値（done / start_at）
              // だけでなく「この試行が子に書いた固有の版トークン」
              // まで含める。別操作が先に同じ開始日時で着手していた
              // 場合、後続の子の UPDATE は CAS 不一致で0行でも、値
              // だけの EXISTS は先行操作が作った行に一致してしまい、
              // 再試行の前に親の更新時刻だけが書き換わっていた。
              // 子の更新がこの試行のトークンを書けた場合にだけ親の
              // EXISTS が成立する形にすれば、子の更新が通った場合
              // にだけ親を更新できる（トークンを SET で明示する
              // ため、migration 0029 の自動バンプトリガーは発火
              // せず、行には試行のトークンがそのまま残る）。
              // 当初の判定の前提崩壊チェック（2026-11-21、再々審査
              // 高1・高2）：最初の試行で親が順位あり（順位維持の着
              // 手）と判定していたのに再試行で順位が外れていたら、
              // 挿入へ切り替えずに競合として失敗させる。逆に、最初
              // の試行で「挿入」と判定していたのに再試行で親が順位
              // ありになっていたら、別操作が作った順位に便乗せず競
              // 合として失敗させる。
              if (startPremiseRanked === null) {
                startPremiseRanked = parentItem.rank != null;
              } else if (startPremiseRanked && parentItem.rank == null) {
                throw new Error(
                  "updateSubtask: 着手の前提だった親案件の順位が別の操作で外れたため、開始を確定できませんでした（順位維持の着手を挿入へ切り替えることはしません）。サブタスクは開始していません",
                );
              } else if (startPremiseInsert === true && parentItem.rank != null) {
                throw new Error(
                  "updateSubtask: 着手の前提だった親案件の順位なしの状態が別の操作で変わったため、開始を確定できませんでした（挿入の着手が、別操作が付けた順位への順位維持の着手に化けることはありません）。サブタスクは開始していません",
                );
              }
              // 第4回再審査 高2（2026-11-21）：waiting／restore の根拠
              // も再試行で照合する。初回計画が待避・復帰待ちを根拠に
              // 順位なしの着手を計画し、バッチ直前に待避だけが解除さ
              // れていた場合、初回の書き込みは新しいゲートで止まるが、
              // 従来は再試行で根拠の変化を検出できず、挿入計画へ切り替
              // えて着手に成功した。根拠が崩れていたら挿入へ切り替えず
              // 競合として失敗させる。読み直しが失敗した場合は崩壊なし
              // として扱う（queueNonePremiseCollapsed と同じ考え方）。
              // 逆方向（挿入計画→再試行で待避になった場合）は basis が
              // null のため発火せず、従来どおり待避のまま順位を付けず
              // に着手する。初回試行では startPremiseBasis が null の
              // ため発火しない。
              if (
                startPremiseBasis === "waiting" ||
                startPremiseBasis === "restore"
              ) {
                const basisCollapsed = await queueNonePremiseCollapsed(
                  ctx,
                  parentItem.id,
                  startPremiseBasis,
                );
                if (basisCollapsed) {
                  throw new Error(
                    "updateSubtask: 着手の前提だった待避・復帰待ちの状態が別の操作で変わったため、開始を確定できませんでした（待避を根拠にした着手を挿入へ切り替えることはしません）。サブタスクは開始していません",
                  );
                }
              }
              const writtenStart =
                patch.startAt !== undefined
                  ? patch.startAt
                  : existing.startAt;
              const attemptToken = newWriteToken();
              // 着手の順位計画（2026-11-21、着手2モード化）：開始遷移
              // でも startWork と同じ判定を通す。順位なしの親で mode
              // 未指定・keep 指定・固定で挿入不可なら、ここでエラー
              // にして何も書かない。挿入が要る場合は挿入文をバッチ
              // の先頭に入れ、サブタスク更新の CAS 条件と親 UPDATE
              // のゲートに順位ゲートを合成する。挿入文自体はサブタ
              // スクの CAS 照合（読み取り時点の done／start_at／版
              // トークン）を条件に含めるため、照合が外れる保存では
              // 挿入も着地しない（順位だけが先に動くことはない）。
              const { plan: queuePlan, restorePending: queueRestorePending } =
                await planQueueStartForItem(ctx, parentItem, args.mode);
              if (queuePlan.kind === "error") {
                throw new Error(
                  `updateSubtask: ${queuePlan.error}（現在のキューの順番: ${queuePlan.currentOrderedIds.join(", ")}）`,
                );
              }
              // 第5回再審査 高3：再試行では、計画を立て直した時点
              // でも当初の根拠が生きているかを照合する（startWork
              // と同じ）。冒頭チェックと計画読み取りの間に根拠が
              // 解消されていたら、挿入計画へ切り替えず競合にする。
              if (
                (startPremiseBasis === "waiting" ||
                  startPremiseBasis === "restore") &&
                queueStartPremiseBasis(
                  parentItem.rank,
                  parentItem.status,
                  queueRestorePending,
                ) !== startPremiseBasis
              ) {
                throw new Error(
                  "updateSubtask: 着手の前提だった待避・復帰待ちの状態が別の操作で変わったため、開始を確定できませんでした（待避を根拠にした着手を挿入へ切り替えることはしません）。サブタスクは開始していません",
                );
              }
              // 最初の試行の計画種別を記録する（再試行での前提崩壊
              // チェック用。2026-11-21、再々審査 高1）。第4回再審査
              // 高2：待避・復帰待ちの根拠（basis）も一緒に記録する。
              if (startPremiseInsert === null) {
                startPremiseInsert = queuePlan.kind === "insert";
              }
              if (startPremiseBasis === null) {
                startPremiseBasis = queueStartPremiseBasis(
                  parentItem.rank,
                  parentItem.status,
                  queueRestorePending,
                );
              }
              const insertPlan =
                queuePlan.kind === "insert" ? queuePlan : null;
              const rankGate = insertPlan
                ? queueInsertLandedGate(insertPlan)
                : null;
              // 再々審査 高1・高2（2026-11-21）：サブタスク更新の条件
              // に、挿入の証明ゲート（直前の文＝挿入文の changes()）
              // と順位維持の前提ゲートを合成する。親 UPDATE の条件
              // にも前提ゲートを加え、前提が崩れた試行ではサブタスク
              // も親も書かれない（親の更新時刻が残らない）。
              // 第3回再審査 高1（2026-11-21）：順位なしの待避・復帰
              // 待ちを根拠にした着手にも、同じ前提ゲートを付ける。
              const premiseGate = queueStartPremiseGate(
                parentItem.id,
                parentItem.rank,
                parentItem.status,
                queueRestorePending,
              );
              const subtaskConditions: Array<
                ReturnType<typeof eq> | ReturnType<typeof sql>
              > = [...casConditions];
              if (rankGate) subtaskConditions.push(rankGate);
              if (insertPlan) {
                subtaskConditions.push(queueInsertProofGate(insertPlan));
              }
              if (premiseGate) subtaskConditions.push(premiseGate);
              const subtaskExistsCondition = sql`EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE ${schema.subtasks.id} = ${args.id} AND ${schema.subtasks.done} = 0 AND ${schema.subtasks.startAt} = ${writtenStart} AND ${schema.subtasks.writeToken} = ${attemptToken})`;
              const parentConditionParts: Array<
                ReturnType<typeof sql>
              > = [subtaskExistsCondition];
              if (rankGate) parentConditionParts.push(rankGate);
              if (premiseGate) parentConditionParts.push(premiseGate);
              const parentCondition = sql.join(
                parentConditionParts,
                sql` AND `,
              );
              const statements: BatchItem<"sqlite">[] = [];
              if (insertPlan) {
                const casGuard = sql`EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE ${schema.subtasks.id} = ${args.id} AND ${schema.subtasks.done} = ${existing.done} AND ${existing.startAt == null ? sql`${schema.subtasks.startAt} IS NULL` : sql`${schema.subtasks.startAt} = ${existing.startAt}`} AND ${existing.writeToken == null ? sql`${schema.subtasks.writeToken} IS NULL` : sql`${schema.subtasks.writeToken} = ${existing.writeToken}`})`;
                statements.push(
                  buildQueueInsertStatement(ctx, insertPlan, casGuard),
                );
              }
              const subResultIndex = statements.length;
              statements.push(
                db
                  .update(schema.subtasks)
                  .set({ ...patch, writeToken: attemptToken })
                  .where(and(...subtaskConditions))
                  .returning({
                    id: schema.subtasks.id,
                    writeToken: schema.subtasks.writeToken,
                  }),
                buildWorkStartBatchItemUpdate(
                  ctx,
                  parentItem,
                  resultStart as string,
                  new Date(),
                  parentCondition,
                ),
              );
              const results = await runWorkBatch(ctx, statements);
              const subResult = results[subResultIndex] as
                | Array<{ id: number; writeToken: string | null }>
                | undefined;
              if (!subResult || subResult.length === 0) {
                // 照合不一致：この保存は確定していない（親の更新も
                // EXISTS 条件で抑止され、バッチ内の他の変更は無い）。
                // 読み直して着手判定からやり直す。
                return "conflict";
              }
              // この保存が作った版のトークンは、書き込み文自身が
              // 返した値（＝試行トークン）を使う（レビュー4回目
              // 指摘の修正、subtask 1122）。
              savedAttemptToken = subResult[0]?.writeToken ?? null;
              batched = true;
              // 着手の事後検証（指摘1、startWork / createSubtask と
              // 同じ）：確定後の親の実状態を検証し、不整合（完了の
              // まま／ステータスなしで順位なし）が修復できなければ、
              // この保存で開始状態にしたサブタスクを保存前の値へ
              // 戻して着手自体を取り消す。
              const check = await ensureWorkStartParentConsistent(
                ctx,
                existing.itemId,
                resultStart as string,
                new Date(),
                args.mode,
                // 挿入による修復は、当初の計画が挿入だった場合だけ
                // に許す（2026-11-21、再々審査 高2）。
                // 第6回再審査 高：ここへ到達した試行はサブタスク
                // 更新が書けたことが確定しており、その書き込み条
                // 件には挿入の証明ゲート（挿入文が計画どおりの行
                // 数を書き換えたこと）が含まれるため、挿入計画が
                // あった試行では着地がバッチで確認できている。
                // 第8回再審査 高：着手の確定は挿入の有無にかかわ
                // らないため startConfirmed も渡す。
                {
                  allowInsertRepair: insertPlan != null,
                  insertPlan,
                  insertLandedConfirmed: insertPlan != null,
                  startConfirmed: true,
                },
              );
              if (!check.consistent) {
                // 補償は版トークン照合つきで戻す（2026-11-18、
                // Codex先生のレビュー第6ラウンド指摘2）。第4ラウン
                // ドまではフィールドの値だけを照合していたため、
                // 後続操作が同じ値を保存して版（トークン）だけが
                // 進んだ行でも、古い値に戻せてしまった。そこで復元
                // の条件に「行の版トークンが、この保存が書いた
                // attemptToken のままであること」を加える：トークン
                // が一致している間は後続の書き込みが一切無いことが
                // トリガー（migration 0029）で保証されるので、値の
                // 照合は不要になり、変更したフィールドを一括で保存
                // 前の値へ戻せる。トークンが進んでいる行は復元が
                // 0行になり、後続の版をそのまま保持する（その旨を
                // エラー文面でも正直に伝える）。
                // 第7ラウンド指摘2：復元が0行だった場合は行を ID で
                // 読み直し、「後続の版が残っている（現況つき）」と
                // 「別操作ですでに削除済み」をエラー文面で区別する
                // （0行の理由はこの2通りで、従来はどちらも同じ
                // 「後続の版を保持した」文面だった）。
                // 第8ラウンド指摘2：復元の書き込み自体、または0行後
                // の読み直しで例外が出ても、取得済みの事実（復元が
                // 0行だったこと等）がエラー文面から落ちないように
                // する。確認できなかった場合は「確認不能」と明示
                // し、対象の ID は必ず文面に残す。
                const existingRaw = existing as unknown as Record<
                  string,
                  unknown
                >;
                const patchRaw = patch as unknown as Record<string, unknown>;
                const restore: Record<string, unknown> = {};
                for (const key of Object.keys(patch)) {
                  if (key === "updatedAt" || key === "contentUpdatedAt")
                    continue;
                  const written = patchRaw[key];
                  const original = existingRaw[key] ?? null;
                  if (written === original) continue;
                  restore[key] = original;
                }
                let restored = Object.keys(restore).length === 0;
                if (!restored) {
                  restore.updatedAt = new Date();
                  restore.contentUpdatedAt = new Date();
                  let restoredRows: Array<{ id: number }>;
                  try {
                    restoredRows = await db
                      .update(schema.subtasks)
                      .set(
                        restore as Partial<
                          typeof schema.subtasks.$inferInsert
                        >,
                      )
                      .where(
                        and(
                          eq(schema.subtasks.id, args.id),
                          eq(schema.subtasks.writeToken, attemptToken),
                        ),
                      )
                      .returning({ id: schema.subtasks.id });
                  } catch (e) {
                    throw new Error(
                      `updateSubtask: 親案件が完了のまま着手を確定できませんでした（書き込み時点の状態が読み取りと競合しています）。補償の復元処理自体が失敗したため、サブタスク（id=${args.id}）の状態は確認不能です: ${e instanceof Error ? e.message : String(e)}`,
                    );
                  }
                  restored = restoredRows.length > 0;
                }
                if (restored) {
                  throw new Error(
                    "updateSubtask: 親案件が完了のまま着手を確定できませんでした（書き込み時点の状態が読み取りと競合しています）。サブタスクは保存前の状態に戻しました",
                  );
                }
                // 復元が0行：行を読み直して0行の理由を区別する
                // （第7ラウンド指摘2）。残っていれば後続の版の
                // 現況（id・タイトル・done・start_at）を文面に
                // 含め、無ければ「すでに削除済み」と明示する。
                // 読み直し自体が失敗したら、取得済みの「復元は
                // 0行だった」という事実を残したまま「確認不能」
                // として返す（第8ラウンド指摘2）。
                let surviving: z.infer<
                  typeof survivingSubtaskStateShape
                > | null;
                try {
                  surviving = await readSurvivingSubtaskState(ctx, args.id);
                } catch (e) {
                  throw new Error(
                    `updateSubtask: 親案件が完了のまま着手を確定できませんでした（書き込み時点の状態が読み取りと競合しています）。保存前の状態への復元は0行でしたが、残存状態の読み直しに失敗したため、サブタスク（id=${args.id}）の状態は確認不能です: ${e instanceof Error ? e.message : String(e)}`,
                  );
                }
                throw new Error(
                  surviving
                    ? `updateSubtask: 親案件が完了のまま着手を確定できませんでした（書き込み時点の状態が読み取りと競合しています）。サブタスクはその後に別操作で編集されていたため保存前の状態には戻さず、後続の版を保持しました（残存サブタスク: id=${surviving.id}、タイトル「${surviving.title}」、done=${surviving.done}、start_at=${surviving.start_at ?? "なし"}）`
                    : "updateSubtask: 親案件が完了のまま着手を確定できませんでした（書き込み時点の状態が読み取りと競合しています）。サブタスクはすでに別操作で削除済みでした（保存前の状態への復元対象は残っていません）",
                );
              }
            }
          }
          if (!batched) {
            // 版トークンはこの保存が新しい値を明示的に書く（レ
            // ビュー4回目指摘の修正、subtask 1122）：トークンを
            // 書かない UPDATE ではトリガー（migration 0029）が
            // 保存後に別値へ進めるため、RETURNING が返すのは文
            // 自身が書いた値ではなく書き換え前の値になってしま
            // う。明示的に書けばトリガーは発火せず、RETURNING
            // が返す値がそのまま「この保存が作った版」のトーク
            // ンになる。
            const saveToken = newWriteToken();
            const updated = await db
              .update(schema.subtasks)
              .set({ ...patch, writeToken: saveToken })
              .where(and(...casConditions))
              .returning({
                id: schema.subtasks.id,
                writeToken: schema.subtasks.writeToken,
              });
            if (existing && updated.length === 0) {
              // 照合不一致：読み取り時点から done / start_at が
              // 変わっている。何も書かずに読み直しへ回す。
              return "conflict";
            }
            if (updated.length > 0) {
              savedAttemptToken = updated[0]?.writeToken ?? null;
            }
          }
        }
        // サブタスクがメインより伸びたら、メインの期間も伸ばす。
        if (existing) await expandItemToSubtasks(ctx, existing.itemId);
        // guide42：この試行で未完了→完了へ遷移したかを記録する
        // （end_at 連動で patch.done が決まった後の最終値で判定）。
        completionTransitionItemId =
          existing && existing.done === 0 && patch.done === 1
            ? existing.itemId
            : null;
        // item 139 subtask 1244：保存が確定した親案件を覚えておく
        // （完了遷移でなくても、保存後の再評価の対象にする）。
        savedParentItemId = existing ? existing.itemId : null;
        return "saved";
      };
      let outcome: "saved" | "noop" | "conflict" = "conflict";
      for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
        outcome = await attemptSave();
        if (outcome !== "conflict") break;
      }
      if (outcome === "conflict") {
        throw new Error(
          "updateSubtask: 他の操作との競合が解消せず、保存を確定できませんでした（読み取り後に done / start_at / 版トークンが変わり続けています）。状態は変更していません",
        );
      }
      const lessons = outcome === "saved" && startedWork ? await lessonsForSubtask(db, args.id) : [];
      if (outcome === "saved") {
        // guide42（2026-11-20、item 162）＋ item 139 subtask 1244：
        // 保存が確定したら、完了遷移に限らず親案件を評価し、残り
        // が本人の確認だけになっていれば自動で対応待ちへ移す（移
        // 行先の状態でスナップショットを出すため、評価は再出力よ
        // り先。最後の未完了の waiting_role を 'confirmation' へ
        // 変える保存や、確認サブタスクの再開もここで拾う）。
        if (savedParentItemId != null) {
          await moveItemToWaitingIfOnlyConfirmationsRemain(
            ctx,
            savedParentItemId,
          );
        }
        // 宿題の着手可能になった時刻の維持（item 139 subtask
        // 1019）：保存後の状態で分類し直し、ready_at をそろえる。
        // 保存前スナップショットを渡し、保存前から startable だっ
        // た行では実効時刻を保持する（中2）。
        // 再々レビュー 中2（subtask 1119）：before はこの保存が
        // 作った版にひもづける。保存が作った版のトークンを渡
        // し、維持までの間に別操作が行を進めていたら before は
        // 判定に使われない（古い before から新規指定と誤判定し
        // て、後続操作の保存時刻を上書きしない）。
        // レビュー4回目指摘の修正（subtask 1122）：トークンは保
        // 存を確定した文自身の RETURNING から取った値
        // （savedAttemptToken）を使う。1119 の実装は保存確定後
        // に別 SELECT で読み直していたため、確定から読み直し
        // までの間に割り込んだ後続操作のトークンを、自分の保
        // 存結果として取り込む窓が残っていた。
        if (homeworkBefore && savedAttemptToken !== undefined) {
          homeworkBefore = {
            ...homeworkBefore,
            savedWriteToken: savedAttemptToken,
          };
        }
        await maintainHomeworkReadyAt(ctx, args.id, homeworkBefore);
        // 再確認の自動掲載の即時起動（subtask 1154、高1）：こ
        // の保存で完了へ遷移したサブタスクに、再確認の予定が
        // 反映作業としてひもづいていれば、完了の記録そのもの
        // から共通照合を起動する。照合の結果（掲載・保留）は
        // 予定の照合状態へ記録され、観測が要る軸は定期照合が
        // 拾う。照合の失敗で完了の保存は失敗にしない。
        if (completionTransitionItemId != null) {
          await processRecheckPlansForCompletedSubtask(ctx, args.id);
        }
        // 完了実績台帳への記録（item 292 subtask 2148、2026-12-02、
        // 第4ゲーム最終仕様の第1フェーズ）：この保存で完了へ遷移
        // したサブタスクの「完了した事実」を台帳へ残す。再確認の
        // 起動と同じく、台帳記録の失敗で完了の保存は失敗にしな
        // い（欠けた分は reconcileCompletionLedger の自動補記が
        // 回収する。前提6の回復処理が正の経路）。記録は冪等で、
        // 同じ完了イベントの再処理では二重に増えない。
        if (completionTransitionItemId != null) {
          try {
            await recordCompletionForSubtask(
              db as unknown as LibSQLDatabase<typeof schema>,
              args.id,
              { origin: "通常", now: new Date() },
            );
          } catch {
            // 台帳記録の失敗は完了の保存を止めない（自動補記で回収）。
          }
        }
        // subtask 1316／1319：この保存で確認サブタスクになった
        // ／再開されたサブタスクは、対応待ち一覧への掲載を照合
        // する。結果は応答の別項目で返し、衝突でも例外にはしな
        // い（高3）。保存前から未完了の確認だったサブタスクは
        // 「新規の掲載ではない」として渡し、タイトル・担当だけ
        // の編集を衝突にしない（中1の誤検知側）。
        if (savedParentItemId != null) {
          const beforeSub = homeworkBefore?.sub;
          const alreadyConfirmation =
            beforeSub != null &&
            beforeSub.id === args.id &&
            beforeSub.done === 0 &&
            beforeSub.waitingRole === "confirmation";
          waitingSurfaceResult = await surfaceConfirmationSubtaskRequest(
            ctx,
            savedParentItemId,
            args.id,
            { alreadyConfirmation },
          );
          // subtask 1324（高1）：確認の集合が変わる保存（改題・
          // 役割解除・完了・確認化・再開）では、変更前の自動文
          // 面を組み立てて依頼文を追随させる。変更前の文面は、
          // 保存後の現在の集合へ保存前の状態を重ねて作る（改題
          // は旧タイトルへ差し戻し、外れた場合は旧行を表示順の
          // 位置へ戻し、加わった場合は自分を除く）。
          if (beforeSub != null && beforeSub.id === args.id) {
            const [afterRow] = await db
              .select({
                title: schema.subtasks.title,
                done: schema.subtasks.done,
                waitingRole: schema.subtasks.waitingRole,
              })
              .from(schema.subtasks)
              .where(eq(schema.subtasks.id, args.id))
              .limit(1);
            const isOpenConfirmation =
              afterRow != null &&
              afterRow.done === 0 &&
              afterRow.waitingRole === "confirmation";
            let prevSetText: string | null = null;
            let prevTargetTitle: string | null = null;
            if (alreadyConfirmation && isOpenConfirmation) {
              if (beforeSub.title !== afterRow.title) {
                const titles = await openConfirmationSubtasks(
                  ctx,
                  savedParentItemId,
                );
                prevSetText = buildConfirmationInstructionText(
                  titles.map((t) =>
                    t.id === args.id ? beforeSub.title : t.title,
                  ),
                );
                prevTargetTitle = beforeSub.title;
              }
            } else if (alreadyConfirmation && !isOpenConfirmation) {
              const titles = await openConfirmationSubtasks(
                ctx,
                savedParentItemId,
              );
              const merged = [
                ...titles,
                {
                  id: beforeSub.id,
                  title: beforeSub.title,
                  sortOrder: beforeSub.sortOrder,
                },
              ].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
              prevSetText = buildConfirmationInstructionText(
                merged.map((t) => t.title),
              );
              prevTargetTitle = beforeSub.title;
            } else if (!alreadyConfirmation && isOpenConfirmation) {
              prevSetText = await confirmationInstructionText(
                ctx,
                savedParentItemId,
                args.id,
              );
            }
            if (prevSetText != null || prevTargetTitle != null) {
              await refreshWaitingInstructionForConfirmationChange(
                ctx,
                savedParentItemId,
                { setText: prevSetText, targetTitle: prevTargetTitle },
              );
            }
          }
        }
        ctx.invalidateQueries();
        await refreshPrioritySnapshot(ctx);
      }
      return {
        ok: true as const,
        lessons,
        ...(waitingSurfaceResult
          ? { waiting_surface: waitingSurfaceResult }
          : {}),
      };
    },
  }),
  importFailureCauses: defineAction({
    description:
      "One-time server-side import of the FINAL 2026-11-18 classification of first-pass-failed completed subtasks: subtask id → (failure cause, recovery method, failure outcome) from the 「全30件の最終対応表」 in failure_cause_classification_20261118.md (deep-dive reclassification of the 11 不明 rows and the recovery-method pass included). Sets all three fields to the final values, overwriting the earlier pre-deep-dive import; rows already matching are left untouched, so re-running is a no-op. Returns how many rows were updated, how many already matched, and how many mapped ids were not found.",
    request: z.object({}),
    response: z.object({
      updated: z.number(),
      unchanged: z.number(),
      not_found: z.number(),
    }),
    async handler(ctx) {
      // 全30件の最終対応表（2026-11-18）。原因は深掘り再分類後の最終値、
      // リカバリ方法は19件分の分類＋深掘り11件分の併記を統合したもの。
      // 最終結果が「成功」の行は failure_outcome = null（成功した場合は
      // NULL、という列の意味どおり）。
      // 「結局ダメだった」3件は recovery_method = null のまま
      // failure_outcome で表す：262（版ごと納品されず次版へ）＝打ち切り、
      // 298（残りを別案件 item 81 へ切り出し）＝別案変更、
      // 193（投稿先サイトに接続できず未投稿）＝対象消滅。
      // 原因「不明」（201・237）とリカバリ「不明」（201・102・64・63・
      // 104）は、未記録（NULL）と区別できるよう明示値で入れる。
      // 245 のリカバリは対応表の「その他（継続・再試行で完遂）」＝
      // enum の「その他」。
      type Cause = z.infer<typeof failureCauseEnum>;
      type Recovery = z.infer<typeof recoveryMethodEnum> | null;
      type Outcome = z.infer<typeof failureOutcomeEnum> | null;
      const mapping: Array<[number, Cause, Recovery, Outcome]> = [
        [72, "検品での差し戻し", "仕様やツールを直した", null],
        [77, "検品での差し戻し", "手順・やり方を変えた", null],
        [93, "外部ツールの挙動", "仕様やツールを直した", null],
        [180, "相手側の状態変化", "本人が引き取った", null],
        [200, "依頼・前提の不足", "依頼・前提を直した", null],
        [201, "不明", "不明", null],
        [214, "相手側の状態変化", "手順・やり方を変えた", null],
        [215, "外部ツールの挙動", "本人が引き取った", null],
        [218, "検品での差し戻し", "手順・やり方を変えた", null],
        [223, "外部ツールの挙動", "手順・やり方を変えた", null],
        [252, "外部ツールの挙動", "依頼・前提を直した", null],
        [289, "みゅーちゃんの判断ミス", "手順・やり方を変えた", null],
        [290, "外部ツールの挙動", "手順・やり方を変えた", null],
        [291, "検品での差し戻し", "依頼・前提を直した", null],
        [293, "検品での差し戻し", "手順・やり方を変えた", null],
        [237, "不明", "手順・やり方を変えた", null],
        [298, "依頼・前提の不足", null, "別案変更"],
        [102, "外部ツールの挙動", "不明", null],
        [64, "検品での差し戻し", "不明", null],
        [25, "外部ツールの挙動", "経路・担当を変えた", null],
        [63, "検品での差し戻し", "不明", null],
        [104, "外部ツールの挙動", "不明", null],
        [98, "みゅーちゃんの判断ミス", "仕様やツールを直した", null],
        [150, "検品での差し戻し", "仕様やツールを直した", null],
        [196, "通信・タイムアウト", "経路・担当を変えた", null],
        [262, "検品での差し戻し", null, "打ち切り"],
        [296, "外部ツールの挙動", "手順・やり方を変えた", null],
        [74, "みゅーちゃんの判断ミス", "仕様やツールを直した", null],
        [193, "通信・タイムアウト", null, "対象消滅"],
        [245, "外部ツールの挙動", "その他", null],
      ];
      const db = ctx.db<typeof schema>();
      let updated = 0;
      let unchanged = 0;
      let notFound = 0;
      for (const [id, cause, recovery, outcome] of mapping) {
        const rows = await db
          .select({
            id: schema.subtasks.id,
            failureCause: schema.subtasks.failureCause,
            recoveryMethod: schema.subtasks.recoveryMethod,
            failureOutcome: schema.subtasks.failureOutcome,
          })
          .from(schema.subtasks)
          .where(eq(schema.subtasks.id, id))
          .limit(1);
        const row = rows[0];
        if (!row) {
          notFound += 1;
          continue;
        }
        if (
          row.failureCause === cause &&
          row.recoveryMethod === recovery &&
          row.failureOutcome === outcome
        ) {
          unchanged += 1;
          continue;
        }
        await db
          .update(schema.subtasks)
          .set({
            failureCause: cause,
            recoveryMethod: recovery,
            failureOutcome: outcome,
          })
          .where(eq(schema.subtasks.id, id));
        updated += 1;
      }
      if (updated > 0) ctx.invalidateQueries();
      return { updated, unchanged, not_found: notFound };
    },
  }),

  importRecoveryDetails: defineAction({
    description:
      "One-time server-side import of sample recovery details (what exactly was changed) for first-pass-failed subtasks. Sets only recovery_detail; rows already holding the same text are left untouched, so re-running is a no-op. Returns how many rows were updated, how many already matched, and how many mapped ids were not found.",
    request: z.object({}),
    response: z.object({
      updated: z.number(),
      unchanged: z.number(),
      not_found: z.number(),
    }),
    async handler(ctx) {
      // サンプルの「詳しい中身」欄の転記（ここでは中身の本文だけを
      // 取り込む）。
      const mapping: Array<[number, string]> = [
        [1, "表示の崩れを直すため、余白の指定方法を固定値から相対指定へ変えた"],
        [2, "反映後に確認していた手順を見直し、確認を先に行ってから反映する順序に変えた"],
      ];
      const db = ctx.db<typeof schema>();
      let updated = 0;
      let unchanged = 0;
      let notFound = 0;
      for (const [id, detail] of mapping) {
        const rows = await db
          .select({
            id: schema.subtasks.id,
            recoveryDetail: schema.subtasks.recoveryDetail,
          })
          .from(schema.subtasks)
          .where(eq(schema.subtasks.id, id))
          .limit(1);
        const row = rows[0];
        if (!row) {
          notFound += 1;
          continue;
        }
        if (row.recoveryDetail === detail) {
          unchanged += 1;
          continue;
        }
        await db
          .update(schema.subtasks)
          .set({ recoveryDetail: detail })
          .where(eq(schema.subtasks.id, id));
        updated += 1;
      }
      if (updated > 0) ctx.invalidateQueries();
      return { updated, unchanged, not_found: notFound };
    },
  }),

  expandItemsToSubtasks: defineAction({
    description:
      "Expands every item's stored period so it covers all of its subtasks in both directions: the item's real start moves to the earliest real subtask start and its real end to the latest real subtask end; estimated bounds widen the same way (earliest est start / latest est end, including future subtasks) without overwriting real bounds. Never shrinks an item. Idempotent; safe to run again.",
    request: z.object({}),
    response: z.object({ expanded: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select({ id: schema.items.id }).from(schema.items);
      let expanded = 0;
      for (const row of rows) {
        if (await expandItemToSubtasks(ctx, row.id)) expanded += 1;
      }
      if (expanded > 0) ctx.invalidateQueries();
      return { expanded };
    },
  }),

  deleteSubtask: defineAction({
    description:
      "Deletes one subtask from its parent item. GUIDE42 (2026-11-20, item 162): if the deletion leaves the parent item with only the user's confirmation subtasks unfinished (waiting_role='confirmation'), the parent is automatically moved to 対応待ち via the same evaluation as a completion transition in updateSubtask.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      // guide42：削除で「残りが本人の確認だけ」の状態になるケースも
      // 完了遷移と同じ評価でカバーするため、削除前に親案件を読む。
      // subtask 1324（高1）：削除する行が未完了の確認だった場合
      // は、削除前の自動文面を組み立てる材料（タイトル・表示順）
      // も一緒に読む。
      const parentRows = await db
        .select({
          itemId: schema.subtasks.itemId,
          title: schema.subtasks.title,
          done: schema.subtasks.done,
          waitingRole: schema.subtasks.waitingRole,
          sortOrder: schema.subtasks.sortOrder,
        })
        .from(schema.subtasks)
        .where(eq(schema.subtasks.id, args.id))
        .limit(1);
      await db
        .delete(schema.subtasks)
        .where(eq(schema.subtasks.id, args.id));
      if (parentRows[0]) {
        await moveItemToWaitingIfOnlyConfirmationsRemain(
          ctx,
          parentRows[0].itemId,
        );
        // subtask 1324（高1）：削除で確認の集合が変わったら、依
        // 頼の自動文面も追随させる（削除した確認が文面に残らな
        // いようにする）。変更前の文面は、削除後の集合へ削除し
        // た行を表示順の位置へ戻して組み立てる。
        const deleted = parentRows[0];
        if (deleted.done === 0 && deleted.waitingRole === "confirmation") {
          const titles = await openConfirmationSubtasks(
            ctx,
            deleted.itemId,
          );
          const merged = [
            ...titles,
            {
              id: args.id,
              title: deleted.title,
              sortOrder: deleted.sortOrder,
            },
          ].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
          await refreshWaitingInstructionForConfirmationChange(
            ctx,
            deleted.itemId,
            {
              setText: buildConfirmationInstructionText(
                merged.map((t) => t.title),
              ),
              targetTitle: deleted.title,
            },
          );
        }
      }
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true };
    },
  }),

  createActionGroup: defineAction({
    description:
      "Creates one action group (アクション): a named bundle that groups subtasks across items (e.g. 記事まとめて口調変更) with its own priority (高/中/低 or null). Optionally assigns existing subtasks via `subtask_ids` (each subtask belongs to at most one group; assigning moves it out of any previous group).",
    request: z.object({
      name: z.string().min(1),
      priority: priorityEnum.nullable().optional(),
      subtask_ids: z.array(z.number().int().positive()).optional(),
    }),
    response: z.object({ id: z.number() }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const siblings = await db
        .select({ id: schema.actionGroups.id })
        .from(schema.actionGroups);
      const result = await db
        .insert(schema.actionGroups)
        .values({
          name: args.name,
          priority: args.priority ?? null,
          sortOrder: siblings.length,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: schema.actionGroups.id });
      const inserted = result[0];
      if (!inserted) throw new Error("createActionGroup: insert returned no rows");
      if (args.subtask_ids && args.subtask_ids.length > 0) {
        for (const sid of args.subtask_ids) {
          // 所属の変更は整理操作なので、サブタスクの updatedAt
          // （内容変更の記録）は進めない。
          await db
            .update(schema.subtasks)
            .set({ actionId: inserted.id })
            .where(eq(schema.subtasks.id, sid));
        }
      }
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { id: inserted.id };
    },
  }),

  updateActionGroup: defineAction({
    description:
      "Updates one action group: renames it and/or changes its priority (高/中/低 or null).",
    request: z.object({
      id: z.number().int().positive(),
      name: z.string().min(1).optional(),
      priority: priorityEnum.nullable().optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const patch: Partial<typeof schema.actionGroups.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (args.name !== undefined) patch.name = args.name;
      if (args.priority !== undefined) patch.priority = args.priority;
      await db
        .update(schema.actionGroups)
        .set(patch)
        .where(eq(schema.actionGroups.id, args.id));
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true };
    },
  }),

  deleteActionGroup: defineAction({
    description:
      "Deletes one action group. Its subtasks are not deleted; they simply become unassigned (action_id=null).",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      // 所属解除は整理操作なので、サブタスクの updatedAt は進めない。
      await db
        .update(schema.subtasks)
        .set({ actionId: null })
        .where(eq(schema.subtasks.actionId, args.id));
      await db
        .delete(schema.actionGroups)
        .where(eq(schema.actionGroups.id, args.id));
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true };
    },
  }),

  setSubtaskAction: defineAction({
    description:
      "Assigns one subtask to an action group (`action_id`), or unassigns it with action_id=null. A subtask belongs to at most one group, so assigning moves it out of any previous group.",
    request: z.object({
      subtask_id: z.number().int().positive(),
      action_id: z.number().int().positive().nullable(),
    }),
    response: z.object({ ok: z.literal(true) }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      // 所属の変更は整理操作なので、サブタスクの updatedAt
      // （内容変更の記録）は進めない。
      await db
        .update(schema.subtasks)
        .set({ actionId: args.action_id })
        .where(eq(schema.subtasks.id, args.subtask_id));
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true };
    },
  }),

  createItem: defineAction({
    description:
      "Adds a new item to the progress board. Its rank (順位) is appended at the end unless `rank` is given explicitly. An item created directly with status 完了 never receives a rank (completed items hold no rank; item 139 step 1, 2026-11-19). `homework_default` (item 139 subtask 1019, 2026-11-22) sets the initial is_homework flag for subtasks created under this item later; it never rewrites existing subtasks.",
    request: z.object(itemFields),
    response: z.object({ id: z.number() }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const result = await db
        .insert(schema.items)
        .values({
          category: args.category,
          title: args.title,
          status: args.status,
          // 対応待ちで生まれた案件には、その場で確認依頼IDを発行する。
          waitingRequestId:
            args.status === "対応待ち" ? newWaitingRequestId() : null,
          priority: args.priority ?? null,
          // 順位の指定が無ければ末尾。採番は INSERT 文の中で行い、
          // 同時作成でも重複しないようにする（nextRankSql）。完了
          // として生まれる案件には順位を付けない（item 139 ステッ
          // プ1の不変条件：完了案件は順位を持たない）。
          rank: args.status === "完了" || (args.status === "対応待ち" && args.rank === null)
            ? null
            : (args.rank ?? nextRankSql),
          statusNote: args.status_note ?? null,
          deliverableLabel: args.deliverable_label ?? null,
          deliverableUrl: args.deliverable_url ?? null,
          nextStep: args.next_step ?? null,
          people: args.people ?? null,
          // 日時は受付時に正規化する（指摘4）。
          deadline: normalizeNaiveDatetime(args.deadline),
          startAt: normalizeNaiveDatetime(args.start_at),
          endAt: normalizeNaiveDatetime(args.end_at),
          estStartAt: normalizeNaiveDatetime(args.est_start_at),
          estEndAt: normalizeNaiveDatetime(args.est_end_at),
          sortOrder: args.sort_order ?? 0,
          // 常設ミッション（item 139 subtask 966）：次回見直し時刻は
          // 明示指定があればそれを使い、無ければ「最後の見直し時刻
          // ＋間隔」から導出し、見直し履歴が無ければ現在時刻にして
          // 見直しがすぐ対象になるようにする。
          isPermanentMission: args.is_permanent_mission ? 1 : 0,
          missionPurpose: args.mission_purpose ?? null,
          missionCompletionCondition:
            args.mission_completion_condition ?? null,
          missionScope: args.mission_scope ?? null,
          missionReviewIntervalHours: clampMissionReviewIntervalHours(
            args.mission_review_interval_hours ?? null,
          ),
          missionLastReviewAt: normalizeNaiveDatetime(
            args.mission_last_review_at,
          ),
          missionNextReviewAt:
            args.mission_next_review_at !== undefined
              ? normalizeNaiveDatetime(args.mission_next_review_at)
              : (deriveMissionNextReviewAt({
                  lastReviewAt: normalizeNaiveDatetime(
                    args.mission_last_review_at,
                  ),
                  intervalHours: clampMissionReviewIntervalHours(
                    args.mission_review_interval_hours ?? null,
                  ),
                }) ?? (args.is_permanent_mission ? tokyoNowNaive(now) : null)),
          missionRemainingCount: args.mission_remaining_count ?? null,
          // 宿題の初期値（item 139 subtask 1019）。
          homeworkDefault: args.homework_default ? 1 : 0,
          createdAt: now,
          updatedAt: now,
          contentUpdatedAt: now,
        })
        .returning({ id: schema.items.id });
      const inserted = result[0];
      if (!inserted) throw new Error("createItem: insert returned no rows");
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { id: inserted.id };
    },
  }),

  updateItem: defineAction({
    description:
      "Updates fields of one progress-board item (status, note, next step, deadline, deliverable, report, …). TRUE PARTIAL UPDATE: only fields whose key is present in the request are changed; every omitted field keeps its current value. In particular `status` changes ONLY when the `status` key is explicitly included — updating `status_note` alone never touches `status` (regression: memo-only saves used to reset 対応待ち items to null and they vanished from the 対応待ち tab). To deliberately return an item to ステータスなし, pass `status: null` explicitly. Passing `report` (multi-line result report text, or null to clear) also stamps report_updated_at with the current time — but only when the text actually differs from the stored one; resending the identical report (or saving with no changes at all) leaves an empty effective diff, which returns success immediately — no write, no snapshot re-export, no timestamp advance — instead of erroring on an empty update. Content changes stamp the item's content-updated time (content_updated_at, kept as a record of genuine content changes); changing only organizational fields (rank, sort order, priority) does NOT stamp it. The 作業中 badge is driven solely by started, unfinished subtasks, never by edit freshness. 確認依頼ID方式： moving an item OUT of 対応待ち via `status` additionally requires `waiting_request_id` to equal the item's current request id (read it from listItems/listSummary); a missing or stale id fails the call and changes nothing. Entering 対応待ち issues a fresh request id (invalidating any previous one); leaving clears it. Both guards are ALSO enforced inside the UPDATE statement itself (the leaving-waiting write requires the row to still carry that same status + request id, and the completion / queue-removal write requires NOT EXISTS of a started, unfinished subtask), so a state change that lands between the pre-check read and the write cannot slip through (2026-11-18 review fix). 依頼保護の一般化 (2026-11-18 round-3 fix): ANY update whose patch touches status or waiting_request_id carries a write-time condition that the read-time status AND waiting_request_id still match; a mismatch fails the whole update and changes nothing — a stale status write (e.g. status: null composed while the item was 結果待ち） can no longer clear a 対応待ち request issued after the read. Edits that do not touch status (title, note, …) carry no such condition and behave exactly as before. Datetime inputs (deadline / start_at / end_at / est_start_at / est_end_at) are normalized on intake to second precision with the 'T' separator, and every datetime comparison (including the completion guard, which compares via SQLite datetime()) treats both sides as datetimes rather than strings (round-3 + round-4 fixes). Round-5 fix (指摘3): the API is Asia/Tokyo-naive throughout — an offset-bearing input (+09:00, Z, +00:00, …) is converted on intake to the equivalent Tokyo wall-clock time and stored WITHOUT an offset, stored offset-bearing values were converted by migration 0030, and no comparison truncates an offset away (the completion guard compares datetime(start_at) directly), so the start judgement, storage and the completion guard always interpret the same normalized value the same way. 作業中保護 (2026-11-18): an item that still has a started, unfinished subtask cannot be moved to 完了 and cannot be removed from the queue via rank=null — both are rejected server-side and change nothing. ITEM 139 STEP 1 (2026-11-19): completing a ranked item clears its rank and compacts the remaining ranks in their current order in the same DB write. The DB trigger only runs when the completion actually succeeds and uses the ranks at write time, including any preceding reorder. An explicit rank sent with status 完了 is ignored. Completing an unranked item touches no other ranks. An item that is already 完了 cannot be given a rank through this action; reopen it in the same or an earlier call first. SUBTASK 640 (2026-11-20): 対応待ちのキュー出し入れは migration 0040 の DB トリガーで確定する — entering 対応待ち removes the item's rank (saved in waiting_queue_holds with the request id, the held rank and the neighbouring item ids) unless an open subtask that can proceed without the answer remains (waiting_role is not 'confirmation'; unset counts as proceedable); leaving 対応待ち (including via markWaitingDone / requestWaitingRedo) restores the held position in the same write, preferring the saved neighbours' relative order; completing deletes the hold and the completion rank-clear applies; 対応待ち→結果待ち keeps the hold (引き継ぎ). 常設ミッション (item 139 subtask 966, 2026-11-22): `is_permanent_mission` / `mission_purpose` / `mission_completion_condition` / `mission_scope` / `mission_review_interval_hours` (6–24 hours, clamped) / `mission_last_review_at` / `mission_next_review_at` / `mission_remaining_count` are partial-update fields. A permanent item is excluded from the auto-cleanup candidate and condition (migration 0053): with no unfinished subtask it stays in the queue as review-waiting (\"次の手を決める\") instead of being swept, and when its remaining count reaches 0 the DB trigger completes it automatically. `mission_next_review_at` is derived as last review + interval when the last review, the interval, or the permanent flag changes in a save without an explicit next-review value; a newly flagged item with no review history gets the current time so its review is due immediately. Flagging a held item triggers a restore attempt; unflagging re-runs the cleanup check. 宿題の初期値 (item 139 subtask 1019, 2026-11-22): `homework_default` is a partial-update field holding the initial is_homework for subtasks created later under this item; changing it never rewrites existing subtasks. Review fix (中3): a save that changes this item's `status` or `est_start_at` also re-runs the homework ready_at maintenance for every homework subtask under the item, so a parent entering 結果待ち clears the children's stored ready_at and leaving it (or moving the start gate) rebuilds it from the transition, instead of reviving the stale pre-waiting value.",
    privileged: [privileged.writePrioritySnapshot],
    request: z.object({
      id: z.number().int().positive(),
      category: itemFields.category.optional(),
      title: itemFields.title.optional(),
      status: itemFields.status.optional(),
      priority: priorityEnum.nullable().optional(),
      rank: z.number().int().positive().nullable().optional(),
      status_note: z.string().nullable().optional(),
      deliverable_label: z.string().nullable().optional(),
      deliverable_url: z.string().nullable().optional(),
      next_step: z.string().nullable().optional(),
      // 確認依頼ID（対応待ちの解除に必要）：status を対応待ちから
      // 別の値へ変えるときは、その案件の現在の waiting_request_id を
      // 一緒に渡す。一致しない／未提示の解除はエラーになり、状態は
      // 変わらない。それ以外の編集では無視される。
      waiting_request_id: z.string().nullable().optional(),
      // 結果報告（複数行テキスト）。渡されたときは report_updated_at
      // も現在時刻に更新する。null で報告を消せる。
      report: z.string().nullable().optional(),
      people: z.string().nullable().optional(),
      deadline: z.string().nullable().optional(),
      start_at: z.string().nullable().optional(),
      end_at: z.string().nullable().optional(),
      est_start_at: z.string().nullable().optional(),
      est_end_at: z.string().nullable().optional(),
      sort_order: z.number().int().optional(),
      // 常設ミッション（item 139 subtask 966）：部分更新。間隔は
      // 6〜24 時間に丸める。次回見直し時刻は明示指定が無ければ、
      // 最後の見直し時刻・間隔・常設フラグの変更から導出し直す。
      is_permanent_mission: itemFields.is_permanent_mission,
      mission_purpose: itemFields.mission_purpose,
      mission_completion_condition: itemFields.mission_completion_condition,
      mission_scope: itemFields.mission_scope,
      mission_review_interval_hours: itemFields.mission_review_interval_hours,
      mission_last_review_at: itemFields.mission_last_review_at,
      mission_next_review_at: itemFields.mission_next_review_at,
      mission_remaining_count: itemFields.mission_remaining_count,
      // 宿題の初期値（item 139 subtask 1019）：部分更新。既存サブ
      // タスクへは波及せず、次に作るサブタスクから効く。
      homework_default: itemFields.homework_default,
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      // 保存前の行を読む。更新時刻を「実際に値が変わったときだけ」
      // 進める判定（updateSubtask と同じ規則）に現在値が要る。
      const existingRows = await db
        .select()
        .from(schema.items)
        .where(eq(schema.items.id, args.id))
        .limit(1);
      const existing = existingRows[0];
      // 確認依頼ID方式のガード：対応待ちの解除（updateItem 経由の
      // ステータス変更）は、現在の確認依頼IDが提示された場合にだけ
      // 許可する。古い画面・古いスナップショットからの保存が、知ら
      // ないうちに対応待ちを null に戻してしまう経路をここで断つ。
      // ID が無い／一致しない場合は、何も書かずに失敗させる。
      if (
        existing &&
        existing.status === "対応待ち" &&
        args.status !== undefined &&
        args.status !== "対応待ち" &&
        (existing.waitingRequestId == null ||
          args.waiting_request_id !== existing.waitingRequestId)
      ) {
        throw new Error(
          "updateItem: 対応待ちを解除するには現在の確認依頼ID（waiting_request_id）が必要です。提示されたIDが現在の依頼と一致しないため、状態は変更しませんでした",
        );
      }
      // 作業中案件の保護（2026-11-18、自動キュー入り）：開始済みで
      // 未完了のサブタスクが残っている案件は、作業が残っている以上
      // 「完了」にもキュー除外（rank=null）にもできない。どちらも
      // サーバー側で拒否し、状態は変更しない。先に作業中サブタスク
      // を完了／開始を取り消してから操作すること。
      if (
        existing &&
        (args.status === "完了" || args.rank === null) &&
        (args.status === "完了" || args.rank !== undefined) &&
        (await hasStartedUnfinishedSubtask(ctx, args.id))
      ) {
        if (args.status === "完了") {
          throw new Error(
            "updateItem: 開始済みで未完了のサブタスクが残っている案件は完了にできません。作業中のサブタスクを先に完了してください。状態は変更しませんでした",
          );
        }
        throw new Error(
          "updateItem: 開始済みで未完了のサブタスクが残っている案件はキューから外す（rank=null）ことができません。作業中のサブタスクを先に完了してください。状態は変更しませんでした",
        );
      }
      // 順位の固定（item 128）：固定中の案件の順位は、明示指定でも
      // 変更できない（先に固定を解除する）。他の固定案件が持つ番号
      // への付け替えも、固定番号の重複になるため拒否する。
      if (
        existing &&
        args.status !== "完了" &&
        (args.status === undefined ? existing.status : args.status) !== "完了" &&
        args.rank !== undefined &&
        args.rank !== existing.rank
      ) {
        if (existing.rankLocked !== 0) {
          throw new Error(
            "updateItem: 固定中の案件の順位は変更できません。先に固定を解除してください。状態は変更しませんでした",
          );
        }
        if (args.rank != null) {
          const holders = await db
            .select({
              id: schema.items.id,
              rankLocked: schema.items.rankLocked,
            })
            .from(schema.items)
            .where(eq(schema.items.rank, args.rank));
          if (
            holders.some((h) => h.rankLocked !== 0 && h.id !== args.id)
          ) {
            throw new Error(
              "updateItem: その順位は固定中の案件が使っているため付け替えできません。状態は変更しませんでした",
            );
          }
        }
      }
      const patch: Partial<typeof schema.items.$inferInsert> = {};
      if (args.category !== undefined) patch.category = args.category;
      if (args.title !== undefined) patch.title = args.title;
      if (args.status !== undefined) patch.status = args.status;
      if (args.priority !== undefined) patch.priority = args.priority;
      if (args.rank !== undefined) patch.rank = args.rank;
      if (args.status_note !== undefined) patch.statusNote = args.status_note;
      if (args.deliverable_label !== undefined)
        patch.deliverableLabel = args.deliverable_label;
      if (args.deliverable_url !== undefined)
        patch.deliverableUrl = args.deliverable_url;
      if (args.next_step !== undefined) patch.nextStep = args.next_step;
      // 報告は値が実際に変わったときだけ差し替え、report_updated_at
      // もそのときだけ進める（同じ文面の再送で「新しい報告」に
      // 見せない）。
      if (
        args.report !== undefined &&
        (!existing || args.report !== existing.report)
      ) {
        patch.report = args.report;
        patch.reportUpdatedAt = new Date();
      }
      if (args.people !== undefined) patch.people = args.people;
      // 日時は受付時に正規化する（指摘4：区切り文字の違いで後段の
      // 比較・保存形式がぶれないようにする）。
      if (args.deadline !== undefined)
        patch.deadline = normalizeNaiveDatetime(args.deadline);
      if (args.start_at !== undefined)
        patch.startAt = normalizeNaiveDatetime(args.start_at);
      if (args.end_at !== undefined)
        patch.endAt = normalizeNaiveDatetime(args.end_at);
      if (args.est_start_at !== undefined)
        patch.estStartAt = normalizeNaiveDatetime(args.est_start_at);
      if (args.est_end_at !== undefined)
        patch.estEndAt = normalizeNaiveDatetime(args.est_end_at);
      if (args.sort_order !== undefined) patch.sortOrder = args.sort_order;
      // 常設ミッション（item 139 subtask 966）：部分更新。間隔は
      // 6〜24 時間に丸める。
      if (args.is_permanent_mission !== undefined)
        patch.isPermanentMission = args.is_permanent_mission ? 1 : 0;
      if (args.mission_purpose !== undefined)
        patch.missionPurpose = args.mission_purpose;
      if (args.mission_completion_condition !== undefined)
        patch.missionCompletionCondition = args.mission_completion_condition;
      if (args.mission_scope !== undefined)
        patch.missionScope = args.mission_scope;
      if (args.mission_review_interval_hours !== undefined)
        patch.missionReviewIntervalHours = clampMissionReviewIntervalHours(
          args.mission_review_interval_hours,
        );
      if (args.mission_last_review_at !== undefined)
        patch.missionLastReviewAt = normalizeNaiveDatetime(
          args.mission_last_review_at,
        );
      if (args.mission_next_review_at !== undefined)
        patch.missionNextReviewAt = normalizeNaiveDatetime(
          args.mission_next_review_at,
        );
      if (args.mission_remaining_count !== undefined)
        patch.missionRemainingCount = args.mission_remaining_count;
      // 宿題の初期値（item 139 subtask 1019）：部分更新。
      if (args.homework_default !== undefined)
        patch.homeworkDefault = args.homework_default ? 1 : 0;
      // 常設ミッションの次回見直し時刻の導出（明示指定が無い場合）：
      // 最後の見直し時刻・間隔・常設フラグのどれかがこの保存で変わ
      // ったら、「最後の見直し時刻＋間隔」から導出し直す。見直し履
      // 歴が無く常設に指定されたばかりなら現在時刻にする（見直しが
      // すぐ対象になる）。明示指定がある保存では、指定値を優先する。
      if (args.mission_next_review_at === undefined) {
        const isPermanent =
          args.is_permanent_mission !== undefined
            ? args.is_permanent_mission
            : existing?.isPermanentMission === 1;
        const lastReviewAt =
          args.mission_last_review_at !== undefined
            ? normalizeNaiveDatetime(args.mission_last_review_at)
            : (existing?.missionLastReviewAt ?? null);
        const intervalHours =
          args.mission_review_interval_hours !== undefined
            ? clampMissionReviewIntervalHours(args.mission_review_interval_hours)
            : (existing?.missionReviewIntervalHours ?? null);
        const touchedMissionTiming =
          args.mission_last_review_at !== undefined ||
          args.mission_review_interval_hours !== undefined ||
          args.is_permanent_mission !== undefined;
        if (isPermanent && touchedMissionTiming) {
          const derived = deriveMissionNextReviewAt({
            lastReviewAt,
            intervalHours,
          });
          if (derived != null) {
            patch.missionNextReviewAt = derived;
          } else if (
            args.is_permanent_mission === true &&
            (existing?.isPermanentMission ?? 0) === 0 &&
            lastReviewAt == null
          ) {
            patch.missionNextReviewAt = tokyoNowNaive(new Date());
          }
        }
      }
      // 確認依頼IDの維持：ステータス遷移にIDを連動させる（対応待ち
      // に入る→新しいIDを発行、離れる→破棄して無効化）。ステータス
      // が変わらない保存ではIDに触らない。万一、対応待ちなのにIDが
      // 無い行があれば、この保存のついでに発行して不変条件（対応
      // 待ち ⇔ IDあり）を回復する。
      if (existing) {
        if (args.status !== undefined && args.status !== existing.status) {
          patch.waitingRequestId =
            args.status === "対応待ち" ? newWaitingRequestId() : null;
        } else if (
          existing.status === "対応待ち" &&
          existing.waitingRequestId == null
        ) {
          patch.waitingRequestId = newWaitingRequestId();
        }
      }
      // 完了時の順位は、書き込み時点の固定状態を見てトリガーが決める。
      if (patch.status === "完了" || (patch.status === undefined && existing?.status === "完了")) {
        delete patch.rank;
      }
      // 実効差分が空なら、後続処理の前に成功を返す（2026-11-18、
      // Codex先生の再々レビュー対応。updateSubtask と同じ規則）：
      // updateItem({id}) のような差分ゼロの呼び出しや、全項目が
      // 保存前の値と同値の再送では、本体の更新だけでなく、スナップ
      // ショット再出力・更新時刻の前進も一切行わない。判定は
      // 「項目が送られたか」ではなく保存前の値との比較で行う。
      // reportUpdatedAt は report の変更に付随する自動スタンプ
      // （Date 同士は常に対象が異なる）なので判定から外し、report
      // 自体の比較に委ねる。行が読めなかった場合は、送られた項目が
      // 1つでもあれば差分ありとして従来どおり進む。
      const hasEffectiveDiff = (
        Object.keys(patch) as Array<keyof typeof patch>
      ).some((key) => {
        if (key === "reportUpdatedAt") return false;
        const next = patch[key];
        if (next === undefined) return false;
        if (!existing) return true;
        return next !== existing[key as keyof typeof existing];
      });
      if (!hasEffectiveDiff) return { ok: true };
      // contentUpdatedAt は「内容が本当に変わった時刻」の記録として、
      // 内容の変更（ステータス・次ステップ・期間など）のときだけ
      // updatedAt と一緒に進め、順位・並び順・優先度だけの変更
      // （整理操作）ではどちらも進めない（旧・作業中判定の鮮度条件は
      // 廃止済みだが、この記録自体は最近の動き等の鮮度とは別に残す）。
      // 判定は項目の有無ではなく保存前の値との比較（2026-11-18、
      // Codex先生の実装レビュー対応。updateSubtask と同じ規則）。
      const contentKeys = [
        "category",
        "title",
        "status",
        "statusNote",
        "deliverableLabel",
        "deliverableUrl",
        "nextStep",
        "report",
        "people",
        "deadline",
        "startAt",
        "endAt",
        "estStartAt",
        "estEndAt",
        // 常設ミッションの内容（目的・完了条件・活動範囲・間隔・残
        // 数・常設フラグ）。最後／次回の見直し時刻は見直しの帳簿
        // で、内容変更の記録には含めない。
        "isPermanentMission",
        "missionPurpose",
        "missionCompletionCondition",
        "missionScope",
        "missionReviewIntervalHours",
        "missionRemainingCount",
        // 宿題の初期値（item 139 subtask 1019）：案件の設定変更
        // として内容変更に含める。
        "homeworkDefault",
      ] as const;
      const contentChanged = contentKeys.some((key) => {
        const next = patch[key];
        if (next === undefined) return false;
        if (!existing) return true;
        return next !== existing[key];
      });
      if (contentChanged) {
        const now = new Date();
        patch.updatedAt = now;
        patch.contentUpdatedAt = now;
      }
      // 差分が空（変更なし保存や、同じ報告文だけの再送で report が
      // 差分から落ちた場合など）なら書き込み自体をしない
      // （2026-11-18、Codex先生の再レビュー対応）：空の patch を
      // そのまま set() に渡すと更新処理がエラーになるため、成功
      // として返す。
      if (Object.keys(patch).length > 0) {
        // 書き込み時点の条件（2026-11-18、Codex先生の実装レビュー
        // 指摘1・4対応＋レビュー第3ラウンド指摘2で一般化）：事前
        // チェックは読み取り時点の状態でしかないため、ガードは
        // UPDATE 文の WHERE 句にも入れて、書き込みの瞬間に効か
        // せる。
        // - ステータス／確認依頼IDに触れる更新：読み取り時点の
        //   status と waiting_request_id が、書き込み時点でも一致
        //   することを条件にする。従来は「対応待ちを離れる」場合
        //   だけ照合していたため、結果待ちとして読んだ後の
        //   status: null 更新が、書き込み前に発行された新しい確認
        //   依頼（対応待ち＋新ID）を照合なしに一緒に消せてしまっ
        //   た（0025 のトリガーは更新後の組み合わせしか守らない）。
        //   不一致なら0行更新になり、更新全体を失敗させる。
        //   status に触れない通常の編集（タイトル等）には条件を
        //   付けず、従来どおり差分送信の仕組みを壊さない。
        // - 完了／キュー除外：開始済み・未完了サブタスクが0件である
        //   ことを同じ文の条件にする。チェック直後に着手が確定して
        //   も、その案件は完了にもキュー除外にもできない。開始日時
        //   の比較は SQL 側でも区切りを「T」に揃えてから行う
        //   （指摘4）。
        const conditions: Array<ReturnType<typeof eq> | ReturnType<typeof sql>> = [
          eq(schema.items.id, args.id),
        ];
        let writeGuard: "status" | "working" | null = null;
        if (
          existing &&
          (patch.status !== undefined ||
            patch.waitingRequestId !== undefined)
        ) {
          conditions.push(
            existing.status == null
              ? isNull(schema.items.status)
              : eq(schema.items.status, existing.status),
          );
          conditions.push(
            existing.waitingRequestId == null
              ? isNull(schema.items.waitingRequestId)
              : eq(schema.items.waitingRequestId, existing.waitingRequestId),
          );
          writeGuard = "status";
        }
        if (patch.status === "完了" || patch.rank === null) {
          const nowNaive = tokyoNowNaive(new Date());
          conditions.push(
            sql`NOT EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE ${schema.subtasks.itemId} = ${args.id} AND ${schema.subtasks.done} = 0 AND ${schema.subtasks.startAt} IS NOT NULL AND datetime(${schema.subtasks.startAt}) <= datetime(${nowNaive}))`,
          );
          if (writeGuard == null) writeGuard = "working";
        }
        // 順位だけを付ける保存でも、読み取り後に完了した案件へ
        // 順位を復活させない。ステータス同送時は上の照合が効く。
        if (typeof patch.rank === "number" && patch.status === undefined) {
          conditions.push(sql`${schema.items.status} IS NOT '完了'`);
          writeGuard ??= "status";
        }
        if (typeof patch.rank === "number") {
          if (existing) {
            conditions.push(
              existing.rank == null ? isNull(schema.items.rank) : eq(schema.items.rank, existing.rank),
              eq(schema.items.rankLocked, existing.rankLocked),
            );
          }
          conditions.push(sql`(
            NOT EXISTS (SELECT 1 FROM items WHERE rank_locked <> 0)
            OR NOT EXISTS (SELECT 1 FROM items WHERE id <> ${args.id} AND rank = ${patch.rank})
          )`);
        }
        // 完了時の詰め直しは、この UPDATE で実際に完了へ移った場合
        // だけ、DB トリガーが書き込み時点の順位から同時に確定する。
        const updated = await db
          .update(schema.items)
          .set(patch)
          .where(and(...conditions))
          .returning({ id: schema.items.id });
        if (updated.length === 0 && typeof patch.rank === "number") {
          throw new Error("updateItem: 順位または案件の状態が変わりました。最新の状態を読み直してください");
        }
        if (updated.length === 0 && writeGuard === "status") {
          if (
            existing &&
            existing.status === "対応待ち" &&
            patch.status !== undefined &&
            patch.status !== "対応待ち"
          ) {
            throw new Error(
              "updateItem: 確認依頼IDが書き込み時点で現在の依頼と一致しませんでした（別の応答で依頼が進んだ可能性があります）。状態は変更しませんでした",
            );
          }
          throw new Error(
            "updateItem: ステータス／確認依頼IDが書き込み時点で読み取り時点と一致しませんでした（別の操作で状態が進んだ可能性があります）。状態は変更しませんでした",
          );
        }
        if (updated.length === 0 && writeGuard === "working") {
          if (patch.status === "完了") {
            throw new Error(
              "updateItem: 開始済みで未完了のサブタスクが残っている案件は完了にできません。作業中のサブタスクを先に完了してください。状態は変更しませんでした",
            );
          }
          throw new Error(
            "updateItem: 開始済みで未完了のサブタスクが残っている案件はキューから外す（rank=null）ことができません。作業中のサブタスクを先に完了してください。状態は変更しませんでした",
          );
        }
      }
      // 宿題の着手可能時刻の伝播（レビュー指摘 中3）：親のステー
      // タス・開始予定が変わる保存では、配下の宿題サブタスクの
      // ready_at も遷移に合わせて維持する（結果待ちで下ろし、解
      // 除で立て直す）。子の行自体は変わらないため、before の親
      // には変更前のステータス・開始予定を渡す。
      if (
        existing &&
        (args.status !== undefined || args.est_start_at !== undefined)
      ) {
        await maintainHomeworkReadyAtForItemChildren(ctx, args.id, {
          itemStatus: existing.status,
          itemEstStartAt: existing.estStartAt,
        });
      }
      // item 139 subtask 1244：順位だけを付ける保存（status 同送
      // なし）で、確認だけの案件へ順位が付いたら対応待ちへ移す。
      // status 同送時は明示の遷移として再評価しない。条件外では
      // no-op。
      if (typeof patch.rank === "number" && patch.status === undefined) {
        await moveItemToWaitingIfOnlyConfirmationsRemain(ctx, args.id);
      }
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true };
    },
  }),

  setItemRankLock: defineAction({
    description:
      "Locks or unlocks an item's queue rank number. To lock the number shown in the client, supply expected_rank. Resolve duplicate ranks before locking. A lock holds only while the item is active: completing a locked item removes it from the queue entirely (migration 0045's completion trigger clears its rank and lock and renumbers the remaining queue densely, locked numbers included), and waiting keeps the number. Unlocking a completed item (only possible for rows completed before migration 0045) clears its rank and renumbers the whole queue densely in the same write. Unlocking a waiting item reevaluates whether it should leave the queue. Rank/lock-only writes do not advance updated_at.",
    request: z.object({
      id: z.number().int().positive(),
      locked: z.boolean(),
      expected_rank: z.number().int().positive().optional(),
    }),
    response: z.object({ ok: z.literal(true), rank: z.number().nullable() }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(
      ctx,
      args,
    ): Promise<{ ok: true; rank: number | null }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.items)
        .where(eq(schema.items.id, args.id))
        .limit(1);
      const item = rows[0];
      if (!item) throw new Error("setItemRankLock: 案件が存在しません");
      if (args.expected_rank != null && item.rank !== args.expected_rank) {
        throw new Error(rankConflictError);
      }
      if (args.locked && item.rank == null) {
        throw new Error("setItemRankLock: 順位を持たない案件は固定できません");
      }
      const locked = Number(args.locked);
      if (item.rankLocked === locked) return { ok: true, rank: item.rank };
      const updated = await db
        .update(schema.items)
        .set({ rankLocked: locked })
        .where(and(
          eq(schema.items.id, args.id),
          item.rank == null ? isNull(schema.items.rank) : eq(schema.items.rank, item.rank),
          eq(schema.items.rankLocked, item.rankLocked),
        ))
        .returning({ id: schema.items.id });
      if (updated.length !== 1) throw new Error(rankConflictError);
      const [after] = await db.select({ rank: schema.items.rank })
        .from(schema.items).where(eq(schema.items.id, args.id));
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true, rank: after?.rank ?? null };
    },
  }),

  setQueueExcluded: defineAction({
    description:
      "Sets or clears an item's manual queue exclusion (item 178 step 4, subtask 874). The exclusion is an explicit state held ONLY in the queue_exclusions table (one row per excluded item): it never rewrites the item's rank, status or any other field — the rank the user decided stays exactly as it is, and the flag is independent of it. No automatic path clears it: the waiting hold/auto-restore triggers (migration 0040), the auto-cleanup triggers (migration 0048, step 5) and every other action leave this table untouched, so leaving 対応待ち and auto-restoring a held rank does NOT lift an exclusion; only an explicit setQueueExcluded(excluded=false) call (or deleting the item) removes the row. Idempotent: setting the state the item already has succeeds without change. Step 5 interaction: an excluded item is also outside the auto-cleanup's scope in both directions — it is never auto-removed and never auto-restored; clearing the exclusion makes a cleanup-held item eligible for a restore attempt again (the queue_exclusions delete fires the cleanup reconcile in migration 0048).",
    request: z.object({
      id: z.number().int().positive(),
      excluded: z.boolean(),
    }),
    response: z.object({
      ok: z.literal(true),
      queue_excluded: z.boolean(),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{ ok: true; queue_excluded: boolean }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ id: schema.items.id })
        .from(schema.items)
        .where(eq(schema.items.id, args.id))
        .limit(1);
      if (!rows[0]) throw new Error("setQueueExcluded: 案件が存在しません");
      if (args.excluded) {
        await db
          .insert(schema.queueExclusions)
          .values({ itemId: args.id })
          .onConflictDoNothing();
      } else {
        await db
          .delete(schema.queueExclusions)
          .where(eq(schema.queueExclusions.itemId, args.id));
      }
      ctx.invalidateQueries();
      return { ok: true, queue_excluded: args.excluded };
    },
  }),

  setQueueMembership: defineAction({
    description:
      "Manually adds an unranked item to the tail of the queue, or manually removes a ranked item from the queue back to the unranked (その他の案件) side — the pair of manual queue in/out operations the user asked for (2026-11-22). This is the plain rank membership toggle, distinct from setQueueExcluded (which keeps the rank and only flags an exclusion) and from the waiting / auto-cleanup holds (which park a rank with a saved position): adding assigns the tail rank atomically inside the UPDATE statement (nextRankSql, so concurrent adds cannot collide), and a manual placement consumes an auto-cleanup hold via the migration 0048 rank trigger, exactly like an edit-form rank placement. Adding is refused for completed items, for 対応待ち / 結果待ち items, for items holding a waiting_queue_holds row (待避中／順位の復帰待ち — those are placed through the reorder / edit-form placement that consumes the hold), for items whose auto-cleanup hold is restore-pending (順位の復帰待ち — same placement routes; a tail assignment must not silently consume the cleanup hold), and for manually queue-excluded items (clear the exclusion first) — and every one of those prohibitions is ALSO matched at write time inside the assigning UPDATE's WHERE, so a state that changes after the pre-reads (a hold set, an exclusion set, a status change) makes the write a no-op conflict instead of slipping through (2026-11-22, item 195 Codex review 高2). Removing is refused for rank-locked items (unlock first), for completed items, and for items with a started, unfinished subtask (作業中 — the same guard as updateItem's rank=null, including a paused subtask: the pre-read and the write-time check use the same started-and-unfinished condition, 2026-11-22 item 195 re-review 高1); the removal itself is ONE UPDATE statement (saveRankOrder's removal path): the remaining queue is compacted within its locked segments and the target's rank is cleared by the same statement, gated on a snapshot of every ranked row (id / rank / rank_locked, the target included) plus write-time checks that the target has no started, unfinished subtask (paused included), is not completed, and still exists with the expected rank and lock — and the snapshot is re-checked right after it is read, so a target deleted or already unranked between the first read and the snapshot never lets the other rows be compacted alone (an already-unranked target returns idempotent success with no writes at all, 2026-11-22 item 195 re-review 中1) — if the target's rank, lock or work state changed concurrently the whole statement matches nothing, the removal fails as a conflict, and neither the compaction nor any intermediate state (e.g. another item taking the target's old rank while the target keeps it) is ever committed (2026-11-22, item 195 Codex review 高1・高2). Both directions are idempotent (setting the membership the item already has succeeds without change) and neither advances updated_at / content_updated_at (rank-only organizing write, same as reorderItems).",
    request: z.object({
      id: z.number().int().positive(),
      queued: z.boolean(),
    }),
    response: z.object({
      ok: z.literal(true),
      queued: z.boolean(),
      rank: z.number().nullable(),
    }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(
      ctx,
      args,
    ): Promise<{ ok: true; queued: boolean; rank: number | null }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.items)
        .where(eq(schema.items.id, args.id))
        .limit(1);
      const item = rows[0];
      if (!item) throw new Error("setQueueMembership: 案件が存在しません");
      if (args.queued) {
        if (item.rank != null) return { ok: true, queued: true, rank: item.rank };
        if (item.status === "完了") {
          throw new Error(
            "setQueueMembership: 完了した案件はキューに追加できません。先に再オープンしてください。状態は変更しませんでした",
          );
        }
        if (item.status === "対応待ち") {
          throw new Error(
            "setQueueMembership: 対応待ちの案件はキューに追加できません。対応が終わってから追加してください。状態は変更しませんでした",
          );
        }
        if (item.status === "結果待ち") {
          throw new Error(
            "setQueueMembership: 結果待ちの案件はキューに追加できません。状態は変更しませんでした",
          );
        }
        // 対応待ちの待避／順位の復帰待ちは、待避を消費する配置経路
        // （並べ替え・編集での順位指定）でのみ解消する。末尾への
        // 追加で待避だけ残すと、復帰処理と二重に順位が付く。
        const waitingHolds = await db
          .select({ itemId: schema.waitingQueueHolds.itemId })
          .from(schema.waitingQueueHolds)
          .where(eq(schema.waitingQueueHolds.itemId, args.id))
          .limit(1);
        if (waitingHolds[0]) {
          throw new Error(
            "setQueueMembership: この案件は対応待ちの待避中（または順位の復帰待ち）のため、この操作では追加できません。並べ替えでの配置か、編集で順位を指定して配置してください。状態は変更しませんでした",
          );
        }
        const exclusions = await db
          .select({ itemId: schema.queueExclusions.itemId })
          .from(schema.queueExclusions)
          .where(eq(schema.queueExclusions.itemId, args.id))
          .limit(1);
        if (exclusions[0]) {
          throw new Error(
            "setQueueMembership: この案件は待避中です。先に待避を解除してください。状態は変更しませんでした",
          );
        }
        // 自動掃除側の順位の復帰待ち（queue_cleanup_holds の
        // restore_pending）：画面は追加を出さない（rank_restore_pending
        // は両ホールドの統合）。配置は復帰処理／並べ替え・編集での
        // 配置に任せ、末尾採番で掃除ホールドを消さない
        // （2026-11-22、item 195 の Codex レビュー高2）。
        const cleanupRestorePending = await db
          .select({ itemId: schema.queueCleanupHolds.itemId })
          .from(schema.queueCleanupHolds)
          .where(
            and(
              eq(schema.queueCleanupHolds.itemId, args.id),
              eq(schema.queueCleanupHolds.restorePending, 1),
            ),
          )
          .limit(1);
        if (cleanupRestorePending[0]) {
          throw new Error(
            "setQueueMembership: この案件は順位の復帰待ちのため、この操作では追加できません。並べ替えでの配置か、編集で順位を指定して配置してください。状態は変更しませんでした",
          );
        }
        // 末尾への追加：採番は UPDATE 文の中で行う（nextRankSql。
        // createItem / backfillItemRanks と同じ方式で、同時追加でも
        // 順位が重複しない）。禁止状態（完了・対応待ち・結果待ち・
        // 対応待ちの待避・手動の待避・掃除側の復帰待ち）は事前読み
        // 取りだけでなく UPDATE 文の条件でも書き込み時点に照合する
        // （読み取り後に状態が変わった行は対象にせず、競合として
        // 失敗させる。2026-11-22、item 195 の Codex レビュー高2）。
        const updated = await db
          .update(schema.items)
          .set({ rank: nextRankSql })
          .where(
            and(
              eq(schema.items.id, args.id),
              isNull(schema.items.rank),
              sql`${schema.items.status} IS NOT '完了'`,
              sql`${schema.items.status} IS NOT '対応待ち'`,
              sql`${schema.items.status} IS NOT '結果待ち'`,
              sql`NOT EXISTS (SELECT 1 FROM ${schema.waitingQueueHolds} WHERE ${schema.waitingQueueHolds.itemId} = ${args.id})`,
              sql`NOT EXISTS (SELECT 1 FROM ${schema.queueExclusions} WHERE ${schema.queueExclusions.itemId} = ${args.id})`,
              sql`NOT EXISTS (SELECT 1 FROM ${schema.queueCleanupHolds} WHERE ${schema.queueCleanupHolds.itemId} = ${args.id} AND ${schema.queueCleanupHolds.restorePending} = 1)`,
            ),
          )
          .returning({ rank: schema.items.rank });
        const newRank = updated[0]?.rank;
        if (newRank == null) throw new Error(rankConflictError);
        // item 139 subtask 1244：キューへの手動追加で、残りが確認
        // だけの案件へ末尾順位が付いたら、対応待ちへ移す。移行し
        // たら最終状態（キュー外・順位なし）をそのまま返す。
        const movedToWaiting =
          await moveItemToWaitingIfOnlyConfirmationsRemain(ctx, args.id);
        ctx.invalidateQueries();
        await refreshPrioritySnapshot(ctx);
        if (movedToWaiting) return { ok: true, queued: false, rank: null };
        return { ok: true, queued: true, rank: newRank };
      }
      // キューから外す（順位を外してその他の案件側へ戻す）。
      if (item.rank == null) return { ok: true, queued: false, rank: null };
      if (item.rankLocked !== 0) {
        throw new Error(
          "setQueueMembership: 固定中の案件はキューから外せません。先に順位の固定を解除してください。状態は変更しませんでした",
        );
      }
      if (await hasStartedUnfinishedSubtask(ctx, args.id)) {
        throw new Error(
          "setQueueMembership: 開始済みで未完了のサブタスクが残っている案件はキューから外せません。作業中のサブタスクを先に完了してください。状態は変更しませんでした",
        );
      }
      if (item.status === "完了") {
        throw new Error(
          "setQueueMembership: 完了した案件はキューから外せません。状態は変更しませんでした",
        );
      }
      // 残りのキューの詰め直しと対象の順位解除を、1文の UPDATE で
      // まとめて確定させる（saveRankOrder の removal 経路。対象を
      // 含む全順位行のスナップショット照合と、開始済み・未完了
      // （中断中も含む）でないこと・完了でないこと・対象行が前提の
      // 順位と固定状態を持つことの書き込み時点照合が文の条件に入る
      // ため、途中で対象の順位・固定・作業状態が変わっていたら文全体
      // が不成立になり、詰め直しだけが残ることはない。2026-11-22、
      // item 195 の Codex レビュー高1・高2、再レビュー高1・中1）。
      const all = await readRankRows(ctx);
      // スナップショット時点の対象の前提照合（再レビュー中1）：
      // 最初の読み取りから readRankRows までの間に対象が削除されて
      // いたら、対象なしのまま他案件だけ詰め直して成功を返さない。
      // 対象が既に順位なしなら、他案件に書き込まず冪等成功を返す。
      // 固定状態が変わっていたら拒否する。
      const targetRow = all.find((row) => row.id === args.id);
      if (!targetRow) {
        throw new Error(rankConflictError);
      }
      if (targetRow.rank == null) {
        return { ok: true, queued: false, rank: null };
      }
      if (targetRow.rankLocked !== 0) {
        throw new Error(
          "setQueueMembership: 固定中の案件はキューから外せません。先に順位の固定を解除してください。状態は変更しませんでした",
        );
      }
      const ordered = all.filter(isQueueRankRow).sort(compareRankThenId);
      const remaining = ordered.filter((row) => row.id !== args.id);
      await saveRankOrder(ctx, remaining, all, undefined, {
        targetId: args.id,
        rank: targetRow.rank,
        rankLocked: targetRow.rankLocked,
      });
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true, queued: false, rank: null };
    },
  }),

  createWaitingRequest: defineAction({
    description:
      "Creates a user request (確認依頼) directly on an item, WITHOUT moving the item into 対応待ち status (対応待ち判定リファイン実装1, item 139 subtask 974, 2026-11-22, Codex先生の設計). Listing is decided per request, not per item: the request is born unpublished (未納品) unless `publish: true` is passed, and an unpublished request never appears in the user's 対応待ち list even though its waiting_requests record is open; publish it with publishWaitingRequest once the target build/object is actually delivered and the user can act immediately. The item's own status, rank and remaining agent-side subtasks are untouched — a published request is listed even while the parent item still has agent work left. The request carries its payload on the record itself: instruction （本人にしてほしいこと）, target_label （対象物・確認先）, target_version （対象の版/デプロイID), prerequisites （着手に必要なもの）, done_criteria （何をもって「済」とするか）. The record stands alone: items.waiting_request_id is NOT set (migration 0025's invariant allows that column only while status is 対応待ち), so the request is linked only by waiting_requests.item_id; if the item later enters 対応待ち through the legacy path and a fresh request id is issued, migration 0055's close trigger closes this standalone request as superseded (open stays at most one per item). The 済み/やり直し response actions (markWaitingDone / requestWaitingRedo) answer a standalone request too (item 139 subtask 975, 2026-11-22): they match on the request ID + target version against the waiting_requests record (open and published), not on items.waiting_request_id + 対応待ち status. Guards: the item must exist and must not already have an open request record (an item in 対応待ち always has one); any violation fails the call and changes nothing. At most one open request per item is also guaranteed by the DB itself (migration 0056's partial unique index, subtask 1055), so a concurrent create that slips past the read check fails on the INSERT and is reported with the same already-exists error. SUBTASK 1067 (2026-11-22): `target_subtask_id` optionally binds the request to one subtask of the item (validated to belong to the item); a standalone 「済み」 completes only that subtask, and a request without a binding completes no subtask. DEDUP (第1ゲーム最終仕様 項目2＋論点A, subtask 2146): pass `dedup_key` (an origin-independent identifier built from item id / deliverable id / target version / action kind; use a trial number in the key when a genuine re-check must be a separate request) and a repeat call with the same key while that request is still open returns the EXISTING request_id with deduplicated=true instead of failing — filling only fields that are still empty on the existing record and never overwriting meaning-defining fields (target_version / target_subtask_id mismatches fail as conflicts). The key is unique only while open (migration 0078 partial unique index), so the same key creates a fresh request after the previous one is resolved.",
    request: z.object({
      item_id: z.number().int().positive(),
      instruction: z.string().nullable().optional(),
      target_label: z.string().nullable().optional(),
      target_version: z.string().nullable().optional(),
      // 対象の確認サブタスクID（対応待ち判定リファイン実装2のレビュー
      // 修正、item 139 subtask 1067、2026-11-22）：単独依頼が「どの
      // サブタスクの確認か」を明示的にひもづける。単独依頼への「済」は
      // この対象だけを完了する。渡す場合はこの案件のサブタスクでなけれ
      // ばならず、別案件のサブタスクは失敗する。省略時はひもづけ無し
      // （「済」は依頼自体の解決だけでサブタスクは完了しない）。
      target_subtask_id: z.number().int().positive().nullable().optional(),
      prerequisites: z.string().nullable().optional(),
      done_criteria: z.string().nullable().optional(),
      // 構造化質問（2026-11-28）：任意。渡すとカードに質問ごと
      // の選択チップ＋自由入力欄が出て、answerWaitingRequest で
      // 回答できる。省略時は従来どおり instruction だけの依頼。
      questions: z
        .array(
          z.object({
            text: z.string().min(1).max(2000),
            options: z.array(z.string().min(1).max(500)).max(20).optional(),
            allowFreeText: z.boolean().optional(),
          }),
        )
        .max(20)
        .nullable()
        .optional(),
      publish: z.boolean().optional(),
      // 冪等キー（第1ゲーム最終仕様 項目2＋論点A、item 139 subtask
      // 2146 フェーズ1、2026-12-02）：発生経路によらない識別子
      // （案件ID・成果物ID・対象バージョン・アクション種別を基本
      // とし、再確認が正当に必要な場合は試行番号などで別依頼と
      // して識別する）。同じキーの open 依頼が既にある場合は新規
      // 作成せず、既存の request_id を deduplicated=true で返し、
      // 未入力項目だけを補完する（既存IDの維持と、意味を決める
      // 項目＝対象バージョン・確認対象の上書き禁止は論点A）。
      // キーは open の間だけ一意（migration 0078）で、解決後の
      // 再利用は新規作成になる。省略時は従来どおり（open が
      // 既にあればエラー）。
      // trim してから長さを見る：空白だけのキーは未入力同然
      // なので検証で弾く（sub 2202 のレビュー修正）。
      dedup_key: z.string().trim().min(1).max(500).nullable().optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      request_id: z.string(),
      published: z.boolean(),
      deduplicated: z.boolean(),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: true;
      request_id: string;
      published: boolean;
      deduplicated: boolean;
    }> {
      const db = ctx.db<typeof schema>();
      const itemRows = await db
        .select({ id: schema.items.id })
        .from(schema.items)
        .where(eq(schema.items.id, args.item_id))
        .limit(1);
      if (!itemRows[0])
        throw new Error("createWaitingRequest: 案件が存在しません");
      const now = new Date();
      const publish = args.publish === true;
      // 構造化質問の保存形（JSON）：{text, options, allowFreeText}。
      const questionsJson =
        args.questions && args.questions.length > 0
          ? JSON.stringify(
              args.questions.map((q) => ({
                text: q.text,
                options: q.options ?? [],
                allowFreeText: q.allowFreeText !== false,
              })),
            )
          : null;
      // 依頼文が無く質問だけの依頼では、カードの見出し用に質問
      // から依頼文を組み立てる（手書きの依頼文があればそちらを
      // 優先し、自動文面としては扱わない）。
      const effectiveInstruction =
        args.instruction ??
        (args.questions && args.questions.length > 0
          ? args.questions.length === 1
            ? args.questions[0]!.text
            : `質問が${args.questions.length}件あります：${args.questions.map((q) => q.text).join("／")}`
          : null);
      // 冪等マージ（第1ゲーム最終仕様 項目2＋論点A、item 139
      // subtask 2146 フェーズ1）：同じ dedup_key の open 依頼への
      // 再登録は新規作成せず、先に作られた既存IDを絶対に維持して
      // 未入力（NULL）の項目だけを補完する。意味を決める項目
      // （対象バージョン・確認対象）は、値が食い違う場合はもち
      // ろん、既存が未入力で後から指定が来た場合も後発情報で
      // 変えず、競合エラーにする。掲載は publish=true のとき
      // だけ行い、対象付き依頼は掲載時点の資格照合
      // （publishWaitingRequest と同じ assertWaitingTargetEligible）
      // を通す。掲載済みの本文・タイトルは上書きしない（補完は
      // 未入力項目だけなので、掲載済みの依頼文は触らない）。
      const mergeDedupedRequest = async (
        existing: typeof schema.waitingRequests.$inferSelect,
      ): Promise<{
        ok: true;
        request_id: string;
        published: boolean;
        deduplicated: true;
      }> => {
        if (
          (args.target_version ?? null) !== existing.targetVersion ||
          (args.target_subtask_id ?? null) !== existing.targetSubtaskId
        ) {
          throw new Error(
            "createWaitingRequest: 同じ冪等キーで対象バージョンまたは確認対象が異なる依頼が既にあります。状態は変更しませんでした",
          );
        }
        const patch: {
          instruction?: string;
          targetLabel?: string;
          prerequisites?: string;
          doneCriteria?: string;
          questions?: string;
          publishedAt?: Date;
          updatedAt?: Date;
        } = {};
        // 空文字 "" は未入力として扱う（sub 2202 のレビュー修
        // 正）："" で作られた項目は「入力済み」にならず、後か
        // らの補完で埋められる。逆に "" の後発情報では埋めない。
        const isUnfilled = (v: string | null | undefined): boolean =>
          v == null || v === "";
        if (isUnfilled(existing.instruction) && !isUnfilled(effectiveInstruction))
          patch.instruction = effectiveInstruction!;
        if (isUnfilled(existing.targetLabel) && !isUnfilled(args.target_label))
          patch.targetLabel = args.target_label!;
        if (isUnfilled(existing.prerequisites) && !isUnfilled(args.prerequisites))
          patch.prerequisites = args.prerequisites!;
        if (isUnfilled(existing.doneCriteria) && !isUnfilled(args.done_criteria))
          patch.doneCriteria = args.done_criteria!;
        if (isUnfilled(existing.questions) && !isUnfilled(questionsJson))
          patch.questions = questionsJson!;
        let published = existing.publishedAt != null;
        if (publish && !published) {
          if (existing.targetSubtaskId != null) {
            const [sub] = await db
              .select({
                done: schema.subtasks.done,
                waitingRole: schema.subtasks.waitingRole,
              })
              .from(schema.subtasks)
              .where(eq(schema.subtasks.id, existing.targetSubtaskId))
              .limit(1);
            assertWaitingTargetEligible("createWaitingRequest", sub);
          }
          patch.publishedAt = now;
          published = true;
        }
        if (Object.keys(patch).length > 0) {
          patch.updatedAt = now;
          const updated = await db
            .update(schema.waitingRequests)
            .set(patch)
            .where(
              and(
                eq(schema.waitingRequests.id, existing.id),
                eq(schema.waitingRequests.state, "open"),
              ),
            )
            .returning({ id: schema.waitingRequests.id });
          if (updated.length === 0) {
            // 読み取りの直後に解決・終了していた場合は、作り
            // 直さず失敗させる（既存IDの維持が原則で、勝手に
            // 別IDの依頼を生やさない）。
            throw new Error(
              "createWaitingRequest: 対象の確認依頼は既に解決・終了しています。状態は変更しませんでした",
            );
          }
        }
        ctx.invalidateQueries();
        await refreshPrioritySnapshot(ctx);
        return {
          ok: true,
          request_id: existing.requestId,
          published,
          deduplicated: true,
        };
      };
      // 冪等キーは案件をまたいで一意（migration 0078 の部分ユ
      // ニークはテーブル全体が対象）。別案件で同じキーの open
      // 依頼がある場合は、生の UNIQUE エラーを漏らさずアプリ
      // 側の衝突エラーにする（sub 2202 のレビュー修正）。
      const findOpenByDedupKey = async () =>
        args.dedup_key == null
          ? []
          : await db
              .select()
              .from(schema.waitingRequests)
              .where(
                and(
                  eq(schema.waitingRequests.state, "open"),
                  eq(schema.waitingRequests.dedupKey, args.dedup_key),
                ),
              )
              .limit(1);
      const openRows = await db
        .select()
        .from(schema.waitingRequests)
        .where(
          and(
            eq(schema.waitingRequests.itemId, args.item_id),
            eq(schema.waitingRequests.state, "open"),
          ),
        )
        .limit(1);
      if (openRows[0]) {
        if (
          args.dedup_key != null &&
          openRows[0].dedupKey === args.dedup_key
        ) {
          return await mergeDedupedRequest(openRows[0]);
        }
        throw new Error(
          "createWaitingRequest: この案件には既に未解決の確認依頼があります。状態は変更しませんでした",
        );
      }
      if ((await findOpenByDedupKey())[0]) {
        throw new Error(
          "createWaitingRequest: 同じ冪等キーが別の案件の未解決の確認依頼で使われています。状態は変更しませんでした",
        );
      }
      const requestId = newWaitingRequestId();
      // 対象サブタスクの検証（subtask 1067）：渡された場合は、この案件
      // のサブタスクであることを確認する。あわせて対象の資格
      // （未完了かつ waiting_role='confirmation'）も検証する
      // （item 139 subtask 1330、レビュー指摘・中1）：役割未設
      // 定のサブタスクへひもづけると、「済み」で依頼だけが解
      // 決して対象が未完了のまま残るため、新規の作成では資格
      // のない対象を受け付けない。
      let targetSubtaskId: number | null = null;
      if (args.target_subtask_id != null) {
        const [sub] = await db
          .select({
            itemId: schema.subtasks.itemId,
            done: schema.subtasks.done,
            waitingRole: schema.subtasks.waitingRole,
          })
          .from(schema.subtasks)
          .where(eq(schema.subtasks.id, args.target_subtask_id))
          .limit(1);
        if (!sub || sub.itemId !== args.item_id) {
          throw new Error(
            "createWaitingRequest: 対象サブタスクがこの案件のものではありません",
          );
        }
        assertWaitingTargetEligible("createWaitingRequest", sub);
        targetSubtaskId = args.target_subtask_id;
      }
      // レコード単独で作る：items には触らない（ステータス・順位・
      // waiting_request_id は従来経路の領分のまま）。
      // 応答方式は 'standalone' で記録する（item 139 subtask 1267、
      // Codex先生の再レビュー指摘1・高）：直接作る依頼は、後で
      // 対応待ちへ移行して引き継がれても、対象だけを完了する単独
      // 依頼のままである。
      try {
        if (targetSubtaskId != null) {
          // 条件付き INSERT（item 139 subtask 1332、Codex先生の
          // 再々々々レビュー指摘・中1）：対象の資格は事前読み取
          // りの検証（assertWaitingTargetEligible）だけでなく、
          // 書き込み時点でも照合する。確定前に対象が完了・役
          // 割喪失していたら INSERT は0行になり、資格エラーで
          // 失敗する（資格のない対象の依頼が掲載まで進む経路
          // を作らない）。registerWaitingRecheck の新規発行と
          // 同じ形。
          const requestInsertColumns = sql.join(
            [
              schema.waitingRequests.itemId,
              schema.waitingRequests.requestId,
              schema.waitingRequests.kind,
              schema.waitingRequests.state,
              schema.waitingRequests.createdAt,
              schema.waitingRequests.updatedAt,
              schema.waitingRequests.instruction,
              schema.waitingRequests.targetLabel,
              schema.waitingRequests.targetVersion,
              schema.waitingRequests.targetSubtaskId,
              schema.waitingRequests.answerMode,
              schema.waitingRequests.sourceOperationId,
              schema.waitingRequests.prerequisites,
              schema.waitingRequests.doneCriteria,
              schema.waitingRequests.questions,
              schema.waitingRequests.publishedAt,
              schema.waitingRequests.dedupKey,
            ].map((col) => sql.identifier(col.name)),
            sql`, `,
          );
          const inserted = await db.all(sql`
            INSERT INTO ${schema.waitingRequests} (${requestInsertColumns})
            SELECT
              ${args.item_id},
              ${requestId},
              ${"confirmation"},
              ${"open"},
              ${now.getTime()},
              ${now.getTime()},
              ${effectiveInstruction},
              ${args.target_label ?? null},
              ${args.target_version ?? null},
              ${targetSubtaskId},
              ${"standalone"},
              ${null},
              ${args.prerequisites ?? null},
              ${args.done_criteria ?? null},
              ${questionsJson},
              ${publish ? now.getTime() : null},
              ${args.dedup_key ?? null}
            WHERE EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE ${schema.subtasks.id} = ${targetSubtaskId} AND ${schema.subtasks.itemId} = ${args.item_id} AND ${schema.subtasks.done} = 0 AND ${schema.subtasks.waitingRole} = ${"confirmation"})
            RETURNING ${sql.identifier(schema.waitingRequests.id.name)}
          `);
          if (inserted.length === 0) {
            throw new Error(
              "createWaitingRequest: 対象サブタスクは未完了の確認サブタスクではありません。状態は変更しませんでした",
            );
          }
        } else {
          await db.insert(schema.waitingRequests).values({
            itemId: args.item_id,
            requestId,
            kind: "confirmation",
            state: "open",
            createdAt: now,
            updatedAt: now,
            instruction: effectiveInstruction,
            targetLabel: args.target_label ?? null,
            targetVersion: args.target_version ?? null,
            targetSubtaskId,
            answerMode: "standalone",
            prerequisites: args.prerequisites ?? null,
            doneCriteria: args.done_criteria ?? null,
            questions: questionsJson,
            publishedAt: publish ? now : null,
            dedupKey: args.dedup_key ?? null,
          });
        }
      } catch (e) {
        // 並行作成が読み取りチェックをすり抜けた場合は、DB の
        // 部分ユニークインデックス（migration 0056）が INSERT を
        // 弾く。先行する open が実在するなら、読み取りチェックと
        // 同じ「既に未解決の確認依頼があります」で失敗させる
        // （レビュー指摘2の修正、subtask 1055）。
        const nowOpen = await db
          .select()
          .from(schema.waitingRequests)
          .where(
            and(
              eq(schema.waitingRequests.itemId, args.item_id),
              eq(schema.waitingRequests.state, "open"),
            ),
          )
          .limit(1);
        if (nowOpen[0]) {
          // 並行作成の勝者が同じ冪等キーの依頼だった場合は、
          // エラーにせず冪等マージで既存IDを返す（項目2：同じ
          // イベントが複数回届いても重複作成しない）。
          if (
            args.dedup_key != null &&
            nowOpen[0].dedupKey === args.dedup_key
          ) {
            return await mergeDedupedRequest(nowOpen[0]);
          }
          throw new Error(
            "createWaitingRequest: この案件には既に未解決の確認依頼があります。状態は変更しませんでした",
          );
        }
        // 勝者が別案件の同じ冪等キーだった場合も、生の UNIQUE
        // エラーを漏らさずアプリ側の衝突エラーにする（sub
        // 2202 のレビュー修正）。
        if ((await findOpenByDedupKey())[0]) {
          throw new Error(
            "createWaitingRequest: 同じ冪等キーが別の案件の未解決の確認依頼で使われています。状態は変更しませんでした",
          );
        }
        throw e;
      }
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return {
        ok: true,
        request_id: requestId,
        published: publish,
        deduplicated: false,
      };
    },
  }),

  publishWaitingRequest: defineAction({
    description:
      "Publishes an open user request so it appears in the user's 対応待ち list (対応待ち判定リファイン実装1, subtask 974): call this when the request's target (build/object) has actually been delivered and the user can act on it immediately. Sets waiting_requests.published_at to now for the request identified by item_id + request_id; the request must still be open. Idempotent: publishing an already-published request succeeds with already_published=true and changes nothing. A missing, mismatched or already-resolved request fails the call and changes nothing. Concurrency (レビュー指摘3の修正, subtask 1055): the UPDATE is verified via RETURNING — if it lands on 0 rows because a replacement/close or another publish raced in after the read, the request is re-read and the outcome is split: already in the target state means idempotent success, while a closed/superseded request fails as a conflict instead of being reported as published. Unpublishing (withdrawal) is unpublishWaitingRequest.",
    request: z.object({
      item_id: z.number().int().positive(),
      request_id: z.string().min(1),
    }),
    response: z.object({
      ok: z.literal(true),
      published: z.literal(true),
      already_published: z.boolean(),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{ ok: true; published: true; already_published: boolean }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.waitingRequests)
        .where(eq(schema.waitingRequests.requestId, args.request_id))
        .limit(1);
      const row = rows[0];
      if (!row || row.itemId !== args.item_id) {
        throw new Error(
          "publishWaitingRequest: その確認依頼は存在しません。状態は変更しませんでした",
        );
      }
      if (row.state !== "open") {
        throw new Error(
          "publishWaitingRequest: その確認依頼は既に解決・終了しています。状態は変更しませんでした",
        );
      }
      if (row.publishedAt != null) {
        return { ok: true, published: true, already_published: true };
      }
      // 対象資格の照合（item 139 subtask 1334、Codex先生の6
      // 回目レビュー指摘・中1）：未掲載で作った対象付き依頼
      // は、公開する時点でも対象が「未完了かつ確認役割」で
      // あることを照合する。対象が完了・役割喪失した依頼を
      // そのまま掲載すると、応答しても完了させられない対象
      // が本人の一覧に出てしまう。対象のない依頼は従来どお
      // り。読み取り時点の検証に加え、書き込み条件にも資格
      // の EXISTS を含める（確定前に資格を失った場合も掲載
      // しない）。
      const targetEligibility =
        row.targetSubtaskId != null
          ? sql`EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE ${schema.subtasks.id} = ${row.targetSubtaskId} AND ${schema.subtasks.done} = 0 AND ${schema.subtasks.waitingRole} = ${"confirmation"})`
          : null;
      if (row.targetSubtaskId != null) {
        const [sub] = await db
          .select({
            done: schema.subtasks.done,
            waitingRole: schema.subtasks.waitingRole,
          })
          .from(schema.subtasks)
          .where(eq(schema.subtasks.id, row.targetSubtaskId))
          .limit(1);
        assertWaitingTargetEligible("publishWaitingRequest", sub);
      }
      const now = new Date();
      const updated = await db
        .update(schema.waitingRequests)
        .set({ publishedAt: now, updatedAt: now })
        .where(
          and(
            eq(schema.waitingRequests.requestId, args.request_id),
            eq(schema.waitingRequests.state, "open"),
            isNull(schema.waitingRequests.publishedAt),
            // 読み取った対象IDのままであることも確定条件に含
            // める（item 139 subtask 1337、Codex先生の7回目レ
            // ビュー指摘・中1）：資格の EXISTS は読み取り時点
            // の対象IDを見ているため、確定前に同版の再確認登
            // 録が対象を付け替え、掲載→取り下げまで済ませてい
            // ると、資格を確認した対象と違う（完了済みの）対
            // 象の依頼が掲載されてしまう。対象を固定すること
            // で、EXISTS が常に掲載する行の現在の対象の資格を
            // 見る形にする。
            row.targetSubtaskId == null
              ? isNull(schema.waitingRequests.targetSubtaskId)
              : eq(
                  schema.waitingRequests.targetSubtaskId,
                  row.targetSubtaskId,
                ),
            ...(targetEligibility ? [targetEligibility] : []),
          ),
        )
        .returning({ id: schema.waitingRequests.id });
      if (updated.length === 0) {
        // 読み取りの後に差し替え・終了・別の掲載が割り込んだ。
        // 同じ依頼を再照合し、既に同じ状態なら冪等成功、終了・
        // 差し替え済みなら競合として失敗させる（掲載できていない
        // 依頼を掲載成功と誤認させない。レビュー指摘3、1055）。
        const again = await db
          .select()
          .from(schema.waitingRequests)
          .where(eq(schema.waitingRequests.requestId, args.request_id))
          .limit(1);
        const row2 = again[0];
        if (!row2 || row2.itemId !== args.item_id) {
          throw new Error(
            "publishWaitingRequest: その確認依頼は存在しません。状態は変更しませんでした",
          );
        }
        if (row2.state !== "open") {
          throw new Error(
            "publishWaitingRequest: その確認依頼は競合により終了・差し替えされました。状態は変更しませんでした",
          );
        }
        if (row2.publishedAt != null) {
          return { ok: true, published: true, already_published: true };
        }
        // 0行の理由が対象資格の喪失なら、競合ではなく資格エ
        // ラーとして理由を返す（subtask 1334、中1）。
        if (row2.targetSubtaskId != null) {
          const [sub2] = await db
            .select({
              done: schema.subtasks.done,
              waitingRole: schema.subtasks.waitingRole,
            })
            .from(schema.subtasks)
            .where(eq(schema.subtasks.id, row2.targetSubtaskId))
            .limit(1);
          assertWaitingTargetEligible("publishWaitingRequest", sub2);
        }
        throw new Error(
          "publishWaitingRequest: その確認依頼は競合により更新できませんでした。状態は変更しませんでした",
        );
      }
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true, published: true, already_published: false };
    },
  }),

  unpublishWaitingRequest: defineAction({
    description:
      "Withdraws an open user request from the user's 対応待ち list without resolving it (対応待ち判定リファイン実装1, subtask 974): use when the delivered target was withdrawn and the next delivery must be awaited — the request record stays open with published_at cleared, and publishWaitingRequest can list it again. Identified by item_id + request_id; the request must still be open. Idempotent: unpublishing an already-unpublished request succeeds with already_unpublished=true and changes nothing. A missing, mismatched or already-resolved request fails the call and changes nothing. Concurrency (レビュー指摘3の修正, subtask 1055): the UPDATE is verified via RETURNING — if it lands on 0 rows because a replacement/close or another unpublish raced in after the read, the request is re-read and the outcome is split: already in the target state means idempotent success, while a closed/superseded request fails as a conflict instead of being reported as withdrawn.",
    request: z.object({
      item_id: z.number().int().positive(),
      request_id: z.string().min(1),
    }),
    response: z.object({
      ok: z.literal(true),
      published: z.literal(false),
      already_unpublished: z.boolean(),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{ ok: true; published: false; already_unpublished: boolean }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.waitingRequests)
        .where(eq(schema.waitingRequests.requestId, args.request_id))
        .limit(1);
      const row = rows[0];
      if (!row || row.itemId !== args.item_id) {
        throw new Error(
          "unpublishWaitingRequest: その確認依頼は存在しません。状態は変更しませんでした",
        );
      }
      if (row.state !== "open") {
        throw new Error(
          "unpublishWaitingRequest: その確認依頼は既に解決・終了しています。状態は変更しませんでした",
        );
      }
      if (row.publishedAt == null) {
        return { ok: true, published: false, already_unpublished: true };
      }
      const now = new Date();
      const updated = await db
        .update(schema.waitingRequests)
        .set({ publishedAt: null, updatedAt: now })
        .where(
          and(
            eq(schema.waitingRequests.requestId, args.request_id),
            eq(schema.waitingRequests.state, "open"),
            isNotNull(schema.waitingRequests.publishedAt),
          ),
        )
        .returning({ id: schema.waitingRequests.id });
      if (updated.length === 0) {
        // 読み取りの後に差し替え・終了・別の取り下げが割り込んだ。
        // publish 側と同じく再照合して結果を分ける（取り下げできて
        // いない依頼を取り下げ成功と誤認させない。指摘3、1055）。
        const again = await db
          .select()
          .from(schema.waitingRequests)
          .where(eq(schema.waitingRequests.requestId, args.request_id))
          .limit(1);
        const row2 = again[0];
        if (!row2 || row2.itemId !== args.item_id) {
          throw new Error(
            "unpublishWaitingRequest: その確認依頼は存在しません。状態は変更しませんでした",
          );
        }
        if (row2.state !== "open") {
          throw new Error(
            "unpublishWaitingRequest: その確認依頼は競合により終了・差し替えされました。状態は変更しませんでした",
          );
        }
        if (row2.publishedAt == null) {
          return { ok: true, published: false, already_unpublished: true };
        }
        throw new Error(
          "unpublishWaitingRequest: その確認依頼は競合により更新できませんでした。状態は変更しませんでした",
        );
      }
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true, published: false, already_unpublished: false };
    },
  }),

  listAmbiguousWaitingRequestModes: defineAction({
    description:
      "Lists the open user requests whose answer mode (legacy / standalone) cannot be proven from creation-path evidence, for individual judgment after the migration 0072 provenance fix (item 139 subtask 1285, 2026-11-23, Codex先生の再々々々レビュー指摘・高）. A request is listed when ALL of these hold: it is open; it existed when migration 0073 was applied (its row id is within waiting_request_mode_inventory_scope — requests created later by runtime code carry a trustworthy recorded mode and are never inventoried); and it carries none of the attributes only the direct creation path writes (instruction / target label / target version / prerequisites / done criteria / target subtask / source operation — the one piece of evidence migration 0073 still corrects by itself). SUBTASK 1289 (2026-11-23, Codex先生の再々々々々レビュー指摘・高2件・中1件）: the definition is aligned with the correction conditions of migration 0073. Migration 0072 also treated two other signals as proof, and both were withdrawn: an open request no item references is NOT proven standalone (the premise that clearing a reference is always paired with resolving the request is not a proof about the data), and the queue hold's creation time is NOT evidence about the request's creation path (a hold records when the item's rank was held, not when the request was born — an item that entered 対応待ち with proceedable subtasks remaining gets its hold later, and a request created just before the entry gets one inside the same window). Requests matching neither correction are deliberately left untouched instead of guessed: flipping a standalone request to legacy widens a 「済み」 from the request alone to every confirmation subtask of the item, and flipping a legacy request to standalone leaves its confirmation subtasks unanswered. Judge each listed request individually (from the work history of the item) and apply the decision with setWaitingRequestAnswerMode. Requests already judged individually (recorded in waiting_request_mode_judgments by setWaitingRequestAnswerMode) are excluded, because the evidence-based conditions alone would keep matching them after the judgment. Read-only: this action changes nothing.",
    request: z.object({}),
    response: z.object({
      ok: z.literal(true),
      ambiguous: z.array(
        z.object({
          item_id: z.number(),
          request_id: z.string(),
          answer_mode: z.enum(["legacy", "standalone"]),
          created_at: z.number(),
          published_at: z.number().nullable(),
          updated_at: z.number(),
          item_status: z.string().nullable(),
          hold_request_id: z.string().nullable(),
          hold_created_at: z.number().nullable(),
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      // 個別判定済みの依頼は棚卸しから外す（証拠ベースの条件
      // だけでは判定後も一致し続けるため、判定の記録
      // waiting_request_mode_judgments を正とする）。
      const judged = await db
        .select({
          requestId: schema.waitingRequestModeJudgments.requestId,
        })
        .from(schema.waitingRequestModeJudgments);
      const judgedIds = new Set(judged.map((j) => j.requestId));
      // 棚卸しの範囲（migration 0073 が記録した、適用時点で
      // 存在した行の最大ID）。範囲の記録が無い DB（0073 未適
      // 用）では、全ての open 行を対象にする側に倒す（棚卸し
      // から漏れるより、出過ぎる方が安全なため）。
      let scopeMaxRowId: number | null = null;
      try {
        const scope = await db
          .select({
            maxRequestRowId:
              schema.waitingRequestModeInventoryScope.maxRequestRowId,
          })
          .from(schema.waitingRequestModeInventoryScope)
          .limit(1);
        scopeMaxRowId = scope[0]?.maxRequestRowId ?? null;
      } catch {
        scopeMaxRowId = null;
      }
      // open な依頼を、案件・待避と一緒に読み、曖昧さの条件
      // は migration 0073 の是正条件とそろえて JS 側で判定す
      // る（0073 が証明できない行＝この条件に一致する行）。
      const rows = await db
        .select({
          req: schema.waitingRequests,
          itemStatus: schema.items.status,
          itemWaitingRequestId: schema.items.waitingRequestId,
          holdRequestId: schema.waitingQueueHolds.requestId,
          holdCreatedAt: schema.waitingQueueHolds.createdAt,
        })
        .from(schema.waitingRequests)
        .innerJoin(
          schema.items,
          eq(schema.items.id, schema.waitingRequests.itemId),
        )
        .leftJoin(
          schema.waitingQueueHolds,
          eq(schema.waitingQueueHolds.itemId, schema.waitingRequests.itemId),
        )
        .where(eq(schema.waitingRequests.state, "open"));
      const result = rows
        .filter((r) => !judgedIds.has(r.req.requestId))
        .filter((r) => {
          const req = r.req;
          // 範囲外（0073 の適用後に実行時コードが作った行）は
          // 対象にしない：作成時に記録された方式がそのまま正
          // しく、由来が特定できない既存行ではない。
          if (scopeMaxRowId != null && req.id > scopeMaxRowId) {
            return false;
          }
          // 直接作成だけが書く属性が1つでもあれば、0073 の
          // (a) で standalone と証明できているため曖昧ではな
          // い。それ以外は、参照の有無・待避の有無によらず曖
          // 昧である（subtask 1289 で (b)(c) の証拠を撤回し、
          // 定義を是正条件と一致させた）。
          if (
            req.instruction != null ||
            req.targetLabel != null ||
            req.targetVersion != null ||
            req.prerequisites != null ||
            req.doneCriteria != null ||
            req.targetSubtaskId != null ||
            req.sourceOperationId != null
          ) {
            return false;
          }
          return true;
        })
        .map((r) => ({
          item_id: r.req.itemId,
          request_id: r.req.requestId,
          answer_mode: r.req.answerMode,
          created_at: r.req.createdAt.getTime(),
          published_at: r.req.publishedAt
            ? r.req.publishedAt.getTime()
            : null,
          updated_at: r.req.updatedAt.getTime(),
          item_status: r.itemStatus,
          hold_request_id: r.holdRequestId,
          hold_created_at: r.holdCreatedAt
            ? r.holdCreatedAt.getTime()
            : null,
        }));
      return { ok: true as const, ambiguous: result };
    },
  }),

  setWaitingRequestAnswerMode: defineAction({
    description:
      "Applies an individual answer-mode judgment (legacy / standalone) to one open waiting request, identified by item_id and request_id. Records the judgment even when the mode already matches, returning already=true. The judgment is recorded only if the request is still open with the specified mode at insert time and, for a mode change, this operation updated the request. A mode change and its judgment are committed in one batch. Once judged, a request leaves the ambiguous-mode inventory and can be answered.",
    request: z.object({
      item_id: z.number().int().positive(),
      request_id: z.string().min(1),
      answer_mode: z.enum(["legacy", "standalone"]),
    }),
    response: z.object({
      ok: z.literal(true),
      answer_mode: z.enum(["legacy", "standalone"]),
      already: z.boolean(),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: true;
      answer_mode: "legacy" | "standalone";
      already: boolean;
    }> {
      const db = ctx.db<typeof schema>();
      const req = schema.waitingRequests;
      const readRequest = async () => {
        const [row] = await db
          .select()
          .from(req)
          .where(eq(req.requestId, args.request_id))
          .limit(1);
        return row;
      };
      const row = await readRequest();
      if (!row || row.itemId !== args.item_id) {
        throw new Error(
          "setWaitingRequestAnswerMode: その確認依頼は存在しません。状態は変更しませんでした",
        );
      }
      if (row.state !== "open") {
        throw new Error(
          "setWaitingRequestAnswerMode: その確認依頼は既に解決・終了しています。状態は変更しませんでした",
        );
      }
      // 方式変更に伴う台帳記録は、同じバッチの直前の UPDATE が
      // 1行更新した場合だけ行う。競合相手が同じ方式を先に確定しても、
      // 失敗した試行でその判定時刻を書き換えない。
      const judgmentInsert = (now: Date, requiresModeUpdate: boolean) =>
        db
          .insert(schema.waitingRequestModeJudgments)
          .select(
            db
              .select({
                requestId: req.requestId,
                answerMode: sql<WaitingAnswerMode>`${args.answer_mode}`.as("answer_mode"),
                judgedAt: sql<number>`${now.getTime()}`.as("judged_at"),
              })
              .from(req)
              .where(
                and(
                  eq(req.requestId, args.request_id),
                  eq(req.state, "open"),
                  eq(req.answerMode, args.answer_mode),
                  requiresModeUpdate ? sql`(SELECT changes()) = 1` : undefined,
                ),
              ),
          )
          .onConflictDoUpdate({
            target: schema.waitingRequestModeJudgments.requestId,
            set: { answerMode: args.answer_mode, judgedAt: now },
          })
          .returning({ requestId: schema.waitingRequestModeJudgments.requestId });
      if (row.answerMode === args.answer_mode) {
        const [judgment] = await judgmentInsert(new Date(), false);
        if (!judgment) {
          throw new Error(
            "setWaitingRequestAnswerMode: 競合により確認依頼が終了したか、応答方式が変更されました。最新の状態を確認してください",
          );
        }
        return { ok: true, answer_mode: args.answer_mode, already: true };
      }
      // 方式変更時の自動文面の確定（item 139 subtask 1334、
      // Codex先生の6回目レビュー指摘・高2）：方式だけを変え
      // ると、自動文面が旧方式の形のまま残り、表示の整合ゲー
      // トに止められて依頼が応答不能になる（例：単独依頼の
      // 対象タイトル1件分の文面を持つ依頼を、確認が複数残る
      // 案件で従来方式へ変える）。生成元が自動の文面は、新し
      // い方式の形で組み直して同じ更新で確定させる。手書き
      // 文面は方式が変わっても触らない。書き込み条件には読
      // み取り時点の生成元・文面と、生成に使った対象・順序
      // の書き込み時点照合を含め、並行して手書きへ切り替わ
      // った文面や古い並びの計算結果で上書きしない。
      const writeModeChange = async (row: WaitingRequestRow) => {
        const now = new Date();
        let autoTextPatch: {
          instruction: string | null;
          instructionAuto: number;
        } | null = null;
        let autoTextGuard: SQL | null = null;
        if (row.instructionAuto === 1) {
          if (args.answer_mode === "legacy") {
            const confs = await openConfirmationSubtasks(ctx, args.item_id);
            const titles = confs.map((c) => c.title);
            const text = buildConfirmationInstructionText(titles);
            autoTextPatch = {
              instruction: text,
              instructionAuto: text == null ? 0 : 1,
            };
            autoTextGuard = sql`COALESCE(${openConfirmationTitlesJsonSql(args.item_id)}, '[]') = ${JSON.stringify(titles)}`;
          } else if (row.targetSubtaskId == null) {
            // 対象のない単独依頼は集合文面を持たない。
            autoTextPatch = { instruction: null, instructionAuto: 0 };
          } else {
            const [sub] = await db
              .select({
                title: schema.subtasks.title,
                done: schema.subtasks.done,
                waitingRole: schema.subtasks.waitingRole,
              })
              .from(schema.subtasks)
              .where(eq(schema.subtasks.id, row.targetSubtaskId))
              .limit(1);
            if (sub && sub.done === 0 && sub.waitingRole === "confirmation") {
              autoTextPatch = { instruction: sub.title, instructionAuto: 1 };
              autoTextGuard = sql`EXISTS (SELECT 1 FROM subtasks s WHERE s.id = ${row.targetSubtaskId} AND s.done = 0 AND s.waiting_role = 'confirmation' AND s.title = ${sub.title})`;
            } else {
              // 資格のない対象のタイトルは単独依頼の文面にしない。
              // 「対象が資格なし」という判断が確定時にも成立し
              // ていることを条件に含める（item 139 subtask
              // 1337、Codex先生の7回目レビュー指摘・高2）：読み
              // 取りの後に対象が資格を取り戻していたら、文面を
              // 消す確定はしない。
              autoTextPatch = { instruction: null, instructionAuto: 0 };
              autoTextGuard = sql`NOT EXISTS (SELECT 1 FROM subtasks s WHERE s.id = ${row.targetSubtaskId} AND s.done = 0 AND s.waiting_role = 'confirmation')`;
            }
          }
        }
        const updateStmt = db
          .update(schema.waitingRequests)
          .set({
            answerMode: args.answer_mode,
            ...(autoTextPatch ?? {}),
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.waitingRequests.requestId, args.request_id),
              eq(schema.waitingRequests.state, "open"),
              // 読み取った方式のままであることを確定条件に含め
              // る（item 139 subtask 1337、Codex先生の7回目レ
              // ビュー指摘・高2）：方式が並行して変更されていた
              // ら、この判定は古い読み取りに基づくため確定しな
              // い。
              waitingAnswerModePin(row),
              // 文面を更新しない判断も、読み取った生成元に基づく。
              // 空欄への自動充填が先行したら、方式だけを更新しない。
              eq(req.instructionAuto, row.instructionAuto),
              ...(autoTextPatch
                ? [
                    row.instruction == null
                      ? isNull(schema.waitingRequests.instruction)
                      : eq(schema.waitingRequests.instruction, row.instruction),
                    // 読み取った対象IDのままであることも確定条件
                    // に含める（同・高2）：自動文面は読み取り時点
                    // の対象から組み立てており、同版の再確認登録
                    // が対象を付け替えていたら、対象と文面が食い
                    // 違う単独依頼が確定してしまう。対象が空欄・
                    // 資格なしと判断して文面を消す分岐でも、対象
                    // の同一性はこの固定で担保する（資格なしの成
                    // 立自体は autoTextGuard 側で照合する）。
                    row.targetSubtaskId == null
                      ? isNull(schema.waitingRequests.targetSubtaskId)
                      : eq(
                          schema.waitingRequests.targetSubtaskId,
                          row.targetSubtaskId,
                        ),
                    ...(autoTextGuard ? [autoTextGuard] : []),
                  ]
                : []),
            ),
          )
          .returning({ id: schema.waitingRequests.id });
        const [updatedRows] = await db.batch([
          updateStmt,
          judgmentInsert(now, true),
        ]);
        return updatedRows.length === 1;
      };
      let changed = await writeModeChange(row);
      if (!changed) {
        const fresh = await readRequest();
        // 方式と対象が同じまま生成元だけが変わった場合は、新しい
        // 文面を使って一度だけ再試行する。再試行にも同じ確定条件が効く。
        if (
          fresh?.state === "open" &&
          fresh.itemId === args.item_id &&
          fresh.answerMode === row.answerMode &&
          fresh.targetSubtaskId === row.targetSubtaskId &&
          fresh.instructionAuto !== row.instructionAuto
        ) {
          changed = await writeModeChange(fresh);
        }
      }
      if (!changed) {
        throw new Error(
          "setWaitingRequestAnswerMode: その確認依頼は競合により変更・終了されました。この操作では状態を変更しませんでした",
        );
      }
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true, answer_mode: args.answer_mode, already: false };
    },
  }),

  createWaitingRecheckPlan: defineAction({
    description:
      "Persists the plan to issue a re-confirmation request after a redo-driven fix is deployed (反映完了からの再確認登録, item 139 subtask 1047, 2026-11-22, Codex先生の設計 codex_stage23_waitingrecheck_consult_20261122.md 相談B の後段). Call this when work on a fix that started from a user's 「やり直し」 response begins （着手時点）: the plan links the original request (source_request_id) and the redo operation that started the fix (source_operation_id, a waiting_operations id) on a waiting_recheck_plans record in state 'planned'. The plan stays 'planned' until registerWaitingRecheck issues the new request at deployment completion, so a failed or never-attempted registration leaves a visible 登録待ち that can be retried, and listWaitingRecheckPlans lets the deployment flow reconcile planned records against issued requests to recover a missed registration. Validation: the item must exist, the source request record must exist on the item, and the source operation must be that item's 'redo' response to exactly that request; any mismatch fails the call and writes nothing. Idempotent per redo operation (source_operation_id is unique): re-calling with the same operation returns the existing plan with already_planned=true (including after it was registered), while the same operation presented for a different item or request fails. target_subtask_id optionally records the confirmation subtask known at fix start (validated to belong to the item); registration prefers its own target_subtask_id and falls back to the plan's. deploy_subtask_id optionally records the deployment-work subtask (validated the same way): when that subtask is completed via updateSubtask, the plan's auto-publication verification runs immediately from the completion itself (subtask 1154, review 高1).",
    request: z.object({
      item_id: z.number().int().positive(),
      source_request_id: z.string().min(1),
      source_operation_id: z.string().min(1),
      target_subtask_id: z.number().int().positive().nullable().optional(),
      // 反映作業のサブタスク（subtask 1154、高1）：このサブタ
      // スクが完了した時に、予定の照合が自動で起動するひもづ
      // け。着手時点で分かっていればここで渡し、後から決まれ
      // ば setWaitingRecheckExpectation でも設定できる。
      deploy_subtask_id: z.number().int().positive().nullable().optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      plan_id: z.number(),
      already_planned: z.boolean(),
      state: z.string(),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: true;
      plan_id: number;
      already_planned: boolean;
      state: string;
    }> {
      const db = ctx.db<typeof schema>();
      // 冪等：同じやり直し操作の予定が既にあればそれを返す（着手の
      // 再試行で予定が二重にならない）。別案件・別依頼での同じ操作
      // IDの提示は、取り違えとして失敗させる。
      const existing = await db
        .select()
        .from(schema.waitingRecheckPlans)
        .where(
          eq(
            schema.waitingRecheckPlans.sourceOperationId,
            args.source_operation_id,
          ),
        )
        .limit(1);
      if (existing[0]) {
        const plan = existing[0];
        if (
          plan.itemId !== args.item_id ||
          plan.sourceRequestId !== args.source_request_id
        ) {
          throw new Error(
            "createWaitingRecheckPlan: そのやり直し操作には別の案件・依頼の予定が既にあります。状態は変更しませんでした",
          );
        }
        return {
          ok: true,
          plan_id: plan.id,
          already_planned: true,
          state: plan.state,
        };
      }
      const itemRows = await db
        .select({ id: schema.items.id })
        .from(schema.items)
        .where(eq(schema.items.id, args.item_id))
        .limit(1);
      if (!itemRows[0])
        throw new Error("createWaitingRecheckPlan: 案件が存在しません");
      // 元依頼の検証：この案件の依頼レコードであること。
      const reqRows = await db
        .select({ itemId: schema.waitingRequests.itemId })
        .from(schema.waitingRequests)
        .where(eq(schema.waitingRequests.requestId, args.source_request_id))
        .limit(1);
      if (!reqRows[0] || reqRows[0].itemId !== args.item_id) {
        throw new Error(
          "createWaitingRecheckPlan: 元の確認依頼がこの案件に存在しません。状態は変更しませんでした",
        );
      }
      // 元操作の検証：この案件の、その依頼への「やり直し」応答で
      // あること（済み操作や別依頼への応答は予定の起点にならない）。
      const opRows = await db
        .select({
          itemId: schema.waitingOperations.itemId,
          requestId: schema.waitingOperations.requestId,
          kind: schema.waitingOperations.kind,
        })
        .from(schema.waitingOperations)
        .where(eq(schema.waitingOperations.operationId, args.source_operation_id))
        .limit(1);
      const op = opRows[0];
      if (
        !op ||
        op.itemId !== args.item_id ||
        op.kind !== "redo" ||
        op.requestId !== args.source_request_id
      ) {
        throw new Error(
          "createWaitingRecheckPlan: 元のやり直し操作がこの案件・依頼のものではありません。状態は変更しませんでした",
        );
      }
      // 対象サブタスクの検証（createWaitingRequest と同じ：この
      // 案件のサブタスクであることだけを確認する）。
      let targetSubtaskId: number | null = null;
      if (args.target_subtask_id != null) {
        const [sub] = await db
          .select({ itemId: schema.subtasks.itemId })
          .from(schema.subtasks)
          .where(eq(schema.subtasks.id, args.target_subtask_id))
          .limit(1);
        if (!sub || sub.itemId !== args.item_id) {
          throw new Error(
            "createWaitingRecheckPlan: 対象サブタスクがこの案件のものではありません",
          );
        }
        targetSubtaskId = args.target_subtask_id;
      }
      // 反映サブタスクの検証（対象サブタスクと同じ：この案件
      // のサブタスクであることだけを確認する）。
      let deploySubtaskId: number | null = null;
      if (args.deploy_subtask_id != null) {
        const [sub] = await db
          .select({ itemId: schema.subtasks.itemId })
          .from(schema.subtasks)
          .where(eq(schema.subtasks.id, args.deploy_subtask_id))
          .limit(1);
        if (!sub || sub.itemId !== args.item_id) {
          throw new Error(
            "createWaitingRecheckPlan: 反映サブタスクがこの案件のものではありません",
          );
        }
        deploySubtaskId = args.deploy_subtask_id;
      }
      const now = new Date();
      let planId: number;
      try {
        const inserted = await db
          .insert(schema.waitingRecheckPlans)
          .values({
            itemId: args.item_id,
            sourceRequestId: args.source_request_id,
            sourceOperationId: args.source_operation_id,
            targetSubtaskId,
            deploySubtaskId,
            state: "planned",
            createdAt: now,
            updatedAt: now,
          })
          .returning({ id: schema.waitingRecheckPlans.id });
        planId = inserted[0]!.id;
      } catch (e) {
        // 並行作成が読み取りチェックをすり抜けた場合は、一意制約
        // （source_operation_id）で INSERT が弾かれる。同じ操作の
        // 予定が実在し、案件・依頼が一致すれば冪等成功として返す
        // （createWaitingRequest の並行作成と同じ扱い）。
        const again = await db
          .select()
          .from(schema.waitingRecheckPlans)
          .where(
            eq(
              schema.waitingRecheckPlans.sourceOperationId,
              args.source_operation_id,
            ),
          )
          .limit(1);
        const plan = again[0];
        if (
          plan &&
          plan.itemId === args.item_id &&
          plan.sourceRequestId === args.source_request_id
        ) {
          return {
            ok: true,
            plan_id: plan.id,
            already_planned: true,
            state: plan.state,
          };
        }
        throw e;
      }
      ctx.invalidateQueries();
      return { ok: true, plan_id: planId, already_planned: false, state: "planned" };
    },
  }),

  registerWaitingRecheck: defineAction({
    description:
      "Issues the re-confirmation request for a deployed redo fix and closes out its plan (反映完了からの再確認登録の専用処理, item 139 subtask 1047, 2026-11-22, Codex先生の設計 相談B の後段). The deployment-completion flow calls this once the fixed version is actually delivered and the user can open it — being called IS the delivery point, so the new request is born published (listed in 対応待ち）; never call it for an undelivered build. The new request carries target_version （対象版/デプロイID, required), target_label （確認先）, instruction （変更点・確認項目）, prerequisites, done_criteria, the confirmation-subtask binding (the call's target_subtask_id, falling back to the plan's), and source_operation_id pointing back to the original redo operation (migration 0063), from which the original request and version can be traced. Version handling follows the design: if the item's current open request already targets the SAME version, that request is updated in place (payload fields passed replace the stored ones, unpassed fields are kept, the source reference is attached, and an unpublished one becomes published now that delivery completed) and returned with updated_existing=true — a wording-only change never churns the request id. If the open request targets a DIFFERENT version (still unanswered), it is closed as superseded （差し替え済み, state 'closed' with no resolving operation) in the same atomic batch as the new request's creation, and superseded_request_id reports it — so an old version's card can no longer be answered, and a 済み recorded against the old request id/version never closes the new one (the response matching of subtask 975 is unchanged). The plan record, the supersede/update and the new request commit in ONE db.batch; any failure leaves the plan 'planned' （登録待ち） for retry. Every write in that batch (the same-version update, the supersede close, the new-request insert) is gated on the plan still being 'planned' at write time, so a call whose pre-reads went stale — the same plan was registered by a racing call and that request has since been answered — writes nothing at all instead of re-issuing an answered confirmation or overwriting the winning registration's request. Idempotent: calling again for an already-registered plan returns the recorded request_id with already_registered=true and writes nothing — unless the re-call names a different target_version than the recorded registered_target_version, which fails explicitly (the caller must not mistake the old version's registration for the new version's). The same replay covers a racing call whose pre-reads went stale: when its batch lands zero writes because a racing call registered the plan first, the plan is re-read and a same-version winner's request_id is returned with already_registered=true instead of a conflict error (a different-version winner fails as a version mismatch, and a plan that is still 'planned' — e.g. only the request was resolved meanwhile — still fails as a conflict). On the same-version update path the confirmation-subtask binding resolves as: the call's target_subtask_id when passed (an explicit null clears the binding), then the plan's binding, then the existing request's binding is kept — omitting the argument never silently unlinks the request from its confirmation subtask. A missing plan, a plan of another item, or a target subtask of another item fails the call and changes nothing. Only when this call returns a request_id may the deployment flow report 再確認依頼済み. Revision gate (subtask 1154, review 中1): when expected_plan_revision is passed (the auto-publication verification always passes the revision it checked against), every write is additionally gated on the plan's expectation_revision still equalling it, so a binding changed after the check (expected version / environment / payload / client version / deploy-subtask link) can never be registered from the stale check — the call fails with the ひもづけ変更 error and writes nothing, and the verification records the plan as held for a fresh check under the new binding.",
    request: z.object({
      item_id: z.number().int().positive(),
      plan_id: z.number().int().positive(),
      target_version: z.string().min(1),
      target_label: z.string().nullable().optional(),
      instruction: z.string().nullable().optional(),
      prerequisites: z.string().nullable().optional(),
      done_criteria: z.string().nullable().optional(),
      target_subtask_id: z.number().int().positive().nullable().optional(),
      // ひもづけのリビジョン照合（subtask 1154、中1）：自動掲載
      // の共通照合処理が、照合に使った予定のリビジョンを渡す。
      // 渡された場合、この登録のすべての書き込みは「予定が
      // planned かつリビジョンがこの値と一致すること」を条件
      // に着地し、照合の後にひもづけ（期待版・対象環境・ペイ
      // ロード等）が変更されてリビジョンが進んでいたら何も書
      // かず、ひもづけ変更として明示的に失敗する（共通照合処
      // 理はそれを保留として扱う）。手動の登録では省略できる
      // （従来どおり planned 照合だけ）。
      expected_plan_revision: z.number().int().positive().optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      request_id: z.string(),
      plan_id: z.number(),
      already_registered: z.boolean(),
      updated_existing: z.boolean(),
      superseded_request_id: z.string().nullable(),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: true;
      request_id: string;
      plan_id: number;
      already_registered: boolean;
      updated_existing: boolean;
      superseded_request_id: string | null;
    }> {
      const db = ctx.db<typeof schema>();
      const planRows = await db
        .select()
        .from(schema.waitingRecheckPlans)
        .where(eq(schema.waitingRecheckPlans.id, args.plan_id))
        .limit(1);
      const plan = planRows[0];
      if (!plan || plan.itemId !== args.item_id) {
        throw new Error(
          "registerWaitingRecheck: その再確認の予定は存在しません。状態は変更しませんでした",
        );
      }
      if (plan.state === "registered") {
        // 登録済みの再送は記録を再生する（新しい依頼は作らない）。
        // ただし対象版が記録と違う再送は、旧版の登録を新版の登録
        // 成立と誤認させないため、成功として返さず明示的に失敗
        // させる（完成品レビュー中1、subtask 1121）。
        if (plan.registeredTargetVersion !== args.target_version) {
          throw new Error(
            `registerWaitingRecheck: その再確認の予定は対象版「${plan.registeredTargetVersion ?? ""}」で登録済みです。異なる対象版「${args.target_version}」の登録としては成立しません。状態は変更しませんでした`,
          );
        }
        return {
          ok: true,
          request_id: plan.registeredRequestId!,
          plan_id: plan.id,
          already_registered: true,
          updated_existing: false,
          superseded_request_id: null,
        };
      }
      if (
        args.expected_plan_revision != null &&
        plan.expectationRevision !== args.expected_plan_revision
      ) {
        // 照合の後にひもづけが変更された（中1）：読み取った版
        // やペイロードは既に古い。この呼び出しでは何も書かず、
        // 共通照合処理が保留として扱える形で明示的に失敗する。
        throw new Error(
          `${RECHECK_EXPECTATION_CHANGED_PREFIX}（照合時のリビジョン ${args.expected_plan_revision}、現在のリビジョン ${plan.expectationRevision}）。この照合では登録しませんでした`,
        );
      }
      // 対象サブタスクの決定：登録時の指定が優先、無ければ予定の
      // ひもづけを引き継ぐ。指定がある場合は案件の所属を検証する
      // （createWaitingRequest と同じ）。
      let targetSubtaskId: number | null = plan.targetSubtaskId ?? null;
      if (args.target_subtask_id !== undefined) {
        if (args.target_subtask_id != null) {
          const [sub] = await db
            .select({ itemId: schema.subtasks.itemId })
            .from(schema.subtasks)
            .where(eq(schema.subtasks.id, args.target_subtask_id))
            .limit(1);
          if (!sub || sub.itemId !== args.item_id) {
            throw new Error(
              "registerWaitingRecheck: 対象サブタスクがこの案件のものではありません。状態は変更しませんでした",
            );
          }
        }
        targetSubtaskId = args.target_subtask_id;
      }
      // 現在の open な依頼（案件に最大1件。migration 0056 の DB
      // 保証）。版が同じなら更新、違うなら差し替え、無ければ新規。
      const openRows = await db
        .select()
        .from(schema.waitingRequests)
        .where(
          and(
            eq(schema.waitingRequests.itemId, args.item_id),
            eq(schema.waitingRequests.state, "open"),
          ),
        )
        .limit(1);
      const open = openRows[0];
      const now = new Date();
      // 対象の資格検証（item 139 subtask 1330、Codex先生の再々々
      // レビュー指摘・中1）：この登録で新しくひもづける対象
      // （新規発行の対象、同版更新で付け替える対象）は、未完
      // 了の確認でなければならない。予定のひもづけ先が登録ま
      // でに完了・役割喪失していた場合も、ここで失敗させて予
      // 定を登録待ちのまま残す。既存のひもづけをそのまま保持
      // するだけの同版更新は検証しない（旧データの扱いは応答
      // 時点の資格照合に従う）。
      const updateTargetSubtaskId =
        args.target_subtask_id !== undefined
          ? targetSubtaskId
          : (plan.targetSubtaskId ?? open?.targetSubtaskId ?? null);
      const effectiveNewTarget =
        open && open.targetVersion === args.target_version
          ? updateTargetSubtaskId !== open.targetSubtaskId
            ? updateTargetSubtaskId
            : null
          : targetSubtaskId;
      if (effectiveNewTarget != null) {
        const [sub] = await db
          .select({
            done: schema.subtasks.done,
            waitingRole: schema.subtasks.waitingRole,
          })
          .from(schema.subtasks)
          .where(eq(schema.subtasks.id, effectiveNewTarget))
          .limit(1);
        assertWaitingTargetEligible("registerWaitingRecheck", sub);
      }
      // 書き込み時点の照合ゲート（完成品レビュー高、subtask
      // 1121）：この登録のすべての書き込み（同版更新・差し替えの
      // 終了・新規発行）は、書き込みの瞬間に予定がまだ 'planned'
      // であることを条件にする。事前読み取りの後に同じ予定の登録
      // が先に確定し、その依頼が本人の応答で解決していても、後発
      // の書き込みはこの照合で全て0行になり、回答済みの確認が
      // 再発行されたり、先行登録の依頼が後発の文面で上書きされた
      // りしない。
      const planStillPlanned =
        args.expected_plan_revision != null
          ? sql`EXISTS (SELECT 1 FROM ${schema.waitingRecheckPlans} WHERE ${schema.waitingRecheckPlans.id} = ${plan.id} AND ${schema.waitingRecheckPlans.state} = ${"planned"} AND ${schema.waitingRecheckPlans.expectationRevision} = ${args.expected_plan_revision})`
          : sql`EXISTS (SELECT 1 FROM ${schema.waitingRecheckPlans} WHERE ${schema.waitingRecheckPlans.id} = ${plan.id} AND ${schema.waitingRecheckPlans.state} = ${"planned"})`;
      // 予定を「登録済み」へ進める更新。依頼側の書き込みと同じ
      // バッチで確定させる。呼び出し側が合成した依頼側の着地
      // 条件で、依頼が確定しなかった試行では予定も進まないようにする。
      const planRegistered = (
        requestId: string,
        targetVersion: string,
        requestGuard: SQL,
      ) =>
        db
          .update(schema.waitingRecheckPlans)
          .set({
            state: "registered",
            registeredRequestId: requestId,
            registeredTargetVersion: targetVersion,
            registeredAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.waitingRecheckPlans.id, plan.id),
              eq(schema.waitingRecheckPlans.state, "planned"),
              ...(args.expected_plan_revision != null
                ? [
                    eq(
                      schema.waitingRecheckPlans.expectationRevision,
                      args.expected_plan_revision,
                    ),
                  ]
                : []),
              requestGuard,
            ),
          )
          .returning({ id: schema.waitingRecheckPlans.id });
      // 書き込みが0行だった場合の結果の再生（再レビュー中、
      // subtask 1125）：後発の事前読み取りの後に先行登録が確定
      // すると、確定バッチの書き込みは planned 照合で全て0行に
      // なる。その場合は予定を再読込し、登録済みかつ対象版が
      // 一致すれば、先行の依頼IDを already_registered: true で
      // 返す（登録自体は済んでいるのに、反映完了フローが失敗
      // として扱う事態を避ける）。対象版が違えば版不一致とし
      // て明示的に失敗させ、まだ planned なら従来どおり競合と
      // して失敗させる（依頼が応答で解決した等で、この呼び出
      // しの書き込みだけが止まった場合）。
      const replayAfterZeroWrites = async (
        conflictMessage: string,
      ): Promise<{
        ok: true;
        request_id: string;
        plan_id: number;
        already_registered: boolean;
        updated_existing: boolean;
        superseded_request_id: string | null;
      }> => {
        const [fresh] = await db
          .select()
          .from(schema.waitingRecheckPlans)
          .where(eq(schema.waitingRecheckPlans.id, plan.id))
          .limit(1);
        if (fresh && fresh.state === "registered") {
          if (fresh.registeredTargetVersion !== args.target_version) {
            throw new Error(
              `registerWaitingRecheck: その再確認の予定は対象版「${fresh.registeredTargetVersion ?? ""}」で登録済みです。異なる対象版「${args.target_version}」の登録としては成立しません。状態は変更しませんでした`,
            );
          }
          return {
            ok: true,
            request_id: fresh.registeredRequestId!,
            plan_id: plan.id,
            already_registered: true,
            updated_existing: false,
            superseded_request_id: null,
          };
        }
        if (
          fresh &&
          args.expected_plan_revision != null &&
          fresh.expectationRevision !== args.expected_plan_revision
        ) {
          // 書き込みが0行になった理由が「照合の後のひもづけ変
          // 更」なら、競合ではなくひもづけ変更として失敗させる
          // （中1）。予定は planned のまま新しいリビジョンで残
          // り、次回の照合が新しいひもづけで判定し直す。
          throw new Error(
            `${RECHECK_EXPECTATION_CHANGED_PREFIX}（照合時のリビジョン ${args.expected_plan_revision}、現在のリビジョン ${fresh.expectationRevision}）。この照合では登録しませんでした`,
          );
        }
        throw new Error(conflictMessage);
      };
      if (open && open.targetVersion === args.target_version) {
        // 同じ版（確認対象と判断が同じ）：新しい依頼は作らず、
        // 既存の依頼を更新する。渡された項目だけ差し替え、未指定
        // の項目は保持する。未掲載だった依頼は、反映完了＝納品の
        // 確定点なので、この登録で掲載する。
        // 対象サブタスクの解決（完成品レビュー中2、subtask
        // 1121）：呼び出しの明示指定があればそれを使い（明示的な
        // null は解除）、無ければ予定の対象、さらにそれも無けれ
        // ば既存依頼の対象を保持する。指定の省略でひもづけが
        // 静かに消えることはない（解決した updateTargetSubtaskId
        // は open の読み取り直後に計算済み）。
        // 文面と生成元の解決：この登録で明示された文面は手書き
        // として記録し直す（item 139 subtask 1328。自動文面の
        // 追随対象から外す）。未指定で保持する場合、生成元も保
        // 持するのが原則だが、対象を付け替えた場合は例外とす
        // る（item 139 subtask 1330、レビュー指摘・高1）：自動
        // 文面を旧対象のタイトルのまま保持すると、表示文面と対
        // 象が混在した表示になるため、同じ更新で新しい対象の
        // タイトルへ揃える（対象を外す場合は文面も消す。
        // refresh の切り離しと同じ扱い）。手書き文面は保持する
        // （応答シートが実際の対象タイトルを表示するため、提示
        // される対象は表示と一致する）。
        let instruction =
          args.instruction !== undefined ? args.instruction : open.instruction;
        let instructionAuto =
          args.instruction !== undefined ? 0 : open.instructionAuto;
        // 付け替えで自動文面を生成した場合の、書き込み時点の
        // タイトル照合（item 139 subtask 1337、Codex先生の7回
        // 目レビュー指摘・高1）：生成に使ったタイトル列（従来
        // 方式）または対象タイトル（単独）が、確定時にも現在
        // の状態と一致する場合にだけ書き込む。生成の直後に対
        // 象が改題されると、改題時点の依頼はまだ旧対象を指し
        // ているため改題側の追随でも直らず、旧タイトルのまま
        // 付け替えが確定して表示の整合ゲートに止められる応答
        // 不能なカードが残っていた。refresh／fill に入れた照
        // 合（subtask 1334、高2）と同じ考え方を、この生成経路
        // にも適用する。
        let instructionWriteGuard: SQL | null = null;
        let fallbackModeGuard: SQL | undefined;
        if (
          args.instruction === undefined &&
          open.instructionAuto === 1 &&
          updateTargetSubtaskId !== open.targetSubtaskId
        ) {
          // 付け替え時の自動文面の生成は、確定する応答方式に合
          // わせる（item 139 subtask 1332、Codex先生の再々々々
          // レビュー指摘・高2）：従来方式の自動文面は確認集合
          // の文面であり、対象IDを持つ legacy 依頼の付け替えで
          // 1件分のタイトルを書くと、複数件の文面を要求する表
          // 示の整合ゲートに止められて応答不能になる。legacy
          // では現在の集合で組み直し、standalone では従来どお
          // り新しい対象のタイトルへ揃える。
          const [itemRow] = await db
            .select({ status: schema.items.status })
            .from(schema.items)
            .where(eq(schema.items.id, args.item_id))
            .limit(1);
          const openMode = resolveWaitingAnswerMode(
            open,
            itemRow?.status ?? null,
          );
          if (open.answerMode == null) {
            // NULL の旧行では、方式の決定に案件ステータスも使う。
            const itemStatus = sql`(SELECT ${schema.items.status} FROM ${schema.items} WHERE ${schema.items.id} = ${args.item_id})`;
            fallbackModeGuard =
              openMode === "legacy"
                ? sql`${itemStatus} IS ${"対応待ち"}`
                : sql`${itemStatus} IS NOT ${"対応待ち"}`;
          }
          if (openMode === "legacy") {
            const confsForRegen = await openConfirmationSubtasks(
              ctx,
              args.item_id,
            );
            const regenTitles = confsForRegen.map((c) => c.title);
            instruction = buildConfirmationInstructionText(regenTitles);
            instructionAuto = instruction == null ? 0 : 1;
            instructionWriteGuard = sql`COALESCE(${openConfirmationTitlesJsonSql(args.item_id)}, '[]') = ${JSON.stringify(regenTitles)}`;
          } else if (updateTargetSubtaskId == null) {
            instruction = null;
            instructionAuto = 0;
          } else {
            const [newTarget] = await db
              .select({ title: schema.subtasks.title })
              .from(schema.subtasks)
              .where(eq(schema.subtasks.id, updateTargetSubtaskId))
              .limit(1);
            instruction = newTarget?.title ?? null;
            instructionAuto = newTarget ? 1 : 0;
            if (newTarget) {
              instructionWriteGuard = sql`EXISTS (SELECT 1 FROM subtasks s WHERE s.id = ${updateTargetSubtaskId} AND s.done = 0 AND s.waiting_role = 'confirmation' AND s.title = ${newTarget.title})`;
            }
          }
        }
        const patch: Partial<WaitingRequestRow> = {
          targetLabel: args.target_label,
          instruction,
          instructionAuto,
          prerequisites: args.prerequisites,
          doneCriteria: args.done_criteria,
          targetSubtaskId: updateTargetSubtaskId,
          sourceOperationId: plan.sourceOperationId,
          publishedAt: open.publishedAt ?? now,
          updatedAt: now,
        };
        // 書き込み時点の資格照合（item 139 subtask 1332、
        // Codex先生の再々々々レビュー指摘・中1）：この更新で
        // 新しくひもづける対象と、この更新で新規掲載する（未
        // 掲載→掲載）場合に保持される対象は、書き込みの瞬間
        // にも未完了の確認であることを、依頼側の更新と予定側
        // の着地の両方の条件に含める（片方だけに含めると、依
        // 頼は更新されないのに予定だけ登録済みになる片側確定
        // が生じる）。読み取り時点の検証だけでは、確定前に対
        // 象が完了・役割喪失した場合に掲載まで進んでしまう。
        // 保持だけの既掲載の更新は照合しない（旧データの扱い
        // は応答時点の資格照合に従う）。
        const targetEligibility =
          updateTargetSubtaskId != null &&
          (updateTargetSubtaskId !== open.targetSubtaskId ||
            open.publishedAt == null)
            ? sql`EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE ${schema.subtasks.id} = ${updateTargetSubtaskId} AND ${schema.subtasks.done} = 0 AND ${schema.subtasks.waitingRole} = ${"confirmation"})`
            : null;
        const req = schema.waitingRequests;
        // 文面を生成・保持した時点の方式を、依頼と予定の両方で照合する。
        const sameVersionRequest = and(
          eq(req.requestId, open.requestId),
          eq(req.state, "open"),
          eq(req.targetVersion, args.target_version),
          waitingAnswerModePin(open),
          fallbackModeGuard,
        );
        // 同じバッチで直前の依頼 UPDATE が成功した場合だけ予定を進める。
        // 更新前の文面や対象に対する条件は、更新後には再照合できない。
        const requestGuard = sql`(SELECT changes()) = 1 AND EXISTS (SELECT 1 FROM ${req} WHERE ${sameVersionRequest})`;
        const [updatedReq, updatedPlan] = await db.batch([
          db
            .update(schema.waitingRequests)
            .set(patch)
            .where(
              and(
                sameVersionRequest,
                planStillPlanned,
                // 保持や再生成に使った依頼の値が先行操作で変わっていない。
                sql`${req.targetSubtaskId} IS ${open.targetSubtaskId}`,
                sql`${req.publishedAt} IS ${open.publishedAt?.getTime() ?? null}`,
                args.instruction === undefined
                  ? and(
                      sql`${req.instruction} IS ${open.instruction}`,
                      eq(req.instructionAuto, open.instructionAuto),
                    )
                  : undefined,
                targetEligibility ?? undefined,
                instructionWriteGuard ?? undefined,
              ),
            )
            .returning({ id: schema.waitingRequests.id }),
          planRegistered(open.requestId, args.target_version, requestGuard),
        ]);
        if (updatedReq.length === 0 || updatedPlan.length === 0) {
          // 依頼の確定に失敗した試行では予定も進まない。予定が
          // 別の登録で進んでいた場合は、その結果を再生して返す
          // （subtask 1125）。
          return replayAfterZeroWrites(
            "registerWaitingRecheck: 競合により登録できませんでした。予定は登録待ちのままです。状態は変更しませんでした",
          );
        }
        ctx.invalidateQueries();
        await refreshPrioritySnapshot(ctx);
        return {
          ok: true,
          request_id: open.requestId,
          plan_id: plan.id,
          already_registered: false,
          updated_existing: true,
          superseded_request_id: null,
        };
      }
      const requestId = newWaitingRequestId();
      // 新規発行は条件付き INSERT（startWork のサブタスク作成と
      // 同じ形）：書き込み時点で予定がまだ 'planned' であること
      // を WHERE の EXISTS で照合し、外れた試行では0行になる。
      // 素の INSERT では、事前読み取りの後に先行登録が確定して
      // その依頼が回答済みになった後発の登録が、新しい open
      // 依頼を通してしまい、済ませた確認が再表示されていた
      // （完成品レビュー高、subtask 1121）。
      const requestInsertColumns = sql.join(
        [
          schema.waitingRequests.itemId,
          schema.waitingRequests.requestId,
          schema.waitingRequests.kind,
          schema.waitingRequests.state,
          schema.waitingRequests.createdAt,
          schema.waitingRequests.updatedAt,
          schema.waitingRequests.instruction,
          schema.waitingRequests.targetLabel,
          schema.waitingRequests.targetVersion,
          schema.waitingRequests.targetSubtaskId,
          // 応答方式は 'standalone' で記録する（item 139 subtask
          // 1267、Codex先生の再レビュー指摘1・高）：再確認の依頼は
          // 直接作る単独依頼で、対象サブタスクだけを完了する。
          schema.waitingRequests.answerMode,
          schema.waitingRequests.sourceOperationId,
          schema.waitingRequests.prerequisites,
          schema.waitingRequests.doneCriteria,
          schema.waitingRequests.publishedAt,
        ].map((col) => sql.identifier(col.name)),
        sql`, `,
      );
      // 新規発行の書き込み時点の資格照合（item 139 subtask
      // 1332、中1）：ひもづける対象は、発行の瞬間にも未完了の
      // 確認であることを INSERT の WHERE に含める。差し替えの
      // 終了（旧依頼の close）にも同じ条件を含め、発行が止
      // まった試行で旧依頼だけが閉じる片側確定を作らない。
      const newTargetEligibility =
        targetSubtaskId != null
          ? sql`EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE ${schema.subtasks.id} = ${targetSubtaskId} AND ${schema.subtasks.itemId} = ${args.item_id} AND ${schema.subtasks.done} = 0 AND ${schema.subtasks.waitingRole} = ${"confirmation"})`
          : null;
      const insertRequest = db.all(sql`
        INSERT INTO ${schema.waitingRequests} (${requestInsertColumns})
        SELECT
          ${args.item_id},
          ${requestId},
          ${"confirmation"},
          ${"open"},
          ${now.getTime()},
          ${now.getTime()},
          ${args.instruction ?? null},
          ${args.target_label ?? null},
          ${args.target_version},
          ${targetSubtaskId},
          ${"standalone"},
          ${plan.sourceOperationId},
          ${args.prerequisites ?? null},
          ${args.done_criteria ?? null},
          ${now.getTime()}
        WHERE ${planStillPlanned}${newTargetEligibility ? sql` AND ${newTargetEligibility}` : sql``}
        RETURNING ${sql.identifier(schema.waitingRequests.id.name)}
      `);
      const registerPlan = planRegistered(
        requestId,
        args.target_version,
        sql`EXISTS (SELECT 1 FROM ${schema.waitingRequests} WHERE ${schema.waitingRequests.requestId} = ${requestId} AND ${schema.waitingRequests.state} = ${"open"})`,
      );
      let closedCount = 0;
      let insertedCount = 0;
      let planUpdatedCount = 0;
      if (open) {
        // 旧版の依頼が未回答のまま残っている：新依頼の発行と
        // 同時に差し替え済みとして閉じる。閉じる側を先に置く
        // （open は案件に最大1件の部分ユニークインデックスが
        // あるため、発行を先にすると制約で弾かれる）。
        const [closed, inserted, planUpdated] = await db.batch([
          db
            .update(schema.waitingRequests)
            .set({ state: "closed", resolvedAt: now, updatedAt: now })
            .where(
              and(
                eq(schema.waitingRequests.requestId, open.requestId),
                eq(schema.waitingRequests.state, "open"),
                planStillPlanned,
                ...(newTargetEligibility ? [newTargetEligibility] : []),
              ),
            )
            .returning({ id: schema.waitingRequests.id }),
          insertRequest,
          registerPlan,
        ]);
        closedCount = closed.length;
        insertedCount = inserted.length;
        planUpdatedCount = planUpdated.length;
      } else {
        const [inserted, planUpdated] = await db.batch([
          insertRequest,
          registerPlan,
        ]);
        insertedCount = inserted.length;
        planUpdatedCount = planUpdated.length;
      }
      if (insertedCount === 0) {
        // 条件付き INSERT が予定の planned 照合で止まった（同じ
        // 予定の登録が先に確定した等）。このバッチでは差し替えの
        // 終了も予定の登録済み化も全て0行で、この呼び出しでは
        // 何も確定していない。ここで新しい依頼は作らず、先行登録
        // の結果を予定の記録から再生して返す（完成品レビュー高、
        // subtask 1121。旧実装はこの後の「補正」で予定の登録先を
        // 後発の依頼へ差し替えてしまい、回答済みの確認が再発行
        // されていた。再レビュー中、subtask 1125：先行登録が同版
        // で確定していれば競合エラーでなく先行の依頼IDを返す）。
        // subtask 1332（中1）：発行が0行になった理由が対象の資
        // 格喪失（書き込み時点の資格照合）なら、競合ではなく資
        // 格エラーとして失敗させる。対象を読み直して資格を判定
        // し、資格がある場合だけ従来の再生へ進む。
        if (targetSubtaskId != null) {
          const [sub] = await db
            .select({
              done: schema.subtasks.done,
              waitingRole: schema.subtasks.waitingRole,
            })
            .from(schema.subtasks)
            .where(eq(schema.subtasks.id, targetSubtaskId))
            .limit(1);
          assertWaitingTargetEligible("registerWaitingRecheck", sub);
        }
        return replayAfterZeroWrites(
          "registerWaitingRecheck: 競合により登録できませんでした。状態は変更しませんでした",
        );
      }
      if (planUpdatedCount === 0) {
        // 発行は条件付き INSERT の planned 照合を通っており、
        // 予定の登録済み化は同じバッチで「予定が planned かつ
        // 新依頼が open」を条件にしているため、通常は同時に
        // 着地する。万一ここに来た場合は、登録先を後付けで
        // 差し替えず（旧「補正」が高の再発行経路だった）、予定
        // は 'planned' のまま残す：再送が同版の open 依頼を
        // 更新する経路で予定の登録済み化まで確定する。
      }
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return {
        ok: true,
        request_id: requestId,
        plan_id: plan.id,
        already_registered: false,
        updated_existing: false,
        // 差し替えの UPDATE が実際に効いた場合だけ旧依頼を
        // 「差し替え済み」として報告する。読み取りの後に旧依頼
        // が応答で解決していた場合は差し替えは起きていない
        // （新依頼の発行自体は反映完了の確定として成立する）。
        superseded_request_id:
          open && closedCount > 0 ? open.requestId : null,
      };
    },
  }),

  listWaitingRecheckPlans: defineAction({
    description:
      "Lists recheck plans (item 139 subtask 1047): the persisted 「反映後に再確認を出す」予定 created by createWaitingRecheckPlan and closed out by registerWaitingRecheck. Read-only. Filter by item_id and/or state ('planned' = 登録待ち： the fix may already be deployed but the re-confirmation was never registered — the deployment flow reconciles these against issued requests and retries registration; 'registered' = the recheck request was issued). Ordered by plan id ascending.",
    request: z.object({
      item_id: z.number().int().positive().optional(),
      state: z.enum(["planned", "registered"]).optional(),
    }),
    response: z.object({
      plans: z.array(waitingRecheckPlanShape),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{ plans: z.infer<typeof waitingRecheckPlanShape>[] }> {
      const db = ctx.db<typeof schema>();
      const conds: SQL[] = [];
      if (args.item_id != null)
        conds.push(eq(schema.waitingRecheckPlans.itemId, args.item_id));
      if (args.state != null)
        conds.push(eq(schema.waitingRecheckPlans.state, args.state));
      const rows = await db
        .select()
        .from(schema.waitingRecheckPlans)
        .where(conds.length > 0 ? and(...conds) : undefined)
        .orderBy(schema.waitingRecheckPlans.id);
      return { plans: rows.map(toWaitingRecheckPlan) };
    },
  }),

  setWaitingRecheckExpectation: defineAction({
    description:
      "Binds the delivery expectation to a recheck plan (再確認の自動掲載のひもづけ, item 139 subtask 1046, 2026-11-23, Codex先生の設計 codex_consult_item139_sub1046_20261123.md): the target environment （対象環境）, the expected version （期待する版）, the check destination label （確認先） and the registration payload (instruction / prerequisites / done_criteria) that processWaitingRecheckPlan will register with once the expected version is confirmed live. Call this when the release candidate is decided (ビルダー作業の開始時またはリリース候補が決まった時点） — the plan created at fix start by createWaitingRecheckPlan usually predates the version decision. Omitted fields keep their stored values; an explicit null clears a field. The baseline version （ひもづけ時点の現行版） is captured in the same write: for environment 'self' it is this process's CLIENT_BUILD_ID, otherwise pass observed_current_version with the caller's fresh observation of that environment's live version; when the environment changes without an observation the baseline is reset (the old environment's baseline cannot tell 未反映 from 差し替え）. note records the binding / carry-over decision （後続版への引き継ぎは、対象の修正とリリースの対応が追える場合に限り、判断をここへ残してから期待版を差し替える). Binding an unbound plan clears a stale 'version_unrecorded' hold; leaving the version or environment unbound (re)marks it. A missing plan, a plan of another item, or an already-registered plan fails the call and changes nothing — a registered plan's registration is never rewritten; a successor version's confirmation is a new plan. Extensions (subtask 1154): expected_client_version binds the expected served client build for 'self' screen confirmations, with observed_client_version captured as its baseline in the same write; deploy_subtask_id binds the deployment-work subtask whose completion auto-runs the verification. Whenever any binding field (environment / expected version / label / payload / expected client version / deploy-subtask link) actually changes, the plan's expectation_revision advances — a verification that read the older binding can no longer register from it (review 中1). Revision CAS (subtask 1158, re-review 中1): the binding write is itself conditioned on the plan still being 'planned' at the revision this call read, and the RETURNING row count is checked — a racing binding update or a registration that landed first makes this call fail explicitly (conflict / already-registered) instead of silently succeeding or stamping two different bindings with the same revision number. Check destination (subtask 1158, re-review 高2): for bindings that need a caller's observation (external environments, and 'self' with an expected client version) the target_label is effectively required — the save still succeeds without it (binding is incremental by design), but the plan is marked destination_unrecorded and the verification holds without publishing until a label is bound.",
    request: z.object({
      item_id: z.number().int().positive(),
      plan_id: z.number().int().positive(),
      target_environment: z.string().min(1).nullable().optional(),
      expected_target_version: z.string().min(1).nullable().optional(),
      target_label: z.string().nullable().optional(),
      instruction: z.string().nullable().optional(),
      prerequisites: z.string().nullable().optional(),
      done_criteria: z.string().nullable().optional(),
      observed_current_version: z.string().min(1).optional(),
      note: z.string().nullable().optional(),
      // 期待クライアント版（subtask 1154、高2）：対象環境が
      // self で画面の確認依頼のとき、配信中のクライアント版
      // の期待をひもづける。observed_client_version はひもづ
      // け時点で観測した配信中のクライアント版で、基準クラ
      // イアント版として記録される。
      expected_client_version: z.string().min(1).nullable().optional(),
      observed_client_version: z.string().min(1).optional(),
      // 反映サブタスクのひもづけ（subtask 1154、高1）：着手時
      // 点で未定だった場合に、ここで後から設定できる。
      deploy_subtask_id: z.number().int().positive().nullable().optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      plan: waitingRecheckPlanShape,
    }),
    async handler(
      ctx,
      args,
    ): Promise<{ ok: true; plan: z.infer<typeof waitingRecheckPlanShape> }> {
      const db = ctx.db<typeof schema>();
      const [plan] = await db
        .select()
        .from(schema.waitingRecheckPlans)
        .where(eq(schema.waitingRecheckPlans.id, args.plan_id))
        .limit(1);
      if (!plan || plan.itemId !== args.item_id) {
        throw new Error(
          "setWaitingRecheckExpectation: その再確認の予定は存在しません。状態は変更しませんでした",
        );
      }
      if (plan.state !== "planned") {
        throw new Error(
          "setWaitingRecheckExpectation: その再確認の予定は登録済みです。期待版のひもづけは変更しませんでした（後続版の確認は新しい予定で扱います）",
        );
      }
      const environment =
        args.target_environment !== undefined
          ? args.target_environment
          : plan.targetEnvironment;
      const expectedVersion =
        args.expected_target_version !== undefined
          ? args.expected_target_version
          : plan.expectedTargetVersion;
      // 反映サブタスクのひもづけの検証（この案件のサブタスク
      // であることだけを確認する）。
      if (args.deploy_subtask_id != null) {
        const [sub] = await db
          .select({ itemId: schema.subtasks.itemId })
          .from(schema.subtasks)
          .where(eq(schema.subtasks.id, args.deploy_subtask_id))
          .limit(1);
        if (!sub || sub.itemId !== args.item_id) {
          throw new Error(
            "setWaitingRecheckExpectation: 反映サブタスクがこの案件のものではありません。状態は変更しませんでした",
          );
        }
      }
      const nextTargetLabel =
        args.target_label !== undefined
          ? args.target_label
          : plan.expectedTargetLabel;
      const nextInstruction =
        args.instruction !== undefined
          ? args.instruction
          : plan.expectedInstruction;
      const nextPrerequisites =
        args.prerequisites !== undefined
          ? args.prerequisites
          : plan.expectedPrerequisites;
      const nextDoneCriteria =
        args.done_criteria !== undefined
          ? args.done_criteria
          : plan.expectedDoneCriteria;
      const nextExpectedClientVersion =
        args.expected_client_version !== undefined
          ? args.expected_client_version
          : plan.expectedClientVersion;
      const nextDeploySubtaskId =
        args.deploy_subtask_id !== undefined
          ? args.deploy_subtask_id
          : plan.deploySubtaskId;
      // 基準版（ひもづけ時点の現行版）の決定：観測が渡されれば
      // それが最新。self は自プロセスの版が常に正。環境が変わっ
      // たのに観測が無い場合は、旧環境の基準版では未反映と差し
      // 替えを切り分けられないためリセットする。
      let baseline = plan.baselineVersion;
      if (args.observed_current_version != null) {
        baseline = args.observed_current_version;
      } else if (
        environment === schema.WAITING_RECHECK_SELF_ENVIRONMENT
      ) {
        baseline = CLIENT_BUILD_ID;
      } else if (
        args.target_environment !== undefined &&
        args.target_environment !== plan.targetEnvironment
      ) {
        baseline = null;
      }
      // 基準クライアント版（ひもづけ時点で配信中のクライアン
      // ト版）：観測が渡されればそれが最新。環境が変わった場
      // 合は、旧環境の基準では未反映と差し替えを切り分けられ
      // ないためリセットする。
      let baselineClient = plan.baselineClientVersion;
      if (args.observed_client_version != null) {
        baselineClient = args.observed_client_version;
      } else if (
        args.target_environment !== undefined &&
        args.target_environment !== plan.targetEnvironment
      ) {
        baselineClient = null;
      }
      // ひもづけのリビジョン（中1）：照合の根拠になる項目
      // （対象環境・期待版・確認先・ペイロード・期待クライア
      // ント版・反映サブタスク）が実際に変わった時だけ進める。
      // 進行中の照合は、登録時点でリビジョンの一致を条件に着
      // 地するため、古いひもづけのまま登録されることはない。
      const bindingChanged =
        environment !== plan.targetEnvironment ||
        expectedVersion !== plan.expectedTargetVersion ||
        nextTargetLabel !== plan.expectedTargetLabel ||
        nextInstruction !== plan.expectedInstruction ||
        nextPrerequisites !== plan.expectedPrerequisites ||
        nextDoneCriteria !== plan.expectedDoneCriteria ||
        nextExpectedClientVersion !== plan.expectedClientVersion ||
        nextDeploySubtaskId !== plan.deploySubtaskId;
      const nextRevision =
        plan.expectationRevision + (bindingChanged ? 1 : 0);
      // 確認先の保留の付け外し（subtask 1158、高2）：観測が必
      // 要なひもづけ（外部環境、または self で期待クライアン
      // ト版あり）なのに確認先が未記録なら、照合で保留になる
      // ことを保存の時点から見える化する（保存自体は失敗させ
      // ない。段階的なひもづけを妨げないためで、理由は共通照
      // 合処理のコメント参照）。確認先が入れば外す。
      const needsObservationLabel =
        environment != null &&
        (environment !== schema.WAITING_RECHECK_SELF_ENVIRONMENT ||
          nextExpectedClientVersion != null);
      const holdReason: schema.WaitingRecheckHoldReason | null =
        !environment || !expectedVersion
          ? "version_unrecorded"
          : needsObservationLabel && !nextTargetLabel
            ? "destination_unrecorded"
            : plan.holdReason === "version_unrecorded" ||
                plan.holdReason === "expectation_changed" ||
                plan.holdReason === "destination_unrecorded"
              ? null
              : plan.holdReason;
      const now = new Date();
      // ひもづけ更新の書き込み条件（subtask 1158、再レビュー
      // 中1）：読み取ったリビジョンの一致も条件に加え、
      // RETURNING の行数を確かめる。2本の更新が同じリビジョ
      // ンを読んでも、先に着地した方だけが成功し、後発は0行
      // になって競合として明示的に失敗する（異なる内容に同
      // じリビジョンが付くことはない）。登録が先行して
      // planned でなくなった場合も0行になり、成功として返さ
      // ず、再読み込みして理由（登録済み）を明示する。
      const updated = await db
        .update(schema.waitingRecheckPlans)
        .set({
          targetEnvironment: environment,
          expectedTargetVersion: expectedVersion,
          expectedTargetLabel: nextTargetLabel,
          expectedInstruction: nextInstruction,
          expectedPrerequisites: nextPrerequisites,
          expectedDoneCriteria: nextDoneCriteria,
          baselineVersion: baseline,
          baselineClientVersion: baselineClient,
          expectedClientVersion: nextExpectedClientVersion,
          deploySubtaskId: nextDeploySubtaskId,
          expectationRevision: nextRevision,
          expectationNote:
            args.note !== undefined ? args.note : plan.expectationNote,
          holdReason,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.waitingRecheckPlans.id, plan.id),
            eq(schema.waitingRecheckPlans.state, "planned"),
            eq(
              schema.waitingRecheckPlans.expectationRevision,
              plan.expectationRevision,
            ),
          ),
        )
        .returning({ id: schema.waitingRecheckPlans.id });
      if (updated.length === 0) {
        const [current] = await db
          .select()
          .from(schema.waitingRecheckPlans)
          .where(eq(schema.waitingRecheckPlans.id, plan.id))
          .limit(1);
        if (!current) {
          throw new Error(
            "setWaitingRecheckExpectation: その再確認の予定は存在しません。状態は変更しませんでした",
          );
        }
        if (current.state !== "planned") {
          throw new Error(
            "setWaitingRecheckExpectation: その再確認の予定は登録済みです。期待版のひもづけは変更しませんでした（後続版の確認は新しい予定で扱います）",
          );
        }
        throw new Error(
          `setWaitingRecheckExpectation: ひもづけが他の操作で変更されました（読み取ったリビジョン ${plan.expectationRevision}、現在のリビジョン ${current.expectationRevision}）。最新の状態を読み直してから再試行してください。状態は変更しませんでした`,
        );
      }
      const [fresh] = await db
        .select()
        .from(schema.waitingRecheckPlans)
        .where(eq(schema.waitingRecheckPlans.id, plan.id))
        .limit(1);
      ctx.invalidateQueries();
      return { ok: true, plan: toWaitingRecheckPlan(fresh!) };
    },
  }),

  processWaitingRecheckPlan: defineAction({
    description:
      "Runs the shared verification for one recheck plan and registers the re-confirmation when the expected version is confirmed live (再確認の自動掲載・即時経路, item 139 subtask 1046, 2026-11-23, Codex先生の設計 codex_consult_item139_sub1046_20261123.md). This is the immediate entry the deployment-completion flow calls right after recording a deployment: it reads the plan, resolves the live version of the plan's target environment ('self' = this board's own CLIENT_BUILD_ID, always read from the running process; any other environment = the caller's observation, passed as {version, destination, observed_at} and accepted only when fresh — within 10 minutes — and taken at the plan's check destination), and only when the live version equals the plan's expected version does it call the 1047 registration (registerWaitingRecheck) with the payload bound to the plan — so a completion record alone never publishes a version the user cannot actually open. For 'self' plans with an expected client version bound (screen confirmations), the served client build observed at the check destination (observed_client, same freshness rules) must also match before anything is published. Outcomes: 'registered' (the request was issued now), 'already_registered' (the plan was already closed out; the recorded request_id is returned, nothing is written), 'held' (not registered; hold_reason says why — version_unrecorded / destination_unrecorded / not_yet_live / superseded / check_error / stale_observation / expectation_changed / live_version_unresolvable — and the check's time and observed version are recorded on the plan for the 検証 display and the periodic reconciliation). Registration gate (subtask 1158, re-review 高2; replaced by the server-side fetch in subtask 1164, re-re-review 高): for plans whose version is established by a caller's observation (external environments; 'self' plans with an expected client version), the plan must bind its check destination (target_label) — without it the verification holds as destination_unrecorded. The caller's observations are only the check input, never the publication decision: just before registration the server process itself fetches the currently served version of each checked axis (for 'self' the server version is this process's CLIENT_BUILD_ID; external environments and the served client build are resolved through live-version resolvers registered on the server side) and publishes only when that freshly fetched version still equals the expected version — so reusing an older matching observation cannot publish a version that has already been replaced, and for a destination that pins a version, the server-fetched version being exactly that pinned version is the publication condition. An axis whose live version the server cannot resolve (subtask 1167: built-in resolvers are registered at server startup — a generic fetch-based resolver for external environments and a reader of the built client's build-id stamp for the served client build, with per-environment registrations taking precedence) never publishes on observations alone: the verification holds as live_version_unresolvable. Fetch discipline (subtask 1169, re-review of the 1167 fix): the built-in fetch-based resolver only fetches origins the server configuration explicitly allows (an allowlist held as server config, empty by default), never follows a redirect automatically — each redirect target is re-checked against the same allowlist — and falls back to the sibling build-id.txt only when the check destination itself was fetched successfully, so a destination the user cannot open (404/403) never publishes on the stamp alone. The built-in served-client resolver is destination-aware: a URL check destination is fetched itself (same allowlist discipline), and the local build-id stamp is used only for destinations explicitly identified as this space itself (its space.json name/slug or a server-configured label). A superseded plan (live version is neither the expected version nor the version observed at binding time) is never registered for the old version. If the registration itself fails, the check is recorded as check_error, the plan stays 'planned' for the periodic retry, and the error is thrown to the caller. A missing plan or a plan of another item fails the call and changes nothing.",
    request: z.object({
      item_id: z.number().int().positive(),
      plan_id: z.number().int().positive(),
      // 対象環境の現行版の観測（外部環境用）：版・確認先・観
      // 測時刻の3点セット。self ではサーバー版は自プロセスが
      // 正なので使わない。
      observed: recheckObservationShape.optional(),
      // self の確認先で配信中のクライアント版の観測（期待ク
      // ライアント版がひもづく予定用）。
      observed_client: recheckObservationShape.optional(),
      // 登録直前の再観測の入力（旧 subtask 1158 の confirm）
      // は subtask 1164 で廃止した：掲載の決定打は、呼び出
      // し側が渡す観測ではなく、登録直前にサーバー自身が取
      // 得する現在の配信版に置き換えた。
    }),
    response: z.object({
      ok: z.literal(true),
      plan_id: z.number(),
      outcome: z.enum(["registered", "already_registered", "held"]),
      request_id: z.string().nullable(),
      hold_reason: z.string().nullable(),
      checked_version: z.string().nullable(),
      checked_at: z.string(),
      detail: z.string().nullable(),
    }),
    privileged: [
      privileged.readRecheckSpaceIdentity,
      privileged.readRecheckClientBuildId,
    ],
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: true;
      plan_id: number;
      outcome: "registered" | "already_registered" | "held";
      request_id: string | null;
      hold_reason: string | null;
      checked_version: string | null;
      checked_at: string;
      detail: string | null;
    }> {
      const db = ctx.db<typeof schema>();
      const [plan] = await db
        .select()
        .from(schema.waitingRecheckPlans)
        .where(eq(schema.waitingRecheckPlans.id, args.plan_id))
        .limit(1);
      if (!plan || plan.itemId !== args.item_id) {
        throw new Error(
          "processWaitingRecheckPlan: その再確認の予定は存在しません。状態は変更しませんでした",
        );
      }
      const result = await processWaitingRecheckPlanCore(ctx, plan, {
        current: args.observed,
        client: args.observed_client,
      });
      return { ok: true, plan_id: plan.id, ...result };
    },
  }),

  reconcileWaitingRecheckPlans: defineAction({
    description:
      "Periodic reconciliation for recheck plans (再確認の自動掲載・定期経路, item 139 subtask 1046, 2026-11-23, Codex先生の設計 codex_consult_item139_sub1046_20261123.md): the dedicated 5-minute job calls this to recover registrations the immediate path missed (a forgotten completion record, a transient failure). It loads every 'planned' plan (optionally only one item's), resolves each target environment's live version ONCE per environment ('self' from this process's CLIENT_BUILD_ID; external environments from observed_versions, keyed by environment id — the job observes each deliverable before calling, each observation carrying its version, check destination and observation time, accepted only when fresh within 10 minutes and taken at the plan's check destination; 'self' plans with an expected client version also take the job's single observed_client observation of the served client build), and runs the same shared verification as processWaitingRecheckPlan for each plan — including the just-before-registration server-side fetch of the currently served version (subtask 1164: the caller's observations are the check input only; each axis publishes only when the version the server itself fetches at registration time still equals the expected version, and an axis whose live version the server cannot resolve (subtask 1167: built-in resolvers registered at server startup, as in processWaitingRecheckPlan; subtask 1169: fetches are restricted to server-configured allowed origins with per-hop redirect checks, the build-id.txt fallback requires a successfully fetched destination, and the served-client resolver verifies the destination correspondence) holds as live_version_unresolvable) — so the immediate and periodic paths can never diverge: even when both run for the same plan, the 1047 registration's idempotency keeps exactly one request. Per-plan results are returned (outcome / request_id / hold_reason / checked_version); a plan whose registration fails is reported as held with hold_reason 'check_error' and does not abort the rest of the batch. Read-and-check only writes the plans' check state (last check time, observed version, hold reason) and any registrations that pass verification.",
    request: z.object({
      item_id: z.number().int().positive().optional(),
      // 環境ごとの現行版の観測（版・確認先・観測時刻）。self
      // は自プロセスの版が正なので対象外。
      observed_versions: z
        .record(z.string(), recheckObservationShape)
        .optional(),
      // self の確認先で配信中のクライアント版の観測（全 self
      // 予定で共通の1回分）。
      observed_client: recheckObservationShape.optional(),
      // 登録直前の再観測の入力（旧 subtask 1158 の confirm）
      // は subtask 1164 で廃止した：掲載の決定打はサーバー
      // 自身が登録直前に取得する現在の配信版に置き換えたた
      // め、定期経路も観測は照合の入力としてだけ渡す。
    }),
    response: z.object({
      ok: z.literal(true),
      checked_count: z.number(),
      registered_count: z.number(),
      held_count: z.number(),
      results: z.array(
        z.object({
          plan_id: z.number(),
          item_id: z.number(),
          outcome: z.enum(["registered", "already_registered", "held"]),
          request_id: z.string().nullable(),
          hold_reason: z.string().nullable(),
          checked_version: z.string().nullable(),
          detail: z.string().nullable(),
        }),
      ),
    }),
    privileged: [
      privileged.readRecheckSpaceIdentity,
      privileged.readRecheckClientBuildId,
    ],
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: true;
      checked_count: number;
      registered_count: number;
      held_count: number;
      results: {
        plan_id: number;
        item_id: number;
        outcome: "registered" | "already_registered" | "held";
        request_id: string | null;
        hold_reason: string | null;
        checked_version: string | null;
        detail: string | null;
      }[];
    }> {
      const db = ctx.db<typeof schema>();
      const conds = [eq(schema.waitingRecheckPlans.state, "planned")];
      if (args.item_id != null)
        conds.push(eq(schema.waitingRecheckPlans.itemId, args.item_id));
      const plans = await db
        .select()
        .from(schema.waitingRecheckPlans)
        .where(and(...conds))
        .orderBy(schema.waitingRecheckPlans.id);
      // 環境ごとの現行版の観測は1回だけ解決する（同じ反映先
      // に複数の予定があっても、版の確認はまとめる）。self
      // は自プロセスの版が正で、観測は要らない。
      const resolvedByEnv = new Map<
        string,
        RecheckObservation | undefined
      >();
      for (const plan of plans) {
        const env = plan.targetEnvironment;
        if (!env || resolvedByEnv.has(env)) continue;
        resolvedByEnv.set(
          env,
          env === schema.WAITING_RECHECK_SELF_ENVIRONMENT
            ? undefined
            : args.observed_versions?.[env],
        );
      }
      const results: {
        plan_id: number;
        item_id: number;
        outcome: "registered" | "already_registered" | "held";
        request_id: string | null;
        hold_reason: string | null;
        checked_version: string | null;
        detail: string | null;
      }[] = [];
      for (const plan of plans) {
        const isSelfPlan =
          plan.targetEnvironment ===
          schema.WAITING_RECHECK_SELF_ENVIRONMENT;
        const observed = plan.targetEnvironment
          ? resolvedByEnv.get(plan.targetEnvironment)
          : undefined;
        try {
          const r = await processWaitingRecheckPlanCore(ctx, plan, {
            current: isSelfPlan ? undefined : observed,
            client: isSelfPlan ? args.observed_client : undefined,
          });
          results.push({
            plan_id: plan.id,
            item_id: plan.itemId,
            outcome: r.outcome,
            request_id: r.request_id,
            hold_reason: r.hold_reason,
            checked_version: r.checked_version,
            detail: r.detail,
          });
        } catch (e) {
          // 登録の失敗はその予定だけ check_error として抱え、
          // バッチ全体は止めない（共通処理が予定へ記録済み）。
          results.push({
            plan_id: plan.id,
            item_id: plan.itemId,
            outcome: "held",
            request_id: null,
            hold_reason: "check_error",
            checked_version: null,
            detail:
              e instanceof Error
                ? e.message
                : "登録処理が失敗しました",
          });
        }
      }
      return {
        ok: true,
        checked_count: results.length,
        registered_count: results.filter((r) => r.outcome === "registered")
          .length,
        held_count: results.filter((r) => r.outcome === "held").length,
        results,
      };
    },
  }),

  reconcileConfirmationOnlyQueueItems: defineAction({
    description:
      "Sweep for queue items whose only remaining unfinished subtasks are the user's confirmations (item 139 subtask 1244, 2026-11-23): scans every item that is still status null with a rank, and moves each one whose unfinished subtasks are all waiting_role='confirmation' to 対応待ち via the same guide42 helper the write paths use (status + the kept open request id when one exists, else a fresh request id — item 139 subtask 1263 keeps a published standalone request's id and version instead of replacing it; the rank hold/restore and the waiting_requests open row are settled by the migration 0040/0041 triggers in the same write). Items with a runnable subtask left, with no unfinished subtask at all, or already waiting / 結果待ち / completed are left untouched. This is the recovery path for leaks that predate the per-write hooks (or arrive through a path the hooks do not cover yet); the per-write hooks are the primary guard and this sweep is idempotent, so calling it when nothing leaks returns moved=0. SUBTASK 1267 (2026-11-23, Codex先生の再レビュー運用面)：意図的にやり直しでキューへ復帰させた案件も、掃除の実行時に「順位あり・残りは確認だけ」なら対象になってしまうため、item_ids を渡すと承認した案件IDだけを掃除する。渡さない場合は従来どおり全候補を掃除する（回収用の既定動作）。稼働版反映後の一括掃除は、候補を事前に確認し、承認した案件IDだけを渡して実行すること。SUBTASK 1294（2026-11-23、Codex先生の再々々々々々レビュー運用面）【運用ルール】稼働版反映後に棚卸し（listAmbiguousWaitingRequestModes）・個別判定（setWaitingRequestAnswerMode）と対で行う一括掃除では、item_ids の明示が必須であり、引数なし（全候補）での実行は禁止する。引数なしで実行すると範囲全体が再判定され、意図的に復帰させた案件まで対象になってしまうためである。引数なしの全候補掃除は、漏れ回収として別途承認された場合に限る。手順の正は ~/workspace/goals/progress-board/hidden_files/waiting_mode_operations_memo_20261123.md。",
    request: z.object({
      item_ids: z.array(z.number().int().positive()).optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      moved: z.number(),
      item_ids: z.array(z.number()),
    }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(
      ctx,
      args,
    ): Promise<{ ok: true; moved: number; item_ids: number[] }> {
      const db = ctx.db<typeof schema>();
      const candidates = await db
        .select({ id: schema.items.id })
        .from(schema.items)
        .where(
          and(
            isNull(schema.items.status),
            isNotNull(schema.items.rank),
            args.item_ids === undefined
              ? undefined
              : inArray(schema.items.id, args.item_ids),
          ),
        );
      const movedIds: number[] = [];
      for (const candidate of candidates) {
        if (
          await moveItemToWaitingIfOnlyConfirmationsRemain(ctx, candidate.id)
        ) {
          movedIds.push(candidate.id);
        }
      }
      if (movedIds.length > 0) {
        ctx.invalidateQueries();
        await refreshPrioritySnapshot(ctx);
      }
      return { ok: true, moved: movedIds.length, item_ids: movedIds };
    },
  }),

  recordStaleCheckConfirmation: defineAction({
    description:
      "Records that a staleness candidate was reported to the user for confirmation (対応待ち判定リファイン実装3, item 139 subtask 973, 2026-11-22, Codex先生の設計 §3): the queue-idle-watchdog's 手順0.5 calls this right after it asks the user about a candidate, so the same candidate is not raised again until new evidence appears or the re-check time arrives. Since subtask 1080 the watchdog first takes the notification right via claimStaleCheckNotification and calls this only after the report was actually sent, which moves the record to state 'confirmed'. Claim token (subtask 1083, Codex先生の再レビュー指摘 中1件目：claim と確認記録のひもづけ; tightened in subtask 1086, Codex先生の再々レビュー指摘 中1件：トークン付きの確認記録が、取得した通知権の範囲を超えて確定できる): pass the claim_token returned by claimStaleCheckNotification. With a token the write is a conditional UPDATE only — it never inserts — and it confirms only when the record is currently 'claimed', the stored claim token matches, and the presented evidence_fingerprint equals the fingerprint presented at claim time (while a record is claimed, its stored fingerprint is the claim-time one, because claim always stores the presented fingerprint and only this confirmation rewrites it). The claim TTL is deliberately NOT checked on this path: if another run re-claimed after expiry the token has changed and the late record is already rejected, and if nobody re-claimed, the original run's report really was sent, so rejecting it would lose the confirmation and cause the duplicate notification this feature exists to prevent. Anything else — no record yet, another holder's claim, an already-confirmed record, or a different fingerprint — writes nothing and returns token_mismatch=true with the record's current stored confirmed_at / next_check_at (0 when unset). Without a token (the legacy direct record) any record that is not currently 'claimed' is recorded as before, while a claimed record cannot be confirmed without its token. Every successful write also clears the stored claim token and bumps the record's revision. A candidate is either a waiting request itself (pass request_id; candidate_key must be `request:<request_id>`) or one of the user's own unfinished subtasks with no request record (pass subtask_id; candidate_key must be `subtask:<subtask_id>`) — exactly one of the two, validated against the item (the subtask must belong to the item; the request record must exist on the item). The record stores the evidence_fingerprint presented at confirmation time, confirmed_at=now and next_check_at = now + suppress_hours (default 24). Re-recording the same candidate_key without a token upserts in a single INSERT ... ON CONFLICT statement (subtask 1080: the old select-then-insert/update pair could hit the unique constraint when two runs recorded concurrently): the fingerprint, confirmation time and next check time are replaced, any claim is released (claimed_at cleared), and a resolved record returns to state 'confirmed'. A mismatched key, a missing item, or a target that does not belong to the item fails the call and changes nothing. Suppression judgment lives in evaluateStaleCandidates; the records themselves are readable via listStaleCheckRecords.",
    request: z.object({
      candidate_key: z.string().min(1),
      item_id: z.number().int().positive(),
      subtask_id: z.number().int().positive().nullable().optional(),
      request_id: z.string().min(1).nullable().optional(),
      evidence_fingerprint: z.string().min(1),
      claim_token: z.string().min(1).nullable().optional(),
      suppress_hours: z.number().positive().max(24 * 30).optional(),
      note: z.string().nullable().optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      token_mismatch: z.boolean(),
      candidate_key: z.string(),
      confirmed_at: z.number(),
      next_check_at: z.number(),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: true;
      token_mismatch: boolean;
      candidate_key: string;
      confirmed_at: number;
      next_check_at: number;
    }> {
      const db = ctx.db<typeof schema>();
      await validateStaleCandidateTarget(
        ctx,
        "recordStaleCheckConfirmation",
        args,
      );
      const now = new Date();
      const suppressHours = args.suppress_hours ?? 24;
      const nextCheckAt = new Date(
        now.getTime() + Math.round(suppressHours * 3600_000),
      );
      const claimToken = args.claim_token ?? null;
      // 書き込めなかった場合の共通の返却：現在の保存値をそのまま
      // 返し、token_mismatch で区別できるようにする。
      const mismatch = async (): Promise<{
        ok: true;
        token_mismatch: boolean;
        candidate_key: string;
        confirmed_at: number;
        next_check_at: number;
      }> => {
        const [row] = await db
          .select()
          .from(schema.waitingStaleChecks)
          .where(
            eq(schema.waitingStaleChecks.candidateKey, args.candidate_key),
          )
          .limit(1);
        return {
          ok: true,
          token_mismatch: true,
          candidate_key: args.candidate_key,
          confirmed_at: row?.confirmedAt?.getTime() ?? 0,
          next_check_at: row?.nextCheckAt?.getTime() ?? 0,
        };
      };
      if (claimToken != null) {
        // トークン付きの記録（subtask 1086、Codex先生の再々
        // レビュー指摘 中1件：トークン付きの確認記録が、取得した
        // 通知権の範囲を超えて確定できる）：INSERT では作らず、
        // 条件付き UPDATE だけで confirmed へ進める。WHERE は
        // 候補キー・claimed 状態・保存トークン・claim 時の根拠の
        // 全一致を要求する。claim 時の根拠は追加列なしで照合
        // できる：claim は成功時に必ず提示された指紋を
        // evidence_fingerprint へ保存し、claimed の間にその列を
        // 書き換えるのはこの確定だけなので、claimed 中の保存
        // 指紋は claim 時の指紋そのものである。したがって、通知
        // 権を取っていない候補への任意トークンの記録は行が無く
        // て0行になり、正しいトークンでも claim 時と違う根拠は
        // 確定できない。
        // claim の有効期限（TTL）は WHERE に含めない（判断）：
        // 期限切れ後に別実行が取り直していればトークンが変わっ
        // ていて既に弾かれており、誰も取り直していない場合は元
        // の実行の送信は実際に成功しているので、確定を拒むと
        // 「送ったのに記録がない→再通知」という本機能が防ぐ
        // べき害になる。TTL の役割は失効した claim の引き継ぎ
        // 許可であって、送信済み記録の無効化ではない。
        const updated = await db
          .update(schema.waitingStaleChecks)
          .set({
            itemId: args.item_id,
            subtaskId: args.subtask_id ?? null,
            requestId: args.request_id ?? null,
            evidenceFingerprint: args.evidence_fingerprint,
            state: "confirmed",
            claimedAt: null,
            claimToken: null,
            revision: sql`${schema.waitingStaleChecks.revision} + 1`,
            confirmedAt: now,
            nextCheckAt,
            resolvedAt: null,
            note: args.note ?? null,
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.waitingStaleChecks.candidateKey, args.candidate_key),
              eq(schema.waitingStaleChecks.state, "claimed"),
              eq(schema.waitingStaleChecks.claimToken, claimToken),
              eq(
                schema.waitingStaleChecks.evidenceFingerprint,
                args.evidence_fingerprint,
              ),
            ),
          )
          .returning({ id: schema.waitingStaleChecks.id });
        if (!updated[0]) {
          return await mismatch();
        }
        ctx.invalidateQueries();
        return {
          ok: true,
          token_mismatch: false,
          candidate_key: args.candidate_key,
          confirmed_at: now.getTime(),
          next_check_at: nextCheckAt.getTime(),
        };
      }
      // トークンなしの従来の直接記録（後方互換）：単一の upsert
      // 文で記録する（subtask 1080、Codex先生のレビュー指摘
      // 中1件目）。以前の「存在確認の SELECT → INSERT または
      // UPDATE」の2文構成では、2回の実行が両方とも未登録を読む
      // と片方が一意制約で失敗した。ON CONFLICT 付きの1文なら
      // 競合しても失敗せず、後の記録が勝つ（確認の記録は冪等な
      // 上書きが正しい意味論）。claimed 中の行はトークンなしで
      // は進められない（WHERE が claimed を除外する）。
      const written = await db
        .insert(schema.waitingStaleChecks)
        .values({
          candidateKey: args.candidate_key,
          itemId: args.item_id,
          subtaskId: args.subtask_id ?? null,
          requestId: args.request_id ?? null,
          evidenceFingerprint: args.evidence_fingerprint,
          state: "confirmed",
          claimedAt: null,
          claimToken: null,
          revision: 1,
          confirmedAt: now,
          nextCheckAt,
          note: args.note ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: schema.waitingStaleChecks.candidateKey,
          set: {
            itemId: args.item_id,
            subtaskId: args.subtask_id ?? null,
            requestId: args.request_id ?? null,
            evidenceFingerprint: args.evidence_fingerprint,
            state: "confirmed",
            claimedAt: null,
            claimToken: null,
            revision: sql`${schema.waitingStaleChecks.revision} + 1`,
            confirmedAt: now,
            nextCheckAt,
            resolvedAt: null,
            note: args.note ?? null,
            updatedAt: now,
          },
          where: ne(schema.waitingStaleChecks.state, "claimed"),
        })
        .returning({ id: schema.waitingStaleChecks.id });
      if (!written[0]) {
        return await mismatch();
      }
      ctx.invalidateQueries();
      return {
        ok: true,
        token_mismatch: false,
        candidate_key: args.candidate_key,
        confirmed_at: now.getTime(),
        next_check_at: nextCheckAt.getTime(),
      };
    },
  }),

  claimStaleCheckNotification: defineAction({
    description:
      "Atomically takes the notification right for one staleness candidate (対応待ち判定リファイン実装3のレビュー修正, item 139 subtask 1080, 2026-11-22, Codex先生の指摘 中1件目：判定と通知の間に予約がなく、見張りが重なると両方が通知できる). The watchdog flow is evaluateStaleCandidates → claim (only the run whose claim succeeds reports the candidate) → recordStaleCheckConfirmation after the report was sent, which moves the record to 'confirmed'. The claim is keyed by candidate_key + evidence_fingerprint and is a single atomic step: an INSERT ... ON CONFLICT DO NOTHING for a fresh candidate, otherwise one conditional UPDATE whose WHERE only matches rows that may (re-)claim — a resolved record, a confirmed record whose evidence changed or whose re-check time arrived, or a claim that went stale (older than the claim TTL, 10 minutes). claimed=true with reason 'claimed' means this call holds the right until recordStaleCheckConfirmation or TTL expiry. claimed=false with reason 'already_claimed' means another run holds a fresh claim for this candidate (whatever the fingerprint: the holder reports, and changed evidence is picked up on a later pass), and reason 'suppressed' means the candidate is already confirmed with the same evidence and its re-check time is still ahead. Claim token (subtask 1083): every successful claim issues a fresh unique claim_token, stored on the record and returned here; the holder passes it to recordStaleCheckConfirmation, which confirms only when the token still matches the stored one and the presented fingerprint equals the one presented at claim time (subtask 1086), so a stalled run's late record cannot overwrite a newer claim or confirmation, and a token can never confirm evidence other than the evidence it was claimed for. claim_token is null when claimed=false. The target is validated exactly like recordStaleCheckConfirmation (exactly one of subtask_id / request_id, candidate_key must match the origin, the target must belong to the item); a validation failure changes nothing.",
    request: z.object({
      candidate_key: z.string().min(1),
      item_id: z.number().int().positive(),
      subtask_id: z.number().int().positive().nullable().optional(),
      request_id: z.string().min(1).nullable().optional(),
      evidence_fingerprint: z.string().min(1),
      note: z.string().nullable().optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      claimed: z.boolean(),
      reason: z.enum(["claimed", "already_claimed", "suppressed"]),
      claim_token: z.string().nullable(),
      claimed_at: z.number().nullable(),
      next_check_at: z.number().nullable(),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: true;
      claimed: boolean;
      reason: "claimed" | "already_claimed" | "suppressed";
      claim_token: string | null;
      claimed_at: number | null;
      next_check_at: number | null;
    }> {
      const db = ctx.db<typeof schema>();
      await validateStaleCandidateTarget(
        ctx,
        "claimStaleCheckNotification",
        args,
      );
      const now = new Date();
      const staleBefore = new Date(now.getTime() - STALE_CHECK_CLAIM_TTL_MS);
      // 取得ごとに一意のトークンを発行する（subtask 1083）。成功
      // した取得だけがこのトークンを保存し、recordStaleCheck-
      // Confirmation はこのトークンと一致する場合だけ confirmed
      // へ進める。
      const claimToken = crypto.randomUUID();
      // 1) 未記録なら INSERT で取得する（競合した側は DO NOTHING で
      // 0行になり、次の条件付き UPDATE へ進む）。
      const inserted = await db
        .insert(schema.waitingStaleChecks)
        .values({
          candidateKey: args.candidate_key,
          itemId: args.item_id,
          subtaskId: args.subtask_id ?? null,
          requestId: args.request_id ?? null,
          evidenceFingerprint: args.evidence_fingerprint,
          state: "claimed",
          claimedAt: now,
          claimToken,
          revision: 1,
          note: args.note ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({
          target: schema.waitingStaleChecks.candidateKey,
        })
        .returning({ id: schema.waitingStaleChecks.id });
      if (inserted[0]) {
        ctx.invalidateQueries();
        return {
          ok: true,
          claimed: true,
          reason: "claimed",
          claim_token: claimToken,
          claimed_at: now.getTime(),
          next_check_at: null,
        };
      }
      // 2) 既存行は、再取得してよい状態のときだけ条件付き UPDATE で
      // 取得する（WHERE が書き込み時点の状態を照合するので、別の
      // 実行が先に取得した新鮮な claim は上書きできない）。
      const updated = await db
        .update(schema.waitingStaleChecks)
        .set({
          itemId: args.item_id,
          subtaskId: args.subtask_id ?? null,
          requestId: args.request_id ?? null,
          evidenceFingerprint: args.evidence_fingerprint,
          state: "claimed",
          claimedAt: now,
          claimToken,
          revision: sql`${schema.waitingStaleChecks.revision} + 1`,
          resolvedAt: null,
          note: args.note ?? null,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.waitingStaleChecks.candidateKey, args.candidate_key),
            or(
              eq(schema.waitingStaleChecks.state, "resolved"),
              and(
                eq(schema.waitingStaleChecks.state, "confirmed"),
                or(
                  ne(
                    schema.waitingStaleChecks.evidenceFingerprint,
                    args.evidence_fingerprint,
                  ),
                  and(
                    isNotNull(schema.waitingStaleChecks.nextCheckAt),
                    lte(schema.waitingStaleChecks.nextCheckAt, now),
                  ),
                ),
              ),
              and(
                eq(schema.waitingStaleChecks.state, "claimed"),
                or(
                  isNull(schema.waitingStaleChecks.claimedAt),
                  lte(schema.waitingStaleChecks.claimedAt, staleBefore),
                ),
              ),
            ),
          ),
        )
        .returning({ id: schema.waitingStaleChecks.id });
      if (updated[0]) {
        ctx.invalidateQueries();
        return {
          ok: true,
          claimed: true,
          reason: "claimed",
          claim_token: claimToken,
          claimed_at: now.getTime(),
          next_check_at: null,
        };
      }
      // 3) 取得できなかった理由を現在の行から分類して返す。
      const [row] = await db
        .select()
        .from(schema.waitingStaleChecks)
        .where(eq(schema.waitingStaleChecks.candidateKey, args.candidate_key))
        .limit(1);
      if (row && row.state === "claimed") {
        return {
          ok: true,
          claimed: false,
          reason: "already_claimed",
          claim_token: null,
          claimed_at: row.claimedAt?.getTime() ?? null,
          next_check_at: null,
        };
      }
      return {
        ok: true,
        claimed: false,
        reason: "suppressed",
        claim_token: null,
        claimed_at: null,
        next_check_at: row?.nextCheckAt?.getTime() ?? null,
      };
    },
  }),

  evaluateStaleCandidates: defineAction({
    description:
      "Judges, for each staleness candidate the watchdog is looking at, whether it may be (re-)reported to the user now (対応待ち判定リファイン実装3, subtask 973, Codex先生の設計 §3: re-evaluate only when new evidence appears or the re-check time has arrived). Each candidate is identified by candidate_key plus the evidence_fingerprint of the evidence as it stands NOW. due=true with reason 'no_record' when the candidate was never confirmed, 'resolved' when its record was closed by resolveStaleCheckRecord, 'evidence_changed' when the stored fingerprint differs from the presented one (new evidence — due even before next_check_at), and 'recheck_time' when now reached next_check_at with unchanged evidence. due=false with reason 'suppressed' while the fingerprint is unchanged and next_check_at is still ahead; next_check_at (epoch ms) is returned either way when a confirmed record exists. Since subtask 1080 a record can also be in state 'claimed' (a run holds the notification right via claimStaleCheckNotification). Since subtask 1083 the judgment is unified with the claim side (Codex先生の再レビュー指摘 低1件目：評価と取得の判定の食い違い): while the claim is fresh the candidate is due=false with reason 'claimed' EVEN IF the evidence changed — the in-flight report takes precedence and the changed evidence is picked up after the claim settles — and next_check_at carries the claim's expiry time. Once the claim is older than the claim TTL (10 minutes) without being confirmed, the candidate is due again: reason 'claim_expired' with unchanged evidence, 'evidence_changed' when the fingerprint differs. This action is read-only and never writes. now_ms may be passed for deterministic judgment; it defaults to the server's current time.",
    request: z.object({
      candidates: z
        .array(
          z.object({
            candidate_key: z.string().min(1),
            evidence_fingerprint: z.string().min(1),
          }),
        )
        .min(1)
        .max(200),
      now_ms: z.number().int().positive().optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      results: z.array(
        z.object({
          candidate_key: z.string(),
          due: z.boolean(),
          reason: z.enum([
            "no_record",
            "resolved",
            "evidence_changed",
            "recheck_time",
            "suppressed",
            "claimed",
            "claim_expired",
          ]),
          next_check_at: z.number().nullable(),
        }),
      ),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: true;
      results: {
        candidate_key: string;
        due: boolean;
        reason:
          | "no_record"
          | "resolved"
          | "evidence_changed"
          | "recheck_time"
          | "suppressed"
          | "claimed"
          | "claim_expired";
        next_check_at: number | null;
      }[];
    }> {
      const db = ctx.db<typeof schema>();
      const nowMs = args.now_ms ?? Date.now();
      const keys = args.candidates.map((c) => c.candidate_key);
      const rows = await db
        .select()
        .from(schema.waitingStaleChecks)
        .where(inArray(schema.waitingStaleChecks.candidateKey, keys));
      const byKey = new Map(rows.map((r) => [r.candidateKey, r]));
      const results = args.candidates.map((c) => {
        const row = byKey.get(c.candidate_key);
        if (!row) {
          return {
            candidate_key: c.candidate_key,
            due: true,
            reason: "no_record" as const,
            next_check_at: null,
          };
        }
        const nextCheckAt = row.nextCheckAt?.getTime() ?? null;
        if (row.state === "resolved") {
          return {
            candidate_key: c.candidate_key,
            due: true,
            reason: "resolved" as const,
            next_check_at: null,
          };
        }
        if (row.state === "claimed") {
          // 通知権を保持中（subtask 1080）：判定は claim 側と統一
          // する（subtask 1083、Codex先生の再レビュー指摘 低1件
          // 目）。claim が新鮮な間は、根拠が変わっていても進行中
          // の送信を優先して due=false（reason 'claimed'、
          // next_check_at は claim の失効時刻）。新しい根拠は
          // claim が confirmed へ進むか失効した後の周回で拾う。
          // 失効後は due に戻し、根拠が変わっていれば
          // evidence_changed、同じなら claim_expired とする。
          const claimedAtMs = row.claimedAt?.getTime() ?? null;
          const claimExpiresAt =
            claimedAtMs != null
              ? claimedAtMs + STALE_CHECK_CLAIM_TTL_MS
              : null;
          if (claimExpiresAt != null && nowMs < claimExpiresAt) {
            return {
              candidate_key: c.candidate_key,
              due: false,
              reason: "claimed" as const,
              next_check_at: claimExpiresAt,
            };
          }
          if (row.evidenceFingerprint !== c.evidence_fingerprint) {
            return {
              candidate_key: c.candidate_key,
              due: true,
              reason: "evidence_changed" as const,
              next_check_at: claimExpiresAt,
            };
          }
          return {
            candidate_key: c.candidate_key,
            due: true,
            reason: "claim_expired" as const,
            next_check_at: claimExpiresAt,
          };
        }
        if (row.evidenceFingerprint !== c.evidence_fingerprint) {
          return {
            candidate_key: c.candidate_key,
            due: true,
            reason: "evidence_changed" as const,
            next_check_at: nextCheckAt,
          };
        }
        if (nextCheckAt != null && nowMs >= nextCheckAt) {
          return {
            candidate_key: c.candidate_key,
            due: true,
            reason: "recheck_time" as const,
            next_check_at: nextCheckAt,
          };
        }
        return {
          candidate_key: c.candidate_key,
          due: false,
          reason: "suppressed" as const,
          next_check_at: nextCheckAt,
        };
      });
      return { ok: true, results };
    },
  }),

  listStaleCheckRecords: defineAction({
    description:
      "Lists the staleness-check records (対応待ち判定リファイン実装3, subtask 973): one row per candidate that was confirmed with the user (state 'confirmed', still suppressing), is mid-notification (state 'claimed', subtask 1080) or was closed (state 'resolved'), oldest first, optionally filtered by item_id. Times are epoch ms (null while unset). revision is the record's version (subtask 1083): it increments on every write, and the watchdog passes it back as expected_revision to resolveStaleCheckRecord so a stale 'candidate is gone' observation cannot close a newer record — updated_at alone cannot tell apart two writes inside the same millisecond, so it is kept only for reference and for the legacy expected_updated_at check. The watchdog uses evaluateStaleCandidates for the per-candidate judgment; this list is for inspection and for reconciling records whose candidate no longer exists.",
    request: z.object({
      item_id: z.number().int().positive().optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      records: z.array(
        z.object({
          candidate_key: z.string(),
          item_id: z.number(),
          subtask_id: z.number().nullable(),
          request_id: z.string().nullable(),
          evidence_fingerprint: z.string(),
          state: z.enum(["confirmed", "claimed", "resolved"]),
          claimed_at: z.number().nullable(),
          confirmed_at: z.number().nullable(),
          next_check_at: z.number().nullable(),
          resolved_at: z.number().nullable(),
          revision: z.number(),
          updated_at: z.number(),
          note: z.string().nullable(),
        }),
      ),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: true;
      records: {
        candidate_key: string;
        item_id: number;
        subtask_id: number | null;
        request_id: string | null;
        evidence_fingerprint: string;
        state: "confirmed" | "claimed" | "resolved";
        claimed_at: number | null;
        confirmed_at: number | null;
        next_check_at: number | null;
        resolved_at: number | null;
        revision: number;
        updated_at: number;
        note: string | null;
      }[];
    }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.waitingStaleChecks)
        .where(
          args.item_id != null
            ? eq(schema.waitingStaleChecks.itemId, args.item_id)
            : undefined,
        )
        .orderBy(asc(schema.waitingStaleChecks.id));
      return {
        ok: true,
        records: rows.map((r) => ({
          candidate_key: r.candidateKey,
          item_id: r.itemId,
          subtask_id: r.subtaskId,
          request_id: r.requestId,
          evidence_fingerprint: r.evidenceFingerprint,
          state: r.state,
          claimed_at: r.claimedAt?.getTime() ?? null,
          confirmed_at: r.confirmedAt?.getTime() ?? null,
          next_check_at: r.nextCheckAt?.getTime() ?? null,
          resolved_at: r.resolvedAt?.getTime() ?? null,
          revision: r.revision,
          updated_at: r.updatedAt.getTime(),
          note: r.note,
        })),
      };
    },
  }),

  resolveStaleCheckRecord: defineAction({
    description:
      "Closes a staleness-check record (対応待ち判定リファイン実装3, subtask 973): the watchdog calls this when the candidate itself is gone — the subtask was completed or closed, or the request was resolved/replaced — so the record stops suppressing and stays only as history. Idempotent: resolving an already-resolved record succeeds with already_resolved=true, and an unknown candidate_key succeeds with found=false and changes nothing. A candidate that comes back later is recorded afresh by recordStaleCheckConfirmation, which returns the record to state 'confirmed'. Version check (subtask 1080, Codex先生の指摘 中2件目：古い「候補が消えた」という判定で直近の確認記録を閉じられる): pass the record's version as observed via listStaleCheckRecords when the disappearance was judged, and the record is closed only if its version is unchanged since — the check is part of the UPDATE's WHERE, so a confirmation or claim recorded in between cannot be closed by the stale observation; the call then succeeds with version_mismatch=true and changes nothing. Since subtask 1083 the version is the record's revision (expected_revision, incremented on every write): updated_at is millisecond-grained and cannot tell apart two writes inside the same millisecond, so when both expected_revision and expected_updated_at are passed the revision wins and expected_updated_at is kept only for backward compatibility. Without either, the record is closed unconditionally (legacy behaviour). Both 'confirmed' and 'claimed' records can be closed; closing also bumps the revision.",
    request: z.object({
      candidate_key: z.string().min(1),
      expected_revision: z.number().int().positive().nullable().optional(),
      expected_updated_at: z.number().int().nonnegative().nullable().optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      found: z.boolean(),
      already_resolved: z.boolean(),
      version_mismatch: z.boolean(),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: true;
      found: boolean;
      already_resolved: boolean;
      version_mismatch: boolean;
    }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.waitingStaleChecks)
        .where(eq(schema.waitingStaleChecks.candidateKey, args.candidate_key))
        .limit(1);
      const row = rows[0];
      if (!row) {
        return {
          ok: true,
          found: false,
          already_resolved: false,
          version_mismatch: false,
        };
      }
      if (row.state === "resolved") {
        return {
          ok: true,
          found: true,
          already_resolved: true,
          version_mismatch: false,
        };
      }
      const now = new Date();
      const conditions = [
        eq(schema.waitingStaleChecks.candidateKey, args.candidate_key),
        inArray(schema.waitingStaleChecks.state, ["confirmed", "claimed"]),
      ];
      // 版照合（subtask 1083）：revision が主で、両方渡されたら
      // revision を優先する。expected_updated_at だけの場合は
      // 従来どおり updated_at で照合する（後方互換）。
      if (args.expected_revision != null) {
        conditions.push(
          eq(schema.waitingStaleChecks.revision, args.expected_revision),
        );
      } else if (args.expected_updated_at != null) {
        conditions.push(
          eq(
            schema.waitingStaleChecks.updatedAt,
            new Date(args.expected_updated_at),
          ),
        );
      }
      const updated = await db
        .update(schema.waitingStaleChecks)
        .set({
          state: "resolved",
          resolvedAt: now,
          claimedAt: null,
          claimToken: null,
          revision: sql`${schema.waitingStaleChecks.revision} + 1`,
          updatedAt: now,
        })
        .where(and(...conditions))
        .returning({ id: schema.waitingStaleChecks.id });
      if (!updated[0]) {
        // WHERE が0行：版が進んでいた（その間に確認や claim が記録
        // された）か、別の実行が先に閉じた。どちらも「古い観測では
        // 閉じない」が正しい結果なので、版不一致として成功で返す。
        const [current] = await db
          .select({ state: schema.waitingStaleChecks.state })
          .from(schema.waitingStaleChecks)
          .where(eq(schema.waitingStaleChecks.candidateKey, args.candidate_key))
          .limit(1);
        if (current?.state === "resolved") {
          return {
            ok: true,
            found: true,
            already_resolved: true,
            version_mismatch: false,
          };
        }
        return {
          ok: true,
          found: true,
          already_resolved: false,
          version_mismatch: true,
        };
      }
      ctx.invalidateQueries();
      return {
        ok: true,
        found: true,
        already_resolved: false,
        version_mismatch: false,
      };
    },
  }),

  markWaitingDone: defineAction({
    description:
      "Marks a 対応待ち item as confirmed-done by the user (「済み」 button on the 対応待ち tab): completes unfinished subtasks explicitly marked confirmation, or uses the legacy title matching only when every subtask has no waiting role and returns the item's status to null (キュー内). Parent completion (SUBTASK 738, 2026-11-20; generalized in item 178 step 1, 2026-11-21, to the rule confirmed with Codex先生）: when no unfinished subtask remains on the item after this 済み's completions are applied, the item itself is completed in the same write (status='完了' instead of null; the completion trigger and the waiting reconcile then release the hold, clear the rank and renumber the queue) — an item with nothing left no longer lingers in the queue after being confirmed, including items whose confirmation subtask was already completed beforehand and items with no subtasks at all. Items with any unfinished subtasks (runnable work, future plans, or other waits) stay unfinished and return to the queue exactly as before. ITEM 178 STEP 1 (2026-11-21): the request's lifecycle record (waiting_requests) is resolved in this same batch — the trigger on the waiting_operations insert marks it resolved with this operation's id and kind, so the request resolution, the confirmation-subtask completions, the remaining-work judgment and the parent/rank updates all commit or roll back together, and a resolved request leaves the confirmation-card display set (listSummary/listItems carry only the open request as waiting_request). The user's own action is NOT written to the item's report (2026-11-18 instruction: the report is for the agent's work reports only). 確認依頼ID方式 (2026-11-18): the call MUST present the item's current request id as `request_id` AND a client-issued `operation_id` (one per user attempt) — both are required; a call without them is rejected. The request id is matched on read AND at write time: the consume UPDATE, the operation-record insert and the confirmation-subtask completions commit in ONE DB batch, and every statement carries the same write-time condition (the item is still 対応待ち with exactly this request id) — the record insert takes its operation_id from a scalar subquery that yields NULL when the request was swapped (tripping the NOT NULL constraint and rolling the whole batch back), each subtask completion has the same EXISTS condition, and the consume UPDATE runs last with the status + request-id WHERE. No path commits only one side: a stale response leaves the status, the record and the subtasks all untouched. Success requires the operation record: a resend with the same operation_id replays the recorded result (already_recorded=true), and if the item already left 対応待ち WITHOUT a record for the presented operation_id, the call fails instead of guessing success (lookup afterwards via getItemWaitingState with the same operation_id). SUBTASK 640 (2026-11-20): 対応待ちのキュー出し入れは migration 0040 の DB トリガーで確定する — entering 対応待ち removes the item's rank (saved in waiting_queue_holds with the request id, the held rank and the neighbouring item ids) unless an open subtask that can proceed without the answer remains (waiting_role is not 'confirmation'; unset counts as proceedable); leaving 対応待ち (including via markWaitingDone / requestWaitingRedo) restores the held position in the same write, preferring the saved neighbours' relative order; completing deletes the hold and the completion rank-clear applies; 対応待ち→結果待ち keeps the hold (引き継ぎ). SUBTASK 975 (2026-11-22, 対応待ち判定リファイン実装2): the response is matched on the request ID + target version （依頼ID＋対象版照合） against the waiting_requests record — open and published (listed) with a matching target version — instead of items.waiting_request_id + 対応待ち status, so a standalone request on an in-progress item can be answered too. The write-time guard is the same scalar-subquery pattern moved to waiting_requests; a stale card (request replaced, unpublished, or a different version) fails and changes nothing, and the same operation_id replays the recorded result (the replay also checks the target version). For a standalone request the item keeps its status and rank (only the parent-completion rule can complete it); the confirmation subtasks are completed the same way as the legacy path. SUBTASK 1067 (2026-11-22, Codex先生の完成品レビュー指摘3件の修正): (1) a standalone request completes ONLY the subtask bound by waiting_requests.target_subtask_id in the same batch — another confirmation subtask on the same item is untouched; a standalone request with no binding resolves the request only and completes no subtask, while the whole-item confirmation pickup stays legacy-only. (2) A permanent mission is never completed by this parent UPDATE while its mission_remaining_count is positive (legacy and standalone alike) — completion is left to the remaining-count-0 auto-complete trigger (migration 0053). (3) A replay compares the presented target version against waiting_operations.target_version recorded when the response was confirmed, not the request row's current version, so a later version change or a deleted request row cannot turn a different-version replay into a success; pre-2026-11-22 records (target_version NULL) fall back to the request row's current version. SUBTASK 1071 (2026-11-22, Codex先生の再レビュー指摘2件の修正): (1) a standalone request with no bound target subtask no longer completes the parent: the standalone parent UPDATE completes the item only when this response actually completed at least one target subtask (the recorded completed_subtask_ids is non-empty) and no unfinished subtask remains — an unbound standalone request resolves only itself even when the item already had zero unfinished subtasks. The legacy path keeps the generalized rule from item 178 step 1. (2) Whether a target version was recorded is now kept separately in waiting_operations.target_version_recorded (1 = recorded, including a definite null 'no version'; 0 = pre-2026-11-22 record); replays compare against the record when recorded and fall back to the request row only for unrecorded old records. Migration 0058 backfills the flag to 1 for rows that already carry a non-null version (all written by the 1067 code). SUBTASK 1263 (2026-11-23, Codex先生の完成品レビュー指摘3・中): (1) the confirmation-only migration is part of the same batch now — when a standalone 「済み」 leaves only confirmation subtasks unfinished, the item is moved to 対応待ち by an UPDATE inside the batch (same conditions as the guide42 helper, and the request id is the kept open request id when one exists, else a fresh id, so a published standalone request is never replaced), instead of a separate helper call after the batch — so an interruption between the batch commit and the migration can no longer lose the migration, and a replay never needs to recover it. (2) The batch's last statement records the settled parent status (after the migration) into waiting_operations.result_status with result_status_recorded=1, and a replay returns that recorded status instead of a fixed null — so a replay returns exactly the status the first call settled (migration 0068; pre-2026-11-23 records with the flag at 0 fall back to reading the item's current status). SUBTASK 1267 (2026-11-23, Codex先生の再レビュー指摘3件の修正): (1) the answer mode (legacy / standalone) is kept on the waiting_requests record itself (migration 0069) instead of being derived from the item's status at answer time — a standalone request kept through the confirmation-only migration still completes only its bound subtask, and an unbound standalone request resolves only itself; the column carries DEFAULT 'legacy' so trigger-created rows are legacy without a trigger rewrite, and NULL rows (none occur after 0069) fall back to the status-based rule. When a standalone answer leaves only confirmations on a 対応待ち item, the same batch issues a fresh request id so the item stays answerable in 対応待ち; when runnable work remains, the item returns to the queue. (2) The helper that moves confirmation-only items to 対応待ち selects the kept open request inside its UPDATE (write-time subquery) instead of a separate SELECT, so a request issued between the read and the write can no longer be closed by the replacement trigger. (3) The first response returns the recorded result_status from the same batch instead of re-reading the parent afterwards, so a first response and its replay can no longer disagree when another operation changes the parent in between. SUBTASK 1275 (2026-11-23, Codex先生の再々レビュー指摘・高/中）: (1) migration 0070 redoes the 0069 answer_mode backfill — every existing row is set to standalone first, then only trigger-created rows (the row the item currently references, or a row matching the trigger's INSERT attribute profile on a 対応待ち item) are set back to legacy, so a standalone request with neither a bound subtask nor an instruction is no longer misclassified as legacy. (2) A standalone answer on a 対応待ち item that leaves zero unfinished subtasks without completing any in this response (unbound request, or its target already completed) no longer leaves the item referencing the resolved request: the same batch issues a fresh request id so the item stays in 対応待ち with a live legacy request (the parent is not auto-completed, per subtask 1071's rule). Clearing the reference to NULL instead is impossible — migration 0025's invariant trigger requires waiting_request_id while status is 対応待ち — so the batch's stay-in-対応待ち branch now covers the zero-unfinished case as well as the only-confirmations-remain case. SUBTASK 1281 (2026-11-23, Codex先生の再々々レビュー指摘・高/中）: (1) migration 0071 redoes the answer_mode backfill again — 0070's unconditional flip of the item-referenced row to legacy also overwrote standalone requests recorded as standalone after 0069 and carried into 対応待ち， and its attribute-profile branch could misclassify a standalone request that was the item's only open row while the referenced row was closed. 0071 re-derives the mode from creation-path evidence that 0070 did not touch: any row carrying an attribute only the direct creation path writes (instruction / target label / target version / prerequisites / done criteria / target subtask / source operation) stays standalone, rows born unpublished or published after creation stay standalone, and only a row with no such evidence that matches the trigger's birth profile AND is the item's currently referenced row is set back to legacy. (2) The zero-unfinished standalone answer no longer issues a fresh request id (which made the user press 「済み」 a second time): the batch now deletes the item's queue hold under the same conditions and then clears status and waiting_request_id in the SAME UPDATE — migration 0025's guard judges the NEW row as a whole, so leaving 対応待ち and clearing the reference in one write satisfies the invariant (verified by regression tests T20/T21) — the parent is not auto-completed, no new request is issued, and with the hold gone the reconcile trigger does not restore the rank, so the item leaves the queue instead of returning to it. A fresh request id is now issued only when confirmation subtasks actually remain. SUBTASK 1285 (2026-11-23, Codex先生の再々々々レビュー指摘・高）: migration 0072 replaces the 0070/0071 bulk backfills — they re-derived every row's answer_mode from mutable columns (published_at / updated_at change on publish/unpublish) and discarded the mode recorded at creation, misclassifying in both directions (a bare standalone request carried into 対応待ち flipped to legacy; a trigger-born legacy request that was unpublished and republished stayed standalone). 0072 preserves the recorded mode and corrects only open rows whose current value is provably wrong from creation-path evidence that later operations cannot rewrite: attributes only the direct creation path writes (standalone), open rows no item references (standalone — a trigger-born row is always referenced while open), and the queue hold's creation time against the request's creation time (same ±1000ms window = born in the entry write = legacy; hold created more than 1000ms after the request = the request predates the entry = standalone). Open referenced rows with no such evidence are left untouched and inventoried by listAmbiguousWaitingRequestModes for individual judgment, applied via setWaitingRequestAnswerMode (the only runtime path that rewrites answer_mode after creation). SUBTASK 1289 (2026-11-23, Codex先生の再々々々々レビュー指摘・高2件・中1件）: migration 0073 withdraws two of 0072's three proofs — the queue hold's creation time is when the item's rank was held, not when the request was born, so neither the same-window nor the clearly-later relation proves the creation path (a trigger-born request on an item that entered 対応待ち with proceedable subtasks remaining gets its hold late, and a direct request created just before the entry gets one inside the window), and an open request no item references is no longer proven standalone (the pairing premise is not a proof about the data). Only the direct-creation attributes remain as proof. The inventory definition is aligned with the narrowed correction conditions (any bare open request that existed at 0073's application, referenced or not, with or without a hold), and the inventory scope is fixed to pre-0073 rows via waiting_request_mode_inventory_scope so requests created afterwards by runtime code — whose recorded mode was never overwritten — are never inventoried. SUBTASK 1294 (2026-11-23, Codex先生の再々々々々々レビュー指摘1・高）: the write-time guard (waitingAnswerGuardSql) now also pins the request's answer_mode to the mode this batch was built for, so an individual judgment (setWaitingRequestAnswerMode) that lands after the read but before the batch commit stops the batch instead of letting the answer commit under the old mode; the failure is reported as a mode change with a clear message (not a raw constraint error), nothing is committed, and a retry answers under the judged mode. The same guard and mode-change error apply to requestWaitingRedo. SUBTASK 1328 (2026-11-23, Codex先生の再々レビュー指摘・高2件・中2件の修正): (1) the presented snapshot is extended with the answer scope the user saw — the answer mode, the standalone target and, for legacy, the completion set (the open confirmation subtask ids) — verified on read AND at write time (the write-time guard pins the target / the scope set), so an answer can no longer complete a confirmation whose addition committed before the instruction refresh ran, a target retargeted by a same-version recheck registration that kept the instruction, or a set widened by an answer-mode judgment after the sheet was opened; any scope mismatch fails as a scope change and changes nothing. (2) A standalone target must still be an open confirmation at write time (the completion subquery requires waiting_role='confirmation'), and the confirmation-change refresh now detaches a target that lost that eligibility instead of only clearing its auto instruction, leaving an unbound standalone request. (3) The instruction's provenance is recorded (waiting_requests.instruction_auto, migration 0074): the auto fill / refresh rewrites only auto-generated text, so a handwritten instruction that happens to equal a confirmation title is never rewritten, and an auto text whose stored title order drifted from the current order still follows renames. SUBTASK 1632 (2026-11-27, INBOX ステージ3): 任意の済みコメント (comment) を受け取り、waiting_operations.comment に記録する（案件の status_note へは混ぜない）。再送ではコメントの一致も照合する。",
    request: z.object({
      item_id: z.number().int().positive(),
      request_id: z.string().min(1),
      // 対象版（対応待ち判定リファイン実装2、subtask 975）：カードに
      // 表示された版をそのまま送る。従来経路の依頼は null。サーバーは
      // 依頼レコードの版と一致するときだけ応答を受け付ける。
      target_version: z.string().nullable(),
      operation_id: z.string().min(1),
      // 本人が画面を開いた時点で見た依頼文（item 139 subtask
      // 1324、高1）：任意。渡された場合は、読み取り時点と書き
      // 込み時点の両方で現在の文面と照合し、開いた後に確認が
      // 追加・変更されて文面が変わっていたら内容の変更として
      // 失敗させる（見ていない確認まで完了させない）。省略時
      // は照合しない（後方互換）。
      presented_instruction: z.string().nullable().optional(),
      // 本人が画面を開いた時点で見た応答範囲（item 139 subtask
      // 1328、高1／高2）：見た時点の応答方式・単独依頼の対象・
      // 従来方式の対象集合（未完了確認のID集合）。文面が同じ
      // まま対象や集合だけが変わる変更（再確認登録の同版更新
      // による対象の付け替え、個別判定による方式変更、確認の
      // 追加が文面の追随より先に確定した中間状態）は文面の照
      // 合では検出できないため、範囲も読み取り時点と書き込み
      // 時点の両方で照合し、不一致なら範囲の変更として失敗さ
      // せる。省略した項目は照合しない（後方互換）。
      presented_answer_mode: z
        .enum(["legacy", "standalone"])
        .nullable()
        .optional(),
      presented_target_subtask_id: z.number().int().positive().nullable().optional(),
      presented_confirmation_ids: z
        .array(z.number().int().positive())
        .optional(),
      // 本人が画面を開いた時点で見たタイトル（item 139 subtask
      // 1332、高3）：従来方式は対象集合のタイトル列（表示
      // 順）、単独依頼は対象の表示タイトル（資格がなく表示さ
      // れなかった場合は null）。同じIDのまま改題された変更
      // は、文面・方式・対象・対象集合の照合では検出できない
      // ため、タイトルも読み取り時点と書き込み時点の両方で照
      // 合し、不一致ならタイトルの変更として失敗させる。省略
      // した項目は照合しない（後方互換）。
      presented_confirmation_titles: z.array(z.string()).optional(),
      presented_target_title: z.string().nullable().optional(),
      // 済みコメント（INBOX ステージ3、subtask 1632）：任意入力。
      // 空文字・空白だけは null（コメントなしの済み）として扱う。
      // waiting_operations.comment にだけ載せ、案件の status_note
      // へは混ぜない。再送では redo と同じくコメントの一致も照合
      // する。省略時は照合しない（後方互換）。
      comment: z.string().nullable().optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      completed_subtask_ids: z.array(z.number()),
      status: statusEnum.nullable(),
      already_recorded: z.boolean(),
    }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: true;
      completed_subtask_ids: number[];
      status: z.infer<typeof statusEnum> | null;
      already_recorded: boolean;
    }> {
      const db = ctx.db<typeof schema>();
      // 済みコメントの正規化（INBOX ステージ3、subtask 1632）：空
      // 文字・空白だけは null（コメントなし）にする。再送の照合も
      // この正規化済み値で行う。
      const doneComment = args.comment?.trim() ? args.comment.trim() : null;
      // 操作IDの再生：同じ操作IDの再送は、記録済みの結果をそのまま
      // 返して二重処理にしない（タイムアウト後のリトライ対策）。
      // 記録が別の案件・別の種類・別の確認依頼に使われていたら、
      // 再生ではなくエラーにする。
      const replayIfRecorded = async (): Promise<{
        ok: true;
        completed_subtask_ids: number[];
        status: z.infer<typeof statusEnum> | null;
        already_recorded: boolean;
      } | null> => {
        const op = await findWaitingOperation(ctx, args.operation_id);
        if (!op) return null;
        if (
          op.itemId !== args.item_id ||
          op.kind !== "done" ||
          op.requestId !== args.request_id
        ) {
          throw new Error(
            "markWaitingDone: operation_id は別の応答に使われています",
          );
        }
        // 対象版の照合（subtask 975、1067 で記録時の版へ変更、1071 で
        // 記録済みフラグを追加）：同じ操作IDの再送でも、提示された対象版
        // が応答を確定した時点の版と違う場合は、別のカードからの流用と
        // してエラーにする。版を記録済みかどうかは
        // waiting_operations.target_version_recorded で区別し、記録済み
        // なら NULL も「版なし」の確定値として照合する。
        await assertWaitingOperationTargetVersion(
          ctx,
          "markWaitingDone",
          op,
          args.target_version,
        );
        // 再送のコメント照合（INBOX ステージ3、subtask 1632）：
        // redo と同じく、同じ操作IDでも記録済みコメントと今回の
        // 正規化済みコメントが違う再送は成功として扱わない（別の
        // コメントが黙って握り潰され、記録もされないまま「済んだ
        // こと」になるのを防ぐ）。
        if ((op.comment ?? null) !== doneComment) {
          throw new Error(
            "markWaitingDone: operation_id は別のコメントで記録されています（再送のコメントが記録と一致しないため、成功として扱いません）",
          );
        }
        // 元の応答で書き出せなかったファイルを、再送時に回復できる。
        await refreshPrioritySnapshot(ctx);
        // 応答の status は、初回に確定した値を返す（item 139 subtask
        // 1263、Codex先生の完成品レビュー指摘3・中）：これまでは
        // null 固定で、初回（バッチ確定後の自動移行で「対応待ち」に
        // なった場合はその値）と再送で返る status が食い違っていた。
        // result_status_recorded が 1 のときは result_status が初回
        // に確定した値（NULL も「キュー内」の確定値）で、0 のままの
        // 旧記録だけ、従来どおり親の現在値を読み直して返す。
        let recordedStatus: z.infer<typeof statusEnum> | null = null;
        if (op.resultStatusRecorded === 1) {
          recordedStatus = op.resultStatus as
            | z.infer<typeof statusEnum>
            | null;
        } else {
          const [row] = await db
            .select({ status: schema.items.status })
            .from(schema.items)
            .where(eq(schema.items.id, args.item_id))
            .limit(1);
          recordedStatus = row?.status ?? null;
        }
        return {
          ok: true,
          completed_subtask_ids: parseCompletedSubtaskIds(
            op.completedSubtaskIds,
          ),
          status: recordedStatus,
          already_recorded: true,
        };
      };
      const replayed = await replayIfRecorded();
      if (replayed) return replayed;
      // 照合（subtask 975）：依頼ID＋対象版で、open かつ掲載済みの
      // 依頼だけが応答できる。従来経路は mode "legacy"、単独依頼は
      // mode "standalone"。不一致はここで失敗し、何も変えない。
      // subtask 1328：本人が見た応答範囲（方式・対象・対象集合）
      // も照合する（文面だけでは検出できない範囲の変更を止める）。
      const presentedScope: PresentedAnswerScope = {
        answerMode: args.presented_answer_mode,
        targetSubtaskId: args.presented_target_subtask_id,
        confirmationIds: args.presented_confirmation_ids,
        confirmationTitles: args.presented_confirmation_titles,
        targetTitle: args.presented_target_title,
      };
      let mode: WaitingAnswerMode;
      let answerRequest: WaitingRequestRow;
      try {
        ({ request: answerRequest, mode } = await loadAnswerableWaitingRequest(
          ctx,
          "markWaitingDone",
          args.item_id,
          args.request_id,
          args.target_version,
          args.presented_instruction,
          presentedScope,
        ));
      } catch (e) {
        // 最初の操作記録を読んだ後で同じ応答が確定すると、読み取り
        // では既に依頼が無効になっている。エラーを返す前に記録を
        // 読み直し、この操作が確定していれば再生する。
        const raced = await replayIfRecorded();
        if (raced) return raced;
        throw e;
      }
      const now = new Date();
      // 完了するサブタスクの決定（subtask 975 で導入、1067 で分岐）：
      // - legacy：従来どおり、案件全体から確認タスクを拾う。明示の役割
      //   がある案件では確認タスクだけを選ぶ。全て未指定の旧データでは
      //   従来のタイトル判定を使う。
      // - standalone＋対象あり：依頼にひもづけた対象サブタスクIDだけを
      //   完了する（未完了のときだけ）。別の確認サブタスクには触らない。
      //   対象の資格（未完了かつ waiting_role='confirmation'）も副問
      //   い合わせの条件に含める（item 139 subtask 1328、指摘・中）：
      //   役割変更の追随（refresh の対象切り離し）を迂回して対象だけ
      //   が残った状態でも、資格を失った対象は完了しない。
      // - standalone＋対象なし：依頼自体の解決だけで、サブタスクは完了
      //   しない（'[]' を記録する）。
      // 対象IDは応答記録の INSERT 内で確定させ、同じIDだけを同じバッチ
      // で完了にする。
      const completedSubtaskIds =
        mode === "standalone"
          ? answerRequest.targetSubtaskId != null
            ? sql<string>`(
        SELECT json_group_array(id)
        FROM (
          SELECT s.id
          FROM subtasks s
          WHERE s.id = ${answerRequest.targetSubtaskId}
            AND s.item_id = ${args.item_id} AND s.done = 0
            AND s.waiting_role = 'confirmation'
        )
      )`
            : sql<string>`'[]'`
          : sql<string>`(
        SELECT json_group_array(id)
        FROM (
          SELECT s.id
          FROM subtasks s
          WHERE s.item_id = ${args.item_id} AND s.done = 0 AND (
            s.waiting_role = 'confirmation' OR (
              s.waiting_role IS NULL
              AND NOT EXISTS (
                SELECT 1 FROM subtasks r
                WHERE r.item_id = s.item_id AND r.waiting_role IS NOT NULL
              )
              AND (instr(s.title, '確認') > 0 OR instr(s.title, 'お願い') > 0 OR instr(s.title, '対応待ち') > 0)
            )
          )
          ORDER BY s.id
        )
      )`;
      // 常設ミッションの完了条件（subtask 1067）：常設ミッションは残数が
      // 0 になったときに既存の自動完了トリガー（migration 0053）が完了
      // させる。「済み」の親 UPDATE が未完了ゼロだけで完了にしてしまう
      // と、残数が正のまま最後の確認に「済」を押しただけでミッションが
      // 終わってしまうため、常設で残数が 0 でない間は完了にしない
      // （legacy・standalone 両方の CASE に同じ条件を入れる。残数が
      // NULL の常設案件も、トリガーの条件（= 0）が満たされないため
      // 完了にしない）。
      const permanentMissionNotComplete = sql`NOT (${schema.items.isPermanentMission} = 1 AND COALESCE(${schema.items.missionRemainingCount}, 1) <> 0)`;
      // この応答で対象サブタスクを実際に完了したこと（subtask 1071）：
      // 単独依頼の親 UPDATE の完了 CASE は、応答記録の
      // completed_subtask_ids に1件以上の完了IDが入っているときにだけ
      // 親を完了にする。対象なしの単独依頼（'[]' を記録）では、未完了
      // がもともと0件でも親は完了しない（依頼自体の解決だけ）。対象が
      // 既に完了済みで今回の完了が0件だった場合も同じ。
      const completedSubtaskInThisResponse = sql`EXISTS (
        SELECT 1 FROM ${schema.waitingOperations} o
        WHERE o.operation_id = ${args.operation_id}
          AND COALESCE(json_array_length(o.completed_subtask_ids), 0) > 0
      )`;
      // 本人の「済み」は report には書かない（2026-11-18 本人指示：
      // 「俺がやったことは報告に入れなくていい」）。
      // 原子的な消費（2026-11-18、Codex先生の追加レビュー指摘1、
      // subtask 975 で照合対象を waiting_requests へ一般化）：
      // 消費 UPDATE・応答記録の挿入・確認系サブタスクの完了を、単一
      // の DB バッチで確定させる。各書き込みに「書き込み時点で提示
      // された依頼がまだ応答可能であること」という同じ条件を持た
      // せるため、片方だけが確定する経路は残らない：
      // - 応答記録の挿入は operation_id の値を、現在の依頼（open
      //   かつ掲載済みで対象版が一致）が存在する場合にだけ非 NULL
      //   になる標量副問い合わせで与える。依頼が差し替わっていれば
      //   NULL が入り、NOT NULL 制約でバッチ全体が失敗して巻き戻る。
      // - サブタスクの完了は、応答記録の存在を WHERE に持つ（挿入
      //   時のトリガーが依頼を resolved にするため、後続文では
      //   state='open' では照合できない）。
      // - 消費 UPDATE は最後に置く。従来経路はステータス＋依頼IDの
      //   条件付き、単独依頼は応答記録の存在を条件にし、案件の
      //   ステータスは変えない（完了条件を満たす場合の「完了」化を
      //   除く）。なおバッチ内の先行文は items を変更しないが、応答
      //   記録の挿入時のトリガーが waiting_requests の state を
      //   resolved に変えるため、書き込み時点の照合は最初の文の
      //   ガードだけが担い、後続文は応答記録の存在で照合する（ガー
      //   ドを後続文で使い回すと NULL になってしまう）。消費が0行
      //   になる状況では他の書き込みも一切確定しない。
      const guardSql = waitingAnswerGuardSql(
        args.operation_id,
        args.item_id,
        args.request_id,
        args.target_version,
        mode,
        args.presented_instruction,
        // 応答範囲の書き込み時点照合（subtask 1328）：単独依頼
        // は対象、従来方式は対象集合を固定する。読み取りの後
        // に範囲が変わっていたらガードが NULL になり、バッチ
        // 全体が巻き戻る。subtask 1332（高3）：タイトルも固定
        // する（読み取りの後に同じIDの確認が改題されても、旧
        // いタイトルで見た応答は確定しない）。
        mode === "standalone"
          ? {
              targetSubtaskId: args.presented_target_subtask_id,
              targetTitle: args.presented_target_title,
            }
          : {
              confirmationIds: args.presented_confirmation_ids,
              confirmationTitles: args.presented_confirmation_titles,
            },
      );
      // 消費 UPDATE（subtask 975）：従来経路は従来どおり対応待ちの
      // 解除（ステータスをキュー内へ／完了、waiting_request_id を破棄）。
      // 単独依頼は案件のステータスを変えない（完了条件を満たす場合の
      // 「完了」化だけは「済み」の一般則どおり行う）。
      const consumeUpdate =
        mode === "legacy"
          ? db
              .update(schema.items)
              .set({
                // 親案件の自動完了（2026-11-20、subtask 738 で導入し、
                // 2026-11-21 の item 178 ステップ1で Codex先生と確認
                // 済みの規則へ一般化）：この「済み」の処理が終わった
                // 時点で、案件に未完了のサブタスクが1つも残らなければ
                // 案件自体もそのまま「完了」にする。738 の当初条件は
                // 「今回の済みで confirmation のサブタスクが完了した
                // こと」も要求していたため、確認タスクが先に手で完了
                // されていた案件や、サブタスク自体が無い案件は、残り
                // 作業がゼロでもステータスなしでキューに戻って残り
                // 続けた。一般化後の条件は未完了ゼロだけを見る：
                // - 今すぐ進められる作業が残る案件は未完了のまま
                //   （従来どおりキューへ戻る／待避はトリガーが復帰）
                // - 未来予定や別の待ちだけが残る案件も未完了のまま
                //   （未完了サブタスクとして数えるため完了にはなら
                //   ない。「済み」を理由にキューへ戻すこともしない
                //   ——復帰は従来の順位ルールとトリガーに従う）
                // 完了になれば migration 0045 の完了時トリガーと
                // waiting reconcile が、待避の解消・順位の取り消し・
                // 後ろの詰め直しを同じ書き込みの中で行う。条件は
                // このバッチのサブタスク完了（先行文）が反映された
                // 時点の状態で評価される。常設ミッションは残数が
                // 0 でない間は完了にしない（subtask 1067）。
                status: sql<string | null>`CASE WHEN NOT EXISTS (
              SELECT 1 FROM ${schema.subtasks} s2
              WHERE s2.item_id = ${args.item_id} AND s2.done = 0
            ) AND ${permanentMissionNotComplete} THEN ${"完了"} ELSE NULL END`,
                waitingRequestId: null,
                updatedAt: now,
                contentUpdatedAt: now,
              })
              .where(
                and(
                  eq(schema.items.id, args.item_id),
                  eq(schema.items.status, "対応待ち"),
                  eq(schema.items.waitingRequestId, args.request_id),
                ),
              )
          : db
              .update(schema.items)
              .set({
                // 単独依頼の「済み」：確認系サブタスクの完了は上と同じ
                // 一般則で、案件自体はキューに残る（ステータスを変え
                // ない）。未完了がゼロになった場合だけ、従来経路と
                // 同じく案件自体も「完了」にする（完了時トリガーが
                // 順位の取り消し・後ろの詰め直しを行う）。ただし
                // subtask 1071 から、この応答で対象サブタスクを実際に
                // 完了したときに限る（対象なしで '[]' を記録した場合や、
                // 対象が既に完了済みだった場合は、未完了がもともと0件
                // でも親は完了しない）。常設ミッションは残数が 0 でない
                // 間は完了にしない（subtask 1067。完了は残数 0 での自動
                // 完了トリガーに委ねる）。
                status: sql<string | null>`CASE WHEN NOT EXISTS (
              SELECT 1 FROM ${schema.subtasks} s2
              WHERE s2.item_id = ${args.item_id} AND s2.done = 0
            ) AND ${permanentMissionNotComplete} AND ${completedSubtaskInThisResponse} THEN ${"完了"} ELSE ${schema.items.status} END`,
                // sub 2453: 親を「完了」にする同じ UPDATE で依頼参照も
                // 外す。対応待ちの案件では waiting_request_id が残った
                // まま status だけ完了になると migration 0025 の不変
                // 条件トリガーでバッチ全体が巻き戻り、応答が記録され
                // ないまま恒久失敗になっていた（item 301 で実発生）。
                waitingRequestId: sql<string | null>`CASE WHEN NOT EXISTS (
              SELECT 1 FROM ${schema.subtasks} s2
              WHERE s2.item_id = ${args.item_id} AND s2.done = 0
            ) AND ${permanentMissionNotComplete} AND ${completedSubtaskInThisResponse} THEN NULL ELSE ${schema.items.waitingRequestId} END`,
                updatedAt: now,
                contentUpdatedAt: now,
              })
              .where(
                and(
                  eq(schema.items.id, args.item_id),
                  waitingAnswerRecordedExists(args.operation_id),
                ),
              );
      const statements: BatchItem<"sqlite">[] = [
        db.insert(schema.waitingOperations).values({
          operationId: guardSql,
          itemId: args.item_id,
          requestId: args.request_id,
          // 応答を確定した時点の対象版（subtask 1067）：再送の照合は
          // この記録で行う。targetVersionRecorded は subtask 1071
          // から 1 で記録する（NULL も「版なし」の確定値）。
          targetVersion: args.target_version ?? null,
          targetVersionRecorded: 1,
          kind: "done",
          // 済みコメント（INBOX ステージ3、subtask 1632）：任意入力
          // の正規化済み値。案件の status_note へは混ぜない。
          comment: doneComment,
          completedSubtaskIds,
          createdAt: now,
        }).returning({ completedSubtaskIds: schema.waitingOperations.completedSubtaskIds }),
        // 「済」の後続処理への受け渡し行（item 139 ステップ3）。応答
        // 記録と同じバッチで pending を作るので、「済」の確定と受け
        // 渡しの作成が片方だけ残ることはない。operation_id は先行文
        // の応答記録の存在で与える（waitingAnswerGuardSql をここで
        // 使うと、挿入時のトリガーで依頼が resolved になった後なの
        // で NULL になってしまう）。応答記録が無ければ NULL になっ
        // てバッチ全体が巻き戻る。
        db.insert(schema.waitingDoneDeliveries).values({
          operationId: waitingAnswerRecordedOperationIdSql(
            args.operation_id,
          ),
          itemId: args.item_id,
          requestId: args.request_id,
          status: "pending",
          attempts: 0,
          lastError: null,
          claimToken: null,
          claimedAt: null,
          createdAt: now,
          updatedAt: now,
        }),
        db
          .update(schema.subtasks)
          .set({ done: 1, updatedAt: now, contentUpdatedAt: now })
          .where(
            and(
              waitingAnswerRecordedExists(args.operation_id),
              sql`${schema.subtasks.id} IN (
                SELECT j.value FROM ${schema.waitingOperations} o,
                  json_each(o.completed_subtask_ids) j
                WHERE o.operation_id = ${args.operation_id}
              )`,
            ),
          ),
        consumeUpdate,
        // 自動移行を「済」のバッチそのものに含める（item 139 subtask
        // 1263、Codex先生の完成品レビュー指摘3・中）：従来はバッチ
        // 確定後に moveItemToWaitingIfOnlyConfirmationsRemain を別に
        // 呼んでいたため、確定と移行の間に処理が中断すると移行が
        // 行われず、再送でも回復しなかった。バッチに含めれば、確定
        // と移行が片方だけ残ることはない。条件はヘルパーと同じ
        // （順位付き・ステータス null・未完了が1件以上あり全部確認）。
        // 依頼IDは、既存の open な依頼がある場合はそのIDを引き継ぎ、
        // 無い場合にだけ新しいIDを発行する（subtask 1263 の指摘1・
        // 高と同じ考え方で、掲載済みの単独依頼を閉じない。応答した
        // 依頼自体は応答記録の挿入時のトリガーで resolved になって
        // いるため、この副問い合わせが拾うのは別の open 依頼だけ）。
        // 順位の待避と依頼行の作成は migration 0040/0056 のトリ
        // ガーが同じ書き込みの中で確定させる。consumeUpdate（legacy
        // は対応待ち解除・単独は完了条件）が先に走るため、legacy
        // 経路ではこの UPDATE の status null 条件に当たらず移行し
        // ない（従来どおり。legacy の「済み」は確認を全部完了させる
        // ため、残りが確認だけになることもない）。
        db
          .update(schema.items)
          .set({
            status: "対応待ち",
            waitingRequestId: sql<string>`COALESCE(
              (SELECT request_id FROM ${schema.waitingRequests}
               WHERE item_id = ${args.item_id} AND state = 'open'
               ORDER BY published_at IS NULL, created_at DESC, id DESC LIMIT 1),
              ${newWaitingRequestId()}
            )`,
            updatedAt: now,
            contentUpdatedAt: now,
          })
          .where(
            and(
              eq(schema.items.id, args.item_id),
              isNull(schema.items.status),
              sql`EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0)`,
              sql`NOT EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0 AND (waiting_role IS NULL OR waiting_role <> 'confirmation'))`,
            ),
          ),
        // 単独依頼への「済み」で、対応待ちにいる案件の後始末（item
        // 139 subtask 1267、Codex先生の再レビュー指摘1・高）：
        // 単独依頼を引き継いで対応待ちにいる案件で対象だけを完了
        // した後、答えた依頼は resolved になる。従来経路なら消費
        // UPDATE が対応待ちを解除するが、単独依頼はステータスを
        // 変えないため、後始末が無ければ「対応待ちにいるのに open
        // な依頼が無い」状態になる。残りの未完了で分岐する：
        // (A0) 未完了がゼロなら、対応待ちと解決済み依頼への参照
        //     を同じ UPDATE で解除して案件を待ちから外す（親は
        //     自動完了しない。subtask 1281、下記）。
        // (A) 残りが確認だけなら、新しい依頼IDを発行して対応待ち
        //     に留める（差し替えトリガーが新しい従来経路の依頼行
        //     を作る。新しい依頼は legacy のため、次に「済」を押す
        //     と残りの確認が全部完了する）。対象なしの単独依頼
        //     （依頼自体の解決だけ）でも、残りの確認があれば同じく
        //     新しい依頼を発行する。新しい依頼を発行するのは、実
        //     際に確認サブタスクが残る場合に限る（subtask 1281）。
        // (B) 実作業が残れば、確認を飛ばして進められるためキュー
        //     へ戻す（従来経路の「済み」と同じ disposition。順位の
        //     復帰は migration 0040 のトリガーが同じ書き込みの中で
        //     行う）。未完了がゼロで、この応答で最後のサブタスク
        //     を完了した場合は、消費 UPDATE の完了 CASE が先に
        //     「完了」にしているため、どれも発火しない。
        // (A0)(A)(B) は条件が排他で、通常の単独依頼（ステータス
        // null の案件）ではどれも発火しない（移行 UPDATE が担う）。
        ...(mode === "standalone"
          ? [
              // (A0-1) 未完了ゼロの解除に先立ち、順位の待避を同じ
              // 条件で消す（item 139 subtask 1281、Codex先生の
              // 再々々レビュー指摘・中）：待避が残っていると、次
              // の解除 UPDATE で対応待ちを離れたときに reconcile
              // トリガーが保存順位への復帰を試み、残作業の無い
              // 案件がキューへ戻ってしまう。待避ごと消せば復帰は
              // 起きず、案件は順位なし・ステータスなし（キュー
              // 外）になる。条件は解除 UPDATE と同一で、解除が
              // 発火しないケースでは待避も消えない。
              db
                .delete(schema.waitingQueueHolds)
                .where(
                  and(
                    eq(schema.waitingQueueHolds.itemId, args.item_id),
                    sql`EXISTS (SELECT 1 FROM ${schema.items} WHERE id = ${args.item_id} AND status = '対応待ち')`,
                    sql`NOT EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0)`,
                    sql`NOT EXISTS (SELECT 1 FROM ${schema.waitingRequests} WHERE item_id = ${args.item_id} AND state = 'open')`,
                  ),
                ),
              // (A0-2) 未完了ゼロなら、対応待ちと解決済み依頼への
              // 参照を同じ UPDATE で解除する（item 139 subtask
              // 1281、Codex先生の再々々レビュー指摘・中）：
              // 引き継いだ単独依頼へ「済」を押した時点で未完了が
              // ゼロ（対象なし、または対象が既に完了済みで、この
              // 応答で完了したサブタスクが0件）だと、消費 UPDATE
              // の完了 CASE は completedSubtaskInThisResponse が
              // 立たず発火しない（subtask 1071 の原則：この応答
              // で完了していない案件を自動完了しない）。subtask
              // 1275 の形（新しい依頼IDへの差し替えで対応待ちに
              // 留める）は、本人に二度目の「済」を求める形になっ
              // ていたため改める：先生の元の意図どおり、status
              // の解除と waiting_request_id の解除を同じ UPDATE
              // で行えば、migration 0025 の不変条件（status=
              // '対応待ち' の間は waiting_request_id が必須）は
              // 守れる（ガードトリガーは NEW 行全体で判定するた
              // め、status が対応待ちでなくなる同じ書き込みでの
              // 参照解除は違反にならない。T20・T21 の回帰テスト
              // で実際にトリガーを通ることを確認済み）。親は自
              // 動完了せず、新しい依頼も発行しない。この応答で
              // 最後のサブタスクを完了した場合は消費 UPDATE が
              // 先に「完了」にしているため、この分岐の status
              // 条件には当たらない。
              db
                .update(schema.items)
                .set({
                  status: null,
                  waitingRequestId: null,
                  updatedAt: now,
                  contentUpdatedAt: now,
                })
                .where(
                  and(
                    eq(schema.items.id, args.item_id),
                    eq(schema.items.status, "対応待ち"),
                    sql`NOT EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0)`,
                    sql`NOT EXISTS (SELECT 1 FROM ${schema.waitingRequests} WHERE item_id = ${args.item_id} AND state = 'open')`,
                  ),
                ),
              // (A) 残りが確認だけの場合に、新しい依頼IDを発行し
              // て対応待ちに留める。未完了が1件以上残ることを条
              // 件に加え、未完了ゼロは (A0) が担う（subtask
              // 1281：新しい依頼を発行するのは実際に確認サブタ
              // スクが残る場合に限る）。
              db
                .update(schema.items)
                .set({
                  waitingRequestId: sql<string>`${newWaitingRequestId()}`,
                  updatedAt: now,
                  contentUpdatedAt: now,
                })
                .where(
                  and(
                    eq(schema.items.id, args.item_id),
                    eq(schema.items.status, "対応待ち"),
                    sql`EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0)`,
                    sql`NOT EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0 AND (waiting_role IS NULL OR waiting_role <> 'confirmation'))`,
                    sql`NOT EXISTS (SELECT 1 FROM ${schema.waitingRequests} WHERE item_id = ${args.item_id} AND state = 'open')`,
                  ),
                ),
              db
                .update(schema.items)
                .set({
                  status: null,
                  waitingRequestId: null,
                  updatedAt: now,
                  contentUpdatedAt: now,
                })
                .where(
                  and(
                    eq(schema.items.id, args.item_id),
                    eq(schema.items.status, "対応待ち"),
                    sql`EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0 AND (waiting_role IS NULL OR waiting_role <> 'confirmation'))`,
                  ),
                ),
            ]
          : []),
        // このバッチで発行された次の依頼の instruction を、バッ
        // チの原子性を保ったまま充填する（item 139 subtask
        // 1319、Codex先生の完成品レビュー指摘・中3）：移行
        // UPDATE（引き継ぎが無ければ新規発行）と (A) の新規発
        // 行の2経路とも、トリガーが作る新しい従来方式の依頼行
        // は instruction が空のまま残っていた。文面は従来方式
        // の応答範囲（未完了の確認全件）と一致させる（高2と同
        // じ形：1件ならタイトル、複数なら全件列挙）。対象は
        // open・instruction 空欄・対象なし・従来方式の行だけ
        // で、棚卸し対象になり得る旧行（0073 の範囲内）は書き
        // 込み時点の条件で除外する（高1）。引き継がれた単独依
        // 頼（対象あり／standalone）はこの文では触らない。
        db
          .update(schema.waitingRequests)
          .set({
            instruction: sql<string>`CASE
              WHEN (SELECT COUNT(*) FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0 AND waiting_role = 'confirmation') > 1
              THEN '確認が' || (SELECT COUNT(*) FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0 AND waiting_role = 'confirmation') || '件あります（「済み」は全件まとめての回答になります）：' ||
                (SELECT group_concat(t.title, '／') FROM (SELECT title FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0 AND waiting_role = 'confirmation' ORDER BY sort_order ASC, id ASC) AS t)
              ELSE (SELECT title FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0 AND waiting_role = 'confirmation' ORDER BY sort_order ASC, id ASC LIMIT 1)
            END`,
            // 充填した文面は自動生成として記録する（subtask
            // 1328）：追随・補足手順の対象は生成元で決まる。
            instructionAuto: 1,
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.waitingRequests.itemId, args.item_id),
              eq(schema.waitingRequests.state, "open"),
              sql`(${schema.waitingRequests.instruction} IS NULL OR ${schema.waitingRequests.instruction} = '')`,
              isNull(schema.waitingRequests.targetSubtaskId),
              sql`(${schema.waitingRequests.answerMode} IS NULL OR ${schema.waitingRequests.answerMode} <> 'standalone')`,
              sql`${schema.waitingRequests.id} > COALESCE((SELECT max_request_row_id FROM ${schema.waitingRequestModeInventoryScope} WHERE id = 1), 0)`,
            ),
          ),
        // 確定時の status を応答記録に残す（item 139 subtask 1263、
        // Codex先生の完成品レビュー指摘3・中）：この文はバッチの
        // 最後に置き、移行後（＝確定時）の親ステータスを
        // result_status へ記録する。再送は、記録済みのときはこの
        // 値を返し、初回と同じ status を返す。NULL も「キュー内」
        // の確定値として扱い、記録済みかどうかは
        // result_status_recorded で区別する。
        db
          .update(schema.waitingOperations)
          .set({
            resultStatus: sql<string | null>`(SELECT status FROM ${schema.items} WHERE id = ${args.item_id})`,
            resultStatusRecorded: 1,
          })
          .where(eq(schema.waitingOperations.operationId, args.operation_id)),
      ];
      let recordedIds: string | null | undefined;
      try {
        const [records] = await runWaitingBatch(ctx, statements);
        recordedIds = (records as Array<{ completedSubtaskIds: string | null }> | undefined)
          ?.[0]?.completedSubtaskIds;
      } catch (e) {
        // 同じ操作IDの並行した初回が先に記録していた場合は、その
        // 記録を再生して成功にする。
        const raced = await replayIfRecorded();
        if (raced) return raced;
        // 依頼が書き込み時点で既に差し替わっていた場合は、制約
        // エラーの文面ではなく依頼不一致として失敗させる（バッチ
        // は巻き戻っているので、消費・記録・サブタスク完了のどれ
        // も確定していない）。判定は読み取り時と同じ照合
        // （依頼ID＋対象版）で読み直す。
        const reloaded = await loadAnswerableWaitingRequest(
          ctx,
          "markWaitingDone",
          args.item_id,
          args.request_id,
          args.target_version,
          args.presented_instruction,
          presentedScope,
        );
        // 応答方式が読み取りの後に個別判定で変更されていた場合
        // は、方式変更として明確に失敗させる（subtask 1294、
        // Codex先生の再々々々々々レビュー指摘1・高）：書き込み
        // 時点ガードが answer_mode の不一致でバッチを止めてお
        // り、旧方式では確定していない。応答し直せば、読み直し
        // で判定後の方式が使われる。
        if (reloaded.mode !== mode) {
          throw new Error(
            `markWaitingDone: 応答方式が個別判定で「${reloaded.mode}」に変更されたため、旧方式（${mode}）のままでは確定しませんでした。状態は変更していません。最新の方式で応答し直してください`,
          );
        }
        throw e;
      }
      // item 139 subtask 1244／1263：単独依頼の「済み」で、ひもづ
      // けた確認サブタスク1件だけが完了し、他の確認サブタスクが
      // 残った案件は、順位付き・ステータス null のまま確認だけに
      // なる。残りが確認だけなら対応待ちへ移すが、移行は「済」の
      // バッチそのものに含めてある（上記の statements 内の
      // UPDATE。確定と移行が片方だけ残る中断の窓を消すため、バッチ
      // 確定後にヘルパーを別に呼ぶことはしない）。
      ctx.invalidateQueries();
      const notifyWorker = async () => {
        try {
          // 起動メッセージでは外部入力の操作IDを展開せず、台帳の行IDを使う。
          const [delivery] = await db
            .select({ id: schema.waitingDoneDeliveries.id })
            .from(schema.waitingDoneDeliveries)
            .where(eq(schema.waitingDoneDeliveries.operationId, args.operation_id))
            .limit(1);
          if (!delivery) return;
          await ctx.agent.spawnTask(
            `進捗ボードの対応待ち item ${args.item_id} で「済み」が確定した。listPendingWaitingDone({delivery_id: ${delivery.id}}) で処理可能な行を取得し、その操作IDを値として claimWaitingDoneDeliveries に渡す。claim を取得できた行だけ処理する。案件の現在の状態と確認依頼を照合し、新しい依頼や後続の編集があれば優先する。再取得では部分処理済みの可能性があるため、確定済みの更新や着手を繰り返さない。resolveWaitingDoneDeliveries に結果と取得したトークンを渡す。`,
            {
              dedupeKey: `waiting-done:${args.operation_id}`,
              expectsAction: "resolveWaitingDoneDeliveries",
            },
          );
        } catch {
          // 「済」は確定済み。台帳に残る行はフック側から拾い直せる。
        }
      };
      // 通知はホストファイルへの書き出し完了を待たずに開始する。
      await Promise.all([notifyWorker(), refreshPrioritySnapshot(ctx)]);
      if (recordedIds === undefined) {
        const operation = await findWaitingOperation(ctx, args.operation_id);
        if (!operation) throw new Error("markWaitingDone: 確定した応答記録を読み取れませんでした");
        recordedIds = operation.completedSubtaskIds;
      }
      // 応答の status は、バッチで記録した確定時の値を返す（item
      // 139 subtask 1267、Codex先生の再レビュー指摘3・中）：従来は
      // バッチ確定後に親を読み直していたため、その間に別操作で親
      // が変わると、初回は変更後の値、再送は確定時の値で食い違っ
      // た。result_status はこの操作の記録にだけ書かれ、再送では
      // 書き換わらないため、バッチ後に読んでも確定時の値が返る
      // （再送の読み方と同じ）。記録が無い場合だけ、従来どおり親
      // の現在値を読み直す（防御的なフォールバック。バッチの最後
      // の文が必ず記録するため、通常は通らない）。
      const [settledOp] = await db
        .select({
          resultStatus: schema.waitingOperations.resultStatus,
          resultStatusRecorded:
            schema.waitingOperations.resultStatusRecorded,
        })
        .from(schema.waitingOperations)
        .where(eq(schema.waitingOperations.operationId, args.operation_id))
        .limit(1);
      let settledStatus: z.infer<typeof statusEnum> | null = null;
      if (settledOp?.resultStatusRecorded === 1) {
        settledStatus = settledOp.resultStatus as
          | z.infer<typeof statusEnum>
          | null;
      } else {
        const [finalRow] = await db
          .select({ status: schema.items.status })
          .from(schema.items)
          .where(eq(schema.items.id, args.item_id))
          .limit(1);
        settledStatus = finalRow?.status ?? null;
      }
      return {
        ok: true,
        completed_subtask_ids: parseCompletedSubtaskIds(recordedIds),
        status: settledStatus,
        already_recorded: false,
      };
    },
  }),


  answerWaitingRequest: defineAction({
    description:
      "Answers a waiting request's structured questions (構造化質問への回答, 2026-11-28): the request must carry `questions` (set via createWaitingRequest). Each answer entry gives the question index, the chosen option (selected_option, null when none) and free text (free_text, null when empty); unanswered questions are allowed. The answers are stored as JSON on the waiting_requests record (readable afterwards via getItemWaitingState's answered_questions / answered_answers and listItemDetail's latest_waiting_answers, even after the request leaves the open set) and also formatted into waiting_operations.comment, and the request is resolved exactly like a 「済み」 response (markWaitingDone): same request-id + target-version matching, same operation_id idempotency (a resend with the same operation_id and the same answers replays already_recorded=true; different answers with the same operation_id are an error), same subtask completion rules per answer mode (legacy completes the item's open confirmations, standalone completes only its bound target), same parent completion / queue handling, and a waiting_done_deliveries hand-off row is created in the same batch so the agent worker is woken the same way as for 「済み」. DETECTION (2026-11-28): that hand-off row is flagged has_answers=true in listPendingWaitingDone and in the priority snapshot's pending_waiting_done entries, so the worker can tell an answer submission apart from a plain 「済み」 and read the answers via getItemWaitingState's answered_questions / answered_answers. OTHER OPTION (2026-11-28): for a question with options, selected_option may also be 「その他」 even when it is not one of the stored options (the client auto-appends a 「その他」 chip; the free_text carries what the user typed).",
    request: z.object({
      item_id: z.number().int().positive(),
      request_id: z.string().min(1),
      target_version: z.string().nullable(),
      operation_id: z.string().min(1),
      answers: z
        .array(
          z.object({
            index: z.number().int().min(0),
            selected_option: z.string().max(2000).nullable().optional(),
            free_text: z.string().max(5000).nullable().optional(),
          }),
        )
        .max(20),
    }),
    response: z.object({
      ok: z.literal(true),
      completed_subtask_ids: z.array(z.number()),
      status: statusEnum.nullable(),
      already_recorded: z.boolean(),
    }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: true;
      completed_subtask_ids: number[];
      status: z.infer<typeof statusEnum> | null;
      already_recorded: boolean;
    }> {
      const db = ctx.db<typeof schema>();
      // 回答の正規化：質問番号順、空の自由入力・未選択は null。
      const normalizedAnswers: WaitingAnswerEntry[] = [...args.answers]
        .sort((a, b) => a.index - b.index)
        .map((a) => ({
          index: a.index,
          selected_option: a.selected_option?.trim()
            ? a.selected_option.trim()
            : null,
          free_text: a.free_text?.trim() ? a.free_text.trim() : null,
        }));
      // 整形コメントは保存済みの質問文から作る（再送照合にも使う）。
      const loadRequestQuestions = async (): Promise<{
        questions: WaitingQuestion[] | null;
      }> => {
        const [row] = await db
          .select({ questions: schema.waitingRequests.questions })
          .from(schema.waitingRequests)
          .where(eq(schema.waitingRequests.requestId, args.request_id))
          .limit(1);
        return { questions: parseWaitingQuestions(row?.questions) };
      };
      const replayIfRecorded = async (): Promise<{
        ok: true;
        completed_subtask_ids: number[];
        status: z.infer<typeof statusEnum> | null;
        already_recorded: boolean;
      } | null> => {
        const op = await findWaitingOperation(ctx, args.operation_id);
        if (!op) return null;
        if (
          op.itemId !== args.item_id ||
          op.kind !== "done" ||
          op.requestId !== args.request_id
        ) {
          throw new Error(
            "answerWaitingRequest: operation_id は別の応答に使われています",
          );
        }
        await assertWaitingOperationTargetVersion(
          ctx,
          "answerWaitingRequest",
          op,
          args.target_version,
        );
        const { questions } = await loadRequestQuestions();
        if (questions) {
          const expected = formatWaitingAnswersComment(
            questions,
            normalizedAnswers,
          );
          if ((op.comment ?? null) !== expected) {
            throw new Error(
              "answerWaitingRequest: operation_id は別の回答で記録されています（再送の回答が記録と一致しないため、成功として扱いません）",
            );
          }
        }
        await refreshPrioritySnapshot(ctx);
        let recordedStatus: z.infer<typeof statusEnum> | null = null;
        if (op.resultStatusRecorded === 1) {
          recordedStatus = op.resultStatus as
            | z.infer<typeof statusEnum>
            | null;
        } else {
          const [row] = await db
            .select({ status: schema.items.status })
            .from(schema.items)
            .where(eq(schema.items.id, args.item_id))
            .limit(1);
          recordedStatus = row?.status ?? null;
        }
        return {
          ok: true,
          completed_subtask_ids: parseCompletedSubtaskIds(
            op.completedSubtaskIds,
          ),
          status: recordedStatus,
          already_recorded: true,
        };
      };
      const replayed = await replayIfRecorded();
      if (replayed) return replayed;
      let mode: WaitingAnswerMode;
      let answerRequest: WaitingRequestRow;
      try {
        ({ request: answerRequest, mode } =
          await loadAnswerableWaitingRequest(
            ctx,
            "answerWaitingRequest",
            args.item_id,
            args.request_id,
            args.target_version,
          ));
      } catch (e) {
        const raced = await replayIfRecorded();
        if (raced) return raced;
        throw e;
      }
      const questions = parseWaitingQuestions(answerRequest.questions);
      if (!questions || questions.length === 0) {
        throw new Error(
          "answerWaitingRequest: この確認依頼には構造化質問がありません。「済み」または「やり直し」で応答してください",
        );
      }
      for (const a of normalizedAnswers) {
        const q = questions[a.index];
        if (!q) {
          throw new Error(
            "answerWaitingRequest: 回答の質問番号が質問の範囲外です。状態は変更しませんでした",
          );
        }
        if (
          a.selected_option != null &&
          q.options.length > 0 &&
          a.selected_option !== WAITING_OTHER_OPTION &&
          !q.options.includes(a.selected_option)
        ) {
          throw new Error(
            "answerWaitingRequest: 選んだ選択肢が質問の選択肢にありません。状態は変更しませんでした",
          );
        }
      }
      const answersJson = JSON.stringify(normalizedAnswers);
      const comment = formatWaitingAnswersComment(
        questions,
        normalizedAnswers,
      );
      const now = new Date();
      const completedSubtaskIds =
        mode === "standalone"
          ? answerRequest.targetSubtaskId != null
            ? sql<string>`(
        SELECT json_group_array(id)
        FROM (
          SELECT s.id
          FROM subtasks s
          WHERE s.id = ${answerRequest.targetSubtaskId}
            AND s.item_id = ${args.item_id} AND s.done = 0
            AND s.waiting_role = 'confirmation'
        )
      )`
            : sql<string>`'[]'`
          : sql<string>`(
        SELECT json_group_array(id)
        FROM (
          SELECT s.id
          FROM subtasks s
          WHERE s.item_id = ${args.item_id} AND s.done = 0 AND (
            s.waiting_role = 'confirmation' OR (
              s.waiting_role IS NULL
              AND NOT EXISTS (
                SELECT 1 FROM subtasks r
                WHERE r.item_id = s.item_id AND r.waiting_role IS NOT NULL
              )
              AND (instr(s.title, '確認') > 0 OR instr(s.title, 'お願い') > 0 OR instr(s.title, '対応待ち') > 0)
            )
          )
          ORDER BY s.id
        )
      )`;
      const permanentMissionNotComplete = sql`NOT (${schema.items.isPermanentMission} = 1 AND COALESCE(${schema.items.missionRemainingCount}, 1) <> 0)`;
      const completedSubtaskInThisResponse = sql`EXISTS (
        SELECT 1 FROM ${schema.waitingOperations} o
        WHERE o.operation_id = ${args.operation_id}
          AND COALESCE(json_array_length(o.completed_subtask_ids), 0) > 0
      )`;
      const guardSql = waitingAnswerGuardSql(
        args.operation_id,
        args.item_id,
        args.request_id,
        args.target_version,
        mode,
      );
      const consumeUpdate =
        mode === "legacy"
          ? db
              .update(schema.items)
              .set({
                status: sql<string | null>`CASE WHEN NOT EXISTS (
              SELECT 1 FROM ${schema.subtasks} s2
              WHERE s2.item_id = ${args.item_id} AND s2.done = 0
            ) AND ${permanentMissionNotComplete} THEN ${"完了"} ELSE NULL END`,
                waitingRequestId: null,
                updatedAt: now,
                contentUpdatedAt: now,
              })
              .where(
                and(
                  eq(schema.items.id, args.item_id),
                  eq(schema.items.status, "対応待ち"),
                  eq(schema.items.waitingRequestId, args.request_id),
                ),
              )
          : db
              .update(schema.items)
              .set({
                status: sql<string | null>`CASE WHEN NOT EXISTS (
              SELECT 1 FROM ${schema.subtasks} s2
              WHERE s2.item_id = ${args.item_id} AND s2.done = 0
            ) AND ${permanentMissionNotComplete} AND ${completedSubtaskInThisResponse} THEN ${"完了"} ELSE ${schema.items.status} END`,
                // sub 2453: 親を「完了」にする同じ UPDATE で依頼参照も
                // 外す。対応待ちの案件では waiting_request_id が残った
                // まま status だけ完了になると migration 0025 の不変
                // 条件トリガーでバッチ全体が巻き戻り、応答が記録され
                // ないまま恒久失敗になっていた（item 301 で実発生）。
                waitingRequestId: sql<string | null>`CASE WHEN NOT EXISTS (
              SELECT 1 FROM ${schema.subtasks} s2
              WHERE s2.item_id = ${args.item_id} AND s2.done = 0
            ) AND ${permanentMissionNotComplete} AND ${completedSubtaskInThisResponse} THEN NULL ELSE ${schema.items.waitingRequestId} END`,
                updatedAt: now,
                contentUpdatedAt: now,
              })
              .where(
                and(
                  eq(schema.items.id, args.item_id),
                  waitingAnswerRecordedExists(args.operation_id),
                ),
              );
      const statements: BatchItem<"sqlite">[] = [
        // 回答の保存（依頼レコード自身に残す）。応答記録の挿入
        // （次文）のトリガーで依頼が resolved になる前に書く。
        db
          .update(schema.waitingRequests)
          .set({ answers: answersJson, updatedAt: now })
          .where(
            and(
              eq(schema.waitingRequests.requestId, args.request_id),
              eq(schema.waitingRequests.itemId, args.item_id),
              eq(schema.waitingRequests.state, "open"),
            ),
          ),
        db.insert(schema.waitingOperations).values({
          operationId: guardSql,
          itemId: args.item_id,
          requestId: args.request_id,
          targetVersion: args.target_version ?? null,
          targetVersionRecorded: 1,
          kind: "done",
          comment,
          completedSubtaskIds,
          createdAt: now,
        }).returning({ completedSubtaskIds: schema.waitingOperations.completedSubtaskIds }),
        db.insert(schema.waitingDoneDeliveries).values({
          operationId: waitingAnswerRecordedOperationIdSql(
            args.operation_id,
          ),
          itemId: args.item_id,
          requestId: args.request_id,
          status: "pending",
          attempts: 0,
          lastError: null,
          claimToken: null,
          claimedAt: null,
          createdAt: now,
          updatedAt: now,
        }),
        db
          .update(schema.subtasks)
          .set({ done: 1, updatedAt: now, contentUpdatedAt: now })
          .where(
            and(
              waitingAnswerRecordedExists(args.operation_id),
              sql`${schema.subtasks.id} IN (
                SELECT j.value FROM ${schema.waitingOperations} o,
                  json_each(o.completed_subtask_ids) j
                WHERE o.operation_id = ${args.operation_id}
              )`,
            ),
          ),
        consumeUpdate,
        db
          .update(schema.items)
          .set({
            status: "対応待ち",
            waitingRequestId: sql<string>`COALESCE(
              (SELECT request_id FROM ${schema.waitingRequests}
               WHERE item_id = ${args.item_id} AND state = 'open'
               ORDER BY published_at IS NULL, created_at DESC, id DESC LIMIT 1),
              ${newWaitingRequestId()}
            )`,
            updatedAt: now,
            contentUpdatedAt: now,
          })
          .where(
            and(
              eq(schema.items.id, args.item_id),
              isNull(schema.items.status),
              sql`EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0)`,
              sql`NOT EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0 AND (waiting_role IS NULL OR waiting_role <> 'confirmation'))`,
            ),
          ),
        ...(mode === "standalone"
          ? [
              db
                .delete(schema.waitingQueueHolds)
                .where(
                  and(
                    eq(schema.waitingQueueHolds.itemId, args.item_id),
                    sql`EXISTS (SELECT 1 FROM ${schema.items} WHERE id = ${args.item_id} AND status = '対応待ち')`,
                    sql`NOT EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0)`,
                    sql`NOT EXISTS (SELECT 1 FROM ${schema.waitingRequests} WHERE item_id = ${args.item_id} AND state = 'open')`,
                  ),
                ),
              db
                .update(schema.items)
                .set({
                  status: null,
                  waitingRequestId: null,
                  updatedAt: now,
                  contentUpdatedAt: now,
                })
                .where(
                  and(
                    eq(schema.items.id, args.item_id),
                    eq(schema.items.status, "対応待ち"),
                    sql`NOT EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0)`,
                    sql`NOT EXISTS (SELECT 1 FROM ${schema.waitingRequests} WHERE item_id = ${args.item_id} AND state = 'open')`,
                  ),
                ),
              db
                .update(schema.items)
                .set({
                  waitingRequestId: sql<string>`${newWaitingRequestId()}`,
                  updatedAt: now,
                  contentUpdatedAt: now,
                })
                .where(
                  and(
                    eq(schema.items.id, args.item_id),
                    eq(schema.items.status, "対応待ち"),
                    sql`EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0)`,
                    sql`NOT EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0 AND (waiting_role IS NULL OR waiting_role <> 'confirmation'))`,
                    sql`NOT EXISTS (SELECT 1 FROM ${schema.waitingRequests} WHERE item_id = ${args.item_id} AND state = 'open')`,
                  ),
                ),
              db
                .update(schema.items)
                .set({
                  status: null,
                  waitingRequestId: null,
                  updatedAt: now,
                  contentUpdatedAt: now,
                })
                .where(
                  and(
                    eq(schema.items.id, args.item_id),
                    eq(schema.items.status, "対応待ち"),
                    sql`EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0 AND (waiting_role IS NULL OR waiting_role <> 'confirmation'))`,
                  ),
                ),
            ]
          : []),
        db
          .update(schema.waitingRequests)
          .set({
            instruction: sql<string>`CASE
              WHEN (SELECT COUNT(*) FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0 AND waiting_role = 'confirmation') > 1
              THEN '確認が' || (SELECT COUNT(*) FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0 AND waiting_role = 'confirmation') || '件あります（「済み」は全件まとめての回答になります）：' ||
                (SELECT group_concat(t.title, '／') FROM (SELECT title FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0 AND waiting_role = 'confirmation' ORDER BY sort_order ASC, id ASC) AS t)
              ELSE (SELECT title FROM ${schema.subtasks} WHERE item_id = ${args.item_id} AND done = 0 AND waiting_role = 'confirmation' ORDER BY sort_order ASC, id ASC LIMIT 1)
            END`,
            instructionAuto: 1,
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.waitingRequests.itemId, args.item_id),
              eq(schema.waitingRequests.state, "open"),
              sql`(${schema.waitingRequests.instruction} IS NULL OR ${schema.waitingRequests.instruction} = '')`,
              isNull(schema.waitingRequests.targetSubtaskId),
              sql`(${schema.waitingRequests.answerMode} IS NULL OR ${schema.waitingRequests.answerMode} <> 'standalone')`,
              sql`${schema.waitingRequests.id} > COALESCE((SELECT max_request_row_id FROM ${schema.waitingRequestModeInventoryScope} WHERE id = 1), 0)`,
            ),
          ),
        db
          .update(schema.waitingOperations)
          .set({
            resultStatus: sql<string | null>`(SELECT status FROM ${schema.items} WHERE id = ${args.item_id})`,
            resultStatusRecorded: 1,
          })
          .where(eq(schema.waitingOperations.operationId, args.operation_id)),
      ];
      let recordedIds: string | null | undefined;
      try {
        const results = await runWaitingBatch(ctx, statements);
        // 先頭は回答保存の UPDATE、2番目が応答記録の INSERT。
        recordedIds = (results[1] as Array<{ completedSubtaskIds: string | null }> | undefined)
          ?.[0]?.completedSubtaskIds;
      } catch (e) {
        const raced = await replayIfRecorded();
        if (raced) return raced;
        const reloaded = await loadAnswerableWaitingRequest(
          ctx,
          "answerWaitingRequest",
          args.item_id,
          args.request_id,
          args.target_version,
        );
        if (reloaded.mode !== mode) {
          throw new Error(
            `answerWaitingRequest: 応答方式が個別判定で「${reloaded.mode}」に変更されたため、旧方式（${mode}）のままでは確定しませんでした。状態は変更していません。最新の方式で応答し直してください`,
          );
        }
        throw e;
      }
      ctx.invalidateQueries();
      const notifyWorker = async () => {
        try {
          const [delivery] = await db
            .select({ id: schema.waitingDoneDeliveries.id })
            .from(schema.waitingDoneDeliveries)
            .where(eq(schema.waitingDoneDeliveries.operationId, args.operation_id))
            .limit(1);
          if (!delivery) return;
          await ctx.agent.spawnTask(
            `進捗ボードの対応待ち item ${args.item_id} で構造化質問への回答が確定した。listPendingWaitingDone({delivery_id: ${delivery.id}}) で処理可能な行を取得し、その操作IDを値として claimWaitingDoneDeliveries に渡す。claim を取得できた行だけ処理する。回答内容は getItemWaitingState の answered_questions / answered_answers（または operation_comment）で読み取る。案件の現在の状態と確認依頼を照合し、新しい依頼や後続の編集があれば優先する。resolveWaitingDoneDeliveries に結果と取得したトークンを渡す。`,
            {
              dedupeKey: `waiting-done:${args.operation_id}`,
              expectsAction: "resolveWaitingDoneDeliveries",
            },
          );
        } catch {
          // 回答は確定済み。台帳に残る行はフック側から拾い直せる。
        }
      };
      await Promise.all([notifyWorker(), refreshPrioritySnapshot(ctx)]);
      if (recordedIds === undefined) {
        const operation = await findWaitingOperation(ctx, args.operation_id);
        if (!operation) throw new Error("answerWaitingRequest: 確定した応答記録を読み取れませんでした");
        recordedIds = operation.completedSubtaskIds;
      }
      const [settledOp] = await db
        .select({
          resultStatus: schema.waitingOperations.resultStatus,
          resultStatusRecorded:
            schema.waitingOperations.resultStatusRecorded,
        })
        .from(schema.waitingOperations)
        .where(eq(schema.waitingOperations.operationId, args.operation_id))
        .limit(1);
      let settledStatus: z.infer<typeof statusEnum> | null = null;
      if (settledOp?.resultStatusRecorded === 1) {
        settledStatus = settledOp.resultStatus as
          | z.infer<typeof statusEnum>
          | null;
      } else {
        const [finalRow] = await db
          .select({ status: schema.items.status })
          .from(schema.items)
          .where(eq(schema.items.id, args.item_id))
          .limit(1);
        settledStatus = finalRow?.status ?? null;
      }
      return {
        ok: true,
        completed_subtask_ids: parseCompletedSubtaskIds(recordedIds),
        status: settledStatus,
        already_recorded: false,
      };
    },
  }),

  requestWaitingRedo: defineAction({
    description:
      "Records the user's redo request (「やり直し」 button on the 対応待ち tab) for an item: the comment is required (blank is rejected), no subtask is touched, and the item's status returns to null (キュー内) so the card leaves the 対応待ち tab just like 「済み」. The comment is appended as a 【対応待ち・やり直し】 line to the item's status_note (状態メモ), NOT to the report (2026-11-18 instruction: the user's own actions do not belong in the report tab; the agent reads the redo request back from the status note). 確認依頼ID方式 (2026-11-18): the call MUST present the item's current request id as `request_id` AND a client-issued `operation_id` (one per user attempt) — both are required. The request id is matched on read AND at write time: the consume UPDATE and the operation-record insert commit in ONE DB batch, the insert taking its operation_id from a scalar subquery that yields NULL when the presented request is no longer the item's current one (rolling the whole batch back, release included), so a redo addressed to an older request fails and changes nothing, even if the request was swapped between the read and the write. `operation_id` makes the call idempotent: a resend with the same operation_id replays already_recorded=true without appending a duplicate (lookup afterwards via getItemWaitingState with the same operation_id). There is NO record-less success path: success requires a waiting_operations row for the presented operation_id — an identical line in status_note no longer counts as proof — and an operation_id already recorded for a different item, kind or request is an error, never a success. Replay also matches the comment (2026-11-18 round-3 fix): a resend with the same operation_id but a DIFFERENT comment is an error, not a success, and the note append is computed SQL-side from the note as it stands at write time, so a note edit that landed after the read (under the same request) is never overwritten by the append. The append's necessity is decided by that same SQL expression against the write-time note — there is NO pre-read duplicate check that could skip the append (2026-11-18 round-4 fix): if the identical line was deleted by another operation after the read, the write-time check re-appends it, so the operation record and the note can never disagree. SUBTASK 611 (2026-11-20): the same batch also creates the hand-off row in waiting_redo_deliveries (carrying the comment), and after the commit a worker is notified immediately (spawnTask, dedupeKey=waiting-redo:<operation_id>, expectsAction=resolveWaitingRedoDeliveries); the 30-second hook also picks the row up from the priority snapshot (pending_waiting_redo) and a 5-minute recheck re-reads the ledger via listPendingWaitingRedo — the same three-layer hand-off as 「済み」. ITEM 178 STEP 1 (2026-11-21): the request's lifecycle record (waiting_requests) is resolved in this same batch via the trigger on the waiting_operations insert (resolved with this operation's id and kind=redo), so a resolved request leaves the confirmation-card display set. SUBTASK 640 (2026-11-20): 対応待ちのキュー出し入れは migration 0040 の DB トリガーで確定する — entering 対応待ち removes the item's rank (saved in waiting_queue_holds with the request id, the held rank and the neighbouring item ids) unless an open subtask that can proceed without the answer remains (waiting_role is not 'confirmation'; unset counts as proceedable); leaving 対応待ち (including via markWaitingDone / requestWaitingRedo) restores the held position in the same write, preferring the saved neighbours' relative order; completing deletes the hold and the completion rank-clear applies; 対応待ち→結果待ち keeps the hold (引き継ぎ). SUBTASK 975 (2026-11-22, 対応待ち判定リファイン実装2): same request-ID + target-version matching as markWaitingDone — a standalone request on an in-progress item can be answered too. The comment is appended to status_note as before, but a standalone item keeps its status and rank. SUBTASK 1067 (2026-11-22): a replay compares the presented target version against waiting_operations.target_version recorded when the response was confirmed, not the request row's current version (pre-2026-11-22 records fall back to the request row). SUBTASK 1071 (2026-11-22): same version-recorded flag as markWaitingDone — a replay compares against the record when target_version_recorded is 1, with a recorded NULL treated as a definite 'no version'; only unrecorded pre-2026-11-22 records fall back to the request row. SUBTASK 1294 (2026-11-23, Codex先生の再々々々々々レビュー指摘1・高）: the write-time guard also pins the request's answer_mode to the mode the batch was built for (same as markWaitingDone) — an individual judgment landing between the read and the commit fails the redo visibly as a mode change, and a retry uses the judged mode.",
    request: z.object({
      item_id: z.number().int().positive(),
      comment: z.string(),
      request_id: z.string().min(1),
      // 対象版（対応待ち判定リファイン実装2、subtask 975）：カードに
      // 表示された版をそのまま送る。従来経路の依頼は null。サーバーは
      // 依頼レコードの版と一致するときだけ応答を受け付ける。
      target_version: z.string().nullable(),
      operation_id: z.string().min(1),
      // 本人が画面を開いた時点で見た依頼文（item 139 subtask
      // 1324、高1）：「済み」と同じ照合。任意で、渡された場合
      // だけ現在の文面と照合する。
      presented_instruction: z.string().nullable().optional(),
      // 本人が見た応答範囲（item 139 subtask 1328）：「済み」
      // と同じく、見た時点の方式・対象を照合する（やり直しは
      // サブタスクを完了させないため対象集合は照合しない）。
      presented_answer_mode: z
        .enum(["legacy", "standalone"])
        .nullable()
        .optional(),
      presented_target_subtask_id: z.number().int().positive().nullable().optional(),
      // 本人が画面を開いた時点で見た単独依頼の対象タイトル
      // （item 139 subtask 1332、高3）：対象の改題は対象IDの
      // 照合では検出できないため、読み取り時点と書き込み時点
      // の両方で照合する。省略時は照合しない（後方互換）。
      presented_target_title: z.string().nullable().optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      already_recorded: z.boolean(),
    }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(
      ctx,
      args,
    ): Promise<{ ok: true; already_recorded: boolean }> {
      const comment = args.comment.trim();
      if (!comment) {
        throw new Error("requestWaitingRedo: comment must not be empty");
      }
      const db = ctx.db<typeof schema>();
      // 操作IDの再生：同じ操作IDの再送は記録済みとして返し、二重に
      // 追記しない（タイムアウト後のリトライ対策）。記録が別の
      // 案件・別の種類・別の確認依頼に使われていたらエラーにする。
      const replayIfRecorded = async (): Promise<{
        ok: true;
        already_recorded: boolean;
      } | null> => {
        const op = await findWaitingOperation(ctx, args.operation_id);
        if (!op) return null;
        if (
          op.itemId !== args.item_id ||
          op.kind !== "redo" ||
          op.requestId !== args.request_id
        ) {
          throw new Error(
            "requestWaitingRedo: operation_id は別の応答に使われています",
          );
        }
        // 再送のコメント照合（2026-11-18、Codex先生のレビュー第3
        // ラウンド指摘3(a)）：同じ操作IDでも、記録済みコメントと
        // 今回の正規化済みコメントが違う再送は成功として扱わない
        // （別のコメントが黙って握り潰され、記録もされないまま
        // 「済んだこと」になるのを防ぐ）。
        if ((op.comment ?? null) !== comment) {
          throw new Error(
            "requestWaitingRedo: operation_id は別のコメントで記録されています（再送のコメントが記録と一致しないため、成功として扱いません）",
          );
        }
        // 対象版の照合（subtask 975、1067 で記録時の版へ変更、1071 で
        // 記録済みフラグを追加）：「済み」と同じく、同じ操作IDの再送でも
        // 提示された対象版が応答を確定した時点の版と違う場合は、別の
        // カードからの流用としてエラーにする。版を記録済みかどうかは
        // waiting_operations.target_version_recorded で区別し、記録済み
        // なら NULL も「版なし」の確定値として照合する。
        await assertWaitingOperationTargetVersion(
          ctx,
          "requestWaitingRedo",
          op,
          args.target_version,
        );
        return { ok: true, already_recorded: true };
      };
      const replayed = await replayIfRecorded();
      if (replayed) return replayed;
      // 照合（subtask 975）：依頼ID＋対象版で、open かつ掲載済みの
      // 依頼だけが応答できる。従来経路は mode "legacy"、単独依頼は
      // mode "standalone"。不一致はここで失敗し、何も変えない。
      // subtask 1328：本人が見た応答範囲（方式・対象）も照合する。
      const presentedScope: PresentedAnswerScope = {
        answerMode: args.presented_answer_mode,
        targetSubtaskId: args.presented_target_subtask_id,
        targetTitle: args.presented_target_title,
      };
      let mode: WaitingAnswerMode;
      try {
        ({ mode } = await loadAnswerableWaitingRequest(
          ctx,
          "requestWaitingRedo",
          args.item_id,
          args.request_id,
          args.target_version,
          args.presented_instruction,
          presentedScope,
        ));
      } catch (e) {
        // A concurrent copy can commit after the first operation lookup and
        // before this read. Replay the receipt before declaring failure.
        const raced = await replayIfRecorded();
        if (raced) return raced;
        throw e;
      }

      const now = new Date();
      const line = `【対応待ち・やり直し】本人がやり直しを依頼（${tokyoNowLabel(now)}）：${comment}`;
      // メモ追記の要否は事前読み取りでは判定しない（2026-11-18、
      // Codex先生のレビュー第4ラウンド指摘3）：読み取り時点で
      // 同一行があっても、その後（書き込みまでの間）に別操作が
      // その行を削除すると、応答記録だけが残ってメモに行が無い
      // 不整合になる。追記の要否は下の消費 UPDATE の CASE 式が
      // 書き込み時点の現在のメモを見て決める。
      // 原子的な消費（2026-11-18、Codex先生の追加レビュー指摘
      // 1、subtask 975 で照合対象を waiting_requests へ一般化）：
      // 消費 UPDATE と応答記録の挿入を単一の DB バッチで確定させる。
      // 応答記録の operation_id は、現在の依頼（open かつ掲載済みで
      // 対象版が一致）が存在する場合にだけ非 NULL になる標量副問い
      // 合わせで与えるため、依頼が差し替わっていれば挿入が NOT NULL
      // 制約で失敗し、消費もろともバッチ全体が巻き戻る（「対応待ち
      // だけ消えて記録がない」状態は作らない）。消費 UPDATE は最後に
      // 置く。従来経路はステータス＋依頼IDの条件付き、単独依頼は応答
      // 記録の存在を条件にし、案件のステータスは変えない。
      const guardSql = waitingAnswerGuardSql(
        args.operation_id,
        args.item_id,
        args.request_id,
        args.target_version,
        mode,
        args.presented_instruction,
        // 応答範囲の書き込み時点照合（subtask 1328）：単独依頼
        // は見た対象を固定する。subtask 1332（高3）：対象タイ
        // トルも固定する。
        mode === "standalone"
          ? {
              targetSubtaskId: args.presented_target_subtask_id,
              targetTitle: args.presented_target_title,
            }
          : undefined,
      );
      // メモ追記の CASE 式（書き込み時点のメモに対して判定する。以下
      // の消費 UPDATE 2種で共通）。メモ追記は書き込み時点のメモへ
      // SQL 側で連結する（指摘3(b)＋第4ラウンド指摘3）：読み取り時点の
      // メモ全体を書き戻す形だと、同じ依頼のまま別操作で更新された
      // メモを上書きしてしまうし、事前読み取りで「同一行があるから
      // 追記自体を省く」と、その後に行が削除された場合に応答記録と
      // メモが食い違う。追記の規則（末尾の空白を落として改行でつなぐ／
      // メモが空なら行そのもの／同一行が書き込み時点のメモに既にあれば
      // 追記しない）は、常にこの CASE 式が書き込み時点のメモに対して判定する。
      const statusNoteAppend = sql<string>`CASE WHEN instr(COALESCE(${schema.items.statusNote}, ''), ${line}) > 0 THEN ${schema.items.statusNote} WHEN COALESCE(RTRIM(${schema.items.statusNote}, ' ' || char(9) || char(10) || char(13)), '') = '' THEN ${line} ELSE RTRIM(${schema.items.statusNote}, ' ' || char(9) || char(10) || char(13)) || char(10) || ${line} END`;
      // 消費 UPDATE（subtask 975）：従来経路は従来どおり対応待ちの
      // 解除（ステータスをキュー内へ、waiting_request_id を破棄）。
      // 単独依頼は案件のステータスを変えない（キューに残る）。
      // ただし subtask 1267 から、単独依頼を引き継いで対応待ちに
      // いる案件へのやり直しは、後続文でキューへ戻す（下の
      // statements 内の UPDATE。応答方式を依頼レコードで保持する
      // ようになったため、legacy 判定で解除されなくなり、そのまま
      // では「対応待ちにいるのに open な依頼が無い」状態になる。
      // やり直しは「直してほしい」ため、従来経路と同じくキューへ
      // 戻すのが筋。順位の復帰は migration 0040 のトリガーが同じ
      // 書き込みの中で行う）。
      const consumeUpdate =
        mode === "legacy"
          ? db
              .update(schema.items)
              .set({
                // 「済み」と同じく、応答が済んだ案件は対応待ちタブに
                // 残さない（2026-11-18 本人指示）。やり直しの内容は
                // status_note の記録行でエージェントが読み返す
                // （report には書かない）。依頼IDは消費して破棄する。
                status: null,
                waitingRequestId: null,
                statusNote: statusNoteAppend,
                updatedAt: now,
                contentUpdatedAt: now,
              })
              .where(
                and(
                  eq(schema.items.id, args.item_id),
                  eq(schema.items.status, "対応待ち"),
                  eq(schema.items.waitingRequestId, args.request_id),
                ),
              )
          : db
              .update(schema.items)
              .set({
                // 単独依頼の「やり直し」：コメントの記録行だけを追記し、
                // 案件のステータス・順位には触らない（キューに残る）。
                statusNote: statusNoteAppend,
                updatedAt: now,
                contentUpdatedAt: now,
              })
              .where(
                and(
                  eq(schema.items.id, args.item_id),
                  waitingAnswerRecordedExists(args.operation_id),
                ),
              );
      const statements: BatchItem<"sqlite">[] = [
        db.insert(schema.waitingOperations).values({
          operationId: guardSql,
          itemId: args.item_id,
          requestId: args.request_id,
          // 応答を確定した時点の対象版（subtask 1067）：再送の照合は
          // この記録で行う。targetVersionRecorded は subtask 1071
          // から 1 で記録する（NULL も「版なし」の確定値）。
          targetVersion: args.target_version ?? null,
          targetVersionRecorded: 1,
          kind: "redo",
          comment,
          completedSubtaskIds: null,
          createdAt: now,
        }),
        // 「やり直し」の後続処理への受け渡し行（item 139 subtask
        // 611）。「済」の waiting_done_deliveries と対称で、応答記録と
        // 同じバッチで pending を作るので、「やり直し」の確定と受け
        // 渡しの作成が片方だけ残ることはない。operation_id は先行文
        // の応答記録の存在で与える（waitingAnswerGuardSql をここで
        // 使うと、挿入時のトリガーで依頼が resolved になった後なの
        // で NULL になってしまう）。応答記録が無ければ NULL になっ
        // てバッチ全体が巻き戻る。コメントも台帳行に持たせ、ワーカー
        // が内容ごと即座に受け取れるようにする。
        db.insert(schema.waitingRedoDeliveries).values({
          operationId: waitingAnswerRecordedOperationIdSql(
            args.operation_id,
          ),
          itemId: args.item_id,
          requestId: args.request_id,
          comment,
          status: "pending",
          attempts: 0,
          lastError: null,
          claimToken: null,
          claimedAt: null,
          createdAt: now,
          updatedAt: now,
        }),
        consumeUpdate,
        // 単独依頼への「やり直し」で、対応待ちにいる案件の後始末
        // （item 139 subtask 1267、再レビュー指摘1・高に伴う対称
        // 対応）：単独依頼を引き継いで対応待ちにいる案件へのやり
        // 直しは、応答方式が standalone のため消費 UPDATE では
        // ステータスが変わらない。そのままでは「対応待ちにいるの
        // に open な依頼が無い」状態になるため、従来経路と同じく
        // キューへ戻す。通常の単独依頼（ステータス null の案件）
        // では発火しない。
        ...(mode === "standalone"
          ? [
              db
                .update(schema.items)
                .set({
                  status: null,
                  waitingRequestId: null,
                  updatedAt: now,
                  contentUpdatedAt: now,
                })
                .where(
                  and(
                    eq(schema.items.id, args.item_id),
                    eq(schema.items.status, "対応待ち"),
                  ),
                ),
            ]
          : []),
      ];
      try {
        await runWaitingBatch(ctx, statements);
      } catch (e) {
        // 同じ操作IDの並行した初回が先に記録していた場合は、
        // その記録を再生して成功にする。
        const raced = await replayIfRecorded();
        if (raced) return raced;
        // 依頼が書き込み時点で既に差し替わっていた場合は依頼
        // 不一致として失敗させる（バッチは巻き戻っているので
        // 消費も記録も確定していない）。判定は読み取り時と同じ照合
        // （依頼ID＋対象版）で読み直す。
        const reloaded = await loadAnswerableWaitingRequest(
          ctx,
          "requestWaitingRedo",
          args.item_id,
          args.request_id,
          args.target_version,
          args.presented_instruction,
          presentedScope,
        );
        // 「済み」と同じく、応答方式が読み取りの後に個別判定で
        // 変更されていた場合は方式変更として明確に失敗させる
        // （subtask 1294）。応答し直せば判定後の方式が使われる。
        if (reloaded.mode !== mode) {
          throw new Error(
            `requestWaitingRedo: 応答方式が個別判定で「${reloaded.mode}」に変更されたため、旧方式（${mode}）のままでは確定しませんでした。状態は変更していません。最新の方式で応答し直してください`,
          );
        }
        throw e;
      }
      ctx.invalidateQueries();
      const notifyWorker = async () => {
        try {
          // 起動メッセージでは外部入力の操作IDを展開せず、台帳の行IDを使う。
          const [delivery] = await db
            .select({ id: schema.waitingRedoDeliveries.id })
            .from(schema.waitingRedoDeliveries)
            .where(eq(schema.waitingRedoDeliveries.operationId, args.operation_id))
            .limit(1);
          if (!delivery) return;
          await ctx.agent.spawnTask(
            `進捗ボードの対応待ち item ${args.item_id} で「やり直し」が確定した。listPendingWaitingRedo({delivery_id: ${delivery.id}}) で処理可能な行を取得し、その操作IDを値として claimWaitingRedoDeliveries に渡す。claim を取得できた行だけ処理する。台帳行の comment が本人のやり直し内容なので、その内容に沿って修正作業を開始する。案件の現在の状態と確認依頼を照合し、新しい依頼や後続の編集があれば優先する。再取得では部分処理済みの可能性があるため、着手済みの作業を重ねて開始しない。resolveWaitingRedoDeliveries に結果と取得したトークンを渡す。`,
            {
              dedupeKey: `waiting-redo:${args.operation_id}`,
              expectsAction: "resolveWaitingRedoDeliveries",
            },
          );
        } catch {
          // 「やり直し」は確定済み。台帳に残る行はフック側から拾い直せる。
        }
      };
      // 通知はホストファイルへの書き出し完了を待たずに開始する。
      await Promise.all([notifyWorker(), refreshPrioritySnapshot(ctx)]);
      // 初回の消費が今確定したので already_recorded は false。
      // メモへの追記が書き込み時点で不要だった（同一行が既に
      // あった）場合も、記録はこの呼び出しで作られた初回分で
      // あることに変わりはない（指摘3）。
      return { ok: true, already_recorded: false };
    },
  }),

  // チャット経由の回答で対応待ちを解決する（item 139 subtask
  // 2337、2026-12-05）。本人の希望（2026-11-19 本人確認事項）：
  // 対応待ちの「済」「やり直し」は、ボードのボタンからでも
  // チャットからでも、どちらの経路で回答しても対応待ちから
  // 外れる形にしたい。しかし markWaitingDone／requestWaitingRedo
  // は、依頼ID＋対象版＋クライアント発行の操作IDの提示を前提に
  // 組まれており、チャットで本人が答えただけではメイン側から
  // 依頼を閉じられなかった（item 297 で実測：本人がチャットで
  // 回答しても依頼が対応待ちに残り続けた）。
  // このアクションはチャット経路の入口で、次の形で既存の応答
  // バッチへそのまま委譲する（解決処理そのものは複製しない）：
  // - 対象の依頼はサーバー側で特定する。request_id の指定があ
  //   ればその依頼だけを対象にし、別案件の依頼なら失敗する
  //   （誤適用防止）。省略時は案件の open な依頼を使う。
  // - 操作IDは、呼び出し側（メイン）が渡せばそれを使い（同じ
  //   チャット回答の再送が同じIDで再生になる）、省略時はサー
  //   バーが `chat-<uuid>` を発行する。発行した操作IDは応答記
  //   録（waiting_operations）にそのまま残るため、チャット経
  //   由の解決だと後から判別できる。
  // - 解決は markWaitingDone／requestWaitingRedo のハンドラを
  //   そのまま呼ぶ。依頼レコードの resolved 化（応答記録の挿
  //   入時トリガー）、確認サブタスクの完了、案件のステータス
  //   復帰、種別とコメントの記録、受け渡し台帳の作成とワー
  //   カー通知まで、ボードタップ時と完全に同じ処理を通る。
  //   提示スナップショット（presented_*）は渡さない（チャット
  //   には「開いた画面」の概念が無く、照合は依頼ID＋対象版を
  //   サーバー側の現在値でそろえることで足りる）。
  // - 二重解決は冪等に捌く：対象の依頼が既に resolved なら
  //   （ボードタップ・先行するチャット回答のいずれでも）、失敗
  //   にせず already_resolved=true で記録済みの種別・操作ID・
  //   完了サブタスクを返す。ただし記録済みの種別とチャット回
  //   答の種別が食い違う場合は、冪等成功に丸めず競合エラーと
  //   して失敗させる（あいすたんレビュー指摘1、2026-12-05）。
  //   同じ operation_id のリプレイでも例外にしない：委譲先2
  //   ハンドラの再生規則は、記録済み操作の種別が違う再送を
  //   「operation_id は別の応答に使われています」の誤用エ
  //   ラーにする設計であり（再レビュー低コメント1で実コード
  //   確認）、種別不一致は操作IDの一致・不一致によらず常に競
  //   合として失敗させる。委譲先の呼び出しが競合で失敗した場
  //   合の変換も、
  //   委譲先が「競合／既解決」を示すエラー（loadAnswerable-
  //   WaitingRequest の「既に応答済みです」）を返し、かつ再読
  //   みで依頼が resolved になっている場合だけに限る（指摘
  //   2）。それ以外の例外（版不一致・未掲載・方式変更・生の制
  //   約エラー等）は、依頼が resolved になっていても握りつぶ
  //   さずそのまま投げる。
  // - 呼び出し側が見た対象版（expected_target_version）を渡せ
  //   る。渡された場合は対象依頼の現在の対象版と照合し、一
  //   致しなければ失敗する（裏で版が差し替わった依頼を、見て
  //   いない版のつもりで解決しない。指摘3）。照合は対象の特
  //   定直後だけでなく、既解決・再生の結果を返す
  //   alreadyResolvedResult の中でも行うため、operation_id
  //   の先行確認や catch の変換から返る経路でも素通りしない
  //   （再レビュー低コメント2）。
  // - operation_id が指定された場合は、対象依頼の特定より前
  //   に応答記録を先に確認する（指摘5）。その操作が既に解決
  //   済みの依頼にひもづいていれば、その記録済みの結果を返
  //   す（古い操作IDを、新しく発行された open な依頼へぶつけ
  //   ない）。
  // - 解決済みレコードの不整合（解決操作IDが無い、応答記録
  //   が見つからない）は、空文字や既定種別へのフォールバッ
  //   クで隠さず明示エラーにする（指摘4）。返却値の status
  //   と完了サブタスクは、初回・既解決のどちらの経路でも応
  //   答記録から同じ規則で組み立てる（「済み」は委譲先が初
  //   回に確定した値を直接返すため、その記録と一致する）。
  // - 「やり直し」は本人の回答文（comment）が必須（委譲先と
  //   同じ規則）。「済み」の comment は任意で、本人のチャッ
  //   ト回答の文面をそのまま渡せば応答記録のコメントに残る。
  resolveWaitingFromChat: defineAction({
    description:
      "Resolves a waiting request from the user's chat answer (item 139 subtask 2337): the agent records that the user answered this request in chat with 「済み」 (kind=done) or 「やり直し」 (kind=redo, comment required — the user's own words). The target request is identified server-side (the item's open request, or the exact request_id when given — a request belonging to another item is rejected), an operation id is minted server-side (`chat-<uuid>`, or the caller-supplied one so a re-sent chat answer replays), and the resolution runs through the exact same handlers as the board buttons (markWaitingDone / requestWaitingRedo): the request record resolves via the operation-insert trigger, confirmation subtasks complete, the item's status is restored, the kind and comment are recorded, and the hand-off delivery row wakes the worker — nothing about the board-tap path changes. Idempotent: when the request is already resolved with the SAME recorded kind, the call succeeds with already_resolved=true and returns the recorded kind / operation id / completed subtasks instead of failing; a recorded kind that differs from the requested kind always fails as an explicit conflict — including when the call replays the very operation that resolved it (same operation_id), matching the delegated handlers' own replay rule, which errors on a kind-mismatched reuse of an operation id (「operation_id は別の応答に使われています」). When the caller passes expected_target_version it must match the target request's current target version or the call fails without changing anything — the check also runs on the already-resolved and recorded-replay return paths, not only when identifying the target. A delegated-handler failure is converted to the already-resolved result only when the delegated handler reported the request as already answered AND the request re-reads as resolved; every other failure (version swap, unpublished, mode change, raw constraint errors) is rethrown unchanged. Unpublished requests and other genuine mismatches still fail with the delegated handler's error.",
    request: z.object({
      item_id: z.number().int().positive(),
      kind: z.enum(["done", "redo"]),
      // 本人のチャット回答の文面。「やり直し」では必須（空・空白
      // だけは不可）。「済み」では任意で、応答記録のコメントに
      // そのまま残る。
      comment: z.string().nullable().optional(),
      // 対象の確認依頼ID。省略時は案件の open な依頼を使う。指
      // 定した場合はその依頼だけが対象で、別案件の依頼IDは失敗
      // する。
      request_id: z.string().min(1).nullable().optional(),
      // 呼び出し側が発行する操作ID。同じチャット回答の再送では
      // 同じIDを渡すこと（応答記録の再生になる）。省略時はサー
      // バーが `chat-<uuid>` を発行する。
      operation_id: z.string().min(1).nullable().optional(),
      // 呼び出し側が見た対象版（任意）。渡された場合は、対象依
      // 頼の現在の対象版と一致しなければ失敗し、状態は変更し
      // ない。既解決・再生の返却でも照合する。省略時は照合し
      // ない。
      expected_target_version: z.string().nullable().optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      // 解決に使われた操作ID（already_resolved の場合は先に記
      // 録された応答の操作ID）。
      operation_id: z.string(),
      request_id: z.string(),
      // 同じ操作IDの再送を再生した場合は true。
      already_recorded: z.boolean(),
      // 呼び出し時点で依頼が既に解決済みだった場合は true。
      already_resolved: z.boolean(),
      // 実際に記録されている解決の種別。
      resolved_kind: z.enum(["done", "redo"]),
      // 「済み」で確定した案件ステータス（それ以外は null）。
      status: statusEnum.nullable(),
      completed_subtask_ids: z.array(z.number()),
    }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: true;
      operation_id: string;
      request_id: string;
      already_recorded: boolean;
      already_resolved: boolean;
      resolved_kind: "done" | "redo";
      status: z.infer<typeof statusEnum> | null;
      completed_subtask_ids: number[];
    }> {
      const db = ctx.db<typeof schema>();
      const comment = args.comment?.trim() ? args.comment.trim() : null;
      // 記録済みの操作IDの流用を、種別・コメントの両方で先に検出する
      // （あいすたん指摘1・高、sub 2245 v2 の移植）：同じ操作IDの
      // 再送は記録済みの種別・コメントと照合し、食い違えば競合エ
      // ラーにする。コメントの不一致を素通りさせると、呼び出し側
      // が「記録された」と思ったコメントがサーバーに残らない。
      const assertRecordedReply = (operation: WaitingOperationRow) => {
        const sameOperation = args.operation_id === operation.operationId;
        if (operation.kind !== args.kind) {
          if (sameOperation) {
            throw new Error("resolveWaitingFromChat: operation_id は別の応答に使われています（異なる種別で応答済みです）");
          }
          throw new Error("resolveWaitingFromChat: この確認依頼は異なる種別で応答済みです");
        }
        if ((sameOperation || comment != null) && (operation.comment ?? null) !== comment) {
          if (sameOperation && comment == null) {
            throw new Error("resolveWaitingFromChat: operation_id の再送には記録済みのコメントを指定してください");
          }
          throw new Error(sameOperation
            ? "resolveWaitingFromChat: operation_id は別のコメントで記録されています"
            : "resolveWaitingFromChat: この確認依頼は応答済みで、今回のコメントは記録されませんでした");
        }
      };

      // 依頼の状態にかかわらず、既存の操作IDの流用を先に検出する。
      const recorded = args.operation_id
        ? await findWaitingOperation(ctx, args.operation_id)
        : undefined;
      if (recorded) {
        if (
          recorded.itemId !== args.item_id ||
          (args.request_id != null && args.request_id !== recorded.requestId)
        ) {
          throw new Error("resolveWaitingFromChat: operation_id は別の応答に使われています");
        }
        assertRecordedReply(recorded);
      }
      if (args.kind === "redo" && !comment) {
        throw new Error(
          "resolveWaitingFromChat: 「やり直し」には本人の回答文（comment）が必要です",
        );
      }
      const [item] = await db
        .select({ id: schema.items.id })
        .from(schema.items)
        .where(eq(schema.items.id, args.item_id))
        .limit(1);
      if (!item) {
        throw new Error(
          `resolveWaitingFromChat: item ${args.item_id} not found`,
        );
      }
      // 応答記録から返却値の status と完了サブタスクを組み立て
      // る共通規則（指摘4）：status は確定時に記録された値
      // （result_status_recorded=1 のときだけ。記録が無い応答
      // ＝「やり直し」等では null）、完了サブタスクは記録され
      // た completed_subtask_ids の解釈結果。初回・既解決のど
      // ちらの経路でもこの規則でそろえる。
      const recordedResultFields = (op: WaitingOperationRow) => ({
        status:
          op.resultStatusRecorded === 1
            ? (op.resultStatus as z.infer<typeof statusEnum> | null)
            : null,
        completed_subtask_ids: parseCompletedSubtaskIds(
          op.completedSubtaskIds,
        ),
      });
      // 既に解決済みの依頼への呼び出しを、失敗ではなく記録済み
      // の内容で返す形（ボードタップとの二重解決・チャット回答
      // の再送の両方を冪等に捌く）。ただし記録済みの種別と
      // チャット回答の種別が食い違う場合は競合エラーにする
      // （指摘1）。レコードの不整合は隠さず明示エラーにする
      // （指摘4）。
      const alreadyResolvedResult = async (row: WaitingRequestRow) => {
        // 対象版の照合は既解決の返却でも効かせる（再レビュー
        // 低コメント2）：operation_id の先行確認や catch の変
        // 換から呼ばれた場合も、対象特定直後の照合を通らない
        // ため、ここでも同じ照合を行う。呼び出し側が見た版と
        // 違う依頼の解決結果を、見た版への回答として誤認させ
        // ない。不一致なら失敗し、状態は変更しない。
        if (
          args.expected_target_version !== undefined &&
          (row.targetVersion ?? null) !==
            (args.expected_target_version ?? null)
        ) {
          throw new Error(
            "resolveWaitingFromChat: 対象版が確認依頼の現在の版と一致しません（見ていた版とは違う依頼のため失敗しました）。状態は変更しませんでした",
          );
        }
        if (!row.resolvedOperationId) {
          throw new Error(
            "resolveWaitingFromChat: 解決済みの確認依頼に解決操作IDが記録されていません（データ不整合）。状態は変更しませんでした",
          );
        }
        const op = await findWaitingOperation(ctx, row.resolvedOperationId);
        if (!op) {
          throw new Error(
            "resolveWaitingFromChat: 解決済みの確認依頼の応答記録が見つかりません（データ不整合）。状態は変更しませんでした",
          );
        }
        const recordedKind = row.resolvedKind ?? op.kind;
        // 種別不一致は、同じ operation_id のリプレイでも例外に
        // せず競合として失敗させる（再レビュー低コメント1）。
        // 委譲先2ハンドラの再生規則が根拠：markWaitingDone／
        // requestWaitingRedo はどちらもハンドラ冒頭で応答記録
        // を確認し、記録済み操作の種別が自ハンドラの種別と違
        // えば「operation_id は別の応答に使われています」の誤
        // 用エラーにする（稼働版 actions.ts の replayIfRecorded）。
        // 同じ操作ID・同じ種別の再送だけが再生として記録済み
        // の結果を返す。
        if (recordedKind !== args.kind) {
          throw new Error(
            `resolveWaitingFromChat: この確認依頼は既に「${recordedKind === "done" ? "済み" : "やり直し"}」で応答済みです。チャット回答の種別（${args.kind === "done" ? "済み" : "やり直し"}）とは一致しないため、成功として扱いません。状態は変更しませんでした`,
          );
        }
        // コメントの照合（あいすたん指摘1・高、sub 2245 v2 の移植）：
        // 種別だけでなく記録済みのコメントも照合する。同じ操作
        // IDの再送でコメントを変えても記録は書き換わらないため、
        // 食い違いは競合エラーにする（上の assertRecordedReply
        // と同じ規則）。
        assertRecordedReply(op);
        return {
          ok: true as const,
          operation_id: row.resolvedOperationId,
          request_id: row.requestId,
          already_recorded: true,
          already_resolved: true,
          resolved_kind: recordedKind,
          ...recordedResultFields(op),
        };
      };
      // operation_id が指定された場合は、対象依頼の特定より前
      // に応答記録を確認する（指摘5）：その操作が既に解決済み
      // の依頼にひもづいていれば、その結果を返す。案件に新し
      // い open な依頼が発行されていても、古い操作IDをそちら
      // へぶつけない。明示された request_id が記録と違う場合
      // はここでは返さず、通常の経路（委譲先の再生照合で失敗）
      // に委ねる。
      if (args.operation_id != null) {
        const recorded = await findWaitingOperation(ctx, args.operation_id);
        if (
          recorded &&
          recorded.itemId === args.item_id &&
          (args.request_id == null || args.request_id === recorded.requestId)
        ) {
          const [resolvedRow] = await db
            .select()
            .from(schema.waitingRequests)
            .where(eq(schema.waitingRequests.requestId, recorded.requestId))
            .limit(1);
          if (
            resolvedRow &&
            resolvedRow.state === "resolved" &&
            resolvedRow.resolvedOperationId === args.operation_id
          ) {
            return await alreadyResolvedResult(resolvedRow);
          }
        }
      }
      // 対象の依頼の特定：指定があればその依頼だけ（別案件のも
      // のは誤適用として失敗）。省略時は open な依頼を優先し、
      // 無ければ最新の依頼レコード（解決済みなら既解決として
      // 返す材料）を見る。
      let request: WaitingRequestRow | undefined;
      if (args.request_id != null) {
        const [row] = await db
          .select()
          .from(schema.waitingRequests)
          .where(eq(schema.waitingRequests.requestId, args.request_id))
          .limit(1);
        if (!row || row.itemId !== args.item_id) {
          throw new Error(
            "resolveWaitingFromChat: 指定された確認依頼がこの案件のものではありません。状態は変更しませんでした",
          );
        }
        request = row;
      } else {
        const [open] = await db
          .select()
          .from(schema.waitingRequests)
          .where(
            and(
              eq(schema.waitingRequests.itemId, args.item_id),
              eq(schema.waitingRequests.state, "open"),
            ),
          )
          .orderBy(desc(schema.waitingRequests.id))
          .limit(1);
        if (open) {
          request = open;
        } else {
          const [latest] = await db
            .select()
            .from(schema.waitingRequests)
            .where(eq(schema.waitingRequests.itemId, args.item_id))
            .orderBy(desc(schema.waitingRequests.id))
            .limit(1);
          request = latest;
        }
      }
      if (!request) {
        throw new Error(
          "resolveWaitingFromChat: この案件には確認依頼がありません。状態は変更しませんでした",
        );
      }
      // 対象版の照合（指摘3）：呼び出し側が見た版が渡された場
      // 合は、対象依頼の現在の版と一致しなければ失敗する。既
      // 解決の依頼でも照合する（見ていない版の依頼の解決結果
      // を、見た版への回答として誤認させない）。operation_id
      // の先行確認と catch の変換から alreadyResolvedResult
      // 経由で返す経路はこの照合を通らないため、同関数内でも
      // 同じ照合を行っている（再レビュー低コメント2）。
      if (
        args.expected_target_version !== undefined &&
        (request.targetVersion ?? null) !==
          (args.expected_target_version ?? null)
      ) {
        throw new Error(
          "resolveWaitingFromChat: 対象版が確認依頼の現在の版と一致しません（見ていた版とは違う依頼のため失敗しました）。状態は変更しませんでした",
        );
      }
      if (request.state === "resolved") {
        return await alreadyResolvedResult(request);
      }
      if (request.state !== "open") {
        throw new Error(
          `resolveWaitingFromChat: この確認依頼は応答なしに終了しています（${request.state}）。状態は変更しませんでした`,
        );
      }
      const operationId =
        args.operation_id ?? `chat-${crypto.randomUUID()}`;
      try {
        if (args.kind === "done") {
          const result = await Actions.markWaitingDone.handler(ctx, {
            item_id: args.item_id,
            request_id: request.requestId,
            target_version: request.targetVersion ?? null,
            operation_id: operationId,
            comment,
          });
          return {
            ok: true,
            operation_id: operationId,
            request_id: request.requestId,
            already_recorded: result.already_recorded,
            already_resolved: false,
            resolved_kind: "done",
            status: result.status,
            completed_subtask_ids: result.completed_subtask_ids,
          };
        }
        const result = await Actions.requestWaitingRedo.handler(ctx, {
          item_id: args.item_id,
          // 上の検証で「やり直し」の comment は非空が確定している。
          comment: comment!,
          request_id: request.requestId,
          target_version: request.targetVersion ?? null,
          operation_id: operationId,
        });
        // 返却値は応答記録から組み立てる（指摘4）：委譲先の返
        // 却は { ok, already_recorded } だけで status 等を持た
        // ないが、応答記録側では「やり直し」の操作は完了サブ
        // タスクを持たず（completed_subtask_ids は NULL）、
        // result_status も記録されないため、既解決経路の
        // recordedResultFields と同じ規則で null・[] になる。
        // ハードコードで固定せず記録から読むことで、将来の記
        // 録仕様の変更にも初回と既解決で同じ値が返る。
        const recordedOp = await findWaitingOperation(ctx, operationId);
        if (!recordedOp) {
          throw new Error(
            "resolveWaitingFromChat: 確定した応答記録を読み取れませんでした",
          );
        }
        return {
          ok: true,
          operation_id: operationId,
          request_id: request.requestId,
          already_recorded: result.already_recorded,
          already_resolved: false,
          resolved_kind: "redo",
          ...recordedResultFields(recordedOp),
        };
      } catch (e) {
        // 変換は「委譲先が競合／既解決を示すエラー」の場合だけ
        // に限る（指摘2）。委譲先2ハンドラの実コードで確認した
        // 限り、既解決の競合は loadAnswerableWaitingRequest の
        // 「この確認依頼は既に応答済みです」が文面の正であり
        // （依頼レコードの state 照合が版照合より前に走るため、
        // 解決済みの依頼では必ずこの文面になる。バッチ競合時
        // も、委譲先自身の catch が読み直してこの文面を投げ直
        // す）。この文面で、かつ再読みで依頼が resolved のとき
        // だけ既解決として返す。それ以外の例外（版不一致・未
        // 掲載・方式変更・操作IDの誤用・生の制約エラー等）は、
        // 依頼が resolved になっていても握りつぶさずそのまま
        // 投げる。
        if (
          e instanceof Error &&
          e.message.includes("この確認依頼は既に応答済みです")
        ) {
          const [current] = await db
            .select()
            .from(schema.waitingRequests)
            .where(eq(schema.waitingRequests.requestId, request.requestId))
            .limit(1);
          if (current && current.state === "resolved") {
            return await alreadyResolvedResult(current);
          }
        }
        throw e;
      }
    },
  }),

  // 「済み」「やり直し」応答の取り消し（item 139 subtask 1779、
  // 2026-11-29、本人指摘「一回済みかやり直し押したあと、押して
  // いない方を押し直せない」）：確定済みの応答を巻き戻し、確認
  // 依頼を未解決（open）へ戻す。応答の確定バッチ（markWaitingDone
  // ／requestWaitingRedo／answerWaitingRequest）の逆操作を、同じ
  // く1つの DB バッチで確定させる。取り消した後は、依頼が再び
  // 対応待ちに並び、本人が改めて（反対側でも）応答できる。
  // 取り消せる条件（すべて満たす場合だけ。1つでも欠ければ何も
  // 変えずに失敗する）：
  // - 応答記録（operation_id）がこの案件のものであること
  // - その応答で解決した依頼レコードが、いまも resolved のまま
  //   で、この操作で解決されたこと（resolved_operation_id 一致）
  // - その依頼が案件の最新の依頼レコードであること（再確認等の
  //   新しい依頼が発行済みの応答は取り消さない）
  // - 案件が応答後の状態のままであること（waiting_request_id が
  //   null で、ステータスが null または 完了）
  // - 後続処理の受け渡し台帳が未処理であること（pending／
  //   failed／失効した claim）。「済み」は処理済み（delivered）
  //   でも取り消せる（後続処理は状態の照合と resolve だけで、
  //   巻き戻しと矛盾する変更を台帳側に残さないため）。「やり直
  //   し」の処理済みは取り消せない：ワーカーが開始した修正サブ
  //   タスクと操作IDのひもづけが DB に無く、巻き戻し側から対象
  //   を特定できないため（開始済みの修正を止める場合はチャット
  //   で依頼してもらう）。claim が新しい（10分以内）場合は処理
  //   中として取り消さない。
  // バッチの文順と書き込み時点ガード（先行文の効果は後続文から
  // 見える。subtask 975 の流儀）：
  // 1. 受け渡し台帳の行を消す（状態条件つき）。先に消すことで、
  //    後続の文は「台帳が無いこと」を確定条件にできる。
  // 2. 依頼レコードを open へ戻す（resolved の3点セットと構造化
  //    質問の回答を消す）。台帳が残っていたら発火しない。
  // 3. 「済み」で完了した確認サブタスクを未完了へ戻す（応答記録
  //    の completed_subtask_ids が対象）。依頼が open に戻って
  //    いることと台帳が無いことが条件。
  // 4. 案件を応答前の状態へ戻す：従来方式は対応待ち＋依頼IDの
  //    復帰（順位の待避は migration 0040 の入場トリガーが同じ書
  //    き込みの中で確定させ、依頼行は 0056 の差し替えトリガー
  //    が INSERT OR IGNORE で触らないため、open に戻した行がそ
  //    のまま現在の依頼になる）。単独依頼は、親がこの応答で完
  //    了していた場合だけ完了を取り消す（ステータス null へ）。
  // 5. 応答記録を消す（同じ操作IDの再送が already_recorded と
  //    して再生されないようにする。改めての応答は新しい操作ID
  //    で行う）。
  // 2 以降の文はすべて「依頼が open に戻っていること＋台帳が無
  // いこと」を書き込み時点の条件にするため、先行文が競合で空
  // 振りした場合は後続もすべて空振りし、部分的な巻き戻しは残
  // らない（1 の台帳削除だけが先に確定し得るが、その状態は
  // 「応答は記録済み・後続処理は中止」と等価で整合している）。
  revertWaitingResponse: defineAction({
    description:
      "Reverts a recorded 「済み」/「やり直し」 response (item 139 subtask 1779, 2026-11-29): the user pressed the wrong one, or changed their mind, and the confirmation request goes back to unresolved (open) so it can be answered again — including with the opposite response. The reversal of the response batch (markWaitingDone / requestWaitingRedo / answerWaitingRequest) commits in ONE db.batch: the hand-off delivery row is deleted first (only while it is still actionable — pending / failed / a claim at least 10 minutes old; a delivered 「済み」 may also be reverted because its follow-up processing only verifies state, while a delivered 「やり直し」 is refused because the fix subtask the worker started is not linked to the operation in the DB), the request record returns to open (resolution fields and structured-question answers cleared), the confirmation subtasks the response completed are reopened, the parent returns to its pre-response disposition (legacy: back to 対応待ち with the same request id, queue hold re-applied by the migration 0040/0056 triggers in the same write; standalone: a parent completed by this response is un-completed), and the operation record is deleted so the same operation_id can never replay as already_recorded. Guards (any failure changes nothing): the operation belongs to the item; the request it resolved is still resolved by exactly this operation and is still the item's latest request record; the item still sits in its post-response disposition (waiting_request_id null, status null or 完了）; a fresh claim (under 10 minutes) refuses as in-progress. Every statement after the first carries write-time conditions on the reopened request and the absent delivery, so a racing change leaves no partial reversal.",
    request: z.object({
      item_id: z.number().int().positive(),
      operation_id: z.string().min(1),
    }),
    response: z.object({
      ok: z.literal(true),
      kind: z.enum(["done", "redo"]),
      request_id: z.string(),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{ ok: true; kind: "done" | "redo"; request_id: string }> {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const operation = await findWaitingOperation(ctx, args.operation_id);
      if (!operation || operation.itemId !== args.item_id) {
        throw new Error(
          "revertWaitingResponse: 取り消す応答の記録が見つかりませんでした",
        );
      }
      const kind = operation.kind;
      const [requestRow] = await db
        .select()
        .from(schema.waitingRequests)
        .where(eq(schema.waitingRequests.requestId, operation.requestId))
        .limit(1);
      if (
        !requestRow ||
        requestRow.itemId !== args.item_id ||
        requestRow.state !== "resolved" ||
        requestRow.resolvedOperationId !== args.operation_id
      ) {
        throw new Error(
          "revertWaitingResponse: この応答で解決した確認依頼が現在の状態では見つからないため、取り消せません",
        );
      }
      // この依頼が案件の最新の依頼レコードであること（後に再確認
      // 等の新しい依頼が出ていたら、その依頼を残したまま古い応答
      // だけを巻き戻すことはしない）。
      const [latestRequest] = await db
        .select({ id: schema.waitingRequests.id })
        .from(schema.waitingRequests)
        .where(eq(schema.waitingRequests.itemId, args.item_id))
        .orderBy(desc(schema.waitingRequests.id))
        .limit(1);
      if (!latestRequest || latestRequest.id !== requestRow.id) {
        throw new Error(
          "revertWaitingResponse: この依頼の後に新しい確認依頼が出ているため、取り消せません",
        );
      }
      const [item] = await db
        .select()
        .from(schema.items)
        .where(eq(schema.items.id, args.item_id))
        .limit(1);
      if (!item) {
        throw new Error("revertWaitingResponse: item not found");
      }
      if (
        item.waitingRequestId != null ||
        (item.status != null && item.status !== "完了")
      ) {
        throw new Error(
          "revertWaitingResponse: 案件の状態が応答直後から変わっているため、取り消せません",
        );
      }
      // 後続処理の受け渡し台帳の状態で取り消し可否を決める。
      const staleBefore = new Date(
        now.getTime() - WAITING_DELIVERY_CLAIM_STALE_MS,
      );
      const delivery =
        kind === "done"
          ? (
              await db
                .select()
                .from(schema.waitingDoneDeliveries)
                .where(
                  eq(
                    schema.waitingDoneDeliveries.operationId,
                    args.operation_id,
                  ),
                )
                .limit(1)
            )[0]
          : (
              await db
                .select()
                .from(schema.waitingRedoDeliveries)
                .where(
                  eq(
                    schema.waitingRedoDeliveries.operationId,
                    args.operation_id,
                  ),
                )
                .limit(1)
            )[0];
      if (!delivery) {
        throw new Error(
          "revertWaitingResponse: 後続処理の台帳が見つからないため、取り消せません",
        );
      }
      if (
        delivery.status === "claimed" &&
        delivery.claimedAt != null &&
        delivery.claimedAt.getTime() > staleBefore.getTime()
      ) {
        throw new Error(
          "revertWaitingResponse: 後続処理が進行中のため、いまは取り消せません。少し待ってからお試しください",
        );
      }
      if (delivery.status === "delivered" && kind === "redo") {
        throw new Error(
          "revertWaitingResponse: やり直しの後続処理（修正作業）が既に始まっているため、ここからは取り消せません。修正を止める場合はチャットで依頼してください",
        );
      }
      const mode = requestRow.answerMode ?? "legacy";
      // 後続文の書き込み時点ガード：依頼が open に戻っていること
      // と、受け渡し台帳の行が無いこと（1 の削除が確定したこと）。
      const openRequestExistsSql = sql`EXISTS (SELECT 1 FROM ${schema.waitingRequests} WHERE ${schema.waitingRequests.requestId} = ${operation.requestId} AND ${schema.waitingRequests.itemId} = ${args.item_id} AND ${schema.waitingRequests.state} = ${"open"})`;
      const deliveryGoneSql =
        kind === "done"
          ? sql`NOT EXISTS (SELECT 1 FROM ${schema.waitingDoneDeliveries} WHERE ${schema.waitingDoneDeliveries.operationId} = ${args.operation_id})`
          : sql`NOT EXISTS (SELECT 1 FROM ${schema.waitingRedoDeliveries} WHERE ${schema.waitingRedoDeliveries.operationId} = ${args.operation_id})`;
      // 1. 受け渡し台帳の行を消す（状態条件は事前確認と揃える）。
      const deliveryDelete =
        kind === "done"
          ? db
              .delete(schema.waitingDoneDeliveries)
              .where(
                and(
                  eq(
                    schema.waitingDoneDeliveries.operationId,
                    args.operation_id,
                  ),
                  or(
                    inArray(schema.waitingDoneDeliveries.status, [
                      "pending",
                      "failed",
                    ]),
                    and(
                      eq(schema.waitingDoneDeliveries.status, "claimed"),
                      or(
                        isNull(schema.waitingDoneDeliveries.claimedAt),
                        lte(
                          schema.waitingDoneDeliveries.claimedAt,
                          staleBefore,
                        ),
                      ),
                    ),
                    eq(schema.waitingDoneDeliveries.status, "delivered"),
                  ),
                ),
              )
              .returning({ id: schema.waitingDoneDeliveries.id })
          : db
              .delete(schema.waitingRedoDeliveries)
              .where(
                and(
                  eq(
                    schema.waitingRedoDeliveries.operationId,
                    args.operation_id,
                  ),
                  or(
                    inArray(schema.waitingRedoDeliveries.status, [
                      "pending",
                      "failed",
                    ]),
                    and(
                      eq(schema.waitingRedoDeliveries.status, "claimed"),
                      or(
                        isNull(schema.waitingRedoDeliveries.claimedAt),
                        lte(
                          schema.waitingRedoDeliveries.claimedAt,
                          staleBefore,
                        ),
                      ),
                    ),
                  ),
                ),
              )
              .returning({ id: schema.waitingRedoDeliveries.id });
      const statements: BatchItem<"sqlite">[] = [
        deliveryDelete,
        // 2. 依頼レコードを open へ戻す。
        db
          .update(schema.waitingRequests)
          .set({
            state: "open",
            resolvedAt: null,
            resolvedOperationId: null,
            resolvedKind: null,
            answers: null,
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.waitingRequests.requestId, operation.requestId),
              eq(schema.waitingRequests.itemId, args.item_id),
              eq(schema.waitingRequests.state, "resolved"),
              eq(
                schema.waitingRequests.resolvedOperationId,
                args.operation_id,
              ),
              deliveryGoneSql,
            ),
          )
          .returning({ id: schema.waitingRequests.id }),
        // 3. 「済み」で完了した確認サブタスクを未完了へ戻す（やり
        // 直しでは completed_subtask_ids が NULL のため対象なし）。
        db
          .update(schema.subtasks)
          .set({ done: 0, updatedAt: now, contentUpdatedAt: now })
          .where(
            and(
              openRequestExistsSql,
              deliveryGoneSql,
              sql`${schema.subtasks.id} IN (
                SELECT j.value FROM ${schema.waitingOperations} o,
                  json_each(o.completed_subtask_ids) j
                WHERE o.operation_id = ${args.operation_id}
              )`,
            ),
          ),
        // 4. 案件を応答前の状態へ戻す。
        ...(mode === "legacy"
          ? [
              db
                .update(schema.items)
                .set({
                  status: "対応待ち",
                  waitingRequestId: operation.requestId,
                  updatedAt: now,
                  contentUpdatedAt: now,
                })
                .where(
                  and(
                    eq(schema.items.id, args.item_id),
                    isNull(schema.items.waitingRequestId),
                    or(
                      isNull(schema.items.status),
                      eq(schema.items.status, "完了"),
                    ),
                    openRequestExistsSql,
                    deliveryGoneSql,
                  ),
                ),
            ]
          : [
              // 単独依頼：親がこの応答で完了していた場合だけ、完
              // 了を取り消す（ステータス null の案件には触らない）。
              db
                .update(schema.items)
                .set({
                  status: null,
                  updatedAt: now,
                  contentUpdatedAt: now,
                })
                .where(
                  and(
                    eq(schema.items.id, args.item_id),
                    eq(schema.items.status, "完了"),
                    isNull(schema.items.waitingRequestId),
                    openRequestExistsSql,
                    deliveryGoneSql,
                  ),
                ),
            ]),
        // 5. 応答記録を消す。
        db
          .delete(schema.waitingOperations)
          .where(
            and(
              eq(schema.waitingOperations.operationId, args.operation_id),
              openRequestExistsSql,
              deliveryGoneSql,
            ),
          ),
      ];
      const results = await runWaitingBatch(ctx, statements);
      const reopened = results[1] as { id: number }[] | undefined;
      if (!reopened || reopened.length === 0) {
        throw new Error(
          "revertWaitingResponse: 依頼の状態が変わっていたため、取り消しを確定できませんでした",
        );
      }
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true, kind, request_id: operation.requestId };
    },
  }),

  // 「済」の後続処理への受け渡し（item 139 ステップ3）。markWaitingDone
  // が作った台帳行を、ワーカーが claim → 処理 → resolve で消化する。
  // 「やり直し」には対称の台帳（waiting_redo_deliveries）と経路が
  // 別にある（subtask 611、この3アクションの直後）。
  listPendingWaitingDone: defineAction({
    description:
      "Lists claimable 「済み」 hand-off rows (pending, failed, or a claim at least 10 minutes old), oldest first. Filter by delivery_id to look up the exact row from an immediate worker notification. Claim the returned operation_id before processing. The priority snapshot is a wake signal; this action reads the current ledger. NOTE (ステージ7指摘1の運用, subtask 1650): this list carries NO comment — a 「済み」 comment lives only in waiting_operations.comment. To read it, call getItemWaitingState with the row's item_id and operation_id and read operation_comment (together with operation_kind / operation_request_id for the receipt check). ANSWER ROWS (2026-11-28): a row with has_answers=true was resolved by answerWaitingRequest (構造化質問への回答) rather than a plain 「済み」 — the claim → resolve flow is identical, but the submitted answers are the payload: read them via getItemWaitingState's answered_questions / answered_answers (or operation_comment) for the row's item_id and process the answers themselves, not just the completion.",
    request: z.object({ delivery_id: z.number().int().positive().optional() }),
    response: z.object({
      operations: z.array(
        z.object({
          operation_id: z.string(),
          item_id: z.number(),
          request_id: z.string(),
          status: z.enum(["pending", "claimed", "failed"]),
          attempts: z.number(),
          created_at: z.string(),
          has_answers: z.boolean(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const deliveries = schema.waitingDoneDeliveries;
      const rows = await db
        .select()
        .from(deliveries)
        .where(
          and(
            waitingDoneActionableWhere(new Date()),
            args.delivery_id === undefined
              ? undefined
              : eq(deliveries.id, args.delivery_id),
          ),
        )
        .orderBy(asc(deliveries.createdAt), asc(deliveries.id));
      // 「回答が送信された行」の印（2026-11-28）：回答は依頼レ
      // コード（waiting_requests.answers）にだけ書かれるため、
      // その有無で判別する（スナップショット側と同じ定義）。
      const requestIds = [...new Set(rows.map((r) => r.requestId))];
      const answeredRequestIds = new Set<string>();
      if (requestIds.length > 0) {
        const answeredRows = await db
          .select({ requestId: schema.waitingRequests.requestId })
          .from(schema.waitingRequests)
          .where(
            and(
              inArray(schema.waitingRequests.requestId, requestIds),
              sql`${schema.waitingRequests.answers} IS NOT NULL`,
            ),
          );
        for (const r of answeredRows) answeredRequestIds.add(r.requestId);
      }
      return {
        operations: rows.flatMap((row) =>
          row.status === "delivered" ? [] : [{
            operation_id: row.operationId,
            item_id: row.itemId,
            request_id: row.requestId,
            status: row.status,
            attempts: row.attempts,
            created_at: row.createdAt.toISOString(),
            has_answers: answeredRequestIds.has(row.requestId),
          }],
        ),
      };
    },
  }),

  claimWaitingDoneDeliveries: defineAction({
    description:
      "Claims currently claimable 「済み」 rows in one update and returns a fresh token per claimed row. A claim expires after 10 minutes and can then be replaced. This is at-least-once processing: after reclaim, check for previously committed effects before applying follow-up changes. A replaced token cannot resolve the delivery.",
    request: z.object({
      operation_ids: z.array(z.string().min(1)).min(1).max(50),
    }),
    response: z.object({
      claimed: z.array(
        z.object({ operation_id: z.string(), claim_token: z.string() }),
      ),
      skipped: z.array(z.string()),
    }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const deliveries = schema.waitingDoneDeliveries;
      const now = new Date();
      const operationIds = [...new Set(args.operation_ids)];
      const rows = await db
        .update(deliveries)
        .set({
          status: "claimed",
          claimToken: sql`lower(hex(randomblob(16)))`,
          claimedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            inArray(deliveries.operationId, operationIds),
            waitingDoneActionableWhere(now),
          ),
        )
        .returning({
          operation_id: deliveries.operationId,
          claim_token: deliveries.claimToken,
        });
      const tokens = new Map(rows.map((row) => [row.operation_id, row.claim_token!]));
      if (tokens.size > 0) {
        ctx.invalidateQueries();
        await refreshPrioritySnapshot(ctx);
      }
      return {
        claimed: operationIds.flatMap((id) => {
          const token = tokens.get(id);
          return token === undefined ? [] : [{ operation_id: id, claim_token: token }];
        }),
        skipped: operationIds.filter((id) => !tokens.has(id)),
      };
    },
  }),

  resolveWaitingDoneDeliveries: defineAction({
    description:
      "Resolves claimed 「済み」 hand-off rows after processing: 'delivered' marks the operation done (it leaves the pending list for good); 'failed' returns it to the retry pool with attempts incremented and the error recorded. Each row resolves only when it is still claimed with the exact claim token from claimWaitingDoneDeliveries — a stale worker's resolve is refused (skipped), so a previous claim cannot acknowledge a new claim's work.",
    request: z.object({
      results: z
        .array(
          z.object({
            operation_id: z.string().min(1),
            claim_token: z.string().min(1),
            outcome: z.enum(["delivered", "failed"]),
            error: z.string().max(500).optional(),
          }),
        )
        .min(1)
        .max(50),
    }),
    response: z.object({
      resolved: z.array(z.string()),
      skipped: z.array(z.string()),
    }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const deliveries = schema.waitingDoneDeliveries;
      const now = new Date();
      const statements = args.results.map((result) =>
        db.update(deliveries)
          .set({
            status: result.outcome,
            attempts: result.outcome === "failed"
              ? sql`${deliveries.attempts} + 1`
              : undefined,
            lastError: result.outcome === "failed"
              ? result.error ?? "unknown error"
              : null,
            claimToken: null,
            claimedAt: null,
            updatedAt: now,
          })
          .where(
            and(
              eq(deliveries.operationId, result.operation_id),
              eq(deliveries.status, "claimed"),
              eq(deliveries.claimToken, result.claim_token),
            ),
          )
          .returning({ operation_id: deliveries.operationId }),
      );
      const results = await runWorkBatch(ctx, statements);
      const resolved: string[] = [];
      const skipped: string[] = [];
      let resultMissing = false;
      args.results.forEach(({ operation_id }, index) => {
        const rows = results[index];
        if (!Array.isArray(rows)) {
          resultMissing = true;
          return;
        }
        (rows.length === 1 ? resolved : skipped).push(operation_id);
      });
      if (resolved.length > 0 || resultMissing) {
        ctx.invalidateQueries();
        await refreshPrioritySnapshot(ctx);
      }
      if (resultMissing) {
        throw new Error("resolveWaitingDoneDeliveries: 更新結果を確認できません。台帳を読み直してください");
      }
      return { resolved, skipped };
    },
  }),

  // 「やり直し」の後続処理への受け渡し（item 139 subtask 611）。
  // requestWaitingRedo が作った台帳行を、ワーカーが claim → 処理 →
  // resolve で消化する。「済」の3アクションと対称で、行には本人の
  // やり直しコメント（comment）が一緒に載る。
  listPendingWaitingRedo: defineAction({
    description:
      "Lists claimable 「やり直し」 hand-off rows (pending, failed, or a claim at least 10 minutes old), oldest first, each with the user's redo comment. Filter by delivery_id to look up the exact row from an immediate worker notification. Claim the returned operation_id before processing. The priority snapshot is a wake signal; this action reads the current ledger.",
    request: z.object({ delivery_id: z.number().int().positive().optional() }),
    response: z.object({
      operations: z.array(
        z.object({
          operation_id: z.string(),
          item_id: z.number(),
          request_id: z.string(),
          comment: z.string(),
          status: z.enum(["pending", "claimed", "failed"]),
          attempts: z.number(),
          created_at: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const deliveries = schema.waitingRedoDeliveries;
      const rows = await db
        .select()
        .from(deliveries)
        .where(
          and(
            waitingRedoActionableWhere(new Date()),
            args.delivery_id === undefined
              ? undefined
              : eq(deliveries.id, args.delivery_id),
          ),
        )
        .orderBy(asc(deliveries.createdAt), asc(deliveries.id));
      return {
        operations: rows.flatMap((row) =>
          row.status === "delivered" ? [] : [{
            operation_id: row.operationId,
            item_id: row.itemId,
            request_id: row.requestId,
            comment: row.comment,
            status: row.status,
            attempts: row.attempts,
            created_at: row.createdAt.toISOString(),
          }],
        ),
      };
    },
  }),

  claimWaitingRedoDeliveries: defineAction({
    description:
      "Claims currently claimable 「やり直し」 rows in one update and returns a fresh token per claimed row. A claim expires after 10 minutes and can then be replaced. This is at-least-once processing: after reclaim, check for previously committed effects before starting the fix work again. A replaced token cannot resolve the delivery.",
    request: z.object({
      operation_ids: z.array(z.string().min(1)).min(1).max(50),
    }),
    response: z.object({
      claimed: z.array(
        z.object({ operation_id: z.string(), claim_token: z.string() }),
      ),
      skipped: z.array(z.string()),
    }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const deliveries = schema.waitingRedoDeliveries;
      const now = new Date();
      const operationIds = [...new Set(args.operation_ids)];
      const rows = await db
        .update(deliveries)
        .set({
          status: "claimed",
          claimToken: sql`lower(hex(randomblob(16)))`,
          claimedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            inArray(deliveries.operationId, operationIds),
            waitingRedoActionableWhere(now),
          ),
        )
        .returning({
          operation_id: deliveries.operationId,
          claim_token: deliveries.claimToken,
        });
      const tokens = new Map(rows.map((row) => [row.operation_id, row.claim_token!]));
      if (tokens.size > 0) {
        ctx.invalidateQueries();
        await refreshPrioritySnapshot(ctx);
      }
      return {
        claimed: operationIds.flatMap((id) => {
          const token = tokens.get(id);
          return token === undefined ? [] : [{ operation_id: id, claim_token: token }];
        }),
        skipped: operationIds.filter((id) => !tokens.has(id)),
      };
    },
  }),

  resolveWaitingRedoDeliveries: defineAction({
    description:
      "Resolves claimed 「やり直し」 hand-off rows after processing: 'delivered' marks the operation done (it leaves the pending list for good); 'failed' returns it to the retry pool with attempts incremented and the error recorded. Each row resolves only when it is still claimed with the exact claim token from claimWaitingRedoDeliveries — a stale worker's resolve is refused (skipped), so a previous claim cannot acknowledge a new claim's work.",
    request: z.object({
      results: z
        .array(
          z.object({
            operation_id: z.string().min(1),
            claim_token: z.string().min(1),
            outcome: z.enum(["delivered", "failed"]),
            error: z.string().max(500).optional(),
          }),
        )
        .min(1)
        .max(50),
    }),
    response: z.object({
      resolved: z.array(z.string()),
      skipped: z.array(z.string()),
    }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const deliveries = schema.waitingRedoDeliveries;
      const now = new Date();
      const statements = args.results.map((result) =>
        db.update(deliveries)
          .set({
            status: result.outcome,
            attempts: result.outcome === "failed"
              ? sql`${deliveries.attempts} + 1`
              : undefined,
            lastError: result.outcome === "failed"
              ? result.error ?? "unknown error"
              : null,
            claimToken: null,
            claimedAt: null,
            updatedAt: now,
          })
          .where(
            and(
              eq(deliveries.operationId, result.operation_id),
              eq(deliveries.status, "claimed"),
              eq(deliveries.claimToken, result.claim_token),
            ),
          )
          .returning({ operation_id: deliveries.operationId }),
      );
      const results = await runWorkBatch(ctx, statements);
      const resolved: string[] = [];
      const skipped: string[] = [];
      let resultMissing = false;
      args.results.forEach(({ operation_id }, index) => {
        const rows = results[index];
        if (!Array.isArray(rows)) {
          resultMissing = true;
          return;
        }
        (rows.length === 1 ? resolved : skipped).push(operation_id);
      });
      if (resolved.length > 0 || resultMissing) {
        ctx.invalidateQueries();
        await refreshPrioritySnapshot(ctx);
      }
      if (resultMissing) {
        throw new Error("resolveWaitingRedoDeliveries: 更新結果を確認できません。台帳を読み直してください");
      }
      return { resolved, skipped };
    },
  }),

  moveItemRank: defineAction({
    description:
      "Moves one ranked item one position up or down, or into a selected position within its unlocked segment. If the ranking changes between reading and writing, the whole move fails without rank changes. Rank-only writes do not advance updated_at.",
    request: z.object({
      id: z.number().int().positive(),
      direction: z.enum(["up", "down"]),
      position: z.object({
        target_id: z.number().int().positive(),
        expected_ordered_ids: z.array(z.number().int().positive()),
      }).optional(),
      // 手動の並べ替えの学習・第1段階（item 139 subtask 1004）：
      // 1回の並べ替え操作を一意に識別する ID（クライアント発行）。
      // 応答が失われて再送された場合、同じ operation_id では記録済み
      // のイベントを返して成功扱いにする（順位を書き直さない）。
      // 再生はリクエスト内容の指紋（方向を含む）まで一致する場合
      // だけ（subtask 1021）。
      operation_id: z.string().min(1).optional(),
    }),
    response: z.object({ ok: z.literal(true), moved: z.boolean() }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args): Promise<{ ok: true; moved: boolean }> {
      const position: { target_id: number; expected_ordered_ids: number[] } | undefined = args.position;
      const adjacentFingerprint = moveItemRankRequestFingerprint(args.id, args.direction);
      const requestFingerprint = position
        ? `${adjacentFingerprint}
${position.target_id}
${position.expected_ordered_ids.join(",")}`
        : adjacentFingerprint;
      // 再送の再生：同じ operation_id のイベントが既にあれば、順位を
      // 書き直さず成功として返す。記録済みイベントが別のリクエスト
      // （逆方向など）のものなら、流用として失敗させる。
      if (args.operation_id != null) {
        const prior = await findQueueReorderEventByOperationId(
          ctx,
          args.operation_id,
        );
        if (prior) {
          if (
            !queueReorderEventMatchesRequest(prior, {
              itemId: args.id,
              source: "move_item_rank",
              requestFingerprint,
            })
          ) {
            throw new Error(
              "operation_id は別の並べ替え操作に使われています",
            );
          }
          return { ok: true, moved: true };
        }
      }
      const all = await readRankRows(ctx);
      const ordered = all
        .filter(isQueueRankRow)
        .sort(compareRankThenId);
      const idx = ordered.findIndex((row) => row.id === args.id);
      const targetIndex = position
        ? ordered.findIndex((row) => row.id === position.target_id)
        : idx + (args.direction === "up" ? -1 : 1);
      const first = Math.min(idx, targetIndex);
      const last = Math.max(idx, targetIndex);
      const orderChanged = position && (position.expected_ordered_ids.length !== ordered.length ||
        ordered.some((row, index) => row.id !== position.expected_ordered_ids[index]));
      // 動けない場合（対象がキューに無い・端にいる・固定中の案件と
      // の入れ替えになる）は moved:false を返す。固定中の案件とは
      // 入れ替えない（item 128。固定を外してから動かすのが初版の
      // 扱い）。
      // ただし、同じ operation_id の並行送信が冒頭の再生チェックと
      // この読み取りの間に確定していた場合は、先行リクエストが
      // 対象を端まで動かしたために動けなくなっているだけなので、
      // 記録済みイベントを再照合し、同じリクエストのものがあれば
      // 再送として成功扱いにする（2026-11-22、subtask 1023、
      // Codex 再々レビュー中①）。
      if (first < 0 || last >= ordered.length || idx === targetIndex || orderChanged ||
          ordered.slice(first, last + 1).some((row) => row.rankLocked !== 0)) {
        if (
          await recheckRecordedReorderEvent(ctx, {
            clientOperationId: args.operation_id ?? null,
            itemId: args.id,
            source: "move_item_rank",
            requestFingerprint,
          })
        ) {
          return { ok: true, moved: true };
        }
        return { ok: true, moved: false };
      }
      // 学習の記録用に、入れ替え前の順序を残す（ordered は下で
      // 入れ替えた後の順序になる）。
      const before = [...ordered];
      const [moved] = ordered.splice(idx, 1);
      ordered.splice(targetIndex, 0, moved!);
      // 手動の並べ替えの学習・第1段階（item 139 subtask 963、subtask 1004
      // で修正）：順位の保存と学習イベントの挿入を同じトランザクション
      // で確定させる。並行送信で競合した場合は記録済みイベントを
      // 再照合する（subtask 1021）。
      await saveManualReorderWithReplayRecheck(ctx, {
        ordered,
        original: all,
        before,
        movedItemId: args.id,
        source: "move_item_rank",
        operationId: args.operation_id ?? crypto.randomUUID(),
        requestFingerprint,
        clientOperationId: args.operation_id ?? null,
      });
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true, moved: true };
    },
  }),

  reorderItems: defineAction({
    description:
      "Reorders the ranked queue, including completed locked items. Supply the full initial order in expected_ordered_ids. When ranks are locked, supply the full desired order and expected_rank_snapshot (id, rank and rank_locked for every item with a rank). Ranked items can move only within their current locked segment. Eligible items awaiting rank restoration can be placed by including their id; rank placement and hold removal commit together. Without locked ranks, partial orders retain the omitted items at the end. Stale saves leave ranks and holds unchanged.",
    request: z.object({
      ordered_ids: z.array(z.number().int().positive()),
      expected_ordered_ids: z.array(z.number().int().positive()),
      expected_rank_snapshot: z
        .array(
          z.object({
            id: z.number().int().positive(),
            rank: z.number().int().positive(),
            rank_locked: z.boolean(),
          }),
        )
        .optional(),
      // 手動の並べ替えの学習・第1段階（item 139 subtask 963）：
      // ドラッグ／▲▼で動かした案件の id。クライアントが申告する。
      // 申告がある場合だけ、その案件の移動を1イベントとして記録
      // する（申告が無い保存では、意図的に動かした案件と追い越され
      // てずれただけの案件を区別できないため記録しない）。
      moved_item_id: z.number().int().positive().optional(),
      // 手動の並べ替えの学習・第1段階（item 139 subtask 1004）：
      // 1回の並べ替え操作を一意に識別する ID（クライアント発行）。
      // 応答が失われて再送された場合、同じ operation_id では記録済み
      // のイベントを返して成功扱いにする（順位を書き直さない）。
      // 再生はリクエスト内容の指紋（要求順序を含む）まで一致する
      // 場合だけ（subtask 1021）。
      operation_id: z.string().min(1).optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args): Promise<{ ok: true }> {
      const requestFingerprint =
        args.moved_item_id != null
          ? reorderItemsRequestFingerprint(
              args.moved_item_id,
              args.ordered_ids,
              args.expected_ordered_ids,
              args.expected_rank_snapshot,
            )
          : null;
      // 再送の再生：同じ operation_id のイベントが既にあれば、順位を
      // 書き直さず成功として返す。記録済みイベントが別のリクエスト
      // （違う要求順序など）のものなら、流用として失敗させる。
      if (args.moved_item_id != null && args.operation_id != null) {
        const prior = await findQueueReorderEventByOperationId(
          ctx,
          args.operation_id,
        );
        if (prior) {
          if (
            !queueReorderEventMatchesRequest(prior, {
              itemId: args.moved_item_id,
              source: "reorder_items",
              requestFingerprint: requestFingerprint!,
            })
          ) {
            throw new Error(
              "operation_id は別の並べ替え操作に使われています",
            );
          }
          return { ok: true };
        }
      }
      // 読み取り・保存前の照合・保存は、競合時の再照合つきで
      // 実行する（2026-11-22、subtask 1023、Codex 再々レビュー
      // 中①）：同じ operation_id の並行送信が冒頭の再生チェック
      // と順位の読み取りの間に確定すると、後続は変更後の順位を
      // 読んで expected_rank_snapshot や expected_ordered_ids
      // の照合で保存前に競合になり、保存の再照合ラッパーに入る
      // 前に失敗していた。記録済みイベントを再照合し、同じ
      // リクエストのものが確定済みなら再送として成功扱いに
      // する（記録が無ければ元の失敗をそのまま返し、内容が
      // 違えば流用として失敗させる）。
      try {
        const db = ctx.db<typeof schema>();
        const all = await readRankRows(ctx);
        const current = all
          .filter(isQueueRankRow)
          .sort(compareRankThenId);
        // 編集開始時点のスナップショット照合（item 128）：順位を持つ
        // 全行（完了済みの固定行を含む）について、番号と固定フラグが
        // 読み取り時点と一致しなければ保存しない。ドラッグ中に別端末
        // で固定された場合に、古い前提のまま上書きしないため。
        const hasLocks = current.some((row) => row.rankLocked !== 0);
        if (hasLocks && !args.expected_rank_snapshot) {
          throw new Error(rankConflictError);
        }
        if (args.expected_rank_snapshot) {
          const holding = all.filter((r) => r.rank != null);
          const snap = new Map(
            args.expected_rank_snapshot.map((s) => [s.id, s]),
          );
          const mismatch =
            holding.length !== snap.size ||
            holding.length !== args.expected_rank_snapshot.length ||
            holding.some((r) => {
              const s = snap.get(r.id);
              return (
                !s || s.rank !== r.rank || s.rank_locked !== (r.rankLocked !== 0)
              );
            });
          if (mismatch) throw new Error(rankConflictError);
        }
        // 復帰待ちの案件は順位なしでも並べ替えリストに載せられる。
        // 通常の待避（復帰待ちでないもの）は対象にしない。
        const holdRows = await db
          .select({
            itemId: schema.waitingQueueHolds.itemId,
            restorePending: schema.waitingQueueHolds.restorePending,
          })
          .from(schema.waitingQueueHolds);
        const pendingIds = new Set(
          holdRows.filter((h) => h.restorePending !== 0).map((h) => h.itemId),
        );
        const byIdAll = new Map(all.map((row) => [row.id, row]));
        const byId = new Map(current.map((row) => [row.id, row]));
        const listed: RankRow[] = [];
        const seen = new Set<number>();
        const stale: number[] = [];
        for (const id of args.ordered_ids) {
          if (seen.has(id)) continue;
          seen.add(id);
          const row = byId.get(id);
          if (row) {
            listed.push(row);
            continue;
          }
          const pendingRow = pendingIds.has(id) ? byIdAll.get(id) : undefined;
          if (pendingRow && pendingRow.rank == null && pendingRow.status !== "完了") {
            listed.push(pendingRow);
            continue;
          }
          stale.push(id);
        }
        if (stale.length > 0) {
          throw new Error(
            `reorderItems: 並べ替えリストが古くなっています（次の案件は順位なし・完了済み・存在しないため、この保存は破棄しました：${stale.join(", ")}）。最新の状態を読み直してから並べ替えてください`,
          );
        }
        if (
          current.length !== args.expected_ordered_ids.length ||
          current.some((row, i) => row.id !== args.expected_ordered_ids[i])
        ) {
          throw new Error(rankConflictError);
        }
        const rest = current.filter((row) => !seen.has(row.id));
        const full = [...listed, ...rest];
        if (hasLocks && (rest.length > 0 || seen.size !== args.ordered_ids.length)) {
          throw new Error("固定順位がある場合は、全案件の希望順を指定してください");
        }
        // 手動の並べ替えの学習・第1段階（item 139 subtask 963、subtask 1004
        // で修正）：順位の保存と学習イベントの挿入を同じトランザクション
        // で確定させる。moved_item_id の申告が無い保存では記録しない。
        if (args.moved_item_id != null) {
          await saveManualReorderWithReplayRecheck(ctx, {
            ordered: full,
            original: all,
            before: current,
            movedItemId: args.moved_item_id,
            source: "reorder_items",
            operationId: args.operation_id ?? crypto.randomUUID(),
            requestFingerprint: requestFingerprint!,
            clientOperationId: args.operation_id ?? null,
          });
        } else {
          await saveRankOrder(ctx, full, all);
        }
      } catch (err) {
        if (
          args.moved_item_id == null ||
          !(await recheckRecordedReorderEvent(ctx, {
            clientOperationId: args.operation_id ?? null,
            itemId: args.moved_item_id,
            source: "reorder_items",
            requestFingerprint: requestFingerprint!,
          }))
        ) {
          throw err;
        }
      }
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true };
    },
  }),

  reorderQueueBlock: defineAction({
    description:
      "Reorders items within one queue block (item 139 step 2, 2026-11-19). block is \"working\" (items with a started, unfinished, not-paused subtask — the same judgment as listSummary's live_subtasks) or \"rest\" (every other ranked, not-completed item). expected_ordered_ids is the full ranked queue in its order before the edit (rank, then id); ordered_ids must name exactly the block's current members, in their desired order. The merge permutes only the rank values the block's members already occupy, so the working-first display grouping is never baked into the stored ranks and items outside the block keep their ranks. A stale starting order, a changed block membership, duplicate ids, or a concurrent change while saving rejects the entire reorder without rank changes. If tied ranks cannot represent the requested order, the request is rejected. Rank-only writes do not advance updated_at.",
    request: z.object({
      block: z.enum(["working", "rest"]),
      ordered_ids: z.array(z.number().int().positive()),
      expected_ordered_ids: z.array(z.number().int().positive()),
      // 手動の並べ替えの学習・第1段階（item 139 subtask 963）：
      // ブロック内で動かした案件の id。reorderItems と同じ扱い
      // （申告がある場合だけ、その案件の移動を1イベント記録する）。
      moved_item_id: z.number().int().positive().optional(),
      // 手動の並べ替えの学習・第1段階（item 139 subtask 1004）：
      // 1回の並べ替え操作を一意に識別する ID（クライアント発行）。
      // 応答が失われて再送された場合、同じ operation_id では記録済み
      // のイベントを返して成功扱いにする（順位を書き直さない）。
      // 再生はリクエスト内容の指紋（要求順序を含む）まで一致する
      // 場合だけ（subtask 1021）。
      operation_id: z.string().min(1).optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args): Promise<{ ok: true }> {
      const requestFingerprint =
        args.moved_item_id != null
          ? reorderQueueBlockRequestFingerprint(
              args.block,
              args.moved_item_id,
              args.ordered_ids,
              args.expected_ordered_ids,
            )
          : null;
      // 再送の再生：同じ operation_id のイベントが既にあれば、順位を
      // 書き直さず成功として返す。記録済みイベントが別のリクエスト
      // （違う要求順序など）のものなら、流用として失敗させる。
      if (args.moved_item_id != null && args.operation_id != null) {
        const prior = await findQueueReorderEventByOperationId(
          ctx,
          args.operation_id,
        );
        if (prior) {
          if (
            !queueReorderEventMatchesRequest(prior, {
              itemId: args.moved_item_id,
              source: "reorder_queue_block",
              requestFingerprint: requestFingerprint!,
            })
          ) {
            throw new Error(
              "operation_id は別の並べ替え操作に使われています",
            );
          }
          return { ok: true };
        }
      }
      // 読み取り・保存前の照合・保存は、競合時の再照合つきで
      // 実行する（2026-11-22、subtask 1023、Codex 再々レビュー
      // 中①）：同じ operation_id の並行送信が冒頭の再生チェック
      // と順位の読み取りの間に確定すると、後続は変更後の順位を
      // 読んで expected_ordered_ids の照合やブロックの顔ぶれの
      // 照合で保存前に競合になり、保存の再照合ラッパーに入る
      // 前に失敗していた。記録済みイベントを再照合し、同じ
      // リクエストのものが確定済みなら再送として成功扱いに
      // する（記録が無ければ元の失敗をそのまま返し、内容が
      // 違えば流用として失敗させる）。
      try {
        const db = ctx.db<typeof schema>();
        if ((await readRankRows(ctx)).some((row) => row.rankLocked !== 0)) {
          throw new Error("順位が固定されている間は一列のキューで並べ替えてください");
        }
        const current = (await db
          .select({ ...rankColumns, working: queueItemWorkingSql })
          .from(schema.items)
          .where(rankedOpenSql))
          .sort(compareRankThenId);
        if (
          current.length !== args.expected_ordered_ids.length ||
          current.some((row, i) => row.id !== args.expected_ordered_ids[i])
        ) {
          throw new Error(rankConflictError);
        }
        const workingIds = new Set(
          current.filter((row) => row.working === 1).map((row) => row.id),
        );
        const members = current.filter(
          (row) => workingIds.has(row.id) === (args.block === "working"),
        );
        const byId = new Map(members.map((row) => [row.id, row]));
        const orderedBlock = args.ordered_ids.map((id) => byId.get(id));
        if (
          orderedBlock.length !== members.length ||
          new Set(args.ordered_ids).size !== members.length ||
          orderedBlock.some((row) => row === undefined)
        ) {
          throw new Error(
            "reorderQueueBlock: ブロックの顔ぶれが保存時と異なります。最新の状態を読み直してから並べ替えてください",
          );
        }

        let index = 0;
        const merged = current.map((row) =>
          byId.has(row.id) ? orderedBlock[index++]! : row,
        );
        const slots = current.map((row) => row.rank!);
        // 同じ番号がある場合、実際に保存できる順序は id で決まる。
        // 指定順を表せない操作は、別の順位を動かさずに拒否する。
        if (
          slots.some((rank, i) =>
            i > 0 && rank === slots[i - 1] && merged[i - 1]!.id > merged[i]!.id,
          )
        ) {
          throw new Error("同じ順位の案件があるため、この並べ替えを保存できません");
        }
        // 手動の並べ替えの学習・第1段階（item 139 subtask 963、subtask 1004
        // で修正）：順位の保存と学習イベントの挿入を同じトランザクション
        // で確定させる。moved_item_id の申告が無い保存では記録しない。
        if (args.moved_item_id != null) {
          await saveManualReorderWithReplayRecheck(ctx, {
            ordered: merged,
            original: current,
            block: { slots, workingIds },
            before: current,
            movedItemId: args.moved_item_id,
            source: "reorder_queue_block",
            operationId: args.operation_id ?? crypto.randomUUID(),
            requestFingerprint: requestFingerprint!,
            clientOperationId: args.operation_id ?? null,
          });
        } else {
          await saveRankOrder(ctx, merged, current, { slots, workingIds });
        }
      } catch (err) {
        if (
          args.moved_item_id == null ||
          !(await recheckRecordedReorderEvent(ctx, {
            clientOperationId: args.operation_id ?? null,
            itemId: args.moved_item_id,
            source: "reorder_queue_block",
            requestFingerprint: requestFingerprint!,
          }))
        ) {
          throw err;
        }
      }
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true };
    },
  }),

  moveSubtaskRank: defineAction({
    description:
      "Moves one subtask up or down by one position within its parent item's manual order (sort_order), mirroring moveItemRank for the item queue (guide45, 2026-11-20). Since 2026-11-21 (item 174 redo) the manual order covers unfinished subtasks only, so a completed subtask or a move past the last unfinished subtask returns moved=false. The swap is computed on the manual order (sort_order, then id) and saved through the same guarded write as reorderSubtasks, so a concurrent reorder makes the move fail instead of overwriting. Order-only writes do not advance updated_at / content_updated_at.",
    request: z.object({
      id: z.number().int().positive(),
      direction: z.enum(["up", "down"]),
    }),
    response: z.object({ ok: z.literal(true), moved: z.boolean() }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args): Promise<{ ok: true; moved: boolean }> {
      const db = ctx.db<typeof schema>();
      const own = await db
        .select({ itemId: schema.subtasks.itemId })
        .from(schema.subtasks)
        .where(eq(schema.subtasks.id, args.id));
      const itemId = own[0]?.itemId;
      if (itemId == null) return { ok: true, moved: false };
      const current = await readSubtaskOrderRows(ctx, itemId);
      const idx = current.findIndex((row) => row.id === args.id);
      const swapIdx = args.direction === "up" ? idx - 1 : idx + 1;
      const a = current[idx];
      const b = current[swapIdx];
      if (!a || !b) return { ok: true, moved: false };
      const orderedIds = current.map((row) => row.id);
      orderedIds[idx] = b.id;
      orderedIds[swapIdx] = a.id;
      await saveSubtaskOrder(ctx, itemId, current, orderedIds);
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true, moved: true };
    },
  }),

  reorderSubtasks: defineAction({
    description:
      "Reorders the UNFINISHED subtasks of one item in one save, mirroring reorderItems for the item queue (guide45, 2026-11-20). Since 2026-11-21 (item 174 redo) completed subtasks are excluded from manual ordering and auto-sort by completion date (newest first) on display, so ordered_ids / expected_ordered_ids cover unfinished subtasks only: expected_ordered_ids is the item's unfinished manual order (sort_order, then id) as read before editing; ordered_ids must be a permutation of every unfinished subtask id of the item in the desired order. A stale starting order or a non-permutation rejects the whole save without changes. The new order is stored as dense sort_order values (0..n-1) and drives the display order, listSummary's next_title and the auto-resume pick order. Order-only writes do not advance updated_at / content_updated_at.",
    request: z.object({
      item_id: z.number().int().positive(),
      ordered_ids: z.array(z.number().int().positive()),
      expected_ordered_ids: z.array(z.number().int().positive()),
    }),
    response: z.object({ ok: z.literal(true) }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args): Promise<{ ok: true }> {
      const current = await readSubtaskOrderRows(ctx, args.item_id);
      if (
        current.length !== args.expected_ordered_ids.length ||
        current.some((row, i) => row.id !== args.expected_ordered_ids[i])
      ) {
        throw new Error(subtaskOrderConflictError);
      }
      const ids = new Set(current.map((row) => row.id));
      if (
        args.ordered_ids.length !== current.length ||
        new Set(args.ordered_ids).size !== current.length ||
        args.ordered_ids.some((id) => !ids.has(id))
      ) {
        throw new Error(
          "reorderSubtasks: 並べ替えリストが案件の未完了サブタスク全件と一致しません。最新の状態を読み直してから並べ替えてください",
        );
      }
      await saveSubtaskOrder(ctx, args.item_id, current, args.ordered_ids);
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true };
    },
  }),

  backfillItemRanks: defineAction({
    description:
      "Assigns ranks (順位) to items that have no rank yet, ordered by current priority (高→中→低→未設定) then display order, appending after the current maximum rank. Idempotent; ranked items are untouched. Completed items and waiting items without runnable subtasks are SKIPPED (item 139 step 1, 2026-11-19 — previously they were ranked like everyone else). All assignments commit in one DB batch, each with a write-time condition (the row is still unranked and not completed), so an item completed between the read and the write is not ranked; `updated` counts the rows actually written. SUBTASK 640 (2026-11-20): items holding a waiting_queue_holds row (対応待ちでキューから外れている案件) are SKIPPED — a bulk rank grant must never pull a held item back into the queue tail; the exclusion is applied both in the read filter and as a write-time NOT EXISTS condition.",
    request: z.object({}),
    response: z.object({ updated: z.number() }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.items);
      const weight = (p: string | null) =>
        p === "高" ? 0 : p === "中" ? 1 : p === "低" ? 2 : 3;
      const holdRows = await db
        .select({ itemId: schema.waitingQueueHolds.itemId })
        .from(schema.waitingQueueHolds);
      const heldItemIds = new Set(holdRows.map((h) => h.itemId));
      const unranked = rows
        .filter(
          (r) =>
            r.rank == null && r.status !== "完了" && !heldItemIds.has(r.id),
        )
        .sort(
          (a, b) =>
            weight(a.priority) - weight(b.priority) ||
            a.sortOrder - b.sortOrder ||
            a.id - b.id,
        );
      // 順位の付与だけでは updatedAt を進めない（内容変更の記録を
      // 汚さないため。moveItemRank / reorderItems と同じ扱い）。書
      // き込みは1バッチで、書き込み時点で順位なし・未完了の行だ
      // けを対象にする（item 139 ステップ1）。
      const statements: BatchItem<"sqlite">[] = [];
      for (const row of unranked) {
        statements.push(
          db
            .update(schema.items)
            .set({ rank: nextRankSql })
            .where(
              and(
                eq(schema.items.id, row.id),
                isNull(schema.items.rank),
                sql`NOT EXISTS (SELECT 1 FROM ${schema.waitingQueueHolds} WHERE ${schema.waitingQueueHolds.itemId} = ${row.id})`,
                sql`(
                  ${schema.items.status} IS NOT '対応待ち'
                  OR EXISTS (SELECT 1 FROM waiting_queue_runnable_items r WHERE r.item_id = ${row.id})
                )`,
                or(
                  isNull(schema.items.status),
                  ne(schema.items.status, "完了"),
                ),
              ),
            )
            .returning({ id: schema.items.id }),
        );
      }
      let updated = 0;
      if (statements.length > 0) {
        const results = await runWorkBatch(ctx, statements);
        updated = results.reduce<number>(
          (n, res) => n + (Array.isArray(res) ? res.length : 0),
          0,
        );
        // item 139 subtask 1244：一括付与で順位が付いた案件のうち、
        // 残りが確認だけのものは、キューに入れたままにせず対応
        // 待ちへ移す（付与は確定済みのため updated の数え方は変
        // えない。条件外では no-op）。
        for (const res of results) {
          if (!Array.isArray(res)) continue;
          for (const row of res as Array<{ id?: unknown }>) {
            if (typeof row?.id === "number") {
              await moveItemToWaitingIfOnlyConfirmationsRemain(ctx, row.id);
            }
          }
        }
        ctx.invalidateQueries();
        await refreshPrioritySnapshot(ctx);
      }
      return { updated };
    },
  }),

  cleanupCompletedRanks: defineAction({
    description:
      "Clears any ranks held by completed items (including their rank locks) and makes the remaining ranks dense in their current (rank, id) order. Both changes happen in one statement using the queue at write time. Returns how many completed items had their rank cleared. Since 2026-11-20 (subtask 736, migration 0045): a lock only holds while the item is active — a completed item leaves the queue entirely, and the densification renumbers every remaining ranked item, locked ones included (their numbers shift up; the lock itself stays). This matches the completion trigger, so running this cleanup after any completion is a no-op safety net.",
    request: z.object({}),
    response: z.object({ cleared: z.number() }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx): Promise<{ cleared: number }> {
      const db = ctx.db<typeof schema>();
      const changed = await db.all<{ status: string | null }>(sql`
        UPDATE ${schema.items}
        SET rank = queue.new_rank,
            rank_locked = CASE
              WHEN status = '完了' THEN 0
              ELSE rank_locked
            END
        FROM (
          SELECT item_id, new_rank FROM (
            SELECT id AS item_id,
              ROW_NUMBER() OVER (ORDER BY rank, id) AS new_rank
            FROM ${schema.items}
            WHERE rank IS NOT NULL AND status IS NOT '完了'
            UNION ALL
            SELECT id, NULL
            FROM ${schema.items}
            WHERE rank IS NOT NULL AND status = '完了'
          )
        ) AS queue
        WHERE ${schema.items.id} = queue.item_id
          AND (
            ${schema.items.rank} IS NOT queue.new_rank
            OR (status = '完了' AND rank_locked <> 0)
          )
        RETURNING status
      `);
      if (changed.length > 0) {
        ctx.invalidateQueries();
        await refreshPrioritySnapshot(ctx);
      }
      return { cleared: changed.filter((row) => row.status === "完了").length };
    },
  }),

  deleteItem: defineAction({
    description:
      "Deletes one item from the progress board, together with its subtasks, deliverable files, manual queue-exclusion row (item 178 step 4) and manual reorder-learning events (item 139 subtask 963). Round-12 fix (指摘1): the deletes (subtasks, item_files, queue_exclusions, then the item itself) run as a single atomic DB batch instead of three separate awaited statements, so no other write can slip in between them — combined with the parent-existence gate now included in startWork's committing batch, a work start racing this delete can no longer leave behind a subtask whose parent is gone.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      // 親と子を一括で削除する（第12ラウンド指摘1）：従来は3つの
      // 削除文を別々の await で順に実行しており、文と文の合間に
      // 他の書き込み（startWork の着手バッチ等）が挟まる余地が
      // あった。1つの db.batch で原子的に実行し、削除の途中状態
      // （子だけ残る／親だけ残る）を他から見せない。
      await db.batch([
        db.delete(schema.subtasks).where(eq(schema.subtasks.itemId, args.id)),
        db.delete(schema.itemFiles).where(eq(schema.itemFiles.itemId, args.id)),
        // 手動のキュー除外（item 178 ステップ4）も同じバッチで
        // 消す（削除済み案件の除外行を残さない）。
        db
          .delete(schema.queueExclusions)
          .where(eq(schema.queueExclusions.itemId, args.id)),
        // 手動の並べ替えの学習イベント（item 139 subtask 963）も
        // 同じバッチで消す（削除済み案件の学習行を残さない）。
        db
          .delete(schema.queueReorderEvents)
          .where(eq(schema.queueReorderEvents.itemId, args.id)),
        db.delete(schema.items).where(eq(schema.items.id, args.id)),
      ]);
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { ok: true };
    },
  }),

  seedInitialItems: defineAction({
    description:
      "Imports the initial 2026-11-16 snapshot of the user's projects into the board. No-op when the board already has items, so it never overwrites later edits.",
    request: z.object({}),
    response: z.object({ seeded: z.number() }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select({ id: schema.items.id })
        .from(schema.items)
        .limit(1);
      if (existing.length > 0) return { seeded: 0 };
      const now = new Date();
      let order = 0;
      for (const item of INITIAL_ITEMS) {
        order += 1;
        await db.insert(schema.items).values({
          category: item.category,
          title: item.title,
          status: item.status,
          waitingRequestId:
            item.status === "対応待ち" ? newWaitingRequestId() : null,
          statusNote: item.status_note ?? null,
          deliverableLabel: item.deliverable_label ?? null,
          deliverableUrl: item.deliverable_url ?? null,
          nextStep: item.next_step ?? null,
          people: item.people ?? null,
          deadline: item.deadline ?? null,
          startAt: item.start_at ?? null,
          endAt: item.end_at ?? null,
          sortOrder: order,
          createdAt: now,
          updatedAt: now,
        });
      }
      ctx.invalidateQueries();
      await refreshPrioritySnapshot(ctx);
      return { seeded: INITIAL_ITEMS.length };
    },
  }),

  seedSubtasks: defineAction({
    description:
      "One-time breakdown of the existing board items into subtasks, carved from each item's own status note / next step with the assignee the notes support (names only). Only applies to items that still have no subtasks, so it never overwrites later edits; safe to run again.",
    request: z.object({}),
    response: z.object({ inserted: z.number(), items_touched: z.number() }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.items);
      const existing = await db
        .select({ itemId: schema.subtasks.itemId })
        .from(schema.subtasks);
      const withSubs = new Set(existing.map((s) => s.itemId));
      const now = new Date();
      let inserted = 0;
      let touched = 0;
      for (const entry of SUBTASK_SEED) {
        const row = rows.find((r) => r.title === entry.item_title);
        if (!row || withSubs.has(row.id)) continue;
        let order = 0;
        for (const sub of entry.subtasks) {
          order += 1;
          await db.insert(schema.subtasks).values({
            itemId: row.id,
            title: sub.title,
            people: sub.people ?? null,
            done: sub.done ? 1 : 0,
            startAt: sub.start_at ?? null,
            endAt: sub.end_at ?? null,
            sortOrder: order,
            createdAt: now,
            updatedAt: now,
          });
          inserted += 1;
        }
        touched += 1;
      }
      if (inserted > 0) {
        ctx.invalidateQueries();
        await refreshPrioritySnapshot(ctx);
      }
      return { inserted, items_touched: touched };
    },
  }),

  syncBoardData: defineAction({
    description:
      "One-time data sync for the initial board updates: fills in timeline (Gantt) start/end dates on items that don't have them yet, remaps statuses from the old 4-state set to the current set (対応待ち/結果待ち/完了/ステータスなし) per the user's assignment matched by title, converts any remaining 終了 rows to 完了 (the two were merged — except items that still have a started, unfinished subtask, which are never completed by this sync, mirroring updateItem's completion guard; the conversion UPDATE itself carries both write-time conditions — the row still carries the retired 終了 status AND no started, unfinished subtask exists (NOT EXISTS) — so a work start landing between the pre-check and the write stops the conversion), and backfills the involved-people field on items that don't have it yet. Idempotent: items already carrying a start date, a current status, or people are left untouched.",
    request: z.object({}),
    response: z.object({
      timeline_updated: z.number(),
      status_remapped: z.number(),
      people_backfilled: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.items);
      let timelineUpdated = 0;
      let statusRemapped = 0;
      let peopleBackfilled = 0;
      for (const entry of TIMELINE_BACKFILL) {
        const row = rows.find((r) => r.title === entry.title);
        if (!row || row.startAt != null) continue;
        await db
          .update(schema.items)
          .set({ startAt: entry.start_at, endAt: entry.end_at ?? null })
          .where(eq(schema.items.id, row.id));
        timelineUpdated += 1;
      }
      // Status remap for the 5-state split. `from` lists the old status
      // values a row may still carry; rows already on a new status that
      // isn't listed (or already at the target) are not touched.
      const STATUS_REMAP: Array<{
        title: string;
        from: string[];
        to: schema.ItemStatus | null;
      }> = [
        { title: "サンプル記事の校正", from: ["進行中", "待ち"], to: "対応待ち" },
        { title: "サンプル資料の整理", from: ["待ち"], to: "対応待ち" },
        { title: "サンプルアプリの改修", from: ["進行中"], to: null },
      ];
      for (const entry of STATUS_REMAP) {
        const row = rows.find((r) => r.title === entry.title);
        if (!row) continue;
        if (!entry.from.includes(row.status as string)) continue;
        if ((row.status as string) === entry.to) continue;
        await db
          .update(schema.items)
          .set({
            status: entry.to,
            // 確認依頼IDも遷移に連動させる（対応待ちに入る行には
            // 発行し、それ以外は破棄する）。
            waitingRequestId:
              entry.to === "対応待ち" ? newWaitingRequestId() : null,
          })
          .where(eq(schema.items.id, row.id));
        statusRemapped += 1;
      }
      // Any row still on the retired 「待ち」 status defaults to 対応待ち.
      for (const row of rows) {
        if ((row.status as string) !== "待ち") continue;
        if (STATUS_REMAP.some((e) => e.title === row.title)) continue;
        await db
          .update(schema.items)
          .set({ status: "対応待ち", waitingRequestId: newWaitingRequestId() })
          .where(eq(schema.items.id, row.id));
        statusRemapped += 1;
      }
      // 完了/終了 merge: any row still carrying the retired 終了 status
      // becomes 完了. ただし作業中保護（2026-11-18、Codex先生の実装
      // レビュー指摘5）：開始済み・未完了のサブタスクが残っている
      // 案件は、updateItem の完了ガードと同じ理由で完了にしない
      // （作業が残っている案件を旧データ同期のついでに閉じない）。
      for (const row of rows) {
        if ((row.status as string) !== "終了") continue;
        if (await hasStartedUnfinishedSubtask(ctx, row.id)) continue;
        // 書き込み時点の条件化（2026-11-18、Codex先生の追加レビュー
        // 指摘4(b)）：上のチェックと書き込みの間に着手が挟まると、
        // 作業中の案件を完了にできてしまうため、UPDATE 自体の
        // WHERE に「旧ステータスが終了であること」と「作業中サブ
        // タスクが存在しないこと（NOT EXISTS）」を含める。実際に
        // 更新された行だけを数える。
        const nowNaive = tokyoNowNaive(new Date());
        const converted = await db
          .update(schema.items)
          .set({ status: "完了", waitingRequestId: null })
          .where(
            and(
              eq(schema.items.id, row.id),
              sql`${schema.items.status} = ${"終了"}`,
              sql`NOT EXISTS (SELECT 1 FROM ${schema.subtasks} WHERE ${schema.subtasks.itemId} = ${schema.items.id} AND ${schema.subtasks.done} = 0 AND ${schema.subtasks.startAt} IS NOT NULL AND datetime(${schema.subtasks.startAt}) <= datetime(${nowNaive}))`,
            ),
          )
          .returning({ id: schema.items.id });
        if (converted.length > 0) statusRemapped += 1;
      }
      // Involved-people backfill, only where the field is still empty.
      for (const entry of PEOPLE_BACKFILL) {
        const row = rows.find((r) => r.title === entry.title);
        if (!row || row.people != null) continue;
        await db
          .update(schema.items)
          .set({ people: entry.people })
          .where(eq(schema.items.id, row.id));
        peopleBackfilled += 1;
      }
      if (timelineUpdated > 0 || statusRemapped > 0 || peopleBackfilled > 0)
        ctx.invalidateQueries();
      return {
        timeline_updated: timelineUpdated,
        status_remapped: statusRemapped,
        people_backfilled: peopleBackfilled,
      };
    },
  }),

  normalizePeopleNames: defineAction({
    description:
      "Unifies person-name variants by the head-name rule (2026-11-20, subtask 735): Codex先生 is a separate person from ぴーたん, so Codex / Codex（ぴーたん） are rewritten to Codex先生 and ぴーたん（Codex） / ぴーたん（Codex先生） to ぴーたん in every items.people, subtasks.people and people_activities name, de-duplicated per person. (Before 2026-11-20 every Codex variant was folded into ぴーたん; that unification was reversed by the user's decision.) Idempotent; rows already canonical are untouched. Activity de-duplication is keyed by ASSIGNMENT (name × item_id), never by name alone (2026-11-19 re-review fix): an alias row is dropped only when a canonical row for the same person already exists for the SAME item_id (or both are the generic item_id-null line); a canonical line stored for a different item never causes this item's line to be deleted or merged.",
    request: z.object({}),
    response: z.object({
      items_updated: z.number(),
      subtasks_updated: z.number(),
      activities_updated: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const normalize = (raw: string | null): string | null => {
        if (raw == null) return null;
        const names: string[] = [];
        for (const part of raw.split("、")) {
          const t = part.trim();
          const n = activityAliasCanonical(t) ?? t;
          if (n.length > 0 && !names.includes(n)) names.push(n);
        }
        return names.join("、");
      };
      let itemsUpdated = 0;
      let subtasksUpdated = 0;
      let activitiesUpdated = 0;
      const itemRows = await db.select().from(schema.items);
      for (const row of itemRows) {
        const next = normalize(row.people);
        if (next !== row.people) {
          await db
            .update(schema.items)
            .set({ people: next })
            .where(eq(schema.items.id, row.id));
          itemsUpdated += 1;
        }
      }
      const subRows = await db.select().from(schema.subtasks);
      for (const row of subRows) {
        const next = normalize(row.people);
        if (next !== row.people) {
          await db
            .update(schema.subtasks)
            .set({ people: next })
            .where(eq(schema.subtasks.id, row.id));
          subtasksUpdated += 1;
        }
      }
      const actRows = await db.select().from(schema.peopleActivities);
      // 重複判定は割り当て単位（名前×案件ID）で行う（2026-11-19、
      // 再審査指摘2）。以前は名前だけで判定していたため、別案件に
      // ぴーたんの活動文があるだけで、この案件の別名行が「重複」と
      // して削除され、案件Bの活動文が消えてしまった。今は同じ
      // item_id（汎用行は item_id NULL 同士）で正規名の行が存在する
      // 場合だけ別名行を落とし、それ以外はこの割り当ての行として
      // 正規名へ書き換える。別案件の行は絶対に消したり統合したり
      // しない。処理途中で書き換えた行も後続の判定に反映させる
      // ため、存在キーは可変の集合で保持する（同じ割り当てに別名行
      // が2つある場合、1つ目を書き換えた時点で2つ目は重複になる）。
      const actKey = (name: string, itemId: number | null): string =>
        `${name} ${itemId ?? -1}`;
      const actKeys = new Set(
        actRows.map((a) => actKey(a.name, a.itemId ?? null)),
      );
      for (const row of actRows) {
        const target = activityAliasCanonical(row.name);
        if (target == null) continue;
        const rowItemId = row.itemId ?? null;
        if (actKeys.has(actKey(target, rowItemId))) {
          // A canonical activity row for this person already exists
          // FOR THIS ASSIGNMENT; drop the alias row.
          await db
            .delete(schema.peopleActivities)
            .where(eq(schema.peopleActivities.id, row.id));
        } else {
          await db
            .update(schema.peopleActivities)
            .set({ name: target })
            .where(eq(schema.peopleActivities.id, row.id));
          actKeys.add(actKey(target, rowItemId));
        }
        actKeys.delete(actKey(row.name, rowItemId));
        activitiesUpdated += 1;
      }
      if (itemsUpdated > 0 || subtasksUpdated > 0 || activitiesUpdated > 0)
        ctx.invalidateQueries();
      return {
        items_updated: itemsUpdated,
        subtasks_updated: subtasksUpdated,
        activities_updated: activitiesUpdated,
      };
    },
  }),

  backfillSubtaskDates: defineAction({
    description:
      "Fills timeline start/end datetimes onto existing subtasks matched by subtask title from SUBTASK_DATE_BACKFILL. Only touches subtasks whose start_at is still empty, so later edits are never overwritten; idempotent.",
    request: z.object({}),
    response: z.object({ updated: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.subtasks);
      let updated = 0;
      for (const entry of SUBTASK_DATE_BACKFILL) {
        const row = rows.find(
          (r) => r.title === entry.title && r.startAt == null,
        );
        if (!row) continue;
        // 書き込み時点でも start_at が空の行だけを対象にする
        // （第5ラウンド指摘1の同種対策：読み取り後に別操作が
        // 開始日時を入れた行を上書きしない）。
        const applied = await db
          .update(schema.subtasks)
          .set({
            startAt: entry.start_at,
            endAt: entry.end_at ?? null,
            updatedAt: new Date(),
          })
          .where(
            and(eq(schema.subtasks.id, row.id), isNull(schema.subtasks.startAt)),
          )
          .returning({ id: schema.subtasks.id });
        if (applied.length > 0) updated += 1;
      }
      if (updated > 0) ctx.invalidateQueries();
      return { updated };
    },
  }),

  syncTodaySchedule: defineAction({
    description:
      "One-time sync for the sample board: corrects サンプルアプリの改修's hours to the session time 9:00–18:00 on both the item (2026-01-06T09:00 to 2026-01-09T18:00) and its 表示崩れを直す subtask, adds the サンプル定例 subtask (2026-01-06 20:30–21:30) under サンプルアプリの改修 if missing, and stamps the サンプル記事の執筆「本文の初稿を書く」subtask with its actual start 2026-01-05T11:45. Idempotent: rows already carrying the target values are left untouched, and the lesson subtask is only inserted when no such subtask exists under the item.",
    request: z.object({}),
    response: z.object({
      sample_item_updated: z.number(),
      sample_subtask_updated: z.number(),
      lesson_added: z.number(),
      publish_updated: z.number(),
    }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      let sampleItemUpdated = 0;
      let sampleSubtaskUpdated = 0;
      let lessonAdded = 0;
      let publishUpdated = 0;

      const itemRows = await db.select().from(schema.items);
      const sampleItem = itemRows.find((r) => r.title === "サンプルアプリの改修");
      if (sampleItem) {
        if (
          sampleItem.startAt !== "2026-01-06T09:00" ||
          sampleItem.endAt !== "2026-01-09T18:00"
        ) {
          await db
            .update(schema.items)
            .set({
              startAt: "2026-01-06T09:00",
              endAt: "2026-01-09T18:00",
              updatedAt: now,
            })
            .where(eq(schema.items.id, sampleItem.id));
          sampleItemUpdated = 1;
        }
        const subs = await db
          .select()
          .from(schema.subtasks)
          .where(eq(schema.subtasks.itemId, sampleItem.id));
        const training = subs.find(
          (s) => s.title === "表示崩れを直す",
        );
        if (
          training &&
          (training.startAt !== "2026-01-06T09:00" ||
            training.endAt !== "2026-01-09T18:00")
        ) {
          await db
            .update(schema.subtasks)
            .set({
              startAt: "2026-01-06T09:00",
              endAt: "2026-01-09T18:00",
              updatedAt: now,
            })
            .where(eq(schema.subtasks.id, training.id));
          sampleSubtaskUpdated = 1;
        }
        const hasLesson = subs.some((s) => s.title.includes("サンプル定例"));
        if (!hasLesson) {
          const maxOrder = subs.reduce(
            (m, s) => Math.max(m, s.sortOrder),
            0,
          );
          await db.insert(schema.subtasks).values({
            itemId: sampleItem.id,
            title: "サンプル定例（20:30〜21:30）",
            people: "みゅーちゃん",
            done: 0,
            startAt: "2026-01-06T20:30",
            endAt: "2026-01-06T21:30",
            sortOrder: maxOrder + 1,
            createdAt: now,
            updatedAt: now,
          });
          lessonAdded = 1;
        }
      }

      const sampleArticle = itemRows.find(
        (r) => r.title === "サンプル記事の執筆",
      );
      if (sampleArticle) {
        const subs = await db
          .select()
          .from(schema.subtasks)
          .where(eq(schema.subtasks.itemId, sampleArticle.id));
        const publish = subs.find((s) => s.title === "本文の初稿を書く");
        if (publish && publish.startAt !== "2026-01-05T11:45") {
          await db
            .update(schema.subtasks)
            .set({ startAt: "2026-01-05T11:45", updatedAt: now })
            .where(eq(schema.subtasks.id, publish.id));
          publishUpdated = 1;
        }
      }

      if (
        sampleItemUpdated > 0 ||
        sampleSubtaskUpdated > 0 ||
        lessonAdded > 0 ||
        publishUpdated > 0
      ) {
        ctx.invalidateQueries();
        await refreshPrioritySnapshot(ctx);
      }
      return {
        sample_item_updated: sampleItemUpdated,
        sample_subtask_updated: sampleSubtaskUpdated,
        lesson_added: lessonAdded,
        publish_updated: publishUpdated,
      };
    },
  }),
  backfillEstimates: defineAction({
    description:
      "Fills estimated start/end datetimes (推定) onto board items and subtasks that have none yet, so every row can be placed on the timeline even when its real dates are unspecified. Item estimates come from the per-title table anchored to facts already on the board (interview dates, publish time, deadlines); subtask estimates are spread in order inside their parent item's effective span (done steps on the parent's start day, open steps from today onward for 未完了 parents). Only touches rows whose est_start_at is still empty, so later edits are never overwritten; idempotent.",
    request: z.object({}),
    response: z.object({
      items_updated: z.number(),
      subtasks_updated: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const DAY = 86_400_000;
      // These values represent Tokyo wall time. UTC calendar arithmetic keeps
      // the estimates independent of the runtime host's time zone.
      const fmt = (d: Date): string => d.toISOString().slice(0, 16);
      const parse = (iso: string | null): Date | null => {
        const value = normalizeNaiveDatetime(iso);
        if (!value) return null;
        const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value)
          ? `${value}T00:00:00Z`
          : `${value}Z`);
        return Number.isNaN(d.getTime()) ? null : d;
      };
      const calendarDay = (d: Date): Date => {
        return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
      };
      const atTime = (base: Date, h: number, m: number): Date => {
        const d = calendarDay(base);
        d.setUTCHours(h, m, 0, 0);
        return d;
      };
      const today = calendarDay(new Date(`${tokyoNowNaive(now)}Z`));

      const itemRows = await db.select().from(schema.items);
      let itemsUpdated = 0;
      for (const entry of ITEM_ESTIMATES) {
        const row = itemRows.find((r) => r.title === entry.title);
        if (!row || row.estStartAt != null) continue;
        await db
          .update(schema.items)
          .set({
            estStartAt: entry.est_start_at,
            estEndAt: entry.est_end_at,
            updatedAt: now,
          })
          .where(eq(schema.items.id, row.id));
        row.estStartAt = entry.est_start_at;
        row.estEndAt = entry.est_end_at;
        itemsUpdated += 1;
      }

      // Effective span of an item: earliest of real/estimated starts
      // (subtask dates included), latest of real/estimated ends.
      const subRows = await db.select().from(schema.subtasks);
      const subsByItem = new Map<number, SubtaskRow[]>();
      for (const s of subRows) {
        const list = subsByItem.get(s.itemId) ?? [];
        list.push(s);
        subsByItem.set(s.itemId, list);
      }
      const effSpan = (
        item: ItemRow,
      ): { start: Date; end: Date } | null => {
        const starts: number[] = [];
        const ends: number[] = [];
        for (const v of [item.startAt, item.estStartAt]) {
          const d = parse(v);
          if (d) starts.push(d.getTime());
        }
        for (const v of [item.endAt, item.estEndAt, item.deadline]) {
          const d = parse(v);
          if (d) ends.push(d.getTime());
        }
        for (const s of subsByItem.get(item.id) ?? []) {
          const sd = parse(s.startAt);
          if (sd) starts.push(sd.getTime());
          const ed = parse(s.endAt);
          if (ed) ends.push(ed.getTime());
        }
        if (starts.length === 0) return null;
        const start = new Date(Math.min(...starts));
        let end =
          ends.length > 0
            ? new Date(Math.max(...ends))
            : new Date(start.getTime() + DAY);
        if (end.getTime() <= start.getTime())
          end = new Date(start.getTime() + DAY);
        return { start, end };
      };

      let subtasksUpdated = 0;
      for (const item of itemRows) {
        const span = effSpan(item);
        if (!span) continue;
        const subs = (subsByItem.get(item.id) ?? [])
          .slice()
          .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
        let doneIdx = 0;
        // Open steps are scheduled in list order with a cursor: a step never
        // lands before an earlier sibling's real (or already estimated) end,
        // so a "check the result" step can't precede the exam it follows.
        let cursor =
          span.start.getTime() > today.getTime() ? span.start : today;
        for (const s of subs) {
          const realEnd = parse(s.endAt) ?? parse(s.startAt);
          if (s.startAt != null) {
            if (realEnd && realEnd.getTime() > cursor.getTime())
              cursor = realEnd;
            continue;
          }
          if (s.estStartAt != null) {
            const estEnd = parse(s.estEndAt) ?? parse(s.estStartAt);
            if (!s.done && estEnd && estEnd.getTime() > cursor.getTime())
              cursor = estEnd;
            continue;
          }
          const override = SUBTASK_EST_OVERRIDES.find(
            (o) => o.title === s.title,
          );
          if (override) {
            await db
              .update(schema.subtasks)
              .set({
                estStartAt: override.est_start_at,
                estEndAt: override.est_end_at,
                updatedAt: now,
              })
              .where(eq(schema.subtasks.id, s.id));
            subtasksUpdated += 1;
            const end = parse(override.est_end_at);
            if (!s.done && end && end.getTime() > cursor.getTime()) cursor = end;
            continue;
          }
          let estStart: Date;
          let estEnd: Date;
          if (s.done) {
            // Done steps sit at the start of the parent's span — but never
            // in the future, and never past a completed parent's end.
            const base =
              span.start.getTime() > today.getTime() ? today : span.start;
            let day = new Date(base.getTime() + doneIdx * DAY);
            doneIdx += 1;
            if (item.status === "完了") {
              const lastDay = calendarDay(span.end);
              if (day.getTime() > lastDay.getTime()) day = lastDay;
            }
            estStart = atTime(day, 10, 0);
            estEnd = atTime(day, 12, 0);
          } else if (item.status === "完了") {
            const day = new Date(span.end.getTime() - DAY);
            estStart = atTime(day, 13, 0);
            estEnd = atTime(day, 15, 0);
          } else {
            let day = calendarDay(cursor);
            if (atTime(day, 13, 0).getTime() < cursor.getTime())
              day = new Date(day.getTime() + DAY);
            estStart = atTime(day, 13, 0);
            estEnd = atTime(day, 15, 0);
            cursor = new Date(day.getTime() + DAY);
          }
          await db
            .update(schema.subtasks)
            .set({
              estStartAt: fmt(estStart),
              estEndAt: fmt(estEnd),
              updatedAt: now,
            })
            .where(eq(schema.subtasks.id, s.id));
          subtasksUpdated += 1;
        }
      }
      if (itemsUpdated > 0 || subtasksUpdated > 0) ctx.invalidateQueries();
      return { items_updated: itemsUpdated, subtasks_updated: subtasksUpdated };
    },
  }),

  removeMapTabCleanup: defineAction({
    description:
      "Removes the filled-map work from the progress board itself after the user decided the map does not belong there: restores 行きたいスポット通知's next step to the Places API task, closes its map-polygon subtask as moved to the spots space, renames the board-rework item's map-tab subtask to the deletion itself, and clears Muse's stale map activity line. Idempotent; rows already carrying the target values are untouched.",
    request: z.object({}),
    response: z.object({
      spot_next_step_fixed: z.number(),
      spot_subtask_closed: z.number(),
      board_subtask_renamed: z.number(),
      activity_cleared: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      let spotNext = 0;
      let spotSub = 0;
      let boardSub = 0;
      let actCleared = 0;

      const itemRows = await db.select().from(schema.items);

      const spot = itemRows.find((r) => r.title === "行きたいスポット通知");
      if (spot) {
        if (spot.nextStep !== "12月にPlaces APIの残り1,000件を取得") {
          await db
            .update(schema.items)
            .set({
              nextStep: "12月にPlaces APIの残り1,000件を取得",
              updatedAt: now,
            })
            .where(eq(schema.items.id, spot.id));
          spotNext = 1;
        }
        const subs = await db
          .select()
          .from(schema.subtasks)
          .where(eq(schema.subtasks.itemId, spot.id));
        const mapSub = subs.find(
          (s) =>
            s.title === "塗りつぶし地図を市町村の実形ポリゴンで描き直す" ||
            s.title ===
              "スポット地図の実形化は別スペースで継続（ボードからは外した）",
        );
        if (
          mapSub &&
          (mapSub.title !==
            "スポット地図の実形化は別スペースで継続（ボードからは外した）" ||
            mapSub.done !== 1)
        ) {
          await db
            .update(schema.subtasks)
            .set({
              title:
                "スポット地図の実形化は別スペースで継続（ボードからは外した）",
              done: 1,
              updatedAt: now,
            })
            .where(eq(schema.subtasks.id, mapSub.id));
          spotSub = 1;
        }
      }

      const board = itemRows.find((r) => r.title === "進捗ボードの改修");
      if (board) {
        const subs = await db
          .select()
          .from(schema.subtasks)
          .where(eq(schema.subtasks.itemId, board.id));
        const mapTabSub = subs.find(
          (s) =>
            s.title === "マップタブ（市町村の実形塗りつぶし＋路線記録）" ||
            s.title === "マップタブの削除",
        );
        if (
          mapTabSub &&
          (mapTabSub.title !== "マップタブの削除" || mapTabSub.done !== 1)
        ) {
          await db
            .update(schema.subtasks)
            .set({ title: "マップタブの削除", done: 1, updatedAt: now })
            .where(eq(schema.subtasks.id, mapTabSub.id));
          boardSub = 1;
        }
      }

      const actRows = await db.select().from(schema.peopleActivities);
      const stale = actRows.find(
        (a) =>
          a.name === "みゅーちゃん" &&
          a.activity === "スポット地図の実形化を実施中",
      );
      if (stale) {
        await db
          .delete(schema.peopleActivities)
          .where(eq(schema.peopleActivities.id, stale.id));
        actCleared = 1;
      }

      if (spotNext + spotSub + boardSub + actCleared > 0)
        ctx.invalidateQueries();
      return {
        spot_next_step_fixed: spotNext,
        spot_subtask_closed: spotSub,
        board_subtask_renamed: boardSub,
        activity_cleared: actCleared,
      };
    },
  }),

  exportPrioritySnapshot: defineAction({
    description:
      "Writes the current priority snapshot (item ranks; subtask titles, done flags, start/end datetimes, priorities and action assignments; action-group priorities; unprocessed hand-off wake hints in pending_waiting_done and pending_waiting_redo) to priority-snapshot.json in the space directory for the external change watcher, and returns the counts written plus the largest subtask id, so callers can verify the file was regenerated from the current live DB state (2026-11-22 stale-snapshot fix).",
    request: z.object({}),
    response: z.object({
      updated_at: z.string(),
      items: z.number(),
      subtasks: z.number(),
      action_groups: z.number(),
      pending_waiting_done: z.number(),
      pending_waiting_redo: z.number(),
      max_subtask_id: z.number(),
    }),
    privileged: [privileged.writePrioritySnapshot],
    async handler(ctx) {
      const snapshot = await writePrioritySnapshot(ctx);
      return {
        updated_at: snapshot.updated_at,
        items: snapshot.items.length,
        subtasks: snapshot.subtasks.length,
        action_groups: snapshot.action_groups.length,
        pending_waiting_done: snapshot.pending_waiting_done.length,
        pending_waiting_redo: snapshot.pending_waiting_redo.length,
        max_subtask_id: snapshot.subtasks.reduce(
          (max, s) => Math.max(max, s.id),
          0,
        ),
      };
    },
  }),

  // ---- 第4ゲーム最終仕様（item 292、subtask 2148、2026-12-02）：
  // 完了実績台帳と報告履歴の第1フェーズ。核の処理は
  // completionLedger.ts に置き、ここは受け口と形の検証だけ。
  registerCompletionReport: defineAction({
    description:
      "Registers a result report in the completion ledger (item 292, Game 4 final spec phase 1): the report covers an explicit set of completion record ids (completion_record_ids — never a range), every id is verified to exist, belong to one item, be an uncancelled completion row and not be closed already; kind=none requires a reason, kind=formal/template require a body. Resending the same report_key returns the existing report instead of duplicating it. After the registration commits, the item's derived report cache (items.report) is refreshed from the ledger through the single cache path; a cache failure is recorded separately and never fails the registration (cache_status reports updated/current/skipped/failed/replayed).",
    request: z.object({
      report_key: z.string().min(1),
      completion_record_ids: z.array(z.number().int().positive()).min(1),
      kind: z.enum(["formal", "template", "none"]),
      body: z.string().nullable().optional(),
      reason: z.string().nullable().optional(),
      author: z.string().min(1),
      milestone_key: z.string().nullable().optional(),
    }),
    response: z.object({
      report_id: z.number(),
      covered_count: z.number(),
      cache_status: z.enum([
        "updated",
        "current",
        "skipped",
        "failed",
        "replayed",
      ]),
      replayed: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>() as unknown as LibSQLDatabase<
        typeof schema
      >;
      const res = await registerCompletionReport(db, {
        reportKey: args.report_key,
        completionRecordIds: args.completion_record_ids,
        kind: args.kind,
        body: args.body ?? null,
        reason: args.reason ?? null,
        author: args.author,
        milestoneKey: args.milestone_key ?? null,
        now: new Date(),
      });
      return {
        report_id: res.reportId,
        covered_count: res.coveredCount,
        cache_status: res.cacheStatus,
        replayed: res.replayed,
      };
    },
  }),

  cancelCompletion: defineAction({
    description:
      "Cancels one completion record in the ledger (item 292, Game 4 final spec, premise B): the original completion row is never deleted or rewritten — a cancellation row is appended with a mandatory reason, the record leaves the reconciliation denominator, and reports that covered it are flagged as invalidated in getCompletionLedger. Cancelling an already-cancelled record is an error.",
    request: z.object({
      completion_record_id: z.number().int().positive(),
      reason: z.string().min(1),
      actor: z.string().min(1),
    }),
    response: z.object({
      cancellation_record_id: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>() as unknown as LibSQLDatabase<
        typeof schema
      >;
      const res = await cancelCompletion(db, {
        completionRecordId: args.completion_record_id,
        reason: args.reason,
        actor: args.actor,
        now: new Date(),
      });
      return { cancellation_record_id: res.cancellationRecordId };
    },
  }),

  reconcileCompletionLedger: defineAction({
    description:
      "Watchdog recovery for the completion ledger (item 292, Game 4 final spec, premise 6): every completed subtask with no completion record at all is backfilled with origin=補記 as a provisional record (report_status=unassigned). Subtasks whose existing record key no longer matches their current end_at are only counted as key_mismatch (never auto-judged as reported from a time match — premise 15). Returns the backfilled subtask ids and counts.",
    request: z.object({}),
    response: z.object({
      backfilled: z.number(),
      backfilled_subtask_ids: z.array(z.number()),
      covered: z.number(),
      key_mismatch_subtask_ids: z.array(z.number()),
      total_done_subtasks: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>() as unknown as LibSQLDatabase<
        typeof schema
      >;
      const res = await reconcileCompletionLedger(db, { now: new Date() });
      return {
        backfilled: res.backfilled,
        backfilled_subtask_ids: res.backfilledSubtaskIds,
        covered: res.covered,
        key_mismatch_subtask_ids: res.keyMismatchSubtaskIds,
        total_done_subtasks: res.totalDoneSubtasks,
      };
    },
  }),

  getCompletionLedger: defineAction({
    description:
      "Reconciliation read for the completion ledger (item 292, Game 4 final spec phase 1): per item (or one item when item_id is given), counts of completion records by report status over the four-state model (unlinked / unassigned / reported / none_declared), the unreported count (unlinked + unassigned — the 「未要約の完了」 figure for the report sheet), cancelled records excluded from the denominator but counted separately, and the latest reports with an invalidated flag when a report covers a since-cancelled completion. A read failure throws instead of returning zeros (agreement D: 取得失敗を0件と扱わない).",
    request: z.object({
      item_id: z.number().int().positive().nullable().optional(),
    }),
    response: z.object({
      items: z.array(
        z.object({
          item_id: z.number(),
          total: z.number(),
          unlinked: z.number(),
          unassigned: z.number(),
          reported: z.number(),
          none_declared: z.number(),
          unreported: z.number(),
          cancelled: z.number(),
        }),
      ),
      totals: z.object({
        total: z.number(),
        unlinked: z.number(),
        unassigned: z.number(),
        reported: z.number(),
        none_declared: z.number(),
        unreported: z.number(),
        cancelled: z.number(),
      }),
      reports: z.array(
        z.object({
          report_id: z.number(),
          item_id: z.number(),
          kind: z.string(),
          completion_ids: z.array(z.number()),
          author: z.string(),
          invalidated: z.boolean(),
          created_at: z.date(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>() as unknown as LibSQLDatabase<
        typeof schema
      >;
      return getCompletionLedger(db, { itemId: args.item_id ?? null });
    },
  }),
} satisfies ActionsModule;
