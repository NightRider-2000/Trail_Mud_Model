#!/bin/bash
# Double-click on a Mac to run the trail page from this folder.
# Starts a small web server on this computer only (nothing is shared to the internet), then opens the page.
# A web server is needed because a page opened as a plain file is not allowed to read the weekly trail list
# in data/trails/. Close this window (or press Ctrl+C) to stop it.
cd "$(dirname "$0")" || exit 1
PORT=8765
if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 was not found. Opening the page as a plain file instead (trails then come from the slower live servers)."
  open "dist/index.html"
  exit 0
fi
# Your own rides: rebuild data/my_rides.json from MTB_DAQ recordings if that folder exists (a few seconds once cached).
DAQ="${MTB_DAQ:-$HOME/Documents/MTB_DAQ}"
if [ -d "$DAQ" ] && command -v python3 >/dev/null 2>&1; then
  echo "Reading your ride recordings in $DAQ ..."
  python3 scripts/my_rides.py "$DAQ" || echo "Could not read the recordings; continuing without them."
fi
URL="http://localhost:$PORT/dist/index.html"
if curl -s -o /dev/null "$URL"; then
  echo "Already running. Opening $URL"
  open "$URL"
  exit 0
fi
( sleep 1; open "$URL" ) &
echo "Trail page: $URL"
echo "Leave this window open while you use the page. Close it to stop."
exec python3 -m http.server "$PORT" --bind 127.0.0.1
