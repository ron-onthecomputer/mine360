import { z } from "zod";
import { Id } from "./common";
import { Role } from "./enums";

export const Me = z.object({
  id: Id,
  name: z.string(),
  role: Role,
  permissions: z.array(z.string()),
  section_ids: z.array(Id),
  tenant_id: Id,
  site_id: Id,
  // CONTRACT-PROPOSAL: the top bar shows the site's name ("Riverbed"); Me only has site_id.
  site_name: z.string().nullish(),
});
export type Me = z.infer<typeof Me>;

/** POST /auth/login */
export const LoginRequest = z.object({
  phone_or_email: z.string().trim().min(1),
  password: z.string().min(1),
});
export type LoginRequest = z.infer<typeof LoginRequest>;

export const LoginResponse = z.object({
  access_token: z.string().min(1),
  me: Me,
});
export type LoginResponse = z.infer<typeof LoginResponse>;

// CONTRACT-PROPOSAL: the contract lists POST /auth/refresh without a response body.
// Proposed: the refreshed access token (the refresh token itself stays in the httpOnly cookie).
export const RefreshResponse = z.object({
  access_token: z.string().min(1),
});
export type RefreshResponse = z.infer<typeof RefreshResponse>;
