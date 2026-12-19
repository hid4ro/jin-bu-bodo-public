// スクショ用ダミーデータ（2026-11-18、進捗ボード回のスクショ追加の前提）。
//
// note記事などの公開素材にボード画面のスクショを使うとき、実データ
// （相手先の名前・締切・個人の予定）を写さないための表示専用データ。
// 本人の方針「スクショはダミーデータを入れて撮る」に沿って、実在の
// 案件とは無関係な汎用サンプルだけで組み立てている。日付は「いま」を
// 基準に相対生成するので、いつ撮っても作業中・今日の予定・締切が
// 生きた状態で写る。サーバーへは一切書き込まない（クライアント側で
// クエリ結果と差し替えるだけ）。

import { api, type ApiResponse } from "./api";

type Summary = ApiResponse<typeof api, "listSummary">;
type SummaryItem = Summary["items"][number];
type Subtask = SummaryItem["subtasks"][number];
type Today = ApiResponse<typeof api, "listTodayEntries">;
type Full = ApiResponse<typeof api, "listItems">;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

// naive local datetime 文字列（サーバーの listSummary と同じ形式）。
function naive(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function timeLabel(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// 今日を基準に「dayOffset 日の h:m」を作る。
function at(now: Date, dayOffset: number, h: number, m = 0): Date {
  const d = new Date(now);
  d.setDate(d.getDate() + dayOffset);
  d.setHours(h, m, 0, 0);
  return d;
}

function minutesAgo(now: Date, min: number): Date {
  return new Date(now.getTime() - min * 60_000);
}

type SubSpec = Partial<Subtask> & { id: number; title: string };
type ItemSpec = Partial<SummaryItem> & {
  id: number;
  category: string;
  title: string;
  subtaskSpecs: SubSpec[];
};

function buildSubtask(now: Date, spec: SubSpec): Subtask {
  const iso = minutesAgo(now, 60).toISOString();
  return {
    people: null,
    priority: null,
    action_id: null,
    done: false,
    start_at: null,
    end_at: null,
    paused_at: null,
    active_since: null,
    worked_seconds: 0,
    est_start_at: null,
    est_end_at: null,
    progress_pct: null,
    est_minutes: null,
    progress_done_count: null,
    progress_total_count: null,
    progress_anchor_at: null,
    is_returned: false,
    is_homework: false,
    homework_ready_at: null,
    waiting_role: null,
    sort_order: 0,
    route: null,
    attempts: 1,
    first_pass: null,
    work_type: null,
    initial_route: null,
    alt_routes: null,
    difficulty: null,
    failure_cause: null,
    recovery_method: null,
    failure_outcome: null,
    recovery_detail: null,
    created_at: iso,
    updated_at: iso,
    content_updated_at: iso,
    ...spec,
  };
}

function buildItem(now: Date, spec: ItemSpec): SummaryItem {
  const { subtaskSpecs, ...itemSpec } = spec;
  const subtasks = subtaskSpecs.map((s, i) =>
    buildSubtask(now, { sort_order: i, ...s }),
  );
  const nowStr = naive(now);
  const open = subtasks.filter((s) => !s.done);
  const isWorking = (s: Subtask) =>
    s.start_at != null && s.start_at <= nowStr && s.paused_at == null;
  const working = open.filter(isWorking);
  const openTitles = [
    ...working.map((s) => s.title),
    ...open.filter((s) => !isWorking(s)).map((s) => s.title),
  ];
  const next = open.find((s) => s.start_at == null || s.start_at > nowStr);
  const todayStr = nowStr.slice(0, 10);
  const starts = subtasks
    .flatMap((s) => [s.start_at, s.est_start_at])
    .filter((v): v is string => v != null)
    .sort();
  const ends = subtasks
    .flatMap((s) => [s.end_at, s.est_end_at])
    .filter((v): v is string => v != null)
    .sort();
  const iso = minutesAgo(now, 30).toISOString();
  // 作業可能性判定（item 178 ステップ3）：サーバー側の分類と
  // 同じ規則をデモデータ用に簡易再現する（構造化フィールドだけ
  // から判定し、日時は naive 文字列の辞書順で比べる）。
  const availabilitySubtasks = subtasks.map((s) => {
    if (s.done)
      return { id: s.id, category: "done" as const, reason: "done" as const };
    if (s.waiting_role === "confirmation")
      return {
        id: s.id,
        category: "blocked" as const,
        reason: "confirmation_role" as const,
      };
    if (
      s.people
        ?.split(/[、・]/)
        .map((p) => p.trim())
        .includes("オーナー")
    )
      return {
        id: s.id,
        category: "blocked" as const,
        reason: "user_assignee" as const,
      };
    if (
      (itemSpec.est_start_at != null && itemSpec.est_start_at > nowStr) ||
      (s.est_start_at != null && s.est_start_at > nowStr)
    )
      return {
        id: s.id,
        category: "future" as const,
        reason: "future_est_start" as const,
      };
    if (s.start_at != null && s.start_at > nowStr)
      return {
        id: s.id,
        category: "future" as const,
        reason: "future_start" as const,
      };
    if (s.start_at != null)
      return {
        id: s.id,
        category: "startable" as const,
        reason: "already_started" as const,
      };
    return {
      id: s.id,
      category: "startable" as const,
      reason: "ready" as const,
    };
  });
  const countCategory = (c: string) =>
    availabilitySubtasks.filter((s) => s.category === c).length;
  const openCount =
    countCategory("startable") +
    countCategory("future") +
    countCategory("blocked");
  return {
    status: null,
    waiting_request_id: null,
    waiting_request: null,
    waiting_listed: false,
    waiting_lifecycle: null,
    latest_waiting_response: null,
    work_availability: {
      has_startable: countCategory("startable") > 0,
      only_future: openCount > 0 && countCategory("future") === openCount,
      open_count: openCount,
      startable_count: countCategory("startable"),
      future_count: countCategory("future"),
      blocked_count: countCategory("blocked"),
      done_count: countCategory("done"),
      subtasks: availabilitySubtasks,
    },
    queue_excluded: false,
    queue_cleanup_candidate: null,
    queue_cleanup_hold: null,
    permanent_mission: null,
    homework_default: false,
    priority: null,
    rank: null,
    rank_locked: false,
    rank_restore_pending: false,
    status_note: null,
    deliverable_label: null,
    deliverable_url: null,
    next_step: null,
    report: null,
    has_report: false,
    report_updated_at: null,
    people: null,
    deadline: null,
    start_at: null,
    end_at: null,
    est_start_at: null,
    est_end_at: null,
    updated_at: iso,
    content_updated_at: iso,
    last_touched_at: iso,
    files: [],
    subtask_count: subtasks.length,
    subtask_done_count: subtasks.length - open.length,
    open_titles: openTitles,
    next_title: next?.title ?? null,
    // 第4回再審査 中3（2026-11-21）：サーバーと同じく、未完了のうち
    // 着手可能な分類の先頭タイトルを入れる。第5回向け指摘4で、サー
    // バーに合わせて reason === "ready" の先頭へ絞った（開始済み・
    // 未完了の already_started は含めない）。
    next_startable_title:
      open.find((s) =>
        availabilitySubtasks.some(
          (a) => a.id === s.id && a.reason === "ready",
        ),
      )?.title ?? null,
    live_subtasks: working.map((s) => ({
      id: s.id,
      title: s.title,
      people: s.people,
      start_at: s.start_at,
      end_at: s.end_at,
      progress_pct: s.progress_pct,
      est_minutes: s.est_minutes,
      progress_done_count: s.progress_done_count,
      progress_total_count: s.progress_total_count,
      progress_anchor_at: s.progress_anchor_at,
      route: s.route,
      first_pass: s.first_pass,
      is_returned: s.is_returned,
      paused_at: s.paused_at,
      active_since: s.active_since,
      worked_seconds: s.worked_seconds,
      updated_at: s.updated_at,
      content_updated_at: s.content_updated_at,
    })),
    today_open_subtasks: open
      .filter((s) =>
        [s.start_at, s.est_start_at].some(
          (v) => v != null && v.slice(0, 10) === todayStr,
        ),
      )
      .map((s) => ({ title: s.title, people: s.people })),
    subtask_people: [
      ...new Set(
        subtasks
          .map((s) => s.people)
          .filter((v): v is string => v != null),
      ),
    ],
    sub_range_start: starts[0] ?? null,
    sub_range_end: ends[ends.length - 1] ?? null,
    has_work_today: open.some((s) =>
      [s.start_at, s.est_start_at].some(
        (v) => v != null && v.slice(0, 10) === todayStr,
      ),
    ),
    has_nonpast_subtask: open.length > 0,
    action_subtasks: [],
    subtasks,
    ...itemSpec,
  };
}

function buildItems(now: Date): SummaryItem[] {
  return [
    buildItem(now, {
      id: 9001,
      category: "note記事",
      title: "サンプル記事の仕上げ",
      rank: 1,
      rank_locked: true,
      priority: "中",
      people: "Muse",
      status_note:
        "ダミーのメモです。原稿の校正と見出しの調整が終わっています。",
      next_step: "見出し画像を差し替えて最終チェック",
      start_at: naive(at(now, 0, 9)),
      end_at: naive(at(now, 0, 18)),
      subtaskSpecs: [
        {
          id: 9101,
          title: "原稿を書く",
          people: "Muse",
          done: true,
          start_at: naive(at(now, -1, 10)),
          end_at: naive(at(now, -1, 12)),
          route: "直接",
          attempts: 1,
          first_pass: true,
        },
        {
          id: 9102,
          title: "見出し画像を作る",
          people: "Muse",
          start_at: naive(minutesAgo(now, 45)),
          // 進捗バーの見本：開始45分・推定25分＝推定の1.5倍超で黄色。
          // 時間目安の見本：10分前に実績50%を記録したので、淡い部分が
          // 推定ペースで先端に伸びる（上限は次の節目80−1・実績+5・
          // 79 の最小＝55%）。
          progress_pct: 50,
          est_minutes: 25,
          progress_anchor_at: naive(minutesAgo(now, 10)),
        },
        {
          id: 9115,
          title: "孫エージェントの作業の見本",
          // 孫の見本（guide44）：Muse サブエージェント 1-1は名簿に Muse サブエージェント 1 の孫
          // として親子登録されており、開始済み・未完了なら「いま
          // 動いている人」の作業中に通常の1人としてフラットに出
          // て、待機中側の名簿では Muse サブエージェント 1 の下に畳まれて出る。
          people: "Muse サブエージェント 1-1",
          start_at: naive(minutesAgo(now, 20)),
          route: "サブエージェント",
          est_minutes: 30,
        },
        {
          id: 9103,
          title: "公開前の最終チェック",
          people: "Muse",
          est_start_at: naive(at(now, 0, 16)),
          est_end_at: naive(at(now, 0, 17)),
          // 進捗バーの見本：件数方式だが全個数が未確定＝「件数未確定」。
          progress_done_count: 2,
          progress_total_count: null,
        },
      ],
    }),
    buildItem(now, {
      id: 9002,
      category: "マスコットアプリ",
      title: "サンプルアプリの改修",
      status: "対応待ち",
      // 対応待ちタブに出るには未解決の確認依頼が要る（item 178
      // ステップ1）。ライフサイクル表示（ステップ2）の見本も兼ねる。
      waiting_request_id: "demo-request-9002",
      waiting_request: {
        request_id: "demo-request-9002",
        kind: "confirmation",
        state: "open",
        created_at: minutesAgo(now, 30).toISOString(),
        instruction: "実機で表示を確認する",
        instruction_auto: false,
        answer_mode: "legacy",
        target_subtask_id: null,
        target_label: "サンプルアプリ",
        target_version: "v1.0",
        source_operation_id: null,
        prerequisites: null,
        done_criteria: null,
        questions: [
          {
            text: "吹き出しの表示はどうでしたか？",
            options: ["問題なし", "右端で潰れる", "出なかった"],
            allow_free_text: true,
          },
          {
            text: "グローの色は見えましたか？",
            options: ["見えた", "薄くて見えにくい", "出なかった"],
            allow_free_text: true,
          },
        ],
        answers: null,
        published: true,
        published_at: minutesAgo(now, 30).toISOString(),
      },
      waiting_listed: true,
      waiting_lifecycle: {
        stage: "awaiting_response",
        request_id: "demo-request-9002",
        kind: "confirmation",
        created_at: minutesAgo(now, 30).toISOString(),
        resolved_at: null,
        resolved_kind: null,
        resolved_operation_id: null,
      },
      latest_waiting_response: null,
      rank: 2,
      priority: "高",
      people: "Muse・ChatGPT",
      status_note: "ダミーのメモです。表示の崩れを直しました。",
      next_step: "実機で表示を確認する",
      deadline: naive(at(now, 1, 18)),
      start_at: naive(at(now, 0, 13)),
      end_at: naive(at(now, 1, 18)),
      subtaskSpecs: [
        {
          id: 9104,
          title: "表示の崩れを直す",
          people: "Muse",
          done: true,
          start_at: naive(at(now, -1, 14)),
          end_at: naive(at(now, -1, 16)),
          route: "ブラウザ",
          attempts: 2,
          first_pass: false,
          failure_cause: "外部ツールの挙動",
          recovery_method: "手順・やり方を変えた",
          recovery_detail: "サンプル：開き方を変えたら表示できた例です。",
        },
        {
          id: 9105,
          title: "実機で表示を確認する",
          people: "Muse",
          start_at: naive(minutesAgo(now, 10)),
          // 進捗バーの見本：差し戻し中フラグが立っている行は赤。
          progress_pct: 10,
          est_minutes: 15,
          is_returned: true,
          route: "ブラウザ",
          attempts: 2,
          first_pass: false,
          failure_cause: "検品での差し戻し",
        },
      ],
    }),
    buildItem(now, {
      id: 9003,
      category: "実験・計測",
      title: "作業時間の計測サンプル",
      rank: 3,
      people: "Muse サブエージェント 1",
      status_note:
        "ダミーのメモです。1週間分の作業時間を集計しています。",
      next_step: "集計結果をグラフにする",
      start_at: naive(at(now, -2, 9)),
      end_at: naive(at(now, 1, 18)),
      subtaskSpecs: [
        {
          id: 9106,
          title: "計測データを集める",
          people: "Muse サブエージェント 1",
          done: true,
          start_at: naive(at(now, -2, 10)),
          end_at: naive(at(now, -2, 12)),
          route: "サブエージェント",
          attempts: 1,
          first_pass: true,
        },
        {
          id: 9107,
          title: "集計結果をグラフにする",
          people: "Muse サブエージェント 1",
          start_at: naive(minutesAgo(now, 20)),
          // 進捗バーの見本：開始20分・推定20分＝通常色で「推定 約20分」。
          progress_pct: 30,
          est_minutes: 20,
        },
        {
          id: 9108,
          title: "結果をまとめる",
          people: "Muse サブエージェント 1",
          est_start_at: naive(at(now, 1, 10)),
          est_end_at: naive(at(now, 1, 12)),
        },
      ],
    }),
    buildItem(now, {
      id: 9004,
      category: "スポット・地図",
      title: "おでかけリストの整理（サンプル）",
      status: "結果待ち",
      rank: 4,
      people: "Muse",
      status_note: "ダミーのメモです。候補を12件まで絞りました。",
      next_step: "返信が来たら候補を確定する",
      start_at: naive(at(now, -1, 9)),
      est_end_at: naive(at(now, 2, 18)),
      subtaskSpecs: [
        {
          id: 9109,
          title: "候補を絞る",
          people: "Muse",
          done: true,
          start_at: naive(at(now, -1, 10)),
          end_at: naive(at(now, -1, 11)),
          route: "直接",
          attempts: 1,
          first_pass: true,
        },
        {
          id: 9110,
          title: "地図にピンを立てる",
          people: "Muse",
          est_start_at: naive(at(now, 0, 15)),
          est_end_at: naive(at(now, 0, 16)),
          // 進捗バーの見本：件数方式。割合は 5/12 から導出され、
          // 「5/12件」を併記する。
          progress_done_count: 5,
          progress_total_count: 12,
        },
      ],
    }),
    buildItem(now, {
      id: 9005,
      category: "note記事",
      title: "公開済みサンプル記事",
      status: "完了",
      rank: 5,
      people: "Muse",
      status_note: "ダミーのメモです。公開まで完了しています。",
      report:
        "サンプルの報告です。原稿の作成から公開まで終わりました。",
      has_report: true,
      report_updated_at: minutesAgo(now, 90).toISOString(),
      start_at: naive(at(now, -3, 10)),
      end_at: naive(at(now, -1, 17)),
      subtaskSpecs: [
        {
          id: 9111,
          title: "原稿を書く",
          people: "Muse",
          done: true,
          start_at: naive(at(now, -3, 10)),
          end_at: naive(at(now, -3, 13)),
          route: "直接",
          attempts: 1,
          first_pass: true,
        },
        {
          id: 9112,
          title: "画像を入れて公開する",
          people: "Muse",
          done: true,
          start_at: naive(at(now, -1, 15)),
          end_at: naive(at(now, -1, 17)),
          route: "ブラウザ",
          attempts: 2,
          first_pass: false,
          failure_cause: "検品での差し戻し",
          recovery_method: "依頼・前提を直した",
        },
      ],
    }),
    buildItem(now, {
      id: 9006,
      category: "個人の用事",
      title: "書類の準備のサンプル",
      rank: 6,
      priority: "中",
      people: "Muse",
      status_note:
        "ダミーのメモです。想定質問への回答を準備しています。",
      next_step: "回答を声に出して練習する",
      deadline: naive(at(now, 3, 18)),
      est_start_at: naive(at(now, 0, 20)),
      est_end_at: naive(at(now, 3, 18)),
      subtaskSpecs: [
        {
          id: 9113,
          title: "想定質問を洗い出す",
          people: "Muse",
          done: true,
          start_at: naive(at(now, -1, 20)),
          end_at: naive(at(now, -1, 21)),
          route: "直接",
          attempts: 1,
          first_pass: true,
        },
        {
          id: 9114,
          title: "回答を声に出して練習する",
          people: "Muse",
          est_start_at: naive(at(now, 1, 20)),
          est_end_at: naive(at(now, 1, 21)),
        },
      ],
    }),
  ];
}

export function buildDemoSummary(now: Date): Summary {
  const iso = now.toISOString();
  return {
    client_build_id: "20261120-guide45",
    auto_working: [],
    items: buildItems(now),
    activities: [
      {
        name: "Muse",
        activity: "「サンプル記事の仕上げ」の見出し画像を作成中",
        item_id: 9001,
        updated_at: iso,
      },
      {
        name: "Muse サブエージェント 1",
        activity: "作業時間の計測サンプルを集計中",
        item_id: 9003,
        updated_at: iso,
      },
      {
        name: "ChatGPT",
        activity: "待機中",
        item_id: null,
        updated_at: iso,
      },
    ],
    action_groups: [],
    recent_entries: [
      {
        key: "demo-r1",
        item_id: 9001,
        at: minutesAgo(now, 10).getTime(),
        title: "見出し画像を作る",
        context: "サンプル記事の仕上げ",
        item_title: "サンプル記事の仕上げ",
        action: "subtask-update",
      },
      {
        key: "demo-r2",
        item_id: 9003,
        at: minutesAgo(now, 35).getTime(),
        title: "集計結果をグラフにする",
        context: "作業時間の計測サンプル",
        item_title: "作業時間の計測サンプル",
        action: "subtask-done",
      },
      {
        key: "demo-r3",
        item_id: 9002,
        at: minutesAgo(now, 120).getTime(),
        title: "表示の崩れを直す",
        context: "サンプルアプリの改修",
        item_title: "サンプルアプリの改修",
        action: "subtask-update",
      },
    ],
  };
}

export function buildDemoToday(now: Date): Today {
  return {
    entries: [
      {
        key: "demo-t1",
        item_id: 9001,
        when: timeLabel(at(now, 0, 9)),
        title: "サンプル記事の仕上げ",
        detail: "note記事",
        people: "Muse",
        done: false,
        rank: 1,
      },
      {
        key: "demo-t2",
        item_id: 9002,
        when: timeLabel(at(now, 0, 13)),
        title: "サンプルアプリの改修",
        detail: "マスコットアプリ",
        people: "Muse・ChatGPT",
        done: false,
        rank: 2,
      },
      {
        key: "demo-t3",
        item_id: 9003,
        when: "期間中",
        title: "作業時間の計測サンプル",
        detail: "実験・計測",
        people: "Muse サブエージェント 1",
        done: false,
        rank: 3,
      },
    ],
  };
}

// タイムラインタブ用の全詳細（listItems 形）。サマリのダミー案件から
// 余分な集計フィールドを落として組み立てる。
export function buildDemoFull(now: Date): Full {
  const summary = buildDemoSummary(now);
  return {
    items: summary.items.map((item) => ({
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
    })),
    activities: summary.activities,
    action_groups: summary.action_groups,
  };
}
