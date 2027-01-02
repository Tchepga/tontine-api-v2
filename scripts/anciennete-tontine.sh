#!/usr/bin/env bash
# Enregistre l'ancienneté et l'argent de départ des membres d'une tontine.
# Aucun solde ni versement ne change : seules les parts sont recalculées.
#
#   anciennete-tontine.sh controle  "Titre"            lecture seule
#   anciennete-tontine.sh appliquer "Titre" identifiant:années:départ ...
#   anciennete-tontine.sh annuler   "Titre"            retire les anciennetés
#
# « appliquer » demande tous les membres, et remplace les valeurs précédentes.
# ENV_FILE : fichier avec DB_* (défaut : /root/config/.env-tontine-api)
set -euo pipefail

MODE="${1:-}" TITRE="${2:-}"
case "$MODE" in controle | appliquer | annuler) ;; *)
  echo "Mode inconnu : $MODE (controle, appliquer ou annuler)" >&2
  exit 1
  ;;
esac
[[ -n "$TITRE" ]] || { echo "Indiquez le titre de la tontine." >&2; exit 1; }
shift 2
VALEURS=""
for v in "$@"; do
  [[ "$v" =~ ^([A-Za-z0-9._-]+):([0-9]{1,2}):([0-9]+(\.[0-9]{1,2})?)$ ]] ||
    { echo "Valeur invalide : $v (attendu identifiant:années:départ)" >&2; exit 1; }
  VALEURS+="${VALEURS:+,}('${BASH_REMATCH[1]}',${BASH_REMATCH[2]},${BASH_REMATCH[3]})"
done
[[ "$MODE" != appliquer || -n "$VALEURS" ]] || { echo "Aucun membre indiqué." >&2; exit 1; }

ENV_FILE="${ENV_FILE:-/root/config/.env-tontine-api}"
[[ -f "$ENV_FILE" ]] || { echo "Fichier introuvable : $ENV_FILE" >&2; exit 1; }
lire() {
  { grep "^$1=" "$ENV_FILE" || true; } | tail -1 | cut -d= -f2- | tr -d '\r' |
    sed -E "s/^[[:space:]]*//;s/[[:space:]]*\$//;s/^\"(.*)\"\$/\\1/;s/^'(.*)'\$/\\1/"
}
HOTE="$(lire DB_HOST)" PORT="$(lire DB_PORT)" COMPTE="$(lire DB_USERNAME)" BASE="$(lire DB_DATABASE)"
MYSQL_PWD="$(lire DB_PASSWORD)"
export MYSQL_PWD
TITRE_HEX="$(printf %s "$TITRE" | od -An -tx1 | tr -d ' \n')"
ENTETE="SET @tid := (SELECT IF(COUNT(*) = 1, MAX(id), NULL) FROM tontine WHERE title = CONVERT(X'$TITRE_HEX' USING utf8mb4) COLLATE utf8mb4_unicode_ci);
SELECT IF(@tid IS NOT NULL, 'Tontine trouvée', (SELECT 1 UNION SELECT 2)) etat;"
LISTE="SELECT me.firstname membre, me.userUsername identifiant, s.years annees, s.openingCapital argent_de_depart
FROM tontine_members_member tm JOIN member me ON me.id = tm.memberId
LEFT JOIN member_seniority s ON s.tontineId = tm.tontineId AND s.memberId = me.id WHERE tm.tontineId = @tid ORDER BY s.years DESC, me.firstname;"

case "$MODE" in
controle) SUITE="" ;;
annuler) SUITE="DELETE FROM member_seniority WHERE tontineId = @tid;" ;;
appliquer)
  SUITE="CREATE TEMPORARY TABLE tmp_anc (u VARCHAR(255) PRIMARY KEY, years INT, depart DOUBLE) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
INSERT INTO tmp_anc VALUES $VALEURS;
START TRANSACTION;
DELETE FROM member_seniority WHERE tontineId = @tid;
INSERT INTO member_seniority (tontineId, memberId, years, openingCapital)
  SELECT @tid, me.id, a.years, a.depart FROM tmp_anc a
  JOIN member me ON CONVERT(me.userUsername USING utf8mb4) COLLATE utf8mb4_unicode_ci = a.u
  JOIN tontine_members_member tm ON tm.memberId = me.id AND tm.tontineId = @tid;
SET @n := (SELECT COUNT(*) FROM member_seniority WHERE tontineId = @tid);
SET @attendus := (SELECT COUNT(*) FROM tmp_anc);
SET @membres := (SELECT COUNT(*) FROM tontine_members_member WHERE tontineId = @tid);
SELECT IF(@n = @attendus AND @n = @membres, 'Tous les membres sont enregistrés', (SELECT 1 UNION SELECT 2)) etat;
COMMIT;"
  ;;
esac
mysql -h"${HOTE:-127.0.0.1}" -P"${PORT:-3306}" -u"${COMPTE:-root}" --default-character-set=utf8mb4 -t "${BASE:-tontine}" <<<"$ENTETE
$SUITE
$LISTE"
[[ "$MODE" == controle ]] && echo "Contrôle terminé, rien n'a été modifié." || echo "Terminé."
