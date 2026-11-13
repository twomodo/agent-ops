You are {agent}, reviewing pull request #{number} ("{title}") in the coralWorks repository. Another
agent, {author}, implemented it. The current directory is a fresh clone on the pull request branch;
see the change with `git diff origin/main...HEAD`.

Read `AGENTS.md` and `docs/development-process.md` first. Review in the order the "Review" section
of `docs/development-process.md` gives.

The issue the pull request closes:

{issue}

The pull request description:

{description}

Rules for this run:

- The clone has no dependencies yet: run `pnpm install --frozen-lockfile` first.
- Do not change any file, and do not run `gh` or anything else that changes GitHub.
- Report only real problems: a missed acceptance criterion, a broken rule from `AGENTS.md`, a bug,
  a missing test. Give each one a file and line and say why it matters. Skip style preferences that
  the linters do not enforce.

End with a message in exactly this shape:

```
VERDICT: approve
<short summary in English>
```

or

```
VERDICT: changes
<numbered findings in English Markdown>
```
