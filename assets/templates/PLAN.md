# Plan

<!-- Phase 2, every mode. Do not write it by hand: after the gate run `node {baseDir}/scripts/plan.mjs draft`,
which lays out the open criteria of DONE.md in stages from their `after:` / `files:` — `parallel` stages
(one subagent per step, all in the same turn) and `sequential` ones, mixed in whatever order the
dependencies give. Then rename the stages, split big steps and replace every <fill…> with the concrete
work. While this file is the template, `usage.mjs --check`, status.mjs and the stop hook warn.

Format (parsed by the scripts — keep it exact):
## Stage 2 — Base UI · parallel
> why it is parallel / sequential
- [ ] T2.1 Header with the co-branding (D1) | files: src/components/Header* | by: subagent
  - how: concrete steps — files to create/change, components, data, edge cases
  - check: `pnpm test Header`
  - done: (written by `plan.mjs done T2.1 --summary "…"`: what was built and which files)
Marks: [ ] pending · [~] in progress · [x] done · [!] failed — set them with plan.mjs start / done / fail. -->

## Verification strategy
<how each kind of criterion will be checked; for code, test first>

## Stage 1 — <name> · sequential
- [ ] T1.1 <task> (D1)

## Known risks
- <risk> → <how we detect it early>
