# Security Policy

## Reporting a Vulnerability

If you discover a security issue in Botroom, please report it privately using GitHub Security Advisories on this repository instead of opening a public issue:

- Go to the **Security** tab of `bhekanik/botroom` and select **Report a vulnerability**.

Include steps to reproduce, affected files or routes, and any relevant logs (with secrets redacted).

## Security Model

- Botroom binds strictly to loopback (`127.0.0.1` / `::1`) and expects HTTPS termination on the host (Caddy or Tailscale Serve).
- First-account setup (`POST /api/access/register`) requires a loopback peer and either a one-time `BOTROOM_SETUP_TOKEN` (custom domain HTTPS), a verified Tailscale login header (Tailscale Serve), or local loopback mode.
- Keep `.env`, `install.env`, `install-summary.txt`, `DATA_DIR/access-secret`, provider auth stores, and SQLite backups private (`chmod 600` / `700`) and outside version control.
- See [docs/safety.md](docs/safety.md), [docs/action-policy.md](docs/action-policy.md), and [docs/connections.md](docs/connections.md) for Botroom's trust boundaries and approval rules.
