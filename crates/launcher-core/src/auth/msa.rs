use serde::Deserialize;
use tracing::info;

use crate::Result;

const DEVICE_CODE_URL: &str =
    "https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode";
const TOKEN_URL: &str =
    "https://login.microsoftonline.com/consumers/oauth2/v2.0/token";

#[derive(Debug, Deserialize)]
pub struct DeviceCodeResponse {
    pub user_code: String,
    pub device_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
    pub message: String,
}

#[derive(Debug, Deserialize)]
pub struct TokenResponse {
    pub token_type: String,
    pub scope: String,
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_in: u64,
}

pub async fn request_device_code(
    client: &reqwest::Client,
    client_id: &str,
) -> Result<DeviceCodeResponse> {
    let resp = client
        .post(DEVICE_CODE_URL)
        .form(&[
            ("client_id", client_id),
            ("scope", "XboxLive.signin offline_access"),
        ])
        .send()
        .await?;

    let status = resp.status();
    let body = resp.text().await?;

    if !status.is_success() {
        return Err(crate::Error::Other(format!(
            "device code request failed (HTTP {}): {}",
            status.as_u16(),
            body
        )));
    }

    let device_code: DeviceCodeResponse = serde_json::from_str(&body).map_err(|e| {
        crate::Error::Other(format!(
            "msa device code decode failed (HTTP {}): {}",
            status.as_u16(),
            e
        ))
    })?;
    Ok(device_code)
}

pub async fn poll_for_token(
    client: &reqwest::Client,
    client_id: &str,
    device_code: &str,
    interval_secs: u64,
) -> Result<TokenResponse> {
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(interval_secs)).await;

        let resp = client
            .post(TOKEN_URL)
            .form(&[
                ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
                ("client_id", client_id),
                ("device_code", device_code),
            ])
            .send()
            .await?;

        let status = resp.status();
        let body = resp.text().await?;

        if !status.is_success() {
            if body.contains("authorization_pending") {
                continue;
            }
            if body.contains("slow_down") {
                continue;
            }
            if body.contains("expired_token") {
                return Err(crate::Error::Other(
                    "device code expired, start over".to_string(),
                ));
            }

            return Err(crate::Error::Other(format!(
                "token request failed (HTTP {}): {}",
                status.as_u16(),
                body
            )));
        }

        let token: TokenResponse = serde_json::from_str(&body).map_err(|e| {
            crate::Error::Other(format!(
                "msa token decode failed (HTTP {}): {}",
                status.as_u16(),
                e
            ))
        })?;
        info!("got msa access token, expires in {}s", token.expires_in);
        return Ok(token);
    }
}

pub async fn refresh_token(
    client: &reqwest::Client,
    client_id: &str,
    refresh_token: &str,
) -> Result<TokenResponse> {
    let resp = client
        .post(TOKEN_URL)
        .form(&[
            ("grant_type", "refresh_token"),
            ("client_id", client_id),
            ("scope", "XboxLive.signin offline_access"),
            ("refresh_token", refresh_token),
        ])
        .send()
        .await?;

    let status = resp.status();
    let body = resp.text().await?;

    if !status.is_success() {
        let detail = if body.contains("refresh_token") || body.contains("access_token") {
            "[redacted error response]".to_string()
        } else {
            body
        };
        return Err(crate::Error::Other(format!(
            "token refresh failed (HTTP {}): {}",
            status.as_u16(),
            detail
        )));
    }

    let token: TokenResponse = serde_json::from_str(&body).map_err(|e| {
        crate::Error::Other(format!(
            "msa refresh decode failed (HTTP {}): {}",
            status.as_u16(),
            e
        ))
    })?;
    info!("refreshed msa token, expires in {}s", token.expires_in);
    Ok(token)
}
