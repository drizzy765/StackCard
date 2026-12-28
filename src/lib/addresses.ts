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
