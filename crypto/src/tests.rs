use bittensor_core::keys::{self, Keypair};
#[test]
fn canonical_profiles_reject_wrong_authority_and_recover_stable_identity() {
    for code in [4, 6, 7, 8, 9, 10, 11, 12] {
        let generation = if keys::is_rotating_crypto(code) { 1 } else { 0 };
        let key = Keypair::from_seed(&[41; 32], code)
            .unwrap()
            .at_generation(generation)
            .unwrap();
        let descriptor = key.authorization_descriptor().unwrap();
        let restored = if keys::is_pq_crypto(code) {
            Keypair::from_mldsa_descriptor(&descriptor, 42)
        } else {
            Keypair::from_hashed_descriptor(&descriptor, 42)
        }
        .unwrap();
        assert_eq!(restored.public_key_bytes(), key.public_key_bytes());
        let proof = key.sign_authorization(&[91; 257]).unwrap();
        if keys::is_pq_crypto(code) {
            let commitment = key.mldsa_current_commitment().unwrap();
            assert!(keys::verify_mldsa_authorization(
                &proof,
                &[91; 257],
                &descriptor,
                generation,
                &commitment
            )
            .unwrap());
            assert!(!keys::verify_mldsa_authorization(
                &proof,
                &[91; 256],
                &descriptor,
                generation,
                &commitment
            )
            .unwrap());
            assert!(!keys::verify_mldsa_authorization(
                &proof,
                &[91; 257],
                &descriptor,
                generation,
                &[0; 64]
            )
            .unwrap());
        } else {
            let commitment = key.hashed_current_commitment().unwrap();
            assert!(keys::verify_hashed_authorization(
                &proof,
                &[91; 257],
                &descriptor,
                generation,
                &commitment
            )
            .unwrap());
            assert!(!keys::verify_hashed_authorization(
                &proof,
                &[91; 256],
                &descriptor,
                generation,
                &commitment
            )
            .unwrap());
            assert!(!keys::verify_hashed_authorization(
                &proof,
                &[91; 257],
                &descriptor,
                generation,
                &[0; 32]
            )
            .unwrap());
            assert!(Keypair::from_seed(&[41; 32], code)
                .unwrap()
                .sign(b"message")
                .is_err());
        }
    }
}

#[test]
fn fee_proofs_decode_as_upstream_types_and_match_real_authorization_lengths() {
    use codec::{Decode, Encode};
    for code in [4, 6, 7, 8, 9, 10, 11, 12] {
        let generation = if keys::is_rotating_crypto(code) { 1 } else { 0 };
        let key = Keypair::from_seed(&[41; 32], code)
            .unwrap()
            .at_generation(generation)
            .unwrap();
        let dummy = super::dummy_authorization(code, &key.public_key_bytes(), generation).unwrap();
        let real = key.sign_authorization(b"fee shape oracle").unwrap();
        assert_eq!(dummy.len(), real.len());
        assert_ne!(dummy, real);
        if keys::is_falcon_crypto(code) {
            let decoded =
                subtensor_hashed::falcon::SignerAddress::decode(&mut dummy.as_slice()).unwrap();
            assert_eq!(decoded.encode(), dummy);
            assert_eq!(decoded.generation, generation);
            assert!(decoded.signature.iter().all(|byte| *byte == 0));
        } else if keys::is_pq_crypto(code) {
            let decoded =
                subtensor_hashed::mldsa::SignerAddress::decode(&mut dummy.as_slice()).unwrap();
            assert_eq!(decoded.encode(), dummy);
            assert_eq!(decoded.generation, generation);
            assert!(decoded.signature.iter().all(|byte| *byte == 0));
        } else {
            let decoded = subtensor_hashed::Proof::decode(&mut dummy.as_slice()).unwrap();
            assert_eq!(decoded.encode(), dummy);
            assert_eq!(decoded.generation, generation);
            assert!(decoded.signature.iter().all(|byte| *byte == 0));
        }
    }
}
