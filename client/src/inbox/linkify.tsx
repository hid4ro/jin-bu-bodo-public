// URL をリンク化する表示専用ユーティリティ（保存データは変えない）。
// INBOX ステージ3（2026-11-27）で App.tsx から切り出した。
// WaitingRequestSummary（inbox/WaitingCard.tsx）と App.tsx の
// extractUrls が同じ規則を共有する。

// 状態メモ・次ステップ・結果報告のような自由文に記事URLなどが
// そのまま貼られることが多く、コピーせずに開けるようにするための
// 表示専用変換。URL の末尾に付きがちな日本語の句読点・括弧類は
// リンクに含めない。
// クエリ文字列（?token=…&v=2 等）も URL の一部と
// して範囲に含める。以前は文字クラスで? を除外していたため、
// クエリ付き URL が? の手前で切れて開けないリンクになっていた。
// URL 中間の!（?token=abc!xyz）も範囲に含める。
// 以前は! を範囲から除外していたため、! 以降がリンクから落ちて
// クエリ値が変わっていた。全角の ！ は文末の感嘆符として従来どおり
// 範囲から外す。
export const URL_SPLIT_RE =
/(https?:\/\/[^\s<>"'「」『』（）〔〕［］｛｝、。・！？…]+)/g;

// 末尾の句読点類（クエリの有無に関わらず剥がすもの）。
// `.`・`,`・`;`・`:` は常に剥がす。閉じ括弧は、対応する開き括弧
// より多い分だけ剥がす（Wikipedia のような括弧付きURLは残す）。
const URL_TRAILING_PUNCT_RE = /[.,;:]+$/;

function stripTrailingPunct(url: string): string {
let out = url.replace(URL_TRAILING_PUNCT_RE, "");
// 閉じ括弧類：釣り合う分は URL の一部として残す。
const pairs: Array<[string, string]> = [[")", "("], ["]", "["], ["}", "{"]];
for (const [close, open] of pairs) {
while (out.endsWith(close)) {
const opens = [...out].filter((c) => c === open).length;
const closes = [...out].filter((c) => c === close).length;
if (closes > opens) out = out.slice(0, -1);
else break;
}
}
return out;
}

// `!`・`?` の直後に URL として有効でない文字が続く位置。
// RFC 3986 の URL 文字以外（CJK・全角文字など）が直後に来る
// `!`・`?` は文中の感嘆符・疑問符で、URL はその手前で終わる。
// クエリ内の `!`（?token=abc!xyz のように有効な文字が続くもの）
// や、後続文字のない末尾の `!`・`?` は対象外。
// ただしこの判定はクエリの手前までと、フラグメント内に限る
// （段3fix5・fix6、中：stripUrlTrailing でクエリ開始位置と
// フラグメント開始位置を調べてから使う）。
const URL_BANG_CUT_RE =
/[!?](?=[^A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%])/;

// クエリ文字列の開始位置（段3fix5、中）。
// 最初の `?` の後ろがクエリらしい場合（`=` を含む、または URL として
// 有効な文字だけからなる場合）、そこから後ろはクエリとして扱う。
// 日本語のクエリキー・値（?検索=日本語、?token=abc!日本語）は
// クエリの一部として残す。`?` の後ろが日本語の文（?確認お願いします
// のように `=` が無く CJK が直後に来る場合）はクエリではなく、
// その `?` 自体が文末の疑問符として扱われる（-1 を返す）。
function queryStartIndex(url: string): number {
  const q = url.indexOf("?");
  if (q < 0) return -1;
  const after = url.slice(q + 1);
  if (after.length === 0) return -1;
  if (after.includes("=")) return q;
  if (/^[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]+$/.test(after)) return q;
  return -1;
}

// URL の末尾剥がし（LinkifiedText と App.tsx の extractUrls で共有）。
// 句読点類は常に剥がす。末尾の?・! は、クエリの外のものだけ剥がす：
// クエリが始まった後の末尾の?（?token=abc?）や!（?token=abc!）は
// クエリ値の一部として残す。クエリの無い URL の末尾の?・!（文末の
// 疑問符・感嘆符）は剥がす。剥がした結果として露出した閉じ括弧も
// 再評価するため、安定するまで繰り返す（段3fix4、中：
// `(https://example.com/doc)?` で ? を剥がした後の ) が残る回帰）。
export function stripUrlTrailing(part: string): string {
  let url = part;
  // `!`・`?` の直後の CJK による切断は、クエリの手前までに限る
  // （段3fix5、中：クエリ内の `!`・`?` の後ろの日本語はクエリ値の
  // 一部として残す。`?検索=日本語` や `?token=abc!日本語`）。
  // クエリが無い場合は従来どおり URL 全体に適用する。
  const q = queryStartIndex(url);
  const head = q >= 0 ? url.slice(0, q) : url;
  const bangCut = head.search(URL_BANG_CUT_RE);
  if (bangCut >= 0) {
    url = head.slice(0, bangCut);
  } else {
    // フラグメント（# 以降）はクエリの保護範囲外（段3fix6、中）：
    // クエリとして保護するのは `?` から最初の `#` の手前までで、
    // フラグメント自体には日本語も含め、`!`・`?` の直後に
    // 日本語が続く位置で本文を切り離す。
    // `?token=abc#section!確認お願いします` は `...#section` まで。
    const hash = url.indexOf("#");
    if (hash >= 0) {
      const fragCut = url.slice(hash).search(URL_BANG_CUT_RE);
      if (fragCut >= 0) url = url.slice(0, hash + fragCut);
    }
  }
  for (;;) {
const stripped = stripTrailingPunct(url);
if (stripped !== url) {
url = stripped;
continue;
}
if (url.endsWith("?") || url.endsWith("!")) {
const rest = url.slice(0, -1);
if (rest.includes("?")) break; // クエリ値として残す
url = rest;
continue;
}
break;
}
return url;
}

// href では日本語などを含むフラグメントを URL の形式にする。
// 表示文字列と本文の切り分けには元の文字列を使う。
export function linkHref(url: string): string {
  const hash = url.indexOf("#");
  if (hash < 0 || !/[^\x00-\x7F]/.test(url.slice(hash + 1))) return url;
  try {
    return url.slice(0, hash) + new URL(url).hash;
  } catch {
    return url;
  }
}

export function LinkifiedText({ text}: { text: string}) {
const parts = text.split(URL_SPLIT_RE);
return (
<>
{parts.map((part, i) => {
if (!/^https?:\/\//.test(part)) return <span key={i}>{part}</span>;
const url = stripUrlTrailing(part);
const trailing = part.slice(url.length);
return (
<span key={i}>
<a
href={linkHref(url)}
target="_blank"
rel="noreferrer"
onClick={(e) => e.stopPropagation()}
className="font-medium break-all underline decoration-dotted underline-offset-2"
style={{ color: "var(--accent)"}}
>
{url}
</a>
{trailing}
</span>
);
})}
</>
);
}
