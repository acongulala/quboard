#!/bin/bash
set -eu
D=$(cd "$(dirname "$0")" && pwd)
cat > /etc/systemd/system/qms-disk.service <<U
[Unit]
Description=QMS disk usage check
[Service]
Type=oneshot
ExecStart=/bin/bash $D/disk-check.sh
U
cat > /etc/systemd/system/qms-disk.timer <<U
[Unit]
Description=Twice-daily QMS disk usage check
[Timer]
OnBootSec=5min
OnCalendar=*-*-* 01,13:00:00 Asia/Jakarta
Persistent=true
[Install]
WantedBy=timers.target
U
printf '#!/bin/sh\ncat /var/lib/qms-disk/warning 2>/dev/null || true\n' > /etc/update-motd.d/98-qms-disk
chmod +x /etc/update-motd.d/98-qms-disk
systemctl daemon-reload && systemctl enable --now qms-disk.timer
