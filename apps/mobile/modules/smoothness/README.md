# smoothness

Android only. Makes the phone draw Passbook at the screen's highest rate and tells the app when something scrolls. `src/design/scrolling.ts` is the one user of it.

- `ScreenRate.kt`: asks for the highest rate. Without it Android 15 and later slow a scroll down to 80 and then 60 pictures a second, and the emulated Android 16 phone stays at 60 from start to end. `SmoothnessPackage.kt` calls it when the window opens.
- `Scrolling.kt`: when something last scrolled, so that building a page can wait until nothing does, and what the open page is called.
- `FrameCounter.kt`: writes down the frames of a scroll while Settings, Status asks for it. `src/design/frames.ts` counts the refreshes that had no new picture.
- `src/main/baseline-prof.txt`: what Android should compile ahead of time. A phone does that by itself while it charges and isn't used, often overnight. Until then it works the code out while the app runs. `androidx.profileinstaller` hands the list over when the app starts, since an APK installed by hand has no Play Store to do it.
- `SmoothnessModule.kt`: `stillFor()`, `screenRate()`, `onPage()`, `compiledAhead()`, `startCounting()`, `takeFrames()` and `stopCounting()`.

`e2e/android/` opens the app on an emulated phone and compares the frames of two builds.
