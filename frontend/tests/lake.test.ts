import "./setup";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "fs";
import path from "path";
import { test } from "node:test";
import { DATA_DIR } from "../lib/server/jsonStore";
import { deleteDataset, exportRaw, listTables, profileTable, runQuery, saveDataset } from "../lib/server/lake";

const ME = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const OTHER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const csv = (body: string) => new File([body], "sales.csv");
const slash = (p: string) => p.replace(/\\/g, "/");

test("live tables are queryable and large integers come back as numbers", async () => {
  const r = await runQuery(ME, "select handle, count(*) as n, max(views) as v from posts group by handle order by handle");
  assert.deepEqual(r.columns.map((c) => c.name), ["handle", "n", "v"]);
  assert.equal(r.rows.length, 4);
  assert.equal(r.rows[0][1], 20);
  assert.equal(typeof r.rows[0][2], "number");
});

test("an uploaded dataset is private to its wallet", async () => {
  await saveDataset(ME, "My Sales.csv", csv("region,amount\nnorth,10\nsouth,32\n"));
  assert.ok((await listTables(ME)).some((t) => t.name === "my_sales" && t.kind === "uploaded" && t.rows === 2));
  assert.deepEqual((await runQuery(ME, "select sum(amount) from my_sales")).rows, [[42]]);
  assert.ok(!(await listTables(OTHER)).some((t) => t.name === "my_sales"));
  await assert.rejects(runQuery(OTHER, "select * from my_sales"));
  const file = slash(path.join(DATA_DIR, "lake/owners", ME.toLowerCase(), "my_sales.parquet"));
  assert.ok(existsSync(file));
  await assert.rejects(runQuery(OTHER, `select * from read_parquet('${file}')`), /permission|disabled|not allowed|cannot access/i);
  assert.ok((await profileTable(ME, "my_sales")).rows.length === 2);
  await assert.rejects(deleteDataset(OTHER, "my_sales"), /No dataset/);
  await assert.rejects(deleteDataset(ME, "../../orders"), /No dataset/);
  await deleteDataset(ME, "my_sales");
  assert.ok(!existsSync(file));
});

test("queries cannot leave the sandbox", async () => {
  mkdirSync(DATA_DIR, { recursive: true });
  const secret = slash(path.join(DATA_DIR, "secret.csv"));
  writeFileSync(secret, "a\n1\n");
  for (const sql of [
    `select * from read_csv('${secret}')`,
    `select * from read_text('${secret}')`,
    `select * from glob('${slash(DATA_DIR)}/*')`,
    `copy (select 1) to '${slash(DATA_DIR)}/out.csv'`,
    "select 1; drop table creators",
    "set enable_external_access = true",
    "install httpfs",
    "attach 'x.db'",
    "drop table creators",
    "select * from read_csv('https://example.com/a.csv')",
  ]) await assert.rejects(runQuery(ME, sql), undefined, sql);
  assert.ok(!existsSync(path.join(DATA_DIR, "out.csv")));
});

test("results are capped and runaway queries are stopped", async () => {
  const big = await runQuery(ME, "select * from range(5000)");
  assert.equal(big.rows.length, 1000);
  assert.equal(big.truncated, true);
  await assert.rejects(runQuery(ME, "select sum(a.i * b.i) from range(100000000) a(i), range(1000000) b(i)"), /Stopped after|memory/i);
});

test("bad uploads are refused", async () => {
  await assert.rejects(saveDataset(ME, "creators", csv("a\n1\n")), /built-in/);
  await assert.rejects(saveDataset(ME, "***", csv("a\n1\n")), /Name the dataset/);
  await assert.rejects(saveDataset(ME, "empty", csv("")), /empty/);
  await assert.rejects(saveDataset(ME, "fake", new File(["PAR1 not really parquet"], "x.parquet")), /Could not read/);
});

test("export writes the raw files the Spark job reads", async () => {
  const dir = await exportRaw();
  for (const t of ["creators", "posts", "escrow_events"]) assert.ok(existsSync(path.join(dir, `${t}.parquet`)));
});
