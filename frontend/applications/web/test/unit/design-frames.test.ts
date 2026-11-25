import { describe, expect, it } from "vitest";

import { groups } from "../../design/frames";

import {
  characterFrame,
  designFileUrl,
  dialogStates,
  listStates,
} from "~/utils/designFrames";

describe("переход в OpenDesign", () => {
  it("открывает все сочетания состояния списка и формы в одном проекте", () => {
    for (const list of listStates) {
      for (const dialog of dialogStates) {
        const frame = characterFrame(list, dialog);
        const key = frame.split("/").pop()!;
        expect(groups["screens/characters"]).toHaveProperty(key);
        const file = `opendesign-build/v1/${frame}.html`;
        expect(
          designFileUrl(
            "https://design.example/projects/demo/conversations/open?debug=1#tab",
            file,
          ),
        ).toBe(`https://design.example/projects/demo/files/${file}`);
      }
    }
    expect(characterFrame("empty", "invalid")).toBe(
      "screens/characters/empty-invalid",
    );
  });

  it.each([
    "",
    "wrong origin",
    "https://design.example/",
    "javascript:alert(1)",
    "https://user:password@design.example/projects/demo",
  ])("скрывает ссылку при недопустимой настройке %s", (value) => {
    expect(designFileUrl(value, "index.html")).toBeUndefined();
  });
});
