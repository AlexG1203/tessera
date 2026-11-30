/**
 * CSV for the attendee export (RFC 4180): a byte-order mark so Excel reads UTF-8, CRLF line ends, every field quoted when it
 * contains a comma, quote, newline or carriage return, and quotes doubled. A cell that starts with = + - @ tab or CR is
 * prefixed with an apostrophe so a spreadsheet never runs it as a formula (CSV injection).
 */
const NEEDS_QUOTES = /[",\r\n]/;
const FORMULA = /^[=+\-@\t\r]/;

export function csvCell(value: string | number | null | undefined): string {
  let s = value === null || value === undefined ? "" : String(value);
  if (FORMULA.test(s)) s = `'${s}`;
  return NEEDS_QUOTES.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: Array<Array<string | number | null | undefined>>): string {
  return "﻿" + [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
