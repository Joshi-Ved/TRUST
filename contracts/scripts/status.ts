import { ethers } from "hardhat";
import * as fs from "fs";
import * as path from "path";

async function main() {
  const provider = ethers.provider;
  const blockNumber = await provider.getBlockNumber();
  const network = await provider.getNetwork();

  const deployPath = path.resolve(__dirname, "../../frontend/lib/deployment.json");
  if (!fs.existsSync(deployPath)) {
    console.error("deployment.json not found! Run npm run deploy:local first.");
    return;
  }
  const deployment = JSON.parse(fs.readFileSync(deployPath, "utf8"));

  console.log("==================================================");
  console.log(`📡 Local Blockchain: Hardhat JSON-RPC (http://127.0.0.1:8545)`);
  console.log(`   Chain ID:     ${network.chainId.toString()}`);
  console.log(`   Latest Block: #${blockNumber}`);
  console.log("==================================================");

  const usdc = await ethers.getContractAt("MockUSDC", deployment.usdc);
  const escrow = await ethers.getContractAt("TrustEscrow", deployment.escrow);

  const escrowBalance = await usdc.balanceOf(deployment.escrow);
  console.log(`\n🏦 TrustEscrow Contract: ${deployment.escrow}`);
  console.log(`   Locked USDC in Escrow: ${ethers.formatUnits(escrowBalance, 6)} USDC`);
  console.log(`   Trusted ICP Signer:    ${deployment.icpSigner}`);
  console.log(`   Arbiter:               ${deployment.arbiter}`);

  console.log(`\n💵 MockUSDC Contract:   ${deployment.usdc}`);

  console.log("\n📜 On-Chain Escrow Events History:");
  const fundedFilter = escrow.filters.EscrowFunded();
  const fundedEvents = await escrow.queryFilter(fundedFilter, 0, blockNumber);
  
  if (fundedEvents.length === 0) {
    console.log("   (No escrows funded yet)");
  } else {
    for (const e of fundedEvents) {
      const { orderId, advertiser, influencer, amount } = (e as any).args;
      let orderIdStr = orderId;
      try {
        orderIdStr = ethers.decodeBytes32String(orderId);
      } catch {}
      console.log(`   [Block #${e.blockNumber}] 🔒 EscrowFunded:`);
      console.log(`      Order ID:   ${orderIdStr}`);
      console.log(`      Advertiser: ${advertiser}`);
      console.log(`      Influencer: ${influencer}`);
      console.log(`      Amount:     ${ethers.formatUnits(amount, 6)} USDC`);
    }
  }

  const releasedFilter = escrow.filters.EscrowReleased();
  const releasedEvents = await escrow.queryFilter(releasedFilter, 0, blockNumber);
  if (releasedEvents.length > 0) {
    console.log("\n🎉 Released Escrows:");
    for (const e of releasedEvents) {
      const { orderId, influencer, amount, signer } = (e as any).args;
      let orderIdStr = orderId;
      try {
        orderIdStr = ethers.decodeBytes32String(orderId);
      } catch {}
      console.log(`   [Block #${e.blockNumber}] 🔓 EscrowReleased:`);
      console.log(`      Order ID:   ${orderIdStr}`);
      console.log(`      Recipient:  ${influencer}`);
      console.log(`      Amount:     ${ethers.formatUnits(amount, 6)} USDC`);
      console.log(`      Signer:     ${signer}`);
    }
  }

  console.log("\n👥 Key Dev Accounts Balances:");
  const signers = await ethers.getSigners();
  const accounts = [
    { label: "Account #0 (Advertiser)", addr: signers[0].address },
    { label: "Account #1 (Creator)", addr: signers[1].address },
    { label: "Account #2 (Creator)", addr: signers[2].address },
  ];
  for (const acc of accounts) {
    const ethBal = await provider.getBalance(acc.addr);
    const usdcBal = await usdc.balanceOf(acc.addr);
    const txCount = await provider.getTransactionCount(acc.addr);
    console.log(`   ${acc.label}: ${acc.addr}`);
    console.log(`      ETH: ${ethers.formatEther(ethBal)} | USDC: ${ethers.formatUnits(usdcBal, 6)} | Nonce/TxCount: ${txCount}`);
  }
  console.log("==================================================\n");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
