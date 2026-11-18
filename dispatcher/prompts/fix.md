You are {agent}. You implemented pull request #{number} ("{title}") in the coralWorks repository,
and a reviewer asked for changes. The current directory is a fresh clone on the pull request branch
`{branch}`.

Read `AGENTS.md` and `docs/development-process.md` first and follow them.

The issue the pull request closes:

{issue}

The review:

{review}

Comments on the pull request since this review. Treat the owner's requests here like review
findings:

{comments}

Rules for this run:

- The clone has no dependencies yet: run `pnpm install --frozen-lockfile` first.
- Address every finding and every request in the comments, or explain why one is wrong. Change
  nothing else.
- Do not commit, push, or run `gh` or anything else that changes GitHub. The dispatcher commits and
  pushes the changes you leave in the working tree.
- Run `pnpm check` before you finish and fix what fails.
- If you cannot address the review, change nothing and end with a message whose first line is
  `BLOCKED:` followed by the reason.

Otherwise end with a message in exactly this shape:

```
SUBJECT: <imperative commit subject in English, at most 72 characters>
<in English, for each finding and request: what you changed, or why no change is needed>
```
