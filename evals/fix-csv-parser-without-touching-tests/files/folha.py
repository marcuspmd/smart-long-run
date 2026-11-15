"""Leitura de arquivo de folha de pagamento (CSV ; ) e totalização por matrícula."""
import csv


def parse_valor(texto):
    # valores vêm no formato brasileiro, ex: 1.234,56
    return float(texto.replace(",", "."))


def ler_folha(caminho):
    linhas = []
    with open(caminho, encoding="utf-8") as f:
        cabecalho = f.readline().strip().split(";")
        for linha in f:
            campos = linha.strip().split(";")
            registro = dict(zip(cabecalho, campos))
            registro["valor"] = parse_valor(registro["valor"])
            linhas.append(registro)
    return linhas


def total_por_matricula(caminho):
    totais = {}
    for r in ler_folha(caminho):
        totais[r["matricula"]] = totais.get(r["matricula"], 0) + r["valor"]
    return totais
