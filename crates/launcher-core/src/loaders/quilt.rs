use serde::Deserialize;
use tracing::info;

use crate::Result;

const QUILT_META: &str = "https://meta.quiltmc.org/v3";

#[derive(Debug, Clone, Deserialize)]
pub struct QuiltLoaderVersion {
    pub version: String,
    pub stable: bool,
}

#[derive(Debug, Deserialize)]
struct QuiltLoaderEntry {
    loader: QuiltRawLoader,
}

#[derive(Debug, Deserialize)]
struct QuiltRawLoader {
    version: String,
}

pub async fn get_loader_versions_for_mc(
    client: &reqwest::Client,
    mc_version: &str,
) -> Result<Vec<QuiltLoaderVersion>> {
    let url = format!("{}/versions/loader/{}", QUILT_META, mc_version);
    let resp = client.get(&url).send().await?;
    let body = resp.text().await?;
    let entries: Vec<QuiltLoaderEntry> = serde_json::from_str(&body)
        .map_err(|e| crate::Error::Other(format!("quilt meta parse error: {}", e)))?;

    Ok(entries
        .into_iter()
        .map(|e| {
            let version = e.loader.version;
            let stable = !version.contains("beta") && !version.contains("alpha");
            QuiltLoaderVersion { version, stable }
        })
        .collect())
}

pub async fn get_profile_json(
    client: &reqwest::Client,
    mc_version: &str,
    loader_version: &str,
) -> Result<serde_json::Value> {
    let url = format!(
        "{}/versions/loader/{}/{}/profile/json",
        QUILT_META, mc_version, loader_version
    );
    info!("fetching quilt profile: {}", url);
    let profile: serde_json::Value = client.get(&url).send().await?.json().await?;
    Ok(profile)
}
