UPDATE `items` SET
  `deadline` = CASE WHEN `deadline` IS NOT NULL AND datetime(`deadline`) IS NOT NULL AND (instr(substr(`deadline`, 12), '+') > 0 OR instr(substr(`deadline`, 12), '-') > 0 OR substr(`deadline`, -1) IN ('Z', 'z')) THEN replace(datetime(`deadline`, '+9 hours'), ' ', 'T') ELSE `deadline` END,
  `start_at` = CASE WHEN `start_at` IS NOT NULL AND datetime(`start_at`) IS NOT NULL AND (instr(substr(`start_at`, 12), '+') > 0 OR instr(substr(`start_at`, 12), '-') > 0 OR substr(`start_at`, -1) IN ('Z', 'z')) THEN replace(datetime(`start_at`, '+9 hours'), ' ', 'T') ELSE `start_at` END,
  `end_at` = CASE WHEN `end_at` IS NOT NULL AND datetime(`end_at`) IS NOT NULL AND (instr(substr(`end_at`, 12), '+') > 0 OR instr(substr(`end_at`, 12), '-') > 0 OR substr(`end_at`, -1) IN ('Z', 'z')) THEN replace(datetime(`end_at`, '+9 hours'), ' ', 'T') ELSE `end_at` END,
  `est_start_at` = CASE WHEN `est_start_at` IS NOT NULL AND datetime(`est_start_at`) IS NOT NULL AND (instr(substr(`est_start_at`, 12), '+') > 0 OR instr(substr(`est_start_at`, 12), '-') > 0 OR substr(`est_start_at`, -1) IN ('Z', 'z')) THEN replace(datetime(`est_start_at`, '+9 hours'), ' ', 'T') ELSE `est_start_at` END,
  `est_end_at` = CASE WHEN `est_end_at` IS NOT NULL AND datetime(`est_end_at`) IS NOT NULL AND (instr(substr(`est_end_at`, 12), '+') > 0 OR instr(substr(`est_end_at`, 12), '-') > 0 OR substr(`est_end_at`, -1) IN ('Z', 'z')) THEN replace(datetime(`est_end_at`, '+9 hours'), ' ', 'T') ELSE `est_end_at` END
WHERE
  (`deadline` IS NOT NULL AND datetime(`deadline`) IS NOT NULL AND (instr(substr(`deadline`, 12), '+') > 0 OR instr(substr(`deadline`, 12), '-') > 0 OR substr(`deadline`, -1) IN ('Z', 'z')))
  OR (`start_at` IS NOT NULL AND datetime(`start_at`) IS NOT NULL AND (instr(substr(`start_at`, 12), '+') > 0 OR instr(substr(`start_at`, 12), '-') > 0 OR substr(`start_at`, -1) IN ('Z', 'z')))
  OR (`end_at` IS NOT NULL AND datetime(`end_at`) IS NOT NULL AND (instr(substr(`end_at`, 12), '+') > 0 OR instr(substr(`end_at`, 12), '-') > 0 OR substr(`end_at`, -1) IN ('Z', 'z')))
  OR (`est_start_at` IS NOT NULL AND datetime(`est_start_at`) IS NOT NULL AND (instr(substr(`est_start_at`, 12), '+') > 0 OR instr(substr(`est_start_at`, 12), '-') > 0 OR substr(`est_start_at`, -1) IN ('Z', 'z')))
  OR (`est_end_at` IS NOT NULL AND datetime(`est_end_at`) IS NOT NULL AND (instr(substr(`est_end_at`, 12), '+') > 0 OR instr(substr(`est_end_at`, 12), '-') > 0 OR substr(`est_end_at`, -1) IN ('Z', 'z')));
--> statement-breakpoint
UPDATE `subtasks` SET
  `start_at` = CASE WHEN `start_at` IS NOT NULL AND datetime(`start_at`) IS NOT NULL AND (instr(substr(`start_at`, 12), '+') > 0 OR instr(substr(`start_at`, 12), '-') > 0 OR substr(`start_at`, -1) IN ('Z', 'z')) THEN replace(datetime(`start_at`, '+9 hours'), ' ', 'T') ELSE `start_at` END,
  `end_at` = CASE WHEN `end_at` IS NOT NULL AND datetime(`end_at`) IS NOT NULL AND (instr(substr(`end_at`, 12), '+') > 0 OR instr(substr(`end_at`, 12), '-') > 0 OR substr(`end_at`, -1) IN ('Z', 'z')) THEN replace(datetime(`end_at`, '+9 hours'), ' ', 'T') ELSE `end_at` END,
  `est_start_at` = CASE WHEN `est_start_at` IS NOT NULL AND datetime(`est_start_at`) IS NOT NULL AND (instr(substr(`est_start_at`, 12), '+') > 0 OR instr(substr(`est_start_at`, 12), '-') > 0 OR substr(`est_start_at`, -1) IN ('Z', 'z')) THEN replace(datetime(`est_start_at`, '+9 hours'), ' ', 'T') ELSE `est_start_at` END,
  `est_end_at` = CASE WHEN `est_end_at` IS NOT NULL AND datetime(`est_end_at`) IS NOT NULL AND (instr(substr(`est_end_at`, 12), '+') > 0 OR instr(substr(`est_end_at`, 12), '-') > 0 OR substr(`est_end_at`, -1) IN ('Z', 'z')) THEN replace(datetime(`est_end_at`, '+9 hours'), ' ', 'T') ELSE `est_end_at` END
WHERE
  (`start_at` IS NOT NULL AND datetime(`start_at`) IS NOT NULL AND (instr(substr(`start_at`, 12), '+') > 0 OR instr(substr(`start_at`, 12), '-') > 0 OR substr(`start_at`, -1) IN ('Z', 'z')))
  OR (`end_at` IS NOT NULL AND datetime(`end_at`) IS NOT NULL AND (instr(substr(`end_at`, 12), '+') > 0 OR instr(substr(`end_at`, 12), '-') > 0 OR substr(`end_at`, -1) IN ('Z', 'z')))
  OR (`est_start_at` IS NOT NULL AND datetime(`est_start_at`) IS NOT NULL AND (instr(substr(`est_start_at`, 12), '+') > 0 OR instr(substr(`est_start_at`, 12), '-') > 0 OR substr(`est_start_at`, -1) IN ('Z', 'z')))
  OR (`est_end_at` IS NOT NULL AND datetime(`est_end_at`) IS NOT NULL AND (instr(substr(`est_end_at`, 12), '+') > 0 OR instr(substr(`est_end_at`, 12), '-') > 0 OR substr(`est_end_at`, -1) IN ('Z', 'z')));
--> statement-breakpoint
UPDATE `item_files` SET
  `expires_at` = CASE WHEN `expires_at` IS NOT NULL AND datetime(`expires_at`) IS NOT NULL AND (instr(substr(`expires_at`, 12), '+') > 0 OR instr(substr(`expires_at`, 12), '-') > 0 OR substr(`expires_at`, -1) IN ('Z', 'z')) THEN replace(datetime(`expires_at`, '+9 hours'), ' ', 'T') ELSE `expires_at` END
WHERE
  (`expires_at` IS NOT NULL AND datetime(`expires_at`) IS NOT NULL AND (instr(substr(`expires_at`, 12), '+') > 0 OR instr(substr(`expires_at`, 12), '-') > 0 OR substr(`expires_at`, -1) IN ('Z', 'z')));
