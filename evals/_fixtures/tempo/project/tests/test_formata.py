import unittest

from tempo.formata import formata_duracao


class FormataDuracaoTest(unittest.TestCase):
    def test_combinadas(self):
        self.assertEqual(formata_duracao(5400), "1h30m")
        self.assertEqual(formata_duracao(5415), "1h30m15s")

    def test_omite_unidades_zeradas(self):
        self.assertEqual(formata_duracao(7200), "2h")
        self.assertEqual(formata_duracao(3605), "1h5s")
        self.assertEqual(formata_duracao(59), "59s")

    def test_zero(self):
        self.assertEqual(formata_duracao(0), "0s")

    def test_negativo_e_tipo_errado(self):
        for valor in [-1, 1.5, "90", None, True]:
            with self.assertRaises(ValueError, msg=repr(valor)):
                formata_duracao(valor)


if __name__ == "__main__":
    unittest.main()
