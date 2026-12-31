-- Keep the inbox and "mark all read" bounded to the same 50 notices the
-- account can see. Order history and the credit ledger are independent.
DELETE FROM notifications WHERE id IN (
  SELECT id FROM (
    SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY id DESC) AS pos
    FROM notifications
  ) WHERE pos > 50
);
CREATE TRIGGER trim_inbox AFTER INSERT ON notifications BEGIN
  DELETE FROM notifications WHERE id = (
    SELECT id FROM notifications WHERE user_id=NEW.user_id ORDER BY id DESC LIMIT 1 OFFSET 50
  );
END;
