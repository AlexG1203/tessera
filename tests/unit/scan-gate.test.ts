import { describe, expect, it } from "vitest";
import { COOLDOWN_MS, finished, initialGate, looksLikeTicket, onFrame, SAME_CODE_MS } from "../../src/features/door/scan-gate";

const A = "eyJhbGciOiJFZERTQSJ9.eyJ0aWQiOiJhYWFhYWFhYS1hYWFhLWFhYWEtYWFhYS1hYWFhYWFhYWFhYWEifQ.c2lnbmF0dXJlLWJ5dGVzLWhlcmUtYWFhYWFhYWFhYQ";
const B = A.replace("YWFhYQ", "YmJiYg");

describe("what looks like a ticket", () => {
  it("accepts a three-part token of sensible size", () => { expect(looksLikeTicket(A)).toBe(true); });
  it("ignores everything else a camera might see", () => {
    for (const t of ["", "hello", "https://example.com/menu", "WIFI:S:cafe;T:WPA;P:secret;;", "a.b.c", `${A}.extra`, "x".repeat(3000), `${A} `, "eyJ.hdr.sig with spaces and more than sixty characters in total here"]) expect(looksLikeTicket(t), t.slice(0, 30)).toBe(false);
  });
});

describe("the scan gate", () => {
  it("accepts the first sight of a ticket, and is busy until the check finishes", () => {
    const d = onFrame(initialGate(), A, 10_000);
    expect(d.accept).toBe(true);
    expect(d.next.busy).toBe(true);
    const again = onFrame(d.next, B, 10_100);
    expect(again).toMatchObject({ accept: false, reason: "busy" });
  });

  it("sees the same code at 15 frames a second and accepts it exactly once, even after the result sheet closes", () => {
    let s = initialGate(), accepted = 0, t = 10_000;
    for (let i = 0; i < 120; i++) {                       // 8 seconds of the guest holding the phone up
      const d = onFrame(s, A, t);
      s = d.next;
      if (d.accept) { accepted++; s = finished(s, t + 300); }   // the check takes 300 ms and the sheet closes
      t += 66;
    }
    expect(accepted).toBe(1);
  });

  it("a different ticket right after is accepted once the cooldown has passed, not before", () => {
    let s = onFrame(initialGate(), A, 10_000).next;
    s = finished(s, 10_300);
    expect(onFrame(s, B, 10_300 + COOLDOWN_MS - 1)).toMatchObject({ accept: false, reason: "cooldown" });
    expect(onFrame(s, B, 10_300 + COOLDOWN_MS).accept).toBe(true);
  });

  /** A camera delivers a frame about every 66 ms. Hold `text` in view from `from` to `to` (null = nothing in view), returning the state and how many frames were accepted. */
  const hold = (state: ReturnType<typeof initialGate>, text: string | null, from: number, to: number, checkMs = 300) => {
    let s = state, accepted = 0, doneAt = -1;
    for (let t = from; t <= to; t += 66) {
      if (doneAt >= 0 && t >= doneAt) { s = finished(s, doneAt); doneAt = -1; }
      const d = onFrame(s, text, t);
      s = d.next;
      if (d.accept) { accepted++; doneAt = t + checkMs; }
    }
    if (doneAt >= 0 && doneAt <= to) s = finished(s, doneAt);
    return { s, accepted };
  };

  it("the same ticket is accepted again after the phone is lowered and raised, not while it stays in view", () => {
    const first = hold(initialGate(), A, 10_000, 11_800);                 // held up for 1.8 s: one check
    expect(first.accepted).toBe(1);
    const stillThere = hold(first.s, A, 11_866, 13_000);                  // still held up: nothing new
    expect(stillThere.accepted).toBe(0);
    const lowered = hold(stillThere.s, null, 13_066, 15_000);             // phone down for ~2 s
    const raised = hold(lowered.s, A, 15_066, 15_600);                    // raised again: a fresh check
    expect(raised.accepted).toBe(1);
  });

  it("the same ticket is accepted again after a long time even if it was never lowered", () => {
    const first = hold(initialGate(), A, 10_000, 10_000 + SAME_CODE_MS - 100);
    expect(first.accepted).toBe(1);                                       // held for the whole window: still one
    const later = hold(first.s, A, 10_000 + SAME_CODE_MS - 34, 10_000 + SAME_CODE_MS + 800);
    expect(later.accepted).toBe(1);                                       // past the window: allowed again
  });

  it("something that is not a ticket never starts a check and never makes the gate busy", () => {
    const d = onFrame(initialGate(), "https://example.com", 10_000);
    expect(d).toMatchObject({ accept: false, reason: "not_a_ticket" });
    expect(d.next.busy).toBe(false);
    expect(onFrame(d.next, A, 10_001).accept).toBe(true);
    expect(onFrame(initialGate(), null, 1)).toMatchObject({ accept: false });
  });

  it("a finished check always reopens the gate, whatever the result", () => {
    const s = finished(onFrame(initialGate(), A, 10_000).next, 10_500);
    expect(s.busy).toBe(false);
    expect(s.finishedAt).toBe(10_500);
  });
});
