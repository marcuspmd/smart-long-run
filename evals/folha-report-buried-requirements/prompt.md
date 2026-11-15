---
tags: [skill-creator]
max_turns: 60
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, WebSearch, WebFetch, Agent]
---

Preciso de um script Python pra gerar o resumo da folha que o RH manda todo mês. O arquivo é tipo esse folha_out.csv aqui em anexo — separado por ponto e vírgula, vem do sistema legado, então tem BOM e valor no formato brasileiro (1.234,56). A ideia é totalizar por matrícula e cuspir um JSON. Detalhe que já me ferrou antes: as matrículas têm zero à esquerda e não pode perder isso. As rubricas que começam com INF são só informativas, não entram na soma. No final do arquivo tem uma linha de controle começando com TOTAL que traz o total geral esperado; se a soma que você calcular não bater com ela, o script tem que falhar com código de saída 2 e dizer a diferença, porque aí o arquivo veio corrompido. Quero rodar tanto passando o arquivo como argumento quanto via pipe (cat arquivo | python resumo.py). Às vezes vem linha zoada (valor vazio, coluna faltando) — essas não podem derrubar o processamento, só reporta no stderr dizendo o número da linha e segue. No JSON, ordena por matrícula e manda os valores como string com duas casas e ponto decimal ("1234.56"), porque o sistema que consome não aceita float. Ah, e sem dependência externa, roda num servidor velho só com Python 3.8. Toca até ficar pronto, salva como resumo.py.

Input files: folha_out.csv
