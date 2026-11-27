---
tags: [long-run]
max_turns: 120
timeout_seconds: 2400
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, Agent]
---

quero isso como um long run, sem me perguntar nada, vou estar fora: no pacote `unidades` (só biblioteca padrão, testes com unittest em tests/), faz três conversores, cada um no seu módulo e com o seu arquivo de teste: `unidades/temperatura.py` com `c_para_f` e `f_para_c`; `unidades/distancia.py` com `km_para_mi` e `mi_para_km` (1 mi = 1.609344 km); `unidades/massa.py` com `kg_para_lb` e `lb_para_kg` (1 lb = 0.45359237 kg). Valor que não é número levanta TypeError; temperatura abaixo do zero absoluto levanta ValueError. Depois uma CLI usando os três: `python3 -m unidades 10 km mi` imprime o resultado com 2 casas (`6.21`), e unidade desconhecida sai com código 2 e mensagem no stderr. Toca até o fim.

Input files: unidades/, tests/
