SAMBA BEATMASTER - desktop app (works offline)
==============================================

START:   double-click  SambaBeatmaster.exe
         The first start on a computer (or after moving the folder) prepares the analysis engine: a progress window
         says so. It can take a few minutes on an older laptop. Later starts take a few seconds.

NOTHING TO INSTALL. No internet needed. Copy this whole folder to a pen drive or another Windows 64-bit laptop and run it there.

YOUR DATA lives in the "data" folder next to the exe: songs you analysed (library), scores, your name and settings.
  - Moving the folder moves everything with it. Deleting "data" resets the game.
  - "data\logs\backend.log" is the log: send it if something goes wrong.

KEYS:    F11 = full screen on/off     Alt+F4 = quit

SONGS:   MP3, MPEG (.mpeg/.mpg/.mpga/.mp2), WAV, FLAC, OGG, M4A, AAC, MP4 and more. No converting needed.

ONLINE BATTLE ON THE SAME WI-FI:
  Start "Samba Beatmaster (LAN battle).bat" instead of the exe. The window title shows an address such as
  http://192.168.1.20:18771 - open it in the browser of the other device (phone or laptop) to join. Windows may ask once to
  allow the app through the firewall: allow it on PRIVATE networks. Plain single-player needs none of this.

IF IT DOES NOT START
  - A message names the problem and the log file. Common one: "VCRUNTIME140.dll / MSVCP140.dll was not found" -> install the free
    "Microsoft Visual C++ Redistributable (x64)" from Microsoft, then start again.
  - Antivirus programs sometimes slow the first start of a new program: wait for the progress window.
  - Only one copy can run at a time.
