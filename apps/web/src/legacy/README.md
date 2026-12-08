# Retired: G3 validation UI

This was the first web UI, built to exercise and validate the API end to end. It is retired, not deleted.

- Still reachable: open any page with `?ui=classic` (sticky in localStorage). Return with `?ui=new`.
- Loads only its own stylesheet (`legacy.css`); shares `../api.ts` and `../viz.tsx` with the new UI.
- The current UI lives in `../app/` (layout and visual language ported from the `conviction-frontend` prototype, wired to the real API).
