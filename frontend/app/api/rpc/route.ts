import { NextResponse } from "next/server";
import { HttpError, rateLimit, route } from "@/lib/server/http";
import { rpcUrl } from "@/lib/server/evm";

export const runtime = "nodejs";

// Reads, plus sending transactions already signed in the browser. Node-admin and unlocked-account methods
// (hardhat_*, evm_*, eth_sendTransaction, personal_*) are never forwarded.
const ALLOWED = new Set([
  "eth_blockNumber", "eth_call", "eth_chainId", "eth_estimateGas", "eth_feeHistory", "eth_gasPrice", "eth_getBalance",
  "eth_getBlockByNumber", "eth_getCode", "eth_getTransactionByHash", "eth_getTransactionCount", "eth_getTransactionReceipt",
  "eth_maxPriorityFeePerGas", "eth_sendRawTransaction", "net_version",
]);
const MAX_BATCH = 50;

/**
 * Same-origin JSON-RPC. The browser calling the node directly breaks (CORS, private network access, mixed content)
 * as soon as the app is opened from anything other than localhost.
 */
export const POST = route(async (req) => {
  rateLimit(req, "rpc", 600);
  const raw = await req.text();
  if (raw.length > 256 * 1024) throw new HttpError(413, "Request is too large.");
  let body: any;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
  const calls = Array.isArray(body) ? body : [body];
  if (!calls.length || calls.length > MAX_BATCH) throw new HttpError(400, `Send 1 to ${MAX_BATCH} calls.`);
  const refused = calls.find((c) => !ALLOWED.has(c?.method));
  if (refused) throw new HttpError(403, `RPC method not allowed: ${String(refused?.method).slice(0, 60)}`);

  let upstream: Response;
  try {
    upstream = await fetch(rpcUrl(), { method: "POST", headers: { "Content-Type": "application/json" }, body: raw, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new HttpError(502, "The blockchain node is not reachable.", "node_down");
  }
  return new NextResponse(upstream.body, { status: upstream.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
});
