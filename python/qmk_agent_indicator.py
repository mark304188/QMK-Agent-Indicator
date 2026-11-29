#!/usr/bin/env python3
"""QMK-Agent-Indicator: OpenCode status indicator for QMK/VIA keyboards.

The verified firmware is:
    https://github.com/mark304188/ch552-qmk

It speaks the QMK/VIA raw-HID protocol (usage page 0xFF60 / usage 0x61),
so the indicator does not need VIA or OpenRGB to be running.

Default states:
    busy    -> Knight 1 (effect 20), blue   (hue 170)
    waiting -> Breathing (effect 2), orange (hue 21)
    done    -> Breathing (effect 2), green  (hue 85), all LEDs

Examples:
    python3 qmk_agent_indicator.py busy
    python3 qmk_agent_indicator.py waiting
    python3 qmk_agent_indicator.py done
    python3 qmk_agent_indicator.py status
    python3 qmk_agent_indicator.py off
    python3 qmk_agent_indicator.py demo
    python3 qmk_agent_indicator.py watch
    python3 qmk_agent_indicator.py apply --effect knight1 --color blue
"""

from __future__ import annotations

import argparse
import contextlib
import errno
import glob
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Optional
from urllib.parse import quote

HID_IMPORT_ERROR: Optional[BaseException] = None
USB_IMPORT_ERROR: Optional[BaseException] = None

try:
    import hid as hidapi
except Exception as exc:  # noqa: BLE001 - Surface the real error to the user
    hidapi = None
    HID_IMPORT_ERROR = exc

try:
    import usb.core
    import usb.util
except Exception as exc:  # noqa: BLE001
    usb = None
    USB_IMPORT_ERROR = exc


def import_error_text() -> str:
    lines = []
    if hidapi is None:
        lines.append(f"  hid: {HID_IMPORT_ERROR!r}")
    if usb is None:
        lines.append(f"  pyusb: {USB_IMPORT_ERROR!r}")
    lines.append(f"  python: {sys.executable}")
    lines.append("  两个包的模块名都叫 hid，不能共存，按平台二选一：")
    if sys.platform.startswith("linux"):
        lines.append("    sudo apt install libhidapi-hidraw0   # hidraw 后端")
        lines.append("    python3 -m pip install hid           # apmorton（Linux 用 hidraw，只需 hidraw 规则）")
    else:
        lines.append("    python3 -m pip install hidapi        # trezor（Windows/macOS 免驱，自带 hidapi 库）")
    lines.append("  如果装错/都装了，先卸载再装：")
    lines.append("    python3 -m pip uninstall -y hid hidapi")
    return "\n".join(lines)


if hidapi is None and usb is None:
    sys.exit("需要 hid 或 pyusb:\n" + import_error_text())

# ---------------------------------------------------------------------------
# Device / protocol constants
# ---------------------------------------------------------------------------

# 3x4 board and 4-key board from the ch552-qmk repository.
DEVICES = [
    (0x1209, 0x5523, "3x4"),
    (0x1209, 0x5524, "4key"),
]

RAW_OUT = 0x03
RAW_IN = 0x82
RAW_SIZE = 32

# VIA custom channel 2 is qmk_rgblight, channel 3 is qmk_rgb_matrix.
# Keyboards usually implement one of them, so we try 2 and fall back to 3.
CHANNEL = 0x02
CHANNEL_RGB_MATRIX = 0x03

VALUE_BRIGHTNESS = 1
VALUE_EFFECT = 2
VALUE_SPEED = 3
VALUE_COLOR = 4

# QMK rgblight effect numbers implemented by ch552-qmk.
EFFECTS = {
    "off": 0,
    "solid": 1,
    "breath": 2,
    "breathing": 2,
    "breath-rainbow": 4,
    "rainbow": 5,
    "snake": 14,
    "knight": 20,
    "knight1": 20,
    "knight2": 21,
    "christmas": 22,
    "test": 34,
    "alternating": 35,
    "twinkle": 36,
}

EFFECT_NAMES = {
    0: "off",
    1: "solid",
    2: "breath",
    3: "breath",
    4: "breath-rainbow",
    5: "rainbow",
    6: "rainbow",
    7: "rainbow-swirl",
    8: "rainbow-swirl",
    9: "rainbow-swirl",
    10: "rainbow-swirl",
    11: "rainbow-swirl",
    12: "rainbow-swirl",
    13: "rainbow-swirl",
    14: "snake",
    15: "snake",
    16: "snake",
    17: "snake",
    18: "snake",
    19: "snake",
    20: "knight1",
    21: "knight2",
    22: "christmas",
    23: "gradient",
    24: "gradient",
    25: "gradient",
    26: "gradient",
    27: "gradient",
    28: "gradient",
    29: "gradient",
    30: "gradient",
    31: "gradient",
    32: "gradient",
    33: "gradient",
    34: "test",
    35: "alternating",
    36: "twinkle",
    37: "twinkle",
    38: "twinkle",
    39: "twinkle",
    40: "twinkle",
    41: "twinkle",
}

# QMK HSV hue is 0..255: 0=red, 85=green, 170=blue.
COLORS = {
    "red": 0,
    "orange": 21,
    "yellow": 43,
    "green": 85,
    "cyan": 128,
    "blue": 170,
    "purple": 213,
    "magenta": 234,
}

HUE_NAMES = {
    0: "red",
    21: "orange",
    43: "yellow",
    85: "green",
    128: "cyan",
    170: "blue",
    213: "purple",
    234: "magenta",
}

DEFAULT_BRIGHTNESS = 128
BUSY_SPEED = 64      # 3 phase steps per 20 ms, noticeably faster than 0
WAITING_SPEED = 64   # ~3 s breathing cycle
DONE_SPEED = 64      # ~3 s breathing cycle

# Defaults used by the TUI-configurable "state" command. The TUI writes the
# same shape to .opencode/qmk-agent-indicator.json.
DEFAULT_STATES = {
    "busy": {
        "effect": 20,
        "hue": 170,
        "sat": 255,
        "brightness": 128,
        "speed": 64,
    },
    "waiting": {
        "effect": 2,
        "hue": 21,
        "sat": 255,
        "brightness": 128,
        "speed": 64,
    },
    "done": {
        "effect": 2,
        "hue": 85,
        "sat": 255,
        "brightness": 128,
        "speed": 64,
    },
    "error": {
        "effect": 2,
        "hue": 0,
        "sat": 255,
        "brightness": 128,
        "speed": 64,
    },
}

# The script lives in <project>/python/, so resolve the config from the
# current project directory (run from the repo root or pass --config).
CONFIG_PATH = Path.cwd() / ".opencode" / "qmk-agent-indicator.json"


# ---------------------------------------------------------------------------
# Errors / helpers
# ---------------------------------------------------------------------------

class ViaError(RuntimeError):
    pass


def permission_hint() -> str:
    script_dir = Path(__file__).resolve().parent
    root = script_dir.parent
    return (
        "hidraw 权限不足（Access denied）。\n"
        "程序用 hidapi 访问 /dev/hidraw*，不需要 libusb / USB rule。\n"
        "如果你的系统没有默认放开 hidraw，装这个 hidraw-only 规则并拔插键盘：\n"
        f"  sudo {root / 'install_udev.sh'}\n"
        "或者：\n"
        f"  python3 {script_dir / 'qmk_agent_indicator.py'} list --udev | sudo tee /etc/udev/rules.d/99-qmk-agent-indicator.rules\n"
        "  sudo udevadm control --reload-rules\n"
        "  sudo udevadm trigger\n"
        "（当前用户一般需要在 plugdev 组里。）"
    )


def parse_hue(value: str | int) -> int:
    if isinstance(value, int):
        hue = value
    else:
        key = value.strip().lower()
        if key in COLORS:
            return COLORS[key]
        try:
            hue = int(key, 0)
        except ValueError:
            raise argparse.ArgumentTypeError(
                f"未知颜色 {value!r}，可用: {', '.join(COLORS)} 或 0-255"
            ) from None
    if not 0 <= hue <= 255:
        raise argparse.ArgumentTypeError("hue 必须在 0-255 之间")
    return hue


def parse_effect(value: str | int) -> int:
    if isinstance(value, int):
        effect = value
    else:
        key = value.strip().lower()
        if key in EFFECTS:
            return EFFECTS[key]
        try:
            effect = int(key, 0)
        except ValueError:
            raise argparse.ArgumentTypeError(
                f"未知效果 {value!r}，可用: {', '.join(sorted(EFFECTS))} 或 0-255"
            ) from None
    if not 0 <= effect <= 255:
        raise argparse.ArgumentTypeError("effect 必须在 0-255 之间")
    return effect


def plugin_log(message: str) -> None:
    """Small troubleshooting log when the OpenCode plugin invokes us."""
    if not os.environ.get("QMK_AGENT_INDICATOR_PLUGIN"):
        return
    path = os.environ.get("QMK_AGENT_INDICATOR_PLUGIN_LOG", "/tmp/qmk_agent_indicator_plugin.log")
    try:
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} pid={os.getpid()} {message}\n")
    except OSError:
        pass


def effect_name(effect: int) -> str:
    return EFFECT_NAMES.get(effect, f"effect-{effect}")


def hue_name(hue: int) -> str:
    if hue in HUE_NAMES:
        return HUE_NAMES[hue]
    return f"hue-{hue}"


def parse_device_spec(value: str) -> str:
    """Validate a device spec: VID:PID or BUS:ADDR (e.g. 1:19)."""
    try:
        left, right = value.split(":", 1)
        int(left, 16)
        int(right, 16)
    except ValueError:
        raise argparse.ArgumentTypeError(
            "设备格式应为 VID:PID（如 1209:5524）或 BUS:ADDR（如 1:19）"
        ) from None
    return value


def _read_sysfs(path: str) -> str:
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as handle:
            return handle.read().strip()
    except OSError:
        return ""


def parse_hid_report_descriptor(data: bytes) -> tuple[bool, int]:
    """Return (is_via_raw_hid, report_size).

    The VIA raw HID interface uses usage page 0xFF60 / usage 0x61 and a
    32- or 64-byte input/output report.
    """
    has_via = b"\x06\x60\xff\x09\x61" in data
    if not has_via:
        return False, 0

    report_size = 0
    report_count = 0
    in_bytes = 0
    out_bytes = 0
    index = 0
    while index < len(data):
        prefix = data[index]
        index += 1
        if prefix == 0xFE:  # long item
            if index + 1 >= len(data):
                break
            size = data[index + 1]
            index += 2 + size
            continue

        size = prefix & 0x03
        if size == 3:
            size = 4
        item_type = (prefix >> 2) & 0x03
        tag = (prefix >> 4) & 0x0F
        value = int.from_bytes(data[index : index + size], "little") if size else 0
        index += size

        if item_type == 0x01:  # Global
            if tag == 0x07:  # Report Size
                report_size = value
            elif tag == 0x08:  # Report Count
                report_count = value
        elif item_type == 0x00:  # Main
            if tag in (0x08, 0x09) and report_size:  # Input / Output
                size_bytes = (report_size * report_count) // 8
                if tag == 0x08:
                    in_bytes = max(in_bytes, size_bytes)
                else:
                    out_bytes = max(out_bytes, size_bytes)

    report_size = max(in_bytes, out_bytes) or 32
    return True, report_size


def _sysfs_via_devices() -> list[dict]:
    """Discover VIA raw HID keyboards via sysfs (Linux, no permission needed)."""
    devices: list[dict] = []
    for hidraw in sorted(glob.glob("/sys/class/hidraw/hidraw*")):
        node = os.path.basename(hidraw)
        dev_path = os.path.realpath(os.path.join(hidraw, "device"))

        try:
            with open(os.path.join(dev_path, "report_descriptor"), "rb") as handle:
                descriptor = handle.read()
        except OSError:
            continue

        is_via, report_size = parse_hid_report_descriptor(descriptor)
        if not is_via:
            continue

        uevent = _read_sysfs(os.path.join(dev_path, "uevent"))
        vid = pid = ""
        for line in uevent.splitlines():
            if line.startswith("HID_ID="):
                parts = line.split("=", 1)[1].split(":")
                if len(parts) == 3:
                    # HID_ID is 0003:00001209:00005525; keep the low 16 bits.
                    vid, pid = parts[1][-4:].lower(), parts[2][-4:].lower()

        # /sys/.../usb1/1-2/1-2:1.1/0003:VID:PID.XXXX -> USB interface 1-2:1.1
        interface_path = os.path.dirname(dev_path)
        usb_path = os.path.dirname(interface_path)
        bus = _read_sysfs(os.path.join(usb_path, "busnum"))
        address = _read_sysfs(os.path.join(usb_path, "devnum"))
        manufacturer = _read_sysfs(os.path.join(usb_path, "manufacturer"))
        product = _read_sysfs(os.path.join(usb_path, "product"))
        if not product:
            for line in uevent.splitlines():
                if line.startswith("HID_NAME="):
                    product = line.split("=", 1)[1]

        devices.append(
            {
                "hidraw": f"/dev/{node}",
                "vid": vid,
                "pid": pid,
                "manufacturer": manufacturer,
                "product": product,
                "report_size": report_size,
                "bus": bus,
                "address": address,
            }
        )
    return devices


def _hid_is_cython() -> bool:
    """True when the loaded ``hid`` module is trezor/cython-hidapi."""
    return (
        hidapi is not None
        and not hasattr(hidapi, "Device")
        and hasattr(hidapi, "device")
    )


def _hid_open_path(path: bytes):
    """Open a HID path with either hidapi binding.

    - ``hid`` (apmorton/pyhidapi): ``hid.Device(path=...)``
    - ``hidapi`` (trezor/cython-hidapi, module also named ``hid``):
      ``hid.device().open_path(...)``; easier on Windows because its wheel
      statically links hidapi.
    """
    if hasattr(hidapi, "Device"):
        return hidapi.Device(path=path)
    device = hidapi.device()
    device.open_path(path)
    return device


def _hid_read(device, size: int, timeout_ms: int):
    try:
        return device.read(size, timeout=timeout_ms)
    except TypeError:
        # trezor/cython-hidapi uses read(max_length, timeout_ms=...)
        return device.read(size, timeout_ms=timeout_ms)


def _hid_report_descriptor(device) -> bytes:
    return bytes(device.get_report_descriptor())


def _hidapi_usage_devices() -> list[dict]:
    """VIA interfaces reported with usage page 0xFF60 / usage 0x61."""
    results: list[dict] = []
    if hidapi is None:
        return results
    try:
        info_list = hidapi.enumerate()
    except Exception:
        return results

    for info in info_list:
        # Windows may report missing/zero usage for some devices.
        if info.get("usage_page") != 0xFF60 or info.get("usage") != 0x61:
            continue
        path = info.get("path")
        if isinstance(path, bytes):
            path = path.decode(errors="replace")
        if not path:
            continue
        results.append(
            {
                "hidraw": path,
                "vid": f'{info.get("vendor_id", 0):04x}',
                "pid": f'{info.get("product_id", 0):04x}',
                "manufacturer": info.get("manufacturer_string") or "",
                "product": info.get("product_string") or "",
                "report_size": 32,
                "bus": "",
                "address": "",
            }
        )
    return results


def _hidapi_probe_devices() -> list[dict]:
    """Open every HID device and check its report descriptor for VIA.

    Used as a fallback when hidapi enumeration does not provide the usage
    page/usage (seen on some Windows builds). No udev rule is involved.
    """
    results: list[dict] = []
    if hidapi is None:
        return results
    try:
        info_list = hidapi.enumerate()
    except Exception:
        return results

    for info in info_list:
        path = info.get("path")
        if isinstance(path, bytes):
            path = path.decode(errors="replace")
        if not path:
            continue
        try:
            device = _hid_open_path(path.encode())
            descriptor = _hid_report_descriptor(device)
            device.close()
        except Exception:
            continue
        is_via, report_size = parse_hid_report_descriptor(descriptor)
        if not is_via:
            continue
        results.append(
            {
                "hidraw": path,
                "vid": f'{info.get("vendor_id", 0):04x}',
                "pid": f'{info.get("product_id", 0):04x}',
                "manufacturer": info.get("manufacturer_string") or "",
                "product": info.get("product_string") or "",
                "report_size": report_size,
                "bus": "",
                "address": "",
            }
        )
    return results


def list_via_devices(probe: bool = False) -> list[dict]:
    """Discover VIA raw HID keyboards.

    Order: Linux sysfs + hidapi usage match. If nothing matched and
    ``probe`` is set, open each HID device and check its report descriptor
    (works on Windows/macOS where usage fields may be missing).
    """
    merged: dict[str, dict] = {}

    # trezor/cython-hidapi uses its own path form (``1-2:1.1``), not
    # ``/dev/hidrawN``, so its devices must come from probing/open_path.
    if not _hid_is_cython():
        for device in _sysfs_via_devices():
            merged[device["hidraw"]] = device
    for device in _hidapi_usage_devices():
        merged.setdefault(device["hidraw"], device)

    if not merged and probe:
        for device in _hidapi_probe_devices():
            merged.setdefault(device["hidraw"], device)

    devices = sorted(merged.values(), key=lambda item: item["hidraw"])

    # Unique display id: VID:PID normally, BUS:ADDR when there are duplicates.
    counts: dict[str, int] = {}
    for item in devices:
        key = f'{item["vid"]}:{item["pid"]}'
        counts[key] = counts.get(key, 0) + 1
    for item in devices:
        key = f'{item["vid"]}:{item["pid"]}'
        if counts[key] > 1 and item["bus"] and item["address"]:
            item["id"] = f'{item["bus"]}:{item["address"]}'
        else:
            item["id"] = key

    return devices


def load_config(path: Optional[str] = None) -> dict:
    config_path = Path(path).expanduser() if path else CONFIG_PATH
    try:
        payload = json.loads(config_path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, json.JSONDecodeError) as exc:
        raise ViaError(f"无法读取配置 {config_path}: {exc}") from exc
    return payload if isinstance(payload, dict) else {}


def load_device_from_config(path: Optional[str] = None) -> Optional[str]:
    device = load_config(path).get("device")
    return device if isinstance(device, str) and device.strip() else None


def load_state_config(name: str, path: Optional[str] = None) -> dict:
    if name not in DEFAULT_STATES:
        raise ViaError(f"未知状态 {name!r}，可用: {', '.join(DEFAULT_STATES)}")

    merged = dict(DEFAULT_STATES[name])
    config_path = Path(path).expanduser() if path else CONFIG_PATH
    payload = load_config(path)

    states = payload.get("states") if isinstance(payload, dict) else None
    state = states.get(name) if isinstance(states, dict) else None
    if isinstance(state, dict):
        for key in ("effect", "hue", "sat", "brightness", "speed"):
            value = state.get(key)
            if isinstance(value, int) and not isinstance(value, bool):
                merged[key] = value

    for key in ("effect", "hue", "sat", "brightness", "speed"):
        if not 0 <= merged[key] <= 255:
            raise ViaError(f"配置 {config_path} 的 {name}.{key} 必须在 0-255 之间")
    return merged


@contextlib.contextmanager
def device_lock(timeout: float):
    """Serialize access to the raw HID interface between short-lived runs."""
    try:
        import fcntl
    except ImportError:  # pragma: no cover - Windows fallback
        yield
        return

    lock_dir = Path(os.environ.get("XDG_RUNTIME_DIR") or tempfile.gettempdir())
    lock_path = lock_dir / "qmk_agent_indicator.lock"
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    lock_file = open(lock_path, "a+")
    try:
        deadline = time.monotonic() + timeout
        while True:
            try:
                fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise ViaError("另一个 qmk_agent_indicator 实例正在占用键盘") from None
                time.sleep(0.05)
        yield
    finally:
        with contextlib.suppress(Exception):
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)
        lock_file.close()


# ---------------------------------------------------------------------------
# VIA raw-HID client
# ---------------------------------------------------------------------------

@dataclass
class RgbState:
    brightness: int
    effect: int
    speed: int
    hue: int
    sat: int

    def describe(self) -> str:
        return (
            f"brightness={self.brightness} "
            f"effect={self.effect} ({effect_name(self.effect)}) "
            f"speed={self.speed} "
            f"color={hue_name(self.hue)} hue={self.hue} sat={self.sat}"
        )


class _ViaCommands:
    """VIA RGB commands shared by the hidapi and pyusb transports."""

    raw_size: int
    channel: int

    def _xfer(self, payload) -> bytes:  # pragma: no cover - overridden
        raise NotImplementedError

    def protocol_version(self) -> int:
        r = self._xfer([0x01])
        return (r[1] << 8) | r[2]

    def _xfer_channel(self, command: int, value_id: int, values: list[int]) -> bytes:
        """Send a custom-channel command, falling back from rgblight to rgb_matrix."""
        r = self._xfer([command, self.channel, value_id, *values])
        if r[0] == 0xFF and self.channel == CHANNEL:
            self.channel = CHANNEL_RGB_MATRIX
            r = self._xfer([command, self.channel, value_id, *values])
        return r

    def get_value(self, value_id: int) -> tuple[int, int]:
        r = self._xfer_channel(0x08, value_id, [])
        if r[0] == 0xFF:
            raise ViaError(f"键盘不支持 RGB value_id {value_id}")
        return r[3], r[4]

    def set_value(self, value_id: int, *values: int) -> None:
        r = self._xfer_channel(0x07, value_id, list(values))
        if r[0] == 0xFF:
            raise ViaError(f"键盘拒绝 RGB value_id {value_id}")

    def read_state(self) -> RgbState:
        brightness, _ = self.get_value(VALUE_BRIGHTNESS)
        effect, _ = self.get_value(VALUE_EFFECT)
        speed, _ = self.get_value(VALUE_SPEED)
        hue, sat = self.get_value(VALUE_COLOR)
        return RgbState(brightness, effect, speed, hue, sat)

    def save(self) -> None:
        self._xfer([0x09, self.channel, 0])

    def apply(
        self,
        *,
        effect: int,
        hue: int,
        sat: int,
        brightness: int,
        speed: int,
        save: bool = False,
    ) -> None:
        if not 0 <= brightness <= 255:
            raise ViaError("brightness 必须在 0-255 之间")
        if not 0 <= speed <= 255:
            raise ViaError("speed 必须在 0-255 之间")
        if not 0 <= sat <= 255:
            raise ViaError("saturation 必须在 0-255 之间")

        if effect == 0:
            self.set_value(VALUE_EFFECT, 0)
        else:
            self.set_value(VALUE_BRIGHTNESS, brightness)
            self.set_value(VALUE_SPEED, speed)
            self.set_value(VALUE_COLOR, hue, sat)
            # Set the effect last so the animation restarts from phase 0.
            self.set_value(VALUE_EFFECT, effect)

        if save:
            self.save()


class ViaKeyboard(_ViaCommands):
    def __init__(
        self,
        spec: Optional[str] = None,
        *,
        timeout: float = 1.0,
        retries: int = 3,
        dry_run: bool = False,
    ):
        self.spec = spec
        self.timeout = timeout
        self.retries = max(1, retries)
        self.dry_run = dry_run
        self.dev = None
        self.interface_number: Optional[int] = None
        self.detached = False
        self.device_name = ""
        self.raw_size = RAW_SIZE
        self.channel = CHANNEL

        if dry_run:
            self.device_name = "dry-run"
            return
        self._open(spec)

    # -- lifecycle ---------------------------------------------------------

    def _resolve_spec(self, spec: Optional[str]):
        if not spec:
            found = list_via_devices()
            if not found:
                raise ViaError(
                    "未发现 VIA raw HID 键盘。请确认设备已连接、固件支持 VIA，"
                    "或用 `python3 qmk_agent_indicator.py list` 查看可用设备。"
                )
            spec = found[0]["id"]

        spec = spec.strip()
        try:
            left, right = spec.split(":", 1)
            left_i = int(left, 16)
            right_i = int(right, 16)
        except ValueError:
            raise ViaError(f"无法解析设备 {spec!r}（应为 VID:PID 或 BUS:ADDR）") from None

        # VID:PID first, then BUS:ADDR (for duplicate identical devices).
        if left_i <= 0xFFFF and right_i <= 0xFFFF:
            dev = usb.core.find(idVendor=left_i, idProduct=right_i)
            if dev is not None:
                return dev, f"{left_i:04x}:{right_i:04x}"
        dev = usb.core.find(bus=left_i, address=right_i)
        if dev is not None:
            return dev, f"bus {left_i} addr {right_i}"
        raise ViaError(f"找不到设备 {spec}（可能未连接或权限不足）")

    @staticmethod
    def _find_interface(dev):
        for cfg in dev:
            for intf in cfg:
                endpoints = {ep.bEndpointAddress for ep in intf}
                if RAW_OUT in endpoints and RAW_IN in endpoints:
                    out_ep = next(ep for ep in intf if ep.bEndpointAddress == RAW_OUT)
                    in_ep = next(ep for ep in intf if ep.bEndpointAddress == RAW_IN)
                    size = max(out_ep.wMaxPacketSize, in_ep.wMaxPacketSize)
                    return intf, size
        return None, 0

    def _open(self, spec: Optional[str]) -> None:
        dev, name = self._resolve_spec(spec)
        interface, size = self._find_interface(dev)

        if interface is None:
            raise ViaError(
                f"{name} 没有找到 raw HID 接口（OUT 0x03 / IN 0x82）。"
                "该设备可能不支持 VIA raw HID。"
            )
        if size not in (32, 64):
            raise ViaError(
                f"{name} 的 raw HID 报告长度是 {size}，不是 32/64。"
                "该固件可能不支持标准 VIA raw HID。"
            )

        self.dev = dev
        self.interface_number = interface.bInterfaceNumber
        self.device_name = f"{name} ({dev.idVendor:04x}:{dev.idProduct:04x})"
        self.raw_size = size

        try:
            if self.dev.is_kernel_driver_active(self.interface_number):
                self.dev.detach_kernel_driver(self.interface_number)
                self.detached = True
        except (NotImplementedError, usb.core.USBError):
            pass

        try:
            usb.util.claim_interface(self.dev, self.interface_number)
        except usb.core.USBError as exc:
            self._cleanup_after_failed_open()
            if getattr(exc, "errno", None) == errno.EACCES or "Access denied" in str(exc):
                raise ViaError(permission_hint()) from exc
            raise ViaError(
                f"无法占用 raw HID 接口: {exc}\n"
                "如果 VIA / OpenRGB 正在使用键盘，请先关闭它们的实时刷新。"
            ) from exc

    def _cleanup_after_failed_open(self) -> None:
        if self.dev is None:
            return
        if self.detached and self.interface_number is not None:
            with contextlib.suppress(Exception):
                self.dev.attach_kernel_driver(self.interface_number)
        with contextlib.suppress(Exception):
            usb.util.dispose_resources(self.dev)
        self.dev = None
        self.detached = False

    def close(self) -> None:
        if self.dev is None:
            return
        if self.interface_number is not None:
            with contextlib.suppress(Exception):
                usb.util.release_interface(self.dev, self.interface_number)
            if self.detached:
                with contextlib.suppress(Exception):
                    self.dev.attach_kernel_driver(self.interface_number)
        with contextlib.suppress(Exception):
            usb.util.dispose_resources(self.dev)
        self.dev = None
        self.detached = False

    def __enter__(self) -> "ViaKeyboard":
        return self

    def __exit__(self, *_exc) -> None:
        self.close()

    # -- raw transfer ------------------------------------------------------

    def _xfer(self, payload: list[int] | bytes) -> bytes:
        data = bytes(payload).ljust(self.raw_size, b"\x00")[: self.raw_size]

        if self.dry_run:
            print(f"TX {data.hex(' ')}")
            return bytes(self.raw_size)

        last_error: Optional[Exception] = None
        for attempt in range(self.retries):
            try:
                self.dev.write(RAW_OUT, data, timeout=int(self.timeout * 1000))
                response = self.dev.read(
                    RAW_IN, self.raw_size, timeout=int(self.timeout * 1000)
                )
                return bytes(response).ljust(self.raw_size, b"\x00")[: self.raw_size]
            except usb.core.USBError as exc:
                last_error = exc
                if getattr(exc, "errno", None) == errno.EACCES or "Access denied" in str(exc):
                    raise ViaError(permission_hint()) from exc
                if attempt + 1 < self.retries:
                    time.sleep(0.05)

        raise ViaError(f"USB 通信失败: {last_error}")

    # VIA command methods live in _ViaCommands.


# ---------------------------------------------------------------------------
# hidapi transport
# ---------------------------------------------------------------------------


class HidKeyboard(_ViaCommands):
    """VIA keyboard over hidapi (no libusb, no kernel driver detach)."""

    def __init__(
        self,
        spec: Optional[str] = None,
        *,
        timeout: float = 1.0,
        retries: int = 3,
        dry_run: bool = False,
    ):
        self.spec = spec
        self.timeout = timeout
        self.retries = max(1, retries)
        self.dry_run = dry_run
        self.dev = None
        self.device_name = ""
        self.raw_size = RAW_SIZE
        self.channel = CHANNEL

        if dry_run:
            self.device_name = "dry-run"
            return
        self._open(spec)

    def _open(self, spec: Optional[str]) -> None:
        device = self._resolve_spec(spec)
        path = device["hidraw"]

        try:
            self.dev = _hid_open_path(path.encode())
        except Exception as exc:
            if "denied" in str(exc).lower() or "permission" in str(exc).lower():
                raise ViaError(permission_hint()) from exc
            raise ViaError(f"无法打开 {path}: {exc}") from exc

        try:
            descriptor = _hid_report_descriptor(self.dev)
            _is_via, report_size = parse_hid_report_descriptor(descriptor)
            if report_size in (32, 64):
                self.raw_size = report_size
        except Exception:
            pass

        name = device.get("product") or device.get("id") or path
        vid = device.get("vid", "")
        pid = device.get("pid", "")
        self.device_name = f"{name} ({vid}:{pid})" if vid and pid else name

    def _resolve_spec(self, spec: Optional[str]) -> dict:
        if not spec:
            devices = list_via_devices(probe=True)
            if not devices:
                raise ViaError(
                    "未发现 VIA raw HID 键盘。请确认设备已连接、固件支持 VIA，"
                    "或运行 `python3 qmk_agent_indicator.py list --all` 查看系统 HID 设备。"
                )
            return devices[0]

        spec = spec.strip()

        # Direct hidraw path (Linux).
        if spec.startswith("/dev/") or spec.startswith("hidraw"):
            path = spec if spec.startswith("/") else f"/dev/{spec}"
            return {
                "hidraw": path,
                "vid": "",
                "pid": "",
                "product": "",
                "manufacturer": "",
            }

        try:
            left, right = spec.split(":", 1)
            a = int(left, 16)
            b = int(right, 16)
        except ValueError:
            a = b = None

        def find(devices):
            for device in devices:
                if device["id"] == spec:
                    return device
            if a is not None and b is not None and a <= 0xFFFF:
                key_vid = f"{a:04x}"
                key_pid = f"{b:04x}"
                for device in devices:
                    if device["vid"] == key_vid and device["pid"] == key_pid:
                        return device
            if a is not None:
                for device in devices:
                    if (
                        device["bus"]
                        and device["address"]
                        and f'{device["bus"]}:{device["address"]}' == spec
                    ):
                        return device
            return None

        found = find(list_via_devices(probe=False))
        if found is not None:
            return found

        # Windows/macOS may not report usage page/usage, so probe once.
        found = find(list_via_devices(probe=True))
        if found is not None:
            return found

        raise ViaError(
            f"找不到设备 {spec}（可能未连接、固件不支持 VIA，或权限不足）。"
            "可用 `python3 qmk_agent_indicator.py list --all` 查看系统 HID 设备。"
        )

    def _xfer(self, payload: list[int] | bytes) -> bytes:
        data = bytes(payload).ljust(self.raw_size, b"\x00")[: self.raw_size]

        if self.dry_run:
            print(f"TX {data.hex(' ')}")
            return bytes(self.raw_size)

        last_error: Optional[Exception] = None
        for attempt in range(self.retries):
            try:
                # hidapi expects a leading report number; VIA uses report 0.
                self.dev.write(b"\x00" + data)
                response = _hid_read(self.dev, self.raw_size, int(self.timeout * 1000))
                if response:
                    return bytes(response).ljust(self.raw_size, b"\x00")[: self.raw_size]
                last_error = ViaError("读取超时")
            except Exception as exc:
                last_error = exc
                if "denied" in str(exc).lower() or "permission" in str(exc).lower():
                    raise ViaError(permission_hint()) from exc
            if attempt + 1 < self.retries:
                time.sleep(0.05)

        raise ViaError(f"hidapi 通信失败: {last_error}")

    def close(self) -> None:
        if self.dev is not None:
            with contextlib.suppress(Exception):
                self.dev.close()
            self.dev = None

    def __enter__(self) -> "HidKeyboard":
        return self

    def __exit__(self, *_exc) -> None:
        self.close()


def make_keyboard(args: argparse.Namespace):
    spec = getattr(args, "device", None) or os.environ.get("QMK_AGENT_INDICATOR_DEVICE")
    if not spec and hasattr(args, "config"):
        spec = load_device_from_config(getattr(args, "config", None))

    backend = getattr(args, "backend", None) or os.environ.get(
        "QMK_AGENT_INDICATOR_BACKEND", "auto"
    )
    if backend == "auto":
        backend = "hidapi" if hidapi is not None else "pyusb"

    if backend == "hidapi":
        if hidapi is None:
            raise ViaError("未安装 hid 包：python3 -m pip install hid")
        return HidKeyboard(
            spec,
            timeout=args.timeout,
            retries=args.retries,
            dry_run=args.dry_run,
        )
    if backend == "pyusb":
        if usb is None:
            raise ViaError("未安装 pyusb：python3 -m pip install pyusb")
        return ViaKeyboard(
            spec,
            timeout=args.timeout,
            retries=args.retries,
            dry_run=args.dry_run,
        )
    raise ViaError(f"未知 backend {backend!r}（可选 auto/hidapi/pyusb）")


# ---------------------------------------------------------------------------
# State application
# ---------------------------------------------------------------------------

def apply_state(
    args: argparse.Namespace,
    *,
    effect: int,
    hue: int,
    sat: int,
    brightness: int,
    speed: int,
) -> None:
    with device_lock(args.lock_timeout):
        with make_keyboard(args) as kb:
            kb.apply(
                effect=effect,
                hue=hue,
                sat=sat,
                brightness=brightness,
                speed=speed,
                save=args.save,
            )
            if args.verbose and not args.dry_run:
                state = kb.read_state()
                print(f"[qmk] {state.describe()}")


def apply_busy(args: argparse.Namespace) -> None:
    hue = parse_hue(getattr(args, "color", COLORS["blue"]))
    speed = getattr(args, "speed", BUSY_SPEED)
    apply_state(
        args,
        effect=EFFECTS["knight1"],
        hue=hue,
        sat=255,
        brightness=args.brightness,
        speed=speed,
    )
    print(
        f"[qmk] busy: knight1 / {hue_name(hue)} "
        f"(effect={EFFECTS['knight1']}, speed={speed})"
    )


def apply_waiting(args: argparse.Namespace) -> None:
    hue = parse_hue(getattr(args, "color", COLORS["orange"]))
    speed = getattr(args, "speed", WAITING_SPEED)
    apply_state(
        args,
        effect=EFFECTS["breath"],
        hue=hue,
        sat=255,
        brightness=args.brightness,
        speed=speed,
    )
    print(
        f"[qmk] waiting: breath / {hue_name(hue)} "
        f"(effect={EFFECTS['breath']}, speed={speed})"
    )


def apply_error(args: argparse.Namespace) -> None:
    hue = parse_hue(getattr(args, "color", COLORS["red"]))
    speed = getattr(args, "speed", WAITING_SPEED)
    apply_state(
        args,
        effect=EFFECTS["breath"],
        hue=hue,
        sat=255,
        brightness=args.brightness,
        speed=speed,
    )
    print(
        f"[qmk] error: breath / {hue_name(hue)} "
        f"(effect={EFFECTS['breath']}, speed={speed})"
    )


def apply_done(args: argparse.Namespace) -> None:
    hue = parse_hue(getattr(args, "color", COLORS["green"]))
    speed = getattr(args, "speed", DONE_SPEED)
    apply_state(
        args,
        effect=EFFECTS["breath"],
        hue=hue,
        sat=255,
        brightness=args.brightness,
        speed=speed,
    )
    print(
        f"[qmk] done: breath / {hue_name(hue)} "
        f"(effect={EFFECTS['breath']}, speed={speed})"
    )


def apply_off(args: argparse.Namespace) -> None:
    apply_state(
        args,
        effect=0,
        hue=0,
        sat=0,
        brightness=0,
        speed=0,
    )
    print("[qmk] off")


def apply_state_name(args: argparse.Namespace, name: str) -> None:
    """Apply one of busy/waiting/done using the TUI configuration file."""
    cfg = load_state_config(name, getattr(args, "config", None))
    apply_state(
        args,
        effect=cfg["effect"],
        hue=cfg["hue"],
        sat=cfg["sat"],
        brightness=cfg["brightness"],
        speed=cfg["speed"],
    )
    print(
        f"[qmk] state {name}: {effect_name(cfg['effect'])} / "
        f"{hue_name(cfg['hue'])} (effect={cfg['effect']}, hue={cfg['hue']}, "
        f"sat={cfg['sat']}, brightness={cfg['brightness']}, speed={cfg['speed']})"
    )


# ---------------------------------------------------------------------------
# OpenCode watcher
# ---------------------------------------------------------------------------

def opencode_api_json(opencode: str, path: str, directory: Optional[str] = None):
    if directory:
        separator = "&" if "?" in path else "?"
        path = (
            f"{path}{separator}location%5Bdirectory%5D="
            f"{quote(directory, safe='')}"
        )

    proc = subprocess.run(
        [opencode, "api", "get", path],
        capture_output=True,
        text=True,
        timeout=15,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or f"opencode api exited {proc.returncode}")

    out = proc.stdout.strip()
    try:
        payload = json.loads(out)
    except json.JSONDecodeError:
        start = out.find("{")
        end = out.rfind("}")
        if start < 0 or end < start:
            raise RuntimeError(f"无法解析 opencode 输出: {out!r}") from None
        payload = json.loads(out[start : end + 1])

    return payload.get("data")


def opencode_active_sessions(opencode: str, directory: Optional[str] = None) -> dict:
    return opencode_api_json(opencode, "/api/session/active", directory) or {}


def opencode_has_pending_prompt(opencode: str, directory: Optional[str] = None) -> bool:
    forms = opencode_api_json(opencode, "/api/form", directory) or []
    permissions = opencode_api_json(opencode, "/api/permission/request", directory) or []
    return bool(forms or permissions)


def opencode_has_mcp_error(opencode: str, directory: Optional[str] = None) -> bool:
    servers = opencode_api_json(opencode, "/api/mcp", directory) or []
    for server in servers:
        status = (server or {}).get("status")
        name = status.get("status") if isinstance(status, dict) else status
        if name in ("failed", "needs_auth"):
            return True
    return False


def cmd_watch(args: argparse.Namespace) -> int:
    opencode = args.opencode or shutil.which("opencode") or "opencode"
    directory = args.directory or os.getcwd()
    print(
        f"[qmk] watching OpenCode ({opencode}, {directory}); Ctrl-C to stop",
        flush=True,
    )
    last_state: Optional[str] = None
    last_error_at = 0.0
    first = True

    while True:
        try:
            sessions = opencode_active_sessions(opencode, directory)
            waiting = opencode_has_pending_prompt(opencode, directory)
            mcp_error = opencode_has_mcp_error(opencode, directory)
        except Exception as exc:
            print(f"[qmk] 读取 OpenCode 状态失败: {exc}", file=sys.stderr, flush=True)
            time.sleep(args.interval)
            continue

        if mcp_error:
            state = "error"
        elif waiting:
            state = "waiting"
        elif sessions:
            state = "busy"
        else:
            state = "done"

        if first and args.initial == "leave":
            last_state = state
        elif state != last_state:
            try:
                apply_state_name(args, state)
                last_state = state
            except ViaError as exc:
                now = time.monotonic()
                if now - last_error_at >= 5.0:
                    print(f"[qmk] 切换灯光失败: {exc}", file=sys.stderr, flush=True)
                    last_error_at = now

        first = False
        time.sleep(args.interval)


def cmd_demo(args: argparse.Namespace) -> int:
    apply_busy(args)
    time.sleep(args.busy_seconds)
    apply_done(args)
    return 0


def cmd_list(args: argparse.Namespace) -> int:
    if args.all:
        if hidapi is None:
            print("[qmk] 无法导入 hid 包：", file=sys.stderr)
            print(import_error_text(), file=sys.stderr)
            return 1
        for info in hidapi.enumerate():
            path = info.get("path")
            if isinstance(path, bytes):
                path = path.decode(errors="replace")
            print(
                f'[hid] vid={info.get("vendor_id", 0):04x} '
                f'pid={info.get("product_id", 0):04x} '
                f'usage_page={info.get("usage_page", 0):#06x} '
                f'usage={info.get("usage", 0):#06x} '
                f'if={info.get("interface_number", -1)} '
                f'{info.get("product_string", "")!r} {path}'
            )
        return 0

    devices = list_via_devices(probe=not args.no_probe)

    if args.json:
        print(json.dumps(devices, ensure_ascii=False, indent=2))
        return 0

    if args.udev:
        vids = sorted({device["vid"] for device in devices if device["vid"]})
        if not vids:
            print("[qmk] 未发现设备；请先连接键盘再运行。", file=sys.stderr)
            return 1
        for vid in vids:
            # hidapi uses /dev/hidraw*; no libusb / USB node rule needed.
            print(
                f'KERNEL=="hidraw*", ATTRS{{idVendor}}=="{vid}", '
                'MODE="0660", GROUP="plugdev", TAG+="uaccess"'
            )
        return 0

    if not devices:
        print("[qmk] 未发现 VIA raw HID 键盘（usage page 0xFF60 / usage 0x61）")
        print("[qmk] 运行 `python3 qmk_agent_indicator.py list --all` 查看系统 HID 设备。")
        if hidapi is None:
            print("[qmk] 提示：无法导入 hid 包：")
            print(import_error_text())
        return 1

    for device in devices:
        name = " ".join(
            part for part in (device["manufacturer"], device["product"]) if part
        )
        print(
            f'[qmk] {device["id"]:>9}  {name}  '
            f'report={device["report_size"]}B  '
            f'{device["hidraw"]}  bus={device["bus"]} addr={device["address"]}'
        )
    return 0


def cmd_status(args: argparse.Namespace) -> int:
    with device_lock(args.lock_timeout):
        with make_keyboard(args) as kb:
            if not args.dry_run:
                version = kb.protocol_version()
                print(f"[qmk] device: {kb.device_name}")
                print(f"[qmk] VIA protocol: 0x{version:04x}")
            state = kb.read_state()
            print(f"[qmk] {state.describe()}")
    return 0


def cmd_apply(args: argparse.Namespace) -> int:
    effect = parse_effect(args.effect)
    hue = parse_hue(args.color)
    apply_state(
        args,
        effect=effect,
        hue=hue,
        sat=args.sat,
        brightness=args.brightness,
        speed=args.speed,
    )
    print(
        f"[qmk] apply: {effect_name(effect)} / {hue_name(hue)} "
        f"(effect={effect}, hue={hue}, sat={args.sat}, "
        f"brightness={args.brightness}, speed={args.speed})"
    )
    return 0


def cmd_state(args: argparse.Namespace) -> int:
    apply_state_name(args, args.name)
    return 0


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def build_parser() -> argparse.ArgumentParser:
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument(
        "--device",
        help="VID:PID（如 1209:5524）或 BUS:ADDR（如 1:19）；默认自动检测 VIA 设备",
    )
    common.add_argument(
        "--brightness",
        type=int,
        default=DEFAULT_BRIGHTNESS,
        help=f"亮度 0-255（默认 {DEFAULT_BRIGHTNESS}）",
    )
    common.add_argument("--save", action="store_true", help="把当前 RGB 设置写入键盘 Data Flash")
    common.add_argument("--dry-run", action="store_true", help="只打印 VIA 数据包，不访问 USB")
    common.add_argument(
        "--backend",
        choices=["auto", "hidapi", "pyusb"],
        default=None,
        help="传输后端（默认 auto：优先 hidapi，其次 pyusb）",
    )
    common.add_argument("--timeout", type=float, default=1.0, help="USB 超时秒数（默认 1.0）")
    common.add_argument("--retries", type=int, default=3, help="USB 重试次数（默认 3）")
    common.add_argument(
        "--lock-timeout", type=float, default=5.0, help="等待其他实例释放键盘的秒数（默认 5）"
    )
    common.add_argument("--verbose", "-v", action="store_true")

    parser = argparse.ArgumentParser(
        description="QMK-Agent-Indicator：OpenCode 状态指示灯（VIA raw HID）",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "默认状态:\n"
            "  busy    = Knight 1 蓝色 (effect 20, hue 170)\n"
            "  waiting = 橙色呼吸    (effect 2,  hue 21)\n"
            "  done    = 全绿呼吸    (effect 2,  hue 85)\n"
            "  error   = 红色呼吸    (effect 2,  hue 0)\n"
        ),
    )
    sub = parser.add_subparsers(dest="command")

    p = sub.add_parser("busy", parents=[common], help="任务运行中：蓝色 Knight 1")
    p.add_argument("--color", type=parse_hue, default=COLORS["blue"], help="颜色名或 hue 0-255（默认 blue）")
    p.add_argument("--speed", type=int, default=BUSY_SPEED, help=f"速度 0-255（默认 {BUSY_SPEED}）")
    p.set_defaults(func=apply_busy)

    p = sub.add_parser(
        "waiting",
        aliases=["ask"],
        parents=[common],
        help="等待用户回答/授权：橙色呼吸",
    )
    p.add_argument("--color", type=parse_hue, default=COLORS["orange"], help="颜色名或 hue 0-255（默认 orange）")
    p.add_argument("--speed", type=int, default=WAITING_SPEED, help=f"速度 0-255（默认 {WAITING_SPEED}）")
    p.set_defaults(func=apply_waiting)

    p = sub.add_parser(
        "error",
        aliases=["err"],
        parents=[common],
        help="模型/MCP API 错误：红色呼吸",
    )
    p.add_argument("--color", type=parse_hue, default=COLORS["red"], help="颜色名或 hue 0-255（默认 red）")
    p.add_argument("--speed", type=int, default=WAITING_SPEED, help=f"速度 0-255（默认 {WAITING_SPEED}）")
    p.set_defaults(func=apply_error)

    p = sub.add_parser("done", parents=[common], help="任务完成：全绿呼吸")
    p.add_argument("--color", type=parse_hue, default=COLORS["green"], help="颜色名或 hue 0-255（默认 green）")
    p.add_argument("--speed", type=int, default=DONE_SPEED, help=f"速度 0-255（默认 {DONE_SPEED}）")
    p.set_defaults(func=apply_done)

    p = sub.add_parser("off", parents=[common], help="关闭灯光")
    p.set_defaults(func=apply_off)

    p = sub.add_parser("list", help="列出兼容的 VIA raw HID 键盘")
    p.add_argument("--json", action="store_true", help="输出 JSON（给 TUI/脚本用）")
    p.add_argument("--udev", action="store_true", help="打印对应 VID 的 hidraw 规则")
    p.add_argument(
        "--all",
        action="store_true",
        help="列出系统上所有 HID 设备（排查用，含 usage page）",
    )
    p.add_argument(
        "--no-probe",
        action="store_true",
        help="不逐个打开 HID 设备探测 report descriptor",
    )
    p.set_defaults(func=cmd_list)

    p = sub.add_parser("status", parents=[common], help="读取当前 VIA RGB 状态")
    p.set_defaults(func=cmd_status)

    p = sub.add_parser("apply", parents=[common], help="设置任意效果/颜色")
    p.add_argument("--effect", type=parse_effect, required=True, help="效果名或编号，例如 knight1 / breath / 20")
    p.add_argument("--color", type=parse_hue, default=COLORS["blue"], help="颜色名或 hue 0-255（默认 blue）")
    p.add_argument("--sat", type=int, default=255, help="饱和度 0-255（默认 255）")
    p.add_argument("--speed", type=int, default=DONE_SPEED, help=f"速度 0-255（默认 {DONE_SPEED}）")
    p.set_defaults(func=cmd_apply)

    p = sub.add_parser(
        "state",
        parents=[common],
        help="按 .opencode/qmk-agent-indicator.json 应用 busy/waiting/done",
    )
    p.add_argument("name", choices=["busy", "waiting", "done", "error"])
    p.add_argument(
        "--config",
        help="配置文件路径（默认 <脚本目录>/.opencode/qmk-agent-indicator.json）",
    )
    p.set_defaults(func=cmd_state)

    p = sub.add_parser("demo", parents=[common], help="演示 busy -> done")
    p.add_argument("--busy-seconds", type=float, default=3.0, help="busy 持续时间（默认 3 秒）")
    p.set_defaults(func=cmd_demo)

    p = sub.add_parser(
        "watch",
        parents=[common],
        help="监听 OpenCode 状态并自动切换 busy/waiting/done",
    )
    p.add_argument("--interval", type=float, default=1.0, help="轮询间隔秒数（默认 1.0）")
    p.add_argument("--opencode", help="opencode 可执行文件路径（默认从 PATH 查找）")
    p.add_argument(
        "--directory",
        help="OpenCode 项目目录（默认当前目录；用于查询该项目的待回答表单/授权）",
    )
    p.add_argument(
        "--config",
        help="状态配置文件路径（默认 <脚本目录>/.opencode/qmk-agent-indicator.json）",
    )
    p.add_argument(
        "--initial",
        choices=["auto", "leave"],
        default="auto",
        help="启动时 auto=立即应用当前状态，leave=不改变灯光（默认 auto）",
    )
    p.set_defaults(func=cmd_watch)

    return parser


def main(argv: Optional[list[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if not getattr(args, "func", None):
        parser.print_help()
        return 2

    plugin_log("start " + " ".join(argv if argv is not None else sys.argv[1:]))
    try:
        code = args.func(args) or 0
    except ViaError as exc:
        print(f"[qmk] 错误: {exc}", file=sys.stderr)
        plugin_log(f"error {exc}")
        code = 1
    except argparse.ArgumentTypeError as exc:
        print(f"[qmk] 参数错误: {exc}", file=sys.stderr)
        plugin_log(f"argument error {exc}")
        code = 2
    except KeyboardInterrupt:
        print("\n[qmk] stopped", file=sys.stderr)
        code = 130
    plugin_log(f"exit {code}")
    return code


if __name__ == "__main__":
    raise SystemExit(main())
