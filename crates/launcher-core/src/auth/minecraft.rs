use serde::Deserialize;
use tracing::info;

use crate::Result;

const MINECRAFT_AUTH_URL: &str =
    "https://api.minecraftservices.com/authentication/login_with_xbox";
const ENTITLEMENTS_URL: &str =
    "https://api.minecraftservices.com/entitlements/mcstore";
const PROFILE_URL: &str = "https://api.minecraftservices.com/minecraft/profile";

#[derive(Debug, Deserialize)]
struct MinecraftTokenResponse {
    access_token: String,
    expires_in: u64,
}

#[derive(Debug, Deserialize)]
struct EntitlementsResponse {
    items: Vec<EntitlementItem>,
}

#[derive(Debug, Deserialize)]
struct EntitlementItem {
    name: String,
}

#[derive(Debug, Deserialize)]
pub struct MinecraftProfile {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Deserialize)]
struct MojangErrorResponse {
    error: Option<String>,
    #[serde(rename = "errorMessage")]
    error_message: Option<String>,
}

fn decode_mc_response<T: serde::de::DeserializeOwned>(
    step: &str,
    status: reqwest::StatusCode,
    body: &str,
) -> Result<T> {
    if !status.is_success() {
        let trimmed = body.trim();
        let detail = if trimmed.is_empty() {
            "empty body".to_string()
        } else if let Ok(err) = serde_json::from_str::<MojangErrorResponse>(trimmed) {
            err.error_message
                .or(err.error)
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "request failed".to_string())
        } else if trimmed.contains("token") || trimmed.contains("Token") {
            "[redacted response containing token]".to_string()
        } else {
            let snippet: String = trimmed.chars().take(200).collect();
            if trimmed.chars().count() > 200 {
                format!("{}...", snippet)
            } else {
                snippet
            }
        };
        return Err(crate::Error::Other(format!(
            "{} failed (HTTP {}): {}",
            step,
            status.as_u16(),
            detail
        )));
    }

    serde_json::from_str::<T>(body).map_err(|e| {
        crate::Error::Other(format!(
            "{} decode failed (HTTP {}): {}",
            step,
            status.as_u16(),
            e
        ))
    })
}

pub async fn authenticate_with_xbox(
    client: &reqwest::Client,
    uhs: &str,
    xsts_token: &str,
) -> Result<(String, u64)> {
    let identity_token = format!("XBL3.0 x={};{}", uhs, xsts_token);

    #[derive(serde::Serialize)]
    struct LoginRequest {
        #[serde(rename = "identityToken")]
        identity_token: String,
    }

    let raw_resp = client
        .post(MINECRAFT_AUTH_URL)
        .json(&LoginRequest {
            identity_token,
        })
        .send()
        .await?;

    let status = raw_resp.status();
    let body = raw_resp.text().await?;
    let resp: MinecraftTokenResponse =
        decode_mc_response("minecraft login_with_xbox", status, &body)?;

    info!(
        "minecraft authentication successful, expires in {}s",
        resp.expires_in
    );
    Ok((resp.access_token, resp.expires_in))
}

pub async fn check_entitlements(
    client: &reqwest::Client,
    access_token: &str,
) -> Result<bool> {
    let raw_resp = client
        .get(ENTITLEMENTS_URL)
        .header("Authorization", format!("Bearer {}", access_token))
        .send()
        .await?;

    let status = raw_resp.status();
    let body = raw_resp.text().await?;
    let resp: EntitlementsResponse =
        decode_mc_response("minecraft entitlements", status, &body)?;

    let owns_game = resp
        .items
        .iter()
        .any(|item| item.name == "product_minecraft" || item.name == "game_minecraft");

    if !owns_game {
        return Err(crate::Error::Other(
            "this account does not own minecraft java edition".to_string(),
        ));
    }

    info!("entitlement check passed");
    Ok(true)
}

pub async fn get_profile(
    client: &reqwest::Client,
    access_token: &str,
) -> Result<MinecraftProfile> {
    let raw_resp = client
        .get(PROFILE_URL)
        .header("Authorization", format!("Bearer {}", access_token))
        .send()
        .await?;

    let status = raw_resp.status();
    let body = raw_resp.text().await?;
    let profile: MinecraftProfile =
        decode_mc_response("minecraft profile", status, &body)?;

    info!("got profile: {} ({})", profile.name, profile.id);
    Ok(profile)
}

#[cfg(test)]
mod tests {
    use super::{decode_mc_response, MinecraftProfile};
    use reqwest::StatusCode;

    #[test]
    fn decode_mc_response_accepts_valid_json() {
        let profile: MinecraftProfile = decode_mc_response(
            "minecraft profile",
            StatusCode::OK,
            r#"{"id":"abc","name":"Steve"}"#,
        )
        .unwrap();
        assert_eq!(profile.id, "abc");
        assert_eq!(profile.name, "Steve");
    }

    #[test]
    fn decode_mc_response_reports_http_401_empty_body() {
        let err = decode_mc_response::<MinecraftProfile>(
            "minecraft profile",
            StatusCode::UNAUTHORIZED,
            "",
        )
        .unwrap_err()
        .to_string();
        assert!(err.contains("minecraft profile failed (HTTP 401): empty body"), "got: {err}");
    }

    #[test]
    fn decode_mc_response_surfaces_mojang_error_message() {
        let err = decode_mc_response::<MinecraftProfile>(
            "minecraft login_with_xbox",
            StatusCode::FORBIDDEN,
            r#"{"error":"Forbidden","errorMessage":"Invalid app ID"}"#,
        )
        .unwrap_err()
        .to_string();
        assert!(
            err.contains("minecraft login_with_xbox failed (HTTP 403): Invalid app ID"),
            "got: {err}"
        );
    }

    #[test]
    fn decode_mc_response_wraps_malformed_json_with_step_name() {
        let err = decode_mc_response::<MinecraftProfile>(
            "minecraft entitlements",
            StatusCode::OK,
            "{not valid json",
        )
        .unwrap_err()
        .to_string();
        assert!(
            err.contains("minecraft entitlements decode failed (HTTP 200)"),
            "got: {err}"
        );
    }
}
