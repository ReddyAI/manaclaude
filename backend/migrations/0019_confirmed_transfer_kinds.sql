-- Preserve the earlier classification if sync or import undo removes the other leg.
ALTER TABLE transactions ADD COLUMN kind_before_confirmation TEXT;

UPDATE transactions
SET kind_before_confirmation = transactions.kind,
    kind = CASE l.kind WHEN 'atm_withdrawal' THEN 'transfer' ELSE l.kind END
FROM transfer_links AS l
WHERE transactions.transfer_link_id = l.id AND l.status = 'confirmed'
  AND transactions.id IN (l.out_transaction_id, l.in_transaction_id);

CREATE TRIGGER restore_kind_on_transfer_removal
AFTER UPDATE OF transfer_link_id ON transactions
WHEN NEW.transfer_link_id IS NULL AND NEW.kind_before_confirmation IS NOT NULL
BEGIN
  UPDATE transactions SET kind = NEW.kind_before_confirmation, kind_before_confirmation = NULL
  WHERE id = NEW.id;
END;
