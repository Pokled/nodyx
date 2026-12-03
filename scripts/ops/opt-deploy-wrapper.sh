#!/usr/bin/env bash
# ─── Lanceur à installer en /opt/deploy-all.sh ───────────────────────────────
#
#   sudo install -m 755 scripts/ops/opt-deploy-wrapper.sh /opt/deploy-all.sh
#
# Pourquoi un lanceur séparé plutôt qu'un lien symbolique vers le dépôt :
# bash lit un script au fur et à mesure de son exécution. Si le fichier en
# cours d'exécution est réécrit par un `git pull` qu'il lance lui-même, la
# suite est lue dans le nouveau contenu, à un décalage arbitraire. Ce lanceur
# vit HORS du dépôt, fait le pull, puis passe la main par `exec` : le script
# métier est donc lu une seule fois, déjà à jour.
set -euo pipefail

REPO=/var/www/nexus
git config --global --add safe.directory "$REPO" 2>/dev/null || true

# Un seul déploiement à la fois : même verrou que i18n-deploy.yml et docs-deploy.yml.
# -o : les programmes lancés n'héritent pas du verrou (PM2 le garderait).
LOCK="$REPO/.git/nodyx-deploy.lock"
flock -n "$LOCK" true || echo "Un autre déploiement est en cours, j'attends qu'il finisse (30 min au plus)…"

rc=0
NODYX_DEPLOY_LOCKED=1 flock -o -w 1800 -E 75 "$LOCK" bash -c '
  cd "$1" && git pull --ff-only || exit 1
  repo="$1"; shift
  exec bash "$repo/scripts/deploy-all.sh" "$@"
' _ "$REPO" "$@" || rc=$?
[ "$rc" -ne 75 ] || echo "Toujours occupé après 30 minutes : rien n'a été déployé." >&2
exit "$rc"
