import http from "node:http";
import type { AddressInfo } from "node:net";
import { AbiCoder, Interface, id, toQuantity } from "ethers";
import { CHAIN, toOrderIdBytes32 } from "../../lib/chain";
import { ERC20_ABI, TRUST_ESCROW_ABI } from "../../lib/contracts";

const ESCROW = new Interface(TRUST_ESCROW_ABI);
const USDC = new Interface(ERC20_ABI);
const ZERO = "0x" + "0".repeat(64);
const NOBODY = "0x" + "0".repeat(40);
const STATES = ["None", "Funded", "Released", "Refunded", "Disputed"];
const GRACE = 3 * 86_400;
const RULING = 14 * 86_400;

export interface FakeDeposit {
  orderId: string;
  advertiser: string;
  influencer: string;
  amount?: bigint;
  lockedAt?: number; // ms
  timeout?: number; // s
  state?: string;
  /** Which version of the contract holds it. */
  contract?: string;
  signer?: string;
  arbiter?: string;
  disputedAt?: number; // ms, 0 without a dispute
  disputedBy?: string;
}

/** A JSON-RPC node that knows the escrow contracts. Everything the app reads from a chain, under the test's control. */
export class FakeChain {
  block = 20;
  fork = 0;
  deposits = new Map<string, Required<FakeDeposit>>();
  logs: { block: number; data: any }[] = [];
  calls: string[] = [];
  /** Set to make the node fail, or to hold its answers back. */
  before: ((method: string) => Promise<void> | void) | null = null;
  private server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      const body = JSON.parse(raw);
      const answers = [];
      for (const c of Array.isArray(body) ? body : [body]) {
        try {
          this.calls.push(c.method);
          await this.before?.(c.method);
          answers.push({ jsonrpc: "2.0", id: c.id, result: this.answer(c.method, c.params ?? []) });
        } catch (e: any) {
          answers.push({ jsonrpc: "2.0", id: c.id, error: { code: -32000, message: e.message } });
        }
      }
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(Array.isArray(body) ? answers : answers[0]));
    });
  });

  /** Starts listening and points the app's RPC_URL here. */
  async start() {
    await new Promise<void>((ok) => this.server.listen(0, "127.0.0.1", ok));
    process.env.RPC_URL = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  stop() {
    this.server.closeAllConnections();
    this.server.close();
  }

  /** Locks a deposit in a new block and emits EscrowFunded. */
  fund(d: FakeDeposit) {
    const full = { amount: 250_000_000n, lockedAt: Date.now() - 3_600_000, timeout: 14 * 86_400, state: "Funded", contract: CHAIN.escrow, signer: CHAIN.icpSigner, arbiter: CHAIN.arbiter, disputedAt: 0, disputedBy: NOBODY, ...d };
    this.deposits.set(toOrderIdBytes32(d.orderId), full);
    this.block++;
    this.emit("EscrowFunded", [toOrderIdBytes32(d.orderId), full.advertiser, full.influencer, full.amount, full.timeout, Math.floor(full.lockedAt / 1000)], full.contract);
    return full;
  }
  /** Ends a deposit as Released or Refunded in a new block. */
  finish(orderId: string, state: "Released" | "Refunded", ruled = false) {
    const d = this.deposits.get(toOrderIdBytes32(orderId))!;
    d.state = state;
    this.block++;
    if (state === "Released") this.emit("EscrowReleased", [toOrderIdBytes32(orderId), d.influencer, d.amount, ruled ? d.arbiter : d.signer], d.contract);
    else this.emit("EscrowRefunded", [toOrderIdBytes32(orderId), d.advertiser, d.amount], d.contract);
    if (ruled) this.emit("DisputeResolved", [toOrderIdBytes32(orderId), d.arbiter, state === "Released"], d.contract);
  }
  /** Opens a dispute in a new block, `at` ms. */
  dispute(orderId: string, by: string, at = Date.now()) {
    const d = this.deposits.get(toOrderIdBytes32(orderId))!;
    Object.assign(d, { state: "Disputed", disputedAt: Math.floor(at / 1000) * 1000, disputedBy: by });
    this.block++;
    this.times.set(this.block, Math.floor(at / 1000));
    this.emit("DisputeOpened", [toOrderIdBytes32(orderId), by, Math.floor(at / 1000) + RULING], d.contract);
  }
  withdraw(orderId: string) {
    const d = this.deposits.get(toOrderIdBytes32(orderId))!;
    d.state = "Funded";
    this.block++;
    this.emit("DisputeWithdrawn", [toOrderIdBytes32(orderId), d.disputedBy, 0], d.contract);
  }
  private times = new Map<number, number>();
  hash = (n: number) => id(`block ${this.fork}:${n}`);
  txHash = (n: number, i = 0) => id(`tx ${this.fork}:${n}:${i}`);

  private emit(name: string, args: unknown[], address: string) {
    const { data, topics } = ESCROW.encodeEventLog(name, args);
    this.logs.push({ block: this.block, data: { address, topics, data } });
  }

  private answer(method: string, params: any[]): unknown {
    switch (method) {
      case "eth_blockNumber":
        return toQuantity(this.block);
      case "eth_chainId":
        return toQuantity(CHAIN.chainId);
      case "eth_getBalance":
        return "0x0";
      case "eth_getBlockByNumber": {
        const n = params[0] === "latest" ? this.block : Number(params[0]);
        if (n > this.block) return null;
        return {
          number: toQuantity(n), hash: this.hash(n), parentHash: n ? this.hash(n - 1) : ZERO, timestamp: toQuantity(this.times.get(n) ?? 1_700_000_000 + n), nonce: "0x0000000000000000", difficulty: "0x0",
          gasLimit: "0x1c9c380", gasUsed: "0x5208", miner: CHAIN.deployer, extraData: "0x", baseFeePerGas: "0x1", transactions: [],
        };
      }
      case "eth_getLogs": {
        const { fromBlock, toBlock, address } = params[0];
        const asked = [address].flat().map((a: string) => a.toLowerCase());
        return this.logs
          .filter((l) => asked.includes(l.data.address.toLowerCase()) && l.block >= Number(fromBlock) && l.block <= Number(toBlock))
          .map((l, i) => ({ ...l.data, blockNumber: toQuantity(l.block), blockHash: this.hash(l.block), transactionHash: this.txHash(l.block), transactionIndex: "0x0", logIndex: toQuantity(i), removed: false }));
      }
      case "eth_call": {
        const { to, data } = params[0];
        if (data.startsWith("0x70a08231")) return USDC.encodeFunctionResult("balanceOf", [[...this.deposits.values()].reduce((a, d) => a + (d.state === "Funded" ? d.amount : 0n), 0n)]);
        const key = AbiCoder.defaultAbiCoder().decode(["bytes32"], "0x" + data.slice(10))[0];
        const stored = this.deposits.get(key);
        const d = stored?.contract.toLowerCase() === to.toLowerCase() ? stored : undefined;
        const s = (ms: number) => Math.floor(ms / 1000);
        return ESCROW.encodeFunctionResult("getEscrowDetails", [
          d ? [key, d.advertiser, d.influencer, d.amount, s(d.lockedAt), d.timeout, STATES.indexOf(d.state), d.signer, d.arbiter, s(d.lockedAt) + d.timeout + GRACE, s(d.disputedAt), d.disputedBy, false, false]
            : [ZERO, NOBODY, NOBODY, 0, 0, 0, 0, NOBODY, NOBODY, 0, 0, NOBODY, false, false],
        ]);
      }
      default:
        throw new Error(`the fake chain does not answer ${method}`);
    }
  }
}
