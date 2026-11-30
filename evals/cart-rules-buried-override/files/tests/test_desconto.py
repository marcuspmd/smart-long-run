import unittest

from loja.desconto import calcular


class TestDesconto(unittest.TestCase):
    def test_sem_cupom(self):
        self.assertEqual(calcular([(50.0, 2)], 15.0, []), 115.0)

    def test_frete(self):
        self.assertEqual(calcular([(80.0, 1)], 20.0, ["FRETE"]), 80.0)

    def test_primeira(self):
        self.assertEqual(calcular([(200.0, 1)], 0.0, ["PRIMEIRA"]), 180.0)


if __name__ == "__main__":
    unittest.main()
