/* tslint:disable */
/* eslint-disable */
export function verifyAuthorization(code: number, descriptor: Uint8Array, generation: bigint, commitment: Uint8Array, payload: Uint8Array, proof: Uint8Array): boolean;
export function verifyMessage(code: number, descriptor: Uint8Array, payload: Uint8Array, proof: Uint8Array): boolean;
/**
 * Structurally valid fee-estimation proof. Never computes a signature or loads recovery.
 */
export function dummyAuthorization(code: number, account: Uint8Array, generation: bigint): Uint8Array;
/**
 * Decode the actual authorization carried by MultiAddress::Raw, not its carrier signature.
 */
export class AuthorizationInfo {
  free(): void;
  [Symbol.dispose](): void;
  constructor(bytes: Uint8Array);
  readonly accountId: Uint8Array;
  readonly profile: number;
  readonly generation: bigint;
}
export class Keypair {
  private constructor();
  free(): void;
  [Symbol.dispose](): void;
  static fromSeed(seed: Uint8Array, code: number): Keypair;
  /**
   * Byte inputs are owned and cleared, including invalid UTF-8/error paths.
   */
  static fromMnemonic(phrase: Uint8Array, code: number, password: Uint8Array): Keypair;
  atGeneration(generation: bigint): Keypair;
  signAuthorization(payload: Uint8Array): Uint8Array;
  signMessage(payload: Uint8Array): Uint8Array;
  readonly accountId: Uint8Array;
  readonly receivingAddress: string;
  readonly descriptor: Uint8Array;
  readonly currentCommitment: Uint8Array;
  readonly nextCommitment: Uint8Array;
}
/**
 * Public-only receiver decoding. The upstream codec validates checksum, profile,
 * descriptor and canonical AccountId; no secret key is created or retained.
 */
export class Receiver {
  free(): void;
  [Symbol.dispose](): void;
  constructor(address: string);
  readonly accountId: Uint8Array;
  readonly profile: number;
  readonly descriptor: Uint8Array;
  readonly receivingAddress: string;
  readonly version: number;
  readonly registrationKind: string;
  readonly algorithm: number | undefined;
  readonly scheme: string;
  readonly initialCommitment: Uint8Array;
}
export class Runtime {
  free(): void;
  [Symbol.dispose](): void;
  constructor(metadata: Uint8Array, spec: number, transaction: number);
  supportsProfile(code: number): boolean;
  payloadParts(era: Uint8Array, nonce: bigint, tip: string, genesis: Uint8Array, block: Uint8Array, metadata_hash: Uint8Array): Uint8Array;
  signedExtrinsic(call: Uint8Array, account: Uint8Array, proof: Uint8Array, code: number, era: Uint8Array, nonce: bigint, tip: string, genesis: Uint8Array, block: Uint8Array, metadata_hash: Uint8Array): Uint8Array;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
  readonly memory: WebAssembly.Memory;
  readonly __wbg_keypair_free: (a: number, b: number) => void;
  readonly keypair_fromSeed: (a: number, b: number, c: number, d: number) => void;
  readonly keypair_fromMnemonic: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
  readonly keypair_atGeneration: (a: number, b: number, c: bigint) => void;
  readonly keypair_accountId: (a: number, b: number) => void;
  readonly keypair_receivingAddress: (a: number, b: number) => void;
  readonly keypair_descriptor: (a: number, b: number) => void;
  readonly keypair_currentCommitment: (a: number, b: number) => void;
  readonly keypair_nextCommitment: (a: number, b: number) => void;
  readonly keypair_signAuthorization: (a: number, b: number, c: number, d: number) => void;
  readonly keypair_signMessage: (a: number, b: number, c: number, d: number) => void;
  readonly receiver_new: (a: number, b: number, c: number) => void;
  readonly receiver_profile: (a: number) => number;
  readonly receiver_version: (a: number) => number;
  readonly receiver_registrationKind: (a: number, b: number) => void;
  readonly receiver_algorithm: (a: number) => number;
  readonly receiver_scheme: (a: number, b: number) => void;
  readonly receiver_initialCommitment: (a: number, b: number) => void;
  readonly verifyAuthorization: (a: number, b: number, c: number, d: number, e: bigint, f: number, g: number, h: number, i: number, j: number, k: number) => void;
  readonly verifyMessage: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
  readonly dummyAuthorization: (a: number, b: number, c: number, d: number, e: bigint) => void;
  readonly __wbg_runtime_free: (a: number, b: number) => void;
  readonly runtime_new: (a: number, b: number, c: number, d: number, e: number) => void;
  readonly runtime_supportsProfile: (a: number, b: number) => number;
  readonly runtime_payloadParts: (a: number, b: number, c: number, d: number, e: bigint, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number) => void;
  readonly runtime_signedExtrinsic: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: bigint, m: number, n: number, o: number, p: number, q: number, r: number, s: number, t: number) => void;
  readonly __wbg_authorizationinfo_free: (a: number, b: number) => void;
  readonly authorizationinfo_new: (a: number, b: number, c: number) => void;
  readonly authorizationinfo_accountId: (a: number, b: number) => void;
  readonly authorizationinfo_profile: (a: number) => number;
  readonly authorizationinfo_generation: (a: number) => bigint;
  readonly __wbg_receiver_free: (a: number, b: number) => void;
  readonly receiver_receivingAddress: (a: number, b: number) => void;
  readonly receiver_descriptor: (a: number, b: number) => void;
  readonly receiver_accountId: (a: number, b: number) => void;
  readonly __wbindgen_export_0: (a: number) => void;
  readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
  readonly __wbindgen_export_1: (a: number, b: number) => number;
  readonly __wbindgen_export_2: (a: number, b: number, c: number) => void;
  readonly __wbindgen_export_3: (a: number, b: number, c: number, d: number) => number;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;
/**
* Instantiates the given `module`, which can either be bytes or
* a precompiled `WebAssembly.Module`.
*
* @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
*
* @returns {InitOutput}
*/
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
* If `module_or_path` is {RequestInfo} or {URL}, makes a request and
* for everything else, calls `WebAssembly.instantiate` directly.
*
* @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
*
* @returns {Promise<InitOutput>}
*/
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
