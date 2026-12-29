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

Google starts the login in testing mode, where only the people you list as test users can sign in.

## Deploy with Dokploy

1. Point the domain's DNS at the server.
2. Create a Compose service from this repo, with `docker-compose.yml` as the compose path.
3. In Environment, set:

   ```sh
   PUBLIC_URL=https://beyaztahta.app
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   DEV_LOGIN=false
   PORT=0
   ```

   `PORT=0` takes any free port on the server's loopback address, so it can't clash with another app. Traefik doesn't use it.
4. In Domains, add `beyaztahta.app` for the service `whiteb`, container port `8080`, with HTTPS on and a Let's Encrypt certificate.
5. Deploy. Register `https://beyaztahta.app/auth/google/callback` as a redirect URI in Google if it isn't there yet.

Boards live in the named volume `data`, which survives redeploys. "Deploy with fresh volumes" deletes them.

Any other host works too, as long as something in front of the app serves HTTPS and passes WebSockets through.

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
