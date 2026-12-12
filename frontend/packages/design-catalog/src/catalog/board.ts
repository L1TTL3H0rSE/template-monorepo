import { z } from "zod";

import { stableStateId, type CatalogState } from "./states.ts";
import {
  artifactPreviewHref,
  frameId,
  matchesArtifactFixture,
} from "../model.ts";
import { scenarioCheckpoint } from "../scenarios.ts";
import { isArtifactHtmlPath } from "../urls.ts";
import { resolveSize, validSize, type Viewports } from "../viewports.ts";

const short = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\p{Cc}]+$/u);
const key = z.string().regex(/^[\w-]{1,64}$/u);
const reference = z.string().regex(/^[a-f0-9]{64}$/u);
export const boardItem = z
  .object({
    key,
    title: short.optional(),
    id: z
      .string()
      .max(512)
      .refine(
        (id) =>
          /^[a-z0-9-]+(?:\/[a-z0-9_-]+)+$/u.test(id) ||
          (id.startsWith("prototypes/") && isArtifactHtmlPath(id)),
      ),
    side: z.enum(["html", "vue"]),
    revision: reference.optional(),
    draftHash: reference.optional(),
    width: z.number(),
    height: z.number(),
    fixture: z
      .string()
      .max(2048)
      .regex(/^[^\p{Cc}]+$/u)
      .optional(),
    variant: key.optional(),
    profile: key.optional(),
    scenario: key.optional(),
    origin: z
      .string()
      .regex(/^[a-z0-9-]+(?:\/[a-z0-9_-]+)+$/u)
      .optional(),
    through: z.number().int().positive().max(200).optional(),
    note: z.string().max(1500).optional(),
  })
  .strict()
  .refine(validSize)
  .refine((item) => Boolean(item.scenario) === Boolean(item.through));
const schema = z
  .object({
    version: z.literal(1),
    app: key,
    title: short,
    selected: key.optional(),
    items: z.array(boardItem).max(48),
  })
  .strict();
export type BoardItem = z.infer<typeof boardItem>;
export type Board = z.infer<typeof schema>;

// Ссылка на доску может прийти извне. Текст заметки и заголовок карточки
// не должны попасть в инструкции агенту даже при явном выборе этой карточки.
export const taskSource = z
  .object({
    id: z.string().min(1).max(512),
    side: z.enum(["html", "vue"]),
    draftHash: reference.optional(),
    via: z
      .object({
        origin: z.string().min(1).max(512),
        scenario: key,
        through: z.number().int().positive().max(200),
      })
      .strict()
      .optional(),
  })
  .strict();

export function boardTaskSource(item: BoardItem) {
  if (item.revision) {
    throw new Error(
      "Исторический кадр доступен для просмотра. Для задачи добавьте текущий кадр.",
    );
  }
  const { id, side, draftHash, origin, scenario, through } = item;
  if (id.startsWith("prototypes/") && !draftHash) {
    throw new Error(
      "На доске не зафиксирована версия черновика. Добавьте текущий макет ещё раз.",
    );
  }
  if (scenario && !origin) {
    throw new Error("На доске не сохранился исходный кадр сценария.");
  }
  return taskSource.parse({
    id,
    side,
    draftHash,
    via: scenario ? { origin, scenario, through } : undefined,
  });
}

export function boardPaths(id: string, states: CatalogState[]) {
  const start = states.find((s) => frameId(s.file) === id);
  if (!start) {
    return [];
  }
  const scenarios = start.item.scenarios?.[start.values.join("/")] ?? [];
  return scenarios
    .map((scenario) => {
      const steps = scenario.steps.flatMap((step, index) => {
        if (!step.htmlFrame) {
          return [];
        }
        const checkpoint = scenarioCheckpoint(scenario, index + 1);
        if (!checkpoint) {
          return [];
        }
        return [
          {
            ...checkpoint,
            origin: id,
            scenario: scenario.id,
            through: index + 1,
          },
        ];
      });
      return { title: scenario.title, id: scenario.id, steps };
    })
    .filter((flow) => flow.steps.length);
}

export function parseBoard(source: string, app: string) {
  if (source.length > 200_000) {
    throw new Error("Слишком большая доска.");
  }
  const board = schema.parse(JSON.parse(source));
  if (board.app !== app) {
    throw new Error("Доска другого приложения — " + board.app);
  }
  const keys = new Set(board.items.map((entry) => entry.key));
  if (
    keys.size !== board.items.length ||
    (board.selected && !keys.has(board.selected))
  ) {
    throw new Error("Не удалось восстановить выбор на доске.");
  }
  return board;
}

function findState(id: string, states: CatalogState[]) {
  return states.find((s) => stableStateId(s) === id || s.file === id);
}

type BoardChange = Partial<
  Pick<BoardItem, "width" | "height" | "profile" | "fixture">
>;
type BoardOption = { id: string; label: string; change: BoardChange };

function targetFor(card: BoardItem, state: CatalogState) {
  const targets = state.item.artifactTargets?.[state.values.join("/")];
  return card.variant
    ? targets?.find((t) => t.id === card.variant)
    : targets?.[0];
}
function fixtureLabel(state: CatalogState, id: string) {
  const labels = state.item.artifactFixtureLabels;
  return labels && Object.hasOwn(labels, id) ? labels[id] : undefined;
}

function acceptsFixture(card: BoardItem, state: CatalogState, fixture: string) {
  const key = state.values.join("/");
  const target = targetFor(card, state);
  // Префикс разбирает состояние, присланное из приложения. Он не означает,
  // что любой набор с тем же префиксом можно взять с соседней карточки.
  if (
    !target?.fixtures &&
    state.item.artifactFixture !== fixture &&
    !state.item.artifactFixtures?.includes(fixture)
  ) {
    return false;
  }
  if (!matchesArtifactFixture(state.item, fixture, key, card.variant)) {
    return false;
  }
  if (card.side === "vue") {
    return !state.item.playground?.[key]?.standard;
  }
  // У статического HTML без сценариев и без карты наборов адрес не меняется.
  return target ? !!target.fixtures : !!state.item.scenarioIds?.[key];
}

export function boardOptions(
  cards: BoardItem[],
  states: CatalogState[],
  viewports: Viewports,
) {
  const sizes: BoardOption[] = viewports.options.map(
    ({ id, label, width, height }) => ({
      id: "size:" + id,
      label: label + " · " + width + " × " + height,
      change: { width, height },
    }),
  );
  const profiles: BoardOption[] = (viewports.profiles ?? []).map((p) => {
    const size = p.device && resolveSize(viewports, p.device);
    return {
      id: "profile:" + p.id,
      label: p.label + (size ? " · " + size.width + " × " + size.height : ""),
      change: {
        profile: p.id,
        ...(size ? { width: size.width, height: size.height } : {}),
        ...(p.fixture ? { fixture: p.fixture } : {}),
      },
    };
  });
  if (profiles.length) {
    profiles.push({
      id: "profile:",
      label: "Без профиля",
      change: { profile: undefined },
    });
  }
  const fixtures = new Map<string, string>();
  for (const card of cards) {
    if (card.revision || card.scenario) {
      continue;
    }
    const state = findState(card.id, states);
    if (!state) {
      continue;
    }
    const target = targetFor(card, state);
    for (const value of [
      state.item.artifactFixture,
      ...(state.item.artifactFixtures ?? []),
      ...Object.keys(target?.fixtures ?? {}),
    ]) {
      if (value && acceptsFixture(card, state, value)) {
        const label = fixtureLabel(state, value) ?? value;
        const previous = fixtures.get(value);
        fixtures.set(value, previous && previous !== label ? value : label);
      }
    }
  }
  return [
    { label: "Размер", options: sizes },
    { label: "Профиль", options: profiles },
    {
      label: "Данные",
      options: [...fixtures].map(([fixture, label]) => ({
        id: "fixture:" + fixture,
        label,
        change: { fixture },
      })),
    },
  ].filter((group) => group.options.length);
}

export function planBoardChange(
  cards: BoardItem[],
  states: CatalogState[],
  change: BoardChange,
  sources: (string | undefined)[],
  origin: string,
) {
  const apply: number[] = [];
  const reasons = new Map<string, number[]>();
  let reload = false;
  function skipped(card: BoardItem, src?: string) {
    if (card.revision) {
      return "закреплена версия";
    }
    if (!src) {
      return "кадр недоступен";
    }
    if (change.profile && new URL(src, origin).origin !== origin) {
      return "профиль недоступен для внешнего HTML";
    }
    if (change.fixture && change.fixture !== card.fixture) {
      if (card.scenario) {
        return "данные заданы сценарием";
      }
      const state = findState(card.id, states);
      if (!state || !acceptsFixture(card, state, change.fixture)) {
        return "набор данных не поддерживается";
      }
    }
    if (
      Object.entries(change).every(
        ([key, value]) => card[key as keyof BoardChange] === value,
      )
    ) {
      return "уже применено";
    }
  }
  cards.forEach((card, index) => {
    const reason = skipped(card, sources[index]);
    if (reason) {
      reasons.set(reason, [...(reasons.get(reason) ?? []), index + 1]);
      return;
    }
    apply.push(index);
    reload ||=
      ("profile" in change && change.profile !== card.profile) ||
      ("fixture" in change && change.fixture !== card.fixture);
  });
  return { apply, reasons, reload, change };
}

export function previewFor(
  selection: BoardItem,
  states: CatalogState[],
  project: URL,
  frame: URL,
  catalog: URL,
) {
  const { id, side, width, height, variant, fixture, scenario, through } =
    selection;
  const state = findState(id, states);
  if (!state) {
    return;
  }
  // В живом проекте не подменяем удалённый или переехавший шаг другим кадром.
  if (scenario && selection.origin && !selection.revision) {
    const point = boardPaths(selection.origin, states)
      .find((flow) => flow.id === scenario)
      ?.steps.find((s) => s.through === through);
    if (
      !point ||
      point.id !== id ||
      point.variant !== variant ||
      point.fixture !== fixture
    ) {
      return;
    }
  }
  const route = new URL(catalog);
  const hash = new URLSearchParams({
    frame: id,
    side,
    device: width + "x" + height,
  });
  if (fixture) {
    hash.set("fixture", fixture);
  }
  if (selection.profile) {
    hash.set("profile", selection.profile);
  }
  if (variant) {
    hash.set("variant", variant);
  }
  if (scenario) {
    hash.set("scenario", scenario);
    if (through) {
      hash.set("through", String(through));
    }
  }
  route.hash = hash.toString();
  const link = {
    href: route.href,
    fixtureLabel: fixture && fixtureLabel(state, fixture),
    title:
      selection.title ??
      state.item.title +
        (state.item.title === state.title ? "" : " · " + state.title),
  };
  const key = state.values.join("/");
  const hasVue = !!frameId(state.file);
  if (side === "vue") {
    if (!hasVue) {
      return;
    }
    const src = new URL(frame);
    src.searchParams.set("frame", id);
    if (fixture) {
      src.searchParams.set("fixture", fixture);
    }
    return { ...link, src: src.href };
  }
  if (!matchesArtifactFixture(state.item, fixture, key, variant)) {
    return;
  }
  const source = hasVue
    ? artifactPreviewHref(state.item, key, fixture, variant)
    : state.file;
  if (!source || !isArtifactHtmlPath(source.split("?")[0]!)) {
    return;
  }
  const src = new URL(source, project);
  if (
    src.origin !== project.origin ||
    !src.pathname.startsWith(project.pathname)
  ) {
    return;
  }
  return { ...link, src: src.href };
}
