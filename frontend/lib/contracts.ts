/**
 * Only the parts of the contracts the app calls or reads. Source: contracts/contracts/. Orders stay with the contract they
 * were made with, so a later version has to keep these, or get its own list chosen by `Deployment.version`.
 */
export const TRUST_ESCROW_ABI = [
  "event EscrowFunded(bytes32 indexed orderId, address indexed advertiser, address indexed influencer, uint256 amount, uint256 timeoutDuration, uint256 lockTimestamp)",
  "event EscrowReleased(bytes32 indexed orderId, address indexed influencer, uint256 amount, address signer)",
  "event EscrowRefunded(bytes32 indexed orderId, address indexed advertiser, uint256 amount)",
  "event DisputeOpened(bytes32 indexed orderId, address indexed openedBy, uint256 decideBy)",
  "event DisputeWithdrawn(bytes32 indexed orderId, address indexed withdrawnBy, uint256 refundableAt)",
  "event DisputeResolved(bytes32 indexed orderId, address indexed arbiter, bool paidInfluencer)",
  "function depositFunds(bytes32 orderId, address influencer, uint256 amount, uint256 timeoutDuration)",
  "function releasePayoutWithIcpProof(bytes32 orderId, uint256 nonce, bytes signature)",
  "function claimRefundAfterTimeout(bytes32 orderId)",
  "function openDispute(bytes32 orderId)",
  "function withdrawDispute(bytes32 orderId)",
  "function resolveDispute(bytes32 orderId, bool payInfluencer)",
  "function getEscrowDetails(bytes32 orderId) view returns (tuple(bytes32 orderId, address advertiser, address influencer, uint256 amount, uint256 lockTimestamp, uint256 timeoutDuration, uint8 status, address signer, address arbiter, uint256 refundableAt, uint256 disputedAt, address disputedBy, bool advertiserDisputed, bool influencerDisputed))",
];

export const ERC20_ABI = [
  "function approve(address spender, uint256 amount) returns (bool)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function mint(address to, uint256 amount)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
];
