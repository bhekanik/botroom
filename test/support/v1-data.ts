const slice =
  /^\/api\/v1\/(?:usage|budgets|fixed-costs|providers|model-settings|model-fallback|background-models|household|doctor)(?:[/?]|$)/;
export const v1 = <J extends { data?: unknown } | null | undefined>(path: string, json: J) =>
  slice.test(path) && json?.data !== undefined ? json.data : json;
