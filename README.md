# 進捗ボード

複数のAIに任せた作業から、いま自分が答える依頼だけを先に出すアプリです。

| | |
|---|---|
| アプリ | AIのチャットアプリ「Muse」のスペースの中で動くアプリです。 |
| 作品ページ | https://hiromu-works.vercel.app/P01.html （操作できるデモと、使い方・仕組みの説明） |
| 作り方 | 「あなたの番」に出す条件と、回答ボタンを有効にする条件を決めました。何を作るかと、できたものの確認は自分で受け持ち、設計・実装は生成AIに依頼しました。 |
| このリポジトリ | 公開用コピーです。履歴は1つのコミットにまとめています。作業者の呼び名を製品名（Muse、Codex、Claude Code、ChatGPT、Gemini など）に、持ち主の名前を「オーナー」に、個人的な分類名を一般の名前に機械的に置き換え、肖像の画像を外しています。置き換えたあとの中身から、作品ページの公開デモと同じ手順でビルドでき、デモが動くことを確かめています。テストは、置き換えの前と後で同じものを回し、結果が変わらないことを確かめています。 |

## 実装を読む順番

1. [順番待ちの案件が何を待っているかを決める処理](client/src/queueWaitingReason.ts)（「待ち：オーナーの確認・回答」など）と、[そのテスト](client/src/queueWaitingReason.test.ts)
2. [作業ごとに最大5件の注意点を選ぶ処理](server/src/learningLoop.ts)
3. [再発の記録を更新するSQL](drizzle/0084_learning_loop.sql)
4. [同じ作業への重複記録や再発のテスト](server/src/learningLoop.test.ts)

## 動かし方と構成

画面は [client/src/App.tsx](client/src/App.tsx)、サーバーの処理は [server/src/actions.ts](server/src/actions.ts)、データの形は [server/src/schema.ts](server/src/schema.ts)、データベースの変更の履歴は [drizzle/](drizzle/) にあります。

ビルドには、Muse のスペースの実行環境の SDK（`@hatch/space-sdk`）を使います。動く様子は、作品ページのデモでサンプルデータを使って試せます。

コードの中のコメントは、AIが残した作業の記録です。呼び名を機械的に置き換えたため、別名をまとめる処理などで同じ名前が並んでいる所があります。
