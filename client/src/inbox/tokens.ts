/**
 * INBOX の土台トークン（抜本UI改修ステージ0、2026-11-27）。
 *
 * 実質は theme.css の CSS 変数の参照。色・余白・角丸・文字サイズの
 * 値は CSS 変数に一本化し、コンポーネント側に色や数値を直書きしない。
 *
 * 色は見た目ラウンド第2段・段1（2026-11-27、仕様 §4）で、意味で
 * 名付けた統一トークンセット（theme.css の --bg／--surface／--text／
 * --dim／--border／--waiting-text／--result-text／--working／
 * --working-deep 等）へ一本化した。旧 --inbox-* の色変数は廃止し、
 * INBOX_COLORS は統一セットだけを参照する。状態色の意味は固定：
 * 対応待ち＝暖色／結果待ち＝青灰〜紫灰／稼働中＝深緑〜オリーブ系。
 * ライト／ダークの値は theme.css 側で対に定義されている。
 *
 * 作業中の数え方は「担当×サブタスクの割り当て（assignments）」を正とし、
 * 要約帯の表記は「作業中 ◯件」とする（ステージ0で確定）。
 */

export const INBOX_COLORS = {
  /** ホームの背景（ウォームグレー）。 */
  bg: "var(--bg)",
  /** 背景の濃い側（セクションの区切り等）。 */
  bgAlt: "var(--surface-alt)",
  /** カードの地。 */
  card: "var(--surface)",
  /** 本文（チャコール）。 */
  text: "var(--text)",
  /** 補足文。 */
  muted: "var(--dim)",
  /** 1px の区切り線。 */
  border: "var(--border)",
  /** 対応待ち（暖色）。本人の番専用に独占し、作業中と混ぜない。 */
  waiting: "var(--waiting-text)",
  /** 結果待ち（青灰〜紫灰）。 */
  result: "var(--result-text)",
  /** 稼働中（深緑〜オリーブ）。 */
  working: "var(--working)",
  /** 稼働中の濃い側（主操作にも使う）。 */
  workingDeep: "var(--working-deep)",
} as const;

export const INBOX_SPACING = {
  /** 左右のページ余白。 */
  page: "var(--inbox-space-page)",
  /** カード内の余白。 */
  card: "var(--inbox-space-card)",
  /** セクション間の余白。 */
  section: "var(--inbox-space-section)",
  /** 角丸。 */
  radius: "var(--inbox-radius)",
  /** 押せる領域の最小の高さ。 */
  tapTarget: "var(--inbox-tap)",
} as const;

/** 面の角丸（段7-B-1、仕様 §10.14 の 7B-2）：面の格で3段。
    値の正は theme.css の --radius-*。 */
export const INBOX_RADIUS = {
  /** 大：ヒーロー級の主面（確認依頼カード）。 */
  lg: "var(--radius-lg)",
  /** 中：シート・カード一般。 */
  md: "var(--radius-md)",
  /** 小：内側の面・小カード。 */
  sm: "var(--radius-sm)",
} as const;

export const INBOX_TYPE = {
  /** 画面タイトル。 */
  title: "var(--inbox-title)",
  /** セクション見出し。 */
  heading: "var(--inbox-heading)",
  /** 案件名。 */
  item: "var(--inbox-item)",
  /** 本文。 */
  body: "var(--inbox-body)",
  /** 補足。 */
  caption: "var(--inbox-caption)",
  /** 数字は Inter＋tabular-nums で表示する（見た目ラウンド、Z-8）。
      読み込み失敗時は等幅系へ落ちる。 */
  numericFontFamily:
    "\"Inter\", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  /** 本文フォント（段6-4、仕様 §9.8、subtask 1802）：値の正は
      theme.css の --font-body（Inter 基本＋日本語フォールバック）。
      アプリ全体へは theme.css の .hatch-space-root の土台ルールで
      適用し、tabular-nums もそこで既定化する。数字・英字フォントは
      Inter に一本化し、Plus Jakarta Sans は採用しない（subtask 1787
      の検討結論。理由は theme.css の --font-body のコメントに記録）。 */
  bodyFontFamily: "var(--font-body)",
  /** ヒーロー級の大きな文字（段7-B-1、仕様 §10.14 の 7B-1）：
      通常の見出し階梯（title／heading 等）とは別の例外トークン。
      値の正は theme.css の --hero-*。bandNum は要約帯の数字の
      clamp 上限の名前で、実際の clamp は順位と桁数で決めるため
      Home.tsx の BAND_RANK_SIZES／BAND_NUMBER_SIZES が数値で
      持つ（最大段の 81px と同値に保つ。subtask 2160→2309→2312）。
      detailTitle／detailRank は詳細ヘッダーの作り直し相談中
      （subtask 1821）のため定義だけ置き、適用は見送っている。 */
  heroBandNum: "var(--hero-band-num)",
  heroAskTitle: "var(--hero-ask-title)",
  heroDetailTitle: "var(--hero-detail-title)",
  heroDetailRank: "var(--hero-detail-rank)",
} as const;
