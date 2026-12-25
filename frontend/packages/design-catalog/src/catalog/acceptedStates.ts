import type { Viewport } from "../viewports.ts";

// Один адрес для dev-сервера и статической публикации.
export const acceptedResource = "accepted.json";

export interface AcceptedState {
  frame: string;
  device: string;
  profile?: string;
  fixture?: string;
  scenario?: string;
  through?: string;
  variant?: string;
  area?: string;
  full?: true;
  revision: string;
  date: string;
  previous?: string;
  owner?: string;
  reason?: string;
}

// Запись о шаге сценария или отдельной области не относится к кадру целиком.
export function acceptedFor(
  states: AcceptedState[],
  frame: string,
  viewport: Viewport & { profile?: { id: string } },
  { fixture, initial }: { fixture?: string; initial?: string },
  variant?: string,
) {
  return states.find(
    (state) =>
      state.frame === frame &&
      state.device === viewport.width + "x" + viewport.height &&
      state.profile === viewport.profile?.id &&
      (state.fixture ?? initial) === (fixture ?? initial) &&
      state.variant === variant &&
      !state.scenario &&
      !state.area &&
      !state.full,
  );
}
