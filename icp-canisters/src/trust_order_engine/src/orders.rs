//! The order state machine: Created -> PaymentVerified -> Accepted -> ProofSubmitted -> Approved.
//!
//! Every rule about who may move an order, and when, is here. The functions change one order in place or leave it
//! untouched and return the reason. They never call the system, so they are tested without a canister.

use crate::evm::{parse_evm_address, MAX_ORDER_ID_LEN};
use crate::types::{CreateOrderArgs, Order, OrderStatus, SubmitProofArgs};

/// Longest link that is stored. Links are kept in canister memory for good.
pub const MAX_URL_LEN: usize = 2_048;
const MAX_PLATFORM_LEN: usize = 64;

fn same_address(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

/// Checks everything about a new order that does not need the chain.
pub fn validate_order_args(args: &CreateOrderArgs) -> Result<(), String> {
    if args.order_id.trim().is_empty() {
        return Err("order_id cannot be empty".to_string());
    }
    if args.order_id.len() > MAX_ORDER_ID_LEN {
        return Err(format!("order_id must be at most {} bytes", MAX_ORDER_ID_LEN));
    }
    if args.amount_usdc_raw == 0 {
        return Err("Deposit amount must be > 0".to_string());
    }
    // An id can be registered once. With a bad hash the order could never be verified, nor registered again.
    let is_hash = args.evm_tx_hash.strip_prefix("0x").is_some_and(|h| h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()));
    if !is_hash {
        return Err("evm_tx_hash must be 0x followed by 64 hex digits".to_string());
    }
    parse_evm_address(&args.advertiser_address)?;
    parse_evm_address(&args.influencer_address)?;
    Ok(())
}

/// The contract that holds an order's deposit. `known` lists every contract vouchers may be signed for, newest first. An
/// agreement stays with the contract it was made under, so a newer one never takes over existing orders.
pub fn escrow_of(asked: Option<&str>, known: &[String]) -> Result<String, String> {
    match asked {
        None => known.first().cloned(),
        Some(address) => known.iter().find(|k| same_address(k, address)).cloned(),
    }
    .ok_or_else(|| "That is not one of the configured TrustEscrow contracts".to_string())
}

/// The list of known contracts after the admin configured `escrow`. Contracts of another chain are dropped.
pub fn with_current_escrow(known: &[String], same_chain: bool, escrow: &str) -> Vec<String> {
    let earlier = known.iter().filter(|k| same_chain && !same_address(k, escrow)).cloned();
    std::iter::once(escrow.to_lowercase()).chain(earlier).collect()
}

/// Builds the order that `validate_order_args` accepted, for the contract `escrow`. Addresses are stored in lower case.
pub fn new_order(args: CreateOrderArgs, escrow: String, now: u64) -> Order {
    Order {
        order_id: args.order_id,
        evm_tx_hash: args.evm_tx_hash,
        advertiser_address: args.advertiser_address.to_lowercase(),
        influencer_address: args.influencer_address.to_lowercase(),
        amount_usdc_raw: args.amount_usdc_raw,
        status: OrderStatus::Created,
        created_at: now,
        nonce: 0,
        escrow_address: Some(escrow),
    }
}

/// Records a proven deposit. Does nothing to an order that has already moved on: other calls can run while the receipt
/// is being fetched, and their progress must not be undone.
pub fn mark_paid(order: &mut Order) {
    if order.status == OrderStatus::Created {
        order.status = OrderStatus::PaymentVerified;
    }
}

/// The creator takes the job.
pub fn accept(order: &mut Order, influencer_address: &str) -> Result<(), String> {
    if order.status != OrderStatus::PaymentVerified {
        return Err("Order payment has not been verified yet".to_string());
    }
    if !same_address(&order.influencer_address, influencer_address) {
        return Err("Caller does not match designated influencer".to_string());
    }
    order.status = OrderStatus::Accepted;
    Ok(())
}

/// The creator hands in the link to the post.
pub fn submit_proof(order: &mut Order, args: SubmitProofArgs, caller_address: &str, now: u64) -> Result<(), String> {
    if args.live_url.trim().is_empty() {
        return Err("Proof live URL cannot be empty".to_string());
    }
    if args.live_url.len() > MAX_URL_LEN || args.platform.len() > MAX_PLATFORM_LEN {
        return Err("Proof live URL or platform is too long".to_string());
    }
    if order.status != OrderStatus::Accepted {
        return Err("Order is not in Accepted status".to_string());
    }
    if !same_address(&order.influencer_address, caller_address) {
        return Err("Only the designated influencer can submit proof".to_string());
    }
    order.status = OrderStatus::ProofSubmitted { live_url: args.live_url, platform: args.platform, submitted_at: now };
    Ok(())
}

/// Approves the payout and fixes its nonce. Approving again keeps the nonce, so the same voucher is signed again, which
/// recovers a lost answer. `next_nonce` is only called for a first approval.
pub fn approve(order: &mut Order, advertiser_address: &str, next_nonce: impl FnOnce() -> u64) -> Result<(), String> {
    if !same_address(&order.advertiser_address, advertiser_address) {
        return Err("Advertiser does not match this order".to_string());
    }
    match order.status {
        OrderStatus::ProofSubmitted { .. } => {
            order.nonce = next_nonce();
            order.status = OrderStatus::Approved;
            Ok(())
        }
        OrderStatus::Approved => Ok(()),
        _ => Err("Order does not have proof submitted for approval".to_string()),
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub const ADVERTISER: &str = "0x1111111111111111111111111111111111111111";
    pub const CREATOR: &str = "0x2222222222222222222222222222222222222222";

    pub fn order_args(order_id: &str, amount: u64) -> CreateOrderArgs {
        CreateOrderArgs {
            order_id: order_id.to_string(),
            evm_tx_hash: format!("0x{}", "ab".repeat(32)),
            advertiser_address: ADVERTISER.to_string(),
            influencer_address: CREATOR.to_string(),
            amount_usdc_raw: amount,
            escrow_address: None,
        }
    }

    pub fn order(status: OrderStatus) -> Order {
        Order { status, ..new_order(order_args("ord_1", 1_500_000_000), "0x99".to_string(), 1) }
    }

    fn proof(live_url: &str) -> SubmitProofArgs {
        SubmitProofArgs { order_id: "ord_1".into(), live_url: live_url.into(), platform: "X / Twitter".into() }
    }

    #[test]
    fn valid_order_is_accepted_and_each_bad_field_is_refused() {
        assert!(validate_order_args(&order_args("ord_unit_test_1", 1_000_000)).is_ok());
        assert!(validate_order_args(&order_args(&"x".repeat(31), 1)).is_ok(), "31 bytes is the longest id that fits bytes32");
        assert!(validate_order_args(&order_args(&"x".repeat(32), 1)).is_err());
        assert!(validate_order_args(&order_args("  ", 1)).is_err());
        assert!(validate_order_args(&order_args("ord_1", 0)).is_err());
        for bad in ["not-an-address", "0x1234", "2222222222222222222222222222222222222222"] {
            assert!(validate_order_args(&CreateOrderArgs { influencer_address: bad.into(), ..order_args("ord_1", 1) }).is_err());
            assert!(validate_order_args(&CreateOrderArgs { advertiser_address: bad.into(), ..order_args("ord_1", 1) }).is_err());
        }
    }

    #[test]
    fn order_without_a_usable_transaction_hash_is_refused_instead_of_blocking_its_id() {
        for bad in ["", "0x", "0x123", &"ab".repeat(32), &format!("0x{}", "zz".repeat(32))] {
            assert!(validate_order_args(&CreateOrderArgs { evm_tx_hash: bad.to_string(), ..order_args("ord_1", 1) }).is_err(), "{bad}");
        }
    }

    #[test]
    fn an_order_stays_with_its_contract_when_a_newer_one_is_configured() {
        let v1 = with_current_escrow(&[], true, "0xAA");
        assert_eq!(v1, ["0xaa"]);
        let v2 = with_current_escrow(&v1, true, "0xBB");
        assert_eq!(v2, ["0xbb", "0xaa"]);
        assert_eq!(escrow_of(None, &v2).unwrap(), "0xbb", "new orders use the current contract");
        assert_eq!(escrow_of(Some("0xAa"), &v2).unwrap(), "0xaa", "older ones keep theirs");
        assert!(escrow_of(Some("0xcc"), &v2).is_err());
        assert!(escrow_of(None, &[]).is_err());
        assert_eq!(with_current_escrow(&v2, true, "0xBB"), v2, "configuring the same contract again changes nothing");
        assert_eq!(with_current_escrow(&v2, false, "0xdd"), ["0xdd"], "contracts of another chain are not carried over");
    }

    #[test]
    fn order_moves_from_created_to_approved_through_every_step() {
        let mut o = order(OrderStatus::Created);
        mark_paid(&mut o);
        assert_eq!(o.status, OrderStatus::PaymentVerified);
        accept(&mut o, &CREATOR.to_uppercase().replace("0X", "0x")).unwrap();
        submit_proof(&mut o, proof("https://x.com/a/status/1"), CREATOR, 9).unwrap();
        assert_eq!(o.status, OrderStatus::ProofSubmitted { live_url: "https://x.com/a/status/1".into(), platform: "X / Twitter".into(), submitted_at: 9 });
        approve(&mut o, ADVERTISER, || 42).unwrap();
        assert_eq!((o.status, o.nonce), (OrderStatus::Approved, 42));
    }

    #[test]
    fn late_payment_check_does_not_undo_later_progress() {
        for later in [OrderStatus::Accepted, OrderStatus::Approved] {
            let mut o = order(later.clone());
            mark_paid(&mut o);
            assert_eq!(o.status, later);
        }
    }

    #[test]
    fn steps_by_the_wrong_party_or_out_of_order_change_nothing() {
        let mut o = order(OrderStatus::PaymentVerified);
        assert!(accept(&mut o, ADVERTISER).is_err());
        assert!(submit_proof(&mut o, proof("https://x.com/a/status/1"), CREATOR, 1).is_err());
        assert!(approve(&mut o, ADVERTISER, || panic!("no nonce may be used")).is_err());
        assert_eq!(o.status, OrderStatus::PaymentVerified);

        let mut o = order(OrderStatus::Accepted);
        assert!(accept(&mut o, CREATOR).is_err());
        assert!(submit_proof(&mut o, proof("https://x.com/a/status/1"), ADVERTISER, 1).is_err());
        assert!(submit_proof(&mut o, proof("  "), CREATOR, 1).is_err());
        assert!(submit_proof(&mut o, proof(&"x".repeat(MAX_URL_LEN + 1)), CREATOR, 1).is_err());
        assert_eq!(o.status, OrderStatus::Accepted);
    }

    #[test]
    fn approving_twice_keeps_the_nonce_and_only_the_advertiser_can_approve() {
        let mut o = order(OrderStatus::ProofSubmitted { live_url: "u".into(), platform: "x".into(), submitted_at: 1 });
        assert!(approve(&mut o, CREATOR, || panic!("no nonce may be used")).is_err());
        approve(&mut o, ADVERTISER, || 7).unwrap();
        approve(&mut o, ADVERTISER, || panic!("a second approval must not take a new nonce")).unwrap();
        assert_eq!(o.nonce, 7);
    }
}
