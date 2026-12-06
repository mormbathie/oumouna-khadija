#!/usr/bin/env bash
# Tests the latest production backup and, if asked, copies the production data into the local database.
#
#   deploy/prod-to-local.sh ubuntu@<vps>            # restore test only (disposable databases)
#   deploy/prod-to-local.sh ubuntu@<vps> --import   # restore test, then replace the local school database
#
# Read-only on the VPS (it only reads the completed backup). Files land in ~/oumouna-backups (private,
# outside the repository: they hold real personal data). The local database is saved before an import.
# Local Keycloak accounts are kept: sign in locally with your usual test accounts.
set -euo pipefail
umask 077

vps=${1:-}
mode=${2:-}
[[ "$vps" =~ ^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$ ]] || { printf 'Usage: %s user@vps [--import]\n' "$0" >&2; exit 1; }
[[ -z "$mode" || "$mode" == --import ]] || { printf 'Unknown option: %s\n' "$mode" >&2; exit 1; }

school=oumouna_khadija_postgres
accounts=oumouna_khadija_keycloak_postgres
project=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
store="$HOME/oumouna-backups"
mkdir -p -m 700 "$store"

remote_root=/var/backups/oumouna-khadija/daily
latest=$(ssh -o ConnectTimeout=15 "$vps" "sudo -n find $remote_root -mindepth 2 -maxdepth 2 -name .complete -type f -printf '%h\n' | sort | tail -n 1")
name=$(basename -- "$latest")
[[ "$name" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}-[0-9]{2}-[0-9]{2}Z-[0-9]+$ ]] || { printf 'No completed backup on the server.\n' >&2; exit 1; }
target="$store/prod-$name"
mkdir -p -m 700 "$target"
printf 'Sauvegarde : %s\n' "$name"
for file in postgres.sql.gz keycloak.sql.gz school-documents.tar.gz; do
  ssh "$vps" "sudo -n cat $latest/$file" > "$target/$file"
  remote_sum=$(ssh "$vps" "sudo -n sha256sum $latest/$file" | awk '{print $1}')
  [[ "$remote_sum" == "$(sha256sum "$target/$file" | awk '{print $1}')" ]] || { printf 'Copie corrompue : %s\n' "$file" >&2; exit 1; }
done
gzip -t "$target/postgres.sql.gz" "$target/keycloak.sql.gz"
tar -tzf "$target/school-documents.tar.gz" > /dev/null
printf 'Fichiers téléchargés et vérifiés dans %s\n' "$target"

user_of() { docker exec "$1" printenv POSTGRES_USER; }
count_sql='select string_agg(t||'"'"'='"'"'||n, '"'"' '"'"' order by t) from (select '"'"'eleves'"'"' t, count(*) n from "Student" union all select '"'"'parents'"'"', count(*) from "Parent" union all select '"'"'factures'"'"', count(*) from "Invoice" union all select '"'"'paiements'"'"', count(*) from "Payment" union all select '"'"'comptes'"'"', count(*) from "User") x'

# 1. Restore test in disposable databases (never the local working ones).
test_school=restore_test_school_$$
test_accounts=restore_test_accounts_$$
school_user=$(user_of "$school"); accounts_user=$(user_of "$accounts")
cleanup() {
  docker exec "$school" psql -U "$school_user" -d postgres -qc "DROP DATABASE IF EXISTS $test_school" >/dev/null 2>&1 || true
  docker exec "$accounts" psql -U "$accounts_user" -d postgres -qc "DROP DATABASE IF EXISTS $test_accounts" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker exec "$school" psql -U "$school_user" -d postgres -qc "CREATE DATABASE $test_school"
zcat "$target/postgres.sql.gz" | docker exec -i "$school" psql -X -q -v ON_ERROR_STOP=1 -U "$school_user" -d "$test_school" > /dev/null
docker exec "$accounts" psql -U "$accounts_user" -d postgres -qc "CREATE DATABASE $test_accounts"
zcat "$target/keycloak.sql.gz" | docker exec -i "$accounts" psql -X -q -v ON_ERROR_STOP=1 -U "$accounts_user" -d "$test_accounts" > /dev/null
restored=$(docker exec "$school" psql -U "$school_user" -d "$test_school" -tAc "$count_sql")
printf 'Restauration réussie : %s\n' "$restored"
cleanup

[[ "$mode" == --import ]] || { printf 'Essai terminé. Ajoutez --import pour copier ces données dans la base locale.\n'; exit 0; }

# 2. Import into the local school database (saved first).
db=$(docker exec "$school" printenv POSTGRES_DB)
saved="$store/local-avant-import-$(date +%Y-%m-%dT%H-%M-%S).sql.gz"
docker exec "$school" pg_dump -U "$school_user" -d "$db" | gzip > "$saved"
printf 'Base locale sauvegardée : %s\n' "$saved"
cd -- "$project"
env -u DATABASE_URL docker compose stop backend > /dev/null
docker exec "$school" psql -U "$school_user" -d postgres -qc "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='$db' AND pid<>pg_backend_pid()" > /dev/null
docker exec "$school" psql -U "$school_user" -d postgres -qc "DROP DATABASE $db" -c "CREATE DATABASE $db"
zcat "$target/postgres.sql.gz" | docker exec -i "$school" psql -X -q -v ON_ERROR_STOP=1 -U "$school_user" -d "$db" > /dev/null
env -u DATABASE_URL docker compose start backend > /dev/null
for _ in $(seq 1 60); do [[ "$(docker inspect -f '{{.State.Health.Status}}' oumouna_khadija_backend)" == healthy ]] && break; sleep 3; done
# Never reach a real phone from this machine, nor reuse the production push keys.
docker exec "$school" psql -U "$school_user" -d "$db" -qc "DELETE FROM \"PushSubscription\"" -c "DELETE FROM \"AppSetting\" WHERE key='push.vapid'" > /dev/null
printf 'Import terminé : %s\n' "$(docker exec "$school" psql -U "$school_user" -d "$db" -tAc "$count_sql")"
printf 'Pour revenir aux anciennes données locales : zcat %s | docker exec -i %s psql -U %s -d %s (après avoir vidé la base)\n' "$saved" "$school" "$school_user" "$db"
