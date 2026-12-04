import { CreateUserRequest, SendChatMessageRequest, SetPasswordRequest, UpdateUserRequest, SITE_WIDE_ROLES, type ChatMessage, type UserAccount } from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { byNewest, paginate } from "../helpers";
import { notFound, parseBody, problem } from "../problems";
import { created, noContent, ok, type Router } from "../route";
import type { AuthedUser, MockDb, Person } from "../types";

/** Accounts (ADD-22) and the site chat (ADD-33): see backend app/modules/team. */
const managesAll = (user: AuthedUser) => user.permissions.includes("user.manage");
const normalisePhone = (v: string) => v.replace(/[^\d+]/g, "");

function accountView(p: Person): UserAccount {
  const email = p.login?.email || null;
  const phone = p.login?.phone || null;
  return {
    id: p.id,
    name: p.name,
    role: p.role,
    job: p.job || null,
    section_ids: [...p.section_ids].sort(),
    email,
    phone,
    active: p.active !== false,
    can_sign_in: p.active !== false && Boolean(p.login),
    created_at: p.created_at ?? "2026-01-05T06:00:00.000Z",
  };
}

function managed(db: MockDb, user: AuthedUser, id: string): Person {
  const person = db.people.find((p) => p.id === id);
  if (!person || person.role === "platform_admin" || person.deleted) throw notFound("User");
  if (person.id === user.person.id) throw problem("FORBIDDEN", "You cannot change your own account here.");
  if (!managesAll(user)) {
    if (person.role !== "employee") throw problem("FORBIDDEN", "You can manage employee accounts only.");
    if (!person.section_ids.some((s) => user.person.section_ids.includes(s))) {
      throw problem("SECTION_FORBIDDEN", "You can only manage employees of your own sections.");
    }
  }
  return person;
}

function messageView(row: MockDb["chatMessages"][number], user: AuthedUser): ChatMessage {
  const { acks, ...rest } = row;
  return { ...rest, ack_count: acks.length, acked_by_me: acks.some((a) => a.user_id === user.person.id), mine: row.author.id === user.person.id };
}

export function teamHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/users", { permission: ["user.manage", "user.manage.crew"] }, ({ ctx, url, user }) => {
      const section = url.searchParams.get("section_id");
      const role = url.searchParams.get("role");
      const items = ctx
        .db()
        .people.filter((p) => p.role !== "platform_admin" && !p.deleted)
        .filter((p) => managesAll(user) || (p.role === "employee" && p.section_ids.some((s) => user.person.section_ids.includes(s))))
        .filter((p) => (!section || p.section_ids.includes(section)) && (!role || p.role === role))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(accountView);
      return ok(paginate(items, url));
    }),

    r.post("/users", { permission: ["user.manage", "user.manage.crew"] }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateUserRequest, body);
      if (input.role === "platform_admin") throw problem("FORBIDDEN", "Mine360 platform accounts are created by the Mine360 team.");
      // ADD-22: supervisors create employees only, never another supervisor or anyone senior.
      if (!managesAll(user) && input.role !== "employee") {
        throw problem("FORBIDDEN", "You can create employee accounts only. The Project Manager creates the others.");
      }
      const errors: { field: string; message: string }[] = [];
      input.section_ids.forEach((id, i) => {
        if (!db.sections.some((s) => s.id === id)) errors.push({ field: `section_ids[${i}]`, message: "No such section" });
        else if (!managesAll(user) && !user.person.section_ids.includes(id)) errors.push({ field: `section_ids[${i}]`, message: "Not one of your sections" });
      });
      if (input.section_ids.length === 0 && !SITE_WIDE_ROLES.includes(input.role)) errors.push({ field: "section_ids", message: "Choose at least one section" });
      const email = input.email?.trim() || "";
      const phone = input.phone?.trim() || "";
      if ((email || phone) && !input.password) errors.push({ field: "password", message: "Set a first password (at least 8 characters)" });
      if (input.password && !email && !phone) errors.push({ field: "email", message: "Give an email or phone to sign in with" });
      if (email && db.people.some((p) => p.login?.email.toLowerCase() === email.toLowerCase())) errors.push({ field: "email", message: "Already used by another account" });
      if (phone && db.people.some((p) => p.login && normalisePhone(p.login.phone) === normalisePhone(phone))) {
        errors.push({ field: "phone", message: "Already used by another account" });
      }
      if (errors.length > 0) throw problem("VALIDATION_ERROR", "Check the highlighted fields.", errors);
      const person: Person = {
        id: ctx.newId("usr"),
        name: input.name.trim(),
        role: input.role,
        section_ids: [...new Set(input.section_ids)],
        job: input.job?.trim() || "",
        ...(email || phone ? { login: { email, phone, alias: "" }, password: input.password } : {}),
        active: true,
        created_at: ctx.clock().toISOString(),
      };
      db.people.push(person);
      return created(accountView(person));
    }),

    // ADD-22: edit; a supervisor never changes a position.
    r.patch("/users/:id", { permission: ["user.manage", "user.manage.crew"] }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const person = managed(db, user, params.id ?? "");
      const input = parseBody(UpdateUserRequest, body);
      if (input.role && input.role !== person.role) {
        if (input.role === "platform_admin") throw problem("FORBIDDEN", "Mine360 platform accounts are managed by the Mine360 team.");
        if (!managesAll(user)) throw problem("FORBIDDEN", "Only the Project Manager changes a person's position.");
      }
      const errors: { field: string; message: string }[] = [];
      (input.section_ids ?? []).forEach((id, i) => {
        if (!db.sections.some((s) => s.id === id)) errors.push({ field: `section_ids[${i}]`, message: "No such section" });
        else if (!managesAll(user) && !user.person.section_ids.includes(id)) errors.push({ field: `section_ids[${i}]`, message: "Not one of your sections" });
      });
      if (input.section_ids && input.section_ids.length === 0 && !SITE_WIDE_ROLES.includes(input.role ?? person.role)) {
        errors.push({ field: "section_ids", message: "Choose at least one section" });
      }
      const email = input.email === undefined ? (person.login?.email ?? "") : input.email.trim();
      const phone = input.phone === undefined ? (person.login?.phone ?? "") : input.phone.trim();
      const others = db.people.filter((p) => p.id !== person.id && p.login);
      if (email && others.some((p) => p.login?.email.toLowerCase() === email.toLowerCase())) errors.push({ field: "email", message: "Already used by another account" });
      if (phone && others.some((p) => normalisePhone(p.login?.phone ?? "") === normalisePhone(phone))) errors.push({ field: "phone", message: "Already used by another account" });
      if (errors.length > 0) throw problem("VALIDATION_ERROR", "Check the highlighted fields.", errors);
      if (input.name) person.name = input.name.trim();
      if (input.role) person.role = input.role;
      if (input.job !== undefined) person.job = input.job.trim();
      if (input.section_ids) person.section_ids = [...new Set(input.section_ids)];
      if (email || phone) {
        if (input.password && person.login) throw problem("VALIDATION_ERROR", "Use “Set a new password” for this account.", [{ field: "password", message: "Already set" }]);
        if (!person.login && !input.password) throw problem("VALIDATION_ERROR", "Set a first password.", [{ field: "password", message: "Set a first password (at least 8 characters)" }]);
        person.login = { email, phone, alias: person.login?.alias ?? "" };
        if (input.password) person.password = input.password;
      }
      else {
        delete person.login;
        delete person.password;
      }
      return ok(accountView(person));
    }),

    r.delete("/users/:id", { permission: ["user.manage", "user.manage.crew"] }, ({ ctx, params, user }) => {
      const person = managed(ctx.db(), user, params.id ?? "");
      person.deleted = true;
      person.active = false;
      return noContent();
    }),

    ...(["deactivate", "activate"] as const).map((action) =>
      r.post(`/users/:id/${action}`, { permission: ["user.manage", "user.manage.crew"] }, ({ ctx, params, user }) => {
        const person = managed(ctx.db(), user, params.id ?? "");
        person.active = action === "activate";
        return ok(accountView(person));
      }),
    ),

    r.post("/users/:id/password", { permission: ["user.manage", "user.manage.crew"] }, ({ ctx, params, body, user }) => {
      const input = parseBody(SetPasswordRequest, body);
      const person = managed(ctx.db(), user, params.id ?? "");
      if (!person.login) throw problem("VALIDATION_ERROR", "This person has no email or phone to sign in with.", [{ field: "password", message: "No sign-in" }]);
      person.password = input.password;
      return ok(accountView(person));
    }),

    /* ---------------------------------------- chat ---------------------------------------- */
    r.get("/chat/messages", { permission: "chat.use" }, ({ ctx, url, user }) =>
      ok(paginate([...ctx.db().chatMessages].sort(byNewest("sent_at")).map((m) => messageView(m, user)), url)),
    ),

    r.post("/chat/messages", { permission: "chat.use" }, ({ ctx, body, user }) => {
      const input = parseBody(SendChatMessageRequest, body);
      const row = {
        id: ctx.newId("msg"),
        author: { id: user.person.id, name: user.person.name, role: user.person.role, job: user.person.job || null },
        body: input.body.trim(),
        sent_at: ctx.clock().toISOString(),
        ack_count: 0,
        acked_by_me: false,
        mine: true,
        acks: [],
      };
      ctx.db().chatMessages.push(row);
      return created(messageView(row, user));
    }),

    r.post("/chat/messages/:id/ack", { permission: "chat.use" }, ({ ctx, params, user }) => {
      const row = ctx.db().chatMessages.find((m) => m.id === params.id);
      if (!row) throw notFound("Message");
      if (!row.acks.some((a) => a.user_id === user.person.id)) {
        row.acks.push({ user_id: user.person.id, name: user.person.name, role: user.person.role, acknowledged_at: ctx.clock().toISOString() });
      }
      return ok(messageView(row, user));
    }),

    r.get("/chat/messages/:id/acks", { permission: "chat.use" }, ({ ctx, params }) => {
      const row = ctx.db().chatMessages.find((m) => m.id === params.id);
      if (!row) throw notFound("Message");
      return ok([...row.acks]);
    }),
  ];
}

