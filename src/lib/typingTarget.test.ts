import { afterEach, describe, expect, it } from "vitest";
import { isDiffCodeTarget, isTypingTarget } from "./typingTarget";

/** Builds `html` in the document and returns the element marked `data-target`. */
function target(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.querySelector<HTMLElement>("[data-target]")!;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("isTypingTarget", () => {
  it("is true for a plain text input", () => {
    expect(isTypingTarget(target(`<input data-target />`))).toBe(true);
  });

  it("is true for a textarea", () => {
    expect(isTypingTarget(target(`<textarea data-target></textarea>`))).toBe(true);
  });

  it("is true for a select", () => {
    expect(isTypingTarget(target(`<select data-target></select>`))).toBe(true);
  });

  it("is true for a contenteditable element", () => {
    expect(isTypingTarget(target(`<div contenteditable data-target></div>`))).toBe(true);
  });

  it("is false for an element whose contenteditable is false", () => {
    expect(isTypingTarget(target(`<div contenteditable="false" data-target></div>`))).toBe(false);
  });

  it("is false for Monaco's hidden textarea", () => {
    const el = target(`<div class="monaco-editor"><textarea class="inputarea" data-target></textarea></div>`);
    expect(isTypingTarget(el)).toBe(false);
  });

  it("is false for Monaco's EditContext input", () => {
    const el = target(`<div class="monaco-editor"><div class="native-edit-context" data-target></div></div>`);
    expect(isTypingTarget(el)).toBe(false);
  });

  it("is true for a text field in a view zone inside the editor", () => {
    const el = target(
      `<div class="monaco-editor"><div class="alfredo-monaco-zone"><textarea data-target></textarea></div></div>`,
    );
    expect(isTypingTarget(el)).toBe(true);
  });

  it("is false for the body", () => {
    expect(isTypingTarget(document.body)).toBe(false);
  });

  it("is false for null", () => {
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe("isDiffCodeTarget", () => {
  it("is true for Monaco's hidden textarea", () => {
    const el = target(`<div class="monaco-editor"><textarea class="inputarea" data-target></textarea></div>`);
    expect(isDiffCodeTarget(el)).toBe(true);
  });

  it("is true for Monaco's EditContext input", () => {
    const el = target(`<div class="monaco-editor"><div class="native-edit-context" data-target></div></div>`);
    expect(isDiffCodeTarget(el)).toBe(true);
  });

  it("is false for a text field in a view zone inside the editor", () => {
    const el = target(
      `<div class="monaco-editor"><div class="alfredo-monaco-zone"><textarea data-target></textarea></div></div>`,
    );
    expect(isDiffCodeTarget(el)).toBe(false);
  });

  it("is false outside an editor", () => {
    expect(isDiffCodeTarget(target(`<textarea data-target></textarea>`))).toBe(false);
    expect(isDiffCodeTarget(document.body)).toBe(false);
    expect(isDiffCodeTarget(null)).toBe(false);
  });
});
