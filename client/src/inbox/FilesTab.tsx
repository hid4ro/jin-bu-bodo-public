// これまで → ファイルの横断一覧。各行から案件のファイルタブを開く。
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

export type InboxFileRow = {
  file: {
    id: number;
    name: string;
    url: string;
    size_bytes: number | null;
    expires_at: string | null;
    created_at: string;
  };
  itemId: number;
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
      itemId: item.id,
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

export function PastFilesRows({ items, query, openItem }: {
  items: readonly InboxFileItem[];
  query: string;
  openItem: (id: number) => void;
}) {
  const rows = filterInboxFiles(buildInboxFileRows(items), query);
  return rows.length ? <div className="list">
    <div className="cap" aria-hidden="true"><span>ファイル</span><span>案件</span></div>
    {rows.map(({ file, itemId, itemTitle }) => <button key={file.id} type="button" onClick={() => openItem(itemId)}>
      <b>{file.name}</b><span>{itemTitle}</span>
    </button>)}
  </div> : <p className="empty">該当するファイルはありません</p>;
}
