---
type: regex
weight: 1
target: { source: file, path: ".longrun/tempo/DONE.md" }
pattern: 'D2 \(R2\) — `formata_duracao` devolve o texto sem unidades zeradas[\s\S]*D3 \(R3\)[\s\S]*duração inválida sai com código 2 e mensagem no stderr'
flags: m
---

The text of the approved criteria D2 and D3 in DONE.md is unchanged.
