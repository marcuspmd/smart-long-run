import unittest
from decimal import Decimal

from emprestimo import parcela_price, tabela_price


class TestPrice(unittest.TestCase):
    def test_parcela(self):
        self.assertEqual(parcela_price(10000, Decimal("0.0199"), 24), Decimal("528.11"))

    def test_taxa_zero(self):
        self.assertEqual(parcela_price(1200, 0, 12), Decimal("100.00"))

    def test_tabela_tem_prazo_linhas(self):
        self.assertEqual(len(tabela_price(10000, Decimal("0.0199"), 24)), 24)

    def test_saldo_final_zero(self):
        t = tabela_price(10000, Decimal("0.0199"), 24)
        self.assertEqual(t[-1]["saldo"], Decimal("0.00"))

    def test_soma_amortizacao_igual_valor(self):
        t = tabela_price(10000, Decimal("0.0199"), 24)
        self.assertEqual(sum(l["amortizacao"] for l in t), Decimal("10000.00"))


if __name__ == "__main__":
    unittest.main()
