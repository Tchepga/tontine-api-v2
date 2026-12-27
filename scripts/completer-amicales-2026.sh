#!/usr/bin/env bash
# Complète « Les Amicales 2026 » d'avril à décembre, dans la logique de
# scripts/sql/seed-test-tontine.sql : 100 € par part, 10 € de fond par part.
#
#   completer-amicales-2026.sh controle   lecture seule (par défaut)
#   completer-amicales-2026.sh appliquer  sauvegarde puis ajoute ce qui manque
#   completer-amicales-2026.sh annuler    retire seulement ce qui a été ajouté
#
# Pots remis de janvier à novembre ; celui de décembre (Ryan) ne l'est pas.
# L'API recalcule le solde ainsi : openingBalance + versements validés. Les pots
# remis et le fond sont donc déduits dans openingBalance, pour que le solde
# reste juste après un nouveau versement.
#
# ENV_FILE    : fichier avec DB_* (défaut : /root/config/.env-tontine-api)
# BACKUP_DIR  : dossier des sauvegardes (défaut : ~/sauvegardes)
set -euo pipefail

MODE="${1:-controle}"
ENV_FILE="${ENV_FILE:-/root/config/.env-tontine-api}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/sauvegardes}"
case "$MODE" in controle | appliquer | annuler) ;; *)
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

# Lignes attendues pour l'année, vérifications et tableau par mois.
# Une vérification fausse provoque une erreur SQL : la session s'arrête et la
# transaction est annulée.
PREPARATION=$(cat <<'SQL'
SET @titre := 'Les Amicales 2026';
SET @cf := (SELECT MAX(cashFlowId) FROM tontine WHERE title = @titre);
SET @conf := (SELECT MAX(configId) FROM tontine WHERE title = @titre);
SET @tid := (SELECT MAX(id) FROM tontine WHERE title = @titre);

CREATE TEMPORARY TABLE tmp_mois (m INT PRIMARY KEY, nom VARCHAR(20), pot VARCHAR(20)) DEFAULT CHARSET = utf8mb4;
INSERT INTO tmp_mois VALUES
  (1,'Janvier','ronaldo'),(2,'Février','patrick'),(3,'Mars','steve'),(4,'Avril','ronaldo'),
  (5,'Mai','steve'),(6,'Juin','patrick'),(7,'Juillet','romeo'),(8,'Août','paola'),
  (9,'Septembre','ryan'),(10,'Octobre','albert'),(11,'Novembre','albert'),(12,'Décembre','ryan');
CREATE TEMPORARY TABLE tmp_parts (u VARCHAR(50) PRIMARY KEY, parts INT) DEFAULT CHARSET = utf8mb4;
INSERT INTO tmp_parts VALUES ('ronaldo',2),('patrick',2),('steve',2),('romeo',1),('paola',1),('ryan',2),('albert',2);

CREATE TEMPORARY TABLE tmp_attendu (
  m INT, authorId INT, amount DOUBLE, reasons VARCHAR(255), jour DATETIME, deja INT DEFAULT 0
) DEFAULT CHARSET = utf8mb4;
INSERT INTO tmp_attendu (m, authorId, amount, reasons, jour)
  SELECT mo.m, me.id, 100,
         CONCAT('Cotisation ', mo.nom, ' 2026', IF(p.parts > 1, CONCAT(' — part ', n.n, '/', p.parts), '')),
         CONCAT('2026-', LPAD(mo.m, 2, '0'), '-05')
  FROM tmp_mois mo CROSS JOIN tmp_parts p
  JOIN (SELECT 1 n UNION ALL SELECT 2) n ON n.n <= p.parts
  JOIN tontine_members_member tm ON tm.tontineId = @tid
  JOIN member me ON me.id = tm.memberId AND CONVERT(me.userUsername USING utf8mb4) = CONVERT(p.u USING utf8mb4) COLLATE utf8mb4_unicode_ci;
INSERT INTO tmp_attendu (m, authorId, amount, reasons, jour)
  SELECT mo.m, me.id, 10 * p.parts,
         CONCAT('Fond ', mo.nom, ' 2026', IF(p.parts > 1, CONCAT(' (', p.parts, ' parts × 10 €)'), '')),
         CONCAT('2026-', LPAD(mo.m, 2, '0'), '-05')
  FROM tmp_mois mo CROSS JOIN tmp_parts p
  JOIN tontine_members_member tm ON tm.tontineId = @tid
  JOIN member me ON me.id = tm.memberId AND CONVERT(me.userUsername USING utf8mb4) = CONVERT(p.u USING utf8mb4) COLLATE utf8mb4_unicode_ci;

CREATE TEMPORARY TABLE tmp_existant AS
  SELECT id, authorId, amount, status, currency, CONVERT(reasons USING utf8mb4) reasons
  FROM deposit WHERE cashFlowId = @cf;
UPDATE tmp_attendu a SET deja = (
  SELECT COUNT(*) FROM tmp_existant e
  WHERE e.authorId = a.authorId AND e.reasons = a.reasons COLLATE utf8mb4_unicode_ci
    AND ABS(e.amount - a.amount) < 0.001 AND e.status = 'VALIDATED' AND e.currency = 'EUR');

SET @reports := (SELECT ROUND(COALESCE(SUM(amount), 0), 2) FROM tmp_existant WHERE reasons LIKE 'Report solde 2025%' AND status = 'VALIDATED');
SET @solde := ROUND(@reports + 1200, 2);
SET @deja := (SELECT SUM(deja) FROM tmp_attendu);
SET @imprevus := (SELECT COUNT(*) FROM tmp_existant e WHERE e.reasons IS NULL OR e.reasons NOT LIKE 'Report solde 2025%') - @deja;
-- MySQL ne lit une table temporaire qu'une fois par requête : un SET par vérification.
SET @v1 := (SELECT COUNT(*) FROM tontine WHERE title = @titre) = 1;
SET @v2 := (SELECT COUNT(*) FROM tontine t JOIN cash_flow c ON c.id = t.cashFlowId
  WHERE t.id = @tid AND t.isActive = 1 AND t.closureSnapshot IS NULL AND c.currency = 'EUR') = 1;
SET @v3 := (SELECT COUNT(*) FROM tontine_members_member WHERE tontineId = @tid) = 7;
SET @v3 := @v3 AND (SELECT COUNT(*) FROM tmp_attendu) = 228;
SET @v4 := (SELECT COUNT(*) FROM part_order WHERE configId = @conf) = 12;
SET @v4 := @v4 AND (SELECT COUNT(*) FROM part_order po JOIN member me ON me.id = po.memberId JOIN tmp_mois mo ON mo.m = po.`order`
  WHERE po.configId = @conf AND po.period = CONCAT('2026-', LPAD(mo.m, 2, '0'), '-01')
    AND CONVERT(me.userUsername USING utf8mb4) = mo.pot COLLATE utf8mb4_unicode_ci) = 12;
SET @v5 := (SELECT COUNT(*) FROM tmp_attendu WHERE m <= 3 AND deja = 1) = 57;
SET @v6 := (SELECT MAX(deja) FROM tmp_attendu) <= 1;
SET @v7 := @imprevus = 0;
SET @v8 := @reports = 2275.24;
SET @ok := COALESCE(@v1 AND @v2 AND @v3 AND @v4 AND @v5 AND @v6 AND @v7 AND @v8, 0);

SELECT 'Tontine trouvée une seule fois' verification, IF(@v1, 'OK', 'NON') resultat
UNION ALL SELECT 'Tontine active, en euros, non clôturée', IF(@v2, 'OK', 'NON')
UNION ALL SELECT 'Les 7 membres prévus, et eux seuls', IF(@v3, 'OK', 'NON')
UNION ALL SELECT 'Ordre de passage identique', IF(@v4, 'OK', 'NON')
UNION ALL SELECT 'Janvier à mars complets', IF(@v5, 'OK', 'NON')
UNION ALL SELECT 'Aucun versement en double', IF(@v6, 'OK', 'NON')
UNION ALL SELECT 'Aucun versement inattendu', IF(@v7, 'OK', 'NON')
UNION ALL SELECT 'Report 2025 inchangé', IF(@v8, 'OK', 'NON');

SELECT mo.nom mois, mo.pot beneficiaire,
  SUM(IF(a.reasons LIKE 'Cotisation%', a.amount, 0)) cotisations,
  SUM(IF(a.reasons LIKE 'Fond%', a.amount, 0)) fond,
  IF(mo.m = 12, 'non', 'oui') pot_remis,
  SUM(a.deja) deja_present, SUM(a.deja = 0) a_ajouter
FROM tmp_attendu a JOIN tmp_mois mo ON mo.m = a.m GROUP BY mo.m, mo.nom, mo.pot ORDER BY mo.m;

SELECT c.amount solde_actuel, c.openingBalance ajustement_actuel, @solde solde_final
FROM cash_flow c WHERE c.id = @cf;
SQL
)

# Refuse d'écrire si une vérification échoue : la sous-requête à deux lignes
# provoque une erreur SQL.
GARDE=$(cat <<'SQL'
SET @ok := @ok AND (SELECT COUNT(*) FROM maj_amicales_2026) = 0;
SELECT IF(@ok, 'Vérifications réussies', (SELECT 1 UNION SELECT 2)) etat;
SQL
)

suivi_existe() {
  [[ "$(sql -N -e "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'maj_amicales_2026'")" == 1 ]] &&
    [[ "$(sql -N -e 'SELECT COUNT(*) FROM maj_amicales_2026')" != 0 ]]
}

sauvegarder() {
  mkdir -p "$BACKUP_DIR" && chmod 700 "$BACKUP_DIR"
  local f="$BACKUP_DIR/tontine-avant-amicales-$(date +%Y%m%d-%H%M%S).sql"
  (umask 077 && mysqldump "${CONNEXION[@]}" --single-transaction --no-tablespaces "$BASE" >"$f")
  tail -1 "$f" | grep -q 'Dump completed' || { echo "Sauvegarde incomplète, rien n'est modifié." >&2; exit 1; }
  echo "Sauvegarde : $f"
}

if [[ "$MODE" == controle ]]; then
  suivi_existe && echo "Les données ont déjà été ajoutées par ce script."
  sql -t <<<"$PREPARATION"
  echo "Contrôle terminé, rien n'a été modifié."
  exit 0
fi

if [[ "$MODE" == appliquer ]]; then
  if suivi_existe; then
    echo "Déjà appliqué, rien à faire."
    exit 0
  fi
  sauvegarder
  # Garde la liste des lignes ajoutées, pour pouvoir annuler.
  sql -e 'CREATE TABLE IF NOT EXISTS maj_amicales_2026 (depositId INT NOT NULL PRIMARY KEY, ancienSolde DOUBLE NOT NULL, ancienAjustement DOUBLE NOT NULL, nouveauSolde DOUBLE NOT NULL)'
  sql -t <<SQL
START TRANSACTION;
SELECT c.id INTO @verrou FROM cash_flow c JOIN tontine t ON t.cashFlowId = c.id WHERE t.title = 'Les Amicales 2026' LIMIT 1 FOR UPDATE;
$PREPARATION
$GARDE
SET @avant := (SELECT COALESCE(MAX(id), 0) FROM deposit);
SELECT amount, openingBalance INTO @ancien, @ancienAjustement FROM cash_flow WHERE id = @cf;
INSERT INTO deposit (amount, currency, status, creationDate, reasons, authorId, cashFlowId)
  SELECT amount, 'EUR', 'VALIDATED', jour, reasons, authorId, @cf FROM tmp_attendu WHERE deja = 0 ORDER BY m, reasons, authorId;
INSERT INTO maj_amicales_2026
  SELECT d.id, @ancien, @ancienAjustement, @solde FROM deposit d
  JOIN tmp_attendu a ON a.authorId = d.authorId AND a.deja = 0 AND a.reasons = CONVERT(d.reasons USING utf8mb4) COLLATE utf8mb4_unicode_ci
  WHERE d.cashFlowId = @cf AND d.id > @avant;
UPDATE cash_flow SET amount = @solde,
  openingBalance = ROUND(@solde - (SELECT SUM(amount) FROM deposit WHERE cashFlowId = @cf AND status = 'VALIDATED'), 2)
WHERE id = @cf;
SET @ajoutees := (SELECT COUNT(*) FROM maj_amicales_2026);
SET @total := (SELECT COUNT(*) FROM deposit WHERE cashFlowId = @cf AND reasons NOT LIKE 'Report%');
SELECT IF(@ajoutees = 228 - @deja AND @total = 228, 'Ajout vérifié', (SELECT 1 UNION SELECT 2)) etat;
COMMIT;
SELECT (SELECT COUNT(*) FROM maj_amicales_2026) lignes_ajoutees, @ancien solde_avant, amount solde_apres, openingBalance ajustement FROM cash_flow WHERE id = @cf;
SQL
  echo "Terminé."
  exit 0
fi

# annuler
suivi_existe || { echo "Rien à annuler."; exit 0; }
sauvegarder
sql -t <<'SQL'
START TRANSACTION;
SET @cf := (SELECT MAX(cashFlowId) FROM tontine WHERE title = 'Les Amicales 2026');
SELECT id INTO @verrou FROM cash_flow WHERE id = @cf FOR UPDATE;
SELECT MAX(ancienSolde), MAX(ancienAjustement), MAX(nouveauSolde) INTO @ancien, @ajust, @nouveau FROM maj_amicales_2026;
-- Les versements faits depuis dans l'app restent comptés.
UPDATE cash_flow SET amount = ROUND(@ancien + amount - @nouveau, 2), openingBalance = @ajust WHERE id = @cf;
DELETE d FROM deposit d JOIN maj_amicales_2026 s ON s.depositId = d.id WHERE d.cashFlowId = @cf;
DELETE FROM maj_amicales_2026;
COMMIT;
SELECT amount solde, openingBalance ajustement FROM cash_flow WHERE id = @cf;
SQL
echo "Annulé."
