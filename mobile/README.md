# CPC Mobile

Expo React Native client for Android and iOS. It uses the existing CPC API and CPC local email/password authentication. There is no separate mobile backend.

## Expo Go development

1. Copy `.env.example` to `.env` and set `EXPO_PUBLIC_API_BASE`.
2. For a physical phone, use the computer's LAN address rather than `localhost`, for example `http://192.168.1.28:8000`.
3. Make sure the backend port is reachable from the phone and both devices are on the same network.
4. Start Metro:

   ```powershell
   $env:REACT_NATIVE_PACKAGER_HOSTNAME="<your-LAN-IP>"
   npm start
   ```

5. Scan the QR code with Expo Go on Android or the iOS Camera app.

The mobile sign-in screen supports normal sign-in, administrator-created account activation through First-time login, and password reset.

## Android APK

The `preview` EAS profile produces a directly installable APK:

```powershell
npx eas-cli login
npx eas-cli build --platform android --profile preview
```

Update `EXPO_PUBLIC_API_BASE` in `eas.json` before building if the backend address changes. The preview configuration permits HTTP for LAN testing. Use HTTPS for production.

## iOS

Expo Go can be used without an Apple Developer membership. Standalone device builds and TestFlight distribution require Apple signing credentials.
