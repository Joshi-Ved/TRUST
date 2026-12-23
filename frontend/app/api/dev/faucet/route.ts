import { NextResponse } from "next/server";
import { Contract, isAddress, parseEther, toQuantity } from "ethers";
import { CHAIN } from "@/lib/chain";
import { ERC20_ABI } from "@/lib/contracts";
import { evmProvider, isLocalDemo } from "@/lib/server/evm";
import { HttpError, rateLimit, readBody, requireSession, route } from "@/lib/server/http";

export const runtime = "nodejs";

const ETH_TARGET = parseEther("300");
const USDC_TARGET = BigInt(10_000) * BigInt(1_000_000);

/** Development only: tops the signed-in wallet up to 300 test ETH and 10,000 test USDC on the local Hardhat chain. */
export const POST = route(async (req) => {
  if (!isLocalDemo()) throw new HttpError(404, "Test funds are only available on the local chain.");
  const me = await requireSession();
  rateLimit(req, "faucet", 10, me);
  const { address = me } = await readBody<{ address: string }>(req);
  if (!isAddress(address)) throw new HttpError(400, "That is not a valid Ethereum address.");

  const provider = evmProvider();
  try {
    if ((await provider.getBalance(address)) < ETH_TARGET) await provider.send("hardhat_setBalance", [address, toQuantity(ETH_TARGET)]);
    // Hardhat's own accounts are unlocked, so the deployer can sign the mint.
    const usdc = new Contract(CHAIN.usdc, ERC20_ABI, await provider.getSigner(CHAIN.deployer));
    const balance: bigint = await usdc.balanceOf(address);
    if (balance < USDC_TARGET) await (await usdc.mint(address, USDC_TARGET - balance)).wait();
  } catch (e: any) {
    console.error("[faucet]", e?.shortMessage || e?.message);
    throw new HttpError(502, "Could not send test funds. Is the local chain running and are the contracts deployed?", "node_down");
  }
  return NextResponse.json({ ok: true });
});
