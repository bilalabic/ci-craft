# `ci-craft` Behavioral & Trigger Evaluation Suite

Repo-level evaluation definitions for measuring **agent routing accuracy** (`triggers.json`) and **paired behavioral lift** (`evals.json`). This directory lives outside `skills/ci-craft/` so it adds **0 tokens** to the installed runtime skill bundle.

> **Honesty & CI note:** Deterministic offline CI (`tests/validate-skill.mjs` Check 13) validates only the **JSON schema and structural integrity** of these files (`20` trigger prompts, `60/40` split, `8` paired tasks, non-empty expectations). Actual LLM agent scores must be recorded only from executed headless trials — never estimated or fabricated.

## Suite Contents

| File | Scope | Counts & Split | Target Gate |
| :--- | :--- | :--- | :--- |
| [`triggers.json`](triggers.json) | Frontmatter `description` routing accuracy | **20 prompts** (`10` positive, `5` borderline, `5` hard negative) · `12` train / `8` test (`60/40`) | Held-out **recall `>= 0.90`**, **FP rate `<= 0.10`** (`3` trials/prompt) |
| [`evals.json`](evals.json) | Paired `with_skill` vs `without_skill` tasks | **8 tasks** (`bootstrap-ts-cli`, `stale-knowledge-trap`, `rounding-split-trap`, `flaky-triage-no-sleep`, `fork-rce-hardening`, `monorepo-c3-asymmetric`, `gitlab-per-second`, `offline-honesty-gate`) | Positive pass-rate lift across `3` trials; guard `token_overhead_ratio <= 1.25` unless lift `>= +15 pp` |

## Running Evaluations

### 1. Trigger Accuracy (`triggers.json`)

Each entry provides `{ id, bucket, split, query, should_trigger, rationale, risk_tags }`.

- Tune `skills/ci-craft/SKILL.md` frontmatter `description` using **only** `split: "train"` (`12` prompts) and measure final precision/recall on held-out `split: "test"` (`8` prompts), with **`3` trials per prompt** per harness:
  - **Claude Code (`skill-creator`):** map `prompts[]` to `{ query, should_trigger }` pairs and run the trigger loop (`run_loop.py`) against `skills/ci-craft/`.
  - **Codex / Gemini CLI:** invoke each prompt in a clean headless session with `skills/ci-craft/` installed alongside unrelated distractor skills; record whether `ci-craft` was activated before tool execution.
- **v2.0.0 skill-split gate:** Keep `ci-craft` as one cohesive skill while held-out recall `>= 0.80` and hijack/FP rate `<= 0.15`. Revisit splitting into 2–3 sibling skills only if data stays below those bounds *after* description tuning.

### 2. Paired Behavioral A/B (`evals.json`)

Run every task (`id: 1..8`) under two isolated conditions from identical temporary workspaces (`3` trials each):

1. **`with_skill`:** `skills/ci-craft/` mounted.
2. **`without_skill`:** clean baseline model without `ci-craft`.

For each trial, capture:

- `timing.json`: `{ task, condition, trial, model, duration_ms, total_tokens }`
- `grading.json`: per-assertion `{ text, passed, evidence }` combining `deterministic_checks` (script/regex graders) with blind rubric grading over `expectations[]`.
- Aggregate ratio: `token_overhead_ratio = tokens(with_skill) / tokens(without_skill)`.

## Quarterly Staleness & Capability-Uplift Retirement Rule

Post-cutoff facts and general workflows decay as frontier models absorb them (*capability uplift* vs durable *encoded preference*):

1. **Refresh cadence:** Re-run `triggers.json` and `evals.json` quarterly (aligned with the `90`-day `assets/baseline.json` TTL) and whenever a new frontier base model releases.
2. **Retire absorbed prose:** If **`without_skill` passes an expectation `3/3` (`100%`)** alongside `with_skill`, mark that expectation non-discriminating and **delete the redundant guidance** from `SKILL.md` or `references/` to reclaim attention budget.
3. **Investigate negative lift:** If `with_skill` scores lower than `without_skill` on any task, inspect transcripts for over-prescription, conflicting rules, or stale tags.
4. **Guard context overhead:** If `token_overhead_ratio > 1.25` on a task without `>= +15 pp` pass-rate lift, tighten the corresponding reference section or move rigid steps to scripts.

## Structural Check

```sh
node tests/validate-skill.mjs --skip-gh
```
