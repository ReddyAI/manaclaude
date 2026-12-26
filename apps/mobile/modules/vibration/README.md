# vibration

Android only. Plays what `src/design/vibrations.ts` describes, the one user of it. Android counts it as touch feedback, so the phone's own strength for that applies on top, and so does its off switch.

`abilities()` says what the motor can do. Then there is one function for each kind: `click(id)` for the clicks the phone's maker put in, `strokes(ids, strengths, pauses)` for single strokes with a strength, and `pulses(times, strengths)` for plain pulses.
