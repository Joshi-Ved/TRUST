import { Wallet } from "ethers";
import { browserProvider } from "./chain";

/**
 * Hardhat's published test accounts, for trying both sides of a deal on one machine. Imported on demand and only when
 * NODE_ENV is not production, so the keys are not part of a production bundle.
 */
export interface DevAccount {
  id: string;
  label: string;
  address: string;
}

const KEYS: Record<string, string> = {
  "account-0": "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "account-1": "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "account-2": "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "account-3": "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  "account-5": "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
};

export const DEV_ACCOUNTS: DevAccount[] = [
  { id: "account-0", label: "Test advertiser", address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" },
  { id: "account-1", label: "Test creator @satoshi_vibes", address: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" },
  { id: "account-2", label: "Test creator @defi_builder", address: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" },
  { id: "account-3", label: "Test creator @eth_narratives", address: "0x90F79bf6EB2c4f870365E785982E1f101E93b906" },
  { id: "account-5", label: "Test arbiter", address: "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc" },
];

/** Signer for one of the test accounts above. */
export const devSigner = (id: string) => new Wallet(KEYS[id], browserProvider());
