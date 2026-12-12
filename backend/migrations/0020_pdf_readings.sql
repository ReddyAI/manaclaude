-- Only a retained, successfully previewed PDF can supply an earlier reading.
-- Removing the import (including expiry) removes its copy of the reading.
-- The existing imports_sha index covers lookup by exact file contents.
ALTER TABLE imports ADD COLUMN pdf_reading TEXT;
