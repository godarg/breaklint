/**
 * What to say about an input that is not a local HTML file: a web address, a `file:` address or a PDF.
 *
 * All three are plausible things to hand to a print checker, and "expected .html or .htm" answers
 * none of them. `null` leaves the input to the ordinary checks of `src/cli/index.ts`.
 */
import { extname } from "node:path";

function parsed(address: string): URL | null {
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

/** The path a `file:` address names, readable, unless decoding would put control characters on a terminal. */
function pathOf(url: URL): string {
  try {
    const path = decodeURIComponent(url.pathname);
    return /\p{Cc}/u.test(path) ? url.pathname : path;
  } catch {
    return url.pathname;
  }
}

export function describeUnsupportedInput(path: string): string | null {
  // An address pasted with a space in front is still one: as a missing file it would be printed whole.
  const address = path.trim();
  // Whatever follows the colon: "https:host" and "https:\\host" are web addresses to a browser as well.
  if (/^https?:/iu.test(address)) {
    // User info, query and fragment can carry a password or a token, and a CI log keeps what is
    // printed: only origin and path are shown, and nothing of an address that cannot be parsed.
    const url = parsed(address);
    const subject = url === null ? "this input" : `${url.origin}${url.pathname}`;
    return `${subject} is a web address. breaklint checks local HTML files: save or generate the page and pass the .html file. ` +
      "For a page open in a browser use checkPage (docs/screen-checks.md).";
  }
  if (/^file:\//iu.test(address)) {
    const url = parsed(address);
    return `pass a path, not a file: address${url === null ? "" : `: ${pathOf(url)}`}`;
  }
  if (extname(path).toLowerCase() === ".pdf") {
    return `${path} is a PDF. breaklint checks the HTML before it is printed and names the source line; pass the HTML file.`;
  }
  return null;
}
