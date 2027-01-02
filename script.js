/* ============================================================
   K. NICHOLS — Creative page
   Vanilla JS horizontal carousel with scroll hijacking,
   momentum-based snapping, filter system, and scrubber.
   ============================================================ */

(() => {
  "use strict";

  /* ----------------------------------------------------------------
     Responsive images — point an <img> at the WebP derivatives built
     by scripts/build-images.mjs. ITEMS still reference the original
     `media/photos/<name>.png` path; we derive the base name from it and
     look the widths up in window.PHOTO_MANIFEST (loaded by manifest.js
     before this script). `sizes` is the rendered width in each context so
     the browser downloads the smallest file that still looks sharp — the
     carousel pulls a ~320px frame instead of a full-res master, which is
     the mobile paint-lag fix. Falls back to the original src if a base is
     missing from the manifest (e.g. before the pipeline has run).
  ---------------------------------------------------------------- */
  const PHOTO_MANIFEST = window.PHOTO_MANIFEST || {};

  function setPhotoSrc(img, src, sizes) {
    if (!src) return;
    const base = src.replace(/^.*\//, "").replace(/\.[^.]+$/, "");
    const entry = PHOTO_MANIFEST[base];
    if (!entry) {
      img.src = src; // pipeline hasn't run / unknown image — use the master
      return;
    }
    const url = (w) => `media/photos/${base}-${w}.webp`;
    // Lazy before any source is set: setting src/srcset on a non-lazy <img>
    // starts a fetch immediately. No fallback `src` either — every browser
    // that decodes WebP supports srcset, and a src gets fetched alongside the
    // srcset pick (a wasted extra download per photo).
    img.loading = "lazy";
    img.sizes = sizes;
    img.srcset = entry.widths.map((w) => `${url(w)} ${w}w`).join(", ");
    // Intrinsic ratio kills layout shift before the file loads.
    img.width = entry.w;
    img.height = entry.h;
  }

  // Load and decode a carousel photo's full-size file in a detached image,
  // then point the real <img> at it. The browser reuses the decoded file, so
  // the swap itself is cheap and never lands in the middle of a swipe.
  function upgradeWhenDecoded(img) {
    const swap = () => { img.sizes = SIZES.carousel; };
    const pre = new Image();
    pre.sizes = SIZES.carousel; // sizes before srcset, so it picks the right file
    pre.srcset = img.srcset;
    if (typeof pre.decode === "function") pre.decode().then(swap, swap);
    else swap();
  }

  // Rendered-width hints per context (see setPhotoSrc). Portrait frames, so
  // widths stay well under viewport width even on desktop.
  const SIZES = {
    carousel: "(max-width: 768px) 90vw, 42vh",
    // Carousel items far from focus. On mobile they render as ~100px
    // thumbnails, so ask for a small file instead of the 90vw one (a 3x
    // iPhone would otherwise pull the largest width for every item).
    // render() upgrades an item to SIZES.carousel as it nears focus.
    carouselIdle: "(max-width: 768px) 100px, 42vh",
    tile: "(max-width: 768px) 45vw, 22vw",
    thumb: "80px",
  };

  /* ----------------------------------------------------------------
     Content — photos + pieces come from content.js (window.SITE_CONTENT),
     generated from the content folder by `npm run content` (see
     docs/content-folder.md); scripts/generate-routes.mjs reads it too.
     Each piece is normalized here into the internal item the reel and panels
     render: `type` is the visual kind (CSS class + filter), `opens` is what a
     click on the focused frame does. See docs/content-model.md.
  ---------------------------------------------------------------- */
  const CONTENT = window.SITE_CONTENT || { photos: {}, pieces: [] };
  const PHOTOS = CONTENT.photos || {};

  // Resolve a photo reference — an id into PHOTOS, or an inline { src, alt } —
  // to { src, alt }. Unknown ids resolve to null (skipped) rather than throw.
  function resolvePhoto(ref, altOverride) {
    if (!ref) return null;
    const p = typeof ref === "string" ? PHOTOS[ref] : ref;
    if (!p || !p.src) return null;
    return { src: p.src, alt: altOverride != null ? altOverride : p.alt || "", meta: p.meta || "" };
  }

  // Derive each piece's face (type) + click behavior (opens) from which fields
  // it has: web → browser card; photos → series; cover → photo (with writing,
  // a photo-essay that opens reading); writing only → text card.
  function normalizePiece(piece) {
    const item = {
      title: piece.title || "",
      meta: piece.meta || "",
      slug: piece.slug || null,
      opens: null,
    };
    const cover = resolvePhoto(piece.cover, piece.alt);
    const photos = Array.isArray(piece.photos)
      ? piece.photos.map((r) => resolvePhoto(r)).filter(Boolean)
      : null;
    const writing = Array.isArray(piece.writing) ? piece.writing : null;

    if (piece.archive) {
      item.type = "archive";
      item.opens = "archive";
      // Photos kept for the contact sheet only (the content folder's contact-sheet/).
      item.extra = photos || [];
    } else if (piece.web !== undefined) {
      item.type = "web";
      item.opens = "web";
      item.web = piece.web || null;
      if (cover) { item.src = cover.src; item.alt = cover.alt; }
    } else if (photos && photos.length) {
      item.type = "series";
      item.opens = "series";
      item.src = (cover || photos[0]).src;
      item.alt = (cover || photos[0]).alt;
      item.photos = photos;
      if (writing) item.full = writing; // series with an essay intro
    } else if (cover) {
      item.type = "photo";
      item.src = cover.src;
      item.alt = cover.alt;
      if (writing) { // photo-essay: a photo that opens a reading panel
        item.opens = "reading";
        item.full = writing;
        item.body = piece.excerpt || writing[0] || "";
      }
    } else if (piece.opens) {
      // A note that opens a page (About/Contact) instead of a reading panel,
      // e.g. the "hi, i'm kelsey" card at the start of the roll. It's a
      // leader, not a frame: unnumbered, and not a "writing" kind for the
      // filter icons.
      item.type = "writing";
      item.opens = piece.opens;
      item.leader = true;
      item.body = piece.excerpt || (writing && writing[0]) || "";
      // The card shows the whole note, paragraph by paragraph.
      if (writing && writing.length) item.paras = writing;
    } else if (writing) {
      item.type = "writing";
      item.opens = "reading";
      item.full = writing;
      item.body = piece.excerpt || writing[0] || "";
    } else {
      item.type = "photo"; // empty piece — nothing to render, keep the slot
    }
    return item;
  }

  const ITEMS = (CONTENT.pieces || []).map(normalizePiece);

  // Filter icons show for each kind the reel has. The "hi" leader card counts
  // as writing, so photo + writing show today; web appears once a web
  // project is added.
  const REEL_KINDS = new Set(ITEMS.map((it) => (it.type === "series" || it.type === "archive" ? "photo" : it.type)));

  // How many sample frames the contact-sheet COVER shows (a 3-col grid, so a
  // multiple of 3 fills cleanly). The /all/ panel still shows every frame.
  const ARCHIVE_COVER_MAX = 12;

  // Every photograph across the site, in reel order: standalone photos and
  // each series' frames. Powers the contact-sheet cover and the /all/ grid.
  const ALL_PHOTOS = [];
  // The contact sheet's order (filled in below).
  const CONTACT_SHEET = [];
  ITEMS.forEach((it) => {
    if (it.type === "photo" && it.src) ALL_PHOTOS.push({ src: it.src, alt: it.alt || "", meta: it.meta || "" });
    else if (it.type === "series") {
      (it.photos || []).forEach((p) => ALL_PHOTOS.push({ src: p.src, alt: p.alt || "", meta: it.meta || "" }));
    } else if (it.type === "archive") {
      (it.extra || []).forEach((p) => ALL_PHOTOS.push({ src: p.src, alt: p.alt || "", meta: p.meta || "" }));
    }
  });
  // Mixed up so it doesn't open with the roll's first frames, but in a
  // fixed order: each photo sorts by a hash of its file name, so the order
  // is the same on every visit and adding a photo doesn't reshuffle the rest.
  const hashOf = (str) => {
    let h = 2166136261;
    for (let k = 0; k < str.length; k++) h = Math.imul(h ^ str.charCodeAt(k), 16777619);
    return h >>> 0;
  };
  CONTACT_SHEET.push(...ALL_PHOTOS);
  // The "sheet" salt was picked so the first rows don't repeat the roll's
  // opening frames; change it to get a different mix.
  CONTACT_SHEET.sort((a, b) => hashOf("sheet" + a.src) - hashOf("sheet" + b.src));

  // Contact form endpoint: the Resend-backed function in contact-api/,
  // deployed on Vercel (see contact-api/README.md). It only accepts posts from
  // kelseynichols.me. No email address or key lives in the site's code.
  const CONTACT_ENDPOINT = "https://kelseynicholsme.vercel.app/api/contact";
  const CONTACT_FALLBACK = "the form isn't hooked up yet. find me on instagram: @kelsey_nichols";

  const EASE_OUT_EXPO = (t) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t));

  // Top of the scroll-end slider == "Never": at this value the carousel
  // never auto-snaps after scrolling; it rests wherever momentum leaves it.
  const SCROLL_END_NEVER = 2000;

  /* ----------------------------------------------------------------
     Tunable parameters (exposed in debug panel)
  ---------------------------------------------------------------- */
  const DEFAULTS = {
    // Scroll input
    pxPerItemFactor: 0.45,   // pxPerItem = focusedSize * factor
    deltaCap: 4.0,           // max items per single wheel event
    velocityCap: 0.1,        // max velocity (items/ms)
    // Animation loop
    activeScrollDecay: 0.99, // velocity decay per 16ms while user still scrolling
    momentumDecay: 0.80,     // velocity decay per 16ms after input stops
    scrollEndMs: 120,        // debounce after last wheel event before snapping (slider max = never)
    snapStrength: 90,        // smaller = faster snap (exponential time constant ms)
    // Filter
    filterMs: 400,           // duration of filter transition
    filterOffsetMs: 500,     // duration of offset animation when filter toggles
    // Touch
    touchVerticalWeight: 0.5,
    // Item focus dimming (distance from center → opacity)
    itemMinOpacity: 0.05,
    itemOpacityFalloff: 2.0,
    // Haptics (Vibration API — Android only; iOS Safari & desktop no-op)
    haptics: true,
    hapticMs: 6,             // pulse length per photo boundary crossed
    // Landing position (index into the reel). 0 = frame 1.
    startIndex: 0,
  };

  const CONFIG = { ...DEFAULTS };

  // Phones get a freer, longer-coasting glide and a stronger response to
  // vertical swipes (browsing the carousel with up/down gestures, feed-style).
  // Desktop always uses the DEFAULTS above — nothing here touches it. Tune the
  // two numbers to taste; re-applied on viewport change so rotating works.
  const MOBILE_CONFIG = {
    momentumDecay: 0.90,        // was 0.80 — higher = longer, smoother coast
    touchVerticalWeight: 0.85,  // was 0.50 — higher = up/down moves images more
  };
  const mobileMQ = window.matchMedia("(max-width: 768px)");
  function applyResponsiveConfig() {
    const m = mobileMQ.matches;
    CONFIG.momentumDecay = m ? MOBILE_CONFIG.momentumDecay : DEFAULTS.momentumDecay;
    CONFIG.touchVerticalWeight = m ? MOBILE_CONFIG.touchVerticalWeight : DEFAULTS.touchVerticalWeight;
  }
  applyResponsiveConfig();
  mobileMQ.addEventListener("change", applyResponsiveConfig);

  /* ----------------------------------------------------------------
     Theme (colors + typography)
  ---------------------------------------------------------------- */
  const THEME_DEFAULTS = {
    colorBg: "#120C0B",
    colorAccent: "#F2D5CE",
    surfaceOpacity: 0.03,
    scrubberDimOpacity: 0.4,
    colorWritingContinue: "#C13515",
    colorHover: "#C13515",
    colorPageRed: "#9F2105",
    fontBody: 11,           // all non-title text
    fontReading: 13,        // About + Contact paragraphs
    fontTitle: 32,          // writing card titles
    lineHeightBody: 1.5,
    lineHeightTitle: 1.3,
    letterSpacingBody: 0.05,
    letterSpacingTitle: 0.05,
    fontWeight: 400,
    textTransform: "uppercase",
    // About page
    aboutLedeScale: 1.5,    // multiplier on fontTitle
    aboutColumnWidth: 560,  // px
    aboutRevealStagger: 15,    // ms between consecutive lines
    aboutHeaderStaggerMult: 2, // header (lede) lines stagger this much more
    aboutLineDurationMs: 600,  // per-line slide duration (identical for entrance + exit)
    aboutRevealEasing: "easeOutCirc", // per-line curve, same for entrance + exit
    // First-load intro (page chrome reveals through the About line masks
    // while the gallery plays its Work-entry transition)
    introStartMs: 80,
    introStagger: 55,
    introStageFadeMs: 700,
    introStageScaleMs: 1150,
    // Gallery geometry. These mirror the CSS :root defaults; applyTheme only
    // writes them inline when they differ from the default, so the responsive
    // @media overrides keep working until a value is actually tuned.
    galleryFocusedSize: 640,
    galleryThumbSize: 160,
    galleryItemGap: 24,
    galleryItemPadding: 24,
    galleryChromePad: 24,
    // Scrubber ticks (heights/opacity are applied per-tick in JS)
    tickWidth: 1,
    tickGap: 8,
    tickMinHeight: 16,
    tickMaxHeight: 32,
    tickMinOpacity: 0.5,
  };

  const THEME = { ...THEME_DEFAULTS };

  let activeDebugTab = "theme";

  /* ----------------------------------------------------------------
     DOM
  ---------------------------------------------------------------- */
  const track = document.getElementById("track");
  const scrubberEl = document.getElementById("scrubber");
  const scrubberTrack = document.getElementById("scrubberTrack");
  const scrubberCaret = document.getElementById("scrubberCaret");

  // Wordmark: "K.Nichols" on phones, "Kelsey Nichols" on desktop. Set as plain
  // text (the intro's reveal mask flattens the element to text anyway), and
  // written into the mask's inner if the intro is mid-play. The link keeps
  // the full name as its accessible label.
  const siteNameEl = document.querySelector(".site-name");
  function setSiteName() {
    if (!siteNameEl) return;
    const text = mobileMQ.matches ? "K.Nichols" : "Kelsey Nichols";
    const inner = siteNameEl.querySelector(":scope > .line > .line__inner");
    if (inner) {
      inner.textContent = text;
      siteNameEl.dataset.revealText = text;
    } else {
      siteNameEl.textContent = text;
    }
  }
  if (siteNameEl) siteNameEl.setAttribute("aria-label", "Kelsey Nichols");
  setSiteName();
  mobileMQ.addEventListener("change", setSiteName);
  const metaDateEl = document.getElementById("metaDate");
  const metaTimeEl = document.getElementById("metaTime");
  const filterBtns = Array.from(document.querySelectorAll(".filter-btn"));
  const filtersEl = document.querySelector(".filters");
  const stage = document.querySelector(".stage");
  const pageEl = document.querySelector(".page");
  const aboutEl = document.getElementById("about");
  const navItems = Array.from(document.querySelectorAll("[data-nav]"));
  const locationEl = document.getElementById("location");
  const debugEl = document.getElementById("debug");
  const debugCloseBtn = document.getElementById("debugClose");
  const debugMotionControls = document.getElementById("debugMotionControls");
  const debugThemeControls = document.getElementById("debugThemeControls");
  const debugMotionSection = document.getElementById("debugMotionSection");
  const debugThemeSection = document.getElementById("debugThemeSection");
  const debugTabs = Array.from(document.querySelectorAll(".debug__tab"));
  const debugReadout = document.getElementById("debugReadout");
  const debugResetBtn = document.getElementById("debugReset");
  const debugCopyBtn = document.getElementById("debugCopy");
  const debugAboutControls = document.getElementById("debugAboutControls");
  const debugAboutSection = document.getElementById("debugAboutSection");
  const debugGalleryControls = document.getElementById("debugGalleryControls");
  const debugGallerySection = document.getElementById("debugGallerySection");

  // Set at top level, not in init(): this script is the last thing in <body>,
  // so it runs before the first paint and the retracted state is what the page
  // shows initially. Setting it inside init() would let a fully laid-out frame
  // paint first and the intro would read as a jump. playIntro() clears it.
  pageEl.classList.add("page--intro");

  /* ----------------------------------------------------------------
     State
  ---------------------------------------------------------------- */
  let focusedSize = 560;
  let thumbSize = 160;
  let gap = 24;
  let itemPadding = 24;
  let itemAspect = 1;   // item height = width * itemAspect (portrait on mobile)
  let webAspect = 0.625; // web/project cards are landscape (--item-aspect-web)
  let webScale = 1;      // web cards are this much wider than photos (--item-web-scale)
  let designInnerSize = focusedSize - 2 * itemPadding;
  // Cached in readSizes() (init + resize). Reading stage.clientWidth inside
  // render() forced a synchronous reflow every animation frame.
  let stageWidth = 0;

  /**
   * offset is a fractional index into the CURRENTLY VISIBLE items
   * (i.e. items where inSet[i] === true). 0 means the first visible
   * item is centered; 2.5 means halfway between visible items 2 & 3.
   */
  let offset = 0;
  let activePanel = null;    // currently open reveal panel object, or null (Work)
  let velocity = 0;          // visible-items per ms
  let lastFrameTime = 0;
  let rafId = null;
  let snapTarget = null;
  let snapDuration = null;   // null = use snapStrength exponential; number = ease-out expo over N ms
  let snapStartTime = 0;
  let snapStartOffset = 0;
  let lastInputTime = 0;
  let lastHapticIdx = null;   // rounded offset at last haptic tick

  // Per-item state
  const itemNodes = [];      // .item elements
  const itemScaleNodes = []; // .item__scale wrappers
  const itemImgs = [];       // photo <img> still on SIZES.carouselIdle, else null
  const inSet = [];          // bool: currently matches filter
  const presence = [];       // 0..1: animated for filter transitions
  const presenceTarget = []; // 0 or 1
  const presenceStart = [];  // timestamp
  const presenceFrom = [];   // value at transition start

  let activeFilter = null;

  // Scrubber tick appearance
  let hoveredTickIndex = -1;
  // Min/max heights and the dim floor are tunable in the Gallery debug tab;
  // a fully focused tick is always at full brightness.
  const TICK_MAX_OP = 1;

  /* ----------------------------------------------------------------
     Build DOM
  ---------------------------------------------------------------- */
  function buildItems() {
    track.innerHTML = "";
    itemNodes.length = 0;
    itemScaleNodes.length = 0;
    itemImgs.length = 0;
    inSet.length = 0;
    presence.length = 0;
    presenceTarget.length = 0;
    presenceStart.length = 0;
    presenceFrom.length = 0;

    let frameNo = 0; // film frame number, skipping leader notes
    ITEMS.forEach((item, i) => {
      const el = document.createElement("div");
      el.className = `item item--${item.type}${item.leader ? " item--leader" : ""}`;
      el.setAttribute("role", "listitem");
      el.setAttribute("data-index", String(i));
      el.setAttribute("data-type", item.type);
      el.style.setProperty("--presence", "1");

      const scale = document.createElement("div");
      scale.className = "item__scale";

      const inner = document.createElement("div");
      inner.className = "item__inner";
      itemImgs[i] = null;

      // Frames that start in or near focus fetch their full-size file from
      // the first request (instead of small-then-large, which read as a blurry
      // photo sharpening late), and the opening frame jumps the queue.
      const nearStart = Math.abs(i - CONFIG.startIndex) < 2.5;

      if (item.type === "photo") {
        const img = document.createElement("img");
        setPhotoSrc(img, item.src, nearStart ? SIZES.carousel : SIZES.carouselIdle);
        if (img.srcset && !nearStart) itemImgs[i] = img;
        img.alt = item.alt || "";
        img.loading = nearStart ? "eager" : "lazy";
        if (i === CONFIG.startIndex) img.fetchPriority = "high";
        img.decoding = "async";
        img.draggable = false;
        inner.appendChild(img);
      } else if (item.type === "series") {
        // Cover frame renders like a photo; a label marks it as a set and
        // (CSS box-shadow) stacks a couple of "sheets" behind the frame so it
        // reads as more work waiting inside.
        const img = document.createElement("img");
        setPhotoSrc(img, item.src, nearStart ? SIZES.carousel : SIZES.carouselIdle);
        if (img.srcset && !nearStart) itemImgs[i] = img;
        img.alt = item.alt || "";
        img.loading = nearStart ? "eager" : "lazy";
        if (i === CONFIG.startIndex) img.fetchPriority = "high";
        img.decoding = "async";
        img.draggable = false;
        inner.appendChild(img);

        const label = document.createElement("div");
        label.className = "item__series-label";
        const name = document.createElement("span");
        name.className = "item__series-name";
        name.textContent = item.title || "";
        const count = document.createElement("span");
        count.className = "item__series-count";
        count.textContent = `Series · ${(item.photos || []).length} photos \u2192`;
        label.appendChild(name);
        label.appendChild(count);
        inner.appendChild(label);
      } else if (item.type === "archive") {
        // Viewfinder cover: a sample of frames as little squares (the full set
        // lives in the /all/ grid). Capped so this end card stays light —
        // loading every full-res frame here would bog down mobile.
        const grid = document.createElement("div");
        grid.className = "item__archive-grid";
        CONTACT_SHEET.slice(0, ARCHIVE_COVER_MAX).forEach((photo) => {
          // Each frame sits in its own cell and is absolutely positioned
          // inside it, so the image's intrinsic size (from setPhotoSrc) can't
          // size the grid row — Safari otherwise let it overflow the cell and
          // the crop landed off-center.
          const cell = document.createElement("span");
          cell.className = "item__archive-cell";
          const img = document.createElement("img");
          setPhotoSrc(img, photo.src, SIZES.thumb);
          img.alt = "";
          img.loading = "lazy";
          img.decoding = "async";
          img.draggable = false;
          cell.appendChild(img);
          grid.appendChild(cell);
        });
        inner.appendChild(grid);

        const label = document.createElement("div");
        label.className = "item__series-label";
        const name = document.createElement("span");
        name.className = "item__series-name";
        name.textContent = item.title || "More";
        const count = document.createElement("span");
        count.className = "item__series-count";
        count.textContent = `${ALL_PHOTOS.length} photos`;
        label.appendChild(name);
        label.appendChild(count);
        inner.appendChild(label);
      } else if (item.type === "web") {
        const chrome = document.createElement("div");
        chrome.className = "item__chrome";
        ["red", "yellow", "green"].forEach((c) => {
          const dot = document.createElement("span");
          dot.className = `dot dot--${c}`;
          chrome.appendChild(dot);
        });
        inner.appendChild(chrome);

        const content = document.createElement("div");
        content.className = "item__content";
        if (item.src) {
          const img = document.createElement("img");
          img.src = item.src;
          img.alt = item.alt || "";
          img.loading = "lazy";
          img.draggable = false;
          content.appendChild(img);
        } else {
          const ph = document.createElement("div");
          ph.className = "item__placeholder";
          ph.textContent = "[Web Project Prev.]";
          content.appendChild(ph);
        }
        inner.appendChild(content);
      } else if (item.type === "writing") {
        const meta = document.createElement("div");
        meta.className = "item__meta";
        meta.textContent = item.meta || "";
        inner.appendChild(meta);

        const title = document.createElement("div");
        title.className = "item__title";
        title.textContent = item.title || "";
        inner.appendChild(title);

        const body = document.createElement("div");
        body.className = "item__body";
        if (item.paras) {
          item.paras.forEach((text) => {
            const p = document.createElement("p");
            p.textContent = text;
            body.appendChild(p);
          });
        } else {
          body.textContent = item.body || "";
        }
        inner.appendChild(body);

        const cont = document.createElement("div");
        cont.className = "item__continue";
        const left = document.createElement("span");
        left.textContent = "Continue";
        const right = document.createElement("span");
        right.className = "item__continue-arrow";
        right.textContent = "\u2192";
        cont.appendChild(left);
        cont.appendChild(right);
        inner.appendChild(cont);

        // "Continue \u2192" opens the full piece in the reading panel. Only wired
        // when the item has a slug + full body to show.
        if (item.leader && panels[item.opens]) {
          // Leader note: "Continue →" goes to the page it opens (About).
          cont.classList.add("item__continue--link");
          cont.setAttribute("role", "link");
          cont.setAttribute("tabindex", "0");
          cont.setAttribute("aria-label", `Continue to ${item.opens}`);
          const go = (e) => {
            e.stopPropagation();
            e.preventDefault();
            navTo(item.opens);
          };
          cont.addEventListener("click", go);
          cont.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") go(e);
          });
        } else if (item.slug && Array.isArray(item.full) && item.full.length) {
          cont.classList.add("item__continue--link");
          cont.setAttribute("role", "link");
          cont.setAttribute("tabindex", "0");
          cont.setAttribute("aria-label", `Continue reading: ${item.title || ""}`.trim());
          const open = (e) => {
            e.stopPropagation();      // don't let the card's re-center click fire
            e.preventDefault();
            openReading(item.slug);
          };
          cont.addEventListener("click", open);
          cont.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") open(e);
          });
        }
      }

      scale.appendChild(inner);
      el.appendChild(scale);

      el.addEventListener("click", () => {
        if (presence[i] < 1) return;
        const v = itemIndexToVisibleIndex(i);
        if (v < 0) return;
        const cur = Math.round(offset);
        if (v === cur) {
          openItem(item);
          return;
        }
        animateOffsetTo(v);
      });

      // Film edge markings printed on the black rebate below the photo, like a
      // negative strip: "▸ 7" left, "7A" right. Numbered by position on the
      // roll and set once here, so scrolling never touches them.
      // Leaders (the intro note) sit before frame 1 and carry no number.
      // The contact sheet isn't one of the 36 either: it's marked "S".
      const unnumbered = item.leader || item.type === "archive";
      if (!unnumbered) frameNo++;
      const edge = document.createElement("div");
      edge.className = "item__edge";
      edge.setAttribute("aria-hidden", "true");
      const num = document.createElement("span");
      const mark = item.type === "archive" ? "S" : frameNo;
      num.textContent = item.leader ? "" : `\u25B8 ${mark}`;
      const numA = document.createElement("span");
      numA.textContent = item.leader ? "" : `${mark}A`;
      // Caption printed between the numbers: the piece's `date` line from
      // the content folder ("Hong Kong · 2024"). Empty when there isn't one.
      const cap = document.createElement("span");
      cap.className = "item__edge-caption";
      cap.textContent = item.meta || "";
      edge.append(num, cap, numA);
      el.appendChild(edge);

      track.appendChild(el);
      itemNodes.push(el);
      itemScaleNodes.push(scale);
      inSet.push(true);
      presence.push(1);
      presenceTarget.push(1);
      presenceStart.push(0);
      presenceFrom.push(1);
    });
  }

  /* ----------------------------------------------------------------
     Scrubber
  ---------------------------------------------------------------- */
  function buildScrubber() {
    scrubberTrack.innerHTML = "";
    ITEMS.forEach((_, i) => {
      const tick = document.createElement("button");
      tick.className = "tick";
      tick.setAttribute("type", "button");
      tick.setAttribute("data-index", String(i));
      tick.setAttribute("aria-label", `Go to item ${i + 1}`);
      tick.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!inSet[i]) return;
        const v = itemIndexToVisibleIndex(i);
        if (v >= 0) animateOffsetTo(v);
      });
      tick.addEventListener("pointerenter", () => {
        hoveredTickIndex = i;
        updateScrubberClasses();
      });
      tick.addEventListener("pointerleave", () => {
        if (hoveredTickIndex === i) hoveredTickIndex = -1;
        updateScrubberClasses();
      });
      scrubberTrack.appendChild(tick);
    });
    // The viewfinder caret lives inside the tick row so it can be placed with
    // pure CSS math (index x tick pitch) and no per-frame layout reads.
    if (scrubberCaret) scrubberTrack.appendChild(scrubberCaret);
  }

  function updateScrubberClasses() {
    const ticks = scrubberTrack.querySelectorAll(".tick");
    ticks.forEach((tick, i) => {
      const dim = !inSet[i];
      tick.classList.toggle("is-dim", dim);

      // Progressive focus: a tick grows as its item is scrolled toward
      // center, reaching full height/brightness at exact focus.
      let focus = 0;
      if (!dim) {
        const visIdx = itemIndexToVisibleIndex(i);
        const dist = visIdx - offset;
        focus = Math.max(0, Math.min(1, 1 - Math.abs(dist)));
      }

      // Hovering an active (in-set) tick forces it to full size/brightness.
      const hovered = i === hoveredTickIndex && !dim;
      const f = hovered ? 1 : focus;

      const minH = THEME.tickMinHeight;
      const maxH = THEME.tickMaxHeight;
      const minOp = THEME.tickMinOpacity;
      const h = minH + (maxH - minH) * f;
      tick.style.height = `${h.toFixed(2)}px`;
      tick.style.opacity = dim
        ? String(minOp)
        : (minOp + (TICK_MAX_OP - minOp) * f).toFixed(3);

      tick.classList.toggle("is-active", f > 0.999);
      tick.classList.toggle("is-hovered", hovered);
      // Red marks the frame you're on: the nearest tick, not only an exact
      // landing (momentum can leave the reel a hair off a frame).
      tick.classList.toggle("is-current", !dim && itemIndexToVisibleIndex(i) === Math.round(offset));
    });

    // Caret sits under the focused tick, gliding between ticks as the reel
    // scrolls (offset is fractional, in visible-item units; ticks are per item,
    // so interpolate between the two neighbouring items' tick positions).
    if (scrubberCaret) {
      const n = countInSet();
      if (n === 0) {
        scrubberCaret.style.opacity = "0";
      } else {
        const o = Math.max(0, Math.min(n - 1, offset));
        const lo = Math.floor(o);
        const t = o - lo;
        const a = visibleIndexToItemIndex(lo);
        const b = visibleIndexToItemIndex(Math.min(n - 1, lo + 1));
        const pos = a + (b - a) * t;
        scrubberCaret.style.opacity = "";
        scrubberCaret.style.setProperty("--caret-pos", pos.toFixed(4));
      }
    }
  }

  /* ----------------------------------------------------------------
     Index helpers
  ---------------------------------------------------------------- */
  function countInSet() {
    let n = 0;
    for (let i = 0; i < inSet.length; i++) if (inSet[i]) n++;
    return n;
  }

  function visibleIndexToItemIndex(visIdx) {
    const n = countInSet();
    if (n === 0) return -1;
    const v = Math.max(0, Math.min(n - 1, Math.round(visIdx)));
    let count = 0;
    for (let i = 0; i < inSet.length; i++) {
      if (!inSet[i]) continue;
      if (count === v) return i;
      count++;
    }
    return -1;
  }

  function itemIndexToVisibleIndex(itemIdx) {
    if (!inSet[itemIdx]) return -1;
    let count = 0;
    for (let i = 0; i < itemIdx; i++) if (inSet[i]) count++;
    return count;
  }

  /* ----------------------------------------------------------------
     Sizing
  ---------------------------------------------------------------- */
  function readSizes() {
    const measure = document.createElement("div");
    measure.style.position = "absolute";
    measure.style.visibility = "hidden";
    measure.style.pointerEvents = "none";
    measure.style.width = "var(--focused-size)";
    document.body.appendChild(measure);
    focusedSize = measure.getBoundingClientRect().width;
    measure.style.width = "var(--thumb-size)";
    thumbSize = measure.getBoundingClientRect().width;
    measure.style.width = "var(--item-gap)";
    gap = measure.getBoundingClientRect().width;
    measure.style.width = "var(--item-padding)";
    itemPadding = measure.getBoundingClientRect().width;
    measure.remove();
    // Unitless ratio — read straight off the computed custom property.
    const aspectRaw = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--item-aspect")
    );
    itemAspect = aspectRaw > 0 ? aspectRaw : 1;
    const webRaw = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--item-aspect-web")
    );
    webAspect = webRaw > 0 ? webRaw : itemAspect;
    const webScaleRaw = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--item-web-scale")
    );
    webScale = webScaleRaw > 0 ? webScaleRaw : 1;
    designInnerSize = focusedSize - 2 * itemPadding;
    stageWidth = stage.clientWidth;
  }

  /* ----------------------------------------------------------------
     Render
  ---------------------------------------------------------------- */
  function sizeAtDistance(distance) {
    const d = Math.min(1, Math.max(0, 1 - Math.abs(distance)));
    return thumbSize + (focusedSize - thumbSize) * d;
  }

  // Opacity falls from 1 at center toward itemMinOpacity over itemOpacityFalloff
  // visible-index units. Further items stay at the floor.
  function opacityAtDistance(distance) {
    const falloff = Math.max(0.001, CONFIG.itemOpacityFalloff);
    const t = Math.min(1, Math.abs(distance) / falloff);
    return 1 - t * (1 - CONFIG.itemMinOpacity);
  }

  function isWebItem(i) {
    return !!ITEMS[i] && ITEMS[i].type === "web";
  }

  function render() {
    const n = countInSet();
    if (n === 0) {
      track.style.transform = `translate3d(0, -50%, 0)`;
      return;
    }

    // 1) For each item: focus amount, base size, presence-scaled width.
    let visIdx = 0;
    const sizes = new Array(itemNodes.length);
    for (let i = 0; i < itemNodes.length; i++) {
      const el = itemNodes[i];
      let baseSize;
      let isFocused = false;
      let dist = 0;
      if (inSet[i]) {
        dist = visIdx - offset;
        baseSize = sizeAtDistance(dist);
        isFocused = Math.abs(dist) < 0.5;
        visIdx++;
        // Fetch and decode the full-size file a few items ahead of focus,
        // off to the side, and only then swap it in. Swapping first made the
        // phone decode a big photo mid-swipe, which stuttered. One-way: once
        // big, stays big.
        if (itemImgs[i] && Math.abs(dist) < 4) {
          upgradeWhenDecoded(itemImgs[i]);
          itemImgs[i] = null;
        }
      } else {
        baseSize = thumbSize;
      }
      const pres = presence[i];
      const w = baseSize * pres * (isWebItem(i) ? webScale : 1);
      sizes[i] = w;

      el.style.setProperty("--presence", pres.toFixed(4));

      // Distance-based dimming × filter presence.
      let itemOpacity = pres;
      if (inSet[i]) {
        itemOpacity = opacityAtDistance(dist) * pres;
      }
      el.style.opacity = itemOpacity.toFixed(4);

      if (pres < 0.999) {
        el.style.filter = `blur(${((1 - pres) * 4).toFixed(2)}px)`;
      } else if (el.style.filter) {
        el.style.filter = "";
      }
      el.classList.toggle("is-focused", inSet[i] && isFocused);
    }

    // 2) Lay out: widths, padding (scaled with presence), margin-left for gap.
    //    Apply scale transform to inner content so everything (text,
    //    chrome, graphics) shrinks uniformly with the container.
    const denom = Math.max(1e-6, designInnerSize);
    for (let i = 0; i < itemNodes.length; i++) {
      const w = sizes[i];
      const pres = presence[i];
      itemNodes[i].style.width = `${w}px`;
      const isWeb = isWebItem(i);
      const aspect = isWeb ? webAspect : itemAspect;
      itemNodes[i].style.height = `${w * aspect}px`;
      itemNodes[i].style.padding = `${itemPadding * pres}px`;
      itemNodes[i].style.marginLeft = i === 0 ? "0px" : `${gap * pres}px`;

      // Inner padded area:
      const innerW = Math.max(0, w - 2 * itemPadding * pres);
      const scale = innerW / (isWeb ? Math.max(1e-6, focusedSize * webScale - 2 * itemPadding) : denom);
      itemScaleNodes[i].style.transform = `scale(${scale.toFixed(4)})`;
    }

    // 3) Compute the target X (center of focused position) and translate the track.
    const lowerVis = Math.floor(offset);
    const upperVis = Math.min(n - 1, lowerVis + 1);
    const t = Math.max(0, Math.min(1, offset - lowerVis));

    const lowerItemIdx = visibleIndexToItemIndex(lowerVis);
    const upperItemIdx = visibleIndexToItemIndex(upperVis);

    // Compute cumulative left edges (matches CSS layout in JS terms).
    const leftEdges = new Array(itemNodes.length);
    let cursor = 0;
    for (let i = 0; i < itemNodes.length; i++) {
      if (i > 0) cursor += gap * presence[i];
      leftEdges[i] = cursor;
      cursor += sizes[i];
    }

    let targetCenter = 0;
    if (lowerItemIdx >= 0) {
      const lowerCenter = leftEdges[lowerItemIdx] + sizes[lowerItemIdx] / 2;
      if (upperItemIdx >= 0 && upperItemIdx !== lowerItemIdx) {
        const upperCenter = leftEdges[upperItemIdx] + sizes[upperItemIdx] / 2;
        targetCenter = lowerCenter + (upperCenter - lowerCenter) * t;
      } else {
        targetCenter = lowerCenter;
      }
    }

    const tx = stageWidth / 2 - targetCenter;
    track.style.transform = `translate3d(${tx}px, -50%, 0)`;

    updateScrubberClasses();

    if (debugEl.classList.contains("is-open")) updateDebugReadout();
  }

  /* ----------------------------------------------------------------
     Animation loop
  ---------------------------------------------------------------- */
  function startLoop() {
    if (rafId !== null) return;
    lastFrameTime = performance.now();
    rafId = requestAnimationFrame(tick);
  }

  function tick(now) {
    const dt = Math.max(1, now - lastFrameTime);
    lastFrameTime = now;

    let needsContinue = false;

    // ---- Presence transitions (filter)
    for (let i = 0; i < itemNodes.length; i++) {
      if (presenceTarget[i] !== presence[i]) {
        const elapsed = now - presenceStart[i];
        const k = Math.min(1, elapsed / CONFIG.filterMs);
        const e = EASE_OUT_EXPO(k);
        presence[i] = presenceFrom[i] + (presenceTarget[i] - presenceFrom[i]) * e;
        if (k >= 1) presence[i] = presenceTarget[i];
        if (presence[i] !== presenceTarget[i]) needsContinue = true;
      }
    }

    // ---- Carousel motion
    // While the user is actively scrubbing, freeze all snap/momentum so
    // the carousel sits exactly where the scrubber puts it (no fighting
    // jitter). Motion resumes on release.
    const n = countInSet();
    const maxOff = Math.max(0, n - 1);

    if (scrubbing) {
      // No motion logic; offset is driven by scrubFromClientX.
    } else if (snapTarget !== null) {
      if (snapDuration !== null) {
        // Ease-out expo over fixed duration.
        const elapsed = now - snapStartTime;
        const k = Math.min(1, elapsed / snapDuration);
        const e = EASE_OUT_EXPO(k);
        offset = snapStartOffset + (snapTarget - snapStartOffset) * e;
        if (k >= 1) {
          offset = snapTarget;
          snapTarget = null;
          snapDuration = null;
        } else {
          needsContinue = true;
        }
      } else {
        // Exponential approach.
        const diff = snapTarget - offset;
        if (Math.abs(diff) < 0.0005) {
          offset = snapTarget;
          snapTarget = null;
        } else {
          const factor = 1 - Math.exp(-dt / CONFIG.snapStrength);
          offset += diff * factor;
          needsContinue = true;
        }
      }
      velocity = 0;
    } else if (Math.abs(velocity) > 1e-6) {
      // Momentum glide. We do NOT auto-snap here based on idle time —
      // snapping is triggered explicitly when scroll input ends (wheel
      // debounce), on touch release, or by clicks/keys. This lets
      // trackpad inertia play out naturally without the carousel
      // snapping mid-gesture during brief pauses.
      const idleTime = now - lastInputTime;
      if (idleTime < 60) {
        velocity *= Math.pow(CONFIG.activeScrollDecay, dt / 16);
      } else {
        offset += velocity * dt;
        velocity *= Math.pow(CONFIG.momentumDecay, dt / 16);
      }

      if (offset < 0) {
        offset = 0;
        velocity = 0;
      } else if (offset > maxOff) {
        offset = maxOff;
        velocity = 0;
      }

      if (Math.abs(velocity) > 1e-6) needsContinue = true;
    }

    render();

    // Haptic tick each time the focused photo changes during live motion.
    // No-ops where the Vibration API is unsupported (iOS Safari, desktop).
    if (needsContinue || scrubbing) {
      const focusIdx = Math.round(offset);
      if (lastHapticIdx !== null && focusIdx !== lastHapticIdx) fireHaptic();
      lastHapticIdx = focusIdx;
    } else {
      lastHapticIdx = null;
    }

    // "Live" = offset is changing rapidly (scroll/snap motion or active
    // scrubbing). While live, disable tick height/opacity CSS transitions
    // so the scrubber tracks scroll directly; when idle, transitions give
    // smooth hover and settle.
    scrubberTrack.classList.toggle("scrubber__track--live", needsContinue || scrubbing);

    if (needsContinue) {
      rafId = requestAnimationFrame(tick);
    } else {
      rafId = null;
    }
  }

  const canVibrate = typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
  function fireHaptic() {
    if (!CONFIG.haptics || !canVibrate) return;
    navigator.vibrate(CONFIG.hapticMs);
  }

  function animateOffsetTo(targetVisIdx, duration) {
    if (wheelEndTimer) { clearTimeout(wheelEndTimer); wheelEndTimer = null; }
    snapTarget = Math.max(0, Math.min(countInSet() - 1, targetVisIdx));
    snapStartOffset = offset;
    snapStartTime = performance.now();
    snapDuration = typeof duration === "number" ? duration : null;
    velocity = 0;
    startLoop();
  }

  /* ----------------------------------------------------------------
     Filter
  ---------------------------------------------------------------- */
  function applyFilter(filter) {
    const previousFocusedItemIdx = visibleIndexToItemIndex(Math.round(offset));
    activeFilter = filter;

    const now = performance.now();
    for (let i = 0; i < ITEMS.length; i++) {
      // Series and the contact sheet are photo work, so the photo filter
      // keeps them in alongside standalone photos.
      const matched = !filter || ITEMS[i].type === filter ||
        (filter === "photo" && (ITEMS[i].type === "series" || ITEMS[i].type === "archive"));
      const wasInSet = inSet[i];
      inSet[i] = matched;
      if (matched !== wasInSet) {
        presenceFrom[i] = presence[i];
        presenceTarget[i] = matched ? 1 : 0;
        presenceStart[i] = now;
      }
    }

    filterBtns.forEach((btn) => {
      const isActive = btn.dataset.filter === filter;
      btn.classList.toggle("is-active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
    });
    filtersEl.classList.toggle("has-active", !!filter);

    // Compute new offset: nearest matching item to previous focus.
    let newOffset = 0;
    if (countInSet() > 0) {
      if (previousFocusedItemIdx >= 0 && inSet[previousFocusedItemIdx]) {
        newOffset = itemIndexToVisibleIndex(previousFocusedItemIdx);
      } else {
        let bestVis = 0;
        let bestDist = Infinity;
        let visCount = 0;
        for (let i = 0; i < ITEMS.length; i++) {
          if (!inSet[i]) continue;
          const d = Math.abs(i - (previousFocusedItemIdx >= 0 ? previousFocusedItemIdx : 0));
          if (d < bestDist) {
            bestDist = d;
            bestVis = visCount;
          }
          visCount++;
        }
        newOffset = bestVis;
      }
    }

    // Smoothly animate offset to the new target over the same duration
    // as the filter transition (instead of an instant jump).
    velocity = 0;
    if (newOffset === offset) {
      snapTarget = null;
      snapDuration = null;
    } else {
      snapTarget = newOffset;
      snapStartOffset = offset;
      snapStartTime = now;
      snapDuration = CONFIG.filterOffsetMs;
    }
    startLoop();
  }

  filterBtns.forEach((btn) => {
    if (!REEL_KINDS.has(btn.dataset.filter)) btn.hidden = true;
    btn.addEventListener("click", () => {
      const f = btn.dataset.filter;
      if (activeFilter === f) {
        applyFilter(null);
      } else {
        applyFilter(f);
      }
    });
  });

  /* ----------------------------------------------------------------
     Input: wheel
  ---------------------------------------------------------------- */
  let lastWheelTime = 0;
  let wheelEndTimer = null;

  // Snap to the nearest item from the current position. Called when scroll
  // input truly ends (wheel debounce / touch release), not on idle pauses.
  function snapToNearest() {
    wheelEndTimer = null;
    if (scrubbing) return;
    const n = countInSet();
    if (n === 0) return;
    const maxOff = Math.max(0, n - 1);
    velocity = 0;
    snapTarget = Math.max(0, Math.min(maxOff, Math.round(offset)));
    snapStartOffset = offset;
    snapStartTime = performance.now();
    snapDuration = null; // exponential approach via snapStrength
    startLoop();
  }

  // True when an event originated inside the debug panel, which owns its own
  // scrolling and key handling. Guarded against non-Node targets (an event
  // dispatched straight at `window` has target === window, which would make
  // Node.contains throw).
  function isFromDebugPanel(e) {
    return e.target instanceof Node && debugEl.contains(e.target);
  }

  function onWheel(e) {
    if (activePanel) return;
    // The debug panel scrolls itself. Without this the global preventDefault
    // below swallowed every wheel event over it, so its taller tabs (Motion)
    // were clipped with no way to reach the controls below the fold.
    if (isFromDebugPanel(e)) return;
    e.preventDefault();
    const n = countInSet();
    if (n === 0) return;

    const dy = e.deltaY;
    const dx = e.deltaX;
    const raw = Math.abs(dy) >= Math.abs(dx) ? dy : dx;

    let pixels = raw;
    if (e.deltaMode === 1) pixels = raw * 16;
    else if (e.deltaMode === 2) pixels = raw * 800;

    const pxPerItem = focusedSize * CONFIG.pxPerItemFactor;
    let deltaItems = pixels / pxPerItem;
    deltaItems = Math.max(-CONFIG.deltaCap, Math.min(CONFIG.deltaCap, deltaItems));

    const now = performance.now();
    const dt = lastWheelTime > 0 ? Math.max(1, now - lastWheelTime) : 16;
    offset += deltaItems;
    const maxOff = Math.max(0, n - 1);
    if (offset < 0) offset = 0;
    if (offset > maxOff) offset = maxOff;

    velocity = deltaItems / dt;
    velocity = Math.max(-CONFIG.velocityCap, Math.min(CONFIG.velocityCap, velocity));

    snapTarget = null;
    snapDuration = null;
    lastWheelTime = now;
    lastInputTime = now;

    // Debounce: every wheel event (including trackpad inertia) resets the
    // timer, so we only snap once the entire gesture — momentum and all —
    // has come to rest. At the "Never" setting we don't schedule a snap at
    // all; the carousel simply rests wherever momentum leaves it.
    if (wheelEndTimer) { clearTimeout(wheelEndTimer); wheelEndTimer = null; }
    if (CONFIG.scrollEndMs < SCROLL_END_NEVER) {
      wheelEndTimer = setTimeout(snapToNearest, CONFIG.scrollEndMs);
    }

    startLoop();
  }

  /* ----------------------------------------------------------------
     Input: keyboard
  ---------------------------------------------------------------- */
  // What a focused frame does when clicked (or Enter is pressed): its
  // derived `opens`. Plain photos do nothing.
  function openItem(item) {
    if (!item) return;
    if (item.opens === "reading" && item.slug) {
      openReading(item.slug);
    } else if (item.opens === "series" && item.slug) {
      openSeries(item.slug);
    } else if (item.opens === "archive") {
      openArchive();
    } else if (item.opens === "web" && item.web) {
      window.open(item.web, "_blank", "noopener");
    } else if (item.leader && panels[item.opens]) {
      navTo(item.opens);
    }
  }

  // Was focus last moved by a click/tap (true) or by the keyboard (false)?
  // Enter on the roll uses this to tell a clicked button from a Tabbed one.
  let focusFromPointer = true;
  window.addEventListener("pointerdown", () => { focusFromPointer = true; }, true);
  window.addEventListener("keydown", (e) => { if (e.key === "Tab") focusFromPointer = false; }, true);

  function onKey(e) {
    if (activePanel) {
      if (e.key === "Escape") navTo("work");
      return;
    }
    if (e.key === "Escape" && debugEl.classList.contains("is-open")) {
      closeDebug();
      return;
    }
    // Keys aimed at a debug control belong to that control — otherwise the
    // arrow keys below stole them and scrolled the carousel instead of
    // nudging the focused slider.
    if (isFromDebugPanel(e)) return;

    const n = countInSet();
    if (n === 0) return;
    const cur = Math.round(offset);
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      animateOffsetTo(Math.min(n - 1, cur + 1));
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      animateOffsetTo(Math.max(0, cur - 1));
    } else if (e.key === "Home") {
      e.preventDefault();
      animateOffsetTo(0);
    } else if (e.key === "End") {
      e.preventDefault();
      animateOffsetTo(n - 1);
    } else if (e.key === "Enter") {
      // Enter opens the frame in the middle (a series, More, the hi card).
      // A text field keeps its Enter, and so does a control reached with the
      // keyboard (Tab). A button or link that only has focus because it was
      // clicked (a filter icon, a scrubber tick, a nav link) doesn't count,
      // or Enter would re-press that instead of opening the frame.
      const t = e.target;
      if (t && t !== document.body && t.closest) {
        if (t.closest("input, textarea, select")) return;
        const control = t.closest("a, button, [role=link]");
        if (control && !focusFromPointer) return;
      }
      e.preventDefault();
      openItem(ITEMS[visibleIndexToItemIndex(cur)]);
    }
  }

  /* ----------------------------------------------------------------
     Input: touch
  ---------------------------------------------------------------- */
  let touching = false;
  let touchLastX = 0;
  let touchLastY = 0;
  let touchLastTime = 0;

  function onTouchStart(e) {
    if (activePanel) return;
    if (e.touches.length !== 1) return;
    if (wheelEndTimer) { clearTimeout(wheelEndTimer); wheelEndTimer = null; }
    touching = true;
    touchLastX = e.touches[0].clientX;
    touchLastY = e.touches[0].clientY;
    touchLastTime = performance.now();
    velocity = 0;
    snapTarget = null;
    snapDuration = null;
    lastInputTime = touchLastTime;
  }

  function onTouchMove(e) {
    if (activePanel) return;
    if (!touching || e.touches.length !== 1) return;
    e.preventDefault();
    const x = e.touches[0].clientX;
    const y = e.touches[0].clientY;
    const now = performance.now();
    const dx = x - touchLastX;
    const dy = y - touchLastY;
    const combined = -dx + -dy * CONFIG.touchVerticalWeight;

    const pxPerItem = focusedSize * CONFIG.pxPerItemFactor;
    const deltaItems = combined / pxPerItem;
    offset += deltaItems;
    const maxOff = Math.max(0, countInSet() - 1);
    if (offset < 0) offset = 0;
    if (offset > maxOff) offset = maxOff;

    const dt = Math.max(1, now - touchLastTime);
    // Blend with the running velocity (EMA) so the fling survives a slow final
    // sample — lifting your finger mid-decelerate used to capture ~0 and kill
    // the coast. onTouchStart resets velocity to 0, so each gesture starts clean.
    const inst = deltaItems / dt;
    velocity = Math.max(-CONFIG.velocityCap,
      Math.min(CONFIG.velocityCap, velocity * 0.5 + inst * 0.5));

    touchLastX = x;
    touchLastY = y;
    touchLastTime = now;
    lastInputTime = now;
    startLoop();
  }

  function onTouchEnd() {
    if (!touching) return;
    touching = false;
    // Backdate past the 60ms "active" window so momentum coasts IMMEDIATELY on
    // release. Without this, tick() spent the first 60ms only decaying velocity
    // (not moving), so a flick stalled instead of free-scrolling. Touch only —
    // the wheel/trackpad path manages lastInputTime itself.
    lastInputTime = performance.now() - 100;
    startLoop();
  }

  /* ----------------------------------------------------------------
     Input: scrubber drag
  ---------------------------------------------------------------- */
  let scrubbing = false;

  function scrubFromClientX(clientX) {
    const rect = scrubberTrack.getBoundingClientRect();
    let ratio = (clientX - rect.left) / rect.width;
    ratio = Math.max(0, Math.min(1, ratio));
    const itemIdxFloat = ratio * (ITEMS.length - 1);

    // Register the click to the NEAREST visible item and land exactly on it —
    // never interpolate to an in-between position (which would otherwise force
    // a secondary snap animation on release).
    let bestVis = -1;
    let bestDist = Infinity;
    let visCount = 0;
    for (let i = 0; i < ITEMS.length; i++) {
      if (!inSet[i]) continue;
      const d = Math.abs(i - itemIdxFloat);
      if (d < bestDist) {
        bestDist = d;
        bestVis = visCount;
      }
      visCount++;
    }
    if (bestVis < 0) return;

    offset = bestVis;
    velocity = 0;
    snapTarget = null;
    snapDuration = null;
    startLoop();
  }

  function onScrubberDown(e) {
    e.preventDefault();
    if (wheelEndTimer) { clearTimeout(wheelEndTimer); wheelEndTimer = null; }
    scrubbing = true;
    const x = e.touches ? e.touches[0].clientX : e.clientX;
    scrubFromClientX(x);
  }

  function onScrubberMove(e) {
    if (!scrubbing) return;
    const x = e.touches ? e.touches[0].clientX : e.clientX;
    scrubFromClientX(x);
  }

  function onScrubberUp() {
    if (!scrubbing) return;
    scrubbing = false;
    const n = countInSet();
    const nearest = Math.round(offset);
    snapTarget = Math.max(0, Math.min(n - 1, nearest));
    snapDuration = null;
    velocity = 0;
    startLoop();
  }

  /* ----------------------------------------------------------------
     Clock
  ---------------------------------------------------------------- */
  // While the intro masks are in place the clock's text lives inside a
  // .line__inner, so writing el.textContent would tear the mask out.
  function setChromeText(el, text) {
    const inner = el.querySelector(".line__inner");
    if (inner) inner.textContent = text;
    else el.textContent = text;
  }

  function updateClock() {
    const tz = "America/Los_Angeles";
    const now = new Date();

    const dateParts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const dp = {};
    dateParts.forEach((p) => (dp[p.type] = p.value));
    setChromeText(metaDateEl, `${dp.month}.${dp.day}.${dp.year}`);

    const timeParts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZoneName: "shortOffset",
    }).formatToParts(now);
    const tp = {};
    timeParts.forEach((p) => (tp[p.type] = p.value));
    let tzLabel = tp.timeZoneName || "GMT";
    tzLabel = tzLabel.replace(/^GMT([+-])0?(\d+)(?::?00)?$/, "GMT$1$2");
    let hh = tp.hour;
    if (hh === "24") hh = "00";
    setChromeText(metaTimeEl, `${hh}:${tp.minute} ${tzLabel}`);
  }

  /* ----------------------------------------------------------------
     Debug panel
  ---------------------------------------------------------------- */
  // Ranges must contain each key's default with room on BOTH sides — several
  // of these used to sit pinned at their own maximum (or, for itemMinOpacity,
  // outside the range entirely), so dragging them up did nothing and the
  // slider position disagreed with the value it printed.
  const DEBUG_FIELDS = [
    { key: "pxPerItemFactor",   label: "Scroll px / item ÷ focused", min: 0.1, max: 2.0, step: 0.01 },
    { key: "deltaCap",          label: "Max items / wheel event",    min: 0.1, max: 8.0, step: 0.05 },
    { key: "velocityCap",       label: "Velocity cap (items/ms)",    min: 0.005, max: 0.3, step: 0.001 },
    { key: "activeScrollDecay", label: "Active scroll decay /16ms",  min: 0.1, max: 1.0, step: 0.01 },
    { key: "momentumDecay",     label: "Momentum decay /16ms",       min: 0.5, max: 0.99, step: 0.01 },
    { key: "scrollEndMs",       label: "Scroll-end snap delay (ms)", min: 40, max: SCROLL_END_NEVER, step: 20, neverAt: SCROLL_END_NEVER },
    { key: "snapStrength",      label: "Snap time constant (ms)",    min: 30, max: 400, step: 10 },
    { key: "filterMs",          label: "Filter transition (ms)",     min: 100, max: 1200, step: 25 },
    { key: "filterOffsetMs",    label: "Filter offset slide (ms)",   min: 100, max: 1500, step: 25 },
    { key: "touchVerticalWeight", label: "Touch vertical weight",    min: 0,   max: 1.0, step: 0.05 },
    { key: "itemMinOpacity",      label: "Item min opacity (far)",   min: 0,   max: 1.0, step: 0.01 },
    { key: "itemOpacityFalloff",  label: "Item opacity falloff",     min: 0.5, max: 8.0, step: 0.1 },
  ];

  const THEME_COLOR_FIELDS = [
    { key: "colorBg", label: "Background", type: "color" },
    { key: "colorAccent", label: "Font color", type: "color" },
    { key: "colorHover", label: "Hover + current tick", type: "color" },
    { key: "colorPageRed", label: "About/Contact background", type: "color" },
    { key: "colorWritingContinue", label: "Action (Continue, Back, Send)", type: "color" },
  ];

  const THEME_OPACITY_FIELDS = [
    { key: "surfaceOpacity", label: "Surface opacity", min: 0, max: 0.35, step: 0.01 },
    { key: "scrubberDimOpacity", label: "Scrubber dim opacity", min: 0, max: 1, step: 0.01 },
  ];

  const THEME_FONT_FIELDS = [
    { key: "fontBody",           label: "Body size (px)",      min: 8,   max: 24,   step: 1     },
    { key: "fontReading",        label: "About/Contact text (px)", min: 9, max: 24, step: 1     },
    { key: "lineHeightBody",     label: "Body line height",    min: 1.0, max: 2.5,  step: 0.05  },
    { key: "letterSpacingBody",  label: "Body tracking (em)",  min: 0,   max: 0.15, step: 0.005 },
    { key: "fontTitle",          label: "Title size (px)",     min: 12,  max: 72,   step: 1     },
    { key: "lineHeightTitle",    label: "Title line height",   min: 0.8, max: 2.0,  step: 0.05  },
    { key: "letterSpacingTitle", label: "Title tracking (em)", min: -0.1, max: 0.15, step: 0.005 },
  ];

  const THEME_LETTER_SPACING_FIELDS = [];

  const THEME_LETTERFORM_FIELDS = [
    {
      key: "fontWeight",
      label: "Letterform weight",
      options: [
        { value: "200", label: "Extra Light" },
        { value: "400", label: "Regular" },
        { value: "700", label: "Bold" },
      ],
    },
    {
      key: "textTransform",
      label: "Letter case",
      options: [
        { value: "uppercase", label: "Uppercase" },
        { value: "none", label: "As typed" },
        { value: "lowercase", label: "Lowercase" },
        { value: "capitalize", label: "Capitalize" },
      ],
    },
  ];

  function hexToRgba(hex, alpha) {
    const h = hex.replace("#", "");
    const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    const n = parseInt(full, 16);
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  // Gallery sizes have responsive @media overrides in the stylesheet. Writing
  // them inline unconditionally would defeat those on every load, so a value
  // sitting at its default clears the inline property instead and lets CSS win.
  function setTunedPxVar(root, name, value, defaultValue) {
    if (value === defaultValue) root.style.removeProperty(name);
    else root.style.setProperty(name, `${value}px`);
  }

  function applyTheme() {
    const root = document.documentElement;
    root.style.setProperty("--color-bg", THEME.colorBg);
    root.style.setProperty("--color-accent", THEME.colorAccent);
    root.style.setProperty("--color-surface", `rgba(255, 255, 255, ${THEME.surfaceOpacity})`);
    root.style.setProperty(
      "--color-scrubber-dim",
      hexToRgba(THEME.colorAccent, THEME.scrubberDimOpacity)
    );
    root.style.setProperty("--color-writing-continue", THEME.colorWritingContinue);
    root.style.setProperty("--color-hover", THEME.colorHover);
    root.style.setProperty("--color-page-red", THEME.colorPageRed);
    root.style.setProperty("--font-body", `${THEME.fontBody}px`);
    root.style.setProperty("--font-reading", `${THEME.fontReading}px`);
    root.style.setProperty("--font-title", `${THEME.fontTitle}px`);
    root.style.setProperty("--line-height-body", String(THEME.lineHeightBody));
    root.style.setProperty("--line-height-title", String(THEME.lineHeightTitle));
    root.style.setProperty("--letter-spacing-body", `${THEME.letterSpacingBody}em`);
    root.style.setProperty("--letter-spacing-title", `${THEME.letterSpacingTitle}em`);
    root.style.setProperty("--about-lede-scale", String(THEME.aboutLedeScale));
    root.style.setProperty("--about-column-width", `${THEME.aboutColumnWidth}px`);
    root.style.setProperty("--about-line-duration", `${THEME.aboutLineDurationMs}ms`);
    root.style.setProperty(
      "--about-line-ease",
      LINE_EASINGS[THEME.aboutRevealEasing] || LINE_EASINGS.easeOutCirc
    );
    root.style.setProperty("--font-weight", String(THEME.fontWeight));
    root.style.setProperty("--text-transform", THEME.textTransform);

    setTunedPxVar(root, "--focused-size", THEME.galleryFocusedSize, THEME_DEFAULTS.galleryFocusedSize);
    setTunedPxVar(root, "--thumb-size", THEME.galleryThumbSize, THEME_DEFAULTS.galleryThumbSize);
    setTunedPxVar(root, "--item-gap", THEME.galleryItemGap, THEME_DEFAULTS.galleryItemGap);
    setTunedPxVar(root, "--item-padding", THEME.galleryItemPadding, THEME_DEFAULTS.galleryItemPadding);
    setTunedPxVar(root, "--chrome-pad", THEME.galleryChromePad, THEME_DEFAULTS.galleryChromePad);

    // No responsive overrides on these, so they can be written outright.
    root.style.setProperty("--tick-width", `${THEME.tickWidth}px`);
    // On phones the fixed-width tick row (count × (width + gap)) overran its
    // footer column and overlapped the Work/About/Contact nav. Fit the gap to
    // the center column (2fr of a 1fr/2fr/1fr footer) so the scrubber is as
    // wide as it can be without overlapping — never bigger than the theme gap,
    // never smaller than 3px. Re-applied on breakpoint/resize (see init).
    let tickGap = THEME.tickGap;
    if (mobileMQ.matches && scrubberEl) {
      // Measure the actual scrubber column (widened on mobile via the footer
      // grid) and fit the widest gap that stays inside it. Falls back to the
      // theme gap if layout isn't ready (width 0).
      const colW = scrubberEl.getBoundingClientRect().width;
      if (colW > 0) {
        const avail = colW - 8; // small breathing room beside nav/location
        const n = ITEMS.length;
        const fit = n > 1 ? (avail - n * THEME.tickWidth) / (n - 1) : THEME.tickGap;
        tickGap = Math.max(3, Math.min(THEME.tickGap, fit));
      }
    }
    root.style.setProperty("--tick-gap", `${tickGap.toFixed(2)}px`);
    root.style.setProperty("--tick-max-height", `${THEME.tickMaxHeight}px`);
    root.style.setProperty("--intro-stage-fade", `${THEME.introStageFadeMs}ms`);
    root.style.setProperty("--intro-stage-scale", `${THEME.introStageScaleMs}ms`);

    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) themeMeta.setAttribute("content", THEME.colorBg);

    // Scrubber ticks use accent color inline — refresh classes.
    updateScrubberClasses();
  }

  function formatNum(v, step) {
    const decimals = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
    return v.toFixed(decimals);
  }

  function fieldDisplay(field, v) {
    if (field.neverAt != null && v >= field.neverAt) return "Never";
    if (field.unit === "em") return `${formatNum(v, field.step)}em`;
    return formatNum(v, field.step);
  }

  function addDebugSelectRow(container, field, onChange) {
    const row = document.createElement("div");
    row.className = "debug__row";

    const labelEl = document.createElement("label");
    labelEl.htmlFor = `dbg-${field.key}`;
    labelEl.textContent = field.label;
    row.appendChild(labelEl);

    const valueEl = document.createElement("span");
    valueEl.className = "debug__value";
    row.appendChild(valueEl);

    const select = document.createElement("select");
    select.id = `dbg-${field.key}`;
    select.className = "debug__select";
    field.options.forEach((opt) => {
      const option = document.createElement("option");
      option.value = opt.value;
      option.textContent = opt.label;
      select.appendChild(option);
    });

    const current = String(field.getValue());
    select.value = current;
    const active = field.options.find((opt) => opt.value === current);
    valueEl.textContent = active ? active.label : current;

    select.addEventListener("change", () => {
      const parsed =
        field.key === "fontWeight" ? parseInt(select.value, 10) : select.value;
      field.setValue(parsed);
      const chosen = field.options.find((opt) => opt.value === select.value);
      valueEl.textContent = chosen ? chosen.label : select.value;
      onChange();
    });

    row.appendChild(select);
    container.appendChild(row);
  }

  function addDebugRow(container, field, onChange) {
    const row = document.createElement("div");
    row.className = "debug__row";

    const labelEl = document.createElement("label");
    labelEl.htmlFor = `dbg-${field.key}`;
    labelEl.textContent = field.label;
    row.appendChild(labelEl);

    const valueEl = document.createElement("span");
    valueEl.className = "debug__value";
    row.appendChild(valueEl);

    let input;
    if (field.type === "checkbox") {
      input = document.createElement("input");
      input.type = "checkbox";
      input.id = `dbg-${field.key}`;
      input.checked = !!field.getValue();
      valueEl.textContent = input.checked ? "On" : "Off";
      input.addEventListener("change", () => {
        field.setValue(input.checked);
        valueEl.textContent = input.checked ? "On" : "Off";
        onChange();
      });
    } else if (field.type === "color") {
      input = document.createElement("input");
      input.type = "color";
      input.id = `dbg-${field.key}`;
      input.value = field.getValue();
      valueEl.textContent = input.value.toUpperCase();
      input.addEventListener("input", () => {
        field.setValue(input.value);
        valueEl.textContent = input.value.toUpperCase();
        onChange();
      });
    } else {
      input = document.createElement("input");
      input.type = "range";
      input.id = `dbg-${field.key}`;
      input.min = String(field.min);
      input.max = String(field.max);
      input.step = String(field.step);
      input.value = String(field.getValue());
      valueEl.textContent = fieldDisplay(field, field.getValue());
      input.addEventListener("input", () => {
        const v = parseFloat(input.value);
        field.setValue(v);
        valueEl.textContent = fieldDisplay(field, v);
        onChange();
      });
    }

    row.appendChild(input);
    container.appendChild(row);
    return { input, valueEl };
  }

  function addSectionTitle(container, text) {
    const title = document.createElement("div");
    title.className = "debug__section-title";
    title.textContent = text;
    container.appendChild(title);
  }

  function buildMotionDebug() {
    debugMotionControls.innerHTML = "";
    DEBUG_FIELDS.forEach((field) => {
      addDebugRow(debugMotionControls, {
        ...field,
        getValue: () => CONFIG[field.key],
        setValue: (v) => { CONFIG[field.key] = v; },
      }, () => render());
    });
  }

  function buildThemeDebug() {
    debugThemeControls.innerHTML = "";

    addSectionTitle(debugThemeControls, "Colors");
    THEME_COLOR_FIELDS.forEach((field) => {
      addDebugRow(debugThemeControls, {
        ...field,
        getValue: () => THEME[field.key],
        setValue: (v) => { THEME[field.key] = v; },
      }, applyTheme);
    });

    addSectionTitle(debugThemeControls, "Surfaces");
    THEME_OPACITY_FIELDS.forEach((field) => {
      addDebugRow(debugThemeControls, {
        ...field,
        getValue: () => THEME[field.key],
        setValue: (v) => { THEME[field.key] = v; },
      }, applyTheme);
    });

    addSectionTitle(debugThemeControls, "Typography");
    THEME_FONT_FIELDS.forEach((field) => {
      addDebugRow(debugThemeControls, {
        ...field,
        getValue: () => THEME[field.key],
        setValue: (v) => { THEME[field.key] = v; },
      }, applyTheme);
    });
    THEME_LETTER_SPACING_FIELDS.forEach((field) => {
      addDebugRow(debugThemeControls, {
        ...field,
        unit: "em",
        getValue: () => THEME[field.key],
        setValue: (v) => { THEME[field.key] = v; },
      }, applyTheme);
    });

    addSectionTitle(debugThemeControls, "Letterforms");
    THEME_LETTERFORM_FIELDS.forEach((field) => {
      addDebugSelectRow(debugThemeControls, {
        ...field,
        getValue: () => THEME[field.key],
        setValue: (v) => { THEME[field.key] = v; },
      }, applyTheme);
    });
  }

  const GALLERY_ITEM_FIELDS = [
    { key: "galleryFocusedSize",  label: "Focused size (px)", min: 240, max: 900, step: 8 },
    { key: "galleryThumbSize",    label: "Thumb size (px)",   min: 48,  max: 400, step: 4 },
    { key: "galleryItemGap",      label: "Item gap (px)",     min: 0,   max: 120, step: 2 },
    { key: "galleryItemPadding",  label: "Item padding (px)", min: 0,   max: 80,  step: 2 },
  ];

  const GALLERY_PAGE_FIELDS = [
    { key: "galleryChromePad", label: "Page margin (px)", min: 8, max: 80, step: 2 },
  ];

  const GALLERY_SCRUBBER_FIELDS = [
    { key: "tickWidth",      label: "Tick width (px)",  min: 1,  max: 8,  step: 1 },
    { key: "tickGap",        label: "Tick gap (px)",    min: 2,  max: 24, step: 1 },
    { key: "tickMinHeight",  label: "Tick min height",  min: 2,  max: 48, step: 1 },
    { key: "tickMaxHeight",  label: "Tick max height",  min: 8,  max: 72, step: 1 },
    { key: "tickMinOpacity", label: "Tick dim opacity", min: 0,  max: 1,  step: 0.01 },
  ];

  const GALLERY_INTRO_FIELDS = [
    { key: "introStartMs", label: "Text start (ms)", min: 0, max: 600, step: 10 },
    { key: "introStagger", label: "Text stagger (ms)", min: 0, max: 200, step: 5 },
    { key: "introStageFadeMs", label: "Gallery fade (ms)", min: 200, max: 2000, step: 10 },
    { key: "introStageScaleMs", label: "Gallery scale (ms)", min: 200, max: 2500, step: 10 },
  ];

  const GALLERY_FIELDS = [
    ...GALLERY_ITEM_FIELDS,
    ...GALLERY_PAGE_FIELDS,
    ...GALLERY_SCRUBBER_FIELDS,
    ...GALLERY_INTRO_FIELDS,
  ];

  // Geometry changes have to be re-measured out of CSS (readSizes) before the
  // carousel can lay out against them.
  function applyGalleryChange() {
    applyTheme();
    readSizes();
    render();
  }

  function buildGalleryDebug() {
    debugGalleryControls.innerHTML = "";

    const groups = [
      ["Items", GALLERY_ITEM_FIELDS],
      ["Page", GALLERY_PAGE_FIELDS],
      ["Scrubber", GALLERY_SCRUBBER_FIELDS],
      ["Intro", GALLERY_INTRO_FIELDS],
    ];

    groups.forEach(([title, fields]) => {
      addSectionTitle(debugGalleryControls, title);
      fields.forEach((field) => {
        addDebugRow(debugGalleryControls, {
          ...field,
          getValue: () => THEME[field.key],
          setValue: (v) => {
            // Every gallery value except the opacity floor is a whole pixel.
            THEME[field.key] = field.step >= 1 ? Math.round(v) : v;
          },
        }, applyGalleryChange);
      });
    });
  }

  const ABOUT_FIELDS = [
    {
      key: "aboutLedeScale",
      label: "Lede scale",
      min: 0.8, max: 3.0, step: 0.05,
    },
    {
      key: "aboutColumnWidth",
      label: "Column width (px)",
      // step 4, not 8: the 396px default has to land on the grid or the slider
      // snaps to 400 and silently disagrees with the value it prints.
      min: 240, max: 720, step: 4,
    },
    {
      key: "aboutRevealStagger",
      label: "Line stagger (ms)",
      min: 0, max: 200, step: 5,
    },
    {
      key: "aboutHeaderStaggerMult",
      label: "Header stagger ×",
      min: 1, max: 6, step: 0.25,
    },
    {
      key: "aboutLineDurationMs",
      label: "Line duration (ms)",
      min: 150, max: 1000, step: 10,
    },
  ];

  function buildAboutDebug() {
    debugAboutControls.innerHTML = "";

    addSectionTitle(debugAboutControls, "Typography");
    ABOUT_FIELDS.slice(0, 2).forEach((field) => {
      addDebugRow(debugAboutControls, {
        ...field,
        getValue: () => THEME[field.key],
        setValue: (v) => { THEME[field.key] = v; },
      }, () => {
        applyTheme();
        relayoutPanels();
      });
    });

    addSectionTitle(debugAboutControls, "Reveal");
    ABOUT_FIELDS.slice(2).forEach((field) => {
      addDebugRow(debugAboutControls, {
        ...field,
        getValue: () => THEME[field.key],
        setValue: (v) => { THEME[field.key] = v; },
      }, () => {
        applyTheme();
        relayoutPanels();
      });
    });

    addDebugSelectRow(debugAboutControls, {
      key: "aboutRevealEasing",
      label: "Reveal easing",
      options: [
        { value: "linear",       label: "Linear" },
        { value: "easeOutQuad",  label: "Ease Out (Quad)" },
        { value: "easeOutCubic", label: "Ease Out (Cubic)" },
        { value: "easeOutQuart", label: "Ease Out (Quart)" },
        { value: "easeOutCirc",  label: "Ease Out (Circ)" },
        { value: "easeInCubic",  label: "Ease In (Cubic)" },
        { value: "easeInOut",    label: "Ease In–Out" },
      ],
      getValue: () => THEME.aboutRevealEasing,
      setValue: (v) => { THEME.aboutRevealEasing = v; },
    }, applyTheme);

    addSectionTitle(debugAboutControls, "Preview");
    const previewRow = document.createElement("div");
    previewRow.className = "debug__mode-row";
    [
      { dir: "in", label: "Play In" },
      { dir: "out", label: "Play Out" },
    ].forEach(({ dir, label }) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "debug__mode-btn";
      btn.textContent = label;
      btn.addEventListener("click", () => playAboutPreview(dir));
      previewRow.appendChild(btn);
    });
    debugAboutControls.appendChild(previewRow);
  }

  function buildDebug() {
    buildMotionDebug();
    buildThemeDebug();
    buildGalleryDebug();
    buildAboutDebug();
  }

  function setDebugTab(tab) {
    activeDebugTab = tab;
    debugTabs.forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.debugTab === tab);
    });
    debugMotionSection.classList.toggle("is-active", tab === "motion");
    debugThemeSection.classList.toggle("is-active", tab === "theme");
    debugGallerySection.classList.toggle("is-active", tab === "gallery");
    debugAboutSection.classList.toggle("is-active", tab === "about");
    debugReadout.style.display = tab === "motion" ? "" : "none";
  }

  function updateDebugReadout() {
    if (!debugReadout) return;
    const rows = [
      ["offset", offset.toFixed(3)],
      ["velocity", velocity.toFixed(5)],
      ["snap →", snapTarget == null ? "—" : String(snapTarget)],
      ["filter", activeFilter || "—"],
      ["visible", String(countInSet())],
      ["focused px", `${Math.round(focusedSize)}`],
    ];
    debugReadout.innerHTML = rows
      .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`)
      .join("");
  }

  function openDebug() {
    debugEl.classList.add("is-open");
    syncDebugInputs();
    updateDebugReadout();
  }
  function closeDebug() {
    debugEl.classList.remove("is-open");
  }
  function toggleDebug() {
    if (debugEl.classList.contains("is-open")) closeDebug();
    else openDebug();
  }

  function syncDebugInputs() {
    DEBUG_FIELDS.forEach((field) => {
      const input = document.getElementById(`dbg-${field.key}`);
      if (!input) return;
      input.value = String(CONFIG[field.key]);
      const valueEl = input.parentElement.querySelector(".debug__value");
      if (valueEl) valueEl.textContent = fieldDisplay(field, CONFIG[field.key]);
    });

    THEME_COLOR_FIELDS.forEach((field) => {
      const input = document.getElementById(`dbg-${field.key}`);
      if (!input) return;
      input.value = THEME[field.key];
      const valueEl = input.parentElement.querySelector(".debug__value");
      if (valueEl) valueEl.textContent = THEME[field.key].toUpperCase();
    });

    THEME_OPACITY_FIELDS
      .concat(THEME_FONT_FIELDS)
      .concat(THEME_LETTER_SPACING_FIELDS)
      .forEach((field) => {
        const input = document.getElementById(`dbg-${field.key}`);
        if (!input) return;
        input.value = String(THEME[field.key]);
        const valueEl = input.parentElement.querySelector(".debug__value");
        if (valueEl) valueEl.textContent = fieldDisplay({ ...field }, THEME[field.key]);
      });

    THEME_LETTERFORM_FIELDS.forEach((field) => {
      const select = document.getElementById(`dbg-${field.key}`);
      if (!select) return;
      select.value = String(THEME[field.key]);
      const valueEl = select.parentElement.querySelector(".debug__value");
      const active = field.options.find((opt) => opt.value === String(THEME[field.key]));
      if (valueEl) valueEl.textContent = active ? active.label : String(THEME[field.key]);
    });

    GALLERY_FIELDS.forEach((field) => {
      const input = document.getElementById(`dbg-${field.key}`);
      if (!input) return;
      input.value = String(THEME[field.key]);
      const valueEl = input.parentElement.querySelector(".debug__value");
      if (valueEl) valueEl.textContent = fieldDisplay(field, THEME[field.key]);
    });

    ABOUT_FIELDS.forEach((field) => {
      const input = document.getElementById(`dbg-${field.key}`);
      if (!input) return;
      input.value = String(THEME[field.key]);
      const valueEl = input.parentElement.querySelector(".debug__value");
      if (valueEl) valueEl.textContent = fieldDisplay(field, THEME[field.key]);
    });

    const easingSelect = document.getElementById("dbg-aboutRevealEasing");
    if (easingSelect) {
      easingSelect.value = THEME.aboutRevealEasing;
      const valueEl = easingSelect.parentElement.querySelector(".debug__value");
      const found = Array.from(easingSelect.options).find((o) => o.value === THEME.aboutRevealEasing);
      if (valueEl && found) valueEl.textContent = found.text;
    }
  }

  function resetDebug() {
    Object.assign(CONFIG, DEFAULTS);
    Object.assign(THEME, THEME_DEFAULTS);
    syncDebugInputs();
    applyTheme();
    readSizes();
    relayoutPanels();
    render();
  }

  async function copyDebug() {
    const json = JSON.stringify({ motion: CONFIG, theme: THEME }, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      debugCopyBtn.textContent = "Copied!";
      setTimeout(() => (debugCopyBtn.textContent = "Copy"), 1200);
    } catch (err) {
      console.log("Copy failed; values:\n", json);
    }
  }

  /* ----------------------------------------------------------------
     About view

     A crossfading overlay. Text reveals line-by-line: each paragraph is
     split into visual lines, and each line is wrapped in an overflow mask
     with an inner element that slides up from behind it on open. Splitting
     is done while the element is laid out (opacity 0, still measurable) and
     re-run on resize so line breaks stay correct.
  ---------------------------------------------------------------- */
  // How far into the last line's exit Work starts coming in (fraction of the
  // line duration). Lower = more overlap / faster-feeling handoff.
  const PANEL_EXIT_OVERLAP = 0.15;
  // Work -> panel: the text waits until the gallery has faded out (matches the
  // 320ms stage fade in the CSS), so it runs alone like Contact -> About does.
  const PANEL_OPEN_FROM_WORK_MS = 320;
  let panelOpenTimer = null;

  function splitLines(el) {
    const text = el.dataset.text != null ? el.dataset.text : el.textContent;
    el.dataset.text = text;

    // 1) Lay out as individual words so we can read their line positions.
    el.textContent = "";
    // Split on ordinary whitespace only, so a non-breaking space (&nbsp;)
    // keeps two words together on one line, e.g. "work&nbsp;in".
    const words = text.split(/[ \t\n\r]+/).filter(Boolean);
    const wordSpans = words.map((w) => {
      const s = document.createElement("span");
      s.style.display = "inline-block";
      s.textContent = w;
      return s;
    });
    wordSpans.forEach((s, i) => {
      el.appendChild(s);
      if (i < wordSpans.length - 1) el.appendChild(document.createTextNode(" "));
    });

    // 2) Group words into lines by their vertical offset.
    const lines = [];
    let current = null;
    let lastTop = null;
    wordSpans.forEach((s) => {
      const top = s.offsetTop;
      if (lastTop === null || Math.abs(top - lastTop) > 1) {
        current = [];
        lines.push(current);
        lastTop = top;
      }
      current.push(s.textContent);
    });

    // 3) Rebuild as masked lines.
    el.textContent = "";
    const inners = [];
    lines.forEach((wordsInLine, li) => {
      const line = document.createElement("span");
      line.className = "line";
      const inner = document.createElement("span");
      inner.className = "line__inner";
      if (li === lines.length - 1) inner.classList.add("line__inner--last");
      inner.textContent = wordsInLine.join(" ");
      line.appendChild(inner);
      el.appendChild(line);
      inners.push(inner);
    });
    return inners;
  }

  // CSS timing functions applied to each individual line's slide motion. The
  // stagger between lines is always uniform (constant cadence); this only
  // shapes how a single line eases as it moves into place.
  const LINE_EASINGS = {
    linear:       "linear",
    easeOutQuad:  "cubic-bezier(0.5, 1, 0.89, 1)",
    easeOutCubic: "cubic-bezier(0.33, 1, 0.68, 1)",
    easeOutQuart: "cubic-bezier(0.25, 1, 0.5, 1)",
    easeOutCirc:  "cubic-bezier(0, 0.55, 0.45, 1)",
    easeInCubic:  "cubic-bezier(0.32, 0, 0.67, 0)",
    easeInOut:    "cubic-bezier(0.65, 0, 0.35, 1)",
  };

  function wrapRevealMask(el) {
    const text = el.dataset.revealText != null ? el.dataset.revealText : el.textContent;
    el.dataset.revealText = text;
    el.textContent = "";
    const line = document.createElement("span");
    line.className = "line";
    const inner = document.createElement("span");
    inner.className = "line__inner line__inner--last";
    inner.textContent = text;
    line.appendChild(inner);
    el.appendChild(line);
    return inner;
  }

  // Wrap an element's existing children in a single mask/inner so the whole
  // element (e.g. a form field) reveals as one masked block. Idempotent.
  function wrapRevealBlock(el) {
    if (el.dataset.blockWrapped === "1") {
      return el.querySelector(":scope > .line__inner");
    }
    const inner = document.createElement("span");
    inner.className = "line__inner line__inner--last";
    while (el.firstChild) inner.appendChild(el.firstChild);
    el.appendChild(inner);
    el.classList.add("line");
    el.dataset.blockWrapped = "1";
    return inner;
  }

  // Split every [data-reveal] text element in `root` into masked lines, and
  // reveal [data-reveal-block] elements as single masked blocks. Delays run at
  // a constant cadence (bigger step for the .panel__lede header). Returns the
  // largest delay assigned, used to time the exit handoff.
  function setupPanelReveal(root) {
    const targets = root.querySelectorAll("[data-reveal], [data-reveal-block]");
    const stagger = THEME.aboutRevealStagger;
    const headerStep = stagger * (THEME.aboutHeaderStaggerMult || 1);
    let delay = 0;
    let maxDelay = 0;

    targets.forEach((el) => {
      const step = el.closest(".panel__lede") ? headerStep : stagger;
      const blockStartDelay = delay;

      if (el.hasAttribute("data-reveal-block")) {
        const inner = wrapRevealBlock(el);
        if (inner) inner.style.setProperty("--reveal-delay", `${Math.round(delay)}ms`);
        maxDelay = Math.max(maxDelay, delay);
        delay += step;
        return;
      }

      splitLines(el).forEach((inner) => {
        inner.style.setProperty("--reveal-delay", `${Math.round(delay)}ms`);
        maxDelay = Math.max(maxDelay, delay);
        delay += step;
      });

      // A form field's baseline draws in sync with its label's mask-slide,
      // even though the line itself isn't part of the text-splitting above.
      if (el.classList.contains("field__label")) {
        const fieldLine = el.parentElement?.querySelector(".field__line");
        if (fieldLine) fieldLine.style.setProperty("--reveal-delay", `${Math.round(blockStartDelay)}ms`);
      }

      // Principle numbers piggyback on the delay of their title's first line.
      if (el.classList.contains("about__point-title")) {
        const num = el.closest(".about__point-header")?.querySelector(".about__point-num");
        if (num) {
          let numInner = num.querySelector(".line__inner");
          if (!numInner) numInner = wrapRevealMask(num);
          numInner.style.setProperty("--reveal-delay", `${Math.round(blockStartDelay)}ms`);
        }
      }
    });

    return maxDelay;
  }

  /* ----------------------------------------------------------------
     First-load intro

     The page chrome reveals through the same per-line masks the About
     panel uses, while the gallery animates in through the same transition
     it uses when returning from a panel. Masks are removed once the last
     line lands, so the chrome's resting DOM is exactly what it was before.
  ---------------------------------------------------------------- */
  const INTRO_IMAGE_WAIT_MS = 1500;

  const INTRO_SELECTORS = [
    ".site-name",
    ".meta__date",
    ".meta__time",
    ".nav__item",
    ".location",
  ];

  function unwrapRevealMask(el) {
    const inner = el.querySelector(":scope > .line > .line__inner");
    if (!inner) return;
    // Read the CURRENT text, not the value captured at wrap time — the clock
    // keeps writing into the inner while the intro plays.
    el.textContent = inner.textContent;
    delete el.dataset.revealText;
  }

  let introPlayed = false;

  // Always reachable end state: masks gone, both intro classes cleared. The
  // page must never be able to get stuck in the retracted start state.
  function finishIntro(els) {
    els.forEach(unwrapRevealMask);
    pageEl.classList.remove("page--intro", "page--intro-in");
    document.documentElement.classList.remove("booting");
  }

  function onIntroVisible() {
    if (document.visibilityState !== "visible") return;
    document.removeEventListener("visibilitychange", onIntroVisible);
    playIntro();
  }

  function playIntro() {
    if (introPlayed) return;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      introPlayed = true;
      finishIntro([]);
      return;
    }

    // requestAnimationFrame does not run in a background tab, so the reveal
    // below would never be triggered and the page would sit retracted and
    // invisible. Wait until it is actually on screen — there is nothing to
    // watch before then anyway.
    if (document.visibilityState === "hidden") {
      document.addEventListener("visibilitychange", onIntroVisible);
      // ...but never wait forever. If the tab is never brought forward, settle
      // to the resting state anyway rather than risk a permanently blank page.
      setTimeout(() => {
        if (introPlayed) return;
        introPlayed = true;
        document.removeEventListener("visibilitychange", onIntroVisible);
        finishIntro([]);
      }, 10000);
      return;
    }

    introPlayed = true;

    const els = INTRO_SELECTORS.flatMap((sel) =>
      Array.from(document.querySelectorAll(sel))
    );

    let delay = THEME.introStartMs;
    let maxDelay = delay;
    els.forEach((el) => {
      const inner = wrapRevealMask(el);
      // Tag the intro's own masks so .page--intro-in only reveals these, not
      // a panel's lines if About/Contact is opened while the intro is running.
      inner.classList.add("line__inner--intro");
      inner.style.setProperty("--reveal-delay", `${Math.round(delay)}ms`);
      maxDelay = delay;
      delay += THEME.introStagger;
    });

    // The masked start state is in place, so the page can be shown now.
    document.documentElement.classList.remove("booting");

    // Commit the masked start state before opting in, so the browser has two
    // distinct states to transition between.
    void pageEl.offsetWidth;

    // Whichever finishes last decides when it is safe to drop .page--intro-in.
    // Pulling it while the gallery is still moving would swap the transition
    // out from under a running animation and snap it into place. The 200ms
    // matches the intro chrome's transition-delay in the stylesheet.
    const textEndMs = maxDelay + THEME.aboutLineDurationMs;
    const galleryEndMs =
      200 + Math.max(THEME.introStageFadeMs, THEME.introStageScaleMs);
    const settleMs = Math.max(textEndMs, galleryEndMs) + 80;

    // Backstop first: reaching the resting state must NOT depend on a frame
    // callback. A window that reports "visible" while fully occluded can starve
    // rAF indefinitely, and without this the page would stay retracted and
    // invisible. finishIntro is idempotent, so a double call is harmless.
    let settleTimer = setTimeout(() => finishIntro(els), settleMs + 1200);
    let revealed = false;

    const reveal = () => {
      if (revealed) return;
      revealed = true;
      pageEl.classList.remove("page--intro");
      pageEl.classList.add("page--intro-in");
      // The reveal really started, so replace the backstop with tight timing.
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => finishIntro(els), settleMs);
    };

    // TWO frames, not one. init() runs before the first paint, so a single rAF
    // flips the class while the retracted state has still never been rendered —
    // the browser then has no distinct "before" value and skips the transition
    // entirely, which is why the gallery used to appear already in place.
    // Waiting for a painted frame gives the transition something to start from.
    requestAnimationFrame(() => requestAnimationFrame(reveal));
    // ...and a timer in case rAF is being starved, so the reveal still happens.
    setTimeout(reveal, 150);
  }

  /* ----------------------------------------------------------------
     Panel registry + navigation

     Each reveal panel (About, Contact) is a full-page overlay that
     crossfades with the carousel over a shared opaque backdrop. Only one
     is open at a time; `activePanel` tracks it (null = Work).
  ---------------------------------------------------------------- */
  const panels = {};
  let panelCloseTimer = null;

  function makePanel(el, name) {
    if (!el) return null;
    const p = { el, name, maxDelay: 0 };
    panels[name] = p;
    return p;
  }

  const contactEl = document.getElementById("contact");
  const readingEl = document.getElementById("reading");
  const seriesEl = document.getElementById("series");
  const archiveEl = document.getElementById("archive");
  const aboutPanel = makePanel(aboutEl, "about");
  const contactPanel = makePanel(contactEl, "contact");
  const readingPanel = makePanel(readingEl, "reading");
  const seriesPanel = makePanel(seriesEl, "series");
  const archivePanel = makePanel(archiveEl, "all");

  /* ----------------------------------------------------------------
     Reading view — full writing pieces, opened by "Continue →".
     Reuses the same panel + line-reveal + hash-routing machinery as
     About/Contact; the only extra is a per-piece slug in the URL.
  ---------------------------------------------------------------- */
  // slug -> writing item, built from ITEMS so content lives in one place.
  const WRITING = {};
  ITEMS.forEach((it) => {
    if (it.opens === "reading" && it.slug) WRITING[it.slug] = it;
  });

  const readingMetaEl = document.getElementById("readingMeta");
  const readingTitleEl = document.getElementById("readingTitle");
  const readingBodyEl = document.getElementById("readingBody");

  // Populate the reading panel's DOM for a slug. Must run BEFORE the panel
  // opens, so setupPanelReveal (called on open) splits the fresh paragraphs.
  function setReadingContent(slug) {
    const item = WRITING[slug];
    if (!item || !readingEl) return false;
    // splitLines() caches text in dataset.text on first run; these reused
    // elements start empty, so clear the cache before repopulating or the
    // reveal will replay the stale (empty) text.
    readingMetaEl.textContent = item.meta || "";
    delete readingMetaEl.dataset.text;
    readingTitleEl.textContent = item.title || "";
    delete readingTitleEl.dataset.text;
    readingBodyEl.innerHTML = "";
    (item.full || [item.body || ""]).forEach((para) => {
      const p = document.createElement("p");
      p.className = "reading__para";
      p.setAttribute("data-reveal", "");
      p.textContent = para;
      readingBodyEl.appendChild(p);
    });
    readingEl.dataset.slug = slug;
    return true;
  }

  // Open a piece: set content, write the URL, play the reveal.
  function openReading(slug) {
    if (!setReadingContent(slug)) return;
    writeReadingRoute(slug);
    navTo("reading", { updateUrl: false });
  }

  /* ----------------------------------------------------------------
     Series view — a project's full photo grid, opened by clicking a
     focused "series" card. Same panel + reveal + routing as reading;
     the body is a grid of frames rather than paragraphs.
  ---------------------------------------------------------------- */
  // slug -> series item, built from ITEMS so content lives in one place.
  const SERIES = {};
  ITEMS.forEach((it) => {
    if (it.opens === "series" && it.slug) SERIES[it.slug] = it;
  });

  const seriesMetaEl = document.getElementById("seriesMeta");
  const seriesTitleEl = document.getElementById("seriesTitle");
  const seriesIntroEl = document.getElementById("seriesIntro");
  const seriesGridEl = document.getElementById("seriesGrid");

  // Populate the series grid for a slug. Must run BEFORE the panel opens so
  // setupPanelReveal (on open) assigns reveal delays to the fresh figures.
  function setSeriesContent(slug) {
    const item = SERIES[slug];
    if (!item || !seriesEl) return false;
    // Reused elements cache split text in dataset.text; clear before repopulating.
    seriesMetaEl.textContent = item.meta || "";
    delete seriesMetaEl.dataset.text;
    seriesTitleEl.textContent = item.title || "";
    delete seriesTitleEl.dataset.text;
    // Optional essay intro: a series that also carries `writing` shows its
    // paragraphs above the grid (a series-with-essay). Hidden when absent.
    if (seriesIntroEl) {
      seriesIntroEl.innerHTML = "";
      delete seriesIntroEl.dataset.text;
      const intro = Array.isArray(item.full) ? item.full : [];
      intro.forEach((para) => {
        const p = document.createElement("p");
        p.className = "series__intro-para";
        p.setAttribute("data-reveal", "");
        p.textContent = para;
        seriesIntroEl.appendChild(p);
      });
      seriesIntroEl.hidden = intro.length === 0;
    }
    seriesGridEl.innerHTML = "";
    (item.photos || []).forEach((photo) => {
      const fig = document.createElement("figure");
      fig.className = "series__frame";
      fig.setAttribute("data-reveal-block", "");
      const img = document.createElement("img");
      setPhotoSrc(img, photo.src, SIZES.tile);
      img.alt = photo.alt || "";
      img.loading = "lazy";
      img.decoding = "async";
      img.draggable = false;
      fig.appendChild(img);
      seriesGridEl.appendChild(fig);
    });
    seriesEl.dataset.slug = slug;
    return true;
  }

  // Open a series: set content, write the URL, play the reveal.
  function openSeries(slug) {
    if (!setSeriesContent(slug)) return;
    writeSeriesRoute(slug);
    navTo("series", { updateUrl: false });
  }

  /* ----------------------------------------------------------------
     Archive view — the contact sheet: every frame on the site in one
     grid. Content is static (all work), so it's built once at init and
     routed like About/Contact (a single /all/ path, no slug).
  ---------------------------------------------------------------- */
  const archiveGridEl = document.getElementById("archiveGrid");
  const archiveMetaEl = document.getElementById("archiveMeta");

  function buildArchiveGrid() {
    if (!archiveGridEl) return;
    if (archiveMetaEl) archiveMetaEl.textContent = `${ALL_PHOTOS.length} photos`;
    archiveGridEl.innerHTML = "";
    CONTACT_SHEET.forEach((photo) => {
      const fig = document.createElement("figure");
      fig.className = "series__frame";
      fig.setAttribute("data-reveal-block", "");
      const img = document.createElement("img");
      // Source attached on first open (loadArchiveImages): the closed panel
      // still sits over the viewport, so lazy-loading alone wouldn't stop
      // every tile downloading on the first visit to the homepage.
      img.dataset.src = photo.src;
      img.alt = photo.alt || "";
      img.decoding = "async";
      img.draggable = false;
      fig.appendChild(img);
      archiveGridEl.appendChild(fig);
    });
  }

  /* ----------------------------------------------------------------
     Photo viewer — tap a tile on More or in a series to see it whole,
     full screen. The photos sit side by side in a strip that scrolls:
     swipe on a phone, scroll (either direction) on a trackpad or mouse,
     or use the arrows / arrow keys. Esc, Close or a tap beside the photo
     closes it.
  ---------------------------------------------------------------- */
  const viewerEl = document.getElementById("viewer");
  const viewerTrack = document.getElementById("viewerTrack");
  const viewerCount = document.getElementById("viewerCount");
  let viewerList = [];
  let viewerIndex = 0;
  let viewerReturnFocus = null;

  // Attach sources only near the current photo, so opening the viewer on a
  // 60-photo grid doesn't download all 60 full-size files.
  function loadViewerAround(i) {
    const slides = viewerTrack.children;
    for (let k = i - 2; k <= i + 2; k++) {
      const img = slides[k] && slides[k].querySelector("img[data-src]");
      if (!img) continue;
      img.onload = () => img.classList.add("is-loaded");
      setPhotoSrc(img, img.dataset.src, "100vw");
      delete img.dataset.src;
      if (img.complete && img.naturalWidth) img.classList.add("is-loaded");
    }
  }

  function setViewerIndex(i) {
    viewerIndex = i;
    viewerCount.textContent = `${i + 1} / ${viewerList.length}`;
    loadViewerAround(i);
  }

  function showViewerPhoto(i, instant) {
    const n = viewerList.length;
    const to = Math.max(0, Math.min(n - 1, i));
    viewerTrack.scrollTo({ left: to * viewerTrack.clientWidth, behavior: instant ? "instant" : "smooth" });
    setViewerIndex(to);
  }

  function buildViewerSlides(list) {
    viewerTrack.innerHTML = "";
    list.forEach((photo) => {
      const slide = document.createElement("figure");
      slide.className = "viewer__slide";
      const img = document.createElement("img");
      img.className = "viewer__img";
      img.dataset.src = photo.src;
      img.alt = photo.alt || "";
      img.draggable = false;
      img.decoding = "async";
      const cap = document.createElement("figcaption");
      cap.className = "viewer__caption";
      cap.textContent = photo.meta || "";
      slide.append(img, cap);
      viewerTrack.appendChild(slide);
    });
  }

  function openViewer(list, i) {
    if (!viewerEl || !list.length) return;
    viewerList = list;
    viewerReturnFocus = document.activeElement;
    buildViewerSlides(list);
    viewerEl.hidden = false;
    document.documentElement.classList.add("viewer-open");
    showViewerPhoto(i, true);
    requestAnimationFrame(() => viewerEl.classList.add("is-open"));
    document.getElementById("viewerClose").focus({ preventScroll: true });
  }

  function closeViewer() {
    if (!viewerEl || viewerEl.hidden) return;
    viewerEl.classList.remove("is-open");
    document.documentElement.classList.remove("viewer-open");
    setTimeout(() => {
      if (viewerEl.classList.contains("is-open")) return;
      viewerEl.hidden = true;
      viewerTrack.innerHTML = "";
    }, 220);
    if (viewerReturnFocus && viewerReturnFocus.focus) viewerReturnFocus.focus({ preventScroll: true });
  }

  // Tiles open the viewer on the grid's own photo list.
  function wireGridViewer(gridEl, getList) {
    if (!gridEl) return;
    gridEl.addEventListener("click", (e) => {
      const fig = e.target.closest(".series__frame");
      if (!fig) return;
      const i = Array.from(gridEl.querySelectorAll(".series__frame")).indexOf(fig);
      if (i >= 0) openViewer(getList(), i);
    });
  }

  if (viewerEl && viewerTrack) {
    document.getElementById("viewerClose").addEventListener("click", closeViewer);
    document.getElementById("viewerPrev").addEventListener("click", () => showViewerPhoto(viewerIndex - 1));
    document.getElementById("viewerNext").addEventListener("click", () => showViewerPhoto(viewerIndex + 1));
    // A tap beside the photo (not on it or a control) closes.
    viewerTrack.addEventListener("click", (e) => {
      if (e.target.classList.contains("viewer__slide")) closeViewer();
    });
    // Keep the counter and loading in step with native scrolling.
    let scrollRaf = null;
    viewerTrack.addEventListener("scroll", () => {
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = null;
        const w = viewerTrack.clientWidth || 1;
        const i = Math.round(viewerTrack.scrollLeft / w);
        if (i !== viewerIndex) setViewerIndex(i);
      });
    }, { passive: true });
    // A mouse wheel scrolls up/down; turn that into one photo per flick.
    // Sideways trackpad scrolling is left to the browser.
    let wheelAcc = 0;
    let wheelLock = 0;
    viewerEl.addEventListener("wheel", (e) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      if (performance.now() < wheelLock) return;
      wheelAcc += e.deltaY;
      if (Math.abs(wheelAcc) > 40) {
        showViewerPhoto(viewerIndex + (wheelAcc > 0 ? 1 : -1));
        wheelAcc = 0;
        wheelLock = performance.now() + 420;
      }
    }, { passive: false });
    // Capture phase, so the carousel and panels never see these keys.
    window.addEventListener("keydown", (e) => {
      if (viewerEl.hidden) return;
      if (e.key === "Escape") closeViewer();
      else if (e.key === "ArrowRight") showViewerPhoto(viewerIndex + 1);
      else if (e.key === "ArrowLeft") showViewerPhoto(viewerIndex - 1);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
    // Swipe down closes (side to side is the strip's own scrolling).
    let sx = 0, sy = 0, tracking = false;
    viewerEl.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1) { tracking = false; return; }
      tracking = true; sx = e.touches[0].clientX; sy = e.touches[0].clientY;
    }, { passive: true });
    viewerEl.addEventListener("touchend", (e) => {
      if (!tracking) return;
      tracking = false;
      const t = e.changedTouches[0];
      const dx = t.clientX - sx, dy = t.clientY - sy;
      if (dy > 90 && dy > Math.abs(dx) * 1.5) closeViewer();
    }, { passive: true });
    // Keep the current photo in place when the window (or phone) turns.
    window.addEventListener("resize", () => {
      if (!viewerEl.hidden) showViewerPhoto(viewerIndex, true);
    });
  }

  function loadArchiveImages() {
    if (!archiveGridEl) return;
    archiveGridEl.querySelectorAll("img[data-src]").forEach((img) => {
      setPhotoSrc(img, img.dataset.src, SIZES.tile);
      delete img.dataset.src;
    });
  }

  function openArchive() {
    navTo("all");
  }

  wireGridViewer(archiveGridEl, () => CONTACT_SHEET);
  wireGridViewer(seriesGridEl, () => {
    const item = ITEMS.find((it) => it.type === "series" && it.slug === seriesEl.dataset.slug);
    return item ? item.photos.map((p) => ({ ...p, meta: item.meta || "" })) : [];
  });

  // Re-split every panel (line breaks depend on width/fonts) and restore its
  // current reveal state without animating.
  function relayoutPanels() {
    Object.values(panels).forEach((p) => {
      p.maxDelay = setupPanelReveal(p.el);
      p.el.classList.add("panel--no-anim");
      p.el.classList.toggle("is-in", activePanel === p);
      void p.el.offsetWidth;
      p.el.classList.remove("panel--no-anim");
    });
  }

  // Reveal a panel's lines from scratch (backdrop assumed already up).
  function revealPanelLines(p) {
    p.el.scrollTop = 0;
    p.el.classList.add("panel--no-anim");
    p.el.classList.remove("is-in");
    p.el.classList.add("is-active");
    requestAnimationFrame(() => {
      p.maxDelay = setupPanelReveal(p.el);
      void p.el.offsetWidth;
      p.el.classList.remove("panel--no-anim");
      requestAnimationFrame(() => p.el.classList.add("is-in"));
    });
  }

  // Clear every panel's active/leaving state and page--panel-* class except
  // `except` (if given). Used to recover cleanly if a transition is
  // interrupted mid-flight by another one.
  function resetPanelState(except) {
    Object.values(panels).forEach((p) => {
      if (p === except) return;
      p.el.classList.remove("is-active", "is-leaving", "is-in");
      p.el.setAttribute("aria-hidden", "true");
    });
    Object.keys(panels).forEach((n) => pageEl.classList.remove(`page--panel-${n}`));
  }

  // Open a panel from Work: fade in the backdrop + retire the carousel chrome,
  // then reveal the lines.
  function openPanel(p) {
    if (panelCloseTimer) { clearTimeout(panelCloseTimer); panelCloseTimer = null; }
    resetPanelState(p);
    activePanel = p;
    p.el.setAttribute("aria-hidden", "false");
    updateNavActive(p.name);
    pageEl.classList.remove("page--panel-leaving");
    pageEl.classList.add("page--panel");
    pageEl.classList.add(`page--panel-${p.name}`);
    if (panelOpenTimer) clearTimeout(panelOpenTimer);
    panelOpenTimer = setTimeout(() => {
      panelOpenTimer = null;
      if (activePanel === p) revealPanelLines(p);
    }, PANEL_OPEN_FROM_WORK_MS);
  }

  // Close the active panel back to Work: mask the lines out while the backdrop
  // stays opaque, then hand off to Work once they've gone.
  function closePanel(p) {
    if (!p) return;
    if (panelOpenTimer) { clearTimeout(panelOpenTimer); panelOpenTimer = null; }
    activePanel = null;
    p.el.setAttribute("aria-hidden", "true");
    updateNavActive("work");
    pageEl.classList.add("page--panel-leaving");
    p.el.classList.add("is-leaving");
    p.el.classList.remove("is-in");

    // Exiting lines all start at once (no stagger — see the CSS), so the
    // exit's own "last line" starts at delay 0 regardless of p.maxDelay
    // (which reflects the entrance's staggered spread, not the exit's).
    const exitMs = Math.round(THEME.aboutLineDurationMs * PANEL_EXIT_OVERLAP);
    if (panelCloseTimer) clearTimeout(panelCloseTimer);
    panelCloseTimer = setTimeout(() => finishPanelClose(p), exitMs);
  }

  function finishPanelClose(p) {
    if (activePanel === p) return; // reopened mid-close
    if (panelCloseTimer) { clearTimeout(panelCloseTimer); panelCloseTimer = null; }
    if (!pageEl.classList.contains("page--panel")) return; // already finished
    pageEl.classList.remove("page--panel");
    pageEl.classList.remove("page--panel-leaving");
    resetPanelState(null);
  }

  // Switch directly between two panels over the same backdrop: play the old
  // one's line-out exit (same as closing to Work), then reveal the new one
  // once it's gone.
  function switchPanel(from, to) {
    if (panelCloseTimer) { clearTimeout(panelCloseTimer); panelCloseTimer = null; }
    if (panelOpenTimer) { clearTimeout(panelOpenTimer); panelOpenTimer = null; }

    // If an earlier switch's exit was interrupted before it finished, snap it
    // away instantly first so we don't end up with two panels' classes live.
    resetPanelState(from);
    pageEl.classList.add(`page--panel-${from.name}`);

    activePanel = to;
    updateNavActive(to.name);

    pageEl.classList.add("page--panel-leaving");
    from.el.setAttribute("aria-hidden", "true");
    from.el.classList.add("is-leaving");
    from.el.classList.remove("is-in");

    // Exiting lines all start at once (no stagger), so the exit's own "last
    // line" starts at delay 0 regardless of from.maxDelay — see closePanel.
    const exitMs = Math.round(THEME.aboutLineDurationMs * PANEL_EXIT_OVERLAP);
    panelCloseTimer = setTimeout(() => {
      panelCloseTimer = null;
      from.el.classList.remove("is-active", "is-leaving");
      pageEl.classList.remove("page--panel-leaving");
      pageEl.classList.remove(`page--panel-${from.name}`);

      to.el.setAttribute("aria-hidden", "false");
      pageEl.classList.add(`page--panel-${to.name}`);
      revealPanelLines(to);
    }, exitMs);
  }

  /* ----------------------------------------------------------------
     Routing

     About and Contact get their own URLs while keeping the in-page
     transition: navigating never reloads, it just rewrites the URL and plays
     the same reveal. Clean paths (/about/, /read/<slug>/) rather than #hash:
     a build step (scripts/generate-routes.mjs, run in CI) emits a real
     index.html for each route, so a refresh or shared link loads directly —
     no server rewrites needed. <base href="/"> keeps assets resolving.
  ---------------------------------------------------------------- */
  const PANEL_ROUTES = ["about", "contact", "all"];
  // Panels whose web address differs from their internal name. The More
  // page (internally "all", the contact sheet) lives at /more/; older
  // /all/ and /contact-sheet/ links still open it.
  const ROUTE_PATHS = { all: "more" };

  const ROUTE_TITLES = {
    work: "kelsey nichols",
    about: "kelsey nichols",
    contact: "kelsey nichols",
    all: "kelsey nichols",
  };

  // Parse the pathname into { name, slug }. Reading pieces are a two-part
  // path (/read/<slug>/); everything else is a single-token panel name.
  // Leading/trailing slashes are stripped so "/about" and "/about/" both work.
  function parsePath() {
    const p = location.pathname.replace(/^\/+|\/+$/g, "").toLowerCase();
    if (p.startsWith("read/")) {
      const slug = p.slice("read/".length).replace(/\/+$/, "");
      if (WRITING[slug]) return { name: "reading", slug };
    }
    if (p.startsWith("series/")) {
      const slug = p.slice("series/".length).replace(/\/+$/, "");
      if (SERIES[slug]) return { name: "series", slug };
    }
    if (p === ROUTE_PATHS.all || p === "contact-sheet") return { name: "all" };
    return { name: PANEL_ROUTES.includes(p) ? p : "work" };
  }

  function setRouteTitle(name, slug) {
    if (name === "reading" && slug && WRITING[slug]) {
      document.title = "kelsey nichols";
      return;
    }
    if (name === "series" && slug && SERIES[slug]) {
      document.title = "kelsey nichols";
      return;
    }
    document.title = ROUTE_TITLES[name] || ROUTE_TITLES.work;
  }

  // Analytics (GoatCounter, loaded in index.html). It counts the page someone
  // lands on by itself; switching pages here doesn't reload, so each switch
  // is counted by hand. It skips localhost and LAN previews on its own.
  function countView(path) {
    const gc = window.goatcounter;
    if (gc && typeof gc.count === "function") gc.count({ path });
  }

  function writeRoute(name, replace) {
    // Trailing slash matches the generated directory pages, so a refresh
    // hits /about/index.html directly with no host-side redirect.
    const url = name === "work" ? "/" : `/${ROUTE_PATHS[name] || name}/`;
    setRouteTitle(name);
    // Don't stack identical entries (Escape pressed twice on Work, say).
    if (!replace && new URL(url, location.href).href === location.href) return;
    try {
      history[replace ? "replaceState" : "pushState"](null, "", url);
    } catch (err) {
      // Some origins reject history writes; the view still navigates fine.
    }
    if (!replace) countView(url);
  }

  // Same as writeRoute but for a reading piece's two-part path.
  function writeReadingRoute(slug, replace) {
    const url = `/read/${slug}/`;
    setRouteTitle("reading", slug);
    if (!replace && new URL(url, location.href).href === location.href) return;
    try {
      history[replace ? "replaceState" : "pushState"](null, "", url);
    } catch (err) {
      // Some origins reject history writes; the view still navigates fine.
    }
    if (!replace) countView(url);
  }

  // Same as writeRoute but for a series' two-part path (/series/<slug>/).
  function writeSeriesRoute(slug, replace) {
    const url = `/series/${slug}/`;
    setRouteTitle("series", slug);
    if (!replace && new URL(url, location.href).href === location.href) return;
    try {
      history[replace ? "replaceState" : "pushState"](null, "", url);
    } catch (err) {
      // Some origins reject history writes; the view still navigates fine.
    }
    if (!replace) countView(url);
  }

  // Back/forward land here via popstate. navTo is idempotent, so re-syncing
  // to a URL the view already matches is harmless.
  function syncFromUrl() {
    const r = parsePath();
    setRouteTitle(r.name, r.slug);
    if (r.name === "reading") setReadingContent(r.slug);
    if (r.name === "series") setSeriesContent(r.slug);
    navTo(r.name, { updateUrl: false });
  }

  // Single entry point for navigation. `name` is "work" (or "home") or a
  // panel name ("about" / "contact"). Pass { updateUrl: false } when the URL
  // is already the source of truth, to avoid writing history back on itself.
  function navTo(name, opts) {
    closeViewer();
    const options = opts || {};
    const target = panels[name] || null;
    if (options.updateUrl !== false) {
      writeRoute(target ? target.name : "work", options.replace);
    }
    if (target === activePanel) return;
    if (!target) { closePanel(activePanel); return; }
    if (target.el === archiveEl) loadArchiveImages();
    if (!activePanel) openPanel(target);
    else switchPanel(activePanel, target);
  }

  // Debug helper: replay just the line reveal in/out on the About panel
  // without the Work handoff, so the animation can be tuned in place.
  function playAboutPreview(direction) {
    const p = aboutPanel;
    if (!p) return;

    // If About isn't the active panel, opening it plays the "in" reveal.
    if (activePanel !== p) {
      if (direction === "in") navTo("about");
      return;
    }

    if (panelCloseTimer) { clearTimeout(panelCloseTimer); panelCloseTimer = null; }
    pageEl.classList.remove("page--panel-leaving");

    // Snap instantly to the opposite state, then animate to the target so the
    // full reveal plays every time regardless of the current state.
    p.el.classList.add("panel--no-anim");
    p.el.classList.toggle("is-in", direction !== "in");
    void p.el.offsetWidth;
    p.el.classList.remove("panel--no-anim");
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        p.el.classList.toggle("is-in", direction === "in");
      });
    });
  }

  function updateNavActive(section) {
    // Reading, series, and the archive are sub-views of Work — keep Work lit.
    const active = (section === "reading" || section === "series" || section === "all")
      ? "work" : section;
    navItems.forEach((a) => {
      const nav = a.dataset.nav;
      if (nav === "about" || nav === "work" || nav === "contact") {
        a.classList.toggle("is-active", nav === active);
      }
    });
  }

  // Contact form: posts JSON to CONTACT_ENDPOINT, which emails Kelsey via
  // Resend. Stays on the page and reports back in the status line.
  function setupContactForm() {
    const form = document.getElementById("contactForm");
    if (!form) return;
    const submit = form.querySelector(".contact__submit");
    const status = document.getElementById("contactStatus");
    const sentBox = document.getElementById("contactSent");
    const againBtn = document.getElementById("contactAgain");
    const INSTAGRAM = '<a href="https://www.instagram.com/kelsey_nichols/" target="_blank" rel="noopener">@kelsey_nichols</a>';
    // Status line. `html` is only ever one of the fixed strings in this file.
    const say = (text, { error = false, html = false } = {}) => {
      if (!status) return;
      if (html) status.innerHTML = text; else status.textContent = text;
      status.classList.toggle("is-error", error && !!text);
    };
    // Flag the field with the problem and put the cursor in it.
    const flag = (input, text) => {
      input.closest(".field")?.classList.add("field--error");
      say(text, { error: true });
      input.focus();
    };
    // Typing into a flagged field clears its error.
    form.querySelectorAll(".field__input").forEach((input) => {
      input.addEventListener("input", () => {
        const field = input.closest(".field");
        if (field?.classList.contains("field--error")) {
          field.classList.remove("field--error");
          if (!form.querySelector(".field--error")) say("");
        }
      });
    });
    if (againBtn) {
      againBtn.addEventListener("click", () => {
        sentBox.hidden = true;
        form.hidden = false;
        say("");
        form.querySelector(".field__input")?.focus();
      });
    }
    let sending = false;

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (sending) return;

      const data = new FormData(form);
      const field = (k) => (data.get(k) || "").toString().trim();
      const payload = {
        name: field("name"),
        email: field("email"),
        phone: field("phone"),
        message: field("message"),
        company: field("company"), // spam trap
      };

      form.querySelectorAll(".field--error").forEach((f) => f.classList.remove("field--error"));
      if (!payload.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
        flag(form.elements.email, payload.email
          ? "that email doesn't look right. check it so i can write back."
          : "add your email so i can write back.");
        return;
      }
      if (!payload.message) { flag(form.elements.message, "add a message first."); return; }
      if (!CONTACT_ENDPOINT) { say(CONTACT_FALLBACK, { error: true }); return; }

      sending = true;
      if (submit) { submit.disabled = true; submit.textContent = "Sending"; }
      say("");
      try {
        const res = await fetch(CONTACT_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        form.reset();
        say("");
        form.hidden = true;
        if (sentBox) {
          sentBox.hidden = false;
          sentBox.querySelector(".contact__sent-text")?.focus();
        }
      } catch (err) {
        console.error("Contact form failed:", err);
        say(`that didn't send. try again, or find me on instagram: ${INSTAGRAM}`, { error: true, html: true });
      } finally {
        sending = false;
        if (submit) { submit.disabled = false; submit.textContent = "Send"; }
      }
    });
  }

  /* ----------------------------------------------------------------
     Init
  ---------------------------------------------------------------- */
  function init() {
    document.querySelectorAll('.nav__item, .site-name, .about__link').forEach((a) => {
      a.addEventListener("click", (e) => {
        // These are real hrefs now, so let the browser handle modified clicks
        // natively — cmd/ctrl-click still opens the route in a new tab.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        const nav = a.dataset.nav;
        if (nav === "about" || nav === "contact") navTo(nav);
        else if (nav === "work" || nav === "home") { applyFilter(null); animateOffsetTo(0, CONFIG.filterOffsetMs); navTo("work"); }
      });
    });

    setupContactForm();

    // "← Back" in the reading panel returns to Work (same as Esc / the Work nav).
    if (readingEl) {
      const backBtn = document.getElementById("readingBack");
      if (backBtn) backBtn.addEventListener("click", () => navTo("work"));
    }

    // Same "← Back" return for the series grid panel.
    if (seriesEl) {
      const backBtn = document.getElementById("seriesBack");
      if (backBtn) backBtn.addEventListener("click", () => navTo("work"));
    }

    // Archive (contact sheet): build its grid once, wire its "← Back".
    if (archiveEl) {
      buildArchiveGrid();
      const backBtn = document.getElementById("archiveBack");
      if (backBtn) backBtn.addEventListener("click", () => navTo("work"));
    }


    buildItems();
    buildScrubber();
    readSizes();

    // The debug panel is a development affordance — it must never be able to
    // take the site down with it. It used to be built inline here, ahead of
    // every addEventListener below, so one bad reference in it left the page
    // with no wheel/key/click handlers at all: no scrolling, no first render,
    // and no way to open the panel to find out why.
    let debugReady = true;
    try {
      buildDebug();
      setDebugTab("theme");
    } catch (err) {
      debugReady = false;
      console.error("Debug panel failed to build; continuing without it.", err);
      debugEl.remove();
    }

    applyTheme();
    Object.values(panels).forEach((p) => setupPanelReveal(p.el));

    // Open a few frames into the reel (clamped for short reels).
    offset = Math.max(0, Math.min(countInSet() - 1, CONFIG.startIndex));
    render();
    updateClock();
    setInterval(updateClock, 1000);

    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);

    stage.addEventListener("touchstart", onTouchStart, { passive: true });
    stage.addEventListener("touchmove", onTouchMove, { passive: false });
    stage.addEventListener("touchend", onTouchEnd, { passive: true });
    stage.addEventListener("touchcancel", onTouchEnd, { passive: true });

    scrubberEl.addEventListener("mousedown", onScrubberDown);
    window.addEventListener("mousemove", onScrubberMove);
    window.addEventListener("mouseup", onScrubberUp);

    scrubberEl.addEventListener("touchstart", onScrubberDown, { passive: false });
    window.addEventListener("touchmove", (e) => { if (scrubbing) onScrubberMove(e); }, { passive: false });
    window.addEventListener("touchend", onScrubberUp);
    window.addEventListener("touchcancel", onScrubberUp);

    if (debugReady) {
      locationEl.addEventListener("click", toggleDebug);
      debugCloseBtn.addEventListener("click", closeDebug);
      debugResetBtn.addEventListener("click", resetDebug);
      debugCopyBtn.addEventListener("click", copyDebug);
      debugTabs.forEach((btn) => {
        btn.addEventListener("click", () => setDebugTab(btn.dataset.debugTab));
      });
      window.addEventListener("pointerdown", (e) => {
        if (!debugEl.classList.contains("is-open")) return;
        if (!debugEl.contains(e.target) && !locationEl.contains(e.target)) closeDebug();
      }, true);
    }

    let resizeRaf = null;
    window.addEventListener("resize", () => {
      readSizes();
      render();
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        // Recompute the width-fit scrubber gap for the new viewport.
        applyTheme();
        relayoutPanels();
      });
    });

    window.addEventListener("popstate", syncFromUrl);

    // Crossing the mobile breakpoint re-applies the width-fit scrubber gap.
    mobileMQ.addEventListener("change", applyTheme);

    const initial = parsePath();
    // Canonicalise the URL (drop junk fragments, normalise case) in place,
    // without adding a history entry.
    if (initial.name === "reading") {
      setReadingContent(initial.slug);
      writeReadingRoute(initial.slug, true);
    } else if (initial.name === "series") {
      setSeriesContent(initial.slug);
      writeSeriesRoute(initial.slug, true);
    } else {
      writeRoute(initial.name, true);
    }

    if (initial.name === "work") {
      // Let the opening photo arrive first so the gallery fades in with it
      // already there, not as an empty frame it pops into. Capped, so a slow
      // connection still gets the intro promptly.
      const first = itemNodes[CONFIG.startIndex]?.querySelector("img");
      const ready = first && first.decode ? first.decode().catch(() => {}) : Promise.resolve();
      Promise.race([ready, new Promise((r) => setTimeout(r, INTRO_IMAGE_WAIT_MS))]).then(playIntro);
    } else {
      // Deep-linked straight into a panel. Skip the gallery intro entirely and
      // play that panel's own line reveal instead; Work stays retracted behind
      // it and animates in normally when the user navigates back.
      introPlayed = true;
      finishIntro([]);
      navTo(initial.name, { updateUrl: false });
    }

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        readSizes();
        render();
        relayoutPanels();
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  // Debug surface
  window.__kelsey = {
    get offset() { return offset; },
    get aboutOpen() { return activePanel ? activePanel.name === "about" : false; },
    get activePanel() { return activePanel ? activePanel.name : null; },
    openAbout: () => navTo("about"),
    closeAbout: () => navTo("work"),
    navTo,
    replayIntro: () => {
      finishIntro([]);
      introPlayed = false;
      pageEl.classList.add("page--intro");
      playIntro();
    },
    get velocity() { return velocity; },
    get snapTarget() { return snapTarget; },
    get inSet() { return inSet.slice(); },
    get presence() { return presence.slice(); },
    get sizes() { return { focusedSize, thumbSize, gap, itemPadding }; },
    config: CONFIG,
    defaults: DEFAULTS,
    theme: THEME,
    themeDefaults: THEME_DEFAULTS,
  };
})();
