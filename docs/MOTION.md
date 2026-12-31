# Motion catalogue

Named animations the owner can ask for by name ("use M1", "用法相"). Each entry says what it looks like, where the
reference code lives and how to reuse it. Everything else gets its own animation made for it: do not apply a named
one unless the owner asks for it.

Rules for every animation, named or not: animate only `opacity` and `transform`; give it a `prefers-reduced-motion`
fallback (a plain fade) and a `forced-colors` one; keep text in text colours (series colours only on marks).

## M1 · 法相 Dharma Rise

Reference: the radar hover card, `.radar-pop` in `src/styles.css` and `components/StatRadar.tsx` (#38, 1.5.0).

What it looks like, in order:

1. **Entrance from the side it belongs to.** The panel slides in from that side (`--from: ±32px`) and scales
   0.92 → 1 with a small overshoot: 460 ms, `cubic-bezier(0.2, 0.9, 0.3, 1.25)`.
2. **Beam.** A 3px bar in the item's colour grows (`scaleY` 0 → 1, 420 ms, 60 ms delay) on the edge that faces
   where the panel came from.
3. **法相 (the rising figure).** The item's icon, about 92px, sits behind the panel and half outside it. It rises
   from `translateY(28px) scale(0.4)`, overshoots to `scale(1.14)` at 55% with opacity 0.75, and settles at
   opacity 0.5 (the owner's choice: clearly visible, not a watermark) (680 ms, 70 ms delay, `cubic-bezier(0.2, 0.8, 0.3, 1.3)`).
4. **Halo.** A one-off ring in the item's colour around the figure, `scale` 0.3 → 1.7 while fading out (760 ms).
5. **Lines one by one.** Header, value, description, footer fade in with a third of the slide, about 60 ms apart
   (delays 90 / 150 / 210 / 270 ms, 360 ms each).
6. **Source pulse.** The thing that triggered it (the radar dot) gets a ring that grows to 3.2× and fades (900 ms).
7. **Exit.** A quick fade with half the slide and `scale(0.97)`, 200 ms ease-in. The element stays mounted with an
   `off` class so the exit can play; switching to another item remounts it (`key`) so the entrance replays.

To reuse: copy the `.radar-pop*` rules and keyframes under a new prefix, set `--stat-color` (or another colour
variable) and `--from` on the panel, and keep the `on` / `off` classes.
