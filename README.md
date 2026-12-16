# X Follow Overlay

Free dots on profile pictures at x.com.

- **Green** — you follow each other
- **Blue** — you follow them
- **Yellow** — they follow you
- **Red** — they used to be a mutual

No account with us, no payment, and no API key required. Sync uses only the x.com tab you are already signed into.

![People icon in the X toolbar, under Post. This button opens the panel.](docs/people-icon-toolbar.png)

![X Follow Overlay panel: Following and Followers counts, Sync now, theme switch, and the four dot colors.](docs/panel.png)

It also puts post view counts back on timeline posts. X removed them from the timeline on Dec 15, 2026. This runs in your x.com tab too, with no API key.

![Timeline post action bar with the view count, 923, shown again next to the views icon.](docs/view-counts.png)

## Download

[Download the latest Mac release](https://github.com/KevinLogan84/XFollowOverlay/releases/latest)

The Mac download is the Safari app. Chrome and Edge load the extension folder instead (below).

## Install on Safari (Mac)

1. Download the latest release and open it. If macOS asks, move **X Follow Overlay** to Applications.
2. Open **X Follow Overlay** once.
3. Safari → Settings → Extensions.
4. Turn on **X Follow Overlay**.
5. Allow **x.com** when Safari asks.
6. Open x.com and sign in.
7. Click the people icon under **Post**, then **Sync now**.

## Install on Chrome or Edge

1. Download the project (or clone it) so you have the folder that contains `manifest.json`.
2. Open `chrome://extensions` (Edge: `edge://extensions`).
3. Turn on **Developer mode**.
4. Click **Load unpacked**.
5. Choose that folder.
6. Open x.com, sign in, and click **Sync now** on the people icon under **Post**.

You can also open the extension’s toolbar button. It walks through the same two steps: sign in and sync.

## First sync

1. **Sign in on x.com** in this browser.
2. **Run Sync.** The extension reads follows directly from that signed-in tab.

Only one sync runs at a time, so long follower syncs stay responsive without freezing Safari or force-closing the x.com tab. Big accounts sync slower because x.com limits how fast any signed-in tab can read follow lists. Leave the tab open. When X asks the extension to slow down, it waits and then continues from its saved checkpoint. Repeat syncs check only new follows until the next scheduled full refresh.

## Troubleshooting

- **Sync asks you to sign in.** Open x.com in this browser, sign in, and run Sync again. A saved sync from another account is not used.
- **Sync sits on “Waiting for x.com rate limit”.** Leave the x.com tab open. That wait is X’s own limit. Large accounts hit it sooner.
- **“last update 12s ago” counts seconds since sync last made progress.** A rate limit shows “Waiting for x.com rate limit, resuming in 4:10”. A silent page is retried once after 2 minutes, or after 20 seconds when that request times out, and shows “Sync stalled on this page…” after one more wait of the same length. Your place in the list is saved.
- **No dots.** In Safari, confirm the extension is on and x.com is allowed. In Chrome, confirm the extension is enabled and you loaded the folder that contains `manifest.json`. Then reload x.com.
- **Safari does not list the extension.** Safari → Settings → Extensions. For a copy you built yourself, Safari’s Develop menu has **Allow Unsigned Extensions**.

## Uninstall

**Safari:** Safari → Settings → Extensions → X Follow Overlay → Uninstall. Then delete **X Follow Overlay** from Applications.

**Chrome or Edge:** open the extensions page, find X Follow Overlay, and choose Remove.

## Feedback & support

Questions or trouble: [kevinlogan@mail.grokbot.com](mailto:kevinlogan@mail.grokbot.com)
