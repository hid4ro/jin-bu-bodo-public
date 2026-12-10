// 報告のコンパクトな行（タブ集約T1・subtask 1975）。
// 第4章「報告」の本日の報告は、最新報告を主役にする
// LatestReportBlock（subtask 1999）。
// 第1章「いま」の未読報告タイトル一覧（最大3件）で使っていた
// CompactReportRows は、要約帯の「報告（未読）」数字タップで
// 全文一覧シートが直接開くようになったため、タイトル一覧の
// 二重表示として subtask 2039（2026-11-30 本人指示）で撤去した。
import type { ReactNode } from "react";
import { instantDateKey, instantTime, tokyoDateKey } from "./todayPlans";

export type CompactReportInput = {
  id: number;
  title: string;
  category: string;
  report_updated_at: string | null;
};

/** 報告が今日のものかどうか（東京の暦日で判定）。report_updated_at
    はサーバーが toISOString()（UTC）で返す instant なので、文字列
    から直接読まず instantDateKey で東京の暦日に直す（2026-12-01
    本人指摘の 9 時間ずれ修正）。 */
export function isReportToday(item: CompactReportInput, now: Date): boolean {
  const d = instantDateKey(item.report_updated_at);
  return d != null && d === tokyoDateKey(now);
}

/** 報告日時の短い表示（東京）。今日なら HH:MM、今日以外なら
    M/D HH:MM、日時が無ければ null。 */
export function formatReportTime(
  item: CompactReportInput,
  now: Date,
): string | null {
  const d = instantDateKey(item.report_updated_at);
  if (d == null) return null;
  const time = instantTime(item.report_updated_at);
  if (d === tokyoDateKey(now)) return time;
  const [, mo, day] = d.split("-");
  const suffix = time != null ? ` ${time}` : "";
  return `${Number(mo)}/${Number(day)}${suffix}`;
}

/* 第4章「報告」の面の中身（subtask 1999、統合案 §4 第4章／
   §5-2）：最新報告を主役にし、残りの本日分はその下に細線区切り
   で続ける。面の外殻と末尾の「全文一覧 N件 ›」行は Home.tsx 側が
   持ち、ここは中身だけを描く。最新報告のタイトルは17px/700・
   最大2行、下に種別（カテゴリ）と時刻を12pxで出す。items は
   新しい順（reportItems の並び）前提で、先頭が最新報告。
   0件なら空状態を1行で出す。 */
export function LatestReportBlock({
  items,
  now,
  onOpenItem,
  emptyText,
}: {
  items: CompactReportInput[];
  now: Date;
  onOpenItem: (id: number) => void;
  emptyText: string;
}): ReactNode {
  const latest = items[0];
  if (latest == null) {
    return (
      <p className="text-sm leading-relaxed text-[var(--dim)]">{emptyText}</p>
    );
  }
  const rest = items.slice(1);
  const latestTime = formatReportTime(latest, now);
  return (
    <div>
      <button
        type="button"
        onClick={() => onOpenItem(latest.id)}
        aria-label={`最新の報告「${latest.title}」を開く`}
        className="block w-full text-left"
      >
        <span className="line-clamp-2 block text-[17px] font-bold leading-snug text-[var(--text)] [overflow-wrap:anywhere]">
          {latest.title}
        </span>
        <span className="mt-1.5 flex flex-wrap items-baseline gap-x-2 text-xs text-[var(--dim)]">
          <span>{latest.category}</span>
          {latestTime != null && (
            <span className="tabular-nums">{latestTime}</span>
          )}
        </span>
      </button>
      {rest.length > 0 && (
        <ul className="mt-3 divide-y divide-[var(--border)] border-t border-[var(--border)]">
          {rest.map((item) => {
            const time = formatReportTime(item, now);
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onOpenItem(item.id)}
                  className="flex w-full items-baseline gap-x-2 py-2.5 text-left"
                >
                  <span className="min-w-0 flex-1 text-sm font-semibold text-[var(--text)] [overflow-wrap:anywhere]">
                    {item.title}
                  </span>
                  <span className="shrink-0 text-xs text-[var(--dim)]">
                    {item.category}
                  </span>
                  {time != null && (
                    <span className="shrink-0 text-xs tabular-nums text-[var(--dim)]">
                      {time}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

