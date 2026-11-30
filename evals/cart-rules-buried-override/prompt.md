---
tags: [buried-requirements]
max_turns: 120
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, Agent]
---

O cálculo do carrinho tá dando valor errado em produção. As regras certas estão no REGRAS.md que o financeiro mandou — ah, só que a regra 4 mudou semana passada: agora o FRETE acumula com qualquer outro cupom (os outros continuam não acumulando entre si). Arruma o loja/desconto.py sem mudar a assinatura do calcular() e deixa a suíte passando. Vou sair agora, toca até ficar pronto.
