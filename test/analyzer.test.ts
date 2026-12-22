import assert from "node:assert/strict";
import test from "node:test";
import { analyzeTokenRiskFull, analyzeTokenRiskPreview, validateRiskInput } from "../src/engine/analyzer.ts";
import type { SupportedChainId } from "../src/types.ts";
import {
  buildBytecode,
  createMockFetch,
  createTestConfig,
  encodeAbiAddress,
  encodeAbiBytes32String,
  encodeAbiString,
  encodeAbiUint
} from "./helpers.ts";

test("validateRiskInput validates all 5 chains, aliases, and rejects invalid inputs", () => {
  const cases: [string, SupportedChainId][] = [
    ["ethereum", "ethereum"],
    ["eth", "ethereum"],
    ["eip155:1", "ethereum"],
    ["base", "base"],
    ["8453", "base"],
    ["arbitrum", "arbitrum"],
    ["arb", "arbitrum"],
    ["optimism", "optimism"],
    ["op", "optimism"],
    ["xlayer", "xlayer"],
    ["196", "xlayer"]
  ];

  for (const [inputChain, expected] of cases) {
    const res = validateRiskInput({
      chain: inputChain,
      address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.value.chain, expected);
      assert.equal(res.value.address, "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913");
    }
  }

  assert.equal(validateRiskInput({ chain: "solana", address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" }).ok, false);
  assert.equal(validateRiskInput({ chain: "base", address: "0x1234" }).ok, false);
});

test("analyzeTokenRiskFull resolves all 5 chains and routes to each chain RPC", async () => {
  const config = createTestConfig();
  const tokenAddr = "0x1000000000000000000000000000000000000001";
  const chains: [SupportedChainId, number][] = [
    ["ethereum", 1],
    ["base", 8453],
    ["arbitrum", 42161],
    ["optimism", 10],
    ["xlayer", 196]
  ];

  const contractsByChain: Record<SupportedChainId, Record<string, ReturnType<typeof Object>>> = {
    ethereum: {},
    base: {},
    arbitrum: {},
    optimism: {},
    xlayer: {}
  };

  for (const [chain] of chains) {
    contractsByChain[chain] = {
      [tokenAddr]: {
        bytecode: buildBytecode({ selectors: [] }),
        nameHex: encodeAbiString(`Clean ${chain}`),
        symbolHex: encodeAbiBytes32String(chain.slice(0, 4).toUpperCase()),
        decimalsHex: encodeAbiUint(18n),
        totalSupplyHex: encodeAbiUint(1_000_000n * 10n ** 18n),
        ownerHex: encodeAbiAddress("0x0000000000000000000000000000000000000000")
      }
    };
  }

  const rpcCalls: { url: string; method: string; params: unknown[] }[] = [];
  const fetchFn = createMockFetch({ contractsByChain, rpcCalls });

  for (const [chain, expectedChainId] of chains) {
    const report = await analyzeTokenRiskFull({ chain, address: tokenAddr }, config, { fetchFn });
    assert.equal(report.chain, chain);
    assert.equal(report.chainId, expectedChainId);
    assert.equal(report.isContract, true);
    assert.equal(report.token.name, `Clean ${chain}`);
    assert.equal(report.token.decimals, 18);
    assert.equal(report.token.totalSupplyFormatted, "1000000");
    assert.equal(report.token.ownershipRenounced, true);
    assert.equal(report.riskScore, 0);
    assert.equal(report.safetyScore, 100);
    assert.equal(report.riskLevel, "low");
    assert.equal(report.actionableLabels.includes("OWNERSHIP_RENOUNCED"), true);
    assert.ok(rpcCalls.some((c) => c.url.endsWith(`/${chain}`) && c.method === "eth_getCode"));
  }
});

test("analyzeTokenRiskFull detects EIP-1967 proxy slots and scans implementation bytecode", async () => {
  const config = createTestConfig();
  const proxyAddr = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
  const implAddr = "0x3333333333333333333333333333333333333333";
  const adminAddr = "0x4444444444444444444444444444444444444444";
  const ownerAddr = "0x5555555555555555555555555555555555555555";

  const fetchFn = createMockFetch({
    contractsByChain: {
      base: {
        [proxyAddr]: {
          bytecode: buildBytecode({ selectors: ["3659cfe6"], includeDelegatecall: true }),
          implementationSlot: implAddr,
          adminSlot: adminAddr,
          nameHex: encodeAbiString("USD Coin"),
          symbolHex: encodeAbiString("USDC"),
          decimalsHex: encodeAbiUint(6n),
          totalSupplyHex: encodeAbiUint(3_500_000_000n * 1_000_000n),
          ownerHex: encodeAbiAddress(ownerAddr)
        },
        [implAddr]: {
          bytecode: buildBytecode({ selectors: ["40c10f19", "f9f92be4", "8456cb59"], includeSelfdestruct: true })
        }
      }
    }
  });

  const report = await analyzeTokenRiskFull({ chain: "base", address: proxyAddr }, config, { fetchFn });
  assert.equal(report.proxy.isProxy, true);
  assert.equal(report.proxy.standard, "EIP-1967");
  assert.equal(report.proxy.implementation, implAddr);
  assert.equal(report.proxy.admin, adminAddr);
  assert.equal(report.token.name, "USD Coin");
  assert.equal(report.token.symbol, "USDC");
  assert.equal(report.token.owner, ownerAddr);
  assert.equal(report.bytecode.hasSelfdestruct, true);
  assert.equal(report.bytecode.hasDelegatecall, true);
  assert.equal(report.riskScore, 100);
  assert.equal(report.safetyScore, 0);
  assert.equal(report.riskLevel, "critical");
  assert.equal(report.actionableLabels.includes("UPGRADEABLE_PROXY"), true);
  assert.equal(report.actionableLabels.includes("HAS_SELFDESTRUCT"), true);
  assert.equal(report.actionableLabels.includes("MINTABLE_SUPPLY"), true);
  assert.equal(report.actionableLabels.includes("BLACKLIST_OR_FREEZE"), true);
  assert.equal(report.actionableLabels.includes("PAUSABLE_TRANSFERS"), true);

  const preview = await analyzeTokenRiskPreview({ chain: "base", address: proxyAddr }, config, { fetchFn });
  assert.equal(preview.isProxy, true);
  assert.equal(preview.riskScore, 100);
  assert.ok(preview.sampleFinding);
  assert.equal(preview.sampleFinding?.redacted, true);
  assert.ok(preview.redactedFindingsCount > 0);
});

test("analyzeTokenRiskFull detects EIP-1167 minimal proxy and EOA addresses", async () => {
  const config = createTestConfig();
  const cloneAddr = "0x2000000000000000000000000000000000000002";
  const targetImpl = "0x7777777777777777777777777777777777777777";
  const eoaAddr = "0x9999999999999999999999999999999999999999";
  const eip1167Code = "0x363d3d373d3d3d363d73" + targetImpl.slice(2) + "5af43d82803e903d91602b57fd5bf3";

  const fetchFn = createMockFetch({
    contractsByChain: {
      ethereum: {
        [cloneAddr]: { bytecode: eip1167Code },
        [targetImpl]: { bytecode: buildBytecode({ selectors: ["69fe0e2d"] }) }
      }
    }
  });

  const cloneReport = await analyzeTokenRiskFull({ chain: "ethereum", address: cloneAddr }, config, { fetchFn });
  assert.equal(cloneReport.proxy.isProxy, true);
  assert.equal(cloneReport.proxy.standard, "EIP-1167");
  assert.equal(cloneReport.proxy.implementation, targetImpl);
  assert.equal(cloneReport.actionableLabels.includes("MUTABLE_FEE"), true);

  const eoaReport = await analyzeTokenRiskFull({ chain: "ethereum", address: eoaAddr }, config, { fetchFn });
  assert.equal(eoaReport.isContract, false);
  assert.equal(eoaReport.riskScore, 0);
  assert.deepEqual(eoaReport.actionableLabels, ["EOA_NOT_CONTRACT"]);
});
