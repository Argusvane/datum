import { compareVersions, normalizeVersion } from "./versioning.js";

/**
 * Normalized version range. A deliberate subset of npm semver:
 * exact, `^`, `~`, comparators (`>= > <= <`), `x` wildcards, and `*`.
 */
export interface VersionRange {
  exact?: string;
  min?: string;
  minExclusive?: boolean;
  max?: string;
  maxInclusive?: boolean;
}

function padVersion(version: string): string {
  const parts = normalizeVersion(version);
  while (parts.length < 3) {
    parts.push(0);
  }
  return parts.slice(0, 3).join(".");
}

function nextMajor(version: string): string {
  const [major = 0] = normalizeVersion(version);
  return `${major + 1}.0.0`;
}

function nextMinor(version: string): string {
  const [major = 0, minor = 0] = normalizeVersion(version);
  return `${major}.${minor + 1}.0`;
}

function nextPatch(version: string): string {
  const [major = 0, minor = 0, patch = 0] = normalizeVersion(version);
  return `${major}.${minor}.${patch + 1}`;
}

function caretUpperBound(version: string): string {
  const [major = 0, minor = 0] = normalizeVersion(version);
  if (major > 0) {
    return nextMajor(version);
  }
  if (minor > 0) {
    return nextMinor(version);
  }
  return nextPatch(version);
}

/**
 * A version as a range writes it: one to three dotted numbers, `x` or `*` standing for any after
 * the first, then an optional prerelease or build tag (read as the release it tags).
 */
const RANGE_VERSION = /^\d+(?:\.(?:\d+|x|\*)){0,2}(?:-[0-9a-z.-]+)?(?:\+[0-9a-z.-]+)?$/i;

/** {@link padVersion} of a range's version, which throws where it is not one. */
function rangeVersion(raw: string, spec: string): string {
  if (!RANGE_VERSION.test(raw)) {
    throw new Error(`Malformed version range "${spec}": "${raw}" is not a version`);
  }
  return padVersion(raw);
}

/** One comparator of a spec: `^1.2.0`, `>=1.0.0`, `1.x`, `*`, a bare version. */
function parseComparator(trimmed: string, spec: string): VersionRange {
  if (trimmed === "" || /^[x*]$/i.test(trimmed)) {
    return {};
  }

  if (trimmed.startsWith("^")) {
    const base = rangeVersion(trimmed.slice(1), spec);
    return { min: base, max: caretUpperBound(base), maxInclusive: false };
  }

  if (trimmed.startsWith("~")) {
    const raw = trimmed.slice(1);
    const base = rangeVersion(raw, spec);
    const segments = raw.split(".").length;
    // ~1.2.3 and ~1.2 -> < next minor;  ~1 -> < next major
    const max = segments >= 2 ? nextMinor(base) : nextMajor(base);
    return { min: base, max, maxInclusive: false };
  }

  if (trimmed.startsWith(">=")) {
    return { min: rangeVersion(trimmed.slice(2), spec) };
  }
  if (trimmed.startsWith(">")) {
    return { min: rangeVersion(trimmed.slice(1), spec), minExclusive: true };
  }
  if (trimmed.startsWith("<=")) {
    return { max: rangeVersion(trimmed.slice(2), spec), maxInclusive: true };
  }
  if (trimmed.startsWith("<")) {
    return { max: rangeVersion(trimmed.slice(1), spec), maxInclusive: false };
  }

  // Wildcards: 1.x / 1.2.x / 1.* / 1.2.*
  const wildcardMatch = trimmed.match(/^(\d+)(?:\.(\d+))?\.(?:x|\*)$/i);
  if (wildcardMatch) {
    const major = Number(wildcardMatch[1]);
    const minor = wildcardMatch[2] === undefined ? undefined : Number(wildcardMatch[2]);
    if (minor === undefined) {
      return { min: `${major}.0.0`, max: `${major + 1}.0.0`, maxInclusive: false };
    }
    return { min: `${major}.${minor}.0`, max: `${major}.${minor + 1}.0`, maxInclusive: false };
  }

  return { exact: rangeVersion(trimmed, spec) };
}

/** An exact version as the bounds it stands for, so it can meet another comparator's. */
function asBounds(range: VersionRange): VersionRange {
  return range.exact !== undefined ? { min: range.exact, max: range.exact, maxInclusive: true } : range;
}

/** The versions both ranges hold: the higher lower bound and the lower upper bound. */
function intersect(left: VersionRange, right: VersionRange): VersionRange {
  const a = asBounds(left);
  const b = asBounds(right);
  const out: VersionRange = {};
  const minFromB =
    b.min !== undefined &&
    (a.min === undefined ||
      compareVersions(b.min, a.min) > 0 ||
      (compareVersions(b.min, a.min) === 0 && b.minExclusive));
  const min = minFromB ? b : a;
  if (min.min !== undefined) {
    out.min = min.min;
    if (min.minExclusive) {
      out.minExclusive = true;
    }
  }
  const maxFromB =
    b.max !== undefined &&
    (a.max === undefined ||
      compareVersions(b.max, a.max) < 0 ||
      (compareVersions(b.max, a.max) === 0 && b.maxInclusive !== true));
  const max = maxFromB ? b : a;
  if (max.max !== undefined) {
    out.max = max.max;
    out.maxInclusive = max.maxInclusive === true;
  }
  return out;
}

/**
 * A spec as a range. A space-separated spec is the AND of its comparators (`>=1.0.0 <2.0.0`); an
 * operator may stand apart from its version (`>= 1.0.0`). Throws for a version that is not dotted
 * numbers (`banana`, `1.0.0 || 2.0.0`), so a manifest's malformed spec is refused.
 */
export function parseVersionRange(spec: string): VersionRange {
  const parts = spec
    .trim()
    .replace(/([<>]=?|[~^])\s+/g, "$1")
    .split(/\s+/);
  if (parts.length === 1) {
    return parseComparator(parts[0] ?? "", spec);
  }
  return parts.map((part) => parseComparator(part, spec)).reduce(intersect, {});
}

export function satisfies(version: string, spec: string | VersionRange): boolean {
  const range = typeof spec === "string" ? parseVersionRange(spec) : spec;
  const target = padVersion(version);

  if (range.exact !== undefined) {
    return compareVersions(target, range.exact) === 0;
  }
  if (range.min !== undefined) {
    const cmp = compareVersions(target, range.min);
    if (range.minExclusive ? cmp <= 0 : cmp < 0) {
      return false;
    }
  }
  if (range.max !== undefined) {
    const cmp = compareVersions(target, range.max);
    if (range.maxInclusive ? cmp > 0 : cmp >= 0) {
      return false;
    }
  }
  return true;
}

/** Highest version from `versions` that satisfies `spec`, or undefined. */
export function maxSatisfying(versions: string[], spec: string | VersionRange): string | undefined {
  return [...versions]
    .filter((version) => satisfies(version, spec))
    .sort((a, b) => compareVersions(a, b))
    .pop();
}
