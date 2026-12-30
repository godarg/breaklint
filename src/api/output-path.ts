import { readdirSync, realpathSync, statSync, type Stats } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";

/**
 * The absolute path an output is written to, resolved the way the file system resolves it.
 *
 * `path.resolve()` normalises `..` lexically: `link/../report.json` becomes `./report.json`. The
 * file system follows `link` first and then goes up from where it points, so the same string names
 * a file beside the link's target. A collision check that asks the file system and a writer that
 * normalised lexically then look at two different files, and the write can replace an input the
 * check never saw. Every output path is therefore resolved here, once, and both use the result.
 *
 * `realpathSync.native` is the operating system's realpath(3). The JavaScript `realpathSync` calls
 * `path.resolve()` first and so repeats the lexical normalisation this function exists to avoid.
 *
 * An existing path resolves completely (every symlink, `..` after it). An absent leaf resolves its
 * parent directory and keeps its own name; an absent parent is left to the file system, unchanged,
 * because no `..` in it is normalised anywhere. A dangling symlink at the leaf stays the link.
 */
export function physicalPath(path: string): string {
  // Concatenated, not joined: `join` would normalise the `..` this function exists to keep.
  const absolute = isAbsolute(path) ? path : `${process.cwd()}${sep}${path}`;
  try {
    return realpathSync.native(absolute);
  } catch {
    // Absent leaf (or a dangling link): resolve where it would be created.
  }
  try {
    return join(realpathSync.native(dirname(absolute)), basename(absolute));
  } catch {
    return absolute;
  }
}

/**
 * The absolute path to show for an output: the caller's spelling made absolute, unless that
 * spelling names a different file than the one `physicalPath()` resolves (only a `..` after a
 * symlink does), in which case the physical path. Confirmation lines use it, so a CI log names the
 * written file whatever the working directory of the step was. The CLI prints it through `out.ts`,
 * which redacts the home directory like every message: a target under `$HOME` (on GitHub-hosted
 * runners, the workspace) is confirmed as `~/…`.
 */
export function shownPath(path: string): string {
  const physical = physicalPath(path);
  const lexical = resolve(path);
  return physicalPath(lexical) === physical ? lexical : physical;
}

/**
 * Why `outDir` cannot take a new bundle, or null when it does not exist yet or is empty.
 *
 * A bundle directory holds one bundle. Writing into a used one leaves files of the earlier run
 * beside the new ones, among them a comparison.json that belongs to a different report, and
 * replaces a report.html that may not be breaklint's. The CLI always asks; `writeReportBundle()`
 * asks with `overwrite: false`.
 */
export function newOrEmptyDirectoryProblem(outDir: string): string | null {
  // writeReportBundle() writes to physicalPath(outDir); the check reads the same directory.
  const directory = physicalPath(outDir);
  let stat: Stats;
  try {
    stat = statSync(directory);
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return null;
    throw error;
  }
  if (!stat.isDirectory()) return `${outDir} exists and is not a directory.`;
  return readdirSync(directory).length === 0 ? null : `${outDir} is not empty. Choose a new directory or empty this one.`;
}
