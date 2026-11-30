/**
 * Web Push without payload encryption: we send an empty "tickle" signed with
 * VAPID, and the service worker fetches the actual notice text from us.
 * Keys are generated once and kept in the KeyStore Durable Object, so a
 * fresh deploy needs no secrets.
 */
import { DurableObject } from "cloudflare:workers";
import type { PushSub } from "../shared/protocol";

export interface VapidKeys {
  publicKey: string; // base64url, uncompressed P-256 point
  privateJwk: JsonWebKey;
}

const b64url = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const b64urlText = (s: string) => b64url(new TextEncoder().encode(s));

export class KeyStore extends DurableObject<Env> {
  async getKeys(): Promise<VapidKeys> {
    const existing = await this.ctx.storage.get<VapidKeys>("vapid");
    if (existing) return existing;
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const raw = (await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer;
    const keys: VapidKeys = {
      publicKey: b64url(raw),
      privateJwk: (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey,
    };
    await this.ctx.storage.put("vapid", keys);
    return keys;
  }
}

export function keyStore(env: Env) {
  return env.KEYS.get(env.KEYS.idFromName("vapid"));
}

let signingKey: { jwk: string; key: CryptoKey } | null = null;

async function vapidAuth(endpoint: string, keys: VapidKeys, subject: string): Promise<string> {
  const jwkStr = JSON.stringify(keys.privateJwk);
  if (signingKey?.jwk !== jwkStr) {
    const key = await crypto.subtle.importKey(
      "jwk",
      keys.privateJwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );
    signingKey = { jwk: jwkStr, key };
  }
  const header = b64urlText(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64urlText(
    JSON.stringify({
      aud: new URL(endpoint).origin,
      exp: Math.floor(Date.now() / 1000) + 12 * 3600,
      sub: subject,
    }),
  );
  const unsigned = `${header}.${claims}`;
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signingKey.key,
    new TextEncoder().encode(unsigned),
  );
  return `vapid t=${unsigned}.${b64url(sig)}, k=${keys.publicKey}`;
}

/** Returns false when the subscription is gone and should be forgotten. */
export async function sendTickle(
  sub: PushSub,
  keys: VapidKeys,
  subject: string,
): Promise<boolean> {
  if (!sub.endpoint) return false;
  try {
    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: await vapidAuth(sub.endpoint, keys, subject),
        TTL: "120",
        Urgency: "high",
        "Content-Length": "0",
      },
    });
    if (res.status === 404 || res.status === 410) return false;
    if (!res.ok) console.warn("push failed", res.status, await res.text().catch(() => ""));
    return true;
  } catch (e) {
    console.warn("push error", e);
    return true;
  }
}
