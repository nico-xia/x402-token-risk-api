import { loadConfig, type AppConfig } from "../src/config.ts";
import { EIP1967_ADMIN_SLOT, EIP1967_BEACON_SLOT, EIP1967_IMPLEMENTATION_SLOT, ERC20_CALL_SELECTORS } from "../src/engine/rpc.ts";
import type { FetchLike, SupportedChainId } from "../src/types.ts";
import { encodeBase64Json } from "../src/x402/protocol.ts";

export function encodeAbiString(value: string): string {
  const bytes = new TextEncoder().encode(value);
  const offset = "0000000000000000000000000000000000000000000000000000000000000020";
  const len = bytes.length.toString(16).padStart(64, "0");
  let hex = "";
  for (const b of bytes) {
    hex += b.toString(16).padStart(2, "0");
  }
  const paddedLen = Math.ceil(hex.length / 64) * 64 || 64;
  return "0x" + offset + len + hex.padEnd(paddedLen, "0");
}

export function encodeAbiBytes32String(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let hex = "";
  for (const b of bytes) {
    hex += b.toString(16).padStart(2, "0");
  }
  return "0x" + hex.padEnd(64, "0");
}

export function encodeAbiUint(value: bigint): string {
  return "0x" + value.toString(16).padStart(64, "0");
}

export function encodeAbiAddress(address: string): string {
  const clean = address.replace(/^0x/i, "").toLowerCase();
  return "0x" + clean.padStart(64, "0");
}

// Helper to craft synthetic EVM bytecode with PUSH4 selectors and optional opcodes
export function buildBytecode(options: {
  selectors?: string[];
  includeSelfdestruct?: boolean;
  includeDelegatecall?: boolean;
  appendCborMetadata?: boolean;
}): string {
  let hex = "6080604052"; // standard Solidity free memory pointer init
  for (const sel of options.selectors ?? []) {
    const clean = sel.replace(/^0x/i, "").toLowerCase().padStart(8, "0");
    hex += "63" + clean + "14602057"; // PUSH4 <sel> EQ PUSH1 0x20 JUMPI
  }
  if (options.includeDelegatecall) {
    hex += "5af4"; // GAS DELEGATECALL
  }
  if (options.includeSelfdestruct) {
    hex += "33ff"; // CALLER SELFDESTRUCT
  }
  hex += "00"; // STOP
  if (options.appendCborMetadata) {
    // CBOR map containing 'ipfs' + random bytes including ff and f4 + 2-byte length
    const metaBody = "a2646970667358221220fff4fff411223344556677889900aabbccddeeff00112233445566778899aabb64736f6c6343000818";
    const metaLen = (metaBody.length / 2).toString(16).padStart(4, "0");
    hex += metaBody + metaLen;
  }
  return "0x" + hex;
}

export interface MockContractState {
  bytecode: string;
  implementationSlot?: string;
  adminSlot?: string;
  beaconSlot?: string;
  nameHex?: string;
  symbolHex?: string;
  decimalsHex?: string;
  totalSupplyHex?: string;
  ownerHex?: string;
}

export function createTestConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({
    PUBLIC_BASE_URL: "https://risk.test.local",
    X402_FACILITATOR_URL: "https://facilitator.test.local",
    RPC_URL_ETHEREUM: "https://rpc.test.local/ethereum",
    RPC_URL_BASE: "https://rpc.test.local/base",
    RPC_URL_ARBITRUM: "https://rpc.test.local/arbitrum",
    RPC_URL_OPTIMISM: "https://rpc.test.local/optimism",
    RPC_URL_XLAYER: "https://rpc.test.local/xlayer",
    ...overrides
  });
}

export function createValidPaymentHeader(nonce = "0xnonce1", network = "eip155:8453"): string {
  return encodeBase64Json({
    x402Version: 1,
    scheme: "exact",
    network,
    payload: {
      signature: "0xdeadbeef",
      authorization: {
        from: "0x1111111111111111111111111111111111111111",
        to: "0x681fe2a52ecee7291c06fc95ee4a0a6dbf625cbc",
        value: "30000",
        nonce
      }
    }
  });
}

export function createMockFetch(options: {
  contractsByChain: Partial<Record<SupportedChainId, Record<string, MockContractState>>>;
  rpcCalls?: { url: string; method: string; params: unknown[] }[];
  facilitatorVerify?: () => { status?: number; body: Record<string, unknown> };
  facilitatorSettle?: () => { status?: number; body: Record<string, unknown> };
}): FetchLike {
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const bodyText = typeof init?.body === "string" ? init.body : "{}";
    const parsed = JSON.parse(bodyText) as Record<string, unknown>;

    if (url.endsWith("/verify")) {
      const res = options.facilitatorVerify?.() ?? {
        status: 200,
        body: { isValid: true, payer: "0x1111111111111111111111111111111111111111" }
      };
      return new Response(JSON.stringify(res.body), {
        status: res.status ?? 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (url.endsWith("/settle")) {
      const res = options.facilitatorSettle?.() ?? {
        status: 200,
        body: {
          success: true,
          transaction: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          payer: "0x1111111111111111111111111111111111111111"
        }
      };
      return new Response(JSON.stringify(res.body), {
        status: res.status ?? 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    const chainMatch = url.match(/\/(ethereum|base|arbitrum|optimism|xlayer)$/);
    if (!chainMatch) {
      return new Response(JSON.stringify({ error: `Unexpected URL: ${url}` }), { status: 404 });
    }
    const chain = chainMatch[1] as SupportedChainId;
    const method = String(parsed.method);
    const params = (parsed.params as unknown[]) ?? [];
    options.rpcCalls?.push({ url, method, params });

    const chainContracts = options.contractsByChain[chain] ?? {};
    const lookup = (addr: string): MockContractState | undefined => chainContracts[addr.toLowerCase()];

    if (method === "eth_getCode") {
      const addr = String(params[0]).toLowerCase();
      const state = lookup(addr);
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: 1, result: state?.bytecode ?? "0x" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (method === "eth_getStorageAt") {
      const addr = String(params[0]).toLowerCase();
      const slot = String(params[1]).toLowerCase();
      const state = lookup(addr);
      let val = "0x" + "0".repeat(64);
      if (state) {
        if (slot === EIP1967_IMPLEMENTATION_SLOT.toLowerCase() && state.implementationSlot) {
          val = encodeAbiAddress(state.implementationSlot);
        } else if (slot === EIP1967_ADMIN_SLOT.toLowerCase() && state.adminSlot) {
          val = encodeAbiAddress(state.adminSlot);
        } else if (slot === EIP1967_BEACON_SLOT.toLowerCase() && state.beaconSlot) {
          val = encodeAbiAddress(state.beaconSlot);
        }
      }
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: 1, result: val }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (method === "eth_call") {
      const callObj = params[0] as { to: string; data: string };
      const state = lookup(callObj.to);
      const sel = callObj.data.toLowerCase();
      let result: string | null = "0x";
      if (state) {
        if (sel === ERC20_CALL_SELECTORS.name) result = state.nameHex ?? null;
        else if (sel === ERC20_CALL_SELECTORS.symbol) result = state.symbolHex ?? null;
        else if (sel === ERC20_CALL_SELECTORS.decimals) result = state.decimalsHex ?? null;
        else if (sel === ERC20_CALL_SELECTORS.totalSupply) result = state.totalSupplyHex ?? null;
        else if (sel === ERC20_CALL_SELECTORS.owner) result = state.ownerHex ?? null;
      }
      if (result === null) {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "execution reverted" } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: 1, result }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32601, message: `Unsupported method ${method}` } }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };
}
