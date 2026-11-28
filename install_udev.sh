#!/usr/bin/env bash
# Install the QMK-Agent-Indicator hidraw rule so qmk_agent_indicator.py can
# access the HID interface as a normal user.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
rule="99-qmk-agent-indicator.rules"

if [[ ! -f "$here/$rule" ]]; then
    echo "找不到 $here/$rule" >&2
    exit 1
fi

sudo install -m 0644 "$here/$rule" "/etc/udev/rules.d/$rule"
sudo udevadm control --reload-rules
sudo udevadm trigger

echo
echo "已安装 $rule。请拔插键盘，然后运行："
echo "  python3 $here/qmk_agent_indicator.py status"
