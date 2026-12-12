-- Earlier replacements left the displaced receipt pointing to the same charge.
-- Keep the transaction's chosen photo and return unconfirmed matches to review.
UPDATE receipts SET matched_transaction_id = NULL, status = 'needs_review',
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE matched_transaction_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM transactions
  WHERE transactions.id = receipts.matched_transaction_id AND transactions.receipt_id = receipts.id
);
