#!/bin/bash
# Run the localhost server in the foreground (development). Ctrl-C to stop.
#   LIVING_EARTH_PORT=8763 scripts/serve.sh
cd "$(dirname "$0")/.." || exit 1
exec /usr/bin/python3 scripts/server.py
