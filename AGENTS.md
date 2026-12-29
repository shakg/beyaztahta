# Working in this repo

- Merge to `main` directly once tests pass. Don't wait for confirmation.
- Checks: `go vet ./... && go test -race ./...` in `apps/server`, `npm run build` in `apps/web`.
- The Go tests need PostgreSQL at `postgres://whiteb:whiteb@localhost:5432/whiteb`, or set `TEST_DATABASE_URL`. To start one: `docker run -d -p 127.0.0.1:5432:5432 -e POSTGRES_USER=whiteb -e POSTGRES_PASSWORD=whiteb postgres:18-alpine`.
- The board never scrolls or pans, except on phones held upright: those show it at three times the size, a part at a time, with a minimap below. There is no freehand drawing.
- Keep the name `whiteb` for the compose services, database and old SQLite file. Leave the volume names alone too. Renaming any of these would break the Dokploy domain or leave existing boards behind.
