# Taster

A keyboard configurator for Linux, for keyboards with VIA-compatible firmware (QMK), such as the
Keychron Q3. It does what the VIA web app does, but runs on your own computer and needs nothing
besides Python 3 and a browser.

![Taster in use: Caps Lock becomes Ctrl, lighting presets are tried and saved, then a firmware update runs from choosing the file to restoring the settings](docs/demo.gif)

- **Keymap:** change what every key does, on every layer, including the knob (press, turn left,
  turn right). Shortcuts like Ctrl+C, tap-or-hold keys, layer keys, media and mouse keys. Ctrl+Z undoes.
- **Lighting:** presets, brightness, effect, speed and color, shown live on the keyboard until you save.
- **Macros:** keys that type text or press key sequences.
- **Key tester:** shows which switches work, read straight from the keyboard.
- **Firmware:** installs new firmware step by step, with a backup before and your settings put back after.
- **Settings:** backup to a file and restore, factory reset of the keymap, keyboard details.

Everything is stored on the keyboard itself, so it keeps working on any computer, with Taster closed.

## Install

Run these on the computer the keyboard is plugged into, in this folder:

```sh
./install.sh
```

```sh
sudo sh -c 'install -m 644 70-taster.rules /etc/udev/rules.d/ && udevadm control --reload-rules && udevadm trigger --subsystem-match=hidraw --action=change'
```

If this setup is useful to you, please ⭐ star the project. Would make me happy.

The second command installs a permission rule so Taster can talk to the keyboard without sudo. It's
the only step that needs sudo. If Taster can't reach the keyboard afterwards, unplug it and plug it back in once.

Only if you want to install firmware with Taster:

```sh
sudo apt install dfu-util
```

Then start **Taster** from the app menu, or run `taster` in a terminal. It opens in a Chromium,
Chrome or Brave app window if one is installed, otherwise in your default browser, and stops by
itself shortly after you close the window.

To update Taster, run `./install.sh` again.

## Installing firmware

The Firmware tab guides you through five steps:

1. **Choose:** pick the firmware file (`.bin`, or a `.zip` with one `.bin` inside). For known
   keyboards Taster links to the maker's download page; it never downloads anything itself.
   It checks the file before anything happens:
   - matches a checksum in Taster's list (`taster/firmware.json`): the official file;
   - contains your keyboard's USB ID: made for your keyboard;
   - names another keyboard, or isn't for an STM32 chip: blocked;
   - says nothing about its keyboard: you confirm that it's the right one.
2. **Prepare:** saves a backup to your Downloads folder and checks that `dfu-util` and the
   permission rule are installed.
3. **Update mode:** restarts the keyboard into firmware-update mode, or shows how to use its reset
   button if the firmware can't do that.
4. **Install:** `dfu-util` writes the firmware (a few seconds).
5. **Done:** offers to put your keymap, knob, macros and lighting back. If the new firmware numbers
   keys differently (VIA protocol 10, 11 and 12 do), Taster converts them.

An interrupted install can't break the keyboard: the update mode is built into the chip. Start
Taster while the keyboard waits in update mode, and it offers to install again.

Only STM32 keyboards (such as the Keychron Q series) are supported.

## Uninstall

```sh
taster --uninstall        # or ./uninstall.sh in this folder
sudo sh -c 'rm -f /etc/udev/rules.d/70-taster.rules && udevadm control --reload-rules'
```

That removes everything the installer, the rule command and Taster itself created:

| What | Where |
|---|---|
| Program and install record | `~/.local/share/taster/` |
| Command | `~/.local/bin/taster` |
| PATH lines (only if `~/.local/bin` wasn't on PATH) | a marked block in `~/.bashrc` (or `~/.zshrc`) |
| App-menu entry | `~/.local/share/applications/taster.desktop` |
| Permission rule | `/etc/udev/rules.d/70-taster.rules` |
| Layout files you loaded | `~/.config/taster/` |
| Folders that didn't exist before | removed again if empty |

Backup files you saved and `dfu-util` stay. The keyboard keeps its settings.

## Notes

- **Permission rule:** it only opens the keyboard's VIA configuration interface (HID usage page
  0xFF60, usage 0x61) to the logged-in user, not the interfaces you type with. It also covers STM32
  chips in firmware-update mode (USB ID `0483:df11`), which a keyboard only is while it waits for
  new firmware.
- **Other keyboards:** the Keychron Q3 ANSI Knob layout is built in. For another keyboard, load its
  VIA definition (`.json`, or the `.zip` from Keychron's site) when Taster asks. Only the Q3 has been tested.
- **Macros:** typed text uses the US layout and plain ASCII. Macro steps can use basic keys and
  modifiers, but not layer keys or other special keys.
- **Security:** the local server listens only on 127.0.0.1, needs a random key per session and
  rejects requests from other web pages. Taster has no network code.

## Development

Try it without a keyboard, with a simulated Q3:

```sh
TASTER_FAKE=tests/fake_device.py python3 -B taster/taster.py
```

Automated tests drive headless Chromium against the simulated keyboard, e.g.
`cd tests && python3 cdp.py smoke.py` (also `firmware.py`, `tour.py` for screenshots of every tab,
`perf.py` for CPU use and scrolling speed).

- `taster/taster.py`: local server, keyboard access over hidraw, firmware install (runs `dfu-util`).
  Python standard library only.
- `taster/firmware.json`: known firmware, links and checksums only.
- `taster/web/`: the interface in plain JavaScript, no build step. `via.js` (protocol),
  `keycodes.js` (keycode tables per VIA protocol version), `kle.js` (layout parser), `menus.js`
  (lighting menus), `app.js` (everything else).

Tested on a real Keychron Q3 ANSI Knob (firmware v1.7, VIA protocol 11) with every tab except
Firmware, which so far is tested only against a simulated update mode.

## How it was made

Most of the code was written by Claude (Anthropic's AI model) through Claude Code. I decided what it
should do and how it should look, and tested it on my own keyboard.

## License

GPL-3.0, see `LICENSE`. Taster uses keycode tables and lighting menus from the VIA project
(the-via/app, the-via/reader), which are GPL-3.0. The bundled Keychron Q3 layout
(`taster/definitions/3434_0121.json`) is the keyboard's VIA definition from the-via/keyboards
(GPL-3.0).

Taster is not affiliated with Keychron or the VIA project.
