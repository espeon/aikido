use serde::Deserialize;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use crate::instance::{InstalledMod, LoaderInfo, ModSource};
use crate::Result;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MmcPack {
    pub format_version: u32,
    #[serde(default)]
    pub components: Vec<MmcComponent>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MmcComponent {
    pub uid: String,
    pub version: String,
    #[serde(default)]
    pub cached_name: Option<String>,
    #[serde(default)]
    pub important: Option<bool>,
}

#[derive(Debug, Clone)]
pub struct PrismInstanceMeta {
    pub name: String,
    pub minecraft_version: String,
    pub loader: LoaderInfo,
    pub memory_mb: u32,
    pub pre_launch_command: Option<String>,
    pub root_prefix: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PrismCfg {
    pub name: Option<String>,
    pub memory_mb: Option<u32>,
    pub pre_launch_command: Option<String>,
}

fn unquote_cfg_value(raw: &str) -> String {
    let s = raw.trim();
    if s.starts_with('"') && s.ends_with('"') && s.len() >= 2 && s.contains("\\\"") {
        let inner = &s[1..s.len() - 1];
        return inner.replace("\\\"", "\"").replace("\\\\", "\\");
    }
    s.replace("\\\"", "\"")
}

/// Parses `name`, memory (when `OverrideMemory=true`), and `PreLaunchCommand` from Prism `instance.cfg`.
pub fn parse_instance_cfg(cfg: &str) -> PrismCfg {
    let mut name: Option<String> = None;
    let mut override_memory = false;
    let mut max_mem: Option<u32> = None;
    let mut override_commands: Option<bool> = None;
    let mut raw_pre_launch: Option<String> = None;

    for raw_line in cfg.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') || line.starts_with('[') {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let key = key.trim();
        let value = value.trim();
        match key {
            "name" if !value.is_empty() => {
                name = Some(value.to_string());
            }
            "OverrideMemory" => {
                override_memory = value.eq_ignore_ascii_case("true") || value == "1";
            }
            "MaxMemAlloc" => {
                if let Ok(mb) = value.parse::<u32>() {
                    if mb > 0 {
                        max_mem = Some(mb);
                    }
                }
            }
            "OverrideCommands" => {
                override_commands = Some(value.eq_ignore_ascii_case("true") || value == "1");
            }
            "PreLaunchCommand" if !value.is_empty() => {
                let unquoted = unquote_cfg_value(value);
                if !unquoted.trim().is_empty() {
                    raw_pre_launch = Some(unquoted);
                }
            }
            _ => {}
        }
    }

    let memory_mb = if override_memory { max_mem } else { None };
    let pre_launch_command = match override_commands {
        Some(false) => None,
        _ => raw_pre_launch,
    };

    PrismCfg {
        name,
        memory_mb,
        pre_launch_command,
    }
}

/// Parses `mmc-pack.json`, returning `(minecraft_version, LoaderInfo)`.
pub fn parse_mmc_pack(json: &str) -> Result<(String, LoaderInfo)> {
    let pack: MmcPack = serde_json::from_str(json)?;

    let mc_version = pack
        .components
        .iter()
        .find(|c| c.uid == "net.minecraft")
        .map(|c| c.version.trim().to_string())
        .filter(|v| !v.is_empty())
        .ok_or_else(|| crate::Error::Other("mmc-pack.json missing net.minecraft component".to_string()))?;

    let has_forge = pack
        .components
        .iter()
        .any(|c| c.uid == "net.minecraftforge");
    if has_forge {
        return Err(crate::Error::Other(
            "unsupported mod loader in prism zip: Forge is not supported".to_string(),
        ));
    }

    let loader = if let Some(neoforge) = pack
        .components
        .iter()
        .find(|c| c.uid == "net.neoforged")
    {
        LoaderInfo::NeoForge {
            loader_version: neoforge.version.trim().to_string(),
        }
    } else if let Some(quilt) = pack
        .components
        .iter()
        .find(|c| c.uid == "org.quiltmc.quilt-loader")
    {
        LoaderInfo::Quilt {
            loader_version: quilt.version.trim().to_string(),
        }
    } else if let Some(fabric) = pack
        .components
        .iter()
        .find(|c| c.uid == "net.fabricmc.fabric-loader")
    {
        LoaderInfo::Fabric {
            loader_version: fabric.version.trim().to_string(),
        }
    } else {
        LoaderInfo::Vanilla
    };

    Ok((mc_version, loader))
}

fn find_mmc_pack_location(
    archive: &mut zip::ZipArchive<std::io::Cursor<&[u8]>>,
) -> Option<(usize, String)> {
    for i in 0..archive.len() {
        let Ok(entry) = archive.by_index_raw(i) else {
            continue;
        };
        let normalized = entry.name().replace('\\', "/");
        if normalized == "mmc-pack.json" {
            return Some((i, String::new()));
        }
    }

    for i in 0..archive.len() {
        let Ok(entry) = archive.by_index_raw(i) else {
            continue;
        };
        let normalized = entry.name().replace('\\', "/");
        if let Some(prefix) = normalized.strip_suffix("/mmc-pack.json") {
            if !prefix.is_empty() && !prefix.contains('/') {
                return Some((i, format!("{}/", prefix)));
            }
        }
    }

    None
}

/// Reads metadata and raw zip bytes from a Prism Launcher / MultiMC `.zip` archive.
pub async fn read_prism_zip(path: &Path) -> Result<(PrismInstanceMeta, Vec<u8>)> {
    let data = tokio::fs::read(path).await?;
    let cursor = std::io::Cursor::new(data.as_slice());
    let mut archive = zip::ZipArchive::new(cursor)?;

    let (mmc_idx, root_prefix) = find_mmc_pack_location(&mut archive).ok_or_else(|| {
        crate::Error::Other("mmc-pack.json not found in prism zip".to_string())
    })?;

    let mmc_json = {
        let mut entry = archive.by_index(mmc_idx)?;
        let mut contents = String::new();
        entry.read_to_string(&mut contents)?;
        contents
    };
    let (minecraft_version, loader) = parse_mmc_pack(&mmc_json)?;

    let cfg_path = format!("{}instance.cfg", root_prefix);
    let mut cfg_contents: Option<String> = None;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        if entry.name().replace('\\', "/") == cfg_path {
            let mut buf = String::new();
            entry.read_to_string(&mut buf)?;
            cfg_contents = Some(buf);
            break;
        }
    }

    let parsed_cfg = cfg_contents
        .as_deref()
        .map(parse_instance_cfg)
        .unwrap_or(PrismCfg {
            name: None,
            memory_mb: None,
            pre_launch_command: None,
        });

    let folder_name = root_prefix
        .trim_end_matches('/')
        .trim()
        .to_string();
    let stem_name = path
        .file_stem()
        .map(|s| s.to_string_lossy().trim().to_string())
        .unwrap_or_default();

    let name = parsed_cfg
        .name
        .filter(|s| !s.is_empty())
        .or_else(|| (!folder_name.is_empty()).then_some(folder_name))
        .or_else(|| (!stem_name.is_empty()).then_some(stem_name))
        .unwrap_or_else(|| "Imported Instance".to_string());

    let memory_mb = parsed_cfg.memory_mb.unwrap_or(4096);

    Ok((
        PrismInstanceMeta {
            name,
            minecraft_version,
            loader,
            memory_mb,
            pre_launch_command: parsed_cfg.pre_launch_command,
            root_prefix,
        },
        data,
    ))
}

fn validate_safe_relative_path(relative: &str) -> Result<PathBuf> {
    let mut clean = PathBuf::new();
    for component in Path::new(relative).components() {
        match component {
            Component::Normal(part) => clean.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(crate::Error::Other(format!(
                    "unsafe path in prism zip: {}",
                    relative
                )));
            }
        }
    }
    Ok(clean)
}

/// Extracts `.minecraft/` (or `minecraft/`) game contents from a Prism/MultiMC zip.
pub async fn extract_prism_game_dir(
    data: &[u8],
    root_prefix: &str,
    dest_minecraft_dir: &Path,
) -> Result<usize> {
    let cursor = std::io::Cursor::new(data);
    let mut archive = zip::ZipArchive::new(cursor)?;

    let dot_prefix = format!("{}.minecraft/", root_prefix);
    let plain_prefix = format!("{}minecraft/", root_prefix);

    let mut has_dot = false;
    let mut has_plain = false;
    for i in 0..archive.len() {
        let entry = archive.by_index_raw(i)?;
        let name = entry.name().replace('\\', "/");
        if name.starts_with(&dot_prefix) {
            has_dot = true;
            break;
        }
        if name.starts_with(&plain_prefix) {
            has_plain = true;
        }
    }

    let game_prefix = if has_dot {
        dot_prefix
    } else if has_plain {
        plain_prefix
    } else {
        return Ok(0);
    };

    tokio::fs::create_dir_all(dest_minecraft_dir).await?;
    let mut count = 0usize;

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        let name = entry.name().replace('\\', "/");
        let Some(relative) = name.strip_prefix(&game_prefix) else {
            continue;
        };
        if relative.is_empty() {
            continue;
        }

        let safe_rel = validate_safe_relative_path(relative)?;
        if safe_rel.as_os_str().is_empty() {
            continue;
        }
        let out_path = dest_minecraft_dir.join(safe_rel);

        if entry.is_dir() {
            std::fs::create_dir_all(&out_path)?;
        } else {
            if let Some(parent) = out_path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let mut out_file = std::fs::File::create(&out_path)?;
            std::io::copy(&mut entry, &mut out_file)?;
            count += 1;
        }
    }

    Ok(count)
}

/// Scans `<minecraft_dir>/mods` for `.jar` and `.jar.disabled` mods, returning sorted entries.
pub async fn scan_installed_mods(minecraft_dir: &Path) -> Result<Vec<InstalledMod>> {
    let mods_dir = minecraft_dir.join("mods");
    if !mods_dir.exists() {
        return Ok(Vec::new());
    }

    let mut mods = Vec::new();
    let mut entries = tokio::fs::read_dir(&mods_dir).await?;
    while let Some(entry) = entries.next_entry().await? {
        let file_type = entry.file_type().await?;
        if !file_type.is_file() {
            continue;
        }

        let raw_name = entry.file_name().to_string_lossy().to_string();
        let (filename, disabled) = if let Some(base) = raw_name.strip_suffix(".disabled") {
            if !base.ends_with(".jar") {
                continue;
            }
            (base.to_string(), true)
        } else if raw_name.ends_with(".jar") {
            (raw_name, false)
        } else {
            continue;
        };

        mods.push(InstalledMod {
            filename,
            source: ModSource::Local,
            mod_id: None,
            name: None,
            description: None,
            icon_url: None,
            version: None,
            sha1: None,
            disabled,
        });
    }

    mods.sort_by(|a, b| a.filename.cmp(&b.filename));
    Ok(mods)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    struct TestDir(PathBuf);

    impl TestDir {
        fn new(prefix: &str) -> Self {
            let path = std::env::temp_dir().join(format!("{}-{}", prefix, ulid::Ulid::new()));
            std::fs::create_dir_all(&path).expect("create test temp dir");
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn build_test_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut writer = ZipWriter::new(&mut buf);
            let opts = SimpleFileOptions::default();
            for (name, bytes) in entries {
                writer.start_file(name, opts).expect("start zip entry");
                writer.write_all(bytes).expect("write zip entry");
            }
            writer.finish().expect("finish zip");
        }
        buf.into_inner()
    }

    #[test]
    fn test_parse_instance_cfg() {
        let cfg = "\
# Prism instance
[General]
name = Epics Pack
OverrideMemory=true
MaxMemAlloc=6144
OverrideCommands=true
PreLaunchCommand=\"\\\"$INST_JAVA\\\" -jar packwiz-installer-bootstrap.jar https://example.com/pack.toml\"
";
        assert_eq!(
            parse_instance_cfg(cfg),
            PrismCfg {
                name: Some("Epics Pack".to_string()),
                memory_mb: Some(6144),
                pre_launch_command: Some(
                    "\"$INST_JAVA\" -jar packwiz-installer-bootstrap.jar https://example.com/pack.toml"
                        .to_string()
                ),
            }
        );

        let no_override = "\
name=Vanilla World
OverrideMemory=false
MaxMemAlloc=8192
OverrideCommands=false
PreLaunchCommand=\"$INST_JAVA\" -jar packwiz-installer-bootstrap.jar
";
        assert_eq!(
            parse_instance_cfg(no_override),
            PrismCfg {
                name: Some("Vanilla World".to_string()),
                memory_mb: None,
                pre_launch_command: None,
            }
        );

        let implicit_cmd = "\
name=ComfyMC 3
PreLaunchCommand=\"$INST_JAVA\" -jar packwiz-installer-bootstrap.jar -g -s client https://pack.example/pack.toml
";
        assert_eq!(
            parse_instance_cfg(implicit_cmd),
            PrismCfg {
                name: Some("ComfyMC 3".to_string()),
                memory_mb: None,
                pre_launch_command: Some(
                    "\"$INST_JAVA\" -jar packwiz-installer-bootstrap.jar -g -s client https://pack.example/pack.toml"
                        .to_string()
                ),
            }
        );
    }

    #[test]
    fn test_parse_mmc_pack_variants() {
        let vanilla = r#"{
            "formatVersion": 1,
            "components": [
                { "uid": "net.minecraft", "version": "1.21.4" }
            ]
        }"#;
        let (mc, loader) = parse_mmc_pack(vanilla).expect("vanilla pack parses");
        assert_eq!(mc, "1.21.4");
        assert!(matches!(loader, LoaderInfo::Vanilla));

        let fabric = r#"{
            "formatVersion": 1,
            "components": [
                { "uid": "net.minecraft", "version": "1.21.1" },
                { "uid": "net.fabricmc.intermediary", "version": "1.21.1" },
                { "uid": "net.fabricmc.fabric-loader", "version": "0.16.10" }
            ]
        }"#;
        let (mc, loader) = parse_mmc_pack(fabric).expect("fabric pack parses");
        assert_eq!(mc, "1.21.1");
        match loader {
            LoaderInfo::Fabric { loader_version } => assert_eq!(loader_version, "0.16.10"),
            _ => panic!("expected fabric loader"),
        }

        let forge = r#"{
            "formatVersion": 1,
            "components": [
                { "uid": "net.minecraft", "version": "1.20.1" },
                { "uid": "net.minecraftforge", "version": "47.2.0" }
            ]
        }"#;
        assert!(parse_mmc_pack(forge).is_err());

        let neoforge = r#"{
            "formatVersion": 1,
            "components": [
                { "uid": "net.minecraft", "version": "1.21.1" },
                { "uid": "net.neoforged", "version": "21.1.123" }
            ]
        }"#;
        let (mc, loader) = parse_mmc_pack(neoforge).expect("neoforge pack parses");
        assert_eq!(mc, "1.21.1");
        match loader {
            LoaderInfo::NeoForge { loader_version } => assert_eq!(loader_version, "21.1.123"),
            _ => panic!("expected neoforge loader"),
        }

        let quilt = r#"{
            "formatVersion": 1,
            "components": [
                { "uid": "net.minecraft", "version": "1.21.1" },
                { "uid": "org.quiltmc.quilt-loader", "version": "0.27.0" }
            ]
        }"#;
        let (mc, loader) = parse_mmc_pack(quilt).expect("quilt pack parses");
        assert_eq!(mc, "1.21.1");
        match loader {
            LoaderInfo::Quilt { loader_version } => assert_eq!(loader_version, "0.27.0"),
            _ => panic!("expected quilt loader"),
        }

        let missing_mc = r#"{ "formatVersion": 1, "components": [] }"#;
        assert!(parse_mmc_pack(missing_mc).is_err());
    }

    #[tokio::test]
    async fn test_prism_zip_root_and_folder_wrapped_round_trip() {
        let dir = TestDir::new("aikido-prism-rt");
        let mmc_json = br#"{"formatVersion":1,"components":[{"uid":"net.minecraft","version":"1.21.1"},{"uid":"net.fabricmc.fabric-loader","version":"0.16.9"}]}"#;
        let cfg = b"name=My Prism Pack\nOverrideMemory=true\nMaxMemAlloc=5120\n";

        // Case 1: Root-level archive using .minecraft/
        let root_zip = build_test_zip(&[
            ("mmc-pack.json", mmc_json),
            ("instance.cfg", cfg),
            (".minecraft/options.txt", b"fov:1.0\n"),
            (".minecraft/mods/sodium-0.6.0.jar", b"jar1"),
            (".minecraft/mods/iris-1.8.0.jar.disabled", b"jar2"),
            (".minecraft/mods/notes.txt", b"ignore me"),
        ]);
        let root_zip_path = dir.path().join("root-pack.zip");
        tokio::fs::write(&root_zip_path, &root_zip).await.unwrap();

        let (meta, data) = read_prism_zip(&root_zip_path).await.unwrap();
        assert_eq!(meta.name, "My Prism Pack");
        assert_eq!(meta.minecraft_version, "1.21.1");
        assert_eq!(meta.memory_mb, 5120);
        assert_eq!(meta.root_prefix, "");

        let dest1 = dir.path().join("inst1/.minecraft");
        let extracted = extract_prism_game_dir(&data, &meta.root_prefix, &dest1)
            .await
            .unwrap();
        assert_eq!(extracted, 4);
        assert!(dest1.join("options.txt").exists());

        let mods = scan_installed_mods(&dest1).await.unwrap();
        assert_eq!(mods.len(), 2);
        assert_eq!(mods[0].filename, "iris-1.8.0.jar");
        assert!(mods[0].disabled);
        assert!(matches!(mods[0].source, ModSource::Local));
        assert_eq!(mods[1].filename, "sodium-0.6.0.jar");
        assert!(!mods[1].disabled);

        // Case 2: Folder-wrapped archive using minecraft/ without instance.cfg
        let wrapped_zip = build_test_zip(&[
            ("Cool Pack/mmc-pack.json", mmc_json),
            ("Cool Pack/minecraft/mods/lithium.jar", b"jar3"),
        ]);
        let wrapped_zip_path = dir.path().join("wrapped.zip");
        tokio::fs::write(&wrapped_zip_path, &wrapped_zip).await.unwrap();

        let (meta2, data2) = read_prism_zip(&wrapped_zip_path).await.unwrap();
        assert_eq!(meta2.name, "Cool Pack");
        assert_eq!(meta2.memory_mb, 4096);
        assert_eq!(meta2.root_prefix, "Cool Pack/");

        let dest2 = dir.path().join("inst2/.minecraft");
        extract_prism_game_dir(&data2, &meta2.root_prefix, &dest2)
            .await
            .unwrap();
        let mods2 = scan_installed_mods(&dest2).await.unwrap();
        assert_eq!(mods2.len(), 1);
        assert_eq!(mods2[0].filename, "lithium.jar");
    }

    #[tokio::test]
    async fn test_extract_prism_rejects_zip_slip() {
        let dir = TestDir::new("aikido-prism-slip");
        let mmc_json = br#"{"formatVersion":1,"components":[{"uid":"net.minecraft","version":"1.21.1"}]}"#;
        let malicious_zip = build_test_zip(&[
            ("mmc-pack.json", mmc_json),
            (".minecraft/../../evil.txt", b"pwned"),
        ]);

        let dest = dir.path().join("inst/.minecraft");
        let res = extract_prism_game_dir(&malicious_zip, "", &dest).await;
        assert!(res.is_err());
        assert!(!dir.path().join("evil.txt").exists());
    }
}
