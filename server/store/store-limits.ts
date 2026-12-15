export const SLICE_TOOL_CALLS = 50;

export const SLICE_MS = 10 * 60_000;

export const TASK_CARD_WINDOW_MS = 30 * 60_000;

export const UNATTENDED_CARD_WINDOW_MS = 7 * 24 * 60 * 60_000;

export const marks = (list: readonly unknown[]) => list.map(() => '?').join(',');

export const WORKSPACE_PREFERENCES = ['timezone'];
