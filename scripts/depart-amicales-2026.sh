#!/usr/bin/env bash
# « Les Amicales 2026 » : corrige le montant de départ de janvier 2026.
#
#   depart-amicales-2026.sh controle   lecture seule (par défaut)
#   depart-amicales-2026.sh appliquer  sauvegarde puis corrige
#   depart-amicales-2026.sh annuler    remet le solde d'avant
#
# Départ donné par le propriétaire : 3 615,00 € moins 914,31 € de retraits =
# 2 700,69 €. Les reports 2025 enregistrés font 2 275,24 € : il manque 425,45 €.
# L'écart est ajouté à openingBalance et au solde. Les reports par membre ne
# changent pas, car leur répartition n'est pas connue.
# À lancer après fond-en-caisse-amicales-2026.sh.
#
# ENV_FILE    : fichier avec DB_* (défaut : /root/config/.env-tontine-api)
# BACKUP_DIR  : dossier des sauvegardes (défaut : ~/sauvegardes)
set -euo pipefail

MODE="${1:-controle}"
ENV_FILE="${ENV_FILE:-/root/config/.env-tontine-api}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/sauvegardes}"
case "$MODE" in
controle | appliquer) AVANT=-13200 APRES=-12774.55 ECART=425.45 ;;
annuler) AVANT=-12774.55 APRES=-13200 ECART=-425.45 ;;
*)
  echo "Mode inconnu : $MODE (controle, appliquer ou annuler)" >&2
  exit 1
  ;;
esac

[[ -f "$ENV_FILE" ]] || { echo "Fichier introuvable : $ENV_FILE" >&2; exit 1; }
lire() {
  { grep "^$1=" "$ENV_FILE" || true; } | tail -1 | cut -d= -f2- | tr -d '\r' |
    sed -E "s/^[[:space:]]*//;s/[[:space:]]*\$//;s/^\"(.*)\"\$/\\1/;s/^'(.*)'\$/\\1/"
}
HOTE="$(lire DB_HOST)" PORT="$(lire DB_PORT)" COMPTE="$(lire DB_USERNAME)" BASE="$(lire DB_DATABASE)"
MYSQL_PWD="$(lire DB_PASSWORD)"
export MYSQL_PWD
CONNEXION=(-h"${HOTE:-127.0.0.1}" -P"${PORT:-3306}" -u"${COMPTE:-root}" --default-character-set=utf8mb4)
BASE="${BASE:-tontine}"
sql() { mysql "${CONNEXION[@]}" "$@" "$BASE"; }

LECTURE=$(cat <<'SQL'
SET @n := (SELECT COUNT(*) FROM tontine WHERE title = 'Les Amicales 2026');
SET @cf := (SELECT MAX(cashFlowId) FROM tontine WHERE title = 'Les Amicales 2026');
SELECT amount, openingBalance INTO @solde, @ajustement FROM cash_flow WHERE id = @cf;
SELECT COUNT(*), COALESCE(SUM(amount), 0) INTO @nbReports, @reports FROM deposit
  WHERE cashFlowId = @cf AND status = 'VALIDATED' AND currency = 'EUR' AND reasons LIKE 'Report solde 2025%';
SET @verse := (SELECT COALESCE(SUM(amount), 0) FROM deposit WHERE cashFlowId = @cf AND status = 'VALIDATED');
SET @remis := (SELECT COALESCE(SUM(amount), 0) FROM pot_distribution WHERE cashFlowId = @cf);
SET @v1 := COALESCE(@n = 1, 0);
SET @v2 := COALESCE(@nbReports = 5 AND ABS(@reports - 2275.24) < 0.001, 0);
SET @v3 := COALESCE(ABS(@solde - (@ajustement + @verse - @remis)) < 0.01, 0);
SQL
)
VERIFS=$(cat <<'SQL'
SELECT 'Tontine trouvée une seule fois' verification, IF(@v1, 'OK', 'NON') resultat
UNION ALL SELECT '5 reports 2025, 2 275,24 € en tout', IF(@v2, 'OK', 'NON')
UNION ALL SELECT 'Solde égal à ajustement + versements - pots notés', IF(@v3, 'OK', 'NON');
SQL
)

AJUSTEMENT="$(sql -N -e "SELECT ROUND(MAX(c.openingBalance), 2) FROM cash_flow c JOIN tontine t ON t.cashFlowId = c.id WHERE t.title = 'Les Amicales 2026'")"

if [[ "$MODE" == controle ]]; then
  sql -t <<SQL
$LECTURE
$VERIFS
SELECT @verse versements_valides, @reports dont_reports_2025, @remis pots_notes_dans_l_app, @ajustement ajustement_actuel;
SELECT @solde solde_actuel, IF(ABS(@ajustement + 13200) < 0.01, ROUND(@solde + 425.45, 2), 'aucun changement') solde_apres_correction;
SQL
  case "$AJUSTEMENT" in
  -13200) echo "Le montant de départ n'est pas encore corrigé." ;;
  -12774.55) echo "Le montant de départ est déjà corrigé (2 700,69 €)." ;;
  *) echo "Ajustement inattendu ($AJUSTEMENT) : « appliquer » refusera d'écrire." ;;
  esac
  echo "Contrôle terminé, rien n'a été modifié."
  exit 0
fi

if [[ "$AJUSTEMENT" == "$APRES" ]]; then
  echo "Déjà fait, rien à changer."
  exit 0
fi
[[ "$AJUSTEMENT" == "$AVANT" ]] || { echo "Ajustement inattendu ($AJUSTEMENT), rien n'est modifié." >&2; exit 1; }

mkdir -p "$BACKUP_DIR" && chmod 700 "$BACKUP_DIR"
F="$BACKUP_DIR/tontine-avant-depart-$(date +%Y%m%d-%H%M%S).sql"
(umask 077 && mysqldump "${CONNEXION[@]}" --single-transaction --no-tablespaces "$BASE" >"$F")
tail -1 "$F" | grep -q 'Dump completed' || { echo "Sauvegarde incomplète, rien n'est modifié." >&2; exit 1; }
echo "Sauvegarde : $F"

# Une vérification fausse provoque une erreur SQL (sous-requête à deux lignes) :
# la session s'arrête et la transaction est annulée.
# nouveauSolde suit, pour que « completer-amicales-2026.sh annuler » reste juste.
sql -t <<SQL
START TRANSACTION;
SELECT c.id INTO @verrou FROM cash_flow c JOIN tontine t ON t.cashFlowId = c.id WHERE t.title = 'Les Amicales 2026' LIMIT 1 FOR UPDATE;
$LECTURE
$VERIFS
SELECT IF(@v1 AND @v2 AND @v3 AND ABS(@ajustement - ($AVANT)) < 0.01, 'Vérifications réussies', (SELECT 1 UNION SELECT 2)) etat;
UPDATE cash_flow SET amount = ROUND(amount + ($ECART), 2), openingBalance = ROUND(openingBalance + ($ECART), 2) WHERE id = @cf;
UPDATE maj_amicales_2026 SET nouveauSolde = ROUND(nouveauSolde + ($ECART), 2);
COMMIT;
SELECT @solde solde_avant, amount solde_apres, openingBalance ajustement FROM cash_flow WHERE id = @cf;
SQL
echo "Terminé."
