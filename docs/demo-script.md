# Demo script (about 6 minutes)

Before you start: `npx supabase start`, `npm run seed:reset`, `npm run dev`. Password for every demo account: `Demo!2026`. The whole world is fictional and no card is charged.

The Crew hold is 90 seconds in the blueprint story; the local demo server can shorten it with `DEMO_HOLD_SECONDS`.

## 1. The attendee (Maya)

1. Open `/`. The feed loads with the hero and collections.
2. Type **"electronic in Bucharest this weekend under 40 euros"** in Ask. The chips show what was understood; the results are **Nocturne: Warehouse 07** then **Concrete Sunrise**, each with a one-line reason.
3. Open Nocturne. Early Bird is sold out and disabled; General Admission shows **60 left**; prices are all-in (€29.52).
4. Sign in as `maya@demo.tessera.test`. Pick General Admission, **Buy with friends**, 3 seats, **Create plan**. The plan page shows three seats, an invite link and one countdown. The event page now shows **57 left**.
5. In a second browser sign in as `luca@demo.tessera.test`, open the link, **Join this plan**, pay with `4242 4242 4242 4242`. Both countdowns agree.
6. Maya pays. Her seat turns **Paid**. One seat stays open.
7. Wait for the countdown. The open seat is released, the plan reads partially completed, availability returns to **58**, and the two paid tickets are untouched.
8. `/account/tickets`, open the ticket: status badge, a QR that refreshes with a visible countdown.

Side story: Maya buys one Concrete Sunrise ticket (€16.00) without a plan.

## 2. The organizer (Dani, then Mihai)

1. Sign in as `dani@nocturne.demo.test`. Studio opens on the overview: key numbers, sales of the last 8 weeks, pace on Nocturne (1,090 of 1,200). No other organization's data appears.
2. **Events → New event**. Fill Basics, Story, pick the Cluj Cultural Hall (300 seats), choose dates.
3. Tickets: add Early Bird 200 and General 150. It is refused: *Tiers total 350; capacity is 300.* Add General at 100 instead.
4. Add a lineup act. Clear the summary and open **Review and publish**: the checklist shows the blocker; **Fix in step 1**, then publish.
5. In another browser as Maya: the event is already in Explore and Ask. Buy one ticket.
6. Back in Studio, **Attendees** shows Maya's order within seconds; **Export CSV**.
7. Sign in as `mihai@nocturne.demo.test`: Studio is **view only**; there is no New event button, and direct API edits answer 403/404.

## 3. The door (Tudor)

1. Run `npm run demo:tokens` in a terminal to get fresh signed codes (a code lives 60 seconds).
2. Sign in as `tudor@nocturne.demo.test`. The Door opens on Nocturne with **0 / 1,200 inside** and a chip saying the entry window check is disabled for the demo. **Scan with the camera** points the phone at a guest's Living Ticket (it admits each ticket once, however long it is held up); the paste field below it takes the codes from `npm run demo:tokens`, which is the easiest way to show every result on a laptop with no phone.
3. Paste Maya's code, **Check ticket**: green **Valid**, Maya R., General Admission. **Next**: 1 inside.
4. Paste it again: red **Already entered**, with the time and gate of the first scan.
5. Paste an old code: **Code expired, ask the guest to refresh**.
6. Paste the refunded ticket's code: **Refunded or cancelled ticket**. Paste another event's code: **Wrong event**, with no holder shown.
7. **Lookup → "luca"**: found by name, no email shown. **Let in**, pick a reason (*Phone not working*), confirm. It is recorded as a manual entry in the audit log.

## If something goes wrong

- Build or tests act strangely after a computer restart: Docker Desktop and Supabase stop with it. Start Docker, then `npx supabase start`.
- The world looks used (counts differ from the script): `npm run seed:reset`.
- The "this weekend" query returns nothing: the seeded calendar is anchored to 29 Nov – 5 Dec 2026. Reset to shift it.
- No Stripe or Anthropic keys: expected. Payments use the mock provider and Ask uses its rules mode; both say so on screen.
- `npm run proof` runs this whole script automatically, twice, each time from a fresh reset.
