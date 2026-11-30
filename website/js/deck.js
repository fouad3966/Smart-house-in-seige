import { Scene3D } from './scene.js';
import { Live } from './live.js';
import { renderEvidence, IForestDemo } from './charts.js';

const SPEAKERS = {
  1: ['Rabahi Mohamed Fouad', 'var(--cyan)'],
  2: ['Saidane Mohamed Elamine', 'var(--amber)'],
  3: ['Bensalah Merwane', 'var(--blue)'],
  4: ['Feraoun Mohammed Ali', 'var(--violet)'],
};

const scene = new Scene3D(document.getElementById('scene'), document.getElementById('labels'));
const live = new Live(scene);
window.lab = { scene, live }; // handy from the dev console

const slides = [...document.querySelectorAll('.slide')];
const toc = document.getElementById('toc');
slides.forEach((s, i) => {
  const d = document.createElement('span');
  d.className = 's' + (s.dataset.speaker || 1);
  d.title = `${i + 1}. ${s.querySelector('h1,h2')?.textContent || ''}`;
  d.onclick = () => go(i);
  toc.appendChild(d);
});

let cur = -1;
const once = new Set();
function go(i) {
  i = Math.max(0, Math.min(slides.length - 1, i));
  if (i === cur) return;
  cur = i;
  const s = slides[i];
  slides.forEach((el, k) => el.classList.toggle('active', k === i));
  [...toc.children].forEach((d, k) => { d.classList.toggle('on', k === i); d.classList.toggle('done', k < i); });
  document.body.classList.toggle('wide', 'dim' in s.dataset);
  document.body.classList.toggle('show-hud', 'hud' in s.dataset);
  document.body.classList.toggle('hide-labels', s.dataset.labels === 'off');
  scene.goto(s.dataset.cam || 'split');
  const [name, col] = SPEAKERS[s.dataset.speaker || 1];
  document.getElementById('sp-name').textContent = name;
  document.getElementById('sp-dot').textContent = s.dataset.speaker || 1;
  document.getElementById('sp-dot').style.background = col;
  document.getElementById('progress').style.width = `${(i + 1) / slides.length * 100}%`;
  document.getElementById('counter').textContent = `${i + 1} / ${slides.length}`;
  history.replaceState(null, '', `#${i + 1}`);
  const hook = s.dataset.enter;
  if (hook === 'evidence') setTimeout(renderEvidence, 60);
  if (hook === 'iforest') { if (!once.has(hook)) { once.add(hook); window._if = new IForestDemo(document.getElementById('iforest'), document.getElementById('iforest-info')); } setTimeout(() => window._if.run(), 700); }
}

document.getElementById('prev').onclick = () => go(cur - 1);
document.getElementById('next').onclick = () => go(cur + 1);

const DEMO_KEYS = { r: 'recon', b: 'bruteforce', j: 'hijack', d: 'flood', a: 'full' };
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input,textarea,iframe')) return;
  const k = e.key;
  if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(k)) { e.preventDefault(); go(cur + 1); }
  else if (['ArrowLeft', 'PageUp', 'Backspace'].includes(k)) { e.preventDefault(); go(cur - 1); }
  else if (k === 'Home') go(0);
  else if (k === 'End') go(slides.length - 1);
  else if (k === 'f') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  else if (k === 'l') document.body.classList.toggle('hide-labels');
  else if (k === 'h' || k === '?') document.getElementById('help').classList.toggle('on');
  else if (k === 'Escape') document.getElementById('help').classList.remove('on');
  else if (document.body.classList.contains('show-hud')) {
    if (DEMO_KEYS[k]) live.attack(DEMO_KEYS[k]);
    else if (k === 'i') live.setIps(!live.ips);
    else if (k === '0') live.reset();
  }
});

// lazy YouTube embeds (no network call until clicked)
document.querySelectorAll('.video[data-yt]').forEach(v => {
  v.querySelector('.poster').addEventListener('click', () => {
    v.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${v.dataset.yt}?autoplay=1&rel=0${v.dataset.start ? '&start=' + v.dataset.start : ''}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
  });
});
document.getElementById('help').addEventListener('click', () => document.getElementById('help').classList.remove('on'));

renderEvidence(); // fill tables used on several slides (re-drawn at full size when the evidence slide opens)
const fromHash =() => Math.max(0, (parseInt(location.hash.slice(1)) || 1) - 1);
window.addEventListener('hashchange', () => go(fromHash()));
go(fromHash());
