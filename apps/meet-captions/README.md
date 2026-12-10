# Meet captions extension

Sends Google Meet's live captions to your local Apotheosis, as a second transcript source next to the capture daemon's speech-to-text. Captions carry real speaker names, have no speaker echo, and show up about a second after someone speaks.

Nothing is stored unless the capture daemon is recording the meeting (it applies the same consent rules as audio recording). The extension only reads `meet.google.com` tabs and only talks to `http://127.0.0.1:47330`.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick this folder (`apps/meet-captions`).
3. In a Meet call, turn on captions (**CC**).

The copilot and the post-meeting pass use captions whenever a meeting has them, and fall back to speech-to-text when it doesn't.

## Troubleshooting

Meet's markup changes often. In the Meet tab's DevTools console run `localStorage.apotheosisCaptionsDebug = "1"` and reload. The console then logs the captions area it found and every batch it sent. If it never logs a region, the captions area's label changed: update `findRegion()` in `content.js`.
