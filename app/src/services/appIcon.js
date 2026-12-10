// The home-screen icon. VoidPop used to let you pick a logo (More > Appearance), and on Android the icon on your
// home screen changed with it. There is one logo now, so anyone who picked another gets the classic icon back.
// The switch waits until VoidPop goes to the background: on some phones changing the icon closes the app, and it
// shouldn't close in your hands. Builds before 1.0.1 (and Expo Go, and the web) have no icon module: nothing to do.
import { AppState, Platform } from "react-native";

let appIcons = null;
try { appIcons = Platform.OS === "web" ? null : require("expo-alternate-app-icons"); } catch { appIcons = null; }

export function restoreClassicIcon() {
  if (!appIcons?.supportsAlternateIcons) return;
  let current = null;
  try { current = appIcons.getAppIconName?.() ?? null; } catch { return; }
  if (current === null) return; // already the classic icon
  const sub = AppState.addEventListener("change", (state) => {
    if (state !== "background") return;
    sub.remove();
    appIcons.setAlternateAppIcon(null).catch(() => {});
  });
}
