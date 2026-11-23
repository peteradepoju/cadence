import { describe, expect, it } from "vitest";
import { applyFormat, continueList, toggleCheck } from "../components/notes";

const run = (text: string, start: number, end: number, act: Parameters<typeof applyFormat>[3]) => applyFormat(text, start, end, act);

describe("the writing toolbar", () => {
  it("wraps the selection in the right marks", () => {
    expect(run("hello world", 0, 5, "bold").value).toBe("**hello** world");
    expect(run("hello world", 0, 5, "italic").value).toBe("*hello* world");
    expect(run("hello world", 0, 5, "underline").value).toBe("++hello++ world");
    expect(run("hello world", 0, 5, "mark").value).toBe("==hello== world");
    expect(run("hello world", 0, 5, "strike").value).toBe("~~hello~~ world");
    expect(run("hello world", 0, 5, "code").value).toBe("`hello` world");
  });

  it("leaves the selection where you can keep typing", () => {
    const r = run("hello", 0, 5, "underline");
    expect(r.value.slice(r.start, r.end)).toBe("hello");
  });

  it("offers a placeholder when nothing is selected", () => {
    const r = run("", 0, 0, "bold");
    expect(r.value).toBe("**text**");
    expect(r.value.slice(r.start, r.end)).toBe("text");
  });

  it("turns lines into lists and back again", () => {
    const text = "one\ntwo";
    const listed = run(text, 0, text.length, "ul").value;
    expect(listed).toBe("- one\n- two");
    expect(run(listed, 0, listed.length, "ul").value).toBe(text); // pressing it again undoes it
    expect(run(text, 0, text.length, "ol").value).toBe("1. one\n2. two");
    expect(run(text, 0, text.length, "check").value).toBe("- [ ] one\n- [ ] two");
    expect(run(text, 0, text.length, "quote").value).toBe("> one\n> two");
  });

  it("swaps one line format for another instead of stacking them", () => {
    const bullets = run("one", 0, 3, "ul").value;
    expect(run(bullets, 0, bullets.length, "ol").value).toBe("1. one");
  });

  it("builds a table you can type straight into", () => {
    const r = run("", 0, 0, "table");
    expect(r.value).toContain("| Column | Column |");
    expect(r.value).toContain("| --- | --- |");
    expect(r.value.slice(r.start, r.end)).toBe("Column"); // the first heading is selected
  });

  it("makes a link with the address ready to replace", () => {
    const r = run("Anthropic", 0, 9, "link");
    expect(r.value).toBe("[Anthropic](https://)");
    expect(r.value.slice(r.start, r.end)).toBe("https://");
  });
});

describe("typing in a list", () => {
  it("starts the next item, keeping bullets, numbers and boxes", () => {
    expect(continueList("- one", 5)!.value).toBe("- one\n- ");
    expect(continueList("1. one", 6)!.value).toBe("1. one\n2. ");
    expect(continueList("- [ ] one", 9)!.value).toBe("- [ ] one\n- [ ] ");
    expect(continueList("> quoted", 8)!.value).toBe("> quoted\n> ");
  });

  it("ends the list on an empty item", () => {
    expect(continueList("- one\n- ", 8)!.value).toBe("- one\n");
  });

  it("keeps indentation", () => {
    expect(continueList("  - one", 7)!.value).toBe("  - one\n  - ");
  });

  it("does nothing on an ordinary line", () => {
    expect(continueList("just words", 10)).toBeNull();
  });
});

describe("checklists", () => {
  it("ticks and unticks", () => {
    expect(toggleCheck("- [ ] milk", 0)).toBe("- [x] milk");
    expect(toggleCheck("- [x] milk", 0)).toBe("- [ ] milk");
  });
  it("only touches the line you ticked", () => {
    expect(toggleCheck("- [ ] a\n- [ ] b", 1)).toBe("- [ ] a\n- [x] b");
  });
});
