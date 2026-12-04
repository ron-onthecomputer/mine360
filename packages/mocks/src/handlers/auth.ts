import { LoginRequest } from "@mine360/schemas";
import { HttpResponse, type HttpHandler } from "msw/http";
import { DEMO_PASSWORD, findLoginUser, issueToken, REFRESH_COOKIE, toMe, verifyToken } from "../auth";
import { parseBody, problem } from "../problems";
import { ok, type Router } from "../route";

/**
 * One refresh cookie per app (X-Client-App), as the technical specification asks ("cookie per app
 * domain"): signing in to one app on a browser never replaces another app's session. Without
 * the header (tests of the mock itself) the plain name is used.
 */
export function refreshCookieName(request: Request): string {
  const app = (request.headers.get("x-client-app") ?? "").toLowerCase().replace(/[^a-z0-9-]/g, "");
  return app ? `${REFRESH_COOKIE}_${app}` : REFRESH_COOKIE;
}

// The real refresh cookie is httpOnly; a mocked response cannot set httpOnly cookies, so this
// one is readable by scripts. Mocks only.
const cookie = (request: Request, value: string, maxAge: number) =>
  `${refreshCookieName(request)}=${value}; Path=/; SameSite=Strict; Max-Age=${maxAge}`;

export function authHandlers(r: Router): HttpHandler[] {
  return [
    r.publicPost("/auth/login", ({ ctx, body, request }) => {
      const input = parseBody(LoginRequest, body);
      const person = findLoginUser(ctx.db(), input.phone_or_email);
      if (!person || person.active === false || person.deleted || input.password !== (person.password ?? DEMO_PASSWORD)) {
        throw problem("UNAUTHENTICATED", "Wrong phone/email or password.", [
          { field: "password", message: "Wrong phone/email or password" },
        ]);
      }
      const now = ctx.clock();
      return HttpResponse.json(
        { access_token: issueToken(person.id, "access", now), me: toMe(person, ctx.db()) },
        { headers: { "Set-Cookie": cookie(request, issueToken(person.id, "refresh", now), 7 * 24 * 3600) } },
      );
    }),

    r.publicPost("/auth/refresh", ({ ctx, cookies, request }) => {
      const token = cookies[refreshCookieName(request)];
      const now = ctx.clock();
      const personId = token ? verifyToken(token, "refresh", now) : null;
      const person = personId ? ctx.db().people.find((p) => p.id === personId && p.login && p.active !== false) : undefined;
      if (!person) throw problem("UNAUTHENTICATED", "Your session has ended. Please sign in again.");
      // Rotate the refresh token on every use, like the real server.
      return HttpResponse.json(
        { access_token: issueToken(person.id, "access", now) },
        { headers: { "Set-Cookie": cookie(request, issueToken(person.id, "refresh", now), 7 * 24 * 3600) } },
      );
    }),

    r.publicPost("/auth/logout", ({ request }) => new HttpResponse(null, { status: 204, headers: { "Set-Cookie": cookie(request, "", 0) } })),

    r.get("/me", {}, ({ ctx, user }) => ok(toMe(user.person, ctx.db()))),
  ];
}
