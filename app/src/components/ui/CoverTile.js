// FILE: app/src/components/ui/CoverTile.js — a cover at any size, never blank (Cover: the picture, AniList's
// current one, MyAnimeList's, or a poster drawn from the title).
import { View } from "react-native";
import { useTheme } from "../../context/ThemeContext.js";
import Cover from "./Cover.js";

export default function CoverTile({ item, width, height, radius = 12 }) {
  const { C } = useTheme();
  const box = { width, height, borderRadius: radius, overflow: "hidden", backgroundColor: item.color || C.border };
  return <View style={box}><Cover item={item} small style={{ width, height }} resizeMethod="resize" /></View>;
}
