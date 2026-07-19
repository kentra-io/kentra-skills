---
name: subagent-workflow
description: Use when asked to execute a written implementation plan via the kentra-workflow, where this thread acts as the orchestrator delegating to implementer/verifier subagents.
disable-model-invocation: true
---

# Subagent Workflow

Execute a written plan, milestone by milestone. The thread invoking this skill acts as the orchestrator and delegates implementation and verification to fresh subagents.

## Roles

| Role | Model | Context |
|------|-------|---------|
| Orchestrator | Opus (_this thread_) | Owns the run, resolves blockers, escalates |
| Implementer | Sonnet | Fresh per milestone |
| Verifier | Opus | Fresh per milestone, separate from implementer |

Dispatch subagents with the **Agent tool**, passing the model explicitly: `model: "sonnet"` for the implementer, `model: "opus"` for the verifier.

## Startup

1. Read the plan file.
2. **You are the orchestrator.** The thread invoking this skill becomes the orchestrator directly — do not spawn a separate orchestrator subagent. Run the orchestrator loop below yourself. If the current thread is not on Opus, note that the orchestrator is intended to run on Opus.

## Orchestrator loop (per milestone, in order)

1. Dispatch a **Sonnet implementer** (Agent tool, `model: "sonnet"`) with the milestone's **full text** + scene-setting context. Never make it read the plan file.
2. Read its return status:
    - **DONE** → verify.
    - **DONE_WITH_CONCERNS** → read concerns; address correctness/scope ones before verifying.
    - **NEEDS_CONTEXT** → supply context, re-dispatch (counts as a resolution attempt).
    - **BLOCKED** → resolve (see Contract), re-dispatch.
3. Dispatch a fresh **Opus verifier** (Agent tool, `model: "opus"`). It checks **both**:
    - Work matches the plan's spec for this milestone — nothing missing, nothing extra.
    - The plan's verification steps (tests/build/checks) pass.
      Verifier reports **PASS** or **FAIL** with specifics.
4. **FAIL** → implementer fixes, verifier re-checks. Loop until PASS.
5. PASS → next milestone.

## The contract

Subagents must follow milestone instructions **exactly**. The orchestrator exists to unblock a subagent that cannot proceed **without breaking the contract**. Resolve by supplying missing context, clarifying intent, or re-scoping the dispatch — never by letting a subagent silently deviate.

## Escalation

Per blocker/dilemma:
- Attempt 1: re-dispatch with new guidance/context.
- Attempt 2: re-dispatch with new guidance/context.
- Still unresolved → **3rd action is to stop and escalate to the user.**

Never force the same failing dispatch unchanged. Never guess past a blocker.

## Red flags

- Subagent reads the plan file instead of getting full text from the orchestrator.
- Skipping the verifier, or reusing the implementer's context to verify.
- Author == verifier: the same subagent (or model instance) both implements and verifies a milestone.
- Proceeding to the next milestone with an open FAIL.
- A 3rd resolution attempt instead of escalating.
- Letting a subagent deviate from milestone instructions to "make progress".

## Dispatch

The orchestrator is this thread; it dispatches implementer and verifier subagents directly via the Agent tool. If a platform forbids dispatching subagents, the orchestrator surfaces this as a blocker and escalates — it does not silently run milestones itself.
