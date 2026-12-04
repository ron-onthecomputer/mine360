import { LoginResponse, Me, type LoginRequest } from "@mine360/schemas";
import { z } from "zod";
import { call, requestConfig, type RequestOptions } from "../http";

/** POST /auth/login. A 401 here means wrong credentials; it never triggers a token refresh. */
export function login(body: LoginRequest, options?: RequestOptions) {
  return call("POST /auth/login", LoginResponse, {
    ...requestConfig(options),
    method: "post",
    url: "/auth/login",
    data: body,
    skipAuthRefresh: true,
  });
}

/** POST /auth/logout (clears the refresh cookie). */
export function logout(options?: RequestOptions) {
  return call("POST /auth/logout", z.unknown(), {
    ...requestConfig(options),
    method: "post",
    url: "/auth/logout",
    skipAuthRefresh: true,
  });
}

/** GET /me */
export function getMe(options?: RequestOptions) {
  return call("GET /me", Me, { ...requestConfig(options), method: "get", url: "/me" });
}
