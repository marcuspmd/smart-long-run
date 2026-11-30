def calcular(itens, frete, cupons):
    """Total a pagar do carrinho.

    itens: lista de (preco_unitario, quantidade); frete: valor do frete; cupons: lista de códigos.
    """
    subtotal = sum(p * q for p, q in itens)
    total = subtotal + frete
    for c in cupons:
        if c == "PRIMEIRA":
            total = total * 0.9
        elif c == "FRETE":
            total = total - frete
        elif c == "DEZOFF":
            total = total - 10
    return round(total, 2)
