# Development notes

These are the working conventions for changes after the first release. Earlier commits were written before this file existed and do not all follow it.

## Branches and commits

Keep `main` in a state that builds. Do smaller changes on a branch such as `feat/booking-reminders`, `fix/cancel-button` or `docs/setup-notes`.

Write a short imperative subject. If the change is not obvious from the subject, leave a blank line and add a few lines about why it was needed and what was tested.

```text
fix: keep form values after an overlap

The server already returned 409 booking_overlap. The form now shows the
message and leaves the inputs alone. Added a UI test for the 409 case.
```

Mention the Kreo task in the body when it helps trace the work. Avoid commit messages like `update` or `final`. Do not commit `.env`, real credentials or `data/campus.db`.

## Before pushing

Run the checks that match the change:

```bash
npm run typecheck
npm test
npm run build
```

The same three commands run in GitHub Actions from [.github/workflows/verify.yml](.github/workflows/verify.yml) for every pushed branch and pull request to `main`. A branch is not ready to merge until its Verify build run is green. The build job also checks the production entry points and uploads `dist/` as a short-lived artifact. CI does not replace the browser check below.

For changes to a user flow, also run `npm start` and try it in a browser at http://127.0.0.1:3000. The UI tests mock `fetch`, so they do not replace checking the real API. If something was not tested, write that down instead of assuming it works.

Keep documentation and Kreo tasks in step with behavior changes. API examples should match the routes, and architecture notes should describe the code that is actually in the repository. When a task is done, a short comment about what changed and how it was checked is enough.

The app is a local course project. Do not describe it as a university service or as deployed to production unless that has really been done.
