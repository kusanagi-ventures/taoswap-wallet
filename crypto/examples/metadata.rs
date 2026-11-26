//! Deliberately synthetic metadata fixture: advertises profiles, never a live-chain receipt.
#![allow(dead_code)]
use codec::{Compact, Encode};
use frame_metadata::v15::*;
use scale_info::{meta_type, TypeInfo};
#[derive(TypeInfo)]
enum Address {
    Id([u8; 32]),
    Index(u32),
    Raw(Vec<u8>),
}
#[derive(TypeInfo)]
enum Signature {
    Ed25519([u8; 64]),
    Sr25519([u8; 64]),
    Ecdsa([u8; 65]),
}
#[derive(TypeInfo)]
enum Descriptor {
    Classical(Vec<u8>),
    MlDsa65(Vec<u8>),
    Falcon(Vec<u8>),
}
#[allow(non_camel_case_types)]
#[derive(TypeInfo)]
enum Calls {
    register { descriptor: Descriptor },
}
#[derive(TypeInfo)]
enum RuntimeCall {
    HashedAccounts(Calls),
}
#[derive(TypeInfo)]
enum RuntimeEvent {}
#[derive(TypeInfo)]
enum RuntimeError {}
// The SDK recognizes the canonical Era path and owns its special SCALE codec.
struct Era;
impl TypeInfo for Era {
    type Identity = Self;
    fn type_info() -> scale_info::Type {
        scale_info::Type::builder()
            .path(scale_info::Path::new("Era", "sp_runtime::generic"))
            .variant(
                scale_info::build::Variants::new()
                    .variant_unit("Immortal", 0)
                    .variant("Mortal", |variant| {
                        variant.index(1).fields(
                            scale_info::build::Fields::unnamed()
                                .field(|field| field.ty::<u64>())
                                .field(|field| field.ty::<u64>()),
                        )
                    }),
            )
    }
}
fn main() {
    let pallet = PalletMetadata {
        name: "HashedAccounts",
        storage: None,
        calls: Some(PalletCallMetadata {
            ty: meta_type::<Calls>(),
        }),
        event: None,
        constants: vec![
            PalletConstantMetadata {
                name: "MldsaAccountProfiles",
                ty: meta_type::<Vec<u8>>(),
                value: vec![4u8, 5].encode(),
                docs: vec![],
            },
            PalletConstantMetadata {
                name: "FalconAccountProfiles",
                ty: meta_type::<Vec<u8>>(),
                value: vec![6u8, 7, 8, 9].encode(),
                docs: vec![],
            },
        ],
        error: None,
        index: 0,
        docs: vec![],
    };
    let extra = ExtrinsicMetadata {
        version: 4,
        address_ty: meta_type::<Address>(),
        call_ty: meta_type::<RuntimeCall>(),
        signature_ty: meta_type::<Signature>(),
        extra_ty: meta_type::<(Era, Compact<u64>, Compact<u128>)>(),
        signed_extensions: vec![
            SignedExtensionMetadata {
                identifier: "CheckMortality",
                ty: meta_type::<Era>(),
                additional_signed: meta_type::<[u8; 32]>(),
            },
            SignedExtensionMetadata {
                identifier: "CheckNonce",
                ty: meta_type::<Compact<u64>>(),
                additional_signed: meta_type::<()>(),
            },
            SignedExtensionMetadata {
                identifier: "ChargeTransactionPayment",
                ty: meta_type::<Compact<u128>>(),
                additional_signed: meta_type::<()>(),
            },
            SignedExtensionMetadata {
                identifier: "CheckGenesis",
                ty: meta_type::<()>(),
                additional_signed: meta_type::<[u8; 32]>(),
            },
        ],
    };
    let metadata = RuntimeMetadataV15::new(
        vec![pallet],
        extra,
        meta_type::<()>(),
        vec![],
        OuterEnums {
            call_enum_ty: meta_type::<RuntimeCall>(),
            event_enum_ty: meta_type::<RuntimeEvent>(),
            error_enum_ty: meta_type::<RuntimeError>(),
        },
        CustomMetadata {
            map: Default::default(),
        },
    );
    let prefixed: frame_metadata::RuntimeMetadataPrefixed = metadata.into();
    println!("{}", hex::encode(prefixed.encode()));
}
