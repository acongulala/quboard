#!/bin/bash
# Twice a day (10:00 and 22:00 WIB): record disk use, estimate days left, warn at login, in the journal and on Telegram.
set -eu
D=$(cd "$(dirname "$0")" && pwd)
STATE=${QMS_DISK_STATE:-/var/lib/qms-disk}; mkdir -p "$STATE"; touch "$STATE/history"
WARN=${WARN_PCT:-75}; CRIT=${CRIT_PCT:-88}
read -r used avail pct < <(df -B1 --output=used,avail,pcent / | tail -1 | tr -d %)
now=$(date +%s)
# Backfilling grows the disk far faster than normal running, so it must not feed the estimate.
behind=$(curl -s -m 10 http://127.0.0.1:8080/health | jq -r '.behind // 0' 2>/dev/null || true)
if [ "${behind:-0}" -gt 1000 ] 2>/dev/null; then : > "$STATE/history"; else echo "$now $used" >> "$STATE/history"; fi
tail -n 336 "$STATE/history" > "$STATE/h.tmp" && mv "$STATE/h.tmp" "$STATE/history"      # keep it small
t0=$now; u0=$used
read -r t0 u0 < <(awk -v s=$((now-3*86400)) '$1>=s{print;exit}' "$STATE/history") || { t0=$now; u0=$used; }
days=""; if (( now - t0 >= 21600 && used > u0 )); then days=$(( avail * (now - t0) / (used - u0) / 86400 )); fi
msg="disk ${pct}% used, $((avail/1073741824)) GB free${days:+, about $days days left at the current pace}"
level=ok
if (( pct >= CRIT )); then level=critical; elif (( pct >= WARN )) || { [ -n "$days" ] && (( days < 14 )); }; then level=warning; fi
case $level in ok) prio=info;; warning) prio=warning;; *) prio=err;; esac
logger -t qms-disk -p user.$prio "$msg"
if [ $level = ok ]; then rm -f "$STATE/warning"; else printf '\n*** QMS DISK %s: %s ***\n    Add storage, or drop old raw logs (see %s/README.md).\n\n' "${level^^}" "$msg" "$(dirname "$D")" > "$STATE/warning"; fi

# Telegram: when the level changes, then once a day while the problem lasts. A failed send is retried at the next check.
last=ok; at=0; if [ -f "$STATE/notified" ]; then read -r last at < "$STATE/notified"; fi
if [ $level != "$last" ] || { [ $level != ok ] && (( now - at >= 86000 )); }; then
  case $level in
    critical) t="🔴 Disk VPS QMS hampir penuh";; warning) t="🟡 Disk VPS QMS mulai penuh";; *) t="🟢 Disk VPS QMS aman lagi";;
  esac
  body="$t: ${pct}% terpakai, sisa $((avail/1073741824)) GB."
  [ -z "$days" ] || body+=" Perkiraan penuh dalam $days hari."
  [ $level = ok ] || body+=$'\n'"Tambah storage di Contabo."
  if err=$(bash "$D/telegram-send.sh" <<<"$body" 2>&1); then echo "$level $now" > "$STATE/notified"; else logger -t qms-disk -p user.warning "telegram not sent: ${err//bot[0-9]*:/bot<hidden>:}"; fi
fi
echo "$level: $msg"
