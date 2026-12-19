-- 導入時の一度きりの掃除（2026-11-19、item 139 ステップ1）：
-- 完了したのに順位が残っている案件の rank を外す。残る案件の
-- 詰め直し（dense 化）は、自己参照の相関副問い合わせでは更新中
-- の値を見て誤る場合があるため SQL では行わず、サーバー側の
-- cleanupCompletedRanks（CAS 付き更新＋検証・修復）が担う。
-- 通常の書き込み経路では走らない、マイグレーション限りの処理。
UPDATE `items` SET `rank` = NULL WHERE `status` = '完了' AND `rank` IS NOT NULL;
