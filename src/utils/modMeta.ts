import type { InstalledMod } from "../bindings";

export interface ParsedModFilename {
  displayName: string;
  version: string | null;
  mcVersion: string | null;
}

export interface ModDisplayInfo {
  name: string;
  version: string | null;
  mcVersion: string | null;
}

function formatModWord(word: string): string {
  if (!word) return word;
  // Preserve acronyms (e.g. API, JEI) and already-camelCased names
  if (/[A-Z]/.test(word.slice(1))) return word;
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

export function cleanModVersion(raw: string): string {
  const cleaned = raw
    .replace(/(?:\+|[-_])?mc\d+\.\d+(?:\.\d+)?[-+_]?/gi, "")
    .replace(/(?:[-+_](?:fabric|quilt|neoforge|forge))+/gi, "")
    .replace(/^v(?=\d)/i, "")
    .replace(/^[-+_\s]+|[-+_\s]+$/g, "");
  return cleaned.length > 0 ? cleaned : raw.trim();
}

export function parseModFilename(filename: string): ParsedModFilename {
  let stem = filename
    .replace(/(?:\.disabled)+$/i, "")
    .replace(/\.jar$/i, "")
    .trim();

  let mcVersion: string | null = null;
  const mcMatch = stem.match(/(?:\+|[-_])mc(\d+\.\d+(?:\.\d+)?)/i);
  if (mcMatch) {
    mcVersion = mcMatch[1];
    stem = (
      stem.slice(0, mcMatch.index) +
      stem.slice((mcMatch.index ?? 0) + mcMatch[0].length)
    ).trim();
  }

  let version: string | null = null;
  const verMatch = stem.match(/[-_](v?\d+\.\d+(?:\.\d+)?(?:[-+_.a-zA-Z0-9]*)?)$/);
  if (verMatch && verMatch.index !== undefined) {
    version = cleanModVersion(verMatch[1]);
    stem = stem.slice(0, verMatch.index).trim();
  }

  // Fallback check: sometimes MC version appears after '+' in the version string (e.g. 0.104.0+1.21.1)
  if (!mcVersion && version) {
    const plusMc = version.match(/\+(\d+\.\d+(?:\.\d+)?)/);
    if (plusMc) {
      mcVersion = plusMc[1];
    }
  }

  stem = stem.replace(/(?:[-_](?:fabric|quilt|neoforge|forge))+$/i, "");

  const words = stem
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map(formatModWord);

  const displayName = words.length > 0 ? words.join(" ") : filename;

  return {
    displayName,
    version,
    mcVersion,
  };
}

export function getModMcVersion(mod: InstalledMod): string | null {
  const parsed = parseModFilename(mod.filename);
  if (parsed.mcVersion) return parsed.mcVersion;
  if (mod.version) {
    const m = mod.version.match(/(?:^|\+|[-_])mc(\d+\.\d+(?:\.\d+)?)/i);
    if (m) return m[1];
  }
  return null;
}

export function getModDisplay(mod: InstalledMod): ModDisplayInfo {
  const parsed = parseModFilename(mod.filename);
  const name =
    mod.name && mod.name.trim().length > 0 ? mod.name.trim() : parsed.displayName;
  const rawVersion =
    mod.version && mod.version.trim().length > 0 ? mod.version.trim() : parsed.version;
  const version = rawVersion ? cleanModVersion(rawVersion) : null;
  return {
    name,
    version,
    mcVersion: getModMcVersion(mod),
  };
}

export function getModCompatWarning(
  mod: InstalledMod,
  instanceMcVersion: string,
): string | null {
  const mcVersion = getModMcVersion(mod);
  if (!mcVersion) return null;
  if (mcVersion !== instanceMcVersion) {
    return `Built for ${mcVersion}`;
  }
  return null;
}
