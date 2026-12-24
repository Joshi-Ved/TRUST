import { randomUUID } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { DuckDBInstance, StatementType, type DuckDBConnection } from "@duckdb/node-api";
import { escrowEvents } from "./chainData";
import { HttpError } from "./http";
import { readInfluencers } from "./influencerStore";
import { DATA_DIR } from "./jsonStore";
import { postsOf } from "./postStore";

/**
 * The data lake: Parquet files queried with DuckDB. Three kinds of table:
 *  - live:     creators, posts and escrow_events, loaded from the app and the chain for every query;
 *  - spark:    .data/lake/shared/<table>/*.parquet, written by services/spark;
 *  - uploaded: .data/lake/owners/<wallet>/<name>.parquet, visible only to the wallet that uploaded them.
 *
 * People and the AI both send SQL here, so every query runs in its own in-memory database that is locked before the
 * SQL is seen: one SELECT, no files except the caller's own tables, no network, no extensions, capped time and rows.
 */
const LAKE = path.join(DATA_DIR, "lake");
const SHARED = path.join(LAKE, "shared");
const RAW = path.join(LAKE, "raw");
const ownerDir = (me: string) => path.join(LAKE, "owners", me.toLowerCase());

export const MAX_ROWS = 1_000;
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const MAX_DATASETS = 10;
const QUERY_MS = 10_000;
const IMPORT_MS = 45_000;
const MAX_PARALLEL = 2;
const MAX_WAITING = 10;
const NAME = /^[a-z][a-z0-9_]{0,39}$/;
const LIVE = ["creators", "posts", "escrow_events"];

export interface LakeColumn {
  name: string;
  type: string;
}
export interface LakeTable {
  name: string;
  kind: "live" | "spark" | "uploaded";
  rows: number;
  columns: LakeColumn[];
}
export interface QueryResult {
  columns: LakeColumn[];
  rows: unknown[][];
  truncated: boolean;
  ms: number;
}

// DuckDB uses real CPU and memory, so only a few databases are open at once and the rest wait their turn.
let active = 0;
const waiting: (() => void)[] = [];
async function withSlot<T>(run: () => Promise<T>): Promise<T> {
  if (active >= MAX_PARALLEL) {
    if (waiting.length >= MAX_WAITING) throw new HttpError(503, "The data lake is busy. Try again in a few seconds.", "busy");
    await new Promise<void>((go) => waiting.push(go));
  } else active++;
  try {
    return await run();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

const sqlString = (s: string) => `'${s.replace(/'/g, "''")}'`;
const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;
const filePath = (p: string) => p.replace(/\\/g, "/");

async function withDatabase<T>(run: (c: DuckDBConnection) => Promise<T>): Promise<T> {
  const db = await DuckDBInstance.create(":memory:", { threads: "2", memory_limit: "512MB" });
  const c = await db.connect();
  try {
    return await run(c);
  } finally {
    c.closeSync();
    db.closeSync();
  }
}

/** Runs `work`, cancelling the database after `ms`. */
async function withTimeout<T>(c: DuckDBConnection, ms: number, work: () => Promise<T>): Promise<T> {
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    c.interrupt();
  }, ms);
  try {
    return await work();
  } catch (e) {
    if (expired) throw new HttpError(422, `Stopped after ${ms / 1000} seconds. Try a smaller query.`, "timeout");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Loads rows as a parameter, so no value from a post or profile is ever part of the SQL text. */
async function loadRows(c: DuckDBConnection, table: string, columns: Record<string, string>, rows: object[]) {
  await c.run(`create table ${table} as select unnest(from_json($1, ${sqlString(JSON.stringify([columns]))}), recursive := true)`, [JSON.stringify(rows)]);
}

async function loadLive(c: DuckDBConnection) {
  const influencers = await readInfluencers();
  const posts = (await Promise.all(influencers.map(async (inf) => (await postsOf(inf)).map((p) => ({ inf, p }))))).flat();
  // Without a node the other tables still work.
  const events = await Promise.race([escrowEvents(), new Promise<never>((_, no) => setTimeout(() => no(new Error("slow node")), 4_000))]).catch(() => []);

  await loadRows(c, "creators",
    { handle: "VARCHAR", platform: "VARCHAR", niche: "VARCHAR", wallet: "VARCHAR", followers: "BIGINT", typical_views: "BIGINT", engagement_pct: "DOUBLE", bot_risk_pct: "DOUBLE", simulated: "BOOLEAN" },
    influencers.map((i) => ({ handle: i.handle, platform: i.platform, niche: i.niche ?? null, wallet: i.evmAddress, followers: i.followers, typical_views: i.avgViews, engagement_pct: i.engagementRateBps / 100, bot_risk_pct: i.botScorePct, simulated: !!i.demo })));

  await loadRows(c, "posts_raw",
    { handle: "VARCHAR", platform: "VARCHAR", post_id: "VARCHAR", posted_ms: "BIGINT", text: "VARCHAR", views: "BIGINT", likes: "BIGINT", reposts: "BIGINT", replies: "BIGINT", simulated: "BOOLEAN" },
    posts.map(({ inf, p }) => ({ handle: inf.handle, platform: inf.platform, post_id: p.postId ?? p.url, posted_ms: p.postedAt, text: p.text.slice(0, 1000), views: p.views, likes: p.likes, reposts: p.reposts, replies: p.replies, simulated: !!inf.demo })));
  await c.run("create table posts as select * exclude (posted_ms), epoch_ms(posted_ms) as posted_at from posts_raw");
  await c.run("drop table posts_raw");

  await loadRows(c, "events_raw",
    { event: "VARCHAR", order_id: "VARCHAR", advertiser: "VARCHAR", creator: "VARCHAR", amount_usdc: "DOUBLE", block_number: "BIGINT", tx_hash: "VARCHAR", at_ms: "BIGINT" },
    events.map((e) => ({ event: e.type.replace("Escrow", "").replace(/(?<=[a-z])(?=[A-Z])/, "_").toLowerCase(), order_id: e.orderId, advertiser: e.advertiser, creator: e.creator, amount_usdc: e.amountUsdc, block_number: e.blockNumber, tx_hash: e.txHash, at_ms: e.at })));
  await c.run("create table escrow_events as select * exclude (at_ms), epoch_ms(at_ms) as happened_at from events_raw");
  await c.run("drop table events_raw");
}

const list = (dir: string) => fs.readdir(dir, { withFileTypes: true }).catch(() => []);

async function parquetTables(me: string) {
  const tables: { name: string; kind: "spark" | "uploaded"; files: string[] }[] = [];
  for (const d of await list(SHARED)) {
    if (!d.isDirectory() || !NAME.test(d.name) || LIVE.includes(d.name)) continue;
    const files = (await list(path.join(SHARED, d.name))).filter((f) => f.isFile() && f.name.endsWith(".parquet"));
    if (files.length) tables.push({ name: d.name, kind: "spark", files: files.map((f) => filePath(path.join(SHARED, d.name, f.name))) });
  }
  for (const f of await list(ownerDir(me))) {
    const name = f.name.replace(/\.parquet$/, "");
    if (f.isFile() && f.name.endsWith(".parquet") && NAME.test(name) && !LIVE.includes(name) && !tables.some((t) => t.name === name)) {
      tables.push({ name, kind: "uploaded", files: [filePath(path.join(ownerDir(me), f.name))] });
    }
  }
  return tables;
}

/** A locked database holding exactly the tables `me` may read. */
const openLake = <T>(me: string, run: (c: DuckDBConnection, kinds: Map<string, LakeTable["kind"]>) => Promise<T>) =>
  withSlot(() =>
    withDatabase(async (c) => {
      await loadLive(c);
      const extra = await parquetTables(me);
      for (const t of extra) await c.run(`create view ${ident(t.name)} as select * from read_parquet([${t.files.map(sqlString).join(", ")}])`);
      await c.run(`set allowed_paths = [${extra.flatMap((t) => t.files).map(sqlString).join(", ")}]`);
      await c.run("set enable_external_access = false");
      await c.run("set lock_configuration = true");
      return run(c, new Map([...LIVE.map((n) => [n, "live"] as const), ...extra.map((t) => [t.name, t.kind] as const)]));
    })
  );

const NUMERIC = /^(U?(TINY|SMALL|BIG|HUGE)?INT(EGER)?|FLOAT|DOUBLE|DECIMAL.*)$/;

async function read(c: DuckDBConnection, sql: string): Promise<QueryResult> {
  const started = Date.now();
  let statement;
  try {
    const found = await c.extractStatements(sql);
    if (found.count !== 1) throw new HttpError(400, "Send one query at a time.");
    statement = await found.prepare(0);
  } catch (e: any) {
    throw e instanceof HttpError ? e : new HttpError(400, plainError(e), "sql_error");
  }
  if (statement.statementType !== StatementType.SELECT) throw new HttpError(400, "Only SELECT queries can run here.");
  try {
    return await withTimeout(c, QUERY_MS, async () => {
      const reader = await statement.runAndReadUntil(MAX_ROWS + 1);
      const columns = reader.columnNames().map((name, i) => ({ name, type: String(reader.columnType(i)) }));
      const numeric = columns.map((col) => NUMERIC.test(col.type));
      const all = reader.getRowsJson() as unknown[][];
      // Large integers arrive as text to keep every digit; make them numbers when that is exact.
      const rows = all.slice(0, MAX_ROWS).map((row) =>
        row.map((v, i) => (numeric[i] && typeof v === "string" && Number.isFinite(Number(v)) && Math.abs(Number(v)) <= Number.MAX_SAFE_INTEGER ? Number(v) : v)));
      return { columns, rows, truncated: all.length > MAX_ROWS, ms: Date.now() - started };
    });
  } catch (e: any) {
    throw e instanceof HttpError ? e : new HttpError(400, plainError(e), "sql_error");
  }
}

/** DuckDB's own message helps fix a query, but must not reveal where files are on this server. */
const plainError = (e: any) =>
  String(e?.message ?? "The query failed.").split(filePath(DATA_DIR)).join("(data)").split(DATA_DIR).join("(data)").slice(0, 600);

/** Runs one SELECT over the tables `me` may read. Bad SQL and slow queries become HttpErrors. */
export const runQuery = (me: string, sql: string) => openLake(me, (c) => read(c, sql));

async function describe(c: DuckDBConnection, kinds: Map<string, LakeTable["kind"]>): Promise<LakeTable[]> {
  const columns = (await c.runAndReadAll("select table_name, column_name, data_type from information_schema.columns order by table_name, ordinal_position")).getRowsJson() as string[][];
  const tables: LakeTable[] = [];
  for (const [name, kind] of kinds) {
    const count = (await c.runAndReadAll(`select count(*) from ${ident(name)}`)).getRowsJson()[0][0];
    tables.push({ name, kind, rows: Number(count), columns: columns.filter((r) => r[0] === name).map((r) => ({ name: r[1], type: r[2] })) });
  }
  return tables;
}

/** The tables `me` may read, with row counts and columns. */
export const listTables = (me: string) => openLake(me, describe);

/** Null share, range, distinct count and quartiles of every column. */
export const profileTable = (me: string, table: string) =>
  openLake(me, async (c, kinds) => {
    if (!kinds.has(table)) throw new HttpError(404, "No table with that name.");
    return read(c, `select column_name, column_type, min, max, approx_unique, avg, q50 as median, null_percentage from (summarize ${ident(table)})`);
  });

/** Stores a CSV or Parquet file as a table only `me` can read. An existing table of that name is replaced. */
export async function saveDataset(me: string, rawName: string, file: File): Promise<void> {
  const name = rawName.trim().toLowerCase().replace(/\.(csv|parquet)$/, "").replace(/[^a-z0-9_]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 40);
  if (!NAME.test(name)) throw new HttpError(400, "Name the dataset with letters, digits and underscores, starting with a letter.");
  if (LIVE.includes(name) || (await list(SHARED)).some((d) => d.name === name)) throw new HttpError(409, `“${name}” is already used by a built-in table. Choose another name.`);
  if (file.size > MAX_UPLOAD_BYTES) throw new HttpError(413, "Files can be up to 50 MB.");
  if (!file.size) throw new HttpError(400, "That file is empty.");
  const dir = ownerDir(me);
  await fs.mkdir(dir, { recursive: true });
  const existing = (await list(dir)).filter((f) => f.name.endsWith(".parquet"));
  if (existing.length >= MAX_DATASETS && !existing.some((f) => f.name === `${name}.parquet`)) throw new HttpError(409, `You can keep ${MAX_DATASETS} datasets. Remove one first.`);

  const bytes = Buffer.from(await file.arrayBuffer());
  const isParquet = bytes.subarray(0, 4).toString("latin1") === "PAR1";
  const source = path.join(dir, `${randomUUID()}.${isParquet ? "in" : "csv"}`);
  const target = path.join(dir, `${randomUUID()}.out`);
  try {
    await fs.writeFile(source, bytes);
    await withSlot(() =>
      withDatabase(async (c) => {
        await c.run(`set allowed_paths = [${sqlString(filePath(source))}, ${sqlString(filePath(target))}]`);
        await c.run("set enable_external_access = false");
        await c.run("set lock_configuration = true");
        const input = isParquet ? `read_parquet(${sqlString(filePath(source))})` : `read_csv(${sqlString(filePath(source))}, sample_size = 50000)`;
        await withTimeout(c, IMPORT_MS, () => c.run(`copy (select * from ${input}) to ${sqlString(filePath(target))} (format parquet, compression zstd)`));
      })
    );
    await fs.rename(target, path.join(dir, `${name}.parquet`));
  } catch (e: any) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(422, `Could not read the file as CSV or Parquet. ${plainError(e).split("\n")[0]}`);
  } finally {
    await Promise.all([source, target].map((f) => fs.rm(f, { force: true })));
  }
}

/** Deletes one of the datasets `me` uploaded. */
export async function deleteDataset(me: string, name: string): Promise<void> {
  const file = path.join(ownerDir(me), `${name}.parquet`);
  if (!NAME.test(name) || !(await fs.stat(file).catch(() => null))) throw new HttpError(404, "No dataset with that name.");
  await fs.rm(file);
}

/** Writes the live tables to .data/lake/raw/ for the Spark job. Returns the folder. */
export const exportRaw = () =>
  withSlot(() =>
    withDatabase(async (c) => {
      await loadLive(c);
      await fs.mkdir(RAW, { recursive: true });
      for (const t of LIVE) await c.run(`copy ${t} to ${sqlString(filePath(path.join(RAW, `${t}.parquet`)))} (format parquet, compression zstd)`);
      return RAW;
    })
  );
