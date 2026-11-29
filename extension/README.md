# Polyglotta Immersion

Update and restart the Polyglotta server first. Startup applies the extension database migration. Enter the same address you use to open the journal. For a local server on port 80, use `http://127.0.0.1` and set `POLYGLOTTA_ORIGIN=http://127.0.0.1` on the server. The default development address is `http://127.0.0.1:8000`.

Run `python3 extension/package.py` from the repository root.

- **Chrome / Edge** — Open `chrome://extensions` or `edge://extensions`, enable Developer mode, choose **Load unpacked**, and select `extension/dist/chromium`.
- **Firefox 140+** — Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `extension/dist/firefox/manifest.json`. Temporary installations expire on browser restart. Persistent installation in release Firefox requires a signed package.

Open the extension, enter the journal address and choose **Connect account**. Sign in on your Polyglotta host, approve the connection, then paste the five-minute code into the popup. Add at least one tracked language in the web app.

Open a video on www.youtube.com and click **Start tracking**. Playback in that tab counts until you stop tracking, close the tab, or restart the browser. Playback checks run approximately every second and save in small batches. The last few seconds can be lost if the tab or browser exits abruptly. Each complete minute appears in the journal after sync. Shorter visits accumulate per video, audio language and local day. Sync runs about once a minute and retries while the browser is running.

Open the popup to see seconds, sync status, and language assignments. YouTube's audio metadata varies by player and video. Choose a journal language manually when detection is unavailable. A correction updates that record and remembers the mapping for future recordings with the same detected code.

The extension stores its device credential, video history and pending time in this browser profile. It sends playback records only to your configured Polyglotta host. **Disconnect account** revokes the credential and clears local history, including unsynced entries.
