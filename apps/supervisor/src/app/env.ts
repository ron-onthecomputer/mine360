export const appEnv = {
  appName: import.meta.env.VITE_APP_NAME || "Mine360 Supervisor",
  useMocks: import.meta.env.VITE_USE_MOCKS !== "false",
} as const;
