import { useEffect, useRef, useState } from "react";
import { MAX_CLIP_MS, type RadioClip } from "../shared/protocol";
import type { useGame } from "./useGame";
import { ago } from "./format";

type Game = ReturnType<typeof useGame>;

function pickMime() {
  const candidates = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"];
  return candidates.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ?? "";
}

async function blobToBase64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Team-only push-to-talk clips plus text chat. */
export function Radio({ game, me }: { game: Game; me: string }) {
  const [recording, setRecording] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const rec = useRef<{ mr: MediaRecorder; started: number; stream: MediaStream; timer: ReturnType<typeof setTimeout> } | null>(null);
  const supported = typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

  const start = async () => {
    if (rec.current || !supported) return;
    setMicError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const mime = pickMime();
      const mr = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 24_000 } : undefined);
      const chunks: Blob[] = [];
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const ms = Date.now() - (rec.current?.started ?? Date.now());
        rec.current = null;
        setRecording(false);
        if (ms < 400) return; // accidental tap
        const blob = new Blob(chunks, { type: mr.mimeType || mime || "audio/webm" });
        game.send({ type: "radio", mime: blob.type, data: await blobToBase64(blob), ms });
      };
      mr.start();
      const timer = setTimeout(() => stop(), MAX_CLIP_MS);
      rec.current = { mr, started: Date.now(), stream, timer };
      setRecording(true);
      navigator.vibrate?.(30);
    } catch {
      setMicError("Microphone blocked. Allow it in your browser settings.");
    }
  };

  const stop = () => {
    const r = rec.current;
    if (!r) return;
    clearTimeout(r.timer);
    if (r.mr.state !== "inactive") r.mr.stop();
  };

  useEffect(() => () => stop(), []);

  return (
    <div className="radio">
      <ClipList clips={game.clips} me={me} onDone={game.dismissClip} />

      {supported ? (
        <button
          className={`ptt ${recording ? "on" : ""}`}
          onPointerDown={(e) => {
            e.preventDefault();
            (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
            start();
          }}
          onPointerUp={stop}
          onPointerCancel={stop}
          onContextMenu={(e) => e.preventDefault()}
        >
          {recording ? "Release to send" : "Hold to talk"}
        </button>
      ) : (
        <p className="muted">Voice isn't supported in this browser. Use text below.</p>
      )}
      {micError && <p className="error">{micError}</p>}
      <p className="muted small center-text">Only your team hears this. Clips are up to 15 s and aren't saved.</p>

      <div className="chat">
        <ul>
          {game.chat.slice(-30).map((l) => (
            <li key={l.id} className={l.from === me ? "mine" : ""}>
              <b>{l.from === me ? "You" : l.name}</b> {l.text}
              <span className="muted small"> {ago(Date.now() - l.t)}</span>
            </li>
          ))}
        </ul>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            game.send({ type: "chat", text });
            setText("");
          }}
        >
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Message your team" maxLength={280} />
          <button className="btn small primary">Send</button>
        </form>
      </div>
    </div>
  );
}

function ClipList({ clips, me, onDone }: { clips: RadioClip[]; me: string; onDone: (id: string) => void }) {
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const autoplayed = useRef(new Set<string>());

  const play = (c: RadioClip) => {
    audio.current?.pause();
    const a = new Audio(`data:${c.mime};base64,${c.data}`);
    audio.current = a;
    setPlaying(c.id);
    a.onended = () => {
      setPlaying(null);
      onDone(c.id);
    };
    a.play().catch(() => setPlaying(null));
  };

  // play new clips as they arrive while the radio is open
  useEffect(() => {
    const next = clips.find((c) => c.from !== me && !autoplayed.current.has(c.id));
    if (next && !playing) {
      autoplayed.current.add(next.id);
      play(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clips, playing]);

  if (!clips.length) return null;
  return (
    <ul className="clips">
      {clips.map((c) => (
        <li key={c.id}>
          <button className="btn small" onClick={() => play(c)}>
            {playing === c.id ? "▶︎ playing" : "▶︎ play"}
          </button>
          <span>
            <b>{c.name}</b> · {Math.round(c.ms / 1000)}s
          </span>
        </li>
      ))}
    </ul>
  );
}
