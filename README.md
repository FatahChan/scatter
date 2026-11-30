# Scatter

Hide and seek for the real world. Runners hide, hunters seek, the zone shrinks. Everyone plays outside with their phone, in the browser. No app store, no accounts.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/FatahChan/scatter)

## How a game works

1. The host creates a game and shares the 6-character code (or link). Everyone joins and picks a team.
2. Runners get a head start to hide.
3. Every few minutes the hunters get a **ping**: each runner's location shows on their map, labelled with how old it is.
4. The play zone **shrinks** on a timer. The dashed circle shows where it's going next. A runner who stays outside the zone past the grace period is shown **live** to the hunters until they get back in.
5. Tags happen in person. The runner taps **I got tagged**, or the hunter claims the tag and the runner confirms.
6. Runners still free when time runs out win. If every runner is tagged, the hunters win.

Each team sees its own players live and has a team-only radio (push-to-talk voice clips and text). Runners never see hunters. After the game, everyone gets a replay map.

The host sets round length, head start, ping interval (or none), zone size and center, shrink interval and amount, final zone size, the out-of-zone grace period, and whether tagged runners are out or join the hunters.

## Self-hosting (free)

Click **Deploy to Cloudflare** above. It copies this repo into your GitHub account and deploys it to your Cloudflare account, and you get a `scatter.<your-subdomain>.workers.dev` URL to share. There's nothing to configure:

- **One Worker** serves the app and the API.
- **One Durable Object per game** holds the game state, runs the timers (pings, zone shrinks, round end) and pushes live updates over WebSockets.
- **Push notification keys** are generated automatically on first use and stored in a Durable Object.
- **Map tiles** come from [OpenFreeMap](https://openfreemap.org), which is free and needs no API key.
- Games and everything in them are **deleted after 7 days**.

A game of 10 players fits comfortably in Cloudflare's free plan.

### Deploying by hand

```bash
bun install
bunx wrangler login
bun run deploy
```

## Installing on your phone

Scatter is a web app (PWA). Players just open the link. Installing it to the home screen gives full screen and alerts while the phone is locked, and the app shows each player the right steps for their device:

- **Android (Chrome):** tap **Install** when prompted, or ⋮ → **Add to Home screen**.
- **iPhone (Safari):** Share → **Add to Home Screen** → Add. Alerts only work once it's installed.
- **Opened from WhatsApp / Instagram / Telegram?** Use **Open in browser** first. In-app browsers can't install apps.

### Browser limits

Web apps can't track location once the screen is locked, especially on iPhone. Runners should use **Hide mode**: a dark screen that keeps the phone awake so location keeps flowing. If a runner's phone goes quiet, hunters see their last known position marked with how old it is. Hunters usually have their screen on anyway.

## Development

```bash
bun install
bun run dev        # app + worker + Durable Objects locally on http://localhost:5173
bun test           # game rule tests
bun run typecheck
```

In dev mode the lobby has a **fake GPS** switch: tap the map to move yourself. Open a second tab (each tab is its own player) to play a whole game from your desk.

### Layout

```
src/shared/   game rules (pure, tested), geometry, message types
src/worker/   Worker entry, GameRoom Durable Object, Web Push
src/client/   React app (MapLibre map, lobby, game, radio, install guide)
public/       service worker, manifest, icons
test/         bun tests for the rules
```

The server checks everything. Each player only ever receives what their team is allowed to see.

## Play safe

Play somewhere safe, watch for traffic, and stay off private property.

## License

MIT
