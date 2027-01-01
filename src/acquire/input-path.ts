import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

/**
 * The file an input path names. Resolved once, by the operating system: `path.resolve()` turns
 * `link/../x.html` into `./x.html`, while the system follows `link` first. The file name itself is
 * not resolved, so an input that is a symlink is still refused; a folder above it may be one.
 */
export function inputFile(path: string): string {
  return join(realpathSync.native(dirname(path)), basename(path));
}

/** Whether `path` is `folder` or lies below it. Whole components: `..notes.css` is an ordinary name. */
export function isInside(folder: string, path: string): boolean {
  const rel = relative(folder, path);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}
