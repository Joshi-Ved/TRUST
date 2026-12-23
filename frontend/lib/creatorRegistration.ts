import { keccak256, toUtf8Bytes } from "ethers";

export type CreatorPlatform = "x" | "youtube";

export const normHandle = (h: string) => h.trim().replace(/^@/, "").replace(/^https?:\/\/[^/]+\/@?/, "").split(/[/?#]/)[0];

/**
 * Code the creator puts in their bio or a post. It is tied to the payout wallet, so only the real
 * account owner can link that account to their wallet.
 */
export const ownershipCode = (wallet: string) => `TRUST-${keccak256(toUtf8Bytes(wallet.toLowerCase())).slice(2, 10).toUpperCase()}`;
