# CLAUDE.md

**The instructions for working in this repository are in [AGENTS.md](AGENTS.md). Read it before
your first edit and follow it as written.** This file only points at it and repeats the handful of
rules most easily lost in a long session.

@AGENTS.md

---

## What this is

Takes a timed sprint session from a Freelap system and writes it into intervals.icu — as structured
intervals, summary custom fields and a rep table — then reads the activity back and reports every
way it differs from what was intended. Ports and adapters, pure domain at the centre.

`README.md` is the product and how to run it. `AGENTS.md` is how to change it.

## The gate

```bash
npm run check    # typecheck + lint + the whole suite. Green before you stop, no exceptions.
```

## The six that matter most

1. **Every change is outside-in TDD. No production code without a failing test that demanded it.**
   Start at the outermost layer where the change is observable (e2e for a journey, acceptance for a
   use case, contract for a port, unit for a domain rule), watch it fail for the right reason, then
   drive inward one failing test at a time. AGENTS.md §3 and the vendored
   [outside-in-tdd](.claude/skills/outside-in-tdd/SKILL.md) skill describe the loop.
2. **Every change updates the documentation in the same commit.** README.md, GUIDE.md, the
   website (`docs/index.html`), `docs/*.md`, PRIVACY.md and `.env.example` describe what the code
   does now. If a change alters behaviour, configuration, a command or a known gap, the prose that
   describes it changes with it; a commit that leaves a document saying something the code no
   longer does is not finished. The vendored [docs-drift-guard](.claude/skills/docs-drift-guard/SKILL.md)
   skill covers how to check a claim against the source.
3. **Never edit an acceptance test to make it pass.** If it was right when you wrote it, it is
   right now. Change the code.
4. **Never add an `eslint-disable`.** The rules in `eslint.config.js` encode AGENTS.md and the
   codebase already satisfies every one of them. If a rule is genuinely wrong, change the rule and
   AGENTS.md together, and say so — do not silence it at the call site.
5. **Don't grow the warning count.** Lint runs at 0 errors and ~40 known warnings, each one listed
   in AGENTS.md §1 as finite debt. New warnings are new debt.
6. **Check before you "fix".** GitHub issues #1–#38 record what is knowingly missing, each with
   numbered requirements and Given/When/Then acceptance criteria. `README.md` records five
   decisions that differ from the design doc on purpose. A known gap is not a bug you discovered.

## Scope

Do the task asked. If you find a real problem outside it, say so and file or reference an issue —
don't fold an unrelated refactor into the diff. One reason to change per commit: behaviour or
refactor, never both.

## Shared agent skills

Shared skills live in [MaximumTrainer/agent-skills](https://github.com/MaximumTrainer/agent-skills). Before writing a new
skill, runbook or repeated procedure, check the catalogue - and send genuinely
general improvements back so the other repositories get them too.

```bash
python3 .claude/skills/skill-exchange/scripts/skills.py list
python3 .claude/skills/skill-exchange/scripts/skills.py status
```

See `.claude/skills/skill-exchange/` for the workflow. The skills this repository uses are vendored
under `.claude/skills/` and recorded in `.claude/skills/.skills-manifest.json`; run `status` to see
whether any have moved on upstream, and `pull <name>` to update one. The script needs Python 3.10+.
