const privateTypes = ["password", "file", "email", "tel"];
const privateAttributes = [
  "name",
  "id",
  "autocomplete",
  "aria-label",
  "data-design-element",
];
const privateFields = [
  "password",
  "passcode",
  "secret",
  "пароль",
  "token",
  "authorization",
  "cookie",
  "one-time-code",
  "cc-",
  "credit-card",
  "api-key",
  "api_key",
  "credential",
];

export const privateCaptureSelector = [
  "[data-design-private]",
  ...privateTypes.map((type) => 'input[type="' + type + '" i]'),
  ...privateAttributes.flatMap((name) =>
    privateFields.map(
      (value) =>
        ":is(input,textarea,select,[contenteditable])[" +
        name +
        '*="' +
        value +
        '" i]',
    ),
  ),
].join(",");

// Те же поля исключаем из исходника, даже если его не отрисовывали.
export function privateMarkup(
  tag: string,
  attrs: { name: string; value: string }[],
) {
  const field =
    ["input", "textarea", "select"].includes(tag) ||
    attrs.some((a) => a.name === "contenteditable");
  return attrs.some(({ name, value }) => {
    const text = value.toLowerCase();
    return (
      name === "data-design-private" ||
      (tag === "input" &&
        name === "type" &&
        (text === "hidden" || privateTypes.includes(text))) ||
      (field &&
        privateAttributes.includes(name) &&
        privateFields.some((key) => text.includes(key)))
    );
  });
}

export const privateScene =
  "Кадр содержит чувствительные поля. Снимок и содержимое недоступны.";
