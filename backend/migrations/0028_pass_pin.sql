-- A gift card's PIN, sealed on the phone with a key that never comes here
-- (AES-256-GCM, see apps/mobile/src/features/passes/pin). Empty for a card
-- without one.
ALTER TABLE passes ADD COLUMN sealed_pin TEXT;
