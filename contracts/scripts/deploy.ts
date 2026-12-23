import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

// Local chain only: stand-in for the ICP canister's key (public Hardhat account #19, so anyone can sign with it).
const DEV_ICP_SIGNER_KEY = "0xdf57089febbacf7ba0bc227dafbffa9fc08a93fdc68e1e42411a14efcf23656e";
const DEV_ICP_SIGNER = new ethers.Wallet(DEV_ICP_SIGNER_KEY).address;

function resolveSigner(isLocal: boolean): string {
  const configured = process.env.ICP_SIGNER_ADDRESS;
  if (isLocal) return configured || DEV_ICP_SIGNER;
  if (!configured || !ethers.isAddress(configured)) {
    throw new Error("Set ICP_SIGNER_ADDRESS to the canister's address (get_evm_signer_address) before deploying to a public network.");
  }
  if (ethers.getAddress(configured) === DEV_ICP_SIGNER) {
    throw new Error("ICP_SIGNER_ADDRESS is the public Hardhat test key. Anyone could release every escrow, so this deploy is refused.");
  }
  return ethers.getAddress(configured);
}

async function main() {
  const [deployer] = await ethers.getSigners();
  const isLocal = network.name === "localhost" || network.name === "hardhat";
  const icpSigner = resolveSigner(isLocal);

  let usdcAddress = process.env.USDC_ADDRESS;
  if (!usdcAddress) {
    const usdc = await (await ethers.getContractFactory("MockUSDC")).deploy();
    await usdc.waitForDeployment();
    usdcAddress = await usdc.getAddress();
    // Fund the first few dev accounts so the UI works immediately
    if (isLocal) {
      const signers = await ethers.getSigners();
      for (const s of signers.slice(0, 5)) await (await usdc.mint(s.address, 100_000n * 1_000_000n)).wait();
    }
    console.log("MockUSDC:", usdcAddress);
  }

  const escrow = await (await ethers.getContractFactory("TrustEscrow")).deploy(usdcAddress, icpSigner);
  await escrow.waitForDeployment();
  const escrowAddress = await escrow.getAddress();
  const receipt = await escrow.deploymentTransaction()!.wait();
  const { chainId } = await ethers.provider.getNetwork();

  console.log("TrustEscrow:", escrowAddress, "| signer:", icpSigner, "| chainId:", chainId.toString());

  // deploymentBlock lets the app read escrow events without scanning the whole chain.
  const deployment = {
    network: network.name,
    chainId: Number(chainId),
    escrow: escrowAddress,
    usdc: usdcAddress,
    icpSigner,
    deployer: deployer.address,
    deploymentBlock: receipt!.blockNumber,
  };
  const out = path.resolve(__dirname, "../../frontend/lib/deployment.json");
  fs.writeFileSync(out, JSON.stringify(deployment, null, 2) + "\n");
  console.log("Wrote", out);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
