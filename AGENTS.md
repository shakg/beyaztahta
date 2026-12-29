# Working in this repo

- Merge to `main` directly once tests pass. Don't wait for confirmation.
- Checks: `go vet ./... && go test -race ./...` in `apps/server`, `npm run build` in `apps/web`.
- The Go tests need PostgreSQL at `postgres://whiteb:whiteb@localhost:5432/whiteb`, or set `TEST_DATABASE_URL`. To start one: `docker run -d -p 127.0.0.1:5432:5432 -e POSTGRES_USER=whiteb -e POSTGRES_PASSWORD=whiteb postgres:18-alpine`.
- The board never scrolls or pans, and there is no freehand drawing.
