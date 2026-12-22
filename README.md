# x402-token-risk-api

KYC-free, zero-dependency multi-chain EVM token & contract real-time RPC + bytecode risk analysis API and MCP server monetized with **x402 Base Mainnet USDC** micropayments.

Built on pure Web Fetch APIs — runs natively on **Node.js 24+**, **Cloudflare Workers**, **Vercel**, and **Docker** with zero runtime dependencies.

## Key Capabilities

- **5 EVM Chains Supported**: `ethereum` (1), `base` (8453), `arbitrum` (42161), `optimism` (10), and `xlayer` (196)
- **Real-Time JSON-RPC Inspection**:
  - `eth_getCode` for contract & implementation bytecode retrieval
  - `eth_getStorageAt` for **EIP-1967** implementation, admin, and beacon slots (+ **EIP-1167** minimal proxy detection)
  - `eth_call` for ERC-20 metadata (`name`, `symbol`, `decimals`, `totalSupply`) and `owner()` / ownership renouncement check
- **Instruction-Aware EVM Bytecode Scanner**:
  - Strips Solidity CBOR metadata and skips `PUSH1`–`PUSH32` immediate bytes to avoid false positives
  - Detects privileged function selectors: `mint`, `pause`, `blacklist`/`freeze`, `setFee`/`setFees`/`setTaxFeePercent`, `upgradeTo`/`upgradeToAndCall`
  - Detects destructive/delegation opcodes: `SELFDESTRUCT` (`0xff`) and `DELEGATECALL` (`0xf4`)
  - Computes a `0–100` risk score (`riskScore` & `safetyScore`), risk level, actionable labels, and recommendations
- **x402 Automatic Micropayments**:
  - Full report endpoint (`POST /v1/risk/full`): **$0.03 Base Mainnet USDC** (`30000` atomic units)
  - Direct settlement to `0x681fe2a52ecee7291c06fc95ee4a0a6dbf625cbc` (Base `eip155:8453`)
  - Full `/.well-known/x402` discovery with `extensions.bazaar`, `PAYMENT-REQUIRED` / `X-PAYMENT-RESPONSE` headers, and replay protection
- **AI-Agent Ready**:
  - OpenAPI 3.1.0 at `/openapi.json`
  - Streamable HTTP MCP at `POST /mcp` + `/.well-known/mcp/server-card.json` + stdio MCP CLI (`npm run mcp`)

## Endpoints

| Method | Path | Pricing | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Free | Service health, supported chain count, and x402 payment config |
| `GET` | `/v1/chains` | Free | List supported EVM chains (`ethereum`, `base`, `arbitrum`, `optimism`, `xlayer`) |
| `GET` | `/.well-known/x402` | Free | x402 payment discovery document with `extensions.bazaar` |
| `GET` | `/openapi.json` | Free | OpenAPI 3.1.0 specification |
| `GET` | `/.well-known/mcp/server-card.json` | Free | MCP Server Card for Streamable HTTP auto-discovery |
| `POST` | `/v1/risk/preview` | Free | Risk score summary, ERC-20 metadata, proxy flag, and top 1 redacted finding |
| `POST` | `/v1/risk/full` | **$0.03 Base USDC** | Complete real-time RPC, EIP-1967 proxy, bytecode selector/opcode breakdown & actionable labels |
| `POST` | `/mcp` | Free / x402 | Streamable HTTP MCP JSON-RPC 2.0 endpoint |

## Quick Start

```bash
# Run all tests (Node.js 24+, zero dependencies)
npm test

# Start HTTP server (default http://0.0.0.0:8789)
npm start

# Start stdio MCP server
npm run mcp
```

## Example Request

```bash
curl -X POST http://localhost:8789/v1/risk/preview \
  -H "Content-Type: application/json" \
  -d '{"chain":"base","address":"0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"}'
```

## Deployment

- **Cloudflare Workers**: `wrangler deploy` (`src/worker.ts`, `wrangler.toml`)
- **Vercel**: `vercel --prod` (`api/index.ts`, `vercel.json`)
- **Docker**: `docker build -t x402-token-risk-api . && docker run -p 8789:8789 x402-token-risk-api`

## License

MIT
