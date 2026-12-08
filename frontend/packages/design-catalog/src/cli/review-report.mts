import { fileURLToPath } from "node:url";

import { compile } from "sass-embedded";

import type { changedFrames } from "./impact.mts";
import type { AuditResult } from "../accessibility.mts";
import type { coverage } from "../catalog/coverage.ts";
import { describeObservation } from "../scenarioObservation.ts";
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
  viewport: Viewport;
  decision?: { owner: string; result: string; reason: string; thread?: string };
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
export function reportHtml(report: {
  app: string;
  revision: string;
  previous?: string;
  engine?: string;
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
    report.rows.map(panel).join("") +
    "</main></html>"
  );
}
