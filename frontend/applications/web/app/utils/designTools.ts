import { designCatalogUrl } from "@starter/design-catalog/urls";

interface Config {
  opendesignProjectUrl: string;
  designLocalShowcaseUrl: string;
  designDevShowcasePath?: string;
  designShowcaseUrl: string;
  designShowcaseRevision: string;
  designFeedbackApiBase: string;
  designFeedbackEnabled: boolean;
  appBuildId: string;
}

export interface DesignToolsOptions {
  localShowcase?: string;
  editor?: string;
  feedback?: {
    showcase: string;
    apiBase: string;
    revision: string;
    appBuildId: string;
  };
}

function webAddress(value: string) {
  if (!URL.canParse(value)) {
    return;
  }
  const url = new URL(value);
  if (
    ["http:", "https:"].includes(url.protocol) &&
    !url.username &&
    !url.password
  ) {
    return url.href;
  }
}

export function designToolsOptions(
  config: Config,
  development: boolean,
  origin?: string,
): DesignToolsOptions | undefined {
  const editor = development
    ? webAddress(config.opendesignProjectUrl)
    : undefined;
  const localShowcase = development
    ? (webAddress(config.designLocalShowcaseUrl) ??
      (origin && config.designDevShowcasePath
        ? new URL(config.designDevShowcasePath, origin).href
        : undefined))
    : undefined;
  const showcase = webAddress(config.designShowcaseUrl);
  const apiBase = config.designFeedbackApiBase;
  const feedback =
    config.designFeedbackEnabled === true &&
    showcase &&
    config.appBuildId &&
    /^\/(?!\/)[a-z0-9/_-]+$/iu.test(apiBase)
      ? {
          showcase,
          apiBase,
          revision: config.designShowcaseRevision,
          appBuildId: config.appBuildId,
        }
      : undefined;
  if (editor || localShowcase || feedback) {
    return { editor, localShowcase, feedback };
  }
}

export function localFrameUrl(
  options: DesignToolsOptions,
  frame: string,
  fixture?: string,
) {
  if (options.localShowcase) {
    const url = new URL(options.localShowcase);
    const params = new URLSearchParams({ frame });
    if (fixture) {
      params.set("fixture", fixture);
    }
    url.hash = params.toString();
    return url.href;
  }
  const fallback = designCatalogUrl(options.editor, frame);
  if (!fallback || !fixture) {
    return fallback;
  }
  const url = new URL(fallback);
  const params = new URLSearchParams(url.hash.slice(1));
  params.set("fixture", fixture);
  url.hash = params.toString();
  return url.href;
}

export function designFrameUrl(
  options: DesignToolsOptions,
  frame: string,
  {
    fixture,
    device,
    thread,
    revision = options.feedback?.revision,
  }: {
    fixture?: string;
    device?: string;
    thread?: string;
    revision?: string;
  } = {},
) {
  if (!frame) {
    return;
  }
  if (!options.feedback || (!thread && options.localShowcase)) {
    const href = localFrameUrl(options, frame, fixture);
    if (!href || !device) {
      return href;
    }
    const url = new URL(href);
    const params = new URLSearchParams(url.hash.slice(1));
    params.set("device", device);
    url.hash = params.toString();
    return url.href;
  }
  const directory =
    revision && /^[a-f0-9]{64}$/u.test(revision) ? `rev/${revision}` : "latest";
  const url = publicationUrl(
    options.feedback.showcase,
    `${directory}/index.html`,
  );
  const params = new URLSearchParams({ frame, side: "vue" });
  if (fixture) {
    params.set("fixture", fixture);
  }
  if (device) {
    params.set("device", device);
  }
  if (thread) {
    params.set("thread", thread);
  }
  url.hash = params.toString();
  return url.href;
}

export function publicationUrl(showcase: string, file: string) {
  const base = new URL(showcase);
  base.pathname = base.pathname.replace(/\/?$/u, "/");
  base.search = "";
  base.hash = "";
  return new URL(file, base);
}
