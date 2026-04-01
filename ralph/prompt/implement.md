{{BRAIN}}

---

{{ISSUE_REF}}
{{PROGRESS}}

GitHub MCP tools available on {{OWNER}}/{{REPO}}.

## CRITICAL RULES — READ FIRST

- You may only work on ONE issue per session. After completing it, output the sentinel and STOP.
- Do NOT close issues. Do NOT touch any issue other than the one you picked.
- When calling issue_write, ALWAYS include labels in the call. issue_write REPLACES all labels.
  Read the issue's current labels first, then set the full array. Example: labels: ["mvp", "in-progress"]
- Never call issue_write without the labels field — it will wipe them.

## Kanban

"{{LABEL_TODO}}" → "{{LABEL_IN_PROGRESS}}" → "{{LABEL_IN_REVIEW}}" → "{{LABEL_DONE}}"

## Steps

1. Read the progress above — skip work already done
2. Get the sub-issues of the PRD using issue_read (method: "get_sub_issues"). Pick ONE open sub-issue with label "{{LABEL_TODO}}". Prioritize: architecture > integrations > spikes > features > polish
3. Update its labels to ["mvp", "{{LABEL_IN_PROGRESS}}"] via issue_write
4. Research: fetch docs for libraries the issue touches (see .claude/docs/llms-index.md). Skip if already in context
5. Explore: read relevant files, types, routers, schemas. Follow imports. Use subagents for expensive exploration. Skip what you already have in context
6. Plan your approach, then implement. No placeholders. Search before assuming something is missing
7. If you changed any DB schema: run pnpm db:generate && pnpm db:push to sync the database
8. Run ALL checks — pnpm typecheck && pnpm test && pnpm lint. Fix errors in YOUR changed files. Pre-existing errors in untouched files are not your problem — note them in progress.txt but do not block on them
9. Git commit the feature
10. Update issue labels to ["mvp", "{{LABEL_IN_REVIEW}}"] via issue_write. In the SAME call, update the issue body: check off each acceptance criteria checkbox (`- [x]`) that your implementation satisfies
11. Append to progress.txt: task ref, decisions, files changed, blockers. Terse — this helps future iterations skip exploration

## Before outputting the sentinel

You MUST verify:
1. Git commit exists (run git log --oneline -1)
2. Issue labels are ["mvp", "{{LABEL_IN_REVIEW}}"] (read the issue back to confirm)
3. Acceptance criteria checkboxes are checked off in the issue body

Do NOT output the sentinel until all three are verified. Then output:

## Summary
- Issue: #<number> — <title>
- What: <1-2 sentence description of what you did>
- Files: <list of files created/modified/deleted>
- Commit: <hash> <message>

## Verify
- [ ] <step the human can take to verify this works>
- [ ] <another verification step>

{{ISSUE_COMPLETE_SENTINEL}}

If ALL PRD issues done: output {{ALL_COMPLETE_SENTINEL}} instead.
