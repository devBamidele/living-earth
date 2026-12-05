#!/bin/bash
# Stop and remove the Living Earth server (launchd agent + installed copy).
# Plash has no command to remove a website: delete "Living Earth" in Plash › Settings › Websites.
set -uo pipefail
LABEL=com.living-earth.server
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null && echo "✓ stopped $LABEL" || echo "· $LABEL was not running"
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
rm -rf "$HOME/Library/Application Support/Living Earth"
rm -f "$HOME/Library/Logs/living-earth.log"
echo "✓ removed agent, installed copy and log. The repo (and its assets/) are untouched."
echo "  Remember to remove 'Living Earth' from Plash's website list."
