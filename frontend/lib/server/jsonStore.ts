import { promises as fs } from "fs";
import path from "path";

// Dev/self-hosted persistence in frontend/.data/, or the folder named by DATA_DIR. Single persistence layer for the app; replace with a shared database when deploying multi-instance.
export const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(process.cwd(), ".data");

// Serialise writes per file so concurrent requests cannot interleave read-modify-write cycles.
// Kept on globalThis because Next can load this module more than once (per route bundle, and on hot reload).
const g = globalThis as { __trustStoreQueues?: Record<string, Promise<unknown>> };
const queues = (g.__trustStoreQueues ??= {});

/** Missing file = fallback. A damaged file throws: treating it as empty would let the next write erase it. */
export async function readJson<T>(name: string, fallback: T): Promise<T> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(DATA_DIR, name), "utf8");
  } catch (e: any) {
    if (e?.code === "ENOENT") return fallback;
    throw e;
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`.data/${name} is not valid JSON. Repair or remove it.`);
  }
}

async function replaceFile(tmp: string, target: string) {
  // Windows refuses the rename while another process (antivirus, an editor) has the target open.
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.rename(tmp, target);
    } catch (e: any) {
      if (attempt >= 5 || !["EPERM", "EACCES", "EBUSY"].includes(e?.code)) throw e;
      await new Promise((r) => setTimeout(r, 20 * (attempt + 1)));
    }
  }
}

/** Reads, changes and saves one file. Updates of the same file run one after another. If `update` throws, nothing is saved. */
export function updateJson<T>(name: string, fallback: T, update: (current: T) => T): Promise<T> {
  const run = (queues[name] ?? Promise.resolve()).then(async () => {
    const next = update(await readJson(name, fallback));
    await fs.mkdir(DATA_DIR, { recursive: true });
    // Write to a temp file and rename, so a crash mid-write never leaves a truncated file.
    const tmp = path.join(DATA_DIR, `${name}.${process.pid}.tmp`);
    await fs.writeFile(tmp, JSON.stringify(next, null, 1));
    await replaceFile(tmp, path.join(DATA_DIR, name));
    return next;
  });
  queues[name] = run.catch(() => {});
  return run;
}
