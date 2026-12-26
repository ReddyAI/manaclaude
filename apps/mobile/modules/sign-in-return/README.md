# sign-in-return

Android only. Catches the browser when OpenAI's sign-in page sends it back to `http://127.0.0.1`, which is the only place OpenAI sends it to for a personal app. `src/features/settings/ai/planSignIn.ts` is the one user of it. Everywhere else the address is pasted by hand.

- `ReturnListener.kt`: the listener itself, with nothing of Android's in it.
- `SignInWaitService.kt`: keeps the app awake while the browser is in front, for three minutes at most.
- `SignInReturnModule.kt`: `start(port, path, page)` gives the port, `stop()`, and the event `onReturn` with the address.
