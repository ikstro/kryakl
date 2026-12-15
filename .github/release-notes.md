## What's new in 0.20.1

**Dictation into Android Studio and other JetBrains IDEs.** A dictated phrase was often not typed there: the caret blinked in the field and nothing came, until a click and the again key. Kryakl now gives the IDE a moment before pasting, presses Ctrl+V once more when the IDE took nothing, and puts your old clipboard back only after the paste. A phrase is no longer lost when another program has the clipboard open at that moment.

**Known issues.** Long English dictation can still drop a sentence. If something breaks, use Report a problem in Kryakl.

## Install and update

**Install:** download `Kryakl-Setup-<version>.exe` and run it. The installer is not signed, so Windows warns: **More info → Run anyway**. Kryakl starts with Windows and lives in the tray.

**Update:** download the new installer from here and run it: it installs over the old version, and your settings, words and downloads stay. Kryakl tells you when a new version is out.

**Updating from 0.17 or older with Chrome's meeting recorder:** once, load the extension from Kryakl's own folder. Open Recordings › Meetings in Chrome in Kryakl: it shows the steps for each Chrome profile, with a button that opens the right Chrome page. After that the extension updates itself.

**Krya is now Kryakl (0.15):** install over Krya as usual. At its first start Kryakl moves Krya's settings, words, models and transcripts into its own folders; nothing downloads again. Quit Krya first if it still runs.
