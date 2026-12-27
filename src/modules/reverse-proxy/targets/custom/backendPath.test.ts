import { describe, expect, it } from "vitest";
import {
  backendPathExample,
  normalizeBackendPath,
  validateBackendPath,
} from "./backendPath";

describe("backend path", () => {
  it("normalizes like the server", () => {
    expect(normalizeBackendPath(undefined)).toBeUndefined();
    expect(normalizeBackendPath("/")).toBeUndefined();
    expect(normalizeBackendPath(" /app/ ")).toBe("/app");
    expect(normalizeBackendPath("/a/b")).toBe("/a/b");
  });

  it("accepts plain paths", () => {
    for (const p of ["", "/", "/app", "/app/", "/a/b-c_d.e", "/.well-known/x"])
      expect(validateBackendPath(p), p).toBeUndefined();
  });

  it("refuses what the server refuses", () => {
    for (const p of [
      "app",
      "/..",
      "/a/../b",
      "/./a",
      "//evil",
      "/a//b",
      "/a?x",
      "/a#x",
      "/a%2e",
      "/a\\b",
      "/a;b",
      "/a b",
      "/" + "a".repeat(512),
    ])
      expect(validateBackendPath(p), p).toBeDefined();
  });

  it("shows where a page ends up", () => {
    expect(backendPathExample("/app/")).toBe("/app/page");
    expect(backendPathExample("")).toBe("/page");
    expect(backendPathExample("/app", { location: "/ui" })).toBe("/app/page");
    expect(
      backendPathExample("/app", { location: "/ui", preserve: true }),
    ).toBe("/app/ui/page");
  });
});
