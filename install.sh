#!/usr/bin/env bash
# Setup wizard for herdr-pocket with Docker. Idempotent: a second run only changes what has changed.
# Needs only Docker with Compose v2 and a user allowed to use Docker (group docker). No sudo.
#   bash install.sh                asks for every component (defaults: the answers from the last run)
#   bash install.sh --yes          reuses the saved answers without asking
#   bash install.sh --migrate      stops and disables an old installation (systemd services, container browser)
#   bash install.sh --doctor       checks the installation and prints a summary (changes nothing)
#   bash install.sh --uninstall    stops and removes the containers, keeps the data (with --purge: the data too)
# Answers: ~/.config/herdr-app/install.conf, compose files: ~/.config/herdr-app/docker.
# Environment (for tests and special cases): POCKET_HOME (home folder, default $HOME), POCKET_IMAGE, POCKET_TAG,
# POCKET_PROJECT (compose project name), POCKET_SRC (source folder for development), POCKET_DOCKER=1 (Docker for agents),
# POCKET_PULL=0 (do not pull images), POCKET_PRUNE=0 (keep old images), POCKET_IGNORE_LEGACY=1 (second installation
# next to an old one without Docker, with its own POCKET_HOME and ports: the old one stays untouched).

# ---------- Hilfsfunktionen ohne Seiteneffekte (tests/install.test.sh lädt sie mit source) ----------

# Antworten in install.conf: nur diese Schlüssel, nie als Shell-Code ausgeführt (die Datei liegt im Heimatordner,
# den die Agents im Container schreiben können). Dieselbe Liste steht in docker/pocket-setup.sh.
CONF_KEYS="AG_CLAUDE AG_CODEX AG_AGY AG_OPENCODE LOCAL_MODEL ACCESS LOGIN PROJECTS PORT HOST ORIGIN PREVIEW ZONE CF_TEAM CF_EMAIL MCP MCP_URL BROWSER VOICE TELEGRAM MAIL ANSWERS TIPS AGENT_TIPS USAGE GH SEARCH AI_BASE AI_MODEL SMTP_HOST SMTP_PORT SMTP_FROM SMTP_USER BROWSER_MEM"
CONF_BAD=()

# Wert aus install.conf lesen wie die Shell, aber ohne sie: 'a'\''b', a\ b, '' und einfache Zeichen; alles andere ist ungültig
conf_unquote() {
  local v=$1 out=""
  while [ -n "$v" ]; do
    case "$v" in
      \'*) v=${v#\'}; case "$v" in *\'*) ;; *) return 1 ;; esac; out+=${v%%\'*}; v=${v#*\'} ;;
      \\?*) out+=${v:1:1}; v=${v:2} ;;
      [\"\$\`\;\&\|\<\>\(\)\ \	]*) return 1 ;;
      *) out+=${v:0:1}; v=${v:1} ;;
    esac
  done
  printf '%s' "$out"
}
# Wert für install.conf schreiben: einfache Werte ohne Anführungszeichen, alles andere in '…' (lesbar für conf_unquote und die Shell)
conf_quote() {
  case "$1" in
    '') printf "''" ;;
    *[!A-Za-z0-9_./:@,+=-]*) printf "'%s'" "${1//\'/\'\\\'\'}" ;;
    *) printf '%s' "$1" ;;
  esac
}
conf_valid() { # conf_valid SCHLÜSSEL wert
  case "$1" in
    AG_*|BROWSER|VOICE|TELEGRAM|MAIL|ANSWERS|TIPS|AGENT_TIPS|USAGE|GH|SEARCH|MCP) case "$2" in j|n|'') return 0 ;; esac; return 1 ;;
    ACCESS) case "$2" in cloudflare|vpn|local|lokal|'') return 0 ;; esac; return 1 ;;
    LOGIN) case "$2" in password|passwort|access|none|keine|'') return 0 ;; esac; return 1 ;;
    PORT|SMTP_PORT) case "$2" in *[!0-9]*) return 1 ;; esac; return 0 ;;
    BROWSER_MEM) case "$2" in '') return 0 ;; *[!0-9]*) return 1 ;; esac; [ "${#2}" -le 6 ] && [ "$((10#$2))" -ge 256 ] ;;
    *) case "$2" in *[[:cntrl:]]*) return 1 ;; esac; return 0 ;;
  esac
}
# parse_conf datei: setzt nur bekannte Schlüssel mit gültigem Wert; Unbekanntes wird übergangen, Ungültiges landet in CONF_BAD
parse_conf() {
  local line k v
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|\#*) continue ;; esac
    k=${line%%=*}; [ "$k" != "$line" ] || continue
    case " $CONF_KEYS " in *" $k "*) ;; *) continue ;; esac
    if v=$(conf_unquote "${line#*=}") && conf_valid "$k" "$v"; then printf -v "$k" '%s' "$(conf_norm "$v")"; else CONF_BAD+=("$k"); fi
  done < "$1"
}
# Werte älterer Läufe (deutsch) auf die heutigen abbilden
conf_norm() { case "$1" in lokal) printf local ;; passwort) printf password ;; keine) printf none ;; *) printf '%s' "$1" ;; esac; }

# Zeitzone: POCKET_TZ (z. B. für Server in UTC), sonst die des Hosts aus timedatectl, /etc/timezone, Link /etc/localtime; sonst UTC
valid_tz() {
  [[ "$1" =~ ^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)*$ ]] || return 1
  [ ! -d "${TZ_ROOT:-}/usr/share/zoneinfo" ] || [ -f "${TZ_ROOT:-}/usr/share/zoneinfo/$1" ]
}
detect_tz() {
  local z
  if [ -n "${POCKET_TZ:-}" ] && valid_tz "$POCKET_TZ"; then printf '%s' "$POCKET_TZ"; return; fi
  z=$(timedatectl show -p Timezone --value 2>/dev/null) || z=""
  valid_tz "$z" || z=$(head -1 "${TZ_ROOT:-}/etc/timezone" 2>/dev/null) || z=""
  if ! valid_tz "$z" && [ -L "${TZ_ROOT:-}/etc/localtime" ]; then z=$(readlink "${TZ_ROOT:-}/etc/localtime"); z=${z##*zoneinfo/}; fi
  if valid_tz "$z"; then printf '%s' "$z"; else printf UTC; fi
}

# Lauscht schon etwas auf dem TCP-Port? ss, sonst /proc/net/tcp
port_busy() {
  local p=$1 hex f files=()
  if command -v ss >/dev/null 2>&1; then
    ss -ltn "sport = :$p" 2>/dev/null | tail -n +2 | grep -q .; return
  fi
  hex=$(printf ':%04X' "$p")
  for f in "${PROC_NET:-/proc/net}/tcp" "${PROC_NET:-/proc/net}/tcp6"; do [ -r "$f" ] && files+=("$f"); done
  [ ${#files[@]} -gt 0 ] || return 1
  awk -v p="$hex" '$4 == "0A" && substr($2, length($2) - 4) == p { f = 1 } END { exit !f }' "${files[@]}"
}

# Adresse im Browser wie server/config.ts sie verlangt; HOST als IPv4-Adresse oder Name (IPv6 bräuchte eckige Klammern in URLs)
# Speichergrenze des Browser-Containers in MB: eigener Wert (BROWSER_MEM in install.conf) oder 40 % des RAM,
# mindestens 1024, höchstens 4096. Ohne Grenze darf Chrome mit vielen offenen Tabs eine kleine VM ganz belegen.
browser_mem() { # browser_mem [eigener Wert in MB]; liest MEMINFO (Standard /proc/meminfo)
  local kb mb
  if [ -n "${1:-}" ]; then printf '%s' "$((10#$1))"; return; fi
  kb=$(sed -n 's/^MemTotal:[[:space:]]*\([0-9]\{1,12\}\) kB$/\1/p' "${MEMINFO:-/proc/meminfo}" 2>/dev/null | head -1)
  [ -n "$kb" ] || { printf 4096; return; }
  mb=$((kb * 40 / 100 / 1024))
  [ "$mb" -lt 1024 ] && mb=1024
  [ "$mb" -gt 4096 ] && mb=4096
  printf '%s' "$mb"
}
valid_origin() { [[ "$1" =~ ^https?://[^/[:space:]]+$ ]]; }
# Adresse der Fernsteuerung per MCP: https, eigener Hostname (nicht der der App), Pfad /mcp
valid_mcp_url() {
  [[ "$1" =~ ^https://([^/[:space:]]+)/mcp$ ]] || return 1
  local a=${ORIGIN#*://}
  [ "${BASH_REMATCH[1]}" != "${a%%/*}" ]
}
# Eigene Adresse für die Vorschau der Dev-Server: leer oder eine Adresse mit anderem Hostnamen als die App
valid_preview() {
  [ -z "$1" ] && return 0
  valid_origin "$1" || return 1
  local a=${ORIGIN#*://} b=${1#*://}
  [ "${a%%:*}" != "${b%%:*}" ]
}
# Vorschlag für den eigenen Vorschau-Host: "preview-" vor den Hostnamen der App (eine Ebene, passt zum Zertifikat
# von Cloudflare für *.domain). Bei einer IP-Adresse oder einem Namen ohne Punkt gibt es keinen sinnvollen Vorschlag.
preview_suggest() {
  local h=${1#*://}; h=${h%%:*}
  [[ "$h" =~ ^[0-9.]+$ ]] && return 0
  case "$h" in *.*) printf 'https://preview-%s' "$h" ;; esac
}
# Eigener Vorschau-Host bei Fernzugriff: stark empfohlen, nicht erzwungen. Ohne ihn laufen Dev-Server im Origin der App,
# ihr JavaScript hätte also dieselben Rechte wie die App (die App sperrt nur Sprünge von fremden Seiten dorthin).
ask_preview() {
  local q="Own address for the dev server preview" err="The preview needs an address of its own in the form https://name, not the app's" sug
  sug=$(preview_suggest "$ORIGIN")
  if [ $YES = 1 ]; then
    ask_valid PREVIEW valid_preview "$err" "$q" ""
    [ -z "$PREVIEW" ] && warn "Without a preview host of its own, dev servers run in the app's origin. Recommended: PREVIEW=${sug:-https://preview-name.example.com} in $CONF"
    return 0
  fi
  echo "   Dev server preview (strongly recommended for remote access): without a host name of its own, a dev server's"
  echo "   page runs in the same origin as the app. Its JavaScript (from npm packages too, or written by an agent)"
  echo "   could then control the app. With a host name of its own it is kept apart."
  echo "   This needs a second host name pointing to the same target as the app${sug:+, e.g. $sug}."
  if [ -z "${PREVIEW:-}" ]; then
    local PV_SETUP=""
    yesno PV_SETUP "Set up a preview host of its own" j
    if ! on PV_SETUP; then
      warn "The preview runs under the app. To set it up later, run install.sh again"
      PREVIEW=""; return 0
    fi
  fi
  ask_valid PREVIEW valid_preview "$err" "$q (empty = under the app)" "$sug"
  [ -z "$PREVIEW" ] && warn "The preview runs under the app. To set it up later, run install.sh again"
  return 0
}
valid_host() {
  if [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    local IFS=. o; for o in $1; do [ "$((10#$o))" -le 255 ] || return 1; done; return 0
  fi
  [[ "$1" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]]
}
valid_port() { case "$1" in ''|*[!0-9]*) return 1 ;; esac; [ "$((10#$1))" -ge 1 ] && [ "$((10#$1))" -le 65535 ]; }
# Zeichenkette als JSON-Wert; Steuerzeichen sind ungültig
json_str() {
  local s=$1
  case "$s" in *[[:cntrl:]]*) return 1 ;; esac
  s=${s//\\/\\\\}; s=${s//\"/\\\"}
  printf '"%s"' "$s"
}

# Alte Installation (install-legacy.sh): Benutzerdienste, Chrome-Container browser, cloudflared und Firewall als Systemdienst
legacy_scan() { # legacy_scan browser-ordner
  local u
  LEGACY_UNITS=(); LEGACY_BROWSER=0; LEGACY_CF=0; LEGACY_FW=0
  # Zweite Installation neben einer alten auf demselben Rechner (eigener POCKET_HOME, eigene Ports): die alte bleibt
  [ "${POCKET_IGNORE_LEGACY:-0}" != 1 ] || return 0
  if command -v systemctl >/dev/null 2>&1; then
    for u in herdr-pocket.service herdr-app.service herdr.service; do
      if systemctl --user is-active --quiet "$u" 2>/dev/null || systemctl --user is-enabled --quiet "$u" 2>/dev/null; then LEGACY_UNITS+=("$u"); fi
    done
    if systemctl is-active --quiet cloudflared.service 2>/dev/null; then LEGACY_CF=1; fi
    if systemctl is-enabled --quiet herdr-pocket-fw.service 2>/dev/null; then LEGACY_FW=1; fi
  fi
  # der alte Chrome-Container hieß fest "browser" und kam aus <browser-ordner>/compose.yaml; unser eigener heißt <projekt>-browser-1
  if docker ps --filter 'name=^browser$' --format '{{.Label "com.docker.compose.project.working_dir"}}' 2>/dev/null | grep -qxF "$1"; then LEGACY_BROWSER=1; fi
  return 0
}

if [ -n "${BASH_SOURCE[0]:-}" ] && [ "${BASH_SOURCE[0]}" != "$0" ]; then return 0; fi

# ---------- Ablauf ----------
set -euo pipefail

YES=0; MIGRATE=0; MODE=install; PURGE=0
for a in "$@"; do
  case "$a" in
    --yes|-y) YES=1 ;;
    --migrate) MIGRATE=1 ;;
    --doctor) MODE=doctor ;;
    --uninstall) MODE=uninstall ;;
    --purge) PURGE=1 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "Unknown option: $a"; exit 2 ;;
  esac
done
[ $PURGE = 0 ] || [ $MODE = uninstall ] || { echo "--purge only works together with --uninstall"; exit 2; }
[ "$(id -u)" != 0 ] || { echo "Please run as a normal user, not as root."; exit 1; }

SRC="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
PH="${POCKET_HOME:-$HOME}"
STATE="$PH/.config/herdr-app"
CONF="$STATE/install.conf"
D="$STATE/docker"
BROWSER_DIR="$PH/.local/share/herdr-pocket/browser"
BROWSER_IMAGE="lscr.io/linuxserver/chrome:158.0.8127.36-1-ls141"
DEF_IMAGE="ghcr.io/essendyx/herdr-pocket"

# ---------- Ausgabe und Fragen ----------
B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; N=$'\e[0m'
[ -t 1 ] || { B=""; G=""; Y=""; R=""; N=""; }
step() { printf '\n%s== %s%s\n' "$B" "$*" "$N"; }
ok()   { printf '   %s✓%s %s\n' "$G" "$N" "$*"; }
warn() { printf '   %s!%s %s\n' "$Y" "$N" "$*"; NOTES+=("$*"); }
die()  { printf '%sError:%s %s\n' "$R" "$N" "$*"; exit 1; }
NOTES=()
TODO=()

# Temporäre Dateien: write_if_changed legt sie als <datei>.pocket-tmp.XXXXXX an (auch in der Subshell einer Pipe),
# dazu Ordner aus mktemp -d in TMPDIRS. Beim Ende (auch nach Strg+C oder einem Fehler) wird beides gelöscht.
TMPDIRS=()
cleanup_tmp() {
  local f
  for f in "$STATE"/.*.pocket-tmp.* "$STATE"/*.pocket-tmp.* "$D"/.*.pocket-tmp.* "$D"/*.pocket-tmp.* "$BROWSER_DIR"/custom-services/*.pocket-tmp.*; do
    [ -e "$f" ] && rm -f -- "$f"
  done
  [ ${#TMPDIRS[@]} -eq 0 ] || rm -rf -- "${TMPDIRS[@]}"
}
trap cleanup_tmp EXIT

ask() {   # ask VAR "Frage" [Vorgabe]
  local var=$1 q=$2 def=${3:-} cur="${!1:-}" ans
  [ -n "$cur" ] && def=$cur
  if [ $YES = 1 ]; then printf -v "$var" '%s' "$def"; return; fi
  read -r -p "   $q${def:+ [$def]}: " ans </dev/tty || true
  printf -v "$var" '%s' "${ans:-$def}"
}
ask_valid() { # ask_valid VAR prüfung "Fehlermeldung" "Frage" [Vorgabe]: fragt erneut, bis die Prüfung passt (mit --yes: Abbruch)
  local var=$1 check=$2 msg=$3; shift 3
  while :; do
    ask "$var" "$@"
    "$check" "${!var}" && return 0
    [ $YES = 1 ] && die "$msg: ${!var:-empty} (change it in $CONF or run install.sh without --yes)"
    echo "   $msg: ${!var:-empty}"; printf -v "$var" '%s' ""
  done
}
yesno() { # yesno VAR "Frage" j|n
  local var=$1 q=$2 def=${3:-n} cur="${!1:-}" ans
  [ -n "$cur" ] && def=$cur
  if [ $YES = 1 ]; then printf -v "$var" '%s' "$def"; return; fi
  while :; do
    read -r -p "   $q [$( [ "$def" = j ] && echo Y/n || echo y/N )]: " ans </dev/tty || true
    ans=${ans:-$def}
    case "${ans,,}" in j|ja|y|yes) printf -v "$var" j; return ;; n|nein|no) printf -v "$var" n; return ;; esac
  done
}
confirm() { # confirm "Frage": ja nur mit --yes oder einer ausdrücklichen Antwort
  local ans
  [ $YES = 1 ] && return 0
  read -r -p "   $1 [y/N]: " ans </dev/tty || return 1
  case "${ans,,}" in j|ja|y|yes) return 0 ;; esac
  return 1
}
secret() { # secret VAR "Frage": leer = später in der App
  local var=$1 q=$2 ans=""
  [ $YES = 1 ] && return
  read -r -s -p "   $q (leave empty = later): " ans </dev/tty || true; echo
  printf -v "$var" '%s' "$ans"
}
password() { # password VAR [behalten]: neues Passwort der App, zweimal, mindestens 10 Zeichen
  local var=$1 a b
  [ $YES = 1 ] && return
  while :; do
    read -r -s -p "   Password for the app (at least 10 characters${2:+, empty = keep}): " a </dev/tty || die "Could not read the password (no terminal)"; echo
    [ -z "$a" ] && [ -n "${2:-}" ] && return
    [ ${#a} -ge 10 ] || { echo "   too short"; continue; }
    read -r -s -p "   Again: " b </dev/tty || die "Could not read the password (no terminal)"; echo
    [ "$a" = "$b" ] && { printf -v "$var" '%s' "$a"; return; }
    echo "   does not match"
  done
}
choose() { # choose VAR "Frage" opt1 opt2 ...
  local var=$1 q=$2; shift 2
  local def="${!var:-$1}" ans
  if [ $YES = 1 ]; then printf -v "$var" '%s' "$def"; return; fi
  while :; do
    read -r -p "   $q ($(IFS=/; echo "$*")) [$def]: " ans </dev/tty || true
    ans=${ans:-$def}
    for o in "$@"; do [ "$ans" = "$o" ] && { printf -v "$var" '%s' "$ans"; return; }; done
  done
}
on() { [ "${!1:-n}" = j ]; }
# Datei nur schreiben, wenn sich der Inhalt ändert (Rückgabe 0 = geändert). Leerer Inhalt wird nie geschrieben.
write_if_changed() { # write_if_changed datei modus  (Inhalt von stdin)
  local f=$1 mode=$2 tmp
  mkdir -p "$(dirname "$f")"; tmp=$(mktemp "$f.pocket-tmp.XXXXXX")
  cat > "$tmp"; chmod "$mode" "$tmp"
  if [ ! -s "$tmp" ]; then rm -f "$tmp"; printf '   %s!%s %s: empty content, not written\n' "$Y" "$N" "$f" >&2; return 1; fi
  if [ -f "$f" ] && cmp -s "$tmp" "$f"; then rm -f "$tmp"; return 1; fi
  mv -f "$tmp" "$f"; return 0
}
envval() { [ -f "$D/.env" ] && sed -n "s/^$1=//p" "$D/.env" | head -1 || true; }
appenvval() { [ -f "$D/app.env" ] && sed -n "s/^$1=//p" "$D/app.env" | head -1 || true; }

# ---------- Voraussetzungen ----------
[ "$(uname -s)" = Linux ] || die "Runs only on Linux with Docker."
command -v docker >/dev/null || die "Docker is missing. Install it: https://docs.docker.com/engine/install/ (then add your user to the docker group)"
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is missing (package docker-compose-plugin)"
docker info >/dev/null 2>&1 || die "Docker is not reachable or $USER may not use it: add the user to the docker group (sudo usermod -aG docker $USER), log in again, then run this again"
if docker version 2>/dev/null | grep -qi podman; then die "Podman is not supported, only Docker Engine with Compose v2"; fi
if docker info -f '{{.SecurityOptions}}' 2>/dev/null | grep -q rootless; then die "Rootless Docker is not supported: the user IDs in the container would not match your home folder"; fi
# Socket für den Steuerdienst ctl: aus DOCKER_HOST, sonst der übliche Pfad
case "${DOCKER_HOST:-}" in
  '') SOCK=/var/run/docker.sock ;;
  unix://*) SOCK=${DOCKER_HOST#unix://} ;;
  *) die "DOCKER_HOST=$DOCKER_HOST is not supported (only a local socket unix://…)" ;;
esac
[ -S "$SOCK" ] || die "Docker socket $SOCK is missing"
[ -d "$PH" ] && [ "$(stat -c %u "$PH")" = "$(id -u)" ] || die "Home folder $PH is missing or does not belong to $(id -un)"
ARCH=$(uname -m)

# Name des Compose-Projekts, Image und Tag: aus der Umgebung, sonst aus .env vom letzten Lauf
IMAGE=${POCKET_IMAGE:-$(envval POCKET_IMAGE)}; IMAGE=${IMAGE:-$DEF_IMAGE}
OLD_TAG=$(envval POCKET_TAG)
TAG=${POCKET_TAG:-${OLD_TAG:-latest}}
PROJECT=${POCKET_PROJECT:-$(envval COMPOSE_PROJECT_NAME)}
PROJECT=${PROJECT:-herdr-pocket}
[[ "$IMAGE" =~ ^[a-z0-9][a-z0-9./:_-]*$ ]] && [[ "$TAG" =~ ^[A-Za-z0-9._-]+$ ]] || die "Invalid image $IMAGE:$TAG"
[[ "$PROJECT" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die "Invalid project name $PROJECT"

# Compose nimmt Variablen der Shell vor .env: die eigenen Umgebungsvariablen dürfen .env nicht überdecken
dc() { env -u POCKET_TAG -u POCKET_IMAGE -u POCKET_HOME -u POCKET_SRC -u POCKET_UID -u POCKET_GID -u COMPOSE_FILE -u COMPOSE_PROFILES -u COMPOSE_PROJECT_NAME -u TZ \
  docker compose --progress quiet -p "$PROJECT" --project-directory "$D" "$@"; }
# jq auf dem Host, sonst das jq im Image (ohne Netz); Eingabe immer über stdin
jqx() {
  if jq -n 1 >/dev/null 2>&1; then jq "$@"
  else docker run --rm -i --pull never --network none --entrypoint jq "$IMAGE:$TAG" "$@" 2>/dev/null; fi
}
cid() { dc ps -a -q "$1" 2>/dev/null | head -1 || true; }
img_id() { docker image inspect -f '{{.Id}}' "$1" 2>/dev/null || true; }
ctr_img() { if [ -n "$1" ]; then docker inspect -f '{{.Image}}' "$1" 2>/dev/null || true; fi; }

# ---------- Diagnose ----------
doctor() {
  local bad=0 v c s st p host env_tz host_tz alive age
  line() { printf '   %-24s %s\n' "$1" "$2"; }
  problem() { printf '   %s%-24s %s%s\n' "$R" "$1" "$2" "$N"; bad=$((bad + 1)); }
  step "herdr-pocket diagnostics"
  line "Docker" "$(docker version -f '{{.Server.Version}}' 2>/dev/null || echo ?)"
  line "Compose" "$(docker compose version --short 2>/dev/null || echo ?)"
  line "Socket" "$SOCK (group $(stat -c %g "$SOCK"))"
  line "Space in home folder" "$(df -Ph "$PH" | awk 'NR==2 {print $4 " free"}')"
  v=$(docker info -f '{{.DockerRootDir}}' 2>/dev/null || true)
  if [ -n "$v" ] && [ -d "$v" ]; then line "Space for Docker" "$(df -Ph "$v" | awk 'NR==2 {print $4 " free"}')"; fi
  if [ ! -f "$D/.env" ]; then problem "Installation" "none ($D/.env is missing), run bash install.sh"; return 1; fi
  line "Project" "$PROJECT, image $(envval POCKET_IMAGE):$(envval POCKET_TAG)"
  for s in herdr app ctl; do
    c=$(cid "$s")
    if [ -z "$c" ]; then problem "Service $s" "no container"; continue; fi
    st=$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}} restarts={{.RestartCount}}' "$c" 2>/dev/null || echo "?")
    case "$st" in "running healthy"*|"running starting"*|"running  "*) line "Service $s" "$st" ;; *) problem "Service $s" "$st, log: docker logs --tail 20 $c" ;; esac
  done
  case ",$(envval COMPOSE_PROFILES)," in
    *,browser,*) c=$(cid browser); line "Browser" "$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$c" 2>/dev/null || echo "no container")" ;;
  esac
  case ",$(envval COMPOSE_PROFILES)," in
    *,cloudflare,*)
      c=$(cid cloudflared); st=$(docker inspect -f '{{.State.Status}} restarts={{.RestartCount}}' "$c" 2>/dev/null || echo "no container")
      case "$st" in "running restarts=0") line "Tunnel (cloudflared)" "$st" ;; *) problem "Tunnel (cloudflared)" "$st, log: docker logs --tail 20 $c" ;; esac ;;
    *) line "Tunnel" "not managed by install.sh (profile cloudflare off)" ;;
  esac
  alive="$STATE/ctl/alive"
  if [ -f "$alive" ]; then
    age=$(( $(date +%s) - $(stat -c %Y "$alive") ))
    if [ $age -lt 60 ]; then line "Control service ctl" "alive (${age} s ago)"; else problem "Control service ctl" "last sign of life ${age} s ago"; fi
  else problem "Control service ctl" "no sign of life ($alive)"; fi
  host=$(appenvval HOST); p=$(appenvval PORT)
  v=$(curl -fsS -m 3 "http://$host:$p/api/health" 2>/dev/null || true)
  if [ -n "$v" ]; then line "App" "answers on http://$host:$p ($v)"; else problem "App" "does not answer on http://$host:$p/api/health"; fi
  for p in "$(appenvval PORT)" "$(envval BROWSER_PORT)" "$(envval CDP_PORT)"; do
    [ -n "$p" ] || continue
    if port_busy "$p"; then line "Port $p" "in use"; else line "Port $p" "free"; fi
  done
  # Gemerkte Zeitzone (POCKET_TZ beim letzten Lauf) gilt wie die des Hosts
  env_tz=$(envval TZ); host_tz=$(POCKET_TZ=${POCKET_TZ:-$(sed -n 's/^ZONE=//p' "$CONF" 2>/dev/null | head -1)} detect_tz)
  if [ "$env_tz" = "$host_tz" ]; then line "Time zone" "$env_tz"; else problem "Time zone" "container ${env_tz:-?}, host $host_tz (run install.sh again)"; fi
  legacy_scan "$BROWSER_DIR"
  [ ${#LEGACY_UNITS[@]} -eq 0 ] || problem "Old installation" "services ${LEGACY_UNITS[*]} (bash install.sh --migrate)"
  [ $LEGACY_BROWSER = 0 ] || problem "Old installation" "container browser (bash install.sh --migrate)"
  [ $LEGACY_FW = 0 ] || line "Old firewall" "herdr-pocket-fw.service is still enabled"
  echo
  if [ $bad = 0 ]; then ok "No problems found"; return 0; fi
  printf '   %s%s problem(s)%s. Logs: docker compose -p %s --project-directory %s logs --tail 50\n' "$R" "$bad" "$N" "$PROJECT" "$D"
  return 1
}

# ---------- Deinstallation ----------
uninstall() {
  [ -f "$D/.env" ] || die "No installation found in $D"
  step "Uninstalling herdr-pocket"
  confirm "Stop and remove all herdr-pocket containers (running agents will be ended)?" || { echo "   Cancelled."; exit 1; }
  dc --profile browser --profile cloudflare down --remove-orphans || die "docker compose down failed"
  ok "Containers removed (project $PROJECT)"
  if [ $PURGE = 1 ]; then
    if confirm "Delete all data: $STATE (settings, sign-in, keys, jobs) and $BROWSER_DIR (browser sign-ins)? This cannot be undone"; then
      docker image ls --format '{{.Repository}}:{{.Tag}}' "$IMAGE" 2>/dev/null | while read -r ref; do docker image rm "$ref" >/dev/null 2>&1 || true; done
      rm -rf -- "$STATE" "$BROWSER_DIR"
      ok "Data and images deleted"
    else echo "   Data kept."; fi
  else
    echo "   Data stays in $STATE and $BROWSER_DIR. To delete everything: bash install.sh --uninstall --purge"
  fi
  echo "   Entries in the agents' settings (e.g. ~/.claude/CLAUDE.md, marked herdr-pocket) and Claude Code in ~/.local/bin stay."
}

if [ $MODE = doctor ]; then doctor; exit $?; fi
# Rückfragen brauchen ein Terminal; ohne (z. B. ssh ohne -t) liefe read ins Leere
if [ $YES = 0 ] && ! ( exec </dev/tty ) 2>/dev/null; then die "No terminal for questions: start with ssh -t or use --yes"; fi
# Nur ein Lauf zur Zeit, auch gegen Updates aus der App (ctl.sh nimmt dieselbe Sperre in $D); fällt mit dem Prozessende
if command -v flock >/dev/null 2>&1; then
  mkdir -p "$D"; chmod 700 "$STATE"
  exec 9>>"$D/install.lock"
  flock -n 9 || die "An installation or update is already running. Wait until it has finished, then start again."
fi
if [ $MODE = uninstall ]; then uninstall; exit 0; fi

mkdir -p "$STATE"; chmod 700 "$STATE"
if [ -f "$CONF" ]; then
  parse_conf "$CONF"
  [ ${#CONF_BAD[@]} -eq 0 ] || warn "Invalid values in $CONF skipped: ${CONF_BAD[*]}"
fi
# Zeitzone für die Container: POCKET_TZ, sonst die beim letzten Lauf gemerkte; wird mit den Antworten gespeichert
POCKET_TZ=${POCKET_TZ:-${ZONE:-}}
if [ -n "$POCKET_TZ" ] && valid_tz "$POCKET_TZ"; then ZONE=$POCKET_TZ; else ZONE=; POCKET_TZ=; fi
# Zeilen SCHLÜSSEL=wert von stdin übernehmen: nur bekannte Schlüssel (oder die als Argumente genannten) mit gültigem Wert;
# leere Werte nur für LOCAL_MODEL. Mit KEEP=1 bleiben schon gesetzte Werte.
apply_kv() {
  local line k v keys=${*:-$CONF_KEYS}
  while IFS= read -r line; do
    k=${line%%=*}; v=${line#*=}
    case " $keys " in *" $k "*) ;; *) continue ;; esac
    [ -n "$v" ] || [ "$k" = LOCAL_MODEL ] || continue
    [ "${KEEP:-0}" = 1 ] && [ -n "${!k:-}" ] && continue
    if conf_valid "$k" "$v"; then printf -v "$k" '%s' "$v"; fi
  done
  return 0
}
# Was in der App unter Einstellungen, Funktionen umgeschaltet wurde, gilt als neue Vorgabe (sonst drehte ein zweiter Lauf es zurück).
# jq auf dem Host ist dafür nicht nötig: sonst nimmt jqx das jq im Image.
if [ -f "$CONF" ] && [ -s "$STATE/features.json" ]; then
  fout=$(jqx -r 'def yn: if . == true then "j" elif . == false then "n" else "" end;
    (if (.kinds | type) == "array" then (.kinds as $k | ("claude", "codex", "agy", "opencode") as $n | "AG_\($n | ascii_upcase)=\(if any($k[]; . == $n) then "j" else "n" end)") else empty end),
    (if (.localModel | type) == "string" then "LOCAL_MODEL=\(.localModel | gsub("[\\n\\r]"; " "))" else empty end),
    "TELEGRAM=\(.telegram | yn)", "MAIL=\(.mail | yn)", "SEARCH=\(.search | yn)", "GH=\(.gh | yn)",
    "AGENT_TIPS=\(.agentTips | yn)", "BROWSER=\(.browser | yn)"' < "$STATE/features.json" || true)
  if [ -n "$fout" ]; then apply_kv <<< "$fout"; else warn "Could not read the app's switches ($STATE/features.json), using the answers from $CONF"; fi
fi
[ $YES = 1 ] && [ ! -f "$CONF" ] && die "--yes needs an earlier run with saved answers"

printf '%sherdr-pocket setup wizard (Docker)%s\n' "$B" "$N"
[ -f "$CONF" ] && echo "Defaults from the last run: $CONF"

# ---------- Fragen ----------
step "Questions"
echo " Agents"
yesno AG_CLAUDE "Claude Code (Claude subscription or API key; recommended, otherwise chat, jobs and costs are missing)" j
yesno AG_CODEX "Codex (ChatGPT account)" n
yesno AG_AGY "Antigravity CLI (Google account, Gemini 4 models)" n
yesno AG_OPENCODE "opencode with a local model (e.g. Ollama)" n
if on AG_OPENCODE; then ask LOCAL_MODEL "Display name of the local model, e.g. Qwen 3.5 9B (empty = none)" ""; else LOCAL_MODEL=""; fi
on AG_CLAUDE || on AG_CODEX || on AG_AGY || on AG_OPENCODE || die "Pick at least one agent"

echo " Access"
echo "   cloudflare = from anywhere through a Cloudflare Tunnel (recommended)"
echo "   vpn        = only in your own network or VPN (Tailscale, WireGuard)"
echo "   local      = only on this machine, for trying it out"
choose ACCESS "Access" cloudflare vpn local
in_home() { local p=${1/#\~/$PH}; case "$p" in "$PH"|"$PH"/*) return 0 ;; esac; return 1; }
ask_valid PROJECTS in_home "The projects folder must be inside the home folder $PH (only that is visible in the container)" "Folder with your projects (one subfolder per project, ~ allowed)" "~/src"
ask_valid PORT valid_port "The port must be a number from 1 to 65535" "Port of the app" 7683
case "$ACCESS" in
  local)
    HOST=127.0.0.1; ORIGIN="http://127.0.0.1:$PORT"
    echo "   Note: locally the dev server preview runs under the app. For remote access (cloudflare, vpn)"
    echo "   the wizard recommends a preview host of its own."
    ;;
  vpn)
    ask_valid HOST valid_host "Not a valid IPv4 address or host name" "Address the app binds to (VPN or LAN address of this machine)" "$(hostname -I 2>/dev/null | awk '{print $1}')"
    ask_valid ORIGIN valid_origin "The address must look like http://name:port or https://name, without a path" "Address in the browser (e.g. http://$HOST:$PORT or https://name.tailnet.ts.net)" "http://$HOST:$PORT"
    echo "   Sign-in: password = the app's own password plus authenticator app or passkey, none = anyone on the network gets in"
    [ -z "${LOGIN:-}" ] && { [ -f "$CONF" ] && LOGIN=none || LOGIN=password; }
    choose LOGIN "Sign-in" password none
    ask_preview
    ;;
  cloudflare)
    ask_valid HOST valid_host "Not a valid IPv4 address or host name" "Address the app binds to (cloudflared must reach it)" 127.0.0.1
    ask_valid ORIGIN valid_origin "The address must look like https://name, without a path" "Public address, e.g. https://herdr.example.com" ""
    echo "   Sign-in: password = the app's own password plus authenticator app or passkey, access = Cloudflare Access (Zero Trust)"
    [ -z "${LOGIN:-}" ] && { { [ -f "$CONF" ] || [ -n "${CF_TEAM:-}" ]; } && LOGIN=access || LOGIN=password; }
    choose LOGIN "Sign-in" password access
    ask_preview
    if [ "$LOGIN" = access ]; then
      ask CF_TEAM "Cloudflare Access team, e.g. myteam.cloudflareaccess.com" ""
      ask CF_EMAIL "Allowed e-mail address(es), separated by commas" ""
      CF_EMAIL=$(printf '%s' "$CF_EMAIL" | tr -s ' ;' ',,' | sed 's/,,*/,/g; s/^,//; s/,$//')
      [ -s "$STATE/cf-access-aud" ] && echo "   AUD tag is already in $STATE/cf-access-aud"
      secret CF_AUD_NEW "AUD tag of the Access application"
      echo "   Remote control over MCP: an assistant such as a custom Claude connector (web, apps, voice) sees and steers your agents."
      echo "   It needs a second hostname and Access application with Managed OAuth (docs/remote-mcp.md). Also possible later in the app."
      yesno MCP "Set up remote control over MCP now" n
      if on MCP; then
        ask_valid MCP_URL valid_mcp_url "The address must look like https://name/mcp, with a host name other than the app's" "Public address of the connector" "${MCP_URL:-https://mcp-${ORIGIN#https://}/mcp}"
        [ -s "$STATE/mcp-access-aud" ] && echo "   AUD tag is already in $STATE/mcp-access-aud"
        secret MCP_AUD_NEW "AUD tag of the second Access application"
      fi
    fi
    echo "   Tunnel: Cloudflare Zero Trust, Networks, Tunnels, Create a tunnel (Cloudflared), copy the token."
    echo "   The wizard runs cloudflared with it as a container. Leave it empty if the tunnel already runs another way."
    secret CF_TUNNEL_NEW "Tunnel token"
    ;;
esac
ORIGIN=${ORIGIN%/}
PREVIEW=${PREVIEW:-}; PREVIEW=${PREVIEW%/}
[ "$ACCESS" = local ] && PREVIEW=
valid_preview "$PREVIEW" || die "The preview needs an address of its own in the form https://name, not the app's: $PREVIEW (change it in $CONF or run install.sh without --yes)"
[ "$ACCESS" = local ] && LOGIN=none
case "$HOST" in 127.*|10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*|100.*|localhost) ;; *) warn "The app binds to $HOST. If that is a public address, it is reachable from the internet: better use a private or VPN address (install.sh sets up no firewall)" ;; esac
if [ "${LOGIN:-}" = password ]; then
  if [ -s "$STATE/auth.json" ]; then password APP_PW_NEW keep; else password APP_PW_NEW; fi
fi

echo " Optional components"
# Browser für die Agents: keine Frage mehr, er wird in der App eingeschaltet (Einrichtungsassistent oder Einstellungen).
# Hier nur vorbereiten (auf x86_64); ein schon eingeschalteter Browser bleibt an.
if [ "$ARCH" = x86_64 ]; then BROWSER=${BROWSER:-n}; BROWSER_PREP=j
else BROWSER=n; BROWSER_PREP=n; fi
yesno VOICE "Voice messages through Groq Whisper (otherwise the phone's dictation)" n
on VOICE && secret GROQ_NEW "Groq API key"
yesno TELEGRAM "Telegram for job results (bot token and chat in the app's settings)" n
yesno MAIL "E-mail for jobs (the app sends via SMTP, e.g. Gmail with an app password, Microsoft 365, your own server)" n
if on MAIL; then
  if [ -s "$STATE/smtp.json" ]; then
    # über eine Datei, nicht über eine Pipe: apply_kv in einer Pipe liefe in einer Subshell
    jqx -r '"SMTP_HOST=\(.host // "")", "SMTP_PORT=\(.port // "")", "SMTP_FROM=\(.from // "")", "SMTP_USER=\(.user // "")"' < "$STATE/smtp.json" > "$STATE/.smtp.pocket-tmp.kv" 2>/dev/null || true
    KEEP=1 apply_kv SMTP_HOST SMTP_PORT SMTP_FROM SMTP_USER < "$STATE/.smtp.pocket-tmp.kv"
    rm -f "$STATE/.smtp.pocket-tmp.kv"
  fi
  echo "   Mail server: Gmail = smtp.gmail.com 465, Microsoft 365 = smtp.office365.com 587, relay in your own network = port 25. Empty = later in the app."
  ask SMTP_HOST "SMTP server" "${SMTP_HOST:-}"
  if [ -n "$SMTP_HOST" ]; then
    ask_valid SMTP_PORT valid_port "The SMTP port must be a number" "Port" "${SMTP_PORT:-465}"
    valid_mail() { case "$1" in *@*.*) json_str "$1" >/dev/null ;; *) return 1 ;; esac; }
    ask_valid SMTP_FROM valid_mail "Sender address is missing or invalid" "Sender address" "${SMTP_FROM:-}"
    ask SMTP_USER "User (empty = no authentication)" "${SMTP_USER:-$SMTP_FROM}"
    json_str "$SMTP_HOST" >/dev/null && json_str "$SMTP_USER" >/dev/null || die "SMTP server or user contains control characters"
    [ -n "$SMTP_USER" ] && secret SMTP_PASS_NEW "Password or app password"
  fi
fi
yesno ANSWERS "Answer buttons: add a rule to the global instruction file of every chosen agent" j
{ on AG_CODEX || on AG_AGY || on AG_OPENCODE; } && yesno AGENT_TIPS "Tips for Codex, Antigravity and opencode in the app (card with \"I knew that\")" j || AGENT_TIPS=${AGENT_TIPS:-n}
on AG_CLAUDE && yesno TIPS "Tips in Claude Code (plugin \"You should know\" with \"I knew that\")" j || TIPS=${TIPS:-n}
on AG_CLAUDE && yesno USAGE "Subscription usage in the app header (status line in ~/.claude/settings.json)" j || USAGE=${USAGE:-n}
if ! on AG_CLAUDE && ! on AG_CODEX && ! on AG_AGY; then
  echo "   Background AI: without Claude, Codex and Antigravity, through an OpenAI-compatible API (e.g. Ollama, LiteLLM, OpenAI). Empty = later in the app."
  valid_api() { [ -z "$1" ] || { [[ "$1" =~ ^https?://[^[:space:]]+$ ]] && json_str "$1" >/dev/null; }; }
  ask_valid AI_BASE valid_api "The API address must start with http:// or https://" "API address, e.g. http://127.0.0.1:11434/v1" "${AI_BASE:-}"
  valid_model() { [ -n "$1" ] && json_str "$1" >/dev/null; }
  [ -n "$AI_BASE" ] && ask_valid AI_MODEL valid_model "Invalid model name" "Model" "${AI_MODEL:-${LOCAL_MODEL:-}}"
  [ -n "$AI_BASE" ] && secret AI_KEY_NEW "API key (empty for local services)"
fi
yesno GH "GitHub CLI for pull requests and CI" j
yesno SEARCH "Search across all transcripts (ripgrep)" j

{
  echo "# herdr-pocket install.sh: answers of the wizard (bash install.sh reads them as defaults; only KEY=value, no shell code)"
  for v in $CONF_KEYS; do
    printf '%s=%s\n' "$v" "$(conf_quote "${!v:-}")"
  done
} | write_if_changed "$CONF" 600 && ok "Answers saved: $CONF" || true

# ---------- Zustand und Schlüssel (Dateien im Zustandsordner, nie in .env) ----------
step "Settings"
PROJ_DIR=${PROJECTS/#\~/$PH}
mkdir -p "$PROJ_DIR" && ok "Projects folder $PROJ_DIR"
APP_ENV=("HOST=$HOST" "PORT=$PORT" "HERDR_APP_ORIGIN=$ORIGIN" "HERDR_APP_PROJECTS=$PROJ_DIR")
if [ -n "$PREVIEW" ]; then
  APP_ENV+=("HERDR_APP_PREVIEW_ORIGIN=$PREVIEW")
  TODO+=("Preview: add ${PREVIEW#*://} with the same target as the app (tunnel or proxy) and protect it with the same Access policy")
fi
case "$ACCESS:${LOGIN:-}" in
  local:*) APP_ENV+=("HERDR_APP_DEV=1") ;;
  *:password) APP_ENV+=("HERDR_APP_AUTH=local"); TODO+=("In the app under Settings, Sign-in, set up an authenticator app or a passkey") ;;
  cloudflare:access)
    [ -n "$ORIGIN" ] && [ -n "$CF_TEAM" ] && [ -n "$CF_EMAIL" ] || die "Cloudflare needs an address, a team and an e-mail"
    [ -n "${CF_AUD_NEW:-}" ] && { printf '%s\n' "$CF_AUD_NEW" | write_if_changed "$STATE/cf-access-aud" 600 && ok "AUD tag saved" || true; }
    [ -s "$STATE/cf-access-aud" ] || die "AUD tag is missing (Cloudflare Zero Trust, Access, application, Application Audience Tag)"
    APP_ENV+=("CF_ACCESS_TEAM_DOMAIN=$CF_TEAM" "CF_ACCESS_AUD_FILE=$STATE/cf-access-aud" "HERDR_APP_EMAIL=$CF_EMAIL")
    if on MCP; then
      valid_mcp_url "${MCP_URL:-}" || die "Remote control needs an address like https://name/mcp with a host name of its own: ${MCP_URL:-} (change it in $CONF or run install.sh without --yes)"
      [ -n "${MCP_AUD_NEW:-}" ] && { printf '%s\n' "$MCP_AUD_NEW" | write_if_changed "$STATE/mcp-access-aud" 600 && ok "MCP AUD tag saved" || true; }
      APP_ENV+=("HERDR_APP_MCP_URL=$MCP_URL")
      [ -s "$STATE/mcp-access-aud" ] && APP_ENV+=("HERDR_APP_MCP_AUD_FILE=$STATE/mcp-access-aud")
      TODO+=("Remote control: add ${MCP_URL#https://} (without /mcp) to the tunnel with target http://$HOST:$PORT, an Access application with Managed OAuth and Dynamic Client Registration (redirect URIs https://claude.ai/api/mcp/auth_callback and https://claude.com/api/mcp/auth_callback), then check it in the app under Settings, Features, Remote control (MCP)")
      [ -s "$STATE/mcp-access-aud" ] || TODO+=("Remote control: enter the AUD tag of the second Access application in the app under Settings, Features, Remote control (MCP)")
    fi ;;
  *) APP_ENV+=("HERDR_APP_AUTH=none"); warn "No sign-in: anyone who reaches $ORIGIN controls your agents" ;;
esac
mkdir -p "$D" "$STATE/ctl"; chmod 700 "$D" "$STATE/ctl"
CF_ON=n
if [ "$ACCESS" = cloudflare ]; then
  [ -n "${CF_TUNNEL_NEW:-}" ] && { printf '%s' "$CF_TUNNEL_NEW" | write_if_changed "$D/cloudflared.token" 600 && ok "Tunnel token saved" || true; }
  if [ -s "$D/cloudflared.token" ]; then CF_ON=j; TODO+=("Cloudflare: add the public hostname ${ORIGIN#https://} with target http://$HOST:$PORT to the tunnel, if not done yet")
  else TODO+=("Cloudflare: set up a tunnel with target http://$HOST:$PORT or run install.sh again with a token"); fi
fi
if on VOICE; then
  [ -n "${GROQ_NEW:-}" ] && { printf '%s\n' "$GROQ_NEW" | write_if_changed "$STATE/groq.key" 600 && ok "Groq key saved" || true; }
  if [ -s "$STATE/groq.key" ]; then APP_ENV+=("HERDR_APP_GROQ_KEY_FILE=$STATE/groq.key"); else TODO+=("Enter the Groq key in the app: Settings, Voice input"); fi
fi
if on MAIL && [ -n "${SMTP_HOST:-}" ]; then
  sec=starttls; [ "$SMTP_PORT" = 465 ] && sec=tls; [ "$SMTP_PORT" = 25 ] && sec=none
fi
# Ports des Browsers auf dem Host (nur 127.0.0.1): Vorgabe 7684 und 9222, für eine zweite Installation auf demselben
# Rechner per POCKET_BROWSER_PORT und POCKET_CDP_PORT andere; ein späterer Lauf behält sie aus .env
BPORT=${POCKET_BROWSER_PORT:-$(envval BROWSER_PORT)}; BPORT=${BPORT:-7684}
CPORT=${POCKET_CDP_PORT:-$(envval CDP_PORT)}; CPORT=${CPORT:-9222}
valid_port "$BPORT" && valid_port "$CPORT" || die "POCKET_BROWSER_PORT and POCKET_CDP_PORT must be numbers"
on BROWSER_PREP && APP_ENV+=("HERDR_APP_BROWSER_UPSTREAM=http://127.0.0.1:$BPORT" "CDP_PORT=$CPORT")
on TELEGRAM && { [ -s "$STATE/telegram.key" ] || TODO+=("Telegram: create a bot with @BotFather, enter the token and group ID in the app (Settings, Telegram)"); }

# ---------- Alte Installation (systemd) ----------
# Vor jedem Container: sonst bindet die App den Port nicht, zwei herdr-Server teilen sich den Socket, und der
# Gesundheitscheck bekäme eine Antwort von der alten App
legacy_scan "$BROWSER_DIR"
if [ $LEGACY_CF = 1 ] && [ "$CF_ON" = j ]; then
  die "cloudflared already runs as a system service (old installation), two tunnel services would clash. Either disable the old one:
     sudo cloudflared service uninstall
   or keep running the tunnel that way: delete $D/cloudflared.token and run install.sh again (leave the tunnel token empty)"
fi
if [ ${#LEGACY_UNITS[@]} -gt 0 ] || [ $LEGACY_BROWSER = 1 ]; then
  echo
  echo "   An old installation (without Docker) is still running and in the way:"
  [ ${#LEGACY_UNITS[@]} -eq 0 ] || echo "   * user services: ${LEGACY_UNITS[*]} (they hold the app's port and herdr's socket)"
  [ $LEGACY_BROWSER = 0 ] || echo "   * container browser (holds ports 7684 and 9222; the profile with your sign-ins stays in $BROWSER_DIR)"
  echo "   To switch over they are stopped and disabled. Running agents of the old installation are ended."
  echo "   Your data in ~/.config/herdr-app stays and is taken over."
  if [ $MIGRATE = 1 ] || { [ $YES = 0 ] && confirm "Stop and disable the old installation now?"; }; then
    if [ ${#LEGACY_UNITS[@]} -gt 0 ]; then
      systemctl --user disable --now "${LEGACY_UNITS[@]}" >/dev/null 2>&1 || die "Could not stop the old services: systemctl --user disable --now ${LEGACY_UNITS[*]}"
      ok "Old services stopped and disabled: ${LEGACY_UNITS[*]}"
    fi
    if [ $LEGACY_BROWSER = 1 ]; then docker rm -f browser >/dev/null 2>&1 && ok "Old container browser removed (profile kept)" || die "Could not remove the container browser: docker rm -f browser"; fi
  else
    die "The old installation is still running. To switch over: bash $SRC/install.sh --migrate (stops and disables the old services)"
  fi
fi
[ $LEGACY_FW = 1 ] && warn "The firewall of the old installation (herdr-pocket-fw.service) is still enabled and applies to the old port. install.sh sets up no firewall; disable it with: sudo systemctl disable --now herdr-pocket-fw.service"

# ---------- Compose ----------
step "Docker"
SRCDIR=${POCKET_SRC:-$(envval POCKET_SRC)}
if [ -n "$SRCDIR" ]; then case "$SRCDIR" in "$PH"/*) ;; *) die "POCKET_SRC=$SRCDIR must be inside the home folder $PH (only that is visible in the container)" ;; esac; fi
DOCKER_AGENTS=${POCKET_DOCKER:-$(case "$(envval COMPOSE_FILE)" in *compose.docker.yaml*) echo 1 ;; *) echo 0 ;; esac)}
# absolute Pfade: Compose löst COMPOSE_FILE sonst relativ zum aktuellen Ordner auf
files="$D/compose.yaml"; [ -n "$SRCDIR" ] && files="$files:$D/compose.dev.yaml"; [ "$DOCKER_AGENTS" = 1 ] && files="$files:$D/compose.docker.yaml"
profiles=""; on BROWSER && profiles="browser"; [ "$CF_ON" = j ] && profiles="${profiles:+$profiles,}cloudflare"
[ "$CF_ON" = j ] && APP_ENV+=("HERDR_APP_TRUST_CF_IP=1")   # eigener Tunnel-Container: Adresse des Aufrufers aus cf-connecting-ip (Login-Bremse je Adresse)

if [ "${POCKET_PULL:-1}" = 1 ]; then
  docker pull -q "$IMAGE:$TAG" >/dev/null 2>&1 && ok "Image pulled ($IMAGE:$TAG)" || warn "Could not pull $IMAGE:$TAG, using the local one"
fi
[ -n "$(img_id "$IMAGE:$TAG")" ] || die "Image $IMAGE:$TAG is missing and could not be pulled"
# Compose-Dateien und ctl.sh aus dem Image, nicht aus dem Checkout: der liegt im Heimatordner, den die Agents ändern können,
# und ctl.sh läuft mit dem Docker-Socket. Nur ältere Images ohne diese Dateien nehmen den Checkout.
NEWF=$(mktemp -d "$D/.files.XXXXXX"); TMPDIRS+=("$NEWF")
if docker run --rm --pull never --network none --entrypoint tar "$IMAGE:$TAG" -C /opt/herdr-pocket/docker -cf - compose.yaml compose.dev.yaml compose.docker.yaml ctl.sh 2>/dev/null \
  | tar -xf - -C "$NEWF" 2>/dev/null && [ -s "$NEWF/compose.yaml" ] && [ -s "$NEWF/ctl.sh" ]; then
  FROM="the image"
elif [ -s "$SRC/docker/compose.yaml" ] && [ -s "$SRC/docker/ctl.sh" ]; then
  cp "$SRC/docker/compose.yaml" "$SRC/docker/compose.dev.yaml" "$SRC/docker/compose.docker.yaml" "$SRC/docker/ctl.sh" "$NEWF/"
  FROM="$SRC/docker"; warn "The image does not contain the compose files (older version), taking them from $SRC/docker"
else
  die "Compose files are missing in the image and in $SRC/docker (run install.sh from the repository folder)"
fi
CTL_NEW=n
for f in compose.yaml compose.dev.yaml compose.docker.yaml ctl.sh; do
  [ -s "$NEWF/$f" ] || continue
  if write_if_changed "$D/$f" 644 < "$NEWF/$f"; then ok "$f updated (from $FROM)"; [ "$f" = ctl.sh ] && CTL_NEW=j; fi
done
# Ordner, die Compose schreibgeschützt einhängt: anlegen, sonst legt Docker sie als root an
mkdir -p "$BROWSER_DIR/custom-services"
ENV_OLD=$(cat "$D/.env" "$D/app.env" 2>/dev/null || true)
{
  echo "# herdr-pocket: written by install.sh"
  echo "COMPOSE_PROJECT_NAME=$PROJECT"
  echo "COMPOSE_FILE=$files"
  echo "COMPOSE_PROFILES=$profiles"
  echo "POCKET_IMAGE=$IMAGE"
  echo "POCKET_TAG=$TAG"
  echo "POCKET_UID=$(id -u)"
  echo "POCKET_GID=$(id -g)"
  echo "POCKET_HOME=$PH"
  echo "POCKET_DIR=$D"
  echo "STATE_DIR=$STATE"
  echo "DOCKER_SOCK=$SOCK"
  echo "DOCKER_GID=$(stat -c %g "$SOCK")"
  echo "BROWSER_IMAGE=$BROWSER_IMAGE"
  echo "BROWSER_DIR=$BROWSER_DIR"
  echo "BROWSER_ORIGIN=$ORIGIN"
  echo "BROWSER_PORT=$BPORT"
  echo "BROWSER_MEM=$(browser_mem "${BROWSER_MEM:-}")m"
  echo "CDP_PORT=$CPORT"
  echo "TZ=$(detect_tz)"
  if [ -n "$SRCDIR" ]; then echo "POCKET_SRC=$SRCDIR"; fi
} | write_if_changed "$D/.env" 600 && ok ".env written" || ok ".env unchanged"
printf '%s\n' "${APP_ENV[@]}" | write_if_changed "$D/app.env" 600 && ok "app.env written" || ok "app.env unchanged"
ENV_CHANGED=n; [ "$ENV_OLD" = "$(cat "$D/.env" "$D/app.env" 2>/dev/null)" ] || ENV_CHANGED=j

if on BROWSER_PREP; then
  mkdir -p "$BROWSER_DIR/config/.config/google-chrome" "$BROWSER_DIR/custom-services"
  write_if_changed "$BROWSER_DIR/custom-services/cdp-forward" 755 <<'EOF' || true
#!/lsiopy/bin/python3
# DevTools-Port von Chrome (nur 127.0.0.1:9222 im Container) auf 0.0.0.0:9223 weiterreichen
import asyncio
async def pipe(r, w):
    try:
        while (d := await r.read(65536)):
            w.write(d); await w.drain()
    except Exception:
        pass
    finally:
        w.close()
async def handle(cr, cw):
    try:
        ur, uw = await asyncio.open_connection("127.0.0.1", 9222)
    except Exception:
        cw.close(); return
    await asyncio.gather(pipe(cr, uw), pipe(ur, cw))
async def main():
    srv = await asyncio.start_server(handle, "0.0.0.0", 9223)
    async with srv: await srv.serve_forever()
asyncio.run(main())
EOF
  on BROWSER && TODO+=("In the app's Browser tab, sign in once to the sites the agents should use")
fi

if [ "${POCKET_PULL:-1}" = 1 ]; then dc pull -q --ignore-pull-failures >/dev/null 2>&1 && ok "Other images pulled" || warn "Could not pull the other images, using the local ones"; fi

# Belegte Ports vor dem Start erkennen (die App hat das Netz des Hosts und scheiterte sonst erst zur Laufzeit)
running() { [ -n "$(dc ps -q --status running "$1" 2>/dev/null || true)" ]; }
if port_busy "$PORT" && ! running app; then
  die "Port $PORT is already in use. Who uses it: ss -ltnp 'sport = :$PORT'. Pick another port (bash install.sh) or stop that service"
fi
if on BROWSER && ! running browser; then
  for p in "$BPORT" "$CPORT"; do
    if port_busy "$p"; then die "Port $p for the browser is already in use (ss -ltnp 'sport = :$p'). Other ports: POCKET_BROWSER_PORT=… POCKET_CDP_PORT=… bash install.sh"; fi
  done
fi

# Einrichtung im Container (Claude Code, Integrationen, Regeln, MCP, features.json), danach Schlüssel der App
dc run --rm --no-deps -T -e POCKET_CONF_WINS=1 herdr setup || warn "Setup inside the container had errors, see the output above"
if [ -n "${APP_PW_NEW:-}" ]; then
  printf '%s\n' "$APP_PW_NEW" | dc run --rm --no-deps -T app shell -c 'cd "${POCKET_APP_DIR:-/opt/herdr-pocket}" && bun server/authcli.ts passwort' >/dev/null \
    && ok "App password set" || die "Could not set the password (at least 10 characters)"
elif [ "${LOGIN:-}" = password ] && [ ! -s "$STATE/auth.json" ]; then TODO+=("Set the app password: run bash install.sh again"); fi
if on MAIL && [ -n "${SMTP_HOST:-}" ]; then
  printf '{"host":%s,"port":%s,"security":"%s","user":%s,"from":%s}\n' "$(json_str "$SMTP_HOST")" "$((10#$SMTP_PORT))" "$sec" "$(json_str "${SMTP_USER:-}")" "$(json_str "$SMTP_FROM")" \
    | write_if_changed "$STATE/smtp.json" 600 && ok "E-mail: sending through $SMTP_HOST:$SMTP_PORT" || true
  [ -n "${SMTP_PASS_NEW:-}" ] && { printf '%s' "$SMTP_PASS_NEW" | write_if_changed "$STATE/smtp-pass" 600 && ok "Mail password saved" || true; }
fi
if [ -n "${AI_BASE:-}" ] && [ -n "${AI_MODEL:-}" ]; then
  printf '{"provider":"openai","baseUrl":%s,"model":%s}\n' "$(json_str "${AI_BASE%/}")" "$(json_str "$AI_MODEL")" | write_if_changed "$STATE/ai.json" 600 && ok "Background AI: $AI_MODEL" || true
fi
[ -n "${AI_KEY_NEW:-}" ] && { printf '%s' "$AI_KEY_NEW" | write_if_changed "$STATE/ai-key" 600 && ok "Background AI key saved" || true; }

# Starten. herdr nur neu anlegen, wenn sich das Image geändert hat: sonst laufen die Sitzungen der Agents weiter.
NEW_ID=$(img_id "$IMAGE:$TAG")
HERDR_C=$(dc ps -q --status running herdr 2>/dev/null | head -1 || true)
OLD_HERDR_ID=$(ctr_img "$HERDR_C"); OLD_APP_ID=$(ctr_img "$(cid app)")
KEEP_HERDR=n
if [ -n "$HERDR_C" ]; then
  if [ "$OLD_HERDR_ID" = "$NEW_ID" ]; then
    KEEP_HERDR=j
    [ "$ENV_CHANGED" = j ] && TODO+=("Changed settings apply to the agents only after restarting them (app, Settings)")
  else
    echo "   New image for herdr: herdr restarts, running agents will be ended."
    if [ $YES = 1 ]; then echo "   (--yes: herdr restarts now)"
    elif ! confirm "Restart herdr with the new image now?"; then
      KEEP_HERDR=j; TODO+=("Restart the agents (app, Settings) so herdr gets the new image")
    fi
  fi
fi
# Für Rückgriff und Aufräumen: das bisherige Image heißt danach <image>:previous
PREV_ID=$OLD_APP_ID; [ -n "$PREV_ID" ] || PREV_ID=$OLD_HERDR_ID
if [ -n "$PREV_ID" ] && [ "$PREV_ID" != "$NEW_ID" ]; then docker tag "$PREV_ID" "$IMAGE:previous" >/dev/null 2>&1 || true; fi
# Chrome vorab laden, mit Pausen und weiteren Versuchen: die Registry bremst gelegentlich (toomanyrequests).
# Klappt es gar nicht, versucht es "up" unten noch einmal und zeigt den Fehler
if on BROWSER && ! docker image inspect "$BROWSER_IMAGE" >/dev/null 2>&1; then
  for w in 5 15 30 end; do
    docker pull -q "$BROWSER_IMAGE" >/dev/null 2>&1 && break
    [ "$w" = end ] || { echo "   Chrome download failed, trying again in ${w}s"; sleep "$w"; }
  done
fi
upout() { local out; out=$("$@" 2>&1) || { printf '%s\n' "$out" | tail -20 | sed 's/^/   | /'; die "Start failed: docker compose -p $PROJECT --project-directory $D up -d"; }; }
if [ "$KEEP_HERDR" = j ]; then
  upout dc up -d --no-recreate herdr
  mapfile -t others < <(dc config --services 2>/dev/null | grep -vx herdr || true)
  [ ${#others[@]} -eq 0 ] || upout dc up -d --no-deps --remove-orphans "${others[@]}"
else
  upout dc up -d --remove-orphans
fi
ok "Services running (project $PROJECT)"
dc restart app >/dev/null 2>&1 || true
[ "$CTL_NEW" = j ] && { dc restart ctl >/dev/null 2>&1 && ok "Control service started with the new ctl.sh" || warn "Could not restart the control service"; }

# Gesund heißt: der App-Container läuft, und /api/health antwortet mit dem Commit seines Images (nicht ein alter Prozess auf dem Port)
app_ok() {
  local c body want
  c=$(cid app); [ -n "$c" ] || return 1
  [ "$(docker inspect -f '{{.State.Status}}' "$c" 2>/dev/null)" = running ] || return 1
  body=$(curl -fsS -m 2 "http://$HOST:$PORT/api/health" 2>/dev/null) || return 1
  want=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$c" 2>/dev/null | sed -n 's/^HERDR_POCKET_COMMIT=//p')
  [ -z "$want" ] || [[ "$body" == *"\"commit\":\"$want\""* ]]
}
APP_UP=n
for _ in $(seq 1 60); do if app_ok; then APP_UP=j; break; fi; sleep 1; done
if [ "$APP_UP" = j ]; then ok "App answers on http://$HOST:$PORT/api/health"
else
  warn "App does not answer (or another process answers on port $PORT). Last lines of the log:"
  dc logs --tail 20 app 2>&1 | sed 's/^/   | /' || true
fi
# Alte Images aufräumen: behalten werden das neue, das vorige und die, mit denen app und herdr gerade laufen
if [ "$APP_UP" = j ] && [ "${POCKET_PRUNE:-1}" = 1 ]; then
  keep=" "
  for i in "$NEW_ID" "$PREV_ID" "$(ctr_img "$(cid herdr)")" "$(ctr_img "$(cid app)")"; do i=${i#sha256:}; [ -n "$i" ] && keep="$keep${i:0:12} "; done
  n=0
  while read -r ref iid; do
    iid=${iid#sha256:}
    case "$keep" in *" ${iid:0:12} "*) continue ;; esac
    case "$ref" in *:'<none>') ref=$iid ;; esac
    docker image rm "$ref" >/dev/null 2>&1 && n=$((n + 1))
  done < <(docker image ls --format '{{.Repository}}:{{.Tag}} {{.ID}}' "$IMAGE" 2>/dev/null || true)
  [ $n = 0 ] || ok "$n old image(s) deleted"
fi
on AG_CLAUDE && [ ! -s "$PH/.claude/.credentials.json" ] && TODO+=("Sign in to Claude: open a shell in the app, start claude and run /login")
on AG_CODEX && [ ! -s "$PH/.codex/auth.json" ] && TODO+=("Sign in to Codex: open a shell in the app and run codex login --device-auth")
on AG_AGY && [ ! -s "$PH/.gemini/antigravity-cli/antigravity-oauth-token" ] && TODO+=("Sign in to Antigravity: in the app open Settings, Setup wizard and sign in with Google")

# ---------- Zusammenfassung ----------
step "Done"
echo "   Open: $ORIGIN"
[ ${#NOTES[@]} -gt 0 ] && { echo; echo "   Notes:"; for n in "${NOTES[@]}"; do echo "   - $n"; done; }
if [ ${#TODO[@]} -gt 0 ]; then echo; echo "   Still to do:"; i=1; for t in "${TODO[@]}"; do echo "   $i. $t"; i=$((i+1)); done; fi
echo
echo "   Run again to add or remove components: bash $SRC/install.sh"
echo "   Check: bash $SRC/install.sh --doctor"
