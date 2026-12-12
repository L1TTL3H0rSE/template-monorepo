export interface CaptureProfile {
  id: string;
  label: string;
  theme?: string;
  density?: string;
  direction?: "ltr" | "rtl";
  locale?: string;
  timezoneId?: string;
  colorScheme?: "light" | "dark";
  deviceScaleFactor?: number;
  reducedMotion?: "reduce" | "no-preference";
  textScale?: number;
  device?: string;
  fixture?: string;
}

const identifier = /^[a-z][a-z0-9-]{0,63}$/u;
const properties = new Set([
  "id",
  "label",
  "theme",
  "density",
  "direction",
  "locale",
  "timezoneId",
  "colorScheme",
  "deviceScaleFactor",
  "reducedMotion",
  "textScale",
  "device",
  "fixture",
]);

export function checkedProfiles(input: unknown): CaptureProfile[] {
  if (!Array.isArray(input) || input.length > 40) {
    throw new Error("Проверьте список профилей OpenDesign.");
  }
  const known = new Set<string>();
  const result: CaptureProfile[] = [];
  for (const entry of input) {
    const item = entry as CaptureProfile;
    if (
      !item ||
      typeof item !== "object" ||
      Object.keys(item).some((k) => !properties.has(k)) ||
      typeof item.id !== "string" ||
      !identifier.test(item.id) ||
      known.has(item.id) ||
      typeof item.label !== "string" ||
      !item.label.trim() ||
      item.label.length > 120 ||
      [item.theme, item.density].some(
        (v) =>
          v !== undefined && (typeof v !== "string" || !identifier.test(v)),
      ) ||
      (item.direction !== undefined &&
        !["ltr", "rtl"].includes(item.direction)) ||
      (item.reducedMotion !== undefined &&
        !["reduce", "no-preference"].includes(item.reducedMotion)) ||
      (item.colorScheme !== undefined &&
        !["light", "dark"].includes(item.colorScheme)) ||
      (item.deviceScaleFactor !== undefined &&
        (!Number.isFinite(item.deviceScaleFactor) ||
          item.deviceScaleFactor < 0.5 ||
          item.deviceScaleFactor > 4)) ||
      (item.textScale !== undefined &&
        (!Number.isFinite(item.textScale) ||
          item.textScale < 0.5 ||
          item.textScale > 3)) ||
      (item.device !== undefined &&
        (typeof item.device !== "string" || !item.device)) ||
      (item.fixture !== undefined &&
        (typeof item.fixture !== "string" ||
          !/^[a-z0-9][\w-]{0,127}$/u.test(item.fixture)))
    ) {
      throw new Error(
        "Некорректный или повторяющийся профиль OpenDesign: " + item?.id,
      );
    }
    try {
      if (
        item.locale !== undefined &&
        (typeof item.locale !== "string" ||
          !Intl.getCanonicalLocales(item.locale).length)
      ) {
        throw new Error();
      }
      if (item.timezoneId !== undefined) {
        if (typeof item.timezoneId !== "string") {
          throw new Error();
        }
        new Intl.DateTimeFormat("en", { timeZone: item.timezoneId });
      }
    } catch {
      throw new Error("Проверьте локаль и часовой пояс профиля " + item.id);
    }
    known.add(item.id);
    result.push({ ...item });
  }
  return result;
}

export function selectProfile(
  settings: { profiles?: readonly CaptureProfile[] },
  id?: string,
) {
  if (!id) {
    return;
  }
  const profile = settings.profiles?.find((entry) => entry.id === id);
  if (!profile) {
    throw new Error("Профиль недоступен для этой версии приложения: " + id);
  }
  return profile;
}
