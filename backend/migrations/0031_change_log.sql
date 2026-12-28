-- A record of every change: who made it, what, and what it was before (backend/src/changes/).
CREATE TABLE change_log (
  -- Goes up with every row, so the newest come first by it.
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  -- The same for everything one action did.
  request TEXT,
  who TEXT NOT NULL,
  by_name TEXT,
  what TEXT NOT NULL,
  kind TEXT NOT NULL,
  item TEXT,
  title TEXT,
  -- {"field": [before, after]}, with the currency beside an amount
  fields TEXT NOT NULL,
  -- What you told the assistant; the AI's model, how sure it was and why; a run's counts.
  detail TEXT
);
CREATE INDEX idx_change_log_item ON change_log (item, id);

-- Who is writing. The Worker notes it in front of every write, in the same batch
-- (backend/src/changes/record.ts), and the triggers below read it.
CREATE TABLE change_context (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  at TEXT NOT NULL,
  request TEXT,
  who TEXT NOT NULL,
  by_name TEXT,
  -- Which changes get no row of their own: "added", "changed" or "deleted".
  skip TEXT NOT NULL DEFAULT '',
  detail TEXT,
  -- {"id of an entry": why the AI chose what it did}
  about TEXT
);

-- Made by backend/src/changes/recorded.ts; backend/test/changes.test.ts checks that they
-- are what it makes. Each row is written with the change itself or not at all. Of a card's
-- code, PIN and notes they keep only that there is one.
CREATE TRIGGER change_log_transactions_insert AFTER INSERT ON transactions
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'added', 'transaction', new.id, new.name,
    (SELECT json_group_object(key, json_array(NULL, value)) FROM (SELECT key, value FROM json_each(json_object('accountId', new."account_id", 'date', new."date", 'amount', new."amount", 'currency', new."currency", 'originalAmount', new."original_amount", 'originalCurrency', new."original_currency", 'name', new."name", 'rawName', new."raw_name", 'merchantId', new."merchant_id", 'categoryId', new."category_id", 'categorySource', new."category_source", 'aiCategoryConfidence', new."ai_category_confidence", 'kind', new."kind", 'pending', new."pending", 'notes', new."notes"))
      UNION ALL SELECT key, value FROM json_each(json_object('tagIds', new."tag_ids", 'excluded', new."excluded", 'transferLinkId', new."transfer_link_id", 'receiptId', new."receipt_id", 'recurringId', new."recurring_id", 'splitParentId', new."split_parent_id", 'isSplitParent', new."is_split_parent", 'reviewed', new."reviewed", 'reviewedAt', new."reviewed_at", 'userEditedFields', new."user_edited_fields", 'source', new."source", 'connectionId', new."connection_id", 'externalId', new."external_id", 'pendingExternalId', new."pending_external_id", 'importId', new."import_id"))
      UNION ALL SELECT key, value FROM json_each(json_object('importFingerprint', new."import_fingerprint", 'kindBeforeConfirmation', new."kind_before_confirmation"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'added') = 0;
END;

CREATE TRIGGER change_log_transactions_update AFTER UPDATE ON transactions
WHEN old."account_id" IS NOT new."account_id"
  OR old."date" IS NOT new."date"
  OR old."amount" IS NOT new."amount"
  OR old."currency" IS NOT new."currency"
  OR old."original_amount" IS NOT new."original_amount"
  OR old."original_currency" IS NOT new."original_currency"
  OR old."name" IS NOT new."name"
  OR old."raw_name" IS NOT new."raw_name"
  OR old."merchant_id" IS NOT new."merchant_id"
  OR old."category_id" IS NOT new."category_id"
  OR old."category_source" IS NOT new."category_source"
  OR old."ai_category_confidence" IS NOT new."ai_category_confidence"
  OR old."kind" IS NOT new."kind"
  OR old."pending" IS NOT new."pending"
  OR old."notes" IS NOT new."notes"
  OR old."tag_ids" IS NOT new."tag_ids"
  OR old."excluded" IS NOT new."excluded"
  OR old."transfer_link_id" IS NOT new."transfer_link_id"
  OR old."receipt_id" IS NOT new."receipt_id"
  OR old."recurring_id" IS NOT new."recurring_id"
  OR old."split_parent_id" IS NOT new."split_parent_id"
  OR old."is_split_parent" IS NOT new."is_split_parent"
  OR old."reviewed" IS NOT new."reviewed"
  OR old."reviewed_at" IS NOT new."reviewed_at"
  OR old."user_edited_fields" IS NOT new."user_edited_fields"
  OR old."source" IS NOT new."source"
  OR old."connection_id" IS NOT new."connection_id"
  OR old."external_id" IS NOT new."external_id"
  OR old."pending_external_id" IS NOT new."pending_external_id"
  OR old."import_id" IS NOT new."import_id"
  OR old."import_fingerprint" IS NOT new."import_fingerprint"
  OR old."kind_before_confirmation" IS NOT new."kind_before_confirmation"
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'changed', 'transaction', new.id, new.name,
    (SELECT json_group_object(key, json_array(was, now)) FROM (SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('accountId', old."account_id", 'date', old."date", 'amount', old."amount", 'currency', old."currency", 'originalAmount', old."original_amount", 'originalCurrency', old."original_currency", 'name', old."name", 'rawName', old."raw_name", 'merchantId', old."merchant_id", 'categoryId', old."category_id", 'categorySource', old."category_source", 'aiCategoryConfidence', old."ai_category_confidence", 'kind', old."kind", 'pending', old."pending", 'notes', old."notes")) b
        JOIN json_each(json_object('accountId', new."account_id", 'date', new."date", 'amount', new."amount", 'currency', new."currency", 'originalAmount', new."original_amount", 'originalCurrency', new."original_currency", 'name', new."name", 'rawName', new."raw_name", 'merchantId', new."merchant_id", 'categoryId', new."category_id", 'categorySource', new."category_source", 'aiCategoryConfidence', new."ai_category_confidence", 'kind', new."kind", 'pending', new."pending", 'notes', new."notes")) a ON a.key = b.key
      UNION ALL SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('tagIds', old."tag_ids", 'excluded', old."excluded", 'transferLinkId', old."transfer_link_id", 'receiptId', old."receipt_id", 'recurringId', old."recurring_id", 'splitParentId', old."split_parent_id", 'isSplitParent', old."is_split_parent", 'reviewed', old."reviewed", 'reviewedAt', old."reviewed_at", 'userEditedFields', old."user_edited_fields", 'source', old."source", 'connectionId', old."connection_id", 'externalId', old."external_id", 'pendingExternalId', old."pending_external_id", 'importId', old."import_id")) b
        JOIN json_each(json_object('tagIds', new."tag_ids", 'excluded', new."excluded", 'transferLinkId', new."transfer_link_id", 'receiptId', new."receipt_id", 'recurringId', new."recurring_id", 'splitParentId', new."split_parent_id", 'isSplitParent', new."is_split_parent", 'reviewed', new."reviewed", 'reviewedAt', new."reviewed_at", 'userEditedFields', new."user_edited_fields", 'source', new."source", 'connectionId', new."connection_id", 'externalId', new."external_id", 'pendingExternalId', new."pending_external_id", 'importId', new."import_id")) a ON a.key = b.key
      UNION ALL SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('importFingerprint', old."import_fingerprint", 'kindBeforeConfirmation', old."kind_before_confirmation")) b
        JOIN json_each(json_object('importFingerprint', new."import_fingerprint", 'kindBeforeConfirmation', new."kind_before_confirmation")) a ON a.key = b.key) WHERE was IS NOT now OR (key = 'currency' AND (old."amount" IS NOT new."amount" OR old."original_amount" IS NOT new."original_amount"))),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'changed') = 0;
END;

CREATE TRIGGER change_log_transactions_delete AFTER DELETE ON transactions
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'deleted', 'transaction', old.id, old.name,
    (SELECT json_group_object(key, json_array(value, NULL)) FROM (SELECT key, value FROM json_each(json_object('accountId', old."account_id", 'date', old."date", 'amount', old."amount", 'currency', old."currency", 'originalAmount', old."original_amount", 'originalCurrency', old."original_currency", 'name', old."name", 'rawName', old."raw_name", 'merchantId', old."merchant_id", 'categoryId', old."category_id", 'categorySource', old."category_source", 'aiCategoryConfidence', old."ai_category_confidence", 'kind', old."kind", 'pending', old."pending", 'notes', old."notes"))
      UNION ALL SELECT key, value FROM json_each(json_object('tagIds', old."tag_ids", 'excluded', old."excluded", 'transferLinkId', old."transfer_link_id", 'receiptId', old."receipt_id", 'recurringId', old."recurring_id", 'splitParentId', old."split_parent_id", 'isSplitParent', old."is_split_parent", 'reviewed', old."reviewed", 'reviewedAt', old."reviewed_at", 'userEditedFields', old."user_edited_fields", 'source', old."source", 'connectionId', old."connection_id", 'externalId', old."external_id", 'pendingExternalId', old."pending_external_id", 'importId', old."import_id"))
      UNION ALL SELECT key, value FROM json_each(json_object('importFingerprint', old."import_fingerprint", 'kindBeforeConfirmation', old."kind_before_confirmation"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = old.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'deleted') = 0;
END;

CREATE TRIGGER change_log_accounts_insert AFTER INSERT ON accounts
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'added', 'account', new.id, new.name,
    (SELECT json_group_object(key, json_array(NULL, value)) FROM (SELECT key, value FROM json_each(json_object('name', new."name", 'institutionName', new."institution_name", 'type', new."type", 'subtype', new."subtype", 'currency', new."currency", 'balance', new."balance", 'balanceAsOf', new."balance_as_of", 'availableBalance', new."available_balance", 'creditLimit', new."credit_limit", 'mask', new."mask", 'connectionId', new."connection_id", 'externalId', new."external_id", 'includeInNetWorth', new."include_in_net_worth", 'hidden', new."hidden", 'isDefaultCash', new."is_default_cash"))
      UNION ALL SELECT key, value FROM json_each(json_object('interestRate', new."interest_rate", 'nextPaymentDue', new."next_payment_due", 'minimumPayment', new."minimum_payment", 'statementBalance', new."statement_balance", 'statementDate', new."statement_date", 'openedOn', new."opened_on", 'bankSyncFrom', new."bank_sync_from"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'added') = 0;
END;

CREATE TRIGGER change_log_accounts_update AFTER UPDATE ON accounts
WHEN old."name" IS NOT new."name"
  OR old."institution_name" IS NOT new."institution_name"
  OR old."type" IS NOT new."type"
  OR old."subtype" IS NOT new."subtype"
  OR old."currency" IS NOT new."currency"
  OR old."balance" IS NOT new."balance"
  OR old."available_balance" IS NOT new."available_balance"
  OR old."credit_limit" IS NOT new."credit_limit"
  OR old."mask" IS NOT new."mask"
  OR old."connection_id" IS NOT new."connection_id"
  OR old."external_id" IS NOT new."external_id"
  OR old."include_in_net_worth" IS NOT new."include_in_net_worth"
  OR old."hidden" IS NOT new."hidden"
  OR old."is_default_cash" IS NOT new."is_default_cash"
  OR old."interest_rate" IS NOT new."interest_rate"
  OR old."next_payment_due" IS NOT new."next_payment_due"
  OR old."minimum_payment" IS NOT new."minimum_payment"
  OR old."statement_balance" IS NOT new."statement_balance"
  OR old."statement_date" IS NOT new."statement_date"
  OR old."opened_on" IS NOT new."opened_on"
  OR old."bank_sync_from" IS NOT new."bank_sync_from"
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'changed', 'account', new.id, new.name,
    (SELECT json_group_object(key, json_array(was, now)) FROM (SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('name', old."name", 'institutionName', old."institution_name", 'type', old."type", 'subtype', old."subtype", 'currency', old."currency", 'balance', old."balance", 'balanceAsOf', old."balance_as_of", 'availableBalance', old."available_balance", 'creditLimit', old."credit_limit", 'mask', old."mask", 'connectionId', old."connection_id", 'externalId', old."external_id", 'includeInNetWorth', old."include_in_net_worth", 'hidden', old."hidden", 'isDefaultCash', old."is_default_cash")) b
        JOIN json_each(json_object('name', new."name", 'institutionName', new."institution_name", 'type', new."type", 'subtype', new."subtype", 'currency', new."currency", 'balance', new."balance", 'balanceAsOf', new."balance_as_of", 'availableBalance', new."available_balance", 'creditLimit', new."credit_limit", 'mask', new."mask", 'connectionId', new."connection_id", 'externalId', new."external_id", 'includeInNetWorth', new."include_in_net_worth", 'hidden', new."hidden", 'isDefaultCash', new."is_default_cash")) a ON a.key = b.key
      UNION ALL SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('interestRate', old."interest_rate", 'nextPaymentDue', old."next_payment_due", 'minimumPayment', old."minimum_payment", 'statementBalance', old."statement_balance", 'statementDate', old."statement_date", 'openedOn', old."opened_on", 'bankSyncFrom', old."bank_sync_from")) b
        JOIN json_each(json_object('interestRate', new."interest_rate", 'nextPaymentDue', new."next_payment_due", 'minimumPayment', new."minimum_payment", 'statementBalance', new."statement_balance", 'statementDate', new."statement_date", 'openedOn', new."opened_on", 'bankSyncFrom', new."bank_sync_from")) a ON a.key = b.key) WHERE was IS NOT now OR (key = 'currency' AND (old."balance" IS NOT new."balance" OR old."available_balance" IS NOT new."available_balance" OR old."credit_limit" IS NOT new."credit_limit" OR old."minimum_payment" IS NOT new."minimum_payment" OR old."statement_balance" IS NOT new."statement_balance"))),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'changed') = 0;
END;

CREATE TRIGGER change_log_accounts_delete AFTER DELETE ON accounts
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'deleted', 'account', old.id, old.name,
    (SELECT json_group_object(key, json_array(value, NULL)) FROM (SELECT key, value FROM json_each(json_object('name', old."name", 'institutionName', old."institution_name", 'type', old."type", 'subtype', old."subtype", 'currency', old."currency", 'balance', old."balance", 'balanceAsOf', old."balance_as_of", 'availableBalance', old."available_balance", 'creditLimit', old."credit_limit", 'mask', old."mask", 'connectionId', old."connection_id", 'externalId', old."external_id", 'includeInNetWorth', old."include_in_net_worth", 'hidden', old."hidden", 'isDefaultCash', old."is_default_cash"))
      UNION ALL SELECT key, value FROM json_each(json_object('interestRate', old."interest_rate", 'nextPaymentDue', old."next_payment_due", 'minimumPayment', old."minimum_payment", 'statementBalance', old."statement_balance", 'statementDate', old."statement_date", 'openedOn', old."opened_on", 'bankSyncFrom', old."bank_sync_from"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = old.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'deleted') = 0;
END;

CREATE TRIGGER change_log_transfer_links_insert AFTER INSERT ON transfer_links
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'added', 'transfer', new.id, (SELECT name FROM transactions WHERE id = new.out_transaction_id),
    (SELECT json_group_object(key, json_array(NULL, value)) FROM (SELECT key, value FROM json_each(json_object('outTransactionId', new."out_transaction_id", 'inTransactionId', new."in_transaction_id", 'outAmount', new."out_amount", 'outCurrency', new."out_currency", 'inAmount', new."in_amount", 'inCurrency', new."in_currency", 'impliedRate', new."implied_rate", 'status', new."status", 'kind', new."kind", 'matchScore', new."match_score", 'matchedBy', new."matched_by"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'added') = 0;
END;

CREATE TRIGGER change_log_transfer_links_update AFTER UPDATE ON transfer_links
WHEN old."out_transaction_id" IS NOT new."out_transaction_id"
  OR old."in_transaction_id" IS NOT new."in_transaction_id"
  OR old."out_amount" IS NOT new."out_amount"
  OR old."out_currency" IS NOT new."out_currency"
  OR old."in_amount" IS NOT new."in_amount"
  OR old."in_currency" IS NOT new."in_currency"
  OR old."implied_rate" IS NOT new."implied_rate"
  OR old."status" IS NOT new."status"
  OR old."kind" IS NOT new."kind"
  OR old."match_score" IS NOT new."match_score"
  OR old."matched_by" IS NOT new."matched_by"
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'changed', 'transfer', new.id, (SELECT name FROM transactions WHERE id = new.out_transaction_id),
    (SELECT json_group_object(key, json_array(was, now)) FROM (SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('outTransactionId', old."out_transaction_id", 'inTransactionId', old."in_transaction_id", 'outAmount', old."out_amount", 'outCurrency', old."out_currency", 'inAmount', old."in_amount", 'inCurrency', old."in_currency", 'impliedRate', old."implied_rate", 'status', old."status", 'kind', old."kind", 'matchScore', old."match_score", 'matchedBy', old."matched_by")) b
        JOIN json_each(json_object('outTransactionId', new."out_transaction_id", 'inTransactionId', new."in_transaction_id", 'outAmount', new."out_amount", 'outCurrency', new."out_currency", 'inAmount', new."in_amount", 'inCurrency', new."in_currency", 'impliedRate', new."implied_rate", 'status', new."status", 'kind', new."kind", 'matchScore', new."match_score", 'matchedBy', new."matched_by")) a ON a.key = b.key) WHERE was IS NOT now),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'changed') = 0;
END;

CREATE TRIGGER change_log_transfer_links_delete AFTER DELETE ON transfer_links
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'deleted', 'transfer', old.id, (SELECT name FROM transactions WHERE id = old.out_transaction_id),
    (SELECT json_group_object(key, json_array(value, NULL)) FROM (SELECT key, value FROM json_each(json_object('outTransactionId', old."out_transaction_id", 'inTransactionId', old."in_transaction_id", 'outAmount', old."out_amount", 'outCurrency', old."out_currency", 'inAmount', old."in_amount", 'inCurrency', old."in_currency", 'impliedRate', old."implied_rate", 'status', old."status", 'kind', old."kind", 'matchScore', old."match_score", 'matchedBy', old."matched_by"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = old.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'deleted') = 0;
END;

CREATE TRIGGER change_log_money_back_insert AFTER INSERT ON money_back
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'added', 'money_back', new.id, (SELECT name FROM transactions WHERE id = coalesce(new.purchase_id, new.credit_id)),
    (SELECT json_group_object(key, json_array(NULL, value)) FROM (SELECT key, value FROM json_each(json_object('purchaseId', new."purchase_id", 'creditId', new."credit_id", 'kind', new."kind", 'status', new."status", 'amount', new."amount", 'currency', new."currency", 'matchScore', new."match_score", 'matchedBy', new."matched_by", 'expectedAmount', new."expected_amount"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'added') = 0;
END;

CREATE TRIGGER change_log_money_back_update AFTER UPDATE ON money_back
WHEN old."purchase_id" IS NOT new."purchase_id"
  OR old."credit_id" IS NOT new."credit_id"
  OR old."kind" IS NOT new."kind"
  OR old."status" IS NOT new."status"
  OR old."amount" IS NOT new."amount"
  OR old."currency" IS NOT new."currency"
  OR old."match_score" IS NOT new."match_score"
  OR old."matched_by" IS NOT new."matched_by"
  OR old."expected_amount" IS NOT new."expected_amount"
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'changed', 'money_back', new.id, (SELECT name FROM transactions WHERE id = coalesce(new.purchase_id, new.credit_id)),
    (SELECT json_group_object(key, json_array(was, now)) FROM (SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('purchaseId', old."purchase_id", 'creditId', old."credit_id", 'kind', old."kind", 'status', old."status", 'amount', old."amount", 'currency', old."currency", 'matchScore', old."match_score", 'matchedBy', old."matched_by", 'expectedAmount', old."expected_amount")) b
        JOIN json_each(json_object('purchaseId', new."purchase_id", 'creditId', new."credit_id", 'kind', new."kind", 'status', new."status", 'amount', new."amount", 'currency', new."currency", 'matchScore', new."match_score", 'matchedBy', new."matched_by", 'expectedAmount', new."expected_amount")) a ON a.key = b.key) WHERE was IS NOT now OR (key = 'currency' AND (old."amount" IS NOT new."amount" OR old."expected_amount" IS NOT new."expected_amount"))),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'changed') = 0;
END;

CREATE TRIGGER change_log_money_back_delete AFTER DELETE ON money_back
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'deleted', 'money_back', old.id, (SELECT name FROM transactions WHERE id = coalesce(old.purchase_id, old.credit_id)),
    (SELECT json_group_object(key, json_array(value, NULL)) FROM (SELECT key, value FROM json_each(json_object('purchaseId', old."purchase_id", 'creditId', old."credit_id", 'kind', old."kind", 'status', old."status", 'amount', old."amount", 'currency', old."currency", 'matchScore', old."match_score", 'matchedBy', old."matched_by", 'expectedAmount', old."expected_amount"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = old.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'deleted') = 0;
END;

CREATE TRIGGER change_log_categories_insert AFTER INSERT ON categories
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'added', 'category', new.id, new.name,
    (SELECT json_group_object(key, json_array(NULL, value)) FROM (SELECT key, value FROM json_each(json_object('name', new."name", 'groupId', new."group_id", 'kind', new."kind", 'icon', new."icon", 'color', new."color", 'excludeFromBudget', new."exclude_from_budget", 'archived', new."archived", 'order', new."order"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'added') = 0;
END;

CREATE TRIGGER change_log_categories_update AFTER UPDATE ON categories
WHEN old."name" IS NOT new."name"
  OR old."group_id" IS NOT new."group_id"
  OR old."kind" IS NOT new."kind"
  OR old."icon" IS NOT new."icon"
  OR old."color" IS NOT new."color"
  OR old."exclude_from_budget" IS NOT new."exclude_from_budget"
  OR old."archived" IS NOT new."archived"
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'changed', 'category', new.id, new.name,
    (SELECT json_group_object(key, json_array(was, now)) FROM (SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('name', old."name", 'groupId', old."group_id", 'kind', old."kind", 'icon', old."icon", 'color', old."color", 'excludeFromBudget', old."exclude_from_budget", 'archived', old."archived", 'order', old."order")) b
        JOIN json_each(json_object('name', new."name", 'groupId', new."group_id", 'kind', new."kind", 'icon', new."icon", 'color', new."color", 'excludeFromBudget', new."exclude_from_budget", 'archived', new."archived", 'order', new."order")) a ON a.key = b.key) WHERE was IS NOT now),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'changed') = 0;
END;

CREATE TRIGGER change_log_categories_delete AFTER DELETE ON categories
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'deleted', 'category', old.id, old.name,
    (SELECT json_group_object(key, json_array(value, NULL)) FROM (SELECT key, value FROM json_each(json_object('name', old."name", 'groupId', old."group_id", 'kind', old."kind", 'icon', old."icon", 'color', old."color", 'excludeFromBudget', old."exclude_from_budget", 'archived', old."archived", 'order', old."order"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = old.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'deleted') = 0;
END;

CREATE TRIGGER change_log_category_groups_insert AFTER INSERT ON category_groups
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'added', 'category_group', new.id, new.name,
    (SELECT json_group_object(key, json_array(NULL, value)) FROM (SELECT key, value FROM json_each(json_object('name', new."name", 'kind', new."kind", 'order', new."order"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'added') = 0;
END;

CREATE TRIGGER change_log_category_groups_update AFTER UPDATE ON category_groups
WHEN old."name" IS NOT new."name"
  OR old."kind" IS NOT new."kind"
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'changed', 'category_group', new.id, new.name,
    (SELECT json_group_object(key, json_array(was, now)) FROM (SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('name', old."name", 'kind', old."kind", 'order', old."order")) b
        JOIN json_each(json_object('name', new."name", 'kind', new."kind", 'order', new."order")) a ON a.key = b.key) WHERE was IS NOT now),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'changed') = 0;
END;

CREATE TRIGGER change_log_category_groups_delete AFTER DELETE ON category_groups
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'deleted', 'category_group', old.id, old.name,
    (SELECT json_group_object(key, json_array(value, NULL)) FROM (SELECT key, value FROM json_each(json_object('name', old."name", 'kind', old."kind", 'order', old."order"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = old.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'deleted') = 0;
END;

CREATE TRIGGER change_log_tags_insert AFTER INSERT ON tags
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'added', iif(new.id GLOB 'tag_person_*', 'person', 'tag'), new.id, new.name,
    (SELECT json_group_object(key, json_array(NULL, value)) FROM (SELECT key, value FROM json_each(json_object('name', new."name", 'color', new."color"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'added') = 0;
END;

CREATE TRIGGER change_log_tags_update AFTER UPDATE ON tags
WHEN old."name" IS NOT new."name"
  OR old."color" IS NOT new."color"
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'changed', iif(new.id GLOB 'tag_person_*', 'person', 'tag'), new.id, new.name,
    (SELECT json_group_object(key, json_array(was, now)) FROM (SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('name', old."name", 'color', old."color")) b
        JOIN json_each(json_object('name', new."name", 'color', new."color")) a ON a.key = b.key) WHERE was IS NOT now),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'changed') = 0;
END;

CREATE TRIGGER change_log_tags_delete AFTER DELETE ON tags
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'deleted', iif(old.id GLOB 'tag_person_*', 'person', 'tag'), old.id, old.name,
    (SELECT json_group_object(key, json_array(value, NULL)) FROM (SELECT key, value FROM json_each(json_object('name', old."name", 'color', old."color"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = old.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'deleted') = 0;
END;

CREATE TRIGGER change_log_merchants_update AFTER UPDATE ON merchants
WHEN old."name" IS NOT new."name"
  OR old."default_category_id" IS NOT new."default_category_id"
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'changed', 'merchant', new.id, new.name,
    (SELECT json_group_object(key, json_array(was, now)) FROM (SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('name', old."name", 'defaultCategoryId', old."default_category_id", 'aliases', old."aliases")) b
        JOIN json_each(json_object('name', new."name", 'defaultCategoryId', new."default_category_id", 'aliases', new."aliases")) a ON a.key = b.key) WHERE was IS NOT now),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'changed') = 0;
END;

CREATE TRIGGER change_log_merchants_delete AFTER DELETE ON merchants
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'deleted', 'merchant', old.id, old.name,
    (SELECT json_group_object(key, json_array(value, NULL)) FROM (SELECT key, value FROM json_each(json_object('name', old."name", 'defaultCategoryId', old."default_category_id", 'aliases', old."aliases"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = old.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'deleted') = 0;
END;

CREATE TRIGGER change_log_rules_insert AFTER INSERT ON rules
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'added', 'rule', new.id, new.name,
    (SELECT json_group_object(key, json_array(NULL, value)) FROM (SELECT key, value FROM json_each(json_object('name', new."name", 'enabled', new."enabled", 'priority', new."priority", 'match', new."match", 'conditions', new."conditions", 'actions', new."actions", 'source', new."source"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'added') = 0;
END;

CREATE TRIGGER change_log_rules_update AFTER UPDATE ON rules
WHEN old."name" IS NOT new."name"
  OR old."enabled" IS NOT new."enabled"
  OR old."priority" IS NOT new."priority"
  OR old."match" IS NOT new."match"
  OR old."conditions" IS NOT new."conditions"
  OR old."actions" IS NOT new."actions"
  OR old."source" IS NOT new."source"
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'changed', 'rule', new.id, new.name,
    (SELECT json_group_object(key, json_array(was, now)) FROM (SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('name', old."name", 'enabled', old."enabled", 'priority', old."priority", 'match', old."match", 'conditions', old."conditions", 'actions', old."actions", 'source', old."source")) b
        JOIN json_each(json_object('name', new."name", 'enabled', new."enabled", 'priority', new."priority", 'match', new."match", 'conditions', new."conditions", 'actions', new."actions", 'source', new."source")) a ON a.key = b.key) WHERE was IS NOT now),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'changed') = 0;
END;

CREATE TRIGGER change_log_rules_delete AFTER DELETE ON rules
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'deleted', 'rule', old.id, old.name,
    (SELECT json_group_object(key, json_array(value, NULL)) FROM (SELECT key, value FROM json_each(json_object('name', old."name", 'enabled', old."enabled", 'priority', old."priority", 'match', old."match", 'conditions', old."conditions", 'actions', old."actions", 'source', old."source"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = old.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'deleted') = 0;
END;

CREATE TRIGGER change_log_budgets_insert AFTER INSERT ON budgets
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'added', 'budget', new.id, coalesce((SELECT name FROM categories WHERE id = new.category_id), '') || ' ' || new.month,
    (SELECT json_group_object(key, json_array(NULL, value)) FROM (SELECT key, value FROM json_each(json_object('categoryId', new."category_id", 'month', new."month", 'amount', new."amount", 'currency', new."currency", 'rollover', new."rollover", 'flexType', new."flex_type"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'added') = 0;
END;

CREATE TRIGGER change_log_budgets_update AFTER UPDATE ON budgets
WHEN old."category_id" IS NOT new."category_id"
  OR old."month" IS NOT new."month"
  OR old."amount" IS NOT new."amount"
  OR old."currency" IS NOT new."currency"
  OR old."rollover" IS NOT new."rollover"
  OR old."flex_type" IS NOT new."flex_type"
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'changed', 'budget', new.id, coalesce((SELECT name FROM categories WHERE id = new.category_id), '') || ' ' || new.month,
    (SELECT json_group_object(key, json_array(was, now)) FROM (SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('categoryId', old."category_id", 'month', old."month", 'amount', old."amount", 'currency', old."currency", 'rollover', old."rollover", 'flexType', old."flex_type")) b
        JOIN json_each(json_object('categoryId', new."category_id", 'month', new."month", 'amount', new."amount", 'currency', new."currency", 'rollover', new."rollover", 'flexType', new."flex_type")) a ON a.key = b.key) WHERE was IS NOT now OR (key = 'currency' AND (old."amount" IS NOT new."amount"))),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'changed') = 0;
END;

CREATE TRIGGER change_log_budgets_delete AFTER DELETE ON budgets
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'deleted', 'budget', old.id, coalesce((SELECT name FROM categories WHERE id = old.category_id), '') || ' ' || old.month,
    (SELECT json_group_object(key, json_array(value, NULL)) FROM (SELECT key, value FROM json_each(json_object('categoryId', old."category_id", 'month', old."month", 'amount', old."amount", 'currency', old."currency", 'rollover', old."rollover", 'flexType', old."flex_type"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = old.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'deleted') = 0;
END;

CREATE TRIGGER change_log_goals_insert AFTER INSERT ON goals
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'added', 'goal', new.id, new.name,
    (SELECT json_group_object(key, json_array(NULL, value)) FROM (SELECT key, value FROM json_each(json_object('name', new."name", 'kind', new."kind", 'targetAmount', new."target_amount", 'currency', new."currency", 'targetDate', new."target_date", 'accountIds', new."account_ids", 'manualProgress', new."manual_progress", 'color', new."color"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'added') = 0;
END;

CREATE TRIGGER change_log_goals_update AFTER UPDATE ON goals
WHEN old."name" IS NOT new."name"
  OR old."kind" IS NOT new."kind"
  OR old."target_amount" IS NOT new."target_amount"
  OR old."currency" IS NOT new."currency"
  OR old."target_date" IS NOT new."target_date"
  OR old."account_ids" IS NOT new."account_ids"
  OR old."manual_progress" IS NOT new."manual_progress"
  OR old."color" IS NOT new."color"
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'changed', 'goal', new.id, new.name,
    (SELECT json_group_object(key, json_array(was, now)) FROM (SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('name', old."name", 'kind', old."kind", 'targetAmount', old."target_amount", 'currency', old."currency", 'targetDate', old."target_date", 'accountIds', old."account_ids", 'manualProgress', old."manual_progress", 'color', old."color")) b
        JOIN json_each(json_object('name', new."name", 'kind', new."kind", 'targetAmount', new."target_amount", 'currency', new."currency", 'targetDate', new."target_date", 'accountIds', new."account_ids", 'manualProgress', new."manual_progress", 'color', new."color")) a ON a.key = b.key) WHERE was IS NOT now OR (key = 'currency' AND (old."target_amount" IS NOT new."target_amount" OR old."manual_progress" IS NOT new."manual_progress"))),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'changed') = 0;
END;

CREATE TRIGGER change_log_goals_delete AFTER DELETE ON goals
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'deleted', 'goal', old.id, old.name,
    (SELECT json_group_object(key, json_array(value, NULL)) FROM (SELECT key, value FROM json_each(json_object('name', old."name", 'kind', old."kind", 'targetAmount', old."target_amount", 'currency', old."currency", 'targetDate', old."target_date", 'accountIds', old."account_ids", 'manualProgress', old."manual_progress", 'color', old."color"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = old.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'deleted') = 0;
END;

CREATE TRIGGER change_log_recurring_items_insert AFTER INSERT ON recurring_items
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'added', 'bill', new.id, new.name,
    (SELECT json_group_object(key, json_array(NULL, value)) FROM (SELECT key, value FROM json_each(json_object('name', new."name", 'merchantId', new."merchant_id", 'categoryId', new."category_id", 'accountId', new."account_id", 'kind', new."kind", 'frequency', new."frequency", 'expectedAmount', new."expected_amount", 'currency', new."currency", 'isVariable', new."is_variable", 'lastDate', new."last_date", 'nextDueDate', new."next_due_date", 'status', new."status", 'decision', new."decision", 'priceHistory', new."price_history", 'detectedBy', new."detected_by"))
      UNION ALL SELECT key, value FROM json_each(json_object('aiConfidence', new."ai_confidence", 'edits', new."edits", 'matches', new."matches"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'added') = 0;
END;

CREATE TRIGGER change_log_recurring_items_update AFTER UPDATE ON recurring_items
WHEN old."name" IS NOT new."name"
  OR old."merchant_id" IS NOT new."merchant_id"
  OR old."category_id" IS NOT new."category_id"
  OR old."account_id" IS NOT new."account_id"
  OR old."kind" IS NOT new."kind"
  OR old."frequency" IS NOT new."frequency"
  OR old."expected_amount" IS NOT new."expected_amount"
  OR old."currency" IS NOT new."currency"
  OR old."is_variable" IS NOT new."is_variable"
  OR old."last_date" IS NOT new."last_date"
  OR old."next_due_date" IS NOT new."next_due_date"
  OR old."status" IS NOT new."status"
  OR old."decision" IS NOT new."decision"
  OR old."price_history" IS NOT new."price_history"
  OR old."detected_by" IS NOT new."detected_by"
  OR old."ai_confidence" IS NOT new."ai_confidence"
  OR old."edits" IS NOT new."edits"
  OR old."matches" IS NOT new."matches"
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'changed', 'bill', new.id, new.name,
    (SELECT json_group_object(key, json_array(was, now)) FROM (SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('name', old."name", 'merchantId', old."merchant_id", 'categoryId', old."category_id", 'accountId', old."account_id", 'kind', old."kind", 'frequency', old."frequency", 'expectedAmount', old."expected_amount", 'currency', old."currency", 'isVariable', old."is_variable", 'lastDate', old."last_date", 'nextDueDate', old."next_due_date", 'status', old."status", 'decision', old."decision", 'priceHistory', old."price_history", 'detectedBy', old."detected_by")) b
        JOIN json_each(json_object('name', new."name", 'merchantId', new."merchant_id", 'categoryId', new."category_id", 'accountId', new."account_id", 'kind', new."kind", 'frequency', new."frequency", 'expectedAmount', new."expected_amount", 'currency', new."currency", 'isVariable', new."is_variable", 'lastDate', new."last_date", 'nextDueDate', new."next_due_date", 'status', new."status", 'decision', new."decision", 'priceHistory', new."price_history", 'detectedBy', new."detected_by")) a ON a.key = b.key
      UNION ALL SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('aiConfidence', old."ai_confidence", 'edits', old."edits", 'matches', old."matches")) b
        JOIN json_each(json_object('aiConfidence', new."ai_confidence", 'edits', new."edits", 'matches', new."matches")) a ON a.key = b.key) WHERE was IS NOT now OR (key = 'currency' AND (old."expected_amount" IS NOT new."expected_amount"))),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'changed') = 0;
END;

CREATE TRIGGER change_log_recurring_items_delete AFTER DELETE ON recurring_items
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'deleted', 'bill', old.id, old.name,
    (SELECT json_group_object(key, json_array(value, NULL)) FROM (SELECT key, value FROM json_each(json_object('name', old."name", 'merchantId', old."merchant_id", 'categoryId', old."category_id", 'accountId', old."account_id", 'kind', old."kind", 'frequency', old."frequency", 'expectedAmount', old."expected_amount", 'currency', old."currency", 'isVariable', old."is_variable", 'lastDate', old."last_date", 'nextDueDate', old."next_due_date", 'status', old."status", 'decision', old."decision", 'priceHistory', old."price_history", 'detectedBy', old."detected_by"))
      UNION ALL SELECT key, value FROM json_each(json_object('aiConfidence', old."ai_confidence", 'edits', old."edits", 'matches', old."matches"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = old.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'deleted') = 0;
END;

CREATE TRIGGER change_log_passes_insert AFTER INSERT ON passes
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'added', 'pass', new.id, new.name,
    (SELECT json_group_object(key, json_array(NULL, value)) FROM (SELECT key, value FROM json_each(json_object('kind', new."kind", 'name', new."name", 'merchant', new."merchant", 'currency', new."currency", 'startingBalance', new."starting_balance", 'entries', new."entries", 'code', iif(new."code" IS NULL, NULL, 'set'), 'codeFormat', new."code_format", 'codeKind', new."code_kind", 'sealedPin', iif(new."sealed_pin" IS NULL, NULL, 'set'), 'expiresOn', new."expires_on", 'notes', iif(new."notes" IS NULL, NULL, 'set'), 'archived', new."archived"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'added') = 0;
END;

CREATE TRIGGER change_log_passes_update AFTER UPDATE ON passes
WHEN old."kind" IS NOT new."kind"
  OR old."name" IS NOT new."name"
  OR old."merchant" IS NOT new."merchant"
  OR old."currency" IS NOT new."currency"
  OR old."starting_balance" IS NOT new."starting_balance"
  OR old."entries" IS NOT new."entries"
  OR old."code" IS NOT new."code"
  OR old."code_format" IS NOT new."code_format"
  OR old."code_kind" IS NOT new."code_kind"
  OR old."sealed_pin" IS NOT new."sealed_pin"
  OR old."expires_on" IS NOT new."expires_on"
  OR old."notes" IS NOT new."notes"
  OR old."archived" IS NOT new."archived"
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'changed', 'pass', new.id, new.name,
    (SELECT json_group_object(key, json_array(was, now)) FROM (SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(json_object('kind', old."kind", 'name', old."name", 'merchant', old."merchant", 'currency', old."currency", 'startingBalance', old."starting_balance", 'entries', old."entries", 'code', iif(old."code" IS NULL, NULL, 'set'), 'codeFormat', old."code_format", 'codeKind', old."code_kind", 'sealedPin', iif(old."sealed_pin" IS NULL, NULL, 'set'), 'expiresOn', old."expires_on", 'notes', iif(old."notes" IS NULL, NULL, 'set'), 'archived', old."archived")) b
        JOIN json_each(json_object('kind', new."kind", 'name', new."name", 'merchant', new."merchant", 'currency', new."currency", 'startingBalance', new."starting_balance", 'entries', new."entries", 'code', iif(new."code" IS NULL, NULL, iif(old."code" IS NULL OR old."code" IS new."code", 'set', 'another')), 'codeFormat', new."code_format", 'codeKind', new."code_kind", 'sealedPin', iif(new."sealed_pin" IS NULL, NULL, iif(old."sealed_pin" IS NULL OR old."sealed_pin" IS new."sealed_pin", 'set', 'another')), 'expiresOn', new."expires_on", 'notes', iif(new."notes" IS NULL, NULL, iif(old."notes" IS NULL OR old."notes" IS new."notes", 'set', 'another')), 'archived', new."archived")) a ON a.key = b.key) WHERE was IS NOT now OR (key = 'currency' AND (old."starting_balance" IS NOT new."starting_balance"))),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'changed') = 0;
END;

CREATE TRIGGER change_log_passes_delete AFTER DELETE ON passes
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'deleted', 'pass', old.id, old.name,
    (SELECT json_group_object(key, json_array(value, NULL)) FROM (SELECT key, value FROM json_each(json_object('kind', old."kind", 'name', old."name", 'merchant', old."merchant", 'currency', old."currency", 'startingBalance', old."starting_balance", 'entries', old."entries", 'code', iif(old."code" IS NULL, NULL, 'set'), 'codeFormat', old."code_format", 'codeKind', old."code_kind", 'sealedPin', iif(old."sealed_pin" IS NULL, NULL, 'set'), 'expiresOn', old."expires_on", 'notes', iif(old."notes" IS NULL, NULL, 'set'), 'archived', old."archived"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = old.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'deleted') = 0;
END;

CREATE TRIGGER change_log_connections_insert AFTER INSERT ON connections
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'added', 'connection', new.id, coalesce(new.institution_name, new.connector_id),
    (SELECT json_group_object(key, json_array(NULL, value)) FROM (SELECT key, value FROM json_each(json_object('connectorId', new."connector_id", 'institutionName', new."institution_name"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = new.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'added') = 0;
END;

CREATE TRIGGER change_log_connections_delete AFTER DELETE ON connections
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'deleted', 'connection', old.id, coalesce(old.institution_name, old.connector_id),
    (SELECT json_group_object(key, json_array(value, NULL)) FROM (SELECT key, value FROM json_each(json_object('connectorId', old."connector_id", 'institutionName', old."institution_name"))) WHERE value IS NOT NULL),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = old.id), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'deleted') = 0;
END;

CREATE TRIGGER change_log_settings_insert AFTER INSERT ON settings
WHEN new.key = 'app'
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'changed', 'settings', 'app', NULL,
    (SELECT json_group_object(key, json_array(NULL, value)) FROM json_each(new.value)),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = 'app'), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'changed') = 0;
END;

CREATE TRIGGER change_log_settings_update AFTER UPDATE ON settings
WHEN new.key = 'app' AND old.value IS NOT new.value
BEGIN
  INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), c.request, coalesce(c.who, 'outside'), c.by_name, 'changed', 'settings', 'app', NULL,
    (SELECT json_group_object(key, json_array(was, now)) FROM (
      SELECT a.key AS key, b.value AS was, a.value AS now
        FROM json_each(new.value) a LEFT JOIN json_each(old.value) b ON b.key = a.key
      UNION ALL SELECT b.key, b.value, NULL FROM json_each(old.value) b
        WHERE b.key NOT IN (SELECT key FROM json_each(new.value))) WHERE was IS NOT now),
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = 'app'), '{}')), '{}')
  FROM (SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
  WHERE instr(coalesce(c.skip, ''), 'changed') = 0;
END;
