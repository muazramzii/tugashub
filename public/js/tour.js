// Guided tour: a short walk through every part of TugasHub. It only points and
// explains; nothing is created or edited. The current step lives in this tab
// (sessionStorage) so it survives moving between pages, and "already seen" lives
// in this browser (localStorage) because the demo account is shared by everyone.
(function () {
  const DONE_KEY = 'tugashub-tour-done';
  const STATE_KEY = 'tugashub-tour';
  const phone = window.matchMedia('(max-width: 900px)');
  const navToggle = document.getElementById('nav-toggle');

  const PAGES = {
    dashboard: { path: /^\/dashboard$/, link: () => '/dashboard' },
    board: { path: /^\/projects\/\d+$/, link: () => href('.nav-projects a.nav-link') },
    // Prefer a task that has something to show.
    task: {
      path: /^\/tasks\/\d+$/,
      link: () => href('.board .task-card:has([title="Subtasks"]) .task-link')
        || href('.board .task-card:has([title="Checklist"]) .task-link')
        || href('.board .task-link'),
    },
    tasks: { path: /^\/tasks$/, link: () => '/tasks' },
    calendar: { path: /^\/calendar$/, link: () => '/calendar' },
    reports: { path: /^\/reports$/, link: () => '/reports' },
    chat: { path: /^\/chat\/\d+$/, link: () => '/chat' },
    meetings: { path: /^\/meetings$/, link: () => '/meetings' },
    team: { path: /^\/team$/, link: () => '/team' },
    billing: { path: /^\/billing$/, link: () => '/billing' },
    settings: { path: /^\/settings$/, link: () => '/settings' },
  };

  // target: what to highlight. drawer: it sits in the side menu, which phones keep closed.
  const STEPS = [
    { welcome: true, page: 'dashboard', title: 'Welcome to TugasHub',
      text: 'Want a short look around? We will point at each part and explain what it does. Nothing gets created or edited.' },
    { page: 'dashboard', target: '.stats', title: 'Your dashboard',
      text: 'Open, in progress, due this week and overdue tasks at a glance. Click a number to see those tasks.' },
    { page: 'dashboard', target: '.ws-switch', drawer: true, title: 'Workspaces',
      text: 'Each team has its own workspace. If you belong to more than one, switch here or create another.' },
    { page: 'dashboard', target: '.nav-section', drawer: true, title: 'Projects',
      text: 'Each project has its own board. Use + to create one. You can also import a project from a file on the dashboard.' },
    { page: 'board', target: '.board', title: 'Kanban board',
      text: 'Drag a card from To do to In progress to Done. Changes save at once, and teammates see them live.' },
    { page: 'board', target: '.page-actions', title: 'Add and manage',
      text: 'Add task creates a card. Start meeting calls the team. Project settings has rename, archive and Export as JSON.' },
    { page: 'board', target: '.filter-bar', title: 'Filters',
      text: 'Narrow the board by text, assignee, label, priority or due date.' },
    { page: 'task', target: '#task-form', title: 'Task details',
      text: 'Set status, priority, assignee, due date and labels. A repeating task creates the next one when you mark it Done.' },
    { page: 'task', target: ['#subtasks', '#checklist'], title: 'Subtasks and checklist',
      text: 'Split big work into subtasks with their own owner and due date, or tick off quick steps in a checklist.' },
    { page: 'task', target: '#attachments', title: 'Attachments',
      text: 'Upload the files that belong to this task, so nobody has to hunt for them.' },
    { page: 'task', target: '#comments', title: 'Comments and mentions',
      text: 'Discuss the work here. Type @ and a first name to notify that person.' },
    { page: 'tasks', target: '.filter-bar', title: 'All tasks',
      text: 'Search and filter every task in the workspace. On Pro you can export the list to CSV.' },
    { page: 'calendar', target: '.calendar', title: 'Calendar',
      text: 'Due dates by month, coloured by project.' },
    { page: 'reports', target: '.stats', title: 'Reports (Pro)',
      text: 'Completion rate, weekly progress, workload per person and project health.' },
    { page: 'chat', target: '.chat-main', title: 'Team chat',
      text: 'A #general channel, one channel per project and private messages, all in real time.' },
    { page: 'meetings', target: '.meeting-start', title: 'Meetings',
      text: 'Start a video call, write the minutes together and turn action items into tasks.' },
    { target: '.topbar .bell', title: 'Notifications',
      text: 'Assignments, mentions and comments arrive here. You can also get them by email or push.' },
    { page: 'team', target: 'main .card', title: 'Team and roles',
      text: 'Invite people with a link. Owners, Admins and Members can do different things.' },
    { page: 'billing', target: '.plan-grid', title: 'Plans',
      text: 'Free suits small teams. Pro adds reports, CSV export and unlimited projects and members. Payment here is simulated.' },
    { page: 'settings', target: '#notifications', title: 'Settings',
      text: 'Your profile, labels, password, and how you want to be notified.' },
    { target: '[data-theme-toggle]', title: 'Light or dark',
      text: 'Switch between light, dark and your device setting.' },
    { target: '[data-tour-start]', drawer: true, title: 'That is the tour',
      text: 'Open it again any time with Take a tour. You can also install TugasHub as an app from your browser. Have fun!' },
  ];

  let dialog = null;
  let target = null;

  function href(selector) {
    try {
      const link = document.querySelector(selector);
      return link ? link.getAttribute('href') : null;
    } catch {
      return null; // a browser without :has()
    }
  }

  function read(storage, key) {
    try { return window[storage].getItem(key); } catch { return null; }
  }

  function write(storage, key, value) {
    try {
      if (value === null) window[storage].removeItem(key);
      else window[storage].setItem(key, value);
    } catch { /* storage blocked: the tour just lasts for one page */ }
  }

  let state = null;
  const save = () => write('sessionStorage', STATE_KEY, state && JSON.stringify(state));
  const onPage = (step) => !step.page || PAGES[step.page].path.test(location.pathname);

  function find(step) {
    for (const selector of [].concat(step.target || [])) {
      const el = document.querySelector(selector);
      if (el) return el;
    }
    return null;
  }

  /** Move to step i, loading its page first when needed. dir is +1 (Next) or -1 (Back). */
  function go(i, dir) {
    if (i < 0) return;
    if (i >= STEPS.length) return finish();
    const step = STEPS[i];
    if (!onPage(step)) {
      const url = state.urls[step.page] || PAGES[step.page].link();
      if (!url) return go(i + dir, dir); // e.g. no project yet, so there is no board to show
      Object.assign(state, { i, dir, loading: true });
      save();
      dialog?.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      return location.assign(url);
    }
    state.i = i;
    state.dir = dir;
    state.loading = false;
    // Remember where this page really is, so Back can return to it.
    if (step.page) state.urls[step.page] = location.pathname;
    save();
    show(step);
  }

  function build() {
    dialog = document.createElement('dialog');
    dialog.className = 'tour';
    dialog.setAttribute('aria-labelledby', 'tour-title');
    dialog.setAttribute('aria-describedby', 'tour-text');
    dialog.innerHTML = `
      <div class="tour-spot"></div>
      <div class="tour-card">
        <div class="tour-head"><h2 id="tour-title"></h2><span class="tour-count"></span></div>
        <p id="tour-text" aria-live="polite"></p>
        <div class="tour-actions">
          <button type="button" class="link-btn" data-tour="skip">Skip tour</button>
          <button type="button" class="btn btn-ghost btn-sm" data-tour="back">Back</button>
          <button type="button" class="btn btn-primary btn-sm" data-tour="next">Next</button>
        </div>
      </div>`;
    dialog.addEventListener('click', (e) => {
      const action = e.target.closest('[data-tour]')?.dataset.tour;
      if (action === 'skip') end();
      if (action === 'back') go(state.i - 1, -1);
      if (action === 'next') {
        if (STEPS[state.i].welcome) write('localStorage', DONE_KEY, '1');
        go(state.i + 1, 1);
      }
    });
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); end(); }); // Escape
    document.body.append(dialog);
    dialog.showModal();
  }

  function show(step) {
    target = find(step);
    // A step about something this page does not have (a subtask's parent list, say) is passed over.
    if (!target && step.target && step.page === 'task') return go(state.i + state.dir, state.dir);
    if (!dialog) build();

    const part = (s) => dialog.querySelector(s);
    part('#tour-title').textContent = step.title;
    part('#tour-text').textContent = step.text;
    part('.tour-count').textContent = step.welcome ? '' : `${state.i} of ${STEPS.length - 1}`;
    part('[data-tour="skip"]').hidden = state.i === STEPS.length - 1;
    part('[data-tour="back"]').hidden = state.i <= 1;
    part('[data-tour="next"]').textContent = step.welcome ? 'Start tour' : state.i === STEPS.length - 1 ? 'Finish' : 'Next';
    dialog.querySelectorAll('button').forEach((b) => { b.disabled = false; });

    const openDrawer = Boolean(step.drawer && phone.matches);
    const drawerMoves = navToggle && navToggle.checked !== openDrawer;
    if (navToggle) navToggle.checked = openDrawer;

    const settle = () => {
      scrollToTarget();
      place();
      part('[data-tour="next"]').focus({ preventScroll: true });
    };
    // The side menu slides in; measure it once it has arrived.
    if (drawerMoves && phone.matches) setTimeout(settle, 280);
    else settle();
  }

  function scrollToTarget() {
    if (!target) return;
    const tall = target.getBoundingClientRect().height > window.innerHeight * 0.55;
    target.scrollIntoView({ block: tall || phone.matches ? 'start' : 'center', inline: 'nearest', behavior: 'instant' });
    // Keep it clear of the sticky top bar.
    if ((tall || phone.matches) && !target.closest('.topbar, .sidebar')) window.scrollBy({ top: -76, behavior: 'instant' });
  }

  /** Put the highlight over the target and the card where it covers the least. */
  function place() {
    if (!dialog) return;
    const spot = dialog.querySelector('.tour-spot');
    const card = dialog.querySelector('.tour-card');
    const rect = target?.getBoundingClientRect();
    const plain = !rect || !rect.width || !rect.height;
    dialog.classList.toggle('is-plain', plain);
    card.style.cssText = '';
    if (plain) return;

    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const pad = 6;
    const top = Math.max(4, rect.top - pad);
    const left = Math.max(4, rect.left - pad);
    const bottom = Math.min(vh - 4, rect.bottom + pad);
    const right = Math.min(vw - 4, rect.right + pad);
    Object.assign(spot.style, {
      top: `${top}px`, left: `${left}px`, width: `${right - left}px`, height: `${Math.max(0, bottom - top)}px`,
    });

    const { offsetWidth: w, offsetHeight: h } = card;
    const gap = 12;
    const clamp = (v, max) => Math.max(gap, Math.min(v, max - gap));
    let x;
    let y;
    if (phone.matches) {
      // Dock at the bottom so the top of the target stays readable, unless there
      // is room for the whole card above it.
      x = (vw - w) / 2;
      y = top >= h + gap && top > vh - bottom ? gap : vh - h - gap;
    } else if (vw - right >= w + gap * 2) {
      x = right + gap;
      y = clamp(top, vh - h);
    } else if (vh - bottom >= h + gap * 2) {
      x = clamp(left, vw - w);
      y = bottom + gap;
    } else if (top >= h + gap * 2) {
      x = clamp(left, vw - w);
      y = top - h - gap;
    } else if (left >= w + gap * 2) {
      x = left - w - gap;
      y = clamp(top, vh - h);
    } else {
      // A target that fills the screen: tuck the card into the bottom corner.
      x = vw - w - gap * 2;
      y = vh - h - gap * 2;
    }
    card.style.left = `${x}px`;
    card.style.top = `${y}px`;
  }

  function close() {
    dialog?.remove();
    dialog = null;
    target = null;
    if (navToggle) navToggle.checked = false;
  }

  /** Skip, Escape or Finish. */
  function end() {
    write('localStorage', DONE_KEY, '1');
    state = null;
    save();
    close();
  }

  function finish() {
    end();
    if (location.pathname !== '/dashboard') location.assign('/dashboard');
    else window.scrollTo({ top: 0 });
  }

  function start(i) {
    state = { i, dir: 1, urls: {}, loading: false };
    go(i, 1);
  }

  /** Carry on after a page load. */
  function resume() {
    try { state = JSON.parse(read('sessionStorage', STATE_KEY)); } catch { state = null; }
    if (!state || !STEPS[state.i]) {
      state = null;
      // Offered by the server after the demo button or signing up, once per browser.
      if (document.body.dataset.tour === 'offer' && !read('localStorage', DONE_KEY)) start(0);
      return;
    }
    if (onPage(STEPS[state.i])) return go(state.i, state.dir);
    // We asked for this step's page and were sent elsewhere: pass over it.
    if (state.loading) return go(state.i + state.dir, state.dir);
    // The visitor used the browser's Back button: follow them, or stop.
    for (let i = state.i - 1; i >= 0; i--) {
      if (STEPS[i].page && onPage(STEPS[i])) return go(i, 1);
    }
    end();
  }

  document.querySelectorAll('[data-tour-start]').forEach((button) => {
    button.addEventListener('click', () => start(1));
  });

  let frame = 0;
  const reposition = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(place);
  };
  window.addEventListener('resize', reposition);
  document.addEventListener('scroll', reposition, true);
  // The side menu can still be sliding when a step is first measured.
  document.addEventListener('transitionend', reposition, true);
  // A page restored by the Back button still holds the old card.
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    close();
    resume();
  });

  resume();
})();
