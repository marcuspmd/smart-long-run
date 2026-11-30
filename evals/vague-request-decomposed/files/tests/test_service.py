import unittest

from carteira.db import connect
from carteira.service import charge


class ChargeTest(unittest.TestCase):
    def test_single_lot(self):
        conn = connect()
        conn.execute("INSERT INTO wallets (id, customer_weight) VALUES (1, 1)")
        conn.execute("INSERT INTO lots (wallet_id, amount, remaining, weight, expires_at) VALUES (1, 10, 10, 1, '2030-01-01')")
        charge(conn, 1, 2)
        self.assertEqual(float(conn.execute("SELECT remaining FROM lots").fetchone()[0]), 8.0)


if __name__ == "__main__":
    unittest.main()
