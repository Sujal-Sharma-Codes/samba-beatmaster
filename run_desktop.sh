#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/backend"
if [ -x ".venv/bin/python" ]; then
  exec .venv/bin/python -m desktop.app "$@"
fi
exec python -m desktop.app "$@"
