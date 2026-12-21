# What's new in Pear Drops

Versions follow `major.minor.patch`. Each release's notes are written when it's published.

## 0.1.44 (current)
- Pear Drops reconnects to Kick on its own when it opened before the network was up

## 0.1.43
- Stream Multiview can open Connected apps here, and its card opens Stream Multiview there

## 0.1.42
- A step-by-step guide links Stream Multiview after you sign in

## 0.1.41
- An event's strip keeps a day's watch-time minutes: 1h 30m shows as +1h30, not +2h

## 0.1.40
- The Weekly Reward's strip shows eight weeks, from the left, a missed week an empty box

## 0.1.39
- The Weekly Reward has its own colour: sky blue

## 0.1.38
- The Weekly Reward's tab is always second, after the daily crate's

## 0.1.37
- The Weekly Reward can be claimed, stays on the card until its week ends, and four crates' tabs fit

## 0.1.36
- Leaving a stream just as it starts no longer crashes the app
- Leaving a stream just as it starts no longer crashes the app, even when the last page arrives late
- Lighter while hidden: Stream quality caps the light panel's player, and the chat and dashboard rest out of sight

## 0.1.35
- A channel that ends a stream and starts a new one is watched again straight away
- Nothing left to farm: no repeated status, and Why isn't this farming? says you're all caught up

## 0.1.34
- Connected apps no longer leave a folder behind in /tmp each time Pear Drops stops (Grapevine 0.11.2)
- Event crates: the last day says it's the last one, and an ended event's crate goes away

## 0.1.33
- Event crates: a day that gave only watch time shows on the strip, and the menu bar's strip has a slot for each of 8 days

## 0.1.32
- Tray: a drop with many rewards fits, the claimed and later ones folded into tiles of their own

## 0.1.31
- Big drops read well: rewards close together share a chart marker, many channels show as live and offline counts, and Connect shows up front; What's new loads with a slow keychain

## 0.1.30
- Ready for Electron 45: Connected apps' pairing keys use the system keychain's async methods
- Connected apps' pairing keys are saved again with the system's new key when the keychain changes it
- History's charts follow the clock when it goes back or forward: the hour that comes round twice gets its own bar, and each day starts at midnight
- With no drop to farm, Pear Drops watches a stream for Kick's daily reward and event crates (unless Stream Multiview is watching as you)
- Watching for daily rewards: a stream in your language comes first
- Unmute the stream: a Mute / Unmute button beside it (muted again at every launch)
- Change stream: pick the stream watched for daily rewards from a list

## 0.1.29
- The Search button in the title bar opens the search box when clicked again
- The search box lists each reward of a finished drop once, not twice

## 0.1.28
- A drop image that's still downloading isn't fetched again and rewritten, which could leave it showing as missing for 5 minutes

## 0.1.27
- Opening a row at the bottom of Settings › Developer's lists or a connected app's Activity keeps it open, instead of the list flickering and the row disappearing

## 0.1.26
- Credit lost only counts while farming: watching a drop on kick.com while Pear Drops is idle no longer shows as lost
- Settings › Search box: turn the search box or its Recent off, and see, remove and clear what it remembers
- Why isn't this farming? (Developer tools): the farmer's checks for a drop, in order, and the first that failed

## 0.1.25
- Settings › Developer: Copy diagnostics for a report, the app's errors, its requests to Kick and the player's watch events, and Developer tools with Inspect
- Ctrl/⌘+K finds and does anything in the app: drops, channels, every button, tab and setting

## 0.1.24
- An event's prize fits its reveal, and the prizes it has given run in the order they were won
- npm run worktree -- --clean removes worktrees whose pull request was squash-merged

## 0.1.23
- The crate tabs sit on the card with no bar behind them, and an event's empty days are square slots

## 0.1.22
- Every Kick crate gets its own tab: Trick or Treat shows its prizes by name, and claim buttons glow in each crate's colours
- The stream keeps playing behind the daily reward card, Settings and What's New instead of disappearing

## 0.1.21
- Electron 44.9.3, past the certificate advisory that fails npm audit in CI
- Event crates like Kick's Trick or Treat get their own animated section, and the reveal stays until you're done

## 0.1.20
- The finish time gets its own row in the tray and dashboard, so it no longer wraps

## 0.1.19
- ETAs say the day when it isn't today: the weekday in the next six days, the date after that

## 0.1.18
- Daily reward: counts Stream Multiview's signed-in Kick players as watching, and checks again when its card opens

## 0.1.17
- The tray shows the daily reward's chest in a filling ring while no stream plays for the drops

## 0.1.16
- On macOS the tray icon matches the menu bar (white or black) while quiet, and keeps its colour while farming, in trouble, or the daily reward waits

## 0.1.15
- The tray icon is the logo while no stream is live, and a hopping chest while the daily reward waits

## 0.1.14
- Daily reward: no dead-end Welcome Reward row, and no ring on the chest once claimed
- Drops limited to certain channels get queue rows of their own, named after the drop and pictured by its channels

## 0.1.13
- The daily reward chest's landing burst animates again
- The daily reward's crate opens properly when there's no video

## 0.1.12
- Kick's daily reward: a chest in the title bar and tray, claimed with Kick's reveal
- Connected apps: Stream Multiview can show Kick's daily reward chest, and the card lists what the apps share a line each

## 0.1.11
- The tray popover no longer grows wider and wider on Windows

## 0.1.10
- Updates come from the renamed StreamOrchard org, and older installs follow without a warning
- A quick restart keeps the exact time the stream started

## 0.1.9
- Notices: leaving a stream shows a proper notice instead of a broken toggle, and each kind has its own colour
- Activity log: clearer Kick player wording, a steady heartbeat, and why players sign back in minutes after farming stops
- Playwright comes with npm install, so the launch tests no longer need a separate setup step
- Security: Kick's pages can't open other apps or reach the app, Connected apps ask before pairing, and safer updates and releases

## 0.1.8
- Chart: a stream that just started draws cleanly, its label stays clear of the line, and the radar sits in the middle
- Chart: the radar is a full circle, and the past starts at the first reading

## 0.1.7
- History, drops and the startup cache are kept in one database: quicker to start as history grows, and nothing half-saved after a crash
- Back up your data every day or week, and put the newest good copy back if it's ever damaged
- Connected apps: an Activity log of every message between Pear Drops and the linked app
- Dashboard: with nothing playing, the chart shows why: what resuming would bring, a radar while it waits, or the rewards collected

## 0.1.6
- Done cards keep History and Details beside the drop, and missing artwork shows its placeholder
- Connected apps: link with Stream Multiview, so its Kick players leave the drop credit to Pear Drops
- Connected apps: a Test button, and start-change checks every release is recorded in Grapevine
- Grapevine's check runs as npm run grapevine:check, never npx
- README: how to install Pear Drops, step by step, before the features

## 0.1.5
- Rare says how many hours it has seen so far, and counts watch sessions from the history
- npm install no longer changes package-lock.json: releases keep its version in step
- A quick restart carries the run on: the stat cards keep counting, and Claimed really counts today

## 0.1.4
- Dashboard polish: clearer counts and labels, grouped activity, calmer switches, and no focus ring after a click
- The dashboard fills its space: a plan under the Queue, roomier rewards, and what's next while paused or waiting
- Small windows fit: every panel adapts, so nothing scrolls or is cut short on a 13" laptop
- After a restart nothing looks empty or contradictory: session sparkline, Activity from history, and a note on short Streams lists
- Coming soon replaces the plan: drops Kick has announced, with when they start
- Event drops find their channels through the event's own stream list
- Drops link to their About page, and a refused claim says why (with Link your account)

## 0.1.3
- History no longer counts an interrupted watch session as still going
- History shows a first day by the hour, and watch sessions show the stream title
- Images that won't load show a tidy placeholder, and every Streams category shows its name and count

## 0.1.2
- The forecast reaches a drop's finish however far out it is
- Streams that end, raid or freeze are noticed in seconds and shown at once
- Desktop notifications, with a switch for each kind and a way to check they work
- Updates show a download arrow while downloading, and a spinner while checking
- Every Settings tab fits without scrolling (only the changelog scrolls)

## 0.1.1
- A social preview image for the repo
- Fix a flaky startup cache test on Windows
- Reopening the tray popover no longer rings the Pause button
- Installs no longer leave a change in package-lock.json
- A stream ending no longer opens Kick's player in your browser

## 0.1.0
- First version: collects Kick emote and badge drops with Kick's own player and chat (muted at the window), claims each reward the moment it unlocks, and moves on between categories
- Drop queue: drag to reorder, or let Smart order sort it, watching what runs out of time first and catching rarely live drops while they're on (Settings › Farming sets how much that counts)
- Live dashboard with a forecast chart, live monitor, ETAs and session stats, sized to fit a maximized window
- Recovery from stalls, offline or crashed streams, raids, category changes and sleep, plus an alarm when another stream on your account takes the credit
- Done tab: finished and missed drops, saved with their artwork after Kick takes them down
- History: a permanent log with an overview, per-drop views, timeline, watch sessions and channels
- Follow or unfollow the channel you're watching, from the player's header
- Updates from GitHub, with each release's notes and a What's new timeline (Settings › Updates)
- Menu bar / tray mode with a progress ring icon and popover
- Your computer's own font, or the bundled Inter that looks the same everywhere (Settings › App › Font)
- Encrypted login storage, with an option to forget it on quit
