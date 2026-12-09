# Trail for iOS and Android

The phone app for Trail, built with Expo (React Native). It sits beside the web app and
talks to the same Worker; nothing here reads the database itself.

## Where it stands

- Matches the website: Home, Activity (search, in/out, filters, CSV), Calendar, Insights,
  Budgets and goals, Accounts and cards, Subscriptions, To check, Add by hand, a
  transaction's own page (edit, split, paid back, the original email as text), Import
  statement (PDF), and Settings (colours, light or dark, hidden amounts, pay day, Monday
  emails, rules, categories and filling them from known shops, people, passkeys, change
  email, export and backup, delete everything, sign out everywhere). To check has the AI's
  category guesses and re-reading emails.
- It reads and writes through `/api/v1` on the same Worker. Writes run the website's own
  form actions (`src/routes/api/v1/actions/`), so the rules and checks are the same, and
  every value read from an email still has to appear in it.
- On the website only: adding the bank senders Trail accepts emails from.
- Passkeys (adding one, and signing in with it) work only in a build of the app, not in
  Expo Go or the browser preview. See "Passkeys" below.
- With no `EXPO_PUBLIC_API_URL` set, the app shows made-up sample data from
  `src/api/demo.ts` and says so on screen.
- Not done: the brand fonts; store icons at 1024px.

## Run it

Needs Node 24 or newer.

```
npm install
npm run web        # in a browser, on sample data
npm start          # then scan the code with Expo Go on a phone
npm run check      # typecheck
npm run lint
```

To point it at a server, copy `.env.example` to `.env.local` and set `EXPO_PUBLIC_API_URL`.
Anything named `EXPO_PUBLIC_` is bundled into the app, so never put a secret there.

## Where things are

| Path | What |
|---|---|
| `src/app/` | Screens. `sign-in.tsx`, and the tabs in `(tabs)/` |
| `src/api/client.ts` | Every call to the server, and the routes it expects under `/api/v1` |
| `src/api/types.ts` | The shapes those routes must return (the same values the web pages load) |
| `src/api/demo.ts` | Sample data for running with no server |
| `src/auth.tsx` | The sign-in token, kept in the phone's Keychain or Keystore |
| `src/theme.ts`, `src/prefs.tsx` | The person's colours and light or dark, worked out as the website does |
| `src/format.ts` | Money and date formatting, and hidden amounts |
| `src/export.ts` | CSV and backup, handed to the share sheet |

Store builds go through EAS (`npx eas-cli@latest build`), which needs an Apple Developer and
a Google Play account. The app icon is the 512px web icon for now; the stores want 1024px.

## Passkeys

The app's ids are `gripe.trail` on both iOS and Android (`app.json`). Before a passkey can be
made or used on a phone, trail.gripe has to say this app may use its passkeys. The Worker
serves both files from three plain settings (not secrets), under `vars` in `wrangler.jsonc`:

| Setting | What | Serves |
|---|---|---|
| `APPLE_APP_ID` | Apple Team ID and bundle id, e.g. `ABCDE12345.gripe.trail` | `/.well-known/apple-app-site-association` |
| `ANDROID_PACKAGE` | `gripe.trail` | `/.well-known/assetlinks.json` |
| `ANDROID_CERT_SHA256` | SHA-256 of the key the Android app is signed with, as the Play Console or `eas credentials` shows it; several are comma-separated | `assetlinks.json`, and lets the Worker accept Android's `android:apk-key-hash:` origin |

With a setting missing, its file is not found and that platform's passkeys stay off. Android
keeps `assetlinks.json` for up to a day; reinstall the app after changing it.
