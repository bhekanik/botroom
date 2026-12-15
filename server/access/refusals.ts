export class ApplicationFailure extends Error {
  readonly code:
    | 'invalid_input'
    | 'not_found'
    | 'operation_denied'
    | 'idempotency_conflict'
    | 'stale_cursor'
    | 'outcome_unknown'
    | 'unavailable'
    | 'unknown_bundle';
  readonly outcome: 'not_accepted' | 'accepted' | 'unknown';
  readonly reason: string | undefined;
  constructor(
    code: ApplicationFailure['code'],
    message: string,
    outcome: ApplicationFailure['outcome'] = 'not_accepted',
    reason?: string,
  ) {
    super(message);
    this.code = code;
    this.outcome = outcome;
    this.reason = reason;
  }
}
export class NotFound extends Error {
  declare status: number;
  constructor(message: string, status = 404) {
    super(message);
    this.status = status;
  }
}
export class OperationIdentityConflict extends Error {
  readonly code = 'idempotency_conflict';
  constructor() {
    super('This operation identity already belongs to different input.');
  }
}
export function required(value: unknown, name: string, max = 16000): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new Error(`${name} must be between 1 and ${max} characters.`);
  }
  return value.trim();
}
export class UserRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserRefusal';
  }
}
