import { applyAppearance, type Appearance } from "./appearance.ts";

function configure(apply: typeof applyAppearance) {
  if (
    window.parent === window ||
    !window.name.startsWith("opendesign:appearance:")
  ) {
    return;
  }
  try {
    const data = JSON.parse(
      window.name.slice("opendesign:appearance:".length),
    ) as Appearance & { nonce: string; parentOrigin: string };
    if (
      !/^[a-f0-9]{32}$/u.test(data.nonce) ||
      !/^https?:\/\//u.test(data.parentOrigin) ||
      new URL(data.parentOrigin).origin !== data.parentOrigin
    ) {
      return;
    }
    apply(document.documentElement, data);
    window.parent.postMessage(
      { kind: "opendesign:appearance", nonce: data.nonce },
      data.parentOrigin,
    );
  } catch {
    // Без подтверждения витрина сообщает, что профиль не применился.
  }
}

// Только для представления доски. Исходный файл и его эталонная копия
// в опубликованной витрине должны остаться побайтово неизменными.
const script =
  "<script>(" +
  configure.toString() +
  ")(" +
  applyAppearance.toString() +
  ");</script>";
export function displayHtml(bytes: Buffer | string) {
  const html = bytes.toString();
  const end = html.toLowerCase().lastIndexOf("</body>");
  return end < 0
    ? html + script
    : html.slice(0, end) + script + html.slice(end);
}
