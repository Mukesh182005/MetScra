import { describe, expect, it } from "vitest";
import { toTransferableArrayBuffer } from "./transfer";

describe("toTransferableArrayBuffer", () => {
  it("transfers the backing ArrayBuffer directly when byteOffset is 0 and byteLength fills the buffer", () => {
    const standalone = new Uint8Array([10, 20, 30, 40]);
    const buf = toTransferableArrayBuffer(standalone);
    expect(buf).toBe(standalone.buffer);
    expect(new Uint8Array(buf)).toEqual(new Uint8Array([10, 20, 30, 40]));
  });

  it("transfers an empty standalone Uint8Array buffer directly", () => {
    const empty = new Uint8Array(0);
    const buf = toTransferableArrayBuffer(empty);
    expect(buf).toBe(empty.buffer);
    expect(buf.byteLength).toBe(0);
  });

  it("copies into a fresh ArrayBuffer when byteOffset is non-zero", () => {
    const backing = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const view = backing.subarray(2, 6);
    const buf = toTransferableArrayBuffer(view);
    expect(buf).not.toBe(backing.buffer);
    expect(buf.byteLength).toBe(4);
    expect(new Uint8Array(buf)).toEqual(new Uint8Array([3, 4, 5, 6]));
  });

  it("copies into a fresh ArrayBuffer when byteOffset is 0 but byteLength is smaller than the backing buffer", () => {
    const backing = new Uint8Array([9, 8, 7, 6, 5, 4]);
    const view = backing.subarray(0, 3);
    const buf = toTransferableArrayBuffer(view);
    expect(buf).not.toBe(backing.buffer);
    expect(buf.byteLength).toBe(3);
    expect(new Uint8Array(buf)).toEqual(new Uint8Array([9, 8, 7]));
  });

  it("copies an empty subarray view instead of returning the larger parent buffer", () => {
    const backing = new Uint8Array(16);
    const emptyView = backing.subarray(4, 4);
    const buf = toTransferableArrayBuffer(emptyView);
    expect(buf).not.toBe(backing.buffer);
    expect(buf.byteLength).toBe(0);
  });
});
