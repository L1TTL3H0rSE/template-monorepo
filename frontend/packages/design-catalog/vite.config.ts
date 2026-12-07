import { resolve } from "node:path";

import { projectVite } from "./src/project-vite.mts";

export default projectVite(resolve(import.meta.dirname, "../.."));
