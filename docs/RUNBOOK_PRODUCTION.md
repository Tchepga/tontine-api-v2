# Runbook production — API Tontine v2

Guide opérationnel pour l’API NestJS déployée sur VPS Hostinger (`api.tontine.devcoorp.net`).

## Architecture

- **Reverse proxy** : Caddy (HTTPS) → instances NestJS
- **Instances** : `tontine-api@8081` (primaire), `tontine-api@8082` (secours)
- **Deploy** : GitHub Actions `deploy_prod.yml` sur push `master`
- **Config** : `~/config/.env-tontine-api` → `/root/apps/tontine/.env`

## Variables d’environnement obligatoires

```env
NODE_ENV=production
JWT_SECRET=<secret fort, 32+ caractères>
DB_SYNCHRONIZE=false
DB_HOST=...
DB_PORT=3306
DB_USERNAME=...
DB_PASSWORD=...
DB_DATABASE=...
SENTRY_DSN=https://...@....ingest.sentry.io/...
CORS_ORIGINS=https://devcoorp.net
RESEND_API_KEY=...   # optionnel, pour reset password / emails
```

> **Ne jamais** mettre `DB_SYNCHRONIZE=true` en production. Le boot crash volontairement si c’est le cas.

## Déploiement

Un push sur `master` met en production, sans demande d'approbation et **sans sauvegarde**. Faire d'abord la [sauvegarde](#sauvegarde).

`deploy_prod.yml` enchaîne :

1. Tests et build sur GitHub. En cas d'échec, rien n'est déployé.
2. Copie de `dist/`, `package.json` et `package-lock.json` dans `/root/apps/tontine`. Il n'y a pas de dépôt git sur le serveur.
3. Copie de `~/config/.env-tontine-api` vers `/root/apps/tontine/.env`, puis `npm ci --omit=dev`.
4. **Migrations automatiques** : `npm run migration:run:prod`. En cas d'échec, les instances ne sont pas redémarrées.
5. Redémarrage de 8082, contrôle de santé, puis 8081. Si 8082 ne répond pas, le déploiement s'arrête et 8081 garde l'ancien code en mémoire. Ne pas redémarrer 8081 avant d'avoir fait un retour en arrière : les fichiers sur le disque sont déjà les nouveaux.

Vérifier ensuite `https://api.tontine.devcoorp.net/api/health`.

## Migrations base de données

Elles sont dans `src/database/migrations/` et s'exécutent à chaque déploiement. Pour voir leur état, sur le serveur :

```bash
cd /root/apps/tontine && NODE_ENV=production node ./node_modules/typeorm/cli.js migration:show -d dist/database/data-source.js
```

Ne pas lancer `migration:revert:prod` pour `CashFlowOpeningBalance` : elle supprimerait les soldes reportés. L'ancien code fonctionne avec cette colonne en plus.

## Retour en arrière

**Code seul (cas normal)** : annuler le commit sur `master`, ce qui redéploie l'ancien code.

```bash
git revert -m 1 <commit-de-fusion>   # sans « -m 1 » si ce n'est pas une fusion
git push origin master
```

**Si GitHub est indisponible** : remettre les fichiers sauvegardés, sur le serveur.

```bash
cd /root/apps/tontine
mv dist "dist-echec-$(date +%Y%m%d-%H%M%S)"
tar xzf /root/backup/<date>/app.tgz
npm ci --omit=dev
systemctl restart tontine-api@8082
curl -fsS --retry 30 --retry-delay 1 --retry-connrefused http://127.0.0.1:8082/api/health
systemctl restart tontine-api@8081
```

**Restaurer la base** seulement si des données sont abîmées : tout ce qui a été saisi depuis la sauvegarde est perdu.

## Sauvegarde

À faire sur le serveur, en root, avant chaque mise en production. Les commandes lisent les accès dans `.env` sans les afficher.

**1. Préparer l'accès et le dossier** (dans un même terminal pour toutes les étapes) :

```bash
export PATH="$HOME/.volta/bin:$PATH"
set -o pipefail
umask 077
cd /root/apps/tontine
SAUVEGARDE="/root/backup/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$SAUVEGARDE"
CNF="$(mktemp)"
CNF="$CNF" node -e '
const e = require("dotenv").parse(require("fs").readFileSync(".env"));
const q = (v) => `"${String(v).replace(/\\/g, "\\\\")}"`;
require("fs").writeFileSync(process.env.CNF, ["[client]",
  `host=${q(e.DB_HOST || "localhost")}`, `port=${e.DB_PORT || 3306}`,
  `user=${q(e.DB_USERNAME)}`, `password=${q(e.DB_PASSWORD)}`, "protocol=TCP", ""].join("\n"));
'
BASE="$(node -p 'require("dotenv").parse(require("fs").readFileSync(".env")).DB_DATABASE')"
mysql --defaults-extra-file="$CNF" -e 'SELECT VERSION()'
```

Si `mysql` est introuvable, la base tourne peut-être dans Docker (`docker ps`) : installer le client MySQL, ou lancer les mêmes commandes dans ce conteneur.

**2. Sauvegarder la base, les pièces jointes et le code en place** :

```bash
mysqldump --defaults-extra-file="$CNF" --single-transaction --quick --no-tablespaces "$BASE" | gzip > "$SAUVEGARDE/base.sql.gz" && echo "base OK"
tar czf "$SAUVEGARDE/app.tgz" dist package.json package-lock.json && echo "code OK"
[ -d upload ] && tar czf "$SAUVEGARDE/upload.tgz" upload && echo "pièces jointes OK"
```

**3. Vérifier** : la dernière ligne doit contenir `Dump completed`.

```bash
gzip -t "$SAUVEGARDE/base.sql.gz" && zcat "$SAUVEGARDE/base.sql.gz" | tail -n 1
ls -lh "$SAUVEGARDE"
rm -f "$CNF"
```

**4. Copier hors du serveur**, depuis son ordinateur : `scp -r <utilisateur>@<serveur>:/root/backup/<date> .`

La sauvegarde contient des données personnelles : la garder dans un endroit protégé. Le dépôt ne définit aucune sauvegarde automatique.

## Restauration

**Essai sans risque**, dans une base séparée (l'utilisateur MySQL doit pouvoir la créer). Refaire d'abord l'étape 1 de la sauvegarde, puis :

```bash
FICHIER=/root/backup/<date>/base.sql.gz
mysql --defaults-extra-file="$CNF" -e 'CREATE DATABASE tontine_verification'
zcat "$FICHIER" | mysql --defaults-extra-file="$CNF" tontine_verification
mysql --defaults-extra-file="$CNF" tontine_verification -e 'SELECT COUNT(*) FROM tontine; SELECT COUNT(*) FROM deposit;'
```

**Restauration réelle**. L'API est coupée pendant l'opération. Sauvegarder d'abord l'état actuel (étapes 1 à 3, sans supprimer `$CNF`), puis :

```bash
systemctl stop tontine-api@8081 tontine-api@8082
zcat "$FICHIER" | mysql --defaults-extra-file="$CNF" "$BASE" && echo "restauration OK"
rm -f "$CNF"
```

Remettre ensuite le code qui correspond à cette sauvegarde (voir « Retour en arrière »), puis :

```bash
systemctl start tontine-api@8082 tontine-api@8081
curl -fsS --retry 30 --retry-delay 1 --retry-connrefused http://127.0.0.1:8081/api/health
```

Si l'on garde le nouveau code, relancer d'abord `NODE_ENV=production npm run migration:run:prod`.

## Rotation des secrets

La source est `/root/config/.env-tontine-api`. `/root/apps/tontine/.env` est une copie, écrasée à chaque déploiement : modifier la source, puis la recopier.

Si un secret a pu être lu à cause d'une faille, **déployer d'abord la correction**, sinon le nouveau secret peut être lu aussi. Changer alors tous les secrets du fichier, y compris `RESEND_API_KEY` (dans l'interface Resend).

**Appliquer une modification du fichier** :

```bash
cp -p /root/config/.env-tontine-api /root/apps/tontine/.env
systemctl restart tontine-api@8082
curl -fsS --retry 30 --retry-delay 1 --retry-connrefused http://127.0.0.1:8082/api/health
systemctl restart tontine-api@8081
curl -fsS --retry 30 --retry-delay 1 --retry-connrefused http://127.0.0.1:8081/api/health
```

### `JWT_SECRET`

1. Générer une valeur : `openssl rand -hex 48`.
2. Remplacer la ligne `JWT_SECRET=` dans `/root/config/.env-tontine-api` avec un éditeur.
3. Appliquer la modification (ci-dessus).

Tout le monde doit se reconnecter, et les liens de réinitialisation déjà envoyés ne marchent plus.

### `DB_PASSWORD`

1. Générer une valeur : `openssl rand -hex 24`.
2. Se connecter en administrateur MySQL (`mysql -u root -p`) et repérer le compte exact de l'API :

   ```sql
   SELECT user, host FROM mysql.user;
   ```

3. Avec MySQL 8.0.14 ou plus récent, garder l'ancien mot de passe valable pendant le changement :

   ```sql
   ALTER USER '<utilisateur>'@'<hôte>' IDENTIFIED BY '<nouveau>' RETAIN CURRENT PASSWORD;
   ```

   Avec une version plus ancienne ou MariaDB, retirer `RETAIN CURRENT PASSWORD` et enchaîner aussitôt les étapes 4 et 5 : l'API peut échouer entre-temps.
4. Remplacer la ligne `DB_PASSWORD=` dans `/root/config/.env-tontine-api`.
5. Appliquer la modification (ci-dessus) et vérifier une connexion dans l'app. `/api/health` ne suffit pas à le prouver.
6. Désactiver l'ancien mot de passe (seulement avec `RETAIN CURRENT PASSWORD`) :

   ```sql
   ALTER USER '<utilisateur>'@'<hôte>' DISCARD OLD PASSWORD;
   ```

| Secret | Fréquence |
|---|---|
| `JWT_SECRET` | 6 à 12 mois |
| `DB_PASSWORD` | Une fois par an |
| `RESEND_API_KEY`, `SENTRY_DSN` | S'ils ont pu être lus |

## Monitoring

- **Sentry** : erreurs 5xx et exceptions non gérées (`SENTRY_DSN`)
- **Logs systemd** : `journalctl -u tontine-api@8081 -f`
- **Fichiers logs** : `/root/apps/tontine/logs/app-8081.log`
- **Health** : `GET /api/health` (public)

## Incidents courants

| Symptôme | Cause probable | Action |
|---|---|---|
| 502 après deploy | Instance pas démarrée | `systemctl status tontine-api@8081`, logs |
| 403 sur toutes les routes | Header `tontine-id` manquant (mobile) | Vérifier version app |
| Migration échoue | Schéma drift | Comparer `SHOW CREATE TABLE` vs migration |
| WebSocket déconnecté | Token expiré | Reconnexion avec `?token=<JWT>` |

## Sécurité — décisions produit

- **`POST /api/auth/register`** : reste **public** pour l’instant (inscription tontinard). Pour prod stricte, désactiver via feature flag ou retirer `@Public()` et n’autoriser que l’invitation par le président.
- **Mot de passe par défaut** : les nouveaux membres créés par le président reçoivent un mot de passe temporaire avec `mustChangePassword=true` (si implémenté côté member.service).
- **Rate limiting** : login limité à 5 req/min par IP.

## Environnement staging (recommandé)

Créer une instance API séparée (ex. `api-staging.tontine.devcoorp.net`) avec base MySQL dédiée. Mettre à jour `assets/env/.env.staging` côté mobile pour pointer vers cette URL — **ne pas tester sur l’API prod**.
