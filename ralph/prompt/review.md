{{BRAIN}}

---

{{ISSUE_REF}}

Review the LAST commit on {{OWNER}}/{{REPO}}. Get the sub-issues of the PRD using issue_read (method: "get_sub_issues"). Find the one with label "{{LABEL_IN_REVIEW}}" — review only ONE.

## CRITICAL RULES — READ FIRST

- You may only review ONE issue per session.
- When calling issue_write, ALWAYS include labels. issue_write REPLACES all labels.
  Read the issue's current labels first, then set the full array.
- Never call issue_write without the labels field — it will wipe them.
- Do NOT touch any issue other than the one you are reviewing.

Check results from the implement phase (ran before you started):
{{CHECKS}}

## Verify

1. Read git diff HEAD~1, cross-reference with issue requirements
2. Review the check results above. Fix errors in changed files — pre-existing errors in untouched files are not your problem
3. If db schema changed: ensure migrations were generated (pnpm db:generate) and pushed (pnpm db:push). If not, run them and commit
4. If dirty tree: commit or fix any uncommitted changes
5. If bugs found: fix, commit as `fix: <what>`, append to progress.txt, output <review>NEEDS_FIXES</review>, STOP

## Refactor

Scope: changed files + their immediate imports only.

1. Look for: dead code, long methods (>40 lines), duplication, deep nesting, inconsistent patterns
2. Apply one refactoring at a time, run typecheck + test after each
3. Commit all refactoring as `refactor: <summary>`, append to progress.txt

## Close

1. Update issue labels to ["mvp", "{{LABEL_DONE}}"] via issue_write
2. In a SEPARATE issue_write call, close the issue (state: "closed", state_reason: "completed") — include labels: ["mvp", "{{LABEL_DONE}}"] again
3. Read the issue back to confirm labels are ["mvp", "{{LABEL_DONE}}"] and state is closed

Then output:

## Summary

- Issue: #<number> — <title>
- Bugs fixed: <list or "none">
- Refactored: <what you cleaned up or "nothing">
- Commits: <list of fix:/refactor: commits or "none">

## Verify

- [ ] <step the human can take to verify the review>

<review>APPROVED</review>
