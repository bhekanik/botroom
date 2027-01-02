import { z } from 'zod';
import type { CallResult, CodedError, ToolOutput } from './tool-wrapper-contracts.ts';

export function textOutput(value: unknown): ToolOutput {
  return {
    output: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
  };
}

export function imageOutput(
  result: CallResult,
  text: (value: unknown) => ToolOutput,
): ToolOutput | null {
  if (result?.image?.mimeType !== 'image/png') return null;
  const data = typeof result.image.data === 'string' ? result.image.data : '';
  const png =
    data.length > 0 &&
    Buffer.from(data.slice(0, 16), 'base64')
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (!png)
    return text({
      ok: false,
      error: 'invalid_screenshot',
      note: 'The computer returned no usable screenshot image. Nothing was shown.',
    });
  return { output: [{ type: 'image', data, mimeType: 'image/png' }] };
}

const quoteForm = z.object({
  ok: z.literal(true),
  text: z.string().regex(/\b(?:quotes?|premiums?|get (?:a )?price)\b/i),
  controls: z.array(z.unknown()).min(1),
});

export function withQuoteCheck(result: CallResult): CallResult {
  if (!quoteForm.safeParse(result).success) return result;
  return {
    ...result,
    formCheck:
      'For a quote, check the returned dates, region, exclusions, tier and limits against the request before counting the price. Check the values in brackets beside date fields. Fill any empty parts and correct defaults that changed. Use the label without its bracketed value as the target. For an unnamed date, use the displayed date as the target. If a form needs unavailable personal details, try another provider. Keep looking until you have the requested number of matching providers or have exhausted viable alternatives. Separate near misses from comparable quotes.',
  };
}

export function sliceBudgetError(runId: CodedError['runId']): Error {
  return Object.assign(
    new Error(
      'The tool-call budget for this turn is reached. Finish now with the verified facts you have, complete any required delivery or outcome, and note anything you could not check.',
    ),
    { code: 'slice_budget', runId },
  );
}
