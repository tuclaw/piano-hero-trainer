# What Once Was

A piano for [Her's](https://en.wikipedia.org/wiki/Her%27s) — *What Once Was*, in D♯ minor. Notes fall onto the keys the way a piano roll does. Press to start turns the sound on. **Original song** plays the [official recording](https://www.youtube.com/watch?v=5mKX21of0sM) (Heist or Hit) and keeps the notes locked to it. **Piano only** uses the built-in piano instead.

The keyboard is the usual typing-piano layout. White keys are the letter rows. Black keys, including every sharp, sit between them.

## Play

Lower octave, from C3:

| Key | Note | Key | Note |
| --- | --- | --- | --- |
| Z | C | S | C♯ |
| X | D | D | D♯ |
| C | E | G | F♯ |
| V | F | H | G♯ |
| B | G | J | A♯ |
| N | A | | |
| M | B | | |

Next octave, from C4:

| Key | Note | Key | Note |
| --- | --- | --- | --- |
| Q | C | 2 | C♯ |
| W | D | 3 | D♯ |
| E | E | 5 | F♯ |
| R | F | 6 | G♯ |
| T | G | 7 | A♯ |
| Y | A | 9 | C♯ |
| U | B | 0 | D♯ |
| I | C | P | E |
| O | D | | |

The label on the falling note is the key to press. F♯ is the black key marked 5 (or G in the lower octave), not a white key.

- **The melody** — you play the vocal line and the top note of the figure. The rest plays itself.
- **The full line** — you play every note of the figure, then the vocal.
- **Original song** is the YouTube player at the bottom. The chart follows that player's clock, including after a seek or a buffer stall. The timing slider lines the notes up with the recording.
- **Piano only** is the built-in piano, with accompaniment you can turn off.
- **Listen first** — the arrangement plays through so you can hear it before you commit.
- **Esc** or **Space** pauses. **Press to start** turns sound on; you'll hear one piano note.

The chart follows the recording at each verse and chorus, not with a single offset. The timing slider still nudges the whole chart if your player sits a little early or late.

## Run it locally

```bash
npm install
npm run dev
```

Then open the address Vite prints. `npm run build` writes a static site to `dist/`.

## GitHub Pages

The build uses relative paths. `.github/workflows/pages.yml` publishes `dist/` on every push to `main`, once the repository is on GitHub and Pages is set to deploy from GitHub Actions (Settings → Pages → Source: GitHub Actions). The page has no server and no API key.
