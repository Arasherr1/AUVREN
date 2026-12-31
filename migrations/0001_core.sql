-- User ids are random, never client-selected. Monetary data lives in 0002_engine.
CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  telegram_id TEXT UNIQUE,
  name TEXT NOT NULL DEFAULT 'Demo trader',
  username TEXT,
  photo_url TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TABLE sessions (
  digest TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  launch_hash TEXT,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);

-- Intentionally no user relation. Deleting a profile must never reactivate a launch.
CREATE TABLE consumed_launches (
  digest TEXT PRIMARY KEY NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX launches_expiry ON consumed_launches(expires_at);

CREATE TABLE request_limits (
  bucket TEXT PRIMARY KEY NOT NULL,
  minute INTEGER NOT NULL,
  requests INTEGER NOT NULL
) STRICT;
CREATE INDEX request_limits_time ON request_limits(minute);

CREATE TABLE user_preferences (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  language TEXT NOT NULL DEFAULT 'en-US' CHECK(language IN ('en-US','en-GB')),
  trade_alerts INTEGER NOT NULL DEFAULT 1 CHECK(trade_alerts IN (0,1)),
  reward_alerts INTEGER NOT NULL DEFAULT 1 CHECK(reward_alerts IN (0,1)),
  haptics INTEGER NOT NULL DEFAULT 1 CHECK(haptics IN (0,1))
) STRICT;

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('trade','reward','auv','system')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  read_at INTEGER
) STRICT;
CREATE INDEX notices_by_user ON notifications(user_id,id DESC);
CREATE INDEX notices_unread ON notifications(user_id) WHERE read_at IS NULL;

CREATE TRIGGER initialize_account AFTER INSERT ON users BEGIN
  INSERT INTO user_preferences(user_id) VALUES(NEW.id);
  INSERT INTO notifications(user_id, kind, title, body) VALUES
    (NEW.id, 'system', 'Welcome to AUVREN', 'Explore the markets with simulated funds. All prices and orders are for practice.');
END;

-- A credit entry is itself the claim receipt. A unique key also serializes unlocks.
CREATE TABLE auv_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item TEXT NOT NULL,
  title TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(
    (item = 'deep-dive' AND amount = -15) OR
    (item IN ('practice','diversification','volatility') AND amount IN (5,10,15))
  ),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(user_id, item)
) STRICT;

CREATE TRIGGER guard_credit_spend BEFORE INSERT ON auv_ledger
WHEN NEW.amount < 0 AND COALESCE((SELECT SUM(amount) FROM auv_ledger WHERE user_id=NEW.user_id),0) < -NEW.amount
BEGIN
  SELECT RAISE(ABORT, 'insufficient AUV');
END;

CREATE TRIGGER credit_notification AFTER INSERT ON auv_ledger BEGIN
  INSERT INTO notifications(user_id,kind,title,body)
    SELECT NEW.user_id, CASE WHEN NEW.amount > 0 THEN 'reward' ELSE 'auv' END,
      CASE WHEN NEW.amount > 0 THEN 'Lesson completed' ELSE 'Deep dive unlocked' END,
      NEW.title || ' · ' || printf('%+d AUV', NEW.amount)
    FROM user_preferences WHERE user_id=NEW.user_id AND reward_alerts=1;
END;

CREATE TABLE ai_conversations (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  symbol TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,id)
) STRICT;
CREATE INDEX recent_chats ON ai_conversations(user_id,updated_at DESC);

-- Each exchange has one immutable question and answer, kept together for ordering.
CREATE TABLE ai_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('rules','ai')),
  created_at INTEGER NOT NULL,
  FOREIGN KEY(user_id,conversation_id) REFERENCES ai_conversations(user_id,id) ON DELETE CASCADE
) STRICT;
CREATE INDEX recent_messages ON ai_messages(user_id, conversation_id, id DESC);

-- Persist reservations before inference. History deletion cannot reset usage.
CREATE TABLE ai_requests (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  complete INTEGER NOT NULL DEFAULT 0 CHECK(complete IN (0,1)),
  day INTEGER NOT NULL,
  inference INTEGER NOT NULL CHECK(inference IN (0,1)),
  PRIMARY KEY(user_id,request_id)
) STRICT;
CREATE INDEX ai_user_usage ON ai_requests(user_id,day);
CREATE INDEX ai_retention ON ai_requests(day);

CREATE TABLE ai_budget (
  day INTEGER PRIMARY KEY,
  used INTEGER NOT NULL DEFAULT 0 CHECK(used BETWEEN 0 AND 500),
  disabled INTEGER NOT NULL DEFAULT 0 CHECK(disabled IN (0,1))
) STRICT;

CREATE TRIGGER debit_model_budget AFTER INSERT ON ai_requests WHEN NEW.inference=1 BEGIN
  INSERT INTO ai_budget(day,used) VALUES(NEW.day,1)
  ON CONFLICT(day) DO UPDATE SET used=used+1;
END;
