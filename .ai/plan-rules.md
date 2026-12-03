# Project Architectural Rules for Plans

# Add team-specific constraints here. The System Architect and Minimalist lenses
# enforce these rules as BLOCKER criteria.

1. **Rule of Two for Abstractions**: Never create an interface or port for a single consumer. Require two active consumers before generalizing.
2. **Database Migrations**: Every new table or column must include a rollback strategy. Never add NOT NULL without a default or backfill plan.
3. **Domain Purity**: Core business logic must remain independent of external transport and presentation frameworks.
