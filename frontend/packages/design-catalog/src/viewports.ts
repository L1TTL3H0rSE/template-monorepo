import { checkedProfiles, type CaptureProfile } from "./profiles.ts";

export type Viewport = { width: number; height: number };
export type ViewportOption = Viewport & {
  id: string;
  label: string;
  boundary?: number;
};
export interface ViewportSettings<Name extends string = string> {
  profiles?: readonly CaptureProfile[];
  breakpoints?: readonly (
    Name | { name: Name; label?: string; height?: number }
  )[];
  presets?: readonly (Viewport & { id: string; label: string })[];
  initial?: string;
}
export interface Viewports {
  profiles?: CaptureProfile[];
  options: ViewportOption[];
  initial?: string;
  compact: number;
}
export const quickSizes: ViewportOption[] = [
  { id: "mobile", label: "Телефон", width: 390, height: 844 },
  { id: "desktop", label: "Компьютер", width: 1280, height: 800 },
];

// Ограничиваем и площадь страницы, которую браузер может выделить по внешней ссылке.
export function validSize({ width, height }: Viewport) {
  return (
    [width, height].every(
      (n) => Number.isSafeInteger(n) && n > 0 && n <= 8192,
    ) && width * height <= 16_777_216
  );
}
export function exactSize(size: Viewport) {
  return (
    quickSizes.find((v) => v.width === size.width && v.height === size.height)
      ?.id ?? size.width + "x" + size.height
  );
}
export function resolveSize(
  viewports: Viewports,
  id: string,
): ViewportOption | undefined {
  const found = viewports.options.find((option) => option.id === id);
  if (found) {
    return found;
  }
  const match = /^([1-9]\d{0,3})x([1-9]\d{0,3})$/u.exec(id);
  if (match) {
    const value = {
      id,
      label: "Свои размеры",
      width: Number(match[1]),
      height: Number(match[2]),
    };
    if (validSize(value)) {
      return value;
    }
  }
}
type Tokens = Record<string, { $value: { value: number; unit: string } }>;
export function projectViewports(
  tokens: Tokens,
  settings: ViewportSettings = {},
  project = "components",
): Viewports {
  const options = [...quickSizes];
  function invalid(message: string): never {
    throw new Error(
      project +
        " · viewports: " +
        message +
        ". Доступны " +
        Object.keys(tokens).join(", "),
    );
  }
  const compact = tokens.tablet?.$value.value;
  if (!compact || !tokens.tablet_large) {
    invalid("нужны tablet и tablet_large");
  }
  function add(item: ViewportOption) {
    if (
      !/^[a-z][\w-]*$/iu.test(item.id) ||
      !item.label?.trim() ||
      !validSize(item) ||
      options.some((v) => v.id === item.id)
    ) {
      invalid("проверьте размер и уникальность " + item.id);
    }
    options.push(item);
  }
  const names =
    settings.breakpoints ??
    Object.keys(tokens)
      .filter((name) => !name.startsWith("$"))
      .sort((a, b) => tokens[a]!.$value.value - tokens[b]!.$value.value);
  for (const value of names) {
    const { name, label, height } =
      typeof value === "string" ? { name: value } : value;
    const token = tokens[name]?.$value;
    if (
      !token ||
      token.unit !== "px" ||
      !Number.isSafeInteger(token.value) ||
      token.value <= 0
    ) {
      invalid("breakpoints." + name);
    }
    const boundary = token.value;
    add({
      id: "bp-" + name,
      label: label ?? name,
      boundary,
      width: boundary + 1,
      height:
        height ??
        (boundary < compact ? quickSizes[0]!.height : quickSizes[1]!.height),
    });
  }
  for (const size of settings.presets ?? []) {
    add({
      id: size.id,
      label: size.label,
      width: size.width,
      height: size.height,
    });
  }
  if (
    settings.initial !== undefined &&
    !options.some((v) => v.id === settings.initial)
  ) {
    invalid("initial=" + settings.initial);
  }
  const result: Viewports = { options, initial: settings.initial, compact };
  if (settings.profiles) {
    result.profiles = checkedProfiles(settings.profiles);
    for (const profile of result.profiles) {
      if (profile.device && !resolveSize(result, profile.device)) {
        invalid("profiles." + profile.id + ".device");
      }
    }
  }
  return result;
}
export function viewportRun(
  viewports: Viewports,
  selection: readonly string[] | "all" | "boundaries",
) {
  const sizes = new Map<string, Viewport>();
  const add = ({ width, height }: Viewport) =>
    sizes.set(exactSize({ width, height }), { width, height });
  if (typeof selection === "string") {
    for (const option of viewports.options) {
      if (selection === "all") {
        add(option);
      }
      if (option.boundary) {
        for (const width of [
          option.boundary - 1,
          option.boundary,
          option.boundary + 1,
        ]) {
          if (width > 0) {
            add({ width, height: option.height });
          }
        }
      }
    }
  } else {
    for (const id of selection) {
      const value = resolveSize(viewports, id);
      if (!value) {
        throw new Error("Неизвестный размер: " + id);
      }
      add(value);
    }
  }
  return [...sizes.values()];
}
