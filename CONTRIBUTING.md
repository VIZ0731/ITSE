# Working agreement

This file describes how to change the project after the verified local release. It is a guide for future work, not a claim that the earlier commits followed every step below.

## Source of truth

The current commit, its executable checks, and the documents that describe that commit are the sources of truth. In particular:

- `README.md` is the entry point for setup.
- `docs/architecture.md` explains responsibilities, data, and booking consistency.
- `docs/api-contract.md` records HTTP requests, responses, and error codes.
- `docs/setup-guide.md` covers installation, commands, reset, and recovery.
- `docs/verification-checklist.md` separates executed checks from untested scope.
- The six articles under the personal Kreo knowledge base must give the same account as these files.

The delivered demo is a local course project. Do not describe it as deployed, production-hardened, or integrated with a university identity or email provider unless that work has actually been completed and verified.

## Branches and commits

Keep `main` as the stable line. Create a short-lived branch for each task:

- `feat/WANG-<id>-<short-name>` for new behavior
- `fix/WANG-<id>-<short-name>` for corrections
- `docs/WANG-<id>-<short-name>` for documentation-only changes
- `chore/<short-name>` for maintenance without a user-facing feature

Make focused commits that leave the repository understandable and buildable. A commit message should have:

1. An imperative subject, at most 72 characters.
2. A blank line after the subject.
3. A body explaining why the change is needed, what changed, and what was checked. Use short lines or bullets when the change has several parts.
4. The relevant Kreo task identifier when there is one.

Example:

```text
fix: keep booking form values after an overlap

- Map the 409 booking_overlap response to the inline form alert.
- Preserve the chosen room, date, and start/end times for correction.
- Add a component regression test and check the production build.

Refs: WANG-22
```

Avoid messages such as `update`, `final`, or `done` with no scope or evidence. Do not add a commit solely to decorate activity, and do not rewrite pushed history to make it look more regular.

Before pushing, review `git status` and `git diff --staged`. After review, merge the branch into `main` with a merge or a reviewed fast-forward, push `main`, and remove the merged branch. Never commit credentials, `.env` values, or the runtime database.

## Checks

Run the checks that cover the change:

```text
npm run typecheck
npm test
npm run build
```

For a UI workflow, also exercise the production build at `http://127.0.0.1:3000` and record what was observed. The Vitest UI tests replace the network transport deliberately; they do not replace an HTTP smoke check or a manual browser run.

Record exact counts or commands that were executed. If a check was not run, say so. Do not copy an earlier result into a new change without rerunning it.

## Keeping Kreo aligned

Write task descriptions for a developer who has not seen the conversation. State the purpose, scope, acceptance criteria, and links to the relevant design or API material. An acceptance criterion should describe observable behavior, such as the status code, the values preserved by the form, or the record retained in history.

Use task comments to record an actual result while it is fresh:

- what now works, with the file or endpoint responsible;
- the concrete evidence, such as a test name or observed response;
- the honest next step or limitation.

Avoid repeating a template or restating a checklist item as a comment. A status change also needs an explanation. Move work to Done only when its acceptance criteria and relevant checks are met. Deferred work belongs in Backlog with the reason. If a parent task includes subtasks, keep the parent for tracking the combined result instead of duplicating all the work.

Log time while or soon after working. Describe the activity in progress and the obstacle or decision, not just the final outcome. Do not backfill implausible entries.

## Knowledge-base formatting

Write in the Kreo editor with native headings, paragraphs, bullet or numbered lists, inline code, and fenced code blocks. Do not paste raw Markdown as text. Do not paste tables: the editor flattens them into unreadable text. Use a short list with a bold label instead.

Keep implementation facts, examples, and limits in the article they belong to. API examples must use the real endpoint and field names; architecture diagrams must describe the delivered design rather than an earlier proposal. Check every URL. Use relative repository links in Git documents and full GitHub links in Kreo.

When code, configuration, or tests change, update the affected architecture, API, setup, and verification pages in the same branch. Review those changes before the next release.
