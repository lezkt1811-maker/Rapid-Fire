# Rapid-Fire

## FreeSpeak

A free type-and-listen website. Type whatever comes to mind, press **START**, and hear exactly what you typed read aloud.

- Your words are never corrected, rewritten or rearranged.
- It uses the voices already on your device through the browser's Web Speech API. They are not premium AI voices, and how natural they sound depends on your device.
- **Guess my sentences** adds pauses where a sentence seems to end, for text typed without punctuation. It only changes the timing, never the words, and works for English. Turn it off to hear your text with no guessing.
- A dial sets the voice speed, from 30% to 150% of normal.
- It only uses American English women's voices. Android browsers don't reveal who a voice is, so there the phone's own text-to-speech setting decides. The page explains how to change it.
- No accounts, API keys, tracking or server. The page's security policy blocks it from sending data anywhere.
- Online voices, which some browsers offer, send text to the browser's maker. They stay hidden unless you turn them on.

### Files

| File | What it does |
| --- | --- |
| `index.html` | The page |
| `style.css` | The look |
| `speech.js` | Splits long text into pieces and plays them in order |
| `app.js` | Buttons, voice list, word counter |
| `.nojekyll` | Tells GitHub Pages to serve the files as they are |

### Put it online with GitHub Pages

1. In this repository on GitHub, open **Settings**, then **Pages**.
2. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
3. Choose the **main** branch and the **/ (root)** folder, then **Save**.

The site appears a minute or two later at <https://lezkt1811-maker.github.io/Rapid-Fire/>. After that, every push to `main` updates it.

### Good to know

- **Android autocorrect:** the page asks the keyboard not to correct you, but some keyboards ignore that. To turn it off in Gboard, open its settings, then **Text correction**, and switch off **Auto-correction**.
- **Better voices on Android:** search your phone's Settings for "text-to-speech" to install or change voices.
- **Pause and resume:** it resumes from the word where you paused. Some voices don't report which word they're on, and then it repeats up to a sentence or two rather than skip anything.
- **Screen off:** most phones stop the voice when the screen locks or you switch apps.
