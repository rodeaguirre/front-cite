/*
 * Frontend Cite overlay.
 *
 * Runs in a CDP isolated world, so page scripts cannot see its variables,
 * call its binding or remove its listeners. The DOM is shared with the page
 * and treated as untrusted input: nothing here executes page-provided text.
 *
 * Its listeners are registered at document start in the capture phase on
 * window, so they run before any page listener and can keep the page from
 * seeing a citation gesture. Plain key taps are handed back to the engine,
 * which replays them as trusted input.
 */

interface OverlayConfig {
  binding: string;
  receiver: string;
  allowedOrigins: string[];
  holdMs: number;
  lang?: "es" | "en";
}

type Kind = "element" | "region" | "viewport";
type Code = "Space" | "KeyV";
type Rect = [number, number, number, number];

interface ElementInfo {
  tagName: string;
  role: string | null;
  accessibleName: string | null;
  rectCssPx: Rect;
  locatorCandidates: string[];
}

interface Gesture {
  gid: string;
  kind: Kind;
  code: Code;
  shift: boolean;
  explicit: boolean;
  downAt: number;
  confirmed: boolean;
  timer: number;
  el: Element | null;
  focusRect: Rect | null;
  dragStart: [number, number] | null;
  rect: Rect | null;
  keyReleased: boolean;
}

interface PanelItem {
  id: string;
  kind: Kind;
  path: string;
  captureState: string;
  transcriptOriginal: string | null;
  transcriptEdited: string | null;
  transcription: string;
  label: string | null;
  hasAudio: boolean;
}

function frontendCiteOverlay(cfg: OverlayConfig): void {
  if (window.top !== window) return;
  const g = globalThis as unknown as Record<string, unknown>;
  const binding = g[cfg.binding] as ((payload: string) => void) | undefined;
  if (typeof binding !== "function") return;
  if (g.__frontendCiteLoaded) return;
  const ATTR = "data-frontend-cite-overlay";
  if (!cfg.allowedOrigins.includes(location.origin)) {
    offSiteNotice(cfg, binding, ATTR);
    return;
  }
  g.__frontendCiteLoaded = true;
  // This site was just allowed: drop the notice that offered it.
  document.querySelectorAll(`[${ATTR}="off-site"]`).forEach((n) => n.remove());

  const lang = cfg.lang ?? (navigator.language.toLowerCase().startsWith("es") ? "es" : "en");
  const T = lang === "es"
    ? {
        recording: "Grabando", paused: "Pausado", saved: "guardada", cancelled: "Cita cancelada",
        outside: "El puntero está fuera de la página: volvé a intentar", noArea: "Falta el área: arrastrá con V presionada",
        overlayTarget: "Apuntá a la página, no al panel", panel: "Notas", close: "Cerrar", del: "Borrar",
        undo: "Deshacer (Ctrl+Z)", empty: "Todavía no hay citas", original: "Original", noText: "Sin transcripción: escribí la nota acá",
        transcribing: "Transcribiendo… (podés escribir igual)",
        dragNow: "Seguí hablando y arrastrá para marcar el área (Esc cancela)",
        play: "▶ Escuchar", stop: "■ Detener", goto: "Ir al lugar", notFound: "No encontré el elemento: te muestro dónde estaba",
        mic: { ready: "mic listo", cold: "mic", denied: "mic denegado", unavailable: "sin mic" },
        hint: "Espacio: elemento · V+arrastrar: área · Shift+Espacio: vista · Alt+R: notas · Alt+P: pausa",
        interrupted: "Cita interrumpida: quedó como borrador",
        tstatus: { pending: "transcribiendo…", done: "", failed: "falló la transcripción", unavailable: "audio guardado · sin transcriptor local", skipped: "audio en silencio" },
        cstate: { complete: "", draft: "borrador", interrupted: "interrumpida" },
      }
    : {
        recording: "Recording", paused: "Paused", saved: "saved", cancelled: "Citation cancelled",
        outside: "Pointer is outside the page: try again", noArea: "No area selected: drag while holding V",
        overlayTarget: "Point at the page, not the panel", panel: "Notes", close: "Close", del: "Delete",
        undo: "Undo (Ctrl+Z)", empty: "No citations yet", original: "Original", noText: "No transcript: type the note here",
        transcribing: "Transcribing… (you can type anyway)",
        dragNow: "Keep talking and drag to mark the area (Esc cancels)",
        play: "▶ Listen", stop: "■ Stop", goto: "Go there", notFound: "Element not found: showing where it was",
        mic: { ready: "mic ready", cold: "mic", denied: "mic denied", unavailable: "no mic" },
        hint: "Space: element · V+drag: area · Shift+Space: view · Alt+R: notes · Alt+P: pause",
        interrupted: "Citation interrupted: kept as a draft",
        tstatus: { pending: "transcribing…", done: "", failed: "transcription failed", unavailable: "audio saved · no local transcriber", skipped: "silent audio" },
        cstate: { complete: "", draft: "draft", interrupted: "interrupted" },
      };

  const post = (msg: Record<string, unknown>) => {
    try {
      binding(JSON.stringify(msg));
    } catch {
      /* binding unavailable while the page unloads */
    }
  };
  const newGid = () => {
    const a = new Uint8Array(8);
    crypto.getRandomValues(a);
    return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
  };
  const round = (n: number) => Math.round(n * 100) / 100;
  const rectOf = (el: Element): Rect => {
    const r = el.getBoundingClientRect();
    return [round(r.left), round(r.top), round(r.width), round(r.height)];
  };

  /* ---------- state ---------- */
  const pointer = { x: -1, y: -1, inside: false };
  let paused = false;
  let count = 0;
  let mic = "cold";
  let recording = false;
  let active: Gesture | null = null;
  let passNext: { code: Code; shift: boolean } | null = null;
  // The click the browser synthesises right after a region drag ends; cleared by the next press.
  let suppressNextClick = false;
  let modality: "keyboard" | "pointer" = "pointer";
  // Where the primary button went down, while it is held. Lets a drag that started before V count.
  let mouseDown: [number, number] | null = null;
  let panelOpen = false;
  let playingId: string | null = null;
  let panelItems: PanelItem[] = [];
  const undoStack: string[] = [];

  /* ---------- UI (closed shadow root, never in the layout flow) ---------- */
  let host: HTMLElement | null = null;
  let ui: {
    root: ShadowRoot; pill: HTMLElement; toast: HTMLElement; box: HTMLElement; sel: HTMLElement; panel: HTMLElement;
  } | null = null;

  function ensureUi() {
    if (host && ui) {
      if (!host.isConnected) (document.documentElement || document).appendChild(host);
      return ui;
    }
    if (!document.documentElement) return null;
    host = document.createElement("frontend-cite-overlay");
    host.setAttribute(ATTR, "");
    host.style.cssText =
      // Not "all" and not display: screenshots hide the overlay with a display rule, and
      // an inline !important on display would win over it.
      "margin:0!important;padding:0!important;border:0!important;background:none!important;opacity:1!important;transform:none!important;filter:none!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;contain:layout style!important;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>
      :host{all:initial}
      *{box-sizing:border-box;font:13px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif}
      .pill{position:fixed;right:12px;bottom:12px;pointer-events:auto;cursor:pointer;display:flex;gap:8px;align-items:center;
        padding:6px 10px;border-radius:999px;background:rgba(24,24,27,.88);color:#fafafa;box-shadow:0 2px 10px rgba(0,0,0,.25);user-select:none}
      .dot{width:8px;height:8px;border-radius:50%;background:#a1a1aa}
      .pill[data-rec] .dot{background:#ef4444;animation:p 1s infinite}
      .pill[data-paused]{opacity:.6}
      @keyframes p{50%{opacity:.35}}
      .toast{position:fixed;right:12px;bottom:52px;max-width:360px;padding:8px 12px;border-radius:8px;background:#18181b;color:#fafafa;
        opacity:0;transform:translateY(4px);transition:opacity .15s,transform .15s}
      .toast[data-show]{opacity:1;transform:none}
      .toast[data-level=warn]{background:#78350f}.toast[data-level=error]{background:#7f1d1d}
      .box,.sel{position:fixed;display:none;border:2px solid #f59e0b;background:rgba(245,158,11,.10);border-radius:3px}
      .sel{border-style:dashed}
      .panel{position:fixed;top:12px;right:12px;width:380px;max-height:calc(100vh - 80px);overflow:auto;display:none;pointer-events:auto;
        background:#fff;color:#18181b;border:1px solid #d4d4d8;border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.2);padding:12px}
      .panel h2{margin:0 0 8px;font-weight:600;font-size:14px;display:flex;justify-content:space-between;align-items:center}
      .item{border-top:1px solid #e4e4e7;padding:8px 0}
      .meta{color:#52525b;font-size:12px;margin-bottom:4px;word-break:break-all}
      textarea{width:100%;min-height:56px;resize:vertical;border:1px solid #d4d4d8;border-radius:6px;padding:6px;color:#18181b;background:#fff}
      textarea[data-pending]{border-color:#f59e0b;background:#fffbeb}
      textarea[data-pending]::placeholder{color:#b45309;font-style:italic;opacity:1;animation:p 1.4s infinite}
      .orig{color:#71717a;font-size:12px;margin-top:4px}
      button{border:1px solid #d4d4d8;background:#f4f4f5;color:#18181b;border-radius:6px;padding:3px 8px;cursor:pointer}
      button:focus-visible,textarea:focus-visible{outline:2px solid #2563eb;outline-offset:1px}
      .hint{color:#71717a;font-size:11px;margin-top:8px}
      .row-actions{display:flex;gap:6px;margin-top:4px}
      .flash{position:fixed;display:none;border:3px solid #f59e0b;border-radius:4px;box-shadow:0 0 0 9999px rgba(0,0,0,.18);transition:opacity .4s}
      @media (prefers-reduced-motion:reduce){.pill[data-rec] .dot,textarea[data-pending]::placeholder{animation:none}.toast{transition:none}}
    </style>
    <div class="pill" role="button" tabindex="-1" part="pill"><span class="dot"></span><span class="label"></span></div>
    <div class="toast" role="status" aria-live="polite"></div>
    <div class="box"></div><div class="sel"></div><div class="flash"></div>
    <div class="panel" role="dialog" aria-label="Frontend Cite" tabindex="-1"></div>`;
    const q = (s: string) => root.querySelector(s) as HTMLElement;
    ui = { root, pill: q(".pill"), toast: q(".toast"), box: q(".box"), sel: q(".sel"), panel: q(".panel") };
    ui.pill.addEventListener("click", (e) => {
      e.stopPropagation();
      setPaused(!paused);
    });
    (document.documentElement || document).appendChild(host);
    renderPill();
    return ui;
  }

  function renderPill() {
    const u = ensureUi();
    if (!u) return;
    const label = u.pill.querySelector(".label") as HTMLElement;
    const micText = (T.mic as Record<string, string>)[mic] ?? mic;
    label.textContent = paused ? `${T.paused} · ${count}` : recording ? `${T.recording} · ${count}` : `Frontend Cite · ${count} · ${micText}`;
    u.pill.title = T.hint;
    u.pill.toggleAttribute("data-rec", recording);
    u.pill.toggleAttribute("data-paused", paused);
  }

  let toastTimer = 0;
  function toast(text: string, level: "info" | "warn" | "error" = "info") {
    const u = ensureUi();
    if (!u) return;
    u.toast.textContent = text;
    u.toast.setAttribute("data-level", level);
    u.toast.setAttribute("data-show", "");
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => u.toast.removeAttribute("data-show"), level === "info" ? 1800 : 3500);
  }

  function showBox(el: HTMLElement, r: Rect | null) {
    if (!r) {
      el.style.display = "none";
      return;
    }
    el.style.display = "block";
    el.style.left = `${r[0]}px`;
    el.style.top = `${r[1]}px`;
    el.style.width = `${r[2]}px`;
    el.style.height = `${r[3]}px`;
  }

  function setPaused(p: boolean) {
    if (active) cancel();
    paused = p;
    post({ type: "pause", paused });
    renderPill();
  }

  /* ---------- DOM resolution ---------- */
  function deepElementFromPoint(x: number, y: number): Element | null {
    let el = document.elementFromPoint(x, y);
    for (let i = 0; el && el.shadowRoot && i < 20; i++) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  }

  const parentOf = (el: Element): Element | null => {
    if (el.parentElement) return el.parentElement;
    const root = el.getRootNode();
    return root instanceof ShadowRoot ? root.host : null;
  };

  const INTERACTIVE =
    'button,a[href],input,select,textarea,summary,label,[role="button"],[role="link"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="tab"],[role="checkbox"],[role="radio"],[role="switch"],[role="option"],[role="combobox"],[contenteditable=""],[contenteditable="true"]';

  function interactiveAncestor(el: Element): Element | null {
    for (let cur: Element | null = el, i = 0; cur && i < 12; cur = parentOf(cur), i++) {
      if (cur.matches(INTERACTIVE)) return cur;
    }
    return null;
  }

  const IMPLICIT: Record<string, string> = {
    button: "button", select: "combobox", textarea: "textbox", img: "img", nav: "navigation", main: "main", header: "banner",
    footer: "contentinfo", aside: "complementary", form: "form", table: "table", thead: "rowgroup", tbody: "rowgroup",
    tr: "row", th: "columnheader", td: "cell", ul: "list", ol: "list", li: "listitem", dialog: "dialog", summary: "button",
    h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading", progress: "progressbar",
  };

  function roleOf(el: Element): string | null {
    const explicit = el.getAttribute("role");
    if (explicit) return explicit.split(/\s+/)[0] || null;
    const tag = el.tagName.toLowerCase();
    if (tag === "a") return el.hasAttribute("href") ? "link" : null;
    if (tag === "input") {
      const t = ((el as HTMLInputElement).type || "text").toLowerCase();
      if (["button", "submit", "reset", "image"].includes(t)) return "button";
      if (t === "checkbox" || t === "radio") return t;
      if (t === "range") return "slider";
      if (t === "search") return "searchbox";
      return "textbox";
    }
    return IMPLICIT[tag] ?? null;
  }

  const clip = (s: string | null | undefined, max = 200) => {
    if (!s) return null;
    const t = s.replace(/\s+/g, " ").trim();
    return t ? t.slice(0, max) : null;
  };

  // Approximation of the accessible name. Never reads form values.
  function nameOf(el: Element): string | null {
    const aria = el.getAttribute("aria-label");
    if (aria) return clip(aria);
    const labelledby = el.getAttribute("aria-labelledby");
    if (labelledby) {
      const text = labelledby.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
      if (clip(text)) return clip(text);
    }
    const tag = el.tagName.toLowerCase();
    if (tag === "input" || tag === "select" || tag === "textarea") {
      const labels = (el as HTMLInputElement).labels;
      if (labels && labels.length) return clip(labels[0]!.textContent);
      const t = ((el as HTMLInputElement).type || "").toLowerCase();
      if (["button", "submit", "reset"].includes(t)) return clip(el.getAttribute("value"));
      return clip(el.getAttribute("placeholder") ?? el.getAttribute("title"));
    }
    if (tag === "img") return clip(el.getAttribute("alt") ?? el.getAttribute("title"));
    if (el.getAttribute("title")) return clip(el.getAttribute("title"));
    const role = roleOf(el);
    const nameFromContent = ["button", "link", "menuitem", "tab", "option", "heading", "cell", "columnheader", "listitem", "checkbox", "radio", "switch"];
    if (role && nameFromContent.includes(role)) return clip((el as HTMLElement).innerText ?? el.textContent);
    if (el.children.length === 0) return clip(el.textContent, 120);
    return null;
  }

  const cssEscape = (s: string) => (window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/[^\w-]/g, "\\$&"));
  const attrQuote = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

  function locators(el: Element): string[] {
    const out: string[] = [];
    for (const attr of ["data-testid", "data-test", "data-cy", "data-qa"]) {
      const v = el.getAttribute(attr);
      if (v && v.length < 120) out.push(`[${attr}="${attrQuote(v)}"]`);
    }
    const id = el.id;
    if (id && /^[A-Za-z][\w-]{0,60}$/.test(id) && !/\d{4,}/.test(id)) out.push(`#${cssEscape(id)}`);
    const role = roleOf(el);
    const name = nameOf(el);
    if (role && name && name.length <= 80) out.push(`role=${role}[name="${attrQuote(name)}"]`);
    const parts: string[] = [];
    for (let cur: Element | null = el, i = 0; cur && cur !== document.documentElement && i < 4; cur = cur.parentElement, i++) {
      const tag = cur.tagName.toLowerCase();
      const parent: Element | null = cur.parentElement;
      if (!parent) {
        parts.unshift(tag);
        break;
      }
      const same = Array.from(parent.children).filter((c) => c.tagName === cur!.tagName);
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(cur) + 1})` : tag);
    }
    if (parts.length) out.push(parts.join(" > "));
    return out.slice(0, 6);
  }

  function info(el: Element): ElementInfo {
    return {
      tagName: el.tagName.toLowerCase(),
      role: roleOf(el),
      accessibleName: nameOf(el),
      rectCssPx: rectOf(el),
      locatorCandidates: locators(el),
    };
  }

  const STYLE_KEYS = ["color", "background-color", "font-size", "font-weight", "font-family", "border-radius", "border-color", "display", "cursor"];

  function targetSnapshot(el: Element, x: number, y: number) {
    const anc = interactiveAncestor(el);
    const styleEl = anc ?? el;
    const cs = getComputedStyle(styleEl);
    const styles: Record<string, string> = {};
    for (const k of STYLE_KEYS) styles[k] = cs.getPropertyValue(k);
    const tag = el.tagName.toLowerCase();
    const opaque = ["canvas", "iframe", "embed", "object", "video"].includes(tag);
    return {
      ...info(el),
      pointerCssPx: [round(x), round(y)],
      interactiveAncestor: anc && anc !== el ? info(anc) : null,
      styles,
      precision: opaque ? "region-only" : "dom",
    };
  }

  function pageSnapshot() {
    const vv = window.visualViewport;
    return {
      url: location.href,
      title: document.title || null,
      viewportCssPx: [window.innerWidth, window.innerHeight],
      scrollCssPx: [round(window.scrollX), round(window.scrollY)],
      devicePixelRatio: window.devicePixelRatio,
      visualViewport: vv ? { offsetCssPx: [round(vv.offsetLeft), round(vv.offsetTop)], scale: vv.scale } : null,
    };
  }

  /* ---------- gestures ---------- */
  function isEditable(e: KeyboardEvent): boolean {
    if (e.isComposing || e.keyCode === 229) return true;
    let el: Element | null = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    if (!el || el === document.body) return false;
    if ((el as HTMLElement).isContentEditable) return true;
    const tag = el.tagName.toLowerCase();
    if (tag === "textarea" || tag === "select") return true;
    if (tag === "input") {
      const t = ((el as HTMLInputElement).type || "text").toLowerCase();
      return !["button", "submit", "reset", "checkbox", "radio", "range", "color", "file", "image"].includes(t);
    }
    // A keyboard user who moved focus with the keyboard keeps Space for activating that control.
    if (modality === "keyboard" && el.matches(INTERACTIVE)) return true;
    const role = el.getAttribute("role");
    return !!role &&["textbox", "searchbox", "combobox", "spinbutton", "slider", "grid", "listbox", "menu", "tree", "application"].includes(role);
  }

  function begin(kind: Kind, code: Code, shift: boolean, explicit: boolean): boolean {
    if (!pointer.inside && kind !== "viewport") {
      toast(T.outside, "warn");
      return false;
    }
    let target: ReturnType<typeof targetSnapshot> | null = null;
    let el: Element | null = null;
    if (kind === "element") {
      el = deepElementFromPoint(pointer.x, pointer.y);
      if (!el || el === host) {
        toast(el === host ? T.overlayTarget : T.outside, "warn");
        return false;
      }
      target = targetSnapshot(el, pointer.x, pointer.y);
    }
    const gid = newGid();
    active = {
      gid, kind, code, shift, explicit, downAt: performance.now(), confirmed: explicit, timer: 0, el,
      focusRect: target ? (target.interactiveAncestor?.rectCssPx ?? target.rectCssPx) : null,
      dragStart: null, rect: null, keyReleased: false,
    };
    post({ type: "begin", gid, kind, page: pageSnapshot(), target, pointerInside: pointer.inside });
    const confirm = () => {
      if (!active || active.gid !== gid) return;
      active.confirmed = true;
      recording = true;
      renderPill();
      const u = ensureUi();
      if (u && kind === "element") showBox(u.box, active.focusRect);
      if (u && kind === "viewport") showBox(u.box, [2, 2, window.innerWidth - 4, window.innerHeight - 4]);
    };
    if (kind === "region" && mouseDown) {
      active.dragStart = mouseDown;
      getSelection()?.removeAllRanges();
      confirm();
      return true;
    }
    if (explicit) confirm();
    else active.timer = window.setTimeout(confirm, cfg.holdMs);
    return true;
  }

  function clearVisuals() {
    recording = false;
    if (ui) {
      showBox(ui.box, null);
      showBox(ui.sel, null);
    }
    renderPill();
  }

  function finish(type: "end" | "tap") {
    if (!active) return;
    const a = active;
    clearTimeout(a.timer);
    active = null;
    clearVisuals();
    if (type === "tap") post({ type: "tap", gid: a.gid, key: a.code, shift: a.shift });
    else {
      if (a.kind === "region" && !a.rect) toast(T.noArea, "warn");
      post({ type: "end", gid: a.gid });
    }
  }

  function cancel() {
    if (!active) return;
    const a = active;
    clearTimeout(a.timer);
    active = null;
    clearVisuals();
    post({ type: "cancel", gid: a.gid });
    toast(T.cancelled);
  }

  function interrupt(reason: "focus-lost" | "navigation" | "hidden") {
    if (!active) return;
    const a = active;
    clearTimeout(a.timer);
    active = null;
    clearVisuals();
    if (!a.confirmed) post({ type: "cancel", gid: a.gid });
    else post({ type: "interrupt", gid: a.gid, reason });
  }

  const own = (e: Event) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  const NAV_KEYS = ["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"];

  function onKeyDown(e: KeyboardEvent) {
    if (!e.isTrusted) return;
    if (passNext && e.code === passNext.code) return;
    if (NAV_KEYS.includes(e.key)) modality = "keyboard";

    const inPanel = panelOpen && host !== null && e.composedPath().includes(host);
    if (inPanel) {
      e.stopImmediatePropagation();
      if (e.code === "Escape") {
        e.preventDefault();
        togglePanel(false);
      } else if ((e.ctrlKey || e.metaKey) && e.code === "KeyZ" && !(e.composedPath()[0] instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        undoDelete();
      } else if (e.altKey && e.code === "KeyR") {
        e.preventDefault();
        muteAccessKey(e);
        // Holding Alt+R repeats the key, and the repeats land here once focus moved into the panel.
        if (!e.repeat) togglePanel(false);
      }
      return;
    }

    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === "KeyR" || e.code === "KeyP")) {
      own(e);
      muteAccessKey(e);
      if (e.repeat) return;
      if (e.code === "KeyR") togglePanel(!panelOpen);
      else setPaused(!paused);
      return;
    }
    if (paused) return;

    if (active) {
      if (e.code === active.code) {
        own(e);
        // V again while waiting for a drag: close the note as it is.
        if (!e.repeat && active.kind === "region" && active.keyReleased && !active.dragStart) finish("end");
        return;
      }
      if (e.code === "Escape") {
        own(e);
        cancel();
      }
      return;
    }
    if (e.repeat) return;

    const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
    // Explicit combination that works even inside fields: Ctrl+Shift+Space cites the element under the pointer.
    if (e.code === "Space" && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) {
      if (begin("element", "Space", false, true)) own(e);
      return;
    }
    if (!plain || isEditable(e)) return;
    if (e.code === "Space") {
      if (begin(e.shiftKey ? "viewport" : "element", "Space", e.shiftKey, false)) own(e);
    } else if (e.code === "KeyV" && !e.shiftKey) {
      if (begin("region", "KeyV", false, false)) own(e);
    }
  }

  function onKeyUp(e: KeyboardEvent) {
    if (!e.isTrusted) return;
    if (passNext && e.code === passNext.code) {
      passNext = null;
      return;
    }
    if (!active || e.code !== active.code) return;
    own(e);
    const a = active;
    const held = performance.now() - a.downAt;
    if (!a.confirmed && held < cfg.holdMs && !a.dragStart) {
      if (a.explicit) cancel();
      else finish("tap");
      return;
    }
    if (a.kind === "region" && !a.dragStart) {
      // V released before dragging (a touchpad is often off while a key is held):
      // keep listening and let the next drag mark the area. Esc cancels.
      a.keyReleased = true;
      toast(T.dragNow);
      return;
    }
    if (a.kind === "region" && a.dragStart && !a.rect) {
      if (mouseDown) {
        a.keyReleased = true; // the mouse is still down: close the note on mouseup
        return;
      }
      fixRegion(pointer.x, pointer.y); // the release was missed: use the last pointer position
    }
    finish("end");
  }

  function onPointerMove(e: PointerEvent) {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.inside = true;
    const a = active;
    if (a && a.kind === "region" && a.dragStart && !a.rect && ui) {
      showBox(ui.sel, normRect(a.dragStart[0], a.dragStart[1], e.clientX, e.clientY));
    }
  }

  const normRect = (x1: number, y1: number, x2: number, y2: number): Rect => [
    round(Math.min(x1, x2)), round(Math.min(y1, y2)), round(Math.abs(x2 - x1)), round(Math.abs(y2 - y1)),
  ];

  // Only the mouse-compat events get preventDefault: cancelling pointerdown would suppress mouseup.
  function swallow(e: MouseEvent) {
    if (e.type.startsWith("mouse")) e.preventDefault();
    e.stopImmediatePropagation();
  }

  function onPointerDown(e: MouseEvent) {
    if (e.isTrusted) modality = "pointer";
    if (e.isTrusted && e.type === "pointerdown" && e.button === 0) {
      mouseDown = [e.clientX, e.clientY];
      if (!active) suppressNextClick = false;
    }
    if (!e.isTrusted || !active || active.kind !== "region") return;
    if (host && e.composedPath().includes(host)) return;
    swallow(e);
    if (e.type !== "pointerdown" || active.dragStart) return;
    active.dragStart = [e.clientX, e.clientY];
    active.confirmed = true;
    clearTimeout(active.timer);
    recording = true;
    renderPill();
  }

  function onPointerUp(e: MouseEvent) {
    if (e.isTrusted && (e.type === "pointerup" || e.type === "pointercancel")) mouseDown = null;
    if (!e.isTrusted || !active || active.kind !== "region" || !active.dragStart) return;
    swallow(e);
    if (e.type === "mouseup" || active.rect) return;
    // pointercancel (e.g. a native drag took over) carries no useful position: use the last move.
    const done = e.type === "pointercancel" ? fixRegion(pointer.x, pointer.y) : fixRegion(e.clientX, e.clientY);
    if (done && active?.keyReleased) finish("end");
  }

  /** Fixes the dragged area. Returns false when it is too small to be a selection. */
  function fixRegion(x: number, y: number): boolean {
    const a = active;
    if (!a || !a.dragStart) return false;
    const r = normRect(a.dragStart[0], a.dragStart[1], x, y);
    suppressNextClick = true;
    if (r[2] < 4 || r[3] < 4) {
      a.dragStart = null;
      if (ui) showBox(ui.sel, null);
      toast(T.noArea, "warn");
      if (a.keyReleased) finish("end");
      return false;
    }
    a.rect = r;
    if (ui) showBox(ui.sel, r);
    post({ type: "region", gid: a.gid, rect: r });
    return true;
  }

  function onClick(e: MouseEvent) {
    if (!e.isTrusted) return;
    if ((active && active.kind === "region") || suppressNextClick) {
      if (host && e.composedPath().includes(host)) return;
      suppressNextClick = false;
      swallow(e);
      e.preventDefault();
    }
  }

  /* ---------- panel ---------- */
  function togglePanel(open: boolean) {
    const u = ensureUi();
    if (!u) return;
    panelOpen = open;
    u.panel.style.display = open ? "block" : "none";
    if (open) {
      focusOnRender = true;
      post({ type: "panel-list" });
      renderPanel();
    } else if (host && document.activeElement === host) {
      host.blur();
    }
  }

  function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    return n;
  }

  let focusOnRender = false;

  function renderPanel() {
    const u = ensureUi();
    if (!u || !panelOpen) return;
    const p = u.panel;
    const focused = u.root.activeElement as HTMLElement | null;
    const focusInside = !!focused && p.contains(focused);
    const focusedId = focused?.closest<HTMLElement>("[data-id]")?.dataset.id ?? null;
    // Text the user is typing and has not saved yet survives the re-render.
    const typing =
      focused instanceof HTMLTextAreaElement && focusedId && focused.value !== (focused.dataset.rendered ?? "")
        ? { id: focusedId, value: focused.value, start: focused.selectionStart, end: focused.selectionEnd }
        : null;
    p.replaceChildren();
    const h = el("h2", `${T.panel} · ${panelItems.length}`);
    const actions = el("span");
    const undo = el("button", "↶");
    undo.title = T.undo;
    undo.disabled = undoStack.length === 0;
    undo.addEventListener("click", undoDelete);
    const close = el("button", "✕");
    close.title = T.close;
    close.addEventListener("click", () => togglePanel(false));
    actions.append(undo, " ", close);
    h.append(actions);
    p.append(h);
    if (panelItems.length === 0) p.append(el("div", T.empty));
    for (const item of panelItems) {
      const row = el("div");
      row.className = "item";
      row.dataset.id = item.id;
      const extra = [(T.cstate as Record<string, string>)[item.captureState] ?? item.captureState, (T.tstatus as Record<string, string>)[item.transcription] ?? item.transcription].filter(Boolean);
      let path = item.path;
      try {
        path = decodeURIComponent(item.path);
      } catch {
        /* keep it encoded */
      }
      const meta = el("div", [item.id, item.label ?? item.kind, path, ...extra].join(" · "));
      meta.className = "meta";
      const ta = el("textarea");
      ta.value = item.transcriptEdited ?? item.transcriptOriginal ?? "";
      ta.dataset.rendered = ta.value;
      const pending = item.transcription === "pending" && !ta.value;
      ta.placeholder = pending ? T.transcribing : T.noText;
      ta.toggleAttribute("data-pending", pending);
      ta.setAttribute("aria-label", item.id);
      const save = () => {
        if (ta.value === ta.dataset.rendered) return;
        ta.dataset.rendered = ta.value;
        post({ type: "panel-edit", id: item.id, text: ta.value });
      };
      ta.addEventListener("change", save);
      ta.addEventListener("blur", save);
      const del = el("button", T.del);
      del.addEventListener("click", () => {
        undoStack.push(item.id);
        post({ type: "panel-delete", id: item.id });
      });
      row.append(meta, ta);
      if (item.transcriptEdited !== null && item.transcriptOriginal) {
        const o = el("div", `${T.original}: ${item.transcriptOriginal}`);
        o.className = "orig";
        row.append(o);
      }
      const buttons = el("div");
      buttons.className = "row-actions";
      if (item.hasAudio) {
        const play = el("button", playingId === item.id ? T.stop : T.play);
        play.addEventListener("click", () => post({ type: "panel-play", id: item.id }));
        buttons.append(play);
      }
      const go = el("button", T.goto);
      go.addEventListener("click", () => post({ type: "panel-goto", id: item.id }));
      buttons.append(go, del);
      row.append(buttons);
      p.append(row);
    }
    const hint = el("div", T.hint);
    hint.className = "hint";
    p.append(hint);
    // Keep keyboard focus inside the panel across re-renders.
    const focusedTag = focused?.tagName.toLowerCase() === "button" ? "button" : "textarea";
    const again = focusedId ? p.querySelector<HTMLElement>(`[data-id="${focusedId}"] ${focusedTag}`) : null;
    if (again) {
      again.focus();
      if (typing && again instanceof HTMLTextAreaElement) {
        again.value = typing.value;
        again.removeAttribute("data-pending");
        again.setSelectionRange(typing.start, typing.end);
      }
    }
    else if (focusOnRender && panelItems.length) {
      p.querySelector("textarea")?.focus();
      focusOnRender = false;
    } else if (focusInside || focusOnRender) p.focus();
  }

  /** Scrolls to where a citation was made and outlines it for a moment. */
  function reveal(r: { kind: Kind; locators: string[]; rect: Rect | null; scroll: [number, number] }) {
    togglePanel(false);
    const u = ensureUi();
    if (!u) return;
    let found: Element | null = null;
    if (r.kind === "element") {
      for (const sel of r.locators) {
        if (sel.startsWith("role=")) continue;
        try {
          const all = document.querySelectorAll(sel);
          if (all.length === 1) {
            found = all[0];
            break;
          }
        } catch {
          /* not a CSS selector */
        }
      }
    }
    let rect: Rect | null;
    if (found) {
      found.scrollIntoView({ block: "center", inline: "nearest" });
      const b = found.getBoundingClientRect();
      rect = [round(b.left), round(b.top), round(b.width), round(b.height)];
    } else {
      window.scrollTo(r.scroll[0], r.scroll[1]);
      rect = r.kind === "viewport" ? [2, 2, window.innerWidth - 4, window.innerHeight - 4] : r.rect;
      if (r.kind === "element") toast(T.notFound, "warn");
    }
    if (!rect) return;
    const f = u.root.querySelector(".flash") as HTMLElement;
    showBox(f, rect);
    f.style.opacity = "1";
    window.setTimeout(() => (f.style.opacity = "0"), 1800);
    window.setTimeout(() => (f.style.display = "none"), 2300);
  }

  function undoDelete() {
    const id = undoStack.pop();
    if (id) post({ type: "panel-restore", id });
  }

  /* ---------- engine -> overlay ---------- */
  Object.defineProperty(globalThis, cfg.receiver, {
    configurable: false,
    enumerable: false,
    value: (msg: { type: string; [k: string]: unknown }) => {
      switch (msg.type) {
        case "state":
          count = Number(msg.count) || 0;
          paused = msg.paused === true;
          mic = String(msg.mic);
          renderPill();
          break;
        case "toast":
          toast(String(msg.text), (msg.level as "info" | "warn" | "error") ?? "info");
          break;
        case "panel-data":
          panelItems = Array.isArray(msg.items) ? (msg.items as PanelItem[]) : [];
          renderPanel();
          break;
        case "audio-state":
          playingId = typeof msg.id === "string" ? msg.id : null;
          renderPanel();
          break;
        case "reveal":
          reveal(msg as unknown as { kind: Kind; locators: string[]; rect: Rect | null; scroll: [number, number] });
          break;
        case "pass-next":
          passNext = { code: msg.code as Code, shift: msg.shift === true };
          break;
        case "remeasure": {
          const a = active;
          const rect = a && a.gid === msg.gid && a.el && a.el.isConnected ? rectOf(interactiveAncestor(a.el) ?? a.el) : null;
          post({ type: "remeasure-result", gid: msg.gid, rect, scroll: [round(window.scrollX), round(window.scrollY)] });
          break;
        }
      }
    },
  });

  /* ---------- listeners ---------- */
  const capture = { capture: true } as const;
  window.addEventListener("keydown", onKeyDown, capture);
  window.addEventListener("keyup", onKeyUp, capture);
  window.addEventListener("pointermove", onPointerMove, { capture: true, passive: true });
  window.addEventListener("pointerdown", onPointerDown, capture);
  window.addEventListener("mousedown", onPointerDown, capture);
  window.addEventListener("pointerup", onPointerUp, capture);
  window.addEventListener("mouseup", onPointerUp, capture);
  window.addEventListener("pointercancel", onPointerUp, capture);
  window.addEventListener("click", onClick, capture);
  window.addEventListener("dragstart", (e) => active && active.kind === "region" && own(e), capture);
  document.addEventListener("pointerout", (e) => {
    if (!e.relatedTarget) pointer.inside = false;
  }, capture);
  window.addEventListener("blur", () => interrupt("focus-lost"));
  window.addEventListener("pagehide", () => interrupt("navigation"));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") interrupt("hidden");
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => ensureUi(), { once: true });
  else ensureUi();
  post({ type: "hello" });
}

/**
 * On a site the session does not cover yet: a small notice that says so and
 * lets the user allow it (button or Alt+Shift+A). Nothing is captured here.
 */
function offSiteNotice(cfg: OverlayConfig, binding: (payload: string) => void, ATTR: string): void {
  const g = globalThis as unknown as Record<string, unknown>;
  if (g.__frontendCiteNotice) return;
  g.__frontendCiteNotice = true;
  const es = (cfg.lang ?? (navigator.language.toLowerCase().startsWith("es") ? "es" : "en")) === "es";
  const host = location.host;
  const text = es ? `Frontend Cite no cita en ${host}` : `Frontend Cite is off on ${host}`;
  const action = es ? "Citar también acá (Alt+Shift+A)" : "Cite here too (Alt+Shift+A)";
  const allow = () => {
    if (!g.__frontendCiteLoaded) binding(JSON.stringify({ type: "allow-origin" }));
  };
  window.addEventListener(
    "keydown",
    (e) => {
      if (!e.isTrusted || g.__frontendCiteLoaded || !e.altKey || !e.shiftKey || e.code !== "KeyA") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      muteAccessKey(e);
      if (!e.repeat) allow();
    },
    true,
  );
  const mount = () => {
    if (g.__frontendCiteLoaded || !document.documentElement) return;
    const el = document.createElement("frontend-cite-overlay");
    el.setAttribute(ATTR, "off-site");
    el.style.cssText = "margin:0!important;padding:0!important;border:0!important;background:none!important;opacity:1!important;transform:none!important;filter:none!important;position:fixed!important;left:12px!important;bottom:12px!important;z-index:2147483647!important;";
    const root = el.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>
      *{box-sizing:border-box;font:13px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif}
      .n{display:flex;gap:8px;align-items:center;padding:6px 6px 6px 12px;border-radius:999px;background:rgba(24,24,27,.88);color:#fafafa;box-shadow:0 2px 10px rgba(0,0,0,.25)}
      button{border:0;border-radius:999px;padding:3px 10px;background:#f59e0b;color:#18181b;cursor:pointer}
      button:focus-visible{outline:2px solid #fafafa;outline-offset:1px}
    </style><div class="n" role="status"><span></span><button type="button"></button></div>`;
    (root.querySelector("span") as HTMLElement).textContent = text;
    const b = root.querySelector("button") as HTMLButtonElement;
    b.textContent = action;
    b.addEventListener("click", (e) => {
      if (e.isTrusted) allow();
    });
    document.documentElement.appendChild(el);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount, { once: true });
  else mount();
}

/**
 * Pages can bind Alt+letter with accesskey (Wikipedia: Alt+R, Alt+P). Chromium
 * fires an access key from the character event that follows the key press,
 * and preventDefault on keydown cannot stop it. So, while one of our shortcuts
 * is held, matching accesskey attributes are lifted and then put back as they
 * were, on key release or at the latest after two seconds.
 */
function muteAccessKey(e: KeyboardEvent): void {
  const letter = /^Key([A-Z])$/.exec(e.code)?.[1]?.toLowerCase();
  if (!letter) return;
  const lifted: [Element, string][] = [];
  for (const el of document.querySelectorAll("[accesskey]")) {
    const value = el.getAttribute("accesskey") ?? "";
    if (value.toLowerCase().split(/\s+/).includes(letter)) {
      lifted.push([el, value]);
      el.removeAttribute("accesskey");
    }
  }
  if (!lifted.length) return;
  let done = false;
  const restore = () => {
    if (done) return;
    done = true;
    window.removeEventListener("keyup", onUp, true);
    window.removeEventListener("blur", restore);
    for (const [el, value] of lifted) if (!el.hasAttribute("accesskey")) el.setAttribute("accesskey", value);
  };
  const onUp = (u: KeyboardEvent) => {
    if (u.code === e.code || u.key === "Alt") setTimeout(restore, 0);
  };
  window.addEventListener("keyup", onUp, true);
  window.addEventListener("blur", restore);
  setTimeout(restore, 2000);
}
