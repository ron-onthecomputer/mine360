import { LoginPage } from "@mine360/auth";
import { appEnv } from "../app/env";

// Route module (lazy-loaded): sign in. The demo hint shows only in mock mode.
export function Component() {
  return <LoginPage workspace="management" demoHint={appEnv.useMocks} />;
}
