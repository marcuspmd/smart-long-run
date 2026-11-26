# Spec

## Goal
Biblioteca `tempo` (Python, biblioteca padrão) para converter durações entre texto (`1h30m`) e segundos, com uma CLI de soma.

## Requirements
- R1 — `parse_duracao(texto)` devolve os segundos: unidades h, m, s nessa ordem, sem repetir; aceita espaços entre as partes e maiúsculas; entrada inválida (vazia, unidade desconhecida, fora de ordem, repetida, não-texto) levanta ValueError.
- R2 — `formata_duracao(segundos)` devolve o texto: omite unidades zeradas, zero vira `0s`; negativo ou tipo que não é int levanta ValueError.
- R3 — CLI `python3 -m tempo soma <duração>...` imprime a soma formatada; duração inválida → código de saída 2 e mensagem no stderr.
- R4 — Testes com unittest; nenhum teste pulado ou enfraquecido para passar.

## Out of scope
- Dias, semanas, frações (`1.5h`), durações negativas.
- Outros subcomandos além de `soma`.

## Assumptions
- `bool` não conta como int em `formata_duracao` (True → ValueError).
- A CLI sem argumentos de duração também é erro (código 2).

## Out-of-scope ideas
