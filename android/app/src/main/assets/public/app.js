/* ==========================================
   SHALOM TABERNACLE - OPTIMIZED PUBLIC WEBSITE
   Google Sheets + Horizontal Home Rows
   + Performance-Optimized Thumbnails,
     Pagination, Favorites, PWA Install,
     Continue Watching, Advanced Search,
     Bilingual Switcher & Theme Switcher
========================================== */

const API_URL = "https://script.google.com/macros/s/AKfycby_Lxcf0X0bDVZF6hqKcl42YB8AelRc8EoFENbz1D61LaJ9UxZHeqiu7jNtJosgtx05/exec";

let libraryData = null;
let currentCategory = "All";
let currentPlaylistCategory = "All";
let activeSectionFilterId = "";

const CACHE_KEY = "shalomLibraryCache";
const MIN_REVALIDATE_MS = 60 * 1000;
const CACHE_TIME = 5 * 60 * 1000;
const FAVORITES_KEY = "shalomFavorites";
const WATCHED_KEY = "shalomWatchedItems";
const THEME_KEY = "shalomTheme";
const TEXT_SIZE_KEY = "shalomTextSize";
const EN_FONT_KEY = "shalomEnglishFont";
const TE_FONT_KEY = "shalomTeluguFont";
const BG_PLAY_KEY = "shalomBackgroundPlay";
const AUDIO_FIRST_KEY = "shalomDefaultAudioFirst";
const TRACK_HISTORY_KEY = "shalomTrackHistory";
const SHOW_BADGES_KEY = "shalomShowWatchedBadges";
const PLAYBACK_PROGRESS_KEY = "shalomPlaybackProgress";
const LANG_KEY = "shalomLanguage";
const INSTALL_DISMISS_KEY = "shalomPwaInstallDismissedAt";
const INSTALL_DISMISS_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;
const APP_UPDATE_CONFIG = {
  githubRepo: "__GITHUB_REPO__",
  currentVersion: "__APP_VERSION__",
  builtInBundleId: "__OTA_BUNDLE_ID__",
  checkIntervalMs: 6 * 60 * 60 * 1000,
  otaCheckIntervalMs: 15 * 60 * 1000,
  otaPollIntervalMs: 30 * 60 * 1000
};
const UPDATE_LAST_CHECK_KEY = "shalomUpdateLastCheckedAt";
const UPDATE_DISMISSED_TAG_KEY = "shalomUpdateDismissedTag";
const OTA_LAST_CHECK_KEY = "shalomOtaLastCheckedAt";
const OTA_LAST_STATUS_KEY = "shalomOtaLastStatus";

const LEGACY_LIGHT_THEMES = new Set([
  "light", "purewhite", "olive", "sky", "lavender", "sand", "mint", "rose",
  "ice", "pearl", "linen", "sage", "peach", "periwinkle", "champagne"
]);

const THEME_CONFIG = {
  light: { group: "white", metaColor: "#F5F7FA", isLight: true, swatchBg: "#F5F7FA", swatchAccent: "#2563EB", nameEn: "Light", subEn: "Crisp white & sapphire blue", nameTe: "లైట్", subTe: "తెలుపు & బ్లూ" },
  dark: { group: "dark", metaColor: "#14171D", isLight: false, swatchBg: "#14171D", swatchAccent: "#3B82F6", nameEn: "Dark", subEn: "Deep slate & azure blue", nameTe: "డార్క్", subTe: "డీప్ స్లేట్ & బ్లూ" }
};

const ENGLISH_FONTS = {
  default: { heading: "'Plus Jakarta Sans'", body: "'Plus Jakarta Sans'", query: "", nameEn: "Default (Plus Jakarta Sans)", nameTe: "డిఫాల్ట్ (Plus Jakarta Sans)" },
  jakarta: { heading: "'Plus Jakarta Sans'", body: "'Plus Jakarta Sans'", query: "Plus+Jakarta+Sans:wght@400;500;600;700;800", nameEn: "Plus Jakarta Sans (Modern)", nameTe: "Plus Jakarta Sans (మోడర్న్)" },
  outfit: { heading: "'Outfit'", body: "'Outfit'", query: "Outfit:wght@400;500;600;700;800", nameEn: "Outfit (Geometric)", nameTe: "Outfit (జియోమెట్రిక్)" },
  dmsans: { heading: "'DM Sans'", body: "'DM Sans'", query: "DM+Sans:wght@400;500;600;700", nameEn: "DM Sans (Clean Minimal)", nameTe: "DM Sans (క్లీన్ మినిమల్)" },
  poppins: { heading: "'Poppins'", body: "'Poppins'", query: "Poppins:wght@400;500;600;700", nameEn: "Poppins (Soft Rounded)", nameTe: "Poppins (రౌండెడ్)" },
  lora: { heading: "'Lora'", body: "'Lora'", query: "Lora:wght@400;500;600;700", nameEn: "Lora (Warm Serif)", nameTe: "Lora (వార్మ్ సెరిఫ్)" },
  playfair: { heading: "'Playfair Display'", body: "'Manrope'", query: "Playfair+Display:wght@500;600;700", nameEn: "Playfair Display (Classic)", nameTe: "Playfair Display (క్లాసిక్)" },
  merriweather: { heading: "'Merriweather'", body: "'Merriweather'", query: "Merriweather:wght@400;700", nameEn: "Merriweather (Book Serif)", nameTe: "Merriweather (బుక్ సెరిఫ్)" },
  sourceserif: { heading: "'Source Serif 4'", body: "'Source Serif 4'", query: "Source+Serif+4:wght@400;600;700", nameEn: "Source Serif 4 (Editorial)", nameTe: "Source Serif 4 (ఎడిటోరియల్)" },
  crimsonpro: { heading: "'Crimson Pro'", body: "'Crimson Pro'", query: "Crimson+Pro:wght@400;600;700", nameEn: "Crimson Pro (Literary)", nameTe: "Crimson Pro (లిటరరీ)" }
};

const TELUGU_FONTS = {
  default: { heading: "'Noto Serif Telugu'", body: "'Noto Sans Telugu'", query: "", nameEn: "Default (Noto Sans + Serif Telugu)", nameTe: "డిఫాల్ట్ (నోటో తెలుగు)" },
  notosans: { heading: "'Noto Sans Telugu'", body: "'Noto Sans Telugu'", query: "", nameEn: "Noto Sans Telugu (Modern)", nameTe: "నోటో శాన్స్ తెలుగు (మోడర్న్)" },
  notoserif: { heading: "'Noto Serif Telugu'", body: "'Noto Serif Telugu'", query: "", nameEn: "Noto Serif Telugu (Classic)", nameTe: "నోటో సెరిఫ్ తెలుగు (క్లాసిక్)" },
  anek: { heading: "'Anek Telugu'", body: "'Anek Telugu'", query: "Anek+Telugu:wght@400;500;600;700", nameEn: "Anek Telugu (Contemporary)", nameTe: "అనేక్ తెలుగు (ఆధునిక)" },
  tiro: { heading: "'Tiro Telugu'", body: "'Tiro Telugu'", query: "Tiro+Telugu", nameEn: "Tiro Telugu (Print Book)", nameTe: "తిరో తెలుగు (పుస్తక శైలి)" },
  mandali: { heading: "'Mandali'", body: "'Mandali'", query: "Mandali", nameEn: "Mandali (Soft Readable)", nameTe: "మండలి (మృదువైన)" },
  ramabhadra: { heading: "'Ramabhadra'", body: "'Noto Sans Telugu'", query: "Ramabhadra", nameEn: "Ramabhadra (Bold Headlines)", nameTe: "రామభద్ర (బోల్డ్ శీర్షికలు)" },
  ntr: { heading: "'NTR'", body: "'NTR'", query: "NTR", nameEn: "NTR (Smooth Rounded)", nameTe: "ఎన్టీఆర్ (స్మూత్ రౌండెడ్)" },
  mallanna: { heading: "'Mallanna'", body: "'Mallanna'", query: "Mallanna", nameEn: "Mallanna (Friendly Script)", nameTe: "మల్లన్న (ఫ్రెండ్లీ)" },
  tenali: { heading: "'Tenali Ramakrishna'", body: "'Tenali Ramakrishna'", query: "Tenali+Ramakrishna", nameEn: "Tenali Ramakrishna (Literary)", nameTe: "తెనాలి రామకృష్ణ (సాహిత్య)" }
};

let currentLanguage = "en";
let activeThemeGroup = null;

const HOME_ROW_LIMIT = 10;
const VIDEOS_PAGE_SIZE = 24;
const PLAYLISTS_PAGE_SIZE = 24;

let videosLimit = VIDEOS_PAGE_SIZE;
let playlistsLimit = PLAYLISTS_PAGE_SIZE;
let renderedVideosCount = 0;
let renderedPlaylistsCount = 0;
let requestTimeout = null;
let isFetchingLibrary = false;
let toastTimer = null;
let deferredInstallPrompt = null;

const libraryItemMap = new Map();
const resolvedThumbMap = new Map();
const failedThumbUrls = new Set();
const probedMaxResIds = new Set();


/* ==========================================
   BILINGUAL DICTIONARY (ENGLISH / TELUGU)
========================================== */

const I18N = {
  en: {
    pageTitle: "Shalom Tabernacle | Visakhapatnam",
    orgName: "Shalom Tabernacle",
    brandTitle: "SHALOM TABERNACLE",
    brandNameHtml: "SHALOM\n<span>TABERNACLE</span>",
    locationText: "Visakhapatnam",
    locationUpper: "VISAKHAPATNAM",
    footerCopy: "© 2026 Shalom Tabernacle. All rights reserved.",
    langSwitchLabel: "తెలుగు",
    langAboutBtn: "తెలుగులో చూడండి (Telugu)",
    langSwitchedToast: "Language switched to English",
    navHome: "Home",
    navVideos: "Videos",
    navPhotos: "Photos",
    navPlaylists: "Playlists",
    navFavorites: "Favorites",
    navHistory: "History",
    navAbout: "About",
    lightModeShort: "Light Mode",
    darkModeShort: "Dark Mode",
    switchToLightBtn: "Switch to Light Mode",
    switchToDarkBtn: "Switch to Dark Mode",
    lightThemeToast: "Light theme enabled",
    darkThemeToast: "Dark theme enabled",
    offlineBanner: "You are currently offline. Showing previously loaded messages, saved favorites, and local history.",
    heroEyebrow: "WELCOME TO SHALOM TABERNACLE",
    heroQuote: "🕊️ And in here, we don’t have no creed but Christ, that’s the creed; and no law but love; no book but the Bible. And Christ is the Head; and the Bible is our textbook; the world is my parish. So I like to just preach the way that I feel led to preach, and just the way that I see it. 🦅",
    heroAttributionHtml: "PAS. JOEL. P\n<span>Visakhapatnam</span>",
    heroRecentBadge: "RECENTLY ADDED",
    heroWatchNow: "Watch Now",
    heroWatchlist: "Watchlist",
    heroSaved: "Saved",
    resumeBtn: "▶ RESUME",
    resumeAtLabel: "Resume at {t}",
    timeLeftLabel: "{m}m left",
    resumedAtToast: "Resumed at {t}",
    audioRestartBtn: "↺ Start Over",
    restartedToast: "Started from beginning",
    continueEyebrow: "PICK UP WHERE YOU LEFT OFF",
    continueTitle: "Continue Watching",
    clearBtn: "CLEAR",
    viewAllBtn: "VIEW ALL →",
    recentEyebrow: "FRESH UPLOADS",
    recentTitle: "Recently Added",
    browseLibraryBtn: "BROWSE LIBRARY →",
    loadingRecent: "Loading recent additions...",
    swipeRecentHint: "← Swipe to explore recent videos & playlists →",
    latestEyebrow: "WATCH AND GROW",
    latestTitle: "Latest Messages",
    loadingVideos: "Loading videos...",
    swipeVideosHint: "← Swipe to explore more videos →",
    playlistsEyebrow: "EXPLORE OUR COLLECTIONS",
    playlistsTitle: "Featured Playlists",
    loadingPlaylists: "Loading playlists...",
    swipePlaylistsHint: "← Swipe to explore more playlists →",
    videosHeadingHtml: "Latest <span>Messages.</span>",
    videosSubtitle: "Search by title, preacher, description or category, and sort messages below.",
    searchVideosPlaceholder: "Search by title, preacher, description or category...",
    searchVideosAria: "Search videos",
    sortVideosAria: "Sort videos",
    playlistsHeadingHtml: "Featured <span>Playlists.</span>",
    playlistsSubtitle: "Find collections of messages and worship videos.",
    searchPlaylistsPlaceholder: "Search playlists by title, preacher, description or category...",
    searchPlaylistsAria: "Search playlists",
    sortPlaylistsAria: "Sort playlists",
    sortDefault: "Sort: Default Order",
    sortNewest: "Sort: Newest First",
    sortOldest: "Sort: Oldest First",
    sortTitle: "Sort: Title (A–Z)",
    filterAll: "All",
    loadMoreVideosDefault: "Load More Messages",
    loadMoreVideosRemaining: "Load More Messages ({n} remaining)",
    loadMorePlaylistsDefault: "Load More Playlists",
    loadMorePlaylistsRemaining: "Load More Playlists ({n} remaining)",
    noVideosFound: "No videos found. Try another search or category.",
    noPlaylistsYet: "Playlists will appear here once added.",
    photosEyebrow: "CHURCH MOMENTS",
    photosTitle: "Important Photos",
    photosHeadingHtml: "Church <span>Photos.</span>",
    photosSubtitle: "Important church gatherings, baptisms, youth meetings, and announcements in fast WebP format.",
    swipePhotosHint: "← Swipe to browse photos · Tap any photo to view full size →",
    loadMorePhotosDefault: "Load More Photos",
    noPhotosFound: "No church photos available yet.",
    favoritesEyebrow: "SAVED MESSAGES & PLAYLISTS",
    favoritesHeadingHtml: "Your <span>Favorites.</span>",
    favoritesSubtitle: "Messages and playlists saved on this device.",
    noFavoritesCount: "No saved favorites yet",
    clearFavoritesBtn: "CLEAR FAVORITES",
    emptyFavoritesText: "You haven't saved any favorites yet. Tap the heart icon on any video or playlist.",
    historyEyebrow: "YOUR WATCHING ACTIVITY",
    historyHeadingHtml: "Watch <span>Again.</span>",
    historySubtitle: "Find videos you opened recently.",
    noHistoryCount: "No videos in your history",
    clearHistoryBtn: "CLEAR HISTORY",
    emptyHistoryText: "You haven't opened any videos yet.",
    aboutEyebrow: "GET TO KNOW US",
    aboutHeadingHtml: "About <span>Us.</span>",
    aboutSubtitle: "Welcome to Shalom Tabernacle.",
    aboutPanelTitle: "Shalom Tabernacle",
    aboutPara1: "Welcome to Shalom Tabernacle, Visakhapatnam. This website is a place to explore our messages, teachings and worship collections.",
    aboutPara2: "Watch and revisit the messages that inspire your faith and help you grow in the Word of God.",
    prefsTitle: "Display & App Preferences",
    prefsDesc: "Customize your reading theme, switch language, or install the Shalom Tabernacle app for offline browsing.",
    installAppBtn: "Install App",
    howToInstallBtn: "How to Install",
    installTitle: "Install Shalom Tabernacle",
    installBannerSub: "Add to your home screen for quick access to messages & playlists.",
    installBannerSubIos: "Tap below for Safari Add to Home Screen steps.",
    notNowBtn: "Not now",
    gotItBtn: "Got It",
    updateAvailableTitle: "New Update Available",
    updateAvailableSub: "Tap refresh to load the latest features and improvements.",
    laterBtn: "Later",
    refreshNowBtn: "Refresh Now",
    updatingBtn: "Updating...",
    introOverlayAria: "Shalom Tabernacle Intro Video",
    introSkipBtn: "Skip Intro →",
    introSoundBtn: "🔊 Tap for Sound",
    introReplayBtn: "Watch Intro",
    installGuideIosHtml: "<p>Install <strong>Shalom Tabernacle</strong> directly to your iPhone or iPad home screen:</p><ol><li>Tap the <strong>Share</strong> icon in Safari's toolbar.</li><li>Scroll down and tap <strong>Add to Home Screen</strong>.</li><li>Tap <strong>Add</strong> in the top-right corner.</li></ol>",
    installGuideOtherHtml: "<p>Your browser does not show an automatic install prompt right now. You can still install or pin <strong>Shalom Tabernacle</strong>:</p><ol><li>Open your browser's menu (<strong>⋮</strong> or <strong>⋯</strong>) or address bar install icon.</li><li>Choose <strong>Install App</strong>, <strong>Add to Home Screen</strong>, or <strong>Create Shortcut</strong>.</li></ol>",
    installingToast: "Installing Shalom Tabernacle...",
    installedToast: "Shalom Tabernacle app installed!",
    watchVideoBtn: "▶ WATCH VIDEO",
    openPlaylistBtn: "▶ OPEN PLAYLIST",
    watchAgainBtn: "▶ WATCH AGAIN",
    removeHistoryBtn: "Remove from history ×",
    continueLabel: "Continue Watching",
    videoTag: "Video",
    playlistTag: "Playlist",
    playlistCollectionSub: "Shalom Tabernacle Collection",
    addFavAria: "Add to favorites",
    removeFavAria: "Remove from favorites",
    saveFavTitle: "Save to favorites",
    addedFavToast: "Added to Favorites",
    removedFavToast: "Removed from Favorites",
    clearedFavToast: "Favorites cleared",
    clearedHistoryToast: "Viewing history cleared",
    confirmClearFavorites: "Remove all saved favorites?",
    confirmClearHistory: "Clear all your recently watched videos?",
    offlineNoCacheError: "You are offline and no previously loaded library is cached yet.",
    connectError: "Unable to connect. Please check your internet and refresh.",
    timeoutError: "Connection is taking too long. Please refresh the page.",
    libraryError: "Unable to load the video library.",
    noRecentUploads: "No recent uploads available yet.",
    noVideosAvailable: "No videos available yet.",
    noPlaylistsAvailable: "No playlists available yet.",
    watchedBadge: "Watched",
    playerCloseAria: "Close video player",
    playerOpenYoutubeBtn: "Open on YouTube ↗",
    playerMarkWatchedBtn: "Mark as Watched",
    playerWatchedActiveBtn: "✓ Watched",
    markedWatchedToast: "Marked as watched",
    unmarkedWatchedToast: "Removed watched mark",
    navWatch: "Watch",
    relatedEyebrow: "MORE MESSAGES & SERIES",
    relatedTitle: "Related Videos",
    bgPlayToggle: "🎧 Background Play",
    bgPlayActiveToast: "Background play active! You can browse other tabs while listening.",
    miniPlayerBtn: "Mini Player",
    miniPlayerActiveBtn: "✓ Mini Player",
    miniPlayerActiveSub: "Background Play Active",
    ctrlPlay: "Play",
    ctrlPause: "Pause",
    ctrlRewind: "Rewind 10 seconds",
    ctrlForward: "Forward 10 seconds",
    ctrlMute: "Mute",
    ctrlUnmute: "Unmute",
    ctrlSpeed: "Playback Speed",
    ctrlFullscreen: "Fullscreen",
    ctrlAutoRotate: "Auto-rotate Fullscreen",
    watchBack: "← Back",
    pastorAdminBtn: "🔒 Pastor Admin",
    adminEyebrow: "CHURCH LIBRARY CURATION",
    adminHeadingHtml: "Pastor <span>Admin.</span>",
    adminSubtitle: "Manage videos and playlists curated exclusively for church members.",
    adminCheckingTitle: "Verifying Access...",
    adminCheckingDesc: "Checking Pastor Admin security settings.",
    adminSetupTitle: "Create Pastor Password",
    adminSetupDesc: "Set your Pastor Admin password to lock library editing. Only someone with this password can add, edit, or delete videos and playlists.",
    adminNewPasswordLabel: "New Password (minimum 8 characters)",
    adminConfirmPasswordLabel: "Confirm Password",
    adminSetupSubmitBtn: "Save Password & Unlock",
    adminLoginTitle: "Pastor Sign In",
    adminLoginDesc: "Enter the Pastor Admin password to manage curated videos and playlists for church members.",
    adminPasswordLabel: "Admin Password",
    adminLoginBtn: "Unlock Admin View",
    adminBackHomeBtn: "Back to Library",
    pastorAdminFooter: "🔒 Pastor Admin",
    sheetSyncToggleBtn: "⇄ Sheet Sync",
    watchAudioOnlyBtn: "🎧 Audio Only (Screen-Off)",
    watchVideoModeBtn: "📺 Video Mode",
    watchAudioHint: "🎧 Screen-Off Audio Active — you can lock your phone screen or switch apps while listening.",
    audioBadge: "🎧 Audio",
    audioLoadErrorToast: "Could not play audio link. Switched back to video.",
    sheetScriptCopiedToast: "Apps Script code copied to clipboard",
    navSettings: "Settings",
    openSettingsBtn: "⚙ Themes & Settings",
    settingsEyebrow: "CUSTOMIZE YOUR EXPERIENCE",
    settingsHeadingHtml: "App <span>Settings.</span>",
    settingsSubtitle: "Choose your preferred color theme, reading text size, listening preferences, and device storage options.",
    settingsThemeTitle: "Theme",
    settingsThemeDesc: "Switch between clean Light and Dark modes.",
    settingsThemeSubLabel: "Choose Mode",
    themeGroupDark: "Dark",
    themeGroupWhite: "Light",
    themeActiveLabel: "✓ Active",
    themeAppliedToast: "{name} theme enabled",
    settingsDisplayTitle: "Fonts & Reading Size",
    settingsDisplayDesc: "Pick an English or Telugu font from the dropdown menus, or resize text across the app.",
    settingsEnFontTitle: "English Font",
    settingsEnFontSub: "Choose from 10 curated English display & reading fonts.",
    settingsTeFontTitle: "Telugu Font",
    settingsTeFontSub: "Choose from 10 readable Telugu script fonts.",
    fontPreviewHeading: "Shalom Tabernacle · షాలోమ్ టబర్నికల్",
    fontPreviewBody: "Faith comes by hearing, and hearing by the Word of God. · దేవుని వాక్యము వినుటవలన విశ్వాసము కలుగును.",
    fontUpdatedToast: "Font updated: {name}",
    settingsTextSizeTitle: "Reading Text Size",
    settingsTextSizeSub: "Adjust card titles, quotes, and descriptions for easier reading.",
    textSizeCompact: "Compact",
    textSizeStandard: "Standard",
    textSizeLarge: "Large",
    settingsPlaybackTitle: "Language & Features",
    settingsPlaybackDesc: "Personalize language, background listening in other apps, and watch tracking with ON/OFF controls.",
    settingsLangTitle: "App Language",
    settingsLangSub: "Switch interface language between English and Telugu.",
    settingsBgPlayTitle: "Background Listening (Other Apps & Screen-Off)",
    settingsBgPlaySub: "Keep sermon audio playing when switching to other apps, locking your screen, or browsing tabs.",
    settingsAudioFirstTitle: "Auto-Start Screen-Off Audio",
    settingsAudioFirstSub: "Open sermons directly in Audio Mode whenever an MP3/audio link is available.",
    settingsTrackHistoryTitle: "Save Watch History",
    settingsTrackHistorySub: "Remember recently opened messages in Continue Watching and History.",
    settingsShowBadgesTitle: "Show Watched Badges",
    settingsShowBadgesSub: "Display a \"✓ Watched\" badge on video cards you have opened.",
    toggleOn: "ON",
    toggleOff: "OFF",
    settingsDataTitle: "Library Sync & Device Data",
    settingsDataDesc: "Fetch newly uploaded messages or manage data stored on this phone or browser.",
    settingsRefreshBtn: "↻ Refresh Library Now",
    settingsResetBtn: "↺ Reset Display Settings",
    settingsRefreshedToast: "Library refreshed from server",
    settingsResetToast: "Display & playback settings reset to defaults",
    textSizeUpdatedToast: "Text size updated",
    settingSavedToast: "Preference saved",
    miniPlayerClosedToast: "Mini player closed",
    playlistDetailEyebrow: "PLAYLIST COLLECTION",
    playlistPlayAllBtn: "▶ Play All",
    playlistVideosHeading: "Videos in This Playlist",
    playlistSearchPlaceholder: "Filter videos in this playlist...",
    playlistLoadingVideos: "Loading playlist videos...",
    playlistVideosCount: "{n} Videos",
    playlistVideoCountOne: "1 Video",
    playlistNoPlayableVideos: "No playable videos are currently available in this playlist.",
    playlistNoFilterMatches: "No videos in this playlist match your search.",
    playlistPlayVideoBtn: "▶ Play",
    playlistNowPlayingBtn: "Playing",
    playlistSaveBtn: "♡ Save Playlist",
    playlistSavedBtn: "♥ Saved",
    playlistQueuePosition: "Video {current} of {total}",
    playlistPrevBtn: "‹ Prev",
    playlistNextBtn: "Next ›",
    playlistViewAllBtn: "All Videos",
    liveNowBadge: "🔴 LIVE NOW",
    liveServiceActiveLabel: "Live Church Service",
    liveJoinWorshipBtn: "▶ Join Live Worship",
    liveShareBtn: "💬 Share Live on WhatsApp",
    liveLocationText: "Shalom Tabernacle, Visakhapatnam",
    upcomingServiceLabel: "NEXT SERVICE",
    viewScheduleBtn: "Weekly Timings ▾",
    countdownDays: "Days",
    countdownHours: "Hours",
    countdownMins: "Mins",
    countdownSecs: "Secs",
    addToCalendarBtn: "Add to Calendar",
    setReminderBtn: "Remind Me",
    reminderActiveToast: "Reminder set! You will be alerted before service begins.",
    reminderAlreadySetToast: "Reminder is already active for upcoming services.",
    weeklyScheduleHeading: "Shalom Tabernacle Service Timetable (IST)",
    schedSundayMorningDay: "Sunday Morning",
    schedSundayMorningName: "Worship & Ministry Service",
    schedSundayEveningDay: "Sunday Evening",
    schedSundayEveningName: "Evening Praise & Word",
    schedWednesdayDay: "Wednesday",
    schedWednesdayName: "Fasting & Intercession Prayer",
    schedFridayDay: "Friday",
    schedFridayName: "Cottage Prayer & Fellowship",
    liveShareSubject: "🕊️ Shalom Tabernacle Live Worship",
    liveShareMessage: "Join the Live Service at Shalom Tabernacle, Visakhapatnam with Pas. Joel. P! Watch live now:",
    churchDirectionsBtn: "Get Directions",
    shareInviteBtn: "WhatsApp Invite",
    tabAutoUpcoming: "Next Service",
    tabSunMorning: "Sun 9:30 AM",
    tabSunEvening: "Sun 6:30 PM",
    tabWedFasting: "Wed 10:30 AM",
    tabFriCottage: "Fri 7:00 PM",
    selectedServiceLabel: "SERVICE SCHEDULE",
    scheduleDrawerOpen: "Weekly Timetable & Info ▾",
    scheduleDrawerClose: "Close Timetable ▴",
    liveBadgeActive: "LIVE NOW",
    liveEqStatus: "Broadcasting Sanctuary Worship Live",
    istTimezoneNote: "Live countdown in Indian Standard Time (IST, UTC+5:30)",
    reminderActiveBtn: "✓ Reminder Active",
    copyInviteBtn: "Copy Invite",
    inviteCopiedToast: "Church service invite copied to clipboard!",
    selectServiceBtn: "View Countdown",
    liveSyncTag: "COUNTDOWN TO WORSHIP",
    liveTimezoneTag: "IST · UTC+5:30"
  },
  te: {
    pageTitle: "షాలోమ్ టబర్నికల్ | విశాఖపట్నం",
    orgName: "షాలోమ్ టబర్నికల్",
    brandTitle: "షాలోమ్ టబర్నికల్",
    brandNameHtml: "షాలోమ్\n<span>టబర్నికల్</span>",
    locationText: "విశాఖపట్నం",
    locationUpper: "విశాఖపట్నం",
    footerCopy: "© 2026 షాలోమ్ టబర్నికల్. సర్వ హక్కులు ప్రత్యేకించబడినవి.",
    langSwitchLabel: "English",
    langAboutBtn: "Switch to English",
    langSwitchedToast: "భాష తెలుగులోకి మార్చబడింది",
    navHome: "హోమ్",
    navVideos: "వీడియోలు",
    navPhotos: "ఫోటోలు",
    navPlaylists: "ప్లేలిస్ట్‌లు",
    navFavorites: "ఇష్టమైనవి",
    navHistory: "చరిత్ర",
    navAbout: "గురించి",
    lightModeShort: "లైట్ మోడ్",
    darkModeShort: "డార్క్ మోడ్",
    switchToLightBtn: "లైట్ మోడ్‌కు మార్చండి",
    switchToDarkBtn: "డార్క్ మోడ్‌కు మార్చండి",
    lightThemeToast: "లైట్ థీమ్ ఆన్ చేయబడింది",
    darkThemeToast: "డార్క్ థీమ్ ఆన్ చేయబడింది",
    offlineBanner: "మీరు ప్రస్తుతం ఆఫ్‌లైన్‌లో ఉన్నారు. గతంలో లోడ్ చేసిన సందేశాలు, సేవ్ చేసిన ఇష్టమైనవి మరియు స్థానిక చరిత్ర చూపబడుతున్నాయి.",
    heroEyebrow: "షాలోమ్ టబర్నికల్‌కు స్వాగతం",
    heroQuote: "🕊️ ఇక్కడ మాకు క్రీస్తు తప్ప మరే విశ్వాస సూత్రం లేదు, అదే మా విశ్వాసం; ప్రేమ తప్ప మరే చట్టం లేదు; బైబిల్ తప్ప మరే గ్రంథం లేదు. క్రీస్తే శిరస్సు; బైబిలే మా పాఠ్యపుస్తకం; లోకమే నా పరిచర్య క్షేత్రం. కాబట్టి నాకు ప్రేరేపించబడిన రీతిలో, నేను చూసిన విధంగానే వాక్యాన్ని ప్రకటించడం నాకు ఇష్టం. 🦅",
    heroAttributionHtml: "పాస్టర్ జోయెల్. పి\n<span>విశాఖపట్నం</span>",
    heroRecentBadge: "కొత్తగా జోడించబడినవి",
    heroWatchNow: "ఇప్పుడు చూడండి",
    heroWatchlist: "సేవ్ చేయండి",
    heroSaved: "సేవ్ అయింది",
    resumeBtn: "▶ కొనసాగించండి",
    resumeAtLabel: "{t} వద్ద కొనసాగించండి",
    timeLeftLabel: "{m} ని. మిగిలాయి",
    resumedAtToast: "{t} వద్ద నుండి కొనసాగించబడింది",
    audioRestartBtn: "↺ మొదటి నుండి",
    restartedToast: "మొదటి నుండి ప్రారంభమైంది",
    continueEyebrow: "మీరు ఆపిన చోటు నుండి కొనసాగించండి",
    continueTitle: "చూడటం కొనసాగించండి",
    clearBtn: "క్లియర్",
    viewAllBtn: "అన్నీ చూడండి →",
    recentEyebrow: "కొత్తగా చేర్చబడినవి",
    recentTitle: "ఇటీవల చేర్చబడినవి",
    browseLibraryBtn: "లైబ్రరీ చూడండి →",
    loadingRecent: "ఇటీవలి అప్‌లోడ్‌లు లోడ్ అవుతున్నాయి...",
    swipeRecentHint: "← ఇటీవలి వీడియోలు & ప్లేలిస్ట్‌ల కోసం స్వైప్ చేయండి →",
    latestEyebrow: "చూడండి మరియు ఎదగండి",
    latestTitle: "తాజా సందేశాలు",
    loadingVideos: "వీడియోలు లోడ్ అవుతున్నాయి...",
    swipeVideosHint: "← మరిన్ని వీడియోల కోసం స్వైప్ చేయండి →",
    playlistsEyebrow: "మా సేకరణలను చూడండి",
    playlistsTitle: "ప్రత్యేక ప్లేలిస్ట్‌లు",
    loadingPlaylists: "ప్లేలిస్ట్‌లు లోడ్ అవుతున్నాయి...",
    swipePlaylistsHint: "← మరిన్ని ప్లేలిస్ట్‌ల కోసం స్వైప్ చేయండి →",
    videosHeadingHtml: "తాజా <span>సందేశాలు.</span>",
    videosSubtitle: "శీర్షిక, బోధకుడు, వివరణ లేదా వర్గం ద్వారా వెతకండి మరియు సందేశాలను క్రమబద్ధీకరించండి.",
    searchVideosPlaceholder: "శీర్షిక, బోధకుడు, వివరణ లేదా వర్గం ద్వారా వెతకండి...",
    searchVideosAria: "వీడియోలు వెతకండి",
    sortVideosAria: "వీడియోలను క్రమబద్ధీకరించండి",
    playlistsHeadingHtml: "ప్రత్యేక <span>ప్లేలిస్ట్‌లు.</span>",
    playlistsSubtitle: "సందేశాలు మరియు ఆరాధన వీడియోల సేకరణలను కనుగొనండి.",
    searchPlaylistsPlaceholder: "శీర్షిక, బోధకుడు, వివరణ లేదా వర్గం ద్వారా ప్లేలిస్ట్‌లను వెతకండి...",
    searchPlaylistsAria: "ప్లేలిస్ట్‌లు వెతకండి",
    sortPlaylistsAria: "ప్లేలిస్ట్‌లను క్రమబద్ధీకరించండి",
    sortDefault: "క్రమం: సాధారణ క్రమం",
    sortNewest: "క్రమం: కొత్తవి ముందుగా",
    sortOldest: "క్రమం: పాతవి ముందుగా",
    sortTitle: "క్రమం: శీర్షిక (A–Z)",
    filterAll: "అన్నీ",
    loadMoreVideosDefault: "మరిన్ని సందేశాలు లోడ్ చేయండి",
    loadMoreVideosRemaining: "మరిన్ని సందేశాలు లోడ్ చేయండి ({n} మిగిలాయి)",
    loadMorePlaylistsDefault: "మరిన్ని ప్లేలిస్ట్‌లు లోడ్ చేయండి",
    loadMorePlaylistsRemaining: "మరిన్ని ప్లేలిస్ట్‌లు లోడ్ చేయండి ({n} మిగిలాయి)",
    noVideosFound: "వీడియోలు కనుగొనబడలేదు. మరొక శోధన లేదా వర్గాన్ని ప్రయత్నించండి.",
    noPlaylistsYet: "ప్లేలిస్ట్‌లు జోడించబడిన తర్వాత ఇక్కడ కనిపిస్తాయి.",
    photosEyebrow: "చర్చి జ్ఞాపకాలు",
    photosTitle: "ముఖ్యమైన ఫోటోలు",
    photosHeadingHtml: "చర్చి <span>ఫోటోలు.</span>",
    photosSubtitle: "చర్చి కూటాలు, బాప్తిస్మములు, యవ్వనస్తుల సమావేశాలు మరియు ప్రకటనల ఫోటోలు.",
    swipePhotosHint: "← ఫోటోలు చూడటానికి స్వైప్ చేయండి · పూర్తిగా చూడటానికి నొక్కండి →",
    loadMorePhotosDefault: "మరిన్ని ఫోటోలు లోడ్ చేయండి",
    noPhotosFound: "ఇంకా ఫోటోలు అందుబాటులో లేవు.",
    favoritesEyebrow: "సేవ్ చేసిన సందేశాలు & ప్లేలిస్ట్‌లు",
    favoritesHeadingHtml: "మీ <span>ఇష్టమైనవి.</span>",
    favoritesSubtitle: "ఈ పరికరంలో సేవ్ చేయబడిన సందేశాలు మరియు ప్లేలిస్ట్‌లు.",
    noFavoritesCount: "ఇంకా ఇష్టమైనవి సేవ్ చేయబడలేదు",
    clearFavoritesBtn: "ఇష్టమైనవి క్లియర్ చేయండి",
    emptyFavoritesText: "మీరు ఇంకా ఏవీ ఇష్టమైన వాటిలో సేవ్ చేయలేదు. ఏదైనా వీడియో లేదా ప్లేలిస్ట్‌పై హార్ట్ చిహ్నాన్ని నొక్కండి.",
    historyEyebrow: "మీరు చూసిన వీడియోల వివరాలు",
    historyHeadingHtml: "మళ్లీ <span>చూడండి.</span>",
    historySubtitle: "మీరు ఇటీవల తెరిచిన వీడియోలను చూడండి.",
    noHistoryCount: "మీ చరిత్రలో వీడియోలు లేవు",
    clearHistoryBtn: "చరిత్రను క్లియర్ చేయండి",
    emptyHistoryText: "మీరు ఇంకా ఏ వీడియోలను తెరవలేదు.",
    aboutEyebrow: "మా గురించి తెలుసుకోండి",
    aboutHeadingHtml: "మా <span>గురించి.</span>",
    aboutSubtitle: "షాలోమ్ టబర్నికల్‌కు స్వాగతం.",
    aboutPanelTitle: "షాలోమ్ టబర్నికల్",
    aboutPara1: "విశాఖపట్నంలోని షాలోమ్ టబర్నికల్‌కు స్వాగతం. ఈ వెబ్‌సైట్ మా సందేశాలు, బోధనలు మరియు ఆరాధన సేకరణలను అన్వేషించడానికి ఒక వేదిక.",
    aboutPara2: "మీ విశ్వాసాన్ని ప్రేరేపించే మరియు దేవుని వాక్యంలో ఎదగడానికి సహాయపడే సందేశాలను చూడండి మరియు మళ్లీ వీక్షించండి.",
    prefsTitle: "డిస్‌ప్లే & యాప్ ప్రాధాన్యతలు",
    prefsDesc: "మీ థీమ్ మరియు భాషను మార్చుకోండి లేదా ఆఫ్‌లైన్ బ్రౌజింగ్ కోసం షాలోమ్ టబర్నికల్ యాప్‌ను ఇన్‌స్టాల్ చేయండి.",
    installAppBtn: "యాప్ ఇన్‌స్టాల్ చేయండి",
    howToInstallBtn: "ఇన్‌స్టాల్ చేయడం ఎలా",
    installTitle: "షాలోమ్ టబర్నికల్ ఇన్‌స్టాల్ చేయండి",
    installBannerSub: "సందేశాలు & ప్లేలిస్ట్‌లను త్వరగా చూడటానికి మీ హోమ్ స్క్రీన్‌కు జోడించండి.",
    installBannerSubIos: "సఫారిలో హోమ్ స్క్రీన్‌కు జోడించే దశల కోసం క్రింద నొక్కండి.",
    notNowBtn: "ఇప్పుడు కాదు",
    gotItBtn: "అర్థమైంది",
    updateAvailableTitle: "కొత్త అప్‌డేట్ అందుబాటులో ఉంది",
    updateAvailableSub: "కొత్త ఫీచర్లు మరియు మార్పులను పొందడానికి ఇప్పుడే రిఫ్రెష్ చేయండి.",
    laterBtn: "తర్వాత",
    refreshNowBtn: "ఇప్పుడే రిఫ్రెష్",
    updatingBtn: "అప్‌డేట్ అవుతోంది...",
    introOverlayAria: "షాలోమ్ టబర్నికల్ పరిచయ వీడియో",
    introSkipBtn: "దాటవేయండి →",
    introSoundBtn: "🔊 సౌండ్ కోసం నొక్కండి",
    introReplayBtn: "పరిచయ వీడియో చూడండి",
    installGuideIosHtml: "<p>మీ iPhone లేదా iPad హోమ్ స్క్రీన్‌పై నేరుగా <strong>షాలోమ్ టబర్నికల్</strong> ఇన్‌స్టాల్ చేయండి:</p><ol><li>సఫారి టూల్‌బార్‌లోని <strong>Share</strong> చిహ్నాన్ని నొక్కండి.</li><li>క్రిందికి స్క్రోల్ చేసి <strong>Add to Home Screen</strong> నొక్కండి.</li><li>పై కుడి మూలలో ఉన్న <strong>Add</strong> నొక్కండి.</li></ol>",
    installGuideOtherHtml: "<p>మీ బ్రౌజర్ ప్రస్తుతం ఆటోమేటిక్ ఇన్‌స్టాల్ ప్రాంప్ట్ చూపడం లేదు. అయినా మీరు <strong>షాలోమ్ టబర్నికల్</strong> ఇన్‌స్టాల్ చేయవచ్చు:</p><ol><li>మీ బ్రౌజర్ మెను (<strong>⋮</strong> లేదా <strong>⋯</strong>) లేదా అడ్రస్ బార్ ఇన్‌స్టాల్ చిహ్నాన్ని తెరవండి.</li><li><strong>Install App</strong>, <strong>Add to Home Screen</strong>, లేదా <strong>Create Shortcut</strong> ఎంచుకోండి.</li></ol>",
    installingToast: "షాలోమ్ టబర్నికల్ ఇన్‌స్టాల్ అవుతోంది...",
    installedToast: "షాలోమ్ టబర్నికల్ యాప్ ఇన్‌స్టాల్ చేయబడింది!",
    watchVideoBtn: "▶ వీడియో చూడండి",
    openPlaylistBtn: "▶ ప్లేలిస్ట్ తెరవండి",
    watchAgainBtn: "▶ మళ్లీ చూడండి",
    removeHistoryBtn: "చరిత్ర నుండి తీసివేయండి ×",
    continueLabel: "చూడటం కొనసాగించండి",
    videoTag: "వీడియో",
    playlistTag: "ప్లేలిస్ట్",
    playlistCollectionSub: "షాలోమ్ టబర్నికల్ సేకరణ",
    addFavAria: "ఇష్టమైన వాటిలో చేర్చండి",
    removeFavAria: "ఇష్టమైన వాటి నుండి తీసివేయండి",
    saveFavTitle: "ఇష్టమైన వాటిలో సేవ్ చేయండి",
    addedFavToast: "ఇష్టమైన వాటిలో చేర్చబడింది",
    removedFavToast: "ఇష్టమైన వాటి నుండి తీసివేయబడింది",
    clearedFavToast: "ఇష్టమైనవి క్లియర్ చేయబడ్డాయి",
    clearedHistoryToast: "వీక్షణ చరిత్ర క్లియర్ చేయబడింది",
    confirmClearFavorites: "సేవ్ చేసిన అన్ని ఇష్టమైన వాటిని తీసివేయాలా?",
    confirmClearHistory: "మీరు ఇటీవల చూసిన అన్ని వీడియోలను క్లియర్ చేయాలా?",
    offlineNoCacheError: "మీరు ఆఫ్‌లైన్‌లో ఉన్నారు మరియు గతంలో లోడ్ చేసిన లైబ్రరీ ఇంకా సేవ్ చేయబడలేదు.",
    connectError: "కనెక్ట్ చేయడం సాధ్యం కాలేదు. దయచేసి మీ ఇంటర్నెట్ తనిఖీ చేసి రిఫ్రెష్ చేయండి.",
    timeoutError: "కనెక్షన్ చాలా సమయం తీసుకుంటోంది. దయచేసి పేజీని రిఫ్రెష్ చేయండి.",
    libraryError: "వీడియో లైబ్రరీని లోడ్ చేయడం సాధ్యం కాలేదు.",
    noRecentUploads: "ఇంకా ఇటీవలి అప్‌లోడ్‌లు అందుబాటులో లేవు.",
    noVideosAvailable: "ఇంకా వీడియోలు అందుబాటులో లేవు.",
    noPlaylistsAvailable: "ఇంకా ప్లేలిస్ట్‌లు అందుబాటులో లేవు.",
    watchedBadge: "చూశారు",
    playerCloseAria: "వీడియో ప్లేయర్ మూసివేయండి",
    playerOpenYoutubeBtn: "YouTube లో తెరవండి ↗",
    playerMarkWatchedBtn: "చూసినట్లు గుర్తించండి",
    playerWatchedActiveBtn: "✓ చూశారు",
    markedWatchedToast: "చూసినట్లు గుర్తించబడింది",
    unmarkedWatchedToast: "చూసిన గుర్తు తీసివేయబడింది",
    navWatch: "వీక్షించు",
    relatedEyebrow: "మరిన్ని సందేశాలు & సిరీస్",
    relatedTitle: "సంబంధిత వీడియోలు",
    bgPlayToggle: "🎧 బ్యాక్‌గ్రౌండ్ ప్లే",
    bgPlayActiveToast: "బ్యాక్‌గ్రౌండ్ ప్లే ఆన్‌లో ఉంది! మీరు వింటూ ఇతర ట్యాబ్‌లను బ్రౌజ్ చేయవచ్చు.",
    miniPlayerBtn: "మినీ ప్లేయర్",
    miniPlayerActiveBtn: "✓ మినీ ప్లేయర్",
    miniPlayerActiveSub: "బ్యాక్‌గ్రౌండ్ ప్లే ఆన్‌లో ఉంది",
    ctrlPlay: "ప్లే",
    ctrlPause: "పాజ్",
    ctrlRewind: "10 సె వెనక్కి",
    ctrlForward: "10 సె ముందుకు",
    ctrlMute: "మ్యూట్",
    ctrlUnmute: "అన్‌మ్యూట్",
    ctrlSpeed: "ప్లేబ్యాక్ వేగం",
    ctrlFullscreen: "పూర్తి స్క్రీన్",
    ctrlAutoRotate: "ఆటో రొటేట్ ఫుల్‌స్క్రీన్",
    watchBack: "← వెనుకకు",
    pastorAdminBtn: "🔒 పాస్టర్ అడ్మిన్",
    adminEyebrow: "చర్చి లైబ్రరీ నిర్వహణ",
    adminHeadingHtml: "పాస్టర్ <span>అడ్మిన్.</span>",
    adminSubtitle: "చర్చి సభ్యుల కోసం వీడియోలు మరియు ప్లేలిస్ట్‌లను సులభంగా నిర్వహించండి.",
    adminCheckingTitle: "యాక్సెస్ తనిఖీ చేస్తోంది...",
    adminCheckingDesc: "పాస్టర్ అడ్మిన్ సెక్యూరిటీ సెట్టింగ్‌లను తనిఖీ చేస్తోంది.",
    adminSetupTitle: "పాస్టర్ పాస్‌వర్డ్ సెట్ చేయండి",
    adminSetupDesc: "లైబ్రరీ ఎడిటింగ్‌ను లాక్ చేయడానికి మీ పాస్టర్ అడ్మిన్ పాస్‌వర్డ్‌ను సెట్ చేయండి. ఈ పాస్‌వర్డ్ ఉన్నవారు మాత్రమే వీడియోలు మరియు ప్లేలిస్ట్‌లను జోడించగలరు, సవరించగలరు లేదా తొలగించగలరు.",
    adminNewPasswordLabel: "కొత్త పాస్‌వర్డ్ (కనీసం 8 అక్షరాలు)",
    adminConfirmPasswordLabel: "పాస్‌వర్డ్ నిర్ధారించండి",
    adminSetupSubmitBtn: "పాస్‌వర్డ్ సేవ్ చేసి తెరవండి",
    adminLoginTitle: "పాస్టర్ సైన్ ఇన్",
    adminLoginDesc: "చర్చి సభ్యుల కోసం వీడియోలు మరియు ప్లేలిస్ట్‌లను నిర్వహించడానికి పాస్టర్ అడ్మిన్ పాస్‌వర్డ్‌ను నమోదు చేయండి.",
    adminPasswordLabel: "అడ్మిన్ పాస్‌వర్డ్",
    adminLoginBtn: "అడ్మిన్ వ్యూ తెరవండి",
    adminBackHomeBtn: "లైబ్రరీకి తిరిగి వెళ్ళండి",
    pastorAdminFooter: "🔒 పాస్టర్ అడ్మిన్",
    sheetSyncToggleBtn: "⇄ షీట్ సింక్",
    watchAudioOnlyBtn: "🎧 ఆడియో మాత్రమే (స్క్రీన్-ఆఫ్)",
    watchVideoModeBtn: "📺 వీడియో మోడ్",
    watchAudioHint: "🎧 స్క్రీన్-ఆఫ్ ఆడియో ఆన్‌లో ఉంది — మీరు ఫోన్ స్క్రీన్ లాక్ చేసి కూడా ప్రసంగాన్ని వినవచ్చు.",
    audioBadge: "🎧 ఆడియో",
    audioLoadErrorToast: "ఆడియో లింక్ ప్లే కాలేదు. వీడియో మోడ్‌కు మార్చబడింది.",
    sheetScriptCopiedToast: "యాప్స్ స్క్రిప్ట్ కోడ్ కాపీ చేయబడింది",
    navSettings: "సెట్టింగ్స్",
    openSettingsBtn: "⚙ థీమ్స్ & సెట్టింగ్స్",
    settingsEyebrow: "మీ అనుభవాన్ని మార్చుకోండి",
    settingsHeadingHtml: "యాప్ <span>సెట్టింగ్స్.</span>",
    settingsSubtitle: "మీకు నచ్చిన థీమ్, టెక్స్ట్ పరిమాణం, ఆడియో మరియు స్టోరేజ్ సెట్టింగ్‌లను ఎంచుకోండి.",
    settingsThemeTitle: "థీమ్",
    settingsThemeDesc: "క్లీన్ లైట్ మరియు డార్క్ మోడ్‌ల మధ్య మార్చుకోండి.",
    settingsThemeSubLabel: "మోడ్ ఎంచుకోండి",
    themeGroupDark: "డార్క్",
    themeGroupWhite: "లైట్",
    themeActiveLabel: "✓ యాక్టివ్",
    themeAppliedToast: "{name} థీమ్ ఆన్ చేయబడింది",
    settingsDisplayTitle: "ఫాంట్లు & టెక్స్ట్ పరిమాణం",
    settingsDisplayDesc: "డ్రాప్‌డౌన్ మెనూ నుండి ఇంగ్లీష్ లేదా తెలుగు ఫాంట్‌ను ఎంచుకోండి లేదా టెక్స్ట్ పరిమాణాన్ని మార్చండి.",
    settingsEnFontTitle: "ఇంగ్లీష్ ఫాంట్",
    settingsEnFontSub: "10 ఇంగ్లీష్ ఫాంట్ల నుండి మీకు నచ్చినది ఎంచుకోండి.",
    settingsTeFontTitle: "తెలుగు ఫాంట్",
    settingsTeFontSub: "10 తెలుగు ఫాంట్ల నుండి మీకు నచ్చినది ఎంచుకోండి.",
    fontPreviewHeading: "షాలోమ్ టబర్నికల్ · Shalom Tabernacle",
    fontPreviewBody: "దేవుని వాక్యము వినుటవలన విశ్వాసము కలుగును. · Faith comes by hearing the Word of God.",
    fontUpdatedToast: "ఫాంట్ మార్చబడింది: {name}",
    settingsTextSizeTitle: "చదివే టెక్స్ట్ పరిమాణం",
    settingsTextSizeSub: "కార్డు శీర్షికలు మరియు వివరాలను సులభంగా చదవడానికి పరిమాణాన్ని మార్చండి.",
    textSizeCompact: "చిన్నది",
    textSizeStandard: "సాధారణ",
    textSizeLarge: "పెద్దది",
    settingsPlaybackTitle: "భాష & ఫీచర్లు",
    settingsPlaybackDesc: "భాష, ఇతర యాప్స్‌లో బ్యాక్‌గ్రౌండ్ వినడం మరియు చరిత్రను ON/OFF బటన్లతో నియంత్రించండి.",
    settingsLangTitle: "యాప్ భాష",
    settingsLangSub: "ఇంగ్లీష్ మరియు తెలుగు మధ్య భాషను మార్చండి.",
    settingsBgPlayTitle: "బ్యాక్‌గ్రౌండ్ వినడం (ఇతర యాప్స్ & స్క్రీన్-ఆఫ్)",
    settingsBgPlaySub: "మీరు ఇతర యాప్స్ వాడుతున్నప్పుడు లేదా ఫోన్ స్క్రీన్ లాక్ చేసినప్పుడు ప్రసంగాన్ని వినడం కొనసాగించండి.",
    settingsAudioFirstTitle: "స్క్రీన్-ఆఫ్ ఆడియో ఆటో-స్టార్ట్",
    settingsAudioFirstSub: "ఆడియో లింక్ అందుబాటులో ఉన్నప్పుడు నేరుగా ఆడియో మోడ్‌లో ప్రారంభించండి.",
    settingsTrackHistoryTitle: "వీక్షణ చరిత్రను సేవ్ చేయండి",
    settingsTrackHistorySub: "మీరు చూసిన వీడియోలను 'చరిత్ర' మరియు 'చూడటం కొనసాగించండి'లో గుర్తుంచుకోండి.",
    settingsShowBadgesTitle: "'చూశారు' బ్యాడ్జ్‌లను చూపండి",
    settingsShowBadgesSub: "మీరు తెరిచిన వీడియో కార్డులపై '✓ చూశారు' బ్యాడ్జ్‌ను చూపండి.",
    toggleOn: "ఆన్",
    toggleOff: "ఆఫ్",
    settingsDataTitle: "లైబ్రరీ సింక్ & పరికర డేటా",
    settingsDataDesc: "కొత్త వీడియోలను తనిఖీ చేయండి లేదా ఈ పరికరంలో సేవ్ చేసిన డేటాను నిర్వహించండి.",
    settingsRefreshBtn: "↻ లైబ్రరీని ఇప్పుడే రిఫ్రెష్ చేయండి",
    settingsResetBtn: "↺ సెట్టింగ్స్ రీసెట్ చేయండి",
    settingsRefreshedToast: "లైబ్రరీ రిఫ్రెష్ చేయబడింది",
    settingsResetToast: "సెట్టింగ్స్ డిఫాల్ట్ స్థితికి మార్చబడ్డాయి",
    textSizeUpdatedToast: "టెక్స్ట్ పరిమాణం మార్చబడింది",
    settingSavedToast: "సెట్టింగ్ సేవ్ చేయబడింది",
    miniPlayerClosedToast: "మినీ ప్లేయర్ మూసివేయబడింది",
    playlistDetailEyebrow: "ప్లేలిస్ట్ సేకరణ",
    playlistPlayAllBtn: "▶ అన్నీ ప్లే చేయండి",
    playlistVideosHeading: "ఈ ప్లేలిస్ట్‌లోని వీడియోలు",
    playlistSearchPlaceholder: "ఈ ప్లేలిస్ట్‌లో వీడియోలను వెతకండి...",
    playlistLoadingVideos: "ప్లేలిస్ట్ వీడియోలు లోడ్ అవుతున్నాయి...",
    playlistVideosCount: "{n} వీడియోలు",
    playlistVideoCountOne: "1 వీడియో",
    playlistNoPlayableVideos: "ఈ ప్లేలిస్ట్‌లో ప్రస్తుతం ప్లే చేయదగిన వీడియోలు అందుబాటులో లేవు.",
    playlistNoFilterMatches: "మీ శోధనకు సరిపోయే వీడియోలు ఈ ప్లేలిస్ట్‌లో లేవు.",
    playlistPlayVideoBtn: "▶ ప్లే చేయండి",
    playlistNowPlayingBtn: "ప్లే అవుతోంది",
    playlistSaveBtn: "♡ సేవ్ చేయండి",
    playlistSavedBtn: "♥ సేవ్ చేయబడింది",
    playlistQueuePosition: "వీడియో {current} / {total}",
    playlistPrevBtn: "‹ మునుపటిది",
    playlistNextBtn: "తదుపరి ›",
    playlistViewAllBtn: "అన్ని వీడియోలు",
    liveNowBadge: "🔴 ప్రత్యక్ష ప్రసారం",
    liveServiceActiveLabel: "ప్రత్యక్ష ఆరాధన",
    liveJoinWorshipBtn: "▶ ప్రత్యక్ష ఆరాధనలో చేరండి",
    liveShareBtn: "💬 వాట్సాప్‌లో షేర్ చేయండి",
    liveLocationText: "షాలోమ్ టబర్నికల్, విశాఖపట్నం",
    upcomingServiceLabel: "తదుపరి ఆరాధన",
    viewScheduleBtn: "వారపు సమయాలు ▾",
    countdownDays: "రోజులు",
    countdownHours: "గంటలు",
    countdownMins: "నిమిషాలు",
    countdownSecs: "సెకన్లు",
    addToCalendarBtn: "క్యాలెండర్‌కు జోడించండి",
    setReminderBtn: "గుర్తు చేయండి",
    reminderActiveToast: "రిమైండర్ సెట్ చేయబడింది! ఆరాధనకు ముందు మీకు తెలియజేయబడుతుంది.",
    reminderAlreadySetToast: "ఆరాధనల కోసం రిమైండర్ ఇప్పటికే ఆన్‌లో ఉంది.",
    weeklyScheduleHeading: "షాలోమ్ టబర్నికల్ ఆరాధనల సమయాలు (IST)",
    schedSundayMorningDay: "ఆదివారం ఉదయం",
    schedSundayMorningName: "ఉదయకాల ఆరాధన & వాక్య పరిచర్య",
    schedSundayEveningDay: "ఆదివారం సాయంత్రం",
    schedSundayEveningName: "సాయంకాల స్తుతి & వాక్యం",
    schedWednesdayDay: "బుధవారం",
    schedWednesdayName: "ఉపవాస & మధ్యవర్తిత్వ ప్రార్థన",
    schedFridayDay: "శుక్రవారం",
    schedFridayName: "కాటేజ్ కూటం & సహవాసం",
    liveShareSubject: "🕊️ షాలోమ్ టబర్నికల్ ప్రత్యక్ష ఆరాధన",
    liveShareMessage: "షాలోమ్ టబర్నికల్, విశాఖపట్నం - పాస్టర్ జోయెల్. పి గారితో జరుగుతున్న ప్రత్యక్ష ప్రసారంలో పాల్గొనండి! ఇప్పుడే చూడండి:",
    churchDirectionsBtn: "మార్గదర్శకాలు",
    shareInviteBtn: "వాట్సాప్ ఆహ్వానం",
    tabAutoUpcoming: "తదుపరి ఆరాధన",
    tabSunMorning: "ఆదివారం ఉదయం",
    tabSunEvening: "ఆదివారం సాయంత్రం",
    tabWedFasting: "బుధవారం ఉపవాసం",
    tabFriCottage: "శుక్రవారం కాటేజ్",
    selectedServiceLabel: "ఆరాధన సమయ పట్టిక",
    scheduleDrawerOpen: "వారపు సమయాలు & వివరాలు ▾",
    scheduleDrawerClose: "సమయాలు మూసివేయండి ▴",
    liveBadgeActive: "ప్రత్యక్ష ప్రసారం",
    liveEqStatus: "ప్రత్యక్ష ఆరాధన ప్రసారమవుతోంది",
    istTimezoneNote: "భారతీయ ప్రామాణిక సమయం (IST, UTC+5:30) లో లైవ్ కౌంట్‌డౌన్",
    reminderActiveBtn: "✓ రిమైండర్ ఆక్టివ్",
    copyInviteBtn: "ఆహ్వానం కాపీ చేయండి",
    inviteCopiedToast: "ఆరాధన ఆహ్వానం క్లిప్‌బోర్డ్‌కి కాపీ చేయబడింది!",
    selectServiceBtn: "కౌంట్‌డౌన్ చూడండి",
    liveSyncTag: "ఆరాధన కౌంట్‌డౌన్",
    liveTimezoneTag: "IST · UTC+5:30"
  }
};

function getPreferredLanguage() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === "te" || saved === "en") return saved;
  } catch {}
  return "en";
}

function t(key, vars) {
  const dict = I18N[currentLanguage] || I18N.en;
  let text = dict[key] ?? I18N.en[key] ?? key;
  if (vars && typeof vars === "object") {
    Object.keys(vars).forEach((k) => {
      text = text.replaceAll(`{${k}}`, String(vars[k]));
    });
  }
  return text;
}

function formatFavoritesCount(count) {
  if (!count) return t("noFavoritesCount");
  if (currentLanguage === "te") {
    return `${count} సేవ్ చేసిన${count === 1 ? "ది" : "వి"}`;
  }
  return `${count} saved favorite${count === 1 ? "" : "s"}`;
}

function formatHistoryCount(count) {
  if (!count) return t("noHistoryCount");
  if (currentLanguage === "te") {
    return `ఇటీవల తెరిచిన ${count} వీడియో${count === 1 ? "" : "లు"}`;
  }
  return `${count} recently opened video${count === 1 ? "" : "s"}`;
}

function applyLanguage(lang, { rerenderDynamic = true } = {}) {
  currentLanguage = lang === "te" ? "te" : "en";
  document.documentElement.setAttribute("lang", currentLanguage);
  document.title = t("pageTitle");

  try {
    localStorage.setItem(LANG_KEY, currentLanguage);
  } catch {}

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    if (key) el.textContent = t(key);
  });

  document.querySelectorAll("[data-i18n-html]").forEach((el) => {
    const key = el.dataset.i18nHtml;
    if (key) el.innerHTML = t(key);
  });

  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.dataset.i18nPlaceholder;
    if (key) el.setAttribute("placeholder", t(key));
  });

  document.querySelectorAll("[data-i18n-aria]").forEach((el) => {
    const key = el.dataset.i18nAria;
    if (key) el.setAttribute("aria-label", t(key));
  });

  const langToggleLabel = document.getElementById("langToggleLabel");
  if (langToggleLabel) langToggleLabel.textContent = t("langSwitchLabel");

  applyTheme(getPreferredTheme());
  applyTextSize(getPreferredTextSize());
  syncInstallUI();
  syncWatchedBadges();
  syncPlayerWatchedButton();
  if (typeof syncAudioModeButton === "function") syncAudioModeButton();
  if (typeof syncSettingsView === "function") syncSettingsView(true);

  const schedToggleText = document.getElementById("liveScheduleToggleText");
  const drawer = document.getElementById("liveScheduleDrawer");
  if (schedToggleText && drawer) {
    schedToggleText.textContent = drawer.hidden ? t("scheduleDrawerOpen") : t("scheduleDrawerClose");
  }
  const reminderText = document.getElementById("liveReminderBtnText");
  if (reminderText) {
    const isReminded = localStorage.getItem("shalom_live_reminder_enabled") === "1";
    reminderText.textContent = isReminded ? t("reminderActiveBtn") : t("setReminderBtn");
  }

  if (rerenderDynamic) {
    if (typeof renderHistory === "function") renderHistory();
    renderContinueWatching();
    if (typeof syncPlaylistDetailFavButton === "function") syncPlaylistDetailFavButton();
    if (typeof renderPlaylistDetailTracks === "function") renderPlaylistDetailTracks();
    if (typeof renderWatchPlaylistQueue === "function") renderWatchPlaylistQueue();
    if (typeof renderLiveServicesUI === "function") renderLiveServicesUI();
    if (typeof updateLiveBannerUI === "function") updateLiveBannerUI();
    if (libraryData) {
      renderLibrary(libraryData);
    } else {
      renderFavorites();
    }
  }
  if (typeof window.syncLiquidNavPills === "function") {
    requestAnimationFrame(window.syncLiquidNavPills);
  }
}

function initLanguageSwitcher() {
  applyLanguage(getPreferredLanguage(), { rerenderDynamic: false });

  const toggleLanguage = () => {
    const next = currentLanguage === "te" ? "en" : "te";
    applyLanguage(next, { rerenderDynamic: true });
    showToast(t("langSwitchedToast"));
  };

  document.getElementById("langToggleBtn")?.addEventListener("click", toggleLanguage);
}


/* ==========================================
   TOAST CONFIRMATION
========================================== */

function showToast(message) {
  const toast = document.getElementById("appToast");
  if (!toast) return;

  toast.textContent = String(message || "");
  toast.hidden = false;

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 2800);
}


/* ==========================================
   THEME, TEXT SIZE & PREFERENCES
========================================== */

function getPreferredTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark") return "dark";
    if (saved === "sunrise" || saved === "crimson") {
      localStorage.setItem(THEME_KEY, "light");
      return "light";
    }
    if (saved === "light" || (saved && LEGACY_LIGHT_THEMES.has(saved))) {
      return "light";
    }
  } catch {}
  return "light";
}

function getPreferredTextSize() {
  try {
    const saved = localStorage.getItem(TEXT_SIZE_KEY);
    if (saved === "compact" || saved === "large") return saved;
  } catch {}
  return "normal";
}

function getBoolSetting(key, defaultValue = true) {
  try {
    const saved = localStorage.getItem(key);
    if (saved === "0" || saved === "false") return false;
    if (saved === "1" || saved === "true") return true;
  } catch {}
  return defaultValue;
}

function setBoolSetting(key, value) {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {}
}

function getPreferredEnglishFont() {
  try {
    const saved = localStorage.getItem(EN_FONT_KEY);
    if (saved && Object.prototype.hasOwnProperty.call(ENGLISH_FONTS, saved)) return saved;
  } catch {}
  return "default";
}

function getPreferredTeluguFont() {
  try {
    const saved = localStorage.getItem(TE_FONT_KEY);
    if (saved && Object.prototype.hasOwnProperty.call(TELUGU_FONTS, saved)) return saved;
  } catch {}
  return "default";
}

function populateFontSelects() {
  const enSelect = document.getElementById("englishFontSelect");
  const teSelect = document.getElementById("teluguFontSelect");

  if (enSelect) {
    const activeEn = getPreferredEnglishFont();
    enSelect.innerHTML = Object.entries(ENGLISH_FONTS)
      .map(([key, cfg]) => {
        const label = escapeHTML(currentLanguage === "te" ? cfg.nameTe : cfg.nameEn);
        return `<option value="${escapeHTML(key)}"${key === activeEn ? " selected" : ""}>${label}</option>`;
      })
      .join("");
    enSelect.value = activeEn;
  }

  if (teSelect) {
    const activeTe = getPreferredTeluguFont();
    teSelect.innerHTML = Object.entries(TELUGU_FONTS)
      .map(([key, cfg]) => {
        const label = escapeHTML(currentLanguage === "te" ? cfg.nameTe : cfg.nameEn);
        return `<option value="${escapeHTML(key)}"${key === activeTe ? " selected" : ""}>${label}</option>`;
      })
      .join("");
    teSelect.value = activeTe;
  }
}

function applyFonts(enKey, teKey) {
  const validEn = Object.prototype.hasOwnProperty.call(ENGLISH_FONTS, enKey) ? enKey : "default";
  const validTe = Object.prototype.hasOwnProperty.call(TELUGU_FONTS, teKey) ? teKey : "default";
  const enCfg = ENGLISH_FONTS[validEn];
  const teCfg = TELUGU_FONTS[validTe];

  const families = [];
  if (enCfg.query) families.push(`family=${enCfg.query}`);
  if (teCfg.query) families.push(`family=${teCfg.query}`);

  const existingLink = document.getElementById("dynamicFontStylesheet");
  if (families.length) {
    const href = `https://fonts.googleapis.com/css2?${families.join("&")}&display=swap`;
    if (existingLink) {
      if (existingLink.getAttribute("href") !== href) {
        existingLink.setAttribute("href", href);
      }
    } else {
      const link = document.createElement("link");
      link.id = "dynamicFontStylesheet";
      link.rel = "stylesheet";
      link.media = "print";
      link.onload = () => { link.media = "all"; };
      link.href = href;
      document.head.appendChild(link);
    }
  } else if (existingLink) {
    existingLink.remove();
  }

  const root = document.documentElement;
  if (validEn === "default" && validTe === "default") {
    root.style.removeProperty("--heading");
    root.style.removeProperty("--body");
  } else {
    root.style.setProperty("--heading", `${enCfg.heading}, ${teCfg.heading}, Georgia, serif`);
    root.style.setProperty("--body", `${enCfg.body}, ${teCfg.body}, Arial, sans-serif`);
  }

  try {
    localStorage.setItem(EN_FONT_KEY, validEn);
    localStorage.setItem(TE_FONT_KEY, validTe);
  } catch {}

  const enSelect = document.getElementById("englishFontSelect");
  if (enSelect && enSelect.value !== validEn) enSelect.value = validEn;
  const teSelect = document.getElementById("teluguFontSelect");
  if (teSelect && teSelect.value !== validTe) teSelect.value = validTe;
}

function getThemeDisplayName(themeKey) {
  const cfg = THEME_CONFIG[themeKey] || THEME_CONFIG.dark;
  return currentLanguage === "te" ? cfg.nameTe : cfg.nameEn;
}

function renderThemeSwatches(group) {
  const grid = document.getElementById("themeSwatchGrid");
  const normalizedGroup = group === "white" ? "white" : "dark";
  activeThemeGroup = normalizedGroup;

  document.querySelectorAll("[data-theme-group]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.themeGroup === normalizedGroup);
  });

  if (!grid) return;

  const currentTheme = getPreferredTheme();
  const activeLabel = escapeHTML(t("themeActiveLabel"));

  const entries = Object.entries(THEME_CONFIG).filter(
    ([, cfg]) => cfg.group === normalizedGroup
  );

  grid.innerHTML = entries
    .map(([key, cfg]) => {
      const isActive = key === currentTheme;
      const name = escapeHTML(currentLanguage === "te" ? cfg.nameTe : cfg.nameEn);
      const sub = escapeHTML(currentLanguage === "te" ? cfg.subTe : cfg.subEn);
      const safeBg = /^#[0-9a-fA-F]{3,8}$/.test(cfg.swatchBg) ? cfg.swatchBg : "#00050D";
      const safeAccent = /^#[0-9a-fA-F]{3,8}$/.test(cfg.swatchAccent) ? cfg.swatchAccent : "#00A8E1";

      return `
        <button type="button" class="theme-swatch-card${isActive ? " active" : ""}" data-theme-choice="${escapeHTML(key)}">
          <div class="theme-swatch-preview">
            <span class="theme-swatch-dots">
              <span class="theme-swatch-dot" style="background:${safeBg};"></span>
              <span class="theme-swatch-dot" style="background:${safeAccent};"></span>
            </span>
            <span class="theme-swatch-check">${activeLabel}</span>
          </div>
          <div>
            <div class="theme-swatch-name">${name}</div>
            <div class="theme-swatch-sub">${sub}</div>
          </div>
        </button>
      `;
    })
    .join("");
}

function applyTheme(theme) {
  const mode = Object.prototype.hasOwnProperty.call(THEME_CONFIG, theme) ? theme : "light";
  const cfg = THEME_CONFIG[mode];
  const root = document.documentElement;
  const metaTheme = document.getElementById("metaThemeColor");
  const toggleLabel = document.getElementById("themeToggleLabel");
  const toggleIcon = document.getElementById("themeToggleIcon");

  if (mode === "dark") {
    root.removeAttribute("data-theme");
  } else {
    root.setAttribute("data-theme", "light");
  }
  root.setAttribute("data-theme-mode", cfg.isLight ? "light" : "dark");
  if (metaTheme) metaTheme.setAttribute("content", cfg.metaColor);
  const appleMeta = document.getElementById("metaAppleStatusBar");
  if (appleMeta) appleMeta.setAttribute("content", cfg.isLight ? "default" : "black");

  const nextMode = mode === "dark" ? "light" : "dark";
  if (toggleLabel) {
    toggleLabel.textContent = nextMode === "dark" ? t("darkModeShort") : t("lightModeShort");
  }
  if (toggleIcon) {
    if (mode === "light") {
      toggleIcon.innerHTML = '<path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"/>';
    } else {
      toggleIcon.innerHTML =
        '<circle cx="12" cy="12" r="5"/>' +
        '<path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/>';
    }
  }

  const activeDotBg = document.getElementById("themesActiveDotBg");
  const activeDotAccent = document.getElementById("themesActiveDotAccent");
  const activeThemeLabel = document.getElementById("themesActiveLabel");
  if (activeDotBg && /^#[0-9a-fA-F]{3,8}$/.test(cfg.swatchBg)) activeDotBg.style.background = cfg.swatchBg;
  if (activeDotAccent && /^#[0-9a-fA-F]{3,8}$/.test(cfg.swatchAccent)) activeDotAccent.style.background = cfg.swatchAccent;
  if (activeThemeLabel) activeThemeLabel.textContent = getThemeDisplayName(mode);

  document.querySelectorAll("#themeModeControl [data-theme-choice]").forEach(btn => {
    const active = btn.dataset.themeChoice === mode;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });

  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch {}

  activeThemeGroup = cfg.group;
  syncNativeStatusBar(cfg);
}

function syncNativeStatusBar(cfg) {
  const cap = window.Capacitor;
  const color = cfg?.metaColor || (cfg?.isLight ? "#F5F7FA" : "#14171D");
  const isLight = Boolean(cfg?.isLight);
  const style = isLight ? "LIGHT" : "DARK";

  // Native Android 8-16 bridge (repaints decorView/status bar/nav bar behind notch on edge-to-edge)
  try {
    if (window.ShalomSystemBars && typeof window.ShalomSystemBars.setSystemBars === "function") {
      window.ShalomSystemBars.setSystemBars(color, isLight);
    }
  } catch {}

  if (!cap || typeof cap.isNativePlatform !== "function" || !cap.isNativePlatform()) return;
  const statusBar = cap.Plugins?.StatusBar;
  const systemBars = cap.Plugins?.SystemBars;
  try {
    Promise.resolve(systemBars?.setStyle?.({ style })).catch(() => {});
    if (statusBar) {
      Promise.resolve(statusBar.setOverlaysWebView?.({ overlay: false })).catch(() => {});
      Promise.resolve(statusBar.setBackgroundColor?.({ color })).catch(() => {});
      Promise.resolve(statusBar.setStyle?.({ style })).catch(() => {});
    }
  } catch {}
}

function initCapacitorNativeFeatures() {
  const cap = window.Capacitor;
  if (!cap || typeof cap.isNativePlatform !== "function" || !cap.isNativePlatform()) return;

  const currentMode = getPreferredTheme();
  const currentCfg = THEME_CONFIG[currentMode] || THEME_CONFIG.light;
  syncNativeStatusBar(currentCfg);
  setTimeout(() => syncNativeStatusBar(THEME_CONFIG[getPreferredTheme()] || THEME_CONFIG.light), 150);

  const splash = cap.Plugins?.SplashScreen;
  if (splash && typeof splash.hide === "function") {
    setTimeout(() => {
      Promise.resolve(splash.hide()).catch(() => {});
    }, 300);
  }

  const capApp = cap.Plugins?.App;
  if (capApp && typeof capApp.addListener === "function") {
    capApp.addListener("backButton", () => {
      const introOverlay = document.getElementById("introOverlay");
      if (introOverlay && !introOverlay.hidden) {
        document.getElementById("introSkipBtn")?.click();
        return;
      }

      const videoModal = document.getElementById("videoPlayerModal");
      if (videoModal && !videoModal.hidden) {
        if (typeof closeVideoPlayer === "function") {
          closeVideoPlayer();
        } else {
          document.getElementById("closeVideoPlayerBtn")?.click();
        }
        return;
      }

      const installModal = document.getElementById("installGuideModal");
      if (installModal && !installModal.hidden) {
        if (typeof closeInstallGuideModal === "function") {
          closeInstallGuideModal();
        } else {
          document.getElementById("closeInstallGuideBtn")?.click();
        }
        return;
      }

      const activeView = document.querySelector(".view.active");
      const activeId = activeView ? activeView.id : "home";

      if (activeId === "watch") {
        const backBtn = document.getElementById("watchPageBackBtn");
        if (backBtn) {
          backBtn.click();
        } else if (typeof showView === "function") {
          showView("videos");
        }
        return;
      }

      if (activeId === "playlistDetail") {
        const plBackBtn = document.getElementById("playlistDetailBackBtn");
        if (plBackBtn) {
          plBackBtn.click();
        } else if (typeof showView === "function") {
          showView("playlists");
        }
        return;
      }

      if (activeId !== "home" && typeof showView === "function") {
        showView("home");
        return;
      }

      Promise.resolve(capApp.exitApp?.()).catch(() => {});
    });
  }
}

function applyTextSize(size) {
  const valid = size === "compact" || size === "large" ? size : "normal";
  const root = document.documentElement;
  if (valid === "normal") {
    root.removeAttribute("data-text-size");
  } else {
    root.setAttribute("data-text-size", valid);
  }
  document.querySelectorAll("[data-text-size-choice]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.textSizeChoice === valid);
  });
  try {
    localStorage.setItem(TEXT_SIZE_KEY, valid);
  } catch {}
}

function updateSettingsStorageSummary() {
  const el = document.getElementById("settingsStorageSummary");
  if (!el) return;
  const favCount = getFavorites().length;
  const historyCount = typeof getHistory === "function" ? getHistory().length : 0;
  const watchedCount = getWatchedSet().size;
  if (currentLanguage === "te") {
    el.textContent = `ఈ పరికరంలో సేవ్ చేయబడినవి: ${favCount} ఇష్టమైనవి · ${historyCount} చరిత్ర వీడియోలు · ${watchedCount} చూసినవి`;
  } else {
    el.textContent = `Stored on this device: ${favCount} favorites · ${historyCount} history items · ${watchedCount} watched`;
  }
}

function syncOnOffButtons(toggleName, enabled) {
  const group = document.querySelector(`[data-setting-toggle="${toggleName}"]`);
  if (!group) return;
  const onBtn = group.querySelector('[data-value="on"]');
  const offBtn = group.querySelector('[data-value="off"]');
  if (onBtn) {
    onBtn.classList.toggle("active", Boolean(enabled));
    onBtn.setAttribute("aria-pressed", enabled ? "true" : "false");
  }
  if (offBtn) {
    offBtn.classList.toggle("active", !enabled);
    offBtn.setAttribute("aria-pressed", !enabled ? "true" : "false");
  }
}

function syncSettingsView() {
  const mode = getPreferredTheme();
  document.querySelectorAll("#themeModeControl [data-theme-choice]").forEach(btn => {
    const active = btn.dataset.themeChoice === mode;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });

  populateFontSelects();

  const textSize = getPreferredTextSize();
  document.querySelectorAll("[data-text-size-choice]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.textSizeChoice === textSize);
  });

  document.querySelectorAll("[data-lang-choice]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.langChoice === currentLanguage);
  });

  syncOnOffButtons("trackHistory", getBoolSetting(TRACK_HISTORY_KEY, true));
  syncOnOffButtons("showBadges", getBoolSetting(SHOW_BADGES_KEY, true));

  updateSettingsStorageSummary();
}

function initThemeSwitcher() {
  applyTheme(getPreferredTheme());
  applyTextSize(getPreferredTextSize());
  applyFonts(getPreferredEnglishFont(), getPreferredTeluguFont());

  const toggleHandler = () => {
    const next = getPreferredTheme() === "dark" ? "light" : "dark";
    applyTheme(next);
    showToast(t("themeAppliedToast", { name: getThemeDisplayName(next) }));
  };

  document.getElementById("themeToggleBtn")?.addEventListener("click", toggleHandler);
}

function initAppSettings() {
  syncSettingsView();

  document.getElementById("themeModeControl")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-theme-choice]");
    if (!btn) return;
    const rawChoice = btn.dataset.themeChoice;
    const choice = Object.prototype.hasOwnProperty.call(THEME_CONFIG, rawChoice) ? rawChoice : "light";
    applyTheme(choice);
    showToast(t("themeAppliedToast", { name: getThemeDisplayName(choice) }));
  });

  document.getElementById("englishFontSelect")?.addEventListener("change", (event) => {
    const enChoice = event.target.value;
    if (!Object.prototype.hasOwnProperty.call(ENGLISH_FONTS, enChoice)) return;
    applyFonts(enChoice, getPreferredTeluguFont());
    const cfg = ENGLISH_FONTS[enChoice];
    showToast(t("fontUpdatedToast", { name: currentLanguage === "te" ? cfg.nameTe : cfg.nameEn }));
  });

  document.getElementById("teluguFontSelect")?.addEventListener("change", (event) => {
    const teChoice = event.target.value;
    if (!Object.prototype.hasOwnProperty.call(TELUGU_FONTS, teChoice)) return;
    applyFonts(getPreferredEnglishFont(), teChoice);
    const cfg = TELUGU_FONTS[teChoice];
    showToast(t("fontUpdatedToast", { name: currentLanguage === "te" ? cfg.nameTe : cfg.nameEn }));
  });

  document.getElementById("textSizeControl")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-text-size-choice]");
    if (!btn) return;
    applyTextSize(btn.dataset.textSizeChoice);
    showToast(t("textSizeUpdatedToast"));
  });

  document.getElementById("settingsLangControl")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-lang-choice]");
    if (!btn) return;
    const nextLang = btn.dataset.langChoice === "te" ? "te" : "en";
    if (nextLang !== currentLanguage) {
      applyLanguage(nextLang, { rerenderDynamic: true });
      showToast(t("langSwitchedToast"));
    }
  });

  const TOGGLE_STORAGE_MAP = {
    trackHistory: TRACK_HISTORY_KEY,
    showBadges: SHOW_BADGES_KEY
  };

  document.getElementById("settingsFeaturesCard")?.addEventListener("click", (event) => {
    const btn = event.target.closest(".onoff-btn[data-value]");
    if (!btn) return;
    const group = btn.closest("[data-setting-toggle]");
    if (!group) return;
    const toggleName = group.dataset.settingToggle;
    const storageKey = TOGGLE_STORAGE_MAP[toggleName];
    if (!storageKey) return;

    const enabled = btn.dataset.value === "on";
    setBoolSetting(storageKey, enabled);
    syncOnOffButtons(toggleName, enabled);

    if (toggleName === "showBadges") {
      syncWatchedBadges();
    }

    showToast(t("settingSavedToast"));
  });

  const handleManualLibraryRefresh = () => {
    try {
      localStorage.removeItem(CACHE_KEY);
    } catch {}
    loadLibrary(true);
    showToast(t("settingsRefreshedToast"));
  };

  document.getElementById("settingsRefreshLibraryBtn")?.addEventListener("click", handleManualLibraryRefresh);
  document.getElementById("aboutRefreshLibraryBtn")?.addEventListener("click", handleManualLibraryRefresh);

  document.getElementById("settingsClearHistoryBtn")?.addEventListener("click", () => {
    if (typeof getHistory !== "function" || typeof saveHistory !== "function") return;
    if (!getHistory().length) return;
    if (!window.confirm(t("confirmClearHistory"))) return;
    saveHistory([]);
    updateSettingsStorageSummary();
    showToast(t("clearedHistoryToast"));
  });

  document.getElementById("settingsClearFavoritesBtn")?.addEventListener("click", () => {
    if (!getFavorites().length) return;
    if (!window.confirm(t("confirmClearFavorites"))) return;
    saveFavorites([]);
    renderFavorites();
    syncFavoriteButtons();
    updateSettingsStorageSummary();
    showToast(t("clearedFavToast"));
  });

  document.getElementById("settingsResetPrefsBtn")?.addEventListener("click", () => {
    activeThemeGroup = "white";
    applyTheme("light");
    applyTextSize("normal");
    applyFonts("default", "default");
    setBoolSetting(BG_PLAY_KEY, true);
    setBoolSetting(AUDIO_FIRST_KEY, true);
    setBoolSetting(TRACK_HISTORY_KEY, true);
    setBoolSetting(SHOW_BADGES_KEY, true);
    syncWatchedBadges();
    syncSettingsView();
    showToast(t("settingsResetToast"));
  });
}


/* ==========================================
   OFFLINE STATUS INDICATOR
========================================== */

function updateOfflineBanner() {
  const banner = document.getElementById("offlineBanner");
  if (!banner) return;
  banner.hidden = navigator.onLine !== false;
}

function initOfflineIndicator() {
  updateOfflineBanner();
  window.addEventListener("online", () => {
    updateOfflineBanner();
    loadLibrary(true);
  });
  window.addEventListener("offline", updateOfflineBanner);
}


/* ==========================================
   COMPACT CACHING & GOOGLE SHEETS DATA LOADING
========================================== */

function compactLibraryForCache(data) {
  const trimVideo = v => ({
    ID: v.ID || v.id || "",
    Title: v.Title || "",
    YouTube_ID: v.YouTube_ID || "",
    YouTube_URL: v.YouTube_URL || "",
    Audio_URL: v.Audio_URL || v.AudioUrl || v.MP3_URL || "",
    Category: v.Category || "",
    Preacher: v.Preacher || v.Speaker || v.Pastor || "",
    Description: String(v.Description || "").slice(0, 240),
    Date: v.Date || v.Date_Added || v.Published_At || v.PublishedAt || v.Created_At || v.Timestamp || "",
    Featured: v.Featured ?? false,
    Visible: v.Visible ?? true
  });

  const trimPlaylist = p => ({
    ID: p.ID || p.id || "",
    Title: p.Title || "",
    YouTube_URL: p.YouTube_URL || "",
    Playlist_ID: p.Playlist_ID || "",
    Thumbnail_URL: p.Thumbnail_URL || "",
    First_Video_ID: p.First_Video_ID || "",
    Category: p.Category || "",
    Preacher: p.Preacher || p.Speaker || p.Pastor || "",
    Description: String(p.Description || "").slice(0, 240),
    Date: p.Date || p.Date_Added || p.Published_At || p.PublishedAt || p.Created_At || p.Timestamp || "",
    Featured: p.Featured ?? false,
    Visible: p.Visible ?? true
  });

  const normalizeSection = (s, idx = 0) => {
    let videoIds = [];
    if (Array.isArray(s.Video_IDs)) {
      videoIds = s.Video_IDs.map(v => String(v || "").trim()).filter(Boolean);
    } else if (typeof s.Video_IDs === "string" && s.Video_IDs.trim()) {
      const raw = s.Video_IDs.trim();
      if (raw.startsWith("[")) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) videoIds = parsed.map(v => String(v || "").trim()).filter(Boolean);
        } catch {
          videoIds = raw.split(/[\s,;\n]+/).map(v => v.trim()).filter(Boolean);
        }
      } else {
        videoIds = raw.split(/[\n,;]+/).map(v => v.trim()).filter(Boolean);
      }
    }
    const rawVis = s.Visible;
    const visStr = String(rawVis ?? "").trim().toLowerCase();
    const isVisibleSec =
      rawVis === undefined ||
      rawVis === null ||
      visStr === "" ||
      (rawVis !== false && !["false", "no", "0", "hidden"].includes(visStr));
    const titleVal = String(s.Title || s.title || "").trim();
    const rawId = String(s.ID || s.id || "").trim();
    const fallbackSlug = titleVal.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 24);
    return {
      ID: rawId || `sheet_sec_${fallbackSlug || idx}_${idx}`,
      Title: titleVal,
      Subtitle: String(s.Subtitle || s.subtitle || "").trim(),
      Description: String(s.Description || s.description || "").slice(0, 300),
      Video_IDs: videoIds,
      Category_Filter: String(s.Category_Filter || s.categoryFilter || s.Category || "").trim(),
      Layout: String(s.Layout || s.layout || "row").trim().toLowerCase() === "grid" ? "grid" : "row",
      Order: Number.isFinite(Number(s.Order ?? s.order)) && String(s.Order ?? s.order).trim() !== ""
        ? Number(s.Order ?? s.order)
        : idx + 1,
      Date_Added: s.Date_Added || s.Date || "",
      Visible: isVisibleSec
    };
  };

  const rawSections = Array.isArray(data.sections)
    ? data.sections
    : Array.isArray(data.customSections)
    ? data.customSections
    : [];

  const trimPhoto = (ph, idx = 0) => {
    const rawVis = ph.Visible;
    const visStr = String(rawVis ?? "").trim().toLowerCase();
    const isVisiblePhoto =
      rawVis === undefined ||
      rawVis === null ||
      visStr === "" ||
      (rawVis !== false && !["false", "no", "0", "hidden"].includes(visStr));
    const driveId = String(ph.Drive_File_ID || "").trim();
    const driveFallback = /^[A-Za-z0-9_-]{10,}$/.test(driveId)
      ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveId)}&sz=w1600`
      : "";
    const thumb = String(ph.Thumbnail_URL || ph.Full_URL || driveFallback).trim();
    const full = String(ph.Full_URL || thumb || driveFallback).trim();
    const featVal = ph.Featured;
    const featStr = String(featVal ?? "").trim().toLowerCase();
    const isFeatured = featVal === true || ["true", "yes", "1", "featured"].includes(featStr);
    return {
      ID: String(ph.ID || ph.id || `pho_${idx}`).trim(),
      Title: String(ph.Title || ph.title || "").trim(),
      Category: String(ph.Category || "Church Life").trim(),
      Description: String(ph.Description || "").slice(0, 400),
      Thumbnail_URL: thumb,
      Full_URL: full,
      Drive_File_ID: driveId,
      Date_Added: String(ph.Date_Added || ph.Date || "").trim(),
      Featured: isFeatured,
      Order: Number.isFinite(Number(ph.Order)) && String(ph.Order ?? "").trim() !== "" ? Number(ph.Order) : null,
      Visible: isVisiblePhoto
    };
  };

  return {
    success: true,
    libraryVersion: Number.isInteger(Number(data.libraryVersion)) ? Number(data.libraryVersion) : null,
    updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : "",
    videos: Array.isArray(data.videos) ? data.videos.map(trimVideo) : [],
    playlists: Array.isArray(data.playlists) ? data.playlists.map(trimPlaylist) : [],
    sections: rawSections.map((s, idx) => normalizeSection(s, idx)).filter(s => s.Title),
    photos: Array.isArray(data.photos) ? data.photos.map(trimPhoto).filter(ph => ph.Title && (ph.Thumbnail_URL || ph.Full_URL)) : []
  };
}

function getCacheAgeMs() {
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    if (!cached) return Infinity;
    const parsed = JSON.parse(cached);
    if (!parsed.time) return Infinity;
    return Date.now() - Number(parsed.time);
  } catch {
    return Infinity;
  }
}

function getLibraryFingerprint(data) {
  if (!data) return "";
  const vids = Array.isArray(data.videos) ? data.videos : [];
  const pls = Array.isArray(data.playlists) ? data.playlists : [];
  const secs = Array.isArray(data.sections) ? data.sections : [];
  const phs = Array.isArray(data.photos) ? data.photos : [];
  const vHead = vids[0]?.YouTube_ID || vids[0]?.ID || "";
  const pHead = pls[0]?.Playlist_ID || pls[0]?.ID || "";
  const secHash = secs
    .map(s => `${s.ID}:${s.Title}:${s.Subtitle || ""}:${s.Description || ""}:${s.Layout}:${s.Order}:${s.Category_Filter}:${(s.Video_IDs || []).join(",")}:${s.Visible}`)
    .join("|");
  const photoHash = phs
    .map(ph => {
      const t = String(ph.Thumbnail_URL || "");
      const thumbSig = t.length > 64 ? `${t.length}:${t.slice(0, 24)}:${t.slice(-16)}` : t;
      return `${ph.ID}:${ph.Title}:${ph.Category}:${ph.Order ?? ""}:${ph.Featured}:${ph.Visible}:${thumbSig}`;
    })
    .join("|");
  return `${data.libraryVersion || ""}:${vids.length}:${pls.length}:${secs.length}:${phs.length}:${vHead}:${pHead}:${secHash}:${photoHash}`;
}

function loadCachedLibrary() {
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    if (!cached) return { loaded: false, ageMs: Infinity };

    const parsed = JSON.parse(cached);
    const videos = Array.isArray(parsed?.data?.videos) ? parsed.data.videos : [];
    const playlists = Array.isArray(parsed?.data?.playlists) ? parsed.data.playlists : [];
    const sections = Array.isArray(parsed?.data?.sections) ? parsed.data.sections : [];
    const photos = Array.isArray(parsed?.data?.photos) ? parsed.data.photos : [];
    if (!parsed.data || !parsed.time || (!videos.length && !playlists.length && !sections.length && !photos.length)) {
      return { loaded: false, ageMs: Infinity };
    }

    libraryData = parsed.data;
    renderLibrary(libraryData);

    return { loaded: true, ageMs: Date.now() - Number(parsed.time) };
  } catch (error) {
    console.warn("Library cache unavailable:", error);
    return { loaded: false, ageMs: Infinity };
  }
}

function loadLibraryFromJSONP(cacheStatus) {
  const oldScript = document.getElementById("library-api-script");
  if (oldScript) oldScript.remove();

  const script = document.createElement("script");
  script.id = "library-api-script";
  script.src =
    API_URL +
    "?action=publicData&callback=window.videoLibraryCallback&t=" +
    Date.now();
  script.async = true;

  script.onerror = () => {
    isFetchingLibrary = false;
    clearTimeout(requestTimeout);

    if (!libraryData) {
      showError(t("connectError"));
    }

    console.warn("Google Sheets connection failed.");
  };

  document.body.appendChild(script);

  clearTimeout(requestTimeout);
  requestTimeout = setTimeout(() => {
    isFetchingLibrary = false;
    if (!libraryData && !cacheStatus.loaded) {
      showError(t("timeoutError"));
    }
  }, 20000);
}

async function fetchDirectSheetsLibrary(cacheStatus) {
  // Prefer direct CORS JSON fetch (avoids third-party <script> blockers on web), fall back to JSONP
  if (typeof window.fetch === "function") {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const res = await fetch(`${API_URL}?action=publicData&t=${Date.now()}`, {
        cache: "no-store",
        signal: controller.signal
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        if (data && data.success && (Array.isArray(data.videos) || Array.isArray(data.playlists))) {
          window.videoLibraryCallback(data);
          return;
        }
      }
    } catch {}
  }
  loadLibraryFromJSONP(cacheStatus);
}

let pendingForceRefresh = false;

function buildSkeletonCardsHtml(count = 3) {
  const card = `<div class="skeleton-card" aria-hidden="true"><div class="skeleton-thumb skeleton-shimmer"></div><div class="skeleton-body"><div class="skeleton-line w-85 skeleton-shimmer"></div><div class="skeleton-line w-60 skeleton-shimmer"></div><div class="skeleton-actions"><div class="skeleton-btn skeleton-shimmer"></div><div class="skeleton-circle skeleton-shimmer"></div></div></div></div>`;
  return card.repeat(Math.max(1, count));
}

function clearLibrarySkeletonAriaBusy() {
  ["homeRecentRow", "homeVideoRow", "homePlaylistRow", "videoGrid"].forEach((id) => {
    document.getElementById(id)?.removeAttribute("aria-busy");
  });
}

function showLibraryLoadingSkeletons() {
  ["homeRecentRow", "homeVideoRow"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.setAttribute("aria-busy", "true");
      el.innerHTML = buildSkeletonCardsHtml(3);
    }
  });
  const homePlaylists = document.getElementById("homePlaylistRow");
  if (homePlaylists) {
    homePlaylists.setAttribute("aria-busy", "true");
    homePlaylists.innerHTML = buildSkeletonCardsHtml(3);
  }
  const grid = document.getElementById("videoGrid");
  if (grid) {
    grid.setAttribute("aria-busy", "true");
    grid.innerHTML = buildSkeletonCardsHtml(4);
  }
}

function loadLibrary(forceRefresh = false) {
  if (window.shalomAuth && !window.shalomAuth.isAuthenticated()) {
    return;
  }

  const cacheStatus = libraryData
    ? { loaded: true, ageMs: getCacheAgeMs() }
    : loadCachedLibrary();

  if (navigator.onLine === false) {
    if (!libraryData) {
      showError(t("offlineNoCacheError"));
    }
    return;
  }

  if (!forceRefresh && cacheStatus.loaded && cacheStatus.ageMs < MIN_REVALIDATE_MS) {
    return;
  }

  if (isFetchingLibrary) {
    if (forceRefresh) pendingForceRefresh = true;
    return;
  }
  isFetchingLibrary = true;
  pendingForceRefresh = false;
  if (requestTimeout) clearTimeout(requestTimeout);
  requestTimeout = setTimeout(() => {
    isFetchingLibrary = false;
    pendingForceRefresh = false;
  }, 35000);

  if (!libraryData) {
    showLibraryLoadingSkeletons();
  }

  const auth = window.shalomAuth;
  const useUnifiedApi = Boolean(
    auth && typeof auth.hasUnifiedApi === "function" && auth.hasUnifiedApi() &&
    typeof auth.gasPost === "function"
  );

  if (useUnifiedApi) {
    auth.gasPost("getLibrary", { includeHidden: false, forceRefresh: Boolean(forceRefresh) }, { timeoutMs: 30000, retryOnTransient: true })
      .then(({ ok, networkError, data }) => {
        if (ok && data && data.success) {
          auth.markVerified?.();
          window.videoLibraryCallback(data);
          return;
        }
        isFetchingLibrary = false;
        pendingForceRefresh = false;
        const code = String(data?.code || "");
        if (code === "DEVICE_REVOKED" || code === "UNAUTHORIZED" || code === "SESSION_EXPIRED") {
          // auth-ui.js automatically clears cache and shows Scan Access QR.
          return;
        }
        if (networkError && libraryData) {
          return;
        }
        if (!libraryData) {
          const msg = data?.message || t("libraryError");
          const codeSuffix = code ? ` (${code})` : "";
          showError(data?.message ? `${msg}${codeSuffix}` : msg);
        }
      })
      .catch((err) => {
        console.error("getLibrary failed:", err);
        isFetchingLibrary = false;
        pendingForceRefresh = false;
        if (!libraryData) {
          const detail = err && err.message ? ` (${err.message})` : "";
          showError(`${t("libraryError")}${detail}`);
        }
      });
    return;
  }

  const hasBackend = Boolean(
    auth && typeof auth.hasConfiguredBackend === "function" && auth.hasConfiguredBackend()
  );

  if (!hasBackend) {
    fetchDirectSheetsLibrary(cacheStatus);
    return;
  }

  const hasToken = Boolean(auth && typeof auth.getToken === "function" && auth.getToken());
  const baseEndpoint = hasToken ? "./api/library" : "./api/public-library";
  const endpoint = forceRefresh ? `${baseEndpoint}?refresh=1` : baseEndpoint;

  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 10000) : null;

  const fetcher = auth && typeof auth.fetch === "function"
    ? auth.fetch(endpoint, { cache: "no-store", signal: controller?.signal })
    : fetch(endpoint, { cache: "no-store", signal: controller?.signal });

  fetcher
    .then(async (res) => {
      if (timer) clearTimeout(timer);
      if (!res.ok) {
        fetchDirectSheetsLibrary(cacheStatus);
        return;
      }
      const data = await res.json();
      const hasItems = (Array.isArray(data?.videos) && data.videos.length > 0) ||
        (Array.isArray(data?.playlists) && data.playlists.length > 0) ||
        (Array.isArray(data?.sections) && data.sections.length > 0);
      if (data && data.success && hasItems) {
        window.videoLibraryCallback(data);
      } else {
        fetchDirectSheetsLibrary(cacheStatus);
      }
    })
    .catch(() => {
      if (timer) clearTimeout(timer);
      fetchDirectSheetsLibrary(cacheStatus);
    });
}

window.videoLibraryCallback = function(data) {
  isFetchingLibrary = false;
  clearTimeout(requestTimeout);

  if (!data || !data.success) {
    if (!libraryData) {
      showError(t("libraryError"));
    }
    if (pendingForceRefresh) {
      pendingForceRefresh = false;
      loadLibrary(true);
    }
    return;
  }

  const nextData = compactLibraryForCache(data);
  if (!nextData.videos.length && !nextData.playlists.length && !nextData.sections.length && !nextData.photos.length) {
    if (!libraryData) {
      showError("No videos were found in the library sheet. Check LIBRARY_SPREADSHEET_ID and sheet tab names in Apps Script.");
    }
    return;
  }

  const prevFp = getLibraryFingerprint(libraryData);
  const nextFp = getLibraryFingerprint(nextData);
  libraryData = nextData;

  try {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({
        time: Date.now(),
        data: libraryData
      })
    );
  } catch (error) {
    console.warn("Could not save library cache:", error);
  }

  if (prevFp !== nextFp) {
    renderLibrary(libraryData);
  }

  if (pendingForceRefresh) {
    pendingForceRefresh = false;
    loadLibrary(true);
  }
};


/* ==========================================
   RENDER ALL LIBRARY SECTIONS
========================================== */

function renderLibrary(data) {
  const videos = data.videos || [];
  const playlists = data.playlists || [];
  const sections = data.sections || [];
  const photos = data.photos || [];

  videosLimit = VIDEOS_PAGE_SIZE;
  playlistsLimit = PLAYLISTS_PAGE_SIZE;
  photosLimit = PHOTOS_PAGE_SIZE;

  indexLibraryItems(videos, playlists);

  renderCategories();
  renderPlaylistCategories();
  renderPhotoCategories();

  renderVideos(videos);
  renderPlaylists(playlists);

  renderHomeRecent(videos, playlists);
  updateHeroShowcase(videos);
  renderHomeVideos(videos);
  renderHomePlaylists(playlists);
  renderHomeCustomSections(sections, videos);
  renderHomePhotos(photos);
  renderPhotosGallery(photos);
  clearLibrarySkeletonAriaBusy();

  renderFavorites();
  syncFavoriteButtons();
  syncWatchedBadges();
  markAlreadyLoadedThumbs();

  if (activePlayerKey) {
    const activeRec = libraryItemMap.get(activePlayerKey);
    renderRelatedVideos(activePlayerKey, activeRec?.category || "", activeRec?.preacher || "");
  }
}


/* ==========================================
   SECURITY HELPERS
========================================== */

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function safeYouTubeURL(value) {
  try {
    const url = new URL(value);

    const allowedHosts = [
      "youtube.com",
      "www.youtube.com",
      "m.youtube.com",
      "music.youtube.com",
      "youtu.be",
      "www.youtu.be",
      "www.youtube-nocookie.com"
    ];

    if (!allowedHosts.includes(url.hostname)) {
      return "";
    }

    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return "";
    }

    return url.href;
  } catch {
    return "";
  }
}

function isSafeRasterDataImageURL(value) {
  return /^data:image\/(webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=\s]+$/i.test(String(value || "").trim());
}

function normalizeDriveImageURL(url) {
  try {
    const host = url.hostname.toLowerCase();
    if (host === "drive.google.com" && url.pathname !== "/thumbnail") {
      const fileMatch = url.pathname.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/);
      const idParam = url.searchParams.get("id");
      const fileId = (fileMatch && fileMatch[1]) || (idParam && /^[A-Za-z0-9_-]{10,}$/.test(idParam) ? idParam : "");
      if (fileId) {
        return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1600`;
      }
    }
  } catch {}
  return url.href;
}

function safeImageURL(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (isSafeRasterDataImageURL(raw)) {
    return raw.replace(/\s+/g, "");
  }
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return "";
    return normalizeDriveImageURL(url);
  } catch {
    return "";
  }
}

function safeAudioURL(value) {
  try {
    const url = new URL(String(value || "").trim());
    return url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function isVisible(item) {
  return String(item.Visible).toUpperCase() !== "FALSE";
}

function validVideo(item) {
  const id = String(item.YouTube_ID || "");
  return (
    /^[A-Za-z0-9_-]{11}$/.test(id) &&
    Boolean(safeYouTubeURL(item.YouTube_URL))
  );
}

function validPlaylist(item) {
  return Boolean(safeYouTubeURL(item.YouTube_URL));
}


/* ==========================================
   DATE & METADATA HELPERS
========================================== */

function extractDateInfo(item) {
  const rawDate =
    item.Date ||
    item.Published_At ||
    item.PublishedAt ||
    item.Published ||
    item.Created_At ||
    item.CreatedAt ||
    item.Added_On ||
    item.Upload_Date ||
    item.Timestamp ||
    "";

  if (!rawDate) return { timestamp: null, label: "" };

  const parsed = Date.parse(String(rawDate));
  if (!Number.isFinite(parsed)) {
    return { timestamp: null, label: "" };
  }

  const formatted = new Date(parsed).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric"
  });

  return { timestamp: parsed, label: formatted };
}

function getPreacher(item) {
  return String(
    item.Preacher ||
    item.Speaker ||
    item.Pastor ||
    item.Author ||
    ""
  ).trim();
}

function getDescription(item) {
  return String(item.Description || item.Summary || "").trim();
}


/* ==========================================
   OPTIMIZED YOUTUBE THUMBNAIL ENGINE
========================================== */

function getYouTubeThumbURL(id, quality = "hqdefault") {
  return `https://img.youtube.com/vi/${id}/${quality}.jpg`;
}

function getPreferredThumbnail(id, customThumbnail = "") {
  if (customThumbnail) return customThumbnail;
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return "./logo.png";

  if (resolvedThumbMap.has(id)) {
    return resolvedThumbMap.get(id);
  }
  return getYouTubeThumbURL(id, "hqdefault");
}

function verifyMaxResThumbnail(id) {
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return;
  if (probedMaxResIds.has(id) || navigator.onLine === false) return;

  probedMaxResIds.add(id);
  const maxUrl = getYouTubeThumbURL(id, "maxresdefault");
  if (failedThumbUrls.has(maxUrl)) return;

  const probe = new Image();
  probe.decoding = "async";
  probe.onload = () => {
    // YouTube returns a 120x90 placeholder image when maxresdefault does not exist.
    if (probe.naturalWidth > 120) {
      resolvedThumbMap.set(id, maxUrl);
      document.querySelectorAll(`img.thumb[data-video-id="${id}"]`).forEach(img => {
        if (!img.dataset.customThumb && img.src !== maxUrl) {
          img.src = maxUrl;
        }
      });
    } else {
      failedThumbUrls.add(maxUrl);
    }
  };
  probe.onerror = () => {
    failedThumbUrls.add(maxUrl);
  };
  probe.src = maxUrl;
}

function markThumbLoaded(img) {
  img.classList.add("is-loaded");
  img.closest(".thumb-wrap")?.classList.add("is-loaded");
}

function markAlreadyLoadedThumbs() {
  document.querySelectorAll("img.thumb").forEach(img => {
    if (img.complete && img.naturalWidth > 0) {
      markThumbLoaded(img);
    }
  });
}

let thumbnailDelegationReady = false;

function initThumbnailDelegation() {
  if (thumbnailDelegationReady) return;
  thumbnailDelegationReady = true;

  document.addEventListener("load", (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || !img.classList.contains("thumb")) return;

    const videoId = img.dataset.videoId || "";
    if (videoId && img.naturalWidth > 0 && !img.src.endsWith("/logo.png")) {
      resolvedThumbMap.set(videoId, img.src);
    }
    markThumbLoaded(img);
  }, true);

  document.addEventListener("error", (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || !img.classList.contains("thumb")) return;

    const currentSrc = img.currentSrc || img.src || "";
    if (currentSrc && !currentSrc.endsWith("/logo.png")) {
      failedThumbUrls.add(currentSrc);
    }

    const videoId = img.dataset.videoId || "";
    const step = Number(img.dataset.fallback || 0);

    const tryCandidate = (nextStep, candidateUrl) => {
      if (!candidateUrl || failedThumbUrls.has(candidateUrl)) return false;
      img.dataset.fallback = String(nextStep);
      img.src = candidateUrl;
      return true;
    };

    if (/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      if (step === 0 && tryCandidate(1, getYouTubeThumbURL(videoId, "mqdefault"))) {
        return;
      }
      if (step <= 1 && tryCandidate(2, getYouTubeThumbURL(videoId, "default"))) {
        return;
      }
    }

    img.dataset.fallback = "3";
    if (!currentSrc.endsWith("/logo.png")) {
      if (videoId) resolvedThumbMap.set(videoId, "./logo.png");
      img.src = "./logo.png";
    } else {
      markThumbLoaded(img);
    }
  }, true);
}

function createThumbnailHTML(id, title, customThumbnail = "", isPriority = false, _shouldCheckMaxRes = false, watchedKey = "") {
  const validId = /^[A-Za-z0-9_-]{11}$/.test(id);
  const thumbnail = getPreferredThumbnail(id, customThumbnail);

  const loadingAttr = isPriority ? "eager" : "lazy";
  const priorityAttr = isPriority ? ' fetchpriority="high"' : "";
  const watchedBadgeHTML = watchedKey
    ? `<span class="watched-badge" data-watched-badge="${escapeHTML(watchedKey)}"${isWatched(watchedKey) ? "" : " hidden"}><span aria-hidden="true">✓</span> <span data-i18n="watchedBadge">${escapeHTML(t("watchedBadge"))}</span></span>`
    : "";
  const progress = watchedKey ? getPlaybackProgress(watchedKey) : null;
  const hasProgress = Boolean(progress && progress.percent > 0 && !progress.completed);
  const pct = hasProgress ? Math.max(2, Math.min(100, Math.round(progress.percent))) : 0;
  const progressHTML = watchedKey
    ? `<div class="thumb-progress-track" data-progress-key="${escapeHTML(watchedKey)}"${hasProgress ? "" : " hidden"}><div class="thumb-progress-fill" style="width:${pct}%;"></div></div>`
    : "";

  return `
    <div class="thumb-wrap">
      ${watchedBadgeHTML}
      <img
        class="thumb"
        width="480"
        height="270"
        src="${escapeHTML(thumbnail)}"
        alt="${escapeHTML(title)}"
        loading="${loadingAttr}"
        decoding="async"${priorityAttr}
        data-video-id="${escapeHTML(validId ? id : "")}"
        data-custom-thumb="${customThumbnail ? "1" : ""}"
        data-fallback="0"
      >
      ${progressHTML}
    </div>
  `;
}


/* ==========================================
   UNIQUE IDS & ITEM INDEXING
========================================== */

function getVideoItemKey(video) {
  const id = String(video.YouTube_ID || "").trim();
  return id ? `video:${id}` : "";
}

function getPlaylistItemKey(item) {
  const safeUrl = safeYouTubeURL(item.YouTube_URL);
  if (!safeUrl) return "";

  try {
    const parsed = new URL(safeUrl);
    const listId = (parsed.searchParams.get("list") || "").trim();
    if (listId) {
      return `playlist:${listId}`;
    }
  } catch {}

  return `playlist:${safeUrl}`;
}

function buildVideoRecord(video, index = 0) {
  const id = String(video.YouTube_ID || "").trim();
  const key = getVideoItemKey(video);
  const url = safeYouTubeURL(video.YouTube_URL);
  if (!key || !url) return null;

  const category = String(video.Category || "Message").trim();
  const preacher = getPreacher(video);
  const dateInfo = extractDateInfo(video);
  const audioUrl = safeAudioURL(video.Audio_URL || video.AudioUrl || video.MP3_URL || "");

  return {
    key,
    type: "video",
    id,
    title: String(video.Title || "Shalom Tabernacle Video").trim(),
    category,
    preacher,
    description: getDescription(video),
    subtitle: preacher
      ? `${t("orgName")} · ${preacher} · ${category}`
      : `${t("orgName")} · ${category}`,
    url,
    audioUrl,
    thumbnail: getPreferredThumbnail(id),
    firstVideoId: id,
    isFeatured: String(video.Featured).toUpperCase() === "TRUE",
    dateTimestamp: dateInfo.timestamp,
    dateLabel: dateInfo.label,
    sourceIndex: index
  };
}

function buildPlaylistRecord(item, index = 0) {
  const key = getPlaylistItemKey(item);
  const url = safeYouTubeURL(item.YouTube_URL);
  if (!key || !url) return null;

  const customThumbnail = safeImageURL(item.Thumbnail_URL || "");
  const firstVideoId = String(item.First_Video_ID || "").trim();
  const validFirstId = /^[A-Za-z0-9_-]{11}$/.test(firstVideoId);
  const category = String(item.Category || "Collection").trim();
  const preacher = getPreacher(item);
  const dateInfo = extractDateInfo(item);

  return {
    key,
    type: "playlist",
    id: key.replace(/^playlist:/, ""),
    title: String(item.Title || "Shalom Tabernacle Playlist").trim(),
    category,
    preacher,
    description: getDescription(item),
    subtitle: preacher
      ? `${t("orgName")} · ${preacher}`
      : t("playlistCollectionSub"),
    url,
    thumbnail:
      customThumbnail ||
      (validFirstId ? getPreferredThumbnail(firstVideoId) : "./logo.png"),
    firstVideoId: validFirstId ? firstVideoId : "",
    customThumbnail,
    dateTimestamp: dateInfo.timestamp,
    dateLabel: dateInfo.label,
    sourceIndex: index
  };
}

function indexLibraryItems(videos, playlists) {
  libraryItemMap.clear();

  videos.forEach((video, idx) => {
    if (!isVisible(video) || !validVideo(video)) return;
    const record = buildVideoRecord(video, idx);
    if (record) libraryItemMap.set(record.key, record);
  });

  playlists.forEach((playlist, idx) => {
    if (!isVisible(playlist) || !validPlaylist(playlist)) return;
    const record = buildPlaylistRecord(playlist, idx);
    if (record) libraryItemMap.set(record.key, record);
  });
}


/* ==========================================
   ICON SVG HELPERS
========================================== */

function heartIconSVG(filled) {
  return `
    <svg viewBox="0 0 24 24" fill="${filled ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z"/>
    </svg>
  `;
}

/* ==========================================
   CARD ACTION BUTTONS (FAVORITE)
========================================== */

function createCardIconActionsHTML(record) {
  const favActive = isFavorite(record.key);
  const safeKey = escapeHTML(record.key);
  const safeTitle = escapeHTML(record.title);
  const favAria = escapeHTML(favActive ? t("removeFavAria") : t("addFavAria"));
  const favTitle = escapeHTML(favActive ? t("removeFavAria") : t("saveFavTitle"));

  return `
    <div class="card-icon-actions">
      <button
        type="button"
        class="card-icon-btn fav-btn${favActive ? " active" : ""}"
        data-fav-key="${safeKey}"
        aria-label="${favAria}: ${safeTitle}"
        aria-pressed="${favActive ? "true" : "false"}"
        title="${favTitle}"
      >
        ${heartIconSVG(favActive)}
      </button>
    </div>
  `;
}


/* ==========================================
   VIDEO & PLAYLIST CARD CREATORS
========================================== */

function createVideoCard(video, index = 0, { showRecentTag = false, isPriority = false } = {}) {
  const record = buildVideoRecord(video, index);
  if (!record) return "";

  libraryItemMap.set(record.key, record);

  const title = escapeHTML(record.title);
  const url = escapeHTML(record.url);
  const baseSubtitle = showRecentTag
    ? `${t("videoTag")}${record.dateLabel ? " · " + record.dateLabel : " · " + record.category}`
    : record.subtitle;
  const subtitle = escapeHTML(record.audioUrl ? `${baseSubtitle} · ${t("audioBadge")}` : baseSubtitle);

  return `
    <article class="card" data-title="${title}" data-item-key="${escapeHTML(record.key)}" data-item-type="video">

      ${createThumbnailHTML(
        record.firstVideoId,
        title,
        "",
        isPriority,
        isPriority || record.isFeatured,
        record.key
      )}

      <div class="card-info">

        <h3>${title}</h3>

        <p>${subtitle}</p>

        <div class="card-actions">
          <a
            class="play"
            href="${url}"
            target="_blank"
            rel="noopener"
          >
            ${escapeHTML(t("watchVideoBtn"))}
          </a>

          ${createCardIconActionsHTML(record)}
        </div>

      </div>

    </article>
  `;
}

function createPlaylistCard(item, index = 0, { showRecentTag = false, isPriority = false } = {}) {
  const record = buildPlaylistRecord(item, index);
  if (!record) return "";

  libraryItemMap.set(record.key, record);

  const title = escapeHTML(record.title);
  const url = escapeHTML(record.url);
  const subtitle = showRecentTag
    ? escapeHTML(`${t("playlistTag")}${record.dateLabel ? " · " + record.dateLabel : ""}`)
    : escapeHTML(record.subtitle);

  return `
    <article class="card" data-title="${title}" data-item-key="${escapeHTML(record.key)}" data-item-type="playlist">

      ${createThumbnailHTML(
        record.firstVideoId,
        title,
        record.customThumbnail,
        isPriority,
        isPriority,
        record.key
      )}

      <div class="card-info">

        <h3>${title}</h3>

        <p>${subtitle}</p>

        <div class="card-actions">
          <a
            class="play"
            href="${url}"
            target="_blank"
            rel="noopener"
          >
            ${escapeHTML(t("openPlaylistBtn"))}
          </a>

          ${createCardIconActionsHTML(record)}
        </div>

      </div>

    </article>
  `;
}


/* ==========================================
   FAVORITES SYSTEM (LOCALSTORAGE)
========================================== */

function getFavorites() {
  try {
    const saved = JSON.parse(localStorage.getItem(FAVORITES_KEY) || "[]");
    if (!Array.isArray(saved)) return [];

    const seen = new Set();
    return saved.filter(item => {
      if (!item || typeof item.key !== "string" || !item.key) return false;
      if (seen.has(item.key)) return false;
      const validUrl = safeYouTubeURL(item.url);
      if (!validUrl) return false;
      seen.add(item.key);
      return true;
    });
  } catch {
    return [];
  }
}

function saveFavorites(items) {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(items));
  } catch (error) {
    console.warn("Favorites storage is unavailable:", error);
  }
}

function isFavorite(key) {
  if (!key) return false;
  return getFavorites().some(item => item.key === key);
}

function toggleFavoriteByKey(key) {
  if (!key) return;
  const favorites = getFavorites();
  const existingIndex = favorites.findIndex(item => item.key === key);

  if (existingIndex >= 0) {
    favorites.splice(existingIndex, 1);
    saveFavorites(favorites);
    showToast(t("removedFavToast"));
  } else {
    const record = libraryItemMap.get(key);
    if (!record) return;

    const validUrl = safeYouTubeURL(record.url);
    if (!validUrl) return;

    if (!favorites.some(item => item.key === record.key)) {
      favorites.unshift({
        key: record.key,
        type: record.type,
        id: record.id,
        title: record.title,
        subtitle: record.subtitle,
        url: validUrl,
        thumbnail: record.thumbnail,
        firstVideoId: record.firstVideoId,
        savedAt: Date.now()
      });
      saveFavorites(favorites);
    }
    showToast(t("addedFavToast"));
  }

  renderFavorites();
  syncFavoriteButtons();
  updateSettingsStorageSummary();
}

function syncFavoriteButtons() {
  const favKeys = new Set(getFavorites().map(item => item.key));

  document.querySelectorAll(".fav-btn[data-fav-key]").forEach(btn => {
    const active = favKeys.has(btn.dataset.favKey);
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
    btn.title = active ? t("removeFavAria") : t("saveFavTitle");
    if (btn.id === "heroSaveBtn") {
      const label = btn.querySelector("#heroSaveLabel");
      if (label) label.textContent = active ? t("heroSaved") : t("heroWatchlist");
    } else {
      btn.innerHTML = heartIconSVG(active);
    }
  });
}

function renderFavorites() {
  const grid = document.getElementById("favoritesGrid");
  const empty = document.getElementById("emptyFavorites");
  const count = document.getElementById("favoritesCount");
  const clearBtn = document.getElementById("clearFavorites");

  if (!grid) return;

  const favorites = getFavorites();

  grid.innerHTML = favorites.map(item => {
    const safeUrl = safeYouTubeURL(item.url);
    if (!safeUrl) return "";

    const title = escapeHTML(item.title || t("orgName"));
    const liveRecord = libraryItemMap.get(item.key);
    const subtitle = escapeHTML(
      liveRecord?.subtitle ||
      (item.type === "playlist" ? t("playlistCollectionSub") : t("orgName"))
    );
    const key = escapeHTML(item.key);
    const cta = escapeHTML(item.type === "playlist" ? t("openPlaylistBtn") : t("watchVideoBtn"));
    const firstId = String(item.firstVideoId || "").trim();
    const validFirstId = /^[A-Za-z0-9_-]{11}$/.test(firstId);
    const savedThumb = safeImageURL(item.thumbnail || "");
    const isStandardYouTubeThumb =
      validFirstId && (!savedThumb || savedThumb.includes("ytimg.com") || savedThumb.includes("youtube.com"));
    const customThumb = isStandardYouTubeThumb ? "" : (savedThumb || "./logo.png");

    return `
      <article class="card" data-item-key="${key}" data-item-type="${escapeHTML(item.type || "video")}">
        ${createThumbnailHTML(firstId, title, customThumb, false, false, item.key)}

        <div class="card-info">
          <h3>${title}</h3>
          <p>${subtitle}</p>

          <div class="card-actions">
            <a
              class="play"
              href="${escapeHTML(safeUrl)}"
              target="_blank"
              rel="noopener"
            >
              ${cta}
            </a>

            <div class="card-icon-actions">
              <button
                type="button"
                class="card-icon-btn fav-btn active"
                data-fav-key="${key}"
                aria-label="${escapeHTML(t("removeFavAria"))}: ${title}"
                aria-pressed="true"
                title="${escapeHTML(t("removeFavAria"))}"
              >
                ${heartIconSVG(true)}
              </button>
            </div>
          </div>
        </div>
      </article>
    `;
  }).join("");

  if (empty) empty.hidden = favorites.length !== 0;

  if (count) {
    count.textContent = formatFavoritesCount(favorites.length);
  }

  if (clearBtn) {
    clearBtn.hidden = favorites.length === 0;
  }

  markAlreadyLoadedThumbs();
}


/* ==========================================
   CONTINUE WATCHING (HOMEPAGE)
========================================== */

function extractYouTubeIdFromUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "youtu.be") {
      return parsed.pathname.replace("/", "").trim();
    }
    return (parsed.searchParams.get("v") || "").trim();
  } catch {
    return "";
  }
}

function extractYouTubeID(input) {
  if (!input) return "";
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;
    return extractAnyYouTubeVideoId(trimmed) || extractYouTubeIdFromUrl(trimmed);
  }
  if (typeof input === "object") {
    const direct = String(input.YouTube_ID || input.youtubeId || input.videoId || "").trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(direct)) return direct;
    const rawUrl = String(input.YouTube_URL || input.youtubeUrl || input.URL || input.url || "").trim();
    if (rawUrl) return extractAnyYouTubeVideoId(rawUrl) || extractYouTubeIdFromUrl(rawUrl);
  }
  return "";
}

/* ==========================================
   PLAYBACK PROGRESS & RESUME (MP3 / M4A)
========================================== */

let lastProgressSaveTs = 0;
let pendingResumeKey = "";
let pendingResumeTime = 0;
let pendingResumeToastShownFor = "";
const PLAYBACK_PROGRESS_MAX = 100;

function formatTimeMMSS(seconds) {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function getPlaybackProgressMap() {
  try {
    const raw = localStorage.getItem(PLAYBACK_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function savePlaybackProgressMap(map) {
  try {
    const entries = Object.entries(map)
      .filter(([, v]) => v && typeof v === "object" && Number.isFinite(v.currentTime))
      .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
      .slice(0, PLAYBACK_PROGRESS_MAX);
    localStorage.setItem(PLAYBACK_PROGRESS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {}
}

function getPlaybackProgress(key) {
  if (!key) return null;
  const entry = getPlaybackProgressMap()[key];
  if (!entry || !Number.isFinite(entry.currentTime) || entry.currentTime < 5) return null;
  const duration = Number.isFinite(entry.duration) && entry.duration > 0 ? entry.duration : 0;
  const percent = duration > 0 ? Math.min(100, (entry.currentTime / duration) * 100) : 0;
  const completed = Boolean(entry.completed) || (duration > 0 && entry.currentTime / duration >= 0.96);
  return {
    currentTime: entry.currentTime,
    duration,
    percent: completed ? 100 : percent,
    completed,
    updatedAt: entry.updatedAt || 0
  };
}

function formatResumeSubtitle(prog) {
  if (!prog) return t("continueLabel");
  const at = t("resumeAtLabel").replace("{t}", formatTimeMMSS(prog.currentTime));
  if (prog.duration > prog.currentTime) {
    const minsLeft = Math.max(1, Math.ceil((prog.duration - prog.currentTime) / 60));
    return `${at} · ${t("timeLeftLabel").replace("{m}", String(minsLeft))}`;
  }
  return at;
}

function savePlaybackProgress(key, currentTime, duration, { force = false } = {}) {
  if (!key || !Number.isFinite(currentTime)) return;
  const now = Date.now();
  if (!force && now - lastProgressSaveTs < 3000) return;

  const map = getPlaybackProgressMap();
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 0;

  if (currentTime < 5) {
    return;
  }

  if (dur > 0 && currentTime / dur >= 0.96) {
    if (map[key]) {
      delete map[key];
      savePlaybackProgressMap(map);
      syncProgressBars(key);
    }
    lastProgressSaveTs = now;
    return;
  }

  map[key] = {
    currentTime: Math.round(currentTime * 10) / 10,
    duration: dur ? Math.round(dur) : 0,
    updatedAt: now
  };
  savePlaybackProgressMap(map);
  lastProgressSaveTs = now;
  syncProgressBars(key);
}

function clearPlaybackProgress(key) {
  if (!key) return;
  const map = getPlaybackProgressMap();
  if (map[key]) {
    delete map[key];
    savePlaybackProgressMap(map);
    syncProgressBars(key);
  }
}

function syncProgressBars(singleKey = "") {
  const escaped =
    singleKey && typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(singleKey)
      : singleKey.replace(/"/g, '\\"');
  const selector = singleKey
    ? `.thumb-progress-track[data-progress-key="${escaped}"]`
    : ".thumb-progress-track[data-progress-key]";

  document.querySelectorAll(selector).forEach(track => {
    const key = track.dataset.progressKey || "";
    const prog = getPlaybackProgress(key);
    const hasProgress = Boolean(prog && prog.percent > 0 && !prog.completed);
    track.hidden = !hasProgress;
    const fill = track.querySelector(".thumb-progress-fill");
    if (fill) {
      fill.style.width = hasProgress ? `${Math.max(2, Math.min(100, Math.round(prog.percent)))}%` : "0%";
    }
  });
}

function applyPendingAudioResume(audioEl) {
  if (!audioEl || !pendingResumeKey || pendingResumeKey !== activePlayerKey) return;
  if (!(pendingResumeTime >= 5)) return;
  if (audioEl.readyState < 1) return;

  const target = pendingResumeTime;
  const safeTarget =
    Number.isFinite(audioEl.duration) && audioEl.duration > 0
      ? Math.min(target, Math.max(0, audioEl.duration - 2))
      : target;

  if (safeTarget >= 5) {
    try {
      audioEl.currentTime = safeTarget;
    } catch {}
    if (pendingResumeToastShownFor !== activePlayerKey) {
      pendingResumeToastShownFor = activePlayerKey;
      showToast(t("resumedAtToast").replace("{t}", formatTimeMMSS(safeTarget)));
    }
  }
  pendingResumeTime = 0;
  pendingResumeKey = "";
  updateMediaSessionPosition();
}

function renderContinueWatching() {
  const section = document.getElementById("homeContinueSection");
  const row = document.getElementById("homeContinueRow");
  if (!section || !row) return;

  const history = typeof getHistory === "function" ? getHistory() : [];
  if (!history.length) {
    section.hidden = true;
    row.innerHTML = "";
    return;
  }

  section.hidden = false;

  row.innerHTML = history.slice(0, HOME_ROW_LIMIT).map(item => {
    const safeUrl =
      typeof safeHistoryURL === "function"
        ? safeHistoryURL(item.url)
        : safeYouTubeURL(item.url);
    if (!safeUrl) return "";

    const title = escapeHTML(item.title || t("orgName"));
    const videoId = extractYouTubeIdFromUrl(safeUrl);
    const validId = /^[A-Za-z0-9_-]{11}$/.test(videoId);
    const progKey = validId ? `video:${videoId}` : "";
    const prog = progKey ? getPlaybackProgress(progKey) : null;
    const hasProgress = Boolean(prog && prog.percent > 0 && !prog.completed);
    const savedThumb = safeImageURL(item.thumbnail || "");
    const customThumb =
      validId && (!savedThumb || savedThumb.includes("ytimg.com") || savedThumb.includes("youtube.com"))
        ? ""
        : savedThumb;
    const url = escapeHTML(safeUrl);
    const subText = hasProgress ? formatResumeSubtitle(prog) : t("continueLabel");
    const btnText = hasProgress ? t("resumeBtn") : t("watchAgainBtn");

    return `
      <article class="card" data-item-type="video"${progKey ? ` data-item-key="${escapeHTML(progKey)}"` : ""}${hasProgress ? ' data-resume-audio="1"' : ""}>
        ${createThumbnailHTML(videoId, title, customThumb, false, false, progKey)}
        <div class="card-info">
          <h3>${title}</h3>
          <p${hasProgress ? ' class="resume-time-label"' : ""}>${escapeHTML(subText)}</p>
          <a class="play" href="${url}" target="_blank" rel="noopener">
            ${escapeHTML(btnText)}
          </a>
        </div>
      </article>
    `;
  }).join("");

  markAlreadyLoadedThumbs();
}


/* ==========================================
   PRIME VIDEO HERO SHOWCASE CAROUSEL
========================================== */

let heroSlides = [];
let heroSlideIndex = 0;
let heroAutoTimer = null;
let heroPaused = false;
let heroTouchStartX = 0;
const HERO_SLIDE_LIMIT = 6;
const HERO_AUTO_MS = 6500;

function stopHeroAutoplay() {
  if (heroAutoTimer) {
    window.clearInterval(heroAutoTimer);
    heroAutoTimer = null;
  }
  const showcase = document.getElementById("heroShowcase");
  if (showcase) showcase.classList.remove("is-animating");
}

function startHeroAutoplay() {
  stopHeroAutoplay();
  if (heroSlides.length <= 1 || heroPaused) return;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const showcase = document.getElementById("heroShowcase");
  if (showcase) showcase.classList.add("is-animating");
  heroAutoTimer = window.setInterval(() => {
    if (document.visibilityState !== "visible") return;
    const homeView = document.getElementById("home");
    if (!homeView || !homeView.classList.contains("active")) return;
    showHeroSlide(heroSlideIndex + 1, { restartTimer: false });
  }, HERO_AUTO_MS);
}

function applyHeroBackdrop(record) {
  const img = document.getElementById("heroBackdropImg");
  if (!img) return;
  const id = record && record.id ? String(record.id).trim() : "";
  const isYt = /^[A-Za-z0-9_-]{11}$/.test(id);
  if (!isYt) {
    img.classList.remove("is-loaded");
    img.hidden = true;
    img.removeAttribute("src");
    return;
  }

  const hqUrl = getYouTubeThumbURL(id, "hqdefault");
  const maxUrl = getYouTubeThumbURL(id, "maxresdefault");
  const targetUrl = resolvedThumbMap.has(id) ? resolvedThumbMap.get(id) : hqUrl;

  img.hidden = false;
  img.dataset.heroVideoId = id;
  img.classList.remove("is-loaded");

  const markLoaded = () => {
    if (img.dataset.heroVideoId === id) {
      img.classList.add("is-loaded");
    }
  };

  img.onload = markLoaded;
  img.onerror = () => {
    if (img.dataset.heroVideoId !== id) return;
    if (img.src !== hqUrl) {
      img.src = hqUrl;
    }
  };
  img.src = targetUrl;
  if (img.complete && img.naturalWidth > 0) {
    markLoaded();
  }

  if (!failedThumbUrls.has(maxUrl) && navigator.onLine !== false && targetUrl !== maxUrl) {
    const probe = new Image();
    probe.decoding = "async";
    probe.onload = () => {
      if (probe.naturalWidth > 120) {
        resolvedThumbMap.set(id, maxUrl);
        if (img.dataset.heroVideoId === id && img.src !== maxUrl) {
          img.src = maxUrl;
        }
      } else {
        failedThumbUrls.add(maxUrl);
      }
    };
    probe.onerror = () => failedThumbUrls.add(maxUrl);
    probe.src = maxUrl;
  }
}

function showHeroSlide(index, { restartTimer = true } = {}) {
  const fallbackEl = document.getElementById("heroFallbackContent");
  const slideEl = document.getElementById("heroSlideContent");
  const prevBtn = document.getElementById("heroPrevBtn");
  const nextBtn = document.getElementById("heroNextBtn");
  const dotsWrap = document.getElementById("heroDots");
  const showcase = document.getElementById("heroShowcase");

  if (!slideEl || !fallbackEl) return;

  if (!heroSlides.length) {
    fallbackEl.hidden = false;
    slideEl.hidden = true;
    if (prevBtn) prevBtn.hidden = true;
    if (nextBtn) nextBtn.hidden = true;
    if (dotsWrap) dotsWrap.hidden = true;
    applyHeroBackdrop(null);
    stopHeroAutoplay();
    return;
  }

  const total = heroSlides.length;
  heroSlideIndex = ((index % total) + total) % total;
  const record = heroSlides[heroSlideIndex];

  fallbackEl.hidden = true;
  slideEl.hidden = false;

  // Trigger clean entrance animation
  slideEl.style.animation = "none";
  void slideEl.offsetWidth;
  slideEl.style.animation = "";

  const badgeEl = document.getElementById("heroSlideBadge");
  const catEl = document.getElementById("heroSlideCategory");
  const titleEl = document.getElementById("heroSlideTitle");
  const metaEl = document.getElementById("heroSlideMeta");
  const descEl = document.getElementById("heroSlideDesc");
  const saveBtn = document.getElementById("heroSaveBtn");

  if (badgeEl) badgeEl.textContent = t("heroRecentBadge");
  if (catEl) catEl.textContent = record.category || "";
  if (titleEl) titleEl.textContent = record.title || t("orgName");

  const metaParts = [];
  if (record.preacher) metaParts.push(record.preacher);
  if (record.dateLabel) metaParts.push(record.dateLabel);
  if (metaEl) metaEl.textContent = metaParts.join(" · ");

  if (descEl) {
    const cleanDesc = String(record.description || "").replace(/\s+/g, " ").trim();
    descEl.textContent = cleanDesc;
  }

  if (saveBtn) {
    saveBtn.dataset.favKey = record.key || "";
  }
  syncFavoriteButtons();
  applyHeroBackdrop(record);

  if (prevBtn) prevBtn.hidden = total <= 1;
  if (nextBtn) nextBtn.hidden = total <= 1;
  if (dotsWrap) {
    dotsWrap.hidden = total <= 1;
    dotsWrap.querySelectorAll(".hero-dot").forEach((dot, i) => {
      const active = i === heroSlideIndex;
      dot.classList.toggle("active", active);
      dot.setAttribute("aria-selected", active ? "true" : "false");
    });
  }

  if (showcase) {
    showcase.classList.remove("is-animating");
    void showcase.offsetWidth;
    if (!heroPaused && total > 1 && !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) {
      showcase.classList.add("is-animating");
    }
  }

  if (restartTimer) startHeroAutoplay();
}

function updateHeroShowcase(videos) {
  const safeVideos = Array.isArray(videos) ? videos : [];
  const records = safeVideos
    .map((v, idx) => (isVisible(v) && validVideo(v) ? buildVideoRecord(v, idx) : null))
    .filter(Boolean)
    .sort((a, b) => {
      const timeA = a.dateTimestamp ?? a.sourceIndex ?? 0;
      const timeB = b.dateTimestamp ?? b.sourceIndex ?? 0;
      return timeB - timeA;
    });

  heroSlides = records.slice(0, HERO_SLIDE_LIMIT);

  const dotsWrap = document.getElementById("heroDots");
  if (dotsWrap) {
    dotsWrap.innerHTML = heroSlides
      .map((rec, i) => {
        const label = escapeHTML(rec.title || `Slide ${i + 1}`);
        return `<button type="button" class="hero-dot${i === 0 ? " active" : ""}" data-hero-dot="${i}" role="tab" aria-selected="${i === 0 ? "true" : "false"}" aria-label="${label}"></button>`;
      })
      .join("");
  }

  showHeroSlide(0, { restartTimer: true });
}

function initHeroShowcase() {
  const showcase = document.getElementById("heroShowcase");
  if (!showcase) return;

  document.getElementById("heroPrevBtn")?.addEventListener("click", () => {
    showHeroSlide(heroSlideIndex - 1);
  });

  document.getElementById("heroNextBtn")?.addEventListener("click", () => {
    showHeroSlide(heroSlideIndex + 1);
  });

  document.getElementById("heroDots")?.addEventListener("click", (event) => {
    const dot = event.target.closest("[data-hero-dot]");
    if (!dot) return;
    const idx = Number(dot.dataset.heroDot);
    if (Number.isInteger(idx)) showHeroSlide(idx);
  });

  document.getElementById("heroWatchBtn")?.addEventListener("click", () => {
    const record = heroSlides[heroSlideIndex];
    if (!record) return;
    const opened = openVideoPlayer({
      key: record.key,
      title: record.title,
      subtitle: record.subtitle,
      url: record.url,
      type: "video",
      videoId: record.id,
      thumbnail: record.thumbnail,
      audioUrl: record.audioUrl || ""
    });
    if (opened && typeof addToHistory === "function") {
      addToHistory({
        title: record.title,
        url: record.url,
        thumbnail: record.thumbnail
      });
      renderContinueWatching();
    } else if (!opened && safeYouTubeURL(record.url)) {
      window.location.assign(safeYouTubeURL(record.url));
    }
  });

  document.getElementById("heroSaveBtn")?.addEventListener("click", () => {
    const record = heroSlides[heroSlideIndex];
    if (!record || !record.key) return;
    toggleFavoriteByKey(record.key);
  });

  showcase.addEventListener("mouseenter", () => {
    heroPaused = true;
    stopHeroAutoplay();
  });

  showcase.addEventListener("mouseleave", () => {
    heroPaused = false;
    startHeroAutoplay();
  });

  showcase.addEventListener("touchstart", (event) => {
    heroTouchStartX = event.touches?.[0]?.clientX || 0;
  }, { passive: true });

  showcase.addEventListener("touchend", (event) => {
    const endX = event.changedTouches?.[0]?.clientX || 0;
    const delta = endX - heroTouchStartX;
    if (Math.abs(delta) > 48 && heroSlides.length > 1) {
      showHeroSlide(delta < 0 ? heroSlideIndex + 1 : heroSlideIndex - 1);
    }
  }, { passive: true });
}


/* ==========================================
   SECRET PASTOR ADMIN ACCESS
========================================== */

function openPastorAdminSecret() {
  if (typeof showView === "function") {
    showView("admin");
  }
  window.setTimeout(() => {
    const pw = document.getElementById("adminLoginPassword");
    if (pw && !pw.closest("[hidden]")) {
      pw.focus();
    }
  }, 120);
}

function initSecretAdminShortcut() {
  // Desktop shortcut: Ctrl + Alt + A (Windows/Linux) or Cmd + Option + A (Mac)
  document.addEventListener("keydown", (event) => {
    const isModifier = (event.ctrlKey || event.metaKey) && event.altKey && !event.shiftKey;
    if (!isModifier) return;
    const key = String(event.key || "").toLowerCase();
    const code = String(event.code || "");
    if (key === "a" || code === "KeyA") {
      event.preventDefault();
      openPastorAdminSecret();
    }
  });

  // Mobile fallback: 5 rapid taps on footer brand name within 2.5 seconds
  const footerBrand = document.querySelector("footer strong");
  if (footerBrand) {
    let tapCount = 0;
    let tapTimer = null;
    footerBrand.addEventListener("click", () => {
      tapCount += 1;
      window.clearTimeout(tapTimer);
      if (tapCount >= 5) {
        tapCount = 0;
        openPastorAdminSecret();
        return;
      }
      tapTimer = window.setTimeout(() => {
        tapCount = 0;
      }, 2500);
    });
  }
}


/* ==========================================
   HOMEPAGE - RECENTLY ADDED, VIDEOS & PLAYLISTS
========================================== */

function renderHomeRecent(videos, playlists) {
  const row = document.getElementById("homeRecentRow");
  if (!row) return;

  const recentVideos = videos
    .map((v, idx) => ({ raw: v, idx, record: isVisible(v) && validVideo(v) ? buildVideoRecord(v, idx) : null }))
    .filter(item => item.record);

  const recentPlaylists = playlists
    .map((p, idx) => ({ raw: p, idx, record: isVisible(p) && validPlaylist(p) ? buildPlaylistRecord(p, idx) : null }))
    .filter(item => item.record);

  const combined = [...recentVideos, ...recentPlaylists].sort((a, b) => {
    const timeA = a.record.dateTimestamp ?? a.idx;
    const timeB = b.record.dateTimestamp ?? b.idx;
    return timeB - timeA;
  });

  const latest = combined.slice(0, HOME_ROW_LIMIT);
  if (!latest.length) {
    row.innerHTML = `<p class="empty">${escapeHTML(t("noRecentUploads"))}</p>`;
    return;
  }

  row.innerHTML = latest
    .map((item, pos) =>
      item.record.type === "playlist"
        ? createPlaylistCard(item.raw, item.idx, { showRecentTag: true, isPriority: pos === 0 })
        : createVideoCard(item.raw, item.idx, { showRecentTag: true, isPriority: pos === 0 })
    )
    .join("");

  markAlreadyLoadedThumbs();
}

function renderHomeVideos(videos) {
  const row = document.getElementById("homeVideoRow");
  if (!row) return;

  const visibleVideos = videos
    .filter(video => isVisible(video) && validVideo(video))
    .slice(0, HOME_ROW_LIMIT);

  if (visibleVideos.length === 0) {
    row.innerHTML = `<p class="empty">${escapeHTML(t("noVideosAvailable"))}</p>`;
    return;
  }

  row.innerHTML = visibleVideos
    .map((v, idx) => createVideoCard(v, idx, { isPriority: idx === 0 }))
    .join("");

  markAlreadyLoadedThumbs();
}

function renderHomePlaylists(playlists) {
  const row = document.getElementById("homePlaylistRow");
  if (!row) return;

  const visiblePlaylists = playlists
    .filter(item => isVisible(item) && validPlaylist(item))
    .slice(0, HOME_ROW_LIMIT);

  if (visiblePlaylists.length === 0) {
    row.innerHTML = `<p class="empty">${escapeHTML(t("noPlaylistsAvailable"))}</p>`;
    return;
  }

  row.innerHTML = visiblePlaylists
    .map((p, idx) => createPlaylistCard(p, idx))
    .join("");

  markAlreadyLoadedThumbs();
}

function resolveSectionVideos(section, allVideos = []) {
  if (!section) return [];
  const visibleVideos = (allVideos || []).filter(v => isVisible(v) && validVideo(v));
  const byId = new Map();
  const byYtId = new Map();

  visibleVideos.forEach((v, idx) => {
    const id = String(v.ID || v.id || "").trim();
    const ytId = extractYouTubeID(v);
    if (id && !byId.has(id)) byId.set(id, { item: v, idx });
    if (ytId && !byYtId.has(ytId)) byYtId.set(ytId, { item: v, idx });
  });

  const result = [];
  const seenKey = new Set();

  const pushEntry = (entry) => {
    if (!entry) return;
    const ytId = extractYouTubeID(entry.item);
    const dedupe = ytId || String(entry.item.ID || entry.item.id || entry.idx);
    if (seenKey.has(dedupe)) return;
    seenKey.add(dedupe);
    result.push(entry);
  };

  const pickedIds = Array.isArray(section.Video_IDs) ? section.Video_IDs : [];
  pickedIds.forEach((rawRef) => {
    const ref = String(rawRef || "").trim();
    if (!ref) return;
    const ytRef = extractYouTubeID(ref);
    pushEntry(byId.get(ref) || byYtId.get(ref) || (ytRef ? byYtId.get(ytRef) : null));
  });

  const catFilter = String(section.Category_Filter || "").trim().toLowerCase();
  if (catFilter) {
    visibleVideos.forEach((v, idx) => {
      if (String(v.Category || "").trim().toLowerCase() === catFilter) {
        pushEntry({ item: v, idx });
      }
    });
  }

  return result;
}

function openCustomSectionInVideos(sectionId) {
  activeSectionFilterId = String(sectionId || "");
  currentCategory = "All";
  videosLimit = VIDEOS_PAGE_SIZE;
  document.querySelectorAll("#filters .filter").forEach(btn => {
    btn.classList.toggle("active", (btn.dataset.category || "") === "All");
  });
  const searchEl = document.getElementById("search");
  if (searchEl) searchEl.value = "";
  renderVideos(libraryData?.videos || []);
  if (typeof showView === "function") showView("videos");
}

function renderHomeCustomSections(sections, videos) {
  const container = document.getElementById("homeCustomSections");
  if (!container) return;

  const list = Array.isArray(sections) ? sections : [];
  const visibleSections = list
    .filter(sec => sec && sec.Title && sec.Visible !== false && String(sec.Visible).toLowerCase() !== "false")
    .slice()
    .sort((a, b) => (Number(a.Order) || 0) - (Number(b.Order) || 0));

  if (!visibleSections.length) {
    container.innerHTML = "";
    return;
  }

  const isTe = getPreferredLanguage() === "te";
  const defaultEyebrow = isTe ? "ప్రత్యేక సేకరణ" : "CURATED SECTION";
  const viewAllLabel = t("viewAllBtn");
  const swipeHint = t("swipeVideosHint");

  const blocks = visibleSections
    .map((sec) => {
      const resolved = resolveSectionVideos(sec, videos);
      if (!resolved.length) return "";
      const isGrid = String(sec.Layout || "row").toLowerCase() === "grid";
      const cardsHtml = resolved
        .map(({ item, idx }) => createVideoCard(item, idx))
        .join("");

      return `
        <div class="home-content home-custom-section" data-custom-section-id="${escapeHTML(sec.ID || "")}">
          <div class="home-section-heading">
            <div>
              <div class="eyebrow">${escapeHTML(sec.Subtitle || defaultEyebrow)}</div>
              <h2>${escapeHTML(sec.Title)}</h2>
            </div>
            <button class="view-all" type="button" data-open-custom-section="${escapeHTML(sec.ID || "")}">
              ${escapeHTML(viewAllLabel)}
            </button>
          </div>
          ${sec.Description ? `<p class="custom-section-desc">${escapeHTML(sec.Description)}</p>` : ""}
          <div class="${isGrid ? "home-custom-grid" : "horizontal-row"}">
            ${cardsHtml}
          </div>
          ${isGrid ? "" : `<p class="row-hint">${escapeHTML(swipeHint)}</p>`}
        </div>
      `;
    })
    .filter(Boolean);

  container.innerHTML = blocks.join("");

  if (!container.dataset.boundSectionNav) {
    container.dataset.boundSectionNav = "1";
    container.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-open-custom-section]");
      if (!btn) return;
      openCustomSectionInVideos(btn.dataset.openCustomSection || "");
    });
  }

  markAlreadyLoadedThumbs();
}


/* ==========================================
   CHURCH PHOTOS SHOWCASE, GALLERY & LIGHTBOX
========================================== */

const PHOTOS_PAGE_SIZE = 24;
let photosLimit = PHOTOS_PAGE_SIZE;
let currentPhotoCategory = "All";
let activeLightboxPhotos = [];
let activeLightboxIndex = 0;

function resolvePhotoImageURL(photo, preferFull = false) {
  if (!photo) return "";
  const primary = preferFull ? photo.Full_URL : photo.Thumbnail_URL;
  const secondary = preferFull ? photo.Thumbnail_URL : photo.Full_URL;
  const driveId = String(photo.Drive_File_ID || "").trim();
  const driveFallback = /^[A-Za-z0-9_-]{10,}$/.test(driveId)
    ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveId)}&sz=w1600`
    : "";
  return safeImageURL(primary) || safeImageURL(secondary) || safeImageURL(driveFallback) || "";
}

function getVisiblePhotosSorted(photosList = null) {
  const list = Array.isArray(photosList) ? photosList : (libraryData?.photos || []);
  return list
    .filter((ph) => ph && isVisible(ph) && Boolean(resolvePhotoImageURL(ph, false)))
    .slice()
    .sort((a, b) => {
      const hasOa = Number.isFinite(Number(a.Order)) && a.Order !== null && String(a.Order).trim() !== "";
      const hasOb = Number.isFinite(Number(b.Order)) && b.Order !== null && String(b.Order).trim() !== "";
      if (hasOa && hasOb && Number(a.Order) !== Number(b.Order)) {
        return Number(a.Order) - Number(b.Order);
      }
      if (hasOa && !hasOb) return -1;
      if (!hasOa && hasOb) return 1;
      return String(b.Date_Added || "").localeCompare(String(a.Date_Added || ""));
    });
}

function buildPhotoCardHtml(photo, idx) {
  const thumbUrl = resolvePhotoImageURL(photo, false) || "./logo.png";
  const title = escapeHTML(photo.Title || "Church Photo");
  const cat = escapeHTML(photo.Category || "");
  const dateStr = escapeHTML(photo.Date_Added || "");
  return `
    <button type="button" class="photo-card" data-photo-idx="${idx}" data-photo-id="${escapeHTML(photo.ID || "")}">
      <div class="photo-card-media">
        <img src="${escapeHTML(thumbUrl)}" alt="${title}" loading="lazy" decoding="async" referrerpolicy="no-referrer">
        ${cat ? `<span class="photo-card-cat">${cat}</span>` : ""}
      </div>
      <div class="photo-card-body">
        <div class="photo-card-title">${title}</div>
        ${dateStr ? `<div class="photo-card-date">${dateStr}</div>` : ""}
      </div>
    </button>
  `;
}

function renderHomePhotos(photos) {
  const section = document.getElementById("homePhotosSection");
  const row = document.getElementById("homePhotosRow");
  if (!section || !row) return;

  const visible = getVisiblePhotosSorted(photos);
  if (!visible.length) {
    section.hidden = true;
    row.innerHTML = "";
    return;
  }

  const featured = visible.filter((ph) => ph.Featured);
  const showcaseList = (featured.length ? featured : visible).slice(0, 10);
  row.innerHTML = showcaseList.map((ph, idx) => buildPhotoCardHtml(ph, idx)).join("");
  section.hidden = false;

  if (!row.dataset.boundPhotoClick) {
    row.dataset.boundPhotoClick = "1";
    row.addEventListener("click", (e) => {
      const card = e.target.closest(".photo-card[data-photo-idx]");
      if (!card) return;
      const list = getVisiblePhotosSorted();
      const homeFeatured = list.filter((ph) => ph.Featured);
      const current = (homeFeatured.length ? homeFeatured : list).slice(0, 10);
      const idx = Number(card.dataset.photoIdx);
      openPhotoLightbox(current, Number.isInteger(idx) ? idx : 0);
    });
  }
}

function renderPhotoCategories() {
  const filters = document.getElementById("photoFilters");
  if (!filters) return;
  const visible = getVisiblePhotosSorted();
  const cats = Array.from(new Set(visible.map((p) => String(p.Category || "").trim()).filter(Boolean)));
  currentPhotoCategory = "All";
  filters.innerHTML = "";

  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = "filter active";
  allBtn.textContent = t("filterAll");
  allBtn.dataset.photoCategory = "All";
  filters.appendChild(allBtn);

  cats.forEach((cat) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "filter";
    btn.textContent = cat;
    btn.dataset.photoCategory = cat;
    filters.appendChild(btn);
  });
}

function getFilteredPhotosList(photosList = null) {
  const q = String(document.getElementById("photoSearch")?.value || "").trim().toLowerCase();
  return getVisiblePhotosSorted(photosList).filter((ph) => {
    if (currentPhotoCategory !== "All" && String(ph.Category || "").trim() !== currentPhotoCategory) {
      return false;
    }
    if (!q) return true;
    return [ph.Title, ph.Category, ph.Description, ph.Date_Added]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(q);
  });
}

function renderPhotosGallery(photosList = null) {
  const grid = document.getElementById("photosGrid");
  const emptyEl = document.getElementById("noPhotos");
  const moreWrap = document.getElementById("loadMorePhotosWrap");
  const moreBtn = document.getElementById("loadMorePhotosBtn");
  if (!grid) return;

  const filtered = getFilteredPhotosList(photosList);
  const visibleSlice = filtered.slice(0, photosLimit);

  if (!filtered.length) {
    grid.innerHTML = "";
    if (emptyEl) emptyEl.hidden = false;
    if (moreWrap) moreWrap.hidden = true;
    return;
  }

  if (emptyEl) emptyEl.hidden = true;
  grid.innerHTML = visibleSlice.map((ph, idx) => buildPhotoCardHtml(ph, idx)).join("");

  if (moreWrap && moreBtn) {
    const remaining = Math.max(0, filtered.length - visibleSlice.length);
    moreWrap.hidden = remaining === 0;
    if (remaining > 0) {
      moreBtn.textContent = `Load More Photos (${remaining} remaining)`;
    }
  }
}

function showLightboxPhotoAt(index) {
  if (!activeLightboxPhotos.length) return;
  const total = activeLightboxPhotos.length;
  activeLightboxIndex = ((index % total) + total) % total;
  const photo = activeLightboxPhotos[activeLightboxIndex];
  if (!photo) return;

  const img = document.getElementById("photoLightboxImg");
  const titleEl = document.getElementById("photoLightboxTitle");
  const metaEl = document.getElementById("photoLightboxMeta");
  const descEl = document.getElementById("photoLightboxDesc");
  const prevBtn = document.getElementById("photoLightboxPrev");
  const nextBtn = document.getElementById("photoLightboxNext");

  const fullUrl = resolvePhotoImageURL(photo, true);
  if (img && fullUrl) {
    img.referrerPolicy = "no-referrer";
    img.src = fullUrl;
    img.alt = photo.Title || "Church photo";
  }
  if (titleEl) titleEl.textContent = photo.Title || "Church Photo";
  if (metaEl) {
    metaEl.textContent = [photo.Category || "", photo.Date_Added || "", `${activeLightboxIndex + 1} / ${total}`]
      .filter(Boolean)
      .join(" · ");
  }
  if (descEl) descEl.textContent = photo.Description || "";
  if (prevBtn) prevBtn.hidden = total <= 1;
  if (nextBtn) nextBtn.hidden = total <= 1;

  // Preload only adjacent photo for smooth swiping without wasting memory
  if (total > 1) {
    const nextPhoto = activeLightboxPhotos[(activeLightboxIndex + 1) % total];
    const nextSrc = resolvePhotoImageURL(nextPhoto, true);
    if (nextSrc) {
      const preload = new Image();
      preload.referrerPolicy = "no-referrer";
      preload.src = nextSrc;
    }
  }
}

function openPhotoLightbox(list, startIndex = 0) {
  const modal = document.getElementById("photoLightbox");
  if (!modal || !Array.isArray(list) || !list.length) return;
  activeLightboxPhotos = list;
  showLightboxPhotoAt(startIndex);
  modal.hidden = false;
}

function closePhotoLightbox() {
  const modal = document.getElementById("photoLightbox");
  const img = document.getElementById("photoLightboxImg");
  if (modal) modal.hidden = true;
  if (img) img.removeAttribute("src");
}

function initPhotosShowcase() {
  document.getElementById("photoSearch")?.addEventListener("input", () => {
    photosLimit = PHOTOS_PAGE_SIZE;
    renderPhotosGallery();
  });

  document.getElementById("photoFilters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-photo-category]");
    if (!btn) return;
    currentPhotoCategory = btn.dataset.photoCategory || "All";
    document.querySelectorAll("#photoFilters .filter").forEach((b) => {
      b.classList.toggle("active", b === btn);
    });
    photosLimit = PHOTOS_PAGE_SIZE;
    renderPhotosGallery();
  });

  document.getElementById("loadMorePhotosBtn")?.addEventListener("click", () => {
    photosLimit += PHOTOS_PAGE_SIZE;
    renderPhotosGallery();
  });

  document.getElementById("photosGrid")?.addEventListener("click", (e) => {
    const card = e.target.closest(".photo-card[data-photo-idx]");
    if (!card) return;
    const filtered = getFilteredPhotosList();
    const idx = Number(card.dataset.photoIdx);
    openPhotoLightbox(filtered, Number.isInteger(idx) ? idx : 0);
  });

  document.getElementById("photoLightboxClose")?.addEventListener("click", closePhotoLightbox);
  document.getElementById("photoLightboxPrev")?.addEventListener("click", () => {
    showLightboxPhotoAt(activeLightboxIndex - 1);
  });
  document.getElementById("photoLightboxNext")?.addEventListener("click", () => {
    showLightboxPhotoAt(activeLightboxIndex + 1);
  });
  document.getElementById("photoLightbox")?.addEventListener("click", (e) => {
    if (e.target.id === "photoLightbox") {
      closePhotoLightbox();
    }
  });

  document.addEventListener("keydown", (e) => {
    const modal = document.getElementById("photoLightbox");
    if (!modal || modal.hidden) return;
    if (e.key === "Escape") closePhotoLightbox();
    else if (e.key === "ArrowLeft") showLightboxPhotoAt(activeLightboxIndex - 1);
    else if (e.key === "ArrowRight") showLightboxPhotoAt(activeLightboxIndex + 1);
  });
}

function formatByteSizeShort(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

async function compressImageFileForUpload(file, options = {}) {
  if (!file || !String(file.type || "").startsWith("image/")) {
    throw new Error("Please select an image file (JPG, PNG, or WebP).");
  }
  const maxDimension = Number(options.maxDimension) || 1600;
  let bitmap = null;
  let fallbackImg = null;
  let objectUrl = "";

  try {
    if (typeof window.createImageBitmap === "function") {
      bitmap = await window.createImageBitmap(file);
    }
  } catch {
    bitmap = null;
  }

  let srcW = bitmap ? bitmap.width : 0;
  let srcH = bitmap ? bitmap.height : 0;

  if (!bitmap) {
    objectUrl = URL.createObjectURL(file);
    fallbackImg = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Could not read this image file."));
      img.src = objectUrl;
    });
    srcW = fallbackImg.naturalWidth || fallbackImg.width || 1;
    srcH = fallbackImg.naturalHeight || fallbackImg.height || 1;
  }

  const scale = Math.min(1, maxDimension / Math.max(srcW, srcH, 1));
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    if (bitmap && typeof bitmap.close === "function") bitmap.close();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    throw new Error("Device canvas is unavailable.");
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap || fallbackImg, 0, 0, outW, outH);

  if (bitmap && typeof bitmap.close === "function") bitmap.close();
  if (objectUrl) URL.revokeObjectURL(objectUrl);

  const encodeTarget = (canvasEl, maxBase64Chars = 480000) => {
    let mime = "image/webp";
    let url = "";
    try {
      url = canvasEl.toDataURL("image/webp", 0.8);
    } catch {}
    if (!url || !url.startsWith("data:image/webp")) {
      mime = "image/jpeg";
      url = canvasEl.toDataURL("image/jpeg", 0.8);
    }
    const qualities = [0.78, 0.68, 0.56, 0.46];
    let qIdx = 0;
    while (url.length > maxBase64Chars && qIdx < qualities.length) {
      url = canvasEl.toDataURL(mime, qualities[qIdx++]);
    }
    return { mimeType: mime, dataUrl: url };
  };

  let { mimeType, dataUrl } = encodeTarget(canvas, 480000);
  if (dataUrl.length > 520000 && Math.max(outW, outH) > 960) {
    const scale2 = 960 / Math.max(outW, outH);
    const w2 = Math.max(1, Math.round(outW * scale2));
    const h2 = Math.max(1, Math.round(outH * scale2));
    const c2 = document.createElement("canvas");
    c2.width = w2;
    c2.height = h2;
    const ctx2 = c2.getContext("2d");
    if (ctx2) {
      ctx2.imageSmoothingEnabled = true;
      ctx2.imageSmoothingQuality = "high";
      ctx2.drawImage(canvas, 0, 0, w2, h2);
      const retry = encodeTarget(c2, 480000);
      mimeType = retry.mimeType;
      dataUrl = retry.dataUrl;
    }
  }

  const base64Data = dataUrl.split(",")[1] || "";
  const compressedBytes = Math.round((base64Data.length * 3) / 4);
  return {
    mimeType,
    base64Data,
    dataUrl,
    width: outW,
    height: outH,
    originalBytes: file.size || compressedBytes,
    compressedBytes,
    formatLabel: mimeType === "image/webp" ? "WebP" : "JPEG"
  };
}


/* ==========================================
   CATEGORY FILTERS (VIDEOS & PLAYLISTS)
========================================== */

function renderCategories() {
  const filters = document.getElementById("filters");
  if (!filters) return;

  const videos = (libraryData?.videos || []).filter(item =>
    isVisible(item) && validVideo(item)
  );

  const categories = [
    ...new Set(
      videos
        .map(video => String(video.Category || "").trim())
        .filter(Boolean)
    )
  ];

  currentCategory = "All";
  filters.innerHTML = "";

  const allButton = document.createElement("button");
  allButton.className = "filter active";
  allButton.type = "button";
  allButton.textContent = t("filterAll");
  allButton.dataset.category = "All";
  filters.appendChild(allButton);

  categories.forEach(category => {
    const button = document.createElement("button");
    button.className = "filter";
    button.type = "button";
    button.textContent = category;
    button.dataset.category = category;
    filters.appendChild(button);
  });
}

function renderPlaylistCategories() {
  const filters = document.getElementById("playlistFilters");
  if (!filters) return;

  const playlists = (libraryData?.playlists || []).filter(item =>
    isVisible(item) && validPlaylist(item)
  );

  const categories = [
    ...new Set(
      playlists
        .map(item => String(item.Category || "").trim())
        .filter(Boolean)
    )
  ];

  currentPlaylistCategory = "All";
  if (categories.length <= 1) {
    filters.hidden = true;
    filters.innerHTML = "";
    return;
  }

  filters.hidden = false;
  filters.innerHTML = "";

  const allButton = document.createElement("button");
  allButton.className = "filter active";
  allButton.type = "button";
  allButton.textContent = t("filterAll");
  allButton.dataset.category = "All";
  filters.appendChild(allButton);

  categories.forEach(category => {
    const button = document.createElement("button");
    button.className = "filter";
    button.type = "button";
    button.textContent = category;
    button.dataset.category = category;
    filters.appendChild(button);
  });
}

function setLibraryCategory(category, button) {
  activeSectionFilterId = "";
  currentCategory = category;
  videosLimit = VIDEOS_PAGE_SIZE;

  document.querySelectorAll("#filters .filter").forEach(item => {
    item.classList.remove("active");
  });

  if (button) button.classList.add("active");
  renderVideos(libraryData?.videos || []);
}

const filterContainer = document.getElementById("filters");
if (filterContainer) {
  filterContainer.addEventListener("click", function(event) {
    const button = event.target.closest(".filter");
    if (!button) return;
    setLibraryCategory(button.dataset.category || "All", button);
  });
}

const playlistFilterContainer = document.getElementById("playlistFilters");
if (playlistFilterContainer) {
  playlistFilterContainer.addEventListener("click", function(event) {
    const button = event.target.closest(".filter");
    if (!button) return;

    currentPlaylistCategory = button.dataset.category || "All";
    playlistsLimit = PLAYLISTS_PAGE_SIZE;
    playlistFilterContainer.querySelectorAll(".filter").forEach(item => item.classList.remove("active"));
    button.classList.add("active");
    renderPlaylists(libraryData?.playlists || []);
  });
}


/* ==========================================
   SORT HELPER
========================================== */

function sortLibraryEntries(entries, sortBy) {
  const list = [...entries];

  if (sortBy === "newest") {
    list.sort((a, b) => {
      const timeA = extractDateInfo(a.item).timestamp ?? a.index;
      const timeB = extractDateInfo(b.item).timestamp ?? b.index;
      return timeB - timeA;
    });
  } else if (sortBy === "oldest") {
    list.sort((a, b) => {
      const timeA = extractDateInfo(a.item).timestamp ?? a.index;
      const timeB = extractDateInfo(b.item).timestamp ?? b.index;
      return timeA - timeB;
    });
  } else if (sortBy === "title") {
    list.sort((a, b) =>
      String(a.item.Title || "").localeCompare(String(b.item.Title || ""))
    );
  }

  return list;
}


/* ==========================================
   VIDEOS TAB - ADVANCED SEARCH, FILTER, SORT & PAGINATION
========================================== */

function matchesSearchQuery(item, query) {
  if (!query) return true;
  const searchable = [
    item.Title,
    getPreacher(item),
    getDescription(item),
    item.Category,
    item.Tags
  ]
    .map(v => String(v || "").toLowerCase())
    .join(" ");
  return searchable.includes(query);
}

function renderVideos(videos, { append = false } = {}) {
  const grid = document.getElementById("videoGrid");
  const empty = document.getElementById("noVideos");
  const loadMoreWrap = document.getElementById("loadMoreVideosWrap");
  const loadMoreBtn = document.getElementById("loadMoreVideosBtn");
  const secBanner = document.getElementById("activeSectionFilterBanner");
  const secBannerText = document.getElementById("activeSectionFilterText");
  if (!grid) return;

  const query = (document.getElementById("search")?.value || "").trim().toLowerCase();
  const sortBy = document.getElementById("videoSort")?.value || "default";

  let baseList = null;
  const activeSec = activeSectionFilterId
    ? (libraryData?.sections || []).find(s => String(s.ID || "") === activeSectionFilterId)
    : null;

  if (activeSec) {
    baseList = resolveSectionVideos(activeSec, videos).map(({ item, idx }) => ({ item, index: idx }));
    if (secBanner && secBannerText) {
      secBannerText.innerHTML = `Section: <strong>${escapeHTML(activeSec.Title)}</strong> · ${baseList.length} video${baseList.length === 1 ? "" : "s"}`;
      secBanner.hidden = false;
    }
  } else {
    activeSectionFilterId = "";
    if (secBanner) secBanner.hidden = true;
    baseList = videos.map((item, index) => ({ item, index }));
  }

  const filtered = baseList.filter(({ item }) => {
    const category = String(item.Category || "").trim();
    const matchesCategory =
      currentCategory === "All" || category === currentCategory;

    return (
      isVisible(item) &&
      validVideo(item) &&
      matchesSearchQuery(item, query) &&
      matchesCategory
    );
  });

  const sorted = sortLibraryEntries(filtered, sortBy);
  const startIndex = append ? Math.min(renderedVideosCount, sorted.length) : 0;
  const nextCount = Math.min(videosLimit, sorted.length);
  const batchHtml = sorted
    .slice(startIndex, nextCount)
    .map(({ item, index }) => createVideoCard(item, index))
    .join("");

  if (append && startIndex > 0) {
    if (batchHtml) grid.insertAdjacentHTML("beforeend", batchHtml);
  } else {
    grid.innerHTML = batchHtml;
  }
  renderedVideosCount = nextCount;

  const remaining = sorted.length - nextCount;
  if (loadMoreWrap && loadMoreBtn) {
    loadMoreWrap.hidden = remaining <= 0;
    if (remaining > 0) {
      loadMoreBtn.textContent = t("loadMoreVideosRemaining", { n: remaining });
    }
  }

  if (empty) {
    empty.hidden = sorted.length !== 0;
  }

  markAlreadyLoadedThumbs();
}

document.getElementById("clearSectionFilterBtn")?.addEventListener("click", () => {
  activeSectionFilterId = "";
  videosLimit = VIDEOS_PAGE_SIZE;
  renderVideos(libraryData?.videos || []);
});


/* ==========================================
   PLAYLISTS TAB - ADVANCED SEARCH, SORT & PAGINATION
========================================== */

function renderPlaylists(playlists, { append = false } = {}) {
  const grid = document.getElementById("playlistGrid");
  const empty = document.getElementById("noPlaylists");
  const loadMoreWrap = document.getElementById("loadMorePlaylistsWrap");
  const loadMoreBtn = document.getElementById("loadMorePlaylistsBtn");
  if (!grid) return;

  const query = (document.getElementById("playlistSearch")?.value || "").trim().toLowerCase();
  const sortBy = document.getElementById("playlistSort")?.value || "default";

  const visible = playlists
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => {
      const category = String(item.Category || "").trim();
      const matchesCategory =
        currentPlaylistCategory === "All" || category === currentPlaylistCategory;

      return (
        isVisible(item) &&
        validPlaylist(item) &&
        matchesSearchQuery(item, query) &&
        matchesCategory
      );
    });

  const sorted = sortLibraryEntries(visible, sortBy);
  const startIndex = append ? Math.min(renderedPlaylistsCount, sorted.length) : 0;
  const nextCount = Math.min(playlistsLimit, sorted.length);
  const batchHtml = sorted
    .slice(startIndex, nextCount)
    .map(({ item, index }) => createPlaylistCard(item, index))
    .join("");

  if (append && startIndex > 0) {
    if (batchHtml) grid.insertAdjacentHTML("beforeend", batchHtml);
  } else {
    grid.innerHTML = batchHtml;
  }
  renderedPlaylistsCount = nextCount;

  const remaining = sorted.length - nextCount;
  if (loadMoreWrap && loadMoreBtn) {
    loadMoreWrap.hidden = remaining <= 0;
    if (remaining > 0) {
      loadMoreBtn.textContent = t("loadMorePlaylistsRemaining", { n: remaining });
    }
  }

  if (empty) {
    empty.hidden = sorted.length !== 0;
  }

  markAlreadyLoadedThumbs();
}


/* ==========================================
   CLIENT-SIDE SEARCH & PAGINATION TRIGGERS
========================================== */

let videoSearchDebounceTimer = null;
let playlistSearchDebounceTimer = null;

function filterVideos() {
  videosLimit = VIDEOS_PAGE_SIZE;
  clearTimeout(videoSearchDebounceTimer);
  videoSearchDebounceTimer = setTimeout(() => {
    if (libraryData) {
      renderVideos(libraryData.videos || []);
    }
  }, 110);
}

function filterPlaylists() {
  playlistsLimit = PLAYLISTS_PAGE_SIZE;
  clearTimeout(playlistSearchDebounceTimer);
  playlistSearchDebounceTimer = setTimeout(() => {
    if (libraryData) {
      renderPlaylists(libraryData.playlists || []);
    }
  }, 110);
}

function initLoadMoreControls() {
  document.getElementById("loadMoreVideosBtn")?.addEventListener("click", () => {
    videosLimit += VIDEOS_PAGE_SIZE;
    if (libraryData) {
      renderVideos(libraryData.videos || [], { append: true });
    }
  });

  document.getElementById("loadMorePlaylistsBtn")?.addEventListener("click", () => {
    playlistsLimit += PLAYLISTS_PAGE_SIZE;
    if (libraryData) {
      renderPlaylists(libraryData.playlists || [], { append: true });
    }
  });
}


/* ==========================================
   SMART PWA INSTALL PROMPT
========================================== */

function isAppInstalled() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true
  );
}

function isIOSDevice() {
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent || "");
}

function wasInstallDismissedRecently() {
  try {
    const raw = localStorage.getItem(INSTALL_DISMISS_KEY);
    if (!raw) return false;
    const timestamp = Number(raw);
    if (!Number.isFinite(timestamp)) return false;
    return Date.now() - timestamp < INSTALL_DISMISS_COOLDOWN_MS;
  } catch {
    return false;
  }
}

function dismissInstallBanner() {
  const banner = document.getElementById("pwaInstallBanner");
  if (banner) banner.hidden = true;

  try {
    localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now()));
  } catch {}
}

function openInstallGuideModal() {
  const modal = document.getElementById("installGuideModal");
  const body = document.getElementById("installGuideBody");
  if (!modal || !body) return;

  body.innerHTML = isIOSDevice()
    ? t("installGuideIosHtml")
    : t("installGuideOtherHtml");

  modal.hidden = false;
}

function closeInstallGuideModal() {
  const modal = document.getElementById("installGuideModal");
  if (modal) modal.hidden = true;
}

async function triggerInstallFlow() {
  if (isAppInstalled()) {
    syncInstallUI();
    return;
  }

  if (deferredInstallPrompt) {
    try {
      await deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;

      if (choice && choice.outcome === "accepted") {
        const banner = document.getElementById("pwaInstallBanner");
        if (banner) banner.hidden = true;
        showToast(t("installingToast"));
      } else {
        dismissInstallBanner();
      }
      syncInstallUI();
      return;
    } catch {
      deferredInstallPrompt = null;
    }
  }

  openInstallGuideModal();
}

function syncInstallUI() {
  // Install App option intentionally removed across the app
  const banner = document.getElementById("pwaInstallBanner");
  if (banner) banner.hidden = true;
}

function initPWAInstallPrompt() {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    syncInstallUI();
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    syncInstallUI();
    showToast(t("installedToast"));
  });

  const displayModeQuery = window.matchMedia("(display-mode: standalone)");
  if (displayModeQuery && typeof displayModeQuery.addEventListener === "function") {
    displayModeQuery.addEventListener("change", syncInstallUI);
  }

  document.getElementById("aboutInstallBtn")?.addEventListener("click", triggerInstallFlow);
  document.getElementById("settingsInstallBtn")?.addEventListener("click", triggerInstallFlow);
  document.getElementById("pwaBannerInstallBtn")?.addEventListener("click", triggerInstallFlow);
  document.getElementById("pwaBannerDismissBtn")?.addEventListener("click", dismissInstallBanner);
  document.getElementById("closeInstallGuideBtn")?.addEventListener("click", closeInstallGuideModal);

  document.getElementById("installGuideModal")?.addEventListener("click", (event) => {
    if (event.target.id === "installGuideModal") {
      closeInstallGuideModal();
    }
  });

  syncInstallUI();
}


/* ==========================================
   ALREADY WATCHED TRACKING & IN-APP PLAYER
========================================== */

let activePlayerKey = "";

function extractYouTubeListIdFromUrl(url) {
  try {
    const parsed = new URL(url);
    return (parsed.searchParams.get("list") || "").trim();
  } catch {
    return "";
  }
}

function extractAnyYouTubeVideoId(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "youtu.be" || parsed.hostname === "www.youtu.be") {
      const seg = parsed.pathname.replace(/^\/+/, "").split("/")[0] || "";
      return /^[A-Za-z0-9_-]{11}$/.test(seg) ? seg : "";
    }
    const vParam = (parsed.searchParams.get("v") || "").trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(vParam)) return vParam;

    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length >= 2 && ["shorts", "live", "embed", "v"].includes(parts[0])) {
      return /^[A-Za-z0-9_-]{11}$/.test(parts[1]) ? parts[1] : "";
    }
  } catch {}
  return "";
}

function deriveWatchedKey({ key = "", url = "", type = "video", videoId = "" } = {}) {
  if (key) return key;
  const safeUrl = safeYouTubeURL(url);
  if (type === "playlist") {
    const listId = extractYouTubeListIdFromUrl(safeUrl);
    return listId ? `playlist:${listId}` : (safeUrl ? `playlist:${safeUrl}` : "");
  }
  const id = /^[A-Za-z0-9_-]{11}$/.test(videoId) ? videoId : extractAnyYouTubeVideoId(safeUrl);
  return id ? `video:${id}` : "";
}

function getWatchedSet() {
  try {
    const raw = JSON.parse(localStorage.getItem(WATCHED_KEY) || "[]");
    if (!Array.isArray(raw)) return new Set();
    return new Set(raw.filter(item => typeof item === "string" && item));
  } catch {
    return new Set();
  }
}

function saveWatchedSet(watchedSet) {
  try {
    localStorage.setItem(WATCHED_KEY, JSON.stringify([...watchedSet]));
  } catch (error) {
    console.warn("Watched storage is unavailable:", error);
  }
}

function seedWatchedFromHistory() {
  if (typeof getHistory !== "function") return;
  const history = getHistory();
  if (!history.length) return;

  const watched = getWatchedSet();
  let changed = false;
  history.forEach((item) => {
    const key = deriveWatchedKey({ url: item?.url || "", type: "video" });
    if (key && !watched.has(key)) {
      watched.add(key);
      changed = true;
    }
  });
  if (changed) saveWatchedSet(watched);
}

function isWatched(key) {
  if (!key) return false;
  return getWatchedSet().has(key);
}

function markWatched(key) {
  if (!key) return;
  const watched = getWatchedSet();
  if (!watched.has(key)) {
    watched.add(key);
    saveWatchedSet(watched);
  }
  syncWatchedBadges();
  syncPlayerWatchedButton();
  updateSettingsStorageSummary();
}

function toggleWatched(key) {
  if (!key) return false;
  const watched = getWatchedSet();
  let nowWatched = false;
  if (watched.has(key)) {
    watched.delete(key);
    nowWatched = false;
  } else {
    watched.add(key);
    nowWatched = true;
  }
  saveWatchedSet(watched);
  syncWatchedBadges();
  syncPlayerWatchedButton();
  updateSettingsStorageSummary();
  return nowWatched;
}

function syncWatchedBadges() {
  const showBadges = getBoolSetting(SHOW_BADGES_KEY, true);
  const watched = getWatchedSet();
  document.querySelectorAll("[data-watched-badge]").forEach((badge) => {
    const key = badge.dataset.watchedBadge || "";
    const active = showBadges && Boolean(key && watched.has(key));
    badge.hidden = !active;
    const label = badge.querySelector('[data-i18n="watchedBadge"]');
    if (label) label.textContent = t("watchedBadge");
  });
}

function syncPlayerWatchedButton() {
  const watchBtn = document.getElementById("watchPageWatchedBtn");
  if (watchBtn) {
    if (!activePlayerKey) {
      watchBtn.hidden = true;
    } else {
      watchBtn.hidden = false;
      const active = isWatched(activePlayerKey);
      watchBtn.classList.toggle("active", active);
      watchBtn.setAttribute("aria-pressed", active ? "true" : "false");
      watchBtn.textContent = active ? t("playerWatchedActiveBtn") : t("playerMarkWatchedBtn");
    }
  }

  const legacyBtn = document.getElementById("videoPlayerWatchedBtn");
  if (legacyBtn) {
    if (!activePlayerKey) {
      legacyBtn.hidden = true;
    } else {
      legacyBtn.hidden = false;
      const active = isWatched(activePlayerKey);
      legacyBtn.classList.toggle("active", active);
      legacyBtn.setAttribute("aria-pressed", active ? "true" : "false");
      legacyBtn.textContent = active ? t("playerWatchedActiveBtn") : t("playerMarkWatchedBtn");
    }
  }
}

function renderRelatedVideos(currentKey, category = "", preacher = "") {
  const grid = document.getElementById("relatedVideosGrid");
  if (!grid) return;
  if (!libraryData || !Array.isArray(libraryData.videos) || !libraryData.videos.length) {
    grid.innerHTML = `<p class="empty">${escapeHTML(t("noVideosAvailable"))}</p>`;
    return;
  }

  const allVideos = libraryData.videos.filter(v => isVisible(v) && validVideo(v));
  const scored = [];

  allVideos.forEach((v, idx) => {
    const record = buildVideoRecord(v, idx);
    if (!record || record.key === currentKey) return;
    let score = 0;
    if (category && record.category && record.category.toLowerCase() === category.toLowerCase()) {
      score += 5;
    }
    if (preacher && record.preacher && record.preacher.toLowerCase() === preacher.toLowerCase()) {
      score += 7;
    }
    scored.push({ raw: v, record, score, timestamp: record.dateTimestamp ?? idx });
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.timestamp - a.timestamp;
  });

  // Display up to 10-12 related videos fast
  const related = scored.slice(0, 10);
  if (!related.length) {
    grid.innerHTML = `<p class="empty">${escapeHTML(t("noVideosAvailable"))}</p>`;
    return;
  }

  // Pass raw item `item.raw` into createVideoCard
  grid.innerHTML = related
    .map(item => createVideoCard(item.raw, item.record.sourceIndex))
    .join("");

  markAlreadyLoadedThumbs();
}

let activeAudioUrl = "";
let activeEmbedUrl = "";
let activePlayerMeta = null;
let isAudioMode = false;

const clientPlaylistVideosCache = new Map();
let activePlaylistDetailState = null;
let activePlaylistContext = null;
let lastBrowseViewBeforeDetail = "playlists";
let lastMainViewBeforeWatch = "videos";

function updateMediaSessionPosition() {
  if (!("mediaSession" in navigator) || typeof navigator.mediaSession.setPositionState !== "function") return;
  const audio = document.getElementById("sermonAudioElement");
  if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: audio.duration,
      playbackRate: audio.playbackRate || 1,
      position: Math.min(audio.duration, Math.max(0, audio.currentTime || 0))
    });
  } catch {}
}

function updateMediaSessionMetadata() {
  if (!("mediaSession" in navigator) || !activePlayerMeta) return;
  try {
    const artworkList = [{ src: "./app-icon-192.png", sizes: "192x192", type: "image/png" }];
    if (activePlayerMeta.thumb && activePlayerMeta.thumb.startsWith("https://")) {
      artworkList.unshift({ src: activePlayerMeta.thumb, sizes: "480x270", type: "image/jpeg" });
    }
    navigator.mediaSession.metadata = new MediaMetadata({
      title: activePlayerMeta.title || t("orgName"),
      artist: activePlayerMeta.subtitle || t("orgName"),
      album: t("orgName"),
      artwork: artworkList
    });
    const audio = document.getElementById("sermonAudioElement");
    navigator.mediaSession.setActionHandler("play", () => {
      audio?.play().catch(() => {});
    });
    navigator.mediaSession.setActionHandler("pause", () => {
      audio?.pause();
    });
    navigator.mediaSession.setActionHandler("seekbackward", (details) => {
      if (!audio) return;
      const offset = details?.seekOffset || 15;
      audio.currentTime = Math.max(0, audio.currentTime - offset);
      updateMediaSessionPosition();
    });
    navigator.mediaSession.setActionHandler("seekforward", (details) => {
      if (!audio) return;
      const offset = details?.seekOffset || 15;
      const maxTime = Number.isFinite(audio.duration) ? audio.duration : audio.currentTime + offset;
      audio.currentTime = Math.min(maxTime, audio.currentTime + offset);
      updateMediaSessionPosition();
    });
    navigator.mediaSession.setActionHandler("seekto", (details) => {
      if (!audio || typeof details?.seekTime !== "number") return;
      audio.currentTime = Math.max(0, details.seekTime);
      updateMediaSessionPosition();
    });
  } catch {}
}

function syncAudioModeButton() {
  const audioModeBtn = document.getElementById("watchAudioModeBtn");
  const switchVideoBtn = document.getElementById("audioSwitchVideoBtn");
  if (audioModeBtn) {
    audioModeBtn.hidden = !activeAudioUrl;
    audioModeBtn.classList.toggle("active", isAudioMode);
    audioModeBtn.textContent = isAudioMode ? t("watchVideoModeBtn") : t("watchAudioOnlyBtn");
  }
  if (switchVideoBtn) {
    switchVideoBtn.textContent = t("watchVideoModeBtn");
  }
}

function syncMiniPlayerControls() {
  const playBtn = document.getElementById("miniPlayerPlayBtn");
  const subEl = document.getElementById("miniPlayerSub");
  const audio = document.getElementById("sermonAudioElement");

  if (playBtn) {
    playBtn.hidden = !isAudioMode;
    if (isAudioMode && audio) {
      playBtn.textContent = audio.paused ? "▶" : "⏸";
    }
  }
  if (subEl && activePlayerMeta) {
    subEl.textContent = isAudioMode
      ? audio && audio.paused
        ? `${t("audioBadge")} · ${t("ctrlPause")}`
        : `${t("audioBadge")} · ${t("miniPlayerActiveSub")}`
      : activePlayerMeta.subtitle || t("miniPlayerActiveSub");
  }
}

function switchWatchMode(mode) {
  const frameWrap = document.getElementById("watchFrameWrap");
  const frame = document.getElementById("watchPageFrame");
  const audioPanel = document.getElementById("watchAudioPanel");
  const audio = document.getElementById("sermonAudioElement");

  if (mode === "audio" && activeAudioUrl && audioPanel && audio) {
    isAudioMode = true;
    if (frame) frame.src = "about:blank";
    if (frameWrap) frameWrap.hidden = true;
    audioPanel.hidden = false;

    const srcChanged = audio.getAttribute("src") !== activeAudioUrl;
    if (srcChanged) {
      audio.setAttribute("src", activeAudioUrl);
    }

    const saved = getPlaybackProgress(activePlayerKey);
    if (saved && saved.currentTime >= 5 && !saved.completed) {
      pendingResumeKey = activePlayerKey;
      pendingResumeTime = saved.currentTime;
      if (!srcChanged && audio.readyState >= 1) {
        applyPendingAudioResume(audio);
      }
    } else {
      pendingResumeKey = "";
      pendingResumeTime = 0;
    }

    updateMediaSessionMetadata();
    audio.play().catch(() => {});
    syncAudioModeButton();
    syncMiniPlayerControls();
    return;
  }

  if (audio && activePlayerKey && isAudioMode) {
    savePlaybackProgress(activePlayerKey, audio.currentTime, audio.duration, { force: true });
    renderContinueWatching();
    if (typeof renderHistory === "function") renderHistory();
  }

  isAudioMode = false;
  if (audio) {
    try {
      audio.pause();
    } catch {}
    audio.removeAttribute("src");
    audio.load();
  }
  if (audioPanel) audioPanel.hidden = true;
  if (frameWrap) frameWrap.hidden = false;
  if (frame && activeEmbedUrl && frame.src !== activeEmbedUrl) {
    frame.src = activeEmbedUrl;
  }
  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.playbackState = "none";
    } catch {}
  }
  syncAudioModeButton();
  syncMiniPlayerControls();
}

function updateMiniPlayerUI(title, subtitle, thumbSrc) {
  const mini = document.getElementById("floatingMiniPlayer");
  const titleEl = document.getElementById("miniPlayerTitle");
  const subEl = document.getElementById("miniPlayerSub");
  const imgEl = document.getElementById("miniPlayerThumb");

  if (!mini) return;
  if (!activePlayerKey) {
    mini.hidden = true;
    return;
  }

  const activeView = document.querySelector(".view.active")?.id;
  if (activeView === "watch" || activeView === "admin") {
    mini.hidden = true;
    return;
  }

  mini.hidden = false;
  if (titleEl) titleEl.textContent = title || t("orgName");
  if (subEl) subEl.textContent = subtitle || t("miniPlayerActiveSub");
  if (imgEl && thumbSrc) imgEl.src = thumbSrc;
  syncMiniPlayerControls();
}

window.onViewChanged = function(viewName) {
  const mini = document.getElementById("floatingMiniPlayer");
  if (viewName !== "watch" && viewName !== "playlistDetail") {
    lastBrowseViewBeforeDetail = viewName;
  }
  if (viewName !== "watch") {
    lastMainViewBeforeWatch = viewName;
    const frameWrap = document.getElementById("watchFrameWrap");
    if (frameWrap) frameWrap.classList.remove("is-docked");
  }

  // Background listening is always enabled natively when switching tabs
  if (mini) {
    if (viewName === "watch" || viewName === "admin" || !activePlayerKey) {
      mini.hidden = true;
    } else {
      mini.hidden = false;
      syncMiniPlayerControls();
    }
  }
  if (viewName === "admin" && typeof refreshAdminViewOnEnter === "function") {
    refreshAdminViewOnEnter();
  }
  if (viewName === "settings" && typeof syncSettingsView === "function") {
    syncSettingsView();
  }
};

function buildYouTubeEmbedURL(rawUrl, itemType = "video", fallbackId = "") {
  const safeUrl = safeYouTubeURL(rawUrl);
  if (!safeUrl && !/^[A-Za-z0-9_-]{11}$/.test(fallbackId || "")) return "";

  const listId = extractYouTubeListIdFromUrl(safeUrl);
  const videoId =
    extractAnyYouTubeVideoId(safeUrl) ||
    (/^[A-Za-z0-9_-]{11}$/.test(fallbackId || "") ? fallbackId : "");

  const baseControls = "autoplay=1&controls=1&rel=0&playsinline=1&modestbranding=1";

  if (itemType === "playlist" && listId) {
    if (videoId) {
      return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?list=${encodeURIComponent(listId)}&${baseControls}`;
    }
    return `https://www.youtube.com/embed/videoseries?list=${encodeURIComponent(listId)}&${baseControls}`;
  }

  if (videoId) {
    const listQuery = listId ? `&list=${encodeURIComponent(listId)}` : "";
    return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${baseControls}${listQuery}`;
  }

  if (listId) {
    return `https://www.youtube.com/embed/videoseries?list=${encodeURIComponent(listId)}&${baseControls}`;
  }

  return "";
}

function formatPlaylistCountLabel(count) {
  if (count === 1) return t("playlistVideoCountOne");
  return t("playlistVideosCount").replace("{n}", String(count));
}

function syncPlaylistDetailFavButton() {
  const favBtn = document.getElementById("playlistDetailFavBtn");
  if (!favBtn || !activePlaylistDetailState?.record?.key) return;
  const saved = isFavorite(activePlaylistDetailState.record.key);
  favBtn.classList.toggle("active", saved);
  favBtn.setAttribute("aria-pressed", saved ? "true" : "false");
  favBtn.textContent = saved ? t("playlistSavedBtn") : t("playlistSaveBtn");
}

function renderPlaylistTrackRowsHTML(videos, { activeVideoId = "", query = "" } = {}) {
  const normalizedQuery = String(query || "").trim().toLowerCase();
  const showBadges = getBoolSetting(SHOW_BADGES_KEY, true);
  const watchedSet = getWatchedSet();

  const indexed = videos.map((video, idx) => ({ video, idx }));
  const filtered = normalizedQuery
    ? indexed.filter(({ video }) => {
        const hay = `${video.title || ""} ${video.preacher || ""} ${video.channel || ""}`.toLowerCase();
        return hay.includes(normalizedQuery);
      })
    : indexed;

  if (!filtered.length) {
    return `<p class="empty">${escapeHTML(
      normalizedQuery ? t("playlistNoFilterMatches") : t("playlistNoPlayableVideos")
    )}</p>`;
  }

  return `
    <div class="playlist-track-list">
      ${filtered
        .map(({ video, idx }) => {
          const isCurrent = Boolean(activeVideoId && video.videoId === activeVideoId);
          const isItemWatched = showBadges && watchedSet.has(`video:${video.videoId}`);
          const subParts = [
            video.preacher || video.channel || t("orgName"),
            video.audioUrl ? t("audioBadge") : "",
            isItemWatched ? `✓ ${t("watchedBadge")}` : ""
          ].filter(Boolean);
          const durationHTML = video.duration
            ? `<span class="playlist-track-duration">${escapeHTML(video.duration)}</span>`
            : "";

          return `
            <button
              type="button"
              class="playlist-track-row${isCurrent ? " active" : ""}"
              data-playlist-track-index="${idx}"
            >
              <span class="playlist-track-num">${String(idx + 1).padStart(2, "0")}</span>
              <span class="playlist-track-thumb-wrap">
                <img
                  class="playlist-track-thumb"
                  src="${escapeHTML(video.thumbnail || `https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg`)}"
                  alt="${escapeHTML(video.title || "")}"
                  loading="lazy"
                  decoding="async"
                >
                ${durationHTML}
              </span>
              <span class="playlist-track-info">
                <span class="playlist-track-title">${escapeHTML(video.title || "Shalom Tabernacle Video")}</span>
                <span class="playlist-track-sub">${escapeHTML(subParts.join(" · "))}</span>
              </span>
              <span class="playlist-track-play">${escapeHTML(
                isCurrent ? t("playlistNowPlayingBtn") : t("playlistPlayVideoBtn")
              )}</span>
            </button>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderPlaylistDetailTracks() {
  const container = document.getElementById("playlistVideosContainer");
  const filterInput = document.getElementById("playlistVideoFilterInput");
  if (!container || !activePlaylistDetailState) return;

  const videos = activePlaylistDetailState.videos || [];
  if (!videos.length) {
    container.innerHTML = `<p class="empty">${escapeHTML(t("playlistNoPlayableVideos"))}</p>`;
    return;
  }

  const activeVid =
    activePlaylistContext?.playlistId === activePlaylistDetailState.playlistId
      ? activePlaylistContext.videos?.[activePlaylistContext.currentIndex]?.videoId || ""
      : "";

  container.innerHTML = renderPlaylistTrackRowsHTML(videos, {
    activeVideoId: activeVid,
    query: filterInput?.value || ""
  });
}

function renderWatchPlaylistQueue() {
  const section = document.getElementById("watchPlaylistQueueSection");
  const titleEl = document.getElementById("watchQueueTitle");
  const subEl = document.getElementById("watchQueueSub");
  const listEl = document.getElementById("watchPlaylistQueueList");
  const prevBtn = document.getElementById("watchPlaylistPrevBtn");
  const nextBtn = document.getElementById("watchPlaylistNextBtn");

  if (!section || !listEl) return;

  if (!activePlaylistContext || !Array.isArray(activePlaylistContext.videos) || !activePlaylistContext.videos.length) {
    section.hidden = true;
    listEl.innerHTML = "";
    return;
  }

  const total = activePlaylistContext.videos.length;
  const currentIdx = Math.min(Math.max(0, activePlaylistContext.currentIndex || 0), total - 1);
  const currentVideo = activePlaylistContext.videos[currentIdx];

  section.hidden = false;
  if (titleEl) titleEl.textContent = activePlaylistContext.title || t("playlistTag");
  if (subEl) {
    subEl.textContent = t("playlistQueuePosition")
      .replace("{current}", String(currentIdx + 1))
      .replace("{total}", String(total));
  }
  if (prevBtn) prevBtn.disabled = currentIdx <= 0;
  if (nextBtn) nextBtn.disabled = currentIdx >= total - 1;

  listEl.innerHTML = renderPlaylistTrackRowsHTML(activePlaylistContext.videos, {
    activeVideoId: currentVideo?.videoId || ""
  });

  const activeRow = listEl.querySelector(".playlist-track-row.active");
  if (activeRow) {
    activeRow.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}

function playPlaylistVideoAt(playlistState, index) {
  if (!playlistState || !Array.isArray(playlistState.videos) || !playlistState.videos.length) {
    return false;
  }
  const safeIndex = Math.min(Math.max(0, Number(index) || 0), playlistState.videos.length - 1);
  const chosen = playlistState.videos[safeIndex];
  if (!chosen || !chosen.videoId) return false;

  activePlaylistContext = {
    playlistId: playlistState.playlistId,
    record: playlistState.record,
    title: playlistState.record?.title || playlistState.title || t("playlistTag"),
    videos: playlistState.videos,
    currentIndex: safeIndex
  };

  const watchKey = `video:${chosen.videoId}`;
  const subtitleParts = [
    playlistState.record?.title || "",
    chosen.preacher || chosen.channel || t("orgName"),
    chosen.duration || ""
  ].filter(Boolean);

  const opened = openVideoPlayer({
    key: watchKey,
    title: chosen.title,
    subtitle: subtitleParts.join(" · "),
    url: chosen.url,
    type: "video",
    videoId: chosen.videoId,
    thumbnail: chosen.thumbnail,
    audioUrl: chosen.audioUrl || "",
    keepPlaylistContext: true
  });

  if (opened) {
    if (
      getBoolSetting(TRACK_HISTORY_KEY, true) &&
      typeof addToHistory === "function" &&
      chosen.url
    ) {
      addToHistory({
        title: chosen.title,
        thumbnail: chosen.thumbnail || "./logo.png",
        url: chosen.url
      });
    }
    if (typeof updateSettingsStorageSummary === "function") {
      updateSettingsStorageSummary();
    }
    renderWatchPlaylistQueue();
    renderPlaylistDetailTracks();
  }
  return opened;
}

async function openPlaylistView(record) {
  if (!record || !record.url) return false;
  const listId = extractYouTubeListIdFromUrl(record.url) || record.id || "";
  if (!listId) {
    return openVideoPlayer({
      key: record.key,
      title: record.title,
      subtitle: record.subtitle,
      url: record.url,
      type: "playlist",
      videoId: record.firstVideoId || "",
      thumbnail: record.thumbnail || ""
    });
  }

  const coverEl = document.getElementById("playlistDetailCover");
  const titleEl = document.getElementById("playlistDetailTitle");
  const metaEl = document.getElementById("playlistDetailMeta");
  const descEl = document.getElementById("playlistDetailDesc");
  const ytLink = document.getElementById("playlistDetailYoutubeLink");
  const playAllBtn = document.getElementById("playlistPlayAllBtn");
  const filterWrap = document.getElementById("playlistVideoFilterWrap");
  const filterInput = document.getElementById("playlistVideoFilterInput");
  const noticeEl = document.getElementById("playlistDetailNotice");
  const container = document.getElementById("playlistVideosContainer");

  const initialState = {
    playlistId: listId,
    record,
    title: record.title || t("playlistTag"),
    videos: []
  };
  activePlaylistDetailState = initialState;

  if (coverEl) {
    coverEl.src = record.thumbnail || "./logo.png";
    coverEl.alt = record.title || "Playlist cover";
  }
  if (titleEl) titleEl.textContent = record.title || t("playlistTag");
  if (metaEl) metaEl.textContent = record.subtitle || t("playlistCollectionSub");
  if (descEl) {
    if (record.description) {
      descEl.textContent = record.description;
      descEl.hidden = false;
    } else {
      descEl.textContent = "";
      descEl.hidden = true;
    }
  }
  if (ytLink) ytLink.href = record.url;
  if (filterInput) filterInput.value = "";
  if (filterWrap) filterWrap.hidden = true;
  if (noticeEl) {
    noticeEl.textContent = "";
    noticeEl.hidden = true;
  }
  if (playAllBtn) playAllBtn.disabled = false;
  syncPlaylistDetailFavButton();

  if (container) {
    container.setAttribute("aria-busy", "true");
    container.setAttribute("aria-label", t("playlistLoadingVideos"));
    container.innerHTML = buildSkeletonCardsHtml(4);
  }

  if (typeof showView === "function") {
    showView("playlistDetail");
  }

  let data = clientPlaylistVideosCache.get(listId);
  if (!data) {
    try {
      const res = window.shalomAuth && typeof window.shalomAuth.fetch === "function"
        ? await window.shalomAuth.fetch(`./api/playlist-videos?list=${encodeURIComponent(listId)}`)
        : await fetch(`./api/playlist-videos?list=${encodeURIComponent(listId)}`);
      const json = await res.json().catch(() => null);
      if (res.ok && json && json.success) {
        data = {
          playlistId: listId,
          title: json.title || record.title,
          notice: json.notice || "",
          videos: Array.isArray(json.videos) ? json.videos : []
        };
        clientPlaylistVideosCache.set(listId, data);
      }
    } catch {}
  }

  // Guard against stale async completion if user switched to another playlist
  if (!activePlaylistDetailState || activePlaylistDetailState.playlistId !== listId) {
    return true;
  }

  const videos = data?.videos || [];
  activePlaylistDetailState.videos = videos;

  if (coverEl && (!record.thumbnail || record.thumbnail === "./logo.png") && videos[0]?.thumbnail) {
    coverEl.src = videos[0].thumbnail;
  }

  if (metaEl) {
    const metaParts = [
      formatPlaylistCountLabel(videos.length),
      record.preacher ? `${t("orgName")} · ${record.preacher}` : (record.subtitle || t("playlistCollectionSub")),
      record.dateLabel || ""
    ].filter(Boolean);
    metaEl.textContent = metaParts.join(" · ");
  }

  if (noticeEl) {
    if (data?.notice) {
      noticeEl.textContent = data.notice;
      noticeEl.hidden = false;
    } else {
      noticeEl.hidden = true;
    }
  }

  if (filterWrap) {
    filterWrap.hidden = videos.length <= 5;
  }

  if (playAllBtn) {
    playAllBtn.disabled = !videos.length && !record.firstVideoId;
  }

  if (container) {
    container.removeAttribute("aria-busy");
    container.removeAttribute("aria-label");
  }
  renderPlaylistDetailTracks();
  return true;
}

function initWatchPageNavigation() {
  const backBtn = document.getElementById("watchPageBackBtn");
  if (backBtn) {
    backBtn.addEventListener("click", () => {
      if (typeof showView === "function") {
        if (activePlaylistContext && activePlaylistDetailState?.playlistId === activePlaylistContext.playlistId) {
          showView("playlistDetail");
        } else {
          showView(lastMainViewBeforeWatch || "videos");
        }
      }
    });
  }

  const plBackBtn = document.getElementById("playlistDetailBackBtn");
  if (plBackBtn) {
    plBackBtn.addEventListener("click", () => {
      if (typeof showView === "function") {
        showView(lastBrowseViewBeforeDetail || "playlists");
      }
    });
  }

  const playAllBtn = document.getElementById("playlistPlayAllBtn");
  if (playAllBtn) {
    playAllBtn.addEventListener("click", () => {
      if (!activePlaylistDetailState) return;
      if (activePlaylistDetailState.videos?.length) {
        playPlaylistVideoAt(activePlaylistDetailState, 0);
      } else if (activePlaylistDetailState.record) {
        openVideoPlayer({
          key: activePlaylistDetailState.record.key,
          title: activePlaylistDetailState.record.title,
          subtitle: activePlaylistDetailState.record.subtitle,
          url: activePlaylistDetailState.record.url,
          type: "playlist",
          videoId: activePlaylistDetailState.record.firstVideoId || "",
          thumbnail: activePlaylistDetailState.record.thumbnail || ""
        });
      }
    });
  }

  const plFavBtn = document.getElementById("playlistDetailFavBtn");
  if (plFavBtn) {
    plFavBtn.addEventListener("click", () => {
      if (!activePlaylistDetailState?.record?.key) return;
      toggleFavoriteByKey(activePlaylistDetailState.record.key);
      syncPlaylistDetailFavButton();
    });
  }

  const plFilterInput = document.getElementById("playlistVideoFilterInput");
  if (plFilterInput) {
    plFilterInput.addEventListener("input", () => {
      renderPlaylistDetailTracks();
    });
  }

  const plVideosContainer = document.getElementById("playlistVideosContainer");
  if (plVideosContainer) {
    plVideosContainer.addEventListener("click", (event) => {
      const row = event.target.closest(".playlist-track-row[data-playlist-track-index]");
      if (!row || !activePlaylistDetailState) return;
      const idx = Number(row.dataset.playlistTrackIndex);
      playPlaylistVideoAt(activePlaylistDetailState, idx);
    });
  }

  const queueList = document.getElementById("watchPlaylistQueueList");
  if (queueList) {
    queueList.addEventListener("click", (event) => {
      const row = event.target.closest(".playlist-track-row[data-playlist-track-index]");
      if (!row || !activePlaylistContext) return;
      const idx = Number(row.dataset.playlistTrackIndex);
      playPlaylistVideoAt(activePlaylistContext, idx);
    });
  }

  const queuePrevBtn = document.getElementById("watchPlaylistPrevBtn");
  if (queuePrevBtn) {
    queuePrevBtn.addEventListener("click", () => {
      if (!activePlaylistContext) return;
      if (activePlaylistContext.currentIndex > 0) {
        playPlaylistVideoAt(activePlaylistContext, activePlaylistContext.currentIndex - 1);
      }
    });
  }

  const queueNextBtn = document.getElementById("watchPlaylistNextBtn");
  if (queueNextBtn) {
    queueNextBtn.addEventListener("click", () => {
      if (!activePlaylistContext) return;
      if (activePlaylistContext.currentIndex < activePlaylistContext.videos.length - 1) {
        playPlaylistVideoAt(activePlaylistContext, activePlaylistContext.currentIndex + 1);
      }
    });
  }

  const queueAllBtn = document.getElementById("watchPlaylistOpenDetailBtn");
  if (queueAllBtn) {
    queueAllBtn.addEventListener("click", () => {
      if (activePlaylistContext?.record) {
        openPlaylistView(activePlaylistContext.record);
      } else if (typeof showView === "function") {
        showView("playlistDetail");
      }
    });
  }
}

function openVideoPlayer({ key = "", title = "", subtitle = "", url = "", type = "video", videoId = "", thumbnail = "", audioUrl = "", keepPlaylistContext = false, autoResumeAudio = false } = {}) {
  const frame = document.getElementById("watchPageFrame");
  const titleEl = document.getElementById("watchPageTitle");
  const subEl = document.getElementById("watchPageSub");

  const embedUrl = buildYouTubeEmbedURL(url, type, videoId);
  if (!frame || !embedUrl) return false;

  if (!keepPlaylistContext) {
    activePlaylistContext = null;
  }

  const safeExternal = safeYouTubeURL(url) || (videoId ? `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}` : "");
  activePlayerKey = deriveWatchedKey({ key, url: safeExternal, type, videoId });
  pendingResumeToastShownFor = "";

  const record = libraryItemMap.get(activePlayerKey);
  const resolvedAudio = safeAudioURL(audioUrl || record?.audioUrl || "");
  const resolvedThumb = thumbnail || record?.thumbnail || "./logo.png";

  activeEmbedUrl = embedUrl;
  const frameWrap = document.getElementById("watchFrameWrap");
  if (frameWrap) {
    frameWrap.classList.remove("is-docked");
  }
  activeAudioUrl = type === "playlist" ? "" : resolvedAudio;
  activePlayerMeta = {
    title: title || t("orgName"),
    subtitle: subtitle || "",
    thumb: resolvedThumb
  };

  if (titleEl) titleEl.textContent = activePlayerMeta.title;
  if (subEl) {
    if (subtitle) {
      subEl.textContent = subtitle;
      subEl.hidden = false;
    } else {
      subEl.textContent = "";
      subEl.hidden = true;
    }
  }

  if (typeof showView === "function") {
    showView("watch");
  }

  // Screen-off audio auto-starts automatically whenever an audio link is available
  const preferAudio = Boolean(activeAudioUrl);
  switchWatchMode(preferAudio ? "audio" : "video");

  renderWatchPlaylistQueue();
  renderRelatedVideos(activePlayerKey, record?.category || "", record?.preacher || "");

  if (activePlayerKey) {
    markWatched(activePlayerKey);
  }
  syncPlayerWatchedButton();
  updateMiniPlayerUI(title, subtitle, resolvedThumb);
  return true;
}

function closeVideoPlayer() {
  const frame = document.getElementById("watchPageFrame");
  const frameWrap = document.getElementById("watchFrameWrap");
  const audioPanel = document.getElementById("watchAudioPanel");
  const audio = document.getElementById("sermonAudioElement");
  const mini = document.getElementById("floatingMiniPlayer");

  if (audio && activePlayerKey && isAudioMode) {
    savePlaybackProgress(activePlayerKey, audio.currentTime, audio.duration, { force: true });
    renderContinueWatching();
    if (typeof renderHistory === "function") renderHistory();
  }

  if (audio) {
    try {
      audio.pause();
    } catch {}
    audio.removeAttribute("src");
    audio.load();
  }
  if (frameWrap) {
    frameWrap.hidden = false;
    frameWrap.classList.remove("is-docked");
  }
  if (frame) frame.src = "about:blank";
  if (mini) mini.hidden = true;

  activePlayerKey = "";
  activeAudioUrl = "";
  activeEmbedUrl = "";
  activePlayerMeta = null;
  activePlaylistContext = null;
  isAudioMode = false;
  renderWatchPlaylistQueue();

  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.playbackState = "none";
    } catch {}
  }

  syncAudioModeButton();
  syncMiniPlayerControls();
  syncPlayerWatchedButton();
}


/* ==========================================
   SINGLE DELEGATED CARD & HISTORY HANDLER
   ========================================== */

function initCardAndHistoryInteractions() {
  const watchBtn = document.getElementById("watchPageWatchedBtn");
  const audioModeBtn = document.getElementById("watchAudioModeBtn");
  const switchVideoBtn = document.getElementById("audioSwitchVideoBtn");
  const seekBackBtn = document.getElementById("audioSeekBackBtn");
  const seekFwdBtn = document.getElementById("audioSeekFwdBtn");
  const restartBtn = document.getElementById("audioRestartBtn");
  const audioEl = document.getElementById("sermonAudioElement");
  const miniPlayBtn = document.getElementById("miniPlayerPlayBtn");
  const miniExpand = document.getElementById("miniPlayerExpandBtn");
  const miniTrigger = document.getElementById("miniPlayerExpandTrigger");
  const miniClose = document.getElementById("miniPlayerCloseBtn");

  if (watchBtn) {
    watchBtn.addEventListener("click", () => {
      if (!activePlayerKey) return;
      const nowWatched = toggleWatched(activePlayerKey);
      showToast(nowWatched ? t("markedWatchedToast") : t("unmarkedWatchedToast"));
    });
  }

  if (audioModeBtn) {
    audioModeBtn.addEventListener("click", () => {
      switchWatchMode(isAudioMode ? "video" : "audio");
    });
  }

  if (switchVideoBtn) {
    switchVideoBtn.addEventListener("click", () => {
      switchWatchMode("video");
    });
  }

  if (seekBackBtn && audioEl) {
    seekBackBtn.addEventListener("click", () => {
      audioEl.currentTime = Math.max(0, audioEl.currentTime - 15);
    });
  }

  if (seekFwdBtn && audioEl) {
    seekFwdBtn.addEventListener("click", () => {
      const target = audioEl.currentTime + 15;
      audioEl.currentTime = Number.isFinite(audioEl.duration) ? Math.min(audioEl.duration, target) : target;
    });
  }

  if (restartBtn && audioEl) {
    restartBtn.addEventListener("click", () => {
      pendingResumeKey = "";
      pendingResumeTime = 0;
      clearPlaybackProgress(activePlayerKey);
      audioEl.currentTime = 0;
      updateMediaSessionPosition();
      renderContinueWatching();
      if (typeof renderHistory === "function") renderHistory();
      showToast(t("restartedToast"));
    });
  }

  if (audioEl) {
    audioEl.addEventListener("play", () => {
      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.playbackState = "playing";
        } catch {}
      }
      updateMediaSessionPosition();
      syncMiniPlayerControls();
    });
    audioEl.addEventListener("pause", () => {
      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.playbackState = "paused";
        } catch {}
      }
      if (activePlayerKey && isAudioMode) {
        savePlaybackProgress(activePlayerKey, audioEl.currentTime, audioEl.duration, { force: true });
        renderContinueWatching();
        if (typeof renderHistory === "function") renderHistory();
      }
      updateMediaSessionPosition();
      syncMiniPlayerControls();
    });
    audioEl.addEventListener("loadedmetadata", () => {
      applyPendingAudioResume(audioEl);
      updateMediaSessionPosition();
    });
    audioEl.addEventListener("seeked", () => {
      if (activePlayerKey && isAudioMode && !pendingResumeTime) {
        savePlaybackProgress(activePlayerKey, audioEl.currentTime, audioEl.duration, { force: true });
      }
      updateMediaSessionPosition();
    });
    audioEl.addEventListener("timeupdate", () => {
      if (activePlayerKey && isAudioMode && !audioEl.paused && !pendingResumeTime) {
        savePlaybackProgress(activePlayerKey, audioEl.currentTime, audioEl.duration);
      }
      updateMediaSessionPosition();
    });
    audioEl.addEventListener("ratechange", updateMediaSessionPosition);
    audioEl.addEventListener("ended", () => {
      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.playbackState = "paused";
        } catch {}
      }
      if (activePlayerKey) {
        clearPlaybackProgress(activePlayerKey);
        renderContinueWatching();
        if (typeof renderHistory === "function") renderHistory();
      }
      syncMiniPlayerControls();
    });
    audioEl.addEventListener("error", () => {
      if (isAudioMode) {
        switchWatchMode("video");
        showToast(t("audioLoadErrorToast"));
      }
    });
  }

  window.addEventListener("pagehide", () => {
    if (activePlayerKey && isAudioMode && audioEl) {
      savePlaybackProgress(activePlayerKey, audioEl.currentTime, audioEl.duration, { force: true });
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (!activePlayerKey) return;

    if (document.visibilityState === "hidden") {
      if (isAudioMode && audioEl) {
        savePlaybackProgress(activePlayerKey, audioEl.currentTime, audioEl.duration, { force: true });
      }
      // Background & screen-off listening are always active natively
      if (!isAudioMode && activeAudioUrl) {
        switchWatchMode("audio");
      } else if (isAudioMode) {
        updateMediaSessionPosition();
      }
    }
  });

  if (miniPlayBtn && audioEl) {
    miniPlayBtn.addEventListener("click", () => {
      if (!isAudioMode) return;
      if (audioEl.paused) {
        audioEl.play().catch(() => {});
      } else {
        audioEl.pause();
      }
    });
  }

  if (miniExpand) {
    miniExpand.addEventListener("click", () => {
      if (typeof showView === "function") {
        showView("watch");
      }
    });
  }

  if (miniTrigger) {
    miniTrigger.addEventListener("click", () => {
      if (typeof showView === "function") {
        showView("watch");
      }
    });
  }

  if (miniClose) {
    miniClose.addEventListener("click", () => {
      closeVideoPlayer();
      showToast(t("miniPlayerClosedToast"));
    });
  }

  let dockedDismissed = false;
  const frameWrap = document.getElementById("watchFrameWrap");
  const dockedClose = document.getElementById("dockedCloseBtn");
  const dockedExpand = document.getElementById("dockedExpandBtn");
  const watchMiniBtn = document.getElementById("watchPageMiniBtn");
  const watchMiniBtnText = document.getElementById("watchPageMiniBtnText");

  function setDockedMiniPlayer(docked) {
    if (!frameWrap) return;
    const slot = document.getElementById("watchFrameSlot") || frameWrap.parentElement;
    if (docked) {
      dockedDismissed = false;
      frameWrap.classList.add("is-docked");
      slot?.classList.add("is-docked-slot");
      if (watchMiniBtnText) watchMiniBtnText.textContent = t("miniPlayerActiveBtn");
      watchMiniBtn?.classList.add("active");
    } else {
      frameWrap.classList.remove("is-docked");
      slot?.classList.remove("is-docked-slot");
      if (watchMiniBtnText) watchMiniBtnText.textContent = t("miniPlayerBtn");
      watchMiniBtn?.classList.remove("active");
    }
  }

  if (watchMiniBtn) {
    watchMiniBtn.addEventListener("click", () => {
      if (!activePlayerKey || isAudioMode || !frameWrap) return;
      const isCurrentlyDocked = frameWrap.classList.contains("is-docked");
      if (!isCurrentlyDocked) {
        setDockedMiniPlayer(true);
        const related = document.querySelector(".watch-related-section");
        if (related) {
          related.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      } else {
        setDockedMiniPlayer(false);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });
  }

  if (dockedClose) {
    dockedClose.addEventListener("click", (e) => {
      e.stopPropagation();
      dockedDismissed = true;
      setDockedMiniPlayer(false);
    });
  }

  if (dockedExpand) {
    dockedExpand.addEventListener("click", (e) => {
      e.stopPropagation();
      setDockedMiniPlayer(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  window.addEventListener("scroll", () => {
    const watchSection = document.getElementById("watch");
    if (!watchSection || !watchSection.classList.contains("active") || !activePlayerKey || isAudioMode || !frameWrap) {
      if (frameWrap?.classList.contains("is-docked")) {
        setDockedMiniPlayer(false);
      }
      return;
    }

    const slot = document.getElementById("watchFrameSlot") || frameWrap.parentElement;
    if (!slot) return;

    const rect = slot.getBoundingClientRect();

    // When user scrolls back up near the slot
    if (rect.top > -30) {
      dockedDismissed = false;
      if (frameWrap.classList.contains("is-docked")) {
        setDockedMiniPlayer(false);
      }
      return;
    }

    // When scrolled down past the video slot top
    if (rect.top < -80) {
      if (!dockedDismissed && !frameWrap.classList.contains("is-docked")) {
        setDockedMiniPlayer(true);
      }
    } else {
      if (frameWrap.classList.contains("is-docked")) {
        setDockedMiniPlayer(false);
      }
    }
  }, { passive: true });

  document.addEventListener("click", function(event) {
    const favBtn = event.target.closest(".fav-btn[data-fav-key]");
    if (favBtn) {
      event.preventDefault();
      toggleFavoriteByKey(favBtn.dataset.favKey);
      return;
    }

    const playLink = event.target.closest("a.play");
    const thumbWrap = !playLink ? event.target.closest(".card .thumb-wrap") : null;
    if (!playLink && !thumbWrap) return;

    const card = (playLink || thumbWrap).closest(".card");
    if (!card) return;

    const cardPlayLink = playLink || card.querySelector("a.play");
    const key = card.dataset.itemKey || "";
    const record = key ? libraryItemMap.get(key) : null;
    const itemType = record?.type || card.dataset.itemType || "video";
    const url = record?.url || cardPlayLink?.href || "";
    const title = record?.title || card.querySelector("h3")?.textContent?.trim() || t("orgName");
    const subtitle = record?.subtitle || card.querySelector(".card-info p")?.textContent?.trim() || "";
    const image = card.querySelector("img.thumb");
    const videoId = record?.firstVideoId || image?.dataset.videoId || "";
    const watchedKey = deriveWatchedKey({ key, url, type: itemType, videoId });

    const trackedContainer = card.closest(
      "#homeVideoRow, #homeRecentRow, #homeContinueRow, #videoGrid, #favoritesGrid"
    );

    const recordWatchActivity = () => {
      if (watchedKey) {
        markWatched(watchedKey);
      }
      if (
        getBoolSetting(TRACK_HISTORY_KEY, true) &&
        trackedContainer &&
        itemType !== "playlist" &&
        typeof addToHistory === "function" &&
        url
      ) {
        addToHistory({
          title,
          thumbnail: image?.src || "./logo.png",
          url
        });
      }
      if (typeof updateSettingsStorageSummary === "function") {
        updateSettingsStorageSummary();
      }
    };

    const allowNativeTab =
      Boolean(playLink) &&
      (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);

    if (allowNativeTab) {
      recordWatchActivity();
      return;
    }

    if (itemType === "playlist") {
      event.preventDefault();
      const playlistRecord = record || {
        key: watchedKey,
        type: "playlist",
        id: extractYouTubeListIdFromUrl(url) || "",
        title,
        subtitle,
        description: "",
        url,
        thumbnail: image?.src || "./logo.png",
        firstVideoId: videoId
      };
      openPlaylistView(playlistRecord);
      return;
    }

    const openedInApp = openVideoPlayer({
      key: watchedKey,
      title,
      subtitle,
      url,
      type: itemType,
      videoId,
      thumbnail: image?.src || "",
      autoResumeAudio: card?.dataset?.resumeAudio === "1" || Boolean(card?.classList?.contains("history-card"))
    });

    if (openedInApp) {
      event.preventDefault();
      recordWatchActivity();
    } else if (playLink) {
      recordWatchActivity();
    }
  });

  document.getElementById("clearFavorites")?.addEventListener("click", function() {
    const favorites = getFavorites();
    if (!favorites.length) return;
    if (!window.confirm(t("confirmClearFavorites"))) return;
    saveFavorites([]);
    renderFavorites();
    syncFavoriteButtons();
    updateSettingsStorageSummary();
    showToast(t("clearedFavToast"));
  });

  document.getElementById("homeClearHistoryBtn")?.addEventListener("click", function() {
    if (typeof getHistory !== "function" || typeof saveHistory !== "function") return;
    if (!getHistory().length) return;
    if (!window.confirm(t("confirmClearHistory"))) return;
    saveHistory([]);
    try { localStorage.removeItem(PLAYBACK_PROGRESS_KEY); } catch {}
    syncProgressBars();
    updateSettingsStorageSummary();
    showToast(t("clearedHistoryToast"));
  });
}


/* ==========================================
   ERROR HANDLING
========================================== */

function showError(message) {
  const homeRecent = document.getElementById("homeRecentRow");
  const homeVideos = document.getElementById("homeVideoRow");
  const homePlaylists = document.getElementById("homePlaylistRow");
  const grid = document.getElementById("videoGrid");

  const error = `<div class="empty"><p>${escapeHTML(message)}</p><button type="button" class="outline-button" data-retry-library="1" style="margin-top:12px;">Try Again</button></div>`;

  if (homeRecent) homeRecent.innerHTML = error;
  if (homeVideos) homeVideos.innerHTML = error;
  if (homePlaylists) homePlaylists.innerHTML = error;
  if (grid) grid.innerHTML = error;
  clearLibrarySkeletonAriaBusy();
}

document.addEventListener("click", (event) => {
  const retryBtn = event.target.closest("[data-retry-library]");
  if (!retryBtn) return;
  event.preventDefault();
  ["homeRecentRow", "homeVideoRow"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.setAttribute("aria-busy", "true");
      el.innerHTML = buildSkeletonCardsHtml(3);
    }
  });
  const grid = document.getElementById("videoGrid");
  if (grid) {
    grid.setAttribute("aria-busy", "true");
    grid.innerHTML = buildSkeletonCardsHtml(4);
  }
  loadLibrary(true);
});


/* ==========================================
   LOGO REVEAL INTRO VIDEO (./intro.mp4)
========================================== */

const INTRO_VIDEO_SRC = "./intro.mp4";
const INTRO_SEEN_KEY = "shalomIntroSeen";

async function initIntroReveal() {
  const overlay = document.getElementById("introOverlay");
  const video = document.getElementById("introVideo");
  const skipBtn = document.getElementById("introSkipBtn");
  const soundBtn = document.getElementById("introSoundBtn");
  const replayBtn = document.getElementById("aboutIntroBtn");
  const settingsReplayBtn = document.getElementById("settingsIntroBtn");

  if (!overlay || !video || typeof window.fetch !== "function") return;

  let hasIntroFile = false;
  try {
    const check = await fetch(INTRO_VIDEO_SRC, { method: "HEAD", cache: "no-store" });
    hasIntroFile = check.ok;
  } catch {
    hasIntroFile = false;
  }

  if (!hasIntroFile) return;

  if (replayBtn) replayBtn.hidden = false;
  if (settingsReplayBtn) settingsReplayBtn.hidden = false;

  let leaveTimer = null;
  let pendingAfterIntro = null;

  const closeIntro = () => {
    clearTimeout(leaveTimer);
    try {
      video.pause();
    } catch {}
    document.body.style.overflow = "";
    try {
      sessionStorage.setItem(INTRO_SEEN_KEY, "1");
    } catch {}

    const afterFn = pendingAfterIntro;
    pendingAfterIntro = null;

    if (overlay.hidden) {
      if (typeof afterFn === "function") afterFn();
      return;
    }
    overlay.classList.add("is-leaving");
    leaveTimer = setTimeout(() => {
      overlay.hidden = true;
      overlay.classList.remove("is-leaving");
      if (typeof afterFn === "function") afterFn();
    }, 450);
  };

  const playIntro = async ({ afterClose = null } = {}) => {
    clearTimeout(leaveTimer);
    pendingAfterIntro = typeof afterClose === "function" ? afterClose : null;
    if (video.getAttribute("src") !== INTRO_VIDEO_SRC) {
      video.setAttribute("src", INTRO_VIDEO_SRC);
    }

    overlay.classList.remove("is-leaving");
    overlay.hidden = false;
    document.body.style.overflow = "hidden";
    if (soundBtn) soundBtn.hidden = true;

    try {
      video.currentTime = 0;
    } catch {}

    try {
      video.muted = false;
      await video.play();
    } catch {
      try {
        video.muted = true;
        await video.play();
        if (soundBtn) soundBtn.hidden = false;
      } catch {
        closeIntro();
      }
    }
  };

  // Expose helper so logging in plays the intro first, then lands cleanly on the Home tab
  window.playShalomIntroAndGoHome = () => {
    playIntro({
      afterClose: () => {
        if (typeof showView === "function") {
          showView("home");
        }
      }
    });
  };

  if (soundBtn) {
    soundBtn.addEventListener("click", () => {
      video.muted = false;
      if (video.currentTime < 2.5) {
        try {
          video.currentTime = 0;
        } catch {}
      }
      video.play().catch(() => {});
      soundBtn.hidden = true;
    });
  }

  if (skipBtn) {
    skipBtn.addEventListener("click", closeIntro);
  }

  if (replayBtn) {
    replayBtn.addEventListener("click", () => {
      playIntro();
    });
  }

  if (settingsReplayBtn) {
    settingsReplayBtn.addEventListener("click", () => {
      playIntro();
    });
  }

  video.addEventListener("ended", closeIntro);
  video.addEventListener("error", closeIntro);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !overlay.hidden) {
      closeIntro();
    }
  });

  // If no auth gate is active on load, play once per session; when auth gate exists,
  // wait until login completes so intro plays right after login -> Home tab.
  if (!window.shalomAuth) {
    let alreadySeen = false;
    try {
      alreadySeen = sessionStorage.getItem(INTRO_SEEN_KEY) === "1";
    } catch {}
    if (!alreadySeen) {
      playIntro();
    }
  }
}


/* ==========================================
   PASTOR ADMIN & GOOGLE SHEET TWO-WAY SYNC
   (Tokens stored strictly in JS memory)
========================================== */

let adminBearerToken = null;
let adminEnvManaged = false;
let adminActiveTab = "videos";
let adminLibraryState = {
  videos: [],
  playlists: [],
  sections: [],
  photos: [],
  devices: [],
  members: [],
  memberStats: { total: 0, pending: 0, approved: 0, rejected: 0 }
};
let adminConfirmDeleteKey = "";
let adminConfirmDeleteMemberId = "";
let adminConfirmDeleteMemberTimer = null;
let adminMembersPage = 1;
let adminPendingPage = 1;
const ADMIN_MEMBERS_PAGE_SIZE = 10;
let adminSectionSelectedIds = [];
let adminPendingPhotoUpload = null;
let adminSheetSyncConfigured = false;
const adminQrState = {
  qrToken: "",
  createdAt: null,
  active: false,
  label: "Shalom Tabernacle Shared Church QR"
};

function isUnifiedAuthActive() {
  return Boolean(
    window.shalomAuth &&
    typeof window.shalomAuth.hasUnifiedApi === "function" &&
    window.shalomAuth.hasUnifiedApi() &&
    typeof window.shalomAuth.gasPost === "function"
  );
}

function formatAdminTimestamp(raw) {
  if (!raw) return "Never";
  const d = new Date(raw);
  if (!Number.isFinite(d.getTime())) return String(raw);
  try {
    return d.toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  } catch {
    return d.toISOString().slice(0, 16).replace("T", " ");
  }
}

function stopAdminQrCountdown() {}

function clearAdminQrToken() {
  adminQrState.qrToken = "";
  adminQrState.createdAt = null;
  adminQrState.active = false;
  const dlBtn = document.getElementById("adminDownloadQrBtn");
  if (dlBtn) dlBtn.hidden = true;
}

function renderLocalQrSvg(container, text) {
  if (!container) return false;
  if (typeof window.qrcode !== "function" || !text) {
    container.innerHTML = `<div class="admin-qr-empty">QR generator is loading. Please try again.</div>`;
    return false;
  }
  try {
    const qr = window.qrcode(0, "M");
    qr.addData(String(text));
    qr.make();
    const imgTag = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    container.innerHTML = imgTag;
    const svg = container.querySelector("svg");
    if (svg) {
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", "Shalom Tabernacle Shared Church QR Code");
    }
    return true;
  } catch {
    container.innerHTML = `<div class="admin-qr-empty">Could not render QR image. Please regenerate.</div>`;
    return false;
  }
}

function downloadAdminQrPng() {
  if (!adminQrState.qrToken || typeof window.qrcode !== "function") return;
  try {
    const qr = window.qrcode(0, "M");
    qr.addData(String(adminQrState.qrToken));
    qr.make();
    const count = qr.getModuleCount();
    const cell = 12;
    const margin = 4;
    const size = (count + margin * 2) * cell;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#0F171E";
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          ctx.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
        }
      }
    }
    const link = document.createElement("a");
    link.download = "shalom-church-shared-qr.png";
    link.href = canvas.toDataURL("image/png");
    link.click();
  } catch {
    showToast("Could not download QR image");
  }
}

function updateAdminQrCountdownUi() {
  const badge = document.getElementById("adminQrCountdown");
  const dlBtn = document.getElementById("adminDownloadQrBtn");
  if (!badge) return;

  if (!adminQrState.active) {
    badge.textContent = "No Shared QR Configured";
    badge.classList.add("is-expired");
    if (dlBtn) dlBtn.hidden = true;
    return;
  }

  badge.textContent = adminQrState.createdAt
    ? `Active Shared QR · Set ${formatAdminTimestamp(adminQrState.createdAt)}`
    : "Shared Church QR Active (Permanent for all members)";
  badge.classList.remove("is-expired");
  if (dlBtn) dlBtn.hidden = !adminQrState.qrToken;
}

function computeMemberStats(members) {
  const list = Array.isArray(members) ? members : [];
  let pending = 0;
  let approved = 0;
  let rejected = 0;
  list.forEach((m) => {
    const st = String(m.Approval_Status || "PENDING").toUpperCase();
    if (st === "APPROVED") approved++;
    else if (st === "REJECTED") rejected++;
    else pending++;
  });
  return { total: list.length, pending, approved, rejected };
}

function resetAdminMemberDeleteConfirm() {
  adminConfirmDeleteMemberId = "";
  if (adminConfirmDeleteMemberTimer) {
    clearTimeout(adminConfirmDeleteMemberTimer);
    adminConfirmDeleteMemberTimer = null;
  }
}

function renderAdminMemberRowHtml(m) {
  const id = String(m.Member_ID || "");
  const fullName = String(m.Full_Name || "Member").trim();
  const statusRaw = String(m.Approval_Status || "PENDING").toUpperCase();
  const method = String(m.Registration_Method || "Request Access");
  const isQrMethod = method.toUpperCase() === "QR";
  const regDate = m.Registration_Date ? formatAdminTimestamp(m.Registration_Date) : "";
  const approvalDate = m.Approval_Date ? formatAdminTimestamp(m.Approval_Date) : "";
  const lastLogin = m.Last_Login ? formatAdminTimestamp(m.Last_Login) : "";
  const deviceInfo = String(m.Device_Info || "").trim();

  const badgeClass =
    statusRaw === "APPROVED"
      ? "visible"
      : statusRaw === "REJECTED"
      ? "hidden-badge"
      : "pending-badge";

  const isConfirmingDelete = adminConfirmDeleteMemberId === id && id !== "";
  const deleteBtnHtml = `<button type="button" class="admin-btn-sm danger${isConfirmingDelete ? " delete-confirm" : ""}" data-admin-action="delete-member" data-id="${escapeHTML(id)}" title="Delete member">${isConfirmingDelete ? "Confirm?" : "Delete"}</button>`;

  let statusActionHtml = "";
  if (statusRaw === "PENDING") {
    statusActionHtml = `
      <button type="button" class="admin-btn-sm approve" data-admin-action="approve-member" data-id="${escapeHTML(id)}">Approve</button>
      <button type="button" class="admin-btn-sm danger" data-admin-action="reject-member" data-id="${escapeHTML(id)}">Reject</button>
    `;
  } else if (statusRaw === "APPROVED") {
    statusActionHtml = `
      <button type="button" class="admin-btn-sm danger" data-admin-action="reject-member" data-id="${escapeHTML(id)}">Revoke</button>
    `;
  } else {
    statusActionHtml = `
      <button type="button" class="admin-btn-sm approve" data-admin-action="approve-member" data-id="${escapeHTML(id)}">Re-Approve</button>
    `;
  }

  const datesParts = [];
  if (regDate) datesParts.push(`Reg: ${escapeHTML(regDate)}`);
  if (approvalDate) datesParts.push(`${statusRaw === "REJECTED" ? "Decl" : "Appr"}: ${escapeHTML(approvalDate)}`);
  if (lastLogin) datesParts.push(`Login: ${escapeHTML(lastLogin)}`);

  return `
    <tr class="${statusRaw === "REJECTED" ? "is-rejected-row" : ""}" data-member-id="${escapeHTML(id)}">
      <td>
        <div class="admin-member-name">${escapeHTML(fullName)}</div>
        <div class="admin-member-id">${escapeHTML(id)}</div>
      </td>
      <td><span class="method-pill${isQrMethod ? " is-qr" : ""}">${escapeHTML(method)}</span></td>
      <td><span class="admin-badge ${badgeClass}">${escapeHTML(statusRaw)}</span></td>
      <td class="admin-table-dates">${datesParts.length ? datesParts.join("<br>") : "—"}</td>
      <td class="admin-table-device" title="${escapeHTML(deviceInfo)}">${escapeHTML(deviceInfo || "—")}</td>
      <td>
        <div class="admin-table-actions">
          ${statusActionHtml}
          ${deleteBtnHtml}
        </div>
      </td>
    </tr>
  `;
}

function renderAdminMemberTableHtml(list, currentPage, pageAttr) {
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / ADMIN_MEMBERS_PAGE_SIZE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = (safePage - 1) * ADMIN_MEMBERS_PAGE_SIZE;
  const pageItems = list.slice(startIdx, startIdx + ADMIN_MEMBERS_PAGE_SIZE);
  const showingStart = startIdx + 1;
  const showingEnd = startIdx + pageItems.length;

  const paginationHtml = `
    <div class="admin-table-pagination">
      <span>Showing ${showingStart}–${showingEnd} of ${total}</span>
      <div class="admin-table-pagination-btns">
        <button type="button" class="admin-btn-sm" ${pageAttr}="${safePage - 1}"${safePage <= 1 ? " disabled" : ""}>Prev</button>
        <span class="admin-table-page-label">Page ${safePage} / ${totalPages}</span>
        <button type="button" class="admin-btn-sm" ${pageAttr}="${safePage + 1}"${safePage >= totalPages ? " disabled" : ""}>Next</button>
      </div>
    </div>
  `;

  return {
    safePage,
    html: `
      <div class="admin-table-wrap">
        <table class="admin-member-table">
          <thead>
            <tr>
              <th>Member</th>
              <th>Method</th>
              <th>Status</th>
              <th>Date / Last Login</th>
              <th>Device</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${pageItems.map(renderAdminMemberRowHtml).join("")}
          </tbody>
        </table>
        ${paginationHtml}
      </div>
    `
  };
}

function renderAdminDevicesList() {
  const pendingListEl = document.getElementById("adminPendingMembersList");
  const pendingCountEl = document.getElementById("adminPendingMembersCount");
  const dirListEl = document.getElementById("adminDevicesList");
  const dirCountEl = document.getElementById("adminDevicesListCount");

  const members = Array.isArray(adminLibraryState.members) ? adminLibraryState.members : [];
  const pendingMembers = members.filter((m) => String(m.Approval_Status || "PENDING").toUpperCase() === "PENDING");
  if (pendingCountEl) pendingCountEl.textContent = String(pendingMembers.length);

  if (pendingListEl) {
    if (!isUnifiedAuthActive()) {
      pendingListEl.innerHTML = `<p class="empty">Connect the Google Apps Script backend to review pending requests.</p>`;
    } else if (!pendingMembers.length) {
      pendingListEl.innerHTML = `<p class="empty">No pending registration requests right now.</p>`;
    } else {
      const renderedPending = renderAdminMemberTableHtml(pendingMembers, adminPendingPage, "data-admin-pending-page");
      adminPendingPage = renderedPending.safePage;
      pendingListEl.innerHTML = renderedPending.html;
    }
  }

  const searchQ = String(document.getElementById("adminMemberSearchInput")?.value || "").trim().toLowerCase();
  const statusFilter = String(document.getElementById("adminMemberStatusFilter")?.value || "all").toUpperCase();

  const filtered = members.filter((m) => {
    const st = String(m.Approval_Status || "PENDING").toUpperCase();
    if (statusFilter !== "ALL" && st !== statusFilter) return false;
    if (!searchQ) return true;
    const hay = `${m.Full_Name || ""} ${m.Member_ID || ""} ${m.Registration_Method || ""} ${m.Device_Info || ""}`.toLowerCase();
    return hay.includes(searchQ);
  });

  if (dirCountEl) dirCountEl.textContent = String(filtered.length);
  if (!dirListEl) return;

  if (!isUnifiedAuthActive()) {
    dirListEl.innerHTML = `<p class="empty">Connect the unified Google Apps Script backend to manage members.</p>`;
    return;
  }

  if (!members.length) {
    dirListEl.innerHTML = `<p class="empty">No members have registered yet. Share the church QR code above or let members tap Request Access.</p>`;
    return;
  }

  if (!filtered.length) {
    dirListEl.innerHTML = `<p class="empty">No members match your search or status filter.</p>`;
    return;
  }

  const renderedDir = renderAdminMemberTableHtml(filtered, adminMembersPage, "data-admin-member-page");
  adminMembersPage = renderedDir.safePage;
  dirListEl.innerHTML = renderedDir.html;
}

async function loadAdminQrAndDevices() {
  if (!isUnifiedAuthActive()) {
    renderAdminDevicesList();
    return;
  }
  const [qrRes, memRes] = await Promise.all([
    window.shalomAuth.gasPost("getActiveQrStatus", {}, { timeoutMs: 20000 }),
    window.shalomAuth.gasPost("listMembers", {}, { timeoutMs: 20000 })
  ]);

  if (memRes.ok && Array.isArray(memRes.data?.members)) {
    adminLibraryState.members = memRes.data.members;
    adminLibraryState.memberStats = memRes.data.stats || computeMemberStats(memRes.data.members);
  }

  if (qrRes.ok && qrRes.data?.success) {
    const preview = document.getElementById("adminQrPreviewWrap");
    const dlBtn = document.getElementById("adminDownloadQrBtn");
    if (qrRes.data.active && qrRes.data.qr) {
      adminQrState.active = true;
      adminQrState.createdAt = qrRes.data.qr.createdAt || qrRes.data.qr.updatedAt || null;
      adminQrState.label = qrRes.data.qr.label || "Shalom Tabernacle Shared Church QR";
      if (adminQrState.qrToken) {
        renderLocalQrSvg(preview, adminQrState.qrToken);
        if (dlBtn) dlBtn.hidden = false;
      } else if (preview) {
        preview.innerHTML = `<div class="admin-qr-empty">The permanent <strong>Shared Church QR</strong> is active on the server. Because only its SHA-256 hash is stored, tap <strong>Generate Shared QR</strong> if you want to create &amp; download a new printable PNG.</div>`;
        if (dlBtn) dlBtn.hidden = true;
      }
      updateAdminQrCountdownUi();
    } else {
      adminQrState.active = false;
      adminQrState.createdAt = null;
      adminQrState.qrToken = "";
      if (dlBtn) dlBtn.hidden = true;
      if (preview) {
        preview.innerHTML = `<div class="admin-qr-empty">No shared church QR set yet. Tap <strong>Generate Shared QR</strong> to create the permanent church QR code.</div>`;
      }
      updateAdminQrCountdownUi();
    }
  }

  renderAdminStats();
  renderAdminDevicesList();
}

async function generateNewUniversalQr() {
  showAdminBoxError("adminQrError", "");
  if (!isUnifiedAuthActive()) {
    showAdminBoxError("adminQrError", "Unified Apps Script backend is not configured.");
    return;
  }
  const customInput = document.getElementById("adminCustomQrInput");
  const customQrCode = String(customInput?.value || "").trim();
  if (customQrCode && customQrCode.length < 16) {
    showAdminBoxError("adminQrError", "Custom Shared QR value must be at least 16 characters (or leave blank to auto-generate).");
    return;
  }

  const btn = document.getElementById("adminGenerateQrBtn");
  const prevText = btn ? btn.textContent : "Generate Shared QR";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Saving QR...";
  }
  try {
    const { ok, data } = await window.shalomAuth.gasPost(
      "configureSharedQr",
      customQrCode ? { customQrCode } : {},
      { timeoutMs: 20000 }
    );
    if (ok && data?.success && data.qrToken) {
      adminQrState.qrToken = String(data.qrToken);
      adminQrState.createdAt = data.createdAt || new Date().toISOString();
      adminQrState.active = true;
      if (customInput) customInput.value = "";
      const preview = document.getElementById("adminQrPreviewWrap");
      const dlBtn = document.getElementById("adminDownloadQrBtn");
      const rendered = renderLocalQrSvg(preview, adminQrState.qrToken);
      if (dlBtn) dlBtn.hidden = !rendered;
      updateAdminQrCountdownUi();
      showToast("Shared church QR ready — save/print PNG for members");
    } else {
      showAdminBoxError("adminQrError", data?.message || "Could not configure Shared QR code.");
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prevText || "Generate Shared QR";
    }
  }
}

function formatSheetSyncToast(baseMessage, sheetSync) {
  if (!sheetSync) return baseMessage;
  if (sheetSync.synced) return `${baseMessage} & synced to Google Sheet`;
  if (sheetSync.configured && !sheetSync.synced) {
    return `${baseMessage} (Sheet sync warning: ${sheetSync.message || "check Sheet Sync settings"})`;
  }
  return baseMessage;
}

async function adminApiFetch(path, options = {}) {
  const unifiedToken = window.shalomAuth?.getToken?.() || null;
  if (unifiedToken) adminBearerToken = unifiedToken;

  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {})
  };
  if (adminBearerToken) {
    headers.Authorization = `Bearer ${adminBearerToken}`;
  }
  const res = window.shalomAuth && typeof window.shalomAuth.fetch === "function"
    ? await window.shalomAuth.fetch(path, { ...options, headers, cache: "no-store" })
    : await fetch(path, { ...options, headers, cache: "no-store" });
  let data = {};
  try {
    data = await res.json();
  } catch {}
  if (res.status === 401 && adminBearerToken && !window.shalomAuth?.isAuthenticated?.()) {
    adminBearerToken = null;
    refreshAdminViewOnEnter();
  }
  return { ok: res.ok, status: res.status, data };
}

function setAdminScreen(screen) {
  const loadingCard = document.getElementById("adminLoadingCard");
  const setupCard = document.getElementById("adminSetupCard");
  const loginCard = document.getElementById("adminLoginCard");
  const dashboard = document.getElementById("adminDashboard");

  if (loadingCard) loadingCard.hidden = screen !== "loading";
  if (setupCard) setupCard.hidden = screen !== "setup";
  if (loginCard) loginCard.hidden = screen !== "login";
  if (dashboard) dashboard.hidden = screen !== "dashboard";
}

function showAdminBoxError(elId, message) {
  const el = document.getElementById(elId);
  if (!el) return;
  if (!message) {
    el.hidden = true;
    el.textContent = "";
  } else {
    el.textContent = message;
    el.hidden = false;
  }
}

async function refreshAdminViewOnEnter() {
  setAdminScreen("loading");
  showAdminBoxError("adminSetupError", "");
  showAdminBoxError("adminLoginError", "");

  if (window.shalomAuth && window.shalomAuth.isAuthenticated()) {
    if (!window.shalomAuth.isAdmin()) {
      setAdminScreen("login");
      showAdminBoxError("adminLoginError", "Admin username and password sign-in is required to manage the library.");
      return;
    }
    adminBearerToken = window.shalomAuth.getToken();
    setAdminScreen("dashboard");
    await window.shalomAuth.syncAdminSecurityStatus?.();
    await loadAdminLibrary();
    return;
  }

  if (isUnifiedAuthActive()) {
    adminBearerToken = null;
    setAdminScreen("login");
    return;
  }

  try {
    const { ok, data } = await adminApiFetch("./api/admin/status");
    if (!ok || !data.success) {
      setAdminScreen("login");
      showAdminBoxError("adminLoginError", data.message || "Admin service unavailable. Please refresh.");
      return;
    }

    adminEnvManaged = Boolean(data.envManaged);
    const changePwBtn = document.getElementById("adminChangePwToggleBtn");
    if (changePwBtn) changePwBtn.hidden = adminEnvManaged;

    if (data.needsSetup) {
      setAdminScreen("setup");
      return;
    }

    if (data.authenticated) {
      setAdminScreen("dashboard");
      await loadAdminLibrary();
      return;
    }

    adminBearerToken = null;
    setAdminScreen("login");
  } catch {
    setAdminScreen("login");
    showAdminBoxError("adminLoginError", "Could not reach Pastor Admin server.");
  }
}

async function loadAdminLibrary(forceRefresh = false) {
  const syncStatusEl = document.getElementById("adminSheetSyncStatus");

  if (isUnifiedAuthActive()) {
    const fetchMembersHere = adminActiveTab !== "qr";
    const [libRes, memRes] = await Promise.all([
      window.shalomAuth.gasPost("getLibrary", { includeHidden: true, forceRefresh }, { timeoutMs: 20000, retryOnTransient: true }),
      fetchMembersHere ? window.shalomAuth.gasPost("listMembers", {}, { timeoutMs: 18000 }) : Promise.resolve({ ok: false, data: {} })
    ]);

    adminSheetSyncConfigured = true;
    if (syncStatusEl) {
      syncStatusEl.textContent = "Unified Google Apps Script sync is ACTIVE. Every video, custom section, shared QR, and member approval updates directly in Google Sheets.";
    }

    if (libRes.ok && libRes.data?.success) {
      const members = (memRes.ok && Array.isArray(memRes.data?.members)) ? memRes.data.members : (adminLibraryState.members || []);
      const memberStats = (memRes.ok && memRes.data?.stats) ? memRes.data.stats : computeMemberStats(members);
      adminLibraryState = {
        videos: Array.isArray(libRes.data.videos) ? libRes.data.videos : [],
        playlists: Array.isArray(libRes.data.playlists) ? libRes.data.playlists : [],
        sections: Array.isArray(libRes.data.sections) ? libRes.data.sections : [],
        photos: Array.isArray(libRes.data.photos) ? libRes.data.photos : [],
        devices: [],
        members,
        memberStats
      };
    } else if (memRes.ok && Array.isArray(memRes.data?.members)) {
      adminLibraryState.members = memRes.data.members;
      adminLibraryState.memberStats = memRes.data.stats || computeMemberStats(memRes.data.members);
    }
    renderAdminStats();
    renderAdminItems();
    renderAdminDevicesList();
    if (adminActiveTab === "qr") {
      await loadAdminQrAndDevices();
    }
    return;
  }

  const url = forceRefresh ? "./api/admin/library?refresh=1" : "./api/admin/library";
  const [{ ok, data }, syncRes] = await Promise.all([
    adminApiFetch(url),
    adminApiFetch("./api/admin/sheet-sync").catch(() => ({ ok: false, data: {} }))
  ]);

  if (syncRes && syncRes.ok && syncRes.data?.success) {
    adminSheetSyncConfigured = Boolean(syncRes.data.configured);
    if (syncStatusEl) {
      syncStatusEl.textContent = adminSheetSyncConfigured
        ? `Two-way Google Sheet write sync is ACTIVE (${syncRes.data.syncUrl}). Every add, edit, hide, or delete here writes directly back to your Google Sheet.`
        : "Two-way Google Sheet write sync is NOT connected yet. Changes currently save on the app server. Follow the 3 steps below and set SHEETS_SYNC_TOKEN in Secrets to make every edit permanent in your Google Sheet.";
    }
  }

  if (!ok || !data.success) return;

  adminLibraryState = {
    videos: Array.isArray(data.videos) ? data.videos : [],
    playlists: Array.isArray(data.playlists) ? data.playlists : [],
    sections: Array.isArray(data.sections) ? data.sections : [],
    photos: Array.isArray(data.photos) ? data.photos : [],
    devices: [],
    members: Array.isArray(adminLibraryState.members) ? adminLibraryState.members : [],
    memberStats: adminLibraryState.memberStats || computeMemberStats(adminLibraryState.members)
  };
  renderAdminStats();
  renderAdminItems();
  renderAdminDevicesList();
  loadAdminLiveSettingsInApp();
}

function renderAdminStats() {
  const videos = adminLibraryState.videos;
  const playlists = adminLibraryState.playlists;
  const sections = adminLibraryState.sections || [];
  const photos = adminLibraryState.photos || [];
  const stats = computeMemberStats(adminLibraryState.members || []);
  const hiddenCount =
    videos.filter(v => v.Visible === false).length +
    playlists.filter(p => p.Visible === false).length +
    sections.filter(s => s.Visible === false).length +
    photos.filter(ph => ph.Visible === false).length;
  const featuredCount =
    videos.filter(v => Boolean(v.Featured)).length +
    playlists.filter(p => Boolean(p.Featured)).length +
    photos.filter(ph => Boolean(ph.Featured)).length;

  const setStat = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };

  setStat("adminStatVideos", videos.length);
  setStat("adminStatPhotos", photos.length);
  setStat("adminStatPlaylists", playlists.length);
  setStat("adminStatSections", sections.length);
  setStat("adminStatTotalMembers", stats.total);
  setStat("adminStatPendingMembers", stats.pending);
  setStat("adminStatDevices", stats.approved);
  setStat("adminStatRejectedMembers", stats.rejected);
  setStat("adminStatHidden", hiddenCount);
  setStat("adminStatFeatured", featuredCount);
  setStat("adminTabVideosCount", videos.length);
  setStat("adminTabPhotosCount", photos.length);
  setStat("adminTabPlaylistsCount", playlists.length);
  setStat("adminTabSectionsCount", sections.length);
  setStat("adminTabDevicesCount", stats.pending > 0 ? `${stats.pending} Pending` : String(stats.total));

  const newBtn = document.getElementById("adminNewItemBtn");
  if (newBtn) {
    newBtn.hidden = adminActiveTab === "qr";
    if (adminActiveTab !== "qr") {
      newBtn.textContent =
        adminActiveTab === "photos"
          ? "+ Add Photo"
          : adminActiveTab === "sections"
          ? "+ Add Custom Section"
          : adminActiveTab === "playlists"
          ? "+ Add New Playlist"
          : "+ Add New Video";
    }
  }
}

function renderAdminItems() {
  const listEl = document.getElementById("adminItemsList");
  const toolbarEl = document.getElementById("adminToolbar");
  const qrPanel = document.getElementById("adminQrDevicesPanel");

  if (adminActiveTab === "qr") {
    if (qrPanel) qrPanel.hidden = false;
    if (toolbarEl) toolbarEl.hidden = true;
    if (listEl) listEl.hidden = true;
    renderAdminDevicesList();
    return;
  }

  if (qrPanel) qrPanel.hidden = true;
  if (toolbarEl) toolbarEl.hidden = false;
  if (listEl) listEl.hidden = false;
  if (!listEl) return;

  const query = (document.getElementById("adminSearchInput")?.value || "").trim().toLowerCase();
  const statusFilter = document.getElementById("adminStatusFilter")?.value || "all";

  if (adminActiveTab === "sections") {
    const sectionsList = (adminLibraryState.sections || [])
      .slice()
      .sort((a, b) => (Number(a.Order) || 0) - (Number(b.Order) || 0));

    const filteredSections = sectionsList.filter((sec) => {
      const visible = sec.Visible !== false;
      if (statusFilter === "visible" && !visible) return false;
      if (statusFilter === "hidden" && visible) return false;
      if (!query) return true;
      const haystack = [sec.Title, sec.Subtitle, sec.Category_Filter, sec.Description]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });

    if (!filteredSections.length) {
      listEl.innerHTML = `<p class="empty">No custom sections yet. Click "+ Add Custom Section" above to create a section for your installed app.</p>`;
      return;
    }

    const syncNotice = (adminSheetSyncConfigured || isUnifiedAuthActive())
      ? ""
      : `<div class="admin-info-box" style="margin-bottom:14px;">
          <strong>Sync required for installed app:</strong> Google Sheet write-sync is not connected yet, so sections saved here only show in this preview until pasted into your Google Sheet's <code>Sections</code> tab (and your Apps Script is redeployed as a New version). Tap <strong>Copy for Sheet</strong> on any section below to copy its ready-made row.
        </div>`;

    listEl.innerHTML = syncNotice + filteredSections
      .map((sec, idx) => {
        const id = String(sec.ID || "");
        const visible = sec.Visible !== false;
        const isConfirming = adminConfirmDeleteKey === `sections:${id}`;
        const matched = resolveSectionVideos(sec, adminLibraryState.videos || []);
        const firstVideo = matched[0]?.item;
        const thumbUrl = firstVideo
          ? getPreferredThumbnail(firstVideo.YouTube_ID || extractAnyYouTubeVideoId(firstVideo.YouTube_URL || ""))
          : "./logo.png";
        const layoutLabel = String(sec.Layout || "row").toLowerCase() === "grid" ? "Grid" : "Swipe Row";
        const countLabel = `${matched.length} video${matched.length === 1 ? "" : "s"}`;

        return `
          <div class="admin-item-row${visible ? "" : " is-hidden-item"}" data-admin-id="${escapeHTML(id)}">
            <img class="admin-item-thumb" src="${escapeHTML(thumbUrl || "./logo.png")}" alt="" loading="lazy">
            <div class="admin-item-meta">
              <div class="admin-item-title">${escapeHTML(sec.Title || "Untitled Section")}</div>
              <div class="admin-item-sub">
                <span class="admin-badge ${visible ? "visible" : "hidden-badge"}">${visible ? "Visible" : "Hidden"}</span>
                <span class="admin-badge featured">${escapeHTML(countLabel)}</span>
                <span class="admin-badge">${escapeHTML(layoutLabel)}</span>
                <span class="admin-badge">Order #${Number(sec.Order) || (idx + 1)}</span>
                ${sec.Category_Filter ? `<span>Category: ${escapeHTML(sec.Category_Filter)}</span>` : ""}
              </div>
            </div>
            <div class="admin-item-actions">
              <button type="button" class="admin-btn-sm" data-admin-action="copy-sheet-row" data-id="${escapeHTML(id)}" title="Copy tab-separated row for Google Sheets Sections tab">Copy for Sheet</button>
              <button type="button" class="admin-btn-sm" data-admin-action="move-up" data-id="${escapeHTML(id)}" title="Move Up" ${idx === 0 ? "disabled" : ""}>↑</button>
              <button type="button" class="admin-btn-sm" data-admin-action="move-down" data-id="${escapeHTML(id)}" title="Move Down" ${idx === filteredSections.length - 1 ? "disabled" : ""}>↓</button>
              <button type="button" class="admin-btn-sm" data-admin-action="edit" data-id="${escapeHTML(id)}">Edit</button>
              <button type="button" class="admin-btn-sm" data-admin-action="toggle-visible" data-id="${escapeHTML(id)}">${visible ? "Hide" : "Show"}</button>
              ${
                isConfirming
                  ? `<button type="button" class="admin-btn-sm danger-solid" data-admin-action="confirm-delete" data-id="${escapeHTML(id)}">Confirm Delete</button>
                     <button type="button" class="admin-btn-sm" data-admin-action="cancel-delete">Cancel</button>`
                  : `<button type="button" class="admin-btn-sm danger" data-admin-action="ask-delete" data-id="${escapeHTML(id)}">Delete</button>`
              }
            </div>
          </div>
        `;
      })
      .join("");
    return;
  }

  if (adminActiveTab === "photos") {
    const photosList = adminLibraryState.photos || [];
    const filteredPhotos = photosList.filter((ph) => {
      const visible = ph.Visible !== false;
      const featured = Boolean(ph.Featured);
      if (statusFilter === "visible" && !visible) return false;
      if (statusFilter === "hidden" && visible) return false;
      if (statusFilter === "featured" && !featured) return false;
      if (!query) return true;
      return [ph.Title, ph.Category, ph.Description, ph.Date_Added]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query);
    });

    if (!filteredPhotos.length) {
      listEl.innerHTML = `<p class="empty">No church photos yet. Click "+ Add Photo" above to upload directly from your phone or computer.</p>`;
      return;
    }

    listEl.innerHTML = filteredPhotos
      .map((ph) => {
        const id = String(ph.ID || "");
        const visible = ph.Visible !== false;
        const featured = Boolean(ph.Featured);
        const isConfirming = adminConfirmDeleteKey === `photos:${id}`;
        const thumbUrl = resolvePhotoImageURL(ph, false) || "./logo.png";
        return `
          <div class="admin-item-row${visible ? "" : " is-hidden-item"}" data-admin-id="${escapeHTML(id)}">
            <img class="admin-item-thumb" src="${escapeHTML(thumbUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer">
            <div class="admin-item-meta">
              <div class="admin-item-title">${escapeHTML(ph.Title || "Church Photo")}</div>
              <div class="admin-item-sub">
                <span class="admin-badge ${visible ? "visible" : "hidden-badge"}">${visible ? "Visible" : "Hidden"}</span>
                ${featured ? '<span class="admin-badge featured">★ Showcase</span>' : ""}
                ${ph.Category ? `<span>${escapeHTML(ph.Category)}</span>` : ""}
                ${ph.Order !== undefined && ph.Order !== "" ? `<span>Order #${escapeHTML(String(ph.Order))}</span>` : ""}
                ${ph.Date_Added ? `<span>${escapeHTML(ph.Date_Added)}</span>` : ""}
              </div>
            </div>
            <div class="admin-item-actions">
              <button type="button" class="admin-btn-sm" data-admin-action="edit" data-id="${escapeHTML(id)}">Edit</button>
              <button type="button" class="admin-btn-sm" data-admin-action="toggle-visible" data-id="${escapeHTML(id)}">${visible ? "Hide" : "Show"}</button>
              ${
                isConfirming
                  ? `<button type="button" class="admin-btn-sm danger-solid" data-admin-action="confirm-delete" data-id="${escapeHTML(id)}">Confirm Delete</button>
                     <button type="button" class="admin-btn-sm" data-admin-action="cancel-delete">Cancel</button>`
                  : `<button type="button" class="admin-btn-sm danger" data-admin-action="ask-delete" data-id="${escapeHTML(id)}">Delete</button>`
              }
            </div>
          </div>
        `;
      })
      .join("");
    return;
  }

  const sourceList =
    adminActiveTab === "videos" ? adminLibraryState.videos : adminLibraryState.playlists;

  const filtered = sourceList.filter(item => {
    const visible = item.Visible !== false;
    const featured = Boolean(item.Featured);
    if (statusFilter === "visible" && !visible) return false;
    if (statusFilter === "hidden" && visible) return false;
    if (statusFilter === "featured" && !featured) return false;

    if (!query) return true;
    const haystack = [
      item.Title,
      item.Category,
      item.Preacher,
      item.Description
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  });

  if (!filtered.length) {
    listEl.innerHTML = `<p class="empty">${escapeHTML(
      adminActiveTab === "videos" ? "No matching videos found." : "No matching playlists found."
    )}</p>`;
    return;
  }

  listEl.innerHTML = filtered
    .map(item => {
      const id = String(item.ID || "");
      const visible = item.Visible !== false;
      const featured = Boolean(item.Featured);
      const isConfirming = adminConfirmDeleteKey === `${adminActiveTab}:${id}`;

      const thumbUrl =
        adminActiveTab === "videos"
          ? getPreferredThumbnail(item.YouTube_ID || extractAnyYouTubeVideoId(item.YouTube_URL || ""))
          : item.Thumbnail_URL && safeImageURL(item.Thumbnail_URL)
          ? safeImageURL(item.Thumbnail_URL)
          : getPreferredThumbnail(item.First_Video_ID || extractAnyYouTubeVideoId(item.YouTube_URL || ""));

      const metaParts = [
        item.Category ? escapeHTML(item.Category) : "",
        item.Preacher ? escapeHTML(item.Preacher) : "",
        item.Date_Added || item.Date ? escapeHTML(item.Date_Added || item.Date) : ""
      ].filter(Boolean);
      const hasAudio = adminActiveTab === "videos" && Boolean(safeAudioURL(item.Audio_URL || item.AudioUrl || item.MP3_URL || ""));

      return `
        <div class="admin-item-row${visible ? "" : " is-hidden-item"}" data-admin-id="${escapeHTML(id)}">
          <img class="admin-item-thumb" src="${escapeHTML(thumbUrl || "./logo.png")}" alt="" loading="lazy">
          <div class="admin-item-meta">
            <div class="admin-item-title">${escapeHTML(item.Title || "Untitled")}</div>
            <div class="admin-item-sub">
              <span class="admin-badge ${visible ? "visible" : "hidden-badge"}">${
        visible ? "Visible" : "Hidden"
      }</span>
              ${featured ? '<span class="admin-badge featured">★ Featured</span>' : ""}
              ${hasAudio ? '<span class="admin-badge">🎧 Audio</span>' : ""}
              ${metaParts.map(part => `<span>${part}</span>`).join("<span>·</span>")}
            </div>
          </div>
          <div class="admin-item-actions">
            <button type="button" class="admin-btn-sm" data-admin-action="edit" data-id="${escapeHTML(id)}">Edit</button>
            <button type="button" class="admin-btn-sm" data-admin-action="toggle-visible" data-id="${escapeHTML(id)}">
              ${visible ? "Hide" : "Show"}
            </button>
            ${
              isConfirming
                ? `<button type="button" class="admin-btn-sm danger-solid" data-admin-action="confirm-delete" data-id="${escapeHTML(id)}">Confirm Delete</button>
                   <button type="button" class="admin-btn-sm" data-admin-action="cancel-delete">Cancel</button>`
                : `<button type="button" class="admin-btn-sm danger" data-admin-action="ask-delete" data-id="${escapeHTML(id)}">Delete</button>`
            }
          </div>
        </div>
      `;
    })
    .join("");
}

function toDateInputValue(raw) {
  if (!raw) return "";
  const str = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const parsed = Date.parse(str);
  if (!Number.isFinite(parsed)) return "";
  return new Date(parsed).toISOString().slice(0, 10);
}

function renderVideoSectionCheckboxes(video = null) {
  const wrap = document.getElementById("adminVideoSectionsWrap");
  const container = document.getElementById("adminVideoSectionsChecks");
  if (!wrap || !container) return;

  const sections = adminLibraryState.sections || [];
  if (!sections.length) {
    wrap.hidden = true;
    container.innerHTML = "";
    return;
  }

  const videoId = video ? String(video.ID || "") : "";
  const ytId = video ? extractYouTubeID(video) : "";

  wrap.hidden = false;
  container.innerHTML = sections
    .map((sec) => {
      const secIds = Array.isArray(sec.Video_IDs) ? sec.Video_IDs : [];
      const isInSec = Boolean(
        (videoId && secIds.includes(videoId)) || (ytId && secIds.includes(ytId))
      );
      return `
        <label class="admin-check-label">
          <input type="checkbox" class="admin-video-sec-check" value="${escapeHTML(sec.ID || "")}" ${isInSec ? "checked" : ""}>
          <span>${escapeHTML(sec.Title || "Section")}</span>
        </label>
      `;
    })
    .join("");
}

function openVideoEditor(video = null) {
  document.getElementById("adminPlaylistEditorPanel").hidden = true;
  const secPanel = document.getElementById("adminSectionEditorPanel");
  if (secPanel) secPanel.hidden = true;
  const panel = document.getElementById("adminVideoEditorPanel");
  const titleEl = document.getElementById("adminVideoFormTitle");
  showAdminBoxError("adminVideoFormError", "");

  document.getElementById("adminVideoEditId").value = video ? String(video.ID || "") : "";
  document.getElementById("adminVideoTitle").value = video ? video.Title || "" : "";
  document.getElementById("adminVideoUrl").value = video ? video.YouTube_URL || "" : "";
  document.getElementById("adminVideoCategory").value = video ? video.Category || "" : "Sunday Message";
  document.getElementById("adminVideoPreacher").value = video ? video.Preacher || "" : "";
  document.getElementById("adminVideoDate").value = video ? toDateInputValue(video.Date_Added || video.Date) : "";
  const audioInput = document.getElementById("adminVideoAudioUrl");
  if (audioInput) audioInput.value = video ? (video.Audio_URL || video.AudioUrl || video.MP3_URL || "") : "";
  document.getElementById("adminVideoDescription").value = video ? video.Description || "" : "";
  document.getElementById("adminVideoVisible").checked = video ? video.Visible !== false : true;
  document.getElementById("adminVideoFeatured").checked = video ? Boolean(video.Featured) : false;

  renderVideoSectionCheckboxes(video);
  if (titleEl) titleEl.textContent = video ? "Edit Video" : "Add New Video";
  adminLastAutoFetchedId = video ? extractAnyYouTubeVideoId(video.YouTube_URL || "") : "";
  setAdminVideoFetchStatus("");
  updateAdminVideoPreview();
  if (panel) {
    panel.hidden = false;
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function renderAdminSectionVideoPicker() {
  const listEl = document.getElementById("adminSectionVideoPicker");
  const countEl = document.getElementById("adminSectionSelectedCount");
  if (!listEl) return;

  const selectedSet = new Set(adminSectionSelectedIds);
  if (countEl) {
    countEl.textContent = `${selectedSet.size} video${selectedSet.size === 1 ? "" : "s"} selected`;
  }

  const q = (document.getElementById("adminSectionVideoSearch")?.value || "").trim().toLowerCase();
  const allVideos = adminLibraryState.videos || [];
  const filtered = allVideos.filter((v) => {
    if (!q) return true;
    const text = [v.Title, v.Category, v.Preacher].filter(Boolean).join(" ").toLowerCase();
    return text.includes(q);
  });

  if (!filtered.length) {
    listEl.innerHTML = `<p class="empty">No videos match your search. You can paste a new YouTube URL below to add one right into this section.</p>`;
    return;
  }

  // Show selected videos first for clarity
  const ordered = filtered.slice().sort((a, b) => {
    const aId = String(a.ID || "").trim();
    const aYt = extractYouTubeID(a);
    const bId = String(b.ID || "").trim();
    const bYt = extractYouTubeID(b);
    const aSel = Boolean((aId && selectedSet.has(aId)) || (aYt && selectedSet.has(aYt)));
    const bSel = Boolean((bId && selectedSet.has(bId)) || (bYt && selectedSet.has(bYt)));
    if (aSel === bSel) return 0;
    return aSel ? -1 : 1;
  });

  listEl.innerHTML = ordered
    .map((v) => {
      const id = String(v.ID || "");
      const ytId = extractYouTubeID(v);
      const checked = (id && selectedSet.has(id)) || (ytId && selectedSet.has(ytId));
      const thumb = getPreferredThumbnail(ytId || extractAnyYouTubeVideoId(v.YouTube_URL || ""));
      const subParts = [v.Category || "", v.Preacher || ""].filter(Boolean).join(" · ");
      return `
        <label class="admin-picker-card${checked ? " is-selected" : ""}">
          <input type="checkbox" class="admin-picker-check" value="${escapeHTML(id || ytId)}" ${checked ? "checked" : ""}>
          <img class="admin-picker-thumb" src="${escapeHTML(thumb || "./logo.png")}" alt="" loading="lazy">
          <div class="admin-picker-meta">
            <div class="admin-picker-title">${escapeHTML(v.Title || "Untitled")}</div>
            <div class="admin-picker-sub">${escapeHTML(subParts || "Video")}</div>
          </div>
        </label>
      `;
    })
    .join("");
}

function populateAdminSectionCategorySelect(currentVal = "") {
  const selectEl = document.getElementById("adminSectionCategoryFilter");
  if (!selectEl) return;
  const cats = [
    ...new Set(
      (adminLibraryState.videos || [])
        .map(v => String(v.Category || "").trim())
        .filter(Boolean)
    )
  ].sort((a, b) => a.localeCompare(b));

  if (currentVal && !cats.includes(currentVal)) {
    cats.unshift(currentVal);
  }

  selectEl.innerHTML = `<option value="">None — Display only selected videos below</option>` +
    cats.map(c => `<option value="${escapeHTML(c)}">${escapeHTML(c)}</option>`).join("");
  selectEl.value = currentVal || "";
}

function openSectionEditor(section = null) {
  document.getElementById("adminVideoEditorPanel").hidden = true;
  document.getElementById("adminPlaylistEditorPanel").hidden = true;
  const panel = document.getElementById("adminSectionEditorPanel");
  const titleEl = document.getElementById("adminSectionFormTitle");
  showAdminBoxError("adminSectionFormError", "");

  document.getElementById("adminSectionEditId").value = section ? String(section.ID || "") : "";
  document.getElementById("adminSectionTitle").value = section ? section.Title || "" : "";
  document.getElementById("adminSectionSubtitle").value = section ? section.Subtitle || "" : "";
  document.getElementById("adminSectionLayout").value =
    section && String(section.Layout || "").toLowerCase() === "grid" ? "grid" : "row";
  document.getElementById("adminSectionOrder").value = section
    ? String(Number.isFinite(Number(section.Order)) ? section.Order : 1)
    : String((adminLibraryState.sections || []).length + 1);
  document.getElementById("adminSectionDescription").value = section ? section.Description || "" : "";
  document.getElementById("adminSectionVisible").checked = section ? section.Visible !== false : true;

  const searchInput = document.getElementById("adminSectionVideoSearch");
  if (searchInput) searchInput.value = "";
  const quickUrl = document.getElementById("adminSectionQuickUrl");
  if (quickUrl) quickUrl.value = "";
  const quickTitle = document.getElementById("adminSectionQuickTitle");
  if (quickTitle) quickTitle.value = "";

  adminSectionSelectedIds = section && Array.isArray(section.Video_IDs)
    ? [...section.Video_IDs]
    : [];

  populateAdminSectionCategorySelect(section ? section.Category_Filter || "" : "");
  renderAdminSectionVideoPicker();

  if (titleEl) titleEl.textContent = section ? "Edit Custom Section" : "Create Custom Section";
  if (panel) {
    panel.hidden = false;
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

let adminLastAutoFetchedId = "";
let adminAutoFetchTimer = null;
let adminAutoFetchSeq = 0;

function formatVideoDurationShort(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  if (!s) return "";
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function setAdminVideoFetchStatus(message, tone = "muted") {
  const el = document.getElementById("adminVideoFetchStatus");
  if (!el) return;
  if (!message) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.textContent = message;
  el.style.color = tone === "error"
    ? "#ff9b9b"
    : tone === "success"
      ? "#8ee6a8"
      : "var(--text-muted, #b8b8b8)";
}

function guessPreacherFromTitle(title) {
  const t = String(title || "");
  const match = t.match(/\b((?:Pas(?:tor)?|Bro(?:ther)?|Rev|Evang(?:elist)?|Dr)\.?\s+[A-Z][A-Za-z.\s]{1,35}?)(?=\s*(?:\||-|—|–|,|\(|\[|$))/);
  return match && match[1] ? match[1].trim() : "";
}

function guessCategoryFromText(title, description) {
  const hay = `${title || ""} ${description || ""}`.toLowerCase();
  if (/\bbible study\b/.test(hay)) return "Bible Study";
  if (/\byouth\b/.test(hay)) return "Youth";
  if (/\bworship\b|\bsong\b|\bchoir\b|\bpraise\b/.test(hay)) return "Worship";
  if (/\bspecial meeting\b|\bconference\b|\brevival\b|\bconvention\b/.test(hay)) return "Special Meeting";
  if (/\bsunday\b/.test(hay)) return "Sunday Message";
  return "";
}

async function fetchYouTubeMetadataUniversal(videoId) {
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const isStatic = (() => {
    const host = String(window.location.hostname || "").toLowerCase();
    return (
      host.endsWith(".github.io") ||
      window.location.protocol === "file:" ||
      window.location.protocol === "capacitor:" ||
      (host === "localhost" && window.location.port === "")
    );
  })();

  if (!isStatic) {
    try {
      const apiUrl = `./api/video-metadata?id=${encodeURIComponent(videoId)}`;
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 9000) : null;
      const res = await fetch(apiUrl, { signal: controller ? controller.signal : undefined });
      if (timer) clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        if (data && data.success) return data;
      }
    } catch {}
  }

  // CORS-friendly direct fallbacks for GitHub Pages and Android APK
  const fallbackUrls = [
    `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
    `https://noembed.com/embed?url=${encodeURIComponent(canonicalUrl)}`
  ];
  for (const endpoint of fallbackUrls) {
    try {
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 7000) : null;
      const res = await fetch(endpoint, { mode: "cors", credentials: "omit", signal: controller ? controller.signal : undefined });
      if (timer) clearTimeout(timer);
      if (!res.ok) continue;
      const d = await res.json();
      if (d && (d.title || d.author_name)) {
        return {
          success: true,
          videoId,
          url: canonicalUrl,
          title: String(d.title || "").trim().slice(0, 200),
          author: String(d.author_name || "").trim().slice(0, 120),
          description: "",
          publishDate: "",
          lengthSeconds: 0,
          thumbnailUrl: d.thumbnail_url && /^https:\/\//i.test(String(d.thumbnail_url))
            ? String(d.thumbnail_url)
            : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          source: "youtube-oembed"
        };
      }
    } catch {}
  }
  return { success: false, message: "Could not fetch details for this YouTube video. Check the URL and make sure the video is public or unlisted." };
}

async function autoFetchAdminVideoDetails(options = {}) {
  const forceOverwrite = Boolean(options.forceOverwrite);
  const urlInput = document.getElementById("adminVideoUrl");
  const fetchBtn = document.getElementById("adminFetchVideoDetailsBtn");
  const urlVal = urlInput?.value.trim() || "";
  const vid = extractAnyYouTubeVideoId(urlVal);

  if (!vid) {
    if (forceOverwrite) setAdminVideoFetchStatus("Please paste a valid YouTube video URL first.", "error");
    return;
  }

  const seq = ++adminAutoFetchSeq;
  adminLastAutoFetchedId = vid;
  if (fetchBtn) {
    fetchBtn.disabled = true;
    fetchBtn.textContent = "Fetching...";
  }
  setAdminVideoFetchStatus("Fetching video details from YouTube...", "muted");

  try {
    const meta = await fetchYouTubeMetadataUniversal(vid);
    if (seq !== adminAutoFetchSeq) return;
    if (!meta || !meta.success) {
      setAdminVideoFetchStatus(meta?.message || "Could not fetch video details.", "error");
      return;
    }

    const titleEl = document.getElementById("adminVideoTitle");
    const dateEl = document.getElementById("adminVideoDate");
    const descEl = document.getElementById("adminVideoDescription");
    const preacherEl = document.getElementById("adminVideoPreacher");
    const catEl = document.getElementById("adminVideoCategory");
    const previewImg = document.getElementById("adminVideoPreviewImg");
    const previewText = document.getElementById("adminVideoPreviewText");
    const preview = document.getElementById("adminVideoPreview");

    const filled = [];
    if (titleEl && meta.title && (forceOverwrite || !titleEl.value.trim())) {
      titleEl.value = meta.title;
      filled.push("Title");
    }
    if (dateEl && meta.publishDate && (forceOverwrite || !dateEl.value.trim())) {
      dateEl.value = meta.publishDate;
      filled.push("Date");
    }
    if (descEl && meta.description && (forceOverwrite || !descEl.value.trim())) {
      descEl.value = meta.description;
      filled.push("Description");
    }
    const guessedPreacher = guessPreacherFromTitle(meta.title);
    if (preacherEl && guessedPreacher && (forceOverwrite || !preacherEl.value.trim())) {
      preacherEl.value = guessedPreacher;
      filled.push("Preacher");
    }
    const guessedCat = guessCategoryFromText(meta.title, meta.description);
    if (catEl && guessedCat && (forceOverwrite || !catEl.value.trim() || catEl.value.trim() === "Sunday Message")) {
      catEl.value = guessedCat;
      filled.push("Category");
    }

    if (preview && previewImg && previewText) {
      previewImg.src = meta.thumbnailUrl || getPreferredThumbnail(vid);
      const parts = [`ID: ${vid}`];
      const dur = formatVideoDurationShort(meta.lengthSeconds);
      if (dur) parts.push(dur);
      if (meta.author) parts.push(meta.author);
      previewText.textContent = parts.join(" · ");
      preview.hidden = false;
    }

    const summary = filled.length
      ? `Auto-filled: ${filled.join(", ")}`
      : "Video verified (existing fields kept).";
    const partialNote = meta.source === "youtube-oembed"
      ? " (basic info only — add date/notes manually if needed)"
      : "";
    setAdminVideoFetchStatus(summary + partialNote, "success");
  } finally {
    if (fetchBtn) {
      fetchBtn.disabled = false;
      fetchBtn.textContent = "Fetch Details";
    }
  }
}

function updateAdminVideoPreview() {
  const urlVal = document.getElementById("adminVideoUrl")?.value.trim() || "";
  const preview = document.getElementById("adminVideoPreview");
  const img = document.getElementById("adminVideoPreviewImg");
  const text = document.getElementById("adminVideoPreviewText");
  if (!preview || !img || !text) return;

  const vid = extractAnyYouTubeVideoId(urlVal);
  if (vid) {
    img.src = getPreferredThumbnail(vid);
    text.textContent = `YouTube Video ID: ${vid}`;
    preview.hidden = false;

    const isAddingNew = !String(document.getElementById("adminVideoEditId")?.value || "").trim();
    if (isAddingNew && vid !== adminLastAutoFetchedId) {
      if (adminAutoFetchTimer) clearTimeout(adminAutoFetchTimer);
      adminAutoFetchTimer = setTimeout(() => {
        autoFetchAdminVideoDetails({ forceOverwrite: false });
      }, 550);
    }
  } else {
    if (adminAutoFetchTimer) clearTimeout(adminAutoFetchTimer);
    preview.hidden = true;
    setAdminVideoFetchStatus("");
  }
}

function openPlaylistEditor(playlist = null) {
  document.getElementById("adminVideoEditorPanel").hidden = true;
  const secPanel = document.getElementById("adminSectionEditorPanel");
  if (secPanel) secPanel.hidden = true;
  const panel = document.getElementById("adminPlaylistEditorPanel");
  const titleEl = document.getElementById("adminPlaylistFormTitle");
  showAdminBoxError("adminPlaylistFormError", "");

  document.getElementById("adminPlaylistEditId").value = playlist ? String(playlist.ID || "") : "";
  document.getElementById("adminPlaylistTitle").value = playlist ? playlist.Title || "" : "";
  document.getElementById("adminPlaylistUrl").value = playlist ? playlist.YouTube_URL || "" : "";
  document.getElementById("adminPlaylistCategory").value = playlist ? playlist.Category || "" : "Series";
  const preacherEl = document.getElementById("adminPlaylistPreacher");
  if (preacherEl) preacherEl.value = playlist ? playlist.Preacher || "" : "";
  const dateEl = document.getElementById("adminPlaylistDate");
  if (dateEl) dateEl.value = playlist ? toDateInputValue(playlist.Date_Added || playlist.Date) : "";
  document.getElementById("adminPlaylistFirstVideo").value = playlist ? playlist.First_Video_ID || "" : "";
  document.getElementById("adminPlaylistThumb").value = playlist ? playlist.Thumbnail_URL || "" : "";
  document.getElementById("adminPlaylistDescription").value = playlist ? playlist.Description || "" : "";
  document.getElementById("adminPlaylistVisible").checked = playlist ? playlist.Visible !== false : true;
  document.getElementById("adminPlaylistFeatured").checked = playlist ? Boolean(playlist.Featured) : false;

  if (titleEl) titleEl.textContent = playlist ? "Edit Playlist" : "Add New Playlist";
  updateAdminPlaylistPreview();
  if (panel) {
    panel.hidden = false;
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function updateAdminPlaylistPreview() {
  const urlVal = document.getElementById("adminPlaylistUrl")?.value.trim() || "";
  const firstVidVal = document.getElementById("adminPlaylistFirstVideo")?.value.trim() || "";
  const thumbVal = document.getElementById("adminPlaylistThumb")?.value.trim() || "";
  const preview = document.getElementById("adminPlaylistPreview");
  const img = document.getElementById("adminPlaylistPreviewImg");
  const text = document.getElementById("adminPlaylistPreviewText");
  if (!preview || !img || !text) return;

  const customThumb = safeImageURL(thumbVal);
  const sampleVid = extractAnyYouTubeVideoId(firstVidVal) || extractAnyYouTubeVideoId(urlVal);
  const listId = extractYouTubeListIdFromUrl(urlVal);

  if (customThumb) {
    img.src = customThumb;
    text.textContent = listId ? `Playlist ID: ${listId} (custom thumbnail)` : "Custom playlist thumbnail";
    preview.hidden = false;
  } else if (sampleVid) {
    img.src = getPreferredThumbnail(sampleVid);
    text.textContent = listId ? `Playlist ID: ${listId} · Sample video: ${sampleVid}` : `Sample video ID: ${sampleVid}`;
    preview.hidden = false;
  } else {
    preview.hidden = true;
  }
}

/* ==========================================================
   LIVE SERVICE BROADCAST & COUNTDOWN BANNER (SHALOM TABERNACLE)
========================================================== */

const DEFAULT_CHURCH_SERVICES = [
  {
    id: "sunday_morning",
    scheduleType: "weekly",
    specificDate: "",
    day: 0,
    startTime: "09:30",
    endTime: "13:00",
    startHour: 9,
    startMin: 30,
    endHour: 13,
    endMin: 0,
    tabLabel: "Sun 9:30 AM",
    nameEn: "Sunday Morning Service",
    nameTe: "ఆదివారం ఉదయకాల ఆరాధన",
    descEn: "Worship & Ministry Service",
    descTe: "ఉదయకాల ఆరాధన & వాక్య పరిచర్య",
    preacher: "",
    visible: true
  },
  {
    id: "sunday_evening",
    scheduleType: "weekly",
    specificDate: "",
    day: 0,
    startTime: "18:30",
    endTime: "20:30",
    startHour: 18,
    startMin: 30,
    endHour: 20,
    endMin: 30,
    tabLabel: "Sun 6:30 PM",
    nameEn: "Sunday Evening Service",
    nameTe: "ఆదివారం సాయంకాల ఆరాధన",
    descEn: "Evening Praise & Word",
    descTe: "సాయంకాల స్తుతి & వాక్యం",
    preacher: "",
    visible: true
  },
  {
    id: "wednesday_fasting",
    scheduleType: "weekly",
    specificDate: "",
    day: 3,
    startTime: "10:30",
    endTime: "13:00",
    startHour: 10,
    startMin: 30,
    endHour: 13,
    endMin: 0,
    tabLabel: "Wed 10:30 AM",
    nameEn: "Wednesday Fasting & Prayer",
    nameTe: "బుధవారం ఉపవాస ప్రార్థన",
    descEn: "Fasting & Intercession Prayer",
    descTe: "ఉపవాస & మధ్యవర్తిత్వ ప్రార్థన",
    preacher: "",
    visible: true
  },
  {
    id: "friday_cottage",
    scheduleType: "weekly",
    specificDate: "",
    day: 5,
    startTime: "19:00",
    endTime: "21:00",
    startHour: 19,
    startMin: 0,
    endHour: 21,
    endMin: 0,
    tabLabel: "Fri 7:00 PM",
    nameEn: "Friday Cottage Meeting",
    nameTe: "శుక్రవారం ప్రార్థన కూటం",
    descEn: "Cottage Prayer & Fellowship",
    descTe: "కాటేజ్ కూటం & సహవాసం",
    preacher: "",
    visible: true
  }
];

const SERVICE_DAYS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SERVICE_DAYS_SHORT_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SERVICE_DAYS_TE = ["ఆదివారం", "సోమవారం", "మంగళవారం", "బుధవారం", "గురువారం", "శుక్రవారం", "శనివారం"];
const SERVICE_MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

let selectedServiceTab = "auto";
let adminServiceConfirmDeleteId = "";
let liveSettingsState = {
  mode: "auto",
  liveUrl: "",
  liveTitle: "Sunday Morning Worship & Ministry Service",
  preacher: "Pas. Joel. P",
  location: "Visakhapatnam",
  services: DEFAULT_CHURCH_SERVICES.map(s => ({ ...s }))
};

let liveTickerInterval = null;

function getAllServicesList() {
  if (Array.isArray(liveSettingsState.services)) {
    return liveSettingsState.services;
  }
  return DEFAULT_CHURCH_SERVICES;
}

function getVisibleServicesList() {
  return getAllServicesList().filter(s => s && s.visible !== false);
}

function formatServiceTime12h(hour, min) {
  const h = Number(hour) || 0;
  const m = Number(min) || 0;
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 || 12;
  return `${String(h12).padStart(2, "0")}:${String(m).padStart(2, "0")} ${ampm}`;
}

function formatSpecificDateLabel(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ""))) return dateStr || "";
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayShort = SERVICE_DAYS_SHORT_EN[dt.getUTCDay()] || "";
  const monShort = SERVICE_MONTHS_EN[m - 1] || "";
  return `${dayShort}, ${monShort} ${d}, ${y}`;
}

function formatServiceDayHeading(svc, isTe = false) {
  if (svc.scheduleType === "date" && svc.specificDate) {
    const [, m, d] = svc.specificDate.split("-").map(Number);
    const monShort = SERVICE_MONTHS_EN[(m || 1) - 1] || "";
    return `${monShort} ${d || ""}`;
  }
  const dayIdx = Number.isInteger(svc.day) ? svc.day : Number(svc.day) || 0;
  return isTe ? (SERVICE_DAYS_TE[dayIdx] || SERVICE_DAYS_TE[0]) : (SERVICE_DAYS_EN[dayIdx] || SERVICE_DAYS_EN[0]);
}

function getServiceTimeDisplay(svc, isTe = false) {
  const startLabel = formatServiceTime12h(svc.startHour, svc.startMin);
  if (svc.scheduleType === "date" && svc.specificDate) {
    return `${formatSpecificDateLabel(svc.specificDate)} at ${startLabel} IST`;
  }
  const dayIdx = Number.isInteger(svc.day) ? svc.day : Number(svc.day) || 0;
  if (isTe) {
    return `${SERVICE_DAYS_TE[dayIdx] || SERVICE_DAYS_TE[0]} ${startLabel} IST`;
  }
  return `${SERVICE_DAYS_EN[dayIdx] || SERVICE_DAYS_EN[0]} at ${startLabel} IST`;
}

function getServiceTabLabel(svc, isTe = false) {
  if (svc.tabLabel && svc.tabLabel.trim()) {
    if (isTe && svc.id === "sunday_morning" && svc.tabLabel === "Sun 9:30 AM") return t("tabSunMorning");
    if (isTe && svc.id === "sunday_evening" && svc.tabLabel === "Sun 6:30 PM") return t("tabSunEvening");
    if (isTe && svc.id === "wednesday_fasting" && svc.tabLabel === "Wed 10:30 AM") return t("tabWedFasting");
    if (isTe && svc.id === "friday_cottage" && svc.tabLabel === "Fri 7:00 PM") return t("tabFriCottage");
    return svc.tabLabel.trim();
  }
  const startLabel = formatServiceTime12h(svc.startHour, svc.startMin);
  if (svc.scheduleType === "date" && svc.specificDate) {
    const [, m, d] = svc.specificDate.split("-").map(Number);
    return `${SERVICE_MONTHS_EN[(m || 1) - 1] || ""} ${d} · ${startLabel}`;
  }
  const dayShort = SERVICE_DAYS_SHORT_EN[svc.day] || "Sun";
  return `${dayShort} ${startLabel}`;
}

function getIndianStandardTime(date = new Date()) {
  const utcMs = date.getTime() + date.getTimezoneOffset() * 60000;
  return new Date(utcMs + 330 * 60000);
}

function getIstDateKey(istDate) {
  const y = istDate.getFullYear();
  const m = String(istDate.getMonth() + 1).padStart(2, "0");
  const d = String(istDate.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function checkCurrentServiceWindow(istNow) {
  const services = getVisibleServicesList();
  const currentDay = istNow.getDay();
  const currentDateKey = getIstDateKey(istNow);
  const currentTotalMin = istNow.getHours() * 60 + istNow.getMinutes();

  for (const svc of services) {
    const startTotalMin = (Number(svc.startHour) || 0) * 60 + (Number(svc.startMin) || 0);
    const endTotalMin = (Number(svc.endHour) || 0) * 60 + (Number(svc.endMin) || 0);
    if (currentTotalMin < startTotalMin || currentTotalMin >= endTotalMin) continue;

    if (svc.scheduleType === "date") {
      if (svc.specificDate === currentDateKey) return svc;
    } else if (Number(svc.day) === currentDay) {
      return svc;
    }
  }
  return null;
}

function getTimeUntilService(svc, istNow) {
  if (svc.scheduleType === "date" && /^\d{4}-\d{2}-\d{2}$/.test(svc.specificDate || "")) {
    const [y, m, d] = svc.specificDate.split("-").map(Number);
    const target = new Date(y, m - 1, d, Number(svc.startHour) || 0, Number(svc.startMin) || 0, 0, 0);
    const diffMs = target.getTime() - istNow.getTime();
    if (diffMs <= 0) {
      return {
        service: svc,
        diffMs: 0,
        isPast: true,
        days: 0,
        hours: 0,
        mins: 0,
        secs: 0
      };
    }
    const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diffMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const mins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
    const secs = Math.floor((diffMs % (1000 * 60)) / 1000);
    return {
      service: svc,
      diffMs,
      isPast: false,
      days: Math.max(0, days),
      hours: Math.max(0, hours),
      mins: Math.max(0, mins),
      secs: Math.max(0, secs)
    };
  }

  const currentDay = istNow.getDay();
  const currentTotalMin = istNow.getHours() * 60 + istNow.getMinutes();
  const currentSec = istNow.getSeconds();

  let dayDiff = (Number(svc.day) || 0) - currentDay;
  const startTotalMin = (Number(svc.startHour) || 0) * 60 + (Number(svc.startMin) || 0);

  if (dayDiff < 0 || (dayDiff === 0 && currentTotalMin >= startTotalMin)) {
    dayDiff += 7;
  }

  const diffMin = dayDiff * 24 * 60 + (startTotalMin - currentTotalMin);
  const diffMs = (diffMin * 60 - currentSec) * 1000;

  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diffMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const mins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
  const secs = Math.floor((diffMs % (1000 * 60)) / 1000);

  return {
    service: svc,
    diffMs,
    isPast: false,
    days: Math.max(0, days),
    hours: Math.max(0, hours),
    mins: Math.max(0, mins),
    secs: Math.max(0, secs)
  };
}

function findNextUpcomingService(istNow) {
  const services = getVisibleServicesList();
  if (!services.length) {
    return null;
  }

  let minDiffMs = Infinity;
  let bestCandidate = null;

  for (const svc of services) {
    const res = getTimeUntilService(svc, istNow);
    if (!res.isPast && res.diffMs > 0 && res.diffMs < minDiffMs) {
      minDiffMs = res.diffMs;
      bestCandidate = res;
    }
  }

  if (!bestCandidate) {
    bestCandidate = getTimeUntilService(services[0], istNow);
  }

  return bestCandidate;
}

function playSacredChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(659.25, now);
    gain1.gain.setValueAtTime(0, now);
    gain1.gain.linearRampToValueAtTime(0.18, now + 0.04);
    gain1.gain.exponentialRampToValueAtTime(0.0001, now + 1.2);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 1.2);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(830.61, now + 0.14);
    gain2.gain.setValueAtTime(0, now + 0.14);
    gain2.gain.linearRampToValueAtTime(0.15, now + 0.18);
    gain2.gain.exponentialRampToValueAtTime(0.0001, now + 1.5);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.14);
    osc2.stop(now + 1.5);
  } catch {}
}

function getNextServiceOccurrenceWindow(svc) {
  const istNow = getIndianStandardTime();
  let targetStart;
  if (svc.scheduleType === "date" && /^\d{4}-\d{2}-\d{2}$/.test(svc.specificDate || "")) {
    const [y, m, d] = svc.specificDate.split("-").map(Number);
    targetStart = new Date(y, m - 1, d, Number(svc.startHour) || 0, Number(svc.startMin) || 0, 0, 0);
  } else {
    const countdown = getTimeUntilService(svc, istNow);
    targetStart = new Date(istNow.getTime() + countdown.diffMs);
  }
  const startTotalMin = (Number(svc.startHour) || 0) * 60 + (Number(svc.startMin) || 0);
  const endTotalMin = (Number(svc.endHour) || 0) * 60 + (Number(svc.endMin) || 0);
  const durationMin = Math.max(30, endTotalMin - startTotalMin);
  const targetEnd = new Date(targetStart.getTime() + durationMin * 60000);

  const fmt = (dt) =>
    `${dt.getFullYear()}${String(dt.getMonth() + 1).padStart(2, "0")}${String(dt.getDate()).padStart(2, "0")}T${String(dt.getHours()).padStart(2, "0")}${String(dt.getMinutes()).padStart(2, "0")}00`;

  return `${fmt(targetStart)}/${fmt(targetEnd)}`;
}

function openGoogleCalendarForService(svc) {
  if (!svc) return;
  const isTe = getPreferredLanguage() === "te";
  const svcName = isTe ? (svc.nameTe || svc.nameEn) : svc.nameEn;
  const preacher = svc.preacher || liveSettingsState.preacher || "Pas. Joel. P";
  const location = liveSettingsState.location || "Visakhapatnam";
  const title = `Shalom Tabernacle — ${svcName}`;
  const desc = `${svc.descEn || "Church service"} with ${preacher} at Shalom Tabernacle, ${location}. Everyone is warmly welcome to attend in person or watch online!`;
  const loc = `Shalom Tabernacle, ${location}, Andhra Pradesh`;
  const dates = getNextServiceOccurrenceWindow(svc);

  const calUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${encodeURIComponent(dates)}&ctz=Asia/Kolkata&details=${encodeURIComponent(desc)}&location=${encodeURIComponent(loc)}`;
  window.open(calUrl, "_blank", "noopener");
}

function renderLiveServicesUI() {
  const tabsContainer = document.getElementById("liveTabsContainer");
  const schedGrid = document.getElementById("liveSchedGrid");
  const visibleServices = getVisibleServicesList();
  const isTelugu = getPreferredLanguage() === "te";

  if (
    selectedServiceTab !== "auto" &&
    !visibleServices.some(s => s.id === selectedServiceTab)
  ) {
    selectedServiceTab = "auto";
  }

  if (tabsContainer) {
    const autoTab = `
      <button type="button" class="live-tab-btn${selectedServiceTab === "auto" ? " active" : ""}" data-service-tab="auto" id="liveTabAuto">
        <span data-i18n="tabAutoUpcoming">${escapeHTML(t("tabAutoUpcoming"))}</span>
      </button>
    `;
    const serviceTabs = visibleServices.map((svc) => {
      const activeClass = selectedServiceTab === svc.id ? " active" : "";
      const label = getServiceTabLabel(svc, isTelugu);
      return `
        <button type="button" class="live-tab-btn${activeClass}" data-service-tab="${escapeHTML(svc.id)}">
          <span>${escapeHTML(label)}</span>
        </button>
      `;
    }).join("");
    tabsContainer.innerHTML = autoTab + serviceTabs;
  }

  if (schedGrid) {
    if (!visibleServices.length) {
      schedGrid.innerHTML = `<p class="empty">${escapeHTML(isTelugu ? "సేవల సమయాలు ఇంకా అందుబాటులో లేవు." : "No services scheduled right now.")}</p>`;
    } else {
      const selectLabel = t("selectServiceBtn");
      const calLabel = isTelugu ? "📅 క్యాలెండర్" : "📅 Calendar";
      schedGrid.innerHTML = visibleServices.map((svc) => {
        const dayTitle = formatServiceDayHeading(svc, isTelugu);
        const startText = `${formatServiceTime12h(svc.startHour, svc.startMin)} IST`;
        const endText = `${formatServiceTime12h(svc.endHour, svc.endMin)} IST`;
        const title = isTelugu ? (svc.nameTe || svc.nameEn) : svc.nameEn;
        const desc = isTelugu ? (svc.descTe || svc.descEn) : svc.descEn;
        return `
          <div class="live-sched-card" data-card-service="${escapeHTML(svc.id)}">
            <div class="live-sched-card-top">
              <span class="live-sched-card-day">${escapeHTML(dayTitle)}</span>
              <span class="live-sched-card-badge">${escapeHTML(startText)}</span>
            </div>
            <h5 class="live-sched-card-title">${escapeHTML(title)}</h5>
            <p class="live-sched-card-desc">${escapeHTML(desc || "Worship & Ministry Service")}</p>
            <div class="live-sched-card-time">⏱ ${escapeHTML(formatServiceTime12h(svc.startHour, svc.startMin))} – ${escapeHTML(endText)}</div>
            <div class="live-sched-card-actions">
              <button type="button" class="live-sched-btn-sm btn-quick-select" data-select-svc="${escapeHTML(svc.id)}">${escapeHTML(selectLabel)}</button>
              <button type="button" class="live-sched-btn-sm btn-quick-cal" data-cal-svc="${escapeHTML(svc.id)}">${escapeHTML(calLabel)}</button>
            </div>
          </div>
        `;
      }).join("");
    }
  }
}

let liveStatusPollInterval = null;
let liveStatusInFlight = false;

async function fetchLiveStatus() {
  if (liveStatusInFlight || document.visibilityState !== "visible") return;
  const auth = window.shalomAuth;
  if (!auth || !auth.isAuthenticated()) return;
  if (typeof auth.hasConfiguredBackend === "function" && !auth.hasConfiguredBackend()) return;
  if (!auth.getToken()) return;
  const host = String(window.location.hostname || "").toLowerCase();
  if (
    host.endsWith(".github.io") ||
    window.location.protocol === "file:" ||
    window.location.protocol === "capacitor:" ||
    (host === "localhost" && window.location.port === "")
  ) {
    return;
  }
  liveStatusInFlight = true;
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
  try {
    const opts = { cache: "no-store", signal: controller ? controller.signal : undefined };
    const res = typeof auth.fetch === "function"
      ? await auth.fetch("./api/live-status", opts)
      : await fetch("./api/live-status", opts);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.settings) {
        liveSettingsState = {
          ...liveSettingsState,
          ...data.settings,
          services: Array.isArray(data.settings.services)
            ? data.settings.services
            : liveSettingsState.services
        };
        renderLiveServicesUI();
        updateLiveBannerUI();
      }
    }
  } catch {} finally {
    if (timer) clearTimeout(timer);
    liveStatusInFlight = false;
  }
}

function updateLiveBannerUI() {
  const cardInner = document.getElementById("liveCardInner");
  const badgeLive = document.getElementById("liveStatusBadgeLive");
  const badgeUpcoming = document.getElementById("liveStatusBadgeUpcoming");
  const badgeText = document.getElementById("liveStatusBadgeText");
  const joinBtn = document.getElementById("liveJoinStreamBtn");
  const calBtn = document.getElementById("liveAddToCalendarBtn");
  const radarConsole = document.getElementById("liveRadarConsole");
  const countdownBlock = document.getElementById("liveCountdownBlock");
  if (!cardInner) return;

  const istNow = getIndianStandardTime();
  const isTelugu = getPreferredLanguage() === "te";
  const visibleServices = getVisibleServicesList();

  let isLiveNow = false;
  let activeWindowService = null;

  if (liveSettingsState.mode === "live") {
    isLiveNow = true;
  } else if (liveSettingsState.mode === "off") {
    isLiveNow = false;
  } else {
    activeWindowService = checkCurrentServiceWindow(istNow);
    if (activeWindowService) {
      isLiveNow = true;
    }
  }

  let currentDisplayService = null;
  let currentCountdown = null;

  if (selectedServiceTab !== "auto") {
    const found = visibleServices.find(s => s.id === selectedServiceTab);
    if (found) {
      currentDisplayService = found;
      currentCountdown = getTimeUntilService(found, istNow);
    } else {
      selectedServiceTab = "auto";
    }
  }

  if (!currentDisplayService) {
    const upcoming = findNextUpcomingService(istNow);
    if (upcoming) {
      currentDisplayService = upcoming.service;
      currentCountdown = upcoming;
    }
  }

  const activePreacher =
    (currentDisplayService && currentDisplayService.preacher) ||
    liveSettingsState.preacher ||
    "Pas. Joel. P";

  document.querySelectorAll("[data-service-tab]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.serviceTab === selectedServiceTab);
  });

  document.querySelectorAll(".live-sched-card").forEach(card => {
    const svcId = card.dataset.cardService;
    card.classList.toggle("is-active-target", Boolean(currentDisplayService && svcId === currentDisplayService.id));
  });

  const titleEl = document.getElementById("liveBannerTitle");
  const preacherEl = document.getElementById("liveBannerPreacher");
  const timeEl = document.getElementById("liveBannerTime");
  const descEl = document.getElementById("liveBannerDesc");

  if (preacherEl) preacherEl.textContent = activePreacher;

  if (isLiveNow) {
    cardInner.classList.add("is-live");
    if (badgeLive) badgeLive.hidden = false;
    if (badgeUpcoming) badgeUpcoming.hidden = true;
    if (joinBtn) joinBtn.hidden = false;
    if (calBtn) calBtn.hidden = true;
    if (radarConsole) radarConsole.hidden = false;
    if (countdownBlock) countdownBlock.hidden = true;

    const liveName = activeWindowService
      ? (isTelugu ? (activeWindowService.nameTe || activeWindowService.nameEn) : activeWindowService.nameEn)
      : (isTelugu ? "ప్రత్యక్ష ఆరాధన" : "Live Church Service");
    const liveTitle = liveSettingsState.liveTitle || (isTelugu ? `${liveName} - ప్రత్యక్ష ప్రసారం` : `${liveName} - Live Broadcast`);

    if (titleEl) titleEl.textContent = liveTitle;
    if (timeEl) timeEl.textContent = isTelugu ? "ఇప్పుడు ప్రసారమవుతోంది · ప్రత్యక్షం" : "Broadcasting Live from Sanctuary";
    if (descEl) descEl.textContent = isTelugu ? "వాక్య పరిచర్య & ఆరాధన" : "Worship & Ministry in progress";
  } else {
    cardInner.classList.remove("is-live");
    if (badgeLive) badgeLive.hidden = true;
    if (badgeUpcoming) badgeUpcoming.hidden = false;
    if (joinBtn) joinBtn.hidden = true;
    if (calBtn) calBtn.hidden = !currentDisplayService;
    if (radarConsole) radarConsole.hidden = true;
    if (countdownBlock) countdownBlock.hidden = false;

    if (badgeText) {
      badgeText.textContent = selectedServiceTab === "auto"
        ? t("upcomingServiceLabel")
        : t("selectedServiceLabel");
    }

    if (currentDisplayService) {
      if (titleEl) titleEl.textContent = isTelugu ? (currentDisplayService.nameTe || currentDisplayService.nameEn) : currentDisplayService.nameEn;
      if (timeEl) timeEl.textContent = getServiceTimeDisplay(currentDisplayService, isTelugu);
      if (descEl) descEl.textContent = isTelugu ? (currentDisplayService.descTe || currentDisplayService.descEn) : currentDisplayService.descEn;
    } else {
      if (titleEl) titleEl.textContent = isTelugu ? "షాలోమ్ టబర్నికల్ ఆరాధన" : "Shalom Tabernacle Worship";
      if (timeEl) timeEl.textContent = isTelugu ? "సమయాలు త్వరలో ప్రకటించబడతాయి" : "Service timings will be updated soon";
      if (descEl) descEl.textContent = isTelugu ? "విశాఖపట్నం" : "Visakhapatnam";
    }

    const daysEl = document.getElementById("countdownDays");
    const hoursEl = document.getElementById("countdownHours");
    const minsEl = document.getElementById("countdownMins");
    const secsEl = document.getElementById("countdownSecs");

    if (currentCountdown) {
      if (daysEl) daysEl.textContent = String(currentCountdown.days).padStart(2, "0");
      if (hoursEl) hoursEl.textContent = String(currentCountdown.hours).padStart(2, "0");
      if (minsEl) minsEl.textContent = String(currentCountdown.mins).padStart(2, "0");
      if (secsEl) secsEl.textContent = String(currentCountdown.secs).padStart(2, "0");
    } else {
      if (daysEl) daysEl.textContent = "00";
      if (hoursEl) hoursEl.textContent = "00";
      if (minsEl) minsEl.textContent = "00";
      if (secsEl) secsEl.textContent = "00";
    }
  }
}

function initLiveBroadcastFeature() {
  if (!document.getElementById("liveBroadcastCard")) return;
  const joinBtn = document.getElementById("liveJoinStreamBtn");
  const schedToggleBtn = document.getElementById("liveScheduleToggleBtn");
  const schedToggleText = document.getElementById("liveScheduleToggleText");
  const drawer = document.getElementById("liveScheduleDrawer");
  const calendarBtn = document.getElementById("liveAddToCalendarBtn");
  const reminderBtn = document.getElementById("liveNotifyReminderBtn");
  const reminderText = document.getElementById("liveReminderBtnText");
  const tabsContainer = document.getElementById("liveTabsContainer");
  const schedGrid = document.getElementById("liveSchedGrid");

  const isReminded = localStorage.getItem("shalom_live_reminder_enabled") === "1";
  if (reminderText && isReminded) {
    reminderText.textContent = t("reminderActiveBtn");
  }

  renderLiveServicesUI();

  // Delegated click handler for dynamic service selector tabs
  tabsContainer?.addEventListener("click", (e) => {
    const tabBtn = e.target.closest("[data-service-tab]");
    if (!tabBtn) return;
    selectedServiceTab = tabBtn.dataset.serviceTab || "auto";
    updateLiveBannerUI();
  });

  // Delegated click handler for dynamic timetable drawer cards
  schedGrid?.addEventListener("click", (e) => {
    const selectBtn = e.target.closest(".btn-quick-select");
    if (selectBtn) {
      e.stopPropagation();
      const svcId = selectBtn.dataset.selectSvc;
      if (svcId) {
        selectedServiceTab = svcId;
        updateLiveBannerUI();
        document.getElementById("liveBroadcastCard")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      return;
    }

    const calActionBtn = e.target.closest(".btn-quick-cal");
    if (calActionBtn) {
      e.stopPropagation();
      const svcId = calActionBtn.dataset.calSvc;
      const svc = getVisibleServicesList().find(s => s.id === svcId);
      if (svc) openGoogleCalendarForService(svc);
      return;
    }

    const card = e.target.closest(".live-sched-card[data-card-service]");
    if (card) {
      selectedServiceTab = card.dataset.cardService || "auto";
      updateLiveBannerUI();
      document.getElementById("liveBroadcastCard")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });

  // Join Live Button
  joinBtn?.addEventListener("click", () => {
    const liveUrl = liveSettingsState.liveUrl;
    const title = liveSettingsState.liveTitle || "Shalom Tabernacle Live Service";
    if (liveUrl) {
      const vid = extractAnyYouTubeVideoId(liveUrl);
      openVideoPlayer({
        title,
        subtitle: `${liveSettingsState.preacher || "Pas. Joel. P"} · Visakhapatnam`,
        url: liveUrl,
        type: "video",
        videoId: vid || "",
        thumbnail: vid ? getPreferredThumbnail(vid) : "./logo.png"
      });
    } else {
      const firstVid = libraryData?.videos?.[0];
      if (firstVid) {
        openVideoPlayer({
          title: `🔴 Live: ${firstVid.title}`,
          subtitle: firstVid.subtitle,
          url: firstVid.url,
          type: "video",
          videoId: firstVid.videoId || "",
          thumbnail: firstVid.thumbnail || "./logo.png"
        });
      } else {
        window.open("https://www.youtube.com", "_blank", "noopener");
      }
    }
  });

  // Schedule Drawer Toggle
  schedToggleBtn?.addEventListener("click", () => {
    if (!drawer) return;
    drawer.hidden = !drawer.hidden;
    const isTe = getPreferredLanguage() === "te";
    if (schedToggleText) {
      schedToggleText.textContent = drawer.hidden
        ? (isTe ? "వారపు సమయాలు & వివరాలు ▾" : "Weekly Timetable & Info ▾")
        : (isTe ? "సమయాలు మూసివేయండి ▴" : "Close Timetable ▴");
    }
  });

  // Add to Calendar Button
  calendarBtn?.addEventListener("click", () => {
    const istNow = getIndianStandardTime();
    const visibleServices = getVisibleServicesList();
    let targetSvc = visibleServices[0] || null;
    if (selectedServiceTab !== "auto") {
      targetSvc = visibleServices.find(s => s.id === selectedServiceTab) || targetSvc;
    } else {
      const next = findNextUpcomingService(istNow);
      if (next) targetSvc = next.service;
    }
    if (targetSvc) {
      openGoogleCalendarForService(targetSvc);
    }
  });

  // Reminder Toggle Button with Harmonic Sacred Chime
  reminderBtn?.addEventListener("click", async () => {
    const active = localStorage.getItem("shalom_live_reminder_enabled") === "1";
    if (active) {
      localStorage.removeItem("shalom_live_reminder_enabled");
      if (reminderText) reminderText.textContent = t("setReminderBtn");
      showToast(getPreferredLanguage() === "te" ? "రిమైండర్ తీసివేయబడింది" : "Reminder removed");
    } else {
      localStorage.setItem("shalom_live_reminder_enabled", "1");
      if (reminderText) reminderText.textContent = t("reminderActiveBtn");
      playSacredChime();
      if ("Notification" in window && Notification.permission === "default") {
        try {
          await Notification.requestPermission();
        } catch {}
      }
      showToast(t("reminderActiveToast"));
    }
  });

  fetchLiveStatus();
  updateLiveBannerUI();

  if (liveTickerInterval) clearInterval(liveTickerInterval);
  liveTickerInterval = setInterval(() => {
    if (document.visibilityState !== "visible") return;
    const homeView = document.getElementById("home");
    if (!homeView || !homeView.classList.contains("active")) return;
    updateLiveBannerUI();
  }, 1000);

  if (liveStatusPollInterval) clearInterval(liveStatusPollInterval);
  liveStatusPollInterval = setInterval(() => {
    fetchLiveStatus();
  }, 60000);
}

function toggleAdminServiceScheduleFields() {
  const typeEl = document.getElementById("adminSvcScheduleType");
  const dayWrap = document.getElementById("adminSvcDayWrap");
  const dateWrap = document.getElementById("adminSvcDateWrap");
  const dateInput = document.getElementById("adminSvcDateInput");
  const isDate = typeEl && typeEl.value === "date";
  if (dayWrap) dayWrap.hidden = isDate;
  if (dateWrap) dateWrap.hidden = !isDate;
  if (dateInput) dateInput.required = Boolean(isDate);
}

function openAdminServiceForm(service = null) {
  const wrap = document.getElementById("adminServiceFormWrap");
  const titleEl = document.getElementById("adminServiceFormTitle");
  const editIdEl = document.getElementById("adminServiceEditId");
  const nameEnEl = document.getElementById("adminSvcNameEn");
  const nameTeEl = document.getElementById("adminSvcNameTe");
  const tabLabelEl = document.getElementById("adminSvcTabLabel");
  const typeEl = document.getElementById("adminSvcScheduleType");
  const dayEl = document.getElementById("adminSvcDaySelect");
  const dateEl = document.getElementById("adminSvcDateInput");
  const startEl = document.getElementById("adminSvcStartTime");
  const endEl = document.getElementById("adminSvcEndTime");
  const preacherEl = document.getElementById("adminSvcPreacher");
  const descEl = document.getElementById("adminSvcDescEn");
  const visEl = document.getElementById("adminSvcVisible");

  showAdminBoxError("adminServicesError", "");
  if (!wrap) return;

  if (service) {
    if (titleEl) titleEl.textContent = "Edit Service Option";
    if (editIdEl) editIdEl.value = service.id || "";
    if (nameEnEl) nameEnEl.value = service.nameEn || "";
    if (nameTeEl) nameTeEl.value = service.nameTe && service.nameTe !== service.nameEn ? service.nameTe : "";
    if (tabLabelEl) tabLabelEl.value = service.tabLabel || "";
    if (typeEl) typeEl.value = service.scheduleType === "date" ? "date" : "weekly";
    if (dayEl) dayEl.value = String(Number.isInteger(service.day) ? service.day : 0);
    if (dateEl) dateEl.value = service.specificDate || "";
    if (startEl) startEl.value = service.startTime || `${String(service.startHour || 9).padStart(2, "0")}:${String(service.startMin || 0).padStart(2, "0")}`;
    if (endEl) endEl.value = service.endTime || `${String(service.endHour || 11).padStart(2, "0")}:${String(service.endMin || 30).padStart(2, "0")}`;
    if (preacherEl) preacherEl.value = service.preacher || "";
    if (descEl) descEl.value = service.descEn || "";
    if (visEl) visEl.checked = service.visible !== false;
  } else {
    if (titleEl) titleEl.textContent = "Add New Service Option";
    if (editIdEl) editIdEl.value = "";
    if (nameEnEl) nameEnEl.value = "";
    if (nameTeEl) nameTeEl.value = "";
    if (tabLabelEl) tabLabelEl.value = "";
    if (typeEl) typeEl.value = "weekly";
    if (dayEl) dayEl.value = "0";
    if (dateEl) dateEl.value = "";
    if (startEl) startEl.value = "09:30";
    if (endEl) endEl.value = "11:30";
    if (preacherEl) preacherEl.value = "";
    if (descEl) descEl.value = "";
    if (visEl) visEl.checked = true;
  }

  toggleAdminServiceScheduleFields();
  wrap.hidden = false;
  wrap.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function closeAdminServiceForm() {
  const wrap = document.getElementById("adminServiceFormWrap");
  if (wrap) wrap.hidden = true;
  showAdminBoxError("adminServicesError", "");
}

function renderAdminServicesList() {
  const listEl = document.getElementById("adminServicesList");
  if (!listEl) return;
  const services = getAllServicesList();
  if (!services.length) {
    listEl.innerHTML = `<p class="empty">No service options configured yet. Click "+ Add Service" above to add one for the Home tab.</p>`;
    return;
  }

  listEl.innerHTML = services.map((svc) => {
    const isVisible = svc.visible !== false;
    const scheduleBadge = svc.scheduleType === "date" && svc.specificDate
      ? formatSpecificDateLabel(svc.specificDate)
      : `Every ${SERVICE_DAYS_EN[svc.day] || "Sunday"}`;
    const timeRange = `${formatServiceTime12h(svc.startHour, svc.startMin)} – ${formatServiceTime12h(svc.endHour, svc.endMin)} IST`;
    const isArmed = adminServiceConfirmDeleteId === svc.id;
    return `
      <div class="admin-service-card${isVisible ? "" : " is-hidden-service"}" data-service-id="${escapeHTML(svc.id)}">
        <div class="admin-service-info">
          <div class="admin-service-title-row">
            <span class="admin-service-title">${escapeHTML(svc.nameEn)}</span>
            <span class="admin-badge ${isVisible ? "visible" : "hidden-badge"}">${isVisible ? "On Home Tab" : "Hidden"}</span>
          </div>
          <div class="admin-service-meta">
            ${escapeHTML(scheduleBadge)} · ${escapeHTML(timeRange)}${svc.preacher ? ` · ${escapeHTML(svc.preacher)}` : ""}
            ${svc.tabLabel ? ` · Tab: "${escapeHTML(svc.tabLabel)}"` : ""}
          </div>
        </div>
        <div class="admin-service-actions">
          <button type="button" class="admin-btn-sm" data-admin-svc-action="edit" data-svc-id="${escapeHTML(svc.id)}">Edit</button>
          <button type="button" class="admin-btn-sm" data-admin-svc-action="toggle-visible" data-svc-id="${escapeHTML(svc.id)}">${isVisible ? "Hide" : "Show"}</button>
          ${isArmed
            ? `<button type="button" class="admin-btn-sm danger-solid" data-admin-svc-action="confirm-delete" data-svc-id="${escapeHTML(svc.id)}">Confirm Delete</button>`
            : `<button type="button" class="admin-btn-sm danger" data-admin-svc-action="ask-delete" data-svc-id="${escapeHTML(svc.id)}">Delete</button>`
          }
        </div>
      </div>
    `;
  }).join("");
}

function applyAdminSettingsToHomeAndList(settings) {
  if (!settings) return;
  liveSettingsState = {
    ...liveSettingsState,
    ...settings,
    services: Array.isArray(settings.services) ? settings.services : liveSettingsState.services
  };
  renderLiveServicesUI();
  updateLiveBannerUI();
  renderAdminServicesList();
}

async function loadAdminLiveSettingsInApp() {
  const { ok, data } = await adminApiFetch("./api/live-status");
  if (!ok || !data?.settings) return;
  const s = data.settings;
  liveSettingsState = {
    ...liveSettingsState,
    ...s,
    services: Array.isArray(s.services) ? s.services : liveSettingsState.services
  };

  const modeEl = document.getElementById("adminLiveModeSelect");
  const urlEl = document.getElementById("adminLiveUrlInput");
  const titleEl = document.getElementById("adminLiveTitleInput");
  const preacherEl = document.getElementById("adminLivePreacherInput");
  const locEl = document.getElementById("adminLiveLocationInput");
  const statusBox = document.getElementById("adminLiveStatusBox");

  if (modeEl) modeEl.value = s.mode || "auto";
  if (urlEl) urlEl.value = s.liveUrl || "";
  if (titleEl) titleEl.value = s.liveTitle || "";
  if (preacherEl) preacherEl.value = s.preacher || "";
  if (locEl) locEl.value = s.location || "";

  if (statusBox) {
    statusBox.textContent =
      s.mode === "live"
        ? "🔴 Broadcast Status: LIVE NOW is currently active on the Home screen."
        : s.mode === "off"
        ? "⏸ Broadcast Status: Standby / Countdown is forced."
        : "⏱ Broadcast Status: Auto-Schedule (Live during church service hours).";
  }

  renderLiveServicesUI();
  updateLiveBannerUI();
  renderAdminServicesList();
}

function openPhotoEditor(photo = null) {
  const panel = document.getElementById("adminPhotoEditorPanel");
  if (!panel) return;
  document.getElementById("adminVideoEditorPanel").hidden = true;
  document.getElementById("adminPlaylistEditorPanel").hidden = true;
  const secPanel = document.getElementById("adminSectionEditorPanel");
  if (secPanel) secPanel.hidden = true;

  adminPendingPhotoUpload = null;
  showAdminBoxError("adminPhotoFormError", "");

  const isEdit = Boolean(photo && photo.ID);
  document.getElementById("adminPhotoFormTitle").textContent = isEdit ? "Edit Church Photo" : "Upload Church Photo";
  document.getElementById("adminPhotoEditId").value = isEdit ? (photo.ID || "") : "";
  document.getElementById("adminPhotoTitle").value = isEdit ? (photo.Title || "") : "";
  document.getElementById("adminPhotoCategory").value = isEdit ? (photo.Category || "Church Life") : "Church Life";
  document.getElementById("adminPhotoOrder").value =
    isEdit && photo.Order !== undefined && photo.Order !== null && photo.Order !== ""
      ? String(photo.Order)
      : String((adminLibraryState.photos?.length || 0) + 1);
  document.getElementById("adminPhotoUrl").value = isEdit ? (photo.Full_URL || photo.Thumbnail_URL || "") : "";
  document.getElementById("adminPhotoDescription").value = isEdit ? (photo.Description || "") : "";
  document.getElementById("adminPhotoVisible").checked = isEdit ? photo.Visible !== false : true;
  document.getElementById("adminPhotoFeatured").checked = isEdit ? Boolean(photo.Featured) : true;

  const fileInput = document.getElementById("adminPhotoFileInput");
  if (fileInput) fileInput.value = "";
  const preview = document.getElementById("adminPhotoPreview");
  const previewImg = document.getElementById("adminPhotoPreviewImg");
  const infoEl = document.getElementById("adminPhotoCompressionInfo");
  if (preview && previewImg && infoEl) {
    const existingThumb = isEdit ? resolvePhotoImageURL(photo, false) : "";
    if (existingThumb) {
      previewImg.referrerPolicy = "no-referrer";
      previewImg.src = existingThumb;
      infoEl.textContent = "Existing photo loaded. Pick a new file above to replace it.";
      preview.hidden = false;
    } else {
      preview.hidden = true;
    }
  }

  panel.hidden = false;
  panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function initPastorAdmin() {
  const adminView = document.getElementById("admin");
  if (!adminView) return;

  adminView.addEventListener("click", (event) => {
    const toggleBtn = event.target.closest(".admin-toggle-pw[data-target]");
    if (toggleBtn) {
      const target = document.getElementById(toggleBtn.dataset.target);
      if (target) {
        const isPw = target.type === "password";
        target.type = isPw ? "text" : "password";
        toggleBtn.textContent = isPw ? "Hide" : "Show";
      }
      return;
    }

    const tabBtn = event.target.closest("[data-admin-tab]");
    if (tabBtn) {
      const targetTab = tabBtn.dataset.adminTab;
      adminActiveTab =
        targetTab === "qr" ? "qr" :
        targetTab === "photos" ? "photos" :
        targetTab === "sections" ? "sections" :
        targetTab === "playlists" ? "playlists" : "videos";
      document.getElementById("adminTabVideosBtn")?.classList.toggle("active", adminActiveTab === "videos");
      document.getElementById("adminTabPhotosBtn")?.classList.toggle("active", adminActiveTab === "photos");
      document.getElementById("adminTabPlaylistsBtn")?.classList.toggle("active", adminActiveTab === "playlists");
      document.getElementById("adminTabSectionsBtn")?.classList.toggle("active", adminActiveTab === "sections");
      document.getElementById("adminTabQrBtn")?.classList.toggle("active", adminActiveTab === "qr");
      document.getElementById("adminVideoEditorPanel").hidden = true;
      document.getElementById("adminPlaylistEditorPanel").hidden = true;
      const secPanel = document.getElementById("adminSectionEditorPanel");
      if (secPanel) secPanel.hidden = true;
      const photoPanel = document.getElementById("adminPhotoEditorPanel");
      if (photoPanel) photoPanel.hidden = true;
      adminConfirmDeleteKey = "";
      resetAdminMemberDeleteConfirm();
      renderAdminStats();
      renderAdminItems();
      if (adminActiveTab === "qr") {
        loadAdminQrAndDevices();
      }
      return;
    }

    const memberPageBtn = event.target.closest("[data-admin-member-page]");
    if (memberPageBtn && !memberPageBtn.disabled) {
      const nextPage = parseInt(memberPageBtn.dataset.adminMemberPage || "1", 10);
      if (Number.isFinite(nextPage) && nextPage >= 1) {
        adminMembersPage = nextPage;
        resetAdminMemberDeleteConfirm();
        renderAdminDevicesList();
      }
      return;
    }

    const pendingPageBtn = event.target.closest("[data-admin-pending-page]");
    if (pendingPageBtn && !pendingPageBtn.disabled) {
      const nextPage = parseInt(pendingPageBtn.dataset.adminPendingPage || "1", 10);
      if (Number.isFinite(nextPage) && nextPage >= 1) {
        adminPendingPage = nextPage;
        resetAdminMemberDeleteConfirm();
        renderAdminDevicesList();
      }
      return;
    }

    const actionBtn = event.target.closest("[data-admin-action]");
    if (!actionBtn) return;
    const action = actionBtn.dataset.adminAction;
    const id = actionBtn.dataset.id || "";

    if (action === "approve-member") {
      if (!isUnifiedAuthActive() || !id) return;
      resetAdminMemberDeleteConfirm();
      actionBtn.disabled = true;
      actionBtn.textContent = "Approving...";
      window.shalomAuth.gasPost("approveMember", { memberId: id }).then(async ({ ok, data }) => {
        if (ok && data?.success) {
          showToast("Member approved — access granted");
          await loadAdminQrAndDevices();
        } else {
          actionBtn.disabled = false;
          actionBtn.textContent = "Approve";
          showToast(data?.message || "Could not approve member");
        }
      });
    } else if (action === "reject-member" || action === "revoke-device") {
      if (!isUnifiedAuthActive() || !id) return;
      resetAdminMemberDeleteConfirm();
      const prevLabel = actionBtn.textContent;
      actionBtn.disabled = true;
      actionBtn.textContent = "Updating...";
      window.shalomAuth.gasPost("rejectMember", { memberId: id }).then(async ({ ok, data }) => {
        if (ok && data?.success) {
          showToast("Member access rejected / revoked");
          await loadAdminQrAndDevices();
        } else {
          actionBtn.disabled = false;
          actionBtn.textContent = prevLabel || "Reject";
          showToast(data?.message || "Could not update member");
        }
      });
    } else if (action === "delete-member") {
      if (!isUnifiedAuthActive() || !id) return;
      if (adminConfirmDeleteMemberId !== id) {
        resetAdminMemberDeleteConfirm();
        adminConfirmDeleteMemberId = id;
        adminConfirmDeleteMemberTimer = setTimeout(() => {
          adminConfirmDeleteMemberId = "";
          adminConfirmDeleteMemberTimer = null;
          renderAdminDevicesList();
        }, 4000);
        renderAdminDevicesList();
        return;
      }
      resetAdminMemberDeleteConfirm();
      actionBtn.disabled = true;
      actionBtn.textContent = "Deleting...";
      window.shalomAuth.gasPost("deleteMember", { memberId: id }).then(async ({ ok, data }) => {
        if (ok && data?.success) {
          showToast("Member deleted");
          await loadAdminQrAndDevices();
        } else {
          actionBtn.disabled = false;
          actionBtn.textContent = "Delete";
          showToast(data?.message || "Could not delete member (redeploy Code.gs if needed)");
        }
      });
    } else if (action === "edit") {
      if (adminActiveTab === "photos") {
        const photo = (adminLibraryState.photos || []).find(ph => ph.ID === id);
        if (photo) openPhotoEditor(photo);
      } else if (adminActiveTab === "sections") {
        const sec = (adminLibraryState.sections || []).find(s => s.ID === id);
        if (sec) openSectionEditor(sec);
      } else if (adminActiveTab === "videos") {
        const video = adminLibraryState.videos.find(v => v.ID === id);
        if (video) openVideoEditor(video);
      } else {
        const playlist = adminLibraryState.playlists.find(p => p.ID === id);
        if (playlist) openPlaylistEditor(playlist);
      }
    } else if (action === "copy-sheet-row") {
      const sec = (adminLibraryState.sections || []).find(s => s.ID === id);
      if (!sec) return;
      const vidMap = new Map();
      (adminLibraryState.videos || []).forEach(v => {
        const yt = extractYouTubeID(v);
        if (v.ID && yt) vidMap.set(String(v.ID), yt);
      });
      const resolvedRefs = (Array.isArray(sec.Video_IDs) ? sec.Video_IDs : [])
        .map(ref => vidMap.get(String(ref)) || String(ref || "").trim())
        .filter(Boolean);
      const cleanCell = val => String(val ?? "").replace(/[\t\r\n]+/g, " ").trim();
      const tsvRow = [
        cleanCell(sec.ID),
        cleanCell(sec.Title),
        cleanCell(sec.Subtitle),
        cleanCell(sec.Description),
        cleanCell(resolvedRefs.join(",")),
        cleanCell(sec.Category_Filter),
        cleanCell(sec.Layout === "grid" ? "grid" : "row"),
        cleanCell(Number(sec.Order) || 1),
        cleanCell(sec.Date_Added || new Date().toISOString().slice(0, 10)),
        sec.Visible === false ? "FALSE" : "TRUE"
      ].join("\t");
      const done = () => showToast("Row copied! Paste into row A of your Google Sheet Sections tab.");
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        navigator.clipboard.writeText(tsvRow).then(done).catch(() => {
          const ta = document.createElement("textarea");
          ta.value = tsvRow;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
          done();
        });
      } else {
        const ta = document.createElement("textarea");
        ta.value = tsvRow;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        done();
      }
    } else if (action === "move-up" || action === "move-down") {
      const sorted = (adminLibraryState.sections || [])
        .slice()
        .sort((a, b) => (Number(a.Order) || 0) - (Number(b.Order) || 0));
      const idx = sorted.findIndex(s => s.ID === id);
      const swapIdx = action === "move-up" ? idx - 1 : idx + 1;
      if (idx === -1 || swapIdx < 0 || swapIdx >= sorted.length) return;

      // Capture last server-confirmed order once before a rapid click burst.
      if (!window.__shalomSectionReorderBaseline) {
        window.__shalomSectionReorderBaseline = new Map(
          sorted.map((s, i) => [s.ID, Number(s.Order) || (i + 1)])
        );
        window.__shalomSectionReorderBackup = sorted.map(s => ({ ...s }));
      }

      [sorted[idx], sorted[swapIdx]] = [sorted[swapIdx], sorted[idx]];
      sorted.forEach((s, i) => { s.Order = i + 1; });

      const applySectionOrderEverywhere = (nextSections) => {
        adminLibraryState.sections = nextSections;
        if (libraryData && typeof libraryData === "object") {
          const orderMap = new Map(nextSections.map((s) => [String(s.ID || ""), Number(s.Order) || 0]));
          const existing = Array.isArray(libraryData.sections) ? libraryData.sections : [];
          const updatedHomeSections = existing.length
            ? existing.map((s) => orderMap.has(String(s.ID || "")) ? { ...s, Order: orderMap.get(String(s.ID || "")) } : s)
            : nextSections.filter((s) => s.Visible !== false && String(s.Visible).toLowerCase() !== "false");
          updatedHomeSections.sort((a, b) => (Number(a.Order) || 0) - (Number(b.Order) || 0));
          libraryData.sections = updatedHomeSections;
          renderHomeCustomSections(libraryData.sections, libraryData.videos || []);
          try {
            localStorage.setItem(CACHE_KEY, JSON.stringify({ data: libraryData, time: Date.now() }));
          } catch {}
        }
        renderAdminItems();
      };

      // Update Admin AND Home screen IMMEDIATELY (0ms) so arrow clicks feel instant.
      applySectionOrderEverywhere(sorted);

      if (window.__shalomSectionReorderTimer) {
        clearTimeout(window.__shalomSectionReorderTimer);
      }

      if (isUnifiedAuthActive()) {
        window.__shalomSectionReorderTimer = setTimeout(async () => {
          const baseline = window.__shalomSectionReorderBaseline || new Map();
          const backup = window.__shalomSectionReorderBackup || null;
          const current = (adminLibraryState.sections || [])
            .slice()
            .sort((a, b) => (Number(a.Order) || 0) - (Number(b.Order) || 0));
          const changed = current.filter((sec, i) => (baseline.get(sec.ID) ?? -1) !== (i + 1));
          window.__shalomSectionReorderBaseline = null;
          window.__shalomSectionReorderBackup = null;

          if (!changed.length) return;
          const results = await Promise.all(
            changed.map((sec) =>
              window.shalomAuth.gasPost("upsertSection", {
                id: sec.ID,
                item: {
                  ID: sec.ID,
                  Title: sec.Title || "",
                  Subtitle: sec.Subtitle || "",
                  Description: sec.Description || "",
                  Video_IDs: JSON.stringify(Array.isArray(sec.Video_IDs) ? sec.Video_IDs : []),
                  Category_Filter: sec.Category_Filter || "",
                  Layout: sec.Layout === "grid" ? "grid" : "row",
                  Order: Number(sec.Order) || 1,
                  Date_Added: sec.Date_Added || new Date().toISOString().slice(0, 10),
                  Visible: sec.Visible !== false
                }
              })
            )
          );
          const failed = results.find(r => !r.ok);
          if (failed) {
            if (backup && !window.__shalomSectionReorderBaseline) {
              applySectionOrderEverywhere(backup);
            }
            showToast(failed.data?.message || "Could not reorder sections");
            return;
          }
          showToast("Section order saved");
          if (typeof loadLibrary === "function") {
            loadLibrary(true);
          }
        }, 400);
        return;
      }

      window.__shalomSectionReorderTimer = setTimeout(() => {
        const backup = window.__shalomSectionReorderBackup || null;
        const orderIds = (adminLibraryState.sections || [])
          .slice()
          .sort((a, b) => (Number(a.Order) || 0) - (Number(b.Order) || 0))
          .map(s => s.ID);
        window.__shalomSectionReorderBaseline = null;
        window.__shalomSectionReorderBackup = null;
        adminApiFetch("./api/admin/sections/reorder", {
          method: "POST",
          body: JSON.stringify({ orderIds })
        }).then(({ ok, data }) => {
          if (ok && data.success) {
            showToast("Section order updated");
            loadLibrary(true);
          } else {
            if (backup) {
              applySectionOrderEverywhere(backup);
            }
            showToast(data.message || "Could not reorder sections");
          }
        });
      }, 300);
    } else if (action === "toggle-visible") {
      const list =
        adminActiveTab === "photos"
          ? adminLibraryState.photos || []
          : adminActiveTab === "sections"
          ? adminLibraryState.sections || []
          : adminActiveTab === "videos"
          ? adminLibraryState.videos
          : adminLibraryState.playlists;
      const item = list.find(entry => entry.ID === id);
      if (!item) return;
      const nextVisible = item.Visible === false;

      if (isUnifiedAuthActive()) {
        const gasAction =
          adminActiveTab === "photos"
            ? "upsertPhoto"
            : adminActiveTab === "sections"
            ? "upsertSection"
            : adminActiveTab === "videos"
            ? "upsertVideo"
            : "upsertPlaylist";
        const updatedItem = { ...item, Visible: nextVisible };
        if (adminActiveTab === "sections") {
          updatedItem.Video_IDs = JSON.stringify(Array.isArray(item.Video_IDs) ? item.Video_IDs : []);
        }
        window.shalomAuth.gasPost(gasAction, { id, item: updatedItem }).then(async ({ ok, data }) => {
          if (ok && data?.success) {
            showToast(nextVisible ? "Now visible & synced" : "Hidden from library & synced");
            await loadAdminLibrary();
            loadLibrary(true);
          } else {
            showToast(data?.message || "Could not update visibility");
          }
        });
        return;
      }

      const endpoint =
        adminActiveTab === "sections"
          ? `./api/admin/sections/${encodeURIComponent(id)}`
          : adminActiveTab === "videos"
          ? `./api/admin/videos/${encodeURIComponent(id)}`
          : `./api/admin/playlists/${encodeURIComponent(id)}`;
      adminApiFetch(endpoint, {
        method: "PUT",
        body: JSON.stringify({ Visible: nextVisible })
      }).then(async ({ ok, data }) => {
        if (ok && data.success) {
          showToast(formatSheetSyncToast(nextVisible ? "Now visible" : "Hidden from library", data.sheetSync));
          await loadAdminLibrary();
          loadLibrary(true);
        } else {
          showToast(data.message || "Could not update visibility");
        }
      });
    } else if (action === "ask-delete") {
      adminConfirmDeleteKey = `${adminActiveTab}:${id}`;
      renderAdminItems();
    } else if (action === "cancel-delete") {
      adminConfirmDeleteKey = "";
      renderAdminItems();
    } else if (action === "confirm-delete") {
      if (isUnifiedAuthActive()) {
        const gasAction =
          adminActiveTab === "photos"
            ? "deletePhoto"
            : adminActiveTab === "sections"
            ? "deleteSection"
            : adminActiveTab === "videos"
            ? "deleteVideo"
            : "deletePlaylist";
        window.shalomAuth.gasPost(gasAction, { id }).then(async ({ ok, data }) => {
          adminConfirmDeleteKey = "";
          if (ok && data?.success) {
            const deletedLabel =
              adminActiveTab === "photos"
                ? "Photo deleted"
                : adminActiveTab === "sections"
                ? "Custom section deleted"
                : adminActiveTab === "videos"
                ? "Video deleted"
                : "Playlist deleted";
            showToast(`${deletedLabel} & synced`);
            await loadAdminLibrary();
            loadLibrary(true);
          } else {
            showToast(data?.message || "Delete failed");
            renderAdminItems();
          }
        });
        return;
      }

      const endpoint =
        adminActiveTab === "sections"
          ? `./api/admin/sections/${encodeURIComponent(id)}`
          : adminActiveTab === "videos"
          ? `./api/admin/videos/${encodeURIComponent(id)}`
          : `./api/admin/playlists/${encodeURIComponent(id)}`;
      adminApiFetch(endpoint, { method: "DELETE" }).then(async ({ ok, data }) => {
        adminConfirmDeleteKey = "";
        if (ok && data.success) {
          const deletedLabel =
            adminActiveTab === "sections"
              ? "Custom section deleted"
              : adminActiveTab === "videos"
              ? "Video deleted"
              : "Playlist deleted";
          showToast(formatSheetSyncToast(deletedLabel, data.sheetSync));
          await loadAdminLibrary();
          loadLibrary(true);
        } else {
          showToast(data.message || "Delete failed");
          renderAdminItems();
        }
      });
    }
  });

  document.getElementById("adminSetupForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    showAdminBoxError("adminSetupError", "");
    const pw = document.getElementById("adminSetupPassword").value;
    const confirmPw = document.getElementById("adminSetupConfirm").value;

    if (pw.length < 8) {
      showAdminBoxError("adminSetupError", "Password must be at least 8 characters long.");
      return;
    }
    if (pw !== confirmPw) {
      showAdminBoxError("adminSetupError", "Passwords do not match.");
      return;
    }

    const { ok, data } = await adminApiFetch("./api/admin/setup", {
      method: "POST",
      body: JSON.stringify({ password: pw })
    });

    if (ok && data.success && data.token) {
      adminBearerToken = data.token;
      document.getElementById("adminSetupForm").reset();
      showToast("Pastor Admin password saved");
      setAdminScreen("dashboard");
      await loadAdminLibrary();
      loadLibrary(true);
    } else {
      showAdminBoxError("adminSetupError", data.message || "Setup failed.");
    }
  });

  document.getElementById("adminLoginForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    showAdminBoxError("adminLoginError", "");
    const usernameInput = document.getElementById("adminLoginUsername");
    const pwInput = document.getElementById("adminLoginPassword");
    const username = String(usernameInput?.value || "").trim().toLowerCase();
    const pw = String(pwInput?.value || "");

    if (isUnifiedAuthActive()) {
      if (!username || !pw) {
        showAdminBoxError("adminLoginError", "Please enter your Admin username and password.");
        return;
      }
      const { ok, data } = await window.shalomAuth.gasPost(
        "adminLogin",
        { username, password: pw },
        { omitToken: true, skipAutoLogout: true }
      );
      if (ok && data.success && data.token && data.user) {
        if (pwInput) pwInput.value = "";
        adminBearerToken = data.token;
        if (typeof window.shalomAuth.applySession === "function") {
          window.shalomAuth.applySession(data.user, data.token, data.expiresAt, { isFreshLogin: false });
        }
        showToast("Welcome, Pastor");
        setAdminScreen("dashboard");
        await loadAdminLibrary();
        loadLibrary(true);
      } else {
        showAdminBoxError("adminLoginError", data.message || "Invalid Admin username or password.");
      }
      return;
    }

    const { ok, data } = await adminApiFetch("./api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password: pw })
    });

    if (ok && data.success && data.token) {
      adminBearerToken = data.token;
      pwInput.value = "";
      showToast("Welcome, Pastor");
      setAdminScreen("dashboard");
      await loadAdminLibrary();
      loadLibrary(true);
    } else if (data.needsSetup) {
      setAdminScreen("setup");
    } else {
      showAdminBoxError("adminLoginError", data.message || "Incorrect password.");
    }
  });

  document.getElementById("adminLogoutBtn")?.addEventListener("click", async () => {
    adminBearerToken = null;
    adminConfirmDeleteKey = "";
    const hideEl = (id) => {
      const node = document.getElementById(id);
      if (node) node.hidden = true;
    };
    hideEl("adminVideoEditorPanel");
    hideEl("adminSectionEditorPanel");
    hideEl("adminPlaylistEditorPanel");
    hideEl("adminQrDevicesPanel");
    hideEl("adminViewerPwPanel");
    hideEl("adminChangePwPanel");
    hideEl("adminSheetSyncPanel");
    hideEl("adminLivePanel");
    clearAdminQrToken();
    if (window.shalomAuth && typeof window.shalomAuth.logout === "function") {
      await window.shalomAuth.logout();
      return;
    }
    setAdminScreen("login");
    showToast("Signed out of Pastor Admin");
  });

  document.getElementById("adminNewItemBtn")?.addEventListener("click", () => {
    if (adminActiveTab === "qr") {
      generateNewUniversalQr();
    } else if (adminActiveTab === "photos") {
      openPhotoEditor(null);
    } else if (adminActiveTab === "sections") {
      openSectionEditor(null);
    } else if (adminActiveTab === "videos") {
      openVideoEditor(null);
    } else {
      openPlaylistEditor(null);
    }
  });

  document.getElementById("adminRefreshBtn")?.addEventListener("click", async () => {
    await loadAdminLibrary(true);
    loadLibrary(true);
    showToast("Library synced");
  });

  document.getElementById("adminSheetSyncToggleBtn")?.addEventListener("click", () => {
    const panel = document.getElementById("adminSheetSyncPanel");
    if (panel) panel.hidden = !panel.hidden;
  });

  document.getElementById("adminCloseSheetSyncBtn")?.addEventListener("click", () => {
    const panel = document.getElementById("adminSheetSyncPanel");
    if (panel) panel.hidden = true;
  });

  // Pastor Admin Live Broadcast Controls
  document.getElementById("adminLiveToggleBtn")?.addEventListener("click", () => {
    const panel = document.getElementById("adminLivePanel");
    if (panel) {
      panel.hidden = !panel.hidden;
      if (!panel.hidden) {
        loadAdminLiveSettingsInApp();
      }
    }
    showAdminBoxError("adminLiveError", "");
  });

  document.getElementById("adminCloseLivePanelBtn")?.addEventListener("click", () => {
    const panel = document.getElementById("adminLivePanel");
    if (panel) panel.hidden = true;
  });

  document.getElementById("adminTestLiveBtn")?.addEventListener("click", () => {
    const liveUrl = document.getElementById("adminLiveUrlInput")?.value.trim();
    if (!liveUrl) {
      showAdminBoxError("adminLiveError", "Please enter a YouTube video or live URL to test.");
      return;
    }
    const vid = extractAnyYouTubeVideoId(liveUrl);
    if (!vid) {
      showAdminBoxError("adminLiveError", "Could not extract a valid YouTube video ID from this URL.");
      return;
    }
    openVideoPlayer({
      title: document.getElementById("adminLiveTitleInput")?.value.trim() || "Live Worship Service",
      subtitle: `${document.getElementById("adminLivePreacherInput")?.value.trim() || "Pas. Joel. P"} · Visakhapatnam`,
      url: liveUrl,
      type: "video",
      videoId: vid,
      thumbnail: getPreferredThumbnail(vid)
    });
  });

  document.getElementById("adminLiveForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    showAdminBoxError("adminLiveError", "");
    const saveBtn = document.getElementById("adminSaveLiveBtn");
    const payload = {
      mode: document.getElementById("adminLiveModeSelect")?.value || "auto",
      liveUrl: document.getElementById("adminLiveUrlInput")?.value.trim() || "",
      liveTitle: document.getElementById("adminLiveTitleInput")?.value.trim() || "",
      preacher: document.getElementById("adminLivePreacherInput")?.value.trim() || "",
      location: document.getElementById("adminLiveLocationInput")?.value.trim() || ""
    };

    if (saveBtn) saveBtn.disabled = true;
    try {
      const { ok, data } = await adminApiFetch("./api/admin/live-status", {
        method: "POST",
        body: JSON.stringify(payload)
      });

      if (ok && data?.success) {
        showToast("Live broadcast settings saved");
        if (data.settings) {
          applyAdminSettingsToHomeAndList(data.settings);
        }
        await loadAdminLiveSettingsInApp();
      } else {
        showAdminBoxError("adminLiveError", data?.message || "Failed to save live settings.");
      }
    } catch {
      showAdminBoxError("adminLiveError", "Network error while saving live settings.");
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });

  // Pastor Admin: Customize Home Service Options CRUD
  document.getElementById("adminAddServiceBtn")?.addEventListener("click", () => {
    openAdminServiceForm(null);
  });

  document.getElementById("adminCancelServiceBtn")?.addEventListener("click", () => {
    closeAdminServiceForm();
  });

  document.getElementById("adminSvcScheduleType")?.addEventListener("change", toggleAdminServiceScheduleFields);

  document.getElementById("adminResetServicesBtn")?.addEventListener("click", async () => {
    showAdminBoxError("adminServicesError", "");
    const resetBtn = document.getElementById("adminResetServicesBtn");
    if (resetBtn) resetBtn.disabled = true;
    try {
      const { ok, data } = await adminApiFetch("./api/admin/services/reset", { method: "POST" });
      if (ok && data?.success) {
        adminServiceConfirmDeleteId = "";
        closeAdminServiceForm();
        applyAdminSettingsToHomeAndList(data.settings);
        showToast("Default service options restored");
      } else {
        showAdminBoxError("adminServicesError", data?.message || "Could not restore default services.");
      }
    } catch {
      showAdminBoxError("adminServicesError", "Network error while resetting services.");
    } finally {
      if (resetBtn) resetBtn.disabled = false;
    }
  });

  document.getElementById("adminServiceForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    showAdminBoxError("adminServicesError", "");
    const saveBtn = document.getElementById("adminSaveServiceBtn");
    const editId = document.getElementById("adminServiceEditId")?.value.trim() || "";
    const scheduleType = document.getElementById("adminSvcScheduleType")?.value === "date" ? "date" : "weekly";

    const payload = {
      nameEn: document.getElementById("adminSvcNameEn")?.value.trim() || "",
      nameTe: document.getElementById("adminSvcNameTe")?.value.trim() || "",
      tabLabel: document.getElementById("adminSvcTabLabel")?.value.trim() || "",
      scheduleType,
      day: Number(document.getElementById("adminSvcDaySelect")?.value || 0),
      specificDate: scheduleType === "date" ? (document.getElementById("adminSvcDateInput")?.value || "") : "",
      startTime: document.getElementById("adminSvcStartTime")?.value || "09:30",
      endTime: document.getElementById("adminSvcEndTime")?.value || "11:30",
      preacher: document.getElementById("adminSvcPreacher")?.value.trim() || "",
      descEn: document.getElementById("adminSvcDescEn")?.value.trim() || "",
      visible: document.getElementById("adminSvcVisible")?.checked !== false
    };

    const endpoint = editId
      ? `./api/admin/services/${encodeURIComponent(editId)}`
      : "./api/admin/services";
    const method = editId ? "PUT" : "POST";

    if (saveBtn) saveBtn.disabled = true;
    try {
      const { ok, data } = await adminApiFetch(endpoint, {
        method,
        body: JSON.stringify(payload)
      });
      if (ok && data?.success) {
        closeAdminServiceForm();
        if (data.settings) {
          applyAdminSettingsToHomeAndList(data.settings);
        } else {
          await loadAdminLiveSettingsInApp();
        }
        showToast(editId ? "Service updated on Home tab" : "Service added to Home tab");
      } else {
        showAdminBoxError("adminServicesError", data?.message || "Could not save service option.");
      }
    } catch {
      showAdminBoxError("adminServicesError", "Network error while saving service.");
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });

  document.getElementById("adminServicesList")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-admin-svc-action]");
    if (!btn) return;
    const action = btn.dataset.adminSvcAction;
    const svcId = btn.dataset.svcId || "";
    const services = getAllServicesList();
    const svc = services.find(s => s.id === svcId);

    if (action === "edit" && svc) {
      openAdminServiceForm(svc);
      return;
    }

    if (action === "toggle-visible" && svc) {
      showAdminBoxError("adminServicesError", "");
      const nextVisible = svc.visible === false;
      const { ok, data } = await adminApiFetch(`./api/admin/services/${encodeURIComponent(svcId)}`, {
        method: "PUT",
        body: JSON.stringify({ visible: nextVisible })
      });
      if (ok && data?.success) {
        if (data.settings) applyAdminSettingsToHomeAndList(data.settings);
        showToast(nextVisible ? "Service shown on Home tab" : "Service hidden from Home tab");
      } else {
        showAdminBoxError("adminServicesError", data?.message || "Could not update service visibility.");
      }
      return;
    }

    if (action === "ask-delete") {
      adminServiceConfirmDeleteId = svcId;
      renderAdminServicesList();
      return;
    }

    if (action === "confirm-delete") {
      showAdminBoxError("adminServicesError", "");
      const { ok, data } = await adminApiFetch(`./api/admin/services/${encodeURIComponent(svcId)}`, {
        method: "DELETE"
      });
      adminServiceConfirmDeleteId = "";
      if (ok && data?.success) {
        if (data.settings) applyAdminSettingsToHomeAndList(data.settings);
        showToast("Service option deleted");
      } else {
        showAdminBoxError("adminServicesError", data?.message || "Could not delete service.");
        renderAdminServicesList();
      }
    }
  });

  document.getElementById("adminCopyScriptBtn")?.addEventListener("click", async () => {
    const snippetEl = document.getElementById("adminAppsScriptSnippet");
    const code = snippetEl ? snippetEl.textContent : "";
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      showToast(t("sheetScriptCopiedToast"));
    } catch {
      const ta = document.createElement("textarea");
      ta.value = code;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      showToast(t("sheetScriptCopiedToast"));
    }
  });

  document.getElementById("adminChangePwToggleBtn")?.addEventListener("click", () => {
    const panel = document.getElementById("adminChangePwPanel");
    if (panel) panel.hidden = !panel.hidden;
    showAdminBoxError("adminChangePwError", "");
  });

  document.getElementById("adminClosePwPanelBtn")?.addEventListener("click", () => {
    document.getElementById("adminChangePwPanel").hidden = true;
  });

  document.getElementById("adminChangePwForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    showAdminBoxError("adminChangePwError", "");
    const currentPassword = document.getElementById("adminCurrentPwInput").value;
    const newPassword = document.getElementById("adminNewPwInput").value;

    if (isUnifiedAuthActive()) {
      const { ok, data } = await window.shalomAuth.gasPost("changeAdminPassword", {
        currentPassword,
        newPassword
      });
      if (ok && data.success) {
        if (data.token && data.user && typeof window.shalomAuth.applySession === "function") {
          adminBearerToken = data.token;
          window.shalomAuth.applySession(data.user, data.token, data.expiresAt, { isFreshLogin: false });
        }
        e.target.reset();
        document.getElementById("adminChangePwPanel").hidden = true;
        showToast("Admin password updated & other sessions signed out");
      } else {
        showAdminBoxError("adminChangePwError", data.message || "Could not update password.");
      }
      return;
    }

    const { ok, data } = await adminApiFetch("./api/admin/change-password", {
      method: "POST",
      body: JSON.stringify({ currentPassword, newPassword })
    });

    if (ok && data.success && data.token) {
      adminBearerToken = data.token;
      e.target.reset();
      document.getElementById("adminChangePwPanel").hidden = true;
      showToast("Pastor password updated");
    } else {
      showAdminBoxError("adminChangePwError", data.message || "Could not update password.");
    }
  });

  document.getElementById("adminVideoUrl")?.addEventListener("input", updateAdminVideoPreview);
  document.getElementById("adminFetchVideoDetailsBtn")?.addEventListener("click", () => {
    autoFetchAdminVideoDetails({ forceOverwrite: true });
  });
  document.getElementById("adminPlaylistUrl")?.addEventListener("input", updateAdminPlaylistPreview);
  document.getElementById("adminPlaylistFirstVideo")?.addEventListener("input", updateAdminPlaylistPreview);
  document.getElementById("adminPlaylistThumb")?.addEventListener("input", updateAdminPlaylistPreview);

  document.getElementById("adminCancelVideoBtn")?.addEventListener("click", () => {
    document.getElementById("adminVideoEditorPanel").hidden = true;
  });
  document.getElementById("adminVideoCancelBtn2")?.addEventListener("click", () => {
    document.getElementById("adminVideoEditorPanel").hidden = true;
  });

  document.getElementById("adminCancelPlaylistBtn")?.addEventListener("click", () => {
    document.getElementById("adminPlaylistEditorPanel").hidden = true;
  });
  document.getElementById("adminPlaylistCancelBtn2")?.addEventListener("click", () => {
    document.getElementById("adminPlaylistEditorPanel").hidden = true;
  });

  document.getElementById("adminCancelSectionBtn")?.addEventListener("click", () => {
    const panel = document.getElementById("adminSectionEditorPanel");
    if (panel) panel.hidden = true;
  });
  document.getElementById("adminSectionCancelBtn2")?.addEventListener("click", () => {
    const panel = document.getElementById("adminSectionEditorPanel");
    if (panel) panel.hidden = true;
  });

  document.getElementById("adminCancelPhotoBtn")?.addEventListener("click", () => {
    adminPendingPhotoUpload = null;
    const panel = document.getElementById("adminPhotoEditorPanel");
    if (panel) panel.hidden = true;
  });
  document.getElementById("adminPhotoCancelBtn2")?.addEventListener("click", () => {
    adminPendingPhotoUpload = null;
    const panel = document.getElementById("adminPhotoEditorPanel");
    if (panel) panel.hidden = true;
  });

  document.getElementById("adminPhotoFileInput")?.addEventListener("change", async (e) => {
    showAdminBoxError("adminPhotoFormError", "");
    const file = e.target?.files?.[0];
    if (!file) {
      adminPendingPhotoUpload = null;
      return;
    }
    const preview = document.getElementById("adminPhotoPreview");
    const previewImg = document.getElementById("adminPhotoPreviewImg");
    const infoEl = document.getElementById("adminPhotoCompressionInfo");
    if (preview && infoEl) {
      infoEl.textContent = "Compressing photo to fast WebP...";
      preview.hidden = false;
    }
    try {
      const result = await compressImageFileForUpload(file, { maxDimension: 1600 });
      adminPendingPhotoUpload = result;
      if (previewImg) previewImg.src = result.dataUrl;
      if (infoEl) {
        infoEl.textContent = `Original: ${formatByteSizeShort(result.originalBytes)} → Compressed: ${formatByteSizeShort(result.compressedBytes)} ${result.formatLabel} (${result.width}×${result.height})`;
      }
      const titleEl = document.getElementById("adminPhotoTitle");
      if (titleEl && !titleEl.value.trim()) {
        const cleanName = String(file.name || "")
          .replace(/\.[^.]+$/, "")
          .replace(/[-_]+/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 120);
        if (cleanName) titleEl.value = cleanName;
      }
    } catch (err) {
      adminPendingPhotoUpload = null;
      if (preview) preview.hidden = true;
      showAdminBoxError("adminPhotoFormError", err?.message || "Could not compress this image.");
    }
  });

  document.getElementById("adminSectionVideoSearch")?.addEventListener("input", renderAdminSectionVideoPicker);

  document.getElementById("adminSectionClearSelectionBtn")?.addEventListener("click", () => {
    adminSectionSelectedIds = [];
    renderAdminSectionVideoPicker();
  });

  document.getElementById("adminSectionVideoPicker")?.addEventListener("change", (e) => {
    const cb = e.target.closest(".admin-picker-check");
    if (!cb) return;
    const vidId = String(cb.value || "").trim();
    if (!vidId) return;
    if (cb.checked) {
      if (!adminSectionSelectedIds.includes(vidId)) {
        adminSectionSelectedIds.push(vidId);
      }
    } else {
      adminSectionSelectedIds = adminSectionSelectedIds.filter(id => id !== vidId);
    }
    const card = cb.closest(".admin-picker-card");
    if (card) card.classList.toggle("is-selected", cb.checked);
    const countEl = document.getElementById("adminSectionSelectedCount");
    if (countEl) {
      countEl.textContent = `${adminSectionSelectedIds.length} video${adminSectionSelectedIds.length === 1 ? "" : "s"} selected`;
    }
  });

  document.getElementById("adminGenerateQrBtn")?.addEventListener("click", () => {
    generateNewUniversalQr();
  });

  document.getElementById("adminQrRefreshBtn")?.addEventListener("click", () => {
    loadAdminQrAndDevices();
  });

  document.getElementById("adminDownloadQrBtn")?.addEventListener("click", () => {
    downloadAdminQrPng();
  });

  document.getElementById("adminMemberSearchInput")?.addEventListener("input", () => {
    adminMembersPage = 1;
    resetAdminMemberDeleteConfirm();
    renderAdminDevicesList();
  });

  document.getElementById("adminMemberStatusFilter")?.addEventListener("change", () => {
    adminMembersPage = 1;
    resetAdminMemberDeleteConfirm();
    renderAdminDevicesList();
  });

  document.getElementById("adminSectionQuickAddBtn")?.addEventListener("click", async () => {
    showAdminBoxError("adminSectionFormError", "");
    const urlInput = document.getElementById("adminSectionQuickUrl");
    const titleInput = document.getElementById("adminSectionQuickTitle");
    const btn = document.getElementById("adminSectionQuickAddBtn");
    const ytUrl = urlInput?.value.trim() || "";
    const vidTitle = titleInput?.value.trim() || "";

    if (!ytUrl || !vidTitle) {
      showAdminBoxError("adminSectionFormError", "Enter both a YouTube URL and Video Title to quick-add.");
      return;
    }

    if (btn) btn.disabled = true;
    try {
      const cat = document.getElementById("adminSectionCategoryFilter")?.value.trim() || "Message";
      let ok = false;
      let data = {};
      if (isUnifiedAuthActive()) {
        const ytId = extractAnyYouTubeVideoId(ytUrl) || "";
        const item = {
          Title: vidTitle,
          YouTube_URL: ytUrl,
          YouTube_ID: ytId,
          Category: cat,
          Date_Added: new Date().toISOString().slice(0, 10),
          Visible: true
        };
        ({ ok, data } = await window.shalomAuth.gasPost("upsertVideo", { item }));
      } else {
        ({ ok, data } = await adminApiFetch("./api/admin/videos", {
          method: "POST",
          body: JSON.stringify({
            Title: vidTitle,
            YouTube_URL: ytUrl,
            Category: cat,
            Visible: true
          })
        }));
      }
      const addedVideo = data?.video || data?.item;
      if (ok && data?.success && addedVideo) {
        adminLibraryState.videos.unshift(addedVideo);
        const newId = String(addedVideo.ID || "");
        if (newId && !adminSectionSelectedIds.includes(newId)) {
          adminSectionSelectedIds.unshift(newId);
        }
        if (urlInput) urlInput.value = "";
        if (titleInput) titleInput.value = "";
        renderAdminStats();
        renderAdminSectionVideoPicker();
        showToast("Video added & selected for this section");
      } else {
        showAdminBoxError("adminSectionFormError", data?.message || "Could not quick-add video.");
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById("adminSectionForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    showAdminBoxError("adminSectionFormError", "");
    const saveBtn = document.getElementById("adminSectionSaveBtn");
    const editId = document.getElementById("adminSectionEditId").value.trim();

    const payload = {
      Title: document.getElementById("adminSectionTitle").value.trim(),
      Subtitle: document.getElementById("adminSectionSubtitle").value.trim(),
      Description: document.getElementById("adminSectionDescription").value.trim(),
      Layout: document.getElementById("adminSectionLayout").value || "row",
      Order: Number(document.getElementById("adminSectionOrder").value || 0),
      Category_Filter: document.getElementById("adminSectionCategoryFilter").value.trim(),
      Video_IDs: adminSectionSelectedIds,
      Visible: document.getElementById("adminSectionVisible").checked
    };

    if (saveBtn) saveBtn.disabled = true;
    try {
      let ok = false;
      let data = {};
      if (isUnifiedAuthActive()) {
        const existing = editId ? (adminLibraryState.sections || []).find(s => s.ID === editId) : null;
        const gasItem = {
          ...(existing || {}),
          ...payload,
          ID: editId || undefined,
          Video_IDs: JSON.stringify(adminSectionSelectedIds),
          Date_Added: existing?.Date_Added || new Date().toISOString().slice(0, 10)
        };
        ({ ok, data } = await window.shalomAuth.gasPost("upsertSection", { id: editId || undefined, item: gasItem }));
      } else {
        const endpoint = editId
          ? `./api/admin/sections/${encodeURIComponent(editId)}`
          : "./api/admin/sections";
        const method = editId ? "PUT" : "POST";
        ({ ok, data } = await adminApiFetch(endpoint, {
          method,
          body: JSON.stringify(payload)
        }));
      }

      if (ok && data.success) {
        document.getElementById("adminSectionEditorPanel").hidden = true;
        showToast(isUnifiedAuthActive()
          ? (editId ? "Custom section updated & synced" : "Custom section added & synced")
          : formatSheetSyncToast(editId ? "Custom section updated" : "Custom section added", data.sheetSync));
        await loadAdminLibrary();
        loadLibrary(true);
      } else {
        showAdminBoxError("adminSectionFormError", data.message || "Could not save custom section.");
      }
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });

  document.getElementById("adminVideoForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    showAdminBoxError("adminVideoFormError", "");
    const saveBtn = document.getElementById("adminVideoSaveBtn");
    const editId = document.getElementById("adminVideoEditId").value.trim();

    const payload = {
      Title: document.getElementById("adminVideoTitle").value.trim(),
      YouTube_URL: document.getElementById("adminVideoUrl").value.trim(),
      Audio_URL: document.getElementById("adminVideoAudioUrl")?.value.trim() || "",
      Category: document.getElementById("adminVideoCategory").value.trim() || "Message",
      Preacher: document.getElementById("adminVideoPreacher").value.trim(),
      Date_Added: document.getElementById("adminVideoDate").value.trim(),
      Description: document.getElementById("adminVideoDescription").value.trim(),
      Visible: document.getElementById("adminVideoVisible").checked,
      Featured: document.getElementById("adminVideoFeatured").checked
    };

    const selectedSecIds = new Set(
      Array.from(document.querySelectorAll(".admin-video-sec-check:checked"))
        .map(el => String(el.value || "").trim())
        .filter(Boolean)
    );

    if (saveBtn) saveBtn.disabled = true;
    try {
      let ok = false;
      let data = {};
      if (isUnifiedAuthActive()) {
        const ytId = extractAnyYouTubeVideoId(payload.YouTube_URL) || "";
        const gasItem = {
          ...payload,
          ID: editId || undefined,
          YouTube_ID: ytId,
          Date_Added: payload.Date_Added || new Date().toISOString().slice(0, 10)
        };
        ({ ok, data } = await window.shalomAuth.gasPost("upsertVideo", { id: editId || undefined, item: gasItem }));
      } else {
        const endpoint = editId ? `./api/admin/videos/${encodeURIComponent(editId)}` : "./api/admin/videos";
        const method = editId ? "PUT" : "POST";
        ({ ok, data } = await adminApiFetch(endpoint, {
          method,
          body: JSON.stringify(payload)
        }));
      }

      if (ok && data.success) {
        const savedVideo = data.video || data.item;
        const savedVideoId = String(savedVideo?.ID || editId || "").trim();
        const savedYtId = String(savedVideo?.YouTube_ID || extractAnyYouTubeVideoId(payload.YouTube_URL) || "").trim();

        if (savedVideoId && (adminLibraryState.sections || []).length) {
          for (const sec of adminLibraryState.sections) {
            const currentIds = Array.isArray(sec.Video_IDs) ? [...sec.Video_IDs] : [];
            const currentlyHas =
              currentIds.includes(savedVideoId) || (savedYtId && currentIds.includes(savedYtId));
            const wantsHave = selectedSecIds.has(String(sec.ID || ""));
            if (wantsHave && !currentlyHas) {
              const nextIds = [savedVideoId, ...currentIds];
              if (isUnifiedAuthActive()) {
                await window.shalomAuth.gasPost("upsertSection", {
                  id: sec.ID,
                  item: { ...sec, Video_IDs: JSON.stringify(nextIds) }
                }).catch(() => {});
              } else {
                await adminApiFetch(`./api/admin/sections/${encodeURIComponent(sec.ID)}`, {
                  method: "PUT",
                  body: JSON.stringify({ Video_IDs: nextIds })
                }).catch(() => {});
              }
            } else if (!wantsHave && currentlyHas) {
              const nextIds = currentIds.filter(x => x !== savedVideoId && x !== savedYtId);
              if (nextIds.length || sec.Category_Filter) {
                if (isUnifiedAuthActive()) {
                  await window.shalomAuth.gasPost("upsertSection", {
                    id: sec.ID,
                    item: { ...sec, Video_IDs: JSON.stringify(nextIds) }
                  }).catch(() => {});
                } else {
                  await adminApiFetch(`./api/admin/sections/${encodeURIComponent(sec.ID)}`, {
                    method: "PUT",
                    body: JSON.stringify({ Video_IDs: nextIds })
                  }).catch(() => {});
                }
              }
            }
          }
        }

        document.getElementById("adminVideoEditorPanel").hidden = true;
        showToast(isUnifiedAuthActive()
          ? (editId ? "Video updated & synced" : "Video added & synced")
          : formatSheetSyncToast(editId ? "Video updated" : "Video added", data.sheetSync));
        await loadAdminLibrary();
        loadLibrary(true);
      } else {
        showAdminBoxError("adminVideoFormError", data.message || "Could not save video.");
      }
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });

  document.getElementById("adminPlaylistForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    showAdminBoxError("adminPlaylistFormError", "");
    const saveBtn = document.getElementById("adminPlaylistSaveBtn");
    const editId = document.getElementById("adminPlaylistEditId").value.trim();

    const payload = {
      Title: document.getElementById("adminPlaylistTitle").value.trim(),
      YouTube_URL: document.getElementById("adminPlaylistUrl").value.trim(),
      Category: document.getElementById("adminPlaylistCategory").value.trim(),
      Preacher: document.getElementById("adminPlaylistPreacher")?.value.trim() || "",
      Date_Added: document.getElementById("adminPlaylistDate")?.value.trim() || "",
      First_Video_ID: document.getElementById("adminPlaylistFirstVideo").value.trim(),
      Thumbnail_URL: document.getElementById("adminPlaylistThumb").value.trim(),
      Description: document.getElementById("adminPlaylistDescription").value.trim(),
      Visible: document.getElementById("adminPlaylistVisible").checked,
      Featured: document.getElementById("adminPlaylistFeatured").checked
    };

    if (saveBtn) saveBtn.disabled = true;
    try {
      let ok = false;
      let data = {};
      if (isUnifiedAuthActive()) {
        const gasItem = {
          ...payload,
          ID: editId || undefined,
          Date_Added: payload.Date_Added || new Date().toISOString().slice(0, 10)
        };
        ({ ok, data } = await window.shalomAuth.gasPost("upsertPlaylist", { id: editId || undefined, item: gasItem }));
      } else {
        const endpoint = editId
          ? `./api/admin/playlists/${encodeURIComponent(editId)}`
          : "./api/admin/playlists";
        const method = editId ? "PUT" : "POST";
        ({ ok, data } = await adminApiFetch(endpoint, {
          method,
          body: JSON.stringify(payload)
        }));
      }

      if (ok && data.success) {
        document.getElementById("adminPlaylistEditorPanel").hidden = true;
        showToast(isUnifiedAuthActive()
          ? (editId ? "Playlist updated & synced" : "Playlist added & synced")
          : formatSheetSyncToast(editId ? "Playlist updated" : "Playlist added", data.sheetSync));
        await loadAdminLibrary();
        loadLibrary(true);
      } else {
        showAdminBoxError("adminPlaylistFormError", data.message || "Could not save playlist.");
      }
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });

  document.getElementById("adminPhotoForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    showAdminBoxError("adminPhotoFormError", "");
    const saveBtn = document.getElementById("adminPhotoSaveBtn");
    const editId = document.getElementById("adminPhotoEditId").value.trim();
    const title = document.getElementById("adminPhotoTitle").value.trim();
    const category = document.getElementById("adminPhotoCategory").value.trim() || "Church Life";
    const orderRaw = document.getElementById("adminPhotoOrder").value.trim();
    const manualUrl = document.getElementById("adminPhotoUrl").value.trim();
    const description = document.getElementById("adminPhotoDescription").value.trim();
    const visible = document.getElementById("adminPhotoVisible").checked;
    const featured = document.getElementById("adminPhotoFeatured").checked;

    if (!title) {
      showAdminBoxError("adminPhotoFormError", "Photo title is required.");
      return;
    }
    if (!adminPendingPhotoUpload && !manualUrl) {
      showAdminBoxError("adminPhotoFormError", "Choose a photo from your device or paste an HTTPS image URL.");
      return;
    }
    if (manualUrl && !adminPendingPhotoUpload && !safeImageURL(manualUrl)) {
      showAdminBoxError("adminPhotoFormError", "Image URL must start with https:// or be an uploaded photo.");
      return;
    }
    if (!isUnifiedAuthActive()) {
      showAdminBoxError("adminPhotoFormError", "Direct Drive upload requires Google Apps Script backend connection.");
      return;
    }

    const existing = editId ? (adminLibraryState.photos || []).find(ph => ph.ID === editId) : null;
    const metaItem = {
      ...(existing || {}),
      ID: editId || undefined,
      Title: title,
      Category: category,
      Description: description,
      Order: orderRaw !== "" ? Number(orderRaw) || 0 : "",
      Date_Added: existing?.Date_Added || new Date().toISOString().slice(0, 10),
      Featured: featured,
      Visible: visible
    };

    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = adminPendingPhotoUpload ? "Uploading to Drive..." : "Saving...";
    }
    try {
      let ok = false;
      let data = {};
      if (adminPendingPhotoUpload) {
        ({ ok, data } = await window.shalomAuth.gasPost(
          "uploadPhoto",
          {
            id: editId || undefined,
            mimeType: adminPendingPhotoUpload.mimeType,
            base64Data: adminPendingPhotoUpload.base64Data,
            item: metaItem
          },
          { timeoutMs: 45000 }
        ));
      } else {
        metaItem.Thumbnail_URL = existing?.Thumbnail_URL && existing?.Full_URL === manualUrl
          ? existing.Thumbnail_URL
          : manualUrl;
        metaItem.Full_URL = manualUrl;
        ({ ok, data } = await window.shalomAuth.gasPost("upsertPhoto", {
          id: editId || undefined,
          item: metaItem
        }));
      }

      if (ok && data?.success) {
        const savedPhoto = data.photo || data.item || null;
        adminPendingPhotoUpload = null;
        document.getElementById("adminPhotoEditorPanel").hidden = true;
        if (savedPhoto && libraryData) {
          const existingList = Array.isArray(libraryData.photos) ? libraryData.photos.slice() : [];
          const matchIdx = existingList.findIndex((p) => String(p.ID || "") === String(savedPhoto.ID || ""));
          if (matchIdx >= 0) existingList[matchIdx] = { ...existingList[matchIdx], ...savedPhoto };
          else existingList.unshift(savedPhoto);
          libraryData.photos = existingList;
          renderPhotoCategories();
          renderHomePhotos(libraryData.photos);
          renderPhotosGallery(libraryData.photos);
        }
        showToast(editId ? "Photo updated & synced!" : "Photo uploaded & saved!");
        await loadAdminLibrary(true);
        loadLibrary(true);
      } else {
        showAdminBoxError("adminPhotoFormError", data?.message || "Could not upload/save photo.");
      }
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = "Upload & Save Photo";
      }
    }
  });

  document.getElementById("adminSearchInput")?.addEventListener("input", renderAdminItems);
  document.getElementById("adminStatusFilter")?.addEventListener("change", renderAdminItems);
}


/* ==========================================
   START WEBSITE
========================================== */

initThumbnailDelegation();

document.addEventListener("DOMContentLoaded", () => {
  // Signal healthy boot immediately to prevent LiveUpdate rollback timer.
  markLiveUpdateReady();

  seedWatchedFromHistory();
  initLanguageSwitcher();
  initThemeSwitcher();
  initAppSettings();
  initOfflineIndicator();
  initLiveBroadcastFeature();
  initThumbnailDelegation();
  initLoadMoreControls();
  initCardAndHistoryInteractions();
  initWatchPageNavigation();
  initHeroShowcase();
  initPhotosShowcase();
  initSecretAdminShortcut();
  initPastorAdmin();
  initPWAInstallPrompt();
  initIntroReveal();
  initCapacitorNativeFeatures();
  initAppUpdateChecker();
  initSilentOtaUpdater();
  if (typeof renderHistory === "function") renderHistory();
  renderContinueWatching();
  renderFavorites();
  syncWatchedBadges();
  markAlreadyLoadedThumbs();

  const handleOpenAdminRoute = () => {
    const initialPath = window.location.pathname.toLowerCase();
    if ((initialPath === "/admin" || window.location.hash === "#admin") && typeof showView === "function") {
      if (!window.shalomAuth || window.shalomAuth.isAdmin()) {
        showView("admin");
      }
    }
  };

  if (window.shalomAuth && typeof window.shalomAuth.init === "function") {
    window.shalomAuth.init({
      onAuthChange: (_user, token) => {
        adminBearerToken = token || null;
      },
      onAuthenticated: (_user, meta) => {
        adminBearerToken = window.shalomAuth.getToken();
        loadLibrary();
        fetchLiveStatus();
        if (meta && meta.isFreshLogin && !window.shalomAuth.isAdmin()) {
          if (typeof showView === "function") showView("home");
          if (typeof window.playShalomIntroAndGoHome === "function") {
            window.playShalomIntroAndGoHome();
          } else {
            // In case initIntroReveal HEAD check is still finishing, wait briefly once
            setTimeout(() => {
              if (typeof window.playShalomIntroAndGoHome === "function") {
                window.playShalomIntroAndGoHome();
              }
            }, 350);
          }
        } else {
          handleOpenAdminRoute();
        }
      },
      onLogout: () => {
        adminBearerToken = null;
        isFetchingLibrary = false;
        pendingForceRefresh = false;
        clearTimeout(requestTimeout);
        clearAdminQrToken();
        libraryData = null;
        adminLibraryState = {
          videos: [],
          playlists: [],
          sections: [],
          devices: [],
          members: [],
          memberStats: { total: 0, pending: 0, approved: 0, rejected: 0 }
        };
        const homeCustomSections = document.getElementById("homeCustomSections");
        if (homeCustomSections) homeCustomSections.innerHTML = "";
        if (typeof showView === "function") showView("home");
      }
    });
  } else {
    loadLibrary();
    handleOpenAdminRoute();
  }

  window.addEventListener("hashchange", () => {
    if (window.location.hash === "#admin" && typeof showView === "function") {
      if (!window.shalomAuth || window.shalomAuth.isAdmin()) {
        showView("admin");
      }
    }
  });

  // Unfreeze guard + clean timer pause/resume across backgrounding & sleep (prevents 10–20 min hangs)
  const recoverAppInteractivity = () => {
    const intro = document.getElementById("introOverlay");
    if ((!intro || intro.hidden) && !document.body.classList.contains("auth-locked")) {
      document.body.style.overflow = "";
    }
    if (document.visibilityState === "visible") {
      if (typeof startHeroAutoplay === "function") startHeroAutoplay();
      if (typeof updateLiveBannerUI === "function") {
        const homeView = document.getElementById("home");
        if (homeView && homeView.classList.contains("active")) updateLiveBannerUI();
      }
      if (getCacheAgeMs() >= CACHE_TIME) {
        if (!window.shalomAuth || window.shalomAuth.isAuthenticated()) {
          loadLibrary();
        }
      }
    } else {
      if (typeof stopHeroAutoplay === "function") stopHeroAutoplay();
    }
  };
  document.addEventListener("visibilitychange", recoverAppInteractivity);
  window.addEventListener("pageshow", recoverAppInteractivity);
});

/* ==========================================
   IN-APP UPDATE CHECKER (GITHUB RELEASES)
========================================== */

let latestAvailableUpdate = null;

function isNativeCapacitorApp() {
  return Boolean(
    window.Capacitor &&
    typeof window.Capacitor.isNativePlatform === "function" &&
    window.Capacitor.isNativePlatform()
  );
}

function getConfiguredUpdateRepo() {
  const candidates = [
    String(APP_UPDATE_CONFIG.githubRepo || "").trim(),
    String(typeof window !== "undefined" ? (window.SHALOM_GITHUB_REPO || "") : "").trim()
  ];
  for (const raw of candidates) {
    if (raw && !/^__.*__$/.test(raw) && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(raw)) {
      return raw;
    }
  }
  if (typeof window !== "undefined" && window.location) {
    const host = String(window.location.hostname || "").toLowerCase();
    if (host.endsWith(".github.io")) {
      const owner = host.slice(0, -".github.io".length);
      const repo = String(window.location.pathname || "").split("/").filter(Boolean)[0] || "";
      if (owner && repo && /^[A-Za-z0-9_.-]+$/.test(owner) && /^[A-Za-z0-9_.-]+$/.test(repo)) {
        return `${owner}/${repo}`;
      }
    }
  }
  return "";
}

function getRunningBuildNumber() {
  const fromConfig = parseInt(String(typeof window !== "undefined" ? (window.SHALOM_BUILD_NUMBER || "") : ""), 10);
  return Number.isFinite(fromConfig) && fromConfig > 0 ? fromConfig : 0;
}

function normalizeVersionTag(value) {
  return String(value || "").trim().replace(/^v/i, "");
}

function parseVersionParts(version) {
  const cleaned = normalizeVersionTag(version).split("-")[0];
  if (!cleaned) return [];
  return cleaned.split(".").map((part) => {
    const num = parseInt(part, 10);
    return Number.isFinite(num) && num >= 0 ? num : 0;
  });
}

function compareVersions(a, b) {
  const partsA = parseVersionParts(a);
  const partsB = parseVersionParts(b);
  const len = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < len; i++) {
    const x = partsA[i] || 0;
    const y = partsB[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

function isSafeGitHubDownloadUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "github.com" || host.endsWith(".githubusercontent.com");
  } catch {
    return false;
  }
}

async function getInstalledAppVersion() {
  const configured = normalizeVersionTag(APP_UPDATE_CONFIG.currentVersion);
  const webConfigured = normalizeVersionTag(
    typeof window !== "undefined" ? (window.SHALOM_APP_VERSION || "") : ""
  );
  if (isNativeCapacitorApp()) {
    try {
      const info = await window.Capacitor.Plugins?.App?.getInfo?.();
      if (info && info.version) {
        return normalizeVersionTag(info.version);
      }
    } catch {}
  }
  if (configured && !/^__.*__$/.test(configured)) return configured;
  if (webConfigured) return webConfigured;
  return "1.0.60";
}

function setUpdateStatus(message, hasUpdate = false) {
  ["updateCheckStatus", "aboutUpdateCheckStatus"].forEach((id) => {
    const statusEl = document.getElementById(id);
    if (!statusEl) return;
    statusEl.textContent = message;
    statusEl.classList.toggle("has-update", Boolean(hasUpdate));
  });
}

function setUpdateActionButtonsHidden(hidden) {
  ["settingsDownloadUpdateBtn", "aboutDownloadUpdateBtn"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = Boolean(hidden);
    if (hidden) {
      el.removeAttribute("data-update-mode");
    }
  });
}

async function applyWebReloadUpdate() {
  setUpdateStatus("Applying the latest web update...", true);
  try {
    if ("serviceWorker" in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration?.waiting) {
        registration.waiting.postMessage({ type: "SKIP_WAITING" });
      }
    }
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
  } catch {}
  try {
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("updated", String(Date.now()));
    window.location.replace(nextUrl.toString());
  } catch {
    window.location.reload();
  }
}

function configureUpdateActionLink(el, updateInfo) {
  if (!el) return;
  if (updateInfo.isWebReload) {
    el.href = "#";
    el.removeAttribute("target");
    el.removeAttribute("rel");
    el.dataset.updateMode = "web-reload";
    el.textContent = "Reload to Update";
    el.hidden = false;
    return;
  }
  if (!isSafeGitHubDownloadUrl(updateInfo.downloadUrl)) return;
  el.href = updateInfo.downloadUrl;
  el.target = "_blank";
  el.rel = "noopener noreferrer";
  el.dataset.updateMode = "download";
  el.textContent = updateInfo.isApkAsset ? "Download APK" : "Download Update";
  el.hidden = false;
}

function showUpdateAvailableUI(updateInfo, { showBanner = true } = {}) {
  latestAvailableUpdate = updateInfo;
  const banner = document.getElementById("appUpdateBanner");
  const titleEl = document.getElementById("updateBannerTitle");
  const descEl = document.getElementById("updateBannerDesc");
  const bannerBtn = document.getElementById("updateBannerDownloadBtn");
  const settingsBtn = document.getElementById("settingsDownloadUpdateBtn");
  const aboutBtn = document.getElementById("aboutDownloadUpdateBtn");

  if (!updateInfo.isWebReload && !isSafeGitHubDownloadUrl(updateInfo.downloadUrl)) return;

  configureUpdateActionLink(bannerBtn, updateInfo);
  configureUpdateActionLink(settingsBtn, updateInfo);
  configureUpdateActionLink(aboutBtn, updateInfo);

  if (titleEl) {
    titleEl.textContent = `Update Available · v${updateInfo.version}`;
  }

  if (descEl) {
    const cleanNotes = String(updateInfo.notes || "")
      .replace(/[#>*_`]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    descEl.textContent = cleanNotes
      ? cleanNotes.slice(0, 140) + (cleanNotes.length > 140 ? "..." : "")
      : (updateInfo.isWebReload
        ? "A newer version of Shalom Tabernacle is live. Tap Reload to Update to get the latest changes."
        : "A newer version of Shalom Tabernacle is ready to download and install.");
  }

  if (banner && showBanner) {
    banner.hidden = false;
  }

  const statusText = updateInfo.isWebReload
    ? `New web version v${updateInfo.version} is available! Tap Reload to Update to apply it now.`
    : `New version v${updateInfo.version} is available! Tap ${updateInfo.isApkAsset ? "Download APK" : "Download Update"} to install it.`;
  setUpdateStatus(statusText, true);
}

function hideUpdateBanner() {
  const banner = document.getElementById("appUpdateBanner");
  if (banner) banner.hidden = true;
}

function parseReleaseVersionAndBuild(release) {
  const tag = String(release?.tag_name || "").trim();
  const name = String(release?.name || "").trim();
  const body = String(release?.body || "");

  const bodyVersionMatch = body.match(/Version:\s*`?v?(\d+\.\d+(?:\.\d+)?)`?/i);
  const nameVersionMatch = name.match(/v(\d+\.\d+(?:\.\d+)?)/i);
  const tagVersionMatch = tag.match(/^v?(\d+\.\d+(?:\.\d+)?)$/i);

  const version = normalizeVersionTag(
    (tagVersionMatch && tagVersionMatch[1]) ||
    (bodyVersionMatch && bodyVersionMatch[1]) ||
    (nameVersionMatch && nameVersionMatch[1]) ||
    ""
  );

  const bodyCodeMatch = body.match(/code\s*`?(\d+)`?/i);
  const buildCode = bodyCodeMatch ? parseInt(bodyCodeMatch[1], 10) : 0;

  return {
    version,
    buildCode: Number.isFinite(buildCode) && buildCode > 0 ? buildCode : 0
  };
}

async function fetchLatestApkRelease(repo) {
  const headers = { Accept: "application/vnd.github+json" };
  let hadHttpError = false;
  let sawRateLimit = false;

  const tryEndpoint = async (url) => {
    const res = await fetch(url, { headers, cache: "no-store" });
    if (res.status === 403) sawRateLimit = true;
    if (res.ok) {
      return await res.json();
    }
    if (res.status !== 404) {
      hadHttpError = true;
    }
    return null;
  };

  const latestRelease = await tryEndpoint(`https://api.github.com/repos/${repo}/releases/latest`);
  if (latestRelease) {
    const latestAssets = Array.isArray(latestRelease.assets) ? latestRelease.assets : [];
    const hasApk = latestAssets.some(
      (a) => typeof a?.name === "string" && a.name.toLowerCase().endsWith(".apk")
    );
    if (hasApk) return { release: latestRelease, status: "ok" };
  }

  const rollingRelease = await tryEndpoint(`https://api.github.com/repos/${repo}/releases/tags/apk-latest`);
  if (rollingRelease) {
    return { release: rollingRelease, status: "ok" };
  }

  if (latestRelease) return { release: latestRelease, status: "ok" };
  if (sawRateLimit) return { release: null, status: "rate-limit" };
  if (hadHttpError) return { release: null, status: "error" };
  return { release: null, status: "not-found" };
}

async function checkWebServiceWorkerUpdate({ manual = false } = {}) {
  const currentVersion = await getInstalledAppVersion();
  const currentBuild = getRunningBuildNumber();
  let remoteCheckSucceeded = false;

  // 1. Compare deployed version.json with running app version/build (works on GitHub Pages, web & PWA).
  try {
    const res = await fetch(`./version.json?t=${Date.now()}`, { cache: "no-store" });
    if (res.ok) {
      const remote = await res.json();
      remoteCheckSucceeded = true;
      const remoteVersion = normalizeVersionTag(remote?.version || "");
      const remoteBuild = parseInt(String(remote?.build || "0"), 10) || 0;
      const isNewerBuild = remoteBuild > 0 && currentBuild > 0 && remoteBuild > currentBuild;
      const isNewerVersion = remoteVersion && compareVersions(remoteVersion, currentVersion) > 0;

      if (isNewerBuild || isNewerVersion) {
        const displayVersion = remoteVersion || `${currentVersion} (build ${remoteBuild})`;
        showUpdateAvailableUI(
          {
            version: displayVersion,
            notes: remote?.notes || "",
            isWebReload: true
          },
          { showBanner: true }
        );
        return true;
      }
    }
  } catch {
    // Fall through to service worker check below.
  }

  // 2. Check Service Worker registration for any waiting/installing update.
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration) {
        if (registration.waiting) {
          showUpdateAvailableUI(
            {
              version: currentVersion,
              notes: "A newer version has been downloaded and is ready to activate.",
              isWebReload: true
            },
            { showBanner: true }
          );
          return true;
        }

        await registration.update();

        if (registration.waiting) {
          showUpdateAvailableUI(
            {
              version: currentVersion,
              notes: "A newer version has been downloaded and is ready to activate.",
              isWebReload: true
            },
            { showBanner: true }
          );
          return true;
        }

        if (registration.installing) {
          if (manual) {
            setUpdateStatus("Downloading the latest web update...", true);
          }
          registration.installing.addEventListener("statechange", function onState() {
            if (this.state === "installed" && navigator.serviceWorker.controller) {
              showUpdateAvailableUI(
                {
                  version: currentVersion,
                  notes: "Update installed! Tap Reload to Update to activate it.",
                  isWebReload: true
                },
                { showBanner: true }
              );
            }
          });
          return true;
        }
      }
    } catch {
      if (manual && !remoteCheckSucceeded) {
        setUpdateStatus("Could not check for web updates right now. Please check your connection and try again.");
        return false;
      }
    }
  }

  if (manual) {
    latestAvailableUpdate = null;
    setUpdateActionButtonsHidden(true);
    hideUpdateBanner();
    if (remoteCheckSucceeded) {
      const buildSuffix = currentBuild > 0 ? `, build ${currentBuild}` : "";
      setUpdateStatus(`You are already on the latest version (v${currentVersion}${buildSuffix}).`);
    } else {
      setUpdateStatus(`Could not reach update info right now. Current version: v${currentVersion}.`);
    }
  }
  return false;
}

async function checkForAppUpdate({ manual = false, manageButtons = true } = {}) {
  const checkBtns = [
    document.getElementById("checkUpdateBtn"),
    document.getElementById("aboutCheckUpdateBtn")
  ].filter(Boolean);
  const versionLabel = document.getElementById("settingsCurrentVersion");
  const aboutVersionLabel = document.getElementById("aboutAppVersion");
  const repo = getConfiguredUpdateRepo();
  const currentVersion = await getInstalledAppVersion();
  const currentBuild = getRunningBuildNumber();

  const versionText = isNativeCapacitorApp()
    ? `Android App v${currentVersion}`
    : `Web Version v${currentVersion}${currentBuild > 0 ? ` (build ${currentBuild})` : ""}`;
  if (versionLabel) versionLabel.textContent = versionText;
  if (aboutVersionLabel) aboutVersionLabel.textContent = versionText;

  if (!isNativeCapacitorApp()) {
    if (!manual) return { foundUpdate: false, checked: false };
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setUpdateStatus("You are offline. Connect to the internet and try again.");
      return { foundUpdate: false, checked: false, status: "offline" };
    }
    if (manageButtons) checkBtns.forEach((btn) => { btn.disabled = true; });
    setUpdateStatus("Checking for updates...");
    try {
      const found = await checkWebServiceWorkerUpdate({ manual: true });
      return { foundUpdate: found, checked: true, status: found ? "update-available" : "up-to-date" };
    } finally {
      if (manageButtons) checkBtns.forEach((btn) => { btn.disabled = false; });
    }
  }

  if (!repo) {
    if (manual) {
      setUpdateStatus(
        "Update repository is not configured in this build yet. Rebuild via GitHub Actions to enable automatic checks."
      );
    }
    return { foundUpdate: false, checked: false, status: "unconfigured" };
  }

  if (!manual) {
    try {
      const lastCheck = parseInt(localStorage.getItem(UPDATE_LAST_CHECK_KEY) || "0", 10);
      if (Number.isFinite(lastCheck) && Date.now() - lastCheck < APP_UPDATE_CONFIG.checkIntervalMs) {
        return { foundUpdate: false, checked: false, status: "throttled" };
      }
    } catch {}
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    if (manual) setUpdateStatus("You are offline. Connect to the internet and try again.");
    return { foundUpdate: false, checked: false, status: "offline" };
  }

  if (manageButtons && checkBtns.length) checkBtns.forEach((btn) => { btn.disabled = true; });
  if (manual) setUpdateStatus("Checking for updates...");

  try {
    const result = await fetchLatestApkRelease(repo);

    try {
      localStorage.setItem(UPDATE_LAST_CHECK_KEY, String(Date.now()));
    } catch {}

    if (result.status === "rate-limit") {
      if (manual) setUpdateStatus("GitHub update check is temporarily rate-limited. Please try again in a few minutes.");
      return { foundUpdate: false, checked: false, status: "rate-limit" };
    }

    if (result.status === "error") {
      if (manual) setUpdateStatus("Could not check GitHub Releases right now. Please try again later.");
      return { foundUpdate: false, checked: false, status: "error" };
    }

    if (!result.release) {
      if (manual) setUpdateStatus(`You are on v${currentVersion}. No published APK release was found yet.`);
      return { foundUpdate: false, checked: true, status: "not-found" };
    }

    const release = result.release;
    const { version: latestVersion, buildCode: latestBuildCode } = parseReleaseVersionAndBuild(release);
    if (!latestVersion && !latestBuildCode) {
      if (manual) setUpdateStatus(`You are up to date (v${currentVersion}).`);
      return { foundUpdate: false, checked: true, status: "up-to-date" };
    }

    let installedVersionCode = 0;
    try {
      const info = await window.Capacitor?.Plugins?.App?.getInfo?.();
      installedVersionCode = parseInt(String(info?.build || "0"), 10) || 0;
    } catch {}

    const isNewerByVersion = latestVersion ? compareVersions(latestVersion, currentVersion) > 0 : false;
    const isNewerByBuild = latestBuildCode > 0 && installedVersionCode > 0 && latestBuildCode > installedVersionCode;

    if (isNewerByVersion || isNewerByBuild) {
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const apkAsset = assets.find(
        (asset) =>
          typeof asset?.name === "string" &&
          asset.name.toLowerCase().endsWith(".apk") &&
          isSafeGitHubDownloadUrl(asset.browser_download_url)
      );
      const fallbackUrl = isSafeGitHubDownloadUrl(release.html_url) ? release.html_url : "";
      const downloadUrl = apkAsset ? apkAsset.browser_download_url : fallbackUrl;

      if (!downloadUrl) {
        if (manual) setUpdateStatus(`Update v${latestVersion || latestBuildCode} found, but no valid download link was attached.`);
        return { foundUpdate: false, checked: true, status: "no-link" };
      }

      const displayVer = latestVersion || `${currentVersion} (build ${latestBuildCode})`;
      let dismissedTag = "";
      try {
        dismissedTag = localStorage.getItem(UPDATE_DISMISSED_TAG_KEY) || "";
      } catch {}

      const showBanner = manual || dismissedTag !== displayVer;
      showUpdateAvailableUI(
        {
          version: displayVer,
          downloadUrl,
          isApkAsset: Boolean(apkAsset),
          notes: release.body || ""
        },
        { showBanner }
      );
      return { foundUpdate: true, checked: true, status: "update-available" };
    } else {
      latestAvailableUpdate = null;
      setUpdateActionButtonsHidden(true);
      hideUpdateBanner();
      if (manual) {
        setUpdateStatus(`You are already on the latest APK version (v${currentVersion}).`);
      }
      return { foundUpdate: false, checked: true, status: "up-to-date" };
    }
  } catch {
    if (manual) {
      setUpdateStatus("Could not reach GitHub Releases. Please check your connection and try again.");
    }
    return { foundUpdate: false, checked: false, status: "error" };
  } finally {
    if (manageButtons) checkBtns.forEach((btn) => { btn.disabled = false; });
  }
}

function initAppUpdateChecker() {
  const checkBtn = document.getElementById("checkUpdateBtn");
  const aboutCheckBtn = document.getElementById("aboutCheckUpdateBtn");
  const dismissBtn = document.getElementById("updateBannerDismissBtn");

  const handleUpdateActionClick = (event) => {
    const el = event.currentTarget;
    if (el?.dataset?.updateMode === "web-reload") {
      event.preventDefault();
      applyWebReloadUpdate();
    }
  };

  ["updateBannerDownloadBtn", "settingsDownloadUpdateBtn", "aboutDownloadUpdateBtn"].forEach((id) => {
    document.getElementById(id)?.addEventListener("click", handleUpdateActionClick);
  });

  const runManualUpdateCheck = async () => {
    const checkBtns = [checkBtn, aboutCheckBtn].filter(Boolean);
    checkBtns.forEach((btn) => { btn.disabled = true; });
    try {
      const apkResult = await checkForAppUpdate({ manual: true, manageButtons: false });
      if (isNativeCapacitorApp()) {
        await checkAndStageOtaUpdate({
          manual: true,
          suppressStatus: Boolean(apkResult?.foundUpdate)
        });
      }
    } finally {
      checkBtns.forEach((btn) => { btn.disabled = false; });
    }
  };

  checkBtn?.addEventListener("click", runManualUpdateCheck);
  aboutCheckBtn?.addEventListener("click", runManualUpdateCheck);

  dismissBtn?.addEventListener("click", () => {
    hideUpdateBanner();
    if (latestAvailableUpdate?.version) {
      try {
        localStorage.setItem(UPDATE_DISMISSED_TAG_KEY, latestAvailableUpdate.version);
      } catch {}
    }
  });

  refreshUpdateVersionLabels();

  if (isNativeCapacitorApp()) {
    setTimeout(() => {
      checkForAppUpdate({ manual: false });
    }, 2500);
  }
}

/* ==========================================
   SILENT AUTOMATIC OTA UPDATES
   (@capawesome/capacitor-live-update v8)
   Lifecycle: Publish -> Detect -> Download
   silently -> Verify SHA-256 -> Prepare ->
   Activate on next launch (never reloads)
========================================== */

let otaCheckInFlight = false;
let otaReadyCalled = false;
let otaPollTimerId = null;

function getLiveUpdatePlugin() {
  if (!isNativeCapacitorApp()) return null;
  return window.Capacitor?.Plugins?.LiveUpdate || null;
}

function getBuiltInBundleId() {
  const raw = String(APP_UPDATE_CONFIG.builtInBundleId || "").trim();
  if (!raw || /^__.*__$/.test(raw)) return "";
  return raw;
}

function isValidSha256Hex(value) {
  return typeof value === "string" && /^[a-fA-F0-9]{64}$/.test(value.trim());
}

function isValidOtaBundleId(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === "public") return false;
  if (trimmed.length > 80) return false;
  return /^[A-Za-z0-9._-]+$/.test(trimmed);
}

function isSafeOtaDownloadUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === "github.com" ||
      host.endsWith(".githubusercontent.com")
    );
  } catch {
    return false;
  }
}

function saveOtaStatus(text) {
  try {
    localStorage.setItem(OTA_LAST_STATUS_KEY, String(text || ""));
  } catch {}
}

async function refreshUpdateVersionLabels() {
  const versionLabel = document.getElementById("settingsCurrentVersion");
  const aboutVersionLabel = document.getElementById("aboutAppVersion");
  const otaLabel = document.getElementById("settingsOtaBundleInfo");
  const aboutOtaLabel = document.getElementById("aboutOtaStatus");
  const ver = await getInstalledAppVersion();
  const liveUpdate = getLiveUpdatePlugin();

  const setOtaText = (txt) => {
    if (otaLabel) otaLabel.textContent = txt;
    if (aboutOtaLabel) aboutOtaLabel.textContent = txt;
  };

  if (versionLabel || aboutVersionLabel) {
    let text = "";
    if (isNativeCapacitorApp()) {
      let codeSuffix = "";
      try {
        const codeRes = await liveUpdate?.getVersionCode?.();
        if (codeRes?.versionCode) codeSuffix = ` (build ${codeRes.versionCode})`;
      } catch {}
      text = `Android App v${ver}${codeSuffix}`;
    } else {
      const b = getRunningBuildNumber();
      text = `Web Version v${ver}${b > 0 ? ` (build ${b})` : ""}`;
    }
    if (versionLabel) versionLabel.textContent = text;
    if (aboutVersionLabel) aboutVersionLabel.textContent = text;
  }

  if (otaLabel || aboutOtaLabel) {
    if (!isNativeCapacitorApp()) {
      setOtaText("Web app updates automatically when deployed");
      return;
    }
    if (!liveUpdate) {
      setOtaText("OTA plugin unavailable in this APK build");
      return;
    }
    try {
      const [currentRes, nextRes] = await Promise.all([
        liveUpdate.getCurrentBundle().catch(() => ({ bundleId: null })),
        liveUpdate.getNextBundle().catch(() => ({ bundleId: null }))
      ]);
      const activeId = currentRes?.bundleId || getBuiltInBundleId() || "Built-in";
      const nextId = nextRes?.bundleId || null;
      if (nextId && nextId !== currentRes?.bundleId) {
        setOtaText(`Active: ${activeId} · Ready for next launch: ${nextId}`);
      } else {
        setOtaText(`Active: ${activeId}`);
      }
    } catch {
      setOtaText(getBuiltInBundleId() || "Built-in version");
    }
  }
}

async function markLiveUpdateReady() {
  if (otaReadyCalled) return;
  const liveUpdate = getLiveUpdatePlugin();
  if (!liveUpdate || typeof liveUpdate.ready !== "function") return;
  otaReadyCalled = true;
  try {
    const result = await liveUpdate.ready();
    if (result?.rollback) {
      saveOtaStatus("Previous web update rolled back safely to a working bundle.");
    }
  } catch {
    // Allow retry later if bridge wasn't ready yet
    otaReadyCalled = false;
  }
}

async function fetchOtaManifest(repo) {
  const directUrl = `https://github.com/${repo}/releases/download/ota-latest/ota-manifest.json?t=${Date.now()}`;
  try {
    const res = await fetch(directUrl, { cache: "no-store" });
    if (res.ok) {
      return await res.json();
    }
  } catch {}

  // Fallback: locate ota-manifest.json asset via GitHub Releases API
  const apiRes = await fetch(`https://api.github.com/repos/${repo}/releases/tags/ota-latest`, {
    headers: { Accept: "application/vnd.github+json" },
    cache: "no-store"
  });
  if (!apiRes.ok) {
    if (apiRes.status === 404) return null;
    throw new Error(`Manifest fetch failed: ${apiRes.status}`);
  }
  const release = await apiRes.json();
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const manifestAsset = assets.find(
    (asset) =>
      asset?.name === "ota-manifest.json" &&
      isSafeOtaDownloadUrl(asset.browser_download_url)
  );
  if (!manifestAsset) return null;

  const assetRes = await fetch(manifestAsset.browser_download_url, { cache: "no-store" });
  if (!assetRes.ok) {
    throw new Error(`Manifest asset fetch failed: ${assetRes.status}`);
  }
  return await assetRes.json();
}

function isOtaManifestCompatible(manifest, installedVersionCode) {
  const minCode = Number(manifest?.minNativeVersionCode);
  if (Number.isFinite(minCode) && minCode > 0 && installedVersionCode < minCode) {
    return { ok: false, reason: `Requires native APK build ${minCode} or newer.` };
  }
  if (manifest?.maxNativeVersionCode !== null && manifest?.maxNativeVersionCode !== undefined) {
    const maxCode = Number(manifest.maxNativeVersionCode);
    if (Number.isFinite(maxCode) && maxCode > 0 && installedVersionCode > maxCode) {
      return { ok: false, reason: "This web bundle targets an older native APK." };
    }
  }
  return { ok: true, reason: "" };
}

async function checkAndStageOtaUpdate({ manual = false, suppressStatus = false } = {}) {
  const liveUpdate = getLiveUpdatePlugin();
  if (!liveUpdate) return;
  if (otaCheckInFlight) return;

  const repo = getConfiguredUpdateRepo();
  if (!repo) {
    if (manual && !suppressStatus) {
      setUpdateStatus("OTA repository is not configured in this build yet.");
    }
    return;
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return;
  }

  if (!manual) {
    try {
      const last = parseInt(localStorage.getItem(OTA_LAST_CHECK_KEY) || "0", 10);
      if (Number.isFinite(last) && Date.now() - last < APP_UPDATE_CONFIG.otaCheckIntervalMs) {
        return;
      }
    } catch {}
  }

  otaCheckInFlight = true;
  try {
    await markLiveUpdateReady();

    try {
      localStorage.setItem(OTA_LAST_CHECK_KEY, String(Date.now()));
    } catch {}

    const manifest = await fetchOtaManifest(repo);
    if (!manifest || typeof manifest !== "object") {
      if (manual) {
        await refreshUpdateVersionLabels();
      }
      return;
    }

    const bundleId = String(manifest.bundleId || "").trim();
    const downloadUrl = String(manifest.url || "").trim();
    const checksum = String(manifest.checksum || "").trim().toLowerCase();
    const signature = manifest.signature ? String(manifest.signature).trim() : undefined;

    // Strict manifest integrity validation
    if (!isValidOtaBundleId(bundleId)) return;
    if (!isSafeOtaDownloadUrl(downloadUrl)) return;
    if (!isValidSha256Hex(checksum)) return;

    // Check native APK compatibility before downloading anything
    let installedVersionCode = 0;
    try {
      const vcRes = await liveUpdate.getVersionCode();
      installedVersionCode = parseInt(String(vcRes?.versionCode || "0"), 10) || 0;
    } catch {}

    const compat = isOtaManifestCompatible(manifest, installedVersionCode);
    if (!compat.ok) {
      if (manual && !suppressStatus) {
        setUpdateStatus(`Web update ${bundleId} requires a newer APK. ${compat.reason}`);
      }
      return;
    }

    // Read device bundle state to prevent duplicate/rolled-back downloads
    const [currentRes, nextRes, downloadedRes, blockedRes] = await Promise.all([
      liveUpdate.getCurrentBundle().catch(() => ({ bundleId: null })),
      liveUpdate.getNextBundle().catch(() => ({ bundleId: null })),
      liveUpdate.getDownloadedBundles().catch(() => ({ bundleIds: [] })),
      liveUpdate.getBlockedBundles().catch(() => ({ bundleIds: [] }))
    ]);

    const currentId = currentRes?.bundleId || "";
    const nextId = nextRes?.bundleId || "";
    const builtInId = getBuiltInBundleId();
    const downloadedIds = Array.isArray(downloadedRes?.bundleIds) ? downloadedRes.bundleIds : [];
    const blockedIds = Array.isArray(blockedRes?.bundleIds) ? blockedRes.bundleIds : [];

    // Already running this bundle (either via OTA or built into the APK)
    if (bundleId === currentId || (!currentId && builtInId && bundleId === builtInId)) {
      if (manual && !suppressStatus && !latestAvailableUpdate) {
        setUpdateStatus(`You are already on the latest web update (${bundleId}).`);
      }
      await refreshUpdateVersionLabels();
      return;
    }

    // Already downloaded and queued for the next launch
    if (bundleId === nextId) {
      if (manual && !suppressStatus) {
        setUpdateStatus(`Web update ${bundleId} is already downloaded and will activate next time you open the app.`, true);
      }
      await refreshUpdateVersionLabels();
      return;
    }

    // Automatically skip bundles that previously failed and were rolled back
    if (blockedIds.includes(bundleId)) {
      return;
    }

    // If already downloaded locally on device, stage it without re-downloading
    if (!downloadedIds.includes(bundleId)) {
      const downloadOptions = {
        artifactType: "zip",
        bundleId,
        url: downloadUrl,
        checksum
      };
      if (signature) {
        downloadOptions.signature = signature;
      }

      // Silent background download & native SHA-256 verification inside OkHttp
      await liveUpdate.downloadBundle(downloadOptions);
    }

    // Stage for next app launch ONLY — never reload mid-session
    await liveUpdate.setNextBundle({ bundleId });
    saveOtaStatus(`Staged ${bundleId} for next launch`);
    await refreshUpdateVersionLabels();

    if (manual && !suppressStatus) {
      setUpdateStatus(
        `Update ${bundleId} downloaded and verified. It will activate automatically the next time you open the app.`,
        true
      );
    }
  } catch (err) {
    // Silent failure for background OTA so playback and browsing are never disrupted.
    // On failure, clean native bundle state leaves the current working bundle untouched.
    if (manual) {
      await refreshUpdateVersionLabels();
      if (!suppressStatus && !latestAvailableUpdate) {
        const msg = err && err.message ? ` (${err.message})` : "";
        setUpdateStatus(`Could not download web OTA update right now${msg}. Please try again later.`);
      }
    }
  } finally {
    otaCheckInFlight = false;
  }
}

function initSilentOtaUpdater() {
  const liveUpdate = getLiveUpdatePlugin();
  if (!liveUpdate) return;

  markLiveUpdateReady();
  refreshUpdateVersionLabels();

  // Check shortly after launch without blocking initial paint or playback
  setTimeout(() => {
    checkAndStageOtaUpdate({ manual: false });
  }, 3500);

  // Check when returning to foreground (throttled by otaCheckIntervalMs)
  const capApp = window.Capacitor?.Plugins?.App;
  if (capApp && typeof capApp.addListener === "function") {
    capApp.addListener("appStateChange", (state) => {
      if (state && state.isActive) {
        checkAndStageOtaUpdate({ manual: false });
      }
    });
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      checkAndStageOtaUpdate({ manual: false });
    }
  });

  // Periodic background check while app remains open
  if (otaPollTimerId) clearInterval(otaPollTimerId);
  otaPollTimerId = setInterval(() => {
    if (document.visibilityState === "visible") {
      checkAndStageOtaUpdate({ manual: false });
    }
  }, APP_UPDATE_CONFIG.otaPollIntervalMs);
}


