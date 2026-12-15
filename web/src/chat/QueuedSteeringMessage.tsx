export function QueuedSteeringMessage({ text }: { text: string }) {
  return (
    <article aria-label="Your queued message" className="flex flex-col items-end gap-1 pt-3">
      <div
        data-accent="bubble"
        className="max-w-[80%] whitespace-pre-wrap break-words rounded-[18px] bg-bot-bubble px-4 py-2.5 text-body text-bot-bubble-foreground"
      >
        {text}
      </div>
      <p className="pr-1 text-xs text-muted-foreground">Sent · the bot will read this next</p>
    </article>
  );
}
