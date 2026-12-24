use candid::{candid_method, export_service, CandidType, Principal};
use ic_cdk::api::management_canister::http_request::{
    http_request, CanisterHttpRequestArgument, HttpHeader, HttpMethod, HttpResponse,
    TransformArgs, TransformContext,
};
use ic_cdk::api::management_canister::ecdsa::{
    ecdsa_public_key, sign_with_ecdsa, EcdsaCurve, EcdsaKeyId, EcdsaPublicKeyArgument,
    SignWithEcdsaArgument,
};
use ic_cdk::{init, post_upgrade, pre_upgrade, query, update};
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::collections::HashMap;

mod evm;
mod orders;
mod types;
use evm::{evm_address_from_sec1, parse_evm_address, receipt_from_rpc, receipt_funds_order, release_digest, to_evm_signature};
use types::*;

#[derive(CandidType, Serialize, Deserialize)]
struct StableState {
    orders: HashMap<String, Order>,
    influencers: HashMap<String, InfluencerProfile>,
    nonce_counter: u64,
    evm_rpc_url: String,
    key_name: String,
    admin: Principal,
    /// Server principal allowed to do admin work (order mirroring, metrics, signing). Optional so old stable state still decodes.
    operator: Option<Principal>,
    /// Chain and escrow contract vouchers are signed for. Optional so old stable state still decodes.
    chain_id: Option<u64>,
    escrow_address: Option<String>,
    /// Every contract of this chain that orders were made with, the current one first. `escrow_address` is the same as the
    /// first and is still written so that an older version of this canister can read the state.
    escrow_addresses: Option<Vec<String>>,
}

thread_local! {
    static ORDERS: RefCell<HashMap<String, Order>> = RefCell::new(HashMap::new());
    static INFLUENCERS: RefCell<HashMap<String, InfluencerProfile>> = RefCell::new(HashMap::new());
    static NONCE_COUNTER: RefCell<u64> = const { RefCell::new(1) };
    static EVM_RPC_URL: RefCell<String> = RefCell::new("https://ethereum-sepolia-rpc.publicnode.com".to_string());
    static KEY_NAME: RefCell<String> = RefCell::new("dfx_test_key".to_string());
    static ADMIN: RefCell<Principal> = const { RefCell::new(Principal::anonymous()) };
    static OPERATOR: RefCell<Option<Principal>> = const { RefCell::new(None) };
    static CHAIN_ID: RefCell<Option<u64>> = const { RefCell::new(None) };
    static ESCROW_ADDRESSES: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
}

/// Admin or the operator principal the TRUST server calls with. The anonymous principal is never privileged.
fn is_privileged(caller: Principal) -> bool {
    caller != Principal::anonymous()
        && (ADMIN.with(|a| *a.borrow() == caller) || OPERATOR.with(|o| *o.borrow() == Some(caller)))
}

/// Ethereum addresses passed as text prove nothing about the caller, so every state change is limited to
/// the server, which has already checked the wallet signature of whoever asked for it.
fn require_privileged() -> Result<(), String> {
    if is_privileged(ic_cdk::caller()) {
        Ok(())
    } else {
        Err("Only the canister admin or operator can do this".to_string())
    }
}

fn is_admin(caller: Principal) -> bool {
    caller != Principal::anonymous() && ADMIN.with(|a| *a.borrow() == caller)
}

#[init]
fn init() {
    ADMIN.with(|a| *a.borrow_mut() = ic_cdk::caller());
}

#[pre_upgrade]
fn pre_upgrade() {
    let state = StableState {
        orders: ORDERS.with(|o| o.borrow().clone()),
        influencers: INFLUENCERS.with(|i| i.borrow().clone()),
        nonce_counter: NONCE_COUNTER.with(|n| *n.borrow()),
        evm_rpc_url: EVM_RPC_URL.with(|r| r.borrow().clone()),
        key_name: KEY_NAME.with(|k| k.borrow().clone()),
        admin: ADMIN.with(|a| *a.borrow()),
        operator: OPERATOR.with(|o| *o.borrow()),
        chain_id: CHAIN_ID.with(|c| *c.borrow()),
        escrow_address: ESCROW_ADDRESSES.with(|e| e.borrow().first().cloned()),
        escrow_addresses: Some(ESCROW_ADDRESSES.with(|e| e.borrow().clone())),
    };
    if let Err(e) = ic_cdk::storage::stable_save((state,)) {
        ic_cdk::trap(&format!("Failed to save state to stable memory: {:?}", e));
    }
}

#[post_upgrade]
fn post_upgrade() {
    match ic_cdk::storage::stable_restore::<(StableState,)>() {
        Ok((state,)) => {
            ORDERS.with(|o| *o.borrow_mut() = state.orders);
            INFLUENCERS.with(|i| *i.borrow_mut() = state.influencers);
            NONCE_COUNTER.with(|n| *n.borrow_mut() = state.nonce_counter);
            EVM_RPC_URL.with(|r| *r.borrow_mut() = state.evm_rpc_url);
            KEY_NAME.with(|k| *k.borrow_mut() = state.key_name);
            ADMIN.with(|a| *a.borrow_mut() = state.admin);
            OPERATOR.with(|o| *o.borrow_mut() = state.operator);
            CHAIN_ID.with(|c| *c.borrow_mut() = state.chain_id);
            let escrows = state.escrow_addresses.unwrap_or_else(|| state.escrow_address.into_iter().collect());
            ESCROW_ADDRESSES.with(|e| *e.borrow_mut() = escrows);
        }
        // Trapping rolls the upgrade back. Carrying on would wipe every order and leave no admin.
        Err(e) => ic_cdk::trap(&format!("Could not restore state, upgrade cancelled: {}", e)),
    }
}

// -----------------------------------------------------------------------------
// State Machine Updates
// -----------------------------------------------------------------------------

/// Operator only: registers an order whose deposit is still to be proven by `verify_payment`.
#[update]
#[candid_method(update)]
pub fn initiate_order(args: CreateOrderArgs) -> Result<Order, String> {
    orders::validate_order_args(&args)?;
    require_privileged()?;
    let (_, escrows) = settlement_target()?;
    let escrow = orders::escrow_of(args.escrow_address.as_deref(), &escrows)?;
    let order = orders::new_order(args, escrow, ic_cdk::api::time());
    ORDERS.with(|orders| {
        let mut map = orders.borrow_mut();
        if map.contains_key(&order.order_id) {
            return Err("Order ID already registered".to_string());
        }
        map.insert(order.order_id.clone(), order.clone());
        Ok(order)
    })
}

/// Runs one step of the state machine on a stored order and returns the result.
fn change_order(order_id: &str, step: impl FnOnce(&mut Order) -> Result<(), String>) -> Result<Order, String> {
    ORDERS.with(|orders| {
        let mut map = orders.borrow_mut();
        let order = map.get_mut(order_id).ok_or_else(|| "Order not found".to_string())?;
        step(order)?;
        Ok(order.clone())
    })
}

/// Operator only: fetches the order's transaction receipt and moves the order on if it is a deposit into our escrow.
#[update]
#[candid_method(update)]
pub async fn verify_payment(order_id: String) -> Result<Order, String> {
    require_privileged()?;
    let (_, escrows) = settlement_target()?;
    let order = ORDERS.with(|orders| {
        orders.borrow().get(&order_id).cloned().ok_or_else(|| "Order not found".to_string())
    })?;

    if order.status != OrderStatus::Created {
        return Ok(order);
    }

    let rpc_url = EVM_RPC_URL.with(|url| url.borrow().clone());

    // Cycle budgeting validation
    let cycles_needed: u128 = 25_000_000_000;
    if ic_cdk::api::canister_balance128() < cycles_needed {
        return Err("Canister cycle reserve below threshold for outbound HTTP RPC".to_string());
    }

    let json_payload = serde_json::json!({
        "jsonrpc": "2.0",
        "method": "eth_getTransactionReceipt",
        "params": [order.evm_tx_hash],
        "id": 1
    });

    let body = serde_json::to_vec(&json_payload).map_err(|e| e.to_string())?;

    let request_headers = vec![
        HttpHeader {
            name: "Content-Type".to_string(),
            value: "application/json".to_string(),
        },
        HttpHeader {
            name: "User-Agent".to_string(),
            value: "TRUST-Protocol-Canister/1.0".to_string(),
        },
    ];

    let request = CanisterHttpRequestArgument {
        url: rpc_url,
        method: HttpMethod::POST,
        body: Some(body),
        max_response_bytes: Some(16_384),
        transform: Some(TransformContext::from_name(
            "transform_http_response".to_string(),
            vec![],
        )),
        headers: request_headers,
    };

    let (response,) = http_request(request, cycles_needed)
        .await
        .map_err(|(code, msg)| format!("HTTP outcall failed (code {:?}): {}", code, msg))?;
    if response.status != 200u64 {
        return Err(format!("EVM RPC node returned HTTP error {}", response.status));
    }
    // A successful transaction is not enough: it must be this order's deposit into our escrow.
    receipt_funds_order(&receipt_from_rpc(&response.body)?, &escrow_for(&order, &escrows)?, &order)?;

    // `order` was read before the await. Storing it now would undo any step taken in between, so change the current one.
    change_order(&order_id, |o| {
        orders::mark_paid(o);
        Ok(())
    })
}

/// Called by the system on each replica's copy of a response, so that all of them agree on it.
#[query]
#[candid_method(query)]
pub fn transform_http_response(raw: TransformArgs) -> HttpResponse {
    let mut sanitized = raw.response;
    sanitized.headers = vec![];
    sanitized
}

/// Operator only: the creator took the job.
#[update]
#[candid_method(update)]
pub fn accept_order(order_id: String, influencer_address: String) -> Result<Order, String> {
    require_privileged()?;
    change_order(&order_id, |o| orders::accept(o, &influencer_address))
}

/// Operator only: the creator handed in the post.
#[update]
#[candid_method(update)]
pub fn submit_proof(args: SubmitProofArgs, caller_address: String) -> Result<Order, String> {
    require_privileged()?;
    let order_id = args.order_id.clone();
    change_order(&order_id, |o| orders::submit_proof(o, args, &caller_address, ic_cdk::api::time()))
}

/// Operator only: signs the release voucher that TrustEscrow.releasePayoutWithIcpProof verifies. Calling it again for the
/// same order returns a signature over the same voucher.
#[update]
#[candid_method(update)]
pub async fn approve_and_release(
    order_id: String,
    advertiser_address: String,
    chain_id: u64,
    verifying_contract: String,
) -> Result<SettlementSignatureResponse, String> {
    require_privileged()?;

    // Sign only for the contract the deposit was verified in, never for a chain or contract named by the caller.
    let (configured_chain, escrows) = settlement_target()?;
    let stored = get_order(order_id.clone()).ok_or_else(|| "Order not found".to_string())?;
    let escrow = escrow_for(&stored, &escrows)?;
    if chain_id != configured_chain || verifying_contract.to_lowercase() != escrow {
        return Err("chain_id and verifying_contract do not match the TrustEscrow contract of this order".to_string());
    }

    // The nonce is stored before the first await, so concurrent calls for one order get the same voucher.
    // Repeating the call for an Approved order re-signs that voucher, which recovers a lost response.
    let order = change_order(&order_id, |o| {
        orders::approve(o, &advertiser_address, || {
            NONCE_COUNTER.with(|cnt| {
                let mut c = cnt.borrow_mut();
                let val = *c;
                *c += 1;
                val
            })
        })
    })?;
    let assigned_nonce = order.nonce;
    let digest = release_digest(&order, configured_chain, &escrow)?;

    // Request t-ECDSA signature from ICP management canister
    let sign_arg = SignWithEcdsaArgument {
        message_hash: digest.to_vec(),
        derivation_path: settlement_derivation_path(),
        key_id: settlement_key_id(),
    };

    let (sign_res,) = sign_with_ecdsa(sign_arg)
        .await
        .map_err(|(code, msg)| format!("t-ECDSA sign failed (code {:?}): {}", code, msg))?;

    // t-ECDSA returns 64-byte r||s; TrustEscrow.sol (ecrecover) needs r||s||v.
    let public_key = settlement_public_key().await?;
    let signature = to_evm_signature(&digest, &sign_res.signature, &public_key)?;
    let signature_hex = format!("0x{}", hex::encode(signature));

    Ok(SettlementSignatureResponse {
        order_id: order.order_id,
        influencer_address: order.influencer_address,
        amount_usdc_raw: order.amount_usdc_raw,
        nonce: assigned_nonce,
        signature_hex,
    })
}

/// Ethereum address of the canister's settlement key. Pass it as ICP_SIGNER_ADDRESS
/// when deploying TrustEscrow.sol so on-chain verification accepts canister signatures.
#[update]
#[candid_method(update)]
pub async fn get_evm_signer_address() -> Result<String, String> {
    let public_key = settlement_public_key().await?;
    evm_address_from_sec1(&public_key)
}

/// Admin-only: the analytics service pushes refreshed creator metrics.
#[update]
#[candid_method(update)]
pub fn update_influencer_metrics(
    evm_address: String,
    followers: u64,
    engagement_rate_bps: u32,
    bot_score_pct: u8,
) -> Result<bool, String> {
    if !is_privileged(ic_cdk::caller()) {
        return Err("Only the canister admin can update metrics".to_string());
    }
    if bot_score_pct > 100 {
        return Err("bot_score_pct must be 0-100".to_string());
    }
    INFLUENCERS.with(|infs| {
        let mut map = infs.borrow_mut();
        let profile = map
            .get_mut(&evm_address.to_lowercase())
            .ok_or_else(|| "Influencer not registered".to_string())?;
        profile.followers = followers;
        profile.engagement_rate_bps = engagement_rate_bps;
        profile.bot_score_pct = bot_score_pct;
        Ok(true)
    })
}

/// Admin-only: authorise the TRUST server's principal to mirror orders, push metrics and request settlement signatures.
#[update]
#[candid_method(update)]
pub fn set_operator(operator: Principal) -> Result<(), String> {
    if !is_admin(ic_cdk::caller()) {
        return Err("Only the canister admin can set the operator".to_string());
    }
    if operator == Principal::anonymous() {
        return Err("The anonymous principal cannot be the operator".to_string());
    }
    OPERATOR.with(|o| *o.borrow_mut() = Some(operator));
    Ok(())
}

/// Admin-only: which chain and TrustEscrow contract this canister settles for, and how it reaches them.
/// Nothing can be verified or signed until this is set. Orders made with an earlier contract on the same chain keep it.
/// key_name: dfx_test_key locally, key_1 on mainnet.
#[update]
#[candid_method(update)]
pub fn set_settlement_config(config: SettlementConfig) -> Result<(), String> {
    if !is_admin(ic_cdk::caller()) {
        return Err("Only the canister admin can change the settlement config".to_string());
    }
    if config.chain_id == 0 {
        return Err("chain_id must be > 0".to_string());
    }
    if !config.evm_rpc_url.starts_with("https://") {
        return Err("evm_rpc_url must use https".to_string());
    }
    parse_evm_address(&config.escrow_address)?;
    let same_chain = CHAIN_ID.with(|c| c.borrow_mut().replace(config.chain_id)) == Some(config.chain_id);
    ESCROW_ADDRESSES.with(|e| {
        let next = orders::with_current_escrow(&e.borrow(), same_chain, &config.escrow_address);
        *e.borrow_mut() = next;
    });
    EVM_RPC_URL.with(|u| *u.borrow_mut() = config.evm_rpc_url);
    KEY_NAME.with(|k| *k.borrow_mut() = config.key_name);
    Ok(())
}

/// Admin/operator: register or refresh a creator profile (creators onboard through the web app, not at canister init).
#[update]
#[candid_method(update)]
pub fn upsert_influencer(
    evm_address: String,
    handle: String,
    platform: String,
    followers: u64,
    avg_views: u64,
    engagement_rate_bps: u32,
    bot_score_pct: u8,
) -> Result<bool, String> {
    if !is_privileged(ic_cdk::caller()) {
        return Err("Only the canister admin or operator can register creators".to_string());
    }
    if bot_score_pct > 100 {
        return Err("bot_score_pct must be 0-100".to_string());
    }
    INFLUENCERS.with(|infs| {
        infs.borrow_mut().insert(
            evm_address.to_lowercase(),
            InfluencerProfile {
                principal: Principal::anonymous(),
                evm_address: evm_address.to_lowercase(),
                handle,
                platform,
                followers,
                avg_views,
                engagement_rate_bps,
                bot_score_pct,
            },
        );
        Ok(true)
    })
}

// -----------------------------------------------------------------------------
// Queries & Influencer Registry
// -----------------------------------------------------------------------------

/// Public: one order.
#[query]
#[candid_method(query)]
pub fn get_order(order_id: String) -> Option<Order> {
    ORDERS.with(|orders| orders.borrow().get(&order_id).cloned())
}

/// Public: every order. Stops working once the answer exceeds the 2 MB message limit.
#[query]
#[candid_method(query)]
pub fn list_orders() -> Vec<Order> {
    ORDERS.with(|orders| orders.borrow().values().cloned().collect())
}

/// Public: every creator profile.
#[query]
#[candid_method(query)]
pub fn list_influencers() -> Vec<InfluencerProfile> {
    INFLUENCERS.with(|infs| infs.borrow().values().cloned().collect())
}

// -----------------------------------------------------------------------------
// Utilities
// -----------------------------------------------------------------------------

/// The chain, and every contract on it that orders may belong to, the current one first.
fn settlement_target() -> Result<(u64, Vec<String>), String> {
    let escrows = ESCROW_ADDRESSES.with(|e| e.borrow().clone());
    match CHAIN_ID.with(|c| *c.borrow()) {
        Some(chain_id) if !escrows.is_empty() => Ok((chain_id, escrows)),
        _ => Err("Settlement is not configured. The admin must call set_settlement_config first.".to_string()),
    }
}

/// The contract a stored order belongs to. Orders from before there could be several belong to the oldest.
fn escrow_for(order: &Order, escrows: &[String]) -> Result<String, String> {
    orders::escrow_of(order.escrow_address.as_deref().or(escrows.last().map(String::as_str)), escrows)
}

fn settlement_key_id() -> EcdsaKeyId {
    EcdsaKeyId {
        curve: EcdsaCurve::Secp256k1,
        name: KEY_NAME.with(|k| k.borrow().clone()),
    }
}

fn settlement_derivation_path() -> Vec<Vec<u8>> {
    vec![b"trust_escrow_settlement".to_vec()]
}

async fn settlement_public_key() -> Result<Vec<u8>, String> {
    let (res,) = ecdsa_public_key(EcdsaPublicKeyArgument {
        canister_id: None,
        derivation_path: settlement_derivation_path(),
        key_id: settlement_key_id(),
    })
    .await
    .map_err(|(code, msg)| format!("t-ECDSA public key fetch failed (code {:?}): {}", code, msg))?;
    Ok(res.public_key)
}

export_service!();

#[query(name = "__get_candid_interface_tmp_hack")]
fn export_candid() -> String {
    __export_service()
}

#[cfg(test)]
mod tests {
    use super::*;

    // The update methods call ic_cdk::caller(), which only exists inside a canister, so the rules are tested directly.
    #[test]
    fn anonymous_is_never_privileged_and_the_operator_is_not_the_admin() {
        // ADMIN defaults to the anonymous principal until init runs; that must not grant anyone access.
        assert!(!is_privileged(Principal::anonymous()));
        assert!(!is_admin(Principal::anonymous()));
        let operator = Principal::from_slice(&[1, 2, 3]);
        assert!(!is_privileged(operator));
        OPERATOR.with(|o| *o.borrow_mut() = Some(operator));
        assert!(is_privileged(operator));
        assert!(!is_admin(operator));
    }

    #[test]
    fn nothing_can_be_settled_until_chain_and_escrow_are_configured() {
        assert!(settlement_target().is_err());
        CHAIN_ID.with(|c| *c.borrow_mut() = Some(1));
        assert!(settlement_target().is_err(), "a chain without a contract is not enough");
        ESCROW_ADDRESSES.with(|e| *e.borrow_mut() = vec!["0x99".to_string()]);
        assert_eq!(settlement_target().unwrap(), (1, vec!["0x99".to_string()]));
    }

    #[test]
    fn an_order_stored_before_contracts_were_recorded_belongs_to_the_oldest_one() {
        let known = ["0xbb".to_string(), "0x99".to_string()];
        let order = orders::tests::order(OrderStatus::Accepted);
        assert_eq!(escrow_for(&order, &known).unwrap(), "0x99");
        assert_eq!(escrow_for(&Order { escrow_address: None, ..order.clone() }, &known).unwrap(), "0x99");
        assert_eq!(escrow_for(&Order { escrow_address: Some("0xbb".into()), ..order.clone() }, &known).unwrap(), "0xbb");
        assert!(escrow_for(&Order { escrow_address: Some("0xcc".into()), ..order }, &known).is_err());
    }

    #[test]
    fn state_saved_by_the_previous_version_can_still_be_read() {
        #[derive(CandidType, Serialize, Deserialize)]
        struct OldOrder { order_id: String, evm_tx_hash: String, advertiser_address: String, influencer_address: String, amount_usdc_raw: u64, status: OrderStatus, created_at: u64, nonce: u64 }
        #[derive(CandidType, Serialize, Deserialize)]
        struct OldState { orders: HashMap<String, OldOrder>, influencers: HashMap<String, InfluencerProfile>, nonce_counter: u64, evm_rpc_url: String, key_name: String, admin: Principal, operator: Option<Principal>, chain_id: Option<u64>, escrow_address: Option<String> }
        let o = OldOrder { order_id: "ord_1".into(), evm_tx_hash: "0x".into(), advertiser_address: "0x1".into(), influencer_address: "0x2".into(), amount_usdc_raw: 5, status: OrderStatus::Approved, created_at: 1, nonce: 7 };
        let old = OldState { orders: HashMap::from([("ord_1".to_string(), o)]), influencers: HashMap::new(), nonce_counter: 8, evm_rpc_url: "u".into(), key_name: "k".into(), admin: Principal::anonymous(), operator: None, chain_id: Some(1), escrow_address: Some("0x99".into()) };
        let state: StableState = candid::decode_one(&candid::encode_one(old).unwrap()).unwrap();
        assert_eq!((state.orders["ord_1"].nonce, state.orders["ord_1"].escrow_address.clone()), (7, None));
        assert_eq!((state.escrow_address.as_deref(), state.escrow_addresses), (Some("0x99"), None));
    }

    #[test]
    fn failed_step_leaves_the_stored_order_as_it_was() {
        let order = orders::tests::order(OrderStatus::PaymentVerified);
        ORDERS.with(|o| o.borrow_mut().insert(order.order_id.clone(), order.clone()));
        assert!(change_order("missing", |_| Ok(())).is_err());
        assert!(change_order("ord_1", |o| orders::accept(o, orders::tests::ADVERTISER)).is_err());
        assert_eq!(get_order("ord_1".to_string()).unwrap().status, OrderStatus::PaymentVerified);
        assert_eq!(change_order("ord_1", |o| orders::accept(o, orders::tests::CREATOR)).unwrap().status, OrderStatus::Accepted);
        assert_eq!(list_orders().len(), 1);
    }

    #[test]
    fn exported_interface_matches_the_did_file() {
        let written = include_str!("../../../trust_canister.did");
        let generated = __export_service();
        for method in ["initiate_order", "verify_payment", "accept_order", "submit_proof", "approve_and_release", "get_evm_signer_address", "set_operator", "set_settlement_config", "upsert_influencer", "update_influencer_metrics", "get_order", "list_orders", "list_influencers", "transform_http_response"] {
            assert!(generated.contains(&format!("{method} :")), "{method} is not exported");
            assert!(written.contains(&format!("\"{method}\" :")), "{method} is missing from trust_canister.did");
        }
    }
}
