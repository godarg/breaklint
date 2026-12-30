import { lstatSync, readdirSync, realpathSync, statSync, type Stats } from "node:fs";
import { dirname, isAbsolute, join, parse, resolve, sep } from "node:path";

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
 * An existing path resolves completely (every symlink, `..` after it). In any other path the
 * directories that exist resolve the same way, and the absent ones are taken as the directories the
 * writer creates: `new/../in.html` is `in.html`. Left unresolved, such a path names nothing while
 * the check looks at it, and an input once the writer has created `new`. A dangling symlink at the
 * leaf stays the link.
 *
 * Throws, with the file system's error code, when creating directories cannot make the path exist:
 * a file, a dangling link or an unreadable directory stands where a directory is needed. A path
 * returned for such a spelling would be normalised by the next `join()` into a file or directory
 * that exists and that no check has looked at.
 */
export function outputPath(path: string): string {
  const absolute = absoluteSpelling(path);
  try {
    // Asked first: macOS's realpath accepts `file/`, `file/.` and `file/../other`, which every
    // other call on the same path refuses with ENOTDIR.
    statSync(absolute);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return pathOnceCreated(absolute);
  }
  try {
    return realpathSync.native(absolute);
  } catch {
    return absolute; // It exists without a path of its own, such as /dev/stdout on a pipe.
  }
}

/** `outputPath()` for reading and showing: a path that cannot exist comes back as it was given. */
export function physicalPath(path: string): string {
  try {
    return outputPath(path);
  } catch {
    return absoluteSpelling(path);
  }
}

/** Concatenated, not joined: `join` would normalise the `..` these functions exist to keep. */
function absoluteSpelling(path: string): string {
  return isAbsolute(path) ? path : `${process.cwd()}${sep}${path}`;
}

function pathOnceCreated(absolute: string): string {
  const { root } = parse(absolute);
  const parts = absolute.slice(root.length).split(sep === "/" ? "/" : /[\\/]/u).filter((part) => part !== "" && part !== ".");
  let current = root;
  for (const [index, part] of parts.entries()) {
    if (part === "..") {
      // `current` is a resolved directory or one still to be created, so its parent is lexical.
      current = dirname(current);
      continue;
    }
    const next = join(current, part);
    const last = index === parts.length - 1;
    try {
      current = realpathSync.native(next);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      if (!last && lstatSync(next, { throwIfNoEntry: false })) {
        throw Object.assign(new Error(`ENOENT: ${next} is a link to a directory that does not exist`), { code: "ENOENT" });
      }
      current = next;
      continue;
    }
    if (!last && !statSync(current).isDirectory()) {
      throw Object.assign(new Error(`ENOTDIR: ${next} is not a directory`), { code: "ENOTDIR" });
    }
  }
  return current;
}

/**
 * The absolute path to show for an output: the caller's spelling made absolute, unless that
 * spelling names a different file than the one `outputPath()` resolves (only a `..` after a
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
 * asks with `overwrite: false` and passes the `directory` it resolved and will write to.
 */
export function newOrEmptyDirectoryProblem(outDir: string, directory: string = outputPath(outDir)): string | null {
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
