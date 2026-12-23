# `ci-craft` Behavioral & Trigger Evaluation Suite

Repo-level evaluation definitions, synthetic fixtures, and offline deterministic graders for measuring **agent routing accuracy** ([`triggers.json`](triggers.json)) and **paired behavioral lift** ([`evals.json`](evals.json)). Everything under `evals/` sits outside `skills/ci-craft/` and adds **0 tokens** to the installed runtime skill bundle.

> **Honesty boundary:** Offline CI checks JSON schema integrity (`tests/validate-skill.mjs` Check 13) and runs the deterministic grader self-test (`$0` API cost). No live LLM pass rates are claimed in this repository; actual agent scores require executed headless trials.

## Suite Contents

| Path | Scope | Counts & Split | Target Gate |
| :--- | :--- | :--- | :--- |
| [`triggers.json`](triggers.json) | Frontmatter `description` routing accuracy | **48 prompts** (`T01..T48`: `20` positive, `12` borderline, `16` negative) · `24` train (`12` trigger / `12` no-trigger) / `24` held-out test (`12` trigger / `12` no-trigger), **`50/50`** split | Held-out **recall `>= 0.90`**, **FP rate `<= 0.10`** (`3` trials/prompt = `36` pos + `36` neg held-out trials; `1` FP = `2.8%`) |
| [`evals.json`](evals.json) | Paired `with_skill` vs `without_skill` tasks | **12 tasks** (`1..12`), **`74` structured `deterministic_checks`**, split `outcome_checks` vs `protocol_checks` | Positive `outcome_checks` lift across `k = 5` trials (`pass@k` & `pass^k`); `token_overhead_ratio <= 1.25` unless lift `>= +15 pp` |
| [`fixtures/`](fixtures/) | Materialized minimal synthetic repo workspaces | **41 files** across `task-01/`..`task-12/` (`0` tasks with empty `files[]`; tasks 3, 4, 7, and 9 also reuse trace/JUnit fixtures under `tests/fixtures/`) | Valid exact-case relative paths; UTF-8 no-BOM, LF, zero real secret prefixes |
| [`graders/run-graders.mjs`](graders/run-graders.mjs) | Zero-dependency Node `>=22` deterministic grader | `regex_match`, `regex_forbidden`, `regex_order`, `json_path`, `no_unallowlisted_sha` | `12/12` golden-pass (`100%`) and `12/12` golden-fail detection (`--self-test`) |

## Running Evaluations

### 1. Offline Grader Self-Test (`$0` API Cost)

Verify every deterministic check across all 12 tasks against built-in golden-pass and golden-fail responses:

```sh
node evals/graders/run-graders.mjs --self-test
```

Grade a single candidate response file (or stdin via `-`) against one task by numeric ID or slug name:

```sh
node evals/graders/run-graders.mjs --task rounding-split-trap --response candidate.md
node evals/graders/run-graders.mjs --task 3 --lane outcome --response -
```

Output JSON follows `{ schema_version: 1, task, task_id, lane, passed, failed, score, warnings[], lanes: { outcome, protocol }, checks[] }`. Exit codes: `0` (all passed), `1` (at least one failed), `2` (invalid CLI args or unreadable input).

- **Check scope:** a regex check runs over the whole response by default (`"scope": "all"`). Checks about code the agent keeps (`T01-D3`, `T05-D1..D3`, `T09-D3`, `T11-D1,D3..D5`) use `"scope": "code"`: only fenced code blocks are searched and ` ```diff ` / ` ```patch ` blocks are skipped, so a report that quotes the removed `permissions: write-all` in prose or a diff is not graded as keeping it.
- **Language:** outcome regexes match English phrasing (`protocol.response_language: "en"`). When the prose does not look English, `warnings[]` says so; treat that run's phrase checks as unreliable and re-run it in English rather than reading the score as a skill failure.

### 2. Trigger Accuracy (`triggers.json`)

Each prompt provides `{ id, bucket, split, query, should_trigger, rationale, risk_tags }`.

- Tune `skills/ci-craft/SKILL.md` frontmatter `description` using **only** `split: "train"` (`24` prompts: `12` true / `12` false).
- Measure final precision and recall on held-out `split: "test"` (`24` prompts: `12` true / `12` false) with **`3` trials per prompt** (`36` positive and `36` negative held-out trials, so a single false positive is `2.8%` rather than `11.1%` under the old `N=8` split).
- Coverage spans explicit queries, terse 4–8 word prompts (`T21`, `T36`), raw error log pastes (`T22`, `T37`), multi-CI platforms (GitHub Actions, GitLab CI, Buildkite, CircleCI, Azure Pipelines, Jenkins), Tier-2 stacks (Gradle v6 split cache, `.NET 10` MTP, Ruby 3.2 EOL), AI-agent & cross-job `$GITHUB_OUTPUT` taint auditing, parallel subagent CI/test work-graph decomposition, `<100ms` post-edit required-check diff verification, high-slack DAG sharding ROI traps, dependency cooldown unit traps, `xcode-27` / Android KVM, Go `testing/synctest`, diff-scoped mutation testing, and lexical-overlap hard negatives (including non-CI LangGraph chatbot orchestration, Kubernetes service-mesh mTLS, Jira sprint planning, and local VS Code keybindings).
- **Skill-split review gate:** Keep `ci-craft` as one cohesive skill while held-out recall `>= 0.80` and hijack/FP rate `<= 0.15` after description tuning.

### 3. Paired Behavioral A/B (`evals.json`)

Run all 12 tasks (`bootstrap-ts-cli`, `stale-knowledge-trap`, `rounding-split-trap`, `flaky-triage-no-sleep`, `fork-rce-hardening`, `monorepo-c3-asymmetric`, `gitlab-per-second`, `offline-honesty-gate`, `ai-agent-prompt-injection`, `cooldown-unit-and-native-tools`, `cross-job-taint-and-dag-gate`, `slack-trap-and-workgraph-verify`) in isolated copies of each task's `fixture_root` (`k = 5` trials per condition):

1. **`with_skill`:** `skills/ci-craft/` installed.
2. **`without_skill`:** clean baseline model without `ci-craft`.

Tell every trial to answer in English and to include the full final contents of each changed file in fenced code blocks. Run trials without user-level `CLAUDE.md` or memory: a personal "respond in Turkish" rule, for example, leaks into subagents and makes English-phrase checks false-fail on both arms.

#### Fair Scoring Lanes

- **`outcome_checks`:** Domain-correct engineering outcomes scored identically on both arms with zero internal `ci-craft` jargon (`expectations[]` mirrors `outcome_checks` for runner compatibility).
- **`protocol_checks`:** `ci-craft`-specific tool calls, taxonomy codes (`C3`, `[asymmetric]`, `O0`), verification tiers, and provenance labels (`Static-Lint`, `Replayed-Trace-Fixture`, `Projected-Model`), reported separately on `with_skill` only so baseline models are not penalized for proprietary names.

#### Reliability & Cost Metrics

- **`pass@k`:** Probability that at least one of `k` trials passes (matches supervised developer workflows where retrying is cheap).
- **`pass^k`:** Probability that all `k` trials pass (matches autonomous background coding agents that require consistent execution).
- **`token_overhead_ratio`:** `total_tokens(with_skill) / total_tokens(without_skill)`. Guard `<= 1.25` unless `outcome_checks` lift is `>= +15 pp`.

#### Optional External Runners

For automated headless LLM sweeps (manual `workflow_dispatch` or quarterly local runs with API keys):

- **Promptfoo:** Node.js CLI runner pairing JavaScript deterministic assertions (invoking `run-graders.mjs`) with blind rubric grading across coding-agent CLIs (`claude -p`, `codex exec`, `gemini -p`).
- **Harbor:** Containerized sandbox runner for hermetic parallel A/B trials that mount `evals/fixtures/task-XX/` without host contamination.

## Quarterly Capability-Uplift Retirement Rule

Post-cutoff facts fade as frontier base models absorb them:

1. **Refresh cadence:** Re-run `triggers.json` and `evals.json` quarterly alongside the `90`-day `skills/ci-craft/assets/baseline.json` TTL and on major frontier model releases.
2. **Retire absorbed prose (`k >= 5 x 2`):** Delete redundant guidance from `SKILL.md` or `references/` only when **`without_skill` scores `100%` (`5/5`) across `2` consecutive sweeps** (`retirement_policy`). A single `3/3` rule falsely retires a `p = 0.70` check `34.3%` of the time (`0.70^3`), whereas `5/5 x 2` lowers that risk to `2.8%` (`0.70^10`).
3. **Investigate negative lift:** If `with_skill` trails `without_skill` on `outcome_checks`, inspect transcripts for conflicting instructions, over-prescription, or stale tags.

## Structural & Grader Checks

```sh
node evals/graders/run-graders.mjs --self-test
node tests/validate-skill.mjs --skip-gh
```
