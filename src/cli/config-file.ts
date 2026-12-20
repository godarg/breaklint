import { existsSync, readFileSync } from "node:fs";

import { UsageError } from "../config/resolve.ts";

/** The file name the CLI reads when no --config is given, relative to the working directory. */
export const DEFAULT_CONFIG_FILE = "breaklint.config.json";

/**
 * The configuration file the CLI reads, parsed but not yet validated: `--config <file>` when given
 * (missing is a usage error), otherwise ./breaklint.config.json when it exists, otherwise none.
 * Shared by the check and `breaklint doctor`, so both discover the same file.
 */
export function loadConfigFile(path: string | undefined): unknown | undefined {
  const candidate = path ?? DEFAULT_CONFIG_FILE;
  if (!existsSync(candidate)) {
    if (path) throw new UsageError(`--config ${path}: file not found.`);
    return undefined;
  }
  try {
    return JSON.parse(readFileSync(candidate, "utf8")) as unknown;
  } catch (error) {
    throw new UsageError(`--config ${candidate}: not valid JSON (${(error as Error).message}).`);
  }
}

