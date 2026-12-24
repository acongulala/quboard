#!/bin/bash
# Interactive: links a Telegram bot to the disk alarm. Run it in a terminal as root.
set -eu
D=$(cd "$(dirname "$0")" && pwd); CONF=${QMS_ALERT_CONF:-/etc/qms-alert.env}; API=${TELEGRAM_API:-https://api.telegram.org}
echo "1. Di Telegram, buka @BotFather, kirim /newbot, ikuti langkahnya, lalu salin token bot."
read -rsp "2. Tempel token di sini (tidak ditampilkan): " token; echo
[[ $token =~ ^[0-9]+:[A-Za-z0-9_-]{30,}$ ]] || { echo "Format token tidak cocok."; exit 1; }
tg() { curl -sS -m 40 -K /dev/fd/3 3<<<"url = \"$API/bot$token/$1\""; }
bot=$(tg getMe | jq -r 'select(.ok) | .result.username') ; [ -n "$bot" ] || { echo "Telegram menolak token itu."; exit 1; }
code=$(openssl rand -hex 8)     # only the person who sees this link can be linked
echo "3. Buka link ini di HP atau laptop, lalu tekan START:  https://t.me/$bot?start=$code"
chat=""
for _ in $(seq 12); do
  chat=$(tg "getUpdates?timeout=15" | jq -r --arg t "/start $code" '[.result[]?.message | select(.text == $t) | .chat.id] | last // empty')
  [ -n "$chat" ] && break; sleep 1
done
[ -n "$chat" ] || { echo "Belum ada pesan masuk. Jalankan ulang skrip ini."; exit 1; }
(umask 077; printf "TELEGRAM_BOT_TOKEN='%s'\nTELEGRAM_CHAT_ID='%s'\n" "$token" "$chat" > "$CONF.tmp"); mv "$CONF.tmp" "$CONF"
echo "Notifikasi disk QMS aktif. Kondisi sekarang: $(bash "$D/disk-check.sh")" | bash "$D/telegram-send.sh"
echo "Beres. Cek Telegram, harusnya ada pesan tes."
