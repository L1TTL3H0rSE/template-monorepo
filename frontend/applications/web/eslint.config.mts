import boundaries from "@starter/eslint-config/boundaries";
import config from "@starter/eslint-config/nuxt";
import typed from "@starter/eslint-config/typed";

export default [
  ...config,
  ...typed(import.meta.url),
  boundaries(import.meta.url),
  {
    files: ["app/components/**/*.vue", "screens/**/*.vue", "design/**/*.vue"],
    ignores: ["app/components/DesignInspector.client.vue"],
    rules: {
      "vue/no-undef-components": "error",
      "vue/no-undef-properties": ["error", { ignores: [] }],
    },
  },
];
