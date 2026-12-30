/**
 * Prepare a `Uint8Array` returned across the `wasm-bindgen` boundary for
 * `postMessage(..., [buffer])` transfer from the Web Worker to the main thread.
 *
 * - Transfers `bytes.buffer` directly with zero extra JS copy only when `bytes`
 *   is backed by a standalone `ArrayBuffer` (`byteOffset === 0` and
 *   `byteLength === bytes.buffer.byteLength`).
 * - Otherwise (a subarray view into a larger buffer, or a `SharedArrayBuffer`),
 *   copies only the exact `[byteOffset, byteOffset + byteLength)` slice into a
 *   fresh standalone `ArrayBuffer` so transferring never detaches unrelated memory.
 */
export function toTransferableArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}
