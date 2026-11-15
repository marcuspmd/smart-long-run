"""Sistema Price (parcelas fixas)."""
from decimal import Decimal, ROUND_HALF_UP

CENTAVO = Decimal("0.01")


def _d(x):
    return x if isinstance(x, Decimal) else Decimal(str(x))


def parcela_price(valor, taxa, prazo):
    valor, taxa = _d(valor), _d(taxa)
    if taxa == 0:
        return (valor / prazo).quantize(CENTAVO, ROUND_HALF_UP)
    fator = (1 + taxa) ** prazo
    return (valor * taxa * fator / (fator - 1)).quantize(CENTAVO, ROUND_HALF_UP)


def tabela_price(valor, taxa, prazo):
    """Lista de dicts: mes, parcela, juros, amortizacao, saldo."""
    valor, taxa = _d(valor), _d(taxa)
    p = parcela_price(valor, taxa, prazo)
    saldo = valor
    linhas = []
    for mes in range(1, prazo + 1):
        juros = (saldo * taxa).quantize(CENTAVO, ROUND_HALF_UP)
        amort = p - juros
        saldo = saldo - amort
        linhas.append({"mes": mes, "parcela": p, "juros": juros,
                       "amortizacao": amort, "saldo": saldo})
    return linhas
