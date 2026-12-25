import type { Capture } from "./review-report.mts";

type Change = "unchanged" | "changed" | "unavailable" | "not-requested";

export interface Comparison {
  equal: boolean;
  noise?: boolean;
  maxDelta?: number;
  changedPixels?: number;
  region?: { x: number; y: number; width: number; height: number };
  reason?: string;
}

function failed(side?: Capture) {
  return side?.status === "failed" || !!side?.violations?.length;
}

function change(
  before: Capture | undefined,
  after: Capture | undefined,
  requested: boolean,
  comparison?: Comparison,
): Change {
  if (!requested) {
    return "not-requested";
  }
  if (
    !before?.image ||
    !after?.image ||
    before.status !== "ok" ||
    after.status !== "ok"
  ) {
    return "unavailable";
  }
  return before.image === after.image || comparison?.equal
    ? "unchanged"
    : "changed";
}

export function evidenceIdentity(
  capture: Capture | undefined,
  matched: boolean,
) {
  if (!capture) {
    return null;
  }
  // Два корректных прогона могут отличаться младшим битом растеризации.
  // Исключение для реального расхождения всегда относится к конкретным PNG.
  const stable =
    matched &&
    capture.status === "ok" &&
    !!capture.layout &&
    !!capture.dependencies;
  return [
    stable ? "match" : capture.image,
    capture.environment,
    capture.bounds,
    capture.dependencies,
    capture.layout,
    capture.status,
    capture.violations,
  ];
}
export function reviewVerdict({
  vue,
  html,
  oldVue,
  oldHtml,
  baseline,
  intent,
  decision,
  purpose,
  comparison,
  designComparison,
  implementationComparison,
  legacy,
  scenariosDiffer,
  checkpointMissing,
  inventory,
}: {
  vue?: Capture;
  html?: Capture;
  oldVue?: Capture;
  oldHtml?: Capture;
  baseline: boolean;
  intent: "design" | "repair" | "adopt";
  decision?: string;
  purpose: string;
  comparison?: Comparison;
  designComparison?: Comparison;
  implementationComparison?: Comparison;
  legacy: boolean;
  scenariosDiffer?: boolean;
  checkpointMissing?: boolean;
  inventory: boolean;
}) {
  const repair = intent === "repair";
  const adopt = intent === "adopt";
  const pinned = repair || adopt;
  const currentFailure = failed(vue) || failed(html);
  const previousFailure = failed(oldVue) || failed(oldHtml);
  const design = change(oldHtml, html, baseline, designComparison);
  const implementation = change(
    oldVue,
    vue,
    baseline,
    implementationComparison,
  );
  const referenceInputsChanged = !!(
    oldHtml?.dependencies &&
    html?.dependencies &&
    oldHtml.dependencies !== html.dependencies
  );
  const implementationInputsChanged = !!(
    oldVue?.dependencies &&
    vue?.dependencies &&
    oldVue.dependencies !== vue.dependencies
  );
  const target = repair ? oldHtml : adopt ? oldVue : html;
  const hasImages = !!vue?.image && !!html?.image && !!target?.image;
  const evidence = vue?.scenario?.kind;
  const comparable =
    hasImages && !checkpointMissing && (!pinned || !scenariosDiffer);
  const match = comparable && !!comparison?.equal;
  const baselineMissing =
    baseline &&
    purpose === "implementation" &&
    (!oldHtml?.image || !oldVue?.image || !!scenariosDiffer);
  const approved = decision === "Принято" || decision === "Исключение";
  const paired = purpose === "implementation";
  const visual: "unavailable" | "match" | "different" = !comparable
    ? "unavailable"
    : match
      ? "match"
      : "different";
  const referenceStable = repair
    ? design === "unchanged" && !referenceInputsChanged
    : !adopt ||
      (implementation === "unchanged" && !implementationInputsChanged);
  // Макет экрана принимают и до появления Vue. Тогда проверять можно только его.
  const prototypeChanged =
    repair && purpose === "prototype" && !!oldHtml?.image && !referenceStable;
  const verified =
    paired &&
    !legacy &&
    !currentFailure &&
    !inventory &&
    comparable &&
    (match || (!pinned && approved)) &&
    decision !== "Исправить" &&
    (!evidence || evidence === "assertion") &&
    (!pinned || (referenceStable && !failed(target)));
  function label() {
    if (currentFailure) {
      return "Ошибка";
    }
    if (inventory) {
      return "Инвентаризация";
    }
    if (decision === "Исправить") {
      return decision;
    }
    if (purpose === "documentation") {
      return "Справочник";
    }
    if (purpose === "prototype") {
      return prototypeChanged ? "Эталон изменён" : "HTML-макет";
    }
    if (checkpointMissing) {
      return "Нет HTML шага";
    }
    if (!html?.image) {
      return "Нет HTML";
    }
    if (!vue?.image) {
      return "Нет Vue";
    }
    if (pinned && !target?.image) {
      return "Нет прошлой версии";
    }
    if (pinned && !referenceStable) {
      return adopt ? "Реализация изменена" : "Эталон изменён";
    }
    if (pinned && failed(target)) {
      return "Ошибка в выбранной версии";
    }
    if (!comparable) {
      return "Недостаточно данных";
    }
    if (legacy) {
      return "Архив без протокола";
    }
    if (evidence === "recording") {
      return "Запись";
    }
    if (evidence === "smoke") {
      return "Без проверки результата";
    }
    if (!match && !pinned && approved) {
      return decision!;
    }
    if (!match) {
      return "На ревью";
    }
    return comparison?.noise ? "Шум растеризации" : "Совпадает";
  }
  const rejected =
    currentFailure ||
    decision === "Исправить" ||
    prototypeChanged ||
    (pinned && paired && !verified);
  const required = paired
    ? verified && !baselineMissing
    : purpose === "documentation"
      ? !!vue?.image
      : !!html?.image;
  return {
    status: label(),
    verified,
    design,
    implementation,
    visual,
    comparison,
    designComparison,
    implementationComparison,
    referenceInputsChanged,
    implementationInputsChanged,
    currentFailure,
    previousFailure,
    baselineMissing,
    scenariosDiffer,
    scenario: evidence,
    reference: repair ? "previous" : adopt ? "previous-vue" : "current",
    rejected,
    strictFailure: rejected || inventory || !required,
  };
}
export type Verdict = ReturnType<typeof reviewVerdict>;
