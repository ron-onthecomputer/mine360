import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useLoginMutation } from "@mine360/api-client";
import { LoginForm } from "@mine360/schemas";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Field,
  FieldError,
  FieldLabel,
  Input,
  NeedsConnectionButton,
  ThemeToggle,
} from "@mine360/ui";
import { LoaderCircleIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { useForm } from "react-hook-form";
import { Navigate, useNavigate, useSearchParams } from "react-router";
import { FullPageStatus } from "./components";
import { useMarkSignedIn, useSession } from "./session";
import { ONE_LINK, WORKSPACES, type WorkspaceId } from "./workspaces";

/** Demo users in mock mode (packages/mocks). Never used against a real server. */
const DEMO_ALIASES = [
  "boss",
  // ADD-37: two Site managers, so one can decide what the other requested (INV-21).
  "manager",
  "farai",
  "employee",
  "storekeeper",
  "cashier",
  "admin",
];

/** Only same-app paths are followed after sign-in (no open redirects). */
function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

export interface LoginPageProps {
  workspace: WorkspaceId;
  /** Show the demo sign-in hint (mock mode only). */
  demoHint?: boolean;
}

export function LoginPage({ workspace, demoHint = false }: LoginPageProps) {
  const { status } = useSession();
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const navigate = useNavigate();
  const markSignedIn = useMarkSignedIn();
  const login = useLoginMutation();
  const summaryRef = useRef<HTMLDivElement>(null);

  const form = useForm<LoginForm>({
    resolver: zodResolver(LoginForm),
    defaultValues: { phone_or_email: "", password: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const serverMessage = errors.root?.server?.message;

  useEffect(() => {
    if (serverMessage) summaryRef.current?.focus();
  }, [serverMessage]);

  if (status === "loading")
    return <FullPageStatus message="Checking your session…" />;
  if (status === "signed-in") return <Navigate to={next} replace />;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await login.mutateAsync({ body: values });
      markSignedIn();
      navigate(next, { replace: true });
    } catch (error) {
      applyServerErrors(error, form.setError, {
        fields: ["phone_or_email", "password"],
      });
    }
  });

  // One link for everyone: one sign-in page, and each person lands in their own app.
  const appName = ONE_LINK ? "Mine360" : `Mine360 ${WORKSPACES[workspace].name}`;

  return (
    <div className="relative flex min-h-dvh flex-col bg-background">
      <div className="absolute top-3 right-3">
        <ThemeToggle />
      </div>
      <main
        id="main"
        className="flex flex-1 items-center justify-center px-4 py-12"
      >
        {/* One quiet card: logo, workspace and the form. No side panel, no stock photos. */}
        <div className="flex w-full max-w-sm flex-col gap-8  bg-card p-6 border border-black sm:p-8">
          <div className="flex flex-col items-center gap-4 text-center">
            <img src="/favicon.svg" alt="" className="size-12" />
            <div className="flex flex-col gap-1">
              <h1 className="text-2xl font-medium tracking-tight">{appName}</h1>
              <p className="text-sm text-muted-foreground">
                Sign in with your phone number or email.
              </p>
            </div>
          </div>
          <div>
            <form
              noValidate
              onSubmit={onSubmit}
              className="flex flex-col gap-4"
              aria-label="Sign in"
            >
              {serverMessage ? (
                <div ref={summaryRef} tabIndex={-1} className="outline-none">
                  <Alert variant="destructive" role="alert">
                    <TriangleAlertIcon aria-hidden="true" />
                    <AlertTitle>Could not sign in</AlertTitle>
                    <AlertDescription>{serverMessage}</AlertDescription>
                  </Alert>
                </div>
              ) : null}
              <Field data-invalid={errors.phone_or_email ? true : undefined}>
                <FieldLabel htmlFor="login-identifier">
                  Phone or email
                </FieldLabel>
                <Input
                  id="login-identifier"
                  autoComplete="username"
                  inputMode="email"
                  aria-invalid={errors.phone_or_email ? true : undefined}
                  aria-describedby={
                    errors.phone_or_email ? "login-identifier-error" : undefined
                  }
                  {...form.register("phone_or_email")}
                />
                {errors.phone_or_email ? (
                  <FieldError id="login-identifier-error">
                    {errors.phone_or_email.message}
                  </FieldError>
                ) : null}
              </Field>
              <Field data-invalid={errors.password ? true : undefined}>
                <FieldLabel htmlFor="login-password">Password</FieldLabel>
                <Input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  aria-invalid={errors.password ? true : undefined}
                  aria-describedby={
                    errors.password ? "login-password-error" : undefined
                  }
                  {...form.register("password")}
                />
                {errors.password ? (
                  <FieldError id="login-password-error">
                    {errors.password.message}
                  </FieldError>
                ) : null}
              </Field>
              <NeedsConnectionButton
                type="submit"
                size="lg"
                disabled={isSubmitting}
              >
                {isSubmitting ? (
                  <>
                    <LoaderCircleIcon
                      aria-hidden="true"
                      className="animate-spin"
                    />
                    Signing in…
                  </>
                ) : (
                  "Sign in"
                )}
              </NeedsConnectionButton>
            </form>
            {demoHint ? (
              <aside
                aria-label="Demo sign-in"
                className="mt-8 flex flex-col gap-2 border-t pt-4 text-sm text-muted-foreground"
              >
                <Badge variant="simulated" className="w-fit">
                  Demo data
                </Badge>
                <p>
                  Sign in as{" "}
                  <span className="font-mono">{DEMO_ALIASES.join(", ")}</span>{" "}
                  with password <span className="font-mono">demo</span>.
                </p>
              </aside>
            ) : null}
          </div>
        </div>
      </main>
      <p className="pb-6 text-center text-xs text-muted-foreground">
        Mine360 · daily operations and accountability
      </p>
    </div>
  );
}
