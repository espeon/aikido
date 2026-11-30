use std::path::{Path, PathBuf};

pub mod manifest;
pub mod download;
pub mod libraries;
pub mod assets;
pub mod jvm;
pub mod launch;
pub mod process;
pub mod auth;
pub mod instance;
pub mod loaders;
pub mod modrinth;
pub mod modpack;
pub mod curseforge;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("http error: {0}")]
    Http(#[from] reqwest::Error),

    #[error("io error: {0}")]
    Io(#[from] std::io::Error),

    #[error("sha1 mismatch for {url}: expected {expected}, got {actual}")]
    Sha1Mismatch {
        url: String,
        expected: String,
        actual: String,
    },

    #[error("version {0} not found")]
    VersionNotFound(String),

    #[error("no suitable java runtime found (need java {0}+)")]
    NoJavaFound(u32),

    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("zip error: {0}")]
    Zip(#[from] zip::result::ZipError),

    #[error("launch failed: {0}")]
    Launch(String),

    #[error("account token expired: {0}")]
    AuthExpired(String),

    #[error("{0}")]
    Other(String),
}

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Clone)]
pub struct LauncherPaths {
    pub base_dir: PathBuf,
}

impl LauncherPaths {
    pub fn new(base_dir: PathBuf) -> Self {
        Self { base_dir }
    }

    pub fn meta_dir(&self) -> PathBuf {
        self.base_dir.join("meta")
    }

    pub fn assets_dir(&self) -> PathBuf {
        self.base_dir.join("assets")
    }

    pub fn libraries_dir(&self) -> PathBuf {
        self.base_dir.join("libraries")
    }

    pub fn jvm_dir(&self) -> PathBuf {
        self.base_dir.join("jvm")
    }

    pub fn instances_dir(&self) -> PathBuf {
        self.base_dir.join("instances")
    }
}

pub fn default_paths() -> LauncherPaths {
    let base = dirs_data_dir().unwrap_or_else(|| PathBuf::from(".aikido"));
    LauncherPaths::new(base)
}

fn migrate_legacy_data_dir(new_dir: &Path, legacy_dir: &Path) -> PathBuf {
    if !new_dir.exists() && legacy_dir.exists() {
        if let Some(parent) = new_dir.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if std::fs::rename(legacy_dir, new_dir).is_err() {
            return legacy_dir.to_path_buf();
        }
    }
    new_dir.to_path_buf()
}

fn dirs_data_dir() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        std::env::var("HOME").ok().map(|h| {
            let base = PathBuf::from(h).join("Library").join("Application Support");
            migrate_legacy_data_dir(&base.join("aikido"), &base.join("kidomc"))
        })
    }

    #[cfg(target_os = "linux")]
    {
        std::env::var("XDG_DATA_HOME")
            .ok()
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var("HOME")
                    .ok()
                    .map(|h| PathBuf::from(h).join(".local").join("share"))
            })
            .map(|p| migrate_legacy_data_dir(&p.join("aikido"), &p.join("kidomc")))
    }

    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::migrate_legacy_data_dir;

    #[test]
    fn migrate_legacy_data_dir_handles_all_states() {
        let root = std::env::temp_dir().join(format!("aikido-migrate-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();

        let new_dir = root.join("aikido");
        let legacy_dir = root.join("kidomc");

        // (a) Neither exists -> returns new_dir without creating it
        assert_eq!(migrate_legacy_data_dir(&new_dir, &legacy_dir), new_dir);
        assert!(!new_dir.exists());

        // (b) Legacy exists & new doesn't -> migrates legacy to new_dir
        std::fs::create_dir_all(&legacy_dir).unwrap();
        std::fs::write(legacy_dir.join("marker.txt"), "hello").unwrap();
        assert_eq!(migrate_legacy_data_dir(&new_dir, &legacy_dir), new_dir);
        assert!(new_dir.join("marker.txt").exists());
        assert!(!legacy_dir.exists());

        // (c) Both exist -> leaves both untouched and returns new_dir
        std::fs::create_dir_all(&legacy_dir).unwrap();
        std::fs::write(legacy_dir.join("legacy.txt"), "old").unwrap();
        assert_eq!(migrate_legacy_data_dir(&new_dir, &legacy_dir), new_dir);
        assert!(new_dir.join("marker.txt").exists());
        assert!(legacy_dir.join("legacy.txt").exists());

        let _ = std::fs::remove_dir_all(&root);
    }
}
