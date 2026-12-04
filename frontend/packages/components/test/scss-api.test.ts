import { resolve } from "node:path";

import { compile, compileString } from "sass-embedded";
import { describe, expect, it } from "vitest";

const scss = resolve(import.meta.dirname, "../src/assets/scss");

describe("SCSS API", () => {
  it("не создаёт CSS при импорте без использования", () => {
    expect(compile(resolve(scss, "api.scss")).css).toBe("");
  });

  it("публикует токены типографики, радиусов и брейкпоинтов для браузера", () => {
    const { css } = compile(resolve(scss, "global.scss"));
    expect(css).toContain("--type-h-st-2-font-size: 0.75rem;");
    expect(css).toContain("--radius-medium: 0.5rem;");
    expect(css).toContain("--breakpoint-tablet: 767px;");
  });

  it("сохраняет миксины и переменные без глобальных правил", () => {
    const { css } = compileString(
      `@use "api" as *;
       .sample {
         @include typography(h-st-2);
         @include focus-ring;
         border-radius: $radius-small;
       }`,
      { loadPaths: [scss] },
    );

    expect(css).toContain("font-size: var(--type-h-st-2-font-size)");
    expect(css).toContain(
      "outline: 2px solid var(--primary-focus-visible-color)",
    );
    expect(css).toContain("border-radius:");
    expect(css).not.toContain(":root");
  });
});
