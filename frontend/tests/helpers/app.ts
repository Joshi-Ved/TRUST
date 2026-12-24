import "../setup";

/**
 * Runs the real route handlers without a Next server. `cookies()` only works inside one, so it is replaced by a plain jar
 * that the tests can read and fill. Import this before anything that imports a route.
 */
export const jar = new Map<string, string>();
const store = {
  get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
  set: (name: string, value: string) => void jar.set(name, value),
  delete: (name: string) => void jar.delete(name),
};
const id = require.resolve("next/headers");
require.cache[id] = { id, filename: id, loaded: true, exports: { cookies: async () => store } } as unknown as NodeJS.Module;

export const ADVERTISER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
/** Wallet of the demo creator @satoshi_vibes, whose newest simulated post has 78,775 views. */
export const CREATOR = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
/** The arbiter that the local contract is deployed with. */
export const ARBITER = "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc";
/** A wallet that belongs to nobody in the demo data. */
export const STRANGER = "0xa0Ee7A142d267C1f36714E4a8F75612F20a79720";

/** Signs a wallet in, or out with null, as if it had answered a sign-in challenge. */
export async function signedInAs(address: string | null) {
  jar.clear();
  if (address) await (await import("../../lib/server/session")).startSession(address);
}

type Handler = (req: Request, ...rest: any[]) => Promise<Response>;

/** Calls a route handler and reads its JSON answer. */
export async function call(handler: Handler, init: { method?: string; path?: string; body?: unknown; headers?: Record<string, string>; ctx?: unknown } = {}) {
  const { method = init.body === undefined ? "GET" : "POST", path = "/api/test", body, headers, ctx } = init;
  const res = await handler(
    new Request(`http://localhost:3000${path}`, {
      method,
      headers: { host: "localhost:3000", ...headers },
      body: body === undefined ? undefined : typeof body === "string" || body instanceof FormData ? body : JSON.stringify(body),
    }),
    ctx
  );
  return { status: res.status, data: (await res.json().catch(() => null)) as any };
}

export const orderCtx = (orderId: string) => ({ params: Promise.resolve({ orderId }) });

/** Runs `job` with console output collected instead of printed. */
export async function quietly<T>(job: () => Promise<T>): Promise<{ result: T; log: string }> {
  const lines: string[] = [];
  const saved = { error: console.error, info: console.info, warn: console.warn };
  console.error = console.info = console.warn = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
  try {
    return { result: await job(), log: lines.join("\n") };
  } finally {
    Object.assign(console, saved);
  }
}

const realFetch = globalThis.fetch;
/** Answers outgoing requests from `reply`. A null answer goes to the real network, which tests point at local servers. */
export function mockFetch(reply: (url: string, init?: RequestInit) => Response | null | Promise<Response | null>) {
  globalThis.fetch = (async (input: any, init?: RequestInit) => (await reply(String(input), init)) ?? realFetch(input, init)) as typeof fetch;
}
export const restoreFetch = () => void (globalThis.fetch = realFetch);
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
