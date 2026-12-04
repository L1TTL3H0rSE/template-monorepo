import postcss from "postcss";
import parseValue from "postcss-value-parser";

const measuredProperty =
  /^(?:--[\w-]+-)?(?:padding|margin|gap|column-gap|row-gap|font-size)(?:-[\w-]+)?$/u;
const dimension =
  /(?<![\w-])-?(\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|ch|ex|lh|rlh|cm|mm|in|pt|pc|[sld]?v(?:h|w|min|max|b|i))\b/giu;
const fluid =
  /clamp\(var\(--[\w-]+\),\s*[+-]?(?:\d+(?:\.\d+)?|\.\d+)[sld]?v(?:h|w|min|max|b|i),\s*var\(--[\w-]+\)\)/gu;
const colorNames = new Set(
  (
    "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood " +
    "cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen " +
    "darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray " +
    "darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia " +
    "gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush " +
    "lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon " +
    "lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon " +
    "mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise " +
    "mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid " +
    "palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red " +
    "rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow " +
    "springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen"
  ).split(" "),
);

export function cssTokenViolations(
  file: string,
  css: string,
  owns: (line: number, column: number) => boolean = () => true,
) {
  const violations: string[] = [];
  postcss.parse(css, { from: file }).walkDecls(({ prop, value, source }) => {
    if (source?.start && !owns(source.start.line, source.start.column)) {
      return;
    }
    const radius = /(?:^|-)radius$/u.test(prop);
    const color =
      /(?:^|-)(?:color|background|border|outline|shadow|fill|stroke)(?:-|$)/u.test(
        prop,
      );
    let literal =
      measuredProperty.test(prop) &&
      !prop.startsWith("--type-") &&
      [...value.replace(fluid, "").matchAll(dimension)].some(
        (match) => Number(match[1]) !== 0,
      );
    parseValue(value).walk((node) => {
      if (node.type === "function") {
        if (node.value.toLowerCase() === "url") {
          return false;
        }
        if (
          /^(?:rgba?|hsla?|hwb|(?:ok)?l(?:ab|ch)|color|device-cmyk)$/iu.test(
            node.value,
          ) &&
          !/\b(?:var|env)\(|\bcurrentcolor\b/iu.test(
            parseValue.stringify(node.nodes),
          )
        ) {
          literal = true;
        }
      } else if (node.type === "word") {
        const numeric = parseValue.unit(node.value);
        if (radius && numeric && Number(numeric.number) !== 0) {
          literal = true;
        }
        if (
          /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/iu.test(node.value) ||
          (color && colorNames.has(node.value.toLowerCase()))
        ) {
          literal = true;
        }
      }
    });
    if (literal) {
      violations.push(`${file}: ${prop}: ${value}`);
    }
  });
  return violations;
}
