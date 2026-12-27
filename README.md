# 知更鸟来了

A daily puzzle and chat app in Chinese, for a phone.

| File | What it is |
| --- | --- |
| `index.html` | The app |
| `host.js` | Settings: your Worker address goes on the first line of code |
| `worker.js` | Code to paste into Cloudflare. GitHub Pages does not run it |
| `icon.png` | Home screen icon |

## 1. Put the app on GitHub

1. Create a new **public** repository, for example `robin`.
2. Choose **Add file**, then **Upload files**, and upload all the files in this folder.
3. Open **Settings**, then **Pages**. Under **Branch** choose `main` and `/ (root)`, then **Save**.
4. After a minute or two the app is at `https://YOUR-GITHUB-NAME.github.io/robin/`.

The puzzles work now. The chat needs steps 2 and 3.

## 2. Set up the chat

1. At https://openrouter.ai/keys, create a key just for this app and give it a credit limit. Then find the Claude Sonnet model at https://openrouter.ai/models and check that its name matches the `MODEL` line in `worker.js`.
2. At https://dash.cloudflare.com, create a Worker. Replace its code with everything in `worker.js` and deploy it.
3. In the Worker's **Settings**, under **Variables and Secrets**, add:
   - `OPENROUTER_API_KEY` (secret): your OpenRouter key
   - `FAMILY_PASS` (secret): a long random word, letters and numbers only
   - `SITE` (text): `https://YOUR-GITHUB-NAME.github.io`, with no slash and no repository name at the end
   - `MODEL` (text, optional): a different model name from OpenRouter
4. Copy the Worker's address, which ends in `.workers.dev`.

## 3. Connect them

In GitHub, edit `host.js`, paste the Worker address between the quotes after `CHAT_URL =`, and commit.

## 4. Set up the phone

1. Open `https://YOUR-GITHUB-NAME.github.io/robin/?k=YOUR-FAMILY-PASS` on the phone.
2. Add it to the home screen: **Share**, **Add to Home Screen** in Safari, or the menu in Chrome.
3. Open it from the new icon, then fill in 我的资料. Do this from the icon, because an iPhone keeps the icon's data separate from Safari's.

## Keep private

- Never put the API key, the family pass or the link containing `?k=` in this repository.
- If the pass gets out, change `FAMILY_PASS` in Cloudflare and add the new link to the phone.

## If the chat doesn't work

- **"聊天还没有设置好"**: `CHAT_URL` is empty, or the pass in the link doesn't match `FAMILY_PASS`.
- **"刚才没有听清"**: check that `SITE` is exact, then look at the Worker's logs. The usual causes are a wrong key, a model name that doesn't match OpenRouter's, or no credit.
