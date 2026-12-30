import { describe, it, expect } from "vitest";
import { moderateText } from "../src/moderation";

describe("baseline moderation", () => {
  it("allows ordinary text", () => {
    expect(moderateText("Hello there!").allowed).toBe(true);
  });
  it("flags an explicit threat pattern for review", () => {
    const result = moderateText("I will hurt you");
    expect(result.allowed).toBe(false);
    expect(result.severity).toBe("critical");
  });
});
