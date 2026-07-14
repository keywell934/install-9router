#!/usr/bin/env bash
# 9Router Installer — Auto-setup router/proxy middleware for Hermes Agent
# Usage: bash install.sh

set -euo pipefail

BOLD="\033[1m"
GREEN="\033[92m"
YELLOW="\033[93m"
CYAN="\033[96m"
RED="\033[91m"
RESET="\033[0m"

ROUTER_DIR="$HOME/.9router"
NODE_DIR="$HOME/.hermes/node"
NPM_BIN="$NODE_DIR/bin"
ROUTER_BIN="$NPM_BIN/9router"
ROUTER_MODULE="$NODE_DIR/lib/node_modules/9router"

echo -e "${BOLD}${CYAN}"
echo "  ╔══════════════════════════════╗"
echo "  ║    9Router Installer v0.1    ║"
echo "  ╚══════════════════════════════╝"
echo -e "${RESET}"

# ─── Check prerequisites ────────────────────────────
echo -e "\n${BOLD}[1/5]${RESET} Checking prerequisites..."

if ! command -v node &>/dev/null; then
    echo -e "${RED}✗ Node.js not found. Install Node.js ≥ 18 first.${RESET}"
    echo "  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -"
    echo "  sudo apt-get install -y nodejs"
    exit 1
fi

NODE_VER=$(node -v | sed 's/v//' | cut -d. -f1)
if [ "$NODE_VER" -lt 18 ]; then
    echo -e "${RED}✗ Node.js v$NODE_VER detected. Requires ≥ 18.${RESET}"
    exit 1
fi

echo -e "${GREEN}✓ Node.js ${CYAN}v$(node -v)${RESET}"
echo -e "${GREEN}✓ npm ${CYAN}v$(npm -v)${RESET}"

# ─── Create directory structure ─────────────────────
echo -e "\n${BOLD}[2/5]${RESET} Creating directory structure..."

mkdir -p "$ROUTER_DIR"/{auth,bin,db,logs,mitm,runtime}
mkdir -p "$NPM_BIN"
mkdir -p "$ROUTER_MODULE"

echo -e "${GREEN}✓ $ROUTER_DIR${RESET}"

# ─── Generate secrets ───────────────────────────────
echo -e "\n${BOLD}[3/5]${RESET} Generating secrets..."

if [ ! -f "$ROUTER_DIR/jwt-secret" ]; then
    openssl rand -base64 32 > "$ROUTER_DIR/jwt-secret" 2>/dev/null || \
        cat /dev/urandom | tr -dc 'a-zA-Z0-9' | head -c 64 > "$ROUTER_DIR/jwt-secret"
    echo -e "${GREEN}✓ JWT secret generated${RESET}"
else
    echo -e "${YELLOW}⟳ JWT secret already exists${RESET}"
fi

if [ ! -f "$ROUTER_DIR/machine-id" ]; then
    echo "$(hostname)-$(date +%s)-$(cat /dev/urandom | tr -dc 'a-f0-9' | head -c 8)" > "$ROUTER_DIR/machine-id"
    echo -e "${GREEN}✓ Machine ID generated${RESET}"
else
    echo -e "${YELLOW}⟳ Machine ID already exists${RESET}"
fi

# ─── Create alias config ────────────────────────────
if [ ! -f "$ROUTER_DIR/mitm/aliases.json" ]; then
    cat > "$ROUTER_DIR/mitm/aliases.json" << 'EOF'
{
  "openai": "api.openai.com",
  "claude": "api.anthropic.com",
  "openrouter": "openrouter.ai",
  "helius": "mainnet.helius-rpc.com"
}
EOF
    echo -e "${GREEN}✓ Route aliases created${RESET}"
else
    echo -e "${YELLOW}⟳ Route aliases already exist${RESET}"
fi

# ─── Copy 9router CLI ──────────────────────────────
echo -e "\n${BOLD}[4/5]${RESET} Installing 9router CLI..."

# If running from git repo, copy cli to modules
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "$SCRIPT_DIR/cli.js" ]; then
    cp "$SCRIPT_DIR/cli.js" "$ROUTER_MODULE/cli.js"
else
    # Download CLI from GitHub
    CLI_URL="https://raw.githubusercontent.com/keywell934/install-9router/main/cli.js"
    curl -sL "$CLI_URL" -o "$ROUTER_MODULE/cli.js" || {
        echo -e "${YELLOW}⚠ CLI not available — create via '9router init' later${RESET}"
    }
fi

# Create symlink
if [ -f "$ROUTER_MODULE/cli.js" ]; then
    chmod +x "$ROUTER_MODULE/cli.js"
    ln -sf "$ROUTER_MODULE/cli.js" "$ROUTER_BIN"
    echo -e "${GREEN}✓ 9router CLI installed at $ROUTER_BIN${RESET}"
else
    echo -e "${YELLOW}⚠ CLI will be installed on first '9router init'${RESET}"
fi

# ─── Add to PATH ────────────────────────────────────
echo -e "\n${BOLD}[5/5]${RESET} Configuring PATH..."

if ! grep -q "$NPM_BIN" "$HOME/.bashrc" 2>/dev/null; then
    echo "export PATH=\"$NPM_BIN:\$PATH\"" >> "$HOME/.bashrc"
    echo -e "${GREEN}✓ Added $NPM_BIN to PATH${RESET}"
else
    echo -e "${YELLOW}⟳ PATH already configured${RESET}"
fi

# ─── Done ───────────────────────────────────────────
echo -e "\n${BOLD}${GREEN}✅ 9Router installed!${RESET}"
echo -e "\n${CYAN}Next steps:${RESET}"
echo -e "  ${BOLD}source ~/.bashrc${RESET}       (reload shell)"
echo -e "  ${BOLD}9router init${RESET}          (first-time setup)"
echo -e "  ${BOLD}9router start${RESET}         (start router)"
echo -e "  ${BOLD}9router alias list${RESET}    (view routes)"
echo
echo -e "${CYAN}Router dir:${RESET} ${BOLD}$ROUTER_DIR${RESET}"
echo -e "${CYAN}CLI path:${RESET}   ${BOLD}$ROUTER_BIN${RESET}"
