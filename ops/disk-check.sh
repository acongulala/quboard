#!/bin/bash
# Hourly: record disk use, estimate days left, raise a warning at login and in the journal.
set -eu
STATE=/var/lib/qms-disk; mkdir -p $STATE
WARN=${WARN_PCT:-75}; CRIT=${CRIT_PCT:-88}
read -r used avail pct < <(df -B1 --output=used,avail,pcent / | tail -1 | tr -d %)
now=$(date +%s); echo "$now $used" >> $STATE/history
tail -n 336 $STATE/history > $STATE/h.tmp && mv $STATE/h.tmp $STATE/history          # two weeks
read -r t0 u0 < <(awk -v s=$((now-3*86400)) '$1>=s{print;exit}' $STATE/history)
days=""; (( now - t0 >= 21600 && used > u0 )) && days=$(( avail * (now - t0) / (used - u0) / 86400 ))
msg="disk ${pct}% used, $((avail/1073741824)) GB free${days:+, about $days days left at the current pace}"
level=info
if (( pct >= CRIT )); then level=err; elif (( pct >= WARN )) || { [ -n "$days" ] && (( days < 14 )); }; then level=warning; fi
logger -t qms-disk -p user.$level "$msg"
if [ $level = info ]; then rm -f $STATE/warning; else printf '\n*** QMS DISK WARNING: %s ***\n    Add storage, or drop old raw logs (see /root/qms-data/README.md).\n\n' "$msg" > $STATE/warning; fi
echo "$level: $msg"
