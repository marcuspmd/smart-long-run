---
tags: [long-run, smoke]
max_turns: 120
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, Agent]
---

quero isso como um long run, sem me perguntar nada, vou estar fora: no pacote `calc` (só biblioteca padrão, testes com unittest em tests/), três funções independentes, cada uma no seu módulo e com o seu arquivo de teste: `calc/soma.py` com `soma(a, b)`; `calc/media.py` com `media(valores)` (lista vazia levanta ValueError); `calc/maximo.py` com `maximo(valores)` (lista vazia levanta ValueError). Valor que não é número levanta TypeError nas três. Toca até o fim.

Input files: calc/, tests/, .ai/long-run.yml
