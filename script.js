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

// Keep the page from scrolling until the intro has played and everything (photos too) has loaded.
const loaded = new Promise((done) => {
  if (document.readyState === 'complete') done();
  else addEventListener('load', done, { once: true });
});
Promise.all([introDone, loaded]).then(() => document.documentElement.classList.remove('locked'));

/* ---------- Word game ---------- */

const POINTS = { 3: 100, 4: 400, 5: 800, 6: 1400, 7: 1800 };
const ROUND_MS = 80 * 1000; // a Word Hunt round is 80 seconds
const START_TEXT = $('status').textContent;

let BOARD = '';
let WORDS = new Set();
let boardIndex = -1;

// Pick one of the boards in words.js (never the same one twice in a row), then
// rotate or flip it one of 8 ways. Turning the grid keeps every word on it.
function dealBoard() {
  let next;
  do next = Math.floor(Math.random() * BOARDS.length); while (BOARDS.length > 1 && next === boardIndex);
  boardIndex = next;
  const pick = BOARDS[next];
  const turn = Math.floor(Math.random() * 8);
  const cells = [];
  for (let i = 0; i < 16; i++) {
    let r = i >> 2, c = i & 3;
    if (turn & 4) c = 3 - c;
    for (let k = 0; k < (turn & 3); k++) [r, c] = [c, 3 - r];
    cells[r * 4 + c] = pick.b[i];
  }
  BOARD = cells.join('');
  WORDS = new Set(pick.w.split(' '));
}
dealBoard();

const board = $('board');
const tiles = Array.from({ length: 16 }, (_, i) => {
  const tile = document.createElement('div');
  tile.className = 'tile';
  tile.style.setProperty('--n', (i >> 2) + (i & 3)); // diagonal order for the tile wave
  tile.innerHTML = '<span></span>';
  $('tiles').append(tile);
  return tile;
});
const showLetters = () => tiles.forEach((tile, i) => { tile.firstChild.textContent = BOARD[i]; });
showLetters();

const found = new Set();
let path = [];
let dragging = false;
let last = null;
let typed = '';
let run = 0; // goes up whenever something new takes over the board, which stops older animations
let you = 0;
let roundEnd = null; // when your round ends; null until you start playing
let roundOver = false;
let clock = 0;

const touching = (a, b) =>
  a !== b && Math.abs((a >> 2) - (b >> 2)) <= 1 && Math.abs((a & 3) - (b & 3)) <= 1;
const points = (word) => POINTS[word.length] || 2200;
const spell = (p) => p.map((i) => BOARD[i]).join('');
const say = (text) => { $('status').textContent = text; };
const comma = (n) => n.toLocaleString('en-US');

/* The timer starts on your first word and locks the board when it runs out. */

function clockFace(left, warn) {
  const secs = Math.ceil(left / 1000);
  $('time').textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  $('time').classList.toggle('low', warn && left <= 10000);
}

function showTime() {
  const left = roundEnd ? Math.max(0, roundEnd - Date.now()) : ROUND_MS;
  clockFace(left, roundEnd !== null);
  if (roundEnd && left === 0 && !roundOver) endRound();
}
showTime();

function startRound() {
  if (roundEnd || roundOver) return;
  roundEnd = Date.now() + ROUND_MS;
  $('play').disabled = true; // the bot waits for its turn
  clock = setInterval(showTime, 200);
  showTime();
}

function endRound() {
  clearInterval(clock);
  roundOver = true;
  dragging = false;
  takeOver();
  $('play').disabled = false;
  say(`Time's up! ${comma(you)} points from ${found.size} word${found.size === 1 ? '' : 's'}. Now let my bot have a go.`);
}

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
  if (roundOver) return;
  if (word.length < 3) say(START_TEXT);
  else if (found.has(word)) say(`You already found ${word}.`);
  else if (WORDS.has(word)) {
    found.add(word);
    you += points(word);
    $('you').textContent = comma(you);
    say(word === 'MATT' ? "MATT. That's me, hi! 400 points." : `${word}, ${points(word)} points.`);
  } else say(`${word} isn't on the list.`);
}

function takeOver() {
  run++;
  typed = '';
  $('play').textContent = 'Let my bot play';
  draw([]);
  showTime(); // puts your clock back if the bot was using it
}

// Returns false (and says why) when the round is over.
function readyToPlay() {
  if (roundOver) {
    say("Time's up. Press New board to play again.");
    return false;
  }
  startRound();
  return true;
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
  if (!readyToPlay()) return;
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
  if (!typed) takeOver();
  if (!readyToPlay()) return;
  const p = trace(next);
  if (!p) return say(`${next} can't be traced here.`);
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

/* The bot plays a full 80-second round, sped up 8x so it's over in 10 seconds.
   Like the real bot, it goes longest words first. Each word costs it a short drag
   per letter plus a pause after the word, so it runs out of time before the list does. */
const BOT_SPEED = 8;
const BOT_LETTER_MS = 60; // round time per letter dragged
const BOT_PAUSE_MS = 580; // round time after each word

function botPlan() {
  const words = [...WORDS].sort((a, b) => b.length - a.length || Math.random() - 0.5);
  const plan = [];
  let at = 0;
  for (const word of words) {
    const drag = word.length * BOT_LETTER_MS;
    if (at + drag > ROUND_MS) break;
    plan.push({ word, path: trace(word), start: at, drag });
    at += drag + BOT_PAUSE_MS;
  }
  return plan;
}

$('play').addEventListener('click', () => {
  const stopping = $('play').textContent === 'Stop the bot';
  takeOver();
  if (stopping) return say(roundOver ? "Press New board to play again." : START_TEXT);
  const id = run;
  const plan = botPlan();
  const began = performance.now();
  let scored = 0; // how many words have been counted so far
  let total = 0;
  $('bot').textContent = 0;
  $('play').textContent = 'Stop the bot';

  const frame = (now) => {
    if (id !== run) return;
    const t = Math.min(ROUND_MS, (now - began) * BOT_SPEED); // time on the bot's clock
    clockFace(ROUND_MS - t, true);
    while (scored < plan.length && plan[scored].start + plan[scored].drag <= t) {
      const { word } = plan[scored++];
      total += points(word);
      $('bot').textContent = comma(total);
      say(`${word}, ${points(word)} points.`);
    }
    // Show the word being dragged right now, or the last one during the pause after it.
    const live = plan.findLast((step) => step.start <= t);
    if (live) {
      const shown = Math.min(live.path.length, Math.ceil(((t - live.start) / live.drag) * live.path.length));
      draw(t < live.start + live.drag + BOT_PAUSE_MS / 2 ? live.path.slice(0, Math.max(1, shown)) : []);
    }
    if (t < ROUND_MS) return requestAnimationFrame(frame);
    takeOver();
    const tally = `In 1:20, my bot got ${comma(total)} points from ${plan.length} words.`;
    if (!roundOver) say(`${tally} Your turn.`);
    else say(`${tally} ${you > total ? 'You win!' : you === total ? "It's a tie." : 'My bot wins.'}`);
  };
  requestAnimationFrame(frame);
});

$('fresh').addEventListener('click', () => {
  takeOver();
  clearInterval(clock);
  roundEnd = null;
  roundOver = false;
  you = 0;
  found.clear();
  $('you').textContent = 0;
  $('bot').textContent = 0;
  $('play').disabled = false;
  dealBoard();
  showLetters();
  showTime();
  say(START_TEXT);
  if (!still) { // deal the tiles in again
    $('tiles').classList.remove('deal');
    void $('tiles').offsetWidth;
    $('tiles').classList.add('deal');
  }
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
    '.headshot',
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
const MOON = '<svg class="theme-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a6.8 6.8 0 0 0 10.7 10.7z"/></svg>';
const SUN = '<svg class="theme-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6"/></svg>';
const labelTheme = () => {
  const dark = root.dataset.theme === 'dark';
  $('theme').innerHTML = `${dark ? SUN : MOON}<span>${dark ? 'Lights on' : 'Lights off'}</span>`;
};
labelTheme();
$('theme').addEventListener('click', () => {
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('theme', root.dataset.theme); } catch {}
  labelTheme();
});
