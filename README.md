# beyaztahta

A digital twin of a real 200 x 100 cm whiteboard. It fits the screen, it doesn't scroll (phones show a part at a time), and when it's full you erase something.

[![Walkthrough: click to write, right-click to add a row or column, pick a marker, share the board, write together, drag to resize or move, wipe it clean](docs/walkthrough.webp)](https://beyaztahta.app/walkthrough.mp4)

[Watch it as a video](https://beyaztahta.app/walkthrough.mp4) (36 seconds, no sound).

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
   OPERATOR_NAME=...
   CONTACT_EMAIL=...
   ```

   `PORT=0` takes any free port on the server's loopback address, so it can't clash with another app. Traefik doesn't use it.
4. In Domains, add `beyaztahta.app` for the service `whiteb`, container port `8080`, with HTTPS on and a Let's Encrypt certificate.
5. Deploy. Register `https://beyaztahta.app/auth/google/callback` as a redirect URI in Google if it isn't there yet.

Boards live in PostgreSQL, in the named volume `postgres`, which survives redeploys. "Deploy with fresh volumes" deletes them.

Older versions kept boards in a SQLite file in the volume `data`. The first start copies it into PostgreSQL and leaves the file as a backup. Once you have checked your boards, delete it with `docker compose exec whiteb /whiteb delete-sqlite`.

Any other host works too, as long as something in front of the app serves HTTPS and passes WebSockets through.

## Leave Google's testing mode

1. Set `OPERATOR_NAME` and `CONTACT_EMAIL`, and deploy. This turns on the public pages. Read the privacy policy and terms (`apps/server/pages`) and check that they are true for you.
2. Verify the domain in [Search Console](https://search.google.com/search-console) with a Google account that owns the Cloud project.
3. In [Branding](https://console.cloud.google.com/auth/branding), set the authorized domain `beyaztahta.app` and these links:
   - Home page: `https://beyaztahta.app/about`
   - Privacy policy: `https://beyaztahta.app/privacy`
   - Terms of service: `https://beyaztahta.app/terms`
4. In [Audience](https://console.cloud.google.com/auth/audience), choose Publish app. In Branding, choose Verify branding, then Publish branding within 7 days.

When someone asks for their data to be deleted:

```sh
docker compose exec whiteb /whiteb delete-user someone@example.com
```

## How it works

- Click a space to write in it. The text starts at its top left.
- Right-click a space to add a row, a column or a title, to erase its writing, or to delete it. On a phone, tap to write and press and hold for the menu.
- A phone held upright shows the board at three times the size, a part at a time. Swipe for the rest, or drag the lens on the small board below. To move a space, sticker or post-it with a finger, hold it first, then drag.
- While writing, B, I and S in the tray make the selected letters bold, italic or struck through. So do Ctrl+B, Ctrl+I and Ctrl+Shift+X (Cmd on a Mac). With nothing selected they apply to what you type next.
- "Text size and alignment" in the same menu sets the font size of the title and the content of a space (type a number or use − and +), and where they sit in it. A size is the most the writing gets: it shrinks when the space fills up, so that it always stays inside.
- **Add row** draws a line from top to bottom, **Add column** from left to right. To swap them, change `LINE_FOR` in `apps/web/src/Board.tsx`.
- Rest the mouse on some writing for 3 seconds to see who wrote it. The right-click menu says so too, which is the way on a phone. People who can only view press and hold instead.
- Drag a space, by its corner grip or any empty part, onto the side of another space to move it there. Drop it in the middle to swap the two.
- Drag a line to resize the spaces beside it. Click it to erase it and join the two sides.
- Deleting a row, a column or a line asks first, and can be undone right after.
- The tray holds the markers, the stickers and post-its, the eraser (wipes the board) and settings, where you share the board.
- Pick a sticker from the tray and click the board to stamp it, as often as you like. Escape or Done puts it down. A post-it goes on once and opens for writing. "Add sticker or post-it" in the right-click menu puts one right there.
- Drag stickers and post-its to move them. Click a post-it to write on it. Pull the bottom right corner to resize, or use − and + in its menu. Right-click, or press and hold on a phone, for the menu, which also removes it. They stay where they are when lines move. A board holds up to 100.
- Settings has a sidebar with two groups: this board (sharing, activity, rename or delete, export) and you (all boards, account). On phones the groups fill the screen and open one at a time.
- Activity shows a board's owner who wrote, changed or erased what in the last 30 days, including the erased writing. Adding and removing stickers and post-its is logged too. Changes to the lines alone and moving or resizing things aren't.
- Templates starts a board from a layout: 12 ready-made ones (week, tasks, month and so on, in `apps/web/src/templates.ts`), or your own. "Save this board" keeps its lines, titles, text sizes and alignment, not the writing, stickers or post-its. Your templates are private, up to 50, and can be renamed and deleted. Using one makes a new board or replaces this one, which asks first if there is anything on it and can be undone right after.
- Export saves the board as PNG, SVG or JSON. All boards imports a JSON export as a new board.
- Everyone starts with one empty board and can have up to 50. Each is private until its owner shares it. People you add see it live, and can write or only view.
- All boards lists your boards and the ones shared with you. Pick one to switch. Signing in opens the board you used last.

## Code

- `apps/server`: Go. Sign-in, sharing, WebSocket sync, PostgreSQL. Also serves the web app.
- `apps/web`: React and TypeScript.

```sh
docker run -d -p 127.0.0.1:5432:5432 -e POSTGRES_USER=whiteb -e POSTGRES_PASSWORD=whiteb postgres:18-alpine
cd apps/server && PUBLIC_URL=http://localhost:5173 DEV_LOGIN=true go run .
cd apps/web && npm install && npm run dev   # http://localhost:5173
cd apps/server && go test ./...
```

To back up the data:

```sh
docker compose exec -T whiteb-db pg_dump -U whiteb whiteb > whiteb.sql
```
