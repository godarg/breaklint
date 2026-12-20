/**
 * Configuration discovery walks the PHYSICAL ancestors of the working directory: the directories a
 * process started there sees as its parents (`process.cwd()` is physical). Walking the caller's
 * spelling of a symlinked directory found the configuration beside the link instead.
 */

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { after, describe, it } from "node:test";

import { CONFIG_FILE_NAME, configFileRecord, discoverConfigFile } from "../../src/config/discover.ts";

describe("configuration discovery from a symlinked working directory", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "breaklint-discover-")));
  after(() => rmSync(root, { recursive: true, force: true }));

  it("finds the configuration of the linked directory's repository, not the one beside the link", () => {
    // /root/outer/alias -> /root/repo/sub; a configuration in /root/outer and in /root/repo.
    const repo = join(root, "repo");
    mkdirSync(join(repo, "sub"), { recursive: true });
    mkdirSync(join(repo, ".git"));
    writeFileSync(join(repo, CONFIG_FILE_NAME), "{}");
    const outer = join(root, "outer");
    mkdirSync(outer);
    writeFileSync(join(outer, CONFIG_FILE_NAME), "{}");
    const alias = join(outer, "alias");
    symlinkSync(join(repo, "sub"), alias, "dir");
    // Red before: the walk went from /root/outer/alias to /root/outer and took its file.
    const found = discoverConfigFile(alias);
    assert.equal(found, join(repo, CONFIG_FILE_NAME));
    // Recorded in the safe relative spelling, not reduced to the file name.
    assert.deepEqual(configFileRecord(found!, "discovered", alias), { path: `../${CONFIG_FILE_NAME}`, origin: "discovered" });
  });

  it("follows the link before a `..` in the working directory, not the spelling around it", () => {
    // /root/far/link -> /root/near/repo2/sub/deeper; /root/far/link/.. is /root/near/repo2/sub
    // physically and /root/far lexically. A configuration in /root/far and in /root/near/repo2.
    const repo = join(root, "near", "repo2");
    mkdirSync(join(repo, "sub", "deeper"), { recursive: true });
    mkdirSync(join(repo, ".git"));
    writeFileSync(join(repo, CONFIG_FILE_NAME), "{}");
    const far = join(root, "far");
    mkdirSync(far);
    writeFileSync(join(far, CONFIG_FILE_NAME), "{}");
    symlinkSync(join(repo, "sub", "deeper"), join(far, "link"), "dir");
    // Red before: resolve() folded link/.. into /root/far and the walk took the file there.
    assert.equal(discoverConfigFile(`${join(far, "link")}/..`), join(repo, CONFIG_FILE_NAME));
    // A relative working directory is still read against the process's own working directory.
    assert.equal(discoverConfigFile(relative(process.cwd(), join(far, "link"))), join(repo, CONFIG_FILE_NAME));
  });
});
