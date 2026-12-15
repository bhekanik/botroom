const transition = <P extends string, E extends string, N extends string>(
  phase: P,
  event: E,
  next: N,
  reason: string | null = null,
  status: number | null = null,
) => Object.freeze({ phase, event, next, reason, status });
export const TUNNEL_TRANSITIONS = Object.freeze([
  transition('requested', 'no_token_presented', 'challenged', 'no_token', 407),
  transition('requested', 'token_unknown', 'challenged', 'unknown_token', 407),
  transition('requested', 'token_expired', 'challenged', 'expired_token', 407),
  transition('requested', 'request_malformed', 'refused', 'malformed', 403),
  transition('requested', 'no_live_allowlist', 'refused', 'not_allowed', 403),
  transition('requested', 'port_not_443', 'refused', 'port_not_allowed', 403),
  transition('requested', 'address_outside_opted_in_range', 'refused', 'private_not_opted_in', 403),
  transition('requested', 'host_not_on_allowlist', 'refused', 'not_allowed', 403),
  transition('requested', 'host_outside_token', 'refused', 'outside_token', 403),
  transition('requested', 'host_resolves_to_private_address', 'refused', 'private_address', 403),
  transition('requested', 'lookup_or_dial_threw', 'refused', 'unreachable', 403),
  transition('requested', 'checks_passed', 'dialling'),
  transition('dialling', 'coverage_revoked_on_connect', 'refused', 'not_allowed', 403),
  transition('dialling', 'token_expired_on_connect', 'refused', 'expired_token', 403),
  transition('dialling', 'range_ended_on_connect', 'refused', 'range_ended', 403),
  transition('dialling', 'audit_open_unwritable', 'refused', 'audit_unavailable', 403),
  transition('dialling', 'audit_open_written', 'open'),
  transition('dialling', 'socket_closed_or_errored', 'closed'),
  transition('open', 'socket_closed_or_errored', 'closed'),
  transition('open', 'coverage_revoked_on_poll', 'closed', 'revoked'),
  transition('open', 'token_expired_on_poll', 'closed', 'expired_token'),
  transition('open', 'range_ended_on_poll', 'closed', 'range_ended'),
]);
export type TunnelTransition = (typeof TUNNEL_TRANSITIONS)[number];
export type TunnelState = TunnelTransition['phase'] | TunnelTransition['next'];
export type TunnelEvent = TunnelTransition['event'];
