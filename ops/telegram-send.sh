#!/bin/bash
# Send stdin as a Telegram message. Settings: /etc/qms-alert.env (root only, not in git).
set -eu
CONF=${QMS_ALERT_CONF:-/etc/qms-alert.env}
[ -r "$CONF" ] || { echo "Telegram is not set up; run ops/telegram-setup.sh" >&2; exit 2; }
. "$CONF"
text=$(cat)
# The token goes in through a config on fd 3, so it never shows up in the process list.
curl -sS -m 20 --retry 2 -o /dev/null -f --data-urlencode "chat_id=$TELEGRAM_CHAT_ID" --data-urlencode "text=$text" \
  -K /dev/fd/3 3<<<"url = \"${TELEGRAM_API:-https://api.telegram.org}/bot$TELEGRAM_BOT_TOKEN/sendMessage\""
