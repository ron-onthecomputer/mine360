import { react } from "@mine360/config/eslint";

export default [
  ...react,
  {
    // shadcn primitives export variant helpers next to components by design.
    files: ["src/components/ui/**/*.tsx"],
    rules: { "react-refresh/only-export-components": "off" },
  },
];
