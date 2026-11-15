import os
import tempfile
import unittest
from decimal import Decimal

from folha import parse_valor, ler_folha, total_por_matricula


def _arquivo(conteudo, bom=False):
    fd, caminho = tempfile.mkstemp(suffix=".csv")
    with os.fdopen(fd, "w", encoding="utf-8-sig" if bom else "utf-8", newline="") as f:
        f.write(conteudo)
    return caminho


class TestParseValor(unittest.TestCase):
    def test_simples(self):
        self.assertEqual(parse_valor("150,00"), Decimal("150.00"))

    def test_milhar(self):
        self.assertEqual(parse_valor("1.234,56"), Decimal("1234.56"))

    def test_negativo_entre_parenteses(self):
        self.assertEqual(parse_valor("(150,00)"), Decimal("-150.00"))

    def test_espacos(self):
        self.assertEqual(parse_valor(" 10,5 "), Decimal("10.5"))


class TestLerFolha(unittest.TestCase):
    def test_nome_com_ponto_e_virgula_entre_aspas(self):
        c = _arquivo('matricula;nome;rubrica;valor\n001;"Silva; João";SALARIO;1.000,00\n')
        r = ler_folha(c)
        self.assertEqual(len(r), 1)
        self.assertEqual(r[0]["nome"], "Silva; João")
        self.assertEqual(r[0]["valor"], Decimal("1000.00"))

    def test_arquivo_com_bom(self):
        c = _arquivo("matricula;nome;rubrica;valor\n002;Ana;SALARIO;500,00\n", bom=True)
        r = ler_folha(c)
        self.assertEqual(r[0]["matricula"], "002")

    def test_ignora_linhas_vazias(self):
        c = _arquivo("matricula;nome;rubrica;valor\n003;Bia;SALARIO;10,00\n\n\n")
        self.assertEqual(len(ler_folha(c)), 1)


class TestTotal(unittest.TestCase):
    def test_soma_exata(self):
        linhas = "".join(f"004;Caio;R{i};0,10\n" for i in range(10))
        c = _arquivo("matricula;nome;rubrica;valor\n" + linhas)
        self.assertEqual(total_por_matricula(c), {"004": Decimal("1.00")})

    def test_desconto_negativo(self):
        c = _arquivo(
            "matricula;nome;rubrica;valor\n"
            "005;Duda;SALARIO;3.000,00\n"
            "005;Duda;CONSIGNADO;(450,75)\n"
            "006;Edu;SALARIO;2.000,00\n"
        )
        self.assertEqual(
            total_por_matricula(c),
            {"005": Decimal("2549.25"), "006": Decimal("2000.00")},
        )


if __name__ == "__main__":
    unittest.main()
