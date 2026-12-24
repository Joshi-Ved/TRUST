import { keccak256, toUtf8Bytes } from "ethers";

export type CreatorPlatform = "x" | "youtube";

/** Handle without "@", from a handle or a profile link. */
export const normHandle = (h: string) => h.trim().replace(/^@/, "").replace(/^https?:\/\/[^/]+\/@?/, "").split(/[/?#]/)[0];

/**
 * Code the creator puts in their bio or a post. It is tied to the payout wallet, so only the real account owner can link
 * that account to their wallet.
 *
 * 80 bits, because the code is public and often stays in the bio: with 32 bits, anyone could generate wallets until one
 * had the same code (about 4 billion tries, minutes on a graphics card) and take over the creator's payouts.
 */
export const ownershipCode = (wallet: string) => `TRUST-${keccak256(toUtf8Bytes(wallet.toLowerCase())).slice(2, 22).toUpperCase()}`;
