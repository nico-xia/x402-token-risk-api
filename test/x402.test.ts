import assert from "node:assert/strict";
import test from "node:test";
import {
  buildBazaarExtension,
  buildDiscoveryDocument,
  buildPaymentRequirements,
  FULL_RISK_PATH,
  parsePaymentHeader,
  PaymentReplayCache,
  verifyAndSettlePayment
} from "../src/x402/protocol.ts";
import { createMockFetch, createTestConfig, createValidPaymentHeader } from "./helpers.ts";

test("buildDiscoveryDocument exposes $0.03 Base USDC payTo and Bazaar extension", () => {
  const config = createTestConfig();
  const doc = buildDiscoveryDocument(config);

  assert.equal(doc.x402Version, 1);
  assert.equal(doc.payment.payTo, "0x681fe2a52ecee7291c06fc95ee4a0a6dbf625cbc");
  assert.equal(doc.payment.network, "eip155:8453");
  assert.equal(doc.resources.length, 1);
  const res = doc.resources[0]!;
  assert.equal(res.path, FULL_RISK_PATH);
  assert.equal(res.priceAtomic, "30000");
  assert.equal(res.priceUsdc, "0.03");
  assert.ok(res.extensions.bazaar.info.input.body);
  assert.ok(res.extensions.bazaar.schema);
});

test("parsePaymentHeader rejects malformed, empty, or wrong scheme headers", () => {
  assert.equal(parsePaymentHeader("").ok, false);
  assert.equal(parsePaymentHeader("not-base64!!!").ok, false);
  assert.equal(parsePaymentHeader(JSON.stringify({ scheme: "wrong", network: "eip155:8453", payload: {} })).ok, false);
  const valid = parsePaymentHeader(createValidPaymentHeader());
  assert.equal(valid.ok, true);
});

test("verifyAndSettlePayment verifies, settles, and blocks replay attacks", async () => {
  const config = createTestConfig();
  const reqs = buildPaymentRequirements(config, `https://risk.test.local${FULL_RISK_PATH}`);
  const replayCache = new PaymentReplayCache();
  const fetchFn = createMockFetch({ contractsByChain: {} });
  const header = createValidPaymentHeader("0xunique-nonce-1");

  const first = await verifyAndSettlePayment(header, reqs, config, { fetchFn, replayCache });
  assert.equal(first.ok, true);
  assert.equal(first.settled, true);
  assert.equal(first.txHash, "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");

  // Replay with same header must be blocked
  const replay = await verifyAndSettlePayment(header, reqs, config, { fetchFn, replayCache });
  assert.equal(replay.ok, false);
  assert.equal(replay.statusCode, 402);
  assert.match(replay.error ?? "", /replay/i);
});

test("verifyAndSettlePayment rejects wrong network, invalid signature, and facilitator outage", async () => {
  const config = createTestConfig();
  const reqs = buildPaymentRequirements(config, `https://risk.test.local${FULL_RISK_PATH}`);

  const wrongNet = await verifyAndSettlePayment(createValidPaymentHeader("0xn2", "eip155:1"), reqs, config, {
    fetchFn: createMockFetch({ contractsByChain: {} })
  });
  assert.equal(wrongNet.ok, false);
  assert.equal(wrongNet.statusCode, 402);

  const rejected = await verifyAndSettlePayment(createValidPaymentHeader("0xn3"), reqs, config, {
    fetchFn: createMockFetch({
      contractsByChain: {},
      facilitatorVerify: () => ({ status: 200, body: { isValid: false, invalidReason: "bad sig" } })
    })
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.statusCode, 402);
  assert.equal(rejected.error, "bad sig");

  const unreachable = await verifyAndSettlePayment(createValidPaymentHeader("0xn4"), reqs, config, {
    fetchFn: async () => { throw new Error("network down"); }
  });
  assert.equal(unreachable.ok, false);
  assert.equal(unreachable.statusCode, 503);
  assert.ok(buildBazaarExtension().info.output.example);
});
