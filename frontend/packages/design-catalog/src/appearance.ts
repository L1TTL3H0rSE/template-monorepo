import type { CaptureProfile } from "./profiles.ts";

export type Overrides = Record<string, string>;
// Производный файл лежит рядом с оригиналом, чтобы работали относительные
// ссылки на CSS, скрипты, шрифты и данные.
export function boardDocument(path: string) {
  return path.replace(/\.html$/u, ".od-board.html");
}
export interface Appearance {
  profile?: Pick<
    CaptureProfile,
    | "id"
    | "direction"
    | "locale"
    | "textScale"
    | "colorScheme"
    | "density"
    | "theme"
  >;
  overrides?: Overrides;
}

// Встраивается также в HTML витрины. У функции нет доступов к приложению
// и к файлам, из параметров допускаются только настройки отображения.
export function applyAppearance(
  root: HTMLElement,
  { profile, overrides }: Appearance,
) {
  function token(value: unknown): value is string {
    return typeof value === "string" && /^[a-z][\w-]{0,100}$/u.test(value);
  }
  if (profile) {
    if (token(profile.theme)) {
      root.dataset.theme = profile.theme;
    }
    if (token(profile.density)) {
      root.dataset.density = profile.density;
    }
    if (profile.direction === "ltr" || profile.direction === "rtl") {
      root.dir = profile.direction;
    }
    if (token(profile.locale)) {
      root.lang = profile.locale;
    }
    if (
      typeof profile.textScale === "number" &&
      profile.textScale >= 0.5 &&
      profile.textScale <= 3
    ) {
      root.style.fontSize = profile.textScale * 100 + "%";
    }
    if (profile.colorScheme === "light" || profile.colorScheme === "dark") {
      root.style.colorScheme = profile.colorScheme;
    }
    if (token(profile.id)) {
      root.dataset.designProfile = profile.id;
    }
  }
  for (const [name, value] of Object.entries(overrides ?? {})) {
    if (
      !token(name) ||
      typeof value !== "string" ||
      value.length > 150 ||
      !/^(?:#(?:[\da-f]{6}|[\da-f]{8})|(?:\d+|\d*\.\d+)(?:px|rem)|var\(--[a-z][\w-]*\)|\d{1,3},\s*\d{1,3},\s*\d{1,3})$/iu.test(
        value,
      )
    ) {
      throw new Error("Недопустимое значение переменной оформления");
    }
    root.style.setProperty("--" + name, value);
  }
}

// В sandbox без allow-same-origin DOM недоступен родителю. Передаём
// одноразовые настройки через имя кадра, без обратного доступа к витрине.
export function appearanceName(
  parentOrigin: string,
  nonce: string,
  { profile, overrides }: Appearance,
) {
  if (!profile && !overrides) {
    return "";
  }
  const visible = profile && {
    id: profile.id,
    theme: profile.theme,
    density: profile.density,
    locale: profile.locale,
    colorScheme: profile.colorScheme,
    direction: profile.direction,
    textScale: profile.textScale,
  };
  return (
    "opendesign:appearance:" +
    JSON.stringify({ parentOrigin, nonce, profile: visible, overrides })
  );
}
