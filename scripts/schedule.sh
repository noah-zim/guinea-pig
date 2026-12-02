#!/bin/bash
# Install, or remove, a launchd job that runs `gp pull` once a day.
#
#   scripts/schedule.sh            install, runs daily at 11:00
#   scripts/schedule.sh 9          install, runs daily at 09:00
#   scripts/schedule.sh --remove   uninstall
#
# If the Mac is asleep at that hour, launchd runs the job when it wakes.
set -euo pipefail

LABEL="com.guinea-pig.pull"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"

if [[ "${1:-}" == "--remove" ]]; then
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"
  echo "Removed $LABEL."
  exit 0
fi

HOUR="${1:-11}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
UV="$(command -v uv)"
DATA="${GUINEA_PIG_DATA:-$HOME/guinea-pig-data}"
LOG="$DATA/logs/pull.log"
mkdir -p "$DATA/logs" "$HOME/Library/LaunchAgents"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>-c</string>
    <string>echo "--- \$(date)"; exec "$UV" run --project "$REPO" gp pull</string>
  </array>
  <key>WorkingDirectory</key><string>$REPO</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$(dirname "$UV"):/usr/bin:/bin</string>
    <key>GUINEA_PIG_DATA</key><string>$DATA</string>
  </dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key><integer>$HOUR</integer>
    <key>Minute</key><integer>0</integer>
  </dict>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF

plutil -lint "$PLIST" >/dev/null
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
launchctl bootstrap "$DOMAIN" "$PLIST"
echo "Installed $LABEL: gp pull daily at $(printf '%02d' "$HOUR"):00. Log: $LOG"
