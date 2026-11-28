interface SerialPort {
  readable: ReadableStream<Uint8Array> | null;
  open(options: {baudRate: number}): Promise<void>;
  close(): Promise<void>;
}

interface Serial {
  requestPort(): Promise<SerialPort>;
}

export function browserSerial() {
  return (window.navigator as Navigator & {serial?: Serial}).serial;
}

interface PadTiming {
  readonly peakWindowMs: number;
  readonly minHitIntervalMs: number;
}

export const DEFAULT_PAD_TIMING: PadTiming = {peakWindowMs: 15, minHitIntervalMs: 95};

export interface PadPacket {
  peak: number;
  onset: number;
  timing: PadTiming;
}

function parsePadTiming(line: string): PadTiming | undefined {
  const match = /^BATA,(\d{1,3}),(\d{1,3})$/.exec(line.trim());
  if (!match) return;
  const peakWindowMs = Number(match[1]);
  const minHitIntervalMs = Number(match[2]);
  if (peakWindowMs > 0 && minHitIntervalMs >= peakWindowMs) return {peakWindowMs, minHitIntervalMs};
}

export function parsePadPacket(line: string, timing = DEFAULT_PAD_TIMING): PadPacket | null {
  const csv = /^(\d+),(\d+),(\d+)$/.exec(line.trim());
  const legacy = /^GOLPE \| intensidad: (\d+)\/1023 \| tiempo: (\d+) ms$/.exec(line.trim());
  if (!csv && !legacy) return null;
  if (csv && Number(csv[1]) !== 1) return null;
  const peak = Number(csv?.[2] ?? legacy![1]);
  const stamp = Number(csv?.[3] ?? legacy![2]);
  if (peak > 1023 || stamp > 0xffffffff) return null;
  // The old text format reports when peak measurement ends. CSV reports the onset.
  return {peak, onset: csv ? stamp : (stamp - timing.peakWindowMs) >>> 0, timing};
}

export class PadClock {
  private lastOnset = -1;
  private peakWindowMs = DEFAULT_PAD_TIMING.peakWindowMs;
  private samples: {received: number; offset: number}[] = [];

  time(packet: PadPacket, received: number) {
    // Recent fast deliveries bound USB jitter without assuming the Arduino
    // and browser clocks keep the same rate.
    const {onset, timing: {peakWindowMs}} = packet;
    if (onset < this.lastOnset || peakWindowMs !== this.peakWindowMs) this.samples = [];
    const offset = received - peakWindowMs - onset;
    this.lastOnset = onset;
    this.peakWindowMs = peakWindowMs;
    this.samples = this.samples.filter(sample => received - sample.received < 3000);
    this.samples.push({received, offset});
    return onset + Math.min(...this.samples.map(sample => sample.offset));
  }
}

export async function openPad(serial: Serial) {
  const port = await serial.requestPort();
  await port.open({baudRate: 115200});
  const reader = port.readable?.getReader();
  if (!reader) {
    await port.close();
    throw new Error('Serial port has no readable stream');
  }
  const read = async (onHit: (packet: PadPacket, received: number) => void) => {
    const decoder = new TextDecoder();
    let line = '';
    let overflow = false;
    let timing = DEFAULT_PAD_TIMING;
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) return;
        const received = performance.now();
        for (const char of decoder.decode(value, {stream: true})) {
          if (char === '\n') {
            const packet = overflow ? null : parsePadPacket(line, timing);
            if (packet) onHit(packet, received);
            else if (!overflow) timing = parsePadTiming(line) ?? timing;
            line = '';
            overflow = false;
          } else if (line.length < 128) {
            line += char;
          } else {
            overflow = true;
          }
        }
      }
    } finally {
      reader.releaseLock();
      await port.close().catch(() => {}); // The port may already be unplugged.
    }
  };
  return {read, cancel: () => reader.cancel()};
}
