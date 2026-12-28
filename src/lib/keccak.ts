/**
 * Minimal pure TypeScript Keccak-256 (legacy padding 0x01) for EIP-55
 * address checksum validation. Runs in the browser and Node without
 * native crypto dependencies.
 */

const MASK_64 = (BigInt(1) << BigInt(64)) - BigInt(1);
const RATE_BYTES = 136;

const ROUND_CONSTANTS: bigint[] = [
  BigInt("0x0000000000000001"),
  BigInt("0x0000000000008082"),
  BigInt("0x800000000000808a"),
  BigInt("0x8000000080008000"),
  BigInt("0x000000000000808b"),
  BigInt("0x0000000080000001"),
  BigInt("0x8000000080008081"),
  BigInt("0x8000000000008009"),
  BigInt("0x000000000000008a"),
  BigInt("0x0000000000000088"),
  BigInt("0x0000000080008009"),
  BigInt("0x000000008000000a"),
  BigInt("0x000000008000808b"),
  BigInt("0x800000000000008b"),
  BigInt("0x8000000000008089"),
  BigInt("0x8000000000008003"),
  BigInt("0x8000000000008002"),
  BigInt("0x8000000000000080"),
  BigInt("0x000000000000800a"),
  BigInt("0x800000008000000a"),
  BigInt("0x8000000080008081"),
  BigInt("0x8000000000008080"),
  BigInt("0x0000000080000001"),
  BigInt("0x8000000080008008"),
];

// Rotation offsets r[x][y] from the Keccak specification.
const ROTATION_OFFSETS: number[][] = [
  [0, 36, 3, 41, 18],
  [1, 44, 10, 45, 2],
  [62, 6, 43, 15, 61],
  [28, 55, 25, 21, 56],
  [27, 20, 39, 8, 14],
];

function rotl64(value: bigint, shift: number): bigint {
  if (shift === 0) return value & MASK_64;
  const amount = BigInt(shift);
  return ((value << amount) | (value >> (BigInt(64) - amount))) & MASK_64;
}

function keccakF1600(state: bigint[]): void {
  const C = new Array<bigint>(5);
  const D = new Array<bigint>(5);
  const B = new Array<bigint>(25);

  for (const roundConstant of ROUND_CONSTANTS) {
    // theta
    for (let x = 0; x < 5; x += 1) {
      C[x] =
        state[x] ^
        state[x + 5] ^
        state[x + 10] ^
        state[x + 15] ^
        state[x + 20];
    }
    for (let x = 0; x < 5; x += 1) {
      D[x] = C[(x + 4) % 5]! ^ rotl64(C[(x + 1) % 5]!, 1);
    }
    for (let y = 0; y < 5; y += 1) {
      for (let x = 0; x < 5; x += 1) {
        state[x + 5 * y] = (state[x + 5 * y]! ^ D[x]!) & MASK_64;
      }
    }

    // rho and pi
    for (let y = 0; y < 5; y += 1) {
      for (let x = 0; x < 5; x += 1) {
        const lane = state[x + 5 * y]!;
        const rotated = rotl64(lane, ROTATION_OFFSETS[x]![y]!);
        const newX = y;
        const newY = (2 * x + 3 * y) % 5;
        B[newX + 5 * newY] = rotated;
      }
    }

    // chi
    for (let y = 0; y < 5; y += 1) {
      for (let x = 0; x < 5; x += 1) {
        const b0 = B[x + 5 * y]!;
        const b1 = B[((x + 1) % 5) + 5 * y]!;
        const b2 = B[((x + 2) % 5) + 5 * y]!;
        state[x + 5 * y] = b0 ^ ((~b1 & MASK_64) & b2);
      }
    }

    // iota
    state[0] = (state[0]! ^ roundConstant) & MASK_64;
  }
}

function utf8Bytes(input: string): Uint8Array {
  return new TextEncoder().encode(input);
}

export function keccak256(input: string | Uint8Array): Uint8Array {
  const bytes = typeof input === "string" ? utf8Bytes(input) : input;
  const paddedLength =
    Math.floor(bytes.length / RATE_BYTES) * RATE_BYTES + RATE_BYTES;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] = 0x01;
  padded[paddedLength - 1] = (padded[paddedLength - 1] ?? 0) | 0x80;

  const state = new Array<bigint>(25).fill(BigInt(0));
  const laneCount = RATE_BYTES / 8;

  for (let offset = 0; offset < padded.length; offset += RATE_BYTES) {
    for (let lane = 0; lane < laneCount; lane += 1) {
      let value = BigInt(0);
      const base = offset + lane * 8;
      for (let byte = 0; byte < 8; byte += 1) {
        value |= BigInt(padded[base + byte] ?? 0) << BigInt(8 * byte);
      }
      state[lane] = (state[lane]! ^ value) & MASK_64;
    }
    keccakF1600(state);
  }

  const output = new Uint8Array(32);
  for (let byte = 0; byte < 32; byte += 1) {
    const lane = state[Math.floor(byte / 8)]!;
    output[byte] = Number((lane >> BigInt(8 * (byte % 8))) & BigInt("0xff"));
  }
  return output;
}

export function keccak256Hex(input: string | Uint8Array): string {
  return Array.from(keccak256(input))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
