// 段7-B-2（見た目ラウンド第2段、仕様 §10.14 の 7B-3、差分 W-4／
// D-4、subtask 1815）の回帰テスト：ファイル行のモック形化。
//
// 受け入れ条件：
// - 成果物ファイルの行は、モック形（沈んだ面＋ファイル種アイコン
//   ＋名前＋サイズ）になる。寸法はモック実測（mock.html の
//   .file／.dl）：行は角丸14px・padding 10px・間隔10px＋inset影、
//   アイコンは 34×40px・角丸7px・右上の折り目・下端に種別ラベル
//   （10px／800）。
// - 色は置き場所で切り替わる変数（--file-*）で持ち、通常面／
//   ダーク／ヒーロー（確認依頼カード）で値が変わる。ヒーロー上は
//   モックどおり濃い橙の沈み面＋白地アイコンにする。
// - 種別ラベルはファイル名の拡張子から導出する（データ側に種別
//   フィールドは無い）。拡張子なしは汎用の FILE。
// - 行を使う置き場所（ItemFiles＝確認依頼カード・詳細・報告、
//   PastFilesRows＝内部ビューの横断一覧）は共通の .vis-file-row
//   と FileTypeIcon を使う。ダウンロード・期限切れ表示・削除の
//   機能は落とさない。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { fileTypeLabel } from "./itemFilesDisplay";
import { FileTypeIcon } from "./inbox/FileTypeIcon";
import { PastFilesRows } from "./inbox/FilesTab";

const themeSource = readFileSync(join(import.meta.dir, "theme.css"), "utf8");
const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");
const filesTabSource = readFileSync(
  join(import.meta.dir, "inbox/FilesTab.tsx"),
  "utf8",
);

describe("ファイル行の形（段7-B-2・theme.css）", () => {
  test("行はモック実測の寸法（角丸14px・padding 10px・間隔10px・inset影）", () => {
    expect(themeSource).toContain(".vis-file-row");
    expect(themeSource).toContain("border-radius: 14px");
    expect(themeSource).toContain(
      "box-shadow: inset 0 1px 3px var(--file-row-inset)",
    );
    expect(themeSource).toContain("background: var(--file-row-bg)");
  });

  test("アイコンは 34×40px・角丸7px・折り目（::after の境界色）", () => {
    expect(themeSource).toContain(".vis-file-icon");
    expect(themeSource).toContain("width: 34px");
    expect(themeSource).toContain("height: 40px");
    expect(themeSource).toContain("border-radius: 7px");
    expect(themeSource).toContain(".vis-file-icon::after");
    expect(themeSource).toContain("var(--file-fold)");
  });

  test("色変数は通常面／ダーク／ヒーローで切り替わる", () => {
    // 通常面（ライト）：沈み面は温かい一段深い色、アイコンは黒地。
    expect(themeSource).toContain("--file-row-bg: #ece4d7");
    expect(themeSource).toContain("--file-icon-bg: #14151a");
    // ダーク：沈み面はカード地より深い黒。
    expect(themeSource).toContain("--file-row-bg: #101218");
    // ヒーロー：濃い橙の半透明の沈み面＋白地アイコン（モック .file）。
    expect(themeSource).toContain("--file-row-bg: rgba(122, 32, 0, 0.2)");
    expect(themeSource).toContain("--file-icon-bg: #ffffff");
  });
});

describe("種別ラベル（fileTypeLabel）", () => {
  test("拡張子を大文字化する", () => {
    expect(fileTypeLabel("要約メモ.pdf")).toBe("PDF");
    expect(fileTypeLabel("myuchan_mascot_v3937.apk")).toBe("APK");
    expect(fileTypeLabel("photo.JPEG")).toBe("JPEG");
    expect(fileTypeLabel("archive.zip")).toBe("ZIP");
  });

  test("拡張子が無い・長すぎる場合は FILE に倒す", () => {
    expect(fileTypeLabel("README")).toBe("FILE");
    expect(fileTypeLabel("file.toolongext")).toBe("FILE");
    expect(fileTypeLabel("")).toBe("FILE");
  });
});

describe("ファイル行の適用（段7-B-2・置き場所）", () => {
  test("FileTypeIcon は種別ラベル入りのアイコンを描く", () => {
    const html = renderToStaticMarkup(<FileTypeIcon name="要約メモ.pdf" />);
    expect(html).toContain("vis-file-icon");
    expect(html).toContain("PDF");
  });

  test("ItemFiles（App.tsx）は共通の行とアイコンを使う", () => {
    expect(appSource).toContain('className="vis-file-row"');
    expect(appSource).toContain("<FileTypeIcon name={f.name} />");
    // ダウンロードと削除の機能は維持する。
    expect(appSource).toContain("をダウンロード");
    expect(appSource).toContain("の登録を削除");
  });

  test("ファイルの横断一覧はモックの .list と案件へのボタンを使う", () => {
    expect(filesTabSource).toContain('className="list"');
    expect(filesTabSource).toContain("onClick={() => openItem(itemId)}");
    expect(appSource).toContain('openItem={(id) => openItem(id, false, "files")}');
  });

  test("横断一覧の行にファイル名と案件名が出る", () => {
    const html = renderToStaticMarkup(
      <PastFilesRows
        query=""
        openItem={() => {}}
        items={[
          {
            id: 1,
            title: "常駐マスコット",
            category: "マスコット",
            files: [
              {
                id: 10,
                name: "myuchan_mascot_v3937.apk",
                url: "https://example.invalid/v3937.apk",
                size_bytes: 414 * 1024 * 1024,
                expires_at: null,
                created_at: "2026-11-29T10:00:00+09:00",
              },
            ],
          },
        ]}
      />,
    );
    expect(html).toContain('class="list"');
    expect(html).toContain("<b>myuchan_mascot_v3937.apk</b>");
    expect(html).toContain("<span>常駐マスコット</span>");
    expect(appSource).toContain('bplusTitle={item.title}');
    expect(appSource).toContain("ダウンロード");
  });
});
