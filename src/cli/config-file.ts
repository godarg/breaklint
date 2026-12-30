import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, sep } from "node:path";

import { shownPath } from "../api/output-path.ts";
import { UsageError } from "../config/resolve.ts";
import { configFileRecord, discoverConfigFile } from "../config/discover.ts";
import type { ConfigFileRecord } from "../config/discover.ts";

/** The file name the CLI looks for when no --config is given. */
export const DEFAULT_CONFIG_FILE = "breaklint.config.json";

/**
 * The configuration file the CLI reads, parsed but not yet validated. `--config <file>` must exist.
 * Without it, the nearest `breaklint.config.json` from the working directory up to the repository
 * root (the first directory containing `.git`) or the filesystem root is used — see
 * `src/config/discover.ts`. Either way the file is parsed here and validated by the contract, so a
 * broken discovered file is exit 2 exactly like a named one. Shared by the check and
 * `breaklint doctor`, so both discover the same file. `cwd` is the working directory both the
 * search and a relative `--config` start from (`runDoctorChecks` passes its `cwd` option). `path` is the file read;
 * `record.path` is what a report may show of it.
 */
export function loadConfigFile(path: string | undefined, cwd: string = process.cwd()): { value: unknown; record: ConfigFileRecord; path: string } | undefined {
  // A named file is resolved as the file system resolves it, as 0.11.1 read it: `link/../x` goes
  // up from the link's target. `shownPath` keeps the caller's spelling unless that names another
  // file, so the record names the file actually read. A relative path is joined to `cwd` by
  // concatenation, not `resolve()`, which would normalise that `..` lexically first.
  const named = path === undefined || isAbsolute(path) ? path : `${cwd}${sep}${path}`;
  // Asked of the spelling: `shownPath` resolves `absent/../x` to the `x` a writer would create.
  if (named !== undefined && !existsSync(named)) throw new UsageError(`--config ${path}: file not found.`);
  const candidate = named === undefined ? discoverConfigFile(cwd) : shownPath(named);
  if (candidate === null) return undefined;
  const record = configFileRecord(candidate, path === undefined ? "discovered" : "cli", cwd);
  const label = path ?? record.path;
  let text: string;
  try {
    text = readFileSync(candidate, "utf8");
  } catch (error) {
    throw new UsageError(`--config ${label}: cannot be read (${(error as NodeJS.ErrnoException).code ?? (error as Error).message}).`);
  }
  try {
    return { value: JSON.parse(text) as unknown, record, path: candidate };
  } catch (error) {
    throw new UsageError(`--config ${label}: not valid JSON (${(error as Error).message}).`);
  }
}
