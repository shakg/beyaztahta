# Working in this repo

- Merge to `main` directly once tests pass. Don't wait for confirmation.
- Checks: `go vet ./... && go test -race ./...` in `apps/server`, `npm run build` in `apps/web`.
- The board never scrolls or pans, and there is no freehand drawing.
