#!/usr/bin/env bash
# Einrichtung im Container, bei jedem Start von herdr: was der alte Installer am Benutzer eingerichtet hat
# (Claude Code, Antigravity, herdr-Integrationen, Gemini-Vorgaben, Regeln in den Anweisungsdateien, Browser-MCP je Agent, Abo-Anzeige, Tipps,
# features.json). Grundlage: $STATE/install.conf (schreibt install.sh auf dem Host). Idempotent: ein zweiter Lauf
# ändert nichts. Markierungen wie beim alten Installer, damit bestehende Installationen ohne Doppelungen übernommen werden.
set -uo pipefail
APP=${POCKET_APP_DIR:-/opt/herdr-pocket}
STATE="${HERDR_APP_STATE:-$HOME/.config/herdr-app}"
CONF="$STATE/install.conf"
PLAYWRIGHT_MCP="${PLAYWRIGHT_MCP:-0.0.84}"
ok() { echo "ok    $*"; }
warn() { echo "WARN  $*" >&2; }
on() { [ "${!1:-n}" = j ]; }
have() { command -v "$1" >/dev/null 2>&1; }
TODO=()

mkdir -p "$STATE"; chmod 700 "$STATE"
[ -f "$CONF" ] || { warn "$CONF is missing, nothing to set up (run install.sh on the host)"; exit 0; }
# install.conf nie als Shell-Code ausführen: nur bekannte Schlüssel mit gültigem Wert (dieselbe Liste wie in install.sh)
CONF_KEYS="AG_CLAUDE AG_CODEX AG_GEMINI AG_AGY AG_OPENCODE LOCAL_MODEL ACCESS LOGIN PROJECTS PORT HOST ORIGIN PREVIEW ZONE CF_TEAM CF_EMAIL BROWSER VOICE TELEGRAM MAIL ANSWERS TIPS AGENT_TIPS USAGE GH SEARCH AI_BASE AI_MODEL SMTP_HOST SMTP_PORT SMTP_FROM SMTP_USER BROWSER_MEM"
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
conf_valid() {
  case "$1" in
    AG_*|BROWSER|VOICE|TELEGRAM|MAIL|ANSWERS|TIPS|AGENT_TIPS|USAGE|GH|SEARCH) case "$2" in j|n|'') return 0 ;; esac; return 1 ;;
    ACCESS) case "$2" in cloudflare|vpn|local|lokal|'') return 0 ;; esac; return 1 ;;
    LOGIN) case "$2" in password|passwort|access|none|keine|'') return 0 ;; esac; return 1 ;;
    PORT|SMTP_PORT) case "$2" in *[!0-9]*) return 1 ;; esac; return 0 ;;
    BROWSER_MEM) case "$2" in '') return 0 ;; *[!0-9]*) return 1 ;; esac; [ "${#2}" -le 6 ] && [ "$((10#$2))" -ge 256 ] ;;
    *) case "$2" in *[[:cntrl:]]*) return 1 ;; esac; return 0 ;;
  esac
}
parse_conf() {
  local line k v
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|\#*) continue ;; esac
    k=${line%%=*}; [ "$k" != "$line" ] || continue
    case " $CONF_KEYS " in *" $k "*) ;; *) continue ;; esac
    if v=$(conf_unquote "${line#*=}") && conf_valid "$k" "$v"; then printf -v "$k" '%s' "$v"; else warn "install.conf: invalid value for $k skipped"; fi
  done < "$1"
}
parse_conf "$CONF"
# Was in der App unter Einstellungen, Funktionen umgeschaltet wurde, gilt beim Start von herdr. Läuft die Einrichtung
# aus install.sh (POCKET_CONF_WINS=1), gelten die Antworten im Assistenten, die dort die App-Schalter als Vorgabe hatten.
if [ -s "$STATE/features.json" ] && [ "${POCKET_CONF_WINS:-}" != 1 ]; then
  fj() { jq -r "$1" "$STATE/features.json" 2>/dev/null; }
  yn() { case "$1" in true) echo j ;; false) echo n ;; *) echo "$2" ;; esac; }
  if [ "$(fj '.kinds | type')" = array ]; then
    for k in claude codex gemini agy opencode; do v=n; [ "$(fj ".kinds | index(\"$k\") != null")" = true ] && v=j; printf -v "AG_${k^^}" '%s' "$v"; done
  fi
  [ "$(fj '.localModel | type')" = string ] && LOCAL_MODEL=$(fj .localModel)
  TELEGRAM=$(yn "$(fj .telegram)" "${TELEGRAM:-}"); MAIL=$(yn "$(fj .mail)" "${MAIL:-}")
  SEARCH=$(yn "$(fj .search)" "${SEARCH:-}"); GH=$(yn "$(fj .gh)" "${GH:-}"); AGENT_TIPS=$(yn "$(fj .agentTips)" "${AGENT_TIPS:-}")
  # Browser für die Agents: schaltet die App (Einrichtungsassistent, Einstellungen) samt Container
  BROWSER=$(yn "$(fj .browser)" "${BROWSER:-}")
fi
PREV_USAGE=${USAGE:-n}; PREV_TIPS=${TIPS:-n}
on AG_CLAUDE || on AG_CODEX || on AG_GEMINI || on AG_AGY || on AG_OPENCODE || { warn "no agent chosen"; AG_CLAUDE=j; }

# ---------- Agents ----------
if on AG_CLAUDE && [ ! -x "$HOME/.local/bin/claude" ]; then
  curl -fsSL --connect-timeout 20 -m 120 https://claude.ai/install.sh | timeout 600 bash >/dev/null 2>&1 && ok "Claude Code installed" || warn "Could not install Claude Code"
fi
# Antigravity CLI (Google): eigenes Installationsskript, legt agy nach ~/.local/bin und aktualisiert sich danach selbst
if on AG_AGY && [ ! -x "$HOME/.local/bin/agy" ] && ! have agy; then
  curl -fsSL --connect-timeout 20 -m 120 https://antigravity.google/cli/install.sh | timeout 900 bash >/dev/null 2>&1 && ok "Antigravity CLI installed" || warn "Could not install the Antigravity CLI"
fi
# Integrationen nur, wenn sie nicht schon aktuell sind (eine Neuinstallation schreibt die Codex-Hooks neu, die dann wieder Vertrauen brauchen)
# herdr richtet eine Integration nur ein, wenn der Konfigurationsordner des Agents schon da ist
on AG_CLAUDE && mkdir -p "$HOME/.claude"; on AG_CODEX && mkdir -p "${CODEX_HOME:-$HOME/.codex}"; on AG_OPENCODE && mkdir -p "$HOME/.config/opencode"
# Gemini braucht keine Integration: herdr erkennt es am Bildschirm, die Sitzung ordnet die App selbst zu
on AG_GEMINI && { mkdir -p "$HOME/.gemini"; chmod 700 "$HOME/.gemini"; }
# Antigravity: herdrs Integration meldet die Unterhaltung (Fortsetzen, Verlauf), den Status liest herdr vom Bildschirm
on AG_AGY && { mkdir -p "$HOME/.gemini/config"; chmod 700 "$HOME/.gemini"; }
ist=$(herdr integration status 2>/dev/null || true)
for k in claude codex opencode antigravity-cli; do
  v="AG_${k^^}"; [ "$k" = antigravity-cli ] && v=AG_AGY; on "$v" || continue
  if printf '%s\n' "$ist" | grep -q "^$k: current"; then ok "herdr integration $k up to date"
  else herdr integration install "$k" >/dev/null 2>&1 && ok "herdr integration $k" || warn "herdr integration install $k failed"; fi
done
on AG_CLAUDE && { [ -s "$HOME/.claude/.credentials.json" ] || TODO+=("Sign in to Claude: start claude in the app's terminal and run /login"); }
on AG_CODEX && { [ -s "$HOME/.codex/auth.json" ] || TODO+=("Sign in to Codex: run codex login --device-auth in the app's terminal"); }
on AG_GEMINI && { [ -s "$HOME/.gemini/oauth_creds.json" ] || TODO+=("Sign in to Gemini: in the app open Settings, Setup wizard and sign in with Google"); }
on AG_AGY && { [ -s "$HOME/.gemini/antigravity-cli/antigravity-oauth-token" ] || TODO+=("Sign in to Antigravity: in the app open Settings, Setup wizard and sign in with Google"); }

# ---------- Regeln in den Anweisungsdateien ----------
md_block() { # md_block name quelle|"" [ziel] : markierten Block setzen oder entfernen
  local name=$1 src=$2 f="${3:-$HOME/.claude/CLAUDE.md}" s="<!-- herdr-pocket:$1:start -->" e="<!-- herdr-pocket:$1:end -->" tmp
  [ -z "$src" ] && ! grep -qsF "$s" "$f" && return 1
  if [ -n "$src" ] && [ -f "$f" ] && [ "$(awk -v s="$s" -v e="$e" '$0==e{skip=0} skip{print} $0==s{skip=1}' "$f")" = "$(cat "$src")" ]; then return 1; fi
  mkdir -p "$(dirname "$f")"; touch "$f"; tmp=$(mktemp)
  awk -v s="$s" -v e="$e" '$0==s{skip=1} !skip{print} $0==e{skip=0}' "$f" > "$tmp"
  sed -i -e :a -e '/^\n*$/{$d;N;ba' -e '}' "$tmp"
  if [ -n "$src" ]; then { [ -s "$tmp" ] && echo; echo "$s"; cat "$src"; echo "$e"; } >> "$tmp"; fi
  if cmp -s "$tmp" "$f"; then rm -f "$tmp"; return 1; fi
  cp "$f" "$f.bak-herdr-pocket"; cat "$tmp" > "$f"; rm -f "$tmp"; return 0
}
rule_file() { case $1 in claude) echo "$HOME/.claude/CLAUDE.md" ;; codex) echo "${CODEX_HOME:-$HOME/.codex}/AGENTS.md" ;; gemini) echo "$HOME/.gemini/GEMINI.md" ;; opencode) echo "$HOME/.config/opencode/AGENTS.md" ;; esac; }
rules() { # rules name quelle|"" j|n
  local name=$1 src=$2 want=$3 a f v
  for a in claude codex gemini opencode; do
    f=$(rule_file $a); v="AG_${a^^}"
    # Gemini und Antigravity lesen beide ~/.gemini/GEMINI.md
    if [ "$want" = j ] && { on "$v" || { [ "$a" = gemini ] && on AG_AGY; }; }; then
      if [ "$name" = antworten ] && [ -f "$f" ] && ! grep -q "herdr-pocket:antworten:start" "$f" && grep -qE '```(answers|antworten)' "$f"; then ok "$name rule already added by hand in $f"; continue; fi
      md_block "$name" "$src" "$f" && ok "$name rule in $f" || ok "$name rule up to date in $f"
    else
      md_block "$name" "" "$f" && ok "$name rule removed from $f" || true
    fi
  done
}
rules antworten "$APP/install/claude-md/antworten.md" "${ANSWERS:-n}"
rules browser "$APP/install/claude-md/browser.md" "${BROWSER:-n}"

# ---------- Abo-Anzeige und Tipps (Claude) ----------
SL_CMD="sh $APP/bin/usage-statusline.sh"
SETTINGS="$HOME/.claude/settings.json"
jq_set() { local f=$1; shift; local new; new=$(jq "$@" "$f") || return 1; [ "$new" = "$(jq . "$f")" ] && return 1; cp "$f" "$f.bak-herdr-pocket"; printf '%s\n' "$new" > "$f"; }
if on USAGE && on AG_CLAUDE; then
  mkdir -p "$HOME/.claude"; [ -s "$SETTINGS" ] || echo '{}' > "$SETTINGS"
  cur=$(jq -r '.statusLine.command // empty' "$SETTINGS")
  if [ "$cur" = "$SL_CMD" ]; then ok "Status line up to date"
  elif printf '%s' "$cur" | grep -q usage-statusline.sh; then ok "Status line from another folder, kept"
  elif [ -n "$cur" ]; then warn "A status line already exists ($cur), not overwritten"
  else jq_set "$SETTINGS" --arg c "$SL_CMD" '.statusLine = {type: "command", command: $c}' && ok "Status line added"; fi
elif [ "$PREV_USAGE" = j ] && [ -s "$SETTINGS" ] && [ "$(jq -r '.statusLine.command // empty' "$SETTINGS")" = "$SL_CMD" ]; then
  jq_set "$SETTINGS" 'del(.statusLine)' && ok "Status line removed"
fi
TIPS_PLUGIN="cc-plugin-you-should-know@builtin"
if on AG_CLAUDE && { on TIPS || [ "$PREV_TIPS" = j ]; }; then
  mkdir -p "$HOME/.claude"; [ -s "$SETTINGS" ] || echo '{}' > "$SETTINGS"
  want=false; on TIPS && want=true
  jq_set "$SETTINGS" --arg p "$TIPS_PLUGIN" --argjson v "$want" '.enabledPlugins[$p] = $v' && ok "Tips plugin: $want" || ok "Tips plugin up to date ($want)"
fi

# ---------- Browser-MCP je Agent ----------
MCP_PKG="@playwright/mcp@$PLAYWRIGHT_MCP"
# DevTools-Port des eigenen Chrome auf dem Host (app.env, Vorgabe 9222); eine zweite Installation auf demselben Rechner hat einen anderen
CDP="${CDP_PORT:-9222}"; case "$CDP" in ''|*[!0-9]*) warn "CDP_PORT is not a number, using 9222"; CDP=9222 ;; esac
MCP_ARGS=(-y "$MCP_PKG" --cdp-endpoint "http://127.0.0.1:$CDP" --output-dir "$HOME/.cache/playwright-mcp")
toml_block() { # toml_block datei inhalt|"" [name]
  local f=$1 body=$2 s="# herdr-pocket:${3:-browser}:start" e="# herdr-pocket:${3:-browser}:end" tmp
  [ -z "$body" ] && ! grep -qsF "$s" "$f" && return 1
  if [ -n "$body" ] && [ -f "$f" ] && [ "$(awk -v s="$s" -v e="$e" '$0==e{skip=0} skip{print} $0==s{skip=1}' "$f")" = "$body" ]; then return 1; fi
  mkdir -p "$(dirname "$f")"; touch "$f"; tmp=$(mktemp)
  awk -v s="$s" -v e="$e" '$0==s{skip=1} !skip{print} $0==e{skip=0}' "$f" > "$tmp"
  sed -i -e :a -e '/^\n*$/{$d;N;ba' -e '}' "$tmp"
  [ -n "$body" ] && { [ -s "$tmp" ] && echo; echo "$s"; printf '%s\n' "$body"; echo "$e"; } >> "$tmp"
  if cmp -s "$tmp" "$f"; then rm -f "$tmp"; return 1; fi
  cp "$f" "$f.bak-herdr-pocket"; cat "$tmp" > "$f"; rm -f "$tmp"; return 0
}
# ~/.gemini/settings.json anlegen bzw. prüfen: nur reines JSON wird angefasst (Gemini erlaubt Kommentare, jq nicht)
gemini_json() {
  local f=$1
  mkdir -p "$(dirname "$f")"; [ -s "$f" ] || echo '{}' > "$f"
  jq -e 'type == "object"' "$f" >/dev/null 2>&1 && return 0
  warn "Gemini: $f is not plain JSON, please add the settings by hand"; return 1
}
# claude mcp add --scope user <name> …: mit einem zweiten Versuch (beim allerersten Aufruf richtet Claude Code sich erst ein); die Fehlermeldung landet im Log
claude_mcp_add() {
  local out
  out=$(claude mcp add "$@" 2>&1) && return 0
  # Hat der erste Versuch trotz Fehlercode eingetragen, scheitert der zweite mit "already exists": dann ist alles gut
  claude mcp get "$3" >/dev/null 2>&1 && return 0
  sleep 2; out=$(claude mcp add "$@" 2>&1) && return 0
  claude mcp get "$3" >/dev/null 2>&1 && return 0
  printf '%s\n' "$out" | tail -3 | sed 's/^/      /' >&2; return 1
}
mcp_browser() { # on|off
  local mode=$1 f cur args new
  if have claude; then
    if [ "$mode" = on ] && on AG_CLAUDE; then
      cur=$(claude mcp get browser 2>/dev/null || true)
      if printf '%s' "$cur" | grep -qF "$MCP_PKG" && printf '%s' "$cur" | grep -qF "http://127.0.0.1:$CDP "; then ok "Claude: MCP server browser up to date"
      elif [ -n "$cur" ] && printf '%s' "$cur" | grep -q "Command:" && ! printf '%s' "$cur" | grep -qF "$HOME/.cache/playwright-mcp"; then warn "Claude: own MCP server browser exists, left unchanged"
      else
        claude mcp remove --scope user browser >/dev/null 2>&1 || true
        mkdir -p "$HOME/.cache/playwright-mcp"
        claude_mcp_add --scope user browser -- npx "${MCP_ARGS[@]}" && ok "Claude: MCP server browser added" || warn "Claude: MCP server browser could not be added"
      fi
    elif claude mcp get browser 2>/dev/null | grep -qF "$HOME/.cache/playwright-mcp"; then
      claude mcp remove --scope user browser >/dev/null 2>&1 && ok "Claude: MCP server browser removed" || true
    fi
  fi
  f="${CODEX_HOME:-$HOME/.codex}/config.toml"
  if [ "$mode" = on ] && on AG_CODEX; then
    if [ -f "$f" ] && grep -q '^\[mcp_servers\.browser\]' "$f" && ! grep -q '# herdr-pocket:browser:start' "$f"; then warn "Codex: own entry [mcp_servers.browser], left unchanged"
    else
      args=$(printf '"%s", ' "${MCP_ARGS[@]}"); args="[${args%, }]"
      toml_block "$f" "$(printf '[mcp_servers.browser]\ncommand = "npx"\nargs = %s' "$args")" && ok "Codex: MCP server browser added" || ok "Codex: MCP server browser up to date"
    fi
  else toml_block "$f" "" && ok "Codex: MCP server browser removed" || true; fi
  f="$HOME/.gemini/settings.json"
  if [ "$mode" = on ] && on AG_GEMINI; then
    gemini_json "$f" || return 0
    if jq -e '.mcpServers.browser' "$f" >/dev/null 2>&1 && ! jq -e --arg o "$HOME/.cache/playwright-mcp" '.mcpServers.browser.args | index($o)' "$f" >/dev/null 2>&1; then warn "Gemini: own MCP server browser exists, left unchanged"
    else jq_set "$f" --argjson a "$(printf '%s\n' "${MCP_ARGS[@]}" | jq -R . | jq -s .)" '.mcpServers.browser = {command: "npx", args: $a}' && ok "Gemini: MCP server browser added" || ok "Gemini: MCP server browser up to date"; fi
  elif [ -s "$f" ] && jq -e --arg o "$HOME/.cache/playwright-mcp" '.mcpServers.browser.args | index($o)' "$f" >/dev/null 2>&1; then
    jq_set "$f" 'del(.mcpServers.browser) | if (.mcpServers // {}) == {} then del(.mcpServers) else . end' && ok "Gemini: MCP server browser removed"
  fi
  f="$HOME/.gemini/config/mcp_config.json"
  if [ "$mode" = on ] && on AG_AGY; then
    mkdir -p "$(dirname "$f")"; [ -s "$f" ] || echo '{"mcpServers": {}}' > "$f"
    if ! jq -e . "$f" >/dev/null 2>&1; then warn "Antigravity: $f is not plain JSON, please add the MCP server browser by hand"
    elif jq -e '.mcpServers.browser' "$f" >/dev/null 2>&1 && ! jq -e --arg o "$HOME/.cache/playwright-mcp" '.mcpServers.browser.args | index($o)' "$f" >/dev/null 2>&1; then warn "Antigravity: own MCP server browser exists, left unchanged"
    else jq_set "$f" --argjson a "$(printf '%s\n' "${MCP_ARGS[@]}" | jq -R . | jq -s .)" '.mcpServers.browser = {command: "npx", args: $a, disabled: false}' && ok "Antigravity: MCP server browser added" || ok "Antigravity: MCP server browser up to date"; fi
  elif [ -s "$f" ] && jq -e --arg o "$HOME/.cache/playwright-mcp" '.mcpServers.browser.args | index($o)' "$f" >/dev/null 2>&1; then
    jq_set "$f" 'del(.mcpServers.browser)' && ok "Antigravity: MCP server browser removed"
  fi
  f="$HOME/.config/opencode/opencode.json"
  if [ "$mode" = on ] && on AG_OPENCODE; then
    mkdir -p "$(dirname "$f")"; [ -s "$f" ] || echo '{"$schema": "https://opencode.ai/config.json"}' > "$f"
    if ! jq -e . "$f" >/dev/null 2>&1; then warn "opencode: $f is not plain JSON, please add the MCP server browser by hand"
    else jq_set "$f" --argjson c "$(printf '%s\n' npx "${MCP_ARGS[@]}" | jq -R . | jq -s .)" '.mcp.browser = {type: "local", command: $c, enabled: true}' && ok "opencode: MCP server browser added" || ok "opencode: MCP server browser up to date"; fi
  elif [ -s "$f" ] && jq -e --arg o "$HOME/.cache/playwright-mcp" '.mcp.browser.command | index($o)' "$f" >/dev/null 2>&1; then
    jq_set "$f" 'del(.mcp.browser)' && ok "opencode: MCP server browser removed"
  fi
}
if on BROWSER; then mcp_browser on; else mcp_browser off; fi

# ---------- MCP-Server herdr (Push aufs Handy, andere Agents sehen) ----------
# Läuft mit bun aus dem Image und spricht mit der App auf diesem Rechner (Token in agent-token im Zustandsordner)
APP_HOST="${HOST:-127.0.0.1}"; case "$APP_HOST" in ""|0.0.0.0|::|"[::]") APP_HOST=127.0.0.1 ;; esac
APP_URL="http://$APP_HOST:${PORT:-7683}"
HMCP="/opt/herdr-pocket/bin/herdr-mcp.ts"
mcp_herdr() {
  local f cur
  [ -f "$HMCP" ] || { warn "MCP server herdr is missing in the image ($HMCP)"; return 0; }
  if have claude && on AG_CLAUDE; then
    cur=$(claude mcp get herdr 2>/dev/null || true)
    if printf '%s' "$cur" | grep -qF "$HMCP" && printf '%s' "$cur" | grep -qF "HERDR_APP_URL=$APP_URL"; then ok "Claude: MCP server herdr up to date"
    elif [ -n "$cur" ] && ! printf '%s' "$cur" | grep -qF "$HMCP"; then warn "Claude: own MCP server herdr exists, left unchanged"
    else
      claude mcp remove --scope user herdr >/dev/null 2>&1 || true
      claude_mcp_add --scope user herdr -e "HERDR_APP_URL=$APP_URL" -e "HERDR_APP_STATE=$STATE" -- bun "$HMCP" && ok "Claude: MCP server herdr added" || warn "Claude: MCP server herdr could not be added"
    fi
  fi
  f="${CODEX_HOME:-$HOME/.codex}/config.toml"
  if on AG_CODEX; then
    if [ -f "$f" ] && grep -q '^\[mcp_servers\.herdr\]' "$f" && ! grep -q '# herdr-pocket:herdr:start' "$f"; then warn "Codex: own entry [mcp_servers.herdr], left unchanged"
    else toml_block "$f" "$(printf '[mcp_servers.herdr]\ncommand = "bun"\nargs = ["%s"]\nenv = { HERDR_APP_URL = "%s", HERDR_APP_STATE = "%s" }' "$HMCP" "$APP_URL" "$STATE")" herdr && ok "Codex: MCP server herdr added" || ok "Codex: MCP server herdr up to date"; fi
  else toml_block "$f" "" herdr && ok "Codex: MCP server herdr removed" || true; fi
  f="$HOME/.gemini/settings.json"
  if on AG_GEMINI && gemini_json "$f"; then
    if jq -e '.mcpServers.herdr' "$f" >/dev/null 2>&1 && ! jq -e --arg m "$HMCP" '.mcpServers.herdr.args | index($m)' "$f" >/dev/null 2>&1; then warn "Gemini: own MCP server herdr exists, left unchanged"
    else jq_set "$f" --arg m "$HMCP" --arg u "$APP_URL" --arg s "$STATE" '.mcpServers.herdr = {command: "bun", args: [$m], env: {HERDR_APP_URL: $u, HERDR_APP_STATE: $s}}' && ok "Gemini: MCP server herdr added" || ok "Gemini: MCP server herdr up to date"; fi
  fi
  f="$HOME/.gemini/config/mcp_config.json"
  if on AG_AGY; then
    mkdir -p "$(dirname "$f")"; [ -s "$f" ] || echo '{"mcpServers": {}}' > "$f"
    if ! jq -e . "$f" >/dev/null 2>&1; then warn "Antigravity: $f is not plain JSON, please add the MCP server herdr by hand"
    elif jq -e '.mcpServers.herdr' "$f" >/dev/null 2>&1 && ! jq -e --arg m "$HMCP" '.mcpServers.herdr.args | index($m)' "$f" >/dev/null 2>&1; then warn "Antigravity: own MCP server herdr exists, left unchanged"
    else jq_set "$f" --arg m "$HMCP" --arg u "$APP_URL" --arg s "$STATE" '.mcpServers.herdr = {command: "bun", args: [$m], env: {HERDR_APP_URL: $u, HERDR_APP_STATE: $s}, disabled: false}' && ok "Antigravity: MCP server herdr added" || ok "Antigravity: MCP server herdr up to date"; fi
  fi
  f="$HOME/.config/opencode/opencode.json"
  if on AG_OPENCODE; then
    mkdir -p "$(dirname "$f")"; [ -s "$f" ] || echo '{"$schema": "https://opencode.ai/config.json"}' > "$f"
    if ! jq -e . "$f" >/dev/null 2>&1; then warn "opencode: $f is not plain JSON, please add the MCP server herdr by hand"
    else jq_set "$f" --arg m "$HMCP" --arg u "$APP_URL" --arg s "$STATE" '.mcp.herdr = {type: "local", command: ["bun", $m], environment: {HERDR_APP_URL: $u, HERDR_APP_STATE: $s}, enabled: true}' && ok "opencode: MCP server herdr added" || ok "opencode: MCP server herdr up to date"; fi
  fi
}
mcp_herdr

# ---------- Gemini: Anmeldung mit Google vorwählen ----------
# Ohne gewählte Art fragt Gemini beim ersten Start in einem Menü danach. Die App meldet über "Login with Google" an
# (Einrichtungsassistent); eine schon gewählte Art (API-Schlüssel, Vertex AI) bleibt.
if on AG_GEMINI && gemini_json "$HOME/.gemini/settings.json"; then
  jq_set "$HOME/.gemini/settings.json" 'if (.security.auth.selectedType // "") == "" then .security.auth.selectedType = "oauth-personal" else . end' \
    && ok "Gemini: sign-in with Google preselected" || ok "Gemini: sign-in method up to date"
  chmod 600 "$HOME/.gemini/settings.json" 2>/dev/null || true
fi

# ---------- opencode: eigene API als Anbieter "herdr" ----------
# Ist eine eigene API eingerichtet (AI_BASE, AI_MODEL aus dem Assistenten), bekommt opencode sie als Anbieter. Der Schlüssel
# bleibt in $STATE/ai-key (600); opencode liest ihn beim Start per {file:}. Das Standardmodell nur setzen, wenn keins gewählt ist.
opencode_provider() {
  local f="$HOME/.config/opencode/opencode.json"
  if on AG_OPENCODE && [ -n "${AI_BASE:-}" ] && [ -n "${AI_MODEL:-}" ]; then
    mkdir -p "$(dirname "$f")"; [ -s "$f" ] || echo '{"$schema": "https://opencode.ai/config.json"}' > "$f"
    if ! jq -e . "$f" >/dev/null 2>&1; then warn "opencode: $f is not plain JSON, please add the provider by hand"; return 0; fi
    local key=""; [ -s "$STATE/ai-key" ] && key="{file:$STATE/ai-key}"
    jq_set "$f" --arg b "${AI_BASE%/}" --arg m "$AI_MODEL" --arg n "${LOCAL_MODEL:-$AI_MODEL}" --arg k "$key" '
      .provider.herdr = {npm: "@ai-sdk/openai-compatible", name: "herdr-pocket (own API)",
        options: ({baseURL: $b} + (if $k != "" then {apiKey: $k} else {} end)), models: {($m): {name: $n}}}
      | if (.model // "") == "" then .model = "herdr/" + $m else . end' \
      && ok "opencode: provider $AI_MODEL added" || ok "opencode: provider up to date"
  elif [ -f "$f" ] && jq -e '.provider.herdr' "$f" >/dev/null 2>&1; then
    jq_set "$f" 'del(.provider.herdr) | if (.provider // {}) == {} then del(.provider) else . end
      | if ((.model // "") | startswith("herdr/")) then del(.model) else . end' && ok "opencode: provider herdr removed"
  fi
}
opencode_provider

# ---------- GitHub CLI ----------
on GH && { gh auth status >/dev/null 2>&1 && ok "gh signed in" || TODO+=("Sign in to GitHub: run gh auth login in the app's terminal"); }

# ---------- features.json für die App ----------
kinds=(); on AG_CLAUDE && kinds+=('"claude"'); on AG_CODEX && kinds+=('"codex"'); on AG_GEMINI && kinds+=('"gemini"'); on AG_AGY && kinds+=('"agy"'); on AG_OPENCODE && kinds+=('"opencode"')
jb() { on "$1" && echo true || echo false; }
new=$(jq -n --argjson k "[$(IFS=,; echo "${kinds[*]}")]" --arg m "${LOCAL_MODEL:-}" \
  --argjson tg "$(jb TELEGRAM)" --argjson mail "$(jb MAIL)" --argjson s "$(jb SEARCH)" --argjson gh "$(jb GH)" \
  --argjson br "$(jb BROWSER)" --argjson at "$(jb AGENT_TIPS)" \
  '{kinds: $k, localModel: $m, telegram: $tg, mail: $mail, search: $s, gh: $gh, browser: $br, agentTips: $at}')
if [ "$new" != "$(jq . "$STATE/features.json" 2>/dev/null)" ]; then
  printf '%s\n' "$new" > "$STATE/features.json.tmp" && chmod 600 "$STATE/features.json.tmp" && mv "$STATE/features.json.tmp" "$STATE/features.json" && ok "features.json written"
else ok "features.json up to date"; fi

if [ ${#TODO[@]} -gt 0 ]; then echo "Still to do:"; for t in "${TODO[@]}"; do echo "  - $t"; done; fi
exit 0
