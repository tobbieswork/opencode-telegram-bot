#!/usr/bin/env bash
# health-watch.sh — periodic system health check for the OpenCode box.
# Runs unattended every 30 minutes (OpenCode automation "health-watch").
# Read-only: never mutates services. Alerts the manager session (via the
# OpenCode serve API) ONLY when the set of failing checks changes vs. the
# previous run — silent while healthy, silent while the same problem persists,
# re-alerts if the problem clears and returns.
#
# Checks (thresholds overridable via env for testing):
#  ram       available memory < RAM_AVAIL_MIN MB
#  pressure  /proc/pressure/memory some avg10 > PRESSURE_MAX %
#  serve     service.json pid dead, pool children > SERVE_CHILD_MAX,
#            or serve RSS > SERVE_RSS_MAX MB
#  bot       opencode-bot systemd service not active (maintenance lock exempt)
#  disk      / free space < DISK_FREE_MIN GB
#
# Output: data/health-watch.json (latest result), data/health-watch-state.json
# (alert dedup state). DRY_RUN=1 prints the alert instead of delivering it.
set -u
BOT_DIR="/home/phatnd12/fpt/opencode-telegram-bot"
DATA="$BOT_DIR/data"
RESULT_FILE="$DATA/health-watch.json"
STATE_FILE="$DATA/health-watch-state.json"
SVC_JSON="$HOME/.local/state/opencode/service.json"

RAM_AVAIL_MIN="${HEALTH_WATCH_RAM_MIN:-2000}"      # MB
PRESSURE_MAX="${HEALTH_WATCH_PRESSURE_MAX:-10}"    # PSI some avg10 (%)
SERVE_CHILD_MAX="${HEALTH_WATCH_SERVE_CHILD_MAX:-25}"
SERVE_RSS_MAX="${HEALTH_WATCH_SERVE_RSS_MAX:-3000}"  # MB
DISK_FREE_MIN="${HEALTH_WATCH_DISK_MIN:-5}"        # GB
DRY_RUN="${HEALTH_WATCH_DRY_RUN:-0}"

tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
: > "$tmp"

add() { printf '%s\t%s\t%s\n' "$1" "$2" "$3" >> "$tmp"; }

# 1. RAM
ram_avail=$(free -m | awk '/^Mem:/{print $7}')
if [ "${ram_avail:-0}" -lt "$RAM_AVAIL_MIN" ]; then
  add ram FAIL "ram: available ${ram_avail}MB < ${RAM_AVAIL_MIN}MB"
else
  add ram OK "ram: ${ram_avail}MB available"
fi

# 2. memory pressure (PSI)
press=$(awk '/^some/{for(i=1;i<=NF;i++) if ($i ~ /^avg10=/) {sub(/avg10=/,"",$i); print $i}}' /proc/pressure/memory 2>/dev/null)
if [ -n "${press:-}" ] && python3 -c "import sys; sys.exit(0 if float('$press') > $PRESSURE_MAX else 1)" 2>/dev/null; then
  add pressure FAIL "pressure: some avg10=${press}% > ${PRESSURE_MAX}%"
else
  add pressure OK "pressure: some avg10=${press:-n/a}%"
fi

# 3. serve (pid liveness, MCP pool children, RSS)
if [ -f "$SVC_JSON" ]; then
  svc_ver=$(python3 -c "import json;print(json.load(open('$SVC_JSON'))['version'])" 2>/dev/null || echo "?")
  svc_pid=$(python3 -c "import json;print(json.load(open('$SVC_JSON'))['pid'])" 2>/dev/null || echo "")
  if [ -n "$svc_pid" ] && kill -0 "$svc_pid" 2>/dev/null; then
    children=$(ps --ppid "$svc_pid" --no-headers 2>/dev/null | wc -l)
    rss=$(ps -o rss= -p "$svc_pid" 2>/dev/null | awk '{print int($1/1024)}')
    if [ "${children:-0}" -gt "$SERVE_CHILD_MAX" ]; then
      add serve-pool FAIL "serve-pool: $children children > $SERVE_CHILD_MAX (MCP pool bloat?)"
    else
      add serve OK "serve: v$svc_ver pid $svc_pid, $children pool children"
    fi
    if [ "${rss:-0}" -gt "$SERVE_RSS_MAX" ]; then
      add serve-rss FAIL "serve-rss: ${rss}MB > ${SERVE_RSS_MAX}MB"
    fi
  else
    add serve FAIL "serve: pid ${svc_pid:-?} (v$svc_ver) not running"
  fi
else
  add serve FAIL "serve: $SVC_JSON missing (serve not running)"
fi

# 4. bot service
bot_state=$(systemctl --user is-active opencode-bot 2>/dev/null || echo unknown)
if [ "$bot_state" = "active" ]; then
  add bot OK "bot: active"
elif [ -f "$DATA/bot-maintenance.lock" ]; then
  add bot OK "bot: $bot_state (maintenance lock held)"
else
  add bot FAIL "bot: opencode-bot is $bot_state"
fi

# 5. disk
disk_free=$(df -BG --output=avail / 2>/dev/null | tail -1 | tr -dc '0-9')
if [ "${disk_free:-0}" -lt "$DISK_FREE_MIN" ]; then
  add disk FAIL "disk: / free ${disk_free}GB < ${DISK_FREE_MIN}GB"
else
  add disk OK "disk: / free ${disk_free}GB"
fi

python3 - "$tmp" "$RESULT_FILE" "$STATE_FILE" "$SVC_JSON" "$DATA" "$DRY_RUN" <<'PYEOF'
import base64, json, os, sys, time, urllib.request

tmp, result_file, state_file, svc_json, data_dir, dry_run = sys.argv[1:7]
rows = []
for line in open(tmp):
    check, status, detail = line.rstrip("\n").split("\t", 2)
    rows.append({"check": check, "status": status, "detail": detail})
failures = [r["detail"] for r in rows if r["status"] == "FAIL"]

now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
json.dump({"at": now, "checks": rows, "failures": failures}, open(result_file, "w"), indent=2)

prev = {"signature": "", "lastAlertAt": None}
try:
    with open(state_file) as f:
        prev = json.load(f)
except Exception:
    pass

sig = "|".join(sorted(r["check"] for r in rows if r["status"] == "FAIL"))
if not failures:
    prev["signature"] = ""
    json.dump(prev, open(state_file, "w"), indent=2)
    sys.exit(0)
if sig == prev.get("signature"):
    json.dump(prev, open(state_file, "w"), indent=2)  # same failures: no re-alert
    sys.exit(0)

alert = "[Health alert] " + str(len(failures)) + " check(s) failing:\n" + "\n".join("- " + f for f in failures) + "\n(health-watch %s · full result: %s)" % (now, result_file)
if dry_run == "1":
    prev["signature"] = sig
    json.dump(prev, open(state_file, "w"), indent=2)
    print("DRY-RUN — alert would be sent to manager:\n" + alert)
    sys.exit(0)

try:
    svc = json.load(open(svc_json))
    with open(os.path.join(data_dir, "state.json")) as f:
        state = json.load(f)
    mgr = state.get("-1004495820706", {}).get("sessionID")
    if not mgr:
        print("ALERT FAILED: no manager sessionID in state.json")
        sys.exit(0)
    import secrets
    msg_id = "msg_" + format(int(time.time() * 1000), "012x") + secrets.token_hex(7)
    body = json.dumps({"id": msg_id, "text": alert}).encode()
    auth = "Basic " + base64.b64encode(("opencode:" + svc["password"]).encode()).decode()
    req = urllib.request.Request(
        svc["url"] + "/api/session/" + mgr + "/prompt", data=body,
        headers={"content-type": "application/json", "authorization": auth})
    with urllib.request.urlopen(req, timeout=30) as r:
        prev["signature"] = sig
        prev["lastAlertAt"] = now
        json.dump(prev, open(state_file, "w"), indent=2)
        print("alert delivered, HTTP", r.status)
except Exception as e:
    print("ALERT FAILED:", e)
PYEOF
exit 0
