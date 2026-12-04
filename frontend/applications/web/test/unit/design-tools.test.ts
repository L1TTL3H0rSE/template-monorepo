import { expect, it } from "vitest";

import {
  designToolsOptions,
  localFrameUrl,
  publicationUrl,
} from "../../app/utils/designTools";

const config = {
  opendesignProjectUrl: "http://localhost:3001/projects/demo",
  designLocalShowcaseUrl: "http://localhost:5173/",
  designShowcaseUrl: "https://showcase.example/designer",
  designShowcaseRevision: "a".repeat(64),
  designFeedbackApiBase: "/design-feedback/v1",
  designFeedbackEnabled: false,
  appBuildId: "build-1",
};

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
