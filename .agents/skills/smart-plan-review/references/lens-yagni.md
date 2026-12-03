# Lens: Minimalist / YAGNI (Scope Deflation)

The Minimalist / YAGNI lens is the **core quality gate** that prevents over-engineering, scope inflation, and premature generalization. Its explicit mission is to **dismantle the plan through radical simplification** and present a minimal viable alternative.

---

## The YAGNI Mindset

Every line of code not written is:
- A line of code that cannot harbor bugs.
- A line of code that requires no automated tests.
- A line of code that does not consume context in future AI prompts.
- A line of code that future engineers never have to refactor.

Software development has a natural bias toward addition. The Minimalist lens counteracts this bias with systematic subtraction.

---

## Investigative Methodology (Step-by-Step)

### Step 1: Pinpoint the Point of Divergence
Ask: *What is the single function, handler, or line where the system's current behavior deviates from what the user requested?*
- Start directly at that exact divergence point.
- Expand outward only as far as strictly necessary to satisfy the test.
- Reject plans that begin by redesigning the foundational layer when modifying a local calculation was all that was needed.

### Step 2: Artifact-by-Artifact Elimination
List every proposed artifact:
- Tables, columns, migrations (R3)
- Interfaces, ports, core domain entities (R2)
- New services, handlers, endpoints (R1)
- Configuration flags, toggles (R1)

For each artifact, perform a thought experiment:
> *"If this artifact is deleted from the plan, which explicit requirement in the user request is unfulfilled?"*

If no explicit requirement is violated, the artifact is unrequested scope and must be flagged with **`[BLOCKER]`**.

### Step 3: Persistent Data Skepticism
Database migrations are expensive, irreversible, and slow down future iteration.
- Can this data be derived on-the-fly from existing fields?
- Does this data already exist in a third-party token, session payload, or related entity?
- Is this data truly business-critical to store permanently, or is it ephemeral logging/debug information?

### Step 4: Configuration Toggle Skepticism
Every configuration toggle doubles the permutation space for testing and debugging:
- Does the business have two distinct operating modes *in production today*?
- If the toggle will only ever have one value set in production for the foreseeable future, hardcode the constant or logic locally.

### Step 5: Duplicate Detection
Often, plans introduce a new abstraction because the author was unaware that an existing module already provides the capability under a slightly different name.
- Use `scripts/verify-plan-evidence.sh` to check for existing symbols.
- Search the repository for similar domain terminology before writing new classes.

---

## Constructing the Minimal Alternative Plan

When a `BLOCKER` is raised on scope grounds, the reviewer **must provide a concrete minimal alternative plan**.

Requirements for the Minimal Alternative Plan:
1. **Concrete files**: Must reference real, existing repository files.
2. **Identical outcomes**: Must deliver the exact business outcome requested.
3. **Explicit omissions**: Must explain what was cut and why omitting it is safe.
4. **Blast radius comparison**: Must quantify the reduction (e.g., from `1×R3 + 2×R2` down to `2×R1`).

