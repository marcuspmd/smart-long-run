#!/usr/bin/env python3
"""Time and token usage of a smart-long-run task, and its budget.

Usage:
  usage.py [dir]               human-readable summary
  usage.py [dir] --check       one-line budget status (run it after every step)
  usage.py [dir] --markdown    "## Usage" block for REPORT.md
  usage.py [dir] --oneline     "2h10 · 1.9M tok", for the memory Run History
  usage.py [dir] --json        JSON (read-only)
  --session <id>               session to register (default: $CLAUDE_CODE_SESSION_ID)

Every mode except --json is a checkpoint: it registers the current Claude Code session in
<state dir>/usage.json, snapshots the phase (per-phase table), marks the end of a finished run,
and appends phase changes and the first WARN / EXCEEDED to LOG.md.

Source: Claude Code transcripts ($CLAUDE_CONFIG_DIR or ~/.claude)/projects/<slug>/<session>.jsonl
and <session>/subagents/agent-*.jsonl, where <slug> is the project path with every
non-alphanumeric character replaced by "-". Only entries since STATE.md `started` count.

Token metric (budget): input + output + cache writes. Cache reads are reported apart and not
counted — in a long session they dominate and mostly re-read the same context.
Active time: sum of the gaps between transcript events, dropping gaps longer than 15 min
(waiting at the gate, the night between two sessions). Without transcripts (Claude app, other
agents): wall clock since `started`, tokens n/a.

Budget: STATE.md `budget_time` / `budget_tokens` (set at the gate; "none" = no limit), else
config limits.max_duration / limits.max_tokens. Counted from `budget_since` (a resumed PAUSED
run) or `started`. Status: NONE | OK | WARN (>= limits.budget_warn_at, 0.8) | EXCEEDED.
Standard library only; Python 3.8+.
"""
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    from config_get import get as _cfg_get, project_root as _project_root
except Exception:  # config helper missing: fall back to defaults
    _cfg_get = None

    def _project_root(d):
        return Path(d).resolve().parent

IDLE_GAP_S = 15 * 60
META_FILE = "usage.json"
KV_RE = re.compile(r"^\s*([a-z_]+)\s*:\s*([^#\n]*?)\s*(?:#.*)?$", re.I)
EVENT_RE = re.compile(r'"type"\s*:\s*"(?:user|assistant)"')
NONE_WORDS = {"", "0", "none", "no", "off", "false", "-", "nenhum", "sem"}


# ---------- small parsers / formatters ----------

def parse_duration(v):
    """'90m' / '3h' / '1h30m' / '45' (a bare number is minutes) → seconds, or None for no limit."""
    if v is None:
        return None
    s = str(v).strip().lower()
    if s in NONE_WORDS:
        return None
    if re.fullmatch(r"\d+(\.\d+)?", s):
        return float(s) * 60
    total, matched = 0.0, False
    for num, unit in re.findall(r"(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?|s|sec|secs|seconds?)", s):
        matched = True
        total += float(num) * {"h": 3600, "m": 60, "s": 1}[unit[0]]
    return total if matched and total > 0 else None


def parse_tokens(v):
    """'5M' / '500k' / '1.5m' / '2_000_000' / 2000000 → int or None."""
    if v is None:
        return None
    s = str(v).strip().lower().replace("_", "").replace(",", "")
    if s in NONE_WORDS:
        return None
    m = re.fullmatch(r"(\d+(?:\.\d+)?)\s*([km]?)", s)
    if not m:
        return None
    n = float(m.group(1)) * {"": 1, "k": 1_000, "m": 1_000_000}[m.group(2)]
    return int(n) if n > 0 else None


def parse_ts(s):
    """ISO timestamp from a transcript ('2026-11-15T16:41:04.953Z') → aware datetime."""
    if not s or not isinstance(s, str):
        return None
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None


def parse_local(s):
    """STATE.md date ('2026-11-15 14:32', local time) → aware datetime."""
    if not s:
        return None
    s = s.strip()
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M"):
        try:
            return datetime.strptime(s, fmt).astimezone()
        except ValueError:
            pass
    d = parse_ts(s)
    if d and d.tzinfo is None:
        d = d.astimezone()
    return d


def fmt_dur(sec):
    if sec is None:
        return "n/a"
    sec = int(round(sec))
    if sec < 60:
        return f"{sec}s"
    h, m = divmod(sec // 60, 60)
    return f"{h}h{m:02d}" if h else f"{m}m"


def fmt_tok(n):
    if n is None:
        return "n/a"
    if n < 1000:
        return str(int(n))
    if n < 1_000_000:
        return f"{n / 1000:.1f}k".replace(".0k", "k")
    return f"{n / 1_000_000:.1f}M".replace(".0M", "M")


def now_local():
    return datetime.now().astimezone()


# ---------- state / config ----------

def read_state(d: Path) -> dict:
    out = {}
    f = d / "STATE.md"
    if not f.exists():
        return out
    for line in f.read_text(encoding="utf-8").splitlines():
        if line.startswith("## "):
            break
        m = KV_RE.match(line)
        if m:
            out[m.group(1).lower()] = m.group(2).strip()
    if "fase" in out and "phase" not in out:
        out["phase"] = out["fase"]
    return out


FINAL = {"DONE", "PARTIAL", "BLOCKED", "PAUSED", "PARCIAL", "BLOQUEADO", "PAUSADO"}


def is_final(state: dict) -> bool:
    return state.get("status", "").upper() in FINAL


def cfg_root(d: Path) -> Path:
    return _project_root(d)


def cfg(d: Path, dotted: str, default=None):
    if not _cfg_get:
        return default
    v = _cfg_get(dotted, cfg_root(d), None)
    return default if v in (None, "") else v


def load_meta(d: Path) -> dict:
    try:
        data = json.loads((d / META_FILE).read_text(encoding="utf-8"))
        if isinstance(data, dict):
            data.setdefault("sessions", [])
            data.setdefault("phases", [])
            return data
    except Exception:
        pass
    return {"sessions": [], "phases": []}


def save_meta(d: Path, meta: dict):
    try:
        (d / META_FILE).write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    except OSError:
        pass


def register_session(d: Path, meta: dict, sid=None, transcript_path=None) -> bool:
    """Remember which Claude Code sessions belong to this run. Returns True if meta changed."""
    sid = sid or os.environ.get("CLAUDE_CODE_SESSION_ID")
    if not sid or not re.fullmatch(r"[A-Za-z0-9_\-]+", sid):
        return False
    if any(s.get("id") == sid for s in meta["sessions"]):
        return False
    entry = {"id": sid, "registered": now_local().isoformat(timespec="seconds")}
    if transcript_path:
        entry["dir"] = str(Path(transcript_path).parent)
    meta["sessions"].append(entry)
    return True


# ---------- transcripts ----------

def projects_base() -> Path:
    return Path(os.environ.get("CLAUDE_CONFIG_DIR") or (Path.home() / ".claude")) / "projects"


def slug(p) -> str:
    return re.sub(r"[^A-Za-z0-9]", "-", str(p))


def project_dirs(d: Path) -> list:
    """Transcript folder(s) of the project that holds the state dir (or one of its parents)."""
    base = projects_base()
    for cand in [d.parent, *d.parent.parents][:4]:
        found = [base / slug(v) for v in dict.fromkeys([str(cand), str(cand.resolve())]) if (base / slug(v)).is_dir()]
        if found:
            return found
    return []


def transcript_files(d: Path, meta: dict, started) -> list:
    """[(path, kind, info)] — kind is 'main' or 'subagent'."""
    files, mains = [], []
    sessions = [s for s in meta.get("sessions", []) if re.fullmatch(r"[A-Za-z0-9_\-]+", str(s.get("id", "")))]
    if sessions:  # registered sessions, wherever Claude Code put them (subfolder cwd, worktree)
        base = projects_base()
        for s in sessions:
            sid = s["id"]
            hint = Path(s["dir"]) / f"{sid}.jsonl" if s.get("dir") else None
            hit = hint if hint and hint.is_file() else next(iter(base.glob(f"*/{sid}.jsonl")), None)
            if hit:
                mains.append(hit)
    else:  # nothing registered yet: every session of this project touched since the run started
        t0 = started.timestamp() if started else 0
        for pd in project_dirs(d):
            mains += [f for f in pd.glob("*.jsonl") if f.stat().st_mtime >= t0]
    for f in dict.fromkeys(mains):
        files.append((f, "main", {"session": f.stem}))
        for sub in sorted((f.parent / f.stem / "subagents").glob("agent-*.jsonl")):
            info = {"session": f.stem, "id": sub.stem.replace("agent-", "", 1)}
            try:
                m = json.loads(sub.with_suffix(".meta.json").read_text(encoding="utf-8"))
                info["description"] = m.get("description") or ""
                info["type"] = m.get("agentType") or ""
            except Exception:
                pass
            files.append((sub, "subagent", info))
    return files


def scan(path: Path, since, until=None):
    """Event timestamps and deduplicated assistant usage (by message id) in [since, until]."""
    events, msgs = [], {}
    try:
        fh = open(path, encoding="utf-8", errors="replace")
    except OSError:
        return events, msgs
    with fh:
        for line in fh:
            if not EVENT_RE.search(line):
                continue
            try:
                o = json.loads(line)
            except ValueError:
                continue
            ts = parse_ts(o.get("timestamp"))
            if ts is None or (since and ts < since) or (until and ts > until):
                continue
            if o.get("type") not in ("user", "assistant"):
                continue
            events.append(ts)
            m = o.get("message")
            if o.get("type") != "assistant" or not isinstance(m, dict) or not isinstance(m.get("usage"), dict):
                continue
            mid = m.get("id") or o.get("requestId") or o.get("uuid")
            msgs[mid] = (m.get("model") or "?", m["usage"], ts)  # duplicates carry the same usage
    return events, msgs


def active_seconds(stamps) -> float:
    """Sum of the gaps between consecutive events, ignoring idle gaps (> IDLE_GAP_S)."""
    stamps = sorted(stamps)
    gaps = ((b - a).total_seconds() for a, b in zip(stamps, stamps[1:]))
    return float(sum(g for g in gaps if g <= IDLE_GAP_S))


def _usage_row(u: dict) -> dict:
    i = int(u.get("input_tokens") or 0)
    o = int(u.get("output_tokens") or 0)
    cw = int(u.get("cache_creation_input_tokens") or 0)
    cr = int(u.get("cache_read_input_tokens") or 0)
    return {"input": i, "output": o, "cache_write": cw, "cache_read": cr, "tokens": i + o + cw}


def _add(acc: dict, row: dict):
    for k, v in row.items():
        acc[k] = acc.get(k, 0) + v


# ---------- measure ----------

def limits(d: Path, state: dict) -> dict:
    t = state.get("budget_time")
    k = state.get("budget_tokens")
    time_s = parse_duration(t) if t is not None else parse_duration(cfg(d, "limits.max_duration"))
    tokens = parse_tokens(k) if k is not None else parse_tokens(cfg(d, "limits.max_tokens"))
    try:
        warn = float(cfg(d, "limits.budget_warn_at", 0.8))
        warn = warn if 0 < warn < 1 else 0.8
    except (TypeError, ValueError):
        warn = 0.8
    return {"time_s": time_s, "tokens": tokens, "warn_at": warn}


def measure(d: Path, meta: dict = None, now=None) -> dict:
    d = Path(d)
    meta = meta if meta is not None else load_meta(d)
    state = read_state(d)
    now = now or now_local()
    started = parse_local(state.get("started")) or parse_local(state.get("updated"))
    if started is None:  # older run without `started`: first LOG/STATE file time
        try:
            started = datetime.fromtimestamp(min(f.stat().st_mtime for f in d.glob("*.md")), timezone.utc).astimezone()
        except ValueError:
            started = now
    since = parse_local(state.get("budget_since")) or started
    until = parse_ts(meta.get("ended")) if is_final(state) else None  # set by checkpoint()
    end = until if until and until >= started else now

    files = transcript_files(d, meta, started)
    all_events, win_events = [], []
    by_model, total, window = {}, {}, {}
    subagents, main = [], {}
    for path, kind, info in files:
        events, msgs = scan(path, started, until)
        all_events += events
        win_events += [e for e in events if e >= since]
        acc = {}
        models = {}
        for model, u, ts in msgs.values():
            row = _usage_row(u)
            _add(by_model.setdefault(model, {}), row)
            _add(total, row)
            _add(acc, row)
            models[model] = models.get(model, 0) + row["tokens"]
            if ts >= since:
                _add(window, row)
        if kind == "main":
            _add(main, acc)
        elif msgs:
            subagents.append({
                "id": info.get("id", ""), "description": info.get("description", ""), "type": info.get("type", ""),
                "model": max(models, key=models.get) if models else "?",
                "tokens": acc.get("tokens", 0), "cache_read": acc.get("cache_read", 0),
                "duration_s": (max(events) - min(events)).total_seconds() if len(events) > 1 else 0.0,
            })

    has_data = bool(total)
    wall = (end - started).total_seconds()
    result = {
        "source": "transcripts" if has_data else "clock",
        "started": started.isoformat(timespec="minutes"),
        "budget_since": since.isoformat(timespec="minutes") if since != started else None,
        "wall_s": wall,
        "active_s": active_seconds(all_events) if has_data else wall,
        "tokens": total.get("tokens") if has_data else None,
        "cache_read": total.get("cache_read") if has_data else None,
        "main_tokens": main.get("tokens", 0) if has_data else None,
        "by_model": by_model,
        "subagents": sorted(subagents, key=lambda s: -s["tokens"]),
        "sessions": [s.get("id") for s in meta.get("sessions", [])] or sorted({str(p.stem) for p, k, _ in files if k == "main"}),
        "window": {
            "active_s": active_seconds(win_events) if has_data else (end - since).total_seconds(),
            "tokens": window.get("tokens", 0) if has_data else None,
        },
        "phase": state.get("phase", "?"),
    }
    lim = limits(d, state)
    result["limits"] = lim
    result["budget"] = budget_status(result, lim)
    result["phases"] = phase_table(meta, result)
    return result


def budget_status(r: dict, lim: dict) -> dict:
    fr_t = (r["window"]["active_s"] / lim["time_s"]) if lim["time_s"] else None
    fr_k = (r["window"]["tokens"] / lim["tokens"]) if lim["tokens"] and r["window"]["tokens"] is not None else None
    fracs = [f for f in (fr_t, fr_k) if f is not None]
    if not fracs:
        status = "NONE"
    elif max(fracs) >= 1:
        status = "EXCEEDED"
    elif max(fracs) >= lim["warn_at"]:
        status = "WARN"
    else:
        status = "OK"
    reason = None
    if status == "EXCEEDED":
        reason = "time_limit" if (fr_t or 0) >= 1 else "token_limit"
    return {"status": status, "time_frac": fr_t, "tokens_frac": fr_k, "reason": reason}


def phase_table(meta: dict, r: dict) -> list:
    """Per-phase active time and tokens from the snapshots taken at each phase change."""
    snaps = meta.get("phases", [])
    if not snaps:
        return []
    rows = {}
    order = []
    # whatever happened before the first snapshot belongs to the first recorded phase
    marks = [dict(snaps[0], tokens=0, active_s=0)] + snaps[1:]
    marks.append({"phase": None, "tokens": r["tokens"] or 0, "active_s": r["active_s"]})
    for a, b in zip(marks, marks[1:]):
        name = a["phase"]
        if name not in rows:
            rows[name] = {"phase": name, "active_s": 0.0, "tokens": 0}
            order.append(name)
        rows[name]["active_s"] += max(0.0, (b.get("active_s") or 0) - (a.get("active_s") or 0))
        rows[name]["tokens"] += max(0, (b.get("tokens") or 0) - (a.get("tokens") or 0))
    return [rows[n] for n in order]


# ---------- side effects for --check / the hook ----------

def append_log(d: Path, title: str, body: str = ""):
    f = d / "LOG.md"
    if not f.exists():
        return
    stamp = now_local().strftime("%Y-%m-%d %H:%M")
    try:
        with open(f, "a", encoding="utf-8") as fh:
            fh.write(f"\n## {stamp} — {title}\n" + (body + "\n" if body else ""))
    except OSError:
        pass


def checkpoint(d: Path, sid=None, transcript_path=None) -> dict:
    """Register the session, snapshot the phase, mark the end of a finished run, log phase changes
    and budget alerts in LOG.md. Returns measure()."""
    d = Path(d)
    meta = load_meta(d)
    changed = register_session(d, meta, sid, transcript_path)
    final = is_final(read_state(d))
    if final and not meta.get("ended"):
        meta["ended"] = now_local().isoformat(timespec="seconds")
        changed = True
    elif not final and meta.pop("ended", None):  # resumed
        changed = True
    r = measure(d, meta)
    phase = r["phase"]
    snaps = meta["phases"]
    if not snaps or snaps[-1].get("phase") != phase:
        prev = snaps[-1]["phase"] if snaps else None
        snaps.append({"phase": phase, "at": now_local().isoformat(timespec="seconds"),
                      "tokens": r["tokens"] or 0, "active_s": round(r["active_s"], 1)})
        changed = True
        if prev:
            append_log(d, f"usage: {prev} → {phase}", f"Total so far: {totals_line(r)}.")
        r["phases"] = phase_table(meta, r)
    st = r["budget"]["status"]
    if st in ("WARN", "EXCEEDED") and meta.get("budget_logged") != st + (r["budget_since"] or ""):
        meta["budget_logged"] = st + (r["budget_since"] or "")
        changed = True
        append_log(d, f"BUDGET {st}", f"{budget_line(r)}. {advice(st)}")
    if changed:
        save_meta(d, meta)
    return r


# ---------- output ----------

def totals_line(r: dict) -> str:
    s = f"{fmt_dur(r['active_s'])} active"
    if r["tokens"] is not None:
        s += f" · {fmt_tok(r['tokens'])} tok"
    return s


def budget_line(r: dict) -> str:
    lim, b, w = r["limits"], r["budget"], r["window"]
    parts = []
    if lim["time_s"]:
        parts.append(f"active {fmt_dur(w['active_s'])}/{fmt_dur(lim['time_s'])} ({b['time_frac']:.0%})")
    else:
        parts.append(f"active {fmt_dur(w['active_s'])} (no time limit)")
    if lim["tokens"]:
        if w["tokens"] is None:
            parts.append(f"tokens n/a/{fmt_tok(lim['tokens'])} (no transcripts — token limit not enforceable)")
        else:
            parts.append(f"tokens {fmt_tok(w['tokens'])}/{fmt_tok(lim['tokens'])} ({b['tokens_frac']:.0%})")
    else:
        parts.append(f"tokens {fmt_tok(w['tokens'])} (no token limit)")
    return " · ".join(parts)


def advice(status: str) -> str:
    return {
        "WARN": "Wrap up: finish the current task, start no new milestone, verify what exists and write the report.",
        "EXCEEDED": "Stop at the next clean point: status PAUSED + stop_reason in STATE.md, "
                    "REPORT.md with `usage.py --markdown`, precise Next step.",
    }.get(status, "")


def check_line(r: dict) -> str:
    st = r["budget"]["status"]
    s = f"budget: {st} — {budget_line(r)}"
    if st == "EXCEEDED":
        s += f" [{r['budget']['reason']}]"
    a = advice(st)
    return s + (f" → {a}" if a else "")


def status_line(r: dict) -> str:
    b = r["budget"]["status"]
    return f"{totals_line(r)} — " + ("no budget" if b == "NONE" else f"budget {b}: {budget_line(r)}")


def oneline(r: dict) -> str:
    return f"{fmt_dur(r['active_s'])} · " + (f"{fmt_tok(r['tokens'])} tok" if r["tokens"] is not None else "tokens n/a")


def markdown(r: dict) -> str:
    out = ["## Usage", ""]
    tok = (f"{fmt_tok(r['tokens'])} (input + output + cache writes; cache reads {fmt_tok(r['cache_read'])} not counted)"
           if r["tokens"] is not None else "n/a (no transcripts in this environment)")
    out.append(f"- **Active time:** {fmt_dur(r['active_s'])} (wall clock {fmt_dur(r['wall_s'])} since start)")
    out.append(f"- **Tokens:** {tok}")
    if r["subagents"] and r["tokens"] is not None:
        sub = sum(s["tokens"] for s in r["subagents"])
        out.append(f"- **Main session vs subagents:** {fmt_tok(r['main_tokens'])} / {fmt_tok(sub)} "
                   f"({len(r['subagents'])} subagent(s))")
    if r["limits"]["time_s"] or r["limits"]["tokens"]:
        since = f" since {r['budget_since']}" if r["budget_since"] else ""
        out.append(f"- **Budget{since}:** {budget_line(r)} — {r['budget']['status']}")
    else:
        out.append("- **Budget:** no limits")
    out.append(f"- **Source:** {'Claude Code transcripts, ' + str(len(r['sessions'])) + ' session(s)' if r['source'] == 'transcripts' else 'wall clock only'}")
    if r["phases"]:
        out += ["", "| Phase | Active | Tokens |", "|---|---|---|"]
        out += [f"| {p['phase']} | {fmt_dur(p['active_s'])} | {fmt_tok(p['tokens'])} |" for p in r["phases"]]
    if r["by_model"]:
        out += ["", "| Model | Input | Output | Cache writes | Cache reads | Tokens |", "|---|---|---|---|---|---|"]
        for m, u in sorted(r["by_model"].items(), key=lambda kv: -kv[1]["tokens"]):
            out.append(f"| {m} | {fmt_tok(u['input'])} | {fmt_tok(u['output'])} | {fmt_tok(u['cache_write'])} | "
                       f"{fmt_tok(u['cache_read'])} | {fmt_tok(u['tokens'])} |")
    if r["subagents"]:
        out += ["", "| Subagent | Type | Model | Tokens | Duration |", "|---|---|---|---|---|"]
        for s in r["subagents"][:20]:
            desc = (s["description"] or s["id"]).replace("|", "/")[:60]
            out.append(f"| {desc} | {s['type'] or '-'} | {s['model']} | {fmt_tok(s['tokens'])} | {fmt_dur(s['duration_s'])} |")
        if len(r["subagents"]) > 20:
            out.append(f"| … {len(r['subagents']) - 20} more | | | | |")
    return "\n".join(out)


def human(r: dict) -> str:
    lines = [f"usage: {totals_line(r)} (wall clock {fmt_dur(r['wall_s'])} since {r['started']})"]
    if r["tokens"] is not None:
        lines.append(f"  cache reads (not counted): {fmt_tok(r['cache_read'])} · sessions: {len(r['sessions'])}")
    lines.append("  " + check_line(r))
    for p in r["phases"]:
        lines.append(f"  phase {p['phase']}: {fmt_dur(p['active_s'])} · {fmt_tok(p['tokens'])} tok")
    for m, u in sorted(r["by_model"].items(), key=lambda kv: -kv[1]["tokens"]):
        lines.append(f"  model {m}: {fmt_tok(u['tokens'])} tok (in {fmt_tok(u['input'])}, out {fmt_tok(u['output'])}, "
                     f"cache w {fmt_tok(u['cache_write'])})")
    for s in r["subagents"][:10]:
        lines.append(f"  subagent [{s['model']}] {(s['description'] or s['id'])[:60]}: {fmt_tok(s['tokens'])} tok, "
                     f"{fmt_dur(s['duration_s'])}")
    return "\n".join(lines)


def main(argv) -> int:
    sid = None
    if "--session" in argv:
        i = argv.index("--session")
        sid = argv[i + 1] if i + 1 < len(argv) else None
        argv = argv[:i] + argv[i + 2:]
    args = [a for a in argv if not a.startswith("--")]
    from status import find_state_dir  # lazy: status.py imports this module
    base = Path(args[0]) if args else Path.cwd()
    d = find_state_dir(base)
    if d is None:
        print(f"no long-run state (.longrun/STATE.md) in {base.resolve()} or above")
        return 1
    r = measure(d) if "--json" in argv else checkpoint(d, sid)
    if "--json" in argv:
        print(json.dumps(r, ensure_ascii=False, indent=2))
    elif "--check" in argv:
        print(check_line(r))
    elif "--markdown" in argv:
        print(markdown(r))
    elif "--oneline" in argv:
        print(oneline(r))
    else:
        print(human(r))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
