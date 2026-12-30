import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));

describe("a checkout directory with a space in its name", () => {
  /**
   * The `pathname` of a URL built from `import.meta.url` keeps the percent-encoding: under
   * `my project/` it names `my%20project/`, which does not exist. Three live suites looked for Chrome's driver there
   * and failed in 5 ms with "install puppeteer-core", which it was. `fileURLToPath` decodes.
   */
  it("is not percent-encoded by any file path the code builds from its own URL", () => {
    const offenders: string[] = [];
    for (const root of ["src", "action", "tests", "tools", "examples"]) {
      for (const entry of readdirSync(join(REPO, root), { recursive: true, encoding: "utf8" })) {
        if (![".ts", ".mts", ".mjs", ".js"].includes(extname(entry)) || entry.includes("node_modules")) continue;
        const source = readFileSync(join(REPO, root, entry), "utf8");
        if (/import\.meta\.url\s*\)\s*\.pathname/u.test(source)) offenders.push(`${root}/${entry}`);
      }
    }
    assert.deepEqual(offenders, [], "use fileURLToPath(new URL(…, import.meta.url))");
  });
});
