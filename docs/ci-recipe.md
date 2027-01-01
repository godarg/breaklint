# breaklint as a CI gate in GitHub Actions

The composite Action in `action.yml` checks print HTML on every pull request.

In one run it:

1. installs breaklint at the version its own ref pins, with the renderer peers
   `puppeteer-core@25.16.0`, `pagedjs@0.4.3` and `pdfjs-dist@6.2.108`, into the runner's temporary
   directory, or uses your project's own install;
2. runs breaklint once over your HTML paths with the runner's Chrome and writes the canonical JSON
   report;
3. renders SARIF, JUnit and Markdown from that report, appends the Markdown to the job summary,
   marks each finding at its source line and prints the console report to the log;
4. ends the step with breaklint's own exit code, or passes it.

Two rules fail a build by default; the others warn, and gate only with `fail-on: warn`.

## The workflow

Copy this to `.github/workflows/print-qa.yml`, replace the build step and the `paths`, and pin the
Action to a release tag or its commit SHA.

**Which breaklint a ref runs.** The Action installs the npm version named in that ref's
`package.json`, not the ref's code; before a release is on npm its tag fails with exit 3. To gate
on unpublished code, pass an `npm pack` tarball as `breaklint-tarball`.

```yaml
name: print QA

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  layout:
    runs-on: ubuntu-latest
    outputs:
      sarif: ${{ steps.breaklint.outputs.sarif-file != '' }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 24

      # Your build: whatever turns your sources into the HTML you print.
      - run: ./build-print-html.sh

      - name: breaklint
        id: breaklint
        uses: godarg/breaklint@<release-tag-or-its-commit-sha>
        with:
          paths: |
            dist/print/**/*.html

      - name: keep the reports, pass or fail
        if: always() && steps.breaklint.outputs.report-json != ''
        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: breaklint-report
          path: ${{ steps.breaklint.outputs.output-dir }}

  # Code scanning gets its own job, so that the job rendering your HTML in Chrome never holds
  # a token that can write security events. A fork's pull request gets a read-only token; the
  # condition skips the upload there instead of failing on it.
  code-scanning:
    needs: layout
    if: >-
      always() && needs.layout.outputs.sarif == 'true' &&
      (github.event_name != 'pull_request' ||
       github.event.pull_request.head.repo.full_name == github.repository)
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2
        with:
          name: breaklint-report
          path: ${{ runner.temp }}/breaklint-report
      - uses: github/codeql-action/upload-sarif@2892aa5e19bbd11bc0cff5427e3b750a04d9e3c2 # v4.38.2
        with:
          sarif_file: ${{ runner.temp }}/breaklint-report/breaklint.sarif
          category: breaklint
```


Private repositories need GitHub Advanced Security for code scanning.

## What each exit code does to the job

| exit | meaning | step |
|---|---|---|
| 0 | checked, coverage met, nothing reached the threshold | passes |
| 1 | a non-experimental finding reached the threshold | fails, unless `fail-on-exit: 2,3,4` |
| 2 | invalid invocation: a missing path, a bad config or input | always fails |
| 3 | infrastructure: no browser, a missing font, stylesheet or script, a crash | always fails |
| 4 | too little was judged, or a CSS image, canvas drawing or local data is missing | always fails |

`fail-on-exit: 2,3,4` reports findings without failing the build while you adopt the tool.
`fail-on: never` instead changes breaklint's own gate, so the exit code no longer shows findings.

Path expansion needs Bash 4 or newer with globstar (macOS `/bin/bash` 3.2 lacks it). Without it, a
failed install, an unsupported runner or a missing report ends with exit 3; an invalid input, 2.

## Inputs

| input | default | what it does |
|---|---|---|
| `paths` | required | HTML files, one path or bash glob per line, relative to the workspace; `**` crosses directories; no match: exit 2 |
| `fail-on-exit` | `1,2,3,4` | which exit codes fail the step; 2, 3 and 4 are mandatory |
| `fail-on` | breaklint's | `--fail-on`: `error`, `warn` or `never` |
| `profile` | breaklint's | `--profile`: `default` or `strict` |
| `config` | nearest `breaklint.config.json` | `--config`: path to a JSON config ([configuration](configuration.md)) |
| `root` | each document's folder | `--root`: the folder of the website, such as `_site`, for absolute paths; breaklint 0.13.0 or newer |
| `allow-network` | none (offline) | `--allow-network`: one origin per line, e.g. a font host |
| `output-dir` | `$RUNNER_TEMP/breaklint-report` | where the reports and `evidence/` go |
| `chrome-path` | `$BREAKLINT_CHROME`, else `google-chrome` | absolute path to Chrome |
| `use-project-install` | `false` | `true` uses `node_modules/breaklint` from your own lockfile |
| `breaklint-tarball` | none | a tarball to install instead |
| `annotations` | `true` | marks each finding at its source line (`--format github`) |


## Outputs

| output | content |
|---|---|
| `exit-code` | breaklint's exit code, or the Action's own 2 or 3; always set. It stays 1 when an ungated exit 1 ends the step with 0. |
| `verdict` | the report's `runVerdict`, or `usage`, `infrastructure` or `not-run` without a report |
| `report-json` | `breaklint.json`, the canonical report |
| `sarif-file` | `breaklint.sarif`, SARIF 2.1.0 for `upload-sarif` |
| `junit-file` | `breaklint.junit.xml` |
| `markdown-file` | `breaklint.md`, the uncut Markdown report; the step summary is capped |
| `evidence-dir` | evidence images and PDFs, if any |
| `output-dir` | the directory of all the above |
| `breaklint-version`, `chrome-path` | what ran, and with which browser |

A report output is empty when no report was written ([reporting](reporting.md)).

Each run records its files in `output-dir/.breaklint-action-manifest.json`, and the next run
removes only those. A report file or `evidence/` without that record (0.12.0 kept none), or changed
since, ends with exit 2: delete or move it. So does a document, config or root where the Action
writes. When the setup fails, an earlier run's files move to `breaklint-previous/<name>.previous`
if that place is free.

## Several documents

One call with several patterns checks all of them in one run and one report; the JSON, SARIF and
JUnit keep each document apart. When one stops the run, such as at its time limit, later ones
are listed as `document-not-attempted`. For one report per document, run a matrix with a
code-scanning `category` and an artifact name per entry. Each further Action call in a job needs its
own `output-dir`.

## Comments and JUnit

A pull-request comment needs `pull-requests: write`; post `breaklint.md` from a separate job. JUnit
marks a rule that could not measure as `skipped`.

## Caching and your own install

Cache npm's downloads across runs with `cache: npm` in `actions/setup-node` or, without a
`package-lock.json`:

```yaml
      - uses: actions/cache@0057852bfaa89a56745cba8c7296529d2fc39830 # v4.3.0
        with:
          path: ~/.npm
          key: breaklint-npm-${{ runner.os }}-${{ hashFiles('.github/workflows/print-qa.yml') }}
```

For a fully pinned tree, add breaklint and the peers to your `devDependencies`, commit the
lockfile, run `npm ci` before the Action and set `use-project-install: true`:

```bash
npm i -D breaklint puppeteer-core@25.16.0 pagedjs@0.4.3 pdfjs-dist@6.2.108
```

A `pagedjs` other than 0.4.3 already in your workspace is used first and ends the run with exit 3.

## Permissions and safety

- Give the checking job `contents: read` only.
- Never run it on `pull_request_target` with the pull request's code checked out.
- breaklint executes the documents it checks; its request interception is no network block
  ([SECURITY.md](../SECURITY.md)).

## What is not covered

Tested on `ubuntu-latest`. macOS runners and container jobs are untested; Windows is refused
(exit 3).
