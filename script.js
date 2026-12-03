const $ = (id) => document.getElementById(id);
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/* ---------- Opening sequence (steps are described in style.css) ---------- */

async function opening() {
  const root = document.documentElement;
  if (!root.classList.contains('opening')) return;
  const end = () => root.classList.remove('opening', 'show', 'lift', 'rest', 'board-in', 'menu');
  if (scrollY > 40) return end(); // reloaded partway down the page

  // Measure after the fonts load, so the centered text doesn't jump when they arrive.
  await Promise.race([document.fonts.ready, wait(1000)]);
  const hero = $('hero-text');
  const range = document.createRange();
  range.selectNodeContents(document.querySelector('h1'));
  const boxes = [range.getBoundingClientRect(), ...$('lede-a').getClientRects()];
  const left = Math.min(...boxes.map((b) => b.left)), right = Math.max(...boxes.map((b) => b.right));
  const top = Math.min(...boxes.map((b) => b.top)), bottom = Math.max(...boxes.map((b) => b.bottom));

  // 1. Start with the name and first sentence in the middle of the screen.
  hero.style.transform = `translate(${innerWidth / 2 - (left + right) / 2}px, ${innerHeight / 2 - (top + bottom) / 2}px)`;
  hero.getBoundingClientRect();
  root.classList.add('show');
  await wait(1700);
  // 2. Slide up into place.
  root.classList.add('lift');
  hero.style.transform = '';
  await wait(1000);
  // 3. The rest of the intro and the menu.
  root.classList.add('rest');
  await wait(600);
  // 4. The word board.
  root.classList.add('board-in');
  await wait(700);
  // 5. The menu, just after the board.
  root.classList.add('menu');
  await wait(900);
  end();
}
const introDone = opening();

/* ---------- Word game ---------- */

const POINTS = { 3: 100, 4: 400, 5: 800, 6: 1400, 7: 1800 };
// Pick one of the boards in words.js, then rotate or flip it one of 8 ways.
// Turning the grid keeps every word on it, so the word list still applies.
const pick = BOARDS[Math.floor(Math.random() * BOARDS.length)];
const turn = Math.floor(Math.random() * 8);
const BOARD = (() => {
  const cells = [];
  for (let i = 0; i < 16; i++) {
    let r = i >> 2, c = i & 3;
    if (turn & 4) c = 3 - c;
    for (let k = 0; k < (turn & 3); k++) [r, c] = [c, 3 - r];
    cells[r * 4 + c] = pick.b[i];
  }
  return cells.join('');
})();
const WORDS = new Set(pick.w.split(' '));
// The bot shows off with the board's longest words.
const BOT_WORDS = [...WORDS].sort((a, b) => b.length - a.length || Math.random() - 0.5).slice(0, 8);
const START_TEXT = $('status').textContent;

const board = $('board');
const tiles = [...BOARD].map((letter, i) => {
  const tile = document.createElement('div');
  tile.className = 'tile';
  tile.style.setProperty('--n', (i >> 2) + (i & 3)); // diagonal order for the opening wave
  tile.innerHTML = `<span>${letter}</span>`;
  $('tiles').append(tile);
  return tile;
});

const found = new Set();
let path = [];
let dragging = false;
let last = null;
let typed = '';
let run = 0; // goes up whenever something new takes over the board, which stops older animations

const touching = (a, b) =>
  a !== b && Math.abs((a >> 2) - (b >> 2)) <= 1 && Math.abs((a & 3) - (b & 3)) <= 1;
const points = (word) => POINTS[word.length] || 2200;
const spell = (p) => p.map((i) => BOARD[i]).join('');
const say = (text) => { $('status').textContent = text; };

function draw(p) {
  path = p;
  tiles.forEach((tile, i) => tile.classList.toggle('on', p.includes(i)));
  $('line').setAttribute('points', p.map((i) => `${(i & 3) + 0.5},${(i >> 2) + 0.5}`).join(' '));
}

// Depth-first search for one way to trace a word, same idea as the Python bot.
function trace(word, p = []) {
  if (p.length === word.length) return p;
  for (let i = 0; i < 16; i++) {
    if (BOARD[i] !== word[p.length] || p.includes(i)) continue;
    if (p.length && !touching(p[p.length - 1], i)) continue;
    const full = trace(word, [...p, i]);
    if (full) return full;
  }
  return null;
}

function submit(word) {
  if (word.length < 3) say(START_TEXT);
  else if (found.has(word)) say(`You already found ${word}.`);
  else if (WORDS.has(word)) {
    found.add(word);
    $('you').textContent = Number($('you').textContent) + points(word);
    say(word === 'MATT' ? "MATT. That's me, hi! 400 points." : `${word}, ${points(word)} points.`);
  } else say(`${word} isn't on the list.`);
}

function takeOver() {
  run++;
  typed = '';
  $('play').textContent = 'Let my bot play';
  draw([]);
}

function visit(x, y) {
  const col = Math.floor(x), row = Math.floor(y);
  if (col < 0 || col > 3 || row < 0 || row > 3) return;
  // Only count the middle of a tile, so diagonal drags don't clip its neighbors.
  if (Math.hypot(x - col - 0.5, y - row - 0.5) > 0.42) return;
  const i = row * 4 + col;
  if (i === path[path.length - 2]) draw(path.slice(0, -1));
  else if (!path.includes(i) && (!path.length || touching(path[path.length - 1], i))) draw([...path, i]);
}

function follow(event) {
  const box = $('tiles').getBoundingClientRect();
  const x = ((event.clientX - box.left) / box.width) * 4;
  const y = ((event.clientY - box.top) / box.height) * 4;
  const from = last || [x, y];
  const steps = Math.ceil(Math.hypot(x - from[0], y - from[1]) / 0.1) || 1;
  for (let s = 1; s <= steps; s++) {
    visit(from[0] + ((x - from[0]) * s) / steps, from[1] + ((y - from[1]) * s) / steps);
  }
  last = [x, y];
  if (path.length) say(spell(path));
}

board.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button) return;
  takeOver();
  dragging = true;
  last = null;
  board.setPointerCapture(event.pointerId);
  follow(event);
});
board.addEventListener('pointermove', (event) => { if (dragging && event.isPrimary) follow(event); });
board.addEventListener('pointerup', (event) => {
  if (!dragging || !event.isPrimary) return;
  dragging = false;
  submit(spell(path));
  draw([]);
});
board.addEventListener('pointercancel', () => { dragging = false; draw([]); });

board.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  let next = typed;
  if (/^[a-z]$/i.test(event.key)) next += event.key.toUpperCase();
  else if (event.key === 'Backspace') next = next.slice(0, -1);
  else if (event.key === 'Enter' && typed) {
    const word = typed;
    takeOver();
    submit(word);
    return;
  } else return;
  event.preventDefault();
  const p = trace(next);
  if (!p) return say(`${next} can't be traced here.`);
  if (!typed) takeOver();
  typed = next;
  draw(p);
  say(next || START_TEXT);
});

async function animate(word, id) {
  const p = trace(word);
  for (let n = still ? p.length : 1; n <= p.length; n++) {
    if (id !== run) return false;
    draw(p.slice(0, n));
    await wait(still ? 600 : 85);
  }
  return id === run;
}

$('play').addEventListener('click', async () => {
  const stopping = $('play').textContent === 'Stop the bot';
  takeOver();
  if (stopping) return say(START_TEXT);
  const id = run;
  let total = 0;
  $('bot').textContent = 0;
  $('play').textContent = 'Stop the bot';
  for (const word of BOT_WORDS) {
    if (!(await animate(word, id))) return;
    total += points(word);
    $('bot').textContent = total;
    say(`${word}, ${points(word)} points.`);
    await wait(350);
    if (id !== run) return;
  }
  takeOver();
  say(`${total.toLocaleString('en-US')} points. Your turn.`);
});

// Trace my name once when the page opens.
introDone.then(() => wait(600)).then(() => { if (run === 0) animate('MATT', 0); });

/* ---------- Project pictures ---------- */

const rect = (x, y, size, r) => `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${r}"/>`;
$('bits').innerHTML = Array.from({ length: 256 }, (_, i) =>
  (Math.abs(Math.sin(i * 127.1 + 4) * 43758.5) % 1) < 0.3 ? rect((i % 16) * 7.5, (i >> 4) * 7.5, 6, 1) : '').join('');

/* ---------- Scroll effects ---------- */

const bar = $('progress');
let ticking = false;
function showProgress() {
  const room = document.documentElement.scrollHeight - innerHeight;
  bar.style.transform = `scaleX(${room > 0 ? Math.min(scrollY / room, 1) : 0})`;
  ticking = false;
}
addEventListener('scroll', () => {
  if (!ticking) { ticking = true; requestAnimationFrame(showProgress); }
}, { passive: true });
addEventListener('resize', showProgress);
showProgress();

if (!still && 'IntersectionObserver' in window) {
  const groups = [
    'section h2',
    '#about p',
    '#projects .project',
    '.columns > div',
  ];
  const seen = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('in');
      seen.unobserve(entry.target);
    }
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.1 });

  for (const selector of groups) {
    document.querySelectorAll(selector).forEach((el) => {
      // Stagger siblings, so a section's items arrive one after another.
      const siblings = [...el.parentElement.children].filter((child) => child.matches(selector));
      el.style.setProperty('--i', selector === '#projects .project' ? 0 : siblings.indexOf(el));
      el.classList.add('reveal');
      // Wait for the opening sequence, so nothing below the board shows up before it.
      introDone.then(() => seen.observe(el));
    });
  }
}

/* ---------- Theme and contact ---------- */

const root = document.documentElement;
const labelTheme = () => { $('theme').textContent = root.dataset.theme === 'dark' ? 'Lights on' : 'Lights off'; };
labelTheme();
$('theme').addEventListener('click', () => {
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('theme', root.dataset.theme); } catch {}
  labelTheme();
});
