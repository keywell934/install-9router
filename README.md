# 🔁 Install 9Router

> Auto-deployment script for 9Router — lightweight AI agent middleware & proxy layer

## What is 9Router?

9Router is a Node.js-based router/proxy middleware built for the **Hermes Agent** ecosystem. It provides:

| Feature | Description |
|---------|-------------|
| **TCP Proxy** | Route traffic between agent → model → external APIs |
| **MITM Module** | Middleware interception for headers, auth, and logging |
| **Cloudflare Tunnel** | Auto-setup via `cloudflared` for public endpoint exposure |
| **Auth Layer** | JWT-based authentication for agent API access |
| **Logging** | Persistent log storage with rotation |

## Structure

```
~/.9router/
├── auth/             # Auth configs
├── bin/              # Binary dependencies (cloudflared)
├── db/               # SQLite database (routes, logs)
├── logs/             # Router logs
├── mitm/             # MITM proxy config
│   └── aliases.json  # Route aliases
├── runtime/          # Node.js runtime deps
│   └── node_modules/ # Install-time dependencies
├── jwt-secret        # JWT signing secret
└── machine-id        # Unique machine identifier
```

## Quick Install

```bash
# One-liner install
bash <(curl -sL https://raw.githubusercontent.com/keywell934/install-9router/main/install.sh)

# Or clone and run
git clone https://github.com/keywell934/install-9router
cd install-9router
chmod +x install.sh
./install.sh
```

## Requirements

- **Node.js** ≥ 18.x
- **npm** ≥ 9.x
- **Linux** (Ubuntu 22.04 recommended)
- **systemd** (for auto-start on boot)

## Commands

```bash
# Start server
9router start

# Stop server
9router stop

# View logs
9router logs

# Check status
9router status

# Configure routes
9router alias set <name> <target>
9router alias list
```

## Auto-start

The install script creates a systemd service:

```bash
sudo systemctl enable 9router
sudo systemctl start 9router
```

## Configuration

| Path | Purpose |
|------|---------|
| `~/.9router/jwt-secret` | JWT secret for API auth |
| `~/.9router/mitm/aliases.json` | Route alias definitions |
| `~/.9router/db/` | Route & log SQLite DB |

## Security

- Ports are bound to `127.0.0.1` by default
- JWT authentication required for API calls
- Logs are local-only by default
- `cloudflared` tunnel is optional (manual opt-in)
