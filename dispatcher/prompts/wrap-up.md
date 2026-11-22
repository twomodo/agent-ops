The dispatcher stopped this session at its time limit. Your changes are still in the working tree.
Finish now, in as few steps as possible:

- If your task changes files, run `pnpm check` once and fix what fails. Run browser tests again
  only for a spec you changed since your last run.
- Do not start new work beyond what the task needs.
- Do not commit, push, or run `gh` or anything else that changes GitHub.

End with the final message in exactly the shape the first prompt asked for (for example the
`SUBJECT:` line and description, the `VERDICT:` of a review, or a first line `BLOCKED:` with the
reason).
