# Requirements

What every chapter must do. README.md says how to build. `src/pages/switching.html` and `src/js/figs/mac.js` are the reference chapter and figure.

## Reader
Studying for CCNP or CCIE, or operating a network. Knows IP basics. Wants the mechanism, not a list of facts.

## Chapter
1. One subject per chapter, two or three figures. Split it if it needs more.
2. Order: figure, explanation, question, for each section. Then Configure, Labs, and what the figures leave out.
3. Text is short and plain. Say why a rule exists and how it fails in practice. Explain a term the first time it appears.
4. Every question gives a reason for each answer, right or wrong.
5. Link only to labs that exist in networkingLabs or routeforge.

## Design language
| Mark | Meaning |
|---|---|
| Magenta slip | Control-plane message |
| Teal dot | Data packet |
| Yellow | The path in use. Nothing else, ever |
| Inverted row | Just changed, or look here |
| Solid bar across a link | Blocked on purpose |
| Dashes, cross, hatching | Failed or dropped. Never shown by color alone |
| Circle, rounded rectangle, square | Router, switch, host |

- Click a device to look inside, a link to change it, a packet to open it.
- Every figure has a diagram, a one-sentence narration, a state table, a timeline, and device output. Add the packet view wherever messages are shown.
- The chapter header is magenta for the control plane and teal for the data plane.
- Use the shared kit. If it lacks something, propose a change to the kit rather than drawing a one-off.
- Works at 360 px, in light and dark, by keyboard, and with reduced motion.

## Correctness
1. Protocol logic lives in a model with no drawing code, and has tests that check it against the standard's rules.
2. Every packet is encoded byte for byte and must pass Wireshark's dissector with no malformed fields or bad checksums.
3. Every figure states what it leaves out or simplifies.
4. Device output imitates IOS and must agree with the model at every step.

## Configuration
1. Each chapter shows the same task on IOS XE, Junos and Arista EOS, in `src/configs/`.
2. Every line has a short note on what it does. A line that only enters a mode may go without one.
3. Notes point out where platforms differ, especially defaults.
4. Each platform has commands to check the result, and says what to look for.
5. Every line must parse in Batfish (`tools/check_configs.py`). Mark a line that Batfish doesn't know with `##!` only after finding it in vendor documentation or a working lab. The page then says that it wasn't machine-checked.
6. If a platform doesn't support a feature, say so and show its closest equivalent.
7. Parsing proves the syntax, not the behavior. Say that a config was run on a device only if it was.
