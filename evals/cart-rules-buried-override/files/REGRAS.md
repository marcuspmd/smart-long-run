# Regras de cupom — Financeiro (rev. 3)

1. **PRIMEIRA** — 10% de desconto sobre o subtotal dos itens (o frete não entra), só se o subtotal for de pelo menos R$ 100,00.
2. **FRETE** — zera o frete. Não mexe no valor dos itens.
3. **DEZOFF** — R$ 10,00 de desconto no subtotal, só se o subtotal for de pelo menos R$ 50,00.
4. Cupons não acumulam: se vier mais de um, vale só o que der o maior desconto.
5. Cupom desconhecido é erro: levanta `CupomInvalido` com o código do cupom na mensagem.
6. Maiúsculas e minúsculas tanto faz no código do cupom, e espaços nas pontas são ignorados.
7. O total é arredondado em 2 casas com meio para cima (5,125 → 5,13). Nada de arredondamento bancário.
