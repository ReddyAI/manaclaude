# exit-reasons

Android only. Says how the app ended the last times, when it did so by itself: an error, an error in native code, or it stopped answering. `src/features/problems/exits.ts` is the one user of it.

`since(after)` answers with those after a moment in milliseconds, the newest first. Android keeps them from Android 11 on (`getHistoricalProcessExitReasons`). For an error the module writes down its class and its stack while the app goes down (`LastCrash.kt`), and for an app that stopped answering it reads what the main thread was at from Android's own trace. What an error says is never kept, because it could hold something private.
