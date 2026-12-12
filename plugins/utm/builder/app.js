/* The builder app. Runs in two places with the same code:
 *
 * - A local file (utm/builder.html). No model and no file access: Generate hands the
 *   description to Claude, and Save downloads an updated links.csv.
 * - A Claude artifact. `claude.use('sample')` answers Generate, `claude.use('db')` keeps the
 *   team's links, `claude.use('downloads')` saves the CSV. Each is optional and checked.
 *
 * The rules come from core.mjs, inlined above this script by build-builder.mjs: validate,
 * buildUrl, slug and the rest. Nothing here decides whether a value is valid.
 * Every value from the data block, storage or the model is set with textContent.
 */

const DATA = (() => {
  try {
    return JSON.parse(document.getElementById('utm-data').textContent || '{}');
  } catch {
    return {};
  }
})();
const convention = DATA.convention ?? null;
const PAGE_SIZE = 20;

const state = {
  mode: 'local',
  db: null,
  sample: null,
  downloads: null,
  embedded: (DATA.links ?? []).map(normalizeLink),
  stored: new Map(),
  dirty: false,
  tab: 'active',
  query: '',
  filters: {
    channel: new Set(),
    campaign: new Set(),
    content: new Set(),
    term: new Set(),
    description: new Set(),
  },
  openFilter: null,
  sort: { key: 'created', dir: 'desc' },
  page: 0,
  form: null,
  editing: null,
  saved: null,
  status: null,
};

function normalizeLink(link) {
  return { ...link, status: link.status || 'active' };
}

/** Saved links: the ones embedded in the page, overridden by the ones in storage. */
function allLinks() {
  const byId = new Map(state.embedded.map((l) => [l.id, l]));
  for (const [id, l] of state.stored) byId.set(id, l);
  return [...byId.values()];
}

// ---------------------------------------------------------------- DOM helpers

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'text') el.textContent = value;
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

const ICONS = {
  plus: 'M8 3v10M3 8h10',
  copy: 'M5.5 5.5h7v7h-7zM3.5 10.5v-7h7',
  edit: 'M10.5 3.5l2 2-7 7h-2v-2z',
  template: 'M3.5 3.5h9v9h-9zM3.5 7h9M7 7v5.5',
  archive: 'M2.5 4h11v2.5h-11zM3.5 6.5v6h9v-6M6.5 9h3',
  restore: 'M3 8a5 5 0 1 0 1.5-3.5M3 3v2.5h2.5',
  chevron: 'M4 6l4 4 4-4',
  sparkle:
    'M8 2l1.3 3.7L13 7l-3.7 1.3L8 12l-1.3-3.7L3 7l3.7-1.3zM12.5 11.5l.5 1.5 1.5.5-1.5.5-.5 1.5-.5-1.5-1.5-.5 1.5-.5z',
  menu: 'M2.5 4.5h11M2.5 8h11M2.5 11.5h11',
  check: 'M3.5 8.5l3 3 6-7',
  up: 'M8 12V4M4.5 7.5L8 4l3.5 3.5',
  down: 'M8 4v8M4.5 8.5L8 12l3.5-3.5',
};

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

function announce(text) {
  const live = document.getElementById('live');
  live.textContent = '';
  setTimeout(() => (live.textContent = text), 30);
}

async function copyText(text, button, what = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = h('textarea', { class: 'visually-hidden', 'aria-hidden': 'true' });
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  if (button) {
    button.classList.add('copied');
    setTimeout(() => button.classList.remove('copied'), 1500);
  }
  announce(what);
}

function copyButton(text, label) {
  const button = h(
    'button',
    { type: 'button', class: 'icon-button', 'aria-label': label, title: label },
    icon('copy')
  );
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    copyText(text, button, `${label}: copied`);
  });
  return button;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- storage

async function connect() {
  const use = window.claude?.use;
  if (typeof use !== 'function') return;
  const [db, sample, downloads] = await Promise.all(
    ['db', 'sample', 'downloads'].map((name) => use(name).catch(() => null))
  );
  state.sample = sample;
  state.downloads = downloads;
  if (db) {
    state.db = db;
    state.mode = 'artifact';
    db.collection('links').onSnapshot(
      (snap) => {
        state.stored = new Map(
          snap.docs.map((d) => [d.id, normalizeLink({ ...d.data(), id: d.id })])
        );
        rerenderData();
      },
      () => announce('Could not load the shared links. Showing the ones saved in the page.')
    );
  }
  rerenderData();
}

/** Save one link. Artifact: shared storage. Local file: in the page, then a CSV download. */
async function persist(link, { download = true } = {}) {
  if (state.mode === 'artifact') {
    await state.db.doc(`links/${link.id}`).set({ ...link });
    state.stored.set(link.id, link);
    return 'Saved for everyone who opens this page.';
  }
  state.stored.set(link.id, link);
  state.dirty = true;
  if (download) {
    await downloadCsv();
    return 'Saved. Your browser downloaded links.csv: put it in place of utm/links.csv, or ask Claude to save the link for you.';
  }
  return 'Changed in this page. Download the CSV to keep it.';
}

async function downloadCsv() {
  const csv = toCsv(allLinks());
  if (state.downloads) {
    try {
      await state.downloads.save({ filename: 'links.csv', data: csv });
      state.dirty = false;
      return;
    } catch {
      announce('The download was not saved.');
      return;
    }
  }
  const a = h('a', {
    href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })),
    download: 'links.csv',
  });
  document.body.append(a);
  a.click();
  a.remove();
  state.dirty = false;
}

// ---------------------------------------------------------------- routing and shell

function route() {
  const hash = location.hash.replace(/^#\/?/, '');
  const [page, id] = hash.split('/');
  return { page: page || 'links', id: id ? decodeURIComponent(id) : null };
}

function go(path) {
  if (location.hash === `#/${path}`) render();
  else location.hash = `#/${path}`;
}

function sidebar(current) {
  const item = (path, label) =>
    h('a', { href: `#/${path}`, 'aria-current': current === path ? 'page' : null }, label);
  const nav = h(
    'nav',
    { id: 'nav', class: 'nav', 'aria-label': 'Main' },
    h(
      'a',
      {
        href: '#/new',
        class: 'button primary full',
        'aria-current': current === 'new' ? 'page' : null,
      },
      '+ New link'
    ),
    item('links', 'Links'),
    h('div', { class: 'group-label label', id: 'ref-label' }, 'Reference'),
    h(
      'div',
      { role: 'group', 'aria-labelledby': 'ref-label' },
      item('channels', 'Channels'),
      item('naming', 'Naming'),
      item('fields', 'Field mapping')
    ),
    signature()
  );
  const menu = h(
    'button',
    {
      type: 'button',
      class: 'icon-button menu-button',
      'aria-expanded': 'false',
      'aria-controls': 'nav',
      'aria-label': 'Menu',
    },
    icon('menu')
  );
  menu.addEventListener('click', () => {
    const open = nav.classList.toggle('open');
    menu.setAttribute('aria-expanded', String(open));
  });
  return h(
    'aside',
    { class: 'sidebar' },
    h(
      'div',
      { class: 'topbar' },
      h(
        'div',
        { class: 'brand' },
        convention?.brand ?? 'Your company',
        ' ',
        h('span', { class: 'muted' }, 'Tracking')
      ),
      menu
    ),
    nav
  );
}

function signature() {
  const logo = h('a', {
    href: ARHATY_URL,
    target: '_blank',
    rel: 'noopener',
    'aria-label': 'Arhaty',
  });
  logo.innerHTML = LOGO_SVG; // A constant from the build, never data.
  logo.querySelector('svg')?.setAttribute('aria-hidden', 'true');
  return h(
    'div',
    { class: 'signature' },
    logo,
    h(
      'a',
      { href: ARHATY_URL, target: '_blank', rel: 'noopener', class: 'caption' },
      'Made by Arhaty'
    )
  );
}

function render() {
  const app = document.getElementById('app');
  const r = route();
  const main = h('main', { id: 'main', tabindex: '-1' });
  app.replaceChildren(sidebar(r.page), main);
  if (!convention) {
    main.append(
      h('h1', {}, 'Tracking links'),
      h(
        'p',
        { class: 'muted reading', style: 'margin-top:8px' },
        'This page has no convention in it yet. In Claude, run /utm:setup to define one, then /utm:link to open the builder with it.'
      )
    );
    return;
  }
  const pages = {
    links: linksPage,
    new: newPage,
    edit: newPage,
    link: detailPage,
    channels: channelsPage,
    naming: namingPage,
    fields: fieldsPage,
  };
  (Object.hasOwn(pages, r.page) ? pages[r.page] : linksPage)(main, r);
  document.title = `${convention.brand} tracking`;
}

let lastRoute = '';
function rerenderData() {
  // Data changed. Re-render list and reference pages; keep a form the user is filling in.
  const r = route();
  if (r.page === 'new' || r.page === 'edit') {
    updateResult();
    return;
  }
  render();
}

// ---------------------------------------------------------------- links page

const FILTER_FIELDS = [
  ['channel', 'Channel'],
  ['campaign', 'Campaign'],
  ['content', 'Content'],
  ['term', 'Term'],
  ['description', 'Description'],
];
const COLUMNS = [
  ['description', 'Description'],
  ['channel', 'Channel'],
  ['campaign', 'Campaign'],
  ['content', 'Content'],
  ['term', 'Term'],
  ['created', 'Created'],
];

const channelName = (id) => findChannel(convention, id)?.name ?? id ?? '';

function visibleLinks() {
  const q = state.query.trim().toLowerCase();
  let rows = allLinks().filter((l) =>
    state.tab === 'archived' ? l.status === 'archived' : l.status !== 'archived'
  );
  if (q) {
    rows = rows.filter((l) =>
      [l.description, l.campaign, l.content, l.term, l.url, channelName(l.channel)].some((v) =>
        String(v ?? '')
          .toLowerCase()
          .includes(q)
      )
    );
  }
  for (const [field] of FILTER_FIELDS) {
    const set = state.filters[field];
    if (set.size) rows = rows.filter((l) => set.has(l[field] ?? ''));
  }
  const { key, dir } = state.sort;
  const value = (l) =>
    (key === 'channel' ? channelName(l.channel) : String(l[key] ?? '')).toLowerCase();
  rows.sort(
    (a, b) => (value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : 0) * (dir === 'asc' ? 1 : -1)
  );
  return rows;
}

function linksPage(main) {
  const links = allLinks();
  const active = links.filter((l) => l.status !== 'archived').length;
  main.append(
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        {},
        h('h1', {}, 'Tracking links'),
        h(
          'p',
          { class: 'lede muted reading' },
          'A tracking link tells your analytics where a visit came from. Build every link here so the same channel and campaign always get the same name, and reports stay comparable.'
        )
      ),
      h('a', { href: '#/new', class: 'button primary' }, '+ New link')
    ),
    h(
      'details',
      { class: 'explain' },
      h('summary', {}, 'How a tracking link works'),
      h(
        'ul',
        {},
        h('li', {}, 'Source says where the click came from, like instagram or newsletter.'),
        h(
          'li',
          {},
          'Medium is the kind of traffic. GA4 uses source and medium to pick the channel in your reports.'
        ),
        h(
          'li',
          {},
          'Campaign groups every link of one campaign. Content and term tell the placements and creatives apart.'
        ),
        h(
          'li',
          {},
          'All of them are added to the end of your page address, so the page itself does not change.'
        )
      )
    )
  );

  const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Link status' });
  for (const [id, label, n] of [
    ['active', 'Active', active],
    ['archived', 'Archived', links.length - active],
  ]) {
    tabs.append(
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          'aria-selected': String(state.tab === id),
          onclick: () => {
            state.tab = id;
            state.page = 0;
            render();
          },
        },
        label,
        h('span', { class: 'count', 'aria-label': `${n} links` }, String(n))
      )
    );
  }
  main.append(tabs);

  const search = h('input', {
    type: 'search',
    class: 'search',
    'aria-label': 'Search links',
    placeholder: 'Search everything: description, campaign, content, term, URL',
    value: state.query,
  });
  search.addEventListener('input', () => {
    state.query = search.value;
    state.page = 0;
    renderTable();
  });
  main.append(search);

  const filters = h('div', { class: 'filters' });
  main.append(filters);
  const tableHost = h('div', {});
  main.append(tableHost);

  if (state.mode === 'local' && state.dirty) {
    main.append(
      h(
        'p',
        { class: 'status warning mode-note', role: 'status' },
        'Some changes are only in this page. Download the CSV to keep them.'
      )
    );
  }
  main.append(
    h(
      'p',
      { class: 'caption subtle mode-note' },
      state.mode === 'artifact'
        ? 'Links are saved in this page, shared with everyone who can open it.'
        : 'Links come from utm/links.csv. Saving here downloads an updated copy.'
    )
  );

  function renderFilters() {
    filters.replaceChildren();
    const base = allLinks().filter((l) =>
      state.tab === 'archived' ? l.status === 'archived' : l.status !== 'archived'
    );
    for (const [field, label] of FILTER_FIELDS) {
      const counts = new Map();
      for (const l of base) if (l[field]) counts.set(l[field], (counts.get(l[field]) ?? 0) + 1);
      const set = state.filters[field];
      const chosen = [...set];
      const text =
        chosen.length === 0
          ? label
          : chosen.length === 1
            ? `${label}: ${field === 'channel' ? channelName(chosen[0]) : chosen[0]}`
            : `${label}: ${chosen.length}`;
      const menuId = `filter-${field}`;
      const open = state.openFilter === field;
      const button = h(
        'button',
        {
          type: 'button',
          class: 'button pill',
          'aria-pressed': String(chosen.length > 0),
          'aria-expanded': String(open),
          'aria-controls': menuId,
        },
        text,
        icon('chevron')
      );
      button.addEventListener('click', () => {
        state.openFilter = open ? null : field;
        renderFilters();
        if (!open) filters.querySelector(`#${menuId} input`)?.focus();
      });
      const chip = h('div', { class: 'chip' }, button);
      if (open) {
        const menu = h('div', {
          class: 'menu',
          id: menuId,
          role: 'group',
          'aria-label': `Filter by ${label.toLowerCase()}`,
        });
        if (!counts.size)
          menu.append(
            h('p', { class: 'caption muted', style: 'padding:6px 8px' }, 'No values yet.')
          );
        for (const [value, n] of [...counts].sort((a, b) => b[1] - a[1])) {
          const box = h('input', { type: 'checkbox', checked: set.has(value) });
          box.addEventListener('change', () => {
            box.checked ? set.add(value) : set.delete(value);
            state.page = 0;
            renderFilters();
            renderTable();
            filters
              .querySelector(`#${menuId}`)
              ?.querySelectorAll('input')
              [[...counts.keys()].indexOf(value)]?.focus();
          });
          menu.append(
            h(
              'label',
              {},
              box,
              h('span', {}, field === 'channel' ? channelName(value) : value),
              h('span', { class: 'count' }, String(n))
            )
          );
        }
        menu.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            state.openFilter = null;
            renderFilters();
            filters.querySelector(`[aria-controls="${menuId}"]`)?.focus();
          }
        });
        chip.append(menu);
      }
      filters.append(chip);
    }
    if (FILTER_FIELDS.some(([f]) => state.filters[f].size)) {
      filters.append(
        h('button', {
          type: 'button',
          class: 'link-button',
          text: 'Clear filters',
          onclick: () => {
            for (const [f] of FILTER_FIELDS) state.filters[f].clear();
            state.openFilter = null;
            renderFilters();
            renderTable();
          },
        })
      );
    }
    filters.append(
      h('span', { class: 'spacer' }),
      h(
        'button',
        {
          type: 'button',
          class: 'button pill download',
          onclick: () => downloadCsv().then(() => announce('CSV downloaded')),
        },
        'Download CSV'
      )
    );
  }

  function renderTable() {
    const rows = visibleLinks();
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    state.page = Math.min(state.page, pages - 1);
    const shown = rows.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);
    if (!rows.length) {
      const where = state.mode === 'artifact' ? 'in this page' : 'in utm/links.csv';
      tableHost.replaceChildren(
        h(
          'p',
          { class: 'empty' },
          allLinks().length
            ? 'No links match. Clear the search or the filters to see them all.'
            : `No links yet. They are saved ${where}. Create the first one with New link.`
        )
      );
      return;
    }
    const head = h('tr', {});
    for (const [key, label] of COLUMNS) {
      const sorted = state.sort.key === key;
      const ariaSort = sorted ? (state.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none';
      head.append(
        h(
          'th',
          { scope: 'col', 'aria-sort': ariaSort },
          h(
            'button',
            {
              type: 'button',
              onclick: () => {
                state.sort = { key, dir: sorted && state.sort.dir === 'asc' ? 'desc' : 'asc' };
                renderTable();
                tableHost.querySelector(`th[aria-sort]:not([aria-sort="none"]) button`)?.focus();
                announce(
                  `Sorted by ${label}, ${state.sort.dir === 'asc' ? 'ascending' : 'descending'}`
                );
              },
            },
            label,
            sorted ? icon(state.sort.dir === 'asc' ? 'up' : 'down') : null
          )
        )
      );
    }
    head.append(h('th', { scope: 'col' }, h('span', { class: 'visually-hidden' }, 'Actions')));
    const body = h('tbody', {});
    for (const l of shown) {
      const actions = h(
        'td',
        { class: 'actions' },
        copyButton(l.url, 'Copy URL'),
        actionButton('edit', 'Edit', () => go(`edit/${encodeURIComponent(l.id)}`)),
        actionButton('template', 'Use as template', () => startFrom(l, 'template')),
        l.status === 'archived'
          ? actionButton('restore', 'Restore', () => setStatus(l, 'active'))
          : actionButton('archive', 'Archive', () => setStatus(l, 'archived'))
      );
      const row = h(
        'tr',
        { class: 'row' },
        h(
          'td',
          {},
          h(
            'a',
            { href: `#/link/${encodeURIComponent(l.id)}`, onclick: (e) => e.stopPropagation() },
            l.description || '(no description)'
          )
        ),
        h('td', {}, channelName(l.channel)),
        h('td', {}, h('span', { class: 'mono' }, l.campaign)),
        h('td', {}, h('span', { class: 'mono' }, l.content)),
        h('td', {}, h('span', { class: 'mono' }, l.term)),
        h('td', { class: 'num' }, l.created),
        actions
      );
      row.addEventListener('click', () => go(`link/${encodeURIComponent(l.id)}`));
      body.append(row);
    }
    const pager = h(
      'div',
      { class: 'pager' },
      h(
        'button',
        {
          type: 'button',
          class: 'button',
          disabled: state.page === 0,
          onclick: () => ((state.page -= 1), renderTable()),
        },
        'Previous'
      ),
      h('span', { class: 'caption muted num' }, `Page ${state.page + 1} of ${pages}`),
      h(
        'button',
        {
          type: 'button',
          class: 'button',
          disabled: state.page >= pages - 1,
          onclick: () => ((state.page += 1), renderTable()),
        },
        'Next'
      )
    );
    tableHost.replaceChildren(
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'links-table' },
          h('caption', { class: 'visually-hidden' }, 'Tracking links'),
          h('thead', {}, head),
          body
        )
      ),
      pager
    );
  }

  renderFilters();
  renderTable();
  document.addEventListener(
    'click',
    (e) => {
      if (state.openFilter && !filters.contains(e.target)) {
        state.openFilter = null;
        renderFilters();
      }
    },
    { once: true }
  );
}

function actionButton(name, label, onclick) {
  return h(
    'button',
    {
      type: 'button',
      class: 'icon-button',
      'aria-label': label,
      title: label,
      onclick: (e) => {
        e.stopPropagation();
        onclick();
      },
    },
    icon(name)
  );
}

async function setStatus(link, status) {
  const message = await persist({ ...link, status }, { download: false });
  announce(status === 'archived' ? `Archived. ${message}` : `Restored. ${message}`);
  render();
}

// ---------------------------------------------------------------- detail page

function detailPage(main, r) {
  const l = allLinks().find((x) => x.id === r.id);
  if (!l) {
    main.append(
      h('h1', {}, 'Link not found'),
      h('p', { class: 'muted' }, h('a', { href: '#/links' }, 'Back to links'))
    );
    return;
  }
  const fields = [
    ['utm_source', l.source],
    ['utm_medium', l.medium],
    ['utm_campaign', l.campaign],
    ['utm_content', l.content],
    ['utm_term', l.term],
    ['Destination', l.destination],
  ];
  const dl = h('dl', {});
  for (const [name, value] of fields) {
    dl.append(
      h(
        'div',
        {},
        h('dt', {}, name),
        h('dd', { class: 'mono' }, value || 'none'),
        value ? copyButton(value, `Copy ${name}`) : h('span', {})
      )
    );
  }
  main.append(
    h('p', { class: 'caption' }, h('a', { href: '#/links' }, 'Links')),
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        {},
        h('h1', {}, l.description || '(no description)'),
        h(
          'p',
          { class: 'lede muted' },
          `${channelName(l.channel)} · created ${l.created}${l.status === 'archived' ? ' · archived' : ''}`
        )
      )
    ),
    h(
      'section',
      { class: 'detail reading' },
      h(
        'div',
        { class: 'url-box' },
        h('span', { class: 'mono' }, l.url),
        copyButton(l.url, 'Copy URL')
      ),
      dl
    ),
    h(
      'div',
      { class: 'card-actions' },
      h('a', { class: 'button', href: `#/edit/${encodeURIComponent(l.id)}` }, 'Edit fields'),
      h(
        'button',
        { type: 'button', class: 'button', onclick: () => startFrom(l, 'template') },
        'Use as template'
      ),
      l.status === 'archived'
        ? h(
            'button',
            { type: 'button', class: 'button', onclick: () => setStatus(l, 'active') },
            'Restore'
          )
        : h(
            'button',
            { type: 'button', class: 'button', onclick: () => setStatus(l, 'archived') },
            'Archive'
          )
    )
  );
}

// ---------------------------------------------------------------- new link page

function emptyForm() {
  return {
    channel: '',
    source: '',
    medium: '',
    segments: {},
    campaign: '',
    content: '',
    term: '',
    destination: convention.default_destination,
    description: '',
    describe: '',
    based_on: '',
  };
}

function formFromLink(l, mode) {
  const f = emptyForm();
  const parsed = parseCampaign(l.campaign, convention);
  Object.assign(f, {
    channel: l.channel,
    source: l.source,
    medium: l.medium,
    campaign: l.campaign,
    segments: parsed.values ?? {},
    destination: l.destination || convention.default_destination,
    based_on: l.id,
  });
  if (mode !== 'next')
    Object.assign(f, { content: l.content, term: l.term, description: l.description });
  if (mode === 'next') f.description = '';
  return f;
}

function startFrom(link, mode) {
  state.form = formFromLink(link, mode);
  state.editing = null;
  state.saved = null;
  state.status = { kind: 'info', lines: [`Started from ${link.description || link.id}.`] };
  go('new');
}

const isSimple = () => convention.campaign.preset === 'simple';

function proposal(f = state.form) {
  const p = {
    channel: f.channel,
    source: f.source,
    medium: f.medium,
    content: f.content,
    term: f.term,
    destination: f.destination,
  };
  if (isSimple()) p.campaign = f.campaign;
  else p.segments = f.segments;
  return p;
}

function newPage(main, r) {
  const editing = r.page === 'edit' ? allLinks().find((l) => l.id === r.id) : null;
  if (r.page === 'edit' && !editing) {
    main.append(
      h('h1', {}, 'Link not found'),
      h('p', {}, h('a', { href: '#/links' }, 'Back to links'))
    );
    return;
  }
  if (editing && state.editing !== editing.id) {
    state.form = formFromLink(editing, 'edit');
    state.form.based_on = editing.based_on ?? '';
    state.editing = editing.id;
    state.saved = null;
    state.status = null;
  }
  if (!editing) {
    if (state.editing) {
      state.editing = null;
      state.form = null;
    }
    if (DATA.prefill && !state.form) {
      state.form = {
        ...emptyForm(),
        ...DATA.prefill,
        segments: { ...(DATA.prefill.segments ?? {}) },
      };
      DATA.prefill = null;
    }
    state.form ??= emptyForm();
  }
  const f = state.form;

  const head = h(
    'div',
    { class: 'page-head' },
    h(
      'div',
      {},
      h('h1', {}, editing ? 'Edit link' : 'Create a new link'),
      h(
        'p',
        { class: 'lede muted' },
        editing
          ? 'Change the fields, then save. The link keeps its ID.'
          : 'Describe it, check the fields, then save.'
      )
    )
  );
  if (editing) {
    head.prepend(
      h(
        'div',
        { style: 'flex-basis:100%' },
        h(
          'button',
          {
            type: 'button',
            class: 'link-button',
            onclick: () => ((state.editing = null), (state.form = null), go('links')),
          },
          'Cancel editing'
        )
      )
    );
  }
  main.append(head);

  const form = h('form', { class: 'form', novalidate: true, onsubmit: (e) => e.preventDefault() });
  const result = h('aside', { class: 'result', 'aria-label': 'Your trackable link' });
  main.append(h('div', { class: 'builder' }, form, result));

  // 1. Describe
  const describe = h('input', {
    type: 'text',
    id: 'describe',
    placeholder: 'Instagram story for the spring sale in Germany',
    value: f.describe,
    'aria-describedby': 'describe-help',
  });
  describe.addEventListener('input', () => (f.describe = describe.value));
  describe.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      generate();
    }
  });
  const statusBox = h('div', { id: 'gen-status', role: 'status', 'aria-live': 'polite' });
  form.append(
    h(
      'section',
      {},
      h('h2', { class: 'section' }, h('label', { for: 'describe' }, 'Describe the link')),
      h(
        'div',
        { class: 'describe' },
        describe,
        h(
          'button',
          { type: 'button', class: 'button', onclick: generate },
          icon('sparkle'),
          'Generate'
        )
      ),
      h(
        'p',
        { class: 'help', id: 'describe-help', style: 'margin-top:4px' },
        'Write it in your own words and the fields below fill in. Check them before saving.'
      ),
      statusBox
    )
  );

  // 2. Channel
  const channelSection = h('section', {}, h('h2', { class: 'section' }, 'Channel'));
  form.append(channelSection);
  // 3. Details
  const details = h('section', {}, h('h2', { class: 'section' }, 'Details'));
  form.append(details);
  // 4. Description
  const desc = h('textarea', {
    id: 'description',
    placeholder: 'Story ad for the spring sale, German market',
    'aria-describedby': 'description-help',
  });
  desc.value = f.description;
  desc.addEventListener('input', () => (f.description = desc.value));
  form.append(
    h(
      'section',
      {},
      h(
        'div',
        { class: 'field' },
        h('label', { for: 'description', class: 'label' }, 'Description'),
        desc,
        h(
          'p',
          { class: 'help', id: 'description-help' },
          "What it is and where it's used, so others can find it."
        )
      )
    )
  );
  // 5. Source and medium
  const sm = h('details', { class: 'disclosure' }, h('summary', {}, 'Source and medium'));
  form.append(h('section', {}, sm));

  function drawStatus() {
    statusBox.replaceChildren();
    if (!state.status) return;
    const box = h('div', { class: `status ${state.status.kind}` });
    for (const line of state.status.lines) box.append(h('p', {}, line));
    if (state.status.copy) {
      box.append(
        h(
          'p',
          { style: 'display:flex;gap:8px;align-items:center;margin-top:4px' },
          h('code', {}, state.status.copy),
          copyButton(state.status.copy, 'Copy the line for Claude')
        )
      );
    }
    statusBox.append(box);
  }

  function drawChannel() {
    const options = () => {
      const counts = countBy(allLinks(), 'channel');
      return convention.channels.flatMap((g) =>
        g.channels.map((c) => ({
          value: c.id,
          label: c.name,
          group: g.name,
          count: counts.get(c.id) ?? 0,
        }))
      );
    };
    channelSection.replaceChildren(
      h('h2', { class: 'section' }, 'Channel'),
      combobox({
        id: 'channel',
        label: 'Channel',
        placeholder: 'Search channels',
        help: 'Where the people who click come from.',
        value: f.channel,
        display: (v) => channelName(v),
        options,
        create: false,
        onChange: (v) => {
          if (v === f.channel) return;
          f.channel = v;
          const ch = findChannel(convention, v);
          f.medium = ch?.medium ?? '';
          const sources = ch ? channelSources(convention, ch) : [];
          f.source = sources.length === 1 ? sources[0] : sources.includes(f.source) ? f.source : '';
          drawDetails();
          drawSourceMedium();
          updateResult();
        },
      })
    );
  }

  function drawDetails() {
    details.replaceChildren(h('h2', { class: 'section' }, 'Details'));
    const links = allLinks();
    const inChannel = (l) => l.channel === f.channel;
    if (isSimple()) {
      details.append(
        combobox({
          id: 'campaign',
          label: 'Campaign',
          placeholder: 'Search or create',
          help: `The campaign, in a few words, like ${convention.campaign.example ?? 'spring_sale'}.`,
          value: f.campaign,
          options: () => usageOptions(links, 'campaign', inChannel),
          slugger: (v) => slugSegment(v),
          onChange: (v) => ((f.campaign = v), updateResult()),
        })
      );
    } else {
      const fs = h('fieldset', { class: 'field' }, h('legend', {}, 'Campaign'));
      const preview = h('p', { class: 'preview', 'aria-live': 'polite', id: 'campaign-preview' });
      const updatePreview = () => (preview.textContent = assembleCampaign(f.segments, convention));
      for (const s of convention.campaign.segments) {
        const label = s.label ?? s.name;
        const set = (v) => {
          f.segments[s.name] = v;
          updatePreview();
          updateResult();
        };
        if (s.type === 'closed') {
          const group = h('div', { class: 'chips', role: 'group', 'aria-label': label });
          const values = [...(s.values ?? []), ...(s.required ? [] : [placeholderFor(s)])];
          const draw = () => {
            group.replaceChildren(
              ...values.map((v) =>
                h(
                  'button',
                  {
                    type: 'button',
                    'aria-pressed': String((f.segments[s.name] || placeholderFor(s)) === v),
                    onclick: () => (set(v), draw()),
                  },
                  v
                )
              )
            );
          };
          draw();
          fs.append(
            h(
              'div',
              { class: 'field' },
              h('span', { class: 'label' }, label),
              group,
              s.help ? h('p', { class: 'help' }, s.help) : null
            )
          );
        } else {
          const segmentValues = (l) => parseCampaign(l.campaign, convention).values?.[s.name];
          const options = () => {
            const counts = new Map();
            const local = new Set();
            for (const l of links) {
              const v = segmentValues(l);
              if (!v || v === placeholderFor(s)) continue;
              counts.set(v, (counts.get(v) ?? 0) + 1);
              if (inChannel(l)) local.add(v);
            }
            let list = [...counts].map(([value, count]) => ({
              value,
              count,
              group: local.has(value) ? 'Used in this channel' : 'Used elsewhere',
            }));
            const iso =
              s.type === 'country' ? ISO.country : s.type === 'language' ? ISO.language : null;
            const extra = s.values?.length ? s.values : iso;
            if (extra)
              list = [
                ...list,
                ...extra
                  .filter((v) => !counts.has(v))
                  .map((value) => ({ value, count: 0, group: 'Not used yet' })),
              ];
            list.sort((a, b) => groupRank(a.group) - groupRank(b.group) || b.count - a.count);
            return list;
          };
          fs.append(
            combobox({
              id: `seg-${s.name}`,
              label,
              placeholder: s.type === 'date' ? 'yyyy_mm' : 'Search or create',
              help: s.help ?? '',
              value: f.segments[s.name] ?? '',
              options,
              slugger: (v) => slugSegment(v),
              onChange: set,
            })
          );
        }
      }
      fs.append(
        h(
          'p',
          { class: 'help' },
          `Pattern: ${campaignPattern(convention)}. Use global for every country, any for any language, and xx for any other segment that doesn't apply. Add the launch month as yyyy_mm.`
        ),
        preview
      );
      updatePreview();
      details.append(fs);
    }
    const ch = findChannel(convention, f.channel);
    for (const field of ['content', 'term']) {
      const label = field === 'content' ? 'Content' : 'Term';
      const help =
        field === 'content'
          ? ch && !ch.content
            ? `${ch.name} has no sub-channel. Leave it empty.`
            : 'The sub-channel, ad group or format, like story or banner_top.'
          : ch?.term?.example
            ? `The creative or keyword, like ${ch.term.example}.`
            : 'The creative or keyword.';
      details.append(
        combobox({
          id: field,
          label,
          placeholder: 'Search or create',
          help,
          value: f[field],
          options: () => {
            const list = usageOptions(links, field, inChannel);
            if (field === 'content' && ch?.content) {
              for (const v of ch.content.values)
                if (!list.some((o) => o.value === v))
                  list.push({ value: v, count: 0, group: 'Allowed in this channel' });
            }
            return list;
          },
          slugger: (v) => slug(v),
          onChange: (v) => ((f[field] = v), updateResult()),
        })
      );
    }
    const dest = h('input', {
      type: 'url',
      id: 'destination',
      value: f.destination,
      'aria-describedby': 'destination-help',
      inputmode: 'url',
    });
    dest.addEventListener('input', () => ((f.destination = dest.value.trim()), updateResult()));
    details.append(
      h(
        'div',
        { class: 'field' },
        h('label', { for: 'destination', class: 'label' }, 'Destination URL'),
        dest,
        h(
          'p',
          { class: 'help', id: 'destination-help' },
          'The page people land on. Tags go on the end, so the page does not change.'
        )
      )
    );
  }

  function drawSourceMedium() {
    const ch = findChannel(convention, f.channel);
    const sources = ch ? channelSources(convention, ch) : convention.sources.map((s) => s.id);
    const box = h('div', {});
    for (const [field, label, list] of [
      ['source', 'Source', sources],
      ['medium', 'Medium', convention.mediums.map((m) => m.id)],
    ]) {
      const input = h('input', {
        type: 'text',
        id: field,
        value: f[field],
        list: `${field}-list`,
        'aria-describedby': `${field}-help`,
        autocomplete: 'off',
      });
      input.addEventListener('input', () => ((f[field] = input.value), updateResult()));
      input.addEventListener(
        'blur',
        () => ((input.value = f[field] = slug(input.value)), updateResult())
      );
      box.append(
        h(
          'div',
          { class: 'field' },
          h('label', { for: field, class: 'label' }, label),
          input,
          h('datalist', { id: `${field}-list` }, ...list.map((v) => h('option', { value: v }))),
          h(
            'p',
            { class: 'help', id: `${field}-help` },
            field === 'source'
              ? 'Filled from the channel. Change it only when the click comes from somewhere else.'
              : 'Filled from the channel. GA4 sorts channels by it.'
          )
        )
      );
    }
    sm.replaceChildren(h('summary', {}, 'Source and medium'), box);
  }

  async function generate() {
    const text = f.describe.trim();
    if (!text) {
      state.status = { kind: 'error', lines: ['Write a few words about the link first.'] };
      drawStatus();
      describe.focus();
      return;
    }
    if (!state.sample) {
      state.status = {
        kind: 'info',
        lines: [
          'Generate needs Claude, which this file can’t reach. Paste this line into Claude and it fills in and checks the fields, or fill them in yourself below.',
        ],
        copy: `/utm:link ${text}`,
      };
      drawStatus();
      return;
    }
    state.status = { kind: 'info', lines: ['Generating…'] };
    drawStatus();
    try {
      const answer = await state.sample.json(generatePrompt(text), { modelTier: 'default' });
      applyGenerated(answer ?? {});
    } catch (e) {
      const lines =
        e?.code === 'rate_limited'
          ? ['Too many requests. Try again in a minute.']
          : ["Couldn't generate it. Fill in the fields yourself."];
      state.status = { kind: 'error', lines };
      drawStatus();
    }
  }

  function applyGenerated(a) {
    const ch = findChannel(convention, a.channel);
    const lines = [];
    const based = a.based_on && allLinks().find((l) => l.id === a.based_on);
    if (!ch) {
      state.status = { kind: 'error', lines: ["Couldn't match it to a channel. Pick one below."] };
      drawStatus();
      return;
    }
    Object.assign(f, {
      channel: ch.id,
      medium: ch.medium,
      source: channelSources(convention, ch).includes(a.source)
        ? a.source
        : (channelSources(convention, ch)[0] ?? ''),
      content: slug(a.content ?? ''),
      term: slug(a.term ?? ''),
      destination:
        a.destination && /^https?:\/\//.test(a.destination) ? a.destination : f.destination,
      description: String(a.description ?? f.describe),
      based_on: based ? based.id : '',
    });
    if (isSimple()) f.campaign = slugSegment(a.campaign ?? '');
    else
      f.segments = Object.fromEntries(
        convention.campaign.segments.map((s) => [
          s.name,
          slugSegment(a.segments?.[s.name] ?? '') || placeholderFor(s),
        ])
      );
    lines.push(
      based
        ? `Started from ${based.description || based.id}.`
        : 'Nothing similar saved yet, so this is new.'
    );
    const result = validate(convention, proposal(), { links: allLinks(), ga4: GA4, iso: ISO });
    lines.push(
      result.new.length ? `New: ${result.new.join(', ')}.` : 'Every value is already in use.'
    );
    if (Number(a.count) > 1)
      lines.push(
        `Filled in the first of ${Number(a.count)}. Use New link from this one for the rest.`
      );
    state.status = { kind: 'info', lines };
    drawChannel();
    drawDetails();
    drawSourceMedium();
    desc.value = f.description;
    drawStatus();
    updateResult();
  }

  drawStatus();
  drawChannel();
  drawDetails();
  drawSourceMedium();
  resultHost = result;
  updateResult();
}

let resultHost = null;

function groupRank(group) {
  return (
    {
      'Used in this channel': 0,
      'Allowed in this channel': 1,
      'Used elsewhere': 2,
      'Not used yet': 3,
    }[group] ?? 4
  );
}

function countBy(links, field) {
  const counts = new Map();
  for (const l of links) if (l[field]) counts.set(l[field], (counts.get(l[field]) ?? 0) + 1);
  return counts;
}

/** Saved values of a field: this channel's first, then the rest, by use. */
function usageOptions(links, field, inChannel) {
  const counts = countBy(links, field);
  const local = new Set(
    links
      .filter(inChannel)
      .map((l) => l[field])
      .filter(Boolean)
  );
  return [...counts]
    .map(([value, count]) => ({
      value,
      count,
      group: local.has(value) ? 'Used in this channel' : 'Used elsewhere',
    }))
    .sort((a, b) => groupRank(a.group) - groupRank(b.group) || b.count - a.count);
}

function generatePrompt(description) {
  const links = allLinks()
    .filter((l) => l.status !== 'archived')
    .slice(-150)
    .map(({ id, description: d, channel, source, campaign, content, term, destination }) => ({
      id,
      description: d,
      channel,
      source,
      campaign,
      content,
      term,
      destination,
    }));
  const shape = isSimple()
    ? '"campaign": string'
    : `"segments": { ${convention.campaign.segments.map((s) => `"${s.name}": string`).join(', ')} }`;
  return [
    'You map a plain-language description of a marketing link to the fields of a UTM naming convention. You only map: code checks every value afterwards.',
    'Rules:',
    '- Start from the closest saved link and reuse its channel, campaign and content when they fit. Invent a value only when nothing saved fits.',
    '- channel must be one of the convention channel ids. source must be one the channel allows.',
    '- Values are lowercase with words joined by _. A campaign segment that does not apply is "global" for country, "any" for language, and "xx" otherwise. Dates are the launch month as yyyy_mm.',
    '- Never put the source, medium or channel in the campaign name.',
    '- If the description implies several links (one per network or per creative), fill the first and set count to how many.',
    `Answer with JSON only: { "channel": string, "source": string, ${shape}, "content": string, "term": string, "destination": string or null, "description": string, "based_on": saved link id or null, "count": number }`,
    `Convention: ${JSON.stringify({ campaign: convention.campaign, channels: convention.channels, default_destination: convention.default_destination })}`,
    `Saved links: ${JSON.stringify(links)}`,
    `Description: ${description}`,
  ].join('\n');
}

// ---------------------------------------------------------------- result card

function updateResult() {
  const host = resultHost;
  if (!host || !host.isConnected || !state.form) return;
  const f = state.form;
  const card = h('div', { class: 'card' }, h('h2', {}, 'Your trackable link'));
  if (state.saved) {
    card.append(
      h('div', { class: 'status success', role: 'status' }, state.saved.message),
      h(
        'div',
        { class: 'url-box' },
        h('span', { class: 'mono' }, state.saved.link.url),
        copyButton(state.saved.link.url, 'Copy URL')
      ),
      h(
        'div',
        { class: 'card-actions' },
        h(
          'button',
          {
            type: 'button',
            class: 'button primary',
            onclick: () => startFrom(state.saved.link, 'next'),
          },
          'New link from this one'
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'button',
            onclick: () => (
              (state.form = emptyForm()),
              (state.saved = null),
              (state.status = null),
              render()
            ),
          },
          'New link from scratch'
        )
      )
    );
    host.replaceChildren(card);
    return;
  }
  if (!f.channel) {
    card.append(
      h('p', { class: 'muted' }, 'Pick a channel to start. The fields to copy show up here.')
    );
    host.replaceChildren(card);
    return;
  }
  const links = allLinks().filter((l) => l.id !== state.editing);
  const result = validate(convention, proposal(), { links, ga4: GA4, iso: ISO });
  const v = result.values;
  if (result.url) {
    card.append(
      h(
        'div',
        { class: 'url-box' },
        h('span', { class: 'mono' }, result.url),
        copyButton(result.url, 'Copy URL')
      )
    );
  }
  const body = h('tbody', {});
  for (const [key, field] of [
    ['utm_source', 'source'],
    ['utm_medium', 'medium'],
    ['utm_campaign', 'campaign'],
    ['utm_content', 'content'],
    ['utm_term', 'term'],
  ]) {
    const value = v[field];
    body.append(
      h(
        'tr',
        {},
        h('th', { scope: 'row', class: 'mono' }, key),
        h(
          'td',
          {},
          h('span', { class: 'mono' }, value || 'none'),
          result.new.includes(field) && value ? h('span', { class: 'badge' }, 'new') : null
        ),
        h('td', { class: 'actions' }, value ? copyButton(value, `Copy ${key}`) : null)
      )
    );
  }
  card.append(
    h(
      'div',
      { class: 'table-wrap' },
      h('table', {}, h('caption', { class: 'visually-hidden' }, 'Fields'), body)
    )
  );
  if (result.ga4) {
    card.append(
      h('p', { class: 'ga4' }, 'Lands in GA4 as ', h('strong', {}, result.ga4.channel), '.')
    );
  }
  const ch = findChannel(convention, f.channel);
  const template = platformTemplate(ch, v, PLATFORMS);
  if (template) {
    card.append(
      h(
        'details',
        { class: 'template disclosure' },
        h('summary', {}, `${template.platform} tracking template`),
        h(
          'p',
          { class: 'help' },
          `Paste it in ${template.where}. The platform fills the macros per ad.`
        ),
        h(
          'div',
          { class: 'url-box' },
          h('span', { class: 'mono' }, template.template),
          copyButton(template.template, 'Copy template')
        ),
        ...template.notes.map((n) => h('p', { class: 'caption muted' }, n))
      )
    );
  }
  const messages = h('ul', { class: 'messages', 'aria-live': 'polite' });
  for (const e of result.errors) messages.append(h('li', { class: 'error' }, e.message));
  for (const w of result.warnings)
    messages.append(h('li', { class: 'warning' }, w.message.replace(/^ga4: /, 'GA4: ')));
  if (result.errors.length || result.warnings.length) card.append(messages);

  const save = h(
    'button',
    { type: 'button', class: 'button primary', disabled: !result.ok },
    state.editing ? 'Save changes' : 'Save link'
  );
  save.addEventListener('click', async () => {
    if (!result.ok) return;
    const all = allLinks();
    const existing = state.editing ? all.find((l) => l.id === state.editing) : null;
    let id = existing?.id ?? nextId(all, convention.utm_id?.prefix ?? 'lnk_');
    const final = convention.utm_id?.enabled
      ? validate(convention, { ...proposal(), utm_id: id }, { links, ga4: GA4, iso: ISO })
      : result;
    const link = {
      id,
      created: existing?.created ?? today(),
      status: existing?.status ?? 'active',
      description: f.description.replace(/[\r\n]+/g, ' ').trim(),
      channel: f.channel,
      source: final.values.source,
      medium: final.values.medium,
      campaign: final.values.campaign,
      content: final.values.content,
      term: final.values.term,
      destination: final.values.destination,
      url: final.url,
      based_on: f.based_on ?? '',
    };
    save.disabled = true;
    try {
      const message = await persist(link);
      state.saved = { link, message };
      state.editing = null;
      announce(message);
    } catch {
      state.saved = null;
      announce('Could not save the link. Try again.');
      save.disabled = false;
    }
    updateResult();
  });
  const clear = h(
    'button',
    {
      type: 'button',
      class: 'button',
      onclick: () => ((state.form = emptyForm()), (state.status = null), render()),
    },
    'Clear'
  );
  card.append(h('div', { class: 'card-actions' }, save, clear));
  host.replaceChildren(card);
}

// ---------------------------------------------------------------- combobox

let comboCount = 0;

/**
 * An editable combobox with a listbox popup (WAI-ARIA APG pattern). Typing filters; arrows move;
 * Enter picks the active option or creates the typed value, slugged; Escape closes, then clears.
 */
function combobox({
  id,
  label,
  placeholder,
  help,
  value,
  options,
  onChange,
  create = true,
  slugger = (v) => v,
  display = (v) => v,
}) {
  const listId = `${id}-list-${++comboCount}`;
  const helpId = `${id}-help`;
  const input = h('input', {
    type: 'text',
    id,
    role: 'combobox',
    'aria-autocomplete': 'list',
    'aria-expanded': 'false',
    'aria-controls': listId,
    'aria-describedby': help ? helpId : null,
    placeholder,
    autocomplete: 'off',
    value: value ? display(value) : '',
  });
  const list = h('ul', { role: 'listbox', id: listId, 'aria-label': label, hidden: true });
  let items = [];
  let active = -1;
  let current = value;

  const close = () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  };
  const commit = (v) => {
    current = v;
    input.value = v ? display(v) : '';
    close();
    onChange(v);
  };
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const all = options();
    const filtered = all.filter(
      (o) =>
        !q ||
        o.value.toLowerCase().includes(q) ||
        (o.label ?? '').toLowerCase().includes(q) ||
        display(o.value).toLowerCase() === q
    );
    items = filtered.slice(0, 80);
    const typed = slugger(input.value);
    if (create && typed && !all.some((o) => o.value === typed))
      items = [{ value: typed, create: true }, ...items];
    list.replaceChildren();
    let lastGroup = null;
    items.forEach((o, i) => {
      if (o.group && o.group !== lastGroup && !o.create) {
        list.append(h('li', { role: 'presentation', class: 'group' }, o.group));
        lastGroup = o.group;
      }
      const opt = h(
        'li',
        { role: 'option', id: `${listId}-${i}`, 'aria-selected': String(i === active) },
        h('span', {}, o.create ? `Create “${o.value}”` : (o.label ?? o.value)),
        o.create
          ? h('span', { class: 'badge' }, 'new')
          : h('span', { class: 'count', 'aria-label': `${o.count} links` }, String(o.count ?? 0))
      );
      opt.addEventListener('mousedown', (e) => e.preventDefault());
      opt.addEventListener('click', () => commit(o.value));
      list.append(opt);
    });
    if (!items.length)
      list.append(
        h(
          'li',
          { role: 'presentation', class: 'group' },
          create ? 'Type to create a value' : 'No match'
        )
      );
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (active >= 0 && items[active]) {
      input.setAttribute('aria-activedescendant', `${listId}-${active}`);
      document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  };

  input.addEventListener('input', () => {
    active = -1;
    draw();
  });
  input.addEventListener('focus', () => draw());
  input.addEventListener('click', () => draw());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (list.hidden) draw();
      active = Math.min(items.length - 1, active + 1);
      draw();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      active = Math.max(0, active - 1);
      draw();
    } else if (e.key === 'Enter') {
      if (list.hidden) return;
      e.preventDefault();
      if (active >= 0 && items[active]) commit(items[active].value);
      else if (create && slugger(input.value)) commit(slugger(input.value));
      else if (items.length === 1) commit(items[0].value);
    } else if (e.key === 'Escape') {
      if (!list.hidden) close();
      else {
        input.value = '';
        commit('');
      }
    } else if (e.key === 'Tab') close();
  });
  input.addEventListener('blur', () => {
    close();
    const typed = input.value.trim();
    if (!typed) {
      if (current) commit('');
      return;
    }
    if (current && typed === display(current)) return;
    const match = options().find(
      (o) => o.value === typed || display(o.value).toLowerCase() === typed.toLowerCase()
    );
    if (match) commit(match.value);
    else if (create) commit(slugger(typed));
    else input.value = current ? display(current) : '';
  });

  return h(
    'div',
    { class: 'field' },
    h('label', { for: id, class: 'label' }, label),
    h('div', { class: 'combo' }, input, list),
    help ? h('p', { class: 'help', id: helpId }, help) : null
  );
}

// ---------------------------------------------------------------- reference pages

function channelsPage(main) {
  main.append(
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        {},
        h('h1', {}, 'Channels'),
        h(
          'p',
          { class: 'lede muted reading' },
          'Every channel the team tags, with the source and medium it always uses. A new channel is added to the convention first.'
        )
      )
    )
  );
  for (const g of convention.channels) {
    const section = h(
      'section',
      { class: 'ref-group' },
      h('header', {}, h('h2', {}, g.name), g.note ? h('p', { class: 'muted' }, g.note) : null)
    );
    for (const c of g.channels) {
      const sources = channelSources(convention, c);
      section.append(
        h(
          'div',
          { class: 'channel-row' },
          h('div', {}, c.name),
          h(
            'div',
            { class: 'mono' },
            `${sources.length ? sources.join(' | ') : 'any listed source'} / ${c.medium}`
          ),
          c.content
            ? h(
                'div',
                { class: 'mono' },
                c.content.values.length
                  ? c.content.values.join(', ') + (c.content.open ? ', …' : '')
                  : 'any value'
              )
            : h('div', { class: 'muted' }, 'no sub-channel'),
          c.term?.note || c.term?.example || c.note
            ? h(
                'p',
                { class: 'caption muted' },
                [
                  c.term?.example ? `Term like ${c.term.example}` : '',
                  c.term?.note ?? '',
                  c.note ?? '',
                ]
                  .filter(Boolean)
                  .join('. ')
              )
            : null
        )
      );
    }
    main.append(section);
  }
}

function namingPage(main) {
  const example = convention.campaign.example ?? assembleCampaign({}, convention);
  main.append(
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        {},
        h('h1', {}, 'Naming'),
        h(
          'p',
          { class: 'lede muted reading' },
          'One pattern for every campaign name, so reports can be filtered by each part.'
        )
      )
    ),
    h('h2', {}, 'Pattern'),
    h('p', { class: 'preview', style: 'margin-top:12px' }, campaignPattern(convention)),
    h(
      'p',
      { class: 'muted', style: 'margin-top:8px' },
      'For example ',
      h('code', {}, example),
      '.'
    ),
    h(
      'ul',
      { class: 'rules' },
      h('li', {}, 'Segments are joined by -, and words inside a segment by _.'),
      h('li', {}, 'Lowercase letters, numbers and _ only. Accents are removed.'),
      h(
        'li',
        {},
        'A segment that does not apply is global for country, any for language and xx otherwise, so every name has the same number of segments.'
      ),
      h('li', {}, 'Dates are the launch month, yyyy_mm.'),
      h(
        'li',
        {},
        'No source, medium or channel in the name. GA4 reads the channel from source and medium.'
      ),
      h('li', {}, `New values: ${convention.approver}.`)
    ),
    h('h2', { style: 'margin-top:32px' }, 'Good and bad examples')
  );
  const rows = namingExamples(example);
  const body = h('tbody', {});
  for (const [name, verdict, why] of rows)
    body.append(
      h('tr', {}, h('td', { class: 'mono' }, name), h('td', {}, verdict), h('td', {}, why))
    );
  main.append(
    h(
      'div',
      { class: 'table-wrap', style: 'margin-top:12px' },
      h(
        'table',
        {},
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            h('th', { scope: 'col' }, 'Name'),
            h('th', { scope: 'col' }, 'Verdict'),
            h('th', { scope: 'col' }, 'Why')
          )
        ),
        body
      )
    )
  );
}

/** Good and bad examples, made from the convention's own example so they are always true. */
function namingExamples(example) {
  const parts = example.split('-');
  const rows = [[example, 'Good', 'Follows the pattern.']];
  rows.push([
    example.toUpperCase(),
    'Bad',
    'Uppercase. Reports would split it from the lowercase name.',
  ]);
  rows.push([example.replace(/_/g, ' '), 'Bad', 'Spaces. Words inside a segment are joined by _.']);
  if (parts.length > 1)
    rows.push([
      parts.slice(1).join('-'),
      'Bad',
      'A segment is missing. Use global, any or xx instead of leaving it out.',
    ]);
  rows.push([
    `${parts[0]}_instagram${parts.length > 1 ? `-${parts.slice(1).join('-')}` : ''}`,
    'Bad',
    'The channel is in the name. GA4 already has it from source and medium.',
  ]);
  const date = parts.findIndex((p) => /^\d{4}_\d{2}$/.test(p.split(':').pop()));
  if (date >= 0) {
    const [y, m] = parts[date].split(':').pop().split('_');
    const bad = [...parts];
    bad[date] = parts[date].replace(`${y}_${m}`, `${m}_${y}`);
    rows.push([bad.join('-'), 'Bad', 'The date is month first. Write yyyy_mm, the launch month.']);
  }
  return rows;
}

function fieldsPage(main) {
  const fields = convention.fields ?? {};
  const defaults = {
    utm_source: 'Where the click came from: google, facebook, newsletter',
    utm_medium: 'The type of traffic, from a closed list. GA4 sorts channels by it.',
    utm_campaign: 'The campaign name, built from the pattern',
    utm_content: 'Sub-channel, ad group or format: story, banner_top',
    utm_term: 'Creative or keyword',
    utm_id: convention.utm_id?.enabled ? 'A short stable ID per saved link' : 'Off',
  };
  const body = h('tbody', {});
  for (const key of UTM_KEYS)
    body.append(
      h(
        'tr',
        {},
        h('th', { scope: 'row', class: 'mono' }, key),
        h('td', {}, fields[key] ?? defaults[key])
      )
    );
  const never = [
    ['Organic search', 'Organic Search'],
    ['AI assistants, such as chat answers that link to you', 'AI Assistant'],
    ['Organic social: posts other people share', 'Organic Social'],
    ['Other referrals: links on sites you didn’t place', 'Referral'],
    ['Direct: typed or bookmarked', 'Direct'],
    ['Links between your own pages', 'The visit keeps its real source'],
  ];
  const body2 = h('tbody', {});
  for (const [what, ga4] of never) body2.append(h('tr', {}, h('td', {}, what), h('td', {}, ga4)));
  main.append(
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        {},
        h('h1', {}, 'Field mapping'),
        h(
          'p',
          { class: 'lede muted reading' },
          'What each tracking field holds, and the traffic that GA4 measures without any tag.'
        )
      )
    ),
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h(
          'thead',
          {},
          h('tr', {}, h('th', { scope: 'col' }, 'Field'), h('th', { scope: 'col' }, 'Holds'))
        ),
        body
      )
    ),
    h('h2', { style: 'margin-top:32px' }, 'Never tag by hand'),
    h(
      'p',
      { class: 'muted reading', style: 'margin:8px 0 12px' },
      'GA4 already knows where these visits came from. A tag would overwrite it.'
    ),
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            h('th', { scope: 'col' }, 'Traffic'),
            h('th', { scope: 'col' }, 'What GA4 shows')
          )
        ),
        body2
      )
    )
  );
}

// ---------------------------------------------------------------- start

window.addEventListener('hashchange', () => {
  const r = route();
  const key = `${r.page}/${r.id ?? ''}`;
  if (
    key !== lastRoute &&
    (r.page === 'new' || r.page === 'edit') &&
    !lastRoute.startsWith('new') &&
    !lastRoute.startsWith('edit')
  )
    state.saved = null;
  lastRoute = key;
  render();
  document.getElementById('main')?.focus({ preventScroll: true });
  window.scrollTo(0, 0);
});
lastRoute = `${route().page}/${route().id ?? ''}`;
if (DATA.prefill && !location.hash) location.hash = '#/new';
render();
connect();
