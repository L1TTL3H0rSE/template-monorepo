import { expect, it } from "vitest";

import {
  designFrameUrl,
  designToolsOptions,
  localFrameUrl,
  publicationUrl,
} from "../../app/utils/designTools";

const config = {
  opendesignProjectUrl: "http://localhost:3001/projects/demo",
  designLocalShowcaseUrl: "http://localhost:5173/",
  designDevShowcasePath: "/demo/__opendesign/",
  designShowcaseUrl: "https://showcase.example/designer",
  designShowcaseRevision: "a".repeat(64),
  designFeedbackApiBase: "/design-feedback/v1",
  designFeedbackEnabled: false,
  appBuildId: "build-1",
};

it("открывает встроенную витрину без настроек только в dev", () => {
  const unconfigured = {
    ...config,
    opendesignProjectUrl: "",
    designLocalShowcaseUrl: "",
  };
  const origin = "http://localhost:3000";
  expect(designToolsOptions(unconfigured, false, origin)).toBeUndefined();
  expect(designToolsOptions(unconfigured, true, origin)?.localShowcase).toBe(
    origin + "/demo/__opendesign/",
  );
  expect(designToolsOptions(config, true, origin)?.localShowcase).toBe(
    config.designLocalShowcaseUrl,
  );
  const withEditor = {
    ...config,
    designLocalShowcaseUrl: "",
    designFeedbackEnabled: true,
  };
  const tools = designToolsOptions(withEditor, true, origin)!;
  expect(tools.editor).toBe(config.opendesignProjectUrl);
  expect(tools.localShowcase).toBe(origin + "/demo/__opendesign/");
  const frame = "screens/character-profile/view";
  expect(designFrameUrl(tools, frame, { fixture: "second" })).toBe(
    origin +
      "/demo/__opendesign/#frame=screens%2Fcharacter-profile%2Fview&fixture=second",
  );
  expect(designFrameUrl(tools, frame, { thread: "thread" })).toContain(
    "/designer/rev/",
  );
  expect(localFrameUrl({ editor: tools.editor }, frame, "second")).toContain(
    "&fixture=second",
  );
});

it("разделяет редактор, локальную витрину и обратную связь", () => {
  expect(designToolsOptions(config, false)).toBeUndefined();
  const local = designToolsOptions(config, true);
  expect(local?.feedback).toBeUndefined();
  expect(localFrameUrl(local!, "screens/home/default")).toBe(
    "http://localhost:5173/#frame=screens%2Fhome%2Fdefault",
  );
  const pilot = designToolsOptions(
    { ...config, designFeedbackEnabled: true },
    false,
  );
  expect(pilot?.feedback?.appBuildId).toBe("build-1");
  expect(pilot?.editor).toBeUndefined();
  expect(publicationUrl(config.designShowcaseUrl, "revisions.json").href).toBe(
    "https://showcase.example/designer/revisions.json",
  );
});

it("открывает продуктовый экран на заданной ревизии или по latest", () => {
  const pilot = designToolsOptions(
    { ...config, designFeedbackEnabled: true },
    false,
  )!;
  const frame = "screens/character-profile/view";
  const published = new URL(
    designFrameUrl(pilot, frame, { fixture: "character" })!,
  );
  expect(published.pathname).toBe(
    "/designer/rev/" + config.designShowcaseRevision + "/index.html",
  );
  expect(
    Object.fromEntries(new URLSearchParams(published.hash.slice(1))),
  ).toEqual({
    frame,
    fixture: "character",
    side: "vue",
  });
  const latest = new URL(
    designFrameUrl(pilot, "components/button/primary", { revision: "" })!,
  );
  expect(latest.pathname).toBe("/designer/latest/index.html");
  expect(new URLSearchParams(latest.hash.slice(1)).get("frame")).toBe(
    "components/button/primary",
  );
});

it("не включает обратную связь без идентификатора сборки или same-origin API", () => {
  expect(
    designToolsOptions(
      { ...config, designFeedbackEnabled: true, appBuildId: "" },
      false,
    ),
  ).toBeUndefined();
  expect(
    designToolsOptions(
      {
        ...config,
        designFeedbackEnabled: true,
        designFeedbackApiBase: "//elsewhere/api",
      },
      false,
    ),
  ).toBeUndefined();
});
