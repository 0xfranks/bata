# Bata

A small drum practice page written in strict TypeScript. It builds to plain HTML, CSS, and JavaScript with local drum sounds. No runtime dependencies, accounts, or backend.

## Run

Requires Node.js 22.12+ and Python 3 for the supplied local server.

```sh
npm ci
npm start
```

Open **http://localhost:8000**. For a phone on the same Wi-Fi, use `http://<your-computer-LAN-IP>:8000`. The server listens on all interfaces. Phone and computer may need permission to connect through your local firewall.

To deploy to any static host:

```sh
npm run build
```

Upload the contents of `dist/`. The page also works at a subdirectory. Serve it over HTTP or HTTPS; opening `index.html` directly as a file prevents browsers from loading the modules and audio reliably.

## GitHub Pages

The workflow in `.github/workflows/pages.yml` checks TypeScript, runs the tests, builds the static page, and deploys `dist/` on every push to `main`. Pull requests run the same checks without publishing. It can also be run manually from the Actions tab.

One-time repository setup: open **Settings → Pages → Build and deployment**, and select **GitHub Actions** as the source. No personal access token or deployment secret is needed by the workflow. After the first successful deployment, the site is available at **https://franco-giordano.github.io/bata/**.

The deployment uses relative asset paths, so JavaScript and samples work under `/bata/`. GitHub Actions publishes only the generated `dist/` directory.

## Install and practice offline

Open Bata over HTTPS and use your browser’s install option. On iPhone or iPad, use Safari’s **Share → Add to Home Screen** and enable **Open as Web App** if shown. Local testing also works on `http://localhost`.

Open the installed app once while online so Bata can save the exercises and sounds for offline practice. Custom grooves stay in local storage. When a new version downloads, close all open Bata tabs or app windows and reopen Bata to use it.

## Practice

- A–J reproduce the supplied *Ejercicios de Lectura I — Bombo y Tambor*. Each line on the sheet is four repetitions of one bar. The player shows that bar and loops it. A uses quarter-note hi-hat; B–J use eighths. Snare stays on 2 and 4.
- Lectura II shows one bar per cell or combination in the library. Pad Arduino uses four repetitions for a scored take.
- Press Play or Space. Adjust tempo from 30–240 BPM with the number, slider, ±5 buttons, or tap tempo. Changes apply during playback.
- Count in plays four clicks before the groove. Loop repeats the pattern; switch it off to finish the current pass. Click only runs the metronome without the kit. Metronome and count in start off; loop starts on.
- Sound & volume controls each instrument and the click separately; move a slider to zero to mute it.
- Playback stops when the page goes into the background, so returning to a phone tab does not trigger a burst of missed notes.

## Arduino pad

Open **Pad Arduino**, choose a Lectura II exercise and a tempo, then start. A four-beat count-in leads into four bars. Use **Metrónomo** to turn the clicks on or off during practice. Timing feedback shows how early or late each hit landed and counts missed and extra hits. Switch between **Pentagrama** and **Carril** during the same take. The staff snaps hits to the nearest sixteenth note, and the lane shows when they arrived.

The browser remembers your last Pad Arduino practice selection. Choose **Modo libre** to write detected hits on a blank score. The playhead follows the current measure down the page. An empty measure repeats until you play a hit. After stopping, tap the measures you want and choose **Guardar ritmo** to add them to your library.

Upload [bata-arduino.ino](assets/bata-arduino/bata-arduino.ino) to the pad. It sends the pad ID, peak intensity, and hit onset in CSV at 115200 baud, preceded by a line with the 10 ms peak window and 30 ms minimum hit interval. Use **Conectar Arduino** in desktop Chrome or Edge on localhost or HTTPS. Close the Arduino IDE Serial Monitor if it has the port open. Use Space or **Golpe de prueba** to try the exercise with the keyboard.

**Ajustes de calibración** lets you enter a USB correction or estimate one by hitting the pad along with at least eight metronome clicks. You can keep playing for more samples. After the minimum, two clicks in a row without a hit end the test. The estimate combines the timing of your hits with the delays in the setup. Apply it to shift how Arduino hits are judged. Your choice is saved in this browser.

When the exercise finishes, **Resultados** shows timing totals and a breakdown by bar. **Escuchar mis golpes** plays the snare sample at the detected times, including extra hits. You can reopen the most recent completed take during the same visit.

## English / Español (Argentina)

Use the language selector in the header at any time, including during playback or while editing a draft. The page remembers your choice; a first visit opens in Argentine Spanish for everyone, independent of the browser language. Custom groove names and notes stay unchanged.

Spanish uses Argentine terminology and voseo: **bombo**, **tambor/redoblante**, **compás**, **pulso**, **negras**, **corcheas**, and **semicorcheas**. The collapsible bilingual drum glossary lets you compare terms without switching the whole page.

Translations live in `src/i18n.ts`. Both dictionaries share a TypeScript key type; tests also check matching interpolation parameters. Labels, exercise descriptions, status messages, validation errors, confirmations, and accessibility text use translation keys. Plural forms use `Intl.PluralRules`. JSON instrument IDs stay language-independent.

## Custom grooves

Use **Create groove** for an empty pattern, or **Edit a copy** to start from an exercise. Choose one to four bars when starting from scratch. Rhythms captured from the pad retain all the selected bars and can be trimmed in the editor. Tap cells to cycle rest → hit → accent. The sixteenth-note grid scrolls horizontally on narrow screens. Tap an instrument name to audition its sound; Preview plays your draft.

Save stores the groove in this browser's local storage. Export a backup before clearing browser data, changing browser profiles, or moving devices. Import adds grooves without replacing existing ones. Files are validated before saving and must be smaller than 1 MB.

The version 1 format is:

```ts
{
  version: 1,
  patterns: [{
    id: 'my-groove',
    name: 'My groove',
    bars: 1,
    bpm: 80,
    tracks: {
      hihat: [1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0],
      snare: [0,0,0,0,1,0,0,0,0,0,0,0,1,0,0,0],
      kick:  [1,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0]
    }
  }]
}
```

Export produces valid JSON (the example above uses TypeScript object syntax for readability). Every bar has 16 steps: `0` rest, `1` hit, `2` accent. Tracks must contain exactly `bars * 16` values. Imports assign fresh IDs to avoid collisions. All patterns use 4/4 with straight subdivisions.

## Extend and check

- `src/model.ts`: typed pattern format, validation, built-in exercises, and rhythmic events.
- `src/audio.ts`: Web Audio sample player with an audio-clock scheduler. Replace WAVs in `assets/sounds/` to change the kit.
- `src/notation.ts`: SVG percussion notation for quarters, eighths, and sixteenths, including rests and accents.
- `src/app.ts`: controls, library, editor, and browser storage.
- `src/i18n.ts`: English and Argentine Spanish dictionaries, interpolation, plural forms, and language preference.
- `style.css`: responsive layout, including the mobile grid.

```sh
npm run check
npm test
```

Tests cover the PDF transcription, import validation, accents and multi-bar data, count-in, metronome events, audio-clock scheduling, looping, live tempo changes, interrupted or canceled playback, and packaged assets. JSDOM tests exercise navigation, editing, draft playback/export, save/reload, import/deletion, and language switching. Run `npm run test:ui` for just the DOM tests. TypeScript and JSDOM are development dependencies only; neither is shipped with the page.

Real Firefox checks also verify both languages at widths of 320, 375, 768, and 1280 pixels; a nonzero Web Audio signal from the three decoded samples; live tempo changes; metronome-only playback; count-in; automatic stopping; and custom save/reload with a scrolling mobile editor. Screenshots were inspected for the desktop, phone, and editor views. This verifies browser audio generation, not a particular phone's physical speaker or audio settings.

To repeat browser QA, keep `npm start` running. In a separate terminal, start a **dedicated test profile**:

```sh
mkdir -p /tmp/bata-browser-profile
firefox --headless --no-remote --profile /tmp/bata-browser-profile --remote-debugging-port 9222 about:blank
```

Then run `npm run test:browser` in another terminal. It uses Node's built-in WebSocket client and Firefox's WebDriver BiDi endpoint; no driver package is needed. Results and screenshots go in ignored `test-results/browser/`. The test saves a temporary groove and restores the test profile's previous grooves/language afterward. `BATA_URL` and `BATA_BIDI_URL` can override the local server and browser endpoint.

## Sources

The Lectura I exercises were transcribed from the supplied practice sheet. The kick, snare, and hi-hat WAV files were copied from the local `~/repos/VisionPowered-AirDrums/sounds` checkout of [VisionPowered-AirDrums](https://github.com/Electrolight123/VisionPowered-AirDrums), copyright 2025 Abhishek Bala. Its MIT license is preserved in `assets/sounds/LICENSE`.
