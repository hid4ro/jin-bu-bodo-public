// Drizzle schema for the progress board.
//
// One row = one 案件 (item) Muse or the user is tracking: which category it
// belongs to, its status, what was produced, what happens next, and an
// optional deadline. `deadline` is a naive local datetime string
// ("2026-11-19T00:00") in the user's timezone; the client renders the
// remaining time from it.
//
// Status model (2026-11-16 redesign): the stored status is only one of
// 対応待ち / 結果待ち / 完了, or NULL = ステータスなし (a normal item
// sitting in the queue). The old 進行中 status was abolished because it
// duplicated the live 「作業中」 badge (working subtask / content touched
// within 5 minutes), and 後回し was abolished because a low queue
// position already says it. Migration 0016 converted existing 進行中 /
// 後回し rows to NULL, preserving their ranks.

import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const STATUSES = ["対応待ち", "結果待ち", "完了"] as const;
export type ItemStatus = (typeof STATUSES)[number];

export const PRIORITIES = ["高", "中", "低"] as const;
export type ItemPriority = (typeof PRIORITIES)[number];

// 初回失敗の原因ジャンル（2026-11-18、検証タブ作り替え）。完了時に
// first_pass=false なら記録する。「不明」は分類を試みても証拠が無く
// 特定できなかった場合の明示値で、未記録（NULL）とは区別する。
export const FAILURE_CAUSES = [
  "外部ツールの挙動",
  "依頼・前提の不足",
  "相手側の状態変化",
  "検品での差し戻し",
  "通信・タイムアウト",
  "みゅーちゃんの判断ミス",
  "不明",
] as const;
export type FailureCause = (typeof FAILURE_CAUSES)[number];

// リカバリ方法：初回で失敗したあと、どうやって最終的に成功したか。
// 「その他」は方法を変えず継続・再試行で完遂した場合、「不明」は立て
// 直し方が記録から特定できなかった場合の明示値（未記録 NULL と区別
// する）。どちらも 2026-11-18 の最終対応表に合わせて追加した。
export const RECOVERY_METHODS = [
  "手順・やり方を変えた",
  "依頼・前提を直した",
  "時間を置いたら通った",
  "経路・担当を変えた",
  "本人が引き取った",
  "仕様やツールを直した",
  "その他",
  "不明",
] as const;
export type RecoveryMethod = (typeof RECOVERY_METHODS)[number];

// やり直してもダメだった場合の最終結果（成功した場合は NULL）。
export const FAILURE_OUTCOMES = ["打ち切り", "別案変更", "対象消滅"] as const;
export type FailureOutcome = (typeof FAILURE_OUTCOMES)[number];

// 実行経路（route / initial_route / alt_routes の値域）：そのサブタスクを
// どの経路で実行したか／最初に割り当てたか／他に使えたか。
export const ROUTES = ["直接", "サブエージェント", "ブラウザ", "ぴーたん"] as const;
export type Route = (typeof ROUTES)[number];

// 難度（2026-11-19、検証タブ統計改善）：着手時に記録する作業の難しさ。
// 経路別の初回成功率を難度で層別して読むための記録で、未記録は NULL。
export const DIFFICULTIES = ["通常", "難しい"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

// 確認依頼に紐づくサブタスクの役割（subtask 640、2026-11-20）：
// "confirmation" = その確認依頼の「済で完了にする確認タスク」。
// "parallel" = 回答前に進められる作業の明示。未指定（NULL）も
// 中断していなければ進められる作業として扱う。parallel は中断中
// でも回答を待たずに再開できるという明示指定。キューの判定に
// タイトルや予定日時は使わない。
export const WAITING_ROLES = ["confirmation", "parallel"] as const;
export type WaitingRole = (typeof WAITING_ROLES)[number];

// 表示上の重要度（item 292、migration 0080、第4ゲーム最終仕様の
// 合意A）：standard＝通常表示、minor＝表示上の重要度を下げる。
// minor は報告義務を免除しない。報告方針・報告処理の状態とは
// 独立した属性で、そちらは completion_records 側が持つ。
export const VISIBILITIES = ["standard", "minor"] as const;
export type Visibility = (typeof VISIBILITIES)[number];

// 完了実績の出所（item 292、migration 0080、前提9）：通常＝完了
// 操作の経路でその場に記録、補記＝見張りが欠落を検知して後から
// 補った記録、遡及＝過去分の移行で登録した記録。通常の自動記録
// には[自動補記]の印を付けず、出所はこのフィールドで区別する。
export const COMPLETION_ORIGINS = ["通常", "補記", "遡及"] as const;
export type CompletionOrigin = (typeof COMPLETION_ORIGINS)[number];

// 完了実績台帳の行種別：completion＝完了の事実、cancellation＝
// 既存の完了実績への取り消し（元の行は消さず、行を追記する）。
export const COMPLETION_RECORD_KINDS = ["completion", "cancellation"] as const;
export type CompletionRecordKind = (typeof COMPLETION_RECORD_KINDS)[number];

// 報告対象の種別（前提13）：未分類（unclassified）は対象外では
// なく監査対象として扱う。第1フェーズで記録するのは subtask
// （サブタスクの完了）だけ。
export const COMPLETION_SUBJECT_KINDS = ["subtask", "unclassified"] as const;
export type CompletionSubjectKind = (typeof COMPLETION_SUBJECT_KINDS)[number];

// 報告方針（前提5・完了ゲート）：individual＝個別報告、
// template＝定型報告を自動生成、milestone＝節目まとめ待ち、
// none＝報告不要（理由つき）、immediate＝即報告（紐付かないと
// 完了自体を拒否する種別。第2フェーズのゲートで使う）。
export const REPORT_POLICIES = [
  "individual",
  "template",
  "milestone",
  "none",
  "immediate",
] as const;
export type ReportPolicy = (typeof REPORT_POLICIES)[number];

// 報告処理の状態（前提8の4状態モデル）：unlinked＝未紐付け
// （通常経路で記録済み・報告待ち）、unassigned＝担当未確定
// （見張りの自動補記で作られた暫定レコード）、reported＝担当
// 報告済み（正式報告か定型自動反映で閉じた）、none_declared＝
// 報告不要（理由つきで閉じた）。照合が閉じるのは reported /
// none_declared のときだけ。
export const REPORT_STATUSES = [
  "unlinked",
  "unassigned",
  "reported",
  "none_declared",
] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

// 報告の閉じ方（前提8：閉じ方の種別も台帳に残す）：formal＝
// 担当が書いた正式な報告、template＝定型ルールで登録済みの
// 決定的な自動反映、none＝理由つきの報告不要。
export const REPORT_CLOSE_KINDS = ["formal", "template", "none"] as const;
export type ReportCloseKind = (typeof REPORT_CLOSE_KINDS)[number];

// 報告履歴の種別（completion_reports.kind）：formal／template／
// none。意味は REPORT_CLOSE_KINDS と同じで、報告側の行が持つ。
export const COMPLETION_REPORT_KINDS = REPORT_CLOSE_KINDS;

export const items = sqliteTable("items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  category: text("category").notNull(),
  title: text("title").notNull(),
  // NULL = ステータスなし（キュー内にある通常の案件）。
  status: text("status", { enum: STATUSES }),
  // 確認依頼ID（2026-11-18、確認依頼ID方式）：案件が「対応待ち」に
  // 入るたびに発行される、その確認依頼を一意に識別するID。対応待ち
  // の間だけ非 NULL で保持し、対応待ちを離れたら NULL に戻す。
  // 「済み」「やり直し」等の応答処理と、updateItem による対応待ちの
  // 解除は、このIDが現在の依頼と一致する場合にだけ成功する（古い
  // 依頼への応答や ID なしの解除では status を変えられない構造に
  // するための柱）。対応待ちに入り直したら新しいIDを発行し、古い
  // IDは無効になる。移行時点の対応待ち案件には migration 0024 が
  // 現在の依頼としてIDを発行した。不変条件（対応待ち ⇔ IDあり、
  // それ以外は IDなし）は migration 0025 の BEFORE INSERT /
  // BEFORE UPDATE OF status, waiting_request_id トリガーでも DB 側
  // で保証する（2026-11-18、Codex先生の実装レビュー指摘1対応）。
  waitingRequestId: text("waiting_request_id"),
  priority: text("priority", { enum: PRIORITIES }),
  // 順位（ランキング）: 案件全体の通し順位 1,2,3…。優先度（高/中/低）は
  // 初期順位の種としてだけ残し、表示・並びは rank を使う。
  rank: integer("rank"),
  // 順位の固定（ロック、item 128、2026-11-20、migration 0043）：
  // 1 の案件は rank の番号そのものを固定する。自動の詰め直し・
  // 待避/復帰・並べ替えは固定順位をまたがず、区間内だけで動く。
  // 固定は順位を持つ案件にだけ付けられる。固定したまま完了した
  // 案件は rank とロックを保持し、解除した時点で順位を外す。
  rankLocked: integer("rank_locked").notNull().default(0),
  // 常設ミッション（item 139 subtask 966、2026-11-22、migration
  // 0053、Codex先生の相談2の設計）：サブタスクが尽きても終わら
  // ない案件（招待コード配布）。自動掃除の対象から外れ、サブタス
  // クが0件になってもキューに残って「見直し待ち」になる。完了条
  // 件は残数（missionRemainingCount）が 0 になること。見直し間隔
  // は 6〜24 時間で、次回見直し時刻は「最後の見直し時刻＋間隔」。
  isPermanentMission: integer("is_permanent_mission").notNull().default(0),
  // 常設ミッションの目的・完了条件・活動の範囲（自由文）。
  missionPurpose: text("mission_purpose"),
  missionCompletionCondition: text("mission_completion_condition"),
  missionScope: text("mission_scope"),
  // 見直し間隔（時間。6〜24 に丸める。NULL＝未設定）。
  missionReviewIntervalHours: integer("mission_review_interval_hours"),
  // 最後の見直し時刻・次回見直し時刻（naive local datetime 文字列）。
  missionLastReviewAt: text("mission_last_review_at"),
  missionNextReviewAt: text("mission_next_review_at"),
  // 残数（招待コードなら配布の残り回数。NULL＝未設定）。0 になっ
  // たら migration 0053 のトリガーが自動で完了にする。急に増えた
  // 場合は次回見直し時刻を現在時刻へ倒して早めに見直す。
  missionRemainingCount: integer("mission_remaining_count"),
  // 宿題の初期値（item 139 subtask 1019、2026-11-22、migration
  // 0062、Codex先生の設計相談「宿題タグと依存関係」）：この案件に
  // 新しく作るサブタスクへ is_homework の初期値として使うだけの
  // 設定。既存サブタスクへは波及しない。宿題そのものの意味は
  // subtasks.isHomework のコメントを参照。
  homeworkDefault: integer("homework_default").notNull().default(0),
  statusNote: text("status_note"),
  deliverableLabel: text("deliverable_label"),
  deliverableUrl: text("deliverable_url"),
  nextStep: text("next_step"),
  // 結果報告：案件の完了後にエージェントが書く複数行テキスト。
  // reportUpdatedAt はその最終更新日時（作成・更新の記録用）。
  // 第4ゲーム最終仕様（item 292、migration 0080）以降、この2列は
  // 報告台帳（completion_reports）から作る読み取り専用の派生
  // キャッシュとして扱う：正は台帳で、ここへの書き込み経路は
  // completionLedger の refreshItemReportCache の1本だけに限る
  // （移行期間中は updateItem の report 直書きが旧経路として残る
  // ため、不一致は監査対象。詳細は completion_records のコメント）。
  report: text("report"),
  reportUpdatedAt: integer("report_updated_at", { mode: "timestamp_ms" }),
  // キャッシュ元ID（report がどの completion_reports 行から作ら
  // れたか）は report_cache_state テーブルが保持する（合意Eの
  // 逆方向更新禁止のため。items への列追加にしない理由は
  // migration 0080 のコメントを参照）。
  people: text("people"),
  deadline: text("deadline"),
  startAt: text("start_at"),
  endAt: text("end_at"),
  // Estimated start/end (推定), used when the real start_at/end_at are not
  // set — or to widen the span when the real dates only mark one milestone
  // (e.g. an exam day inside a longer selection process). Same naive local
  // datetime string convention. Always shown to the user as 推定.
  estStartAt: text("est_start_at"),
  estEndAt: text("est_end_at"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  // 内容の最終変更時刻：ステータス・次ステップ・期間などの「本物の」
  // 内容変更のときだけ進む。順位・並び順・優先度だけの整理操作では
  // updated_at ごと進めない運用。旧「作業中」バッジの鮮度条件（直近
  // 5分以内の内容変更）は 2026-11-16 に廃止され、バッジは進行中の
  // サブタスクの有無だけで決まるため、この列は内容変更の記録として
  // 残しているだけ。NULL = 内容変更の記録なし（作成後に一度も触ら
  // れていない行はマイグレーションで created_at を入れる）。
  contentUpdatedAt: integer("content_updated_at", { mode: "timestamp_ms" }),
});

// One row = one 成果物ファイル attached to an item: a deliverable the user
// can download from the board. The file body itself is NOT stored here —
// only a link to Muse's external storage, whose URLs expire (typically
// after 48h), so `expiresAt` is a naive local datetime string in the same
// convention as items.deadline ("2026-11-18T18:00"). `sizeBytes` is
// optional (null when the registrar did not report a size). Files are
// deleted together with their parent item.
export const itemFiles = sqliteTable("item_files", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  itemId: integer("item_id").notNull(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  sizeBytes: integer("size_bytes"),
  expiresAt: text("expires_at"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});


// 対応待ちへの応答の操作記録（2026-11-18、確認依頼ID方式）：「済み」
// 「やり直し」の応答処理1回分を、クライアントが発行する操作ID
// （operation_id、一意）で記録する。再送（タイムアウト後のリトライ
// 等）が同じ操作IDで来たら、この記録を再生して返すことで二重処理
// を防ぎ、タイムアウト後は操作IDで結果を照会できる。応答の記録と
// 案件のステータス変更は同じ DB バッチで確定させる（片方だけが
// 保存される中間状態を作らない）。
// kind は "done"（済み）/ "redo"（やり直し）。comment はやり直しの
// コメント（済みでは NULL）。completedSubtaskIds は済みで完了にした
// 確認系サブタスクの id 配列（JSON文字列、やり直しでは NULL）。
export const waitingOperations = sqliteTable("waiting_operations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  operationId: text("operation_id").notNull().unique(),
  itemId: integer("item_id").notNull(),
  // この応答が消費した確認依頼ID（items.waitingRequestId の当時の値）。
  requestId: text("request_id").notNull(),
  // 応答を確定した時点の対象版（対応待ち判定リファイン実装2のレビュー
  // 修正、item 139 subtask 1067、2026-11-22）：再送（同じ operation_id）
  // の照合は、依頼レコードの現在値ではなくこの記録で行う。依頼の版が
  // 後から変わっても、依頼レコードが削除されても、確定時の版での再送
  // だけが再生される。従来経路の依頼は NULL。2026-11-22 より前の記録は
  // NULL のまま残り、その場合は従来どおり依頼レコードの現在値で照合
  // する（後方互換のフォールバック）。subtask 1071（2026-11-22）から、
  // NULL が「未記録」か「版なしの確定値」かは targetVersionRecorded で
  // 区別する（下記）。
  targetVersion: text("target_version"),
  // 対象版を記録済みかどうか（item 139 subtask 1071、2026-11-22）：
  // 1＝この応答の確定時に提示された対象版を targetVersion に記録済み
  // （NULL も「版なし」の確定値として照合する）。0＝2026-11-22 より
  // 前の記録で版を記録していないもの（targetVersion は NULL のまま）。
  // 再送の照合は 1 のとき記録値で、0 のときだけ依頼レコードの現在値
  // にフォールバックする。migration 0058 が、既に非 NULL の行（1067
  // のコードが記録したもの）を 1 へ戻してある。
  targetVersionRecorded: integer("target_version_recorded")
    .notNull()
    .default(0),
  // 「済み」の再送が初回に確定した status を返せるようにする
  // （item 139 subtask 1263、2026-11-23、Codex先生の完成品レビュー
  // 指摘3・中）。markWaitingDone はバッチ確定の最後に、移行後
  // （＝確定時）の親ステータスを result_status へ記録する。
  // result_status_recorded が 1 のときはそれが初回に確定した
  // status で、再送はそれを返す。0 のままの旧記録は、従来どおり
  // 親の現在値を読み直して返す（後方互換のフォールバック）。NULL
  // も「キュー内（status null）」の確定値として扱うため、記録済み
  // かどうかは result_status_recorded で区別する（targetVersion
  // の target_version_recorded と同じ考え方）。
  resultStatus: text("result_status"),
  resultStatusRecorded: integer("result_status_recorded")
    .notNull()
    .default(0),
  kind: text("kind", { enum: ["done", "redo"] }).notNull(),
  comment: text("comment"),
  completedSubtaskIds: text("completed_subtask_ids"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 「済」操作の後続処理への受け渡し台帳（item 139 ステップ3）。
// markWaitingDone と同じ DB バッチで pending 行を作る。ワーカーは
// claim で claimed に反転させてから処理し、resolve で delivered /
// failed を確定する。status の意味：
// - pending: 未処理（ワーカー待ち）
// - claimed: 処理中（claim_token を持つワーカーだけが resolve できる）
// - delivered: 後続処理が完了した（終端）
// - failed: 後続処理が失敗した（再取得の対象。attempts を数える）
// claim から10分以上経った claimed も再取得の対象（ワーカーが途中で
// 死んでも取りこぼさない）。「やり直し」（kind=redo）にはこの台帳には
// 作らず、対称の waiting_redo_deliveries に作る（subtask 611）。
export const WAITING_DONE_DELIVERY_STATUSES = [
  "pending",
  "claimed",
  "delivered",
  "failed",
] as const;
export type WaitingDoneDeliveryStatus =
  (typeof WAITING_DONE_DELIVERY_STATUSES)[number];

export const waitingDoneDeliveries = sqliteTable("waiting_done_deliveries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  operationId: text("operation_id").notNull().unique(),
  itemId: integer("item_id").notNull(),
  requestId: text("request_id").notNull(),
  status: text("status", { enum: WAITING_DONE_DELIVERY_STATUSES })
    .notNull()
    .default("pending"),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  claimToken: text("claim_token"),
  claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 「やり直し」操作の後続処理への受け渡し台帳（item 139 subtask 611）。
// waiting_done_deliveries と対称で、requestWaitingRedo と同じ DB
// バッチで pending 行を作る。ワーカーは claim → 処理 → resolve で
// 消化し、status の意味と再取得の条件は「済」と同じ（pending /
// claimed / delivered / failed、claim から10分以上で再取得可能）。
// 「済」と違うのは comment（本人のやり直し内容）を台帳行にも持つ
// こと：後続処理（修正作業の開始）はコメントの内容ごと届ける必要が
// あるため、ワーカーが応答記録を引き直さなくても台帳だけで着手
// できるようにする。
export const waitingRedoDeliveries = sqliteTable("waiting_redo_deliveries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  operationId: text("operation_id").notNull().unique(),
  itemId: integer("item_id").notNull(),
  requestId: text("request_id").notNull(),
  comment: text("comment").notNull(),
  status: text("status", { enum: WAITING_DONE_DELIVERY_STATUSES })
    .notNull()
    .default("pending"),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  claimToken: text("claim_token"),
  claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 対応待ちの間のキューの順位の待避（subtask 640、2026-11-20、
// Codex先生の設計）：対応待ちになった案件は原則キューから外し、
// 外す直前の順位をこのテーブルに確認依頼IDと一緒に保存する。
// 対応が終わったら、保存した前後の案件との相対順を優先して元の
// 位置へ戻す。rank は「現在のキュー順位」として使い続け、待避は
// ここにだけ持つ。1案件につき有効な待避は1件（item_id UNIQUE）。
// 元から順位がない案件には待避を作らず、解除時も自動で順位を
// 付けない。入退場と復帰は migration 0040 の DB トリガーで、
// ステータス遷移やサブタスク完了と同じ書き込みの中で確定する。
// restoreRank は復帰処理の途中値（位置を先に確定させてから
// ずらし・挿入するための作業列で、復帰完了時に行ごと消える）。
export const waitingQueueHolds = sqliteTable("waiting_queue_holds", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  itemId: integer("item_id").notNull().unique(),
  // 待避を作った確認依頼のID（items.waitingRequestId の当時の値）。
  requestId: text("request_id"),
  heldRank: integer("held_rank").notNull(),
  prevItemId: integer("prev_item_id"),
  nextItemId: integer("next_item_id"),
  restoreRank: integer("restore_rank"),
  // 復帰待ち（item 128、2026-11-20、migration 0043）：対応待ちから
  // 戻る際に、元の区間（固定順位で区切られた範囲）に空きがなく
  // 自動復帰できなかった待避に 1 が立つ。この間、案件は順位なし
  // のまま「順位の復帰待ち」として表示され、reorderItems への
  // 明示配置か updateItem の順位指定で待避ごと解消する。
  restorePending: integer("restore_pending").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 確認依頼のライフサイクル台帳（item 178 実装ステップ1、
// subtask 871、2026-11-21、Codex先生の設計、migration 0046）：
// 対応待ちの確認依頼1件＝1行で、その依頼の生まれ・解決・終了を
// 構造化状態として持つ。これまで依頼の状態は items の
// waitingRequestId（対応待ちの間だけ生きるID）と
// waitingOperations（応答の受領記録）に分散していたため、
// 「いま未解決の依頼がどれか」「いつ・どの操作で解決したか」を
// 1か所で読めなかった。ここを正とし、表示（確認カードの対象）
// は未解決（open）のレコードで決める。
// - kind: 依頼の種別。現在は本人の確認依頼 "confirmation" のみ。
// - state: "open"（未解決）／"resolved"（「済み」「やり直し」の
//   応答で解決。resolvedOperationId と resolvedKind を持つ）／
//   "closed"（応答なしに終了：手動解除・結果待ちへの遷移・
//   別依頼への差し替え等。解決操作IDは持たない）。
// 作成・解決・終了は migration 0046 の DB トリガーが、items /
// waitingOperations への書き込みと同じ文の中で確定させるため、
// どの経路で対応待ちを出入りしてもレコードが片方だけ残らない。
// requestId は一意（消費されたIDは再発行されない）。
// open は案件ごとに最大1件：migration 0056 の部分ユニーク
// インデックス（waiting_requests_one_open_per_item_unique、
// state='open' の行だけを対象）が DB で保証する。従来経路の
// 差し替えは、同 migration の単一トリガー
// （waiting_requests_replace_on_item_update）が「旧依頼の終了→
// 新依頼の発行」の順序で確定させる。
export const WAITING_REQUEST_KINDS = ["confirmation"] as const;
export type WaitingRequestKind = (typeof WAITING_REQUEST_KINDS)[number];

export const WAITING_REQUEST_STATES = ["open", "resolved", "closed"] as const;
export type WaitingRequestState = (typeof WAITING_REQUEST_STATES)[number];

export const waitingRequests = sqliteTable("waiting_requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  itemId: integer("item_id").notNull(),
  // このレコードが追う確認依頼のID（items.waitingRequestId と
  // 同じ値。open の間は案件の現在の依頼IDと一致する）。
  requestId: text("request_id").notNull().unique(),
  kind: text("kind", { enum: WAITING_REQUEST_KINDS })
    .notNull()
    .default("confirmation"),
  state: text("state", { enum: WAITING_REQUEST_STATES })
    .notNull()
    .default("open"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  // 解決・終了した時刻（open の間は NULL）。resolved では応答
  // 記録の作成時刻、closed では依頼IDが外れた書き込みの時刻。
  resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
  // 解決した応答の操作ID（waitingOperations.operationId）。
  // resolved のときだけ非 NULL。
  resolvedOperationId: text("resolved_operation_id"),
  // 解決した応答の種類（"done"＝済み／"redo"＝やり直し）。
  // resolved のときだけ非 NULL。
  resolvedKind: text("resolved_kind", { enum: ["done", "redo"] }),
  // 依頼が持つべき情報と掲載状態（対応待ち判定リファイン実装1、
  // item 139 subtask 974、2026-11-22、migration 0055、Codex先生の
  // 設計）：掲載判定は案件のステータスではなく依頼レコード自身で
  // 決める。publishedAt が非 NULL の open 依頼だけが本人の一覧
  // （対応待ち）に出る。NULL の間は未納品・未掲載で、対象物の
  // 納品（publishWaitingRequest）で掲載し、取り下げで NULL に
  // 戻す。ステータス遷移で生まれる依頼は遷移自体が納品の確定点
  // であるため、トリガーが publishedAt = createdAt で作る。
  // instruction は本人にしてほしいこと（変更点・確認項目を含み得る）、
  // targetLabel は対象物・確認先、targetVersion は対象の版／
  // デプロイID、prerequisites は着手に必要なもの、doneCriteria は
  // 何をもって「済」とするか。いずれも任意（従来経路の依頼は NULL）。
  instruction: text("instruction"),
  // 依頼文の生成元（item 139 subtask 1328、2026-11-23、migration
  // 0074、Codex先生の再々レビュー指摘・中）：1 = サーバーの自
  // 動充填・追随が書いた文面（確認サブタスクのタイトルから組
  // み立てた自動文面）、0 = それ以外（手で書かれた文面・文面
  // なし）。従来は「現在の確認集合から組み立てた自動文面との
  // 文字列一致」で由来を判定していたため、並べ替えで順序がず
  // れた自動文面が追随から外れ、手書き文面がタイトルと偶然一
  // 致すると書き換え対象になる誤判定が両方向にあった。自動
  // 充填・追随の書き換え対象は、この列が 1 の文面だけに限る。
  // 既存行は migration 0074 で一律 0（推測で 1 にしない：誤っ
  // た書き換えを避ける側に倒す）。
  instructionAuto: integer("instruction_auto").notNull().default(0),
  targetLabel: text("target_label"),
  targetVersion: text("target_version"),
  // 対象の確認サブタスク（対応待ち判定リファイン実装2のレビュー修正、
  // item 139 subtask 1067、2026-11-22）：単独依頼が「どのサブタスクの
  // 確認か」を明示的にひもづける。単独依頼への「済」はこの対象だけを
  // 完了し、他の確認サブタスクには触らない。NULL の単独依頼は依頼自体
  // の解決だけを行い、サブタスクは完了しない。従来経路の依頼は NULL
  // のまま、従来どおり案件全体から確認タスクを拾う。
  targetSubtaskId: integer("target_subtask_id"),
  // 応答方式（item 139 subtask 1267、2026-11-23、migration 0069、
  // Codex先生の再レビュー指摘1・高）：この依頼への「済み」「やり
  // 直し」が、案件全体の確認を完了する従来経路（"legacy"）か、
  // ひもづけた対象だけを完了する単独依頼（"standalone"）か。
  // 従来は応答時の案件ステータスで決めていたが、単独依頼を引き
  // 継いで対応待ちへ移すようになったため、確認Aだけにひもづいた
  // 単独依頼へ「済」を押すと legacy と判定され単独Bまで完了して
  // しまった。作成経路ごとに記録する：直接作る行
  // （createWaitingRequest／registerWaitingRecheck）は
  // 'standalone'、ステータス遷移でトリガーが作る行は列の DEFAULT
  // である 'legacy'（トリガーの INSERT は answer_mode を指定しな
  // いため作り直しは不要）。0069 の適用後は NULL の行は生まれな
  // いが、読み取り時は NULL の行だけ従来どおり案件のステータスで
  // 決める（後方互換の安全網）。既存行の埋め戻しは migration
  // 0070（subtask 1275）でやり直し、さらに migration 0071
  // （subtask 1281）で是正した：0070 は案件が参照する行を無条件
  // で legacy へ戻すため、0069 適用後に記録された standalone
  // （引き継ぎ済みの単独依頼）まで上書きし、属性プロファイルの
  // 条件も参照先が閉じた案件の単独依頼を誤分類した。0071 は
  // 作成経路を確認できる情報（直接作成の経路だけが書く属性、
  // 掲載の生まれ方）を優先し、証拠のない行はトリガーの出生
  // プロファイルに一致し、かつ案件が現在参照している行だけを
  // legacy へ戻す。さらに migration 0072（subtask 1285）で、
  // 0070／0071 の一括再判定が作成時の記録を捨て、掲載・取り
  // 下げで変わる列（published_at／updated_at）を証拠にしたた
  // めに残った両方向の誤分類を是正した：0072 は記録された値
  // を正とし、作成経路の証拠（直接作成だけが書く属性、参照
  // されていない open 行、順位の待避の作成時刻と依頼の作成
  // 時刻の関係）で誤りと証明できる open 行だけを直す。証拠
  // の無い曖昧な open 行は書き換えず、
  // listAmbiguousWaitingRequestModes で棚卸しして個別に判定
  // し、setWaitingRequestAnswerMode で反映する。実行時コード
  // が answer_mode を作成後に書き換える経路は、この個別判定
  // 用アクション以外に無い。さらに migration 0073（subtask
  // 1289、Codex先生の再々々々々レビュー指摘・高2件）で、
  // 0072 の証拠のうち2つを撤回した：(c) 順位の待避の作成時
  // 刻は依頼の作成時刻ではなく順位が待避された時刻であり、
  // 入場時に待避が作られない案件ではトリガー作成行でも待避
  // が明確に後になり、逆に作られた直後に引き継がれた単独
  // 依頼は同一ウィンドウに入るため、どちらの向きも証明にな
  // らない。(b) 参照されていない open 行も、参照の解除と行
  // の解決・終了が常に対だという前提はデータへの証明には
  // ならないため撤回した。0073 が残す証拠は (a) 直接作成だ
  // けが書く属性だけであり、(b)(c) の対象だった行は書き換
  // えず、棚卸しの定義を是正条件と一致させて（属性なしの
  // open 行は、参照の有無・待避の有無によらず）個別判定へ
  // 回す。棚卸しの範囲は 0073 適用時点の既存行だけに固定
  // する（waitingRequestModeInventoryScope）。
  answerMode: text("answer_mode", { enum: ["legacy", "standalone"] })
    .notNull()
    .default("legacy"),
  // 元のやり直し操作への参照（反映完了からの再確認登録、item 139
  // subtask 1047、2026-11-22、migration 0063、Codex先生の設計
  // 相談B）：registerWaitingRecheck が再確認として発行した依頼は、
  // 起点になった「やり直し」応答の操作ID（waitingOperations.
  // operationId）をここに持つ。その操作レコードから元の依頼ID・
  // 対象版・コメントへたどれる。従来経路・単独依頼・再確認でない
  // 依頼では NULL。
  sourceOperationId: text("source_operation_id"),
  prerequisites: text("prerequisites"),
  doneCriteria: text("done_criteria"),
  // 構造化質問とその回答（2026-11-28、本人要望「質問それぞれに
  // 選択と入力欄」）：questions は質問の配列の JSON 文字列
  // （[{text, options: string[], allowFreeText: boolean}]）。
  // answers は回答の配列の JSON 文字列
  // （[{index, selected_option, free_text}]）で、
  // answerWaitingRequest が解決時に書く。どちらも任意で、無い
  // 依頼（従来の instruction だけの依頼）は NULL のまま。
  questions: text("questions"),
  answers: text("answers"),
  // 冪等キー（第1ゲーム最終仕様 項目2＋論点A、item 139 subtask
  // 2146 フェーズ1、2026-12-02、migration 0078）：登録窓口
  // （createWaitingRequest）での重複防止キー。発生経路によら
  // ない識別子（案件ID・成果物ID・対象バージョン・アクション
  // 種別を基本とし、再確認が正当に必要な場合は試行番号などで
  // 別依頼として識別する）を呼び出し側が組み立てて渡す。
  // open の間だけ一意（migration 0078 の部分ユニークイン
  // デックス）。同じキーの open 依頼への再登録は新規作成せず、
  // 既存IDを維持して未入力項目の補完だけを行う（論点A：先に
  // 作られた既存IDを絶対に維持し、意味を決める項目＝対象
  // バージョン・確認対象は後から来た情報で上書きしない）。
  // 従来経路（ステータス遷移のトリガー作成）・再確認登録の
  // 依頼は NULL で、dedup の対象外（フェーズ1の適用範囲は
  // 直接作成の経路だけ）。
  dedupKey: text("dedup_key"),
  publishedAt: integer("published_at", { mode: "timestamp_ms" }),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 応答方式の個別判定の記録（item 139 subtask 1285、migration
// 0072）：作成経路の証拠が無く migration 0072 が書き換えな
// かった曖昧な open 依頼について、
// listAmbiguousWaitingRequestModes の棚卸しを見て個別に判定
// した結果を、依頼IDごとに1行で保持する。
// setWaitingRequestAnswerMode が判定の適用と同時に書く。棚
// 卸しはこの記録がある依頼を「判定済み」として除外する
// （証拠が無いままでは、判定後も証拠ベースの条件に一致し続
// けて棚卸しに残ってしまうため）。依頼IDは再発行されないた
// め、記録が別の依頼に再利用されることはない。
// subtask 1294（2026-11-23、Codex先生の再々々々々々レ
// ビュー指摘2・高）：方式の変更とこの記録は同一バッチで確
// 定させる（記録の request_id は、方式の UPDATE が確定さ
// せた行から引く）。片方だけが確定する状態は作らない。
export const waitingRequestModeJudgments = sqliteTable(
  "waiting_request_mode_judgments",
  {
    requestId: text("request_id").primaryKey(),
    answerMode: text("answer_mode", {
      enum: ["legacy", "standalone"],
    }).notNull(),
    judgedAt: integer("judged_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
);

// 応答方式の棚卸しの範囲（item 139 subtask 1289、migration
// 0073）：0070／0071／0072 の一括再判定にさらされたのは、
// 0073 の適用時点で存在した行だけである。それ以降に実行時
// コードが作る行は、作成時に記録された方式（直接作成＝
// 'standalone' 明示、トリガー作成行＝列 DEFAULT の
// 'legacy'）がそのまま正しく、由来が特定できない既存行と
// は言えない。0073 は適用時点の最大の行IDをこのテーブルへ
// 1行だけ記録し、listAmbiguousWaitingRequestModes はこの
// 範囲内の行だけを棚卸しの対象にする（是正条件との一致、
// subtask 1289 で棚卸しの定義を是正条件にそろえた）。
export const waitingRequestModeInventoryScope = sqliteTable(
  "waiting_request_mode_inventory_scope",
  {
    id: integer("id").primaryKey(),
    maxRequestRowId: integer("max_request_row_id").notNull(),
  },
);

// 陳腐化候補の確認記録（対応待ち判定リファイン実装3、item 139
// subtask 973、2026-11-22、Codex先生の設計 §3、migration 0059）：
// 「終わっているはずなのに本人の未処理として残っている候補」に
// ついて、本人へ確認を出した事実と次に確認してよい時刻を、候補
// ごとにボード側で保持する。これまでは監視（cron
// queue-idle-watchdog 手順0.5）が状態ファイルに候補キーと確認
// 日時を手書きして24時間抑制していたのを、仕組み化したもの。
// - 候補は2種類：対応待ちの確認依頼そのもの（candidateKey =
//   "request:<request_id>"、requestId を持つ）と、依頼レコードを
//   持たない ひろむ担当の未完了サブタスク（candidateKey =
//   "subtask:<subtask_id>"、subtaskId を持つ）。どちらか一方だけ
//   が非 NULL で、candidateKey はその由来と一致する（アクション
//   側で検証）。request_id・サブタスクIDは再発行されないため、
//   キーが別の候補に再利用されることはない。
// - evidenceFingerprint は確認時点の根拠の指紋（予定日時・案件の
//   報告や状態メモ・対象サブタスクの状態など、根拠になった材料
//   の要約文字列。監視側が組み立てて渡す）。現在の根拠の指紋が
//   保存値と違えば「新しい根拠が出た」として、次回確認時刻の
//   前でも再評価する（設計 §3：新しい根拠が出たときや再確認
//   時刻に達したときに再評価する）。
// - state: "confirmed"（確認済み。抑制判定の対象）／"claimed"
//   （通知権を保持中。subtask 1080 で追加：監視が通知を出す前に
//   claimStaleCheckNotification で原子的に取得する一時状態で、
//   送信成功後に recordStaleCheckConfirmation が confirmed へ
//   進める。取得したまま進まなかった claim は claimedAt から
//   一定時間を過ぎたら再評価の対象に戻る）／"resolved"
//   （候補が消えた・完了した等で監視側が閉じた。抑制には使わ
//   ず、再び確認を出したら recordStaleCheckConfirmation が
//   confirmed に戻して記録し直す）。
// - claimToken（subtask 1083、migration 0061）：現在の通知権の
//   トークン。claim の取得ごとに一意な値を発行し、state が
//   claimed の間だけ非 NULL。recordStaleCheckConfirmation は
//   このトークンと一致する claim_token を渡された場合だけ
//   confirmed へ進める（失効した claim を持つ古い実行の遅れて
//   届いた記録が、新しい claim や確認記録を上書きしないため）。
// - revision（subtask 1083、migration 0061）：更新ごとに+1 され
//   る版番号。resolveStaleCheckRecord の版照合はこの値で行う
//   （updated_at はミリ秒単位で、同ミリ秒の連続更新を区別でき
//   ないため）。
// 再評価してよいかどうかの判定は evaluateStaleCandidates が
// このテーブルを正として行う。
export const WAITING_STALE_CHECK_STATES = [
  "confirmed",
  "claimed",
  "resolved",
] as const;
export type WaitingStaleCheckState =
  (typeof WAITING_STALE_CHECK_STATES)[number];

export const waitingStaleChecks = sqliteTable("waiting_stale_checks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // 候補の同一性："request:<request_id>" または "subtask:<id>"。
  candidateKey: text("candidate_key").notNull().unique(),
  itemId: integer("item_id").notNull(),
  // 候補がサブタスク由来のときだけ非 NULL（requestId と排他）。
  subtaskId: integer("subtask_id"),
  // 候補が確認依頼由来のときだけ非 NULL（subtaskId と排他）。
  requestId: text("request_id"),
  evidenceFingerprint: text("evidence_fingerprint").notNull(),
  state: text("state", { enum: WAITING_STALE_CHECK_STATES })
    .notNull()
    .default("confirmed"),
  // 通知権を取得した時刻（state が claimed の間は非 NULL。
  // subtask 1080、migration 0060）。
  claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  // 現在の通知権のトークン（state が claimed の間だけ非 NULL。
  // subtask 1083、migration 0061）。
  claimToken: text("claim_token"),
  // 更新ごとに+1 される版番号（resolve の版照合に使う。
  // subtask 1083、migration 0061）。
  revision: integer("revision").notNull().default(1),
  // 本人へ確認を出した時刻（state が confirmed の間は非 NULL）。
  confirmedAt: integer("confirmed_at", { mode: "timestamp_ms" }),
  // 次に確認してよい時刻（通常は confirmedAt + 抑制時間）。
  nextCheckAt: integer("next_check_at", { mode: "timestamp_ms" }),
  // state が resolved になった時刻。
  resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
  note: text("note"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 再確認の登録予定（反映完了からの再確認登録、item 139 subtask
// 1047、2026-11-22、migration 0063、Codex先生の設計
// codex_stage23_waitingrecheck_consult_20261122.md 相談B の後段）：
// 「やり直し」起点の修正について、着手時点で元依頼をひもづけて
// 記録する「反映後に再確認を出す」予定。1件＝1行で、同一性は
// 元のやり直し操作（sourceOperationId、waitingOperations の
// operationId。一意で再発行されない）。
// - sourceRequestId は元の確認依頼のID（waitingRequests.requestId）。
//   元の操作レコード（kind='redo'）の requestId と一致すること
//   を作成時に検証する。
// - state: "planned"（登録待ち：修正の反映が済んでも、再確認の
//   登録が終わるまではここに残る。登録に失敗しても予定が残る
//   ため「反映済み・再確認の登録待ち」として再試行でき、通知の
//   欠落は listWaitingRecheckPlans の planned と発行済み依頼の
//   照合で回収できる）／"registered"（登録済み：
//   registeredRequestId に発行された再確認依頼のID、
//   registeredTargetVersion にその対象版、registeredAt に登録
//   時刻を持つ）。
// - targetSubtaskId は予定の時点で分かっている確認サブタスクの
//   ひもづけ（任意）。登録時に新依頼へ引き継ぐ（登録時の指定が
//   優先）。
// - subtask 1046（migration 0066）で、自動掲載のためのひもづけ
//   （targetEnvironment／expectedTargetVersion／登録ペイロード）と
//   照合状態（baselineVersion／lastCheckedAt／lastCheckedVersion／
//   holdReason／expectationNote）を追加した。照合は
//   processWaitingRecheckPlan（即時経路）と
//   reconcileWaitingRecheckPlans（定期経路）が同じ共通処理で
//   行い、許可が下りた場合だけ registerWaitingRecheck を呼ぶ。
export const WAITING_RECHECK_PLAN_STATES = ["planned", "registered"] as const;
export type WaitingRecheckPlanState =
  (typeof WAITING_RECHECK_PLAN_STATES)[number];

// 再確認の自動掲載の保留理由（subtask 1046、migration 0066、
// Codex先生の設計 codex_consult_item139_sub1046_20261123.md）：
// - version_unrecorded：対象版未記録（期待版または対象環境が
//   未記録で、照合のしようがない）
// - not_yet_live：未反映（現行版がひもづけ時点の版のままで、
//   期待版はまだ配信されていない）
// - superseded：対象版が差し替わった（現行版が期待版とも
//   ひもづけ時点の版とも違う。期待版はもう開けないため、旧版の
//   依頼は発行しない）
// - check_error：一時エラー（現行版を取得できなかった、また
//   は登録処理が失敗した。再照合で回収する）
export const WAITING_RECHECK_HOLD_REASONS = [
  "version_unrecorded",
  "not_yet_live",
  "superseded",
  "check_error",
  // 観測の鮮度・確認先を確認できなかった（subtask 1154、高2）：
  // 観測が古すぎる／観測時刻が未来・解釈不能／観測の確認先が
  // 予定の確認先と一致しないため、確認先で今開けることを確か
  // められなかった。
  "stale_observation",
  // 照合の後にひもづけが変更された（subtask 1154、中1）：照合
  // に使ったリビジョンが登録時点で進んでいたため、その照合
  // では登録せず、次回の照合で新しいひもづけで判定し直す。
  "expectation_changed",
  // 確認先未記録（subtask 1158、再レビュー高2）：観測が必要な
  // 予定（外部環境、または self で期待クライアント版がひもづ
  // く予定）なのに確認先ラベルが未記録で、観測の確認先を照合
  // できない。ひもづけは段階的に行える設計のため保存時には失
  // 敗させず、照合で掲載に進めず保留として記録する（対象版未
  // 記録と同じ扱い）。
  "destination_unrecorded",
  // 現行版をサーバー側で取得できない（subtask 1164、再々レ
  // ビュー高）：登録直前の決定打の照合は、呼び出し側の観測
  // ではなくサーバープロセス自身が取得した現在の配信版で行
  // う。その環境・軸の取得方法がサーバーに登録されていない
  // （または取得に失敗した）ため、呼び出し側の観測が一致し
  // ていても掲載まで進めず保留する。一時エラー（check_error）
  // とは区別する：再照合だけでは解消せず、取得方法の登録が
  // 要る。
  "live_version_unresolvable",
] as const;
export type WaitingRecheckHoldReason =
  (typeof WAITING_RECHECK_HOLD_REASONS)[number];

// 対象環境「self」の識別子（subtask 1046）：このボード自身が
// 対象で、現行版は自プロセスの CLIENT_BUILD_ID が正になる。
// それ以外の値は外部成果物の識別子で、現行版は呼び出し側の
// 観測で渡す。
export const WAITING_RECHECK_SELF_ENVIRONMENT = "self";

export const waitingRecheckPlans = sqliteTable("waiting_recheck_plans", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  itemId: integer("item_id").notNull(),
  sourceRequestId: text("source_request_id").notNull(),
  sourceOperationId: text("source_operation_id").notNull().unique(),
  targetSubtaskId: integer("target_subtask_id"),
  state: text("state", { enum: WAITING_RECHECK_PLAN_STATES })
    .notNull()
    .default("planned"),
  registeredRequestId: text("registered_request_id"),
  registeredTargetVersion: text("registered_target_version"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  registeredAt: integer("registered_at", { mode: "timestamp_ms" }),
  // 自動掲載のひもづけと照合状態（subtask 1046、migration
  // 0066）。意味は migration 0066 のコメントと
  // WAITING_RECHECK_HOLD_REASONS の定義が正。
  targetEnvironment: text("target_environment"),
  expectedTargetVersion: text("expected_target_version"),
  expectedTargetLabel: text("expected_target_label"),
  expectedInstruction: text("expected_instruction"),
  expectedPrerequisites: text("expected_prerequisites"),
  expectedDoneCriteria: text("expected_done_criteria"),
  baselineVersion: text("baseline_version"),
  lastCheckedAt: integer("last_checked_at", { mode: "timestamp_ms" }),
  lastCheckedVersion: text("last_checked_version"),
  holdReason: text("hold_reason", { enum: WAITING_RECHECK_HOLD_REASONS }),
  expectationNote: text("expectation_note"),
  // 起動経路の接続・確認先での版照合・ひもづけのリビジョン
  // （subtask 1046 の完成品レビュー指摘修正、subtask 1154、
  // migration 0067）。意味は migration 0067 のコメントが正。
  deploySubtaskId: integer("deploy_subtask_id"),
  expectedClientVersion: text("expected_client_version"),
  baselineClientVersion: text("baseline_client_version"),
  lastCheckedClientVersion: text("last_checked_client_version"),
  expectationRevision: integer("expectation_revision")
    .notNull()
    .default(1),
});

// 手動のキュー除外（item 178 実装ステップ4、subtask 874、
// 2026-11-21、834の設計、migration 0047）：行がある案件＝本人
// が手動でキューから外すと決めた案件。除外は順位そのもの
// （items.rank）とは独立の明示状態としてここにだけ持つ：
// - 順位データは書き換えない（rank はそのまま残る）。
// - 対応待ちの待避・復帰（migration 0040 のトリガー群）は
//   waiting_queue_holds と items.rank だけを扱い、このテーブル
//   には触れないため、自動復帰が除外を勝手に解除することは
//   構造的にあり得ない。
// - 書き換えるのは setQueueExcluded アクションだけ（案件削除
//   時は deleteItem が同じバッチで行も消す）。
// ステップ4では除外に基づく自動変更は一切しない（順位を自動
// で外すのはステップ5の範囲）。
export const queueExclusions = sqliteTable("queue_exclusions", {
  itemId: integer("item_id").primaryKey(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 自動掃除の待避（item 178 実装ステップ5、subtask 873、
// 2026-11-21、834の設計、migration 0048）：ステップ4の候補条件
// （未来予定だけ／未完了サブタスク0件）に当たる案件を自動で
// キューから外す際、外す直前の順位をここに退避する。対応待ちの
// waitingQueueHolds と同等の並行実装で、理由（reason）も持つ。
// - heldRank / prevItemId / nextItemId が元の位置の記録で、
//   items.rank そのものは書き換えない（待避中は NULL）。
// - 条件が解消されたら元の区間への復帰を試み、空きが無ければ
//   restorePending=1 の「順位の復帰待ち」として保持する。
// - 手動除外（queue_exclusions）がある案件・待ちステータス・
//   固定中・作業中の案件は対象にしない（migration 0048 の
//   queue_cleanup_conditions とトリガーが担保）。
// - 入退場と復帰は migration 0048 の DB トリガーで、条件を変える
//   書き込みと同じトランザクションの中で確定する。
export const queueCleanupHolds = sqliteTable("queue_cleanup_holds", {
  itemId: integer("item_id").notNull().unique(),
  reason: text("reason").notNull(),
  heldRank: integer("held_rank").notNull(),
  prevItemId: integer("prev_item_id"),
  nextItemId: integer("next_item_id"),
  restoreRank: integer("restore_rank"),
  restorePending: integer("restore_pending").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 手動の並べ替えの学習・第1段階（item 139 subtask 963、2026-11-22、
// Codex先生の相談4の設計）：手動の並べ替え1回＝1行の記録。第1段階
// は「記録のみ」で、集計・提案・自動適用は後の段階の範囲。この
// テーブルへの書き込みは saveRankOrderWithReorderEvent（server/src/
// actions.ts）が、手動の並べ替えアクション（moveItemRank／
// reorderItems／reorderQueueBlock）の順位保存と同じトランザクションで
// だけ行う。自動の順位変更（着手の採番・待避／復帰・完了時の詰め直し
// 等）はここに書かない。
// - operation：move_up（1つ上げ・複数段の上げも含む）／move_down
//   （1つ下げ・複数段の下げも含む）／move_to_top（先頭へ）／
//   move_to_bottom（後回し）。先頭・末尾への移動は上げ／下げより
//   そちらを優先する。
// - source：記録したアクション（move_item_rank／reorder_items／
//   reorder_queue_block）。
// - overtaken_item_ids：追い越した案件の id 配列（JSON文字列）。
//   先頭への移動で複数追い越しても1イベントにまとめる。動かされた
//   側（追い越されたことで順位がずれただけの案件）には行を作らない。
//   追い越した案件は、保存前後で対象との相対順が逆転した案件から
//   求める（2026-11-22、subtask 963 のレビュー中1：欠番を詰めながら
//   移動しても取りこぼさない。順位の範囲では判定しない）。
// - operation_id：1回の手動並べ替え操作を一意に識別する ID
//   （クライアント発行。無い場合はサーバーが生成する）。順位保存と
//   イベント挿入は同じトランザクションで確定させる（2026-11-22、
//   subtask 963 のレビュー高）。応答が失われて再送された場合も、
//   同じ operation_id では1イベントだけが残る（再送は記録済みの
//   イベントを返して成功扱いにする）。
// - blocked_reason_counts／future_reason_counts：操作時点の理由別
//   件数（JSON。classifySubtaskAvailability の reason 別）。件数だけ
//   では後日の集計で理由を復元できないため（2026-11-22、subtask
//   963 のレビュー中2）。
// - 属性は構造化されたものだけ：category／priority／deadline／
//   est_start_at は移動時点の案件の値。requester（依頼元）はボード
//   に構造化フィールドが無いため現状は常に NULL。NULL は「依頼元
//   なし」ではなく「不明・未収集」を意味する（2026-11-22、subtask
//   963 のレビュー中2）。依頼元や明示的な依存関係を使う集計は、
//   取得元が整備されデータが揃ってから有効にする（第2段階以降）。
//   確認待ちの依存関係は、構造化された記録として confirmation_
//   subtask_count（waiting_role='confirmation' の未完了件数）と
//   blocked_reason_counts の confirmation_role を併せ持つ。サブタスク
//   間の明示的な依存フィールドはボードに無い。
// - open／startable／future／blocked の件数は listSummary の
//   work_availability と同じ分類で数えたもの。executable は
//   startable が1件以上あること。confirmation_subtask_count は
//   waiting_role='confirmation' の未完了サブタスク件数（確認待ち
//   という依存関係の構造化された記録。サブタスク間の明示的な依存
//   フィールドはボードに無い）。
// 案件を削除したら、その案件の行も deleteItem が同じバッチで消す
// （queue_exclusions と同じ扱い）。
export const QUEUE_REORDER_OPERATIONS = [
  "move_up",
  "move_down",
  "move_to_top",
  "move_to_bottom",
] as const;
export type QueueReorderOperation =
  (typeof QUEUE_REORDER_OPERATIONS)[number];

export const QUEUE_REORDER_SOURCES = [
  "move_item_rank",
  "reorder_items",
  "reorder_queue_block",
] as const;
export type QueueReorderSource = (typeof QUEUE_REORDER_SOURCES)[number];

export const queueReorderEvents = sqliteTable("queue_reorder_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // 1回の手動並べ替え操作を一意に識別する ID（再送の再生用）。
  // 既存行（0052 以前）は NULL のまま残る（UNIQUE 制約は NULL を
  // 複数許す）。
  operationId: text("operation_id").unique(),
  // operation_id が識別するリクエスト内容の指紋（subtask 1021、
  // 0054 で追加）：経路・対象案件・方向や要求順序を含むリクエスト
  // 内容からサーバーが作る文字列。再送の再生チェックでは、記録済み
  // イベントの指紋と今回のリクエストの指紋が一致する場合だけ
  // 「同じ操作の再送」として扱い、内容の違うリクエストは同じ
  // operation_id でも流用として失敗させる。reorderItems の指紋に
  // は expected_rank_snapshot（順位と固定状態の前提）も含む
  // （subtask 1023）。0054 以前の行は NULL で、その場合は同じ
  // リクエストかどうか内容を確認できないため、再送としては
  // 扱わない（subtask 1023、Codex 再々レビュー中②）。
  requestFingerprint: text("request_fingerprint"),
  itemId: integer("item_id").notNull(),
  fromRank: integer("from_rank"),
  toRank: integer("to_rank").notNull(),
  operation: text("operation", { enum: QUEUE_REORDER_OPERATIONS }).notNull(),
  source: text("source", { enum: QUEUE_REORDER_SOURCES }).notNull(),
  overtakenItemIds: text("overtaken_item_ids").notNull().default("[]"),
  // 追い越した案件の移動時点のカテゴリの配列（JSON文字列、
  // overtaken_item_ids と同じ並び。第2段階＝集計、subtask 1048、
  // 0063 で追加）。相手との比較（追い越した相手のカテゴリ集計）
  // のために新規イベントから保存する。0063 以前の既存行は NULL
  // のまま残り、「属性不明」として集計で区別する（属性が無いこと
  // と、追い越しが無かったことは区別する。新規行で追い越しが
  // 無い場合は "[]" を保存する）。
  overtakenCategories: text("overtaken_categories"),
  category: text("category").notNull(),
  priority: text("priority", { enum: PRIORITIES }),
  deadline: text("deadline"),
  estStartAt: text("est_start_at"),
  requester: text("requester"),
  openSubtaskCount: integer("open_subtask_count").notNull().default(0),
  startableSubtaskCount: integer("startable_subtask_count")
    .notNull()
    .default(0),
  futureSubtaskCount: integer("future_subtask_count").notNull().default(0),
  blockedSubtaskCount: integer("blocked_subtask_count").notNull().default(0),
  confirmationSubtaskCount: integer("confirmation_subtask_count")
    .notNull()
    .default(0),
  // 操作時点の理由別件数（JSON。reason → 件数）。
  blockedReasonCounts: text("blocked_reason_counts")
    .notNull()
    .default("{}"),
  futureReasonCounts: text("future_reason_counts").notNull().default("{}"),
  executable: integer("executable").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 手動の並べ替えの学習・第2段階（集計）の訂正（item 139 subtask
// 1048、2026-11-22、Codex先生の相談5と stage2/3 相談の設計、
// 0063 で追加）：集計は読み取り（getReorderLearning）がイベント
// から都度計算し、集計テーブルは作らない。本人の訂正だけをこの
// テーブルに保存する。訂正は次の3種類で、扱いを区別する：
// - event_exclusion（操作単位の除外）：event_id が指す移動操作を
//   学習対象から外す。有効操作数と傾向の集計から除かれる。行を
//   消すと復元される。
// - tendency_disabled（傾向単位の「提案に使わない」）：
//   tendency_key（＝カテゴリ）単位で、その傾向を stage3 の提案
//   に使わない指定。集計の票数は変えない（除外とは別物）。
// - tendency_note（傾向の説明の書き換え）：tendency_key 単位で
//   本人が付け替えた説明文を note に持つ。票数も提案可否も
//   変えない。note を空にして保存すると行ごと消す（書き換えの
//   取り消し）。
// 同じ対象への同じ種類の訂正は1行だけ（0063 の部分ユニーク
// インデックス）。案件を削除しても訂正は残る（イベント側は
// deleteItem で消えるため、残った event_exclusion は対象不在の
// 行として集計に影響しない）。
export const QUEUE_REORDER_CORRECTION_KINDS = [
  "event_exclusion",
  "tendency_disabled",
  "tendency_note",
] as const;
export type QueueReorderCorrectionKind =
  (typeof QUEUE_REORDER_CORRECTION_KINDS)[number];

export const queueReorderCorrections = sqliteTable(
  "queue_reorder_corrections",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    kind: text("kind", { enum: QUEUE_REORDER_CORRECTION_KINDS }).notNull(),
    // event_exclusion のときだけ値を持つ（対象のイベント ID）。
    eventId: integer("event_id"),
    // tendency_disabled／tendency_note のときだけ値を持つ
    // （傾向の単位＝カテゴリ名）。
    tendencyKey: text("tendency_key"),
    // tendency_note のときの説明文。
    note: text("note"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
);

// 手動の並べ替えの学習・第3段階（個別提案）（item 139 subtask
// 1049、2026-11-23、Codex先生の stage2/3 相談の設計、0065 で
// 追加）：「本人が選んで反映する個別提案」。対象は「新規案件を
// キューに入れる位置」に絞る（既存案件の並べ替えの提案はしない）。
// 提案1件＝1行で、前提と結果を両方残す：
// - 前提：生成時点のキューの並び（premise_queue＝順位行の
//   [id, rank, 固定か] の JSON）と、根拠傾向（basis_*：対象カテゴ
//   リの傾向の方向・票数・逆向き数）と、参照操作（reference_
//   event_ids：根拠になった queue_reorder_events の ID の JSON）。
// - 位置：proposed_index は生成時点のキューの並びへの挿入位置
//   （0始まり）。before_item_id／after_item_id はその前後の案件
//   （先頭なら before は NULL、末尾なら after は NULL）。
// - 結果：status が本人の回答と提案の運命を表す。approved＝
//   提案どおりの位置で承認して投入、approved_elsewhere＝別位置
//   を選んで投入、rejected＝却下、expired＝前提（キューの並びや
//   対象の状態）が変わって失効。expired のうち保存が競合した
//   ものは save_result='conflict' を併せて残す。保存まで確定し
//   たものは save_result='saved' と、実際に付いた順位
//   （applied_index／applied_rank）を持つ。
// - 提案由来の投入は queue_reorder_events に記録しない（学習
//   根拠に足さない＝自己強化の防止）。提案と結果の記録はこの
//   テーブルが担い、採用率はここから数える（同じ位置で承認÷
//   回答済み＝approved＋approved_elsewhere＋rejected）。
// - 未回答（pending）の提案は案件ごとに最大1件（0065 の部分
//   ユニークインデックス）。
export const QUEUE_REORDER_PROPOSAL_STATUSES = [
  "pending",
  "approved",
  "approved_elsewhere",
  "rejected",
  "expired",
] as const;
export type QueueReorderProposalStatus =
  (typeof QUEUE_REORDER_PROPOSAL_STATUSES)[number];

export const QUEUE_REORDER_PROPOSAL_SAVE_RESULTS = [
  "saved",
  "conflict",
] as const;
export type QueueReorderProposalSaveResult =
  (typeof QUEUE_REORDER_PROPOSAL_SAVE_RESULTS)[number];

export const queueReorderProposals = sqliteTable(
  "queue_reorder_proposals",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    // 提案の対象（キューへ入れる新規案件）。
    itemId: integer("item_id").notNull(),
    // 生成時点の対象カテゴリ（表示・照合用に固定する）。
    itemCategory: text("item_category").notNull(),
    // 提案する挿入位置（生成時点のキューの並びへの0始まり位置）。
    proposedIndex: integer("proposed_index").notNull(),
    beforeItemId: integer("before_item_id"),
    afterItemId: integer("after_item_id"),
    // 根拠傾向（対象カテゴリの傾向の写し）。
    basisCategory: text("basis_category").notNull(),
    basisDirection: text("basis_direction", {
      enum: ["up", "down"],
    }).notNull(),
    basisTotalCount: integer("basis_total_count").notNull(),
    basisReverseCount: integer("basis_reverse_count").notNull(),
    // 参照操作（根拠になったイベント ID の JSON 配列）。
    referenceEventIds: text("reference_event_ids").notNull().default("[]"),
    // 前提：生成時点のキューの並びの指紋（JSON）。
    premiseQueue: text("premise_queue").notNull(),
    status: text("status", { enum: QUEUE_REORDER_PROPOSAL_STATUSES })
      .notNull()
      .default("pending"),
    // 実際に投入した位置と順位（投入が確定した提案だけが持つ）。
    appliedIndex: integer("applied_index"),
    appliedRank: integer("applied_rank"),
    saveResult: text("save_result", {
      enum: QUEUE_REORDER_PROPOSAL_SAVE_RESULTS,
    }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    respondedAt: integer("responded_at", { mode: "timestamp_ms" }),
  },
);

// Activity lines (「いま何をしているか」), keyed by assignment:
// (display name × item_id). Since the 2026-11-19 per-assignment rework
// (Codex review of f2dce38, 指摘2) one person can hold a separate stored
// line per item they are working on, plus at most one generic line with
// item_id NULL (the person's free-form current line, shown in the roster
// / idle rows). Uniqueness is on (name, COALESCE(item_id, -1)) via the
// `people_activities_name_item_unique` index (migration 0036 replaced
// the old name-only unique index). When no row exists for an assignment,
// the client derives a fallback line from the open work itself.
export const peopleActivities = sqliteTable("people_activities", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  activity: text("activity").notNull(),
  // 版トークン（2026-11-18、第5ラウンド指摘2）：この行を最後に書いた
  // 操作を識別する一意なトークン。着手（startWork）が活動文を書く
  // ときに自分のトークンを保存し、補償（取り消し）は「トークンが
  // 着手時のものと一致する行」だけを復元・削除する。対象行への後続
  // の書き込みは、migration 0029 のトリガーがトークンを自動で別値
  // へ更新するため、別操作が同じ文面・同じリンクで書き直した行は
  // 値が一致しても補償対象にならない。
  // 第10ラウンド指摘2（2026-11-19）：新規作成はすべての経路
  // （startWork / setActivity）で必ず固有のトークンを付け、既存の
  // NULL は migration 0035 が固有値で補った。以前は setActivity の
  // 新規作成だけが NULL のまま作られ、startWork が NULL を読んだ
  // 後に別操作が活動文を削除→再作成すると新しい行も NULL になり、
  // 古い試行の CAS（IS NULL）が新しい行に通ってしまう穴があった。
  // この列が NULL の行はもう生まれない（NULL は「どの版でもない」
  // ではなく単に移行前の残り、という扱いも 0035 で解消済み）。
  writeToken: text("write_token"),
  // この活動文が指す案件（任意）。表示・リンク専用で、キューの
  // 「作業中」点灯には一切使わない（2026-11-18 の根本修正：点灯は
  // 開始済み・未完了サブタスクの有無だけに一本化。活動文ベースの
  // 点灯は同日に一度導入したが、開始していない案件が光る誤点灯の
  // ため Codex先生の処方で廃止した）。NULL は案件を指していない
  // 通常の活動文。
  itemId: integer("item_id"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// アクション: 複数のサブタスク（案件をまたいでもよい）を束ねる単位。
// 例：「記事まとめて口調変更」のように、複数記事の同種サブタスクを
// 1つの作業として扱う。名前と優先度を持ち、サブタスクは最大1つの
// アクションにだけ所属できる（subtasks.action_id）。
export const actionGroups = sqliteTable("action_groups", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  priority: text("priority", { enum: PRIORITIES }),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// One row = one サブタスク: a small step carved out of a parent item.
// `done` is 0/1. `startAt`/`endAt` are optional naive local datetime
// strings (same convention as items) so a subtask can appear as its own
// bar on the timeline. Subtasks are deleted together with their parent.
// `priority` はサブタスク単位の優先度（未設定可）。`actionId` は所属
// アクション（最大1つ、未所属は null）。
export const SUBTASK_STAGES = ["todo", "working", "artifact", "review", "done"] as const;
export const SUBTASK_EVENT_KINDS = [
  "started", "step_planned", "step_done", "artifact", "report", "waiting_created",
  "waiting_resolved", "returned", "suspended", "resumed", "done", "skipped",
] as const;
export const ESTIMATE_SOURCES = ["route_worktype", "route", "manual"] as const;

export const subtasks = sqliteTable("subtasks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  itemId: integer("item_id").notNull(),
  title: text("title").notNull(),
  people: text("people"),
  priority: text("priority", { enum: PRIORITIES }),
  actionId: integer("action_id"),
  done: integer("done").notNull().default(0),
  startAt: text("start_at"),
  endAt: text("end_at"),
  // 計画的な中断（2026-11-19、item 97 / subtask 388、Codex先生の推奨案）：
  // startAt は「初回開始時刻」として保持し、中断では消さない。
  // pausedAt = 計画的な中断に入った日時（naive local datetime 文字列、
  // 中断中でなければ null）。activeSince = 今回の稼働区間の開始日時
  // （再開時に記録する。中断で区切られた区間は workedSeconds 側へ
  // 積み上がるため、現在の区間の起点だけを持つ）。workedSeconds =
  // 中断・完了で区切られた完了済み稼働区間の合計秒（実働。中断時間
  // は含まない）。「作業中」（点灯）の定義は「開始済み・未完了・
  // pausedAt が空」で、中断中は点灯に数えない。書き込みは
  // updateSubtask の pause_at / resume_at 引数が唯一の入口で、汎用
  // フィールドとしては公開しない。
  pausedAt: text("paused_at"),
  activeSince: text("active_since"),
  workedSeconds: integer("worked_seconds").notNull().default(0),
  estStartAt: text("est_start_at"),
  estEndAt: text("est_end_at"),
  // 進捗バー（2026-11-18、item 97）：progressPct は 0〜100 の整数の
  // 進捗率（未記録は null。表示側は未着手=0%・完了=100% として扱う）。
  // estMinutes は開始時に記録する推定時間（分、表示用。未記録は null
  // で表示しない）。バーの色は表示側が経過時間と推定から自動判定する。
  progressPct: integer("progress_pct"),
  lastSignalAt: integer("last_signal_at"),
  stage: text("stage", { enum: SUBTASK_STAGES }).notNull().default("todo"),
  suspendReason: text("suspend_reason"),
  estSource: text("est_source", { enum: ESTIMATE_SOURCES }),
  estMinutes: real("est_minutes"),
  // 件数方式の進捗（2026-11-18、Codex先生レビューで正に変更）：個数で
  // 数えられる作業は割合ではなく件数を正として保持し、割合は表示側が
  // done/total から導出する。どちらかが記録されているサブタスクを
  // 件数方式として扱う。total が null / 0 の間は割合を出さず
  // 「件数未確定」と表示する。
  progressDoneCount: integer("progress_done_count"),
  progressTotalCount: integer("progress_total_count"),
  // 進捗バーの時間目安の起点（2026-11-19、item 97）：最後に実績
  // （progress_pct／件数）が記録された時点、または再開・開始の
  // 時点（naive local datetime 文字列、未記録は null）。クライアント
  // はこの時点から推定ペースで伸びる淡い「時間目安」をバーの先端に
  // 描く（上限は次の節目−1・実績+5・79% の最小値）。paused_at 等と
  // 同様、汎用フィールドとしては公開せず、サーバーが次の規則でのみ
  // 設定する：(1) updateSubtask で進捗フィールドのいずれかが実際に
  // 変化したら書き込み時刻、(2) resume_at による再開時は再開時刻、
  // (3) 開始遷移で書き込み後に progress_pct が非 null なら開始時刻。
  // pause_at では変更しない（再開時に active_since と同時にそろう
  // ため、中断期間が経過に混ざらない）。完了でも変更しない。
  // migration 0033 が列追加と、開始済み・未完了で progress_pct が
  // 記録済みの既存行へのバックフィル（= updated_at）を行った。
  progressAnchorAt: text("progress_anchor_at"),
  // 差し戻し中フラグ（2026-11-18、Codex先生レビュー対応）：現在
  // 差し戻し中かどうかを表す真偽値（0/1）。実行記録の first_pass
  // （過去に初回で失敗したか）とは別物で、差し戻しが解消されたら
  // 下ろす。進捗バーの「差し戻し」表示はこのフラグだけを見る。
  // 既存行は初期値 0（オフ）で、first_pass=false だけを根拠に
  // 自動で立てない。
  isReturned: integer("is_returned").notNull().default(0),
  // 宿題フラグ（item 139 subtask 1019、2026-11-22、migration
  // 0062、Codex先生の設計相談「宿題タグと依存関係」の導入ステッ
  // プ1）：ステータスと独立したフラグで、「キューに入っていなく
  // ても、キューの着手可能な作業が無い時間に消化してよい」こと
  // を示す。着手の単位に合わせてサブタスクに持たせ、案件側の
  // 設定（items.homeworkDefault）は新規サブタスクへの初期値と
  // して使う。自動着手の有効化は導入ステップ2の範囲で、この段
  // 階ではフラグ・着手可能時刻・一覧の提供まで。
  isHomework: integer("is_homework").notNull().default(0),
  // 着手可能になった時刻（naive local datetime 文字列、未記録は
  // null）：宿題同士の消化順（この時刻が古い順、同点は作成順）
  // の根拠。サーバー（actions.ts の maintainHomeworkReadyAt）
  // がサブタスクの書き込み時に維持する：既存の作業可能性4分類
  // で startable な間だけ値を持ち、それ以外（完了・ブロック・
  // 未来予定・宿題オフ）では null に戻す。時間の経過だけで
  // startable になった行は書き込みが無いため null のままで、
  // 読み取り側（listHomework）が作成時刻と開始予定ゲートから
  // 実効値を補う。
  homeworkReadyAt: text("homework_ready_at"),
  // 確認依頼に紐づく役割（subtask 640、2026-11-20）：WAITING_ROLES
  // のいずれか、未指定は NULL。意味は WAITING_ROLES の定義コメント
  // を参照。キューの入退場と「済」で完了する対象の判定に使う。
  waitingRole: text("waiting_role", { enum: WAITING_ROLES }),
  // 実行記録（PoC）: どの経路で実行したか（直接／サブエージェント／
  // ブラウザ／ぴーたん）、試行回数（既定1）、初回で成功したか（0/1、
  // 未記録は null）。効率分析のために完了時に残す。
  route: text("route"),
  attempts: integer("attempts").notNull().default(1),
  firstPass: integer("first_pass"),
  // 比較のための着手時記録（2026-11-19、検証タブ統計改善、Codex先生の
  // 助言）：workType = 作業種別（自由文字列）、initialRoute = 最初に
  // 割り当てた経路（ROUTES のいずれか）、altRoutes = 他に使えた経路
  // （経路名の JSON 配列文字列）、difficulty = 難度（通常／難しい）。
  // いずれも任意記録で未記録は NULL のまま（バックフィルしない）。
  // 検証タブは「記録率」として未記録の割合自体を表示し、altRoutes が
  // 記録された作業だけを対象に経路同士を比べられるようにする。
  workType: text("work_type"),
  initialRoute: text("initial_route", { enum: ROUTES }),
  altRoutes: text("alt_routes"),
  difficulty: text("difficulty", { enum: DIFFICULTIES }),
  // 失敗の記録（2026-11-18）：first_pass=false のときに埋める。
  // failureCause = なぜ初回で通らなかったか、recoveryMethod = どう
  // やり直して成功したか、failureOutcome = やり直してもダメだった
  // 場合の最終結果（成功なら NULL）。いずれも未記録は NULL。
  failureCause: text("failure_cause", { enum: FAILURE_CAUSES }),
  recoveryMethod: text("recovery_method", { enum: RECOVERY_METHODS }),
  failureOutcome: text("failure_outcome", { enum: FAILURE_OUTCOMES }),
  // リカバリの詳しい中身（2026-11-18）：リカバリ方法が「手順・やり方を
  // 変えた」「仕様やツールを直した」のときに、何をどう変えたか
  // （変更前→変更後）を自由文で残す。統計を改善に使うための本文で、
  // 長文になり得るため listSummary のポーリングには載せない（検証
  // タブのドリルダウンが getFailureRecords で遅延取得する）。
  recoveryDetail: text("recovery_detail"),
  lessonDraft: text("lesson_draft"),
  // 版トークン（2026-11-18、第5ラウンド指摘2）：この行を最後に書いた
  // 操作を識別する一意なトークン。着手（startWork / createSubtask）が
  // 行を作るときに自分のトークンを保存し、補償（取り消し）は「ID＋
  // トークンが着手時のものと一致する行」だけを削除する。対象行への
  // 後続の書き込みは、migration 0029 のトリガーがトークンを自動で
  // 別値へ更新するため、作成後に編集された行は補償で消えない。
  // 着手以外で作られた行や移行前の行は NULL。
  // 第6ラウンドでの利用拡大：updateSubtask の着手遷移は試行ごとの
  // トークンを子の更新で書き、親 UPDATE の EXISTS 条件にもその
  // トークンを含める（子の CAS が0行なら親も更新されない、指摘1）。
  // また更新経由の補償（保存前への復元）も、値ではなくこのトークン
  // の一致を条件にする（後続操作が同値を保存して版だけ進んだ行を
  // 古い値に戻さない、指摘2）。
  writeToken: text("write_token"),
  // 表示上の重要度（visibility、合意Aの3分離の1つ）は
  // subtask_visibility テーブルが保持する（行が無ければ
  // standard。subtasks への列追加にしない理由は migration
  // 0080 のコメントを参照）。
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  // 内容の最終変更時刻（items.contentUpdatedAt と同じ意味・同じ運用）。
  // タイトル・完了・期間・実行記録などの内容変更のときだけ進める。
  contentUpdatedAt: integer("content_updated_at", { mode: "timestamp_ms" }),
});

// 自動作業中プレゼンス（item 139 subtask 2056、2026-12-01、
// migration 0076）：「いま誰が・どの案件で・実働しているか」の
// 所在を、サブタスク（開始記録）とは分離して保持する。書き手は
// ランタイム側（委託漏れ照合ワーカーとメイン）で、external_ref
// （spawn やブラウザタスクの一意キー）単位で upsert し、生存中
// は heartbeatAtMs を更新する。listSummary は endedAtMs が無く
// ハートビートが TTL 以内の行だけを auto_working として返し、
// ライブ画面のタイル表示にだけ使う。順位・掃除・作業中判定
// （live_subtasks）には一切影響しない。時刻は TTL 計算を単純に
// するため、他のテーブルの timestamp_ms（Date）とは違い、エポッ
// クミリ秒の整数で保持する。
export const workPresence = sqliteTable("work_presence", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // 実働している人の正規名（REGULAR_ROSTER の名前。別名は書き手
  // 側と reportWorkPresence の寄せで正規名に揃える）。
  personName: text("person_name").notNull(),
  // 対象の案件。案件に紐づかない作業は NULL（第一段では
  // listSummary に載せない。将来の拡張用に保持だけする）。
  itemId: integer("item_id"),
  // 担当サブタスク（item 291 subtask 2107、migration 0077）：
  // 書き手が「どのサブタスクの作業か」を特定できた場合にだけ
  // 入る。listSummary は、この値がその案件の live なサブタスク
  // （開始済み・未完了・中断中でない）を指す行だけを開始記録へ
  // の参加として扱い、タイルとキュー行が同じ参加者集合を見る
  // ための紐付けに使う。特定できない行は NULL（案件単位の
  // 所在のまま）。
  subtaskId: integer("subtask_id"),
  // 実働の経路：browser＝ブラウザ経由の外部AI、subagent＝サブ
  // エージェント、main＝みゅーちゃん自身の直接作業、
  // external＝自前のコンピューターで動く外部AI（ぴーたんdot 等、
  // item 139 subtask 2293）。SQLite の text 列で TS レベルの
  // enum だけのため、値の追加にマイグレーションは要らない。
  source: text("source", {
    enum: ["browser", "subagent", "main", "external"],
  }).notNull(),
  // 書き手側の一意キー（spawn ID やブラウザタスクID等）。同じ
  // 実働への再報告はこのキーで upsert される。
  externalRef: text("external_ref").notNull(),
  // タイルに出す作業名（任意）。無ければクライアントが案件名
  // から既定文を組み立てる。
  label: text("label"),
  startedAtMs: integer("started_at_ms").notNull(),
  heartbeatAtMs: integer("heartbeat_at_ms").notNull(),
  endedAtMs: integer("ended_at_ms"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// ── 第3ゲーム最終仕様の土台（item 139 subtask 2147、2026-12-02、
// migration 0079、board_mendan_game3_final_spec_20261202.md）──
// ※ 統合時に 0078→0079 へリネーム（第1ゲームの 0078 と番号が
// 衝突したため。games_integration_work_20261202.md 参照）。
//
// 開始の制御（起動権・起動要求）と委託の照合台帳を、開始記録
// （subtasks）とは別のテーブルで持つための土台。フェーズ1では
// テーブルと純粋ロジック（dispatchRights.ts / startRequests.ts /
// followupCandidates.ts）だけを用意し、共通開始APIや照合ワー
// カーへの配線は後続フェーズで行う。

// 起動権の状態（論点B）：開始可能／起動中／起動結果不明／実行中
// ／起動失敗／終了。live_subtasks（作業中表示）へ反映してよい
// のは「実行中（running）」だけ。
export const DISPATCH_STATES = [
  "startable",
  "acquiring",
  "unknown",
  "running",
  "failed",
  "ended",
] as const;
export type DispatchState = (typeof DISPATCH_STATES)[number];

// 起動権（論点B）：1回の起動試行ごとに1行。attempt_id は実行
// 基盤へ渡す試行IDで一意。generation は世代番号で、古い試行の
// 遅れて届いた結果を現在世代へ適用しないための門番。リース
// 期限（leaseExpiresAtMs）が切れても running の行は実行中の
// まま扱う（再委託の可否は状態と確認事実で判定する）。
export const dispatchRights = sqliteTable("dispatch_rights", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  subtaskId: integer("subtask_id").notNull(),
  attemptId: text("attempt_id").notNull().unique(),
  generation: integer("generation").notNull().default(1),
  state: text("state", { enum: DISPATCH_STATES })
    .notNull()
    .default("startable"),
  leaseExpiresAtMs: integer("lease_expires_at_ms"),
  // 実行基盤側の識別子（spawn の agent_id 等）。結果不明時に
  // 試行IDで照合するための控え。
  executorRef: text("executor_ref"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 起動要求の処理状態（論点E）：pending＝未処理、processing＝
// 処理中、done＝処理済み、waiting＝理由つき待機（正常）、
// expired＝処理期限超過（監査対象）。
export const START_REQUEST_STATES = [
  "pending",
  "processing",
  "done",
  "waiting",
  "expired",
] as const;
export type StartRequestState = (typeof START_REQUEST_STATES)[number];

// 起動要求（論点E、Transactional Outbox 型）：完了記録と同じ
// 原子操作で永続化する「起動要求」。requestKind = "subtask" は
// 特定サブタスクの起動、"reevaluate" は subtaskId が NULL で
// 「キューを再評価して次を選ぶ」要求。起動の実行そのものは
// 外部委託のため原子化できず、保証範囲は「完了記録＋起動要求
// の永続化＋重複防止」まで。
export const startRequests = sqliteTable("start_requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  requestKind: text("request_kind", {
    enum: ["subtask", "reevaluate"],
  }).notNull(),
  subtaskId: integer("subtask_id"),
  state: text("state", { enum: START_REQUEST_STATES })
    .notNull()
    .default("pending"),
  // waiting のときの待機理由と解除条件。両方そろった waiting
  // だけが正常な待機で、欠けた waiting は滞留として扱う。
  waitReason: text("wait_reason"),
  releaseCondition: text("release_condition"),
  // 一意性は未処理の間だけ：migration 0079 の部分ユニークイン
  // デックス（state IN ('pending','processing','waiting') AND
  // dedup_key IS NOT NULL）が DB で保証する。done／expired の
  // 行は残るが同じキーの再登録を妨げない（0078 の
  // waiting_requests と同型。sub 2202 のレビュー修正）。
  dedupKey: text("dedup_key"),
  createdAtMs: integer("created_at_ms").notNull(),
  lastAttemptAtMs: integer("last_attempt_at_ms"),
  deadlineAtMs: integer("deadline_at_ms").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 委託の種別（論点D）：登録時に必須。board_work＝ボードの作業
// として開始した委託、internal＝ボードの作業ではない内部処理、
// unclassified＝未分類（第1層では未分類も照合対象に含める）。
export const EXECUTION_KINDS = [
  "board_work",
  "internal",
  "unclassified",
] as const;
export type ExecutionKind = (typeof EXECUTION_KINDS)[number];

// 委託レコード台帳（論点D）：第3層の独立照合は、実行基盤の
// 一覧（スナップショット、保持保証なし）とこの台帳を委託ID
// 単位で突き合わせる。state は active／finished。照合が済ん
// だ行は reconciledAtMs を持つ。skipAudit は明示オプトアウト
// のみで、許可種別と理由（skipReason）の記録が必須。
export const delegationRecords = sqliteTable("delegation_records", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // 実行基盤側の委託ID（agent_id 等）。
  externalId: text("external_id").notNull().unique(),
  executionKind: text("execution_kind", { enum: EXECUTION_KINDS })
    .notNull()
    .default("unclassified"),
  subtaskId: integer("subtask_id"),
  itemId: integer("item_id"),
  // 委託の所有種別（chat／scheduled 等、実行基盤の owner 由来）。
  ownerKind: text("owner_kind"),
  state: text("state", { enum: ["active", "finished"] })
    .notNull()
    .default("active"),
  skipAudit: integer("skip_audit").notNull().default(0),
  skipReason: text("skip_reason"),
  registeredAtMs: integer("registered_at_ms").notNull(),
  finishedAtMs: integer("finished_at_ms"),
  reconciledAtMs: integer("reconciled_at_ms"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 後続の出所（論点A）：structured＝構造化された確定済み宣言、
// rule＝定型ルール、prose＝散文からの推測。
export const FOLLOWUP_SOURCES = ["structured", "rule", "prose"] as const;
export type FollowupSource = (typeof FOLLOWUP_SOURCES)[number];

// 後続の種別（論点A・申し送りの冪等キー構成要素）：dedup_key
// は「親ID＋種別＋成果物／バージョン」で作る。
export const FOLLOWUP_KINDS = [
  "fix",
  "review",
  "next_phase",
  "recheck",
  "publish",
  "other",
] as const;
export type FollowupKind = (typeof FOLLOWUP_KINDS)[number];

// 確認候補（論点A カテゴリ3）：散文から推測した後続と、必須
// パラメータ欠損でフォールバックした後続の保存先。正式起票
// はせず、dedup_key で重複を防ぐ。state は candidate／
// promoted（正式起票済み）／dismissed（却下）。
export const followupCandidates = sqliteTable("followup_candidates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // 一意性は候補として生きている間（state='candidate'）だけ：
  // migration 0079 の部分ユニークインデックスが DB で保証す
  // る。promoted／dismissed になった候補のキーは再利用でき
  // る（sub 2202 のレビュー修正で start_requests と同型に）。
  dedupKey: text("dedup_key").notNull(),
  parentItemId: integer("parent_item_id").notNull(),
  kind: text("kind", { enum: FOLLOWUP_KINDS }).notNull(),
  source: text("source", { enum: FOLLOWUP_SOURCES }).notNull(),
  title: text("title").notNull(),
  // 起票に必要なパラメータ等の控え（JSON 文字列）。
  payload: text("payload"),
  state: text("state", {
    enum: ["candidate", "promoted", "dismissed"],
  })
    .notNull()
    .default("candidate"),
  promotedSubtaskId: integer("promoted_subtask_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 完了実績台帳（item 292 subtask 2148、2026-12-02、migration
// 0080、第4ゲーム最終仕様の第1フェーズ）：「完了した」という
// ※ 統合時に 0078→0080 へリネーム（第1・第3ゲームと番号が
// 衝突したため。games_integration_work_20261202.md 参照）。
// 事実の層の正。追記専用で、行は書き換えず、状態の変化は
// report_status 等の処理状態列の更新と、取り消し行の追記で表す。
// 結果報告シートはこの台帳と completion_reports から引く派生
// ビューにし、items.report は派生キャッシュへ格下げする（前提3）。
//
// 二層の持ち方：完了実績（この表）と報告履歴（completion_
// reports）は別テーブルにする（判断の根拠は migration 0080 の
// コメント）。この表の内部では完了行と取り消し行を record_kind
// で区別する。
export const completionRecords = sqliteTable("completion_records", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // 冪等キー：同じ完了イベントの再送・再処理で二重に記録しない
  // ための一意キー。サブタスク完了は subtask:{subtask_id}:{end_at}
  // （end_at が無い完了は固定キー subtask:{id}:no_end_at。
  // sub 2202 のレビュー修正）。取り消し行は
  // cancellation:{対象の行id}。再完了は end_at が変わるため新し
  // いキーになり、新しい行（＝新しい completion_id）として発行
  // される（前提B）。
  completionKey: text("completion_key").notNull().unique(),
  recordKind: text("record_kind", { enum: COMPLETION_RECORD_KINDS }).notNull(),
  // 報告対象の種別（前提13）。第1フェーズは subtask のみ記録する。
  subjectKind: text("subject_kind", { enum: COMPLETION_SUBJECT_KINDS })
    .notNull()
    .default("subtask"),
  subtaskId: integer("subtask_id"),
  itemId: integer("item_id").notNull(),
  // 完了時点のスナップショット（サブタスクが後から改題・削除され
  // ても、完了した事実の側は当時の内容で残る）。
  titleSnapshot: text("title_snapshot"),
  people: text("people"),
  route: text("route"),
  // 完了日時（naive local datetime 文字列。サブタスクの end_at、
  // 無ければ記録時刻）。
  completedAt: text("completed_at"),
  origin: text("origin", { enum: COMPLETION_ORIGINS }).notNull().default("通常"),
  // 記録済みの判定のスナップショット（前提2の「事実の層」：結果
  // の成否はサブタスク側に記録済みの値だけを写す。文章からの
  // 推測はしない＝前提7・10）。
  firstPass: integer("first_pass"),
  failureOutcome: text("failure_outcome"),
  // 報告方針（完了ゲートで選ぶ値。第1フェーズでは報告登録時に
  // 含意される方針を記録する。未判定は NULL）。
  reportPolicy: text("report_policy", { enum: REPORT_POLICIES }),
  // 報告処理の状態（4状態モデル）。取り消し行では NULL。
  reportStatus: text("report_status", { enum: REPORT_STATUSES }),
  // 閉じ方の種別（formal／template／none）。閉じた行だけが持つ。
  closeKind: text("close_kind", { enum: REPORT_CLOSE_KINDS }),
  // 節目まとめの節目の定義（バッチのキー）。節目まとめ待ちの
  // 行はこの定義が必須（前提12。第2フェーズのゲートで強制）。
  milestoneKey: text("milestone_key"),
  // 報告期限（naive local datetime 文字列）。節目まとめの猶予
  // 30分（仮置き）・絶対上限24時間（仮置き）の計算の元。
  reportDueAt: text("report_due_at"),
  // 取り消し行が指す元の完了行。完了行では NULL。
  targetCompletionRecordId: integer("target_completion_record_id"),
  // 取り消し理由（取り消し行では必須。前提B）。
  cancelReason: text("cancel_reason"),
  // この行を記録した主体（担当AI名など）。
  actor: text("actor"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 報告履歴（item 292、migration 0080）：「要約の層」の正。1件の
// 報告は completion_ids（IDの明示集合、JSON配列文字列）で複数
// の完了実績を覆える（前提1：範囲は min〜max では持たない）。
// 報告が指すIDの実在検証は登録側（共通報告API）で必須。
export const completionReports = sqliteTable("completion_reports", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // 呼び出し側が発行する冪等キー。再送は既存の報告を返す
  // （waiting_operations.operation_id と同じ考え方）。
  reportKey: text("report_key").notNull().unique(),
  itemId: integer("item_id").notNull(),
  completionIds: text("completion_ids").notNull(),
  kind: text("kind", { enum: COMPLETION_REPORT_KINDS }).notNull(),
  // 報告本文（formal／template では必須、none では不要）。
  body: text("body"),
  // 報告不要の理由（kind=none では必須。合格試験ケース9）。
  reason: text("reason"),
  // 書き手（前提10：文章を書いた主体を台帳に残す）。
  author: text("author").notNull(),
  milestoneKey: text("milestone_key"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 報告キャッシュの更新失敗（item 292、migration 0080、合意E）：
// items.report（派生キャッシュ）の更新失敗は、正式報告の登録や
// シート掲載とは独立した障害としてここへ記録し、再試行と整合性
// 監査の対象にする。登録自体はこの失敗で止めない。
export const reportCacheFailures = sqliteTable("report_cache_failures", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  itemId: integer("item_id").notNull(),
  reportId: integer("report_id"),
  error: text("error").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 報告キャッシュの状態（item 292、migration 0080、前提3）：
// items.report のキャッシュがどの completion_reports 行から作
// られたか（キャッシュ元ID）を案件ごとに保持する。キャッシュ
// 更新は sourceReportId が前進するときだけ行い、古い報告が新し
// い正式報告を上書きする逆方向更新を禁止する（合意E）。items
// への列追加ではなく別テーブルにする理由は migration 0080 の
// コメント（段階適用テストの保護）を参照。
export const reportCacheState = sqliteTable("report_cache_state", {
  itemId: integer("item_id").primaryKey(),
  sourceReportId: integer("source_report_id").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// サブタスクの表示上の重要度（item 292、migration 0080、合意A）：
// 属性は visibility（表示上の重要度）／report_policy（報告方針）
// ／report_status（報告処理の状態）の3分離で、visibility はここ
// が持つ。行が無いサブタスクは standard。minor は表示上の重要
// 度だけを下げ、報告義務は免除しない（minor の完了も完了実績
// として照合の分母に入る）。report_policy と report_status は
// completion_records 側が持つ。minor 指定時の理由必須の検証と
// 入力経路は、完了ゲートとあわせて第2フェーズで入れる。
// subtasks への列追加ではなく別テーブルにする理由は migration
// 0080 のコメント（段階適用テストの保護）を参照。
export const subtaskVisibility = sqliteTable("subtask_visibility", {
  subtaskId: integer("subtask_id").primaryKey(),
  visibility: text("visibility", { enum: VISIBILITIES })
    .notNull()
    .default("standard"),
  visibilityReason: text("visibility_reason"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const subtaskSteps = sqliteTable("subtask_steps", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  subtaskId: integer("subtask_id").notNull().references(() => subtasks.id, { onDelete: "cascade" }),
  ord: integer("ord").notNull(),
  title: text("title").notNull(),
  doneAt: integer("done_at"),
  addedAfterStart: integer("added_after_start").notNull().default(0),
  createdAt: integer("created_at").notNull(),
});

export const subtaskEvents = sqliteTable("subtask_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  subtaskId: integer("subtask_id").notNull().references(() => subtasks.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: SUBTASK_EVENT_KINDS }).notNull(),
  atMs: integer("at_ms").notNull(),
  actor: text("actor"),
  detail: text("detail"),
});

// sub 2519（item 19）：済みになったサブタスクを名指ししたままの
// 「次の一手」（items.next_step）を、migration 0083 のトリガーが
// 空にしたときの記録。何を空にしたかを後から確かめられるように残す。
export const nextStepClears = sqliteTable("next_step_clears", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  itemId: integer("item_id").notNull().references(() => items.id, { onDelete: "cascade" }),
  subtaskId: integer("subtask_id").notNull(),
  oldNextStep: text("old_next_step").notNull(),
  clearedAt: integer("cleared_at").notNull(),
});

export const lessons = sqliteTable("lessons", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  text: text("text").notNull(),
  sourceSubtaskId: integer("source_subtask_id").references(() => subtasks.id, { onDelete: "set null" }),
  sourceCause: text("source_cause"),
  scopeCategories: text("scope_categories", { mode: "json" }).$type<string[]>().notNull().default([]),
  scopeWorkTypes: text("scope_work_types", { mode: "json" }).$type<string[]>().notNull().default([]),
  scopeKeywords: text("scope_keywords", { mode: "json" }).$type<string[]>().notNull().default([]),
  status: text("status", { enum: ["active", "retired"] }).notNull().default("active"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  retiredAt: integer("retired_at"),
}, (table) => [uniqueIndex("lessons_source").on(table.sourceSubtaskId)]);

export const lessonReads = sqliteTable("lesson_reads", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  lessonId: integer("lesson_id").notNull().references(() => lessons.id, { onDelete: "cascade" }),
  subtaskId: integer("subtask_id").notNull().references(() => subtasks.id, { onDelete: "cascade" }),
  itemId: integer("item_id").notNull().references(() => items.id, { onDelete: "cascade" }),
  reader: text("reader"),
  readAt: integer("read_at").notNull(),
  outcome: text("outcome", { enum: ["passed", "recurred", "failed_other"] }),
  outcomeAt: integer("outcome_at"),
}, (table) => [
  uniqueIndex("lesson_reads_pair").on(table.subtaskId, table.lessonId),
  index("lesson_reads_lesson").on(table.lessonId),
  index("lesson_reads_item").on(table.itemId),
]);
