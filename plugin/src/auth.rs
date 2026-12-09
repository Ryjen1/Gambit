use aomi_sdk::{Result, err, secrets};
use base64::{Engine, engine::general_purpose::STANDARD};
use chrono::Utc;
use hmac::{Hmac, Mac};
use sha2::Sha256;

type HmacSha256 = Hmac<Sha256>;
const SECRET_SLOT: &str = "LIMITLESS_API_SECRET";

/// Keep legacy inputs usable when there is no configured slot. Do not mix an
/// explicit value and a configured one for the same credential.
pub(crate) fn credential_override<'a>(
    slot: &str,
    value: Option<&'a str>,
) -> Result<Option<&'a str>> {
    let value = value.map(str::trim).filter(|v| !v.is_empty());
    match (secrets::has(slot), value) {
        (true, Some(_)) => Err(err(
            "credential_override_conflict",
            format!("[gambit] {slot} is already configured; omit the explicit credential."),
        )),
        (false, None) => Err(err("missing_secret", format!("[gambit] missing {slot}"))),
        (_, value) => Ok(value),
    }
}

/// Compute the `lmts-signature` value for one Limitless API request.
///
/// The host decodes the configured base64 secret and computes the MAC without
/// revealing the key. An explicit legacy argument uses the same algorithm.
/// `path_with_query` MUST include leading `/` and any `?query=...` suffix.
/// `body` is `""` for GET / DELETE without bodies.
pub(crate) fn sign(
    secret_override: Option<&str>,
    timestamp: &str,
    method: &str,
    path_with_query: &str,
    body: &str,
) -> Result<String> {
    let prehash = format!("{timestamp}\n{method}\n{path_with_query}\n{body}");
    if let Some(secret) = credential_override(SECRET_SLOT, secret_override)? {
        let key = STANDARD.decode(secret).map_err(|e| {
            err(
                "hmac_sign",
                format!("[gambit] HMAC sign: [gambit] base64 decode secret: base64 decode: {e}"),
            )
        })?;
        let mut mac = HmacSha256::new_from_slice(&key).expect("HMAC can take key of any size");
        mac.update(prehash.as_bytes());
        return Ok(STANDARD.encode(mac.finalize().into_bytes()));
    }

    let mac = secrets::hmac_sha256(SECRET_SLOT, prehash.as_bytes())
        .map_err(|e| err("hmac_sign", format!("[gambit] HMAC sign: {}", e.message)))?;
    Ok(STANDARD.encode(mac))
}

/// ISO-8601 UTC timestamp with millisecond precision, from the WASI wall clock.
pub(crate) fn iso_timestamp() -> String {
    Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}
