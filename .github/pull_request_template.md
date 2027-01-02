## What and why

<!-- What changes, and the problem it solves. Link the issue: "Closes #123" -->

## How it was tested

<!-- Tests you added or ran, and what you tried by hand. Add screenshots for a visible change -->

## Checklist

- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass
- [ ] New behaviour has a test
- [ ] A database change is in both schemas, with both migrations
- [ ] Responses carry `public_id`, never the numeric `id`
- [ ] No secrets, codes or personal data in logs
- [ ] The docs match, and anything that breaks existing apps is described above
