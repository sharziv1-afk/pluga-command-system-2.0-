/**
 * Height of the app shell on a phone, in CSS pixels.
 *
 * Installed to the home screen, iOS paints the page under the status bar but
 * some versions leave that strip out of innerHeight (measured 11.2026:
 * innerHeight 873, screen 932, top inset 59). Newer ones count it (measured
 * 25.12.2026, iOS 27.2: innerHeight 874, screen 874, top inset 62). So the
 * top inset is added back, but never past the screen itself.
 *
 * The bottom inset is never missing: 873 + 59 is already 932. Adding it too
 * made the shell 34-96px taller than the screen. The page then scrolled twice:
 * scrolling to the end left the last lines behind the bottom nav, and only a
 * second drag, which also pushed the header off the top, brought them out.
 */
export function appViewportHeight(view: {
  innerWidth: number;
  innerHeight: number;
  screenWidth: number;
  screenHeight: number;
  topInset: number;
}): number {
  const { innerWidth, innerHeight, screenWidth, screenHeight, topInset } = view;
  // iOS keeps screen.width/height in portrait terms when the phone is turned.
  const screenLength = innerWidth > innerHeight
    ? Math.min(screenWidth, screenHeight)
    : Math.max(screenWidth, screenHeight);
  return Math.max(innerHeight, Math.min(innerHeight + topInset, screenLength));
}
