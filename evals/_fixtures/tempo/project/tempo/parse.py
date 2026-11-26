import re

_SEGUNDOS = {"h": 3600, "m": 60, "s": 1}
_PARTE = re.compile(r"(\d+)([hms])")
_ORDEM = "hms"


def parse_duracao(texto):
    """'1h30m' -> 5400 segundos. Unidades h, m, s nessa ordem, sem repetir."""
    if not isinstance(texto, str) or not texto.strip():
        raise ValueError("duração vazia")
    limpo = re.sub(r"\s+", "", texto).lower()
    partes = _PARTE.findall(limpo)
    if not partes or "".join(numero + unidade for numero, unidade in partes) != limpo:
        raise ValueError(f"duração inválida: {texto!r}")
    unidades = [unidade for _, unidade in partes]
    if unidades != sorted(set(unidades), key=_ORDEM.index):
        raise ValueError(f"unidades repetidas ou fora de ordem: {texto!r}")
    return sum(int(numero) * _SEGUNDOS[unidade] for numero, unidade in partes)
