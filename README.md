# What Once Was

A one-hand, Guitar Hero-style piano for [Her's](https://en.wikipedia.org/wiki/Her%27s) — *What Once Was*.

The melody only needs seven notes (C# D# F F# G# A# B). They sit on the home row, so one hand can play the whole song. Notes fall to a strike line. Bass, the inner guitar, and a quiet pad play themselves, in the original key.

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

The letter on the falling gem is the key to press. The small text is the sounding octave, so the same key can ring low in the verse and higher in the chorus.

- **The tune** — you play the vocal melody and the peaks of the guitar riff. The rest of the picking plays itself.
- **Every picked note** — you play the guitar figure note for note, then the vocal.
- **Listen first** — the arrangement plays through so you can hear it before you commit.
- **Esc** or **Space** pauses.

Virtual Piano spreads a whole keyboard across every row and asks you to hold Shift for the black keys. This song lives on the black keys, which makes that layout a two-hand stretch. Here the notes the tune actually uses are gathered onto seven adjacent keys.

## Run it locally

```bash
npm install
npm run dev
```

Then open the address Vite prints. `npm run build` writes a static site to `dist/`.

## GitHub Pages

The build uses relative paths. `.github/workflows/pages.yml` publishes `dist/` on every push to `main`, once the repository is on GitHub and Pages is set to deploy from GitHub Actions (Settings → Pages → Source: GitHub Actions). The page has no server and no API key.
