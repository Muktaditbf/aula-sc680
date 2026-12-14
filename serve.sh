#!/bin/sh
# Serve the app on localhost (WebHID only works on secure pages, and localhost counts) and open it.
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${PORT:-5680}"
URL="http://localhost:$PORT/"
if ! curl -fs -o /dev/null "$URL"; then
  python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$DIR" >/dev/null 2>&1 &
  for _ in 1 2 3 4 5 6 7 8 9 10; do curl -fs -o /dev/null "$URL" && break; sleep 0.3; done
fi
echo "AULA SC680 Control: $URL"
if [ "$1" != "--no-open" ]; then
  for b in brave-origin-nightly brave chromium google-chrome-stable; do
    command -v "$b" >/dev/null 2>&1 && exec "$b" --app="$URL"
  done
  xdg-open "$URL"
fi
