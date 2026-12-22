import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { createTokenRiskServer } from "../src/server.ts";
import {
  buildBytecode,
  createMockFetch,
  createTestConfig,
  createValidPaymentHeader,
  encodeAbiAddress,
  encodeAbiString,
  encodeAbiUint
} from "./helpers.ts";

test("Local HTTP server integration covers preview, x402 full payment, and MCP over TCP", async (t) => {
  const config = createTestConfig();
  const xlayerToken = "0x5555555555555555555555555555555555555555";
  const fetchFn = createMockFetch({
    contractsByChain: {
      xlayer: {
        [xlayerToken]: {
          bytecode: buildBytecode({ selectors: ["40c10f19", "69fe0e2d"], includeSelfdestruct: true }),
          nameHex: encodeAbiString("XLayer Risky Token"),
          symbolHex: encodeAbiString("XRT"),
          decimalsHex: encodeAbiUint(18n),
          totalSupplyHex: encodeAbiUint(500_000n * 10n ** 18n),
          ownerHex: encodeAbiAddress("0x8888888888888888888888888888888888888888")
        }
      }
    }
  });

  const server = createTokenRiskServer({ config, fetchFn });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);

  const preview = await fetch(`${base}/v1/risk/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chain: "xlayer", address: xlayerToken })
  });
  assert.equal(preview.status, 200);
  const previewJson = (await preview.json()) as { chainId: number; riskLevel: string; token: { symbol: string } };
  assert.equal(previewJson.chainId, 196);
  assert.equal(previewJson.token.symbol, "XRT");
  assert.equal(previewJson.riskLevel, "critical");

  const unpaid = await fetch(`${base}/v1/risk/full`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chain: "xlayer", address: xlayerToken })
  });
  assert.equal(unpaid.status, 402);

  const paid = await fetch(`${base}/v1/risk/full`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "PAYMENT-SIGNATURE": createValidPaymentHeader("0xintegration-1")
    },
    body: JSON.stringify({ chain: "xlayer", address: xlayerToken })
  });
  assert.equal(paid.status, 200);
  const paidJson = (await paid.json()) as { riskScore: number; bytecode: { hasSelfdestruct: boolean }; paymentReceipt: { settled: boolean } };
  assert.ok(paidJson.riskScore >= 75);
  assert.equal(paidJson.bytecode.hasSelfdestruct, true);
  assert.equal(paidJson.paymentReceipt.settled, true);

  const mcpChains = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "token_risk_chains", arguments: {} }
    })
  });
  assert.equal(mcpChains.status, 200);
  const mcpChainsJson = (await mcpChains.json()) as { result: { content: { text: string }[] } };
  const chainsPayload = JSON.parse(mcpChainsJson.result.content[0]!.text) as { count: number };
  assert.equal(chainsPayload.count, 5);
});
