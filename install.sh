#!/bin/bash
# Install Living Earth:
#   1. build textures (if missing) and create config.js (if missing)
#   2. copy the site to ~/Library/Application Support/Living Earth
#      (launchd agents can't reliably read ~/Documents, ~/Desktop, ~/Downloads)
#   3. start a localhost-only server at login (launchd agent)
#   4. add http://localhost:8763 to Plash
# Re-run after changing config.js or code to update the installed copy.
set -euo pipefail
cd "$(dirname "$0")"
REPO=$(pwd)
PORT=${LIVING_EARTH_PORT:-8763}
LABEL=com.living-earth.server
DEST="$HOME/Library/Application Support/Living Earth"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/living-earth.log"

[[ -f assets/day_12_8k.jpg && -f assets/night_8k.jpg && -f assets/water_4k.png ]] || scripts/fetch-assets.sh
[[ -f config.js ]] || { cp config.example.js config.js; echo "created config.js (edit it to customise)"; }

echo "→ copying site to $DEST"
mkdir -p "$DEST/assets" "$DEST/scripts"
rsync -a --delete index.html config.js config.example.js src vendor "$DEST/"
rsync -a --delete --include='*.jpg' --include='*.png' --exclude='*' assets/ "$DEST/assets/"
cp scripts/server.py "$DEST/scripts/"

echo "→ launchd agent $LABEL"
mkdir -p "$(dirname "$PLIST")" "$(dirname "$LOG")"
cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/usr/bin/python3</string><string>$DEST/scripts/server.py</string></array>
  <key>EnvironmentVariables</key><dict><key>LIVING_EARTH_PORT</key><string>$PORT</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardErrorPath</key><string>$LOG</string>
  <key>StandardOutPath</key><string>$LOG</string>
</dict>
</plist>
EOF
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
sleep 0.5
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port $PORT is already in use (a scripts/serve.sh still running?):" >&2
  lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >&2
  echo "Stop it, or set LIVING_EARTH_PORT to another port, then re-run." >&2
  exit 1
fi
launchctl bootstrap "gui/$(id -u)" "$PLIST"

for _ in $(seq 1 20); do
  curl -fsS -o /dev/null "http://localhost:$PORT/" && break
  sleep 0.5
done
curl -fsS -o /dev/null "http://localhost:$PORT/assets/night_8k.jpg" || { echo "server not responding; see $LOG" >&2; exit 1; }
echo "✓ serving http://localhost:$PORT"

if [[ -d /Applications/Plash.app ]]; then
  if [[ "${1:-}" != "--no-plash" ]]; then
    open -g -a Plash
    sleep 2
    open -g "plash:add?url=$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1],safe=''))" "http://localhost:$PORT/")&title=Living%20Earth"
    echo "✓ added to Plash (if it was already in Plash's list, you may now have it twice — remove one in Plash settings)"
  fi
else
  echo "Plash not found in /Applications — add http://localhost:$PORT/ to your wallpaper host manually."
fi
