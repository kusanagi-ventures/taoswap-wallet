//! Narrow browser forwarding seam. The pinned SDK owns every protocol codec.
use bittensor_core::{
    codec::{extrinsic::TxParams, Value},
    keys::{self, is_pq_crypto, Keypair as CoreKeypair, DEFAULT_SS58_FORMAT},
    runtime::Runtime as CoreRuntime,
};
use codec::{Decode, Encode};
use wasm_bindgen::prelude::*;
use zeroize::Zeroizing;

fn error(error: impl ToString) -> JsValue {
    JsValue::from_str(&error.to_string())
}
fn profile(code: u8) -> Result<(), JsValue> {
    if keys::is_rotating_crypto(code) || keys::is_fixed_pq_crypto(code) {
        Ok(())
    } else {
        Err(error("unsupported account profile"))
    }
}
fn h256(bytes: &[u8]) -> Result<[u8; 32], JsValue> {
    bytes.try_into().map_err(|_| error("expected 32 bytes"))
}
fn restore(descriptor: &[u8], code: u8) -> Result<CoreKeypair, JsValue> {
    profile(code)?;
    let key = if is_pq_crypto(code) {
        CoreKeypair::from_mldsa_descriptor(descriptor, DEFAULT_SS58_FORMAT)
    } else {
        CoreKeypair::from_hashed_descriptor(descriptor, DEFAULT_SS58_FORMAT)
    }
    .map_err(error)?;
    if key.crypto_type() != code {
        return Err(error("descriptor profile mismatch"));
    }
    Ok(key)
}

#[wasm_bindgen]
pub struct Keypair {
    inner: CoreKeypair,
}
#[wasm_bindgen]
impl Keypair {
    #[wasm_bindgen(js_name = fromSeed)]
    pub fn from_seed(seed: Vec<u8>, code: u8) -> Result<Keypair, JsValue> {
        let seed = Zeroizing::new(seed);
        profile(code)?;
        Ok(Self {
            inner: CoreKeypair::from_seed(&seed, code).map_err(error)?,
        })
    }
    /// Byte inputs are owned and cleared, including invalid UTF-8/error paths.
    #[wasm_bindgen(js_name = fromMnemonic)]
    pub fn from_mnemonic(phrase: Vec<u8>, code: u8, password: Vec<u8>) -> Result<Keypair, JsValue> {
        let phrase = Zeroizing::new(phrase);
        let password = Zeroizing::new(password);
        profile(code)?;
        Ok(Self {
            inner: CoreKeypair::from_mnemonic(
                std::str::from_utf8(&phrase).map_err(error)?,
                code,
                Some(std::str::from_utf8(&password).map_err(error)?),
            )
            .map_err(error)?,
        })
    }
    #[wasm_bindgen(js_name = atGeneration)]
    pub fn at_generation(&self, generation: u64) -> Result<Keypair, JsValue> {
        Ok(Self {
            inner: self.inner.at_generation(generation).map_err(error)?,
        })
    }
    #[wasm_bindgen(getter, js_name = accountId)]
    pub fn account_id(&self) -> Vec<u8> {
        self.inner.public_key_bytes().to_vec()
    }
    #[wasm_bindgen(getter, js_name = receivingAddress)]
    pub fn receiving_address(&self) -> Result<String, JsValue> {
        self.inner.hashed_receiving_address().map_err(error)
    }
    #[wasm_bindgen(getter)]
    pub fn descriptor(&self) -> Result<Vec<u8>, JsValue> {
        self.inner.authorization_descriptor().map_err(error)
    }
    #[wasm_bindgen(getter, js_name = currentCommitment)]
    pub fn current_commitment(&self) -> Result<Vec<u8>, JsValue> {
        self.inner.authorization_current_commitment().map_err(error)
    }
    #[wasm_bindgen(getter, js_name = nextCommitment)]
    pub fn next_commitment(&self) -> Result<Vec<u8>, JsValue> {
        self.inner.authorization_next_commitment().map_err(error)
    }
    #[wasm_bindgen(js_name = signAuthorization)]
    pub fn sign_authorization(&self, payload: &[u8]) -> Result<Vec<u8>, JsValue> {
        self.inner.sign_authorization(payload).map_err(error)
    }
    #[wasm_bindgen(js_name = signMessage)]
    pub fn sign_message(&self, payload: &[u8]) -> Result<Vec<u8>, JsValue> {
        self.inner.sign(payload).map_err(error)
    }
}

/// Public-only receiver decoding. The upstream codec validates checksum, profile,
/// descriptor and canonical AccountId; no secret key is created or retained.
#[wasm_bindgen]
pub struct Receiver {
    inner: CoreKeypair,
}
#[wasm_bindgen]
impl Receiver {
    #[wasm_bindgen(constructor)]
    pub fn new(address: &str) -> Result<Receiver, JsValue> {
        let descriptor = keys::decode_hashed_receiving_address(address).map_err(error)?;
        let inner = if descriptor.first() == Some(&subtensor_hashed::mldsa::VERSION) {
            CoreKeypair::from_mldsa_descriptor(&descriptor, DEFAULT_SS58_FORMAT)
        } else {
            CoreKeypair::from_hashed_descriptor(&descriptor, DEFAULT_SS58_FORMAT)
        }
        .map_err(error)?;
        Ok(Self { inner })
    }
    #[wasm_bindgen(getter, js_name = accountId)]
    pub fn account_id(&self) -> Vec<u8> {
        self.inner.public_key_bytes().to_vec()
    }
    #[wasm_bindgen(getter)]
    pub fn profile(&self) -> u8 {
        self.inner.crypto_type()
    }
    #[wasm_bindgen(getter)]
    pub fn descriptor(&self) -> Result<Vec<u8>, JsValue> {
        self.inner.authorization_descriptor().map_err(error)
    }
    #[wasm_bindgen(getter, js_name = receivingAddress)]
    pub fn receiving_address(&self) -> Result<String, JsValue> {
        self.inner.hashed_receiving_address().map_err(error)
    }
    #[wasm_bindgen(getter)]
    pub fn version(&self) -> u8 {
        if is_pq_crypto(self.inner.crypto_type()) {
            subtensor_hashed::mldsa::VERSION
        } else {
            subtensor_hashed::VERSION
        }
    }
    #[wasm_bindgen(getter, js_name = registrationKind)]
    pub fn registration_kind(&self) -> String {
        if keys::is_falcon_crypto(self.inner.crypto_type()) {
            "Falcon"
        } else if is_pq_crypto(self.inner.crypto_type()) {
            "MlDsa65"
        } else {
            "Classical"
        }
        .into()
    }
    #[wasm_bindgen(getter)]
    pub fn algorithm(&self) -> Option<u8> {
        keys::pq_profile(self.inner.crypto_type())
    }
    #[wasm_bindgen(getter)]
    pub fn scheme(&self) -> String {
        if self.inner.crypto_type() == keys::CRYPTO_HASHED_ED25519 {
            "Ed25519"
        } else {
            "Sr25519"
        }
        .into()
    }
    #[wasm_bindgen(getter, js_name = initialCommitment)]
    pub fn initial_commitment(&self) -> Result<Vec<u8>, JsValue> {
        let bytes = self.inner.authorization_descriptor().map_err(error)?;
        if is_pq_crypto(self.inner.crypto_type()) {
            Ok(subtensor_hashed::mldsa::Descriptor::from_bytes(&bytes)
                .map_err(error)?
                .initial_commitment
                .to_vec())
        } else {
            Ok(subtensor_hashed::Descriptor::decode(&mut bytes.as_slice())
                .map_err(error)?
                .initial_commitment
                .to_vec())
        }
    }
}

#[wasm_bindgen(js_name = verifyAuthorization)]
pub fn verify_authorization(
    code: u8,
    descriptor: &[u8],
    generation: u64,
    commitment: &[u8],
    payload: &[u8],
    proof: &[u8],
) -> Result<bool, JsValue> {
    restore(descriptor, code)?;
    if is_pq_crypto(code) {
        keys::verify_mldsa_authorization(
            proof,
            payload,
            descriptor,
            generation,
            &commitment
                .try_into()
                .map_err(|_| error("expected 64-byte commitment"))?,
        )
        .map_err(error)
    } else {
        keys::verify_hashed_authorization(
            proof,
            payload,
            descriptor,
            generation,
            &h256(commitment)?,
        )
        .map_err(error)
    }
}

#[wasm_bindgen(js_name = verifyMessage)]
pub fn verify_message(
    code: u8,
    descriptor: &[u8],
    payload: &[u8],
    proof: &[u8],
) -> Result<bool, JsValue> {
    let key = restore(descriptor, code)?;
    key.verify(payload, proof).map_err(error)
}

/// Structurally valid fee-estimation proof. Never computes a signature or loads recovery.
#[wasm_bindgen(js_name = dummyAuthorization)]
pub fn dummy_authorization(code: u8, account: &[u8], generation: u64) -> Result<Vec<u8>, JsValue> {
    profile(code)?;
    if keys::is_fixed_pq_crypto(code) && generation != 0 {
        return Err(error("fixed generation must be zero"));
    }
    if keys::is_falcon_crypto(code) {
        let algorithm = keys::pq_profile(code).ok_or_else(|| error("unknown profile"))?;
        return Ok(subtensor_hashed::falcon::SignerAddress {
            account: h256(account)?,
            version: subtensor_hashed::falcon::VERSION,
            algorithm,
            generation,
            public_key: vec![
                0;
                subtensor_hashed::falcon::public_key_len(algorithm)
                    .ok_or_else(|| error("unknown profile"))?
            ],
            next_commitment: [0; 64],
            signature: vec![
                0;
                subtensor_hashed::falcon::signature_len(algorithm)
                    .ok_or_else(|| error("unknown profile"))?
            ],
        }
        .encode());
    }
    if is_pq_crypto(code) {
        return Ok(subtensor_hashed::mldsa::SignerAddress {
            account: h256(account)?,
            version: subtensor_hashed::mldsa::VERSION,
            algorithm: keys::pq_profile(code).ok_or_else(|| error("unknown profile"))?,
            generation,
            public_key: [0; subtensor_hashed::mldsa::PUBLIC_KEY_LEN],
            next_commitment: [0; 64],
            signature: [0; subtensor_hashed::mldsa::SIGNATURE_LEN],
        }
        .encode());
    }
    Ok(subtensor_hashed::Proof {
        generation,
        public_key: [0; 32],
        next_commitment: [0; 32],
        signature: [0; 64],
    }
    .encode())
}

#[wasm_bindgen]
pub struct Runtime {
    inner: CoreRuntime,
}
#[wasm_bindgen]
impl Runtime {
    #[wasm_bindgen(constructor)]
    pub fn new(metadata: &[u8], spec: u32, transaction: u32) -> Result<Runtime, JsValue> {
        Ok(Self {
            inner: CoreRuntime::parse(metadata, spec, transaction, DEFAULT_SS58_FORMAT)
                .map_err(error)?,
        })
    }
    #[wasm_bindgen(js_name = supportsProfile)]
    pub fn supports_profile(&self, code: u8) -> bool {
        if let Some(profile) = keys::pq_profile(code) {
            self.inner.supports_mldsa_profile(profile)
        } else {
            keys::is_hashed_crypto(code)
                && self
                    .inner
                    .pallets
                    .iter()
                    .any(|p| p.name == "HashedAccounts")
        }
    }
    #[wasm_bindgen(js_name = payloadParts)]
    pub fn payload_parts(
        &self,
        era: &[u8],
        nonce: u64,
        tip: &str,
        genesis: &[u8],
        block: &[u8],
        metadata_hash: &[u8],
    ) -> Result<Vec<u8>, JsValue> {
        let params = params(&self.inner, era, nonce, tip, genesis, block, metadata_hash)?;
        let (mut extra, additional) = self.inner.signature_payload_parts(&params).map_err(error)?;
        extra.extend(additional);
        Ok(extra)
    }
    #[wasm_bindgen(js_name = signedExtrinsic)]
    pub fn signed_extrinsic(
        &self,
        call: &[u8],
        account: &[u8],
        proof: &[u8],
        code: u8,
        era: &[u8],
        nonce: u64,
        tip: &str,
        genesis: &[u8],
        block: &[u8],
        metadata_hash: &[u8],
    ) -> Result<Vec<u8>, JsValue> {
        profile(code)?;
        let params = params(&self.inner, era, nonce, tip, genesis, block, metadata_hash)?;
        self.inner
            .encode_signed_extrinsic(call, h256(account)?, proof, code, &params)
            .map(|(tx, _)| tx)
            .map_err(error)
    }
}
fn params(
    runtime: &CoreRuntime,
    era: &[u8],
    nonce: u64,
    tip: &str,
    genesis: &[u8],
    block: &[u8],
    metadata: &[u8],
) -> Result<TxParams, JsValue> {
    let tip: u128 = tip
        .parse()
        .map_err(|_: std::num::ParseIntError| error("invalid u128 tip"))?;
    let era = match runtime
        .decode_spec(
            &bittensor_core::runtime::type_string::TypeSpec::Era,
            era,
            true,
        )
        .map_err(error)?
    {
        Value::Tuple(parts) if parts.len() == 2 => Value::record(vec![
            ("period".into(), parts[0].clone()),
            ("phase".into(), parts[1].clone()),
        ]),
        value => value,
    };
    Ok(TxParams {
        era,
        nonce,
        tip,
        tip_asset_id: None,
        genesis_hash: h256(genesis)?,
        era_block_hash: h256(block)?,
        metadata_hash: if metadata.is_empty() {
            None
        } else {
            Some(h256(metadata)?)
        },
    })
}

// Native tests exercise the same upstream operations without the JS error bridge.
#[cfg(test)]
mod tests;

/// Decode the actual authorization carried by MultiAddress::Raw, not its carrier signature.
#[wasm_bindgen]
pub struct AuthorizationInfo {
    account: [u8; 32],
    code: u8,
    generation: u64,
}
#[wasm_bindgen]
impl AuthorizationInfo {
    #[wasm_bindgen(constructor)]
    pub fn new(bytes: &[u8]) -> Result<AuthorizationInfo, JsValue> {
        if let Ok(value) = subtensor_hashed::SignerAddress::from_bytes(bytes) {
            let code = match value.scheme {
                subtensor_hashed::Scheme::Sr25519 => keys::CRYPTO_HASHED,
                subtensor_hashed::Scheme::Ed25519 => keys::CRYPTO_HASHED_ED25519,
            };
            return Ok(Self {
                account: value.account,
                code,
                generation: value.generation,
            });
        }
        let (account, algorithm, generation) =
            if let Ok(value) = subtensor_hashed::mldsa::SignerAddress::from_bytes(bytes) {
                (value.account, value.algorithm, value.generation)
            } else {
                let value =
                    subtensor_hashed::falcon::SignerAddress::from_bytes(bytes).map_err(error)?;
                (value.account, value.algorithm, value.generation)
            };
        // The wire algorithm identifies both scheme and mode, including at generation zero.
        let code = match algorithm {
            subtensor_hashed::mldsa::ALGORITHM => keys::CRYPTO_MLDSA65,
            subtensor_hashed::mldsa::FIXED_ALGORITHM => keys::CRYPTO_MLDSA65_FIXED,
            subtensor_hashed::falcon::ALGORITHM_512 => keys::CRYPTO_FALCON512_HASHED,
            subtensor_hashed::falcon::FIXED_ALGORITHM_512 => keys::CRYPTO_FALCON512,
            subtensor_hashed::falcon::ALGORITHM_1024 => keys::CRYPTO_FALCON1024_HASHED,
            subtensor_hashed::falcon::FIXED_ALGORITHM_1024 => keys::CRYPTO_FALCON1024,
            _ => return Err(error("unsupported authorization profile")),
        };
        if keys::is_fixed_pq_crypto(code) && generation != 0 {
            return Err(error("fixed generation must be zero"));
        }
        Ok(Self {
            account,
            code,
            generation,
        })
    }
    #[wasm_bindgen(getter, js_name = accountId)]
    pub fn account_id(&self) -> Vec<u8> {
        self.account.to_vec()
    }
    #[wasm_bindgen(getter)]
    pub fn profile(&self) -> u8 {
        self.code
    }
    #[wasm_bindgen(getter)]
    pub fn generation(&self) -> u64 {
        self.generation
    }
}
