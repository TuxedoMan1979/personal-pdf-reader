# PDF Reader — first prototype

A small, local-first web app designed for iPad Safari. It has a collapsible/resizable document list, local PDF selection, a PDF display area, page-number controls, and a remembered list of filenames.

## Important prototype limitation

This first version deliberately does **not** copy PDFs into app storage or upload them. The library stores only document names and IDs in browser local storage. When a saved library item is tapped, the app asks you to locate the original PDF again in Files. Selecting a PDF directly from the Add PDFs button both adds it to the list and opens it.

The PDF itself is displayed using Safari's built-in PDF viewer. Continuous scrolling and native zoom are delegated to Safari. The page-number buttons use the standard `#page=N` PDF fragment; exact behaviour can vary by iPadOS/Safari version and must be tested on the target iPad.

## Hosting and installation

This is a static site. It must be served from an HTTPS origin for reliable Home Screen installation and service-worker offline caching. Do not open `index.html` directly from Files and expect PWA features to work.

1. Upload the contents of this folder to a static HTTPS host you control.
2. Open the resulting HTTPS address in Safari on the iPad.
3. Use Share → Add to Home Screen.
4. Launch PDF Reader from the Home Screen.

The app makes no application-level network requests for PDFs. Its service worker caches only the app shell. The hosting provider will still receive ordinary web requests for the app files and may have server logs; choose a provider whose privacy practices you accept.

## Security notes

- No analytics, advertising, tracking, third-party scripts, or external runtime dependencies.
- A restrictive Content Security Policy is included.
- The app does not request microphone, camera, contacts, location, or photo-library permissions.
- A selected PDF is available to the page in memory while it is open. As with any web app, malicious code served from the app's origin could potentially read a PDF you select and attempt to transmit it. The CSP limits connections to the same origin, but a compromised hosting account or origin remains a security risk.
- The library metadata is stored in localStorage. Clearing Safari website data can remove the list.

## Known limitations / next development steps

- Test the native PDF iframe on the exact iPadOS build.
- Verify whether `#page=N` navigation works consistently in the embedded PDF viewer. The browser's built-in PDF viewer controls may vary.
- Test whether Home Screen web app storage and file-picker behaviour persist as expected.
- Add proper app icons and refine the UI after on-device testing.
