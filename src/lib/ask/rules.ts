import type { DateIntent } from "./dates";
import { CATEGORY_VALUES, emptyModelFilters, type ModelFilters, type Season, type Vocabulary } from "./types";

/**
 * The deterministic interpreter (plan 33.8): no network, no model. It is the fallback for every model failure and the
 * whole product when no API key is configured. It produces the same ModelFilters object the model would, so everything
 * after it (grounding, search, ranking, reasons) is shared.
 */

/** Fold diacritics, lower-case, collapse spaces. "Timișoara" and "timisoara" are the same word. */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

const CONTROL = new RegExp("[\\u0000-\\u001f\\u007f]", "g");
const EMOJI = /\p{Extended_Pictographic}/gu;
/** Step 1 of the pipeline: at most 200 characters, no control characters, no emoji. */
export function cleanQuery(raw: string): { text: string; truncated: boolean } {
  const stripped = raw.replace(CONTROL, " ").replace(EMOJI, " ").replace(/\s+/g, " ").trim();
  return { text: stripped.slice(0, 200), truncated: stripped.length > 200 };
}

/** City names people actually type. Keys are folded. */
export const CITY_ALIASES: Record<string, string> = {
  bucuresti: "Bucharest", bucharest: "Bucharest",
  cluj: "Cluj-Napoca", "cluj napoca": "Cluj-Napoca", "cluj-napoca": "Cluj-Napoca",
  sibiu: "Sibiu", brasov: "Brasov", timisoara: "Timisoara", iasi: "Iasi", constanta: "Constanta", mamaia: "Mamaia",
};

const CATEGORY_WORDS: Array<[RegExp, (typeof CATEGORY_VALUES)[number]]> = [
  [/\bfestivals?\b/, "festival"],
  [/\b(concerts?|gigs?)\b/, "concert"],
  [/\b(clubs?|parties|party|raves?)\b/, "club"],
  [/\b(conferences?|summits?|meetups?)\b/, "conference"],
  [/\b(sports?|races?)\b/, "sports"],
  [/\b(cultural|culture|theatre|theater|comedy)\b/, "culture"],
];

/** Words that mean a tag the vocabulary spells differently. */
const TAG_SYNONYMS: Array<[RegExp, string]> = [
  [/\bstand[ -]?up\b/, "stand-up"],
  [/\belectronic music\b/, "electronic"],
  [/\btechnology\b/, "tech"],
];

const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_ABBR = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const monthOf = (w: string): number | null => {
  const i = MONTH_NAMES.indexOf(w);
  if (i >= 0) return i + 1;
  const j = MONTH_ABBR.indexOf(w);
  return j >= 0 && w.length === 3 ? j + 1 : null;
};
const SEASON_OF: Record<string, Season> = { spring: "spring", summer: "summer", autumn: "autumn", fall: "autumn", winter: "winter" };

const STOP = new Set(["event", "events", "something", "anything", "for", "me", "the", "a", "an", "show", "find", "some", "any", "good", "nice", "fun", "to", "go", "i", "want", "looking", "in", "on", "at", "of", "and", "or", "with", "near", "around", "this", "next", "under", "below", "than", "less", "up", "max", "maximum", "euro", "euros", "eur", "tickets", "ticket", "music"]);

export interface RulesResult {
  filters: ModelFilters;
  /** the part of the sentence nothing recognised, kept for the plain-text fallback */
  leftover: string;
  /** a place the user named that is not in the vocabulary */
  unknownCities: string[];
}

function extractPrice(t: string): { eur: number | null; rest: string } {
  const patterns = [
    /\b(?:under|below|less than|up to|max(?:imum)?|cheaper than|no more than)\s*(?:€|eur\s*)?(\d+(?:[.,]\d{1,2})?)\s*(?:€|eur(?:os?)?)?/,
    /<=?\s*(?:€|eur\s*)?(\d+(?:[.,]\d{1,2})?)/,
    /€\s*(\d+(?:[.,]\d{1,2})?)/,
    /\b(\d+(?:[.,]\d{1,2})?)\s*(?:€|euros?|eur)\b/,
  ];
  for (const re of patterns) {
    const m = re.exec(t);
    if (m) return { eur: Number(m[1]!.replace(",", ".")), rest: t.replace(m[0], " ") };
  }
  return { eur: null, rest: t };
}

function extractDate(t: string): { intent: DateIntent; rest: string } {
  const take = (re: RegExp, intent: DateIntent) => { const m = re.exec(t); return m ? { intent, rest: t.replace(m[0], " ") } : null; };
  const explicit = /\b(\d{4}-\d{2}-\d{2})\s*(?:to|until|-)\s*(\d{4}-\d{2}-\d{2})\b/.exec(t);
  if (explicit) return { intent: { kind: "range", from: explicit[1], to: explicit[2] }, rest: t.replace(explicit[0], " ") };
  const single = /\b(\d{4}-\d{2}-\d{2})\b/.exec(t);
  if (single) return { intent: { kind: "range", from: single[1], to: single[1] }, rest: t.replace(single[0], " ") };

  const fixed =
    take(/\b(?:today|tonight)\b/, { kind: "today" }) ??
    take(/\btomorrow\b/, { kind: "tomorrow" }) ??
    take(/\bnext weekend\b/, { kind: "next_weekend" }) ??
    take(/\b(?:this )?weekend\b/, { kind: "this_weekend" }) ??
    take(/\bnext week\b/, { kind: "next_week" }) ??
    take(/\bthis week\b/, { kind: "this_week" }) ??
    take(/\bnext month\b/, { kind: "next_month" }) ??
    take(/\bthis month\b/, { kind: "this_month" });
  if (fixed) return fixed;

  const season = /\b(?:this |next |in )?(spring|summer|autumn|fall|winter)\b/.exec(t);
  if (season) return { intent: { kind: "season", season: SEASON_OF[season[1]!]! }, rest: t.replace(season[0], " ") };

  // "in January", "january 2027", "jan"
  const month = /\b(?:in |during |for )?(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)(?:\s+(20\d{2}))?\b/.exec(t);
  if (month) {
    const w = month[1] === "sept" ? "sep" : month[1]!;
    const n = monthOf(w);
    if (n && !(w === "may" && !/\bin may\b|\bmay 20\d{2}\b|^may\b/.test(t))) {
      return { intent: { kind: "month", month: n, year: month[2] ? Number(month[2]) : null }, rest: t.replace(month[0], " ") };
    }
  }
  return { intent: { kind: "none" }, rest: t };
}

export function interpretWithRules(raw: string, vocab: Vocabulary): RulesResult {
  const f = emptyModelFilters();
  let t = ` ${fold(raw)} `;

  // price
  const price = extractPrice(t);
  if (price.eur !== null) { f.max_price_eur = price.eur; t = price.rest; }

  // dates
  const date = extractDate(t);
  t = date.rest;
  if (date.intent.kind !== "none") {
    f.date_kind = date.intent.kind;
    f.date_month = date.intent.month ?? null;
    f.date_season = date.intent.season ?? null;
    f.date_year = date.intent.year ?? null;
    f.date_from = date.intent.from ?? null;
    f.date_to = date.intent.to ?? null;
  }

  // cities: the vocabulary and the alias map, then "in <Word>" that nothing recognised
  const knownCities = new Map<string, string>();
  for (const c of vocab.cities) knownCities.set(fold(c), c);
  for (const [alias, canon] of Object.entries(CITY_ALIASES)) if (!knownCities.has(alias)) knownCities.set(alias, canon);
  // Longest alias first (so "cluj napoca" is not eaten by "cluj"), then report them in the order the user wrote them.
  const found: Array<{ canon: string; at: number }> = [];
  for (const [alias, canon] of [...knownCities].sort((a, b) => b[0].length - a[0].length)) {
    const re = new RegExp(`\\b${alias.replace(/[-\s]/g, "[-\\s]")}\\b`);
    const m = re.exec(t);
    if (m) { if (!found.some((x) => x.canon === canon)) found.push({ canon, at: m.index }); t = t.replace(re, " "); }
  }
  f.cities = found.sort((a, b) => a.at - b.at).map((x) => x.canon).slice(0, 4);
  const unknownCities: string[] = [];
  const inWord = /\bin ([a-z][a-z-]{2,})\b/g;
  for (const m of t.matchAll(inWord)) {
    const w = m[1]!;
    if (STOP.has(w) || monthOf(w) || SEASON_OF[w] || MONTH_NAMES.includes(w) || vocab.tags.map(fold).includes(w)) continue;
    if (/^(the|my|a|an|front|general|town|style|person|time|advance|total)$/.test(w)) continue;
    unknownCities.push(w[0]!.toUpperCase() + w.slice(1));
    t = t.replace(m[0], " ");
  }

  // categories by keyword
  for (const [re, cat] of CATEGORY_WORDS) if (re.test(t) && !f.categories.includes(cat)) { f.categories.push(cat); t = t.replace(re, " "); }

  // tags: synonyms, then whole-word matches against the real vocabulary. A tag that is not in the data is never invented.
  for (const [re, tag] of TAG_SYNONYMS) if (re.test(t) && vocab.tags.includes(tag) && !f.tags.includes(tag)) { f.tags.push(tag); t = t.replace(re, " "); }
  for (const tag of vocab.tags) {
    const re = new RegExp(`\\b${fold(tag).replace(/[-\s]/g, "[-\\s]")}\\b`);
    if (re.test(t) && !f.tags.includes(tag)) { f.tags.push(tag); t = t.replace(re, " "); }
  }
  // "running event" -> the word "running" is a tag; "cultural" already became the category and must not also be a tag
  f.tags = f.tags.slice(0, 6);

  // family and age
  if (/\b(family|families|kids|children|family-friendly)\b/.test(t)) { f.family_friendly = true; t = t.replace(/\b(family|families|kids|children|family-friendly)\b/, " "); }
  const age = /\b(\d{1,2})[ -]?(?:year|yr)s?[ -]?old\b/.exec(t);
  if (age) { f.attendee_age = Number(age[1]); t = t.replace(age[0], " "); }

  // availability
  if (/\b(available|still has tickets|not sold out|tickets left)\b/.test(t)) { f.available_only = true; t = t.replace(/\b(available|still has tickets|not sold out|tickets left)\b/, " "); }

  const leftover = t.split(" ").filter((w) => w && !STOP.has(w)).join(" ");
  return { filters: f, leftover, unknownCities };
}
