import {
  ChatAck,
  ChatMessage,
  Paginated,
  UserAccount,
  type CreateUserRequest,
  type PageParams,
  type SendChatMessageRequest,
  type SetPasswordRequest,
  type UpdateUserRequest,
  type UserListParams,
} from "@mine360/schemas";
import { z } from "zod";
import { call, requestConfig, seg, type RequestOptions } from "../http";

/* Accounts (ADD-22, CQ-50) */

export function listUsers(params?: UserListParams, options?: RequestOptions) {
  return call("GET /users", Paginated(UserAccount), { ...requestConfig(options), method: "get", url: "/users", params });
}

export function createUser(body: CreateUserRequest, options?: RequestOptions) {
  return call("POST /users", UserAccount, { ...requestConfig(options), method: "post", url: "/users", data: body });
}

export function updateUser(userId: string, body: UpdateUserRequest, options?: RequestOptions) {
  return call("PATCH /users/{id}", UserAccount, { ...requestConfig(options), method: "patch", url: `/users/${seg(userId)}`, data: body });
}

/** 204 No Content. */
export function deleteUser(userId: string, options?: RequestOptions) {
  return call("DELETE /users/{id}", z.unknown(), { ...requestConfig(options), method: "delete", url: `/users/${seg(userId)}` });
}

export function setUserActive(userId: string, active: boolean, options?: RequestOptions) {
  const config = { ...requestConfig(options), method: "post", url: `/users/${seg(userId)}/${active ? "activate" : "deactivate"}`, data: {} } as const;
  return active ? call("POST /users/{id}/activate", UserAccount, config) : call("POST /users/{id}/deactivate", UserAccount, config);
}

export function setUserPassword(userId: string, body: SetPasswordRequest, options?: RequestOptions) {
  return call("POST /users/{id}/password", UserAccount, { ...requestConfig(options), method: "post", url: `/users/${seg(userId)}/password`, data: body });
}

/* Site chat (ADD-33, CQ-50) */

export function listChatMessages(params?: PageParams, options?: RequestOptions) {
  return call("GET /chat/messages", Paginated(ChatMessage), { ...requestConfig(options), method: "get", url: "/chat/messages", params });
}

export function sendChatMessage(body: SendChatMessageRequest, options?: RequestOptions) {
  return call("POST /chat/messages", ChatMessage, { ...requestConfig(options), method: "post", url: "/chat/messages", data: body });
}

export function acknowledgeChatMessage(messageId: string, options?: RequestOptions) {
  return call("POST /chat/messages/{id}/ack", ChatMessage, { ...requestConfig(options), method: "post", url: `/chat/messages/${seg(messageId)}/ack`, data: {} });
}

export function listChatAcks(messageId: string, options?: RequestOptions) {
  return call("GET /chat/messages/{id}/acks", z.array(ChatAck), { ...requestConfig(options), method: "get", url: `/chat/messages/${seg(messageId)}/acks` });
}
