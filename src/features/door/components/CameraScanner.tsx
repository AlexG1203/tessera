"use client";

import jsQR from "jsqr";
import { useEffect, useRef, useState } from "react";
import { finished, initialGate, onFrame, type GateState } from "../scan-gate";

type Detector = { detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>> };
type DetectorCtor = new (opts: { formats: string[] }) => Detector;

const WHY: Record<string, string> = {
  NotAllowedError: "Camera access was blocked. Allow the camera for this site in the browser settings, or paste the code instead.",
  NotFoundError: "No camera was found on this device. Paste the code instead.",
  NotReadableError: "The camera is being used by another app. Close it and try again, or paste the code instead.",
  SecurityError: "The camera needs a secure (https) connection. Paste the code instead.",
};

/**
 * The Door's camera (the same check as the paste field: it only produces a string). It reads about 15 frames a second with the browser's own
 * BarcodeDetector where there is one, else with jsQR; `scan-gate` decides which sightings become a check, so a guest holding a phone up is
 * checked ONCE. The camera is switched off the moment the tab is hidden, the Door switches to Lookup, or the page closes.
 * Nothing is recorded or uploaded: a frame is decoded in memory and dropped.
 */
export function CameraScanner({ onToken, resultOpen, disabled }: { onToken: (token: string) => Promise<void>; resultOpen: boolean; disabled: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const gate = useRef<GateState>(initialGate());
  const paused = useRef(false);
  const [state, setState] = useState<"off" | "starting" | "on" | "error">("off");
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  // while a result sheet is on screen, or the Door is offline, no frame is turned into a check
  useEffect(() => { paused.current = resultOpen || disabled; }, [resultOpen, disabled]);

  useEffect(() => {
    if (!running) return;
    let stream: MediaStream | null = null;
    let stopped = false;
    let timer: number | undefined;
    const stop = () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      if (video.current) video.current.srcObject = null;
    };

    (async () => {
      setState("starting"); setError(null);
      if (!navigator.mediaDevices?.getUserMedia) { setError(WHY.SecurityError!); setState("error"); setRunning(false); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }, audio: false });
      } catch (e) {
        setError(WHY[(e as DOMException).name] ?? "The camera could not be started. Paste the code instead.");
        setState("error"); setRunning(false); return;
      }
      if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
      const v = video.current!;
      v.srcObject = stream;
      await v.play().catch(() => undefined);
      setState("on");

      const Native = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
      const detector = Native ? new Native({ formats: ["qr_code"] }) : null;
      canvas.current ??= document.createElement("canvas");

      const read = async (): Promise<string | null> => {
        if (v.readyState < 2 || v.videoWidth === 0) return null;
        if (detector) {
          try { return (await detector.detect(v))[0]?.rawValue ?? null; } catch { /* fall through to jsQR */ }
        }
        const c = canvas.current!;
        const w = Math.min(v.videoWidth, 640), h = Math.round((v.videoHeight * w) / v.videoWidth);   // a smaller frame decodes faster and a ticket QR is large
        c.width = w; c.height = h;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        if (!ctx) return null;
        ctx.drawImage(v, 0, 0, w, h);
        return jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" })?.data ?? null;
      };

      const tick = async () => {
        if (stopped) return;
        const now = Date.now();
        if (!paused.current) {
          const text = await read().catch(() => null);
          const d = onFrame(gate.current, text, now);
          gate.current = d.next;
          if (d.accept && text) {
            try { await onToken(text); } finally { gate.current = finished(gate.current, Date.now()); }
          }
        }
        if (!stopped) timer = window.setTimeout(tick, 66);
      };
      void tick();
    })();

    const hide = () => { if (document.hidden) setRunning(false); };
    document.addEventListener("visibilitychange", hide);
    return () => { document.removeEventListener("visibilitychange", hide); stop(); setState("off"); };
  }, [running, onToken]);

  return (
    <div className="space-y-3">
      {running ? (
        <div className="relative overflow-hidden rounded-md border border-control bg-black">
          <video ref={video} playsInline muted aria-label="Camera view" className="aspect-square w-full object-cover" />
          <div aria-hidden className="pointer-events-none absolute inset-8 rounded-md border-2 border-white/80" />
          <p role="status" className="absolute inset-x-0 bottom-0 bg-black/60 px-3 py-2 text-center text-sm text-white">
            {state === "starting" ? "Starting the camera…" : "Point the camera at the guest's ticket"}
          </p>
        </div>
      ) : null}
      {error ? <p role="alert" className="text-sm font-medium text-danger">{error}</p> : null}
      <button type="button" onClick={() => { gate.current = initialGate(); setRunning((r) => !r); }} aria-pressed={running}
        className="min-h-14 w-full rounded-sm border-2 border-control text-lg font-semibold">{running ? "Turn the camera off" : "Scan with the camera"}</button>
    </div>
  );
}
