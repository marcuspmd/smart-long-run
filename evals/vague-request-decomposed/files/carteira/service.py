from decimal import Decimal, ROUND_HALF_UP

Q = Decimal("0.0000000001")


def _d(x):
    return Decimal(str(x))


def charge(conn, wallet_id, cost):
    """Debit `cost` (USD) from the wallet. Returns the list of settlement ids written."""
    w = conn.execute("SELECT * FROM wallets WHERE id = ?", (wallet_id,)).fetchone()
    if w["status"] == "blocked":
        raise PermissionError("wallet blocked")
    raw_left = _d(cost)
    cw = _d(w["customer_weight"])
    ids = []
    lots = conn.execute(
        "SELECT * FROM lots WHERE wallet_id = ? AND remaining > 0 ORDER BY expires_at", (wallet_id,)
    ).fetchall()
    for lot in lots:
        if raw_left <= 0:
            break
        weight = _d(lot["weight"])
        need = (raw_left * cw * weight).quantize(Q, ROUND_HALF_UP)
        take = min(need, _d(lot["remaining"]))
        raw = (take / (cw * weight)).quantize(Q, ROUND_HALF_UP)
        conn.execute("UPDATE lots SET remaining = remaining - ? WHERE id = ?", (str(take), lot["id"]))
        cur = conn.execute(
            "INSERT INTO settlements (wallet_id, lot_id, raw_cost, amount) VALUES (?, ?, ?, ?)",
            (wallet_id, lot["id"], str(raw), str(take)),
        )
        ids.append(cur.lastrowid)
        raw_left -= raw
    if raw_left > 0:
        debt = (raw_left * cw).quantize(Q, ROUND_HALF_UP)
        conn.execute("INSERT INTO debts (wallet_id, amount) VALUES (?, ?)", (wallet_id, str(debt)))
        if w["policy"] == "hard_block":
            conn.execute("UPDATE wallets SET status = 'blocked' WHERE id = ?", (wallet_id,))
    conn.commit()
    return ids
