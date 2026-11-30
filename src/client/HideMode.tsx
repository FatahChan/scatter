import { useRef, useState } from "react";
import { clock } from "./format";
import { useWakeLock } from "./pwa";

/**
 * Near-black screen that keeps the phone awake so location keeps flowing,
 * even on iPhone where web apps can't track you once the screen locks.
 */
export function HideMode(props: {
  onExit: () => void;
  timeLeft: number;
  headstart: boolean;
  out: boolean;
  exposed: boolean;
  nextPing: number | null;
  lastToast: string | null;
}) {
  const held = useWakeLock(true);
  const [armed, setArmed] = useState(false);
  const armTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // two taps to leave, so a pocket doesn't do it by accident
  const tap = () => {
    if (armed) return props.onExit();
    setArmed(true);
    clearTimeout(armTimer.current);
    armTimer.current = setTimeout(() => setArmed(false), 2500);
  };

  return (
    <div className={`hide-mode ${props.out ? "out" : ""} ${props.exposed ? "exposed" : ""}`} onClick={tap}>
      <div className="hm-time">{clock(props.timeLeft)}</div>
      <div className="hm-status">
        {props.exposed
          ? "EXPOSED: get back in the zone"
          : props.out
            ? "Outside the zone!"
            : props.headstart
              ? "Head start: go hide"
              : "In the zone"}
      </div>
      {props.nextPing !== null && <div className="hm-sub">Next ping {clock(props.nextPing)}</div>}
      {props.lastToast && <div className="hm-sub">{props.lastToast}</div>}
      <div className="hm-foot">
        {held ? "Screen stays on. Keep Scatter open, phone in your pocket." : "Keep the screen on. Don't lock your phone."}
        <br />
        {armed ? "Tap again to exit" : "Double tap to exit"}
      </div>
    </div>
  );
}
