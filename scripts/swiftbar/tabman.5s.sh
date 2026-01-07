#!/bin/zsh
# <bitbar.title>TabMan</bitbar.title>
# <bitbar.version>v1</bitbar.version>
# <bitbar.author>TabMan</bitbar.author>
# <bitbar.desc>TabMan daemon status</bitbar.desc>

set -euo pipefail

script_path="${0:A}"
script_dir="$(cd "$(dirname "$script_path")" && pwd)"
repo_root="$(cd "$script_dir/../.." && pwd)"
cli_path="$repo_root/packages/cli/src/index.ts"

bun_candidates=(
  "$(command -v bun 2>/dev/null || true)"
  "/opt/homebrew/bin/bun"
  "/usr/local/bin/bun"
  "$HOME/.bun/bin/bun"
)

bun_path=""
for candidate in "${bun_candidates[@]}"; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    bun_path="$candidate"
    break
  fi
done

if [ -z "$bun_path" ]; then
  echo "TabMan: OFF"
  echo "---"
  echo "bun not found"
  echo "Install bun or update PATH"
  exit 0
fi

python_candidates=(
  "/usr/bin/python3"
  "$(command -v python3 2>/dev/null || true)"
)

python_path=""
for candidate in "${python_candidates[@]}"; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    python_path="$candidate"
    break
  fi
done

if [ -z "$python_path" ]; then
  echo "TabMan: OFF"
  echo "---"
  echo "python3 not found"
  echo "Install Python or update PATH"
  exit 0
fi

if [ ! -f "$cli_path" ]; then
  echo "TabMan: OFF"
  echo "---"
  echo "CLI not found"
  echo "$cli_path"
  exit 0
fi

swiftbar_err_log="$HOME/.tabman/logs/swiftbar.err.log"
swiftbar_out_log="$HOME/.tabman/logs/swiftbar.out.log"
status_json="$("$bun_path" "$cli_path" status --json 2> "$swiftbar_err_log" || true)"
printf "%s" "$status_json" > "$swiftbar_out_log"
status_trimmed="${status_json//[[:space:]]/}"
status_compact="${status_trimmed//$'\r'/}"

if [ -z "$status_compact" ]; then
  echo "TabMan: OFF"
  echo "---"
  echo "Daemon not reachable"
  if [ -s "$swiftbar_err_log" ]; then
    echo "$(head -n 1 "$swiftbar_err_log")"
  fi
  echo "Refresh | refresh=true"
  exit 0
fi

if [[ "$status_compact" != \{* ]]; then
  echo "TabMan: OFF"
  echo "---"
  echo "Non-JSON status"
  echo "$(head -n 1 "$swiftbar_out_log")"
  echo "Refresh | refresh=true"
  exit 0
fi

parse_line="$("$python_path" - <<'PY' "$swiftbar_out_log"
import json, sys
path = sys.argv[1]
try:
    with open(path, "r") as f:
        data = json.load(f)
except Exception as e:
    print(f"ERROR|{e}")
    sys.exit(0)
host = data.get("host", "unknown")
port = data.get("port", "unknown")
host_connected = bool(data.get("hostConnected"))
label = "OK" if host_connected else "NOHOST"
print(f"OK|{label}|{host}|{port}|{int(host_connected)}")
PY
)"

if [[ "$parse_line" == ERROR* ]]; then
  echo "TabMan: OFF"
  echo "---"
  echo "Status parse failed"
  echo "${parse_line#ERROR|}"
  echo "Refresh | refresh=true"
  exit 0
fi

IFS="|" read -r _ status_label host port host_connected <<<"$parse_line"

echo "TabMan: ${status_label}"
echo "---"
echo "Daemon: ${host}:${port}"
echo "Host connected: $([[ "$host_connected" == "1" ]] && echo true || echo false)"
echo "Open logs | bash=open param1=$HOME/.tabman/logs"
echo "Refresh | refresh=true"
