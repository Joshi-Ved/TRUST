export interface InfluencerProfile {
  principal: string;
  evmAddress: string;
  handle: string;
  platform: string;
  followers: number;
  avgViews: number;
  engagementRateBps: number;
  botScorePct: number;
  /** Content niche the creator chose at onboarding; drives script generation when their posts cannot be analysed. */
  niche?: string;
  /** Local demo creator (public test wallet, simulated posts). */
  demo?: boolean;
  /** Set for creators added through the registry; their stats come from a live profile scan. */
  registered?: { addedAt: number; profileUrl: string; scannedAt: number; postsSampled: number };
  /** Result of the analytics service's last authenticity run on this creator's recent posts. */
  verified?: { at: number; authenticityScore: number; botRiskPercent: number; commentEntropy: number; projectedRomiMultiplier: number; source: "analytics-service" | "icp-canister" };
  /** Last time these stats were pushed to the ICP canister registry (undefined = never / canister not configured). */
  canisterSync?: { at: number; ok: boolean; error?: string };
}

/** The outcome the advertiser pays for. Checked by /api/verify-release before any payout is signed. */
export interface CampaignTerms {
  hashtag: string; // without '#', e.g. "trust_bc"
  targetViews: number; // public view count the tagged post must reach
  brief?: CampaignBrief;
}

/** What the sponsored post has to say. Written by the advertiser, used by the script generator. */
export interface CampaignBrief {
  productName: string;
  keyMessage: string; // the points the post must get across
  link?: string;
  mention?: string; // account to tag, without @
}

/** Result of the last #hashtag scan of the creator's profile for this order. */
export interface VerificationResult {
  checkedAt: number;
  passed: boolean;
  summary: string;
  /** A post met every term, but its views look bought or faked. Only the arbiter can have it paid. */
  held?: boolean;
  postsScanned: number;
  matchingPosts: number;
  bestPost?: { url: string; postId?: string | null; views: number | null; likes: number | null; postedAt: number | null };
  reportId?: string;
  reportHash?: string;
  /** True for the local demo creators, whose posts are generated rather than read from a platform. */
  simulated?: boolean;
}

/** Something a party or the arbiter said about a dispute. */
export interface Statement {
  by: "advertiser" | "creator" | "arbiter";
  at: number;
  text: string;
}

/** The latest dispute about an order. Opening, withdrawing and deciding happen on the chain; this is the app's record. */
export interface Dispute {
  openedBy: "advertiser" | "creator";
  openedAt: number;
  /** After this the arbiter is late: a payout signature counts again, and later a refund too. */
  decideBy: number;
  statements: Statement[];
  /** How it ended: withdrawn, decided for a party, or closed by a party after the arbiter let the time run out. */
  outcome?: "withdrawn" | "creator" | "advertiser" | "undecided";
}

export type OrderStatus =
  | { type: "Created" }
  | { type: "PaymentVerified" }
  | { type: "Accepted" }
  | { type: "Rejected"; reason?: string }
  | { type: "ProofSubmitted"; liveUrl: string; platform: string; submittedAt: number }
  | { type: "Approved" }
  | { type: "Settled"; txHash?: string }
  | { type: "Disputed"; previous: OrderStatus }
  | { type: "Refunded" };

/** Who produced the release voucher: the ICP canister's threshold key, or the local dev wallet stand-in. */
export type SignedBy = "icp-canister" | "dev-wallet";

export interface Order {
  orderId: string;
  evmTxHash: string;
  advertiserAddress: string;
  influencerAddress: string;
  amountUsdcRaw: number;
  status: OrderStatus;
  createdAt: number;
  nonce: number;
  onChain?: boolean; // true when funded via a real TrustEscrow deposit
  /** The TrustEscrow contract that holds the deposit. It never changes, also when the app moves to a newer version. */
  escrow?: string;
  /** Who decides a dispute, as fixed in the deposit. */
  arbiter?: string;
  refundableAt?: number; // ms; from here the advertiser can take an unreleased deposit back
  dispute?: Dispute;
  signature?: string; // settlement signature from the ICP canister (t-ECDSA)
  signedBy?: SignedBy;
  campaign?: CampaignTerms;
  verification?: VerificationResult;
  /** Posts a payout signature was requested for. They stay taken even if signing seemed to fail: see lib/server/settlement. */
  claimedPosts?: string[];
  /** Posts whose views looked bought or faked when they were checked. Later readings do not clear them. */
  heldPosts?: { post: string; reason: string }[];
}

export const CAMPAIGN_HASHTAG = "trust_bc";

/**
 * Demo creators for the local chain. Their wallets are public Hardhat test keys, so they must never be offered on a real
 * network: anyone could take the payout.
 */
export const DEMO_INFLUENCERS: InfluencerProfile[] = [
  {
    principal: "2vxsx-fae",
    evmAddress: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    handle: "@satoshi_vibes",
    platform: "X / Twitter",
    followers: 245000,
    avgViews: 68500,
    engagementRateBps: 420,
    botScorePct: 3,
    niche: "crypto",
    demo: true,
  },
  {
    principal: "renrk-eyaaa",
    evmAddress: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
    handle: "@defi_builder",
    platform: "YouTube",
    followers: 128000,
    avgViews: 45000,
    engagementRateBps: 650,
    botScorePct: 1,
    niche: "crypto",
    demo: true,
  },
  {
    principal: "qaa6y-5yaaa",
    evmAddress: "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
    handle: "@eth_narratives",
    platform: "TikTok",
    followers: 512000,
    avgViews: 180000,
    engagementRateBps: 810,
    botScorePct: 4,
    niche: "crypto",
    demo: true,
  },
  {
    principal: "bkyz2-fmaaa",
    evmAddress: "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65",
    handle: "@zk_lens",
    platform: "Instagram",
    followers: 89000,
    avgViews: 32000,
    engagementRateBps: 510,
    botScorePct: 2,
    niche: "crypto",
    demo: true,
  },
];
