import { CODE_ALPHABET, CODE_LENGTH, isGameCode } from "../shared/protocol";
import { keyStore } from "./push";

export { GameRoom } from "./room";
export { KeyStore } from "./push";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

const room = (env: Env, code: string) => env.GAME.get(env.GAME.idFromName(code));

async function body(req: Request): Promise<Record<string, unknown>> {
  try {
    const b = await req.json();
    return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const parts = url.pathname.split("/").filter(Boolean); // ["api", ...]
    if (parts[0] !== "api") return env.ASSETS.fetch(req);

    // POST /api/games  -> create
    if (parts[1] === "games" && parts.length === 2 && req.method === "POST") {
      const { name } = await body(req);
      for (let i = 0; i < 8; i++) {
        const code = newCode();
        const res = await room(env, code).create(code, String(name ?? ""));
        if (res === null) continue;
        if ("error" in res) return json(res, 400);
        return json({ code, ...res });
      }
      return json({ error: "Couldn't find a free game code, try again." }, 503);
    }

    if (parts[1] === "games" && parts[2]) {
      const code = parts[2].toUpperCase();
      if (!isGameCode(code)) return json({ error: "That isn't a valid game code." }, 400);
      const stub = room(env, code);

      // POST /api/games/:code/join
      if (parts[3] === "join" && req.method === "POST") {
        const b = await body(req);
        const res = await stub.join(
          String(b.name ?? ""),
          typeof b.playerId === "string" ? b.playerId : undefined,
          typeof b.token === "string" ? b.token : undefined,
        );
        return json(res, "error" in res ? 400 : 200);
      }

      // GET /api/games/:code/ws?pid=&token=
      if (parts[3] === "ws") return stub.fetch(req);

      // POST /api/games/:code/notices  (service worker, after a push)
      if (parts[3] === "notices" && req.method === "POST") {
        const b = await body(req);
        const res = await stub.takeNotices(String(b.playerId ?? ""), String(b.token ?? ""));
        return res ? json({ notices: res }) : json({ error: "forbidden" }, 403);
      }
    }

    // GET /api/vapid -> public key for push subscriptions
    if (parts[1] === "vapid") {
      const keys = await keyStore(env).getKeys();
      return json({ publicKey: keys.publicKey });
    }

    return json({ error: "Not found" }, 404);
  },
} satisfies ExportedHandler<Env>;
