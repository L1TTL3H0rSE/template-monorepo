import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { h } from "vue";

import "../src/assets/scss/global.scss";
import type { BadgeTone } from "../src/components/Badge.vue";
import Badge from "../src/components/Badge.vue";

const tones: BadgeTone[] = [
  "neutral",
  "primary",
  "success",
  "warning",
  "error",
  "info",
];

function luminance(color: string) {
  expect(color).toMatch(/^rgb\(\d+, \d+, \d+\)$/u);
  const channels = color.match(/\d+/gu)?.map(Number) ?? [];
  return [0.2126, 0.7152, 0.0722].reduce((total, weight, index) => {
    const channel = (channels[index] ?? 0) / 255;
    const linear =
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    return total + linear * weight;
  }, 0);
}

describe("Badge", () => {
  it.each(tones)(
    "сохраняет контраст 4.5:1 для %s с заливкой и subtle",
    (tone) => {
      for (const subtle of [false, true]) {
        const wrapper = mount(Badge, {
          props: { label: tone, tone, subtle },
          attachTo: document.body,
        });
        try {
          const style = getComputedStyle(wrapper.element);
          const foreground = luminance(style.color);
          const background = luminance(style.backgroundColor);
          const ratio =
            (Math.max(foreground, background) + 0.05) /
            (Math.min(foreground, background) + 0.05);
          expect(ratio, `${tone}, subtle=${subtle}`).toBeGreaterThanOrEqual(
            4.5,
          );
        } finally {
          wrapper.unmount();
        }
      }
    },
  );

  it("сохраняет форму и заливку warning в обоих состояниях", async () => {
    const wrapper = mount(
      {
        setup: () => () =>
          h(
            "div",
            {
              "data-testid": "warning-badges",
              style: {
                display: "inline-flex",
                gap: "8px",
                padding: "8px",
                background: "var(--background-secondary-color)",
              },
            },
            [false, true].map((subtle) =>
              h(Badge, {
                label: "\u00a0",
                tone: "warning",
                subtle,
                style: { inlineSize: "64px" },
              }),
            ),
          ),
      },
      { attachTo: document.body },
    );
    try {
      await expect
        .element(page.getByTestId("warning-badges"))
        .toMatchScreenshot("warning-filled-and-subtle");
    } finally {
      wrapper.unmount();
    }
  });
});
