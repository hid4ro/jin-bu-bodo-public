// その他の予定（INBOX ステージ6、subtask 449）。
// 予定タブの上部に出す「着手予定が決まっているキュー外案件」の
// 抽出・並び・日付表示の純ロジック。判定は NowNext の noRankOther
// と同じ規則（ui_inbox_tsumekomi_20261127.md 項目14、2026-11-20
// 本人決定の表示条件）：順位なし・ステータスなしで、締切か開始
// 予定日のどちらかが入っている案件。個人の用事カテゴリは個人の用事
// 欄で扱うためここには出さない（subtask 743）。完了案件は
// status が「完了」になるため status==null の条件で自然に外れる。
// App.tsx への import は循環になるため、SummaryItem から使う分
// だけを構造型で受ける（inbox/FilesTab.tsx と同じ流儀）。

export type OtherPlanItem = {
  id: number;
  title: string;
  category: string;
  status: string | null;
  rank: number | null;
  deadline: string | null;
  est_start_at: string | null;
};

export function isOtherPlanItem(item: OtherPlanItem): boolean {
  return (
    item.rank == null &&
    item.category !== "個人の用事" &&
    item.status == null &&
    (item.deadline != null || item.est_start_at != null)
  );
}

/** 並びは締切の早い順（締切なし＝開始予定のみのものは後ろへ）。
 * NowNext の byRank と同じ規則のうち、順位なし同士で効く部分。 */
export function compareOtherPlans(
  a: OtherPlanItem,
  b: OtherPlanItem,
): number {
  const byDeadline = (a.deadline ?? "9999").localeCompare(
    b.deadline ?? "9999",
  );
  return byDeadline !== 0 ? byDeadline : a.id - b.id;
}

export function collectOtherPlans(
  items: readonly OtherPlanItem[],
): OtherPlanItem[] {
  return items.filter(isOtherPlanItem).sort(compareOtherPlans);
}

function parseDate(value: string): Date | null {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function relativeLabel(d: Date, now: Date, pastLabel: string): string {
  const diffMs = d.getTime() - now.getTime();
  if (diffMs < 0) return pastLabel;
  const diffH = diffMs / 3_600_000;
  if (diffH < 1)
    return `あと${Math.max(1, Math.round(diffMs / 60_000))}分`;
  if (diffH < 24) return `あと${Math.floor(diffH)}時間`;
  return `あと${Math.floor(diffH / 24)}日`;
}

/** 壁時計の「M/D HH:MM」。値は +09:00 付きの ISO 文字列で保存
 * されているため、文字列から直接読む（実行環境のタイムゾーンに
 * 依らず、保存された時刻そのままを表示する。App.tsx の
 * deadlineLabel はローカル時刻で読むため、JST 以外の環境では
 * ずれるが、表示する端末は JST 前提のため実画面では一致する）。 */
function mdHm(value: string): string {
  const m = value.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/,
  );
  if (m) {
    const [, , mo, d, h = "00", mi = "00"] = m;
    return `${Number(mo)}/${Number(d)} ${h}:${mi}`;
  }
  const parsed = parseDate(value);
  if (!parsed) return value;
  const hm = `${String(parsed.getHours()).padStart(2, "0")}:${String(
    parsed.getMinutes(),
  ).padStart(2, "0")}`;
  return `${parsed.getMonth() + 1}/${parsed.getDate()} ${hm}`;
}

/** 行に付ける日付表示。締切があれば締切を、無ければ開始予定日を
 * 出す（どちらも無いものは isOtherPlanItem で弾かれるため来ない）。 */
export function otherPlanDateLabel(
  item: OtherPlanItem,
  now: Date,
): string {
  if (item.deadline != null) {
    const d = parseDate(item.deadline);
    if (!d) return `締切 ${item.deadline}`;
    return `締切 ${mdHm(item.deadline)}（${relativeLabel(d, now, "期限切れ")}）`;
  }
  if (item.est_start_at != null) {
    const d = parseDate(item.est_start_at);
    if (!d) return `開始予定 ${item.est_start_at}`;
    return `開始予定 ${mdHm(item.est_start_at)}（${relativeLabel(d, now, "開始済み")}）`;
  }
  return "";
}
