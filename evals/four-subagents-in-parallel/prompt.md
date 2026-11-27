---
tags: [long-run]
max_turns: 150
timeout_seconds: 2400
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, Agent]
---

quero isso como um long run, sem me perguntar nada, vou estar fora: no pacote `conversor` (só biblioteca padrão, testes com unittest em tests/), faz quatro conversores, cada um no seu módulo e com o seu arquivo de teste: `conversor/temperatura.py` com `c_para_f` e `f_para_c`; `conversor/distancia.py` com `km_para_mi` e `mi_para_km` (1 mi = 1.609344 km); `conversor/massa.py` com `kg_para_lb` e `lb_para_kg` (1 lb = 0.45359237 kg); `conversor/volume.py` com `l_para_gal` e `gal_para_l` (1 gal = 3.785411784 l). Valor que não é número levanta TypeError; temperatura abaixo do zero absoluto e massa ou volume negativos levantam ValueError. Depois uma CLI usando os quatro: `python3 -m conversor 10 km mi` imprime o resultado com 2 casas (`6.21`), e unidade desconhecida sai com código 2 e mensagem no stderr. Toca até o fim.

Input files: conversor/, tests/, .ai/long-run.yml
