const PACKED_HEADER = [0x57, 0x4d, 0x45, 0x44, 0x49, 0x41, 0x30, 0x31] as const; // "WMEDIA01"
const HEADER_SIZE = PACKED_HEADER.length;
const APP_SECRET = 0x574d5f31;

/**
 * Decrypts a packed audio payload produced by scripts/pack-audio.mjs.
 * Uses pure JS 32-bit keystream mixing so it works on plain HTTP LAN origins without crypto.subtle.
 */
export function decodePackedAudio(encoded: ArrayBuffer, seed: number): ArrayBuffer {
  if (!(encoded instanceof ArrayBuffer)) {
    throw new Error('Invalid packed audio input: expected an ArrayBuffer.');
  }
  if (!Number.isFinite(seed)) {
    throw new Error('Invalid packed audio seed: expected a finite number.');
  }
  if (encoded.byteLength < HEADER_SIZE) {
    throw new Error('Invalid packed audio payload: shorter than 8-byte header.');
  }

  const input = new Uint8Array(encoded);
  for (let i = 0; i < HEADER_SIZE; i += 1) {
    if (input[i] !== PACKED_HEADER[i]) {
      throw new Error('Invalid packed audio header: expected WMEDIA01.');
    }
  }

  const payloadLength = input.byteLength - HEADER_SIZE;
  const output = new Uint8Array(payloadLength);
  let state = ((seed >>> 0) ^ APP_SECRET) >>> 0;
  let word = 0;

  for (let i = 0; i < payloadLength; i += 1) {
    const lane = i & 3;
    if (lane === 0) {
      state = (state + 0x6d2b79f5 + (i | 0)) | 0;
      let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      word = (mixed ^ (mixed >>> 14)) >>> 0;
    }
    const keyByte = (word >>> (lane * 8)) & 0xff;
    output[i] = input[HEADER_SIZE + i] ^ keyByte;
  }

  return output.buffer;
}
