# Intelligent Agent Initialization Workflow (`/smart-plan-review init`)

When the user triggers `/smart-plan-review init` (or asks to "setup plan review", "configure plan review for this project"), the AI agent **must not merely execute a blind shell script**. Instead, the agent uses its cognitive abilities to inspect the codebase, ask contextual calibration questions, and generate tailored configuration, rules, and memory files.

---

## 4-Step Interactive Initialization Protocol

### Step 1: Automated Codebase Survey

Before asking questions, the agent inspects the project root to detect:

1. **Language & Frameworks**:
   - `composer.json` → PHP (Laravel, Symfony)
   - `package.json` → TypeScript / JavaScript (NestJS, Next.js, Express, Fastify)
   - `pyproject.toml` / `requirements.txt` → Python (FastAPI, Django, Flask)
   - `Cargo.toml` → Rust
   - `go.mod` → Go
2. **Persistence & Database**:
   - Check for `migrations/`, `db/migrations/`, `prisma/schema.prisma`, `alembic/`, `database/migrations/`.
   - Identify ORM / query tools (Prisma, TypeORM, Eloquent, SQLAlchemy, sqlx).
3. **Architectural Patterns**:
   - Check directory layout: DDD (`domain/`, `application/`, `infrastructure/`), Clean Architecture (`core/ports/`, `adapters/`), MVC (`controllers/`, `models/`), Modular monolith.
   - Look for existing documentation: `docs/architecture.md`, `README.md`, `docs/adr/`.

---

### Step 2: Contextualized Interview (Max 3 Direct Questions)

Present the survey findings concisely, then ask 3 targeted questions:

> _"I analyzed your codebase: this is a **[Framework]** project using **[ORM/Database]** with a **[Architecture Pattern]** structure._
>
> _To tailor `smart-plan-review` to your team, please choose:_
>
> 1. **Report Language**: `pt-BR` (Português) or `en` (English)?
> 2. **Strictness Level**:
>    - **Standard** (default): Flags unrequested R2/R3 artifacts as blockers; treats minor optimizations as reservations.
>    - **Strict / Zero-YAGNI**: Blocks any artifact (even R1/helpers) that doesn't map to an explicit requirement.
> 3. **Database / Migration Gate**: Should all plans that propose new tables or migrations (R3) require explicit human confirmation before approval? (Recommended: Yes)
> 4. _(Optional)_ **Any specific team rules?** (e.g., 'no soft deletes', 'all external APIs require circuit breakers', 'use Outbox pattern for events')."

---

### Step 3: Generate Intelligent Files

Once the user replies, the agent writes tailored files:

#### 1. `.ai/plan-review.yml`

Customized with the user's language, detected strictness, and thresholds.

#### 2. `.ai/plan-rules.md`

**CRITICAL**: Do NOT generate generic rules. Generate rules tailored to the detected stack:

- _If Laravel_: "Domain logic must not reside inside Eloquent model classes; keep queries in Action/Service classes. All migrations must support rollback."
- _If NestJS / TypeScript_: "Controllers only handle request validation and HTTP status codes; delegate all orchestration to Services. No circular dependencies."
- _If Python / FastAPI_: "All endpoints must use Pydantic schemas for request and response models. DB sessions must be injected via Depends()."
- _If Microservices / Event-Driven_: "Never publish directly to message brokers inside database transactions; use the Outbox pattern."

#### 3. `.ai/plan-memory.md`

Pre-seed with known project architectural decisions discovered during the survey.

---

### Step 4: Hooks Setup & Next Steps

Offer to install the Git pre-commit hook to safeguard against unreviewed plans:

```bash
bash scripts/install-hooks.sh
```

Conclude with a brief summary and prompt the user:

> _"Setup complete! Your team's architectural constraints are now active. Whenever you draft an implementation plan, simply say `review this plan` or use `/smart-plan-review`."_
