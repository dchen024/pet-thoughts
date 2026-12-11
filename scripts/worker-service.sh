#!/bin/bash
# Keep the pet worker always on (macOS): a launchd agent that starts at login, restarts on crash,
# and keeps the Mac from idle-sleeping while it runs (caffeinate). Closing the lid still sleeps on battery.
#   scripts/worker-service.sh install | uninstall | restart | status | logs
set -euo pipefail
LABEL="com.petthoughts.worker"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/pet-thoughts-worker.log"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$(command -v node)"

case "${1:-status}" in
  install)
    [ -f "$DIR/worker/.env" ] || { echo "worker/.env missing"; exit 1; }
    mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array>
    <string>/usr/bin/caffeinate</string><string>-i</string>
    <string>$NODE</string><string>$DIR/worker/index.mjs</string>
  </array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
EOF
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
    launchctl bootstrap "gui/$(id -u)" "$PLIST"
    echo "installed: $LABEL (logs: $LOG)";;
  uninstall)
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
    rm -f "$PLIST"; echo "removed $LABEL";;
  restart) launchctl kickstart -k "gui/$(id -u)/$LABEL"; echo "restarted";;
  status) launchctl print "gui/$(id -u)/$LABEL" 2>/dev/null | grep -E "state =|pid =|last exit" || echo "not installed";;
  logs) tail -n 30 -f "$LOG";;
  *) echo "usage: $0 install|uninstall|restart|status|logs"; exit 1;;
esac
