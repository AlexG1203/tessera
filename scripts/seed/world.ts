/**
 * The demo world: PURE DATA, no I/O. The single place where the blueprint's catalog (§12) lives.
 * Prices are stored as FACE price in cents; the all-in price (face + fee_cents) is what the blueprint prints and what
 * tests/unit/seed-world.test.ts checks against a literal copy of the blueprint table.
 * Dates are reference-week LOCAL (Europe/Bucharest) wall-clock strings; see ./dates.ts.
 */
export type Category = "festival" | "concert" | "club" | "conference" | "sports" | "culture";
export type OrgKey = "nocturne" | "halcyon" | "stage" | "carpathian" | "saltwave";

export interface TierSeed { name: string; faceCents: number; sold: number; quantity: number; description?: string }
export interface EventSeed {
  key: string; slug: string; title: string; org: OrgKey; category: Category; tags: string[];
  city: string; venue: { name: string; capacity: number; shared?: boolean }; start: string; end: string; doors?: string;
  salesStartDaysBefore: number; capacity: number; ageMin: number | null; refundPolicy: "none" | "until_7_days_before" | "until_start";
  maxPerOrder: number; featured: boolean; status: "published" | "completed"; summary: string; description: string;
  tiers: TierSeed[]; performers: Array<{ name: string; role: string; headliner?: boolean; slot?: string }>;
  faq: Array<{ q: string; a: string }>; promo?: { code: string; percent: number };
  refunded?: number; checkins?: number;
}

export const ORGS: Record<OrgKey, { name: string; slug: string; description: string }> = {
  nocturne: { name: "Nocturne Collective", slug: "nocturne-collective", description: "Independent club nights in Romania." },
  halcyon: { name: "Halcyon Live", slug: "halcyon-live", description: "Arena and hall concerts." },
  stage: { name: "Stage & Summit", slug: "stage-and-summit", description: "Comedy, conferences and sport." },
  carpathian: { name: "Carpathian Arts", slug: "carpathian-arts", description: "Folk, jazz and festivals across the Carpathians." },
  saltwave: { name: "Saltwave Productions", slug: "saltwave-productions", description: "Coastal festivals." },
};

const E = (euros: number) => euros * 100;
const faq = (extra?: { q: string; a: string }): Array<{ q: string; a: string }> => [
  { q: "What time do doors open?", a: "Doors open before the start time shown on this page. Arrive early to avoid queues." },
  { q: "Can I bring a bag?", a: "Small bags are fine. Large bags and backpacks may be refused at the door." },
  { q: "Is the venue accessible?", a: "Yes. Contact the organizer before the event if you need assistance." },
  ...(extra ? [extra] : []),
];

export const EVENTS: EventSeed[] = [
  {
    key: "nocturne", slug: "nocturne-warehouse-07", title: "Nocturne: Warehouse 07", org: "nocturne", category: "club",
    tags: ["techno", "house", "electronic"], city: "Bucharest", venue: { name: "Warehouse 07", capacity: 1200 },
    start: "2026-12-05 22:00", end: "2026-12-06 05:00", doors: "2026-12-05 21:00", salesStartDaysBefore: 61, capacity: 1200,
    ageMin: 18, refundPolicy: "until_7_days_before", maxPerOrder: 8, featured: true, status: "published",
    summary: "A night of techno and house in a converted warehouse.",
    description: "Nocturne returns to Warehouse 07 with a long, hypnotic night of techno and house. Three floors of sound, a Fast Lane entrance for guests who want to skip the queue, and a closing set as the sun comes up.",
    tiers: [
      { name: "Early Bird", faceCents: E(22), sold: 200, quantity: 200 },
      { name: "General Admission", faceCents: E(28), sold: 740, quantity: 800 },
      { name: "Fast Lane", faceCents: E(40), sold: 150, quantity: 200, description: "Priority entrance." },
    ],
    performers: [
      { name: "Mira Voss", role: "Headliner", headliner: true, slot: "2026-12-06 02:00" },
      { name: "Dacian", role: "Live set", slot: "2026-12-06 00:30" },
      { name: "Nadia K.", role: "Opening", slot: "2026-12-05 22:00" },
    ],
    faq: faq({ q: "Is there an age limit?", a: "Yes, this event is 18+. Bring photo ID." }),
  },
  {
    key: "concrete", slug: "concrete-sunrise", title: "Concrete Sunrise", org: "nocturne", category: "club",
    tags: ["house", "disco", "electronic"], city: "Bucharest", venue: { name: "Sunrise Yard", capacity: 600 },
    start: "2026-12-06 06:00", end: "2026-12-06 12:00", salesStartDaysBefore: 61, capacity: 600, ageMin: 18,
    refundPolicy: "none", maxPerOrder: 8, featured: false, status: "published",
    summary: "The after-party: house and disco as the city wakes up.",
    description: "Keep the night going with a morning of house and disco in an open courtyard.",
    tiers: [{ name: "General Admission", faceCents: E(15), sold: 280, quantity: 600 }],
    performers: [{ name: "Dacian", role: "Headliner", headliner: true }, { name: "Solenne", role: "Disco set" }],
    faq: faq(),
  },
  {
    key: "halcyon", slug: "halcyon-arena-night", title: "Halcyon Arena Night", org: "halcyon", category: "concert",
    tags: ["trance", "edm", "electronic"], city: "Bucharest", venue: { name: "Halcyon Arena", capacity: 5000 },
    start: "2026-12-05 20:00", end: "2026-12-05 23:59", salesStartDaysBefore: 61, capacity: 5000, ageMin: 16,
    refundPolicy: "until_7_days_before", maxPerOrder: 8, featured: false, status: "published",
    summary: "Trance and EDM on the big stage.",
    description: "An arena night of trance and EDM with full production.",
    tiers: [
      { name: "General", faceCents: E(45), sold: 300, quantity: 4000 },
      { name: "VIP", faceCents: E(90), sold: 100, quantity: 1000 },
    ],
    performers: [{ name: "Astra Kline", role: "Headliner", headliner: true }, { name: "Tidal Echo", role: "Support" }],
    faq: faq(),
  },
  {
    key: "lowlight", slug: "lowlight", title: "Lowlight", org: "nocturne", category: "club", tags: ["techno", "electronic"],
    city: "Cluj-Napoca", venue: { name: "Lowlight Cellar", capacity: 450 }, start: "2026-12-05 23:00", end: "2026-12-06 05:00",
    salesStartDaysBefore: 61, capacity: 450, ageMin: 18, refundPolicy: "none", maxPerOrder: 6, featured: false, status: "published",
    summary: "Techno in a candlelit cellar.", description: "A small, dark room and a heavy sound system. Sold out.",
    tiers: [{ name: "General Admission", faceCents: E(12), sold: 450, quantity: 450 }],
    performers: [{ name: "Vanta", role: "Headliner", headliner: true }], faq: faq(),
  },
  {
    key: "stageleft", slug: "stage-left-comedy-night", title: "Stage Left Comedy Night", org: "stage", category: "culture",
    tags: ["comedy", "stand-up"], city: "Cluj-Napoca", venue: { name: "Cluj Cultural Hall", capacity: 300, shared: true },
    start: "2027-01-09 20:00", end: "2027-01-09 22:30", salesStartDaysBefore: 21, capacity: 280, ageMin: 16,
    refundPolicy: "until_7_days_before", maxPerOrder: 8, featured: false, status: "published",
    summary: "Two comedians, one stage.", description: "An evening of stand-up from two of the best voices on the local scene.",
    tiers: [{ name: "General", faceCents: E(14), sold: 140, quantity: 280 }],
    performers: [{ name: "Teodor Lupu", role: "Headliner", headliner: true }, { name: "Ioana Mares", role: "Support" }],
    faq: faq(), promo: { code: "STAGE10", percent: 10 },
  },
  {
    key: "mercury", slug: "mercury-hall-ana-velis", title: "Mercury Hall Presents: Ana Velis", org: "halcyon", category: "concert",
    tags: ["indie", "pop"], city: "Bucharest", venue: { name: "Mercury Hall", capacity: 1500 },
    start: "2027-01-14 20:00", end: "2027-01-14 22:30", salesStartDaysBefore: 21, capacity: 1500, ageMin: null,
    refundPolicy: "until_7_days_before", maxPerOrder: 8, featured: false, status: "published",
    summary: "Indie pop in an intimate hall.", description: "Ana Velis plays her new record front to back.",
    tiers: [{ name: "General", faceCents: E(38), sold: 250, quantity: 1500 }],
    performers: [{ name: "Ana Velis", role: "Headliner", headliner: true }], faq: faq(),
  },
  {
    key: "jazz", slug: "old-town-jazz-nights", title: "Old Town Jazz Nights", org: "carpathian", category: "culture",
    tags: ["jazz", "live-music"], city: "Sibiu", venue: { name: "Old Town Cellar", capacity: 350 },
    start: "2027-01-22 20:00", end: "2027-01-22 23:30", salesStartDaysBefore: 21, capacity: 350, ageMin: null,
    refundPolicy: "until_7_days_before", maxPerOrder: 8, featured: false, status: "published",
    summary: "A quartet in a vaulted cellar.", description: "Live jazz in the old town.",
    tiers: [{ name: "General", faceCents: E(18), sold: 120, quantity: 350 }],
    performers: [{ name: "Pavel Sandu Quartet", role: "Headliner", headliner: true }], faq: faq(),
  },
  {
    key: "carpathian", slug: "carpathian-sessions", title: "Carpathian Sessions", org: "carpathian", category: "concert",
    tags: ["folk", "indie", "live-music"], city: "Cluj-Napoca", venue: { name: "Sessions Park", capacity: 2400 },
    start: "2027-02-20 18:00", end: "2027-02-20 23:30", salesStartDaysBefore: 35, capacity: 2400, ageMin: null,
    refundPolicy: "until_7_days_before", maxPerOrder: 8, featured: true, status: "published",
    summary: "A winter folk festival in one evening.", description: "Folk and indie from across the Carpathians.",
    tiers: [
      { name: "Standing", faceCents: E(35), sold: 300, quantity: 1500 },
      { name: "Seated", faceCents: E(55), sold: 200, quantity: 800 },
      { name: "VIP", faceCents: E(120), sold: 0, quantity: 100 },
    ],
    performers: [{ name: "Fire & Roots", role: "Headliner", headliner: true }, { name: "Lumea Veche", role: "Support" }], faq: faq(),
  },
  {
    key: "founders", slug: "founders-summit-ro", title: "Founders Summit RO", org: "stage", category: "conference",
    tags: ["business", "tech"], city: "Bucharest", venue: { name: "Summit Hall", capacity: 800 },
    start: "2027-03-03 09:00", end: "2027-03-03 18:00", salesStartDaysBefore: 35, capacity: 800, ageMin: null,
    refundPolicy: "until_7_days_before", maxPerOrder: 8, featured: false, status: "published",
    summary: "One day for founders and operators.", description: "Talks, workshops and networking for people building companies.",
    tiers: [
      { name: "Early Bird", faceCents: E(120), sold: 150, quantity: 200 },
      { name: "Standard", faceCents: E(180), sold: 0, quantity: 600 },
    ],
    performers: [
      { name: "Dr. Elena Marin", role: "Keynote", headliner: true, slot: "2027-03-03 09:30" },
      { name: "Cosmin Radu", role: "Speaker", slot: "2027-03-03 11:00" },
    ],
    faq: faq(),
  },
  {
    key: "run", slug: "midnight-run-10k", title: "Midnight Run 10K", org: "stage", category: "sports", tags: ["running"],
    city: "Brasov", venue: { name: "Brasov Old Town Start", capacity: 2000 }, start: "2027-04-24 23:00", end: "2027-04-25 02:00",
    salesStartDaysBefore: 35, capacity: 2000, ageMin: 16, refundPolicy: "until_start", maxPerOrder: 8, featured: false, status: "published",
    summary: "A 10 km night run through the old town.", description: "Run the old town by lantern light. Chip timing included.",
    tiers: [{ name: "Registration", faceCents: E(30), sold: 200, quantity: 2000 }],
    performers: [{ name: "Brasov Running Club", role: "Organizer", headliner: true }], faq: faq(),
  },
  {
    key: "hyperlink", slug: "hyperlink-conf", title: "Hyperlink Conf", org: "stage", category: "conference", tags: ["tech", "software"],
    city: "Timisoara", venue: { name: "Hyperlink Campus", capacity: 500 }, start: "2027-05-15 09:00", end: "2027-05-15 18:00",
    salesStartDaysBefore: 35, capacity: 500, ageMin: null, refundPolicy: "until_7_days_before", maxPerOrder: 8, featured: false, status: "published",
    summary: "A developer conference.", description: "A day of talks on software, tooling and teams.",
    tiers: [
      { name: "Student", faceCents: E(25), sold: 40, quantity: 100 },
      { name: "Standard", faceCents: E(90), sold: 20, quantity: 400 },
    ],
    performers: [
      { name: "Ada Petrescu", role: "Keynote", headliner: true, slot: "2027-05-15 09:30" },
      { name: "The Compiler Collective", role: "Panel", slot: "2027-05-15 14:00" },
    ],
    faq: faq(),
  },
  {
    key: "folia", slug: "folia-open-air", title: "Folia Open Air", org: "carpathian", category: "festival",
    tags: ["folk", "world", "family-friendly"], city: "Iasi", venue: { name: "Folia Meadow", capacity: 4000 },
    start: "2027-06-26 14:00", end: "2027-06-26 23:00", salesStartDaysBefore: 35, capacity: 4000, ageMin: 0,
    refundPolicy: "until_start", maxPerOrder: 8, featured: false, status: "published",
    summary: "A family-friendly open-air folk festival.", description: "Folk and world music on a meadow, with a kids' area.",
    tiers: [{ name: "General", faceCents: E(40), sold: 120, quantity: 4000 }],
    performers: [{ name: "Fire & Roots", role: "Headliner", headliner: true }, { name: "Zorile", role: "Support" }], faq: faq(),
  },
  {
    key: "saltwave", slug: "saltwave-festival", title: "Saltwave Festival", org: "saltwave", category: "festival",
    tags: ["pop", "electronic", "indie"], city: "Constanta", venue: { name: "Saltwave Beach Grounds", capacity: 18000 },
    start: "2027-07-16 14:00", end: "2027-07-18 23:59", salesStartDaysBefore: 70, capacity: 18000, ageMin: null,
    refundPolicy: "until_7_days_before", maxPerOrder: 10, featured: true, status: "published",
    summary: "Three days on the Black Sea coast.", description: "Pop, electronic and indie on the beach.",
    tiers: [
      { name: "3-Day Pass", faceCents: E(120), sold: 300, quantity: 12000 },
      { name: "VIP 3-Day", faceCents: E(260), sold: 150, quantity: 1500 },
      { name: "Saturday Pass", faceCents: E(55), sold: 50, quantity: 4500 },
    ],
    performers: [
      { name: "Neon Tide", role: "Headliner", headliner: true }, { name: "Sol Aurora", role: "Headliner" }, { name: "Kaya Moon", role: "Live set" },
    ],
    faq: faq(),
  },
  {
    key: "tideline", slug: "tideline", title: "Tideline", org: "saltwave", category: "festival", tags: ["pop", "dance"],
    city: "Mamaia", venue: { name: "Tideline Shore", capacity: 6000 }, start: "2027-08-06 14:00", end: "2027-08-07 23:59",
    salesStartDaysBefore: 70, capacity: 6000, ageMin: null, refundPolicy: "until_7_days_before", maxPerOrder: 8, featured: false, status: "published",
    summary: "Two days of dance music by the sea.", description: "Pop and dance on the shore.",
    tiers: [{ name: "2-Day Pass", faceCents: E(85), sold: 150, quantity: 6000 }],
    performers: [{ name: "Kaya Moon", role: "Headliner", headliner: true }, { name: "Coral Static", role: "Support" }], faq: faq(),
  },
  {
    key: "autumn", slug: "autumn-lights", title: "Autumn Lights", org: "carpathian", category: "festival", tags: ["folk", "indie"],
    city: "Sibiu", venue: { name: "Lights Park", capacity: 1200 }, start: "2026-10-17 16:00", end: "2026-10-17 23:30",
    salesStartDaysBefore: 70, capacity: 1200, ageMin: null, refundPolicy: "until_7_days_before", maxPerOrder: 8, featured: false, status: "completed",
    summary: "An autumn festival of folk and indie.", description: "A finished festival, kept for the organizer's history.",
    tiers: [
      { name: "General", faceCents: E(35), sold: 1000, quantity: 1100 },
      { name: "VIP", faceCents: E(75), sold: 80, quantity: 100 },
    ],
    performers: [{ name: "Lumea Veche", role: "Headliner", headliner: true }], faq: faq(), refunded: 12, checkins: 950,
  },
  {
    key: "velvet", slug: "velvet-basement-vol-4", title: "Velvet Basement Vol. 4", org: "nocturne", category: "club", tags: ["house", "electronic"],
    city: "Cluj-Napoca", venue: { name: "Velvet Basement", capacity: 500 }, start: "2026-11-14 22:00", end: "2026-11-15 04:00",
    salesStartDaysBefore: 56, capacity: 500, ageMin: 18, refundPolicy: "none", maxPerOrder: 6, featured: false, status: "completed",
    summary: "House music in a basement.", description: "A finished club night, kept for the organizer's history.",
    tiers: [{ name: "General", faceCents: E(15), sold: 450, quantity: 500 }],
    performers: [{ name: "Dacian", role: "Headliner", headliner: true }], faq: faq(), refunded: 9, checkins: 400,
  },
];

/** Performers used by the catalog, with the tags that feed search. */
export const PERFORMER_KINDS: Record<string, { kind: "artist" | "speaker" | "team" | "other"; tags: string[] }> = {
  "Mira Voss": { kind: "artist", tags: ["techno"] }, Dacian: { kind: "artist", tags: ["house"] }, "Nadia K.": { kind: "artist", tags: ["electronic"] },
  Solenne: { kind: "artist", tags: ["disco"] }, "Astra Kline": { kind: "artist", tags: ["trance"] }, "Tidal Echo": { kind: "artist", tags: ["edm"] },
  Vanta: { kind: "artist", tags: ["techno"] }, "Teodor Lupu": { kind: "artist", tags: ["comedy"] }, "Ioana Mares": { kind: "artist", tags: ["comedy"] },
  "Ana Velis": { kind: "artist", tags: ["indie", "pop"] }, "Pavel Sandu Quartet": { kind: "artist", tags: ["jazz"] },
  "Fire & Roots": { kind: "artist", tags: ["folk"] }, "Lumea Veche": { kind: "artist", tags: ["folk", "indie"] },
  "Dr. Elena Marin": { kind: "speaker", tags: ["business"] }, "Cosmin Radu": { kind: "speaker", tags: ["tech"] },
  "Ada Petrescu": { kind: "speaker", tags: ["software"] }, "The Compiler Collective": { kind: "team", tags: ["software"] },
  "Neon Tide": { kind: "artist", tags: ["pop"] }, "Sol Aurora": { kind: "artist", tags: ["electronic"] }, "Kaya Moon": { kind: "artist", tags: ["pop", "dance"] },
  "Coral Static": { kind: "artist", tags: ["dance"] }, "Brasov Running Club": { kind: "team", tags: ["running"] }, Zorile: { kind: "artist", tags: ["world"] },
};

export interface PersonSeed { key: string; email: string; name: string; org?: OrgKey; orgRole?: "owner" | "manager" | "viewer"; staffEvent?: string; staffRole?: "scanner" | "lead"; admin?: boolean }
export const PEOPLE: PersonSeed[] = [
  { key: "maya", email: "maya@demo.tessera.test", name: "Maya Rusu" },
  { key: "luca", email: "luca@demo.tessera.test", name: "Luca Popa" },
  { key: "dani", email: "dani@nocturne.demo.test", name: "Dani Marin", org: "nocturne", orgRole: "owner" },
  { key: "sara", email: "sara@nocturne.demo.test", name: "Sara Ionescu", org: "nocturne", orgRole: "manager" },
  { key: "mihai", email: "mihai@nocturne.demo.test", name: "Mihai Stoica", org: "nocturne", orgRole: "viewer" },
  { key: "tudor", email: "tudor@nocturne.demo.test", name: "Tudor Vasile", staffEvent: "nocturne", staffRole: "lead" },
  { key: "ioana", email: "ioana@eps.demo.test", name: "Ioana Pop", admin: true },
];
