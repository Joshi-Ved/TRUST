// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/**
 * @dev Minimal interface for ERC20 token interactions (e.g. USDC).
 */
interface IERC20 {
    function totalSupply() external view returns (uint256);
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 value) external returns (bool);
    function allowance(address owner, address spender) external view returns (uint256);
    function approve(address spender, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
}

/**
 * @dev OpenZeppelin Contracts (last updated v5.0.0) ECDSA verification library.
 */
library ECDSA {
    enum RecoverError {
        NoError,
        InvalidSignature,
        InvalidSignatureLength,
        InvalidSignatureS
    }

    /// secp256k1n / 2. Signatures with a larger s are malleable duplicates and are refused.
    uint256 internal constant HALF_ORDER = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    function tryRecover(bytes32 hash, bytes memory signature) internal pure returns (address, RecoverError) {
        if (signature.length != 65) {
            return (address(0), RecoverError.InvalidSignatureLength);
        }

        bytes32 r;
        bytes32 s;
        uint8 v;

        assembly {
            r := mload(add(signature, 0x20))
            s := mload(add(signature, 0x40))
            v := byte(0, mload(add(signature, 0x60)))
        }

        if (uint256(s) > HALF_ORDER) {
            return (address(0), RecoverError.InvalidSignatureS);
        }

        address signer = ecrecover(hash, v, r, s);
        if (signer == address(0)) {
            return (address(0), RecoverError.InvalidSignature);
        }

        return (signer, RecoverError.NoError);
    }

    function recover(bytes32 hash, bytes memory signature) internal pure returns (address) {
        (address signer, RecoverError error) = tryRecover(hash, signature);
        require(error == RecoverError.NoError, "ECDSA: invalid signature");
        return signer;
    }

    function toEthSignedMessageHash(bytes32 hash) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", hash));
    }

    function toTypedDataHash(bytes32 domainSeparator, bytes32 structHash) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash));
    }
}

/**
 * @title TrustEscrow
 * @author TRUST Platform Team
 * @notice Production-grade smart escrow enabling trustless USDC deposits for influencer ad orders.
 * Releases are gated by cryptographic threshold ECDSA (t-ECDSA) signatures produced by
 * the verified Internet Computer (ICP) Reputation and Settlement Canister.
 *
 * Either party can hand an order to a neutral arbiter, who pays the creator or refunds the advertiser.
 *
 * The terms of a deposit are fixed when it is made: its signer, its arbiter and its dates are stored with it, and nothing
 * the owner does later changes them. A new version of this contract is a new address, used for new agreements only.
 */
contract TrustEscrow {
    using ECDSA for bytes32;

    enum EscrowStatus {
        None,
        Funded,
        Released,
        Refunded,
        Disputed // last, so that the other values are the same as in version 1
    }

    struct EscrowDeposit {
        bytes32 orderId;           // Unique order identifier (generated off-chain/ICP)
        address advertiser;        // Campaign creator / payer
        address influencer;        // Recipient influencer address
        uint256 amount;            // Escrow token amount (USDC, 6 decimals)
        uint256 lockTimestamp;     // Block timestamp when funds were locked
        uint256 timeoutDuration;   // Expiration threshold in seconds before refund is eligible
        EscrowStatus status;       // Current lifecycle state
        address signer;            // Whose signature pays this order, fixed at deposit
        address arbiter;           // Who decides a dispute about this order, fixed at deposit
        uint256 refundableAt;      // From here the advertiser can take an unpaid deposit back
        uint256 disputedAt;        // Block timestamp of the latest dispute, 0 if there was none
        address disputedBy;        // The party that opened it
        bool advertiserDisputed;   // Each party can open one dispute per order
        bool influencerDisputed;
    }

    IERC20 public immutable token;
    /// Signer and arbiter for new deposits. Existing deposits keep the ones they were made with.
    address public icpSignerThresholdAddress;
    address public arbiter;
    address public owner;
    /// Set by transferOwnership; becomes owner only after calling acceptOwnership.
    address public pendingOwner;

    uint256 public constant MIN_TIMEOUT = 1 days;
    uint256 public constant MAX_TIMEOUT = 365 days;
    /// After the delivery deadline the creator has this long to collect, or to dispute, before a refund is possible.
    uint256 public constant CLAIM_GRACE = 3 days;
    /// If the arbiter has not decided by then, the payout signature counts again, and after CLAIM_GRACE the refund too.
    uint256 public constant ARBITRATION_PERIOD = 14 days;
    uint256 public constant VERSION = 2;

    // EIP-712 Domain Separator & Typehashes
    bytes32 public immutable DOMAIN_SEPARATOR;
    bytes32 public constant RELEASE_TYPEHASH = keccak256(
        "ReleasePayout(bytes32 orderId,address influencer,uint256 amount,uint256 nonce)"
    );

    // Mappings
    mapping(bytes32 => EscrowDeposit) public escrows;
    mapping(bytes32 => bool) public executedNonces;
    mapping(address => uint256) public userNonces;

    // Events
    event EscrowFunded(
        bytes32 indexed orderId,
        address indexed advertiser,
        address indexed influencer,
        uint256 amount,
        uint256 timeoutDuration,
        uint256 lockTimestamp
    );

    event EscrowReleased(
        bytes32 indexed orderId,
        address indexed influencer,
        uint256 amount,
        address signer
    );

    event EscrowRefunded(
        bytes32 indexed orderId,
        address indexed advertiser,
        uint256 amount
    );

    event DisputeOpened(
        bytes32 indexed orderId,
        address indexed openedBy,
        uint256 decideBy
    );

    event DisputeWithdrawn(
        bytes32 indexed orderId,
        address indexed withdrawnBy,
        uint256 refundableAt
    );

    event DisputeResolved(
        bytes32 indexed orderId,
        address indexed arbiter,
        bool paidInfluencer
    );

    event ArbiterUpdated(
        address indexed oldArbiter,
        address indexed newArbiter
    );

    event IcpSignerUpdated(
        address indexed oldSigner,
        address indexed newSigner
    );

    event OwnershipTransferStarted(
        address indexed currentOwner,
        address indexed pendingOwner
    );

    event OwnershipTransferred(
        address indexed previousOwner,
        address indexed newOwner
    );

    // Modifiers
    modifier onlyOwner() {
        require(msg.sender == owner, "TrustEscrow: caller is not the owner");
        _;
    }

    modifier nonReentrant() {
        require(_status != _ENTERED, "ReentrancyGuard: reentrant call");
        _status = _ENTERED;
        _;
        _status = _NOT_ENTERED;
    }

    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;
    uint256 private _status;

    /**
     * @param _token ERC20 token address (USDC)
     * @param _icpSigner Initial t-ECDSA derived Ethereum public address corresponding to ICP Canister
     * @param _arbiter Neutral third party that decides disputes, ideally a multisig
     */
    constructor(address _token, address _icpSigner, address _arbiter) {
        require(_token != address(0), "TrustEscrow: invalid token");
        require(_icpSigner != address(0), "TrustEscrow: invalid signer");
        require(_arbiter != address(0), "TrustEscrow: invalid arbiter");

        token = IERC20(_token);
        icpSignerThresholdAddress = _icpSigner;
        arbiter = _arbiter;
        owner = msg.sender;
        _status = _NOT_ENTERED;

        DOMAIN_SEPARATOR = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes("TRUST_ESCROW")),
                keccak256(bytes("1.0.0")), // version of the voucher format, which has not changed
                block.chainid,
                address(this)
            )
        );
    }

    /**
     * @notice Locks ERC20 tokens into escrow for a specific campaign order.
     * @param orderId Unique deterministic order identifier (UUID or bytes32 hash)
     * @param influencer Designated beneficiary wallet
     * @param amount Token amount to lock (must be approved first)
     * @param timeoutDuration Time to deliver, in seconds. A refund is possible CLAIM_GRACE after it.
     */
    function depositFunds(
        bytes32 orderId,
        address influencer,
        uint256 amount,
        uint256 timeoutDuration
    ) external nonReentrant {
        require(orderId != bytes32(0), "TrustEscrow: invalid orderId");
        require(influencer != address(0), "TrustEscrow: invalid influencer address");
        require(influencer != msg.sender, "TrustEscrow: advertiser cannot be influencer");
        require(arbiter != msg.sender && arbiter != influencer, "TrustEscrow: arbiter cannot be a party");
        require(amount > 0, "TrustEscrow: deposit amount must be > 0");
        require(timeoutDuration >= MIN_TIMEOUT, "TrustEscrow: timeout duration must be >= 1 day");
        // Without a ceiling a mistyped timeout overflows the refund deadline and locks the deposit forever.
        require(timeoutDuration <= MAX_TIMEOUT, "TrustEscrow: timeout duration must be <= 365 days");
        require(escrows[orderId].status == EscrowStatus.None, "TrustEscrow: order already exists");

        escrows[orderId] = EscrowDeposit({
            orderId: orderId,
            advertiser: msg.sender,
            influencer: influencer,
            amount: amount,
            lockTimestamp: block.timestamp,
            timeoutDuration: timeoutDuration,
            status: EscrowStatus.Funded,
            signer: icpSignerThresholdAddress,
            arbiter: arbiter,
            refundableAt: block.timestamp + timeoutDuration + CLAIM_GRACE,
            disputedAt: 0,
            disputedBy: address(0),
            advertiserDisputed: false,
            influencerDisputed: false
        });

        bool success = token.transferFrom(msg.sender, address(this), amount);
        require(success, "TrustEscrow: transferFrom failed");

        emit EscrowFunded(orderId, msg.sender, influencer, amount, timeoutDuration, block.timestamp);
    }

    /**
     * @notice Releases escrowed funds to influencer upon presentation of a valid t-ECDSA signature from ICP Canister.
     * Refused while an arbiter is deciding about the order.
     * @param orderId Identifier of the order
     * @param nonce Replay prevention nonce assigned by the settlement canister
     * @param signature Cryptographic 65-byte threshold ECDSA signature
     */
    function releasePayoutWithIcpProof(
        bytes32 orderId,
        uint256 nonce,
        bytes calldata signature
    ) external nonReentrant {
        EscrowDeposit storage deposit = escrows[orderId];
        require(
            deposit.status == EscrowStatus.Funded || deposit.status == EscrowStatus.Disputed,
            "TrustEscrow: deposit not funded or already finalized"
        );
        require(!_awaitingRuling(deposit), "TrustEscrow: dispute is being decided");

        bytes32 nonceKey = keccak256(abi.encodePacked(orderId, nonce));
        require(!executedNonces[nonceKey], "TrustEscrow: nonce already consumed");
        executedNonces[nonceKey] = true;

        // Construct EIP-712 Digest
        bytes32 structHash = keccak256(
            abi.encode(
                RELEASE_TYPEHASH,
                orderId,
                deposit.influencer,
                deposit.amount,
                nonce
            )
        );
        bytes32 digest = ECDSA.toTypedDataHash(DOMAIN_SEPARATOR, structHash);

        // Verify signer is the ICP Canister threshold key
        address recoveredSigner = ECDSA.recover(digest, signature);
        require(recoveredSigner == deposit.signer, "TrustEscrow: invalid ICP t-ECDSA signature");

        _payInfluencer(deposit, recoveredSigner);
    }

    /**
     * @notice Allows advertiser to trigger an emergency/timelock refund if content was unfulfilled and timeout elapsed.
     * @param orderId Identifier of the order to refund
     */
    function claimRefundAfterTimeout(bytes32 orderId) external nonReentrant {
        EscrowDeposit storage deposit = escrows[orderId];
        require(
            deposit.status == EscrowStatus.Funded || deposit.status == EscrowStatus.Disputed,
            "TrustEscrow: escrow not in refundable state"
        );
        require(msg.sender == deposit.advertiser, "TrustEscrow: only advertiser can claim timeout refund");
        require(block.timestamp >= _refundOpensAt(deposit), "TrustEscrow: refund lock timer has not expired");

        _refundAdvertiser(deposit);
    }

    /**
     * @notice Hands the order to its arbiter. Payout and refund are both blocked until the arbiter decides, the dispute is
     * withdrawn, or ARBITRATION_PERIOD is over.
     */
    function openDispute(bytes32 orderId) external {
        EscrowDeposit storage deposit = escrows[orderId];
        require(deposit.status == EscrowStatus.Funded, "TrustEscrow: order cannot be disputed");
        require(block.timestamp < deposit.refundableAt, "TrustEscrow: too late to dispute");
        // Once each, or a party could keep the money frozen by disputing again and again.
        if (msg.sender == deposit.advertiser) {
            require(!deposit.advertiserDisputed, "TrustEscrow: already disputed once");
            deposit.advertiserDisputed = true;
        } else {
            require(msg.sender == deposit.influencer, "TrustEscrow: only a party can dispute");
            require(!deposit.influencerDisputed, "TrustEscrow: already disputed once");
            deposit.influencerDisputed = true;
        }
        deposit.status = EscrowStatus.Disputed;
        deposit.disputedAt = block.timestamp;
        deposit.disputedBy = msg.sender;
        emit DisputeOpened(orderId, msg.sender, block.timestamp + ARBITRATION_PERIOD);
    }

    /**
     * @notice Takes a dispute back. Only for the party that opened it. The time it took is added to the refund date, so a
     * dispute cannot be used to run out the creator's time to collect.
     */
    function withdrawDispute(bytes32 orderId) external {
        EscrowDeposit storage deposit = escrows[orderId];
        require(deposit.status == EscrowStatus.Disputed, "TrustEscrow: no open dispute");
        require(msg.sender == deposit.disputedBy, "TrustEscrow: only who opened the dispute can withdraw it");
        deposit.status = EscrowStatus.Funded;
        deposit.refundableAt += block.timestamp - deposit.disputedAt;
        emit DisputeWithdrawn(orderId, msg.sender, deposit.refundableAt);
    }

    /**
     * @notice The arbiter's decision: all of the money to one side. Final.
     */
    function resolveDispute(bytes32 orderId, bool payInfluencer) external nonReentrant {
        EscrowDeposit storage deposit = escrows[orderId];
        require(deposit.status == EscrowStatus.Disputed, "TrustEscrow: no open dispute");
        require(msg.sender == deposit.arbiter, "TrustEscrow: caller is not the arbiter");
        if (payInfluencer) _payInfluencer(deposit, msg.sender);
        else _refundAdvertiser(deposit);
        emit DisputeResolved(orderId, msg.sender, payInfluencer);
    }

    function _awaitingRuling(EscrowDeposit storage deposit) private view returns (bool) {
        return deposit.status == EscrowStatus.Disputed && block.timestamp < deposit.disputedAt + ARBITRATION_PERIOD;
    }

    /// After a dispute that nobody decided, the creator again has CLAIM_GRACE to collect before the refund opens.
    function _refundOpensAt(EscrowDeposit storage deposit) private view returns (uint256) {
        if (deposit.status != EscrowStatus.Disputed) return deposit.refundableAt;
        uint256 undecided = deposit.disputedAt + ARBITRATION_PERIOD + CLAIM_GRACE;
        return undecided > deposit.refundableAt ? undecided : deposit.refundableAt;
    }

    function _payInfluencer(EscrowDeposit storage deposit, address decidedBy) private {
        deposit.status = EscrowStatus.Released;
        bool success = token.transfer(deposit.influencer, deposit.amount);
        require(success, "TrustEscrow: payout transfer failed");
        emit EscrowReleased(deposit.orderId, deposit.influencer, deposit.amount, decidedBy);
    }

    function _refundAdvertiser(EscrowDeposit storage deposit) private {
        deposit.status = EscrowStatus.Refunded;
        bool success = token.transfer(deposit.advertiser, deposit.amount);
        require(success, "TrustEscrow: refund transfer failed");
        emit EscrowRefunded(deposit.orderId, deposit.advertiser, deposit.amount);
    }

    /**
     * @notice Admin function to rotate ICP threshold signer key if canister upgrades or subnet changes.
     * Applies to deposits made from now on.
     */
    function updateIcpSignerThresholdAddress(address _newSigner) external onlyOwner {
        require(_newSigner != address(0), "TrustEscrow: zero address");
        address old = icpSignerThresholdAddress;
        icpSignerThresholdAddress = _newSigner;
        emit IcpSignerUpdated(old, _newSigner);
    }

    /**
     * @notice Appoints another arbiter for deposits made from now on.
     */
    function updateArbiter(address _newArbiter) external onlyOwner {
        require(_newArbiter != address(0), "TrustEscrow: zero address");
        emit ArbiterUpdated(arbiter, _newArbiter);
        arbiter = _newArbiter;
    }

    /**
     * @notice Nominates a new owner. Nothing changes until that address calls acceptOwnership,
     * so a mistyped address cannot lose control of signer rotation.
     */
    function transferOwnership(address _newOwner) external onlyOwner {
        require(_newOwner != address(0), "TrustEscrow: zero address");
        pendingOwner = _newOwner;
        emit OwnershipTransferStarted(owner, _newOwner);
    }

    function acceptOwnership() external {
        require(msg.sender == pendingOwner, "TrustEscrow: caller is not the pending owner");
        emit OwnershipTransferred(owner, msg.sender);
        owner = msg.sender;
        pendingOwner = address(0);
    }

    /**
     * @notice View function to retrieve full details of an escrow deposit.
     */
    function getEscrowDetails(bytes32 orderId) external view returns (EscrowDeposit memory) {
        return escrows[orderId];
    }
}
