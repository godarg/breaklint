/**
 * The font witness joins two records of one request: the CSS rule, whose URL the browser writes
 * percent-encoded, and the resource inventory, which names the file. Without a browser.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { PageLike } from "../../src/acquire/browser.ts";
import type { ResourceRecord } from "../../src/core/types.ts";
import { measureCapturedFontIdentity, prepareCapturedFontIdentity } from "../../src/source/font-identity.ts";

const sha256 = "a".repeat(64);

async function identityOf(face: string, file: string) {
  const answers: Record<string, unknown> = {
    "DOM.getDocument": { root: { nodeId: 1 } }, "DOM.querySelectorAll": { nodeIds: [2] },
    "CSS.getPlatformFontsForNode": { fonts: [{ familyName: "Fixture", isCustomFont: true, glyphCount: 4 }] },
  };
  const page = {
    createCDPSession: async () => ({ send: async (method: string) => answers[method] ?? {}, detach: async () => {} }),
    evaluate: async () => [face],
  } as unknown as PageLike;
  await prepareCapturedFontIdentity(page);
  const resource = { resolvedUri: `artifact:/${file}`, outcome: "loaded", sha256 } as ResourceRecord;
  return measureCapturedFontIdentity(page, "<p>text</p>", [resource], [{ sha256, role: "asset" }]);
}

describe("the identity of a captured font file", () => {
  it("is found under the file's name, however the stylesheet writes it", async () => {
    for (const [face, file] of [["/font.ttf", "font.ttf"], ["/my%20font.ttf", "my font.ttf"], ["/gr%C3%B6%C3%9Fe/50%%20b.ttf", "größe/50% b.ttf"]] as const) {
      const identity = await identityOf(face, file);
      assert.equal(identity.status, "verified", `${face}: ${identity.diagnostic}`);
      assert.deepEqual(identity.fonts, [{ resource: `artifact:/${file}`, sha256 }]);
    }
  });

  it("is not that of another file", async () => {
    for (const [face, file] of [["/my%20font.ttf", "my%20font.ttf"], ["/a.ttf", "b.ttf"]] as const) {
      const identity = await identityOf(face, file);
      assert.deepEqual([identity.status, identity.diagnostic], ["unavailable", "source-inventory"], face);
    }
  });
});
