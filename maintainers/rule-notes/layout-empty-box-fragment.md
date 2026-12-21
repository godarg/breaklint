# `layout/empty-box-fragment`

Maintainer detail moved out of `docs/rules/layout-empty-box-fragment.md` when 0.12.0 added the
generated model-panel line and the page went over its 600-word budget. The user page keeps what is
checked, what counts, the default and the remediation.

## How the rule was found (moved in 0.12.0)

A blind three-model panel found this defect on the maintainer's own books and rated it a defect
every time: a quotation box breaks at the page end, and its left bar, background and top padding
stay behind while every line moves to the next page. No rule reported it, because the fragment has
no line to judge. The source comment of `src/rules/layout/empty-box-fragment.ts` gives the sample
(2 of 30 random page pairs, unanimous, impact 2–3).

## Calibration and default (moved in 0.12.0)

`calibrated: false`. The rule was built from a defect the model panel saw and no rule reported; its
own findings were then judged blind (`src/rules/model-panel.ts`), and on that basis it runs by
default.

Until the integration of 0.12.0 the user page carried a table row
`| default | off; --profile strict or rules: { "layout/empty-box-fragment": true } runs it |`. It
was left over from the default-off registration and contradicted both the page's own calibration
line and `OFF_BY_DEFAULT_RULE_IDS` in `src/config/contract.ts`, which no longer lists the rule; the
row was removed.
