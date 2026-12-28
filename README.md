# PDF Reader — first prototype

A small, local-first web app designed for iPad Safari. It has a collapsible/resizable document list, local PDF selection, a PDF display area, page-number controls, and a remembered list of filenames.

## How it works

PDFs are drawn by the bundled PDF.js library (see vendor/LICENSE). Tap the left or right half of a page to go back or forward; swipe to scroll. A copy of each PDF is saved in the browser's storage (IndexedDB) on the iPad. Keep the originals in Files, because clearing website data removes the copies. Upload the whole folder, including vendor/.

## Hosting and installation

This is a static site. It must be served from an HTTPS origin for reliable Home Screen installation and service-worker offline caching. Do not open `index.html` directly from Files and expect PWA features to work.

1. Upload the contents of this folder to a static HTTPS host you control.
2. Open the resulting HTTPS address in Safari on the iPad.
3. Use Share → Add to Home Screen.
4. Launch PDF Reader from the Home Screen.

The app makes no application-level network requests for PDFs. Its service worker caches only the app shell. The hosting provider will still receive ordinary web requests for the app files and may have server logs; choose a provider whose privacy practices you accept.

## Security notes

- No analytics, advertising, tracking, third-party scripts, or externally loaded dependencies.
- A restrictive Content Security Policy is included.
- The app does not request microphone, camera, contacts, location, or photo-library permissions.
- A selected PDF is available to the page in memory while it is open. As with any web app, malicious code served from the app's origin could potentially read a PDF you select and attempt to transmit it. The CSP limits connections to the same origin, but a compromised hosting account or origin remains a security risk.
- The document list is stored in localStorage and the PDF copies in IndexedDB. Clearing Safari website data can remove the list.

## Still to test on the iPad

Tap and swipe behaviour, large PDFs, rotation, and offline use. Password-protected PDFs are not supported.
