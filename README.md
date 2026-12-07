# What Once Was

A one-hand piano for [Her's](https://en.wikipedia.org/wiki/Her%27s) — *What Once Was*. Notes fall onto a keyboard; you play them as they land. Press to start turns the sound on. **Original song** plays the [official recording](https://www.youtube.com/watch?v=5mKX21of0sM) (Heist or Hit) and keeps the notes locked to it. **Piano only** uses the built-in piano instead.

The melody only needs seven notes (C# D# F F# G# A# B). They sit on the home row, so one hand can play the whole song. The lower part of the arrangement plays itself, in the original key.

## Play

| Key | Note |
| --- | --- |
| A | C# |
| S | D# |
| D | F |
| F | F# |
| G | G# |
| H | A# |
| J | B |

The letter on the falling note is the key to press. The small text is the sounding octave, so the same key can ring low in the verse and higher in the chorus. The keyboard at the bottom lights up when you play it.

- **The melody** — you play the vocal line and the top note of the figure. The rest plays itself.
- **The full line** — you play every note of the figure, then the vocal.
- **Original song** is the YouTube player at the bottom. The chart follows that player's clock, including after a seek or a buffer stall. The timing slider lines the notes up with the recording.
- **Piano only** is the built-in piano, with accompaniment you can turn off.
- **Listen first** — the arrangement plays through so you can hear it before you commit.
- **Esc** or **Space** pauses. **Press to start** turns sound on; you'll hear one piano note.

Virtual Piano spreads a whole keyboard across every row and asks you to hold Shift for the black keys. This song lives on the black keys, which makes that layout a two-hand stretch. Here the notes the tune actually uses are gathered onto seven adjacent keys.

## Run it locally

```bash
npm install
npm run dev
```

Then open the address Vite prints. `npm run build` writes a static site to `dist/`.

## GitHub Pages

The build uses relative paths. `.github/workflows/pages.yml` publishes `dist/` on every push to `main`, once the repository is on GitHub and Pages is set to deploy from GitHub Actions (Settings → Pages → Source: GitHub Actions). The page has no server and no API key.
