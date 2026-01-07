import { Buffer } from "node:buffer";

export class FrameParser {
  private buffer: Buffer = Buffer.alloc(0);

  push(chunk: Buffer, onMessage: (message: unknown) => void) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 4) {
      const length = this.buffer.readUInt32LE(0);
      if (this.buffer.length < 4 + length) {
        return;
      }
      const jsonBytes = this.buffer.subarray(4, 4 + length);
      const jsonText = jsonBytes.toString("utf8");
      const message = JSON.parse(jsonText) as unknown;
      onMessage(message);
      this.buffer = this.buffer.subarray(4 + length);
    }
  }
}

export function encodeFrame(message: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(message), "utf8");
  const frame = Buffer.alloc(4 + json.length);
  frame.writeUInt32LE(json.length, 0);
  json.copy(frame, 4);
  return frame;
}

export function writeFrame(stream: NodeJS.WritableStream, message: unknown) {
  stream.write(encodeFrame(message));
}
