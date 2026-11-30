// Swap a click-to-play button for the YouTube (no-cookie) player.
  document.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button.yt-facade');
    if (!btn) return;
    const iframe = document.createElement('iframe');
    iframe.src = `https://www.youtube-nocookie.com/embed/${btn.dataset.yt}?autoplay=1&rel=0`;
    iframe.title = btn.getAttribute('aria-label') ?? 'YouTube video';
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    iframe.className = btn.className.replace('yt-facade', '');
    iframe.setAttribute('allowfullscreen', '');
    btn.replaceWith(iframe);
  });
export {};
