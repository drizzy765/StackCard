import { keccak256Hex } from "@/lib/keccak";

export type AddressVm = "evm" | "tvm" | "hypevm";

export const EVM_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
export const TRON_ADDRESS_RE = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;

/** Relay's native/zero sentinel for EVM chains. */
export const EVM_ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

/** TRON's black-hole address (the chain-specific zero sentinel). */
export const TRON_ZERO_ADDRESS = "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb";

export function isValidAddressForVm(vm: AddressVm, address: string): boolean {
  const candidate = address.trim();
  if (vm === "tvm") {
    return TRON_ADDRESS_RE.test(candidate);
  }
  return EVM_ADDRESS_RE.test(candidate);
}

export function isZeroAddressForVm(vm: AddressVm, address: string): boolean {
  const candidate = address.trim();
  if (vm === "tvm") {
    return candidate === TRON_ZERO_ADDRESS;
  }
  return /^0x0{40}$/i.test(candidate);
}

/**
 * Relay deposit-address quotes require an explicit refund address for every
 * origin chain. Reject malformed addresses and native/zero sentinels.
 */
export function isValidNonZeroAddressForVm(vm: AddressVm, address: string): boolean {
  const candidate = address.trim();
  return isValidAddressForVm(vm, candidate) && !isZeroAddressForVm(vm, candidate);
}

/** EIP-55 checksum formatting for a valid 0x EVM address. */
export function toChecksumAddress(address: string): string {
  const trimmed = address.trim();
  if (!EVM_ADDRESS_RE.test(trimmed)) {
    return trimmed;
  }
  const lower = trimmed.slice(2).toLowerCase();
  const hash = keccak256Hex(lower);
  let result = "0x";
  for (let index = 0; index < lower.length; index += 1) {
    const char = lower[index]!;
    const nibble = parseInt(hash[index] ?? "0", 16);
    result += /[a-f]/.test(char) && nibble >= 8 ? char.toUpperCase() : char;
  }
  return result;
}

/** All-lowercase/all-uppercase addresses are accepted; mixed case must be EIP-55 valid. */
export function hasValidEvmChecksum(address: string): boolean {
  const trimmed = address.trim();
  if (!EVM_ADDRESS_RE.test(trimmed)) {
    return false;
  }
  const hex = trimmed.slice(2);
  const hasLower = /[a-f]/.test(hex);
  const hasUpper = /[A-F]/.test(hex);
  if (!hasLower || !hasUpper) {
    return true;
  }
  return toChecksumAddress(trimmed) === trimmed;
}

export type RefundAddressValidation =
  | { ok: true; normalized: string }
  | { ok: false; reason: "missing" | "format" | "zero" | "checksum" };

/**
 * Validate and normalise a refund address for the selected chain.
 * EVM addresses must be 0x-prefixed, non-zero, and pass EIP-55 when mixed case;
 * they are lowercased before sending. TRON addresses stay case-sensitive.
 */
export function validateRefundAddress(
  vm: AddressVm,
  input: string,
): RefundAddressValidation {
  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: false, reason: "missing" };
  }
  if (vm === "tvm") {
    if (!TRON_ADDRESS_RE.test(trimmed)) {
      return { ok: false, reason: "format" };
    }
    if (isZeroAddressForVm("tvm", trimmed)) {
      return { ok: false, reason: "zero" };
    }
    return { ok: true, normalized: trimmed };
  }
  if (!EVM_ADDRESS_RE.test(trimmed)) {
    return { ok: false, reason: "format" };
  }
  if (isZeroAddressForVm("evm", trimmed)) {
    return { ok: false, reason: "zero" };
  }
  if (!hasValidEvmChecksum(trimmed)) {
    return { ok: false, reason: "checksum" };
  }
  return { ok: true, normalized: trimmed.toLowerCase() };
}
