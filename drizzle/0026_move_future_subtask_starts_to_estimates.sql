UPDATE `subtasks` SET `est_start_at` = `start_at`, `start_at` = NULL WHERE `done` = 0 AND `start_at` IS NOT NULL AND replace(`start_at`, 'T', ' ') > datetime('now', '+9 hours');
