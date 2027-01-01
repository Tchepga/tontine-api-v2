#!/usr/bin/env bash
# Lecture seule : montre la structure de la table des pots remis, son contenu
# et le solde des « Amicales 2026 ». Ne modifie rien.
#
# ENV_FILE : fichier avec DB_* (défaut : /root/config/.env-tontine-api)
set -euo pipefail
ENV_FILE="${ENV_FILE:-/root/config/.env-tontine-api}"
[[ -f "$ENV_FILE" ]] || { echo "Fichier introuvable : $ENV_FILE" >&2; exit 1; }
lire() {
  { grep "^$1=" "$ENV_FILE" || true; } | tail -1 | cut -d= -f2- | tr -d '\r' |
    sed -E "s/^[[:space:]]*//;s/[[:space:]]*\$//;s/^\"(.*)\"\$/\\1/;s/^'(.*)'\$/\\1/"
}
HOTE="$(lire DB_HOST)" PORT="$(lire DB_PORT)" COMPTE="$(lire DB_USERNAME)" BASE="$(lire DB_DATABASE)"
MYSQL_PWD="$(lire DB_PASSWORD)"
export MYSQL_PWD
mysql -h"${HOTE:-127.0.0.1}" -P"${PORT:-3306}" -u"${COMPTE:-root}" --default-character-set=utf8mb4 --force -t "${BASE:-tontine}" 2>&1 <<'SQL'
SET SESSION TRANSACTION READ ONLY;
SELECT TABLE_NAME, CREATE_TIME, TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND (TABLE_NAME LIKE '%pot%' OR TABLE_NAME LIKE '%distribution%');
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pot_distribution' ORDER BY ORDINAL_POSITION;
SELECT COUNT(*) pots_notes FROM pot_distribution;
SELECT * FROM pot_distribution ORDER BY id DESC LIMIT 20;
SELECT name FROM migrations ORDER BY id DESC LIMIT 4;
SELECT c.id, c.amount solde, c.openingBalance ajustement FROM cash_flow c JOIN tontine t ON t.cashFlowId = c.id WHERE t.title = 'Les Amicales 2026';
SQL
echo "Diagnostic terminé, rien n'a été modifié."
