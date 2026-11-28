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

export interface PadPacket {
  peak: number;
  onset: number;
}

export function parsePadPacket(line: string): PadPacket | null {
  const csv = /^(\d+),(\d+),(\d+)$/.exec(line.trim());
  const legacy = /^GOLPE \| intensidad: (\d+)\/1023 \| tiempo: (\d+) ms$/.exec(line.trim());
  if (!csv && !legacy) return null;
  if (csv && Number(csv[1]) !== 1) return null;
  const peak = Number(csv?.[2] ?? legacy![1]);
  const stamp = Number(csv?.[3] ?? legacy![2]);
  if (peak > 1023 || stamp > 0xffffffff) return null;
  // The legacy sketch sends millis() after measuring the peak. CSV sends the onset.
  return {peak, onset: csv ? stamp : (stamp - 15) >>> 0};
}

export class PadClock {
  private lastOnset = -1;
  private samples: {received: number; offset: number}[] = [];

  time(packet: PadPacket, received: number) {
    // Recent fast deliveries bound USB jitter without assuming the Arduino
    // and browser clocks keep the same rate. Both sketches measure peak for 15 ms.
    if (packet.onset < this.lastOnset) this.samples = [];
    const offset = received - 15 - packet.onset;
    this.lastOnset = packet.onset;
    this.samples = this.samples.filter(sample => received - sample.received < 3000);
    this.samples.push({received, offset});
    return packet.onset + Math.min(...this.samples.map(sample => sample.offset));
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
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) return;
        const received = performance.now();
        for (const char of decoder.decode(value, {stream: true})) {
          if (char === '\n') {
            const packet = overflow ? null : parsePadPacket(line);
            if (packet) onHit(packet, received);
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
