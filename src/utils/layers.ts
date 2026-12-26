/**
 * The order of everything that floats over a screen, lowest first.
 *
 * Inside a screen (dashboard, session, history) parts use Tailwind's z-0 to z-50. In a session:
 * score grid 0, total preview 10, header and share menu 20, totals bar 30, input panel 50.
 * Each screen is its own layer, so these never compete with another screen.
 *
 * Popups take their layer from `useModalBackHandler`: a later one opens above an earlier one.
 * Something that belongs to a screen is rendered inside it; on the page body it covers the
 * screen's popups. `src/test/layerContract.test.ts` lists the older exceptions.
 */
export const LAYERS = {
  /** The first popup; each one opened over it is `popupStep` higher. */
  popup: 110,
  popupStep: 10,
  /** A question to answer first: above every popup, whichever one asked. */
  confirm: 1000,
  /** Short messages: above everything that can cause one. */
  toast: 1100,
} as const;

/** The layer of the popup at `order` (1 is the first); 0 is one that has not registered yet. */
export const popupLayer = (order: number): number =>
  order > 0 ? LAYERS.popup + (order - 1) * LAYERS.popupStep : LAYERS.popup - LAYERS.popupStep + 1;
