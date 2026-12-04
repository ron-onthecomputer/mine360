import { z } from "zod";
import { Id, IsoDateTime, PageParams } from "./common";
import { Role } from "./enums";

/*
 * CONTRACT-PROPOSAL (CQ-50): accounts (ADD-22). The Project Manager (user.manage) manages every
 * tenant account; a supervisor (user.manage.crew) only employees of their own sections, and never
 * another supervisor. Nobody changes their own account. Deactivating or a new password ends the
 * person's sessions.
 */
export const UserAccount = z.object({
  id: Id,
  name: z.string(),
  role: Role,
  job: z.string().nullable(),
  section_ids: z.array(Id),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  active: z.boolean(),
  /** False for crew without a login (rosters only) or a deactivated account. */
  can_sign_in: z.boolean(),
  created_at: IsoDateTime,
});
export type UserAccount = z.infer<typeof UserAccount>;

export const CreateUserRequest = z.object({
  name: z.string().trim().min(2),
  role: Role,
  job: z.string().optional(),
  section_ids: z.array(Id),
  email: z.string().optional(),
  phone: z.string().optional(),
  password: z.string().min(8).optional(),
});
export type CreateUserRequest = z.infer<typeof CreateUserRequest>;

// CONTRACT-PROPOSAL (CQ-50): PATCH /users/{id} (only the fields sent change; an empty email or phone
// removes it) and DELETE /users/{id} → 204 (hidden everywhere; history keeps the name).
export const UpdateUserRequest = z.object({
  name: z.string().trim().min(2).optional(),
  role: Role.optional(),
  job: z.string().optional(),
  section_ids: z.array(Id).optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  /** Only for a person who could not sign in yet: their first password. */
  password: z.string().min(8).optional(),
});
export type UpdateUserRequest = z.infer<typeof UpdateUserRequest>;

export const SetPasswordRequest = z.object({ password: z.string().min(8) });
export type SetPasswordRequest = z.infer<typeof SetPasswordRequest>;

export const UserListParams = PageParams.extend({ section_id: Id.optional(), role: Role.optional() });
export type UserListParams = z.infer<typeof UserListParams>;

/** New / edit account form. Email or phone plus a first password, or neither (crew on rosters only). */
export const CreateUserForm = z
  .object({
    name: z.string().trim().min(2, "Enter the full name").max(120, "Keep it under 120 characters"),
    role: Role,
    job: z.string().trim().max(120, "Keep it under 120 characters"),
    section_ids: z.array(z.string()),
    email: z.string().trim().max(200).refine((v) => v === "" || v.includes("@"), "Not an email address"),
    phone: z.string().trim().max(40),
    password: z.string().max(200),
    site_wide: z.boolean(),
    /** Editing an account that already signs in keeps its password (changed separately). */
    keeps_password: z.boolean(),
  })
  .superRefine((v, ctx) => {
    const login = v.email !== "" || v.phone !== "";
    if (login && !v.keeps_password && v.password.length < 8) ctx.addIssue({ code: "custom", path: ["password"], message: "At least 8 characters" });
    if (!login && v.password !== "") ctx.addIssue({ code: "custom", path: ["email"], message: "Give an email or phone to sign in with" });
    if (!v.site_wide && v.section_ids.length === 0) ctx.addIssue({ code: "custom", path: ["section_ids"], message: "Choose at least one section" });
  });
export type CreateUserForm = z.infer<typeof CreateUserForm>;

export const SetPasswordForm = z.object({ password: z.string().min(8, "At least 8 characters").max(200) });
export type SetPasswordForm = z.infer<typeof SetPasswordForm>;

/*
 * CONTRACT-PROPOSAL (CQ-50): the site chat (ADD-33). Everyone at the site (not the platform team)
 * reads, writes and acknowledges. The author's role and job are kept as they were when sent, so
 * supervisors, the Project Manager and bosses stand out from general employees.
 */
export const ChatAuthor = z.object({ id: Id, name: z.string(), role: Role, job: z.string().nullable() });
export type ChatAuthor = z.infer<typeof ChatAuthor>;

export const ChatMessage = z.object({
  id: Id,
  author: ChatAuthor,
  body: z.string(),
  sent_at: IsoDateTime,
  ack_count: z.number().int().nonnegative(),
  acked_by_me: z.boolean(),
  mine: z.boolean(),
});
export type ChatMessage = z.infer<typeof ChatMessage>;

export const SendChatMessageRequest = z.object({ body: z.string().trim().min(1).max(1000) });
export type SendChatMessageRequest = z.infer<typeof SendChatMessageRequest>;

export const ChatAck = z.object({ user_id: Id, name: z.string(), role: Role, acknowledged_at: IsoDateTime });
export type ChatAck = z.infer<typeof ChatAck>;

export const ChatMessageForm = z.object({
  body: z.string().trim().min(1, "Write a message").max(1000, "Keep it under 1000 characters"),
});
export type ChatMessageForm = z.infer<typeof ChatMessageForm>;
