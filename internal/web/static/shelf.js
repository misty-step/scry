// Plain HTML exposes every set. Enhance only the local catalog lookup.
(() => {
  const label = document.querySelector('.shelf-search');
  if (!label) return;
  const input = label.querySelector('input');
  const counter = document.querySelector('[data-set-count]');
  const empty = document.querySelector('.shelf-empty');
  const create = document.querySelector('[data-create-own]');
  const tiles = Array.from(document.querySelectorAll('[data-tile]'), tile => ({
    tile, text: ['.tile-title', '.tile-desc'].map(part => tile.querySelector(part).textContent.toLowerCase()).join(' ')
  }));
  function filter() {
    const query = input.value.trim();
    const words = query.toLowerCase().split(/\s+/);
    let count = 0;
    for (const {tile, text} of tiles) {
      tile.hidden = !words.every(word => text.includes(word));
      if (!tile.hidden) count++;
    }
    counter.textContent = count + (count === 1 ? ' starter set' : ' starter sets');
    empty.hidden = count > 0;
    empty.querySelector('a').href = create.href = query ? '/learn?q=' + encodeURIComponent(query) : '/learn';
  }
  label.hidden = false;
  input.addEventListener('input', filter);
  window.addEventListener('pageshow', filter);
})();
