import { createBrowserRouter } from "react-router";
import { routes } from "./routes";

/** One-link hosting serves this app under a path (e.g. /supervisor/); see scripts/build-portal.mjs. */
const basename = import.meta.env.BASE_URL.replace(/\/$/, "") || "/";

export const router = createBrowserRouter(routes, { basename });
