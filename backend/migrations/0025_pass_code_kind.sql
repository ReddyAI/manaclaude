-- The kind of barcode a card really carries (ean13, pdf417, aztec and so on),
-- where code_format can only say 'qr' or 'code128'. Empty for those two and
-- for passes saved before this.
ALTER TABLE passes ADD COLUMN code_kind TEXT;
