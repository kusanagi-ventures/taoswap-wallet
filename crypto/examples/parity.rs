//! Public deterministic test inputs only; never accepts user recovery material.
use bittensor_core::keys::{self, Keypair};
use serde_json::{json, Value};
use std::{env, fs};
const CODES: [u8; 8] = [4, 6, 7, 8, 9, 10, 11, 12];
const GENERATION: u64 = 9_007_199_254_740_993;
fn bytes(v: &Value, k: &str) -> Vec<u8> {
    hex::decode(v[k].as_str().unwrap()).unwrap()
}
fn generate() -> Value {
    let mut rows = vec![];
    let mnemonic = format!("{}art", "abandon ".repeat(23));
    for code in CODES {
        let generation = if keys::is_rotating_crypto(code) {
            GENERATION
        } else {
            0
        };
        let key = Keypair::from_seed(&[41; 32], code)
            .unwrap()
            .at_generation(generation)
            .unwrap();
        let recovered = Keypair::from_mnemonic(&mnemonic, code, None).unwrap();
        let descriptor = key.authorization_descriptor().unwrap();
        let current = key.authorization_current_commitment().unwrap();
        let next = key.authorization_next_commitment().unwrap();
        let mut authorizations = vec![];
        for len in [255, 256, 257] {
            let payload = vec![91; len];
            let proof = key.sign_authorization(&payload).unwrap();
            authorizations.push(json!({"payload":hex::encode(payload),"proof":hex::encode(proof)}));
        }
        let message = b"<Bytes>canonical message</Bytes>";
        let proof = if keys::is_pq_crypto(code) {
            assert!(key.sign(message).unwrap_err().to_string().contains("arbitrary message signing is not supported"));
            None
        } else {
            Some(hex::encode(key.sign(message).unwrap()))
        };
        rows.push(json!({"code":code,"generation":generation.to_string(),"accountId":hex::encode(key.public_key_bytes()),"descriptor":hex::encode(descriptor),"currentCommitment":hex::encode(current),"nextCommitment":hex::encode(next),"mnemonicAccountId":hex::encode(recovered.public_key_bytes()),"authorizations":authorizations,"message":{"payload":hex::encode(message),"proof":proof}}));
    }
    json!(rows)
}
fn verify(rows: Value) {
    for row in rows.as_array().unwrap() {
        let code = row["code"].as_u64().unwrap() as u8;
        assert!(CODES.contains(&code));
        let generation = row["generation"].as_str().unwrap().parse().unwrap();
        let descriptor = bytes(row, "descriptor");
        let key = Keypair::from_seed(&[41; 32], code)
            .unwrap()
            .at_generation(generation)
            .unwrap();
        assert_eq!(bytes(row, "accountId"), key.public_key_bytes());
        assert_eq!(descriptor, key.authorization_descriptor().unwrap());
        assert_eq!(
            bytes(row, "currentCommitment"),
            key.authorization_current_commitment().unwrap()
        );
        assert_eq!(
            bytes(row, "nextCommitment"),
            key.authorization_next_commitment().unwrap()
        );
        for signed in row["authorizations"].as_array().unwrap() {
            let proof = bytes(signed, "proof");
            let payload = bytes(signed, "payload");
            let verify = |payload: &[u8]| {
                if keys::is_pq_crypto(code) {
                    keys::verify_mldsa_authorization(
                        &proof,
                        payload,
                        &descriptor,
                        generation,
                        &bytes(row, "currentCommitment").try_into().unwrap(),
                    )
                    .unwrap()
                } else {
                    keys::verify_hashed_authorization(
                        &proof,
                        payload,
                        &descriptor,
                        generation,
                        &bytes(row, "currentCommitment").try_into().unwrap(),
                    )
                    .unwrap()
                }
            };
            assert!(verify(&payload));
            let mut wrong = payload.clone();
            wrong[0] ^= 1;
            assert!(!verify(&wrong));
        }
        let message = &row["message"];
        let payload = bytes(message, "payload");
        if keys::is_pq_crypto(code) {
            assert!(message["proof"].is_null());
            assert!(key.sign(&payload).unwrap_err().to_string().contains("arbitrary message signing is not supported"));
        } else {
            let proof = bytes(message, "proof");
            assert!(key.verify(&payload, &proof).unwrap());
            let mut wrong = payload.clone();
            wrong[0] ^= 1;
            assert!(!key.verify(&wrong, &proof).unwrap());
        }
    }
}
fn main() {
    match env::args().nth(1).as_deref() {
        Some("generate") => {
            let rows = generate();
            verify(rows.clone());
            println!("{}", rows);
        }
        Some("verify") => {
            verify(
                serde_json::from_str(&fs::read_to_string(env::args().nth(2).unwrap()).unwrap())
                    .unwrap(),
            );
            println!("Native verified all eight WASM profiles.");
        }
        _ => panic!("expected generate or verify <public-fixtures.json>"),
    }
}
