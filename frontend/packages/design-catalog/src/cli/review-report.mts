import { fileURLToPath } from "node:url";

import { compile } from "sass-embedded";

import type { changedFrames } from "./impact.mts";
import type { Verdict } from "./review-verdict.mts";
import type { Diagnostic, reviewGroups } from "./semantic-review.mts";
import type { AuditResult } from "../accessibility.mts";
import type { coverage } from "../catalog/coverage.ts";
import type { CaptureProfile } from "../profiles.ts";
import { describeObservation } from "../scenarioObservation.ts";
import type { StateMigrations } from "../state-migrations.mts";
import type { Viewport } from "../viewports.ts";

export interface Capture {
  status: "failed" | "missing" | "ok";
  errors?: string[];
  environment?: {
    fonts: string[];
    scroll: number[];
    width: number;
    height: number;
    animations: number;
  };
  bounds?: { x: number; y: number; width: number; height: number } | null;
  markers?: (string | null)[];
  image?: string;
  layout?: string;
  dependencies?: string;
  scenario?: AuditResult["scenarioResult"];
  violations?: AuditResult["violations"];
}
export interface ReviewRow {
  key: string;
  coverage: ReturnType<typeof coverage>;
  selection: Record<string, string | boolean | undefined>;
  href: string;
  entry: ReturnType<typeof changedFrames>[number];
  status: string;
  verdict: Verdict;
  differences?: Partial<
    Record<"comparison" | "design" | "implementation", Diagnostic>
  >;
  viewport: Viewport;
  // null — макет ещё не принят, без поля — принимать нечего.
  accepted?: {
    revision: string;
    date: string;
    owner: string;
    reason: string;
    previous?: string;
  } | null;
  decision?: {
    owner: string;
    result: string;
    reason: string;
    thread?: string;
    report?: string;
    revision?: string;
  };
  html?: Capture;
  vue?: Capture;
  oldHtml?: Capture;
  oldVue?: Capture;
}
function escape(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
function panel(row: ReviewRow) {
  const { key, href, entry, status, viewport, decision } = row;
  const captures = [
    ["HTML", row.html],
    ["Vue", row.vue],
    ["Прежний HTML", row.oldHtml],
    ["Прежний Vue", row.oldVue],
  ] as const;
  const images = captures.flatMap(([label, cap]) =>
    cap?.image
      ? [
          "<figure><figcaption>" +
            label +
            '</figcaption><img loading="lazy" src="' +
            escape(cap.image) +
            '" alt="' +
            label +
            '"></figure>',
        ]
      : [],
  );
  const evidence = JSON.stringify(
    {
      ...entry,
      coverage: row.coverage,
      selection: row.selection,
      verdict: row.verdict,
      differences: row.differences,
      decision,
      checks: captures.map(([side, result]) => ({ side, result })),
    },
    null,
    2,
  );
  return (
    '<article id="' +
    key +
    '"><header><a href="' +
    escape(href) +
    '">' +
    escape(entry.title) +
    "</a><span>" +
    viewport.width +
    " × " +
    viewport.height +
    "</span><strong>" +
    escape(status) +
    "</strong></header>" +
    "<p>" +
    escape(entry.id) +
    " · " +
    escape(row.coverage.design + " " + (row.coverage.version ?? "")) +
    " · " +
    (entry.figma?.length ?? 0) +
    " привязок Figma</p>" +
    acceptance(row) +
    verification(row.verdict) +
    diagnostics(row) +
    (row.vue?.scenario
      ? "<p>Сценарий · " +
        escape(row.vue.scenario.id) +
        " · Снимок и доступность после шага " +
        (row.vue.scenario.results.at(-1)?.step ?? 0) +
        "</p><ol>" +
        row.vue.scenario.results
          .map(
            (step) =>
              '<li id="' +
              key +
              "-" +
              step.step +
              '"><a href="#' +
              key +
              "-" +
              step.step +
              '">' +
              escape(
                step.expected.action +
                  " · " +
                  ("element" in step.expected
                    ? step.expected.element
                    : step.expected.name),
              ) +
              "</a> · " +
              (step.passed ? "Выполнено" : escape(step.reason ?? "Ошибка")) +
              (step.actual
                ? "<p>" + escape(describeObservation(step.actual)) + "</p>"
                : "") +
              "</li>",
          )
          .join("") +
        "</ol>"
      : "") +
    (row.selection.htmlFrame
      ? '<a href="' +
        escape(
          href.split("#")[0]! +
            "#frame=" +
            encodeURIComponent(String(row.selection.htmlFrame)) +
            "&side=html&device=" +
            viewport.width +
            "x" +
            viewport.height,
        ) +
        '">Открыть HTML шага</a>'
      : "") +
    captures
      .flatMap(
        ([label, cap]) =>
          cap?.violations?.map(
            (v) =>
              "<p>" +
              label +
              " · " +
              escape(v.rule) +
              " · " +
              v.targets.length +
              "</p>",
          ) ?? [],
      )
      .join("") +
    (decision
      ? "<p>" + escape(decision.owner + " · " + decision.reason) + "</p>"
      : "") +
    (images.length > 1
      ? '<label><input type="checkbox"> Наложить пары</label>'
      : "") +
    "<section>" +
    images.join("") +
    "</section><details><summary>Зависимости, проверки и ключ решения</summary><code>" +
    key +
    "</code><pre>" +
    escape(evidence) +
    "</pre></details></article>"
  );
}
function acceptance({ accepted }: ReviewRow) {
  if (accepted === undefined) {
    return "";
  }
  return (
    "<p>" +
    (accepted
      ? escape(
          [
            "Принятый макет — " + accepted.revision.slice(0, 12),
            accepted.date,
            accepted.owner,
            accepted.reason,
          ].join(" · "),
        )
      : "Макет ожидает принятия") +
    "</p>"
  );
}
function diagnostics(row: ReviewRow) {
  const regions = row.verdict.comparison?.region;
  const notes =
    regions && !row.verdict.comparison?.equal
      ? "<p>Область отличий — " +
        regions.width +
        " × " +
        regions.height +
        " px от точки (" +
        regions.x +
        ", " +
        regions.y +
        ")</p>"
      : "";
  const titles = {
    comparison: "HTML → Vue",
    design: "Изменения макета",
    implementation: "Изменения Vue",
  };
  return (
    notes +
    (Object.keys(titles) as (keyof typeof titles)[])
      .map((side) => {
        const diff = row.differences?.[side];
        if (!diff?.changes.length) {
          return "";
        }
        return (
          "<details><summary>" +
          titles[side] +
          " · " +
          diff.total +
          "</summary><ul>" +
          diff.changes
            .slice(0, 12)
            .map(
              (change) =>
                "<li>" +
                escape(
                  [
                    change.on,
                    change.property,
                    change.before + " → " + change.after,
                    change.tokens?.join(", "),
                  ]
                    .filter(Boolean)
                    .join(" · "),
                ) +
                "</li>",
            )
            .join("") +
          "</ul>" +
          (diff.limited ? "<p>Показана часть наблюдений.</p>" : "") +
          "</details>"
        );
      })
      .join("")
  );
}
function verification(v: Verdict) {
  const changes = {
    unchanged: "без изменений",
    changed: "изменён",
    unavailable: "нет данных",
    "not-requested": "без сравнения",
  };
  const visual = {
    match: "совпадает",
    different: "есть отличия",
    unavailable: "не проверено",
  };
  const scenario = {
    recording: "Запись действий",
    smoke: "Действия без проверки результата",
    assertion: "Сценарий с проверкой результата",
  };
  const flags = [
    v.referenceInputsChanged && "Изменились ресурсы макета",
    v.implementationInputsChanged && "Изменились ресурсы Vue",
    v.previousFailure && "В прошлой версии были ошибки",
    v.baselineMissing && "Для сравнения с базой не хватает данных",
    v.scenariosDiffer && "Версии сценария различаются",
    v.scenario && scenario[v.scenario],
    v.comparison?.reason,
    v.comparison?.noise &&
      "Максимальное отклонение канала " +
        v.comparison.maxDelta +
        ", пикселей " +
        v.comparison.changedPixels,
  ].filter(Boolean);
  return (
    "<p>Макет — " +
    changes[v.design] +
    " · Vue — " +
    changes[v.implementation] +
    " · Сравнение с " +
    (v.reference === "previous-vue"
      ? "прежним Vue"
      : v.reference === "previous"
        ? "прежним HTML"
        : "текущим HTML") +
    " — " +
    visual[v.visual] +
    "</p>" +
    (flags.length ? "<p>" + escape(flags.join(" · ")) + "</p>" : "")
  );
}
export function reportHtml(report: {
  profile?: CaptureProfile;
  groups?: ReturnType<typeof reviewGroups>;
  app: string;
  revision: string;
  previous?: string;
  engine?: string;
  intent: string;
  removed: string[];
  retired?: StateMigrations["states"];
  migrationIssues?: string[];
  missingBaseline?: string;
  rows: ReviewRow[];
}) {
  const counts = new Map<string, number>();
  for (const row of report.rows) {
    counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
  }
  return (
    '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Ревью · ' +
    escape(report.app) +
    "</title><style>" +
    compile(fileURLToPath(new URL("./review.scss", import.meta.url)), {
      style: "compressed",
    }).css +
    "</style><main><h1>Ревью · " +
    escape(report.app) +
    "</h1><p>" +
    escape(report.revision) +
    " · " +
    escape(
      report.engine ? "Chromium " + report.engine : "Без браузерной проверки",
    ) +
    "</p>" +
    "<p>Задача — " +
    escape(report.intent) +
    "</p>" +
    (report.profile
      ? "<p>Профиль · " +
        escape(report.profile.label) +
        "</p><details><summary>Условия проверки</summary><pre>" +
        escape(JSON.stringify(report.profile, null, 2)) +
        "</pre></details>"
      : "") +
    (report.missingBaseline
      ? "<p>Базовая ревизия недоступна · " +
        escape(report.missingBaseline) +
        "</p>"
      : "") +
    (report.removed.length
      ? "<p>Исчезли из публикации · " +
        escape(report.removed.join(", ")) +
        "</p>"
      : "") +
    Object.entries(report.retired ?? {})
      .map(
        ([id, change]) =>
          "<p>" +
          (change.targets.length ? "Перенос · " : "Удаление · ") +
          '<a href="../rev/' +
          escape(report.previous!) +
          "/index.html#frame=" +
          encodeURIComponent(id) +
          '">' +
          escape(id) +
          "</a>" +
          change.targets
            .map(
              (target) =>
                ' → <a href="../rev/' +
                escape(report.revision) +
                "/index.html#frame=" +
                encodeURIComponent(target) +
                '">' +
                escape(target) +
                "</a>",
            )
            .join("") +
          " · " +
          escape(change.reason) +
          "</p>",
      )
      .join("") +
    (report.migrationIssues ?? [])
      .map((issue) => "<p>Неперенесённая связь · " + escape(issue) + "</p>")
      .join("") +
    (report.previous
      ? "<p>Базовая ревизия " + escape(report.previous) + "</p>"
      : "") +
    "<nav>" +
    [...counts]
      .map(
        ([label, count]) =>
          '<a href="#' +
          report.rows.find((row) => row.status === label)!.key +
          '">' +
          escape(label) +
          " · " +
          count +
          "</a>",
      )
      .join("") +
    "</nav>" +
    (report.groups?.length
      ? "<details><summary>Общие признаки отличий · " +
        report.groups.length +
        "</summary>" +
        "<p>Группы объединяют наблюдения. Совпадение значений токена не доказывает общую причину.</p>" +
        report.groups
          .map(
            (group) =>
              '<details id="group-' +
              group.id +
              '"><summary>' +
              escape(group.title) +
              " · " +
              group.keys.length +
              "</summary><code>" +
              group.id +
              "</code><ul>" +
              group.keys
                .map((key) => {
                  const row = report.rows.find((row) => row.key === key)!;
                  return (
                    '<li><a href="#' +
                    key +
                    '">' +
                    escape(row.entry.id) +
                    " · " +
                    row.viewport.width +
                    " × " +
                    row.viewport.height +
                    "</a></li>"
                  );
                })
                .join("") +
              "</ul></details>",
          )
          .join("") +
        "</details>"
      : "") +
    report.rows.map(panel).join("") +
    "</main></html>"
  );
}
