// A title's cover that never stays blank (shared/features/covers.js): its saved picture, then its smaller copy,
// then AniList's current cover, then MyAnimeList's, and if all of those fail a poster drawn from the title (its
// colour, initials and kind). Drop-in for <Image source={{ uri: item.image }} style={...} />.
//   small: try the smaller copy first (thumbnails)
import { useEffect, useMemo, useState } from "react";
import { Image, Text, View } from "react-native";
import { coverCandidates, findCover, posterFallback } from "@voidpop/shared/features/covers";

export default function Cover({ item, style, small = false, resizeMode = "cover", accessibilityLabel, ...rest }) {
  const own = useMemo(() => {
    const list = coverCandidates(item);
    return small && item?.imageSmall && list.includes(item.imageSmall) ? [item.imageSmall, ...list.filter((u) => u !== item.imageSmall)] : list;
  }, [item, small]);
  const [step, setStep] = useState(0); // which of own[] is showing; past the end = looking further
  const [extra, setExtra] = useState(undefined); // undefined: not looked up; null: nothing found; string: found
  const [w, setW] = useState(0);
  useEffect(() => { setStep(0); setExtra(undefined); }, [item?.segment, item?.id, item?.idMal, item?.image]);

  const lookingFurther = step >= own.length;
  useEffect(() => {
    if (!lookingFurther || extra !== undefined) return;
    let alive = true;
    findCover(item).then((u) => { if (alive) setExtra(u || null); }).catch(() => { if (alive) setExtra(null); });
    return () => { alive = false; };
  }, [lookingFurther, extra, item]);

  const uri = !lookingFurther ? own[step] : typeof extra === "string" ? extra : null;
  if (uri) {
    return (
      <Image {...rest} source={{ uri }} style={style} resizeMode={resizeMode} accessibilityLabel={accessibilityLabel}
        onError={() => (lookingFurther ? setExtra(null) : setStep((n) => n + 1))} />
    );
  }
  // still looking: the title's colour, quietly; nothing found: the drawn poster
  const p = posterFallback(item);
  const done = lookingFurther && extra === null;
  return (
    <View style={[style, { backgroundColor: p.color, alignItems: "center", justifyContent: "center", overflow: "hidden" }]}
      onLayout={(e) => setW(e.nativeEvent.layout.width)} accessibilityRole="image" accessibilityLabel={accessibilityLabel || p.title}>
      {done && w > 0 && (
        <>
          <Text style={{ color: "rgba(255,255,255,0.92)", fontWeight: "900", fontSize: Math.max(10, Math.round(w * 0.34)) }} numberOfLines={1}>{p.initials}</Text>
          {w >= 64 && <Text style={{ color: "rgba(255,255,255,0.75)", fontWeight: "700", fontSize: Math.max(9, Math.round(w * 0.09)), marginTop: 2 }}>{p.kind.toUpperCase()}</Text>}
        </>
      )}
    </View>
  );
}
