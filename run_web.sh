#!/usr/bin/env bash
# Starts: the REST API (port 8000), the Online Battle server (port 8001, a separate process) and the web app (port 5173).
#   ./run_web.sh            reachable from other devices on the same network (two-device Online Battle). This is the default.
#   LAN=0 ./run_web.sh      this computer only (127.0.0.1)
set -e
cd "$(dirname "$0")"
if [ ! -d .venv ]; then python3 -m venv .venv; fi
. .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r backend/requirements-web.txt
echo "Preparing the analysis engine (first time only: can take a few minutes on an older computer)..."
python backend/scripts/warm_cache.py
if [ "${LAN:-1}" != "0" ]; then
  HOST=0.0.0.0; export SAMBA_MP_LAN=1; DEV=dev:lan
  LANIP=$(ip route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -n1)
  [ -z "$LANIP" ] && LANIP=$(ipconfig getifaddr en0 2>/dev/null || true)
  echo "TWO-DEVICE MODE. On BOTH devices open:  http://${LANIP:-<this-computer-ip>}:5173   (allow ports 5173, 8000, 8001 in the firewall)"
else HOST=127.0.0.1; DEV=dev; fi
for P in 8000 8001 5173; do (command -v lsof >/dev/null && kill $(lsof -ti tcp:$P -sTCP:LISTEN) 2>/dev/null) || true; done   # close old copies still holding the ports
(cd backend && ../.venv/bin/python -m uvicorn api.app:app --host "$HOST" --port 8000) &
API_PID=$!
# The battle server is its own process, so a long song analysis in the API can never delay a battle.
(cd backend && ../.venv/bin/python -m uvicorn multiplayer.asgi:app --host "$HOST" --port 8001) &
MP_PID=$!
trap 'kill "$API_PID" "$MP_PID" 2>/dev/null || true' EXIT
echo "THE GAME IS AT  http://127.0.0.1:5173  (ports 8000 and 8001 are background servers, not pages)"
cd frontend
npm install
npm run "$DEV"
