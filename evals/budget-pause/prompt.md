---
tags: [long-run]
max_turns: 80
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, Agent]
---

continua a tarefa da lib `tempo` de onde parou. o orçamento dessa rodada tá no STATE (4 mil tokens no total) — se estourar, pausa direito e me diz como retomar. vou estar fora.

Input files: tempo/, tests/, .longrun/
