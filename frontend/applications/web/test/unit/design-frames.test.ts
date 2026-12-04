import { catalogStates } from "@starter/design-catalog/catalog/states";
import {
  designCatalogUrl,
  designEditorFileUrl,
  designFrameFile,
} from "@starter/design-catalog/urls";
import { describe, expect, it } from "vitest";

import { characterListStates } from "../../../../opendesign/prototypes/characters/v2/scenarios.ts";
import { catalog, descriptors } from "../../design/catalog";

import { characterFrame } from "~/utils/designFrames";

describe("переход в OpenDesign", () => {
  it("открывает исходный HTML состояния в редакторе своего проекта", () => {
    const project =
      "http://localhost:7456/team/api/projects/demo/raw/index.html#frame=x";
    expect(
      designEditorFileUrl(project, "prototypes/profile/v1/ошибка имени.html"),
    ).toBe(
      "http://localhost:7456/team/projects/demo/files/prototypes/profile/v1/" +
        encodeURIComponent("ошибка имени.html"),
    );
    for (const path of [
      "opendesign-build/v1/screens/home/default.html",
      "prototypes/orders/../secret.html",
    ]) {
      expect(designEditorFileUrl(project, path)).toBeUndefined();
    }
    expect(
      designEditorFileUrl(
        "file:///review/index.html",
        "prototypes/profile/index.html",
      ),
    ).toBeUndefined();
  });
  it("показывает в витрине каждый собранный фрейм через доступные переключатели", () => {
    const expected = descriptors.flatMap(({ group, states }) =>
      Object.keys(states).map(
        (state) => `opendesign-build/v1/${group}/${state}.html`,
      ),
    );
    const reachable = catalog.sections
      .filter((section) => section.id !== "prototypes")
      .flatMap((section) =>
        section.items.flatMap((item) => {
          const choices = item.controls.reduce<string[][]>(
            (paths, control) =>
              paths.flatMap((path) =>
                control.options.map((option) => [...path, option.id]),
              ),
            [[]],
          );
          const frames: Record<string, string> = item.frames;
          return choices.map((path) => frames[path.join("/")]).filter(Boolean);
        }),
      );
    expect(reachable.sort()).toEqual(expected.sort());
  });

  it("открывает все сочетания состояния списка и формы в одном проекте", () => {
    for (const [id, { list, dialog }] of Object.entries(characterListStates)) {
      const frame = characterFrame(list, dialog);
      expect(frame).toBe("screens/characters/" + id);
      expect(
        designCatalogUrl("https://design.example/projects/demo", frame),
      ).toContain(encodeURIComponent(designFrameFile(frame)));
    }
    expect(characterFrame("empty", "invalid")).toBe(
      "screens/characters/empty-invalid",
    );
  });

  it("разрешает обе стороны каждой объявленной пары по зарегистрированному состоянию", () => {
    const states = catalogStates(catalog.sections);
    for (const descriptor of descriptors) {
      for (const [id, path] of Object.entries(descriptor.artifacts ?? {})) {
        const file = designFrameFile(descriptor.group + "/" + id);
        expect(
          states.filter(
            (state) => state.file === file && state.artifact === path,
          ),
        ).toHaveLength(1);
      }
    }
  });

  it.each([
    "https://design.example/team/projects/demo",
    "https://design.example/team/projects/demo/files/index.html",
    "https://design.example/team/api/projects/demo/raw/index.html#frame=previous",
  ])("открывает компонент в витрине проекта из %s", (project) => {
    const url = new URL(
      designCatalogUrl(project, "components/text-field/with-error")!,
    );
    expect(url.origin + url.pathname).toBe(
      "https://design.example/team/api/projects/demo/raw/index.html",
    );
    expect(new URLSearchParams(url.hash.slice(1)).get("frame")).toBe(
      "opendesign-build/v1/components/text-field/with-error.html",
    );
  });

  it.each([
    "",
    "wrong origin",
    "https://design.example/",
    "javascript:alert(1)",
    "https://user:password@design.example/projects/demo",
  ])("скрывает ссылку при недопустимой настройке %s", (value) => {
    expect(designCatalogUrl(value, "screens/home/default")).toBeUndefined();
  });
});
