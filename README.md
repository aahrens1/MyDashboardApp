# MyDashboardApp

A small web app for reading and editing the Markdown files in the private `MyDashboard` repository. It runs in the browser and can be installed on Android and on a Mac. It has no server and no build step.

**This repository contains no personal data, so it can be public.** Never add notes or access keys here.

## Try it on this computer

```
cd App
python3 -m http.server 8642
```

`App` is the local folder of this repository. If you cloned it under its original name, use `cd MyDashboardApp`. Then open http://localhost:8642. Choose "Open with sample data" (only offered on this computer, not on the public site), or connect to GitHub with the account name, the repository name and an access key.

## Put it online with GitHub Pages

1. Commit and push this repository.
2. On GitHub, open Settings, then Pages. Choose "Deploy from a branch", then `main` and `/ (root)`.
3. Open the address that GitHub shows, on the phone. In Chrome's menu, choose "Add to Home screen" or "Install app".

On a free GitHub account, Pages needs a public repository.

## The access key

Create a fine-grained personal access token on GitHub. Allow only the `MyDashboard` repository, with "Contents: Read and write", and set an expiry date. Use a separate key for each device, so that you can cancel one if you lose the phone.

The key is stored unencrypted in the browser of that device. All GitHub Pages sites of one account share this storage, so do not host code you do not trust under the same account.

## How saving works

- Changes are stored on the device at once and sent to GitHub a few seconds later. Without a connection, they wait.
- If a file also changed elsewhere, both changes are combined. If the same place changed twice, the app asks which version to keep.

## Code

| File | Purpose |
|---|---|
| `js/sync.js` | Local copy, GitHub access and merging |
| `js/md.js` | Reads news, papers and to-dos from Markdown |
| `js/app.js` | Screens and actions |
| `js/storage.js` | Browser database |
| `sw.js` | Makes the app open without a connection. Add new files to its list. |
| `vendor/`, `fonts/` | Bundled libraries (marked, DOMPurify, node-diff3) and fonts, with their licences |

Run the tests with `npm test`. This needs Node.js. The app itself does not.
