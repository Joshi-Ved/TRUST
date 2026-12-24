import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

// Local chain only: stand-in for the ICP canister's key (public Hardhat account #19, so anyone can sign with it).
const DEV_ICP_SIGNER_KEY = "0xdf57089febbacf7ba0bc227dafbffa9fc08a93fdc68e1e42411a14efcf23656e";
const DEV_ICP_SIGNER = new ethers.Wallet(DEV_ICP_SIGNER_KEY).address;
// Local chain only: Hardhat account #5, offered in the app as "Test arbiter".
const DEV_ARBITER = "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc";

/** An address from the environment. On a public network it has to be set, and must not be one of the public test keys. */
function resolveAddress(name: string, whose: string, localDefault: string, isLocal: boolean): string {
  const configured = process.env[name];
  if (isLocal && !configured) return localDefault;
  if (!configured || !ethers.isAddress(configured)) throw new Error(`Set ${name} to ${whose}.`);
  if (!isLocal && [DEV_ICP_SIGNER, DEV_ARBITER].includes(ethers.getAddress(configured))) {
    throw new Error(`${name} is a public Hardhat test key. Anyone could move every deposit with it, so this deploy is refused.`);
  }
  return ethers.getAddress(configured);
}

/**
 * Earlier contracts on this chain. Orders made with one stay with it until they are paid or refunded, so the app has to
 * keep knowing its address. Version 1 had no arbiter and was only ever used on local chains.
 */
async function earlierContracts(file: string, chainId: number) {
  if (!fs.existsSync(file)) return [];
  const { previous = [], ...last } = JSON.parse(fs.readFileSync(file, "utf8"));
  if (last.chainId !== chainId) return [];
  const known = [];
  for (const { version, escrow, usdc, icpSigner, arbiter, deploymentBlock } of [last, ...previous]) {
    // A restarted local chain has lost its contracts.
    if (version >= 2 && (await ethers.provider.getCode(escrow)) !== "0x") known.push({ version, escrow, usdc, icpSigner, arbiter, deploymentBlock });
  }
  return known;
}

async function main() {
  const [deployer] = await ethers.getSigners();
  const isLocal = network.name === "localhost" || network.name === "hardhat";
  const icpSigner = resolveAddress("ICP_SIGNER_ADDRESS", "the canister's address (get_evm_signer_address)", DEV_ICP_SIGNER, isLocal);
  const arbiter = resolveAddress("ARBITER_ADDRESS", "the wallet of the neutral person or multisig that decides disputes", DEV_ARBITER, isLocal);
  if (!isLocal && [icpSigner, deployer.address].includes(arbiter)) {
    throw new Error("ARBITER_ADDRESS has to be a third party, not the deployer or the payout signer.");
  }
  const { chainId } = await ethers.provider.getNetwork();
  // DEPLOYMENT_OUT lets the integration test deploy without touching the app's own file.
  const out = process.env.DEPLOYMENT_OUT || path.resolve(__dirname, "../../frontend/lib/deployment.json");
  const previous = await earlierContracts(out, Number(chainId));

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

  const escrow = await (await ethers.getContractFactory("TrustEscrow")).deploy(usdcAddress, icpSigner, arbiter);
  await escrow.waitForDeployment();
  const escrowAddress = await escrow.getAddress();
  const receipt = await escrow.deploymentTransaction()!.wait();

  console.log("TrustEscrow:", escrowAddress, "| signer:", icpSigner, "| arbiter:", arbiter, "| chainId:", chainId.toString());

  // deploymentBlock lets the app read escrow events without scanning the whole chain.
  const deployment = {
    network: network.name,
    chainId: Number(chainId),
    version: Number(await escrow.VERSION()),
    escrow: escrowAddress,
    usdc: usdcAddress,
    icpSigner,
    arbiter,
    deployer: deployer.address,
    deploymentBlock: receipt!.blockNumber,
    ...(previous.length ? { previous } : {}),
  };
  fs.writeFileSync(out, JSON.stringify(deployment, null, 2) + "\n");
  console.log("Wrote", out, previous.length ? `| still serving ${previous.length} earlier contract(s)` : "");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
