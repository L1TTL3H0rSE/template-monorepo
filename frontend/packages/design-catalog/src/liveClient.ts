import { z } from "zod";

import { isLocalShowcase } from "./accessibility-dev.mts";
import {
  inspectedRoles,
  liveEvents,
  liveHeader,
  liveResource,
  privateName,
  safeMarker,
  safeScreen,
  styleMetrics,
} from "./liveProtocol.ts";

export const liveSession = z.strictObject({
  app: z.string().regex(/^[\w-]{1,128}$/u),
  frame: z
    .string()
    .max(512)
    .regex(
      /^(?:[\w-]+(?:\/[\w-]+)+|(?:prototypes|design-system)\/(?:[\w-]+\/)*[\w-]+(?:\.dc)?\.html)$/u,
    ),
  side: z.enum(["html", "vue", "nuxt"]),
  session: z.uuid(),
  mount: z.uuid(),
});
const count = z.number().int().min(0).max(100_000);
const target = z.strictObject({
  role: z.enum(inspectedRoles),
  element: z
    .string()
    .refine((value) => !!safeMarker(value))
    .optional(),
  disabled: z.boolean().optional(),
  checked: z.boolean().optional(),
  expanded: z.boolean().optional(),
  invalid: z.boolean().optional(),
  busy: z.boolean().optional(),
  required: z.boolean().optional(),
  edited: z.boolean().optional(),
});
export const liveSnapshot = liveSession.extend({
  mode: z.literal("live"),
  revision: z.number().int().positive(),
  observedFrame: z
    .string()
    .refine((value) => !!safeScreen(value))
    .optional(),
  truncated: z.boolean().optional(),
  screenshot: z.literal("withheld").optional(),
  viewport: z.strictObject({ width: count, height: count }).optional(),
  dialogs: count.optional(),
  edited: count.optional(),
  errors: count.optional(),
  events: z.record(z.enum(liveEvents), count).optional(),
  visible: z.array(target).max(40).optional(),
  focus: target.optional(),
  selected: target
    .extend({
      metrics: z.partialRecord(
        z.enum(styleMetrics),
        z.number().min(-1e7).max(1e7),
      ),
      fontLoaded: z.boolean().optional(),
      tokens: z
        .array(
          z
            .string()
            .regex(/^--[a-z][a-z0-9-]{0,80}$/u)
            .refine((value) => !privateName(value)),
        )
        .max(12),
      candidates: z
        .array(
          z
            .string()
            .regex(/^[\w.-]{1,60}\.(?:vue|s?css|html)$/u)
            .refine((value) => !privateName(value)),
        )
        .max(5),
    })
    .optional(),
});
export type LiveSession = z.infer<typeof liveSession>;
export type LiveSnapshot = z.infer<typeof liveSnapshot>;

export async function requestLiveInspection(
  base: string,
  app: string,
  code: string,
  signal: AbortSignal,
) {
  const url = new URL(liveResource + "/inspect", base);
  if (!isLocalShowcase(url) || !/^[a-f0-9]{32}$/u.test(code)) {
    throw new Error("Нужны локальная витрина и одноразовый код доступа.");
  }
  const response = await fetch(url, {
    method: "POST",
    headers: { [liveHeader]: "1", "Content-Type": "application/json" },
    body: JSON.stringify({ app, code }),
    signal,
    redirect: "error",
  });
  if (!response.ok) {
    throw new Error(
      "Нет подключения к фрейму. Откройте его и получите новый код.",
    );
  }
  const result = liveSnapshot.safeParse(await response.json());
  if (!result.success || result.data.app !== app) {
    throw new Error(
      "Витрина вернула данные другого приложения или неверной сессии.",
    );
  }
  return result.data;
}
