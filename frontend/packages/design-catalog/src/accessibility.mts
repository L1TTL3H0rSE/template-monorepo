import type { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "playwright";

import { catalogStates } from "./catalog/states.ts";
import {
  artifactPreviewHref,
  frameId,
  matchesArtifactFixture,
} from "./model.ts";
import type { CatalogSection } from "./model.ts";
import type { runScenario } from "./runScenario.mts";

export type AuditSelection = {
  id: string;
  side: "vue" | "html" | "nuxt";
  device: string;
  profile?: string;
  element?: string;
  scenario?: string;
  variant?: string;
  through?: number;
  fixture?: string;
};

export function auditFrame(
  sections: CatalogSection[],
  selection: AuditSelection,
) {
  const { id, side, fixture } = selection;
  const state = catalogStates(sections).find(
    (entry) => (frameId(entry.file) ?? entry.file) === id,
  );
  if (!state) {
    throw new Error("Состояние не зарегистрировано: " + id);
  }
  const vue = frameId(state.file);
  if (side === "nuxt" && vue) {
    const query = new URLSearchParams({
      "capture-route": vue,
      device: selection.device,
    });
    if (fixture) {
      query.set("fixture", fixture);
    }
    return "?" + query;
  }
  if (side === "vue" && vue) {
    const query = new URLSearchParams({ frame: vue });
    if (fixture) {
      query.set("fixture", fixture);
    }
    return "frame.html?" + query;
  }
  if (
    side === "html" &&
    matchesArtifactFixture(
      state.item,
      fixture,
      state.values.join("/"),
      selection.variant,
    )
  ) {
    const path = vue
      ? artifactPreviewHref(
          state.item,
          state.values.join("/"),
          fixture,
          selection.variant,
        )
      : state.file;
    if (path) {
      return "__design__/" + path;
    }
  }
  throw new Error(
    `У состояния ${id} нет стороны ${side} для выбранной фикстуры.`,
  );
}

export async function analyzeDesignState(
  Axe: typeof AxeBuilder,
  page: Page,
  selection: Pick<AuditSelection, "id" | "side" | "fixture"> &
    Partial<Pick<AuditSelection, "profile" | "device">>,
  rules?: Parameters<AxeBuilder["options"]>[0]["rules"],
) {
  const audit = new Axe({ page })
    .options({ rules })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  if (selection.side === "nuxt") {
    audit.include(["iframe[data-design-native]", "html"]);
  }
  const { violations } = await audit.analyze();
  return {
    ...selection,
    mode: "isolated" as const,
    violations: violations.map(({ id, nodes }) => ({
      rule: id,
      targets: nodes.map(({ target, failureSummary }) => ({
        element: JSON.stringify(target),
        detail: failureSummary,
      })),
    })),
  };
}

export type AuditResult = Awaited<ReturnType<typeof analyzeDesignState>> & {
  marker?: "matched" | "missing" | "hidden" | "ambiguous";
  observedFrame?: string;
  scenarioResult?: Awaited<ReturnType<typeof runScenario>>;
  checkpoint?: {
    id: string;
    through: number;
    fixture?: string;
    variant?: string;
  };
  screenshot?: string;
  rendered?: string;
};
