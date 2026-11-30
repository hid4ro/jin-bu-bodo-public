// ファイル種アイコン（段7-B-2、仕様 §10.14 の 7B-3、差分 W-4／
// D-4）：成果物ファイル行の左端に出す、モック形のアイコン。
// 形（34×40px・角丸7px・右上の折り目・下端の種別ラベル）は
// theme.css の .vis-file-icon が担い、色は置き場所（通常面／
// ダーク／ヒーロー）の変数で切り替わる。種別ラベルはファイル名
// の拡張子から導出する（itemFilesDisplay の fileTypeLabel）。
// 装飾要素のため aria-hidden とし、ファイル名は行側の本文で読む。
import { fileTypeLabel } from "../itemFilesDisplay";

export function FileTypeIcon({ name }: { name: string }) {
  return (
    <span className="vis-file-icon" aria-hidden="true">
      {fileTypeLabel(name)}
    </span>
  );
}
