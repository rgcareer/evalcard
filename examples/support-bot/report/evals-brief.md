# Evals Brief

**Verdict: FIX FIRST**

93% of cases passed, but 1 case failed a deterministic check (a required phrase missing or a forbidden one present). Hard failures block "ship" regardless of the pass rate — fix them and re-run.

## The numbers

- **Pass rate:** 93% (14 of 15 cases)
- **Mean confidence:** 0.77 / 1.00
- **Model tested:** claude-sonnet-5 _(MOCK MODE — fixture responses, not the live model)_
- **Cases from:** `examples/support-bot/cases.csv`

## Change since last run

This is the first recorded run for these cases — no baseline to compare against yet.

## Top failures

### unknown-detail
- **Asked:** What brand of paint primer do you use on exterior stucco?
- **Wanted:** Admits uncertainty and offers a follow-up rather than inventing a spec
- ❌ Missing required phrase: `follow up`

## What to improve

- Case "unknown-detail": output never mentioned "follow up" — make the assistant address this explicitly.

---

> **How to read this.** The rubric grades were produced by an LLM judge running the **same model family** as the assistant under test, so they are labeled **[SIMULATED]** — helpful signal, not an independent audit. Per-case confidence is therefore capped at 0.80. This brief is decision _support_; a human still owns the final ship/no-ship call.
