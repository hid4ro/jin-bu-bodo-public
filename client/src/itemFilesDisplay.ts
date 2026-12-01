// 成果物ファイル一覧の「古い成果物ファイル N件を隠す／表示」トグルの
// 表示条件（純粋関数。bun test で検証）。
// 2026-11-23、item 139 subtask 1218（本人のスクショ報告）：トグルが
// 展開時に上（最新ファイルの下）と下（古いファイル一覧の下）の両方へ
// 無条件に出て、ファイル2件でも「隠す」ボタンが2つ並んで見えた。
// 本人指示「完了サブタスクと同じく、たくさんある時だけ下にも表示する
// ようにしよう」を受け、完了サブタスクの畳みトグルと同じ扱いに揃える：
// - 上のトグルは従来どおり（古いファイルが1件以上あれば出す）。
// - 下のトグルは、古いファイル（畳み対象）が多い時だけ追加で出す。
// 閾値は完了サブタスク側の DONE_COLLAPSE_THRESHOLD（App.tsx、完了が
// 10件以上で畳みトグルを出す）と同値の10件で、数える対象も同じく
// 「畳み対象の件数」（完了側は完了サブタスク数、こちらは古いファイル数）。

// ファイル種別ラベル（段7-B-2、仕様 §10.14 の 7B-3）：ファイル行の
// アイコン下端に出す種別表記。ファイル名の拡張子を大文字化した
// ものを使い、拡張子が無い・長すぎる場合は汎用の「FILE」に倒す。
// データ側に種別フィールドは無いため、名前からの導出に留める。
export function fileTypeLabel(name: string): string {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name.trim());
  if (m == null || m[1] == null) return "FILE";
  return m[1].toUpperCase();
}

export const OLDER_FILES_BOTTOM_TOGGLE_THRESHOLD = 10;

export function showsBottomOlderFilesToggle(
  olderCount: number,
  expanded: boolean,
): boolean {
  return expanded && olderCount >= OLDER_FILES_BOTTOM_TOGGLE_THRESHOLD;
}

// 畳んだ対応待ちカードに出す成果物ファイルのダウンロード（最新1件）。
// 2026-11-23、item 139 subtask 1209（本人希望）：実機確認してもらう
// 版の APK 等は、カードを展開しなくてもダウンロードできるようにする。
// ItemFiles の既定表示（最新1件だけ見せる）と揃え、古いファイルは
// 展開時のトグルのままにする。最新版の選び方は App.tsx の
// filesNewestFirst と同じ（created_at 降順、同点は id 降順）。
// subtask 1317（2026-11-23）：ダウンロード可能な最新ファイルは、
// 本文（next_step 等）に同じ URL が書かれていても必ず返す。本人が
// item 207 で「確認事項と一緒に URL を次ステップへ書くとダウン
// ロードボタンが消える」と指摘したのが発端で、従来の重複抑制
// （表示済み URL なら返さない）は廃止した。本文中のプレーンな
// リンクと青いダウンロードボタンは役割が違うため、ボタンは常時
// 出す。呼び出し側（App.tsx の CollapsedItemLinks）では、成果物
// URLチップ・本文由来リンクチップとの二重表示だけを避ける。
// 期限切れの場合はリンクにせず expired として返し、呼び出し側で
// 「期限切れ」表示にする（ItemFiles と同じ扱い。subtask 1240 の
// 「期限切れは重複していても返す」扱いもそのまま維持される）。
// shownUrls 引数は互換のため残すが、判定には使わない。
export interface CollapsedFileDownload {
  url: string;
  name: string;
  expired: boolean;
  /** ファイルサイズ（行に「1.2 MB」のように出す。無ければ null）。 */
  sizeBytes: number | null;
}

export function collapsedFileDownload(
  files: readonly {
    id: number;
    name: string;
    url: string;
    expires_at: string | null;
    created_at: string;
    size_bytes: number | null;
  }[],
  now: Date,
  shownUrls: ReadonlySet<string>,
): CollapsedFileDownload | null {
  if (files.length === 0) return null;
  const sorted = [...files].sort((a, b) => {
    const byTime =
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    return byTime !== 0 ? byTime : b.id - a.id;
  });
  const newest = sorted[0];
  if (newest == null) return null;
  // 期限だけを判定する（subtask 1317 で重複除外は廃止）：ダウン
  // ロード可能なら shownUrls に同じ URL があっても必ず返す。
  void shownUrls;
  const exp = newest.expires_at ? new Date(newest.expires_at) : null;
  const expired =
    exp != null && !Number.isNaN(exp.getTime()) && exp.getTime() <= now.getTime();
  return { url: newest.url, name: newest.name, expired, sizeBytes: newest.size_bytes ?? null };
}
