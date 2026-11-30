// 成果物タブ（ステージ1、subtask 449）：全案件のファイル一覧。
// listSummary に同梱される各案件の files を、新しい順（created_at
// 降順、同点は id 降順。App.tsx の filesNewestFirst と同じ規則）
// に並べた横断一覧。横断検索の入口はステージ6で付けた（検索ボックス
// でファイル名・案件名・カテゴリを絞れる）。ダウンロードと期限切れの
// 表示は案件詳細の ItemFiles と同じ扱い（期限切れはリンクにしない）。
// 削除は案件詳細側に残し、この一覧からは行わない。
import { useMemo, useState } from "react";
import { InfoButton } from "./ActionSheet";
import { FileTypeIcon } from "./FileTypeIcon";

// App.tsx の SummaryItem から、成果物タブで使う分だけを構造型で
// 受ける（App.tsx への import は循環になるため持たない）。
export type InboxFileItem = {
  id: number;
  title: string;
  category: string;
  files: readonly {
    id: number;
    name: string;
    url: string;
    size_bytes: number | null;
    expires_at: string | null;
    created_at: string;
  }[];
};

function formatSize(bytes: number | null): string | null {
  if (bytes == null) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function dateLabel(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value.slice(0, 10);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

function expiryLabel(expiresAt: string): string {
  const d = new Date(expiresAt);
  if (Number.isNaN(d.getTime())) return expiresAt;
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes(),
  ).padStart(2, "0")}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

export type InboxFileRow = {
  file: {
    id: number;
    name: string;
    url: string;
    size_bytes: number | null;
    expires_at: string | null;
    created_at: string;
  };
  itemTitle: string;
  itemCategory: string;
};

/** 全案件のファイルを行へ平らにする（新しい順）。横断検索の入口は
 * 全案件（items）を渡すことが前提（ステージ7指摘3・中、subtask
 * 1650）：通常非表示の完了案件（baseItems から外れる）のファイル
 * もここに含め、検索で拾えるようにする。 */
export function buildInboxFileRows(
  items: readonly InboxFileItem[],
): InboxFileRow[] {
  const flat = items.flatMap((item) =>
    item.files.map((file) => ({
      file,
      itemTitle: item.title,
      itemCategory: item.category,
    })),
  );
  return flat.sort((a, b) => {
    const byTime =
      new Date(b.file.created_at).getTime() -
      new Date(a.file.created_at).getTime();
    return byTime !== 0 ? byTime : b.file.id - a.file.id;
  });
}

/** 横断検索（INBOX ステージ6、確定事項12「成果物＝全案件の
 * ファイル一覧（横断検索の入口）」）。ファイル名・案件名・
 * カテゴリの部分一致（大文字小文字を区別しない）。空欄なら全件。 */
export function filterInboxFiles(
  rows: readonly InboxFileRow[],
  query: string,
): InboxFileRow[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...rows];
  return rows.filter(
    (r) =>
      r.file.name.toLowerCase().includes(q) ||
      r.itemTitle.toLowerCase().includes(q) ||
      r.itemCategory.toLowerCase().includes(q),
  );
}

export function InboxFilesTab({
  items,
  now,
}: {
  items: readonly InboxFileItem[];
  now: Date;
}) {
  const [query, setQuery] = useState("");
  const allRows: InboxFileRow[] = useMemo(
    () => buildInboxFileRows(items),
    [items],
  );
  const rows = useMemo(
    () => filterInboxFiles(allRows, query),
    [allRows, query],
  );

  return (
    <section aria-label="成果物ファイルの一覧" className="vis-screen-enter">
      {/* 段5（§8.5、subtask 1797）：見出し下の説明文は ⓘ の
          説明シートへ移し、見出しには件数だけを残す。 */}
      <h2 className="mb-3 flex flex-wrap items-center gap-x-1 text-xl font-extrabold tracking-tight text-[var(--text)]">
        <span>
          成果物ファイル {rows.length}件
          {query.trim() !== "" && `（全${allRows.length}件中）`}
        </span>
        <InfoButton
          label="成果物ファイルの説明を開く"
          title="成果物ファイル"
          lines={[
            "全案件のファイルを新しい順に並べています。",
            "削除は案件の詳細から行えます。",
          ]}
        />
      </h2>
      {/* 横断検索（ステージ6）：ファイル名・案件名・カテゴリで絞る。
          入力中も一覧の並び（新しい順）は変えない。 */}
      <div className="mb-3 flex items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="ファイル名・案件名・カテゴリで検索"
          aria-label="成果物を検索"
          className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]"
        />
        {query !== "" && (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="検索をクリアする"
            className="shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs font-bold text-[var(--dim)]"
          >
            クリア
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        allRows.length === 0 ? (
          <p className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-3 text-sm text-[var(--dim)]">
            成果物ファイルはまだありません
          </p>
        ) : (
          <p className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-3 text-sm text-[var(--dim)]">
            一致するファイルがありません
          </p>
        )
      ) : (
        <ul className="space-y-1.5">
          {rows.map(({ file, itemTitle, itemCategory }) => {
            const expDate = file.expires_at
              ? new Date(file.expires_at)
              : null;
            const expired =
              expDate != null &&
              !Number.isNaN(expDate.getTime()) &&
              expDate.getTime() <= now.getTime();
            const size = formatSize(file.size_bytes);
            return (
              <li
                key={file.id}
                className="vis-file-row"
                style={expired ? { opacity: 0.55 } : undefined}
              >
                <FileTypeIcon name={file.name} />
                <div className="min-w-0 flex-1">
                <div className="flex items-start gap-2">
                  <span
                    className="min-w-0 flex-1 break-all text-[13px] font-bold leading-snug"
                    style={{ color: expired ? "var(--dim)" : "var(--text)" }}
                  >
                    {file.name}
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
                      href={file.url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`${file.name}をダウンロード`}
                      className="vis-btn-primary shrink-0 rounded-full px-3 py-1.5 text-xs font-bold"
                    >
                      ダウンロード
                    </a>
                  )}
                </div>
                <p className="mt-1 flex flex-wrap gap-x-2 text-[11px] text-[var(--dim)]">
                  <span className="break-words">
                    {itemTitle}
                    {itemCategory ? `（${itemCategory}）` : ""}
                  </span>
                  {size && <span>{size}</span>}
                  <span>登録 {dateLabel(file.created_at)}</span>
                  {file.expires_at && !expired && (
                    <span>期限 {expiryLabel(file.expires_at)}</span>
                  )}
                </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {/* 末尾にあった一覧・検証への入口行は段6（§9.1、subtask
          1800）で廃止し、画面移動は下部タブバーへ一本化した。 */}
    </section>
  );
}
