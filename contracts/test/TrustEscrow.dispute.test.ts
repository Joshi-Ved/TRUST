import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";

const DAY = 24 * 60 * 60;
const GRACE = 3 * DAY;
const RULING = 14 * DAY;
const DELIVERY = 7 * DAY;
const AMOUNT = 250n * 1_000_000n;
const ID = ethers.encodeBytes32String("ord_dispute_1");
const [FUNDED, RELEASED, REFUNDED, DISPUTED] = [1n, 2n, 3n, 4n];

async function setup() {
  const [owner, advertiser, creator, stranger, arbiter, other] = await ethers.getSigners();
  const icp = ethers.Wallet.createRandom();
  const usdc = await (await ethers.getContractFactory("MockUSDC")).deploy();
  const escrow = await (await ethers.getContractFactory("TrustEscrow")).deploy(await usdc.getAddress(), icp.address, arbiter.address);
  await usdc.mint(advertiser.address, AMOUNT * 10n);
  await usdc.connect(advertiser).approve(await escrow.getAddress(), ethers.MaxUint256);
  const { chainId } = await ethers.provider.getNetwork();
  const sign = (signer: { signTypedData: typeof icp.signTypedData } = icp, id = ID) =>
    signer.signTypedData(
      { name: "TRUST_ESCROW", version: "1.0.0", chainId, verifyingContract: escrow.target as string },
      { ReleasePayout: [{ name: "orderId", type: "bytes32" }, { name: "influencer", type: "address" }, { name: "amount", type: "uint256" }, { name: "nonce", type: "uint256" }] },
      { orderId: id, influencer: creator.address, amount: AMOUNT, nonce: 1n }
    );
  const deposit = (id = ID) => escrow.connect(advertiser).depositFunds(id, creator.address, AMOUNT, DELIVERY);
  await deposit();
  const release = async () => escrow.connect(creator).releasePayoutWithIcpProof(ID, 1n, await sign());
  const refund = () => escrow.connect(advertiser).claimRefundAfterTimeout(ID);
  const details = () => escrow.getEscrowDetails(ID);
  return { owner, advertiser, creator, stranger, arbiter, other, icp, usdc, escrow, sign, deposit, release, refund, details };
}

const BEING_DECIDED = "TrustEscrow: dispute is being decided";
const NO_REFUND_YET = "TrustEscrow: refund lock timer has not expired";

describe("TrustEscrow disputes", () => {
  it("lets either party, and nobody else, hand an order to the arbiter", async () => {
    for (const who of ["advertiser", "creator"] as const) {
      const s = await setup();
      for (const outsider of [s.stranger, s.arbiter, s.owner]) await expect(s.escrow.connect(outsider).openDispute(ID)).to.be.revertedWith("TrustEscrow: only a party can dispute");
      await expect(s.escrow.connect(s[who]).openDispute(ID)).to.emit(s.escrow, "DisputeOpened");
      const d = await s.details();
      expect([d.status, d.disputedBy]).to.deep.equal([DISPUTED, s[who].address]);
      await expect(s.escrow.connect(s.creator).openDispute(ID)).to.be.revertedWith("TrustEscrow: order cannot be disputed");
    }
  });

  it("freezes payout and refund while the arbiter decides, even past the deadline", async () => {
    const { escrow, advertiser, release, refund } = await setup();
    await time.increase(DELIVERY);
    await escrow.connect(advertiser).openDispute(ID);
    await expect(release()).to.be.revertedWith(BEING_DECIDED);
    await time.increase(GRACE + DAY); // the original refund date is over
    await expect(refund()).to.be.revertedWith(NO_REFUND_YET);
    await expect(release()).to.be.revertedWith(BEING_DECIDED);
  });

  it("pays the side the arbiter chooses, once, and only on the arbiter's word", async () => {
    for (const payCreator of [true, false]) {
      const s = await setup();
      const before = [await s.usdc.balanceOf(s.creator.address), await s.usdc.balanceOf(s.advertiser.address)];
      await expect(s.escrow.connect(s.arbiter).resolveDispute(ID, payCreator)).to.be.revertedWith("TrustEscrow: no open dispute");
      await s.escrow.connect(s.creator).openDispute(ID);
      for (const who of [s.creator, s.advertiser, s.owner, s.stranger]) await expect(s.escrow.connect(who).resolveDispute(ID, payCreator)).to.be.revertedWith("TrustEscrow: caller is not the arbiter");
      await expect(s.escrow.connect(s.arbiter).resolveDispute(ID, payCreator))
        .to.emit(s.escrow, "DisputeResolved").withArgs(ID, s.arbiter.address, payCreator)
        .and.to.emit(s.escrow, payCreator ? "EscrowReleased" : "EscrowRefunded");
      expect((await s.details()).status).to.equal(payCreator ? RELEASED : REFUNDED);
      expect((await s.usdc.balanceOf(s.creator.address)) - before[0]).to.equal(payCreator ? AMOUNT : 0n);
      expect((await s.usdc.balanceOf(s.advertiser.address)) - before[1]).to.equal(payCreator ? 0n : AMOUNT);
      await expect(s.escrow.connect(s.arbiter).resolveDispute(ID, !payCreator)).to.be.revertedWith("TrustEscrow: no open dispute");
      await expect(s.release()).to.be.revertedWith("TrustEscrow: deposit not funded or already finalized");
      await expect(s.refund()).to.be.revertedWith("TrustEscrow: escrow not in refundable state");
    }
  });

  it("cannot be used by the advertiser to wait an earned payout out", async () => {
    const { escrow, advertiser, creator, usdc, release, refund, details } = await setup();
    await time.increase(DELIVERY);
    await escrow.connect(advertiser).openDispute(ID);
    const { disputedAt } = await details();
    // Nobody decides. The creator's voucher works again first, and only GRACE later could a refund be taken.
    await time.setNextBlockTimestamp(disputedAt + BigInt(RULING) - 1n);
    await expect(release()).to.be.revertedWith(BEING_DECIDED);
    await time.setNextBlockTimestamp(disputedAt + BigInt(RULING + GRACE) - 1n);
    await expect(refund()).to.be.revertedWith(NO_REFUND_YET);
    await release();
    expect(await usdc.balanceOf(creator.address)).to.equal(AMOUNT);
  });

  it("never locks the money: without a ruling or a payout signature the advertiser gets it back", async () => {
    const { escrow, creator, refund, details } = await setup();
    await escrow.connect(creator).openDispute(ID);
    const { disputedAt } = await details();
    await time.setNextBlockTimestamp(disputedAt + BigInt(RULING + GRACE));
    await expect(refund()).to.emit(escrow, "EscrowRefunded");
  });

  it("does not bring a refund forward when an early dispute is never decided", async () => {
    const { escrow, advertiser, creator } = await setup();
    const id = ethers.encodeBytes32String("ord_long");
    await escrow.connect(advertiser).depositFunds(id, creator.address, AMOUNT, 60 * DAY);
    await escrow.connect(advertiser).openDispute(id);
    await time.increase(RULING + GRACE + 1);
    await expect(escrow.connect(advertiser).claimRefundAfterTimeout(id)).to.be.revertedWith(NO_REFUND_YET);
  });

  it("adds the time a withdrawn dispute took to the refund date", async () => {
    const { escrow, advertiser, creator, release, refund, details } = await setup();
    const before = (await details()).refundableAt;
    await time.setNextBlockTimestamp(before - 60n); // one minute before the refund opens
    await escrow.connect(advertiser).openDispute(ID);
    await expect(escrow.connect(creator).withdrawDispute(ID)).to.be.revertedWith("TrustEscrow: only who opened the dispute can withdraw it");
    await time.setNextBlockTimestamp(before - 60n + BigInt(5 * DAY));
    await expect(escrow.connect(advertiser).withdrawDispute(ID)).to.emit(escrow, "DisputeWithdrawn").withArgs(ID, advertiser.address, before + BigInt(5 * DAY));
    expect((await details()).status).to.equal(FUNDED);
    await expect(refund()).to.be.revertedWith(NO_REFUND_YET);
    await release();
    await expect(escrow.connect(advertiser).withdrawDispute(ID)).to.be.revertedWith("TrustEscrow: no open dispute");
  });

  it("allows one dispute for each party, so nobody can keep the money frozen", async () => {
    const { escrow, advertiser, creator } = await setup();
    for (const who of [advertiser, creator]) {
      await escrow.connect(who).openDispute(ID);
      await escrow.connect(who).withdrawDispute(ID);
      await expect(escrow.connect(who).openDispute(ID)).to.be.revertedWith("TrustEscrow: already disputed once");
    }
  });

  it("is refused once a refund is possible, and for orders that do not exist or have ended", async () => {
    const { escrow, creator, advertiser, release, details } = await setup();
    await expect(escrow.connect(creator).openDispute(ethers.encodeBytes32String("none"))).to.be.revertedWith("TrustEscrow: order cannot be disputed");
    await time.setNextBlockTimestamp((await details()).refundableAt);
    await expect(escrow.connect(creator).openDispute(ID)).to.be.revertedWith("TrustEscrow: too late to dispute");
    await release();
    await expect(escrow.connect(advertiser).openDispute(ID)).to.be.revertedWith("TrustEscrow: order cannot be disputed");
  });
});

describe("TrustEscrow terms are fixed when the deposit is made", () => {
  it("keeps the signer and arbiter of existing deposits when the owner changes them", async () => {
    const { escrow, owner, stranger, creator, arbiter, other, sign, deposit, release } = await setup();
    const newSigner = ethers.Wallet.createRandom();
    await expect(escrow.connect(stranger).updateArbiter(other.address)).to.be.revertedWith("TrustEscrow: caller is not the owner");
    await expect(escrow.connect(owner).updateArbiter(ethers.ZeroAddress)).to.be.revertedWith("TrustEscrow: zero address");
    await escrow.connect(owner).updateIcpSignerThresholdAddress(newSigner.address);
    await expect(escrow.connect(owner).updateArbiter(other.address)).to.emit(escrow, "ArbiterUpdated").withArgs(arbiter.address, other.address);

    await expect(escrow.releasePayoutWithIcpProof(ID, 1n, await sign(newSigner))).to.be.revertedWith("TrustEscrow: invalid ICP t-ECDSA signature");
    await release();

    const next = ethers.encodeBytes32String("ord_next");
    await deposit(next);
    await expect(escrow.releasePayoutWithIcpProof(next, 1n, await sign(undefined, next))).to.be.revertedWith("TrustEscrow: invalid ICP t-ECDSA signature");
    await escrow.connect(creator).openDispute(next);
    await expect(escrow.connect(arbiter).resolveDispute(next, true)).to.be.revertedWith("TrustEscrow: caller is not the arbiter");
    await escrow.connect(other).resolveDispute(next, true);
  });

  it("refuses a deposit in which the arbiter is one of the parties", async () => {
    const { escrow, advertiser, creator, arbiter } = await setup();
    const id = ethers.encodeBytes32String("ord_self");
    await expect(escrow.connect(advertiser).depositFunds(id, arbiter.address, 1n, DELIVERY)).to.be.revertedWith("TrustEscrow: arbiter cannot be a party");
    await expect(escrow.connect(arbiter).depositFunds(id, creator.address, 1n, DELIVERY)).to.be.revertedWith("TrustEscrow: arbiter cannot be a party");
  });

  it("every order can end, and the contract always holds exactly the open deposits, in 300 random histories", async () => {
    const { escrow, usdc, advertiser, creator, arbiter, sign } = await setup();
    let seed = 7;
    const pick = (n: number) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % n;
    const ids = Array.from({ length: 6 }, (_, i) => ethers.encodeBytes32String(`ord_rand_${i}`));
    const check = async () => {
      let open = 0n;
      for (const id of [ID, ...ids]) {
        const d = await escrow.getEscrowDetails(id);
        if (d.status === FUNDED || d.status === DISPUTED) open += d.amount;
      }
      expect(await usdc.balanceOf(escrow.target)).to.equal(open);
    };
    for (let i = 0; i < 300; i++) {
      const id = ids[pick(ids.length)];
      const steps = [
        () => escrow.connect(advertiser).depositFunds(id, creator.address, AMOUNT, DELIVERY),
        async () => escrow.releasePayoutWithIcpProof(id, 1n, await sign(undefined, id)),
        () => escrow.connect(advertiser).claimRefundAfterTimeout(id),
        () => escrow.connect(pick(2) ? advertiser : creator).openDispute(id),
        () => escrow.connect(pick(2) ? advertiser : creator).withdrawDispute(id),
        () => escrow.connect(arbiter).resolveDispute(id, !!pick(2)),
        () => time.increase(pick(5 * DAY) + 1),
      ];
      await steps[pick(steps.length)]().catch((e: any) => expect(e.message).to.match(/TrustEscrow:/));
      await check();
    }
    await time.increase(60 * DAY);
    for (const id of [ID, ...ids]) {
      const { status } = await escrow.getEscrowDetails(id);
      if (status === FUNDED || status === DISPUTED) await escrow.connect(advertiser).claimRefundAfterTimeout(id);
    }
    expect(await usdc.balanceOf(escrow.target)).to.equal(0n);
  });
});
