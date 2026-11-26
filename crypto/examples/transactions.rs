//! Native canonical transaction oracle using public test seeds and synthetic metadata.
use bittensor_core::{
    codec::{extrinsic::TxParams, Value},
    keys::{self, Keypair},
    runtime::Runtime,
};
use serde_json::json;
use std::{env, fs};
const GENERATION: u64 = 9_007_199_254_740_993;
fn field<'a>(value: &'a Value, name: &str) -> &'a Value {
    let Value::Dict(fields) = value else {
        panic!("expected decoded record")
    };
    &fields
        .iter()
        .find(|(key, _)| *key == Value::str(name))
        .unwrap()
        .1
}
fn main() {
    let fixture: serde_json::Value = serde_json::from_str(
        &fs::read_to_string(env::args().nth(1).expect("metadata fixture path")).unwrap(),
    )
    .unwrap();
    let metadata = hex::decode(fixture["hex"].as_str().unwrap()).unwrap();
    let runtime = Runtime::parse(&metadata, 1, 1, 42).unwrap();
    let mut rows = vec![];
    for code in [4, 6, 7, 8, 9, 10, 11, 12] {
        let generation = if keys::is_rotating_crypto(code) {
            GENERATION
        } else {
            0
        };
        let key = Keypair::from_seed(&[41; 32], code)
            .unwrap()
            .at_generation(generation)
            .unwrap();
        let descriptor = key.authorization_descriptor().unwrap();
        let variant = if !keys::is_pq_crypto(code) {
            "Classical"
        } else if keys::is_falcon_crypto(code) {
            "Falcon"
        } else {
            "MlDsa65"
        };
        let call = runtime
            .compose_call(
                "HashedAccounts",
                "register",
                &Value::record(vec![(
                    "descriptor".into(),
                    Value::record(vec![(variant.into(), Value::Bytes(descriptor.clone()))]),
                )]),
            )
            .unwrap();
        for mortal in [false, true] {
            let mut params = TxParams {
                era: if mortal {
                    Value::record(vec![
                        ("period".into(), Value::Uint(64)),
                        ("phase".into(), Value::Uint(3)),
                    ])
                } else {
                    Value::str("00")
                },
                nonce: GENERATION,
                tip: 7,
                tip_asset_id: None,
                genesis_hash: [22; 32],
                era_block_hash: [33; 32],
                metadata_hash: None,
            };
            let mut era = vec![];
            runtime.encode_era_value(&params.era, &mut era).unwrap();
            let (extra, additional) = runtime.signature_payload_parts(&params).unwrap();
            let payload = [call.as_slice(), &extra, &additional].concat();
            let proof = key.sign_authorization(&payload).unwrap();
            let verified = if keys::is_pq_crypto(code) {
                keys::verify_mldsa_authorization(
                    &proof,
                    &payload,
                    &descriptor,
                    generation,
                    &key.mldsa_current_commitment().unwrap(),
                )
            } else {
                keys::verify_hashed_authorization(
                    &proof,
                    &payload,
                    &descriptor,
                    generation,
                    &key.hashed_current_commitment().unwrap(),
                )
            }
            .unwrap();
            assert!(verified);
            let (transaction, hash) = runtime
                .encode_signed_extrinsic(&call, key.public_key_bytes(), &proof, code, &params)
                .unwrap();
            let decoded = runtime.decode_extrinsic(&transaction, true).unwrap();
            assert_eq!(
                field(&decoded, "nonce"),
                &Value::Int(i128::from(GENERATION))
            );
            assert_eq!(field(&decoded, "tip"), &Value::Int(7));
            assert_eq!(
                field(&decoded, "era"),
                &if mortal {
                    Value::Tuple(vec![Value::Int(64), Value::Int(3)])
                } else {
                    Value::str("00")
                }
            );
            assert_eq!(
                field(field(&decoded, "call"), "call_module"),
                &Value::str("HashedAccounts")
            );
            assert_eq!(
                field(field(&decoded, "call"), "call_function"),
                &Value::str("register")
            );
            params.nonce += 1;
            let (_, wrong_nonce) = runtime
                .encode_signed_extrinsic(&call, key.public_key_bytes(), &proof, code, &params)
                .unwrap();
            params.nonce -= 1;
            let mut wrong_call = call.clone();
            *wrong_call.last_mut().unwrap() ^= 1;
            let (_, wrong_call_hash) = runtime
                .encode_signed_extrinsic(&wrong_call, key.public_key_bytes(), &proof, code, &params)
                .unwrap();
            assert_ne!(hash, wrong_nonce);
            assert_ne!(hash, wrong_call_hash);
            rows.push(json!({"code":code,"generation":generation.to_string(),"accountId":hex::encode(key.public_key_bytes()),"descriptor":hex::encode(&descriptor),"currentCommitment":hex::encode(key.authorization_current_commitment().unwrap()),"era":hex::encode(era),"nonce":params.nonce.to_string(),"tip":params.tip.to_string(),"blockHash":hex::encode(params.era_block_hash),"genesisHash":hex::encode(params.genesis_hash),"call":hex::encode(&call),"payload":hex::encode(payload),"proof":hex::encode(proof),"signedTransaction":hex::encode(transaction),"transactionHash":hex::encode(hash),"wrongNonceTransactionHash":hex::encode(wrong_nonce),"wrongCallTransactionHash":hex::encode(wrong_call_hash)}));
        }
    }
    println!("{}", serde_json::to_string_pretty(&rows).unwrap());
}
