#!/usr/bin/env bash
# Install the CH552 QMK udev rule so kb_indicator.py can access the raw HID
# interface as a normal user.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
rule="99-ch552-qmk.rules"

if [[ ! -f "$here/$rule" ]]; then
    echo "找不到 $here/$rule" >&2
    exit 1
fi

sudo install -m 0644 "$here/$rule" "/etc/udev/rules.d/$rule"
sudo udevadm control --reload-rules
sudo udevadm trigger

echo
echo "已安装 $rule。请拔插键盘，然后运行："
echo "  python3 $here/kb_indicator.py status"
