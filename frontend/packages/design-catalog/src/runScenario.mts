import { randomUUID } from "node:crypto";

import type { Page } from "playwright";

import { abortable } from "./abortable.mts";
import {
  checkScenarios,
  scenarioKind,
  type DesignScenario,
  type ObservedFocus,
  type ScenarioEvent,
  type ScenarioObservation,
  type ScenarioStepResult,
} from "./scenarios.ts";

type ScenarioSurface = Pick<Page, "locator" | "getByRole">;
type AfterStep = (step: ScenarioStepResult) => Promise<void>;
type Snapshot = {
  focus: ObservedFocus;
  dialogs: number;
  events: ScenarioEvent[];
};
type Observer = { stop: AbortController; events: Record<string, number> };
const stepTimeout = 3500;

function snapshot(
  surface: ScenarioSurface,
  key: string,
  start: boolean,
): Promise<Snapshot | undefined> {
  return surface
    .locator(":root")
    .evaluate(
      (root, { key, start }) => {
        const doc = root.ownerDocument;
        const state = doc as Document & Record<string, Observer | undefined>;
        const names = [
          "click",
          "input",
          "change",
          "keydown",
          "submit",
        ] as const;
        if (start) {
          state[key]?.stop.abort();
          const current: Observer = { stop: new AbortController(), events: {} };
          state[key] = current;
          for (const name of names) {
            doc.addEventListener(
              name,
              () => {
                current.events[name] = Math.min(
                  100,
                  (current.events[name] ?? 0) + 1,
                );
              },
              { capture: true, passive: true, signal: current.stop.signal },
            );
          }
        }
        const observer = state[key];
        if (!start) {
          observer?.stop.abort();
          delete state[key];
        }
        let active = doc.activeElement;
        while (active?.shadowRoot?.activeElement) {
          active = active.shadowRoot.activeElement;
        }
        const tag = active?.localName ?? "none";
        const marker = active?.getAttribute("data-design-element");
        const focus: ObservedFocus = {
          tag: /^[a-z][a-z0-9]{0,20}$/u.test(tag) ? tag : "other",
          ...(marker && /^[\w-]{1,100}$/u.test(marker)
            ? { element: marker }
            : {}),
        };
        const dialogs = Array.from(
          doc.querySelectorAll(
            'dialog[open],[role="dialog"]:not([hidden],[aria-hidden="true"])',
          ),
        ).filter(
          (node) =>
            !node.closest('[hidden],[aria-hidden="true"]') &&
            node.getClientRects().length > 0 &&
            doc.defaultView?.getComputedStyle(node).visibility === "visible",
        ).length;
        const events = names.flatMap((type) => {
          const count = observer?.events[type];
          return count ? [{ type, count }] : [];
        });
        return { focus, dialogs, events };
      },
      { key, start },
      { timeout: stepTimeout },
    )
    .catch(() => undefined);
}

export async function runScenario(
  page: ScenarioSurface,
  scenario: DesignScenario,
  through = scenario.steps.length,
  signal = AbortSignal.timeout(40_000),
  afterStep?: AfterStep,
) {
  checkScenarios([scenario]);
  if (
    !Number.isInteger(through) ||
    through < 1 ||
    through > scenario.steps.length
  ) {
    throw new Error("Нет такого шага");
  }
  return abortable(signal, () =>
    playSteps(page, scenario, through, signal, afterStep),
  );
}

async function playSteps(
  page: ScenarioSurface,
  scenario: DesignScenario,
  through: number,
  signal: AbortSignal,
  afterStep?: AfterStep,
) {
  const results: ScenarioStepResult[] = [];
  const observer = "__opendesign_" + randomUUID();
  let failure: "timeout" | "assertion" | "action" | undefined;
  for (const [index, step] of scenario.steps.slice(0, through).entries()) {
    signal.throwIfAborted();
    const locator =
      "element" in step
        ? page.locator('[data-design-element="' + step.element + '"]')
        : page.getByRole(step.role, { name: step.name, exact: true });
    const options = { timeout: stepTimeout };
    const before = await snapshot(page, observer, true);
    let reason: string | undefined;
    let matchesExpected: boolean | undefined;
    try {
      signal.throwIfAborted();
      switch (step.action) {
        case "click":
          await locator.click(options);
          break;
        case "fill":
          await locator.fill(step.value, options);
          break;
        case "select":
          await locator.selectOption(step.value, options);
          break;
        case "press":
          await locator.press(step.value, options);
          break;
        case "visible":
        case "hidden":
          matchesExpected = false;
          await locator.waitFor({ ...options, state: step.action });
          matchesExpected = true;
          break;
        case "focused":
        case "value":
        case "text": {
          matchesExpected = false;
          const until = Date.now() + options.timeout;
          const condition = {
            action: step.action,
            value: "value" in step ? step.value : undefined,
          };
          await locator.waitFor({ ...options, state: "visible" });
          for (;;) {
            signal.throwIfAborted();
            const remaining = Math.max(1, until - Date.now());
            matchesExpected = await locator.evaluate(
              (node, condition) => {
                if (condition.action === "focused") {
                  return (
                    node ===
                    (node.getRootNode() as Document | ShadowRoot).activeElement
                  );
                }
                if (condition.action === "value") {
                  return "value" in node && node.value === condition.value;
                }
                return (node as HTMLElement).innerText === condition.value;
              },
              condition,
              { timeout: remaining },
            );
            if (matchesExpected) {
              break;
            }
            if (Date.now() >= until) {
              failure = "assertion";
              reason = "Фактическое состояние не совпало с ожиданием.";
              break;
            }
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        }
      }
    } catch (error) {
      if (matchesExpected === false) {
        failure = "assertion";
        reason = "Фактическое состояние не совпало с ожиданием.";
      } else if (error instanceof Error && error.name === "TimeoutError") {
        failure = "timeout";
        reason = "Шаг не завершился за отведённое время.";
      } else {
        failure = "action";
        reason = "Не удалось выполнить шаг.";
      }
    }
    const after = await snapshot(page, observer, false);
    signal.throwIfAborted();
    let actual: ScenarioObservation | undefined;
    try {
      const count = await locator.count();
      actual = {
        target:
          count > 1
            ? "multiple"
            : count === 0
              ? "missing"
              : (await locator.isVisible())
                ? "visible"
                : "hidden",
        matchesExpected,
        ...(before && after
          ? {
              focus: { before: before.focus, after: after.focus },
              dialogs: { before: before.dialogs, after: after.dialogs },
            }
          : {}),
        events: after?.events ?? [],
      };
    } catch {
      // Навигация может удалить исходный iframe сразу после действия.
    }
    const result = {
      step: index + 1,
      expected: step,
      passed: !reason,
      reason,
      actual,
    };
    results.push(result);
    if (afterStep && !reason) {
      await afterStep(result);
    }
    if (reason) {
      break;
    }
  }
  return {
    id: scenario.id,
    kind: scenarioKind(scenario, through),
    passed: !failure,
    failure,
    results,
  };
}
