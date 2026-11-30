/**
 * The camera sees the same QR code many times a second. This decides which sightings become a check. Pure (no clock, no camera), so it is unit tested.
 *
 *  - A code is accepted ONCE. While the guest holds the phone up, every later frame of the same code is ignored, even after the result sheet closes:
 *    otherwise a valid guest would be checked in, then immediately shown "Already entered" by their own phone.
 *  - A DIFFERENT code is accepted as soon as the previous check is finished and the cooldown has passed, so a queue moves quickly.
 *  - The same code is accepted again only after the camera has stopped seeing any code for a moment (the phone was lowered), or after a long time.
 *  - Nothing is accepted while a check is running.
 *  - Anything that is not shaped like a ticket code (a poster, a shop QR, a wifi code) is ignored, never sent to the server as a "scan".
 *
 * Two separate clocks: `acceptedAt` (when the current code was accepted: the same-code window runs from here) and `finishedAt` (when the last check
 * ended: the cooldown runs from here). They are not the same moment, and treating them as one made the window slide forward with every check.
 */
export interface GateState { last: string | null; acceptedAt: number; finishedAt: number; lastSeenAt: number; busy: boolean }
export const COOLDOWN_MS = 1200;      // between the end of one check and the start of the next
export const SAME_CODE_MS = 8000;     // the same code, still in view, is not accepted again for this long after it was accepted
export const LOWERED_MS = 1500;       // no ticket seen for this long = the phone was lowered, so the same code may be scanned again

export const initialGate = (): GateState => ({ last: null, acceptedAt: 0, finishedAt: 0, lastSeenAt: 0, busy: false });

/** A ticket code is a signed token: three base64url parts, separated by dots, of a sensible size. */
export function looksLikeTicket(text: string): boolean {
  return text.length >= 60 && text.length <= 2048 && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(text);
}

export type Decision = { accept: true; next: GateState } | { accept: false; next: GateState; reason: "busy" | "not_a_ticket" | "cooldown" | "same_code" };

/** A frame in which a QR code was read (or null when none was). Returns whether to send it, and the new state. */
export function onFrame(state: GateState, text: string | null, now: number): Decision {
  if (text === null || !looksLikeTicket(text)) return { accept: false, reason: "not_a_ticket", next: state };
  const lowered = state.lastSeenAt !== 0 && now - state.lastSeenAt >= LOWERED_MS;   // a gap with no ticket in view: the phone went down and came up
  const seen: GateState = { ...state, lastSeenAt: now };
  if (state.busy) return { accept: false, reason: "busy", next: seen };
  if (now - state.finishedAt < COOLDOWN_MS) return { accept: false, reason: "cooldown", next: seen };
  if (text === state.last && !lowered && now - state.acceptedAt < SAME_CODE_MS) return { accept: false, reason: "same_code", next: seen };
  return { accept: true, next: { last: text, acceptedAt: now, finishedAt: state.finishedAt, lastSeenAt: now, busy: true } };
}

/** The check finished (whatever its result): the gate listens again, and the cooldown starts from now. */
export const finished = (state: GateState, now: number): GateState => ({ ...state, busy: false, finishedAt: now });
