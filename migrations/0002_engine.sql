-- All amounts in cents, reference prices in 1/10,000 USD, quantities in
-- 1/100,000,000 asset units. Engine timestamps are Unix milliseconds.
CREATE TABLE portfolios (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  cash_cents INTEGER NOT NULL DEFAULT 1000000 CHECK (cash_cents BETWEEN 0 AND 9007199254740991),
  realized_cents INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
) STRICT;

CREATE TABLE asset_holdings (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  quantity_atoms INTEGER NOT NULL CHECK (quantity_atoms BETWEEN 0 AND 9007199254740991),
  cost_cents INTEGER NOT NULL CHECK (cost_cents BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (user_id, symbol)
) STRICT;

CREATE TABLE watchlists (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  PRIMARY KEY (user_id, symbol)
) STRICT;

CREATE TABLE order_quotes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('buy','sell')),
  price_ticks INTEGER NOT NULL CHECK (price_ticks > 0),
  quantity_atoms INTEGER NOT NULL CHECK (quantity_atoms BETWEEN 1 AND 9007199254740991),
  amount_cents INTEGER NOT NULL CHECK (amount_cents BETWEEN 1 AND 100000000),
  fee_cents INTEGER NOT NULL CHECK (fee_cents = (amount_cents + 999) / 1000),
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX quotes_expiry ON order_quotes(expires_at);
CREATE INDEX quotes_owner ON order_quotes(user_id);

-- Only immediate market fills are supported. The quote ID is a single-use
-- idempotency key. An executed order doubles as its immutable trade record.
CREATE TABLE demo_orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('buy','sell')),
  price_ticks INTEGER NOT NULL CHECK (price_ticks > 0),
  quantity_atoms INTEGER NOT NULL CHECK (quantity_atoms > 0),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  fee_cents INTEGER NOT NULL CHECK (fee_cents = (amount_cents + 999) / 1000),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL CHECK (created_at < expires_at),
  released_cents INTEGER NOT NULL CHECK (released_cents >= 0),
  cash_delta INTEGER GENERATED ALWAYS AS
    (CASE side WHEN 'buy' THEN -amount_cents ELSE amount_cents END - fee_cents) STORED,
  realized_delta INTEGER GENERATED ALWAYS AS
    (CASE side WHEN 'buy' THEN 0 ELSE cash_delta - released_cents END) STORED
) STRICT;
CREATE INDEX orders_owner ON demo_orders(user_id);

-- Snapshot after each movement allows bounded, indexed time-series reads even
-- for long-lived accounts. This includes the opening grant as a ledger entry.
CREATE TABLE trade_ledger (
  id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_id TEXT UNIQUE REFERENCES demo_orders(id) ON DELETE CASCADE,
  cash_delta INTEGER NOT NULL,
  cash_after INTEGER NOT NULL CHECK (cash_after >= 0),
  realized_delta INTEGER NOT NULL,
  positions TEXT NOT NULL CHECK (json_valid(positions)),
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX ledger_series ON trade_ledger(user_id, created_at DESC, id DESC);

CREATE TRIGGER open_portfolio AFTER INSERT ON portfolios BEGIN
  INSERT INTO trade_ledger (user_id, cash_delta, cash_after, realized_delta, positions, created_at)
    VALUES (NEW.user_id, NEW.cash_cents, NEW.cash_cents, 0, '{}', NEW.created_at);
  INSERT INTO watchlists (user_id, symbol) VALUES
    (NEW.user_id, 'TON'), (NEW.user_id, 'BTC'), (NEW.user_id, 'ETH'),
    (NEW.user_id, 'SOL'), (NEW.user_id, 'BNB');
END;

CREATE TRIGGER initialize_portfolio AFTER INSERT ON users BEGIN
  INSERT INTO portfolios (user_id) VALUES (NEW.id);
END;
INSERT INTO portfolios (user_id) SELECT id FROM users;

-- One conditional INSERT into demo_orders commits or rolls back this entire
-- operation, including the optional notification. Never issue a BEGIN in D1.
CREATE TRIGGER settle_order AFTER INSERT ON demo_orders BEGIN
  UPDATE portfolios SET
    cash_cents = cash_cents + NEW.cash_delta,
    realized_cents = realized_cents + NEW.realized_delta
  WHERE user_id = NEW.user_id;

  INSERT INTO asset_holdings (user_id, symbol, quantity_atoms, cost_cents)
    SELECT NEW.user_id, NEW.symbol, NEW.quantity_atoms, -NEW.cash_delta
    WHERE NEW.side = 'buy'
    ON CONFLICT(user_id, symbol) DO UPDATE SET
      quantity_atoms = quantity_atoms + excluded.quantity_atoms,
      cost_cents = cost_cents + excluded.cost_cents;

  UPDATE asset_holdings SET
    quantity_atoms = quantity_atoms - NEW.quantity_atoms,
    cost_cents = cost_cents - NEW.released_cents
  WHERE NEW.side = 'sell' AND user_id = NEW.user_id AND symbol = NEW.symbol;

  DELETE FROM asset_holdings
    WHERE user_id = NEW.user_id AND symbol = NEW.symbol AND quantity_atoms = 0;

  INSERT INTO trade_ledger
    (user_id, order_id, cash_delta, cash_after, realized_delta, positions, created_at)
    SELECT NEW.user_id, NEW.id, NEW.cash_delta, cash_cents, NEW.realized_delta,
      (SELECT json_group_object(symbol, quantity_atoms) FROM asset_holdings WHERE user_id = NEW.user_id),
      NEW.created_at
    FROM portfolios WHERE user_id = NEW.user_id;

  INSERT INTO notifications (user_id, kind, title, body)
    SELECT NEW.user_id, 'trade',
      NEW.symbol || CASE NEW.side WHEN 'buy' THEN ' buy' ELSE ' sell' END || ' filled',
      printf('Demo order of $%d.%02d, including a $%d.%02d fee.',
        abs(NEW.cash_delta) / 100, abs(NEW.cash_delta) % 100,
        NEW.fee_cents / 100, NEW.fee_cents % 100)
    FROM user_preferences WHERE user_id = NEW.user_id AND trade_alerts = 1;

  DELETE FROM order_quotes WHERE id = NEW.id AND user_id = NEW.user_id;
END;
