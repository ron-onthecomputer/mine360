import { zodResolver } from "@hookform/resolvers/zod";
import {
  applyServerErrors,
  problemMessage,
  useAcknowledgeChatMessageMutation,
  useChatAcks,
  useChatMessages,
  useIdempotentSubmit,
  useSendChatMessageMutation,
} from "@mine360/api-client";
import { formatHarare, harareToday, isoToHarareLocal } from "@mine360/domain";
import { ChatMessageForm, type ChatMessage } from "@mine360/schemas";
import {
  Avatar,
  AvatarFallback,
  cn,
  ErrorState,
  initialsOf,
  isLeader,
  NeedsConnectionButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  POSITION_LABELS,
  RoleBadge,
  Skeleton,
  toast,
} from "@mine360/ui";
import { CheckCheckIcon, CheckIcon, LoaderCircleIcon, MessagesSquareIcon, SendHorizontalIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";

/** New messages appear within this time; the chat polls while it is open. */
export const CHAT_POLL_MS = 5_000;
/** Messages from the same person within this time sit together under one name. */
const GROUP_GAP_MS = 5 * 60_000;

const dayKey = (iso: string) => isoToHarareLocal(iso).slice(0, 10);

function dayLabel(key: string): string {
  const today = harareToday();
  const yesterday = new Date(`${today}T12:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  if (key === today) return "Today";
  if (key === yesterday.toISOString().slice(0, 10)) return "Yesterday";
  return formatHarare(`${key}T10:00:00Z`, "weekday-date");
}

function AckList({ messageId }: { messageId: string }) {
  const acks = useChatAcks(messageId);
  if (acks.isPending) return <Skeleton className="h-12 w-full" />;
  if (acks.error) return <p className="text-sm text-destructive">{problemMessage(acks.error).detail}</p>;
  if (acks.data.length === 0) return <p className="text-sm text-muted-foreground">Nobody has acknowledged it yet.</p>;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-semibold">Acknowledged by {acks.data.length}</p>
      <ul className="flex max-h-64 flex-col gap-2 overflow-y-auto text-sm" aria-label="Acknowledged by">
        {acks.data.map((a) => (
          <li key={a.user_id} className="flex items-center gap-2">
            <Avatar className="size-7">
              <AvatarFallback className="text-[0.65rem] font-semibold">{initialsOf(a.name)}</AvatarFallback>
            </Avatar>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{a.name}</span>
              <span className="block text-xs text-muted-foreground">{POSITION_LABELS[a.role]}</span>
            </span>
            <span className="text-xs tabular-nums text-muted-foreground">{formatHarare(a.acknowledged_at, "time")}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Time and "seen" ticks inside the bubble, messenger-style. Tap to see who acknowledged. */
function BubbleMeta({ message }: { message: ChatMessage }) {
  const Tick = message.ack_count > 0 ? CheckCheckIcon : CheckIcon;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="-mr-1 -mb-1 ml-auto flex min-h-6 items-center gap-1 rounded-full px-1 text-[0.7rem] tabular-nums opacity-80 hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          aria-label={`Sent ${formatHarare(message.sent_at, "time")}, acknowledged by ${message.ack_count}`}
        >
          {formatHarare(message.sent_at, "time")}
          <Tick aria-hidden="true" className={cn("size-4", message.ack_count > 0 && "text-accent-blue")} />
          {message.ack_count > 0 ? <span>{message.ack_count}</span> : null}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72">
        <AckList messageId={message.id} />
      </PopoverContent>
    </Popover>
  );
}

function AcknowledgeButton({ message }: { message: ChatMessage }) {
  const ack = useAcknowledgeChatMessageMutation();
  const submit = useIdempotentSubmit();
  if (message.mine) return null;
  if (message.acked_by_me) {
    return (
      <span className="inline-flex items-center gap-1 px-2 text-xs font-medium text-muted-foreground">
        <CheckCheckIcon aria-hidden="true" className="size-4 text-accent-blue" />
        You acknowledged
      </span>
    );
  }
  return (
    <NeedsConnectionButton
      size="sm"
      variant="ghost"
      className="h-9 rounded-full px-3 text-xs"
      disabled={ack.isPending}
      onClick={() =>
        void submit
          .run({ id: message.id }, (idempotencyKey) => ack.mutateAsync({ messageId: message.id, idempotencyKey }))
          .catch((error: unknown) => toast.error(problemMessage(error).detail || "Not saved"))
      }
    >
      <CheckIcon aria-hidden="true" />
      Acknowledge
    </NeedsConnectionButton>
  );
}

function Bubble({ message, first }: { message: ChatMessage; first: boolean }) {
  const leader = isLeader(message.author.role);
  const mine = message.mine;
  return (
    <li
      aria-label={`${message.author.name}, ${POSITION_LABELS[message.author.role]}`}
      data-leader={leader || undefined}
      className={cn("flex items-end gap-2", mine ? "justify-end" : "justify-start", first ? "mt-3" : "mt-0.5")}
    >
      {mine ? null : first ? (
        <Avatar className={cn("size-9 shrink-0 self-start", leader && "ring-2 ring-accent-blue")}>
          <AvatarFallback className="text-xs font-semibold">{initialsOf(message.author.name)}</AvatarFallback>
        </Avatar>
      ) : (
        <span aria-hidden="true" className="w-9 shrink-0" />
      )}
      <div className={cn("flex max-w-[min(85%,36rem)] flex-col gap-1", mine ? "items-end" : "items-start")}>
        <div
          className={cn(
            "flex flex-col gap-1 rounded-2xl px-3 pt-2 pb-1.5 shadow-sm",
            mine ? "bg-success-soft text-success-soft-foreground" : "bg-card text-card-foreground ring-1 ring-border",
            // The "tail": a squarer corner on the first bubble of a group, on the speaker's side.
            first && (mine ? "rounded-tr-sm" : "rounded-tl-sm"),
            !mine && leader && "ring-accent-blue/50",
          )}
        >
          {first && !mine ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pr-6">
              <span className={cn("text-sm", leader ? "font-bold text-accent-blue" : "font-semibold")}>{message.author.name}</span>
              {/* Position always in words + icon; leaders' badges are solid or coloured. */}
              <RoleBadge role={message.author.role} />
              {message.author.job && message.author.job !== POSITION_LABELS[message.author.role] ? (
                <span className="text-xs text-muted-foreground">{message.author.job}</span>
              ) : null}
            </div>
          ) : null}
          <p className="text-[0.95rem] leading-relaxed break-words whitespace-pre-wrap">{message.body}</p>
          <BubbleMeta message={message} />
        </div>
        <AcknowledgeButton message={message} />
      </div>
    </li>
  );
}

function Composer() {
  const form = useForm<ChatMessageForm>({ resolver: zodResolver(ChatMessageForm), defaultValues: { body: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useSendChatMessageMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body = { body: v.body.trim() };
    try {
      // INV-09: one key per message, reused on Retry; needs the server (not queued offline).
      await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      submit.reset();
      form.reset({ body: "" });
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: ["body"] }).message);
    }
  });
  const error = errors.body?.message ?? message;
  return (
    <form onSubmit={onSubmit} noValidate aria-label="Send a message" className="flex flex-col gap-1 border-t bg-card px-3 py-3 sm:px-4">
      <div className="flex items-end gap-2">
        <label htmlFor="chat-body" className="sr-only">
          Message to everyone at the site
        </label>
        <textarea
          id="chat-body"
          rows={1}
          placeholder="Message everyone at the site"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "chat-body-error" : "chat-body-hint"}
          className="field-sizing-content max-h-40 min-h-12 flex-1 resize-none rounded-3xl border border-input bg-background px-4 py-3 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring"
          onKeyDown={(e) => {
            // Enter sends; Shift+Enter starts a new line.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void onSubmit();
            }
          }}
          {...form.register("body")}
        />
        <NeedsConnectionButton type="submit" size="icon" className="size-12 shrink-0 rounded-full" aria-label="Send" disabled={isSubmitting}>
          {isSubmitting ? <LoaderCircleIcon aria-hidden="true" className="animate-spin" /> : <SendHorizontalIcon aria-hidden="true" />}
        </NeedsConnectionButton>
      </div>
      {error ? (
        <p id="chat-body-error" role="alert" className="px-4 text-sm font-medium text-destructive">
          {error}
          {submit.state === "failed" ? " Press Send to retry." : ""}
        </p>
      ) : (
        <p id="chat-body-hint" className="px-4 text-xs text-muted-foreground">
          Enter to send · Shift+Enter for a new line
        </p>
      )}
    </form>
  );
}

/**
 * The site chat (ADD-33), styled like a messenger: bubbles, day separators, messages grouped by
 * sender, "seen" ticks with who acknowledged. Supervisors, the Project Manager and bosses are marked
 * with their position badge, a ringed avatar and a highlighted name. New messages arrive by polling
 * every few seconds while the page is open.
 */
export function ChatPanel() {
  const messages = useChatMessages({ limit: 100 }, { refetchInterval: CHAT_POLL_MS, refetchIntervalInBackground: false });
  const ordered = useMemo(() => [...(messages.data?.items ?? [])].reverse(), [messages.data]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const newest = ordered.at(-1)?.id;
  useEffect(() => {
    const el = scrollRef.current;
    if (newest && el) el.scrollTop = el.scrollHeight;
  }, [newest]);

  const days = useMemo(() => {
    const groups: { key: string; items: { message: ChatMessage; first: boolean }[] }[] = [];
    let previous: ChatMessage | undefined;
    for (const message of ordered) {
      const key = dayKey(message.sent_at);
      let day = groups.at(-1);
      if (!day || day.key !== key) {
        day = { key, items: [] };
        groups.push(day);
        previous = undefined;
      }
      const first =
        !previous || previous.author.id !== message.author.id || Date.parse(message.sent_at) - Date.parse(previous.sent_at) > GROUP_GAP_MS;
      day.items.push({ message, first });
      previous = message;
    }
    return groups;
  }, [ordered]);

  return (
    <section aria-label="Site chat" className="flex h-[min(78dvh,52rem)] flex-col overflow-hidden rounded-2xl bg-card shadow-card ring-1 ring-border">
      <header className="flex items-center gap-3 border-b px-4 py-3">
        <span className="flex size-10 items-center justify-center rounded-full bg-accent-blue-soft text-accent-blue-soft-foreground">
          <MessagesSquareIcon aria-hidden="true" className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Everyone at the site</p>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span aria-hidden="true" className="size-2 rounded-full bg-success" />
            Live · new messages arrive within a few seconds
          </p>
        </div>
      </header>
      <div ref={scrollRef} className="flex-1 overflow-y-auto bg-muted px-3 py-4 sm:px-5">
        {messages.isPending ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-14 w-2/3 rounded-2xl" />
            <Skeleton className="ml-auto h-12 w-1/2 rounded-2xl" />
            <Skeleton className="h-16 w-3/5 rounded-2xl" />
          </div>
        ) : messages.error ? (
          <ErrorState title={problemMessage(messages.error).title} message={problemMessage(messages.error).detail} onRetry={() => void messages.refetch()} />
        ) : ordered.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-muted-foreground">
            <MessagesSquareIcon aria-hidden="true" className="size-10" />
            <p className="font-medium text-foreground">No messages yet</p>
            <p className="text-sm">Say good morning to the site.</p>
          </div>
        ) : (
          <ol aria-label="Messages" aria-live="polite" className="flex flex-col">
            {days.map((day) => (
              <li key={day.key} className="flex flex-col">
                <div className="sticky top-0 z-10 my-2 flex justify-center">
                  <span className="rounded-full bg-card px-3 py-1 text-xs font-medium text-muted-foreground shadow-sm ring-1 ring-border">{dayLabel(day.key)}</span>
                </div>
                <ol className="flex flex-col" aria-label={dayLabel(day.key)}>
                  {day.items.map(({ message, first }) => (
                    <Bubble key={message.id} message={message} first={first} />
                  ))}
                </ol>
              </li>
            ))}
          </ol>
        )}
      </div>
      <Composer />
    </section>
  );
}
