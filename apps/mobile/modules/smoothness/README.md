# smoothness

Android only. Makes the phone draw Passbook at the screen's highest rate and tells the app when something scrolls. `src/design/scrolling.ts` is the one user of it.

- `ScreenRate.kt`: asks for the highest rate. Without it Android 15 and later slow a scroll down to 80 and then 60 pictures a second, and the emulated Android 16 phone stays at 60 from start to end. `SmoothnessPackage.kt` calls it when the window opens.
- `Scrolling.kt`: when something last scrolled, so that building a page can wait until nothing does.
- `FrameCounter.kt`: counts the late frames of a scroll while Settings, Status asks for it.
- `SmoothnessModule.kt`: `stillFor()`, `screenRate()`, `startCounting()`, `counted()` and `stopCounting()`.

`e2e/android/` opens the app on an emulated phone and compares the frames of two builds.
