export const liveResource = "__design_live__";
export const liveHeader = "x-opendesign-live";
export const liveSeconds = 90;
export const handoffSeconds = 30;
export const handoffLabel = /^[\p{L}\d][\p{L}\d _.-]{0,39}$/u;
export type TaskRecipient = { session: string; label: string };

export const spacingNames = [
  "padding-inline-start",
  "padding-inline-end",
  "padding-block-start",
  "padding-block-end",
  "margin-inline-start",
  "margin-inline-end",
  "margin-block-start",
  "margin-block-end",
  "gap",
] as const;

export const styleMetrics = [
  "width",
  "height",
  "x",
  "y",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
  "marginTop",
  "marginRight",
  "marginBottom",
  "marginLeft",
  "rowGap",
  "columnGap",
  "fontSize",
  "lineHeight",
  "fontWeight",
  "lines",
  "overflowX",
  "overflowY",
  "nextGap",
] as const;
export type StyleMetric = (typeof styleMetrics)[number];
export const liveEvents = [
  "click",
  "input",
  "change",
  "submit",
  "keydown",
] as const;
export const inspectedRoles = [
  "button",
  "link",
  "textbox",
  "checkbox",
  "combobox",
  "radio",
  "listbox",
  "tab",
  "dialog",
  "heading",
  "alert",
  "status",
  "img",
  "other",
] as const;

export function privateName(value: string) {
  return /password|passcode|secret|cookie|authorization|token(?!s)|api[-_]?key|credential|private|otp|session|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|[a-f0-9]{20,}/iu.test(
    value,
  );
}

export function safeMarker(value?: string) {
  if (value && /^[a-z][a-z0-9_-]{0,62}$/u.test(value) && !privateName(value)) {
    return value;
  }
}

export function safeScreen(value?: string) {
  if (
    value &&
    /^screens\/[a-z][a-z0-9-]{0,80}\/[a-z][a-z0-9-]{0,80}$/u.test(value) &&
    !privateName(value)
  ) {
    return value;
  }
}
