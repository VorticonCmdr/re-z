import { httpProvider, fileProvider } from '../assets/providers.js';
import { buildCatalog, categories, readableSize, assetImage, toRgba } from './catalog.js';
import { JvClip } from './jv.js';
import { VideoPlayer } from './video-player.js';
import { inspectXmi, xmiEvents, waveFile } from './formats.js';

const $ = id => document.getElementById(id);
const PAGE_SIZE = 72, visual = new Set(['sprites', 'images', 'tiles', 'maps', 'palettes']);
const descriptions = { sprites: 'Every character, machine, and tiny detail.', images: 'Loading screens, landscapes, and original artwork.', tiles: 'The building blocks of five worlds.', maps: 'See the whole battlefield, one tile at a time.', palettes: 'Entire worlds, in just 256 colours.', sounds: 'Voices, machinery, and the sounds of the battlefield.', music: 'Explore the original XMIDI soundtrack.', video: 'A look inside the original cutscene files.', files: 'The data behind the game.' };
let catalog, filtered = [], selected, currentImage, selectedBytes, page = 0, kind = 'sprites', onlySaved = false;
let generation = 0, thumbGeneration = 0, loading = false, mediaUrl, musicWorker, videoPlayer;
const initial = new URLSearchParams(location.hash.slice(1));
if (categories.some(c => c[0] === initial.get('kind'))) kind = initial.get('kind');
let saved;
try { saved = new Set(JSON.parse(localStorage.getItem('z-asset-saved') || '[]')); } catch { saved = new Set(); }
const collator = new Intl.Collator(undefined, { numeric: true });
const state = () => ({ ready: !!catalog, selected: selected?.id, kind, assets: catalog?.assets.length, filtered: filtered.length });
window.__assetViewer = { state };

function notify(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(notify.timer); notify.timer = setTimeout(() => $('toast').hidden = true, 2600); }
function notice(message) { $('notice').textContent = message; $('notice').hidden = !message; }
function persist() { try { localStorage.setItem('z-asset-saved', JSON.stringify([...saved])); } catch { notify('Saved for this session; browser storage is unavailable.'); } }
function badgeName(a) { return categories.find(c => c[0] === a.kind)?.[1] || a.ext; }
function canvasFrom(image, target = document.createElement('canvas')) {
  target.width = image.width; target.height = image.height;
  target.getContext('2d').putImageData(new ImageData(toRgba(image), image.width, image.height), 0, 0);
  return target;
}
function resetMedia() {
  videoPlayer?.dispose(); videoPlayer = null; $('video-controls').hidden = true;
  $('export-image').textContent = 'Export PNG ↓';
  $('audio').pause(); $('audio').removeAttribute('src'); $('audio').load(); $('audio').hidden = true; $('export-audio').hidden = true;
  if (mediaUrl) URL.revokeObjectURL(mediaUrl); mediaUrl = null;
  musicWorker?.terminate(); musicWorker = null;
}
function setAudio(bytes) { if (mediaUrl) URL.revokeObjectURL(mediaUrl); mediaUrl = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' })); $('audio').src = mediaUrl; $('audio').hidden = false; $('export-audio').hidden = false; }
function download(blob, name) {
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function metadata(rows) {
  $('metadata').replaceChildren();
  for (const [key, value] of rows) {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = key; dd.textContent = value; $('metadata').append(dt, dd);
  }
}
function updateNav() {
  $('categories').replaceChildren();
  for (const [id, title, symbol] of categories) {
    const button = document.createElement('button'); button.className = id === kind ? 'active' : '';
    button.setAttribute('aria-current', id === kind ? 'page' : 'false');
    const icon = document.createElement('span'), label = document.createElement('span'), count = document.createElement('span');
    icon.className = 'nav-icon'; icon.textContent = symbol; icon.setAttribute('aria-hidden', 'true'); label.textContent = title;
    count.className = 'count'; count.textContent = catalog ? catalog.assets.filter(a => a.kind === id).length.toLocaleString() : '—';
    button.append(icon, label, count); button.onclick = () => { kind = id; page = 0; $('search').value = ''; updateNav(); updateResults(true); };
    $('categories').append(button);
  }
  $('title').replaceChildren(document.createTextNode(categories.find(c => c[0] === kind)[1]));
  const dot = document.createElement('span'); dot.className = 'accent'; dot.textContent = '.'; $('title').append(dot);
  $('description').textContent = descriptions[kind];
}
const observer = new IntersectionObserver(entries => {
  for (const e of entries) if (e.isIntersecting) { observer.unobserve(e.target); e.target.loadThumb?.(); }
}, { rootMargin: '150px' });
function updateResults(selectFirst = false) {
  if (!catalog) return;
  const q = $('search').value.trim().toLowerCase();
  filtered = catalog.assets.filter(a => a.kind === kind && (!onlySaved || saved.has(a.id)) &&
    (!q || `${a.name} ${a.source} ${a.subtitle || ''} ${a.index ?? ''}`.toLowerCase().includes(q)));
  filtered.sort($('sort').value === 'size' ? (a, b) => (b.size || 0) - (a.size || 0) : (a, b) => collator.compare(a.name, b.name) || collator.compare(a.source, b.source));
  page = Math.min(page, Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1));
  $('total').textContent = `${catalog.assets.filter(a => a.kind === kind).length.toLocaleString()} assets`;
  renderGrid();
  if (selectFirst && filtered.length) selectAsset(filtered[0]);
  updateArrows();
}
function renderGrid() {
  observer.disconnect(); const revision = ++thumbGeneration;
  $('grid').replaceChildren(); $('empty').hidden = filtered.length !== 0;
  const start = page * PAGE_SIZE, visible = filtered.slice(start, start + PAGE_SIZE);
  $('results').textContent = filtered.length ? `${start + 1}–${start + visible.length} of ${filtered.length.toLocaleString()}${onlySaved ? ' saved' : ''} assets` : '0 assets';
  $('page-label').textContent = filtered.length ? `Page ${page + 1} / ${Math.ceil(filtered.length / PAGE_SIZE)}` : '';
  $('previous-page').disabled = !page; $('next-page').disabled = start + PAGE_SIZE >= filtered.length;
  for (const a of visible) {
    const b = document.createElement('button'); b.className = 'card'; b.dataset.id = a.id; b.setAttribute('aria-pressed', String(a.id === selected?.id));
    b.setAttribute('aria-label', `${a.name}${a.subtitle ? ', ' + a.subtitle : ''}`); b.title = a.source;
    const thumb = document.createElement('div'); thumb.className = 'thumb';
    const symbol = document.createElement('span'); symbol.className = 'thumb-symbol'; symbol.textContent = categories.find(c => c[0] === a.kind)[2]; thumb.append(symbol);
    const name = document.createElement('span'); name.className = 'card-label'; name.textContent = a.name;
    const detail = document.createElement('span'); detail.className = 'card-detail'; detail.textContent = a.subtitle || (a.width != null ? `${a.width} × ${a.height}` : a.ext + ' · ' + readableSize(a.size));
    if (saved.has(a.id)) { const s = document.createElement('span'); s.className = 'saved-dot'; s.textContent = '★'; thumb.append(s); }
    b.append(thumb, name, detail); b.onclick = () => {
      if (innerWidth <= 590) { document.querySelector('.inspector').classList.add('mobile-open'); $('close-inspector').focus(); }
      selectAsset(a);
    };
    $('grid').append(b);
    if (visual.has(a.kind)) {
      b.loadThumb = async () => {
        try {
          const img = await assetImage(catalog, a, $('palette').value, +$('team').value);
          if (revision !== thumbGeneration || !img.width || !img.height) return;
          const canvas = canvasFrom(img); const scale = Math.min(3, 120 / img.width, 92 / img.height);
          canvas.style.width = `${Math.max(1, Math.round(img.width * scale))}px`; canvas.style.height = `${Math.max(1, Math.round(img.height * scale))}px`;
          symbol.replaceWith(canvas);
          // Thumbnails of large maps need no full-resolution backing store after painting.
          if (img.width > 512 || img.height > 512) {
            const small = document.createElement('canvas'); small.width = Math.max(1, Math.round(img.width * scale * 2)); small.height = Math.max(1, Math.round(img.height * scale * 2));
            small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height); small.style.cssText = canvas.style.cssText; canvas.replaceWith(small);
          }
        } catch (err) { if (revision === thumbGeneration) { symbol.textContent = '·'; b.title = `${a.source}\n${err.message}`; } }
      };
      observer.observe(b);
    }
  }
}
function updateArrows() {
  const i = filtered.findIndex(a => a.id === selected?.id);
  $('previous-asset').disabled = i <= 0; $('next-asset').disabled = i < 0 || i >= filtered.length - 1;
}
function resizePreview() {
  if (!currentImage) return;
  const canvas = $('preview'), scale = $('zoom').value === 'fit' ? Math.min(($('stage').clientWidth - 40) / currentImage.width, ($('stage').clientHeight - 40) / currentImage.height, 8) : +$('zoom').value;
  canvas.style.width = `${Math.max(1, currentImage.width * scale)}px`; canvas.style.height = `${Math.max(1, currentImage.height * scale)}px`;
  $('stage').classList.toggle('zoomed', $('zoom').value !== 'fit');
}
async function selectAsset(a) {
  const token = ++generation; selected = a; currentImage = null; selectedBytes = null; resetMedia(); $('stage').classList.remove('zoomed');
  $('preview').hidden = true; $('preview-message').hidden = false; $('preview-message').textContent = 'Loading preview…';
  for (const id of ['image-controls', 'palette-controls', 'audio-controls', 'raw-controls', 'prepare-music', 'export-image', 'text-preview']) $(id).hidden = true;
  $('asset-note').textContent = ''; $('audio-note').textContent = '';
  $('prepare-music').disabled = false; $('prepare-music').textContent = 'Render music preview';
  $('preview').setAttribute('aria-label', `${a.name} preview`);
  $('download').disabled = false; $('asset-kind').textContent = badgeName(a).toUpperCase(); $('asset-name').textContent = a.name;
  $('save').disabled = false; $('save').setAttribute('aria-pressed', String(saved.has(a.id))); $('save').textContent = saved.has(a.id) ? '★' : '☆';
  $('save').setAttribute('aria-label', saved.has(a.id) ? 'Remove saved asset' : 'Save asset');
  for (const c of $('grid').children) c.setAttribute('aria-pressed', String(c.dataset.id === a.id));
  updateArrows(); history.replaceState(null, '', `#${new URLSearchParams({ kind, asset: a.id })}`);
  const rows = [['Format', a.ext], ['Source', a.source], ['Size', readableSize(a.size)]]; metadata(rows);
  try {
    if (visual.has(a.kind)) {
      const img = await assetImage(catalog, a, $('palette').value, +$('team').value); if (token !== generation) return;
      if (!img.width || !img.height) throw new Error('This sprite entry has no visible pixels.');
      currentImage = img; canvasFrom(img, $('preview')); $('preview').hidden = false; $('preview-message').hidden = true;
      $('image-controls').hidden = false; $('export-image').hidden = false; $('palette-controls').hidden = a.kind !== 'sprites';
      rows.push(['Dimensions', `${img.width} × ${img.height} px`]);
      if (a.kind === 'sprites') {
        rows.push(['Index', `${a.index} / 0x${a.index.toString(16).toUpperCase()}`]);
        $('asset-note').textContent = 'Palette and team colour affect this preview and PNG export. The game selects palettes for each world.';
      }
      if (img.map) { rows.push(['World', img.map.tileset], ['Grid', `${img.map.width} × ${img.map.height} tiles`]); $('asset-note').textContent = 'Terrain only. Units, buildings and overlays are separate assets.'; }
      if (a.kind === 'palettes') rows.push(['Colours', '256 · 6-bit VGA channels']);
      if (a.kind === 'tiles') rows.push(['Tile size', '16 × 16 px']);
      resizePreview();
    } else if (a.kind === 'video') {
      const bytes = await a.read(); if (token !== generation) return;
      const clip = new JvClip(bytes), info = clip.info;
      rows.push(['Dimensions', `${info.width} × ${info.height} px`], ['Frames', info.frames.toLocaleString()], ['Duration', `${clip.duration.toFixed(1)} s`], ['Audio', clip.audioBytes ? `${info.audioRate.toLocaleString()} Hz · ${clip.channels === 1 ? 'mono' : 'stereo'}` : 'Silent']);
      $('preview').hidden = false; $('preview-message').hidden = true;
      $('image-controls').hidden = false; $('video-controls').hidden = false;
      $('export-image').hidden = false; $('export-image').textContent = 'Export frame ↓';
      $('asset-note').textContent = 'Original frames and audio. Drag the timeline to inspect a moment; expand the preview for a larger view.';
      $('video-seek').max = String(clip.duration); $('video-seek').step = String(info.frameMs / 1000);
      videoPlayer = new VideoPlayer(clip, {
        onFrame: image => {
          if (token !== generation) return;
          currentImage = image; canvasFrom(image, $('preview')); resizePreview();
          if ($('lightbox').open) {
            const canvas = $('lightbox-body').querySelector('canvas');
            if (canvas) canvasFrom(image, canvas);
          }
        },
        onState: ({ time, duration, frame, playing, muted }) => {
          if (token !== generation) return;
          const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
          $('video-time').textContent = `${clock(time)} / ${clock(duration)}`;
          $('video-seek').value = String(time);
          $('video-seek').setAttribute('aria-valuetext', `${clock(time)} of ${clock(duration)}`);
          $('video-play').textContent = playing ? 'Pause Ⅱ' : time >= duration - .01 ? 'Replay ↻' : 'Play ▷';
          $('video-play').setAttribute('aria-label', playing ? 'Pause video' : 'Play video');
          $('video-mute').textContent = muted ? 'Unmute' : 'Mute';
          $('video-mute').setAttribute('aria-pressed', String(muted));
          $('video-frame').textContent = `Frame ${frame + 1} / ${info.frames} · ${(1000 / info.frameMs).toFixed(1)} fps`;
        },
        onError: error => { if (token === generation) $('asset-note').textContent = `Video playback error: ${error.message}`; },
      });
    } else {
      const bytes = await a.read(); if (token !== generation) return; selectedBytes = bytes; rows[2][1] = readableSize(bytes.length);
      if (a.kind === 'sounds') {
        $('audio-controls').hidden = false; $('raw-controls').hidden = false;
        const rate = String(a.sound?.rate || 11025);
        for (const value of a.sound?.rates || [+rate]) if (![...$('rate').options].some(o => o.value === String(value))) { const option = document.createElement('option'); option.value = String(value); option.textContent = String(value); $('rate').append(option); }
        $('rate').value = rate; $('encoding').value = 'unsigned'; rawAudio(); drawWave(bytes);
        rows.push(['Channels', a.sound?.channels === 2 ? 'Stereo' : 'Mono'], ['Samples', bytes.length.toLocaleString()]);
        $('audio-note').textContent = a.sound ? `Rates in the game’s sound lists: ${a.sound.rates.map(n => n.toLocaleString()).join(', ')} Hz. Preview plays once, at full sample volume. Change the rate to explore pitch and duration.` : 'RAW files have no header. Audition defaults to unsigned 8-bit mono at 11,025 Hz; choose the rate to adjust pitch and duration. The game may use a different rate for each effect.';
      } else if (a.kind === 'music') {
        const sequences = inspectXmi(bytes), track = xmiEvents(sequences[0]);
        rows.push(['Sequences', sequences.length], ['First sequence', `${track.seconds.toFixed(1)} s · single pass`]);
        $('audio-controls').hidden = false; $('prepare-music').hidden = false;
        $('preview-message').textContent = '♫\nOriginal XMIDI sequence';
        $('audio-note').textContent = 'OPL3 audition using your SBPRO2.MDI and SAMPLE.AD. First sequence, one traversal, up to 2 minutes. Interactive branches and loops are omitted; synthesis is approximate.';
        if (!catalog.provider.has('hd', 'SBPRO2.MDI') || !catalog.provider.has('hd', 'SAMPLE.AD')) { $('prepare-music').disabled = true; $('audio-note').textContent = 'Music preview needs SBPRO2.MDI and SAMPLE.AD in the selected Z install folder.'; }
      } else {
        $('preview-message').textContent = `${a.ext}\nOriginal game data`;
        const sample = bytes.subarray(0, 4096), text = new TextDecoder().decode(sample);
        const printable = [...sample].filter(b => b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127)).length / Math.max(1, sample.length);
        $('text-preview').hidden = false;
        $('text-preview').textContent = printable > .9 ? text : [...sample.subarray(0, 256)].reduce((lines, b, i) => lines + (i % 16 === 0 ? `${i ? '\n' : ''}${i.toString(16).padStart(4, '0')}  ` : ' ') + b.toString(16).padStart(2, '0'), '');
        $('asset-note').textContent = a.note || (printable > .9 ? 'Text preview · first 4 KB.' : 'Hex preview · first 256 bytes. No visual decoder is available for this format.');
      }
    }
    metadata(rows);
  } catch (err) { if (token === generation) { $('preview-message').hidden = false; $('preview-message').textContent = 'Preview unavailable'; $('asset-note').textContent = err.message; } }
}
function drawWave(bytes) {
  const canvas = $('preview'); canvas.width = 600; canvas.height = 300; canvas.style.width = '100%'; canvas.style.height = 'auto';
  const ctx = canvas.getContext('2d'); ctx.strokeStyle = '#b9c7a4'; ctx.lineWidth = 1; ctx.beginPath();
  for (let x = 0; x < 600; x++) {
    let min = 1, max = -1;
    for (let i = Math.floor(x * bytes.length / 600); i < Math.ceil((x + 1) * bytes.length / 600); i++) {
      const n = $('encoding').value === 'signed' ? ((bytes[i] << 24) >> 24) / 128 : (bytes[i] - 128) / 128;
      min = Math.min(min, n); max = Math.max(max, n);
    }
    ctx.moveTo(x, 150 - max * 115); ctx.lineTo(x, 150 - min * 115);
  }
  ctx.stroke(); canvas.hidden = false; $('preview-message').hidden = true;
}
function rawAudio() {
  if (selected?.kind !== 'sounds' || !selectedBytes) return;
  const b = $('encoding').value === 'signed' ? Uint8Array.from(selectedBytes, x => x ^ 128) : selectedBytes;
  setAudio(waveFile(b, +$('rate').value, selected.sound?.channels || 1));
}
async function renderMusic() {
  if (selected?.kind !== 'music' || !selectedBytes) return;
  const token = generation;
  $('prepare-music').disabled = true; $('prepare-music').textContent = 'Rendering audio…';
  try {
    const [driver, timbres] = await Promise.all([catalog.provider.read('hd', 'SBPRO2.MDI'), catalog.provider.read('hd', 'SAMPLE.AD')]);
    if (token !== generation) return;
    musicWorker = new Worker(new URL('./music-worker.js', import.meta.url), { type: 'module' });
    const done = () => { musicWorker?.terminate(); musicWorker = null; };
    musicWorker.onmessage = ({ data }) => {
      if (token !== generation) return;
      done(); $('prepare-music').disabled = false; $('prepare-music').textContent = 'Render again';
      if (data.error) { $('audio-note').textContent = `Could not render: ${data.error}`; return; }
      setAudio(data.wav); $('prepare-music').hidden = true;
      if (data.unsupported) $('audio-note').textContent += ' Some driver events are unsupported.';
      notify('Music preview ready. Press play to listen.');
    };
    musicWorker.onerror = e => { if (token === generation) { done(); $('prepare-music').disabled = false; $('prepare-music').textContent = 'Retry preview'; $('audio-note').textContent = `Music preview failed: ${e.message}`; } };
    musicWorker.postMessage({ bytes: selectedBytes, driver, timbres });
  } catch (e) { if (token === generation) { $('prepare-music').disabled = false; $('prepare-music').textContent = 'Retry preview'; $('audio-note').textContent = e.message; } }
}
async function openProvider(provider) {
  const next = await buildCatalog(provider, s => $('results').textContent = s);
  if (!next.assets.length) throw new Error('No game files found. Choose the folder containing Z/ and cd/.');
  catalog = next;
  $('palette').replaceChildren();
  for (const name of catalog.palettes.keys()) { const o = document.createElement('option'); o.value = name; o.textContent = name.replace('.PAL', '').toLowerCase(); $('palette').append(o); }
  if (catalog.palettes.has('DESERT.PAL')) $('palette').value = 'DESERT.PAL';
  $('connection').textContent = 'Original files connected'; $('connection').className = 'connection ready';
  notice(catalog.warnings.length ? `Some archives could not be opened: ${catalog.warnings.join('; ')}` : '');
  updateNav(); updateResults();
  const first = catalog.assets.find(a => a.id === initial.get('asset') && a.kind === kind) || filtered[0];
  if (first) { page = Math.max(0, Math.floor(filtered.indexOf(first) / PAGE_SIZE)); renderGrid(); await selectAsset(first); }
}
$('open-folder').onclick = () => $('folder').click();
$('folder').onchange = async e => {
  if (!e.target.files.length || loading) return;
  loading = true; $('open-folder').disabled = true;
  try {
    const provider = await fileProvider([...e.target.files].map(file => ({ path: file.webkitRelativePath || file.name, file })));
    generation++; resetMedia(); page = 0; await openProvider(provider);
  } catch (err) { notice(err.message); }
  finally { loading = false; $('open-folder').disabled = false; e.target.value = ''; }
};
$('search').oninput = () => { page = 0; updateResults(); };
$('sort').onchange = () => { page = 0; updateResults(); };
$('favorites').onclick = () => { onlySaved = !onlySaved; $('favorites').setAttribute('aria-pressed', String(onlySaved)); page = 0; updateResults(); };
$('clear').onclick = () => { $('search').value = ''; onlySaved = false; $('favorites').setAttribute('aria-pressed', 'false'); page = 0; updateResults(true); };
$('previous-page').onclick = () => { page--; renderGrid(); $('grid').scrollIntoView({ block: 'start' }); };
$('next-page').onclick = () => { page++; renderGrid(); $('grid').scrollIntoView({ block: 'start' }); };
function step(direction) {
  const index = filtered.findIndex(a => a.id === selected?.id) + direction;
  if (index < 0 || index >= filtered.length) return;
  page = Math.floor(index / PAGE_SIZE); selectAsset(filtered[index]); renderGrid();
}
$('previous-asset').onclick = () => step(-1); $('next-asset').onclick = () => step(1);
$('save').onclick = () => {
  if (!selected) return;
  if (saved.has(selected.id)) saved.delete(selected.id); else saved.add(selected.id);
  persist(); $('save').setAttribute('aria-pressed', String(saved.has(selected.id))); $('save').textContent = saved.has(selected.id) ? '★' : '☆';
  $('save').setAttribute('aria-label', saved.has(selected.id) ? 'Remove saved asset' : 'Save asset');
  updateResults();
};
for (const id of ['palette', 'team']) $(id).onchange = () => { renderGrid(); if (selected?.kind === 'sprites') selectAsset(selected); };
$('zoom').onchange = resizePreview; new ResizeObserver(resizePreview).observe($('stage'));
$('background').onclick = () => $('stage').classList.toggle('light');
$('expand').onclick = () => {
  if (!currentImage) return;
  $('lightbox-title').textContent = selected.name;
  $('lightbox-body').replaceChildren(canvasFrom(currentImage));
  $('lightbox').classList.toggle('has-video', !!videoPlayer);
  if (videoPlayer) $('lightbox').append($('video-controls'));
  $('lightbox').showModal();
};
$('lightbox').onclose = () => {
  $('palette-controls').before($('video-controls'));
  $('lightbox').classList.remove('has-video');
};
$('close-lightbox').onclick = () => $('lightbox').close();
function closeInspector() {
  videoPlayer?.pause();
  document.querySelector('.inspector').classList.remove('mobile-open');
  [...$('grid').children].find(c => c.dataset.id === selected?.id)?.focus();
}
$('close-inspector').onclick = closeInspector;
$('export-image').onclick = () => { if (currentImage) { const name = selected.name.replace(/\.[^.]+$/, '') + (videoPlayer ? `-frame-${videoPlayer.clip.frame + 1}` : '') + '.png'; $('preview').toBlob(blob => { if (blob) download(blob, name); }, 'image/png'); } };
$('export-audio').onclick = () => { if (mediaUrl && selected) { const link = document.createElement('a'); link.href = mediaUrl; link.download = selected.name.replace(/\.[^.]+$/, '') + '.wav'; link.click(); } };
$('download').onclick = async () => {
  const a = selected; if (!a) return; $('download').disabled = true;
  try { download(new Blob([await a.read()], { type: 'application/octet-stream' }), a.kind === 'sprites' ? `sprite-${a.index}.bin` : a.name); }
  catch (e) { notify(`Download failed: ${e.message}`); }
  finally { $('download').disabled = false; }
};
for (const id of ['rate', 'encoding']) $(id).onchange = () => { rawAudio(); if (selectedBytes) drawWave(selectedBytes); };
$('prepare-music').onclick = renderMusic;
$('video-play').onclick = () => videoPlayer?.toggle();
$('video-seek').oninput = () => videoPlayer?.seek(+$('video-seek').value);
$('video-mute').onclick = () => videoPlayer?.mute();
document.addEventListener('keydown', e => {
  if ($('lightbox').open || e.ctrlKey || e.metaKey || e.altKey || ['INPUT', 'SELECT', 'TEXTAREA', 'AUDIO'].includes(document.activeElement.tagName)) return;
  if (e.key === 'Escape' && innerWidth <= 590) { closeInspector(); return; }
  if (e.key === '/') { e.preventDefault(); $('search').focus(); }
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); step(e.key === 'ArrowLeft' ? -1 : 1); }
});
window.addEventListener('pagehide', resetMedia);
updateNav();
(async () => {
  if (!import.meta.env.DEV) { $('connection').textContent = 'Local files only'; $('results').textContent = 'Choose your game folder to begin'; notice('Open the folder containing your Z/ install and cd/ image. Your files are read locally and never uploaded.'); return; }
  loading = true; $('open-folder').disabled = true;
  try { await openProvider(await httpProvider()); }
  catch (e) { $('connection').textContent = 'Choose game files'; $('results').textContent = 'No archive loaded'; notice(`Open the folder containing Z/ and cd/ to begin. ${e.message}`); }
  finally { loading = false; $('open-folder').disabled = false; }
})();
