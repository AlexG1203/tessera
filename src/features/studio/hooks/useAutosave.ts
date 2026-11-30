"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type SaveState = "idle" | "saving" | "saved" | "retrying" | "conflict" | "forbidden";

export interface AutosaveOptions {
  eventId: string;
  initialVersion: number;
  /** pending changes are sent after this many ms of quiet */
  delayMs?: number;
  /** a field-level problem the server named (e.g. a guard refused the value) */
  onFieldError?: (message: string) => void;
}

/**
 * Autosave for the event wizard (plan 36.2). `queue({ title: "x" })` merges into the pending change; after a quiet moment (or
 * `flush()`, which the wizard calls before changing step) ONE PATCH carries every pending field and the version the editor last
 * saw. The server's answer sets the new version. A 409 does not retry: it is surfaced as `conflict` so the editor can review,
 * because retrying would silently overwrite someone else's change. Network failures retry with backoff.
 */
export function useAutosave({ eventId, initialVersion, delayMs = 800, onFieldError }: AutosaveOptions) {
  const [state, setState] = useState<SaveState>("idle");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [version, setVersion] = useState(initialVersion);
  const [currentOnServer, setCurrentOnServer] = useState<number | null>(null);
  const pending = useRef<Record<string, unknown>>({});
  const versionRef = useRef(initialVersion);
  const timer = useRef<number | undefined>(undefined);
  const inflight = useRef<Promise<void> | null>(null);
  const attempt = useRef(0);
  const confirmDates = useRef(false);
  // send() schedules and re-enters itself; it lives in a ref so it can name itself without using a variable before it exists
  const sendRef = useRef<() => Promise<void>>(async () => undefined);

  const send = useCallback(async (): Promise<void> => {
    const fields = pending.current;
    if (Object.keys(fields).length === 0) return;
    pending.current = {};
    setState("saving");
    try {
      const res = await fetch(`/api/studio/events/${eventId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: versionRef.current, ...(confirmDates.current ? { confirm_date_change: true } : {}), ...fields }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        versionRef.current = body.version;
        setVersion(body.version);
        setSavedAt(new Date());
        attempt.current = 0;
        confirmDates.current = false;
        // more edits arrived while this request was in flight: send them now, on the new version
        if (Object.keys(pending.current).length) await sendRef.current(); else setState("saved");
        return;
      }
      if (res.status === 409 && body?.error?.code === "version_conflict") {
        pending.current = { ...fields, ...pending.current }; // keep the editor's unsaved values for the review step
        setCurrentOnServer(body.error.details?.current_version ?? null);
        setState("conflict");
        return;
      }
      if (res.status === 401 || res.status === 403 || res.status === 404) { pending.current = { ...fields, ...pending.current }; setState("forbidden"); return; }
      // a value the server refused (a guard or a check): do not retry it, tell the editor
      pending.current = { ...pending.current };
      onFieldError?.(body?.error?.message ?? "That value was not accepted.");
      setState("idle");
    } catch {
      // network trouble: keep the changes and retry with backoff (2, 4, 8, capped at 15 seconds)
      pending.current = { ...fields, ...pending.current };
      setState("retrying");
      attempt.current += 1;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => { inflight.current = sendRef.current(); }, Math.min(15000, 2000 * 2 ** (attempt.current - 1)));
    }
  }, [eventId, onFieldError]);
  useEffect(() => { sendRef.current = send; }, [send]);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (inflight.current) await inflight.current;
    inflight.current = sendRef.current();
    await inflight.current;
    inflight.current = null;
  }, []);

  const queue = useCallback((fields: Record<string, unknown>, opts: { confirmDates?: boolean } = {}) => {
    pending.current = { ...pending.current, ...fields };
    if (opts.confirmDates) confirmDates.current = true;
    setState((s) => (s === "conflict" || s === "forbidden" ? s : "saving"));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { inflight.current = sendRef.current(); }, delayMs);
  }, [delayMs]);

  /** After the editor chose "reload latest": adopt the server's version and drop what could not be merged. */
  const adopt = useCallback((v: number) => { versionRef.current = v; setVersion(v); pending.current = {}; setCurrentOnServer(null); setState("idle"); }, []);
  /** "Keep my changes": resend the pending fields on the server's current version. */
  const overwrite = useCallback(async () => {
    if (currentOnServer !== null) { versionRef.current = currentOnServer; setVersion(currentOnServer); }
    setState("saving");
    await flush();
  }, [currentOnServer, flush]);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  // leave the page with unsaved edits: the browser asks first
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (Object.keys(pending.current).length) { e.preventDefault(); } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  return { state, savedAt, version, currentOnServer, queue, flush, adopt, overwrite, hasPending: () => Object.keys(pending.current).length > 0 };
}
