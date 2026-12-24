//! Everything that has to agree byte for byte with Ethereum and TrustEscrow.sol: addresses, receipts, the EIP-712 digest
//! and signatures. Pure functions, tested against values computed with ethers.

use crate::types::Order;
use k256::ecdsa::{RecoveryId, Signature, VerifyingKey};
use sha3::{Digest, Keccak256};

/// TrustEscrow stores order ids as bytes32 strings, which hold at most 31 characters.
pub const MAX_ORDER_ID_LEN: usize = 31;

/// Decodes a 0x-prefixed address. The checksum casing is not verified.
pub fn parse_evm_address(address: &str) -> Result<[u8; 20], String> {
    let digits = address.strip_prefix("0x").ok_or_else(|| "EVM address must start with 0x".to_string())?;
    let bytes = hex::decode(digits).map_err(|_| "EVM address is not valid hex".to_string())?;
    <[u8; 20]>::try_from(bytes.as_slice()).map_err(|_| "EVM address must be 20 bytes".to_string())
}

fn address_topic(address: &str) -> Result<String, String> {
    Ok(format!("0x{}{}", "0".repeat(24), hex::encode(parse_evm_address(address)?)))
}

/// Checks that a receipt contains TrustEscrow's EscrowFunded event for exactly this order.
pub fn receipt_funds_order(receipt: &serde_json::Value, escrow_address: &str, order: &Order) -> Result<(), String> {
    let event = keccak256(b"EscrowFunded(bytes32,address,address,uint256,uint256,uint256)");
    let order_id = order_id_bytes32(&order.order_id)?;
    let expected_topics = [
        format!("0x{}", hex::encode(event)),
        format!("0x{}", hex::encode(order_id)),
        address_topic(&order.advertiser_address)?,
        address_topic(&order.influencer_address)?,
    ];
    let expected_amount = hex::encode(u64_to_u256_be(order.amount_usdc_raw));

    let funded = receipt["logs"].as_array().into_iter().flatten().any(|log| {
        let from_escrow = log["address"].as_str().is_some_and(|a| a.eq_ignore_ascii_case(escrow_address));
        let topics: Vec<String> = log["topics"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|t| t.as_str().map(str::to_lowercase))
            .collect();
        let amount = log["data"].as_str().and_then(|d| d.get(2..66)).map(str::to_lowercase);
        from_escrow && topics == expected_topics && amount.as_deref() == Some(expected_amount.as_str())
    });
    if funded {
        Ok(())
    } else {
        Err("That transaction is not this order's deposit into TrustEscrow".to_string())
    }
}

pub fn keccak256(data: &[u8]) -> [u8; 32] {
    let mut hasher = Keccak256::new();
    hasher.update(data);
    let result = hasher.finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&result);
    out
}

/// The order id as TrustEscrow stores it: its bytes, padded on the right with zeros.
fn order_id_bytes32(order_id: &str) -> Result<[u8; 32], String> {
    if order_id.len() > MAX_ORDER_ID_LEN {
        return Err(format!("order_id must be at most {} bytes", MAX_ORDER_ID_LEN));
    }
    let mut out = [0u8; 32];
    out[..order_id.len()].copy_from_slice(order_id.as_bytes());
    Ok(out)
}

fn address_word(address: &str) -> Result<[u8; 32], String> {
    let mut out = [0u8; 32];
    out[12..].copy_from_slice(&parse_evm_address(address)?);
    Ok(out)
}

/// The receipt in an eth_getTransactionReceipt answer, if the transaction was mined and succeeded.
pub fn receipt_from_rpc(body: &[u8]) -> Result<serde_json::Value, String> {
    let mut answer: serde_json::Value = serde_json::from_slice(body).map_err(|e| format!("Invalid JSON response: {}", e))?;
    let receipt = answer["result"].take();
    if receipt.is_null() {
        return Err("Transaction receipt not found or not yet mined on EVM".to_string());
    }
    if receipt["status"].as_str() != Some("0x1") {
        return Err("Transaction status indicates reverted execution on EVM".to_string());
    }
    Ok(receipt)
}

/// The EIP-712 digest that TrustEscrow.releasePayoutWithIcpProof recovers the signer from.
pub fn release_digest(order: &Order, chain_id: u64, escrow_address: &str) -> Result<[u8; 32], String> {
    let struct_hash = keccak256(
        &[
            keccak256(b"ReleasePayout(bytes32 orderId,address influencer,uint256 amount,uint256 nonce)"),
            order_id_bytes32(&order.order_id)?,
            address_word(&order.influencer_address)?,
            u64_to_u256_be(order.amount_usdc_raw),
            u64_to_u256_be(order.nonce),
        ]
        .concat(),
    );
    let domain_separator = keccak256(
        &[
            keccak256(b"EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
            keccak256(b"TRUST_ESCROW"),
            keccak256(b"1.0.0"),
            u64_to_u256_be(chain_id),
            address_word(escrow_address)?,
        ]
        .concat(),
    );
    Ok(keccak256(&[&[0x19, 0x01], &domain_separator[..], &struct_hash[..]].concat()))
}

/// Converts a 64-byte r||s signature into the 65-byte r||s||v form ecrecover expects,
/// normalising s to the lower half-order (TrustEscrow rejects high-s signatures).
pub fn to_evm_signature(digest: &[u8; 32], sig64: &[u8], public_key_sec1: &[u8]) -> Result<[u8; 65], String> {
    let mut sig = Signature::from_slice(sig64).map_err(|e| format!("Invalid t-ECDSA signature: {}", e))?;
    if let Some(normalized) = sig.normalize_s() {
        sig = normalized;
    }
    let expected = VerifyingKey::from_sec1_bytes(public_key_sec1).map_err(|e| format!("Invalid public key: {}", e))?;

    for rid in 0u8..2 {
        let recovery_id = RecoveryId::from_byte(rid).expect("0 and 1 are valid recovery ids");
        if let Ok(recovered) = VerifyingKey::recover_from_prehash(digest, &sig, recovery_id) {
            if recovered == expected {
                let mut out = [0u8; 65];
                out[..64].copy_from_slice(&sig.to_bytes());
                out[64] = 27 + rid;
                return Ok(out);
            }
        }
    }
    Err("Could not derive recovery id for t-ECDSA signature".to_string())
}

/// Ethereum address of a SEC1-encoded public key, compressed or not.
pub fn evm_address_from_sec1(public_key_sec1: &[u8]) -> Result<String, String> {
    let key = VerifyingKey::from_sec1_bytes(public_key_sec1).map_err(|e| format!("Invalid public key: {}", e))?;
    let uncompressed = key.to_encoded_point(false);
    let hash = keccak256(&uncompressed.as_bytes()[1..]);
    Ok(format!("0x{}", hex::encode(&hash[12..])))
}

fn u64_to_u256_be(val: u64) -> [u8; 32] {
    let mut buf = [0u8; 32];
    buf[24..32].copy_from_slice(&val.to_be_bytes());
    buf
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::orders::tests::{order, order_args};
    use crate::types::OrderStatus;

    const ESCROW: &str = "0x9999999999999999999999999999999999999999";

    fn receipt(address: &str, id: &str, amount: u64) -> serde_json::Value {
        let o = order_args(id, amount);
        serde_json::json!({ "status": "0x1", "logs": [{
            "address": address,
            "topics": [
                format!("0x{}", hex::encode(keccak256(b"EscrowFunded(bytes32,address,address,uint256,uint256,uint256)"))),
                format!("0x{}", hex::encode(order_id_bytes32(id).unwrap())),
                address_topic(&o.advertiser_address).unwrap(),
                address_topic(&o.influencer_address).unwrap(),
            ],
            "data": format!("0x{}{}{}", hex::encode(u64_to_u256_be(amount)), "0".repeat(64), "0".repeat(64)),
        }]})
    }

    #[test]
    fn receipt_counts_only_if_it_is_this_orders_deposit_into_our_escrow() {
        let o = order(OrderStatus::Created);
        assert!(receipt_funds_order(&receipt(ESCROW, "ord_1", 1_500_000_000), ESCROW, &o).is_ok());
        assert!(receipt_funds_order(&receipt("0x8888888888888888888888888888888888888888", "ord_1", 1_500_000_000), ESCROW, &o).is_err());
        assert!(receipt_funds_order(&receipt(ESCROW, "ord_2", 1_500_000_000), ESCROW, &o).is_err());
        assert!(receipt_funds_order(&receipt(ESCROW, "ord_1", 1), ESCROW, &o).is_err());
        assert!(receipt_funds_order(&serde_json::json!({ "logs": [] }), ESCROW, &o).is_err());
        assert!(receipt_funds_order(&serde_json::json!({}), ESCROW, &o).is_err());
    }

    #[test]
    fn rpc_answer_is_used_only_for_a_mined_and_successful_transaction() {
        let body = |v: serde_json::Value| serde_json::to_vec(&v).unwrap();
        assert!(receipt_from_rpc(&body(serde_json::json!({ "result": receipt(ESCROW, "ord_1", 1) }))).is_ok());
        assert!(receipt_from_rpc(&body(serde_json::json!({ "result": null }))).unwrap_err().contains("not yet mined"));
        assert!(receipt_from_rpc(&body(serde_json::json!({ "result": { "status": "0x0" } }))).unwrap_err().contains("reverted"));
        assert!(receipt_from_rpc(&body(serde_json::json!({ "result": {} }))).is_err());
        assert!(receipt_from_rpc(b"<html>").unwrap_err().contains("Invalid JSON"));
    }

    #[test]
    fn release_digest_equals_the_one_ethers_computes() {
        let o = Order { nonce: 7, ..order(OrderStatus::Approved) };
        // ethers.TypedDataEncoder.hash with the domain and types in contracts/test/TrustEscrow.test.ts.
        assert_eq!(hex::encode(release_digest(&o, 11_155_111, ESCROW).unwrap()), "7bf500f0fde66832cb680ea7793ace1993e081c28484f098bf7a21f3f956f4e7");
        assert_ne!(release_digest(&o, 1, ESCROW).unwrap(), release_digest(&o, 11_155_111, ESCROW).unwrap());
        assert!(release_digest(&Order { order_id: "x".repeat(32), ..o }, 1, ESCROW).is_err());
    }

    #[test]
    fn threshold_signature_becomes_one_that_ecrecover_accepts() {
        use k256::ecdsa::SigningKey;
        let signing_key = SigningKey::from_slice(&[7u8; 32]).unwrap();
        let digest = keccak256(b"settlement digest");
        let (sig, _) = signing_key.sign_prehash_recoverable(&digest).unwrap();
        let public_key = signing_key.verifying_key().to_encoded_point(true);

        let evm_sig = to_evm_signature(&digest, &sig.to_bytes(), public_key.as_bytes()).unwrap();
        assert!(evm_sig[64] == 27 || evm_sig[64] == 28);
        let recovered = VerifyingKey::recover_from_prehash(
            &digest,
            &Signature::from_slice(&evm_sig[..64]).unwrap(),
            RecoveryId::from_byte(evm_sig[64] - 27).unwrap(),
        )
        .unwrap();
        assert_eq!(&recovered, signing_key.verifying_key());

        // The high-s twin of the same signature must come out as the low-s one, because TrustEscrow refuses high s.
        let (r, s) = sig.split_scalars();
        let high = Signature::from_scalars(r, -s).unwrap();
        assert_eq!(to_evm_signature(&digest, &high.to_bytes(), public_key.as_bytes()).unwrap(), evm_sig);
    }

    #[test]
    fn signature_by_another_key_or_garbage_is_refused() {
        use k256::ecdsa::SigningKey;
        let digest = keccak256(b"x");
        let (sig, _) = SigningKey::from_slice(&[7u8; 32]).unwrap().sign_prehash_recoverable(&digest).unwrap();
        let other = SigningKey::from_slice(&[8u8; 32]).unwrap().verifying_key().to_encoded_point(true);
        assert!(to_evm_signature(&digest, &sig.to_bytes(), other.as_bytes()).is_err());
        assert!(to_evm_signature(&digest, &[0u8; 64], other.as_bytes()).is_err());
        assert!(to_evm_signature(&digest, &[1u8; 10], other.as_bytes()).is_err());
        assert!(evm_address_from_sec1(&[1, 2, 3]).is_err());
    }

    #[test]
    fn address_of_a_known_key_is_the_known_address() {
        // Hardhat's public test account 0.
        let key = hex::decode("ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80").unwrap();
        let public_key = k256::ecdsa::SigningKey::from_slice(&key).unwrap().verifying_key().to_encoded_point(true);
        assert_eq!(evm_address_from_sec1(public_key.as_bytes()).unwrap(), "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266");
    }
}
