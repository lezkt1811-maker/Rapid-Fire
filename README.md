# Rapid-Fire

## FreeSpeak

A free type-and-listen website: <https://lezkt1811-maker.github.io/Rapid-Fire/>

Type whatever comes to mind, press **START**, and hear exactly what you typed read aloud.

- Your words are never corrected, rewritten or rearranged.
- The voice is **Heart** (`af_heart`) from [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M), the same voice that narrates The Bonobo Code. It is free and open source (Apache 2.0).
- She runs inside the browser. The text is never sent to a server. No accounts, API keys or tracking.
- The voice is downloaded once, about 95 MB, then kept on the device.
- Speech is made while you type, so START answers quickly.
- A dial sets the speed, from 50% to 150%. 100% is the pace of the book's narration.
- **Guess my sentences** adds pauses where a sentence seems to end, for text typed without punctuation. It only changes the timing, never the words.

### Files

| File | What it does |
| --- | --- |
| `index.html`, `style.css` | The page and its look |
| `app.js` | Buttons, speed dial, word counter |
| `speech.js` | Cuts text into pieces and plays them in order |
| `voice-worker.js` | Downloads the voice and turns text into sound |
| `sw.js` | Lets the voice use all processor cores, for speed |
| `.nojekyll` | Tells GitHub Pages to serve the files as they are |

The voice engine loads from jsDelivr and the voice from Hugging Face.

### GitHub Pages

**Settings > Pages > Deploy from a branch**, then **main** and **/ (root)**. Every push to `main` updates the site.

Add `?debug` to the address to see how fast the voice runs on a device.
