import { describe, expect, it } from "vitest";

import { catalog } from "../../design/catalog";
import { catalogStates } from "../../design/catalog/states";
import { groups } from "../../design/frames";

import {
  characterFrame,
  characterProfileFrame,
  designCatalogUrl,
  designEditorFileUrl,
  designFrameFile,
  dialogStates,
  listStates,
  profileStates,
} from "~/utils/designFrames";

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
    const expected = Object.entries(groups).flatMap(([group, states]) =>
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
          return choices.map((path) => frames[path.join("/")]);
        }),
      );
    expect(reachable.sort()).toEqual(expected.sort());
  });

  it("открывает все сочетания состояния списка и формы в одном проекте", () => {
    for (const list of listStates) {
      for (const dialog of dialogStates) {
        const frame = characterFrame(list, dialog);
        const key = frame.split("/").pop()!;
        expect(groups["screens/characters"]).toHaveProperty(key);
        const file = `opendesign-build/v1/${frame}.html`;
        const url = new URL(
          designCatalogUrl(
            "https://design.example/projects/demo/conversations/open?debug=1#tab",
            frame,
          )!,
        );
        expect(url.pathname).toBe("/api/projects/demo/raw/index.html");
        expect(url.search).toBe("");
        expect(new URLSearchParams(url.hash.slice(1)).get("frame")).toBe(file);
      }
    }
    expect(characterFrame("empty", "invalid")).toBe(
      "screens/characters/empty-invalid",
    );
  });

  it("разрешает каждое состояние профиля по уникальному пути Vue и HTML", () => {
    const states = catalogStates(catalog.sections);
    for (const state of profileStates) {
      const file = designFrameFile(characterProfileFrame(state));
      const artifact = `prototypes/profile/v1/${state}.html`;
      const matches = states.filter(
        (entry) => entry.file === file || entry.artifact === artifact,
      );
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({ file, artifact });
      expect(states.some((entry) => entry.file === artifact)).toBe(false);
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
