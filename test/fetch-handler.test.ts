import assert from "node:assert/strict";
import test from "node:test";
import vercelEntry from "../api/index.ts";
import { createFetchHandler } from "../src/fetch-handler.ts";
import workerEntry from "../src/worker.ts";
import {
  buildBytecode,
  createMockFetch,
  createTestConfig,
  createValidPaymentHeader,
  encodeAbiAddress,
  encodeAbiString,
  encodeAbiUint
} from "./helpers.ts";

function buildSampleMockFetch() {
  const proxyAddr = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
  const implAddr = "0x3333333333333333333333333333333333333333";
  return createMockFetch({
    contractsByChain: {
      base: {
        [proxyAddr]: {
          bytecode: buildBytecode({ selectors: ["3659cfe6"], includeDelegatecall: true }),
          implementationSlot: implAddr,
          adminSlot: "0x4444444444444444444444444444444444444444",
          nameHex: encodeAbiString("USD Coin"),
          symbolHex: encodeAbiString("USDC"),
          decimalsHex: encodeAbiUint(6n),
          totalSupplyHex: encodeAbiUint(1_000_000_000n),
          ownerHex: encodeAbiAddress("0x5555555555555555555555555555555555555555")
        },
        [implAddr]: {
          bytecode: buildBytecode({ selectors: ["40c10f19", "f9f92be4", "8456cb59"] })
        }
      }
    }
  });
}

test("Fetch handler serves discovery, chains, OpenAPI, MCP card, preview, x402 full, and MCP", async () => {
  const config = createTestConfig();
  const handler = createFetchHandler({ config, fetchFn: buildSampleMockFetch() });

  // GET /health
  const healthRes = await handler(new Request("https://risk.test.local/health"));
  assert.equal(healthRes.status, 200);
  const healthJson = (await healthRes.json()) as Record<string, unknown>;
  assert.equal(healthJson.status, "ok");
  assert.equal(healthJson.chainsCount, 5);

  // GET /v1/chains
  const chainsRes = await handler(new Request("https://risk.test.local/v1/chains"));
  assert.equal(chainsRes.status, 200);
  const chainsJson = (await chainsRes.json()) as { count: number; chains: { id: string }[] };
  assert.equal(chainsJson.count, 5);
  assert.deepEqual(chainsJson.chains.map((c) => c.id), ["ethereum", "base", "arbitrum", "optimism", "xlayer"]);

  // GET /.well-known/x402
  const x402Res = await handler(new Request("https://risk.test.local/.well-known/x402"));
  assert.equal(x402Res.status, 200);
  const x402Json = (await x402Res.json()) as { resources: { priceAtomic: string; extensions: { bazaar: unknown } }[] };
  assert.equal(x402Json.resources[0]?.priceAtomic, "30000");
  assert.ok(x402Json.resources[0]?.extensions.bazaar);

  // GET /openapi.json & /.well-known/mcp/server-card.json
  const openapiRes = await handler(new Request("https://risk.test.local/openapi.json"));
  assert.equal(openapiRes.status, 200);
  const openapiJson = (await openapiRes.json()) as { openapi: string; paths: Record<string, unknown> };
  assert.equal(openapiJson.openapi, "3.1.0");
  assert.ok(openapiJson.paths["/v1/risk/full"]);

  const cardRes = await handler(new Request("https://risk.test.local/.well-known/mcp/server-card.json"));
  assert.equal(cardRes.status, 200);
  const cardJson = (await cardRes.json()) as { tools: { name: string }[] };
  assert.equal(cardJson.tools.length, 4);

  // POST /v1/risk/preview (free)
  const previewRes = await handler(new Request("https://risk.test.local/v1/risk/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chain: "base", address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" })
  }));
  assert.equal(previewRes.status, 200);
  const previewJson = (await previewRes.json()) as { isProxy: boolean; riskScore: number; upgrade: { priceUsdc: string } };
  assert.equal(previewJson.isProxy, true);
  assert.ok(previewJson.riskScore > 50);
  assert.equal(previewJson.upgrade.priceUsdc, "0.03");

  // POST /v1/risk/full without X-PAYMENT -> 402 + PAYMENT-REQUIRED
  const unpaidRes = await handler(new Request("https://risk.test.local/v1/risk/full", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chain: "base", address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" })
  }));
  assert.equal(unpaidRes.status, 402);
  assert.ok(unpaidRes.headers.get("payment-required"));
  const unpaidJson = (await unpaidRes.json()) as { accepts: { maxAmountRequired: string; payTo: string }[]; extensions: { bazaar: unknown } };
  assert.equal(unpaidJson.accepts[0]?.maxAmountRequired, "30000");
  assert.equal(unpaidJson.accepts[0]?.payTo, "0x681fe2a52ecee7291c06fc95ee4a0a6dbf625cbc");
  assert.ok(unpaidJson.extensions.bazaar);

  // POST /v1/risk/full with invalid body does not charge -> 400
  const badBodyRes = await handler(new Request("https://risk.test.local/v1/risk/full", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-PAYMENT": createValidPaymentHeader("0xbadbody") },
    body: JSON.stringify({ chain: "base", address: "invalid" })
  }));
  assert.equal(badBodyRes.status, 400);

  // POST /v1/risk/full with valid payment -> 200 + X-PAYMENT-RESPONSE
  const paymentHeader = createValidPaymentHeader("0xfull-1");
  const paidRes = await handler(new Request("https://risk.test.local/v1/risk/full", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-PAYMENT": paymentHeader },
    body: JSON.stringify({ chain: "base", address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" })
  }));
  assert.equal(paidRes.status, 200);
  assert.ok(paidRes.headers.get("x-payment-response"));
  const paidJson = (await paidRes.json()) as { proxy: { standard: string }; paymentReceipt: { settled: boolean }; actionableLabels: string[] };
  assert.equal(paidJson.proxy.standard, "EIP-1967");
  assert.equal(paidJson.paymentReceipt.settled, true);
  assert.equal(paidJson.actionableLabels.includes("MINTABLE_SUPPLY"), true);

  // Replay of same payment -> 402
  const replayRes = await handler(new Request("https://risk.test.local/v1/risk/full", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-PAYMENT": paymentHeader },
    body: JSON.stringify({ chain: "base", address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" })
  }));
  assert.equal(replayRes.status, 402);

  // POST /mcp (initialize, tools/list, token_risk_preview, token_risk_full 402 & paid)
  const mcpInit = await handler(new Request("https://risk.test.local/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" })
  }));
  assert.equal(mcpInit.status, 200);
  assert.ok(mcpInit.headers.get("mcp-protocol-version"));

  const mcpUnpaid = await handler(new Request("https://risk.test.local/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "token_risk_full",
        arguments: { chain: "base", address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" }
      }
    })
  }));
  const mcpUnpaidJson = (await mcpUnpaid.json()) as { result: { isError: boolean } };
  assert.equal(mcpUnpaidJson.result.isError, true);

  const mcpPaid = await handler(new Request("https://risk.test.local/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "token_risk_full",
        arguments: {
          chain: "base",
          address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
          x_payment: createValidPaymentHeader("0xmcp-1")
        }
      }
    })
  }));
  const mcpPaidJson = (await mcpPaid.json()) as { result: { isError?: boolean; content: { text: string }[] } };
  assert.equal(mcpPaidJson.result.isError, undefined);
  const mcpReport = JSON.parse(mcpPaidJson.result.content[0]!.text) as { chain: string; paymentReceipt: { settled: boolean } };
  assert.equal(mcpReport.chain, "base");
  assert.equal(mcpReport.paymentReceipt.settled, true);
});

test("Cloudflare Worker and Vercel edge entrypoints handle requests cleanly", async () => {
  const workerRes = await workerEntry.fetch(new Request("https://worker.example.com/health"), {
    PUBLIC_BASE_URL: "https://worker.example.com"
  });
  assert.equal(workerRes.status, 200);
  const workerJson = (await workerRes.json()) as { service: string; x402: { priceAtomic: string } };
  assert.equal(workerJson.service, "x402-token-risk-api");
  assert.equal(workerJson.x402.priceAtomic, "30000");

  const vercelRes = await vercelEntry.fetch(new Request("https://vercel.example.com/v1/chains"));
  assert.equal(vercelRes.status, 200);
  const vercelJson = (await vercelRes.json()) as { count: number };
  assert.equal(vercelJson.count, 5);
});
