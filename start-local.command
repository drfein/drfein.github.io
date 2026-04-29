#!/bin/zsh
cd "$(dirname "$0")" || exit 1
PORT="${PORT:-8088}"
echo "Starting WildDelusion Review on http://localhost:${PORT}"
echo "Press Ctrl-C to stop."
python3 -m http.server "$PORT"

