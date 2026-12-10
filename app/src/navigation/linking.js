// voidpop://title/anime/123 and voidpop://schedule open the right screen (used by the home-screen widget).
// voidation:// is the old name and keeps working: widgets and links made before the rename still use it.
import { Platform } from "react-native";

export const linking = Platform.OS === "web" ? undefined : {
  prefixes: ["voidpop://", "voidation://"],
  config: {
    screens: {
      Main: { screens: { Schedule: "schedule", Library: "library", History: "history" } },
      Detail: "title/:segment/:id",
      Season: "season",
    },
  },
};
