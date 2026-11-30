pub mod mrpack;
pub mod curseforge;
pub mod prism;

use std::path::Path;
use crate::Result;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ModpackFormat {
    Mrpack,
    Prism,
    CurseForge,
}

/// Inspects a modpack archive and detects whether it is `.mrpack`, Prism/MultiMC, or CurseForge.
pub async fn detect_modpack_file(path: &Path) -> Result<ModpackFormat> {
    let data = tokio::fs::read(path).await?;
    let cursor = std::io::Cursor::new(data.as_slice());
    let mut archive = zip::ZipArchive::new(cursor)?;

    let mut has_cf_manifest = false;
    let mut has_prism_mmc = false;

    for i in 0..archive.len() {
        let entry = archive.by_index_raw(i)?;
        let name = entry.name().replace('\\', "/");

        if name == "modrinth.index.json" {
            return Ok(ModpackFormat::Mrpack);
        }
        if name == "manifest.json" {
            has_cf_manifest = true;
        }
        if name == "mmc-pack.json" {
            has_prism_mmc = true;
        } else if let Some(prefix) = name.strip_suffix("/mmc-pack.json") {
            if !prefix.is_empty() && !prefix.contains('/') {
                has_prism_mmc = true;
            }
        }
    }

    if has_prism_mmc {
        return Ok(ModpackFormat::Prism);
    }
    if has_cf_manifest {
        return Ok(ModpackFormat::CurseForge);
    }

    Err(crate::Error::Other(
        "unrecognized archive: expected modrinth.index.json, mmc-pack.json, or manifest.json".to_string(),
    ))
}
