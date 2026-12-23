/** Error from our own API: `message` is written for the user, `status`/`code` for the program. */
export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

/** Fired when the server says the session is over, so the page stops showing the wallet as signed in. */
export const SIGNED_OUT_EVENT = "trust:signed-out";

/** One way to call /api, so every screen reports failures the same way. */
export async function api<T = any>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const form = init.body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? "GET",
      cache: "no-store",
      signal: init.signal,
      headers: init.body && !form ? { "Content-Type": "application/json" } : undefined,
      body: form ? (init.body as FormData) : init.body ? JSON.stringify(init.body) : undefined,
    });
  } catch (e: any) {
    if (e?.name === "AbortError") throw e;
    throw new ApiError(0, "The app server is not responding. Check that it is running, then try again.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (data?.code === "signed_out") window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    throw new ApiError(res.status, data?.error ?? `Request failed (HTTP ${res.status})`, data?.code);
  }
  return data as T;
}
