/** Only the parts of the contracts the app calls or reads. Source: contracts/contracts/. */
export const TRUST_ESCROW_ABI = [
  "event EscrowFunded(bytes32 indexed orderId, address indexed advertiser, address indexed influencer, uint256 amount, uint256 timeoutDuration, uint256 lockTimestamp)",
  "event EscrowReleased(bytes32 indexed orderId, address indexed influencer, uint256 amount, address signer)",
  "event EscrowRefunded(bytes32 indexed orderId, address indexed advertiser, uint256 amount)",
  "function depositFunds(bytes32 orderId, address influencer, uint256 amount, uint256 timeoutDuration)",
  "function releasePayoutWithIcpProof(bytes32 orderId, uint256 nonce, bytes signature)",
  "function claimRefundAfterTimeout(bytes32 orderId)",
  "function getEscrowDetails(bytes32 orderId) view returns (tuple(bytes32 orderId, address advertiser, address influencer, uint256 amount, uint256 lockTimestamp, uint256 timeoutDuration, uint8 status))",
];

export const ERC20_ABI = [
  "function approve(address spender, uint256 amount) returns (bool)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function mint(address to, uint256 amount)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
];
