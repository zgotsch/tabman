import { describe, expect, test } from "bun:test";
import { FrameParser, encodeFrame } from "../src/framing";

function concatBuffers(buffers: Buffer[]) {
  return Buffer.concat(buffers);
}

describe("framing", () => {
  test("encodes and parses a single frame", () => {
    const parser = new FrameParser();
    const received: unknown[] = [];
    const frame = encodeFrame({ hello: "world" });

    parser.push(frame, (message) => received.push(message));

    expect(received).toEqual([{ hello: "world" }]);
  });

  test("parses multiple frames in one chunk", () => {
    const parser = new FrameParser();
    const received: unknown[] = [];
    const frame1 = encodeFrame({ id: 1 });
    const frame2 = encodeFrame({ id: 2 });

    parser.push(concatBuffers([frame1, frame2]), (message) => received.push(message));

    expect(received).toEqual([{ id: 1 }, { id: 2 }]);
  });

  test("handles partial frames across chunks", () => {
    const parser = new FrameParser();
    const received: unknown[] = [];
    const frame = encodeFrame({ ok: true, n: 42 });

    const firstHalf = frame.subarray(0, 5);
    const secondHalf = frame.subarray(5);

    parser.push(firstHalf, (message) => received.push(message));
    expect(received).toEqual([]);

    parser.push(secondHalf, (message) => received.push(message));
    expect(received).toEqual([{ ok: true, n: 42 }]);
  });
});
