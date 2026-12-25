-- What a card or loan asks for, where the bank says: the day the next payment
-- is due and the least it takes, and what the last statement came to and when
-- it was made. Amounts are in minor units of the account's currency.
ALTER TABLE accounts ADD COLUMN next_payment_due TEXT;
ALTER TABLE accounts ADD COLUMN minimum_payment INTEGER;
ALTER TABLE accounts ADD COLUMN statement_balance INTEGER;
ALTER TABLE accounts ADD COLUMN statement_date TEXT;
