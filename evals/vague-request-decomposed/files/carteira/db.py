import sqlite3

SCHEMA = """
CREATE TABLE IF NOT EXISTS wallets (
  id INTEGER PRIMARY KEY, customer_weight NUMERIC NOT NULL DEFAULT 1,
  policy TEXT NOT NULL DEFAULT 'hard_block', status TEXT NOT NULL DEFAULT 'active');
CREATE TABLE IF NOT EXISTS lots (
  id INTEGER PRIMARY KEY, wallet_id INTEGER NOT NULL REFERENCES wallets(id),
  amount NUMERIC NOT NULL, remaining NUMERIC NOT NULL, weight NUMERIC NOT NULL DEFAULT 1,
  expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settlements (
  id INTEGER PRIMARY KEY, wallet_id INTEGER NOT NULL, lot_id INTEGER,
  raw_cost NUMERIC NOT NULL, amount NUMERIC NOT NULL);
CREATE TABLE IF NOT EXISTS debts (
  id INTEGER PRIMARY KEY, wallet_id INTEGER NOT NULL, amount NUMERIC NOT NULL);
"""


def connect(path=":memory:"):
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA)
    return conn
