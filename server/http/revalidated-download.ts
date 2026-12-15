export function revalidatedBody(
  chunks: AsyncIterable<Uint8Array>,
  revalidate: () => Promise<boolean>,
): ReadableStream<Uint8Array> {
  const iterator = chunks[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          if (!(await revalidate())) {
            await iterator.return?.();
            controller.error(new Error('The principal of this download no longer holds.'));
            return;
          }
          const next = await iterator.next();
          if (next.done) controller.close();
          else controller.enqueue(next.value);
        } catch (error) {
          controller.error(error);
        }
      },
      async cancel() {
        await iterator.return?.();
      },
    },
    { highWaterMark: 0 },
  );
}
