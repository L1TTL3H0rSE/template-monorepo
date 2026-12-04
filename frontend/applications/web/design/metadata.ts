import type { FrameGroup } from "@starter/design-catalog/model";
import {
  assembleCatalog,
  frameGroupsWithExamples,
  withPublication,
} from "@starter/design-catalog/model";

import { sections } from "./sections";
import publication from "../../../opendesign/publish.json";
const descriptions = import.meta.glob<FrameGroup>(
  ["../app/**/*.frames.ts", "../../../packages/components/src/**/*.frames.ts"],
  { eager: true, import: "default" },
);
const examples = import.meta.glob<string>(
  [
    "../app/**/*.examples/*.vue",
    "../../../packages/components/src/**/*.examples/*.vue",
  ],
  { eager: true, import: "default", query: "?raw" },
);
export const catalog = withPublication(
  assembleCatalog(frameGroupsWithExamples(descriptions, examples), sections),
  publication,
);
