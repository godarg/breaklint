/**
 * Where the configuration file comes from.
 *
 * `--config <file>` names it. Without that, the nearest `breaklint.config.json` wins: the search
 * starts in the working directory and walks up, one parent at a time, and stops at the first
 * directory that contains `.git` (file or directory, so worktrees and submodules count) or at
 * the filesystem root. The repository root is checked itself before the walk stops, so a file
 * there is found from any subdirectory; a file above the repository never leaks into it.
 *
 * Only the presence of the name is tested here. Reading, parsing and validation stay with the
 * caller, so a directory or an unreadable file under that name is an exit-2 usage error rather
 * than a silently skipped candidate.
 */

import { existsSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { physicalPath } from "../api/output-path.ts";

export const CONFIG_FILE_NAME = "breaklint.config.json";

export type ConfigFileOrigin = "cli" | "discovered";

/** The configuration file a run used, as the report records it. */
export interface ConfigFileRecord {
  /**
   * Relative to the working directory, with `/` separators. It never names a directory outside
   * the working directory: a path inside it, or a pure `../` chain to an ancestor's file (what
   * discovery finds), is kept; anything else (absolute, another drive, or `../other/dir/…`) is
   * reduced to the file name and `redacted` is set. Reports are uploaded as CI artifacts, and a
   * path such as `../../Users/<name>/…` would publish a home directory.
   */
  path: string;
  origin: ConfigFileOrigin;
  /** Present (true) when `path` was reduced to the file name. */
  redacted?: true;
}

/**
 * Absolute path of the nearest `breaklint.config.json`, or null when the walk found none. The walk
 * starts from the working directory resolved by the file system: its parents are the ones a process
 * started there sees (`process.cwd()` is physical). Walking the caller's spelling of a symlinked
 * directory went up beside the link and took a configuration from outside the repository. The file
 * is returned in that physical spelling; `configFileRecord` compares both spellings, so the report
 * still records it relative to the working directory.
 */
export function discoverConfigFile(cwd: string): string | null {
  // Not `resolve(cwd)` first: it folds a `..` after a symlink lexically (`/outer/alias/..` became
  // `/outer`, the directory beside the link). `physicalPath` resolves a relative `cwd` against
  // `process.cwd()` itself, without normalising it.
  let dir = physicalPath(cwd);
  for (;;) {
    const candidate = join(dir, CONFIG_FILE_NAME);
    if (existsSync(candidate)) return candidate;
    if (existsSync(join(dir, ".git"))) return null;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function configFileRecord(absolutePath: string, origin: ConfigFileOrigin, cwd: string): ConfigFileRecord {
  // Both sides are compared in the same spelling: lexically first (the caller's spelling, as
  // before), then both resolved by the file system. A file `shownPath` resolved physically
  // (`/private/var/…` on macOS) against a working directory spelled lexically (`/var/…`) otherwise
  // looks like a path outside the working directory and is reduced for nothing.
  const segments = shownSegments(resolve(cwd), resolve(absolutePath)) ?? shownSegments(physicalPath(cwd), physicalPath(absolutePath));
  if (segments === null) return { path: basename(absolutePath), origin, redacted: true };
  const path = segments.join("/");
  return { path: path === "" ? "." : path, origin };
}

/** The path from `from` to `to` in segments, or null when it names a directory outside `from`. */
function shownSegments(from: string, to: string): string[] | null {
  const relativePath = relative(from, to);
  const segments = relativePath.split(sep);
  // Inside the working directory, or only ".." before the file name: no outside directory named.
  const namesNoOutsideDirectory = segments[0] !== ".." || segments.slice(0, -1).every((segment) => segment === "..");
  return isAbsolute(relativePath) || !namesNoOutsideDirectory ? null : segments;
}
