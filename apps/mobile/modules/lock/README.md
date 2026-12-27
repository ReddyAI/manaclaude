# lock

Android only. What `src/features/lock/` needs besides the fingerprint, which goes through `expo-local-authentication`.

- `Away.kt`: how long Passbook was out of sight, and the cover over it until the lock screen is up. `LockPackage.kt` starts it with the app.
- `LockModule.kt`: `awayFor()`, `upFor()`, `guard(limit, color)` (also empties the page in the list of recent apps), `uncover()`, `newSalt()` `scramble(pin, salt, rounds)` (PBKDF2, so the PIN itself is kept nowhere), `sameFingers()`, `trustFingers()`, `hideFromPictures(on)` and `clearClipboard(ms)`.
- `Fingers.kt`: `sameFingers()` is false once a finger was added to the phone, until `trustFingers()`. It looks at a key that Android itself destroys then.
- `Secrets.kt`: those last two, for a gift card's PIN and its recovery code. Screenshots are blocked on every window, sheets too, and the clipboard is emptied by an alarm, because the app is often out of sight by then.
