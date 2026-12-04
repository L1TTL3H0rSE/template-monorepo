import { designCatalogUrl } from "@starter/design-catalog/urls";

interface Config {
  opendesignProjectUrl: string;
  designLocalShowcaseUrl: string;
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
): DesignToolsOptions | undefined {
  const editor = development
    ? webAddress(config.opendesignProjectUrl)
    : undefined;
  const localShowcase = development
    ? webAddress(config.designLocalShowcaseUrl)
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

export function localFrameUrl(options: DesignToolsOptions, frame: string) {
  if (options.localShowcase) {
    const url = new URL(options.localShowcase);
    url.hash = new URLSearchParams({ frame }).toString();
    return url.href;
  }
  return designCatalogUrl(options.editor, frame);
}

export function publicationUrl(showcase: string, file: string) {
  const base = new URL(showcase);
  base.pathname = base.pathname.replace(/\/?$/u, "/");
  base.search = "";
  base.hash = "";
  return new URL(file, base);
}
