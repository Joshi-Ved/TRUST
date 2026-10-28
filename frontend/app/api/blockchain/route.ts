import { NextResponse } from "next/server";
import { Contract, JsonRpcProvider, formatUnits, formatEther, decodeBytes32String } from "ethers";
import { CHAIN, RPC_URL, toOrderIdBytes32 } from "@/lib/chain";
import { TRUST_ESCROW_ABI, ERC20_ABI } from "@/lib/contracts";
import { readOrders } from "@/lib/server/orderStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const provider = new JsonRpcProvider(RPC_URL, CHAIN.chainId, { staticNetwork: true });

    // Test connectivity
    const [latestBlockNum, network] = await Promise.all([
      provider.getBlockNumber(),
      provider.getNetwork(),
    ]);

    const escrow = new Contract(CHAIN.escrow, TRUST_ESCROW_ABI, provider);
    const usdc = new Contract(CHAIN.usdc, ERC20_ABI, provider);

    // Fetch escrow contract USDC balance
    let escrowUsdcBal = "0";
    try {
      const b = await usdc.balanceOf(CHAIN.escrow);
      escrowUsdcBal = formatUnits(b, 6);
    } catch {}

    // Fetch last N blocks
    const blockCount = Math.min(latestBlockNum + 1, 10);
    const blockPromises = [];
    for (let i = 0; i < blockCount; i++) {
      const bNum = latestBlockNum - i;
      if (bNum >= 0) {
        blockPromises.push(provider.getBlock(bNum, true).catch(() => null));
      }
    }
    const blocksRaw = (await Promise.all(blockPromises)).filter(Boolean);

    // Extract transactions from blocks
    const txList: any[] = [];
    for (const b of blocksRaw) {
      if (!b) continue;
      const txs = b.prefetchedTransactions || [];
      for (const tx of txs) {
        let method = "Transfer / Call";
        if (tx.to?.toLowerCase() === CHAIN.escrow.toLowerCase()) {
          const sig = tx.data?.slice(0, 10);
          if (sig === "0xe644815e" || tx.data?.includes("depositFunds")) method = "depositFunds";
          else if (sig === "0x8929e7c5" || tx.data?.includes("releasePayoutWithIcpProof")) method = "releasePayoutWithIcpProof";
          else if (tx.data?.includes("claimRefund")) method = "claimRefundAfterTimeout";
          else method = "TrustEscrow Interaction";
        } else if (tx.to?.toLowerCase() === CHAIN.usdc.toLowerCase()) {
          const sig = tx.data?.slice(0, 10);
          if (sig === "0x095ea7b3") method = "USDC approve";
          else if (sig === "0xa9059cbb") method = "USDC transfer";
          else if (sig === "0x40c10f19") method = "USDC mint";
          else method = "MockUSDC Token";
        }

        let receiptStatus = 1;
        try {
          const receipt = await provider.getTransactionReceipt(tx.hash);
          if (receipt) receiptStatus = receipt.status ?? 1;
        } catch {}

        txList.push({
          hash: tx.hash,
          blockNumber: tx.blockNumber,
          from: tx.from,
          to: tx.to,
          value: formatEther(tx.value || BigInt(0)),
          gasLimit: tx.gasLimit?.toString(),
          method,
          status: receiptStatus === 1 ? "Success" : "Failed",
        });
      }
    }

    // Query on-chain Escrow events
    const [fundedEvents, releasedEvents] = await Promise.all([
      escrow.queryFilter(escrow.filters.EscrowFunded(), 0, latestBlockNum).catch(() => []),
      escrow.queryFilter(escrow.filters.EscrowReleased(), 0, latestBlockNum).catch(() => []),
    ]);

    const events = [
      ...fundedEvents.map((e: any) => {
        let orderId = e.args?.orderId;
        try {
          orderId = decodeBytes32String(orderId);
        } catch {}
        return {
          type: "EscrowFunded",
          txHash: e.transactionHash,
          blockNumber: e.blockNumber,
          orderId,
          advertiser: e.args?.advertiser,
          beneficiary: e.args?.influencer,
          amount: e.args?.amount ? formatUnits(e.args.amount, 6) : "0",
        };
      }),
      ...releasedEvents.map((e: any) => {
        let orderId = e.args?.orderId;
        try {
          orderId = decodeBytes32String(orderId);
        } catch {}
        return {
          type: "EscrowReleased",
          txHash: e.transactionHash,
          blockNumber: e.blockNumber,
          orderId,
          beneficiary: e.args?.influencer,
          amount: e.args?.amount ? formatUnits(e.args.amount, 6) : "0",
          signer: e.args?.signer,
        };
      }),
    ].sort((a, b) => b.blockNumber - a.blockNumber);

    // Query on-chain details for known orders
    const orders = await readOrders();
    const escrowVaults = [];
    for (const o of orders) {
      try {
        const idBytes = toOrderIdBytes32(o.orderId);
        const d = await escrow.getEscrowDetails(idBytes);
        const statusNum = Number(d.status);
        if (statusNum > 0 || o.onChain) {
          const statusMap = ["None", "Funded", "Released", "Refunded"];
          escrowVaults.push({
            orderId: o.orderId,
            advertiser: d.advertiser !== "0x0000000000000000000000000000000000000000" ? d.advertiser : o.advertiserAddress,
            influencer: d.influencer !== "0x0000000000000000000000000000000000000000" ? d.influencer : o.influencerAddress,
            amountUsdc: Number(d.amount) > 0 ? formatUnits(d.amount, 6) : (o.amountUsdcRaw / 1e6).toFixed(2),
            lockTimestamp: Number(d.lockTimestamp) > 0 ? Number(d.lockTimestamp) * 1000 : o.createdAt,
            timeoutDuration: Number(d.timeoutDuration),
            status: statusMap[statusNum] || "Unknown",
            statusCode: statusNum,
          });
        }
      } catch {}
    }

    return NextResponse.json({
      network: {
        name: network.name === "unknown" ? "Hardhat Local" : network.name,
        chainId: Number(network.chainId),
        rpcUrl: RPC_URL,
        latestBlock: latestBlockNum,
      },
      contracts: {
        escrow: CHAIN.escrow,
        usdc: CHAIN.usdc,
        icpSigner: CHAIN.icpSigner,
        escrowUsdcBalance: escrowUsdcBal,
      },
      blocks: blocksRaw.map((b: any) => ({
        number: b.number,
        hash: b.hash,
        timestamp: b.timestamp ? b.timestamp * 1000 : Date.now(),
        txCount: b.transactions?.length || 0,
        gasUsed: b.gasUsed?.toString() || "0",
        gasLimit: b.gasLimit?.toString() || "0",
      })),
      transactions: txList.slice(0, 30),
      events: events.slice(0, 30),
      escrowVaults,
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        error: "Failed to query local blockchain: " + (err?.shortMessage || err?.message || String(err)),
        rpcUrl: RPC_URL,
      },
      { status: 502 }
    );
  }
}
