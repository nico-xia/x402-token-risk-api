import assert from "node:assert/strict";
import test from "node:test";
import { analyzeContractBytecode, scanSingleBytecode } from "../src/engine/bytecode.ts";
import { buildBytecode } from "./helpers.ts";

test("scanSingleBytecode detects privileged selectors and dangerous opcodes", () => {
  const bytecode = buildBytecode({
    selectors: ["40c10f19", "8456cb59", "f9f92be4", "8d1fdf2f", "69fe0e2d", "3659cfe6"],
    includeSelfdestruct: true,
    includeDelegatecall: true
  });

  const analysis = analyzeContractBytecode(bytecode);
  const categories = new Set(analysis.selectorsDetected.map((s) => s.category));
  assert.equal(categories.has("mint"), true);
  assert.equal(categories.has("pause"), true);
  assert.equal(categories.has("blacklist"), true);
  assert.equal(categories.has("freeze"), true);
  assert.equal(categories.has("fee"), true);
  assert.equal(categories.has("upgrade"), true);
  assert.equal(analysis.hasSelfdestruct, true);
  assert.equal(analysis.hasDelegatecall, true);
  assert.equal(analysis.opcodeSignals.length, 2);
});

test("scanSingleBytecode ignores 0xff and 0xf4 inside PUSH immediate data and CBOR metadata", () => {
  // PUSH32 containing 32 bytes of 0xff and 0xf4, followed by STOP, plus CBOR metadata containing ff/f4
  const push32Data = "7f" + "fff4".repeat(16) + "00";
  const metaBody = "a2646970667358221220fff4fff411223344556677889900aabbccddeeff00112233445566778899aabb64736f6c6343000818";
  const metaLen = (metaBody.length / 2).toString(16).padStart(4, "0");
  const hex = "0x" + push32Data + metaBody + metaLen;

  const scan = scanSingleBytecode(hex);
  assert.equal(scan.hasMetadataSuffix, true);
  assert.equal(scan.selfdestructCount, 0);
  assert.equal(scan.delegatecallCount, 0);
});

test("analyzeContractBytecode merges proxy and implementation bytecode with distinct sources", () => {
  const proxyCode = buildBytecode({ includeDelegatecall: true });
  const implCode = buildBytecode({ selectors: ["40c10f19", "0ecb93c0"], appendCborMetadata: true });

  const analysis = analyzeContractBytecode(proxyCode, implCode);
  assert.equal(analysis.hasDelegatecall, true);
  assert.equal(analysis.hasSelfdestruct, false);
  assert.equal(analysis.hasMetadataSuffix, true);
  assert.ok(analysis.implementationBytecodeSizeBytes && analysis.implementationBytecodeSizeBytes > 0);
  assert.equal(analysis.selectorsDetected.every((s) => s.source === "implementation"), true);
  assert.equal(analysis.selectorsDetected.length, 2);
});
