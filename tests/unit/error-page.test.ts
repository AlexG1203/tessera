import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ErrorPage from "../../src/app/error";

const html = (error: Error & { digest?: string }) => renderToStaticMarkup(createElement(ErrorPage, { error, unstable_retry: () => {} }));

describe("the error page", () => {
  it("says what happened, offers a retry and a way out", () => {
    const out = html(new Error("boom"));
    expect(out).toContain("We could not load this page.");
    expect(out).toContain("Try again");
    expect(out).toContain('href="/"');
    expect(out).toContain("<h1");
  });
  it("shows the reference digest but never the error text", () => {
    const e = Object.assign(new Error("SECRET connection string postgres://u:p@host"), { digest: "abc123" });
    const out = html(e);
    expect(out).toContain("abc123");
    expect(out).not.toContain("SECRET");
    expect(out).not.toContain("postgres://");
  });
  it("shows no reference line when there is no digest", () => {
    expect(html(new Error("x"))).not.toContain("Reference:");
  });
});
