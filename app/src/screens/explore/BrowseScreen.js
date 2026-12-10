// BROWSE — what you change most is always on screen; the rest is one tap away.
//   On screen: Anime / Manga / Novels tabs, the origin chips for that kind (Japan, Korea, China, Taiwan…),
//              and the filters that are on, each a chip you tap to remove (plus Clear)
//   Filters (the button shows how many are on): Genre, Season + Year (anime), Sort
//   Watch order: any anime's full watch order instead of the grid

import { useEffect, useRef, useState, useCallback } from "react";
import {
  View, Text, FlatList, ActivityIndicator, StyleSheet, TouchableOpacity,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Sidebar from "../../components/ui/Sidebar.js";
import Chips from "../../components/ui/Chips.js";
import Card from "../../components/ui/Card.js";
import {
  fetchAniList, fetchFilterNames, SORTS, SEASONS, ANIME_ORIGINS, MANGA_ORIGINS, NOVEL_ORIGINS,
} from "@voidpop/shared/api/anilist";
import { resolveGenreFilters } from "@voidpop/shared/features/genres";
import { useTheme } from "../../context/ThemeContext.js";
import { useGridColumns } from "../../utils/layout";
import { openDetail } from "../../utils/nav";
import Icon from "../../components/ui/Icon.js";
import { SkeletonGrid } from "../../components/ui/Skeleton.js";
import { VoidmonEmpty, VoidmonTrouble } from "../../components/brand/Voidmon.js";
import WatchOrderFinder from "../../components/title/WatchOrderFinder.js";

const SEGMENTS = [
  { key: "anime", label: "Anime" },
  { key: "manga", label: "Manga" },
  { key: "novel", label: "Novels" },
];

const ORIGIN_MAP = {
  anime: ANIME_ORIGINS,
  manga: MANGA_ORIGINS,
  novel: NOVEL_ORIGINS,
};

const THIS_YEAR = new Date().getFullYear();
const YEAR_OPTIONS = Array.from({ length: 10 }, (_, i) => ({
  key: String(THIS_YEAR - i), label: String(THIS_YEAR - i),
}));
const SEASON_OPTIONS = [
  { key: "", label: "All time", icon: "calendar" },
  ...SEASONS.map((s) => ({ key: s, label: s[0].toUpperCase() + s.slice(1), icon: s === "summer" ? "sun" : s })),
];

export default function BrowseScreen({ navigation, route }) {
  const { C } = useTheme();
  const styles = makeStyles(C);
  const cols = useGridColumns();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [orderMode, setOrderMode] = useState(false); // the "Watch order" toggle

  const [segment, setSegment] = useState("anime");
  const [origin, setOrigin] = useState("");
  const [season, setSeason] = useState("");
  const [year, setYear] = useState(String(THIS_YEAR));
  const [sort, setSort] = useState(route?.params?.sort || "popular"); // "See all" from Most loved opens it sorted by favourites
  const [genre, setGenre] = useState(""); // a genre filter's label ("Isekai"), or "" for all
  // the genre filters, each checked against the genres and tags AniList really has (trusted as listed until that loads)
  const [genres, setGenres] = useState(() => resolveGenreFilters(null, null));
  useEffect(() => {
    let alive = true;
    fetchFilterNames().then((n) => { if (alive) setGenres(resolveGenreFilters(n.genres, n.tags)); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const pickedGenre = genres.find((x) => x.key === genre) || null;

  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const loadingRef = useRef(false);

  const load = useCallback(
    async (pageToLoad, reset = false) => {
      if (loadingRef.current) return;
      loadingRef.current = true;
      setLoading(true);
      setError(null);
      try {
        const result = await fetchAniList(segment, {
          page: pageToLoad, sort, origin, ...(pickedGenre ? { [pickedGenre.kind]: pickedGenre.value } : {}),
          season: segment === "anime" ? season : "",
          year: Number(year),
        });
        setItems((prev) => {
          const base = reset ? [] : prev;
          const ids = new Set(base.map((i) => i.id));
          return [...base, ...result.items.filter((i) => !ids.has(i.id))];
        });
        setHasMore(result.hasMore);
        setPage(pageToLoad + 1);
      } catch (e) {
        setError("Could not load data. Retry in a moment.");
        setHasMore(false);
      } finally {
        setLoading(false);
        loadingRef.current = false;
      }
    },
    [segment, sort, origin, season, year, pickedGenre]
  );
  const retryFirst = useCallback(() => load(1, true), [load]);

  useEffect(() => {
    setItems([]);
    setHasMore(true);
    load(1, true);
  }, [load]);

  const changeSegment = (key) => {
    if (key !== segment) {
      setSegment(key);
      setOrigin("");
      setSeason("");
      setSort("popular");
      setGenre(""); // each kind has its own genre list
    }
  };

  // the panel: what isn't on screen already (kind and origin are)
  const sections = [
      {
        label: "Genres",
        value: genre,
        options: [{ key: "", label: "All" }, ...genres.map((g) => ({ key: g.key, label: g.label }))],
        onSelect: setGenre,
        hint: pickedGenre ? `${pickedGenre.label}: ${pickedGenre.hint}.` : null,
      },
      ...(segment === "anime"
        ? [
          { label: "Season", value: season, options: SEASON_OPTIONS, onSelect: setSeason, layout: "tiles" },
          ...(season
            ? [{ label: "Year", value: year, options: YEAR_OPTIONS, onSelect: setYear, layout: "row" }]
            : []),
        ]
        : []),
      ...(!(segment === "anime" && season)
        ? [{ label: "Sort by", value: sort, options: SORTS, onSelect: setSort }]
        : []),
    ];

  // the panel's filters that are on, each one a chip that takes it off
  const active = [
    pickedGenre && { key: "genre", label: pickedGenre.label, clear: () => setGenre("") },
    segment === "anime" && season && { key: "season", label: `${season[0].toUpperCase() + season.slice(1)} ${year}`, clear: () => setSeason("") },
    !(segment === "anime" && season) && sort !== "popular" && { key: "sort", label: SORTS.find((x) => x.key === sort)?.label, clear: () => setSort("popular") },
  ].filter(Boolean);
  const clearAll = () => { setGenre(""); setSeason(""); setSort("popular"); setOrigin(""); };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.header}>
        {navigation.canGoBack() && (
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.filterBtn} accessibilityLabel="Back">
            <Text style={styles.filterBtnText}>‹</Text>
          </TouchableOpacity>
        )}
        <Text style={styles.heading} numberOfLines={1}>{orderMode ? "Watch order" : "Browse"}</Text>
        <TouchableOpacity onPress={() => setOrderMode(!orderMode)} accessibilityRole="switch" accessibilityState={{ checked: orderMode }}
          style={[styles.filterBtn, orderMode && { backgroundColor: C.purple, borderColor: C.purple }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Icon name="list" size={15} color={orderMode ? "#fff" : C.text} />
            <Text style={[styles.filterBtnText, orderMode && { color: "#fff" }]}>Watch order</Text>
          </View>
        </TouchableOpacity>
      </View>

      {!orderMode && (
        <View style={styles.controls}>
          {/* the kind: always on screen, one tap */}
          <View style={styles.tabs} accessibilityRole="tablist">
            {SEGMENTS.map((s) => {
              const on = s.key === segment;
              return (
                <TouchableOpacity key={s.key} onPress={() => changeSegment(s.key)} accessibilityRole="tab" accessibilityState={{ selected: on }}
                  style={[styles.tab, on && { backgroundColor: C.purple, borderColor: C.purple }]}>
                  <Text style={[styles.tabText, on && { color: "#fff" }]}>{s.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {/* where it's from: All, Japanese Anime, Korean Animation… (manga / manhwa / manhua, light / web novels) */}
          <Chips options={ORIGIN_MAP[segment]} value={origin} onChange={setOrigin} style={{ paddingHorizontal: 14 }} />
          {/* the rest: the panel, and what is on from it */}
          <View style={styles.activeRow}>
            <TouchableOpacity onPress={() => setSidebarOpen(true)} style={[styles.smallBtn, active.length > 0 && { borderColor: C.purple }]}
              accessibilityLabel={`Filters: genre, season and sort${active.length ? `, ${active.length} on` : ""}`}>
              <Icon name="menu" size={13} color={active.length ? C.purple : C.text} />
              <Text style={[styles.smallBtnText, active.length > 0 && { color: C.purple }]}>{active.length ? `Filters · ${active.length}` : "Genre, season, sort"}</Text>
            </TouchableOpacity>
            {active.map((f) => (
              <TouchableOpacity key={f.key} onPress={f.clear} style={styles.activeChip} accessibilityLabel={`Remove ${f.label}`}>
                <Text style={styles.activeChipText}>{f.label}  ✕</Text>
              </TouchableOpacity>
            ))}
            {(active.length > 0 || origin) && (
              <TouchableOpacity onPress={clearAll} accessibilityLabel="Clear all filters">
                <Text style={styles.clear}>Clear</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}

      {orderMode ? (
        <WatchOrderFinder navigation={navigation} />
      ) : error ? (
        <VoidmonTrouble what="Browse" onRetry={retryFirst} navigation={navigation} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => `${segment}-${item.id}`}
          key={`grid-${cols}`}
        numColumns={cols}
          contentContainerStyle={{ padding: 6, paddingBottom: 30 }}
          renderItem={({ item }) => (
            <Card item={item} columns={cols} onPress={() => openDetail(navigation, item)} />
          )}
          onEndReached={() => hasMore && !loadingRef.current && load(page)}
          onEndReachedThreshold={0.6}
          ListFooterComponent={
            loading ? <ActivityIndicator color={C.orange} style={{ margin: 20 }} /> : null
          }
          ListEmptyComponent={
            !loading ? <VoidmonEmpty pose="peeking" text="No results found. Try fewer filters." /> : <SkeletonGrid columns={cols} rows={3} />
          }
        />
      )}

      <Sidebar
        visible={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        sections={sections}
      />
    </SafeAreaView>
  );
}

const makeStyles = (C) => StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: "row", alignItems: "center", gap: 12,
    paddingHorizontal: 14, paddingTop: 8, paddingBottom: 6,
  },
  filterBtn: {
    height: 38, borderRadius: 10, borderWidth: 1, borderColor: C.border,
    backgroundColor: C.card, paddingHorizontal: 14, justifyContent: "center",
  },
  filterBtnText: { color: C.text, fontWeight: "800", fontSize: 13 },
  heading: { color: C.text, fontSize: 20, fontWeight: "900", flex: 1 },
  controls: { paddingBottom: 4 },
  tabs: { flexDirection: "row", gap: 8, paddingHorizontal: 14 },
  tab: { flex: 1, height: 38, borderRadius: 10, borderWidth: 1, borderColor: C.border, backgroundColor: C.card, alignItems: "center", justifyContent: "center" },
  tabText: { color: C.text, fontWeight: "800", fontSize: 14 },
  activeRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, paddingHorizontal: 14, marginTop: 2 },
  smallBtn: { flexDirection: "row", alignItems: "center", gap: 6, height: 32, borderRadius: 16, borderWidth: 1, borderColor: C.border, backgroundColor: C.card, paddingHorizontal: 12 },
  smallBtnText: { color: C.text, fontWeight: "700", fontSize: 12 },
  activeChip: { height: 32, borderRadius: 16, backgroundColor: C.purple, paddingHorizontal: 12, justifyContent: "center" },
  activeChipText: { color: "#fff", fontWeight: "700", fontSize: 12 },
  clear: { color: C.purple, fontWeight: "800", fontSize: 13, paddingHorizontal: 4 },
  errorBox: { margin: 16, padding: 16, borderRadius: 12, backgroundColor: "#451a03" },
  errorText: { color: "#fcd34d", fontSize: 13, lineHeight: 19 },
  retry: {
    marginTop: 10, alignSelf: "flex-start", backgroundColor: C.orange,
    borderRadius: 8, paddingHorizontal: 16, paddingVertical: 8,
  },
  empty: { color: C.faint, textAlign: "center", marginTop: 40 },
});
