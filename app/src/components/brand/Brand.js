// The VoidPop logo, icon only (no wordmark): the countdown ring around a V. The V is light on dark themes and
// dark on the light theme, so it never vanishes. (There used to be three logos to pick from; now there is one.
// A home-screen icon picked earlier is switched back in services/appIcon.js.)
import { Image } from "react-native";
import { useTheme } from "../../context/ThemeContext.js";

export const LOGO = { dark: require("../../../assets/brand/logo.png"), light: require("../../../assets/brand/logo-light.png") };

// the logo picture for the current theme
export function useLogo() {
  const { dark } = useTheme();
  return dark ? LOGO.dark : LOGO.light;
}

export default function Brand({ size = 20 }) {
  const source = useLogo();
  return (
    <Image
      source={source}
      style={{ width: size * 1.6, height: size * 1.6 }}
      resizeMode="contain"
      accessibilityRole="image"
      accessibilityLabel="VoidPop"
    />
  );
}
