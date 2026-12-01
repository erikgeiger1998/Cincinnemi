// The site works without this script; it only adds the phone menu, copy buttons and fade-ins.
(() => {
  const toggle = document.querySelector('.nav-toggle');
  const nav = document.getElementById('site-nav');
  if (toggle && nav) {
    const set = (open) => {
      nav.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
    };
    toggle.addEventListener('click', () => set(toggle.getAttribute('aria-expanded') !== 'true'));
    nav.addEventListener('click', (event) => event.target.closest('a') && set(false));
    document.addEventListener('keydown', (event) => event.key === 'Escape' && set(false));
  }

  const icon = (name) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', `#${name}`);
    svg.append(use);
    return svg;
  };

  // A button on every code block copies it.
  for (const block of document.querySelectorAll('pre')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'copy';
    button.setAttribute('aria-label', 'Copy to the clipboard');
    button.append(icon('i-copy'));
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(block.innerText.trim());
        button.replaceChildren(icon('i-check'));
        setTimeout(() => button.replaceChildren(icon('i-copy')), 1600);
      } catch {
        // Copying is a convenience; the text can still be selected.
      }
    });
    block.append(button);
  }

  const items = document.querySelectorAll('.reveal');
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for (const item of items) item.classList.add('is-in');
    return;
  }
  const watcher = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-in');
        watcher.unobserve(entry.target);
      }
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
  );
  for (const item of items) watcher.observe(item);
})();
