import { NextResponse } from "next/server";
import { getAddress, isAddress } from "ethers";
import type { SavedAddress } from "@/lib/addressBook";
import { HttpError, rateLimit, readBody, requireSession, route, sameAddress, text } from "@/lib/server/http";
import { readJson, updateJson } from "@/lib/server/jsonStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Each wallet has its own book, keyed by its address: labels are private to the person who wrote them. */
const FILE = "addressBooks.json";
const MAX_ENTRIES = 200;
type Books = Record<string, SavedAddress[]>;

export const GET = route(async () => {
  const me = await requireSession();
  return NextResponse.json((await readJson<Books>(FILE, {}))[me.toLowerCase()] ?? []);
});

async function change(me: string, update: (mine: SavedAddress[]) => SavedAddress[]) {
  const key = me.toLowerCase();
  const books = await updateJson<Books>(FILE, {}, (all) => ({ ...all, [key]: update(all[key] ?? []) }));
  return NextResponse.json(books[key]);
}

/** Adds an address, or replaces its label if it is already there. */
export const POST = route(async (req) => {
  const me = await requireSession();
  rateLimit(req, "addresses", 60, me);
  const body = await readBody<SavedAddress>(req);
  const raw = text(body.address, 80);
  if (!isAddress(raw)) throw new HttpError(400, "That is not a valid Ethereum address.");
  const label = text(body.label, 80);
  if (!label) throw new HttpError(400, "Give the address a label.");
  const entry: SavedAddress = { address: getAddress(raw), label, note: text(body.note, 280) || undefined, addedAt: Date.now() };
  return change(me, (mine) => {
    const others = mine.filter((e) => !sameAddress(e.address, entry.address));
    if (others.length >= MAX_ENTRIES) throw new HttpError(409, `An address book holds up to ${MAX_ENTRIES} entries.`);
    return [entry, ...others];
  });
});

export const DELETE = route(async (req) => {
  const me = await requireSession();
  const address = new URL(req.url).searchParams.get("address") ?? "";
  return change(me, (mine) => mine.filter((e) => !sameAddress(e.address, address)));
});
