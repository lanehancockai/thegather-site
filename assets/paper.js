/* Shared by every page on thegather.us: the paper window and Contact Us, the way back, and the drifting dust and stars. */

/* ---------- contact window ----------
   Messages go to the Google Form "The Gather | Contact" in admin@thegather.us, which fills a Google Sheet of the
   same name and emails admin@thegather.us. If the form is ever remade, put its new address and box numbers here.
   With action left empty, Send opens the person's own email app instead, with the message filled in. */
var CONTACT = {
  action: "https://docs.google.com/forms/d/e/1FAIpQLSf9f4DU_cVtqB05_RqyjxJQrKEzHc8kgqw_X6BRw8-AekQZrw/formResponse",
  emailField: "entry.605860498",
  messageField: "entry.1507842718"
};

/* the light paper window that opens over the page: used by Contact Us on every page, and by Join the Team on the GO page.
   name: its class, heading: the title, inside: the boxes, sendWord: what the dark button says */
function paperWindow(name, heading, inside, sendWord) {
  var box = document.createElement('dialog');
  if (!box.showModal) return null;                         /* very old phones: the plain link still works */
  box.className = 'contactbox ' + name;
  box.setAttribute('aria-labelledby', name + '-title');
  box.innerHTML =
    '<form class="note" tabindex="-1" novalidate>' +
      '<h2 id="' + name + '-title">' + heading + '<button type="button" class="x" aria-label="Close"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6.6 6.6l6.8 6.8M13.4 6.6l-6.8 6.8"/></svg></button></h2>' +
      inside +
      '<div class="trap" aria-hidden="true"><input name="website" type="text" tabindex="-1" autocomplete="off"></div>' +
      '<div class="after" role="status" aria-live="polite"></div>' +
      '<div class="row"><button type="button" class="cancel">CANCEL</button><button type="submit" class="send">' + sendWord + '</button></div>' +
    '</form>';
  document.body.appendChild(box);
  var form = box.querySelector('form'), after = box.querySelector('.after');
  var send = box.querySelector('.send'), cancel = box.querySelector('.cancel');
  var closing = 0, w = { form: form, send: send };

  w.open = function () {
    clearTimeout(closing);
    if (form.classList.contains('sent')) { form.reset(); form.classList.remove('sent'); after.textContent = ''; cancel.textContent = 'CANCEL'; }
    send.disabled = false; send.textContent = sendWord;
    if (!box.open) box.showModal();
    box.scrollTop = 0;
    form.focus({ preventScroll: true });                   /* not the X, so no box is drawn around it, and no keyboard pops up */
    document.documentElement.style.overflow = 'hidden';    /* the page behind stays still */
    box.offsetWidth;                                       /* so the fade starts from the closed look */
    box.classList.add('show');
  };
  w.close = function () {
    box.classList.remove('show');
    clearTimeout(closing);
    closing = setTimeout(function () { box.close(); document.documentElement.style.overflow = ''; }, 280);
  };
  w.sent = function (lines) {                              /* the thank you: each line is words, or a ready-made link */
    after.textContent = '';
    lines.forEach(function (line) { var p = document.createElement('p'); p.append(line); after.appendChild(p); });
    form.classList.add('sent');
    box.scrollTop = 0;
    cancel.textContent = 'CLOSE';
    cancel.focus();
  };
  w.post = function (action, body, lines) {                /* sends to a Google Form */
    send.disabled = true; send.textContent = 'SENDING';
    fetch(action, { method: 'POST', mode: 'no-cors', body: body })
      .then(function () { w.sent(lines); })
      .catch(function () { send.disabled = false; send.textContent = 'TRY AGAIN'; });
  };

  cancel.addEventListener('click', w.close);
  box.querySelector('.x').addEventListener('click', w.close);
  box.addEventListener('cancel', function (e) { e.preventDefault(); w.close(); });          /* the Escape key */
  box.addEventListener('mousedown', function (e) { if (e.target === box) w.close(); });     /* a tap outside the window */
  return w;
}

(function () {
  var link = document.getElementById('contact');
  var to = ['admin', 'thegather.us'].join('@');
  link.href = 'mailto:' + to;                              /* still works on very old phones */
  var win = paperWindow('contact-window', 'CONTACT',
    '<input name="from" type="email" autocomplete="email" inputmode="email" maxlength="120" required aria-label="Your email address" placeholder="FROM: (ENTER YOUR EMAIL ADDRESS)">' +
    '<textarea name="message" maxlength="3000" required aria-label="Your message" placeholder="WRITE YOUR MESSAGE"></textarea>', 'SEND');
  if (!win) return;
  var form = win.form;
  link.addEventListener('click', function (e) { e.preventDefault(); win.open(); });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var from = form.from.value.trim(), message = form.message.value.trim();
    form.from.value = from;
    if (form.website.value) { win.sent(['THANK YOU.']); return; }                          /* spam trap filled: a bot */
    if (!from || !form.from.checkValidity()) { form.from.focus(); form.from.reportValidity(); return; }
    if (!message) { form.message.focus(); form.message.reportValidity(); return; }
    if (!CONTACT.action) {
      location.href = 'mailto:' + to + '?subject=' + encodeURIComponent('Message from thegather.us') +
        '&body=' + encodeURIComponent(message + '\n\nFrom: ' + from);
      var a = document.createElement('a'); a.href = 'mailto:' + to; a.textContent = to.toUpperCase();
      win.sent(['YOUR EMAIL APP IS OPENING.', 'PRESS SEND THERE TO FINISH.', 'NOTHING OPENED? WRITE TO', a]);
      return;
    }
    var body = new URLSearchParams();
    body.append(CONTACT.emailField, from);
    body.append(CONTACT.messageField, message);
    win.post(CONTACT.action, body, ['THANK YOU.', 'WE WILL WRITE YOU BACK.']);
  });
})();

/* links back to the main page keep the tape showing while Lane is previewing it */
if (/[?&]preview=buttons\b/.test(location.search)) document.querySelectorAll('a[data-home]').forEach(function (a) { a.search = '?preview=buttons'; });

/* ---------- gentle motion: slowly drifting dust ---------- */
(function () {
  var root = document.documentElement;
  var canvas = document.querySelector('.dust');
  var ctx = canvas.getContext('2d');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var specks = [], stars = [], raf = 0, last = 0, W = 0, H = 0, dpr = 1;

  function rand(a, b) { return a + Math.random() * (b - a); }
  function make(fresh) {
    var k = Math.random();
    var hair = false, mote = k < 0.16;   /* soft motes and tiny specks, no hairs (Lane 2026-12-26) */
    return {
      x: rand(0, W), y: fresh ? rand(0, H) : H + 10,
      r: hair ? rand(6, 16) : mote ? rand(1.8, 3.4) : rand(0.5, 1.5),
      hair: hair, mote: mote, bend: rand(-1.2, 1.2), rot: rand(0, Math.PI * 2), spin: rand(-0.05, 0.05),
      vx: rand(-3, 3), vy: rand(-6, -2),
      a: hair ? rand(0.10, 0.28) : mote ? rand(0.06, 0.14) : rand(0.12, 0.5),
      tw: rand(0, Math.PI * 2), tws: rand(0.2, 0.7)
    };
  }
  /* Fit the canvas to the card. The dust and stars are made once and then keep
     going in a continuous loop: scrolling on a phone (the address bar grows and
     shrinks) or leaving and coming back only stretches them, never restarts them. */
  function size() {
    var b = canvas.getBoundingClientRect();
    var nw = b.width, nh = b.height;
    if (specks.length && Math.abs(nw - W) < 1 && Math.abs(nh - H) < 1) return;   /* nothing changed */
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(nw * dpr); canvas.height = Math.round(nh * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (specks.length && W && H) {
      var sx = nw / W, sy = nh / H, i;
      for (i = 0; i < specks.length; i++) { specks[i].x *= sx; specks[i].y *= sy; }
      for (i = 0; i < stars.length; i++) { stars[i].x *= sx; stars[i].y *= sy; }
      W = nw; H = nh;
      return;
    }
    W = nw; H = nh;
    var n = Math.round(W * H / 7000);
    specks = []; for (var i = 0; i < n; i++) specks.push(make(true));
    /* very subtle stars (Lane 2026-12-26): fixed in place, slow twinkle */
    var m = Math.round(W * H / 11000);
    stars = [];
    for (var j = 0; j < m; j++) stars.push({
      x: rand(4, W - 4), y: rand(4, H - 4), r: rand(0.45, 0.95),
      a: rand(0.35, 0.7), glint: Math.random() < 0.22,
      tw: rand(0, Math.PI * 2), tws: rand(0.35, 1.0)
    });
  }
  function drawStars(dt) {
    for (var j = 0; j < stars.length; j++) {
      var st = stars[j];
      st.tw += st.tws * dt;
      var lift = 0.5 + 0.5 * Math.sin(st.tw);
      lift = lift * lift;                                   /* mostly dim, briefly brighter */
      var al = st.a * (0.3 + 0.7 * lift);
      ctx.globalAlpha = al;
      ctx.fillStyle = '#f2f3f5';
      ctx.beginPath(); ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2); ctx.fill();
      if (st.glint && lift > 0.55) {                        /* a tiny four point glint at its brightest */
        var L = st.r * 5 * lift;
        ctx.globalAlpha = al * 0.6;
        ctx.strokeStyle = '#f2f3f5'; ctx.lineWidth = 0.5;
        ctx.beginPath();
        ctx.moveTo(st.x - L, st.y); ctx.lineTo(st.x + L, st.y);
        ctx.moveTo(st.x, st.y - L); ctx.lineTo(st.x, st.y + L);
        ctx.stroke();
      }
    }
  }
  function frame(t) {
    var dt = Math.min(0.05, (t - (last || t)) / 1000); last = t;
    ctx.clearRect(0, 0, W, H);
    drawStars(dt);
    for (var i = 0; i < specks.length; i++) {
      var s = specks[i];
      s.x += s.vx * dt; s.y += s.vy * dt; s.rot += s.spin * dt; s.tw += s.tws * dt;
      s.x += Math.sin(t / 3000 + i) * 0.04;
      if (s.y < -15 || s.x < -15 || s.x > W + 15) { specks[i] = make(false); continue; }
      var alpha = s.a * (0.65 + 0.35 * Math.sin(s.tw));
      ctx.globalAlpha = alpha;
      if (s.hair) {
        ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.rot);
        ctx.strokeStyle = '#e6e6e4'; ctx.lineWidth = 0.6;
        ctx.beginPath(); ctx.moveTo(-s.r, 0); ctx.quadraticCurveTo(0, s.r * s.bend, s.r, 0); ctx.stroke();
        ctx.restore();
      } else if (s.mote) {
        var g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r);
        g.addColorStop(0, 'rgba(230,230,228,1)'); g.addColorStop(1, 'rgba(230,230,228,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.fillStyle = '#e6e6e4';
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(frame);
  }
  function update() {
    cancelAnimationFrame(raf); raf = 0; last = 0;
    if (root.dataset.burnt) { ctx.clearRect(0, 0, canvas.width, canvas.height); return; }   /* paper burned away */
    var on = root.dataset.motion === 'on' && !reduce.matches && !document.hidden;
    if (on) { size(); raf = requestAnimationFrame(frame); }
    else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!document.hidden) { size(); drawStars(0); ctx.globalAlpha = 1; }
    }
  }
  window.addEventListener('resize', function () { if (raf) size(); });   /* size() keeps everything moving where it was */
  document.addEventListener('visibilitychange', update);
  document.addEventListener('gather:burnt', update);
  if (reduce.addEventListener) reduce.addEventListener('change', update);

  /* preview switch (only shows on the preview copy) */
  var buttons = document.querySelectorAll('.switch button');
  function setMotion(v) {
    root.dataset.motion = v;
    for (var i = 0; i < buttons.length; i++) buttons[i].setAttribute('aria-pressed', String(buttons[i].dataset.set === v));
    update();
  }
  for (var i = 0; i < buttons.length; i++) buttons[i].addEventListener('click', function () { setMotion(this.dataset.set); });
  setMotion(root.dataset.motion);
  window.gatherSetMotion = setMotion;
})();
