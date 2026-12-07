# Genghis Pet v5: Setup (Windows 10 / 11, 64-bit)

Genghis Pet is a little 3D Genghis that lives on your screen. You **talk to him out loud** (or type), your words go to your **real Genghis in the Grok Bot app**, and his answer comes back as a speech bubble **and a spoken voice**.

No API keys and no accounts are needed. Speech-to-text and the voice both run on your PC, offline. The only thing you connect is your own Grok Bot routine (Step 3).

---

## The 5-step test checklist

Tick each box. If one fails, look at "If something goes wrong" below.

**☐ 1. Unzip and start him**
Right-click `GenghisPet-v5.0.0-win32-x64.zip` → **Properties**. If you see an **Unblock** box at the bottom, tick it and click OK. Then right-click the zip → **Extract All…** → **Extract**. Open the new folder and double-click **GenghisPet.exe**.
If a blue **"Windows protected your PC"** box appears, click **More info** → **Run anyway**. It shows up because the app isn't code-signed, and you only see it once.
✅ *Pass:* a red 3D Genghis appears near the bottom-right of your screen and says "Genghis online."

**☐ 2. Play with him (no setup needed)**
Click him (he hops and says something). Drag him somewhere else. Right-click him (a menu appears) → **Test bubble + voice**.
✅ *Pass:* he hops, he moves where you drag him, and you **hear** "Reporting for duty, chief" in a natural male voice.

**☐ 3. Connect him to your real Genghis** (about 5 minutes, once)
Right-click him → **Settings…** → **Copy routine setup prompt**. Paste that into Genghis's chat in the Grok Bot app and send it. When Genghis says the routine **genghis-pet-chat** is ready, open that routine in the Grok Bot app (Genghis's name at the top → **Details** → **Routines** → **genghis-pet-chat** → **Webhook**). Copy **POST to** into the pet's **Webhook URL** box and copy **key** into **Webhook key**. Click **Save + send test message**.
✅ *Pass:* within a minute or two a reply bubble pops up over Genghis and he says it out loud.

**☐ 4. Talk to him**
Press **Ctrl + Alt + V**. You'll hear a little *ding-ding* and the bubble says **Listening…**. Say something like *"Genghis, what's on my plate today?"* and then just stop talking. He notices the silence on his own. (Or press Ctrl+Alt+V again, or click him.)
The first time, Windows may ask to allow the microphone. Click **Yes**.
✅ *Pass:* he shows your words in quotes, gets a thinking look (eyes up, glowing ring), then **answers out loud** with the bubble.

**☐ 5. Check the extras, then quit**
Right-click him: try **Desktop only (behind windows)**, then switch back to **Stay on top of windows**. Try **Start with Windows** if you want it. Then right-click → **Quit Genghis** and start him again.
✅ *Pass:* he comes back **in the same spot, same color and size**, and Ctrl+Alt+V still works.

Tell me which boxes passed. If anything failed, right-click him → **Open settings folder** and send me the file **genghis.log** (it never contains your key).

---

## Everyday controls

| Do this | What happens |
|---|---|
| **Ctrl+Alt+V** | Talk (press, speak, pause). Press again to stop early. |
| **Double-click** him / **Ctrl+Alt+Space** | Type a message (🎤 button in that box also talks) |
| **Click** him | Hop and a quip. While he's talking: hush. While listening: done. |
| **Right-click** him | Menu: Talk, Type, voice on/off, Wander, On top / Desktop only, Start with Windows, Dance, Reset position, Hide, Settings, **Quit** |
| **Drag** him | Move him (he remembers the spot) |
| Tray icon by the clock (click **^** if hidden) | Left-click: show/hide. Right-click: same menu. |

**Hands-free back-and-forth:** right-click → **Keep listening after he answers**. After each spoken answer he listens again automatically.

**Voice options** (Settings → Voice): natural voice (default) or Windows voices, speaking speed, a **Test his voice** button and a **Test my mic** button.

**Look:** Settings → Shape (teardrop default), Color (15 swatches, lipstick red default, or any custom color), Size.

**How fast is it?** Turning your speech into text takes about 1 second on a typical PC, and his voice starts about half a second after the reply arrives. Most of the wait is **Grok Bot itself** thinking and running the routine, usually somewhere from several seconds to about a minute, like a normal Genghis reply. He keeps his thinking look the whole time, and after 45 seconds the bubble says "Still thinking."

---

## If something goes wrong

- **"Windows protected your PC" every time:** you ran it from inside the zip. Extract first (step 1).
- **Nothing appears at all:** check the tray (click **^** by the clock) and left-click his icon. Or right-click it → **Reset position**.
- **He's a black/white box, or invisible:** close him and start him again. If WebGL fails he switches to software drawing automatically on the next start. You can also start `GenghisPet.exe --disable-gpu`.
- **"Windows blocked the mic":** Windows Settings → **Privacy & security** → **Microphone** → turn on **Microphone access** and **Let desktop apps access your microphone**.
- **"Didn't catch that":** speak a bit closer or louder, and check the default mic in Windows Sound settings (Settings → **Test my mic**).
- **No voice:** Settings → Voice → **Test his voice**. If the natural voice fails, pick **Windows voices**. Also check the volume.
- **Red bubble "HTTP 401/403":** wrong key. Copy it again from the routine panel. **"HTTP 404":** wrong URL, or the routine was deleted. **"Not connected yet":** do Step 3.
- **"You're offline":** your internet is down. He reconnects by himself when it comes back, and replies sent while he was offline still show up.
- **Replies stop arriving after a while (or Genghis says the reply channel hit the daily limit):** ntfy.sh, the free service that carries his replies, limits each internet address to about 250 replies a day, and Grok Bot's servers share addresses. Make a free account at **ntfy.sh** → **Account** → **Access tokens** → create one, paste it into Settings → **ntfy access token**, Save, then click **Copy routine setup prompt** again and send it to Genghis.
- **Ctrl+Alt+V does nothing:** another app may own that shortcut. Use right-click → **Talk** or the 🎤 in the chat box instead.
- **Antivirus complains:** the folder has small helper programs for speech (`resources\voice\…\whisper-cli.exe`, `piper.exe`). They come from the open-source whisper.cpp and Piper projects. Allow them, or set Voice to Windows voices.

## Privacy, short version
- Settings live in `%APPDATA%\Genghis Pet\` on your PC. The webhook key is stored there in plain text and is never written to the log.
- Your voice never leaves your PC. Only the text of what you said goes to **your own** Grok Bot routine.
- Replies come back through **ntfy.sh**. Anyone who knows the long random topic name could read them, so keep it private. Genghis is told never to put passwords, codes or other private info in those replies.
- A message from the pet is **not** permission for Genghis to send, post, buy or delete anything. He'll draft it and ask you in the Grok Bot app.

## Uninstall
Right-click him → **Quit Genghis**. Turn off **Start with Windows** first if you turned it on. Then delete the folder. To also remove settings, delete `%APPDATA%\Genghis Pet`. You can delete the genghis-pet-chat routine in the Grok Bot app too.
