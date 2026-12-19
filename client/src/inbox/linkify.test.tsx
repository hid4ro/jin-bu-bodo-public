// URL リンク化の共有正規表現の回帰テスト（段3fix2、高2／段3fix3、高2）。
// 受け入れ条件：
// - クエリ文字列（?token=…&v=2 等）を含む URL は? 以降も含めて
// 1つの URL として切り出される（以前は? の手前で切れていた）。
// - 文末に単独で付いた? や句読点は URL に含めない（末尾剥がし）。
// - クエリ末尾の?・!（?token=abc?・?token=abc!xyz）はクエリ値の
// 一部として残す。クエリの無い URL の末尾の?・! は剥がす。
// LinkifiedText と App.tsx の extractUrls が同じ規則を共有する
// ため、ここでは範囲判定そのものの挙動を固定する。
// 実際の href 属性の値を検証するテストも追加する：
// 以前は href だけをクエリなしに戻す変更をしても該当テストが通って
// しまったため、LinkifiedText を描画して href 属性そのものを確認する。
import { describe, expect, test} from "bun:test";
import { renderToStaticMarkup} from "react-dom/server";
import { LinkifiedText, stripUrlTrailing, URL_SPLIT_RE} from "./linkify";

// LinkifiedText と同じ手順で href を取り出す。
function hrefOf(part: string): string {
return stripUrlTrailing(part);
}

function urlParts(text: string): string[] {
return text
.split(URL_SPLIT_RE)
.filter((p) => /^https?:\/\//.test(p));
}

// LinkifiedText を実際に描画し、href 属性の値を取り出す。
// React は属性値の & を &amp; と書き出すため、比較前に戻す。
function renderedHrefs(text: string): string[] {
const html = renderToStaticMarkup(<LinkifiedText text={text} />);
return [...html.matchAll(/href="([^"]*)"/g)].map((m) =>
m[1]!.replace(/&amp;/g, "&"),
);
}

describe("URL の範囲判定（段3fix2、高2）", () => {
test("クエリ付き URL は? 以降も含めて1つに切り出される", () => {
const parts = urlParts(
"資料はこちら https://example.com/doc?token=abc&v=2 を見てください",
);
expect(parts).toEqual(["https://example.com/doc?token=abc&v=2"]);
expect(hrefOf(parts[0]!)).toBe("https://example.com/doc?token=abc&v=2");
});

test("クエリ付き URL の直後の句読点は URL に含めない", () => {
const parts = urlParts("https://example.com/doc?token=abc&v=2。次です");
expect(parts).toEqual(["https://example.com/doc?token=abc&v=2"]);
});

test("文末に単独で付いた? は末尾として剥がす", () => {
const parts = urlParts("https://example.com/doc? を見て");
expect(parts).toEqual(["https://example.com/doc?"]);
expect(hrefOf(parts[0]!)).toBe("https://example.com/doc");
});

test("クエリの無い URL は従来どおり切り出され、末尾の句読点は剥がす", () => {
const parts = urlParts("https://example.com/path. 次です");
expect(parts).toEqual(["https://example.com/path."]);
expect(hrefOf(parts[0]!)).toBe("https://example.com/path");
});

test("フラグメント付き URL も1つに切り出される", () => {
const parts = urlParts("https://example.com/doc#section-2 を見て");
expect(parts).toEqual(["https://example.com/doc#section-2"]);
});
});

describe("クエリ末尾の?・!（段3fix3、高2）", () => {
test("クエリ末尾の? はクエリ値として残す", () => {
const parts = urlParts("https://example.com/doc?token=abc? を見て");
expect(parts).toEqual(["https://example.com/doc?token=abc?"]);
expect(hrefOf(parts[0]!)).toBe("https://example.com/doc?token=abc?");
});

test("クエリ中の! 以降も URL の一部として残す", () => {
const parts = urlParts("https://example.com/doc?token=abc!xyz を見て");
expect(parts).toEqual(["https://example.com/doc?token=abc!xyz"]);
expect(hrefOf(parts[0]!)).toBe("https://example.com/doc?token=abc!xyz");
});

test("クエリ末尾の! はクエリ値として残す", () => {
expect(hrefOf("https://example.com/doc?token=abc!")).toBe(
"https://example.com/doc?token=abc!",
);
});

test("クエリの無い URL の末尾の?・! は剥がす", () => {
expect(hrefOf("https://example.com/doc?")).toBe(
"https://example.com/doc",
);
expect(hrefOf("https://example.com/doc!")).toBe(
"https://example.com/doc",
);
});

test("クエリ付き URL の末尾の句読点は剥がす", () => {
expect(hrefOf("https://example.com/doc?token=abc.")).toBe(
"https://example.com/doc?token=abc",
);
});
});

describe("実際の href 属性の値（段3fix3、高2：検出力の穴）", () => {
test("クエリ付き URL は完全な href になる", () => {
expect(
renderedHrefs("資料はこちら https://example.com/doc?token=abc&v=2 を見て"),
).toEqual(["https://example.com/doc?token=abc&v=2"]);
});

test("クエリ末尾の?・! は href にも残る", () => {
expect(renderedHrefs("https://example.com/doc?token=abc? を見て")).toEqual([
"https://example.com/doc?token=abc?",
]);
expect(
renderedHrefs("https://example.com/doc?token=abc!xyz を見て"),
).toEqual(["https://example.com/doc?token=abc!xyz"]);
});

test("クエリの無い URL の末尾の? は href から剥がれる", () => {
expect(renderedHrefs("https://example.com/doc? を見て")).toEqual([
"https://example.com/doc",
]);
});
});

describe("クエリなしURLの末尾処理の回帰（段3fix4、中）", () => {
test("? を剥がした後に露出した ) も剥がす", () => {
expect(renderedHrefs("(https://example.com/doc)? を見て")).toEqual([
"https://example.com/doc",
]);
expect(hrefOf("https://example.com/doc)?")).toBe("https://example.com/doc");
});

test("括弧を含む URL は釣り合う分だけ残す", () => {
expect(
hrefOf("https://ja.wikipedia.org/wiki/PC_Tools_(Central_Point_Software)"),
).toBe("https://ja.wikipedia.org/wiki/PC_Tools_(Central_Point_Software)");
expect(hrefOf("https://example.com/a_(b))")).toBe(
"https://example.com/a_(b)",
);
});

test("! の直後に日本語が続く場合は ! の手前で URL が終わる", () => {
expect(renderedHrefs("https://example.com/doc!確認お願いします")).toEqual([
"https://example.com/doc",
]);
expect(hrefOf("https://example.com/doc!確認お願いします")).toBe(
"https://example.com/doc",
);
});

test("? の直後に日本語が続く場合も ? の手前で URL が終わる", () => {
expect(hrefOf("https://example.com/doc?確認お願いします")).toBe(
"https://example.com/doc",
);
});

test("クエリ内の ! は従来どおり残す（回帰防止）", () => {
expect(hrefOf("https://example.com/doc?token=abc!xyz")).toBe(
"https://example.com/doc?token=abc!xyz",
);
expect(hrefOf("https://example.com/doc?token=abc!")).toBe(
"https://example.com/doc?token=abc!",
);
});
});

describe("クエリ内の日本語（段3fix5、中）", () => {
test("クエリ値の ! の後ろの日本語はクエリの一部として残す", () => {
// 親コミットでは全体が href に入っていたが、fix4 では
// ?token=abc までで切れていた（文末記号判定の正規表現が
// URL 全体に作用していたため）。
expect(hrefOf("https://example.com/doc?token=abc!日本語")).toBe(
"https://example.com/doc?token=abc!日本語",
);
expect(
renderedHrefs("https://example.com/doc?token=abc!日本語 を見て"),
).toEqual(["https://example.com/doc?token=abc!日本語"]);
});

test("日本語のクエリキー・値はクエリ全体として残す", () => {
expect(hrefOf("https://example.com/doc?検索=日本語")).toBe(
"https://example.com/doc?検索=日本語",
);
expect(
renderedHrefs("https://example.com/doc?検索=日本語 を見て"),
).toEqual(["https://example.com/doc?検索=日本語"]);
expect(hrefOf("https://example.com/doc?token=abc&検索=日本語")).toBe(
"https://example.com/doc?token=abc&検索=日本語",
);
});

test("クエリの手前までの切断は従来どおり（回帰防止）", () => {
// クエリの無い URL の !・? の直後の日本語は文として切る。
expect(hrefOf("https://example.com/doc!確認お願いします")).toBe(
"https://example.com/doc",
);
expect(hrefOf("https://example.com/doc?確認お願いします")).toBe(
"https://example.com/doc",
);
expect(renderedHrefs("https://example.com/doc!確認お願いします")).toEqual([
"https://example.com/doc",
]);
// クエリの手前の ! の直後の日本語も文として切る。
expect(hrefOf("https://example.com/doc!確認?token=abc")).toBe(
"https://example.com/doc",
);
});

test("クエリ末尾の句読点は従来どおり剥がす", () => {
expect(hrefOf("https://example.com/doc?検索=日本語.")).toBe(
"https://example.com/doc?検索=日本語",
);
});
});

describe("フラグメントの後続日本語（段3fix6、中）", () => {
test("フラグメントの ! の後ろの日本語は文として切る", () => {
// fix5 では `!確認お願いします` まで href に含まれていた（fix4 では
// `...#section` までだった回帰）。クエリとして保護するのは `?` から
// 最初の `#` の手前まで。
expect(hrefOf("https://example.com/doc?token=abc#section!確認お願いします")).toBe(
"https://example.com/doc?token=abc#section",
);
expect(
renderedHrefs("https://example.com/doc?token=abc#section!確認お願いします"),
).toEqual(["https://example.com/doc?token=abc#section"]);
});

test("フラグメントの ? の後ろの日本語も文として切る", () => {
expect(hrefOf("https://example.com/doc?token=abc#section?確認お願いします")).toBe(
"https://example.com/doc?token=abc#section",
);
expect(
renderedHrefs("https://example.com/doc?token=abc#section?確認お願いします"),
).toEqual(["https://example.com/doc?token=abc#section"]);
});

test("フラグメント自体は残す（回帰防止）", () => {
expect(hrefOf("https://example.com/doc?token=abc#section")).toBe(
"https://example.com/doc?token=abc#section",
);
expect(renderedHrefs("https://example.com/doc#section-2 を見て")).toEqual([
"https://example.com/doc#section-2",
]);
});

test("日本語のフラグメントを href にエンコードし、後続の本文をリンクの外に残す", () => {
  const text = "https://example.com/doc#検索結果!確認お願いします";
  expect(renderedHrefs(text)).toEqual([
    "https://example.com/doc#%E6%A4%9C%E7%B4%A2%E7%B5%90%E6%9E%9C",
  ]);
  expect(renderToStaticMarkup(<LinkifiedText text={text} />)).toContain(
    ">https://example.com/doc#検索結果</a>!確認お願いします",
  );
});

test("クエリ内の日本語とフラグメントは両方残す（回帰防止）", () => {
expect(hrefOf("https://example.com/doc?token=abc!日本語#section")).toBe(
"https://example.com/doc?token=abc!日本語#section",
);
expect(
hrefOf("https://example.com/doc?token=abc!日本語#section!確認お願いします"),
).toBe("https://example.com/doc?token=abc!日本語#section");
});
});
