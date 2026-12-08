export type StepTarget =
  | { element: string }
  | {
      role:
        | "button"
        | "textbox"
        | "dialog"
        | "link"
        | "checkbox"
        | "combobox"
        | "tab"
        | "option"
        | "heading";
      name: string;
    };
export type ScenarioStep = StepTarget & { htmlFrame?: string } & (
    | { action: "click" | "visible" | "hidden" | "focused" }
    | { action: "fill" | "select" | "value" | "text" | "press"; value: string }
  );
export type DesignScenario = {
  id: string;
  title: string;
  fixture?: string;
  steps: ScenarioStep[];
};

export type ObservedFocus = { tag: string; element?: string };
export type ScenarioEvent = {
  type: "click" | "input" | "change" | "keydown" | "submit";
  count: number;
};
export type ScenarioObservation = {
  target: "missing" | "multiple" | "hidden" | "visible";
  matchesExpected?: boolean;
  focus?: { before: ObservedFocus; after: ObservedFocus };
  dialogs?: { before: number; after: number };
  events: ScenarioEvent[];
};
export type ScenarioStepResult = {
  step: number;
  expected: ScenarioStep;
  passed: boolean;
  reason?: string;
  actual?: ScenarioObservation;
};
export function checkScenarios(scenarios: DesignScenario[]) {
  const ids = new Set<string>();
  for (const scenario of scenarios) {
    if (
      !/^[a-z][a-z0-9-]*$/u.test(scenario.id) ||
      ids.has(scenario.id) ||
      !scenario.title?.trim() ||
      !scenario.steps.length ||
      scenario.steps.length > 100
    ) {
      throw new Error("Проверьте сценарий " + scenario.id);
    }
    ids.add(scenario.id);
    for (const step of scenario.steps) {
      if (
        (step.htmlFrame !== undefined &&
          !/^(?:screens|components)\/[\w-]+\/[\w-]+$/u.test(step.htmlFrame)) ||
        ("element" in step
          ? !/^[\w-]+$/u.test(step.element)
          : !step.name ||
            ![
              "button",
              "textbox",
              "dialog",
              "link",
              "checkbox",
              "combobox",
              "tab",
              "option",
              "heading",
            ].includes(step.role)) ||
        ![
          "click",
          "visible",
          "hidden",
          "focused",
          "fill",
          "select",
          "value",
          "text",
          "press",
        ].includes(step.action) ||
        (["fill", "select", "value", "text", "press"].includes(step.action) &&
          (!("value" in step) || typeof step.value !== "string")) ||
        (step.action === "press" &&
          !/^(?:Enter|Escape|Tab|Shift\+Tab|Space|Arrow(?:Up|Down|Left|Right)|Home|End)$/u.test(
            step.value,
          ))
      ) {
        throw new Error("Некорректный шаг " + scenario.id);
      }
    }
  }
  return scenarios;
}
