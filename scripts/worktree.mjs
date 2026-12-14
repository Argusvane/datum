#!/usr/bin/env node
// Prepares a git worktree to build and test on its own, without a fresh `npm ci` in every unit.
//
//   node scripts/worktree.mjs <path> [<branch> [<base>]] [--from <checkout>] [--force]
//
// When <path> does not exist it is created with `git worktree add` (on <branch>, made from <base>,
// HEAD by default, when the branch does not exist yet). Then each unit's node_modules (the units of
// scripts/setup.mjs) is copied from an installed checkout, the main worktree unless --from names
// another, and each unit's after-install step runs (pdf-kernel's program build).
//
// Why a copy and not a symlink: the `file:` dependencies (`@argusvane/*`) are relative symlinks inside
// node_modules. Symlinking a unit's whole node_modules, or its third-party folders one by one, resolves
// through the other checkout, so the tests import that checkout's engine and packages, and a bundle names
// that checkout's absolute paths (the conformance suite's pack test fails on them). A copy keeps every
// path inside the worktree. The copy is a clone where the file system has them (APFS, Btrfs, XFS: copy on
// write, so it costs metadata, not disk) and a plain copy elsewhere; the caches under node_modules
// (.vite, .vitest-cache and the like) are left behind.
//
// A unit whose package-lock.json differs from the source checkout's gets `npm ci` instead; one the source
// never installed is left out (scripts/setup.mjs installs it). An existing node_modules is kept, unless --force, which replaces it (a symlink is
// replaced always: it is the setup this script exists to avoid). Last, every symlink in a copied
// node_modules is checked: one that resolves into the source checkout is re-pointed into the worktree,
// and the run fails if any `@argusvane/*` link, or any other link into a checkout, still resolves
// outside the worktree.
import { execFileSync, spawnSync } from "node:child_process";
import {
  constants,
  cpSync,
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { AFTER_INSTALL, npm, repo, units } from "./setup.mjs";

/** Top-level entries of a node_modules that are caches, not installed packages. */
const CACHE = /^\.(?:cache|vite|vite-temp|vitest|vitest-cache)$/;

const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** The main worktree of the repository `cwd` belongs to: the first entry `git worktree list` prints. */
const mainWorktree = (cwd) =>
  git(cwd, ["worktree", "list", "--porcelain"])
    .split("\n")[0]
    .replace(/^worktree /, "");

const inside = (path, folder) => path === folder || path.startsWith(folder + sep);

/** Every symlink under `folder`, not following any. */
function symlinks(folder) {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isSymbolicLink()) found.push(path);
      else if (entry.isDirectory()) walk(path);
    }
  };
  walk(folder);
  return found;
}

/** Copies `from` to `to`: clones where the file system can, symlinks kept as they are written (relative ones stay relative). */
function copyModules(from, to) {
  cpSync(from, to, {
    recursive: true,
    verbatimSymlinks: true,
    mode: constants.COPYFILE_FICLONE,
    filter: (source) => !(dirname(source) === from && CACHE.test(source.slice(from.length + 1)))
  });
}

/**
 * Re-points the links under `modules` that resolve into `source` (absolute ones, or a relative one that
 * climbs out of the worktree) at the same path in `worktree`, and returns the links that still resolve
 * outside it: every `@argusvane/*` one, and any other into a checkout of the repository. A link whose
 * counterpart is the link itself (a node_modules kept from linking the source's folders one by one) is
 * left as it is and reported.
 */
export function relink(modules, source, worktree) {
  const problems = [];
  for (const link of symlinks(modules)) {
    const written = readlinkSync(link);
    const target = resolve(dirname(link), written);
    if (inside(target, source) && !inside(target, worktree)) {
      const moved = join(worktree, relative(source, target));
      if (moved !== link) {
        unlinkSync(link);
        symlinkSync(isAbsolute(written) ? moved : relative(dirname(link), moved), link);
      }
    }
    const scoped = relative(modules, link).split(sep);
    let real;
    try {
      real = realpathSync(link);
    } catch {
      if (scoped[0] === "@argusvane") problems.push(`${link} is a broken link (${written})`);
      continue;
    }
    if (!inside(real, worktree) && (scoped[0] === "@argusvane" || inside(real, source)))
      problems.push(`${link} resolves to ${real}, outside the worktree`);
  }
  return problems;
}

/** The worktree at `path`, created with `git worktree add` first when it does not exist. */
function ensureWorktree(path, branch, base) {
  if (existsSync(path)) {
    if (branch)
      console.log(
        `worktree: ${path} exists; preparing it as it is (on ${git(path, ["rev-parse", "--abbrev-ref", "HEAD"])}).`
      );
    return;
  }
  const exists =
    branch &&
    spawnSync("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: repo }).status === 0;
  const args = ["worktree", "add", path];
  if (branch && exists) args.push(branch);
  else if (branch) {
    args.splice(2, 0, "-b", branch);
    args.push(base ?? "HEAD");
  } else if (base) args.push(base);
  console.log(`worktree: git ${args.join(" ")}`);
  execFileSync("git", args, { cwd: repo, stdio: "inherit" });
}

export function main(argv) {
  const flags = new Set(argv.filter((arg) => arg.startsWith("--") && arg !== "--from"));
  const fromAt = argv.indexOf("--from");
  const from = fromAt >= 0 ? argv[fromAt + 1] : undefined;
  const positional = argv.filter((arg, i) => !arg.startsWith("--") && !(fromAt >= 0 && i === fromAt + 1));
  const unknown = [...flags].filter((flag) => flag !== "--force");
  if (positional.length < 1 || positional.length > 3 || unknown.length > 0 || (fromAt >= 0 && !from)) {
    console.error("usage: node scripts/worktree.mjs <path> [<branch> [<base>]] [--from <checkout>] [--force]");
    return 2;
  }
  const [path, branch, base] = positional;
  ensureWorktree(resolve(path), branch, base);
  const worktree = realpathSync(resolve(path));
  const source = realpathSync(from ? resolve(from) : mainWorktree(worktree));
  if (source === worktree) {
    console.error(`worktree: ${worktree} is the checkout the modules would come from; name another with --from.`);
    return 2;
  }
  const common = (cwd) => realpathSync(resolve(cwd, git(cwd, ["rev-parse", "--git-common-dir"])));
  if (common(worktree) !== common(source)) {
    console.error(`worktree: ${worktree} and ${source} are not checkouts of one repository.`);
    return 2;
  }

  const problems = [];
  for (const unit of units(worktree)) {
    const target = join(worktree, unit, "node_modules");
    const installed = join(source, unit, "node_modules");
    const lock = (root) =>
      existsSync(join(root, unit, "package-lock.json"))
        ? readFileSync(join(root, unit, "package-lock.json"))
        : undefined;
    const linked = existsSync(target) && lstatSync(target).isSymbolicLink();
    if (existsSync(target) && !linked && !flags.has("--force")) {
      console.log(`worktree: ${unit} keeps its node_modules (--force replaces it).`);
    } else if (!lock(worktree)) {
      continue;
    } else if (!existsSync(installed)) {
      if (linked) rmSync(target);
      console.log(
        `worktree: ${unit} is not installed in ${source}; \`node scripts/setup.mjs ${unit}\` in the worktree installs it.`
      );
    } else {
      rmSync(target, { recursive: true, force: true });
      if (lock(source)?.equals(lock(worktree))) {
        console.log(`worktree: ${unit}: copying node_modules from ${installed}`);
        copyModules(installed, target);
      } else {
        console.log(`worktree: ${unit}: npm ci (its package-lock.json differs from the source's)`);
        npm(unit, ["ci"], worktree);
      }
      if (AFTER_INSTALL[unit]) npm(unit, AFTER_INSTALL[unit], worktree);
    }
    if (existsSync(target)) problems.push(...relink(target, source, worktree));
  }
  if (problems.length > 0) {
    console.error(
      `worktree: ${problems.length} link(s) resolve outside ${worktree} (--force replaces a kept node_modules):\n  ${problems.join("\n  ")}`
    );
    return 1;
  }
  console.log(`worktree: ${worktree} is ready; every @argusvane/* link resolves inside it.`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
