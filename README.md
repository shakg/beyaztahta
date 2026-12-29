# whiteb

A digital twin of a real 200 x 100 cm whiteboard. It fits the screen, it doesn't scroll, and when it's full you erase something.

## Run

```sh
cp .env.example .env
docker compose up --build
```

Open http://localhost:8080. The example `.env` turns on a test sign-in, so you can try it before setting up Google.

## Google sign-in

1. Create a "Web application" client at https://console.cloud.google.com/auth/clients.
2. Add the redirect URI `http://localhost:8080/auth/google/callback` (your `PUBLIC_URL` plus that path).
3. Put the client ID and secret in `.env`, set `DEV_LOGIN=false`, and run `docker compose up -d`.

To use it from phones and other computers, serve it over HTTPS on a real domain and set `PUBLIC_URL` to that address. Google refuses plain HTTP and IP addresses other than localhost. The proxy must pass WebSockets through.

## How it works

- Point at a space: **Write** puts text at its top left. **Add** draws a line or a title.
- **Row** draws a line from top to bottom, **Column** from left to right. To swap them, change `LINE_FOR` in `apps/web/src/Board.tsx`.
- Drag a line to move it. Point at it to erase it.
- The tray holds the markers, the eraser (wipes the board) and settings, where you share the board.
- Everyone gets one board. People you add see it live, and can write or only view.

## Code

- `apps/server`: Go. Sign-in, sharing, WebSocket sync, SQLite. Also serves the web app.
- `apps/web`: React and TypeScript.

```sh
cd apps/server && PUBLIC_URL=http://localhost:5173 DEV_LOGIN=true go run .
cd apps/web && npm install && npm run dev   # http://localhost:5173
cd apps/server && go test ./...
```

All data is in the `data` volume (`/data/whiteb.db`).
