#!/usr/bin/env bash
# Banc du verrou des déploiements : exécute le VRAI code des deux workflows, du lanceur
# et de deploy-all sur un dépôt jetable (jamais /var/www/nexus).
#   bash scripts/ops/tests/test-deploy-lock.sh
# shellcheck disable=SC2034
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
T="$(mktemp -d)" && [[ -d "$T" ]] || exit 1
trap 'rm -rf "$T"' EXIT
PASS=0; FAILN=0
check() { if eval "$2"; then echo "  ok   $1"; PASS=$((PASS+1)); else echo "  FAIL $1"; FAILN=$((FAILN+1)); fi; }
G() { git -c user.email=t@t -c user.name=t "$@"; }

# Dépôt jetable : une origine, un clone « de prod »
mkdir -p "$T/bin" "$T/src/nodyx-docs" "$T/src/nodyx-frontend" "$T/src/scripts/ops"
export JOURNAL="$T/journal"; : > "$JOURNAL"
cat > "$T/src/scripts/ops/i18n-deploy.sh" <<'S'
echo "debut i18n" >> "$JOURNAL"; sleep 1; echo "fin i18n" >> "$JOURNAL"
S
cat > "$T/src/scripts/deploy-all.sh" <<'S'
echo "debut all ${NODYX_DEPLOY_LOCKED:-non} $*" >> "$JOURNAL"; sleep 1; echo "fin all" >> "$JOURNAL"; exit "${FAUX_CODE:-0}"
S
touch "$T/src/nodyx-docs/x"
git -C "$T/src" init -q -b main && G -C "$T/src" add -A && G -C "$T/src" commit -qm init
git clone -q --bare "$T/src" "$T/origine.git"; git clone -q "$T/origine.git" "$T/prod"
LOCK="$T/prod/.git/nodyx-deploy.lock"

# Faux programmes : ni npm, ni PM2, ni site réel
cat > "$T/bin/npm" <<'S'
#!/usr/bin/env bash
[[ "$1" == ci ]] && { echo "debut docs" >> "$JOURNAL"; sleep 1; }
[[ "$1" == run ]] && echo "fin docs" >> "$JOURNAL"
exit 0
S
# Le faux sudo laisse derrière lui un programme qui reste (comme le démon PM2)
cat > "$T/bin/sudo" <<'S'
#!/usr/bin/env bash
( exec >/dev/null 2>&1 </dev/null; sleep 8 ) &
echo "status online"
S
printf '#!/usr/bin/env bash\necho {}\n' > "$T/bin/curl"
chmod +x "$T/bin/"*
export PATH="$T/bin:$PATH" GIT_CONFIG_GLOBAL="$T/gitconfig"

# Le script d'un workflow, tel que GitHub l'envoie, visant le dépôt jetable
extrait() { awk '/^          script: \|/{f=1;next} f' "$ROOT/.github/workflows/$1" | sed "s/^            //; s#/var/www/nexus#$T/prod#g" > "$2"; }
extrait i18n-deploy.yml "$T/i18n.sh"; extrait docs-deploy.yml "$T/docs.sh"
sed "s#/var/www/nexus#$T/prod#g" "$ROOT/scripts/ops/opt-deploy-wrapper.sh" > "$T/lanceur.sh"
sed "s#/var/www/nexus#$T/prod#g" "$ROOT/scripts/deploy-all.sh" | sed '/^GREEN=/,$d' > "$T/entete.sh"
echo 'echo "debut direct ${NODYX_DEPLOY_LOCKED:-non} $*" >> "$JOURNAL"; sleep 1; echo "fin direct" >> "$JOURNAL"' >> "$T/entete.sh"
pousse() { echo "$RANDOM$RANDOM" >> "$T/src/f"; G -C "$T/src" add -A; G -C "$T/src" commit -qm "$1"; git -C "$T/src" push -q "$T/origine.git" main; }
# Chaque « debut X » doit être suivi de « fin X » : personne ne s'est glissé entre les deux
un_par_un() { awk '$1=="debut"{if(c)exit 1;c=$2} $1=="fin"{if(c!=$2)exit 1;c=""}' "$JOURNAL"; }

check "les scripts extraits sont valides" "bash -n $T/i18n.sh && bash -n $T/docs.sh && bash -n $T/lanceur.sh && bash -n $T/entete.sh"
check "les deux workflows prennent le verrou" "grep -q nodyx-deploy.lock $T/i18n.sh && grep -q nodyx-deploy.lock $T/docs.sh"

echo "T1 cinq tours, quatre déploiements lancés ensemble"
echecs=0
for n in 1 2 3 4 5; do
  pousse "tour $n"; pids=()
  for s in i18n docs lanceur entete; do bash "$T/$s.sh" un-argument > "$T/$s.log" 2>&1 & pids+=($!); done
  for p in "${pids[@]}"; do wait "$p" || echecs=$((echecs+1)); done
done
check "aucun échec" "[[ $echecs == 0 ]]"
check "20 déploiements terminés" "[[ \$(grep -c ^fin $JOURNAL) == 20 ]]"
check "jamais deux à la fois" "un_par_un"
check "la prod est sur le dernier commit" "[[ \$(git -C $T/prod rev-parse HEAD) == \$(git -C $T/src rev-parse HEAD) ]]"
check "les arguments passent" "grep -q 'debut all 1 un-argument' $JOURNAL && grep -q 'debut direct non un-argument' $JOURNAL"

echo "T2 le verrou se libère même si un programme reste en arrière-plan (PM2)"
bash "$T/docs.sh" > /dev/null 2>&1
check "libre aussitôt" "flock -n $LOCK true"

echo "T3 un déploiement en échec rend son code et libère le verrou"
FAUX_CODE=3 bash "$T/lanceur.sh" > /dev/null 2>&1; rc=$?
check "code 3 rendu par le lanceur" "[[ $rc == 3 ]]"
check "verrou libre" "flock -n $LOCK true"

echo "T4 occupé trop longtemps : rien n'est déployé"
sed 's/-w 1800/-w 1/' "$T/lanceur.sh" > "$T/lanceur1.sh"; sed 's/-w 1800/-w 1/' "$T/i18n.sh" > "$T/i18n1.sh"
flock "$LOCK" sleep 6 & PORTEUR=$!
sleep 0.3; avant="$(wc -l < "$JOURNAL")"
bash "$T/lanceur1.sh" > "$T/l.log" 2>&1; rc1=$?
bash "$T/i18n1.sh" > /dev/null 2>&1; rc2=$?
check "code 75 des deux côtés" "[[ $rc1 == 75 && $rc2 == 75 ]]"
check "message clair" "grep -q 'en cours' $T/l.log && grep -q 'rien' $T/l.log"
check "rien lancé" "[[ \$(wc -l < $JOURNAL) == $avant ]]"
wait "$PORTEUR"

echo "T5 un git fetch à la main au mauvais moment : on réessaie"
pousse "tour manuel"
mkdir -p "$T/prod/.git/refs/remotes/origin"; touch "$T/prod/.git/refs/remotes/origin/main.lock"
( sleep 3; rm -f "$T/prod/.git/refs/remotes/origin/main.lock" ) & LIBERE=$!
bash "$T/i18n.sh" > "$T/r.log" 2>&1; rc=$?; wait "$LIBERE"
check "réussi au deuxième essai" "[[ $rc == 0 && \$(git -C $T/prod rev-parse HEAD) == \$(git -C $T/src rev-parse HEAD) ]]"

echo "T6 le dossier de prod n'est pas sur main : refus, rien n'est mélangé"
git -C "$T/prod" checkout -q -b essai; pousse "tour branche"; tete="$(git -C "$T/prod" rev-parse HEAD)"; avant="$(wc -l < "$JOURNAL")"
bash "$T/docs.sh" > /dev/null 2>&1; rc=$?
check "refusé, branche intacte, rien lancé" "[[ $rc != 0 && \$(git -C $T/prod rev-parse HEAD) == $tete && \$(wc -l < $JOURNAL) == $avant ]]"

echo
echo "$PASS ok, $FAILN en échec"
[[ $FAILN -eq 0 ]]
