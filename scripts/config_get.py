#!/usr/bin/env python3
"""Read one value from the smart-long-run config, section-aware (no PyYAML needed).

Usage: config_get.py <section.key | key> [default] [--root DIR]
  config_get.py state.dir .longrun
  config_get.py limits.max_failures_per_criterion 3
  config_get.py language

Looks in <root>/.ai/long-run.yml(.yaml), then ~/.ai/long-run.yml(.yaml); the first file
that defines the key wins (project over global). Prints the default when not found.
Supports the subset of YAML the config uses: nested maps by indentation, scalars,
inline maps ({ a: 1, b: 2 }). Lists are returned as a JSON array.
"""
import json
import re
import sys
from pathlib import Path


def _strip_comment(v: str) -> str:
    """Remove a trailing YAML comment that is not inside quotes."""
    out, q = [], None
    for i, ch in enumerate(v):
        if q:
            if ch == q:
                q = None
        elif ch in "\"'":
            q = ch
        elif ch == "#" and (i == 0 or v[i - 1].isspace()):
            break
        out.append(ch)
    return "".join(out).strip()


def _scalar(v: str):
    v = _strip_comment(v)
    if len(v) >= 2 and v[0] == v[-1] == '"':
        return v[1:-1].replace('\\"', '"').replace("\\\\", "\\")
    if len(v) >= 2 and v[0] == v[-1] == "'":
        return v[1:-1].replace("''", "'")
    return v


def parse(text: str) -> dict:
    root: dict = {}
    # stack entries: (indent, container, owner, key) — owner[key] is container
    stack = [(-1, root, None, None)]
    for raw in text.splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        indent = len(raw) - len(raw.lstrip(" "))
        line = raw.strip()
        while len(stack) > 1 and indent <= stack[-1][0]:
            stack.pop()
        ind, cont, owner, okey = stack[-1]
        if line.startswith("- ") or line == "-":
            if isinstance(cont, dict) and not cont and owner is not None:
                cont = []
                owner[okey] = cont
                stack[-1] = (ind, cont, owner, okey)
            if isinstance(cont, list):
                cont.append(_scalar(line[2:]))
            continue
        if not isinstance(cont, dict):
            continue
        m = re.match(r"^([A-Za-z0-9_\-]+)\s*:(?:\s+(.*))?$", line)
        if not m:
            continue
        key, rest = m.group(1), _strip_comment(m.group(2) or "")
        if rest.startswith("{") and rest.endswith("}"):
            inner = {}
            for part in rest[1:-1].split(","):
                if ":" in part:
                    k, v = part.split(":", 1)
                    inner[k.strip()] = _scalar(v)
            cont[key] = inner
        elif rest == "[]":
            cont[key] = []
        elif rest.startswith("[") and rest.endswith("]"):
            cont[key] = [_scalar(x) for x in rest[1:-1].split(",") if x.strip()]
        elif rest in ("", "|", ">"):
            child: dict = {}
            cont[key] = child
            stack.append((indent, child, cont, key))
        else:
            cont[key] = _scalar(rest)
    return root


def lookup(data: dict, dotted: str):
    cur = data
    for part in dotted.split("."):
        if not isinstance(cur, dict) or part not in cur:
            return None
        cur = cur[part]
    return cur


def project_root(state_dir: Path) -> Path:
    """Project root for a state dir: .longrun, .longrun/<slug>, or a custom state.dir.

    The nearest ancestor that has a .ai/ folder (never $HOME, whose .ai/ is the global
    config); otherwise the parent of the base state folder (.longrun/<slug> → project).
    """
    d = Path(state_dir).resolve()
    home = Path.home().resolve()
    for a in [d, *d.parents]:
        if a != home and (a / ".ai").is_dir():
            return a
    if d.parent.name == ".longrun" or (d.parent / "current").is_file():
        return d.parent.parent
    return d.parent


def get(dotted: str, root: Path = None, default=None):
    root = Path(root or Path.cwd())
    for f in (root / ".ai/long-run.yml", root / ".ai/long-run.yaml",
              Path.home() / ".ai/long-run.yml", Path.home() / ".ai/long-run.yaml"):
        if f.is_file():
            try:
                v = lookup(parse(f.read_text(encoding="utf-8")), dotted)
            except Exception:
                v = None
            if v not in (None, "", {}):
                return v
    return default


if __name__ == "__main__":
    args = [a for a in sys.argv[1:]]
    root = None
    if "--root" in args:
        i = args.index("--root")
        root = args[i + 1]
        del args[i:i + 2]
    if not args:
        print(__doc__)
        sys.exit(1)
    v = get(args[0], root, args[1] if len(args) > 1 else "")
    print(json.dumps(v, ensure_ascii=False) if isinstance(v, (list, dict)) else v)
