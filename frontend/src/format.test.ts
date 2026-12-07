import { describe, expect, it } from "vitest";
import {
  errorMessage,
  extractionLabel,
  hostLabel,
  readingStateLabel,
  readingTime,
  relativeTime,
  startsWithFileURL,
  typeLabel,
} from "./format";

describe("format", () => {
  it("labels content types", () => {
    expect(typeLabel("blog")).toBe("Blog");
    expect(typeLabel("x_post")).toBe("X Post");
    expect(typeLabel("tech_report")).toBe("Tech Report");
    expect(typeLabel("paper")).toBe("Paper");
    expect(typeLabel("other")).toBe("Item");
  });

  it("labels reading and extraction states", () => {
    expect(readingStateLabel("unread")).toBe("Unread");
    expect(readingStateLabel("reading")).toBe("Reading");
    expect(readingStateLabel("finished")).toBe("Finished");
    expect(extractionLabel({ extractionState: "pending" })).toBe("Extracting");
    expect(extractionLabel({ extractionState: "failed", failureCode: "restricted" })).toBe("Restricted");
    expect(extractionLabel({ extractionState: "failed", failureCode: "missing_body" })).toBe(
      "Extraction failed",
    );
    expect(extractionLabel({ extractionState: "succeeded" })).toBe("Ready");
  });

  it("formats reading time", () => {
    expect(readingTime(0)).toBe("Reading time pending");
    expect(readingTime(1)).toBe("1 min read");
    expect(readingTime(12.4)).toBe("12 min read");
  });

  it("labels sources", () => {
    expect(hostLabel({ source: "arXiv", canonicalUrl: "https://arxiv.org/abs/1806.10254" })).toBe("arXiv");
    expect(hostLabel({ source: "", canonicalUrl: "https://www.example.com/a" })).toBe("example.com");
    expect(hostLabel({ source: "PDF file", canonicalUrl: "file:///tmp/paper.pdf" })).toBe("Local PDF");
    expect(startsWithFileURL({ canonicalUrl: "file:///tmp/paper.pdf" })).toBe(true);
  });

  it("formats relative acquisition dates", () => {
    const now = new Date(2026, 1, 10, 12, 0, 0);
    expect(relativeTime(new Date(2026, 1, 10, 8, 0, 0).toISOString(), now)).toBe("Today");
    expect(relativeTime(new Date(2026, 1, 9, 23, 0, 0).toISOString(), now)).toBe("Yesterday");
    expect(relativeTime(new Date(2026, 1, 7, 9, 0, 0).toISOString(), now)).toBe("3 days ago");
    expect(relativeTime("not a date", now)).toBe("Unknown date");
  });

  it("unwraps stable error prefixes", () => {
    expect(errorMessage(new Error("ReaderService.ListInbox: invalid_request: enter a URL"))).toBe(
      "Enter a URL",
    );
    expect(errorMessage("not_found: the item does not exist")).toBe("The item does not exist");
  });
});
