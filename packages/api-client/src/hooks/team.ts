import type { ChatAck, ChatMessage, CreateUserRequest, Page, PageParams, SendChatMessageRequest, SetPasswordRequest, UpdateUserRequest, UserAccount, UserListParams } from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import { acknowledgeChatMessage, createUser, deleteUser, updateUser, listChatAcks, listChatMessages, listUsers, sendChatMessage, setUserActive, setUserPassword } from "../endpoints/team";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useUsers(params?: UserListParams, options?: QueryOptions<Page<UserAccount>>) {
  return useQuery({ ...options, queryKey: queryKeys.users.list(params), queryFn: ({ signal }) => listUsers(params, { signal }) });
}

export function useCreateUserMutation(options?: CommandOptions<UserAccount, IdempotentVariables & { body: CreateUserRequest }>) {
  return useCommand(({ body }, idempotencyKey) => createUser(body, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.users.all(), queryKeys.attendance.all()), options);
}

export function useUpdateUserMutation(options?: CommandOptions<UserAccount, IdempotentVariables & { userId: string; body: UpdateUserRequest }>) {
  return useCommand(({ userId, body }, idempotencyKey) => updateUser(userId, body, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.users.all(), queryKeys.attendance.all()), options);
}

export function useDeleteUserMutation(options?: CommandOptions<unknown, IdempotentVariables & { userId: string }>) {
  return useCommand(({ userId }, idempotencyKey) => deleteUser(userId, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.users.all(), queryKeys.attendance.all()), options);
}

export function useSetUserActiveMutation(options?: CommandOptions<UserAccount, IdempotentVariables & { userId: string; active: boolean }>) {
  return useCommand(({ userId, active }, idempotencyKey) => setUserActive(userId, active, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.users.all()), options);
}

export function useSetUserPasswordMutation(options?: CommandOptions<UserAccount, IdempotentVariables & { userId: string; body: SetPasswordRequest }>) {
  return useCommand(({ userId, body }, idempotencyKey) => setUserPassword(userId, body, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.users.all()), options);
}

/** The site chat. "Live" by polling every few seconds (refetchInterval) while the page is open. */
export function useChatMessages(params?: PageParams, options?: QueryOptions<Page<ChatMessage>>) {
  return useQuery({ ...options, queryKey: queryKeys.chat.list(params), queryFn: ({ signal }) => listChatMessages(params, { signal }) });
}

export function useChatAcks(messageId: string, options?: QueryOptions<ChatAck[]>) {
  return useQuery({ ...options, queryKey: queryKeys.chat.acks(messageId), queryFn: ({ signal }) => listChatAcks(messageId, { signal }) });
}

export function useSendChatMessageMutation(options?: CommandOptions<ChatMessage, IdempotentVariables & { body: SendChatMessageRequest }>) {
  return useCommand(({ body }, idempotencyKey) => sendChatMessage(body, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.chat.all()), options);
}

export function useAcknowledgeChatMessageMutation(options?: CommandOptions<ChatMessage, IdempotentVariables & { messageId: string }>) {
  return useCommand(({ messageId }, idempotencyKey) => acknowledgeChatMessage(messageId, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.chat.all()), options);
}
