import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

/** Joins class names; later Tailwind classes win over earlier ones. */
export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

/** 0x1234…abcd */
export const shortAddress = (a: string) => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

/** Smallest USDC unit -> "$1,234.50". */
export const formatUsdc = (raw: number | bigint) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(raw) / 1_000_000);

/** A count, or "Not public" when the platform does not show it. */
export const formatCount = (n: number | null | undefined) => (n === null || n === undefined ? "Not public" : n.toLocaleString("en-US"));

/** 68500 -> "68.5K". */
export const compact = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);

/** Milliseconds -> "24 Dec 2026". */
export const formatDate = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** Milliseconds -> "24 Dec, 10:30". */
export const formatTime = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
