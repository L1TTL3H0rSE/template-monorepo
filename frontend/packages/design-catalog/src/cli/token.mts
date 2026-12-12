import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { prepareDesign } from "./prepare.mts";
import { workspace } from "./workspace.mts";
import { tokenOperation } from "../authoring/token.mts";

const text = { type: "string" } as const;
const { values } = parseArgs({
  options: {
    app: text,
    name: text,
    alias: text,
    value: text,
    theme: text,
    density: text,
    expected: text,
    shared: { type: "boolean" },
    inherit: { type: "boolean" },
    list: { type: "boolean" },
  },
});
const { root, id } = workspace(
  fileURLToPath(new URL("../../../../", import.meta.url)),
  values.app,
);
const { name, alias, value, theme, density, expected, shared, inherit, list } =
  values;
if (
  (theme && density) ||
  (!list && (!name || [alias, value, inherit].filter(Boolean).length !== 1)) ||
  (list &&
    [name, alias, value, theme, density, expected, shared, inherit].some(
      Boolean,
    ))
) {
  throw new Error(
    "Укажите --list или --name с одним из --value, --alias, --inherit. Тема или плотность выбираются отдельно.",
  );
}
if (!!shared !== !!expected) {
  throw new Error(
    "Для общей записи укажите --shared и --expected <SHA-256 из предпросмотра>.",
  );
}
const result = await tokenOperation(
  root,
  id,
  list
    ? { operation: "list" }
    : {
        operation: expected ? "write" : "prepare",
        name,
        value: alias ? "--" + alias : inherit ? "inherit" : value,
        variant: theme
          ? { axis: "theme", id: theme }
          : density
            ? { axis: "density", id: density }
            : undefined,
        ...(expected ? { expected, shared } : {}),
      },
);
if (result.operation === "write") {
  await prepareDesign(root, id);
}
console.log(JSON.stringify(result, null, 2));
