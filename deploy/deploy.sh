#!/usr/bin/env bash
set -euo pipefail
umask 077

release="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$release/../.." && pwd)"
tag="${1:?Usage: deploy.sh <commit SHA>}"
[[ "$tag" =~ ^[0-9a-f]{40}$ ]] || { echo "Invalid image tag" >&2; exit 1; }
export MINUTEBOARD_ENV_FILE="$root/.env.production"
[[ -r "$MINUTEBOARD_ENV_FILE" ]] || { echo "Missing $MINUTEBOARD_ENV_FILE" >&2; exit 1; }

exec 9>"$root/.deploy.lock"
flock -n 9 || { echo "Another deployment is running" >&2; exit 1; }
compose() {
  IMAGE_TAG="$tag" docker compose --project-name minuteboard \
    --env-file "$MINUTEBOARD_ENV_FILE" -f "$release/compose.yaml" "$@"
}

compose config --quiet
docker image inspect "minuteboard:$tag" >/dev/null
compose up -d --wait --wait-timeout 90 postgres
mkdir -p "$root/backups"
backup="$root/backups/$(date -u +%Y%m%dT%H%M%SZ)-${tag:0:12}.dump"
if ! compose exec -T postgres pg_dump -U minuteboard -Fc minuteboard > "$backup"; then
  rm -f -- "$backup"
  exit 1
fi

previous="$(readlink "$root/current" || true)"
rollback() {
  if [[ -n "$previous" && -f "$previous/image-tag" ]]; then
    echo "Restoring the previous application image; database migrations are retained." >&2
    IMAGE_TAG="$(cat "$previous/image-tag")" docker compose --project-name minuteboard \
      --env-file "$MINUTEBOARD_ENV_FILE" -f "$previous/compose.yaml" \
      up -d --wait --wait-timeout 90 app proxy || echo "Rollback requires manual attention." >&2
  fi
}

compose run --rm --no-deps app ./node_modules/.bin/prisma migrate deploy
if ! compose up -d --wait --wait-timeout 90 app proxy; then
  rollback
  exit 1
fi

public_origin="$(compose exec -T app node -p 'process.env.APP_ORIGIN')"
if ! curl --fail --silent --show-error --retry 8 --retry-all-errors --retry-delay 5 \
    --connect-timeout 5 --max-time 10 "$public_origin/healthz"; then
  rollback
  exit 1
fi

printf '%s\n' "$tag" > "$release/image-tag"
ln -sfn "$release" "$root/current"
echo "Deployed $tag to $public_origin"
