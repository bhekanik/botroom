# Each operation keeps its guard

[The operation catalog](operation-catalog.json) records the route, owner, authentication and test pointers. The [runtime catalog check](../../scripts/check-runtime-catalog.ts) checks the literal route and dispatch forms it recognises. If a route uses a new form, update the check.

See the [application contract](../blueprint/23-application-contract.md) for client behaviour and the [outbound catalog](outbound-catalog.json) for external dispatch sites.
