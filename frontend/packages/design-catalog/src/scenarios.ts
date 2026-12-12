export type StepTarget =
  | { element: string }
  | {
      role:
        | "alert"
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
export type ScenarioStep = StepTarget & {
  htmlFrame?: string;
  htmlVariant?: string;
  htmlFixture?: string;
} & (
    | { action: "click" | "visible" | "hidden" | "focused" }
    | { action: "fill" | "select" | "value" | "text" | "press"; value: string }
  );
export type DesignScenario = {
  id: string;
  title: string;
  kind?: "recording" | "smoke" | "assertion";
  htmlReplay?: true;
  fixture?: string;
  steps: ScenarioStep[];
  timeline?: MotionPhase[];
};

export type MotionPhase = {
  step: number;
  atMs: number;
  title: string;
};

function checkTimeline({ id, timeline, steps }: DesignScenario) {
  if (!timeline) {
    return;
  }
  if (
    !Array.isArray(timeline) ||
    timeline.length > 12 ||
    timeline[0]?.step !== 0 ||
    timeline[0]?.atMs !== 0 ||
    timeline.at(-1)?.step !== steps.length
  ) {
    throw new Error(
      "Укажите начало и конец перехода, максимум 12 кадров: " + id,
    );
  }
  for (const [index, phase] of timeline.entries()) {
    const previous = timeline[index - 1];
    if (
      !Number.isInteger(phase.step) ||
      !Number.isInteger(phase.atMs) ||
      phase.atMs < 0 ||
      phase.atMs > 5000 ||
      !phase.title?.trim() ||
      phase.title.length > 100 ||
      (previous &&
        (phase.step < previous.step ||
          (phase.step === previous.step && phase.atMs <= previous.atMs)))
    ) {
      throw new Error("Проверьте порядок и время кадров перехода: " + id);
    }
  }
}

function changesState(step: ScenarioStep) {
  return ["click", "fill", "select", "press"].includes(step.action);
}

export function scenarioKind(
  scenario: DesignScenario,
  through = scenario.steps.length,
): NonNullable<DesignScenario["kind"]> {
  if (scenario.kind === "recording" || scenario.kind === "smoke") {
    return scenario.kind;
  }
  const last = scenario.steps[through - 1];
  return last && !changesState(last) ? "assertion" : "smoke";
}

// Проверка фокуса уточняет тот же кадр. Следующее действие уже может его сменить.
export function scenarioCheckpoint(
  scenario: DesignScenario,
  through = scenario.steps.length,
) {
  for (let i = through - 1; i >= 0; i--) {
    const step = scenario.steps[i]!;
    if (step.htmlFrame) {
      return {
        id: step.htmlFrame,
        variant: step.htmlVariant,
        fixture: step.htmlFixture ?? scenario.fixture,
      };
    }
    if (changesState(step)) {
      return;
    }
  }
}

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
      !Array.isArray(scenario.steps) ||
      !scenario.steps.length ||
      scenario.steps.length > 100 ||
      (scenario.htmlReplay !== undefined && scenario.htmlReplay !== true) ||
      (scenario.kind !== undefined &&
        !["recording", "smoke", "assertion"].includes(scenario.kind))
    ) {
      throw new Error("Проверьте сценарий " + scenario.id);
    }
    ids.add(scenario.id);
    checkTimeline(scenario);
    for (const step of scenario.steps) {
      if (
        (step.htmlFrame !== undefined &&
          !/^(?:screens|components)\/[\w-]+\/[\w-]+$/u.test(step.htmlFrame)) ||
        (step.htmlVariant !== undefined &&
          (!step.htmlFrame || !/^[a-z][\w-]*$/iu.test(step.htmlVariant))) ||
        (step.htmlFixture !== undefined &&
          (!step.htmlFrame || !step.htmlFixture.trim())) ||
        ("element" in step
          ? !/^[\w-]+$/u.test(step.element)
          : (!step.name && !(step.role === "alert" && step.name === "")) ||
            ![
              "alert",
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
    if (
      scenario.kind === "assertion" &&
      scenarioKind(scenario) !== "assertion"
    ) {
      throw new Error(
        "После последнего действия нужна проверка результата: " + scenario.id,
      );
    }
  }
  return scenarios;
}
