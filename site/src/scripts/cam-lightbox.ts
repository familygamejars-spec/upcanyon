// Camera lightbox: opens any camera in a large window in the middle of the screen, with zoom.
//
// Triggers (delegated, so cards added later work too):
//   - [data-lightbox-yt="VIDEO_ID"] with data-lb-title, data-lb-source, data-lb-source-url
//   - a road-cam link wrapping img[data-live-src] (UDOT / Idaho 511): the live image, refreshed every minute
// Zoom: scroll, pinch, double-click, or the + / − buttons (and keys). Drag to look around when zoomed.
// The source link sits small in the corner. Without JS the links still go to the source.

type Open = { kind: 'yt'; id: string; title: string; source: string; sourceUrl: string } | { kind: 'img'; src: string; title: string; source: string; sourceUrl: string };

const SOURCES: [RegExp, string][] = [[/udottraffic\.utah\.gov/, 'UDOT Traffic'], [/511\.idaho\.gov/, 'Idaho 511']];

let dlg: HTMLDialogElement | null = null;
let stage: HTMLElement, content: HTMLElement, pad: HTMLElement, titleEl: HTMLElement, srcEl: HTMLAnchorElement, pctEl: HTMLElement, timeEl: HTMLElement;
let refresh = 0;
let z = { s: 1, x: 0, y: 0 };
let isYt = false;

function build() {
  dlg = document.createElement('dialog');
  dlg.className = 'cam-lb';
  dlg.setAttribute('aria-label', 'Camera');
  dlg.innerHTML = `
    <div class="cam-lb-head">
      <p class="cam-lb-title"></p>
      <div class="cam-lb-tools">
        <button type="button" data-z="-" aria-label="Zoom out">−</button>
        <span class="cam-lb-pct" aria-live="polite">100%</span>
        <button type="button" data-z="+" aria-label="Zoom in">+</button>
        <button type="button" data-z="0" aria-label="Reset zoom">⟲</button>
        <button type="button" data-close aria-label="Close">✕</button>
      </div>
    </div>
    <div class="cam-lb-stage"><div class="cam-lb-content"></div><div class="cam-lb-pad"></div></div>
    <div class="cam-lb-foot"><span class="cam-lb-hint"></span><span><span class="cam-lb-time"></span> <a class="cam-lb-src" target="_blank" rel="noopener"></a></span></div>`;
  document.body.append(dlg);
  stage = dlg.querySelector('.cam-lb-stage')!;
  content = dlg.querySelector('.cam-lb-content')!;
  pad = dlg.querySelector('.cam-lb-pad')!;
  titleEl = dlg.querySelector('.cam-lb-title')!;
  srcEl = dlg.querySelector('.cam-lb-src')!;
  pctEl = dlg.querySelector('.cam-lb-pct')!;
  timeEl = dlg.querySelector('.cam-lb-time')!;

  dlg.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t === dlg) return dlg!.close(); // backdrop
    if (t.closest('[data-close]')) return dlg!.close();
    const zb = t.closest<HTMLElement>('[data-z]');
    if (zb) {
      const r = stage.getBoundingClientRect();
      if (zb.dataset.z === '0') setZoom(1, r.width / 2, r.height / 2);
      else setZoom(z.s * (zb.dataset.z === '+' ? 1.5 : 1 / 1.5), r.width / 2, r.height / 2);
    }
  });
  dlg.addEventListener('close', () => {
    clearInterval(refresh);
    content.replaceChildren(); // stops the video
    document.documentElement.classList.remove('cam-lb-open');
  });
  dlg.addEventListener('keydown', (e) => {
    const r = stage.getBoundingClientRect();
    if (e.key === '+' || e.key === '=') setZoom(z.s * 1.5, r.width / 2, r.height / 2);
    else if (e.key === '-') setZoom(z.s / 1.5, r.width / 2, r.height / 2);
    else if (e.key === '0') setZoom(1, 0, 0);
  });

  // Wheel zoom toward the cursor (images always; video only once zoomed, so its controls work at 100%).
  pad.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    // One wheel notch is ~ +/-20%; trackpad pinch (ctrlKey) is finer. Capped so a flick can't jump to max.
    const step = Math.max(-0.2, Math.min(0.2, -e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    setZoom(z.s * Math.exp(step), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  pad.addEventListener('dblclick', (e) => {
    const r = stage.getBoundingClientRect();
    setZoom(z.s > 1.05 ? 1 : 2.5, e.clientX - r.left, e.clientY - r.top);
  });
  // Drag to pan, two fingers to pinch.
  const pts = new Map<number, { x: number; y: number }>();
  let pinch0 = 0, s0 = 1;
  pad.addEventListener('pointerdown', (e) => { pad.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.size === 2) { pinch0 = dist(); s0 = z.s; } });
  pad.addEventListener('pointermove', (e) => {
    const prev = pts.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pts.set(e.pointerId, cur);
    const r = stage.getBoundingClientRect();
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      setZoom(s0 * (dist() / pinch0), (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
    } else if (z.s > 1) {
      z.x += cur.x - prev.x; z.y += cur.y - prev.y;
      apply();
    }
  });
  const up = (e: PointerEvent) => pts.delete(e.pointerId);
  pad.addEventListener('pointerup', up);
  pad.addEventListener('pointercancel', up);
  function dist() { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; }
  window.addEventListener('resize', () => dlg?.open && apply());
}

function setZoom(s: number, cx: number, cy: number) {
  const ns = Math.min(4, Math.max(1, s)); // past 4x the cam images are just pixels
  z.x = cx - (cx - z.x) * (ns / z.s);
  z.y = cy - (cy - z.y) * (ns / z.s);
  z.s = ns;
  apply();
}
function apply() {
  const W = stage.clientWidth, H = stage.clientHeight;
  if (z.s <= 1.001) z = { s: 1, x: 0, y: 0 };
  z.x = Math.min(0, Math.max(W - W * z.s, z.x));
  z.y = Math.min(0, Math.max(H - H * z.s, z.y));
  content.style.transform = `translate(${z.x}px, ${z.y}px) scale(${z.s})`;
  pctEl.textContent = `${Math.round(z.s * 100)}%`;
  // Video: at 100% the player's own controls work; zoomed in, our layer takes the mouse for panning.
  pad.style.pointerEvents = isYt && z.s === 1 ? 'none' : 'auto';
  stage.dataset.zoomed = String(z.s > 1);
}

function open(o: Open) {
  if (!dlg) build();
  z = { s: 1, x: 0, y: 0 };
  isYt = o.kind === 'yt';
  titleEl.textContent = o.title;
  srcEl.textContent = `${o.source} ↗`;
  srcEl.href = o.sourceUrl;
  timeEl.textContent = '';
  clearInterval(refresh);
  if (o.kind === 'yt') {
    const f = document.createElement('iframe');
    f.src = `https://www.youtube-nocookie.com/embed/${o.id}?autoplay=1&mute=1&playsinline=1&rel=0&iv_load_policy=3`;
    f.title = o.title;
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.setAttribute('allowfullscreen', '');
    content.replaceChildren(f);
    dlg!.querySelector<HTMLElement>('.cam-lb-hint')!.textContent = 'Live · muted to start · + to zoom in';
  } else {
    const img = new Image();
    img.alt = o.title;
    img.draggable = false;
    const load = () => { img.src = `${o.src}${o.src.includes('?') ? '&' : '?'}t=${Date.now()}`; timeEl.textContent = `refreshed ${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} ·`; };
    load();
    refresh = window.setInterval(() => !document.hidden && load(), 60_000);
    content.replaceChildren(img);
    dlg!.querySelector<HTMLElement>('.cam-lb-hint')!.textContent = 'Scroll, pinch or double-click to zoom · drag to look around';
  }
  document.documentElement.classList.add('cam-lb-open');
  dlg!.showModal();
  apply();
}

document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
  const t = e.target as HTMLElement;
  const yt = t.closest<HTMLElement>('[data-lightbox-yt]');
  if (yt) {
    e.preventDefault();
    e.stopPropagation();
    open({ kind: 'yt', id: yt.dataset.lightboxYt!, title: yt.dataset.lbTitle ?? 'Live cam', source: yt.dataset.lbSource ?? 'YouTube', sourceUrl: yt.dataset.lbSourceUrl ?? `https://www.youtube.com/watch?v=${yt.dataset.lightboxYt}` });
    return;
  }
  const a = t.closest<HTMLAnchorElement>('a');
  const img = a?.querySelector<HTMLImageElement>('img[data-live-src]');
  if (a && img && a.contains(t)) {
    e.preventDefault();
    const source = SOURCES.find(([re]) => re.test(a.href))?.[1] ?? new URL(a.href).hostname;
    const title = (img.alt || 'Road camera').replace(/^(UDOT|Idaho 511) camera:\s*/, '');
    open({ kind: 'img', src: img.dataset.liveSrc!, title, source, sourceUrl: a.href });
  }
}, true);

export {};
