// 「いま動いている人」のタイル肖像（見た目ラウンド第2段・段4）。
//
// 本人が承認した肖像だけを載せる。未承認・作り直し待ちの人の分は
// 載せず、PersonAvatar の頭文字サークル（従来どおり）に落とす。
// 勝手に別絵柄で代用しない（段4の実施条件）。
//
// 採用済み（2026-11-27 本人判定）：
// - はなちゃん・るぅちゃん・せっちゃん（「いい感じじゃん？もともと」）
// - くろにゃん take4（「おけ」。Claudeロゴ型チャーム付き）
// - すーちゃん・うーちゃん・ちーちゃん・ぱーちゃん・じゅーちゃん
//   （ブラウザ担当9人のうち採用5人）
// 採用済み（2026-11-28 本人判定✅）：
// - みゅーちゃん（デザイン基準 myuchan_design_ref の顔タイト切り抜き）
// - ぴーたん（顔基準 piitan_face_ref の顔タイト切り抜き）
// - ふーたん（デザイン確定 fuutan_design_ref_final の顔タイト切り抜き）
// - Codex先生（記事で使う先生版の絵 piitan_codex_self_v2 の顔タイト切り抜き）
// 採用済み（2026-11-30 本人指示、subtask 1977）：
// - あいすたん（旧名 AI Studio。当初は note記事の確定イラスト
//   の顔クロップだったが、subtask 2032 の追加分で本人が採用した
//   新デザイン aisutan_design_v1（ふーたん寄りの黒毛・先生風
//   デザイン）の顔クロップ board_people_aisutan_face.png に
//   差し替え）
// 採用済み（2026-12-04 本人判定✅、subtask 2281）：
// - くろこ先生（ぴーたんchat作 v4、瞳の白いハイライトだけを消した版の
//   顔クロップ board_people/kuroko_face_piitan_v4.png を 256px 化）
// 未採用（載せない）：いーちゃん（狸方向は凍結・作り直し待ち）、
// あるちゃん・さんちゃん・りゅうちゃん・しーちゃん（作り直し待ち）。
// ひろむ・孫世代にはタイル肖像が存在しないため、同じく頭文字サークルになる。
//
// 画像は client/src/assets/people/ に 256px へ縮小して置く
// （元は ~/workspace/your_files/board_people/ の 1600px 版）。
// Bun.build がバンドルへ取り込む（globals.d.ts の *.png 宣言）。
import aistudio from "../assets/people/aistudio.png";
import chi from "../assets/people/chi.png";
import codex from "../assets/people/codex.png";
import fuutan from "../assets/people/fuutan.png";
import hana from "../assets/people/hana.png";
import ju from "../assets/people/ju.png";
import kuroko from "../assets/people/kuroko.png";
import kuronyan from "../assets/people/kuronyan.png";
import myu from "../assets/people/myu.png";
import pa from "../assets/people/pa.png";
import piitan from "../assets/people/piitan.png";
import ruu from "../assets/people/ruu.png";
import se from "../assets/people/se.png";
import su from "../assets/people/su.png";
import uu from "../assets/people/uu.png";

/** 本人承認済みのタイル肖像がある人の名前 → 画像URL。 */
const ADOPTED_PORTRAITS: Readonly<Record<string, string>> = {
  みゅーちゃん: myu,
  ぴーたん: piitan,
  ふーたん: fuutan,
  Codex先生: codex,
  はなちゃん: hana,
  るぅちゃん: ruu,
  せっちゃん: se,
  くろにゃん: kuronyan,
  くろこ先生: kuroko,
  すーちゃん: su,
  うーちゃん: uu,
  ちーちゃん: chi,
  ぱーちゃん: pa,
  じゅーちゃん: ju,
  // 表示名の正は「あいすたん」（2026-11-30 本人命名、subtask 2032
  // で名簿統合）。旧名2つは別名キーとして残し、過去のサブタスク・
  // 活動文に旧名が残っていても同じ肖像を引けるようにする
  // （完全一致検索のため、別名もキーとして持つ。subtask 2031）。
  あいすたん: aistudio,
  "AI Studio": aistudio,
  "AI Studioのエージェント": aistudio,
};

/** その人のタイル肖像の画像URL。未承認・肖像なしの人は undefined。 */
export function personPortrait(name: string): string | undefined {
  return ADOPTED_PORTRAITS[name];
}
