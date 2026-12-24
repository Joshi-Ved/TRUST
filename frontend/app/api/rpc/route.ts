import { NextResponse } from "next/server";
import { HttpError, rateLimit, readText, route } from "@/lib/server/http";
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
const MAX_BYTES = 256 * 1024;

/** One allowed call, rebuilt from the four JSON-RPC fields. Anything else throws. */
function allowedCall(call: unknown) {
  if (!call || typeof call !== "object" || Array.isArray(call)) throw new HttpError(400, "Each call must be a JSON-RPC object.");
  const { id, method, params } = call as { id?: unknown; method?: unknown; params?: unknown };
  if (typeof method !== "string" || !ALLOWED.has(method)) throw new HttpError(403, `RPC method not allowed: ${String(method).slice(0, 60)}`);
  return { jsonrpc: "2.0", id: id ?? null, method, params: params ?? [] };
}

/**
 * Same-origin JSON-RPC. The browser calling the node directly breaks (CORS, private network access, mixed content)
 * as soon as the app is opened from anything other than localhost.
 *
 * The node receives a body built here, never the caller's text: nodes read some JSON differently from us (geth matches
 * keys without regard to case, for example), which would let a method past this list.
 */
export const POST = route(async (req) => {
  rateLimit(req, "rpc", 600);
  let body: unknown;
  try {
    body = JSON.parse(await readText(req, MAX_BYTES));
  } catch (e) {
    throw e instanceof HttpError ? e : new HttpError(400, "Invalid JSON");
  }
  const calls = Array.isArray(body) ? body : [body];
  if (!calls.length || calls.length > MAX_BATCH) throw new HttpError(400, `Send 1 to ${MAX_BATCH} calls.`);
  const checked = calls.map(allowedCall);

  let upstream: Response;
  try {
    upstream = await fetch(rpcUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Array.isArray(body) ? checked : checked[0]),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new HttpError(502, "The blockchain node is not reachable.", "node_down");
  }
  return new NextResponse(upstream.body, { status: upstream.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
});
