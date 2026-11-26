# Sourced by the smart-long-run shell scripts: stop early with a clear message when Node.js is missing.
require_node() { # require_node <script-name>
  if command -v node >/dev/null 2>&1 &&
     node -e 'process.exit(+process.versions.node.split(".")[0] >= 18 ? 0 : 1)' 2>/dev/null; then
    return 0
  fi
  echo "[$1] Node.js 18+ is required and was not found on PATH." >&2
  echo "[$1] Install it from https://nodejs.org, or with nvm / fnm (macOS, Linux) or 'winget install OpenJS.NodeJS' (Windows)." >&2
  exit 1
}
