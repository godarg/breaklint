# Releasing breaklint

Releases are published by GitHub Actions from an annotated version tag. A laptop never runs
`npm publish`. The tag starts the proof; it is not accepted as proof by itself.

## Release contract

For a release `X.Y.Z`, all of the following must refer to the same commit and the same package
bytes:

1. annotated tag `vX.Y.Z`, whose commit is on `origin/main` (its tip at tagging time; `main` may
   move on before a rerun);
2. the successful `ci.yml` main push run queried by exactly that commit SHA;
3. the one tarball created by the release workflow;
4. both clean consumers, on Node 22.13 and Node 24;
5. npm `breaklint@X.Y.Z` and its `dist.integrity`;
6. the tarball and checksum files attached to the GitHub Release.

Any mismatch ends the workflow before or immediately after the outward action. A failed registry
verification is not called a successful release even if npm accepted the upload.

The public `v0.3.0` tag is a failed pre-publish attempt and must not be moved or reused. Run
`33317007301` stopped in both clean-consumer jobs before npm publication and before GitHub Release
creation because their real-document child process inherited the checkout CWD. Version 0.3.1 is the
published repair from this change set and binds the child CLI to the actual consumer CWD. Release
run `33320332110` completed the Node 22.13/24 consumer matrix, npm provenance verification and
GitHub Release creation on 2026-08-30.

Version 0.13.0 is a minor pre-1.0 release: the document report moves Report 6 → 7 and the measurement
snapshot Snapshot 8 → 9. `layoutSource` replaces `pagedjsVersion`, and both gain optional fields. Readers
accept Report 4, 5, 6 and 7. Readers accept Snapshot 5, 6, 7, 8 and 9. The agent context pack moves 2 → 3:
`whatWasNotMeasured[].ruleId` is null for a decline of the whole document. It was a string in every pack
since 0.6.0, and a stamp moves when the structure of its own artifact changes, however small the change.
Screen 2, comparison 1 and Configuration Contract 1 remain unchanged. `tests/unit/report7-migration.test.ts`
is the migration test of both stamps, and it requires a writer for every optional field they gain. Rules
change what they report on unchanged documents, and content that is missing from the PDF ends with exit 3 or 4;
`CHANGELOG.md` lists those changes. Advice and the HTML report changed, so report-surface sight review for
0.13.0 is required before tagging: the delegated-review tests stay red until a round binds 0.13.0.

<!-- docs-truth: historical -->

Version 0.12.1 is a patch release: no schema, rule, threshold or fingerprint changes. An `--out`
that would destroy a file the run depends on, and an Action `output-dir` holding files without the
Action's own record, now end with exit 2. Advice texts are review inputs, so report-surface sight
review for 0.12.1 is required before tagging: the delegated-review tests stay red until a round
binds 0.12.1.

Version 0.12.0 is a minor pre-1.0 release: the document report moves Report 5 → 6
(`summary.exitReasons` is new, `summary.gateTriggeredBy` is always set, the root `Report.evaluations`
copy is removed) and the measurement snapshot moves Snapshot 7 → 8 (per-fragment paint facts,
`BlockRecord.paint`). Readers accept Report 4, 5 and 6. Readers accept Snapshot 5, 6, 7 and 8; a stored
snapshot without paint facts declines `layout/empty-box-fragment` as `env/block-paint-unavailable`.
Screen 2, context pack 2, comparison 1 and Configuration Contract 1 remain unchanged. Rules also
change what they report on unchanged documents: 15 of 18 rules run by default, `locale` defaults to
`auto`, and overflow residue, unprinted text and inline badges are no longer judged; `CHANGELOG.md`
lists those changes. Report-surface sight review for 0.12.0 is required before tagging: the
delegated-review tests stay red until a round binds 0.12.0.

Version 0.11.0 is a minor pre-1.0 release: `PublicScreenReport` moves from Screen 1 → 2 (readers
accept Screen 1 and 2) to add CSS Color 4 alpha visibility, geometry-correct evaluation under
semi-transparent opacity / `filter` / `backdrop-filter`, stabilization drift details,
framework-agnostic build output receipts (output-receipt version 2 alongside legacy Next.js
version 1), full-page target coverage (`css-document-pixels`), `web/sibling-overlap`, `web/svg-text-overflows-viewport`,
opt-in `web/small-text` and `web/small-touch-target`, and `scope: "scenario" | "suite"` on named
screen exceptions. Print checks gain runtime-verified figure indexing for mutation-free scripted
documents, simple regular `colspan` table support, implicit `/favicon.ico` `204` handling,
verified post-PDF out-of-flow freeze tolerance, and `G-78` parity-blank page evidence binding.
Document Report 5 (readers accept Report 4 and 5), Snapshot 7 (readers accept Snapshot 5, 6 and 7),
context pack 2, comparison 1 and Configuration Contract 1 remain unchanged. The `puppeteer-core`
peer floor moves to `>=25.16.0 <26`. Report-surface sight review for 0.11.0 is required before
tagging.

Version 0.10.0 is a minor pre-1.0 change: it adds two optional table checks
and changes judgments on unchanged documents. Snapshot 7 adds table row/cell and printed-fragment
inventory. Readers accept Snapshot 5, 6 and 7; missing legacy inventory declines enabled checks.
Optional legacy named-anchor data cannot be assumed present in old figure inventories. Report 5
(readers accept Report 4 and 5), context pack 2, comparison 1 and Configuration Contract 1 remain
unchanged. Consumers must not manufacture complete inventories to migrate snapshots.

The candidate requires actual human feedback on its bound before/after examples before dependent
calibration and publication. This evaluation is separate from report-surface sight review; an AI
surface reviewer cannot supply Founder example labels. No global calibrated claim follows from a
small selected evaluation. The final record must name examples, selection, labels, adjustments,
validation data and any absence of an independent holdout.

0.9.0 was a minor pre-1.0 release because it adds checks and changes the measurement snapshot.
Snapshot 5 → 6 adds an optional authored figure/ID inventory and concrete image-body witnesses.
Legacy Snapshot 5 remains readable for the existing checks; requested figure checks count
an absent or incomplete inventory as declined and cannot produce a clean result from it. A
present malformed inventory is refused. Producers should emit 6 with their actual acquisition
status; they must not turn missing source data into a complete empty inventory. The hand-written
demo is migrated to 6 with its inventory explicitly incomplete. Report 5, context pack 2 and
Configuration Contract 1 are unchanged. Ledger 5 → 6 adds delegated AI receipts while preserving
all historical rounds; that ledger is release evidence, not a document report schema.

0.7.0 is a minor pre-1.0 release by the same test: the measurement snapshot changes structure, so
its stamp moves, Snapshot 4 → 5. It gains six required fields — `BlockRecord.display`,
`marginCopies`, `float`, `position`, `boundaryHyphen` and `TextLine.ownText` — and the engine
refuses, with exit 3, to judge a snapshot of any other stamp or one that lacks a field its stamp
requires; no reader accepts the previous stamp. The one stored snapshot the package ships,
`examples/demo-snapshot.json`, is migrated. The document report, the agent context pack, the
report comparison and Configuration Contract 1 keep their stamps. Rules also change what they
report on unchanged documents; `CHANGELOG.md` lists those changes first.

0.6.0 is a minor pre-1.0 release by the same test this document applied to 0.5.0: the canonical
document report changes structure, so its stamp moves. In 0.6.0 Report 4 becomes Report 5 with the
optional `Finding.remediation`, and the agent context pack becomes 2 with one new required key and three new
finding-card keys. Snapshot stays 4 and Configuration Contract 1 is untouched. Readers accept
Report 4 and 5, so a stored artefact does not have to be migrated — but an optional property does
not let a schema-aware consumer distinguish the two shapes, and that is what a version is for.

<!-- docs-truth: end -->

0.5.0 is a minor pre-1.0 release because live document output moves to Report 4 and Snapshot 4,
and the installed package gains public producer, screen, comparison and report-bundle APIs.
Configuration Contract 1 remains separate and unchanged. Consumers of Report 3 must migrate when
adopting 0.5.0;
source identity, declared provenance and verified original positions are separate fields.
0.5.0 introduced the screen report as its own version-1 contract, with no document-page semantics.

The clean consumers also run `tests/tools/installed-api-contract.mjs` with their own installed
package: ESM, Node require(ESM), strict TypeScript, a real existing Playwright page and canonical
report-bundle output. Renderer peers remain optional for screen-only consumers.

## One-time repository prerequisites

- A trusted publisher for `breaklint` on npmjs.com (package settings): GitHub Actions, owner
  `godarg`, repository `breaklint`, workflow file name `release.yml`, no environment. npm
  publishes through it with the job's OIDC identity token; the workflow holds no npm token.
- GitHub Actions allowed to request an OIDC identity token (`id-token: write` on the publish job).
- The default branch is `main`; `ci.yml` runs on every push to it.

The publish job configures no token: no repository secret, no `registry-url` in setup-node (it
would write an `.npmrc` that reads `NODE_AUTH_TOKEN`), `NODE_AUTH_TOKEN` unset in the publish
step, and an explicit `--registry=https://registry.npmjs.org`. Trusted publishing needs npm
11.5.1 or later, so that job pins npm (`NPM_VERSION`) and verifies the pin; the clean consumers
keep the npm their Node ships. `tests/tools/release-workflow-contract.mjs` fails on any token
configuration in `release.yml`.

## Before creating the tag

Complete preparation and review on a frozen candidate branch before merging its pull request.
For 0.10.0, actual human feedback on all ten bound examples is recorded in
`maintainers/evaluation-0.10.md`. Round 8 supplies fresh delegated AI surface sight evidence, separate
from those human labels. Preserve all
source, environment, artifact and pixel bindings, including historical failed attempts. The
0.9.0 completion record (kept outside this repository) is historical, not approval of the candidate.

1. **Prepare the candidate:** version all package/workflow references, head the changelog
   section `## X.Y.Z — TBD-at-tag` (the date is set in step 5), generate rule documentation and schema, and run the ordered local gates below. Run the
   packed consumers from foreign working directories on Node 22.13 and 24.
2. **Review the complete report matrix:** follow `maintainers/report-review.md`, *Review package*.
   A rostered human or the explicitly delegated AI reviewer must actually inspect every
   assigned PNG, tile and A4 page raster. Append one truthful new ledger round and update
   current review-state prose. A failed or incomplete review stops the release.
   From this step on, no file under `REVIEW_INPUT_ROOTS` may change; any such change requires
   a new render and review. Historical records remain unchanged.
3. **Freeze and obtain fresh independent acceptance:** commit the candidate and its review
   record, audit the declared scope and real gate evidence, and resolve every blocker/high.
   Then `npm run test:report-surfaces:local` must pass on the exact input binding.
4. **Push and merge the pull request after green CI.** The merge must preserve the candidate's
   reviewed inputs.
5. **Date the changelog in its own commit on `main`:** replace `TBD-at-tag` with the release
   date (`## X.Y.Z — YYYY-MM-DD`) and change nothing else; `CHANGELOG.md` is not a review input.
   Push it to `main`, query `ci.yml` on exactly that commit and verify success.
6. **Push a new annotated tag `vX.Y.Z` matching the approved version on that dated commit, and on
   no other.** The workflow publishes and verifies
   registry integrity, provenance and release assets. Measure those service results before
   recording publication or updating consumers and the live website.

A future release without explicit AI delegation requires a rostered human sight review.
Changing package files, source or any other bound input after review invalidates that review.
The ledger records review evidence; it is not provider authentication or proof of perception.

### The local gate

Run from a clean checkout on Node 24 with all live prerequisites present — Chrome, poppler's
`pdftoppm`, python3 with `fontTools`, gitleaks 8.30.1 on `PATH` and network access — in this order,
which is the order `.github/workflows/ci.yml` runs them in (`tests/unit/workflow-gates.test.ts` fails
when the `npm run` steps below leave out or reorder one of CI's):

```bash
npm ci --no-audit --no-fund
npm run test:secrets
npm run test:release-tag
node tests/tools/registry-provenance-contract.mjs --self-test
npm run test:advisories
node tools/make-mark-font.mjs --check
npm run typecheck
npm run schema:check
npm run docs:rules:check
npm test
npm run test:mutants
npm run test:licenses
BREAKLINT_LIVE_REPORT=.tmp/live-report.json BREAKLINT_LIVE_SUMMARY=.tmp/live-summary.json npm run test:live
npm run test:documented-figures
npm run build
npm run test:real-document
npm run test:report-surfaces:technical
npm run test:report-surface-mutants
npm run selfcheck
```

`npm run build` comes before `test:real-document` because that gate runs `dist/cli/index.js`: in
the other order a clean checkout fails, and a used one tests a stale build. The registry-provenance
self-test runs in the release workflow rather than in `ci.yml`.

Then check the packed package the way CI does, because none of the commands above sees it:

```bash
repo=$PWD
tgz=$(npm pack --silent)
consumer=$(mktemp -d) && cd "$consumer" && npm init -y > /dev/null
npm i "$repo/$tgz" --no-audit --no-fund
npx breaklint --version                                  # prints the package.json version
npx breaklint --demo > demo.out; echo "exit $?"          # exit 1
node "$repo/tests/tools/readme-demo-contract.mjs" --consumer .
node "$repo/tests/tools/docs-truth.mjs" --package node_modules/breaklint --pending "$repo/tests/tools/docs-truth-pending.jsonl" --maintainers "$repo/maintainers"
node "$repo/tests/tools/installed-config-contract.mjs"
npm i --no-audit --no-fund --save-exact pagedjs@0.4.3 pdfjs-dist@6.2.108 puppeteer-core@25.16.0
node "$repo/tests/tools/real-document-gate.mjs" --cli "$PWD/node_modules/breaklint/dist/cli/index.js" --cwd "$PWD"
cd "$repo"
```

Two of these need the tap and summary files the runs before them write, and are therefore easy to
skip in a hand-built chain: `test:documented-figures` reads `.tmp/unit.tap`, `.tmp/test.tap` and
the two `.tmp/live-*.json` files, so it only says anything after `npm test` and `test:live` have
both run. On 2026-09-18 a local chain omitted it and CI caught the drift instead — the gate worked,
the chain did not. And when a step in such a chain is piped (`npm test | tail`), `$?` is the exit
code of `tail`: read every return value directly after its command.

The technical surface gate reconstructs and verifies every current cell without claiming a sight
review. `npm run test:report-surfaces:local` is the separate exact-environment sight gate. It stays
red when the bound inputs changed and no authorized reviewer reviewed the new artifacts; never
refresh its ledger as release ceremony. A real later review is a new round with its actual
reviewers, date and outcome — `pass` or `fail`. A passing latest round must cover every cell and
bind the current input fingerprint, declared environment, rendered artifacts, screen RGBA hashes
and complete physical inventory. `assessRosterGate` passes only the rostered reviewer handles `@Brand`, `@Neo` or
`@Founder`. A handle is a role in the maintainer's workflow, which an agent may operate; a pass under
it is not evidence that a person reviewed. An ordinary `agent` entry never passes a cell.

Ledger schema 6 additionally permits `kind: "delegated-ai"` for a sight review explicitly
delegated by the Founder for that release. The round carries `founder: "@Founder"`, the date,
a concrete stable release version (for example `release: "0.10.0"`) and `revoked: false`.
Rounds 1–9 also carry the verbatim session quote (`sessionQuote`) and stay as recorded. From
round 10 on, the public ledger carries no quote: `sessionQuoteSha256` is the SHA-256 of the
verbatim quote and `statement` is exactly `release-specific delegation recorded`; a round 10 or
later with a `sessionQuote`, another statement or no hash is refused. A version field records the scope of the actual session authorization;
it cannot grant authorization. The strict sight gate requires the latest delegated round's
release to equal `package.json.version` in the bound review-input root. Historical 0.9.0
rounds keep their original delegation and bytes; their votes do not approve a later release.
This version-specific validation uses the existing schema-6 fields without a schema migration.
The reviewer must have a
handle outside the roster, a recorded nonUNKNOWN `actual_model`, prompt/output SHA-256 hashes, and a native
receipt with path, SHA-256 and exact image count. Rounds 1–9 committed their full native receipts
under `tests/golden/report-surfaces/`; those files stay byte-identical to their ledger hashes, and no
other receipt file may be added there. From round 10 on, the receipt itself (session telemetry)
stays in the maintainers' evidence store outside this repository, and the ledger binds it as
`maintainer-evidence:<relative path>` with its SHA-256 and image count. Its closed `receivedImages` entries contain
exact `{path, sha256}` pairs for **every assigned full screen PNG, every screen tile and every A4
page PNG**. PDF cells are judged through their complete matching raster sets; the receipt cannot
substitute a PDF filename for unseen pages. Missing, extra, duplicate or differently hashed images
refuse the gate. The release operator must extract these bindings from actual native image-read results; a
planned call or a model's self-reported image count is insufficient. Strict local status reports
`delegatedAI` for this path and never calls it a rostered pass. Migrating the schema stamp preserves
every prior round and does not upgrade any old agent entry or invent a new review.
<!-- rostered-reviewer-roles: @Brand, @Neo, @Founder -->
The roster check proves only that a rostered handle was written into the ledger; it does not
authenticate a person. Delegated AI model, receipt and image fields likewise bind the recorded
review to the manifest; the gate does not authenticate a provider identity or independently prove
image perception. Who stands behind a rostered handle rests on repository access control
and on reviewing the ledger diff before it merges — check who committed it and that the round's
cells name the artifacts actually rendered — not on this gate.

Until the 2026-09-18 review the ledger was bound only to the 0.2.3 input fingerprint from
2026-08-29. It was therefore red for 0.3.0, 0.3.1, 0.4.0 and 0.5.0 without anyone noticing,
because CI runs the technical mode, which skips the comparison by design. A gate nobody reads is a
gate that rots.

**For 0.6.0 the review was actually carried out, on 2026-09-18, and it did not pass.** Two reviewers
looked at the current surfaces — the rendered screens across four report states, two themes and
three viewports, and all four A4 PDFs — and returned **FAIL** with one blocker, three high and four
medium findings. Nothing they found is caused by 0.6.0; it is the first honest inventory of a
surface that had gone four releases unexamined. The headline items: three of the four PDFs contain
pages filled to 29–45 %, the printed clean state loses its findings section and its footer
entirely, printed pages 2 onwards carry no page number or running head, the display and body font
stacks collapse to the same family on a Linux CI container, and six of the thirty-two cells — the
mobile screens — are rendered as single 390 x 15 000 px strips that no reviewer can actually judge.

The ledger was therefore **not** rebound. Binding it would have recorded a review outcome that did
not happen, which is the one thing this gate exists to prevent. The ledger format of the time
(schema 4) could not hold a failed review at all; since schema 5 the 2026-09-18 FAIL is round 2 of
the ledger itself, marked as a historical reconstruction from this record and carrying only what is
stated here — date, outcome, scope, finding counts and headline findings, with no reviewer handle,
per-cell outcome or binding invented after the fact (see `maintainers/report-review.md`).

**That leaves 0.6.0 in a third state this document did not provide for, and the decision to ship in
it was taken deliberately.** The release plan for this version pre-registered exactly two
acceptable endings for this gate — green, or struck from this document — and said in as many words
that a third is not a result. 0.6.0 ended in the third: red, reviewed, neither bound nor struck.
Decided by @Neo under the owner's delegation of 2026-09-18, on the ground that striking a gate in
the same run in which it produced eight findings would remove the one assertion that had just
proved its worth. It is recorded here as an override of a stop condition, not as a variant of
meeting it.

For 0.6.0 `npm run test:report-surfaces` stayed red — but red with a date, two reviewers (whose
handles this record does not name, so the ledger records them as `not-recorded`), an enumerated
finding list and an owner, instead of red and unread. The findings and their addressees were
carried in that release's follow-up register.

<!-- review-state -->
The following describes historical 0.9.0 evidence; it is not acceptance of the changed candidate
surfaces. For 0.9.0 the record is round 6: four fresh Claude Opus reviews (actual model
`claude-opus-5-5`) passed all 32 cells on the source after the platform inventory correction,
under the Founder's release-specific AI delegation of 2026-10-04 and targeted-completion
instruction of 2026-10-07. Native receipts bind 222 image reads (24 full screens, 168 viewport
tiles and 30 A4 page rasters); the four PDF cells were judged through every matching raster.
This is AI sight review, not human review. One medium and eighteen low findings have explicit
accepted-risk or follow-up dispositions: split-card frames, identifier wrapping, print disclosure,
ratio wording and short-list continuations remain documented presentation costs. Full desktop
captures were downscaled; fine-text judgement rests on tablet/mobile tiles and A4 evidence.
This local sight review does not establish Ubuntu visual review. The separate Linux technical
diagnostic measured LiberationSerif, LiberationSans and DejaVuSansMono resolution and 3/8/9/9
A4 pages versus macOS 3/9/9/9. JSON remains canonical.

The Founder stated on 2026-10-04: “by the mandate in §0 the Founder delegates the sight review
that docs/releasing.md reserves for a human to this multi-model review.” The targeted 2026-10-07
instruction removes mandatory extra model rounds. Round 6 names the actual AI model and exact
received images; it claims no human look. The original failed private criterion review is retained,
and only its affected state was rejudged against the existing trust-label contract in round 5.
Round 6 is a fresh review after the measured platform inventory correction; historical rounds
1–5 remain unchanged. No failing technical check was waived.

The green real-document gate reads the rights/privacy-reviewed corpus manifest and binds exact
artifact hashes, source evidence, page/rule counts and the positive independent geometry-oracle
sample. Its one-time red condition is preserved in
`maintainers/validation/real-document-red-control-v0.2.3.json`; it was produced by installing the signed
registry package and running
`BREAKLINT_023_CLI=<0.2.3-package>/dist/cli/index.js npm run test:real-document:red-control` against
the exact same third-party bytes. It is historical evidence, not a network-dependent release step.

The pagination-residue record is the negative half of the same property: six real documents that
must NOT measure, and must say why — which elements a paginator left in an overflow column, on which
pages, and by how far. Their bytes are **not in this repository**: they are chapters of a paid
product, 27 492 of that bundle's 69 017 words, and this repository is public and MIT. What is public
is a hash-only record in the shape `maintainers/validation/corpus-contract-v1.md` defines for
`private_nonredistributable` material.

**That record is historical, and it is not a release step.** Re-measured on 2026-09-18, five of the
six documents and the shared stylesheet no longer exist at their recorded digests, so the private
half cannot be run by anybody. `npm run test:pagination-residue` therefore prints `NO CLAIM`, reads
none of the six documents — with or without `BREAKLINT_RESIDUE_CORPUS_ROOT` — and exits 0; what it
can still fail on is the internal consistency of its own manifest. It was a CI and release-workflow
step until that became clear, and a step that exits 0 having read zero documents is a green light
over nothing, so both steps were retired. `tests/unit/workflow-gates.test.ts` fails if either
workflow runs it again while it reads nothing. The script remains as a local check of the record.
The class itself is held in CI by the public `tests/fixtures/fragmentainer-residue.html` in the live
suite, which was reduced from one of the six and carries no product text. Re-admitting the corpus
against current bytes is a fresh admission with its own rights and privacy review.

The red control, `npm run test:pagination-residue:red-control`, builds the parent of the commit that
introduced `src/measure/fragmentainer.ts`, asserts that each case it can run was already fatal
there and named no cause, and that the current build names it. It is a local check rather than a CI
step because it compiles a second tree. Without an artifact root it skips the corpus case by name
and refuses to pass with zero cases, so its green result is a statement about the public fixture
only.

### Before step 7, also verify

- `.github/workflows/release.yml` is pinned to this tag. The trigger is the literal
  `tags: ["vX.Y.Z"]`, not a wildcard — a wildcard would let any `v*` tag publish — and it is the
  only place the file names the version: every job derives `RELEASE_VERSION` and `PACKAGE_FILE`
  from the triggering tag with `tests/tools/release-workflow-contract.mjs --derive-env`. A stale
  pin is silent when it happens: a tag pushed while the workflow still names the previous version
  starts nothing at all — no run, no error, no notification, and the tag sits on the remote
  looking done. Measured on 2026-09-18: `v0.6.0` was pushed against a workflow still pinned to
  `v0.5.0`, nothing ran, and the tag had to be deleted and recreated. The pin is therefore no
  longer a manual check. `npm run test:release-tag` runs `release-workflow-contract.mjs --check`
  on every CI run and fails when the trigger, `package.json` and both root version fields of
  `package-lock.json` do not name one version, or when any other release literal is left in an
  executable line of the workflow. The release-prep commit moves the version, the lock and the pin
  together; a commit that moves only one of them fails on its pull request.
- `package.json`, both root version fields in `package-lock.json` and `CHANGELOG.md` name the same
  version. The changelog half is also checked, by `tests/tools/changelog-contract.mjs` in
  `npm run test:release-tag`: for a version with no tag yet, the first section must be
  `## X.Y.Z — YYYY-MM-DD` or exactly `## X.Y.Z — TBD-at-tag`, no `## Unreleased` section may
  remain, and `maintainers/status.md` must not call the version unreleased. At the tag commit — in the
  release workflow, because that commit is what npm serves — only a date is accepted: the
  published 0.6.0 tarball says `## 0.6.0 — unreleased`, and nothing checked it. A `TBD-at-tag`
  that reaches the tag stops the release workflow in its validation job, before anything is
  packed or published, with the instruction to date it (see Publishing). Between releases the
  same check requires a non-empty `## Unreleased` section naming every changed rule as soon as
  anything under `src/` differs from the last tag. It needs the tags: in a shallow clone without
  them it fails rather than passes;
- README, security policy, status and limitations make no future-tense success claim;
- `git diff --check` is clean;
- an independent verifier has no open Blocker/High finding;
- `npm run test:report-surfaces:local` passes on the commit to be tagged (step 2), and nothing under
  `REVIEW_INPUT_ROOTS` changed since the reviewed commit;
- the exact pushed main SHA has a successful `ci.yml` run.

## Publishing

The release-prep commit carries the heading `## X.Y.Z — TBD-at-tag`, because the release date is
not known when it is written. Steps 5 and 6 of *Before creating the tag* date it, let CI go green
on exactly the dated commit, and tag that commit and no other. Create and push the annotated tag
only then:

```bash
git tag -a vX.Y.Z -m "breaklint X.Y.Z"
git push origin vX.Y.Z
```

A tag on a commit that still says `TBD-at-tag` is refused by the release workflow's first job,
before anything is packed or published; the log names the heading and what to change. The same
holds for `tests/tools/docs-truth-pending.jsonl`: a pull request may carry an entry there while
the owner of that page corrects it, but the release workflow runs the docs check with `--release`,
which refuses any entry — the tagged commit must have an empty list. The clean consumers stop on
it before anything is published, and name the sentences to correct.

The release workflow then:

1. proves, in every job, that the triggering tag, the workflow's one literal pin, `package.json`
   and `package-lock.json` name one version, and derives the version and package file name from it;
2. repeats the complete gate on Node 24 — every `npm run` gate step of `ci.yml`, which
   `tests/unit/workflow-gates.test.ts` checks;
3. scans Git history/worktree and proves both scanner rules with runtime canaries;
4. creates exactly one `breaklint-X.Y.Z.tgz`;
5. records its SHA-256 and SHA-512 SRI;
6. downloads those same bytes into Node 22.13 and Node 24 clean consumers, which check the installed
   README's demo excerpt and the installed docs' schema stamps against the installed code;
7. proves the ref is an annotated tag (with a lightweight-tag negative control), then proves
   tag/version, that the tag commit is on `origin/main` (an ancestor of it or its tip) and that
   `ci.yml` passed a main push run for exactly that commit, and takes the release notes from the
   tag commit's own `## X.Y.Z — YYYY-MM-DD` CHANGELOG section;
8. publishes that tarball with provenance through npm trusted publishing (OIDC), without a token;
9. waits until npm exposes the version, compares `dist.integrity`, binds the package digest and Git
   commit through the signed SLSA provenance, runs npm signature verification and installs the
   registry version in a final consumer;
10. creates the GitHub Release with the tarball and both identity records attached, or completes
    or verifies the one an earlier attempt left (see *Recovery*).

### Recovery

A failed release run is repaired by rerunning its failed jobs, never by moving the tag:

```bash
gh run rerun <run-id> --failed
```

That works while three things hold: the run's package artifact still exists (it is kept for
**7 days**: `retention-days: 7` in `release.yml`; `gh api repos/godarg/breaklint/actions/runs/<run-id>/artifacts`
shows `expires_at`), the tag commit is still on `main`, and `ci.yml` has a successful main push
run for that commit. After the 7 days a rerun of only the failed jobs cannot download the validated
bytes; a full rerun would pack new bytes for a version whose old bytes may already be signed, so the
way out is then a new patch release. The decisions a rerun makes live in
`tests/tools/release-recovery.mjs` (self-test in `npm run test:release-tag`):

- **npm:** no such version (E404) → publish. The version exists → its `dist.integrity` and signed
  provenance must bind these bytes and this commit, with the attestation lookup retried for five
  minutes; otherwise the run fails. A lookup failure other than E404 never becomes a publish.
- **GitHub Release:** none → create it. A draft (an interrupted `gh release create`) → assets it
  has are compared byte for byte with the validated artifact, only the missing ones are uploaded,
  then it is published. A published release → every asset must be present and byte-identical.
  Any difference, foreign asset or other tag fails the run; nothing is overwritten or deleted.

npm versions are immutable. If npm already serves `X.Y.Z` with other bytes, or its provenance does
not bind this commit, inspect it by hand and publish a new patch version; never move the tag or
overwrite evidence to make the old run look green.

`npm publish <tarball>` does not populate the legacy `gitHead` registry field. The authoritative
source binding for this release route is therefore the signed SLSA statement: its package subject
must equal `dist.integrity`, and its resolved Git dependency must equal the annotated tag commit.
`npm audit signatures` then verifies the registry signature/attestation bundle. An absent
`gitHead` is acceptable only when all of those stronger checks pass; a present but contradictory
source identity is never ignored.

## After the workflow

From a new temporary directory, independently verify the registry route:

```bash
npm view breaklint@X.Y.Z version dist.integrity
npm init -y
npm install breaklint@X.Y.Z --no-audit --no-fund
npx breaklint --version
npx breaklint --demo
```

The version must be `X.Y.Z`; demo must produce real findings and exit 1. Import
`breaklint/config.schema.json` and rerun the installed Configuration Contract gate. The later status
commit records the completed release but is not retroactively part of the published tarball.

The GitHub Action (`action.yml`) installs `breaklint@<package.json version>` of the ref it is
called at, so `uses: godarg/breaklint@vX.Y.Z` works only from the moment the npm publish above
has succeeded, and a branch ref fails with exit 3 from the version bump until then. Announce or
move nothing that points users at the new tag's Action before `npm view breaklint@X.Y.Z` answers.
