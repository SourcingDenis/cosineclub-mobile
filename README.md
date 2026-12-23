# Cosine Mobile

An unofficial mobile app for [cosine.club](https://cosine.club). Paste a link from YouTube, SoundCloud, Bandcamp, Spotify or Apple Music and get a playlist of tracks that sound like it. Listen to them as cards: swipe right to add a track to your playlist, left to skip it.

## Features

- **Swipes.** Right adds the track to a playlist on your cosine.club account. Left drops it from the deck and never changes the playlist you are listening to. Every swipe can be undone. After every three tracks you keep, the rest of the deck is reordered to match your picks.
- **No repeats.** Heard tracks are marked and can be hidden everywhere.
- **Mix.** A playlist that sounds like 2 to 10 tracks at once.
- **Import.** Turns a DJ set tracklist or up to 100 links into a playlist.
- **Dig deeper.** Continues past the API's limit of 99 similar tracks.
- **Set order.** Sorts a playlist by how close each track is to the one you pick.
- **Export.** YouTube queue, a list for moving to Apple Music or Spotify, CSV, M3U and JSON.

## Running

Needs Node.js 20 or newer. There are no dependencies and no build step.

```bash
npm start                    # http://127.0.0.1:3000
HOST=0.0.0.0 npm start       # reachable from a phone on the same Wi-Fi
npm test
```

**Vercel.** Import the repository and keep the default settings. Then open the address on your phone and choose Share → Add to Home Screen. Installing the app and using it offline need HTTPS.

**Signing in.** The app needs an API key from [cosine.club/account/api](https://cosine.club/account/api), because the site has no other sign-in for third-party apps. The key is stored on the device and only sent through your own proxy. The local server can also read it from `COSINE_API_KEY`; don't combine that with `HOST=0.0.0.0` on a network you don't trust. The public deployment ignores this variable on purpose, since any visitor could otherwise change your playlists.

## Sharing links to the app

- **Android:** once installed, the app appears in YouTube's share menu.
- **iPhone:** create a shortcut that accepts a URL and opens `https://your-address/?url=` followed by the encoded URL. Or copy the link and tap Paste.

## Limits

- Sound comes from the YouTube player. On phones it usually stops when the screen locks or the app goes to the background. For background listening, open the queue in YouTube from Export.
- Links that are new to cosine.club can take a few minutes to analyze, up to 300 a day. Videos longer than 25 minutes are not accepted.

## Layout

`public/` is the app, `lib/proxy.js` is the API proxy (the browser can't call cosine.club directly because of CORS), `api/proxy.js` is the Vercel function and `server.mjs` is the local server.
