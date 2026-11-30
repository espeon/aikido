use serde::Deserialize;
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use tracing::{debug, info};

use crate::{download, libraries, LauncherPaths, Result};

const NEOFORGE_VERSIONS_URL: &str =
    "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge";
const NEOFORGE_MAVEN_BASE: &str =
    "https://maven.neoforged.net/releases/net/neoforged/neoforge";

#[derive(Debug, Clone)]
pub struct NeoForgeVersion {
    pub version: String,
    pub stable: bool,
}

#[derive(Debug, Deserialize)]
struct MavenVersionsResponse {
    versions: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct InstallProfile {
    #[serde(default)]
    pub _spec: Option<u32>,
    #[serde(default)]
    pub data: HashMap<String, DataEntry>,
    #[serde(default)]
    pub processors: Vec<Processor>,
    #[serde(default)]
    pub libraries: Vec<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct DataEntry {
    pub client: String,
    #[serde(default)]
    pub _server: Option<String>,
}

#[derive(Debug, Deserialize)]
struct Processor {
    #[serde(default)]
    pub sides: Option<Vec<String>>,
    pub jar: String,
    #[serde(default)]
    pub classpath: Vec<String>,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub _outputs: Option<HashMap<String, String>>,
}

/// Converts a Maven coordinate `group:artifact:version[:classifier][@ext]` into a relative path.
pub fn maven_coord_to_path(coord: &str) -> String {
    let trimmed = coord.trim().trim_start_matches('[').trim_end_matches(']');
    let (base, ext) = match trimmed.split_once('@') {
        Some((b, e)) => (b, e),
        None => (trimmed, "jar"),
    };

    let parts: Vec<&str> = base.split(':').collect();
    match parts.as_slice() {
        [group, artifact, version] => {
            let group_path = group.replace('.', "/");
            format!(
                "{}/{}/{}/{}-{}.{}",
                group_path, artifact, version, artifact, version, ext
            )
        }
        [group, artifact, version, classifier] => {
            let group_path = group.replace('.', "/");
            format!(
                "{}/{}/{}/{}-{}-{}.{}",
                group_path, artifact, version, artifact, version, classifier, ext
            )
        }
        _ => format!("{}.{}", trimmed, ext),
    }
}

/// Maps a Minecraft version string to the corresponding NeoForge version prefixes.
pub fn mc_version_to_neoforge_prefixes(mc_version: &str) -> Vec<String> {
    let parts: Vec<&str> = mc_version.trim().split('.').collect();
    if parts.first() == Some(&"1") && parts.len() >= 2 {
        let minor = parts[1];
        let patch = parts.get(2).copied().unwrap_or("0");
        vec![format!("{}.{}.", minor, patch)]
    } else if parts.len() >= 3 {
        vec![
            format!("{}.{}.{}.", parts[0], parts[1], parts[2]),
            format!("{}.{}.", parts[0], parts[1]),
        ]
    } else if parts.len() == 2 {
        vec![format!("{}.{}.", parts[0], parts[1])]
    } else {
        vec![format!("{}.", mc_version.trim())]
    }
}

pub async fn get_loader_versions_for_mc(
    client: &reqwest::Client,
    mc_version: &str,
) -> Result<Vec<NeoForgeVersion>> {
    let resp = client.get(NEOFORGE_VERSIONS_URL).send().await?;
    let parsed: MavenVersionsResponse = resp.json().await?;
    let prefixes = mc_version_to_neoforge_prefixes(mc_version);

    let mut matched: Vec<NeoForgeVersion> = parsed
        .versions
        .into_iter()
        .filter(|v| prefixes.iter().any(|p| v.starts_with(p)))
        .map(|version| {
            let stable = !version.contains("beta") && !version.contains("alpha");
            NeoForgeVersion { version, stable }
        })
        .collect();

    matched.reverse();
    Ok(matched)
}

pub fn substitute_processor_arg(
    arg: &str,
    data_vars: &HashMap<String, String>,
    libraries_dir: &Path,
) -> String {
    let mut resolved = arg.to_string();
    for (k, v) in data_vars {
        let token = format!("{{{}}}", k);
        if resolved.contains(&token) {
            resolved = resolved.replace(&token, v);
        }
    }

    if resolved.starts_with('[') && resolved.ends_with(']') && resolved.len() > 2 {
        return libraries_dir
            .join(maven_coord_to_path(&resolved))
            .display()
            .to_string();
    }

    resolved
}

fn read_manifest_main_class(jar_path: &Path) -> Result<String> {
    let file = std::fs::File::open(jar_path)?;
    let mut archive = zip::ZipArchive::new(file)?;
    let mut entry = archive.by_name("META-INF/MANIFEST.MF").map_err(|_| {
        crate::Error::Other(format!(
            "processor jar missing META-INF/MANIFEST.MF: {}",
            jar_path.display()
        ))
    })?;

    let mut manifest = String::new();
    entry.read_to_string(&mut manifest)?;

    // Unfold RFC 822 continuation lines before parsing Main-Class.
    let unfolded = manifest.replace("\r\n ", "").replace("\n ", "");
    for line in unfolded.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix("Main-Class:") {
            let main_class = rest.trim().to_string();
            if !main_class.is_empty() {
                return Ok(main_class);
            }
        }
    }

    Err(crate::Error::Other(format!(
        "processor jar missing Main-Class in manifest: {}",
        jar_path.display()
    )))
}

fn resolve_data_entry_value(
    raw: &str,
    cache_dir: &Path,
    libraries_dir: &Path,
) -> String {
    let trimmed = raw.trim();
    if trimmed.starts_with('/') {
        return cache_dir
            .join(trimmed.trim_start_matches('/'))
            .display()
            .to_string();
    }
    if trimmed.starts_with('[') && trimmed.ends_with(']') {
        return libraries_dir
            .join(maven_coord_to_path(trimmed))
            .display()
            .to_string();
    }
    if trimmed.starts_with('\'') && trimmed.ends_with('\'') && trimmed.len() >= 2 {
        return trimmed[1..trimmed.len() - 1].to_string();
    }
    trimmed.to_string()
}

/// Ensures NeoForge is installed and client processors have run, returning its `version.json`.
pub async fn ensure_neoforge_installed(
    client: &reqwest::Client,
    paths: &LauncherPaths,
    _mc_version: &str,
    loader_version: &str,
    java_binary: &Path,
    client_jar_path: &Path,
) -> Result<serde_json::Value> {
    let cache_dir = paths.meta_dir().join("neoforge").join(loader_version);
    let version_json_path = cache_dir.join("version.json");
    let marker_path = cache_dir.join(".installed");

    if marker_path.exists() && version_json_path.exists() {
        let cached = tokio::fs::read_to_string(&version_json_path).await?;
        let val: serde_json::Value = serde_json::from_str(&cached)?;
        return Ok(val);
    }

    tokio::fs::create_dir_all(&cache_dir).await?;
    let installer_jar_path = cache_dir.join("installer.jar");
    let installer_url = format!(
        "{}/{}/neoforge-{}-installer.jar",
        NEOFORGE_MAVEN_BASE, loader_version, loader_version
    );

    info!("downloading neoforge installer {}", installer_url);
    let dl = download::Downloader::new(client.clone());
    dl.download(&installer_url, &installer_jar_path, None).await?;

    let mut install_profile_str: Option<String> = None;
    let mut version_json_str: Option<String> = None;

    {
        let file = std::fs::File::open(&installer_jar_path)?;
        let mut archive = zip::ZipArchive::new(file)?;
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i)?;
            let name = entry.name().to_string();
            if name == "install_profile.json" {
                let mut s = String::new();
                entry.read_to_string(&mut s)?;
                install_profile_str = Some(s);
            } else if name == "version.json" {
                let mut s = String::new();
                entry.read_to_string(&mut s)?;
                version_json_str = Some(s);
            } else if name.starts_with("data/") && !entry.is_dir() {
                if let Some(enclosed) = entry.enclosed_name() {
                    let out_path = cache_dir.join(enclosed);
                    if let Some(parent) = out_path.parent() {
                        std::fs::create_dir_all(parent)?;
                    }
                    let mut out_file = std::fs::File::create(&out_path)?;
                    std::io::copy(&mut entry, &mut out_file)?;
                }
            }
        }
    }

    let profile_raw = install_profile_str.ok_or_else(|| {
        crate::Error::Other("neoforge installer missing install_profile.json".to_string())
    })?;
    let version_raw = version_json_str.ok_or_else(|| {
        crate::Error::Other("neoforge installer missing version.json".to_string())
    })?;

    let install_profile: InstallProfile = serde_json::from_str(&profile_raw)?;
    let version_json: serde_json::Value = serde_json::from_str(&version_raw)?;

    let profile_libs = libraries::parse_libraries(&install_profile.libraries)?;
    let libs_dir = paths.libraries_dir();
    let natives_dir = paths.base_dir.join("natives");
    libraries::resolve_libraries(&dl, &profile_libs, &libs_dir, &natives_dir).await?;

    let mut data_vars = HashMap::new();
    data_vars.insert(
        "MINECRAFT_JAR".to_string(),
        client_jar_path.display().to_string(),
    );
    data_vars.insert("SIDE".to_string(), "client".to_string());
    data_vars.insert("ROOT".to_string(), cache_dir.display().to_string());
    data_vars.insert(
        "INSTALLER".to_string(),
        installer_jar_path.display().to_string(),
    );
    data_vars.insert("LIBRARY_DIR".to_string(), libs_dir.display().to_string());

    for (key, entry) in &install_profile.data {
        let resolved = resolve_data_entry_value(&entry.client, &cache_dir, &libs_dir);
        data_vars.insert(key.clone(), resolved);
    }

    let sep = if cfg!(target_os = "windows") { ";" } else { ":" };

    for proc in &install_profile.processors {
        let runs_on_client = match &proc.sides {
            None => true,
            Some(sides) => sides.iter().any(|s| s == "client"),
        };
        if !runs_on_client {
            continue;
        }

        let jar_path = libs_dir.join(maven_coord_to_path(&proc.jar));
        if !jar_path.exists() {
            return Err(crate::Error::Other(format!(
                "neoforge processor jar missing: {}",
                jar_path.display()
            )));
        }

        let main_class = read_manifest_main_class(&jar_path)?;
        let mut cp_entries: Vec<PathBuf> = vec![jar_path.clone()];
        for cp in &proc.classpath {
            cp_entries.push(libs_dir.join(maven_coord_to_path(cp)));
        }
        let cp_str = cp_entries
            .iter()
            .map(|p| p.display().to_string())
            .collect::<Vec<_>>()
            .join(sep);

        let args: Vec<String> = proc
            .args
            .iter()
            .map(|a| substitute_processor_arg(a, &data_vars, &libs_dir))
            .collect();

        debug!(
            "running neoforge processor {} ({})",
            main_class,
            jar_path.display()
        );
        let output = tokio::process::Command::new(java_binary)
            .arg("-cp")
            .arg(&cp_str)
            .arg(&main_class)
            .args(&args)
            .output()
            .await?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let stdout = String::from_utf8_lossy(&output.stdout);
            return Err(crate::Error::Launch(format!(
                "neoforge processor {} failed (code {:?}): {}\n{}",
                main_class,
                output.status.code(),
                stderr.trim(),
                stdout.trim()
            )));
        }
    }

    let ver_tmp = version_json_path.with_extension("json.tmp");
    tokio::fs::write(&ver_tmp, &version_raw).await?;
    tokio::fs::rename(&ver_tmp, &version_json_path).await?;

    let marker_tmp = cache_dir.join(".installed.tmp");
    tokio::fs::write(&marker_tmp, loader_version).await?;
    tokio::fs::rename(&marker_tmp, &marker_path).await?;

    Ok(version_json)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_maven_coord_to_path() {
        assert_eq!(
            maven_coord_to_path("net.neoforged:neoforge:21.1.123:universal"),
            "net/neoforged/neoforge/21.1.123/neoforge-21.1.123-universal.jar"
        );
        assert_eq!(
            maven_coord_to_path("[net.neoforged:mergetool:2.0.0:fatjar]"),
            "net/neoforged/mergetool/2.0.0/mergetool-2.0.0-fatjar.jar"
        );
        assert_eq!(
            maven_coord_to_path("org.ow2.asm:asm:9.7"),
            "org/ow2/asm/asm/9.7/asm-9.7.jar"
        );
        assert_eq!(
            maven_coord_to_path("net.minecraft:client:1.21.1:extra@zip"),
            "net/minecraft/client/1.21.1/client-1.21.1-extra.zip"
        );
    }

    #[test]
    fn test_mc_version_to_neoforge_prefixes() {
        assert_eq!(mc_version_to_neoforge_prefixes("1.21.1"), vec!["21.1."]);
        assert_eq!(mc_version_to_neoforge_prefixes("1.21"), vec!["21.0."]);
        assert_eq!(mc_version_to_neoforge_prefixes("1.20.4"), vec!["20.4."]);
        assert_eq!(
            mc_version_to_neoforge_prefixes("26.1.2"),
            vec!["26.1.2.", "26.1."]
        );
    }

    #[test]
    fn test_substitute_processor_arg() {
        let mut vars = HashMap::new();
        vars.insert("MINECRAFT_JAR".to_string(), "/mc/1.21.1.jar".to_string());
        vars.insert("SIDE".to_string(), "client".to_string());
        let libs = Path::new("/data/libraries");

        assert_eq!(
            substitute_processor_arg("{MINECRAFT_JAR}", &vars, libs),
            "/mc/1.21.1.jar"
        );
        assert_eq!(substitute_processor_arg("--side={SIDE}", &vars, libs), "--side=client");
        assert_eq!(
            substitute_processor_arg("[net.neoforged:mergetool:2.0.0]", &vars, libs),
            "/data/libraries/net/neoforged/mergetool/2.0.0/mergetool-2.0.0.jar"
        );
        assert_eq!(
            substitute_processor_arg("--task=DOWNLOAD_MOJMAPS", &vars, libs),
            "--task=DOWNLOAD_MOJMAPS"
        );
    }
}
