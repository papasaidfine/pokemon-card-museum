#!/bin/sh
# museum serve            run the web app (default)
# museum assets <cmd>     run the asset manager, e.g. `museum assets fetch --set base1`
set -e
case "${1:-serve}" in
  serve) exec node /app/server/index.js ;;
  assets) shift; exec node /app/tools/assets.js "$@" ;;
  *) exec "$@" ;;
esac
