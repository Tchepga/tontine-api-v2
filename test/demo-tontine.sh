#!/usr/bin/env bash
# Crée puis supprime le compte de démonstration sur une base MySQL vide et
# temporaire. Réservé aux tests automatiques : le nom de la base est imposé.
set -euo pipefail
export DB_HOST=127.0.0.1 DB_PORT="${TEST_MYSQL_PORT:?}" DB_USERNAME=demo DB_DATABASE=tontine_demo_ci
export NODE_ENV=production DB_SYNCHRONIZE=false PORT=8099
JWT_SECRET="$(openssl rand -hex 32)"
DEFAULT_PASSWORD="$(openssl rand -hex 12)"
# L'API remplace un mot de passe vide par une valeur par défaut.
DB_PASSWORD="$(openssl rand -hex 12)"
export JWT_SECRET DEFAULT_PASSWORD DB_PASSWORD
work="$(mktemp -d)"
api=http://127.0.0.1:$PORT
sql() { mysql -h "$DB_HOST" -P "$DB_PORT" -u root -N -B "$DB_DATABASE" -e "$1"; }
expect() {
  local got; got="$(sql "$2" | paste -s -d ' ' -)"
  if [ "$got" = "$3" ]; then echo "✓ $1"; else echo "✗ $1 : « $got » au lieu de « $3 »"; exit 1; fi
}

mysql -h "$DB_HOST" -P "$DB_PORT" -u root -e "CREATE DATABASE $DB_DATABASE; CREATE USER demo IDENTIFIED BY '$DB_PASSWORD'; GRANT ALL ON $DB_DATABASE.* TO demo"
npm run -s build:prod
npm run -s migration:run:prod > /dev/null
mkdir -p upload
node dist/main > "$work/api.log" 2>&1 &
trap 'kill %1 2>/dev/null || true' EXIT
for _ in $(seq 30); do curl -fs "$api/api/health" > /dev/null && break; sleep 1; done

# Un vrai membre du même nom ne doit ni entrer dans la tontine ni disparaître.
curl -fsS -o /dev/null "$api/api/member/register-president" -H 'Content-Type: application/json' \
  -d "{\"firstname\":\"Nadia\",\"lastname\":\"Fotso\",\"phone\":\"0\",\"country\":\"FR\",\"password\":\"$(openssl rand -hex 12)\"}"

demo() { node scripts/demo-tontine.mjs "$1" --api "$api" --oui --fichier "$work/demo.json" | tee -a "$work/sortie.txt"; }
demo creer
expect '6 membres fictifs' 'SELECT COUNT(*) FROM tontine_members_member' 6
expect 'le vrai membre reste dehors' "SELECT COUNT(*) FROM tontine_members_member t JOIN member m ON m.id = t.memberId WHERE m.userUsername = 'nadia.fotso'" 0
expect 'versements : 28 validés, 1 à valider' 'SELECT status, COUNT(*) FROM deposit GROUP BY status ORDER BY COUNT(*)' $'PENDING\t1 VALIDATED\t28'
expect 'solde et fonds' "SELECT (SELECT amount FROM cash_flow), (SELECT SUM(fundAmount) FROM deposit WHERE status = 'VALIDATED')" $'3080\t280'
expect 'aucun versement dans le futur' 'SELECT COUNT(*) FROM deposit WHERE creationDate > UTC_TIMESTAMP()' 0
expect 'réunion, rapport et ordre' 'SELECT (SELECT COUNT(*) FROM event), (SELECT COUNT(*) FROM rapport_meeting), (SELECT COUNT(*) FROM part_order)' $'1\t1\t6'
expect 'aucun e-mail enregistré' "SELECT COUNT(*) FROM member WHERE email <> ''" 0
[ "$(stat -c %a "$work/demo.json")" = 600 ] && echo '✓ fichier lisible par son seul propriétaire'
node -e 'const fs=require("fs");const [f,...logs]=process.argv.slice(1);const p=JSON.parse(fs.readFileSync(f)).comptes.map(c=>c.password);if(p.length!==6||logs.some(l=>p.some(x=>fs.readFileSync(l,"utf8").includes(x))))process.exit(1)' \
  "$work/demo.json" "$work/sortie.txt" "$work/api.log" && echo '✓ aucun mot de passe dans les journaux'

demo annuler
expect 'tontine et versements supprimés' 'SELECT (SELECT COUNT(*) FROM tontine), (SELECT COUNT(*) FROM tontine_members_member)' $'0\t0'
expect 'comptes fictifs fermés' "SELECT username FROM user WHERE username NOT LIKE 'ancien-membre-%'" nadia.fotso
echo "Restes : $(sql 'SELECT (SELECT COUNT(*) FROM deposit), (SELECT COUNT(*) FROM event), (SELECT COUNT(*) FROM rapport_meeting), (SELECT COUNT(*) FROM part_order), (SELECT COUNT(*) FROM cash_flow)' ) (versements, événements, rapports, ordre, caisse)"
