#!/usr/bin/env bash
# Einzelne Funktionen aus docker/pocket-setup.sh ohne Container: hier claude_mcp_add mit einer claude-Attrappe.
set -uo pipefail
cd "$(dirname "$0")/.."
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
FAIL=0
check() { local name=$1; shift; if "$@"; then echo "ok   $name"; else echo "FEHL $name"; FAIL=1; fi; }
mkdir -p "$T/bin"
# Attrappe: FAKE_MODE=flaky: erstes add schreibt den Eintrag, meldet aber Fehler, das zweite meldet "already exists"
#           FAKE_MODE=broken: add scheitert immer, nichts wird eingetragen
cat > "$T/bin/claude" <<'C'
#!/bin/bash
case "$1 $2" in
  "mcp add")
    [ "$FAKE_MODE" = broken ] && { echo "kaputt" >&2; exit 1; }
    if [ -f "$FAKE_STATE" ]; then echo "MCP server already exists" >&2; exit 1; fi
    touch "$FAKE_STATE"; exit 1 ;;
  "mcp get") [ -f "$FAKE_STATE" ] && { echo "Command: bun"; exit 0; }; exit 1 ;;
esac
exit 1
C
chmod +x "$T/bin/claude"
eval "$(sed -n '/^claude_mcp_add() {/,/^}/p' docker/pocket-setup.sh)"
sleep() { :; }
export PATH="$T/bin:$PATH"
export FAKE_STATE="$T/state" FAKE_MODE=flaky
check "claude_mcp_add: Eintrag trotz Fehlercode da, keine falsche Warnung" claude_mcp_add --scope user herdr -- bun x
rm -f "$FAKE_STATE"; export FAKE_MODE=broken
if claude_mcp_add --scope user herdr -- bun x 2>/dev/null; then echo "FEHL claude_mcp_add: Fehler verschluckt"; FAIL=1; else echo "ok   claude_mcp_add: Fehler bleibt Fehler"; fi

# mcp_browser: steht browser in der Liste der MCP-Server der App, fasst das Skript keinen Agent-Eintrag an
eval "$(sed -n '/^mcp_browser() {/,/^}/p' docker/pocket-setup.sh)"
ok() { echo "OK: $*"; }; warn() { echo "WARN: $*"; }; have() { return 0; }; on() { return 0; }
STATE="$T/st"; mkdir -p "$STATE"; echo '{"servers":[{"name":"browser","type":"local"}]}' > "$STATE/mcp-servers.json"
out=$(HOME="$T/h" CODEX_HOME="$T/h/.codex" mcp_browser on 2>&1)
check "mcp_browser: von der App verwaltet, nichts angefasst" bash -c '[ "$1" = "OK: MCP server browser is managed in the app" ] && [ ! -e "$2/h" ]' _ "$out" "$T"

# mcp_herdr: Codex gibt einem MCP-Server nur wenige Umgebungswerte weiter (HOME, PATH, ...); HERDR_PANE_ID muss ausdrücklich
# in env_vars stehen, sonst kennt das Werkzeug sein Fenster nicht (end_session, Werkzeuge des Leitagents)
eval "$(sed -n '/^toml_block() {/,/^}/p' docker/pocket-setup.sh)"
eval "$(sed -n '/^mcp_herdr() {/,/^}/p' docker/pocket-setup.sh)"
HMCP="$T/herdr-mcp.ts"; touch "$HMCP"; APP_URL="http://127.0.0.1:7683"
have() { return 1; }; on() { [ "$1" = AG_CODEX ]; }
HOME="$T/h2" CODEX_HOME="$T/h2/.codex" mcp_herdr >/dev/null 2>&1
check "mcp_herdr: Codex reicht HERDR_PANE_ID an den MCP-Server herdr durch" grep -qxF 'env_vars = ["HERDR_PANE_ID"]' "$T/h2/.codex/config.toml"
exit $FAIL
