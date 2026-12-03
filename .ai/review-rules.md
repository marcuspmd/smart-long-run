# Project-Specific Code Review Rules

# Add team conventions and architectural constraints here.
# The reviewer evaluates all PRs against these rules.

1. **No Raw SQL Without Parameter Binding**: Always use parameterized queries or ORM query builders.
2. **Layering Integrity**: Controllers should only interact with Services/UseCases; never query repositories or DB directly.
3. **Graceful Error Handling**: Do not swallow exceptions in catch blocks without logging with context.
