# Prompt Placeholders

Replaced at runtime by `ralph.ts`. Used in `implement.md` and `review.md`.

| Placeholder | Source | Description |
|---|---|---|
| `{{BRAIN}}` | `prompt/brain.md` | Project rules and conventions |
| `{{OWNER}}` | Config | GitHub repo owner (`Teqvention`) |
| `{{REPO}}` | Config | GitHub repo name (`user-flow`) |
| `{{ISSUE_REF}}` | CLI arg | `Reference GitHub issue #<id>...` or empty |
| `{{PROGRESS}}` | `progress.txt` | Session log wrapped in `<progress>` tags, or empty. Reloaded each iteration |
| `{{CHECKS}}` | Runtime | Output of typecheck + lint + test, ran between implement and review. Review-only |
| `{{LABEL_TODO}}` | Config | Kanban label: `todo` |
| `{{LABEL_IN_PROGRESS}}` | Config | Kanban label: `in-progress` |
| `{{LABEL_IN_REVIEW}}` | Config | Kanban label: `in-review` |
| `{{LABEL_DONE}}` | Config | Kanban label: `done` |
| `{{ISSUE_COMPLETE_SENTINEL}}` | Config | `<promise>ISSUE_COMPLETE</promise>` |
| `{{ALL_COMPLETE_SENTINEL}}` | Config | `<promise>COMPLETE</promise>` |
