// CONTENT DETAILS — trailer banner (opens YouTube), where to watch, poster, title, genres,
// synopsis, next-episode countdown, tracking buttons, your verdict,
// seasons/related entries. NO numerical ratings anywhere.

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ScrollView, View, Text, TextInput, Image, TouchableOpacity,
  FlatList, StyleSheet, Modal, Pressable, ActivityIndicator, Share,
} from "react-native";
import Cover from "../../components/ui/Cover.js";
import { SafeAreaView } from "react-native-safe-area-context";
import TrailerPlayer from "../../components/title/TrailerPlayer";
import WhereToWatch from "../../components/title/WhereToWatch";
import WhereToRead from "../../components/title/WhereToRead";
import SourceLine from "../../components/title/SourceLine.js";
import CastCrew from "../../components/title/CastCrew.js";
import FillerGuide from "../../components/title/FillerGuide.js";
import { loadFamiliarFaces } from "@voidpop/shared/features/peopleStats";
import EpisodeList from "../../components/title/EpisodeList.js";
import { WatchOrder } from "../../components/title/TitleExtras.js";
import { hasCommunity, pushVerdict, dropVerdict } from "@voidpop/shared/api/community";
import { useTitleVerdicts } from "@voidpop/shared/backend/useCommunity";
import VerdictMeter from "../../components/community/VerdictMeter.js";
import Comments from "../../components/community/Comments.js";
import { addToCalendar } from "../../services/calendar";
import { completeEarlierSeasons, undoEarlierSeasons } from "@voidpop/shared/features/earlierSeasons";
import { getCachedItem, cacheItem, openDetail, goBackOrHome } from "../../utils/nav";
import { releaseLabel, formatCountdown, dayLabel, airTime, parseLocalDateTime } from "@voidpop/shared/lib/format";
import { projectStale } from "@voidpop/shared/features/nextEpisode";
import { useNow } from "@voidpop/shared/lib/useNow";
import { useSettings } from "@voidpop/shared/backend/SettingsContext";
import { useIsWide } from "../../utils/layout";
import { useAuth } from "@voidpop/shared/backend/AuthContext";
import {
  statusesAllowed, getStatus, setStatus, addReview, getMyReview,
  getExcited, toggleExcited, getEntry, setProgress, setKnownAired, setManualNext, aniListCounting, noteAiring, totalFor, unitFor, airedFor, maxProgress, checkProgress,
  doneLabel, fillCompleted,
} from "@voidpop/shared/backend/store";
import { fillKinds } from "@voidpop/shared/backend/store";
import { originLabel, needsKinds, withKinds } from "@voidpop/shared/features/kinds";
import { titleShare } from "@voidpop/shared/features/shareTitle";
import { fetchAniListDetail, fetchAniListItem, fetchNextEpisodes } from "@voidpop/shared/api/anilist";
import { readableAccent, withAlpha } from "@voidpop/shared/lib/color";
import ReviewCard from "../../components/title/ReviewCard.js";
import VerdictModal from "../../components/title/VerdictModal.js";
import ShareCardModal from "../../components/share/ShareCardModal.js";
import CountdownShareModal from "../../components/share/CountdownShareModal.js";
import Card from "../../components/ui/Card.js";
import { useTheme } from "../../context/ThemeContext.js";
import Icon from "../../components/ui/Icon.js";
import AnimatedBanner from "../../components/brand/AnimatedBanner.js";
import Voidmon from "../../components/brand/Voidmon.js";

const SEGMENTS = ["anime", "manga"];
const CREATOR_LABEL = { manga: "Mangaka", anime: "Studio" };

// Route: /title/:segment/:id. Resolves the item (cache → network), then
// renders the page. This is what makes title pages linkable & refresh-safe on web.
export default function DetailScreen({ route, navigation }) {
  const { C } = useTheme();
  const { segment, id } = route.params || {};
  const [item, setItem] = useState(
    () => route.params?.item || getCachedItem(segment, id)
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (item && !item.partial) return;
    if (!SEGMENTS.includes(segment) || !id) return setFailed(true);
    let alive = true;
    (async () => {
      try {
        const it = await fetchAniListItem(segment, id);
        if (!alive) return;
        // an imported title (item.partial) is shown right away and filled in here
        if (it) { cacheItem(it); setItem(it); } else if (!item) setFailed(true);
      } catch {
        if (alive && !item) setFailed(true);
      }
    })();
    return () => { alive = false; };
  }, [item, segment, id]);

  // browser tab title on web; harmless on native (header is hidden)
  useEffect(() => {
    if (item) navigation.setOptions({ title: `${item.title} · VoidPop` });
  }, [item, navigation]);

  if (!item) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: C.bg, alignItems: "center", justifyContent: "center", padding: 24 }}>
        {failed ? (
          <>
            <Text style={{ color: C.text, fontWeight: "800", fontSize: 16 }}>Title not found</Text>
            <TouchableOpacity onPress={() => goBackOrHome(navigation)} style={{ marginTop: 14 }}>
              <Text style={{ color: C.purple }}>← Back to VoidPop</Text>
            </TouchableOpacity>
          </>
        ) : (
          <ActivityIndicator color={C.orange} />
        )}
      </SafeAreaView>
    );
  }

  return <DetailBody key={`${item.segment}:${item.id}`} item={item} navigation={navigation} />;
}

function DetailBody({ item, navigation }) {
  const theme = useTheme();
  // the page takes the cover's colour as its accent (buttons, links, progress),
  // adjusted so it stays readable on either theme
  const accent = readableAccent(item.color, theme.C.purple);
  const C = useMemo(() => ({ ...theme.C, purple: accent }), [theme.C, accent]);
  const styles = makeStyles(C);
  const { user } = useAuth();

  const now = useNow(1000);
  const { clock24 } = useSettings().settings;
  const [status, setStatusState] = useState(null);
  const [nextEpisode, setNextEpisode] = useState(item.nextEpisode || null);
  // A saved time that has passed is carried forward a week and marked as an estimate, so this page never says "Aired" for
  // an episode whose successor is already due. It is worked out on every tick, so it also holds when the page stays open
  // across air time or the refresh below can't reach anyone.
  const shownNext = nextEpisode ? projectStale(nextEpisode, { episodes: item.episodes, now }) : null;
  const [myReview, setMyReview] = useState(null);
  useEffect(() => { let alive = true; loadFamiliarFaces({ segment: item.segment, id: item.id }).then((f) => alive && setFamiliar(f)).catch(() => {}); return () => { alive = false; }; }, [item.segment, item.id]);
  const [modalOpen, setModalOpen] = useState(false);
  const [isExcited, setIsExcited] = useState(false);
  const [progress, setProgressState] = useState(0);
  const [knownAired, setKnownAiredState] = useState(null); // episodes out that YOU set because AniList's schedule is wrong
  const [manualNext, setManualNextState] = useState(null); // a next episode YOU entered because AniList has none
  const [delay, setDelay] = useState(null);
  // "not out yet" can change while you look: refreshed from AniList below
  const [unreleased, setUnreleased] = useState(!!item.unreleased);
  const [autoMarked, setAutoMarked] = useState([]); // earlier seasons marked Completed for you
  const markEarlier = (s) => completeEarlierSeasons(item, s).then((added) => added.length && setAutoMarked(added)).catch(() => {});
  const [shareOpen, setShareOpen] = useState(false);
  const [countdownOpen, setCountdownOpen] = useState(false);
  const [zoom, setZoom] = useState(false);

  const [trailer, setTrailer] = useState(null);
  const [related, setRelated] = useState([]);
  const [watch, setWatch] = useState([]);
  const [youtube, setYoutube] = useState([]); // licensed YouTube channels
  const [familiar, setFamiliar] = useState({}); // people you have met in your other titles
  const [read, setRead] = useState(null); // manga: { read, buy, search }
  const [moreText, setMoreText] = useState(false); // synopsis: + More
  const [source, setSource] = useState(null); // anime: { label, items }
  const [cast, setCast] = useState({}); // { characters, staff, themes }
  const [episodes, setEpisodes] = useState([]); // anime: official episode list
  const [kinds, setKinds] = useState(null); // { format, country } from AniList, for a saved copy that didn't know them

  const refresh = useCallback(async () => {
    await fillCompleted(item); // completed = all watched, once the count is known
    const entry = await getEntry(item.segment, item.id);
    setProgressState(entry?.progress || 0);
    setKnownAiredState(entry?.item?.knownAired ?? null);
    setManualNextState(entry?.item?.manualNext ?? null);
    setDelay(entry?.delay?.episode === entry?.item.nextEpisode?.episode ? entry?.delay : null);
    setStatusState(await getStatus(user, item.segment, item.id));
    setMyReview(await getMyReview(user, item.segment, item.id));
    const ex = await getExcited(user);
    setIsExcited(!!ex[`${item.segment}:${item.id}`]);
  }, [user, item]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // trailer + related seasons; and a fresh next-episode time, because items
  // opened from the library are snapshots saved when you tracked them
  useEffect(() => {
    let alive = true;
    fetchAniListDetail(item.segment, item.id)
      .then((d) => {
        // a title saved before its country was known: label it now, and save it to the library for next time
        if (alive && needsKinds(item) && d.kinds) {
          setKinds(d.kinds);
          fillKinds({ [`${item.segment}:${item.id}`]: d.kinds }).catch(() => {});
        }
        if (alive) { setTrailer(d.trailer); setRelated(d.related); setWatch(d.whereToWatch || []); setYoutube(d.whereToYouTube || []); setRead(d.whereToRead || null); setSource(d.source || null); setCast({ characters: d.characters || [], staff: d.staff || [], themes: d.themes || [] }); setEpisodes(d.episodes || []); } })
      .catch(() => {});
    if (item.segment === "anime") { // finished ones too: AniList may have a countdown now, and then what you entered goes
      fetchNextEpisodes([item.id], { verify: true }) // this one title is also checked against the other schedules
        .then(async (fresh) => {
          if (!alive || !fresh[item.id]) return;
          setNextEpisode(fresh[item.id].nextEpisode);
          setUnreleased(!!fresh[item.id].unreleased);
          if (await noteAiring(fresh)) refresh();
        })
        .catch(() => {});
    }
    return () => { alive = false; };
  }, [item]); // eslint-disable-line react-hooks/exhaustive-deps -- runs once per title; refresh is recreated each render

  // your verdict is saved on this phone first; signed in, the community's split follows your status
  const community = useTitleVerdicts(item.segment, String(item.id));
  const share = async (review, nextStatus) => {
    const ok = review && nextStatus
      ? await pushVerdict(item.segment, item.id, { verdict: review.verdict, status: nextStatus, moods: review.moods, title: item.title, image: item.imageSmall || item.image })
      : await dropVerdict(item.segment, item.id);
    if (ok) community.refresh();
  };

  const pick = async (key) => {
    if (key === status) {
      await setStatus(user, item.segment, item, null);
      share(null, null);
      setStatusState(null);
      return;
    }
    if (key === "completed") {
      if (!unreleased) setModalOpen(true); // no verdict for something that isn't out
      return;
    }
    await setStatus(user, item.segment, item, key);
    setStatusState(key);
    if (myReview) share(myReview, key);
    markEarlier(key);
  };

  const changeProgress = async (n, source = "plus") => {
    const r = await setProgress(user, item, n, source);
    setProgressState(r.progress);
    if (r.status !== status) markEarlier(r.status); // +1 on something new starts it
    setStatusState(r.status);
    if (r.reachedEnd) setModalOpen(true); // last episode: ask for the verdict
  };

  const saveVerdict = async ({ verdict, vibes, moods, comment }) => {
    await setStatus(user, item.segment, item, "completed");
    await addReview(user, item.segment, item.id, { verdict, vibes, moods, comment });
    share({ verdict, moods }, "completed");
    setModalOpen(false);
    refresh();
    markEarlier("completed");
  };

  const creator = item.creator;
  const wide = useIsWide();

  const statusButtons = (
    <>
      <View style={styles.statusRow}>
        {statusesAllowed({ ...item, unreleased }).map((s) => {
          const active = status === s.key;
          return (
            <TouchableOpacity
              key={s.key}
              onPress={() => pick(s.key)}
              style={[styles.statusBtn, active && styles.statusActive]}
            >
              <Text style={[styles.statusText, active && { color: "#fff" }]}>{s.label}</Text>
            </TouchableOpacity>
          );
        })}
        {(unreleased || isExcited) && (
          <TouchableOpacity
            onPress={async () => setIsExcited(await toggleExcited(user, item))}
            style={[styles.statusBtn, isExcited && { backgroundColor: C.orange, borderColor: C.orange }]}
          >
            <Text style={[styles.statusText, isExcited && { color: "#fff" }]}>
              {isExcited ? "Excited \u2713" : "Excited?"}
            </Text>
          </TouchableOpacity>
        )}
        {(status === "completed" || status === "rewatching") && !unreleased && (
          <TouchableOpacity onPress={() => setModalOpen(true)} style={styles.statusBtn}>
            <Text style={styles.statusText}>{myReview ? "Edit review" : "Review it"}</Text>
          </TouchableOpacity>
        )}
        {/* any title, as a link: the image cards need a countdown or a verdict. The website's link when
            EXPO_PUBLIC_VOIDPOP_WEB is set, else AniList's */}
        <TouchableOpacity accessibilityLabel={`Share ${item.title}`} style={styles.statusBtn}
          onPress={() => { const s = titleShare(withKinds(item, kinds), process.env.EXPO_PUBLIC_VOIDPOP_WEB); Share.share({ title: s.title, message: s.message }).catch(() => {}); }}>
          <Text style={styles.statusText}>Share</Text>
        </TouchableOpacity>
      </View>
      {autoMarked.length > 0 && (
        <View style={styles.autoMarked}>
          <Text style={{ color: C.text, fontSize: 12, flex: 1 }}>
            Also marked as Completed: <Text style={{ fontWeight: "800" }}>{autoMarked.map((s) => s.title).join(", ")}</Text>
          </Text>
          <Text style={{ color: C.purple, fontWeight: "800" }} onPress={async () => { await undoEarlierSeasons(autoMarked); setAutoMarked([]); }}>Undo</Text>
          <Text style={{ color: C.faint, fontWeight: "800" }} onPress={() => setAutoMarked([])}>✕</Text>
        </View>
      )}
      {unreleased && (
        <Text style={{ color: C.faint, fontSize: 11, marginTop: 8 }}>
          Not out yet: plan it or mark Excited. Excited titles move to Watching by themselves the day they come out. Tracking, progress and your verdict open once it starts.
        </Text>
      )}
    </>
  );

  // the synopsis starts cut to 5 lines on phones: "+ More" shows the rest
  const longText = (item.overview || "").length > 320;
  const overview = !!item.overview && (
    <View>
      <Text style={[styles.overview, wide && styles.overviewWide]} numberOfLines={!wide && longText && !moreText ? 5 : undefined}>{item.overview}</Text>
      {!wide && longText && (
        <TouchableOpacity onPress={() => setMoreText(!moreText)} hitSlop={8} accessibilityRole="button">
          <Text style={{ color: C.purple, fontWeight: "800", marginTop: 4 }}>{moreText ? "Show less" : "+ More"}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        {/* trailer banner */}
        {trailer ? (
          <TrailerPlayer videoId={trailer} style={styles.trailer} />
        ) : item.banner ? (
          <Image source={{ uri: item.banner }} style={styles.banner} />
        ) : (
          <AnimatedBanner accent={accent} dark={theme.dark} height={wide ? 220 : 170} />
        )}

        <View style={{ padding: wide ? 24 : 16 }}>
          {/* a soft wash of the cover colour behind the header, fading out */}
          {!!item.color && [0.22, 0.14, 0.07].map((a, i) => (
            <View key={i} pointerEvents="none" style={[styles.wash, { top: i * 110, backgroundColor: withAlpha(accent, (theme.dark ? 1 : 0.7) * a) }]} />
          ))}
          <TouchableOpacity onPress={() => goBackOrHome(navigation)}>
            <Text style={{ color: C.purple, marginBottom: 10 }}>← Back</Text>
          </TouchableOpacity>

          <View style={{ flexDirection: "row", gap: wide ? 28 : 14 }}>
            <TouchableOpacity onPress={() => setZoom(true)}>
              {item.image ? (
                <Cover item={item} style={[styles.poster, wide && styles.posterWide]} />
              ) : (
                <View style={[styles.poster, wide && styles.posterWide, styles.noImg]}>
                  <Text style={{ color: C.faint }}>No image</Text>
                </View>
              )}
            </TouchableOpacity>
            <View style={{ flex: 1 }}>
              <Text style={styles.eyebrow}>{originLabel(withKinds(item, kinds)).toUpperCase()}</Text>
              <Text style={[styles.title, wide && styles.titleWide]}>{item.title}</Text>
              {!!creator && (
                <Text style={styles.creator}>
                  <Text style={styles.creatorLabel}>{CREATOR_LABEL[item.segment]}  </Text>
                  {creator}
                </Text>
              )}
              <Text style={styles.sub}>{item.genre} · {releaseLabel(item)}</Text>
              {item.segment === "anime" && <SourceLine source={source} navigation={navigation} />}
              <View style={styles.genreWrap}>
                {(item.genres?.length ? item.genres : [item.genre]).slice(0, 4).map((g) => (
                  <View key={g} style={styles.genreChip}>
                    <Text style={styles.genreText}>{g}</Text>
                  </View>
                ))}
              </View>
              {/* desktop: actions + synopsis sit beside the poster */}
              {wide && statusButtons}
              {wide && overview}
            </View>
          </View>

          {!wide && statusButtons}
          {!wide && overview}

          {/* next episode countdown (airing anime) */}
          {shownNext && (
            <View style={[styles.box, styles.nextBox]}>
              <View style={{ flex: 1 }}>
                {/* inside its first hour an episode is "latest" (Airing now); after that shownNext has moved on to the next one */}
                <Text style={styles.nextLabel}>{shownNext.airingAt * 1000 < now ? "LATEST EPISODE" : "NEXT EPISODE"}</Text>
                <Text style={styles.nextTitle}>
                  Episode {shownNext.episode}{item.episodes ? ` of ${item.episodes}` : ""}
                </Text>
                <Text style={styles.nextSub}>
                  {dayLabel(shownNext.airingAt, now)}, {airTime(shownNext.airingAt, clock24)} (your time)
                </Text>
                {shownNext.estimated ? (
                  <Text style={styles.nextSub}>Estimated from the last episode's time</Text>
                ) : shownNext.confirmedBy >= 2 ? (
                  <Text style={styles.nextSub}>Time confirmed by {shownNext.confirmedBy} sources</Text>
                ) : null}
                {delay && (
                  <Text style={styles.delayed}>Delayed · was {dayLabel(delay.from, now)}, {airTime(delay.from, clock24)}</Text>
                )}
              </View>
              <View style={{ alignItems: "flex-end", gap: 8 }}>
                <Text style={styles.nextCountdown}>{formatCountdown(shownNext.airingAt, now)}</Text>
                <TouchableOpacity onPress={() => addToCalendar({ ...item, nextEpisode: shownNext })} hitSlop={6}>
                  <Text style={{ color: C.purple, fontSize: 12, fontWeight: "700" }}>+ Add to calendar</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setCountdownOpen(true)} hitSlop={6}>
                  <Text style={{ color: C.purple, fontSize: 12, fontWeight: "700" }}>Share countdown</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {status === "completed" && (
            <View style={[styles.box, { marginTop: 16, flexDirection: "row", alignItems: "center", gap: 12 }]}>
              <Voidmon pose="celebrating" size={64} />
              <Text style={{ color: C.green, fontWeight: "800", fontSize: 15, flex: 1 }}>{doneLabel(item)}</Text>
            </View>
          )}
          {!unreleased && status !== "completed" && (status || progress > 0) && (
            <ProgressBox item={{ ...item, nextEpisode: shownNext, knownAired, manualNext }} progress={progress} onChange={changeProgress}
              onSetOut={async (n) => { await setKnownAired({ ...item, nextEpisode: shownNext }, n); await refresh(); }}
              onSetNext={async (n) => { await setManualNext({ ...item, nextEpisode: shownNext }, n); await refresh(); }} styles={styles} C={C} />
          )}
          {item.segment === "anime" && <FillerGuide item={item} progress={progress} />}

          {item.segment === "manga" ? <WhereToRead links={read} /> : <WhereToWatch links={watch} youtube={youtube} segment={item.segment} />}
          {item.segment === "anime" && <EpisodeList episodes={episodes} progress={progress} />}
          {item.segment === "anime" && <WatchOrder item={item} navigation={navigation} />}
          <CastCrew {...cast} segment={item.segment} navigation={navigation} familiar={familiar} />

          {/* your verdict */}
          {myReview && (
            <View style={{ marginTop: 16 }}>
              <ReviewCard review={myReview} onEdit={() => setModalOpen(true)} onShare={() => setShareOpen(true)} />
            </View>
          )}

          {hasCommunity() && <VerdictMeter counts={community.counts} myVerdict={myReview?.verdict} />}
          <Comments segment={item.segment} id={String(item.id)} onSignIn={() => navigation.navigate("Account")} />

          {/* related seasons / entries (anime & manga) */}
          {related.length > 0 && (
            <>
              <Text style={[styles.sectionTitle, { marginTop: 20 }]}>
                Seasons & Related — track each one separately
              </Text>
              <FlatList
                horizontal
                data={related}
                keyExtractor={(r) => `${r.item.id}`}
                showsHorizontalScrollIndicator={false}
                renderItem={({ item: r }) => (
                  <Card
                    item={r.item}
                    width={wide ? 150 : 120}
                    onPress={() => openDetail(navigation, r.item, { push: true })}
                  />
                )}
              />
            </>
          )}

        </View>
      </ScrollView>

      {/* poster zoom */}
      <Modal visible={zoom} transparent animationType="fade">
        <Pressable style={styles.zoomBackdrop} onPress={() => setZoom(false)}>
          {item.image && (
            <Cover item={item} style={styles.zoomImg} resizeMode="contain" />
          )}
        </Pressable>
      </Modal>

      {modalOpen && (
        <VerdictModal
          visible={modalOpen}
          initial={myReview}
          onSave={saveVerdict}
          onClose={() => setModalOpen(false)}
        />
      )}
      {countdownOpen && (
        <CountdownShareModal visible item={item} next={shownNext} onClose={() => setCountdownOpen(false)} />
      )}
      <ShareCardModal
        visible={shareOpen}
        item={item}
        review={myReview}
        onClose={() => setShareOpen(false)}
      />
    </SafeAreaView>
  );
}

// Episodes watched / chapters read: − 7 / 12 +1. Tap the number to type one.
// You can't go past what's out (aired episodes / a finished manga's chapters).
function ProgressBox({ item, progress, onChange, onSetOut, onSetNext, styles, C }) {
  const total = totalFor(item);
  const max = maxProgress(item);
  const aired = airedFor(item);
  const late = aired == null ? 0 : Math.max(0, aired - progress);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const atMax = max != null && progress >= max;
  // AniList's schedule is sometimes wrong (it says everything has aired, or lists too few episodes): say how many are really out
  const [outEditing, setOutEditing] = useState(false);
  const [outDraft, setOutDraft] = useState("");
  const [outError, setOutError] = useState("");
  const saveOut = async () => {
    const n = Number(outDraft);
    const byAniList = airedFor({ ...item, knownAired: null });
    if (!Number.isInteger(n) || n < 1) return setOutError("Enter a whole number.");
    if (byAniList != null && n <= byAniList) return setOutError(`AniList already counts ${byAniList} out.`);
    setOutEditing(false);
    await onSetOut(n);
  };

  // the next episode AniList doesn't know about (it thinks the show ended): its number and when it airs → a countdown
  const counting = aniListCounting(item); // AniList has a countdown: nothing can be added next to it
  const [nextEditing, setNextEditing] = useState(false);
  const [epDraft, setEpDraft] = useState("");
  const [whenDraft, setWhenDraft] = useState("");
  const [weekly, setWeekly] = useState(true);
  const [nextError, setNextError] = useState("");
  const saveNext = async () => {
    const episode = Number(epDraft);
    const airingAt = parseLocalDateTime(whenDraft);
    if (!Number.isInteger(episode) || episode < 1) return setNextError("Enter the episode number.");
    if (airingAt == null) return setNextError("Date and time like 2026-11-15 23:30 (your time).");
    if (airingAt * 1000 <= Date.now()) return setNextError("That time has already passed.");
    setNextEditing(false);
    await onSetNext({ episode, airingAt, weekly });
  };

  const commit = () => {
    const err = checkProgress(item, draft);
    if (err) return setError(err);
    setEditing(false);
    if (Number(draft) !== progress) onChange(Number(draft), "typed");
  };

  return (
    <View style={[styles.box, { marginTop: 16 }]}>
      <View style={styles.progressBox}>
        <View style={{ flex: 1 }}>
          <Text style={styles.nextLabel}>{item.segment === "manga" ? "CHAPTERS READ" : "EPISODES WATCHED"}</Text>
          {editing ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 }}>
              <TextInput
                value={draft}
                onChangeText={(t) => { setDraft(t.replace(/[^0-9]/g, "")); setError(""); }}
                keyboardType="number-pad"
                autoFocus
                selectTextOnFocus
                onSubmitEditing={commit}
                returnKeyType="done"
                style={styles.progressInput}
              />
              {!!total && <Text style={{ color: C.faint, fontWeight: "700" }}>/ {total}</Text>}
            </View>
          ) : (
            <Pressable onPress={() => { setDraft(String(progress)); setError(""); setEditing(true); }} hitSlop={8}>
              <Text style={styles.nextTitle}>
                {progress}{total ? <Text style={{ color: C.faint }}> / {total}</Text> : null}
                {"  "}<Icon name="edit" size={13} color={C.purple} />
              </Text>
            </Pressable>
          )}
        </View>
        {editing ? (
          <>
            <TouchableOpacity onPress={() => setEditing(false)} style={styles.stepBtn}>
              <Text style={styles.stepText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={commit} style={[styles.stepBtn, styles.stepPlus]}>
              <Text style={[styles.stepText, { color: "#fff" }]}>Save</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <TouchableOpacity onPress={() => onChange(progress - 1)} disabled={progress <= 0} style={[styles.stepBtn, progress <= 0 && { opacity: 0.4 }]}>
              <Text style={styles.stepText}>−</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => onChange(progress + 1)} disabled={atMax}
              style={[styles.stepBtn, styles.stepPlus, atMax && { opacity: 0.4 }]}>
              <Text style={[styles.stepText, { color: "#fff" }]}>+1 {unitFor(item.segment)}</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
      {!!error && <Text style={{ color: C.rose, fontSize: 12, fontWeight: "700", marginTop: 6 }}>{error}</Text>}
      {!error && late > 0 && <Text style={{ color: C.orange, fontSize: 11, fontWeight: "700", marginTop: 6 }}>{late} new to watch</Text>}
      {!error && item.segment === "manga" && !total && (
        <Text style={[styles.nextSub, { marginTop: 6 }]}>Still publishing: the latest chapter number isn't known, so any number is accepted.</Text>
      )}
      {!!total && (
        <View style={styles.bar}><View style={[styles.barFill, { width: `${Math.min(100, (progress / total) * 100)}%` }]} /></View>
      )}
      {item.segment === "anime" && !counting && (outEditing ? (
        <View style={{ marginTop: 10 }}>
          <Text style={styles.nextSub}>How many episodes are out? (more than AniList counts)</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 }}>
            <TextInput value={outDraft} onChangeText={(t) => { setOutDraft(t.replace(/[^0-9]/g, "")); setOutError(""); }}
              keyboardType="number-pad" autoFocus onSubmitEditing={saveOut} returnKeyType="done" style={[styles.progressInput, { minWidth: 70 }]} />
            <TouchableOpacity onPress={() => setOutEditing(false)} style={styles.stepBtn}><Text style={styles.stepText}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity onPress={saveOut} style={[styles.stepBtn, styles.stepPlus]}><Text style={[styles.stepText, { color: "#fff" }]}>Save</Text></TouchableOpacity>
          </View>
          {!!outError && <Text style={{ color: C.rose, fontSize: 12, fontWeight: "700", marginTop: 6 }}>{outError}</Text>}
        </View>
      ) : (
        <View style={{ flexDirection: "row", gap: 14, marginTop: 10 }}>
          <TouchableOpacity onPress={() => { setOutDraft(String(item.knownAired ?? "")); setOutError(""); setOutEditing(true); }} hitSlop={6} accessibilityRole="button">
            <Text style={{ color: C.purple, fontSize: 12, fontWeight: "700" }}>
              {item.knownAired != null ? `You set ${item.knownAired} episodes out · Change` : "AniList's schedule wrong? Set episodes out"}
            </Text>
          </TouchableOpacity>
          {item.knownAired != null && (
            <TouchableOpacity onPress={() => onSetOut(null)} hitSlop={6} accessibilityRole="button">
              <Text style={{ color: C.faint, fontSize: 12, fontWeight: "700" }}>Reset</Text>
            </TouchableOpacity>
          )}
        </View>
      ))}
      {item.segment === "anime" && !counting && (nextEditing ? (
        <View style={{ marginTop: 10 }}>
          <Text style={styles.nextSub}>Next episode (AniList doesn't list it)</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 }}>
            <TextInput value={epDraft} onChangeText={(t) => { setEpDraft(t.replace(/[^0-9]/g, "")); setNextError(""); }} placeholder="Ep #"
              placeholderTextColor={C.faint} keyboardType="number-pad" style={[styles.progressInput, { minWidth: 70 }]} />
            <TextInput value={whenDraft} onChangeText={(t) => { setWhenDraft(t); setNextError(""); }} placeholder="2026-11-15 23:30"
              placeholderTextColor={C.faint} autoCapitalize="none" autoCorrect={false} style={[styles.progressInput, { flex: 1 }]} />
          </View>
          <TouchableOpacity onPress={() => setWeekly((w) => !w)} style={{ marginTop: 8 }} accessibilityRole="checkbox" accessibilityState={{ checked: weekly }}>
            <Text style={{ color: C.text, fontSize: 12, fontWeight: "700" }}>{weekly ? "☑" : "☐"} Repeats every week after that</Text>
          </TouchableOpacity>
          <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
            <TouchableOpacity onPress={() => setNextEditing(false)} style={styles.stepBtn}><Text style={styles.stepText}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity onPress={saveNext} style={[styles.stepBtn, styles.stepPlus]}><Text style={[styles.stepText, { color: "#fff" }]}>Save</Text></TouchableOpacity>
          </View>
          {!!nextError && <Text style={{ color: C.rose, fontSize: 12, fontWeight: "700", marginTop: 6 }}>{nextError}</Text>}
        </View>
      ) : (
        <View style={{ flexDirection: "row", gap: 14, marginTop: 8 }}>
          <TouchableOpacity onPress={() => { const m = item.manualNext; setEpDraft(m ? String(m.episode) : ""); setWhenDraft(""); setWeekly(m ? m.weekly !== false : true); setNextError(""); setNextEditing(true); }} hitSlop={6} accessibilityRole="button">
            <Text style={{ color: C.purple, fontSize: 12, fontWeight: "700" }}>
              {item.manualNext ? `Next episode set by you: Ep ${item.manualNext.episode} · Change` : "AniList missing the next episode? Set it"}
            </Text>
          </TouchableOpacity>
          {item.manualNext && (
            <TouchableOpacity onPress={() => onSetNext(null)} hitSlop={6} accessibilityRole="button">
              <Text style={{ color: C.faint, fontSize: 12, fontWeight: "700" }}>Reset</Text>
            </TouchableOpacity>
          )}
        </View>
      ))}
    </View>
  );
}

const makeStyles = (C) => StyleSheet.create({
  autoMarked: {
    flexDirection: "row", alignItems: "center", gap: 12, marginTop: 10, padding: 10, borderRadius: 10,
    borderWidth: 1, borderColor: C.green, backgroundColor: C.card,
  },
  progressBox: { flexDirection: "row", alignItems: "center", gap: 8 },
  progressInput: {
    minWidth: 80, height: 40, borderRadius: 8, borderWidth: 1, borderColor: C.purple, backgroundColor: C.bg,
    color: C.text, fontSize: 18, fontWeight: "800", paddingHorizontal: 10,
  },
  bar: { height: 5, borderRadius: 3, backgroundColor: C.border, overflow: "hidden", marginTop: 6 },
  barFill: { height: "100%", backgroundColor: C.purple },
  stepBtn: { height: 38, minWidth: 38, borderRadius: 10, borderWidth: 1, borderColor: C.border, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  stepPlus: { backgroundColor: C.purple, borderColor: C.purple },
  stepText: { color: C.text, fontWeight: "800", fontSize: 14 },
  delayed: { color: C.rose, fontSize: 11, fontWeight: "800", marginTop: 3 },
  safe: { flex: 1, backgroundColor: C.bg },
  // trailers keep 16:9 so video isn't letterboxed on wide browser windows;
  // a still banner is capped so it doesn't swallow the first screen on desktop
  trailer: { width: "100%", aspectRatio: 16 / 9, maxHeight: 460, backgroundColor: "#000" },
  banner: { width: "100%", aspectRatio: 16 / 9, maxHeight: 260, backgroundColor: "#000" },
  wash: { position: "absolute", left: 0, right: 0, height: 110 },
  poster: { width: 120, aspectRatio: 2 / 3, borderRadius: 12, backgroundColor: C.card },
  noImg: { alignItems: "center", justifyContent: "center" },
  posterWide: { width: 220, borderRadius: 14 },
  eyebrow: { color: C.purple, fontSize: 11, fontWeight: "800", letterSpacing: 1.2 },
  title: { color: C.text, fontSize: 26, fontWeight: "900", lineHeight: 28, letterSpacing: 0.4, textTransform: "uppercase" },
  titleWide: { fontSize: 30, lineHeight: 36 },
  creator: { color: C.orange, fontSize: 13, fontWeight: "700", marginTop: 6 },
  creatorLabel: { color: C.faint, fontSize: 10, fontWeight: "800", letterSpacing: 1, textTransform: "uppercase" },
  sub: { color: C.sub, fontSize: 12, marginTop: 4 },
  genreWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 },
  genreChip: {
    borderWidth: 1, borderColor: C.border, borderRadius: 6,
    paddingHorizontal: 8, paddingVertical: 3,
  },
  genreText: { color: C.sub, fontSize: 10 },
  link: { color: C.purple, fontSize: 12, marginTop: 10 },
  statusRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 16 },
  statusBtn: {
    paddingHorizontal: 12, height: 36, borderRadius: 10, borderWidth: 1,
    borderColor: C.border, backgroundColor: C.card, justifyContent: "center",
  },
  statusActive: { backgroundColor: C.purple, borderColor: C.purple },
  statusText: { color: C.sub, fontSize: 12, fontWeight: "700" },
  nextBox: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 16 },
  nextLabel: { color: C.purple, fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  nextTitle: { color: C.text, fontSize: 14, fontWeight: "800", marginTop: 3 },
  nextSub: { color: C.faint, fontSize: 11, marginTop: 2 },
  nextCountdown: {
    color: C.purple, fontSize: 22, fontWeight: "800", fontVariant: ["tabular-nums"],
    backgroundColor: C.bg, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, overflow: "hidden",
  },
  overview: { color: C.sub, fontSize: 13, lineHeight: 20, marginTop: 16 },
  mainBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, height: 46, borderRadius: 999, marginTop: 14, paddingHorizontal: 18 },
  mainBtnText: { color: "#fff", fontWeight: "900", fontSize: 15 },
  overviewWide: { fontSize: 14, lineHeight: 22, maxWidth: 720 },
  panelsWide: { flexDirection: "row", gap: 16, alignItems: "stretch" },
  seasonGrid: { flexDirection: "row", flexWrap: "wrap", columnGap: 16 },
  reviewGrid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  reviewCell: { width: "calc(50% - 6px)" },
  box: {
    marginTop: 20, backgroundColor: C.card, borderRadius: 16,
    borderWidth: 1, borderColor: C.border, padding: 16,
  },
  sectionTitle: { color: C.text, fontWeight: "800", fontSize: 15, marginBottom: 10 },
  seasonRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 8 },
  seasonThumb: { width: 42, height: 60, borderRadius: 6 },
  seasonName: { color: C.text, fontSize: 13, fontWeight: "600" },
  seasonSub: { color: C.faint, fontSize: 11, marginTop: 2 },
  zoomBackdrop: {
    flex: 1, backgroundColor: "rgba(0,0,0,0.95)",
    alignItems: "center", justifyContent: "center",
  },
  zoomImg: { width: "92%", height: "80%" },
});