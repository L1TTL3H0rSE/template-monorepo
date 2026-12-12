import type { TaskResult } from "../authoring/task.mts";
import type { FeedbackThread } from "../feedback.ts";
import { safeMarker } from "../liveProtocol.ts";
import { feedbackLink } from "./feedbackLink.ts";

// Ссылка несёт только идентичность сцены. Текст, автор и вложения остаются
// у сервиса обсуждений. При импорте мы не обращаемся к хосту по ссылке.
export function taskThreadLink(
  current: string,
  app: string,
  thread: FeedbackThread,
) {
  const url = new URL(feedbackLink(current, thread));
  const params = new URLSearchParams(url.hash.slice(1));
  params.set("project", app);
  params.set("pin-side", thread.context.side);
  const element = safeMarker(thread.context.element);
  if (element) {
    params.set("element", element);
  }
  url.hash = params.toString();
  return taskThread(url.href, app).url;
}

export function taskThread(value: string, app: string) {
  const invalid = () =>
    new Error("Скопируйте ссылку для задачи из треда этого приложения.");
  if (value.length > 3072 || !URL.canParse(value)) {
    throw invalid();
  }
  const url = new URL(value);
  const revision =
    /\/rev\/([a-f0-9]{64})\/(?:opendesign-build\/)?(?:index\.html)?$/u.exec(
      url.pathname,
    )?.[1];
  if (
    !revision ||
    url.username ||
    url.password ||
    url.search ||
    !["http:", "https:"].includes(url.protocol)
  ) {
    throw invalid();
  }
  const params = new URLSearchParams(url.hash.slice(1));
  const frame = params.get("frame");
  const device = params.get("device");
  const thread = params.get("thread");
  const side = params.get("pin-side");
  const fixture = params.get("fixture") ?? undefined;
  const element = params.get("element") ?? undefined;
  const fields = [
    "project",
    "frame",
    "device",
    "thread",
    "pin-side",
    "fixture",
    "element",
    "compare",
    "side",
    "mode",
  ];
  for (const [key, text] of params) {
    if (
      !fields.includes(key) ||
      params.getAll(key).length !== 1 ||
      text.length > 512 ||
      /[\p{Cc}<>]|(?:^|[:?&;])(?:auth(?:orization)?|token|password|secret|cookie|api[-_]?key|session)=/iu.test(
        text,
      )
    ) {
      throw invalid();
    }
  }
  if (
    params.get("project") !== app ||
    !frame ||
    !device ||
    !thread ||
    !/^[-\w]{1,128}$/u.test(thread) ||
    (element !== undefined && !safeMarker(element)) ||
    (side !== "html" && side !== "vue")
  ) {
    throw invalid();
  }
  const scene = { frame, device, thread, fixture, element };
  const hash = new URLSearchParams({ frame, device, thread, side });
  if (fixture) {
    hash.set("fixture", fixture);
  }
  if (element) {
    hash.set("element", element);
  }
  return { scene, revision, side, url: url.href, hash: "#" + hash };
}

// Ссылка ведёт на проверенный кадр после размещения экспорта. Идентификатор
// треда принадлежит прежней версии и вернул бы читателя к исходной ошибке.
export function reviewedThreadFrame(item: TaskResult) {
  const { input, check } = item;
  if (
    !input.feedback ||
    item.stale ||
    item.blocked ||
    check?.kind !== "review" ||
    !check.verified ||
    !check.passed
  ) {
    return;
  }
  const source = taskThread(input.feedback, item.app);
  if (
    check.previous !== source.revision ||
    !/^[a-f0-9]{64}$/u.test(check.revision)
  ) {
    return;
  }
  const url = new URL(source.url);
  const params = new URLSearchParams(source.hash.slice(1));
  params.delete("thread");
  for (const prop of ["profile", "scenario", "through", "variant"] as const) {
    const value = input[prop];
    if (value !== undefined) {
      params.set(prop, String(value));
    }
  }
  url.pathname = url.pathname.replace(
    /\/rev\/[a-f0-9]{64}\//u,
    "/rev/" + check.revision + "/",
  );
  url.hash = params.toString();
  return url.href;
}
