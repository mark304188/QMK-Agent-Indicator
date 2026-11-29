/**
 * VIA raw HID transport in pure TypeScript (node-hid / hidapi).
 * No Python, no libusb driver detach.
 */

import { HIDAsync, devices } from "node-hid"

export interface RgbState {
  brightness: number
  effect: number
  speed: number
  hue: number
  sat: number
}

export interface ViaDevice {
  path: string
  vendorId: number
  productId: number
  product?: string
  manufacturer?: string
  usagePage?: number
  usage?: number
}

export interface ApplyOptions {
  effect: number
  hue: number
  sat: number
  brightness: number
  speed: number
  save?: boolean
}

const RAW_SIZE = 32
const CHANNEL_RGBLIGHT = 2
const CHANNEL_RGB_MATRIX = 3
const TIMEOUT_MS = 1000

const VALUE_BRIGHTNESS = 1
const VALUE_EFFECT = 2
const VALUE_SPEED = 3
const VALUE_COLOR = 4

const VIA_USAGE_PAGE = 0xff60
const VIA_USAGE = 0x61

function isValidPath(path?: string): path is string {
  return typeof path === "string" && path.length > 0
}

/** All VIA raw HID interfaces currently attached. */
export function listViaDevices(): ViaDevice[] {
  return devices()
    .filter(
      (d) =>
        d.usagePage === VIA_USAGE_PAGE &&
        d.usage === VIA_USAGE &&
        isValidPath(d.path),
    )
    .map((d) => ({
      path: d.path as string,
      vendorId: d.vendorId,
      productId: d.productId,
      product: d.product,
      manufacturer: d.manufacturer,
      usagePage: d.usagePage,
      usage: d.usage,
    }))
}

function formatId(device: ViaDevice): string {
  const vid = device.vendorId.toString(16).padStart(4, "0")
  const pid = device.productId.toString(16).padStart(4, "0")
  return `${vid}:${pid}`
}

export class ViaKeyboard {
  private dev: HIDAsync | null = null
  private channel = CHANNEL_RGBLIGHT
  private rawSize = RAW_SIZE

  name = ""
  path = ""

  static async open(spec?: string): Promise<ViaKeyboard> {
    const keyboard = new ViaKeyboard()
    await keyboard.connect(spec)
    return keyboard
  }

  private async connect(spec?: string): Promise<void> {
    const list = listViaDevices()
    if (list.length === 0) {
      throw new Error(
        "no VIA raw HID device found (usage page 0xFF60 / usage 0x61)",
      )
    }

    let device: ViaDevice | undefined

    if (!spec) {
      device = list[0]
    } else if (spec.includes("/")) {
      device = list.find((d) => d.path === spec)
    } else if (/^[0-9a-fA-F]+:[0-9a-fA-F]+$/.test(spec)) {
      const [rawVid, rawPid] = spec.split(":")
      const vid = parseInt(rawVid, 16)
      const pid = parseInt(rawPid, 16)
      device = list.find((d) => d.vendorId === vid && d.productId === pid)
    }

    if (!device) throw new Error(`no VIA device matched ${spec ?? "(auto)"}`)

    this.dev = await HIDAsync.open(device.path)
    this.path = device.path
    this.name = `${device.product ?? device.path} (${formatId(device)})`
  }

  private async xfer(payload: number[] | Buffer): Promise<Buffer> {
    if (!this.dev) throw new Error("device not open")

    const data = Buffer.alloc(this.rawSize)
    Buffer.from(payload).copy(data)

    // hidapi expects a leading report number; VIA uses report 0.
    await this.dev.write(Buffer.concat([Buffer.from([0]), data]))

    const response = await this.dev.read(TIMEOUT_MS)
    if (!response) throw new Error("read timeout")

    let buffer = Buffer.from(response)
    if (buffer.length === this.rawSize + 1 && buffer[0] === 0) {
      buffer = buffer.subarray(1)
    }

    const out = Buffer.alloc(this.rawSize)
    buffer.copy(out)
    return out
  }

  async protocolVersion(): Promise<number> {
    const r = await this.xfer([0x01])
    return (r[1] << 8) | r[2]
  }

  private async xferChannel(
    command: number,
    valueId: number,
    values: number[],
  ): Promise<Buffer> {
    let r = await this.xfer([command, this.channel, valueId, ...values])
    if (r[0] === 0xff && this.channel === CHANNEL_RGBLIGHT) {
      this.channel = CHANNEL_RGB_MATRIX
      r = await this.xfer([command, this.channel, valueId, ...values])
    }
    return r
  }

  async getValue(valueId: number): Promise<[number, number]> {
    const r = await this.xferChannel(0x08, valueId, [])
    if (r[0] === 0xff) throw new Error(`unsupported RGB value ${valueId}`)
    return [r[3], r[4]]
  }

  async setValue(valueId: number, ...values: number[]): Promise<void> {
    const r = await this.xferChannel(0x07, valueId, values)
    if (r[0] === 0xff) throw new Error(`rejected RGB value ${valueId}`)
  }

  async readState(): Promise<RgbState> {
    const [brightness] = await this.getValue(VALUE_BRIGHTNESS)
    const [effect] = await this.getValue(VALUE_EFFECT)
    const [speed] = await this.getValue(VALUE_SPEED)
    const [hue, sat] = await this.getValue(VALUE_COLOR)
    return { brightness, effect, speed, hue, sat }
  }

  async save(): Promise<void> {
    await this.xfer([0x09, this.channel, 0])
  }

  async apply(opts: ApplyOptions): Promise<void> {
    const { effect, hue, sat, brightness, speed, save } = opts

    if (effect === 0) {
      await this.setValue(VALUE_EFFECT, 0)
    } else {
      await this.setValue(VALUE_BRIGHTNESS, brightness)
      await this.setValue(VALUE_SPEED, speed)
      await this.setValue(VALUE_COLOR, hue, sat)
      // Effect last so the animation restarts from phase 0.
      await this.setValue(VALUE_EFFECT, effect)
    }

    if (save) await this.save()
  }

  async close(): Promise<void> {
    if (this.dev) {
      await this.dev.close()
      this.dev = null
    }
  }
}
