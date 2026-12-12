(function (global) {
  'use strict';
  function target(mode, alert, interval, nav) {
    return mode === 'classic' ? null : alert || interval || nav || null;
  }
  function canDraw(visible, connected, ready, dirty) {
    return !!(visible && connected && ready && dirty);
  }
  if (typeof module !== 'undefined') module.exports = { target, canDraw };
  if (!global.document) return;
  var doc = global.document, canvas, renderer, owner, frame = 0, pressed = false, slide;
  var motion = global.matchMedia('(prefers-reduced-motion: reduce)');
  var observer = global.ResizeObserver ? new ResizeObserver(refresh) : null;
  function clear() {
    if (slide) slide.cancel();
    slide = null;
    if (owner) owner.classList.remove('glass-enhanced');
    if (observer) observer.disconnect();
    if (renderer) renderer.dispose();
    if (canvas) canvas.remove();
    canvas = renderer = owner = null;
  }
  function apply(mode) {
    doc.documentElement.dataset.appearance = mode === 'classic' ? 'classic' : 'glass';
    clear();
    refresh();
  }
  function refresh() {
    if (!frame) frame = global.requestAnimationFrame(paint);
  }
  function paint() {
    frame = 0;
    var next = target(doc.documentElement.dataset.appearance,
      doc.querySelector('.alert-editor[open] .alert-primary'),
      doc.querySelector('.kl-itv.active'),
      doc.querySelector('.app-nav:not([hidden]) [aria-current="page"]'));
    if (!next || doc.hidden || !next.isConnected) { clear(); return; }
    if (next !== owner) {
      var previous = canvas && owner && owner.parentElement === next.parentElement
        ? canvas.getBoundingClientRect() : null;
      if (slide) slide.cancel();
      if (owner) owner.classList.remove('glass-enhanced');
      if (observer) observer.disconnect();
      owner = next;
      if (!canvas) {
      canvas = doc.createElement('canvas');
      canvas.className = 'glass-lens';
      canvas.hidden = true;
      canvas.setAttribute('aria-hidden', 'true');
      owner.appendChild(canvas);
      canvas.addEventListener('webglcontextlost', function (event) {
        event.preventDefault();
        if (owner) owner.classList.remove('glass-enhanced');
      });
      canvas.addEventListener('webglcontextrestored', function () { clear(); refresh(); });
      renderer = global.GlassRenderer && global.GlassRenderer.create(canvas);
      }
      owner.appendChild(canvas);
      if (observer) observer.observe(owner);
      if (previous && !motion.matches) {
        var destination = next.getBoundingClientRect();
        slide = canvas.animate([
          { transform: 'translate(' + (previous.x - destination.x) + 'px,' +
            (previous.y - destination.y) + 'px)' },
          { transform: 'translate(0,0)' }
        ], { duration: 190, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
    }
    if (!renderer) return;
    // Period labels may replace their children while retaining the same button.
    if (canvas.parentElement !== owner) owner.appendChild(canvas);
    var rect = owner.getBoundingClientRect();
    if (!canDraw(!doc.hidden, owner.isConnected, rect.width > 0 && rect.height > 0, true)) return;
    if (renderer.draw(rect.width, rect.height, motion.matches ? 0 : +pressed)) {
      owner.classList.add('glass-enhanced');
      canvas.hidden = false;
    } else { owner.classList.remove('glass-enhanced'); canvas.hidden = true; }
  }
  doc.addEventListener('pointerdown', function (event) {
    if (owner && owner.contains(event.target)) { pressed = true; refresh(); }
  }, true);
  ['pointerup', 'pointercancel'].forEach(function (name) {
    doc.addEventListener(name, function () { if (pressed) { pressed = false; refresh(); } }, true);
  });
  doc.addEventListener('visibilitychange', refresh);
  global.addEventListener('resize', refresh);
  motion.addEventListener('change', refresh);
  global.GLASS = { apply, refresh };
  apply(global.STORE.get('appearance'));
})(globalThis);
