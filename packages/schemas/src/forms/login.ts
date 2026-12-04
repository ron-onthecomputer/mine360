import { z } from "zod";
import { LoginRequest } from "../auth";

/** Login form (packages/auth LoginPage). Extends the contract request with friendly messages. */
export const LoginForm = LoginRequest.extend({
  phone_or_email: z.string().trim().min(1, "Enter your phone number or email"),
  password: z.string().min(1, "Enter your password"),
});
export type LoginForm = z.infer<typeof LoginForm>;
