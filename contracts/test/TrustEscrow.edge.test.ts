import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";

const DAY = 24 * 60 * 60;
const GRACE = 3 * DAY;
const AMOUNT = 250n * 1_000_000n;
const ID = ethers.encodeBytes32String("ord_edge_1");
const TYPES = {
  ReleasePayout: [
    { name: "orderId", type: "bytes32" },
    { name: "influencer", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "nonce", type: "uint256" },
  ],
};

async function setup(tokenName = "MockUSDC") {
  const [owner, advertiser, creator, stranger, arbiter] = await ethers.getSigners();
  const icp = ethers.Wallet.createRandom();
  const token: any = await (await ethers.getContractFactory(tokenName)).deploy();
  const escrow = await (await ethers.getContractFactory("TrustEscrow")).deploy(await token.getAddress(), icp.address, arbiter.address);
  if (tokenName === "MockUSDC") {
    await token.mint(advertiser.address, AMOUNT * 10n);
    await token.connect(advertiser).approve(await escrow.getAddress(), ethers.MaxUint256);
  }
  const { chainId } = await ethers.provider.getNetwork();
  const domain = { name: "TRUST_ESCROW", version: "1.0.0", chainId, verifyingContract: await escrow.getAddress() };
  const sign = (over: { domain?: object; amount?: bigint; influencer?: string; orderId?: string; nonce?: bigint } = {}) =>
    icp.signTypedData({ ...domain, ...over.domain }, TYPES, { orderId: ID, influencer: creator.address, amount: AMOUNT, nonce: 1n, ...over });
  const deposit = () => escrow.connect(advertiser).depositFunds(ID, creator.address, AMOUNT, DAY);
  return { owner, advertiser, creator, stranger, arbiter, icp, token, escrow, sign, deposit };
}

describe("TrustEscrow edge cases", () => {
  describe("a payout signature is good for one exact payout only", () => {
    it("rejects the right key signing another amount, creator, order, nonce, chain or contract", async () => {
      const { escrow, sign, deposit, stranger } = await setup();
      await deposit();
      const wrong = [
        await sign({ amount: AMOUNT + 1n }),
        await sign({ influencer: stranger.address }),
        await sign({ orderId: ethers.encodeBytes32String("other") }),
        await sign({ nonce: 2n }),
        await sign({ domain: { chainId: 1 } }),
        await sign({ domain: { verifyingContract: stranger.address } }),
        await sign({ domain: { version: "2.0.0" } }),
      ];
      for (const signature of wrong) await expect(escrow.releasePayoutWithIcpProof(ID, 1n, signature)).to.be.revertedWith("TrustEscrow: invalid ICP t-ECDSA signature");
    });

    it("rejects signatures of the wrong length, with a bad v, or empty", async () => {
      const { escrow, sign, deposit } = await setup();
      await deposit();
      const good = await sign();
      for (const signature of ["0x", good.slice(0, -2), good + "00", good.slice(0, -2) + "05", "0x" + "00".repeat(65)]) {
        await expect(escrow.releasePayoutWithIcpProof(ID, 1n, signature)).to.be.revertedWith("ECDSA: invalid signature");
      }
    });

    it("leaves the nonce unused after a rejected attempt, so the real voucher still works", async () => {
      const { escrow, sign, deposit } = await setup();
      await deposit();
      await expect(escrow.releasePayoutWithIcpProof(ID, 1n, "0x")).to.be.reverted;
      await expect(escrow.releasePayoutWithIcpProof(ID, 1n, await sign())).to.emit(escrow, "EscrowReleased");
    });
  });

  describe("orders that do not exist or have ended", () => {
    it("cannot be released or refunded, and read as empty", async () => {
      const { escrow, sign, advertiser } = await setup();
      await expect(escrow.releasePayoutWithIcpProof(ID, 1n, await sign())).to.be.revertedWith("TrustEscrow: deposit not funded or already finalized");
      await expect(escrow.connect(advertiser).claimRefundAfterTimeout(ID)).to.be.revertedWith("TrustEscrow: escrow not in refundable state");
      expect((await escrow.getEscrowDetails(ID)).status).to.equal(0n);
    });

    it("cannot be paid out after a refund, refunded twice, or funded again", async () => {
      const { escrow, sign, deposit, advertiser } = await setup();
      await deposit();
      await time.increase(DAY + GRACE);
      await escrow.connect(advertiser).claimRefundAfterTimeout(ID);
      await expect(escrow.releasePayoutWithIcpProof(ID, 1n, await sign())).to.be.revertedWith("TrustEscrow: deposit not funded or already finalized");
      await expect(escrow.connect(advertiser).claimRefundAfterTimeout(ID)).to.be.revertedWith("TrustEscrow: escrow not in refundable state");
      await expect(deposit()).to.be.revertedWith("TrustEscrow: order already exists");
    });
  });

  describe("the refund date", () => {
    it("is three days after the deadline, to the second", async () => {
      const { escrow, deposit, advertiser } = await setup();
      await deposit();
      const { lockTimestamp } = await escrow.getEscrowDetails(ID);
      await time.setNextBlockTimestamp(lockTimestamp + BigInt(DAY + GRACE) - 1n);
      await expect(escrow.connect(advertiser).claimRefundAfterTimeout(ID)).to.be.revertedWith("TrustEscrow: refund lock timer has not expired");
      await time.setNextBlockTimestamp(lockTimestamp + BigInt(DAY + GRACE));
      await expect(escrow.connect(advertiser).claimRefundAfterTimeout(ID)).to.emit(escrow, "EscrowRefunded");
    });

    it("leaves a signed payout valid until the refund is actually taken", async () => {
      const { escrow, sign, deposit } = await setup();
      await deposit();
      await time.increase(30 * DAY);
      await expect(escrow.releasePayoutWithIcpProof(ID, 1n, await sign())).to.emit(escrow, "EscrowReleased");
    });
  });

  it("refuses a zero order id, a zero creator, and a deposit without allowance or balance", async () => {
    const { escrow, creator, advertiser, stranger, token } = await setup();
    const from = escrow.connect(advertiser);
    await expect(from.depositFunds(ethers.ZeroHash, creator.address, 1n, DAY)).to.be.revertedWith("TrustEscrow: invalid orderId");
    await expect(from.depositFunds(ID, ethers.ZeroAddress, 1n, DAY)).to.be.revertedWith("TrustEscrow: invalid influencer address");
    await expect(escrow.connect(stranger).depositFunds(ID, creator.address, 1n, DAY)).to.be.revertedWith("MockUSDC: allowance");
    await token.connect(stranger).approve(await escrow.getAddress(), 1n);
    await expect(escrow.connect(stranger).depositFunds(ID, creator.address, 1n, DAY)).to.be.revertedWith("MockUSDC: balance");
    await expect(from.depositFunds(ID, creator.address, 1n, DAY)).to.emit(escrow, "EscrowFunded");
  });

  it("cannot be deployed without a token, a signer or an arbiter", async () => {
    const factory = await ethers.getContractFactory("TrustEscrow");
    const some = () => ethers.Wallet.createRandom().address;
    await expect(factory.deploy(ethers.ZeroAddress, some(), some())).to.be.revertedWith("TrustEscrow: invalid token");
    await expect(factory.deploy(some(), ethers.ZeroAddress, some())).to.be.revertedWith("TrustEscrow: invalid signer");
    await expect(factory.deploy(some(), some(), ethers.ZeroAddress)).to.be.revertedWith("TrustEscrow: invalid arbiter");
  });

  it("keeps the money of different orders apart", async () => {
    const { escrow, token, sign, deposit, advertiser, creator } = await setup();
    await deposit();
    await escrow.connect(advertiser).depositFunds(ethers.encodeBytes32String("ord_edge_2"), creator.address, 7n, DAY);
    await escrow.releasePayoutWithIcpProof(ID, 1n, await sign());
    expect(await token.balanceOf(await escrow.getAddress())).to.equal(7n);
    expect(await token.balanceOf(creator.address)).to.equal(AMOUNT);
  });

  describe("with a token that misbehaves", () => {
    it("records nothing when a deposit fails, and keeps the order open when a payout or refund fails", async () => {
      const { escrow, token, sign, deposit, advertiser } = await setup("HostileToken");
      await token.set(false, "0x");
      await expect(deposit()).to.be.revertedWith("TrustEscrow: transferFrom failed");
      expect((await escrow.getEscrowDetails(ID)).status).to.equal(0n);
      await token.set(true, "0x");
      await deposit();
      await token.set(false, "0x");
      await expect(escrow.releasePayoutWithIcpProof(ID, 1n, await sign())).to.be.revertedWith("TrustEscrow: payout transfer failed");
      await time.increase(DAY + GRACE);
      await expect(escrow.connect(advertiser).claimRefundAfterTimeout(ID)).to.be.revertedWith("TrustEscrow: refund transfer failed");
      expect((await escrow.getEscrowDetails(ID)).status).to.equal(1n);
    });

    it("blocks a call back into the escrow during a deposit, a payout and a refund", async () => {
      const { escrow, token, sign, deposit, advertiser, creator } = await setup("HostileToken");
      const again = escrow.interface.encodeFunctionData("depositFunds", [ethers.encodeBytes32String("again"), creator.address, 1n, DAY]);
      const signature = await sign();
      await token.set(true, again);
      await expect(deposit()).to.be.revertedWith("ReentrancyGuard: reentrant call");
      await token.set(true, "0x");
      await deposit();
      await token.set(true, escrow.interface.encodeFunctionData("releasePayoutWithIcpProof", [ID, 1n, signature]));
      await expect(escrow.releasePayoutWithIcpProof(ID, 1n, signature)).to.be.revertedWith("ReentrancyGuard: reentrant call");
      await time.increase(DAY + GRACE);
      await token.set(true, escrow.interface.encodeFunctionData("claimRefundAfterTimeout", [ID]));
      await expect(escrow.connect(advertiser).claimRefundAfterTimeout(ID)).to.be.revertedWith("ReentrancyGuard: reentrant call");
    });
  });
});

describe("MockUSDC", () => {
  it("moves balances, spends limited allowances and leaves unlimited ones alone", async () => {
    const [a, b, c] = await ethers.getSigners();
    const t = await (await ethers.getContractFactory("MockUSDC")).deploy();
    await t.mint(a.address, 100n);
    expect(await t.totalSupply()).to.equal(100n);
    await t.transfer(b.address, 40n);
    await t.connect(b).approve(c.address, 30n);
    await t.connect(c).transferFrom(b.address, c.address, 10n);
    expect(await t.allowance(b.address, c.address)).to.equal(20n);
    await t.connect(b).approve(c.address, ethers.MaxUint256);
    await t.connect(c).transferFrom(b.address, c.address, 10n);
    expect(await t.allowance(b.address, c.address)).to.equal(ethers.MaxUint256);
    expect([await t.balanceOf(a.address), await t.balanceOf(b.address), await t.balanceOf(c.address)]).to.deep.equal([60n, 20n, 20n]);
    await expect(t.connect(b).transfer(a.address, 21n)).to.be.revertedWith("MockUSDC: balance");
  });
});
