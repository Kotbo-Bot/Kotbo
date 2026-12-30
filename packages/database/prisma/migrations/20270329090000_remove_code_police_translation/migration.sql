-- Rejouable.
-- Rejouable.
-- Suppression de Code Police et de la case « Traduction automatique » (aucune fonction ne la lisait).
-- L'action « Traduire » et la traduction des tickets restent. Les règles Code Police sont perdues.

DROP TABLE IF EXISTS "code_police_rules" CASCADE;

DROP TYPE IF EXISTS "CodePoliceRuleCategory";
DROP TYPE IF EXISTS "CodePoliceMatchType";
DROP TYPE IF EXISTS "CodePoliceSeverity";

ALTER TABLE "guilds"
  DROP COLUMN IF EXISTS "codePoliceEnabled",
  DROP COLUMN IF EXISTS "translationEnabled",
  DROP COLUMN IF EXISTS "defaultTranslateTo";

DELETE FROM "dashboard_feature_configs" WHERE "featureKey" IN ('codepolice', 'code_police', 'translation', 'traduction');

-- Compteurs restés après le retrait des modules, Daily Algo compris : la console admin les affichait encore.
DELETE FROM "module_activation_stats" WHERE "moduleName" IN ('codePolice', 'codepolice', 'translation', 'dailyAlgo', 'dailyalgo', 'daily_algo');
DELETE FROM "module_usage_stats" WHERE "moduleName" IN ('codePolice', 'codepolice', 'translation', 'dailyAlgo', 'dailyalgo', 'daily_algo');
DELETE FROM "module_performance_stats" WHERE "moduleName" IN ('codePolice', 'codepolice', 'translation', 'dailyAlgo', 'dailyalgo', 'daily_algo');
