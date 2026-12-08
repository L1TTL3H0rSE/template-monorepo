import type { ObservedFocus, ScenarioObservation } from "./scenarios.ts";

function focusLabel(focus: ObservedFocus) {
  return focus.element ?? focus.tag;
}

export function describeObservation({
  target,
  focus,
  dialogs,
  events,
  matchesExpected,
}: ScenarioObservation) {
  const labels = {
    visible: "Элемент виден",
    missing: "Элемент не найден",
    hidden: "Элемент скрыт",
    multiple: "Найдено несколько элементов",
  };
  return [
    labels[target],
    matchesExpected === false && "Результат отличается от ожидаемого",
    focus &&
      "Фокус " + focusLabel(focus.before) + " → " + focusLabel(focus.after),
    dialogs && "Диалоги " + dialogs.before + " → " + dialogs.after,
    ...events.map(({ type, count }) => type + " × " + count),
  ]
    .filter(Boolean)
    .join(" · ");
}
