import { Engine } from './engine.js';
import { Reader } from './reader.js';
import { CameraView } from './camera.js';
import { EditorView } from './editor.js';
import { Roll } from './roll.js';
import { $, toast } from './util.js';

const app = {
  engine: null,
  reader: null,        // finds people and light, in the background
  views: {},
  tab: null,

  show(tab) {
    if (tab === this.tab) return;
    this.views[this.tab]?.hide?.();
    this.tab = tab;
    for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', b.dataset.tab === tab);
    for (const v of document.querySelectorAll('.view')) v.classList.toggle('on', v.id === 'view-' + tab);
    if (tab === 'roll') this.roll.render();
    this.views[tab]?.show?.();
  },

  onRollChange(photos) {
    this.views.camera?.setShots(photos.length);
    this.views.camera?.setThumb(photos[0] ? this.roll.thumbUrl(photos[0]) : '');
  },
};

function fatal(title, text) {
  document.querySelector('main').innerHTML = `<section class="view on"><div class="empty"><div class="lens"></div><h2></h2><p></p></div></section>`;
  document.querySelector('main h2').textContent = title;
  document.querySelector('main p').textContent = text;
}

try {
  app.engine = new Engine();
} catch (e) {
  console.error(e);
  fatal('This browser can\'t run digi', 'digi needs WebGL 2 to process photos. Try a current version of Safari, Chrome or Firefox.');
}

if (app.engine) {
  app.engine.onrestore = () => app.views.convert.renderSoon();
  app.engine.helper = app.reader = new Reader();
  app.reader.onchange = () => app.views.convert?.badge();
  app.reader.onready = () => app.views.convert?.readAgain();
  app.reader.onmore = () => app.views.convert?.renderSoon();
  app.roll = new Roll(app);
  app.views.camera = new CameraView(app);
  app.views.convert = new EditorView(app);
  for (const b of document.querySelectorAll('.tabs button')) b.onclick = () => app.show(b.dataset.tab);
  await app.roll.init();
  app.show(location.hash === '#convert' ? 'convert' : location.hash === '#roll' ? 'roll' : 'camera');
  window.digi = app;
  app.reader.load();   // ready before the first photo, in the background
  addEventListener('online', () => app.reader.again(true));

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    // A new version has arrived. If nothing has been done here yet, start it now; otherwise it is there next time.
    let used = false;
    for (const type of ['pointerdown', 'keydown', 'dragenter', 'drop', 'paste']) addEventListener(type, () => { used = true; }, { capture: true, once: true });
    navigator.serviceWorker.addEventListener('message', ({ data }) => {
      if (data !== 'new version' || used || performance.now() > 60000) return;
      try { if (Date.now() - Number(sessionStorage.renewed || 0) < 60000) return; sessionStorage.renewed = Date.now(); } catch { return; }
      location.reload();
    });
  }
  addEventListener('unhandledrejection', (e) => { console.error(e.reason); toast('Something went wrong. Try that again.'); });
}
