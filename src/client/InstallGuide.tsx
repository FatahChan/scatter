import { useEffect, useState } from "react";
import qrcode from "qrcode-generator";
import { detectPlatform, isStandalone, useInstallPrompt, type Platform } from "./pwa";

const ShareIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden className="inline-icon">
    <path d="M12 3v12M7 8l5-5 5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);
const PlusIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden className="inline-icon">
    <rect x="3" y="3" width="18" height="18" rx="4" fill="none" stroke="currentColor" strokeWidth="2" />
    <path d="M12 8v8M8 12h8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

function Qr({ text }: { text: string }) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return <div className="qr" dangerouslySetInnerHTML={{ __html: qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true }) }} />;
}

/** Step-by-step install help for whatever device you're on. */
export function InstallGuide({ link }: { link?: string }) {
  const [platform, setPlatform] = useState<Platform>(detectPlatform);
  const install = useInstallPrompt();
  const [copied, setCopied] = useState(false);
  const url = link ?? location.href;

  useEffect(() => {
    const mq = window.matchMedia("(display-mode: standalone)");
    const l = () => setPlatform(detectPlatform());
    mq.addEventListener?.("change", l);
    return () => mq.removeEventListener?.("change", l);
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      prompt("Copy this link", url);
    }
  };

  return (
    <div className="guide">
      {platform === "installed" && (
        <p className="ok-line">✓ Scatter is installed. You're all set.</p>
      )}

      {platform === "android" && (
        <>
          {install ? (
            <>
              <p>Install Scatter so it opens full screen and can send you alerts.</p>
              <button className="btn primary big" onClick={install}>
                Install Scatter
              </button>
            </>
          ) : (
            <ol className="steps">
              <li>Tap the <b>⋮</b> menu in the top corner of Chrome.</li>
              <li>Tap <b>Add to Home screen</b> (or <b>Install app</b>).</li>
              <li>Tap <b>Install</b>, then open Scatter from your home screen.</li>
            </ol>
          )}
        </>
      )}

      {platform === "ios-safari" && (
        <>
          <p>On iPhone, Scatter can only send alerts once it's on your Home Screen.</p>
          <ol className="steps">
            <li>
              <span>
                Tap the <b>•••</b> button at the bottom right, then <b>Share</b> <ShareIcon />.{" "}
                <span className="muted">(Older iPhones: tap Share in the toolbar.)</span>
              </span>
            </li>
            <li>
              <span>
                Tap <b>View More</b>, then <b>Add to Home Screen</b> <PlusIcon />.{" "}
                <span className="muted">(Older iPhones: scroll down to find it.)</span>
              </span>
            </li>
            <li>
              Tap <b>Add</b>, then open <b>Scatter</b> from your Home Screen.
            </li>
          </ol>
        </>
      )}

      {platform === "ios-other" && (
        <>
          <p>
            Installing on iPhone works best from <b>Safari</b>.
          </p>
          <ol className="steps">
            <li>Copy the link below.</li>
            <li>Open Safari and paste it in the address bar.</li>
            <li>
              <span>
                Tap <b>•••</b> → <b>Share</b> <ShareIcon /> → <b>View More</b> → <b>Add to Home Screen</b> <PlusIcon />.
              </span>
            </li>
          </ol>
          <button className="btn" onClick={copy}>
            {copied ? "Copied!" : "Copy link"}
          </button>
        </>
      )}

      {platform === "in-app" && (
        <>
          <p>
            You opened this inside another app. It can't install Scatter or share your location reliably.
          </p>
          <ol className="steps">
            <li>
              Tap the <b>⋯</b> or <b>⋮</b> menu in this screen.
            </li>
            <li>
              Choose <b>Open in browser</b> (or <b>Open in Safari / Chrome</b>).
            </li>
          </ol>
          <p className="muted">No menu? Copy the link and paste it into your browser.</p>
          <button className="btn" onClick={copy}>
            {copied ? "Copied!" : "Copy link"}
          </button>
        </>
      )}

      {platform === "desktop" && (
        <>
          <p>Scatter is played outside on your phone. Scan this to open it there:</p>
          <Qr text={url} />
          {install && (
            <button className="btn" onClick={install}>
              Install on this computer anyway
            </button>
          )}
        </>
      )}
    </div>
  );
}

const DISMISS_KEY = "scatter:install-dismissed";

/** Small nudge shown until you install or dismiss it. */
export function InstallBanner({ onOpen }: { onOpen: () => void }) {
  const [hidden, setHidden] = useState(() => {
    try {
      return isStandalone() || localStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      return isStandalone();
    }
  });
  if (hidden) return null;
  const inApp = detectPlatform() === "in-app";
  return (
    <div className="banner">
      <button className="banner-main" onClick={onOpen}>
        <b>{inApp ? "Open in your browser" : "Install Scatter"}</b>
        <span>{inApp ? "This in-app browser can't run the game well." : "Full screen + alerts when your phone is locked."}</span>
      </button>
      <button
        className="banner-x"
        aria-label="Dismiss"
        onClick={() => {
          try {
            localStorage.setItem(DISMISS_KEY, "1");
          } catch {
            /* ignore */
          }
          setHidden(true);
        }}
      >
        ✕
      </button>
    </div>
  );
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
