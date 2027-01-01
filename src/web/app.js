(() => {
  const data = window.__DATA__;
  const eventsByDay = data.eventsByDay;
  const recordingsByMatch = data.recordingsByMatch;
  const filters = data.filters;

  const getBelgradeDate = (dateObj = new Date()) => {
    const options = {
      timeZone: 'Europe/Belgrade',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    };
    const parts = new Intl.DateTimeFormat('sr-Latn-RS', options).formatToParts(
      dateObj
    );
    const p = {};
    for (const part of parts) {
      p[part.type] = part.value;
    }
    return {
      dateStr: `${p.year}-${p.month}-${p.day}`,
      hour: parseInt(p.hour, 10),
      minute: parseInt(p.minute, 10),
    };
  };

  const todayStr = getBelgradeDate().dateStr;

  // The date list and "today" are computed once from the load date. If the
  // tab comes back after midnight, reload to get the new day and schedule.
  document.addEventListener('visibilitychange', () => {
    if (
      document.visibilityState === 'visible' &&
      getBelgradeDate().dateStr !== todayStr
    ) {
      location.reload();
    }
  });

  const availableDates = Object.keys(eventsByDay).toSorted();
  let maxDateStr =
    availableDates.length > 0
      ? availableDates[availableDates.length - 1]
      : todayStr;
  if (maxDateStr < todayStr) {
    maxDateStr = todayStr;
  }

  const dateList = [];
  const todayObj = new Date(`${todayStr}T00:00:00Z`);
  const startObj = new Date(todayObj);
  startObj.setUTCDate(startObj.getUTCDate() - 2);

  const endObj = new Date(`${maxDateStr}T00:00:00Z`);

  for (
    let d = new Date(startObj);
    d <= endObj;
    d.setUTCDate(d.getUTCDate() + 1)
  ) {
    const dStr = d.toISOString().split('T')[0];
    dateList.push(dStr);
  }

  let currentDate = todayStr;
  if (!dateList.includes(currentDate)) {
    currentDate = dateList[0];
  }

  // Match stored sport and league names to the current ones case-insensitively.
  // Stored data can come from an imported file, so names like "__proto__" or
  // "constructor" must stay plain keys: build prototype-less objects and only
  // look at own properties.
  const migrateFilters = (stored) => {
    const migratedFilters = Object.create(null);
    for (const sport in stored) {
      const sportLower = sport.toLowerCase();
      const migratedSportKey =
        Object.keys(filters).find((k) => k.toLowerCase() === sportLower) ||
        sport;
      if (!migratedFilters[migratedSportKey]) {
        migratedFilters[migratedSportKey] = {
          all: stored[sport].all,
          leagues: Object.create(null),
        };
      } else {
        migratedFilters[migratedSportKey].all =
          migratedFilters[migratedSportKey].all || stored[sport].all;
      }
      const knownLeagues = Object.hasOwn(filters, migratedSportKey)
        ? filters[migratedSportKey]
        : [];
      for (const league in stored[sport].leagues) {
        const leagueLower = league.toLowerCase();
        const migratedLeagueKey =
          knownLeagues.find((k) => k.toLowerCase() === leagueLower) || league;
        migratedFilters[migratedSportKey].leagues[migratedLeagueKey] =
          stored[sport].leagues[league];
      }
    }
    return migratedFilters;
  };

  let savedFilters = migrateFilters(
    JSON.parse(localStorage.getItem('tvFilters')) ?? {}
  );

  let savedFavorites = JSON.parse(localStorage.getItem('tvFavorites')) ?? [];

  const initialFavCount = savedFavorites.length;
  savedFavorites = savedFavorites.filter((key) => {
    const keyDate = key.substring(0, 10);
    return keyDate >= dateList[0];
  });
  if (savedFavorites.length !== initialFavCount) {
    localStorage.setItem('tvFavorites', JSON.stringify(savedFavorites));
  }

  let tvFilterMemoryRaw = JSON.parse(localStorage.getItem('tvFilterMemory'));
  let tvFilterMemory = null;
  if (tvFilterMemoryRaw) {
    tvFilterMemory = {};
    for (const key in tvFilterMemoryRaw) {
      if (key.startsWith('s:')) {
        const sport = key.substring(2);
        const sportLower = sport.toLowerCase();
        const migratedSportKey =
          Object.keys(filters).find((k) => k.toLowerCase() === sportLower) ||
          sport;
        tvFilterMemory[`s:${migratedSportKey}`] = tvFilterMemoryRaw[key];
      } else if (key.startsWith('l:')) {
        const parts = key.substring(2).split('|');
        if (parts.length === 2) {
          const sport = parts[0];
          const league = parts[1];
          const sportLower = sport.toLowerCase();
          const leagueLower = league.toLowerCase();
          const migratedSportKey =
            Object.keys(filters).find((k) => k.toLowerCase() === sportLower) ||
            sport;
          const migratedLeagueKey =
            (filters[migratedSportKey] || []).find(
              (k) => k.toLowerCase() === leagueLower
            ) || league;
          tvFilterMemory[`l:${migratedSportKey}|${migratedLeagueKey}`] =
            tvFilterMemoryRaw[key];
        } else {
          tvFilterMemory[key] = tvFilterMemoryRaw[key];
        }
      } else {
        tvFilterMemory[key] = tvFilterMemoryRaw[key];
      }
    }
  }
  let filterMemoryChanged = false;

  if (!tvFilterMemory) {
    tvFilterMemory = {};
    for (const sport in filters) {
      tvFilterMemory[`s:${sport}`] = { state: 'known' };
      for (const league of filters[sport]) {
        tvFilterMemory[`l:${sport}|${league}`] = { state: 'known' };
      }
    }
    filterMemoryChanged = true;
  } else {
    const now = Date.now();
    for (const key in tvFilterMemory) {
      if (
        tvFilterMemory[key].state === 'seen' &&
        now > tvFilterMemory[key].expiresAt
      ) {
        tvFilterMemory[key].state = 'known';
        delete tvFilterMemory[key].expiresAt;
        filterMemoryChanged = true;
      }
    }

    let hasNewBatch = false;

    for (const sport in filters) {
      if (!tvFilterMemory[`s:${sport}`]) {
        tvFilterMemory[`s:${sport}`] = { state: 'unseen' };
        filterMemoryChanged = true;
        hasNewBatch = true;
      }
      for (const league of filters[sport]) {
        if (!tvFilterMemory[`l:${sport}|${league}`]) {
          tvFilterMemory[`l:${sport}|${league}`] = { state: 'unseen' };
          filterMemoryChanged = true;
          hasNewBatch = true;
        }
      }
    }

    if (hasNewBatch) {
      for (const key in tvFilterMemory) {
        if (tvFilterMemory[key].state === 'seen') {
          tvFilterMemory[key].state = 'known';
          delete tvFilterMemory[key].expiresAt;
          filterMemoryChanged = true;
        }
      }
    }
  }

  if (filterMemoryChanged) {
    localStorage.setItem('tvFilterMemory', JSON.stringify(tvFilterMemory));
  }

  const toggleFavorite = (matchKey) => {
    const idx = savedFavorites.indexOf(matchKey);
    if (idx > -1) {
      savedFavorites.splice(idx, 1);
    } else {
      savedFavorites.push(matchKey);
    }
    localStorage.setItem('tvFavorites', JSON.stringify(savedFavorites));
    renderTimeline();
  };

  // Give sports and leagues that are not in the saved filters a value.
  const fillMissingFilters = () => {
    for (const sport in filters) {
      if (!savedFilters[sport]) {
        savedFilters[sport] = { all: true, leagues: {} };
        for (const league of filters[sport]) {
          savedFilters[sport].leagues[league] = true;
        }
      } else {
        const existingVals = Object.values(savedFilters[sport].leagues);
        const anyOn =
          existingVals.length > 0
            ? existingVals.some((v) => v)
            : savedFilters[sport].all;

        for (const league of filters[sport]) {
          if (savedFilters[sport].leagues[league] === undefined) {
            savedFilters[sport].leagues[league] = anyOn;
          }
        }
      }
    }
  };
  fillMissingFilters();

  const saveFilters = () => {
    localStorage.setItem('tvFilters', JSON.stringify(savedFilters));
  };

  const currentSportsLower = Object.keys(filters).map((s) => s.toLowerCase());

  // Well-formed, and names at least one current sport: an empty or unrelated
  // file would otherwise just reset every filter to its default.
  const isValidFilters = (value) =>
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).some((s) =>
      currentSportsLower.includes(s.toLowerCase())
    ) &&
    Object.values(value).every(
      (sport) =>
        typeof sport === 'object' &&
        sport !== null &&
        typeof sport.all === 'boolean' &&
        typeof sport.leagues === 'object' &&
        sport.leagues !== null &&
        !Array.isArray(sport.leagues) &&
        Object.values(sport.leagues).every((v) => typeof v === 'boolean')
    );

  const downloadFile = (file) => {
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.click();
    // Some browsers (Safari) fetch the URL after click() returns, so revoking
    // it right away can cancel the download.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const isInstalledApp = () =>
    window.matchMedia('(display-mode: standalone)').matches ||
    navigator.standalone === true;

  const exportFilters = async () => {
    const json = JSON.stringify({ tvFilters: savedFilters }, null, 2);
    const file = new File([json], `arena-filteri-${todayStr}.json`, {
      type: 'application/json',
    });
    // An app added to the iOS home screen can't download a blob (it opens a
    // preview with no way back), so use the share sheet there instead.
    if (isInstalledApp() && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (e) {
        if (e.name === 'AbortError') {
          return;
        }
      }
    }
    downloadFile(file);
  };

  const importFilters = async (file) => {
    let imported;
    try {
      imported = JSON.parse(await file.text())?.tvFilters;
    } catch {
      imported = null;
    }
    if (!isValidFilters(imported)) {
      alert('Fajl ne sadrži ispravne filtere.');
      return;
    }
    if (!confirm('Zameniti trenutne filtere filterima iz fajla?')) {
      return;
    }
    const previousFilters = savedFilters;
    try {
      savedFilters = migrateFilters(imported);
      fillMissingFilters();
      saveFilters();
    } catch {
      savedFilters = previousFilters;
      alert('Uvoz filtera nije uspeo.');
      return;
    }
    renderFilters();
    renderTimeline();
  };

  // The initial theme is picked by the inline script in <head>.
  let isDark = document.documentElement.classList.contains('dark');
  const applyTheme = () => {
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  };
  applyTheme();

  // Follow live system theme changes until the user picks a theme.
  window
    .matchMedia('(prefers-color-scheme: dark)')
    .addEventListener('change', (e) => {
      if (localStorage.getItem('theme')) {
        return;
      }
      isDark = e.matches;
      applyTheme();
      const themeBtn = document.getElementById('theme-btn');
      if (themeBtn) {
        themeBtn.textContent = isDark ? '☀️' : '🌘';
      }
    });

  const toggleTheme = () => {
    isDark = !isDark;
    localStorage.setItem('theme', isDark ? 'dark' : 'light');
    applyTheme();
  };

  const getChannelLogo = (channel) => {
    const norm = channel.toLowerCase();
    let file = null;

    if (norm.startsWith('arena premium ')) {
      const num = norm.replace('arena premium ', '');
      file = `a${num}p.png`;
    } else if (norm.startsWith('arena sport ')) {
      const num = norm.replace('arena sport ', '');
      file = `a${num}.png`;
    } else if (norm === 'arena tenis') {
      file = 'tenis.png';
    } else if (norm === 'adrenalin') {
      file = 'adrenalin.png';
    } else if (norm === 'arena 1x2') {
      file = '1x2.png';
    }

    return file ? `logos/${file}` : null;
  };

  const renderApp = () => {
    let newLeaguesCount = 0;
    for (const sport in filters) {
      for (const league of filters[sport]) {
        if (tvFilterMemory[`l:${sport}|${league}`]?.state === 'unseen') {
          newLeaguesCount++;
        }
      }
    }

    const app = document.getElementById('app');
    app.innerHTML = `
      <header class="header">
        <button id="menu-btn" class="icon-btn ${
          newLeaguesCount > 0 ? 'has-new' : ''
        }" ${
          newLeaguesCount > 0 ? `data-new-count="${newLeaguesCount}"` : ''
        } aria-label="Meni">☰</button>
        <h1 id="header-title">Arena sport TV raspored</h1>
        <button id="theme-btn" class="icon-btn" aria-label="Tema">${isDark ? '☀️' : '🌘'}</button>
      </header>
      
      <div id="drawer" class="drawer">
        <div class="drawer-header">
          <h2>Filteri</h2>
          <button id="close-drawer" class="icon-btn">✕</button>
        </div>
        <div class="drawer-actions">
          <button id="filter-all">Sve</button>
          <button id="filter-none">Ništa</button>
        </div>
        <div class="drawer-content" id="filter-list"></div>
        <div class="drawer-footer">
          <button id="filter-export" type="button">Izvezi</button>
          ·
          <button id="filter-import" type="button">Uvezi</button>
          <input id="filter-import-file" type="file" accept=".json,application/json" hidden>
        </div>
      </div>
      <div id="drawer-overlay" class="drawer-overlay"></div>

      <main class="main-content">
        <div class="date-selector-wrapper">
          <div class="date-selector">
            <button id="prev-day" class="icon-btn">◀</button>
            <div class="date-display">
              <span id="current-date-display" style="cursor: default;"></span>
            </div>
            <button id="next-day" class="icon-btn">▶</button>
          </div>
          <div class="today-container">
            <div id="go-today" class="go-today">Danas</div>
          </div>
        </div>
        
        <div id="timeline" class="timeline"></div>
      </main>
    `;

    document.getElementById('menu-btn').addEventListener('click', () => {
      let triggeredSeen = false;
      const now = Date.now();
      for (const sport in filters) {
        if (tvFilterMemory[`s:${sport}`]?.state === 'unseen') {
          tvFilterMemory[`s:${sport}`] = {
            state: 'seen',
            expiresAt: now + 24 * 60 * 60 * 1000,
          };
          triggeredSeen = true;
        }
        for (const league of filters[sport]) {
          if (tvFilterMemory[`l:${sport}|${league}`]?.state === 'unseen') {
            tvFilterMemory[`l:${sport}|${league}`] = {
              state: 'seen',
              expiresAt: now + 24 * 60 * 60 * 1000,
            };
            triggeredSeen = true;
          }
        }
      }

      if (triggeredSeen) {
        localStorage.setItem('tvFilterMemory', JSON.stringify(tvFilterMemory));
        renderFilters(); // Re-render filters to show dots
      }

      document.getElementById('menu-btn').classList.remove('has-new');
      document.getElementById('drawer').classList.add('open');
      document.getElementById('drawer-overlay').classList.add('open');
    });

    document
      .getElementById('close-drawer')
      .addEventListener('click', closeDrawer);
    document
      .getElementById('drawer-overlay')
      .addEventListener('click', closeDrawer);
    document.getElementById('theme-btn').addEventListener('click', (e) => {
      toggleTheme();
      e.currentTarget.textContent = isDark ? '☀️' : '🌘';
    });

    document
      .getElementById('prev-day')
      .addEventListener('click', () => changeDay(-1, false));
    document
      .getElementById('next-day')
      .addEventListener('click', () => changeDay(1, false));

    document.getElementById('go-today').addEventListener('click', () => {
      if (dateList.includes(todayStr) && currentDate !== todayStr) {
        currentDate = todayStr;
        updateDateDisplay();
        renderFilters();
        renderTimeline();
        setTimeout(scrollToCurrentTime, 100);
      } else if (currentDate === todayStr) {
        scrollToCurrentTime();
      }
    });

    let touchStartX = 0;
    let touchStartY = 0;
    let touchEndX = 0;
    let touchEndY = 0;

    document.addEventListener(
      'touchstart',
      (e) => {
        if (document.getElementById('drawer').classList.contains('open')) {
          return;
        }
        if (e.target.closest('.drawer') || e.target.closest('.header')) {
          return;
        }
        touchStartX = e.changedTouches[0].screenX;
        touchStartY = e.changedTouches[0].screenY;
      },
      { passive: true }
    );

    document.addEventListener(
      'touchend',
      (e) => {
        if (document.getElementById('drawer').classList.contains('open')) {
          return;
        }
        if (e.target.closest('.drawer') || e.target.closest('.header')) {
          return;
        }
        touchEndX = e.changedTouches[0].screenX;
        touchEndY = e.changedTouches[0].screenY;
        handleSwipe();
      },
      { passive: true }
    );

    const handleSwipe = () => {
      const diffX = touchStartX - touchEndX;
      const diffY = touchStartY - touchEndY;

      if (Math.abs(diffX) > Math.abs(diffY) && Math.abs(diffX) > 50) {
        if (diffX > 0) {
          changeDay(1, true);
        } else {
          changeDay(-1, true);
        }
      }
    };

    document.getElementById('filter-all').addEventListener('click', () => {
      for (const sport in filters) {
        savedFilters[sport].all = true;
        for (const league of filters[sport]) {
          savedFilters[sport].leagues[league] = true;
        }
      }
      saveFilters();
      renderFilters();
      renderTimeline();
    });

    document.getElementById('filter-none').addEventListener('click', () => {
      for (const sport in filters) {
        savedFilters[sport].all = false;
        for (const league of filters[sport]) {
          savedFilters[sport].leagues[league] = false;
        }
      }
      saveFilters();
      renderFilters();
      renderTimeline();
    });

    document
      .getElementById('filter-export')
      .addEventListener('click', exportFilters);

    const importInput = document.getElementById('filter-import-file');
    document
      .getElementById('filter-import')
      .addEventListener('click', () => importInput.click());
    importInput.addEventListener('change', async () => {
      const file = importInput.files[0];
      // Clear it so picking the same file again still fires "change".
      importInput.value = '';
      if (file) {
        await importFilters(file);
      }
    });

    renderFilters();
    updateDateDisplay();
    renderTimeline();

    if (currentDate === todayStr) {
      setTimeout(scrollToCurrentTime, 100);
    }

    const dateSelectorWrapper = document.querySelector(
      '.date-selector-wrapper'
    );
    const headerTitle = document.getElementById('header-title');

    if (dateSelectorWrapper && headerTitle) {
      const observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          isDateSelectorVisible =
            entry.isIntersecting || entry.boundingClientRect.top > 0;

          if (!isDateSelectorVisible) {
            headerTitle.textContent = formatDate(currentDate);
          } else {
            headerTitle.textContent = 'Arena sport TV raspored';
          }
        },
        {
          root: null,
          threshold: 0,
          rootMargin: '-70px 0px 0px 0px',
        }
      );
      observer.observe(dateSelectorWrapper);
    }
  };

  let isDateSelectorVisible = true;

  const closeDrawer = () => {
    document.getElementById('drawer').classList.remove('open');
    document.getElementById('drawer-overlay').classList.remove('open');
  };

  let isAnimating = false;

  const changeDay = (delta, animate = false) => {
    if (isAnimating) {
      return;
    }
    const idx = dateList.indexOf(currentDate);
    if (idx !== -1) {
      const newIdx = idx + delta;
      if (newIdx >= 0 && newIdx < dateList.length) {
        if (!animate) {
          currentDate = dateList[newIdx];
          updateDateDisplay();
          renderFilters();
          renderTimeline();
          if (currentDate === todayStr) {
            setTimeout(scrollToCurrentTime, 10);
          } else {
            window.scrollTo({ top: 0 });
          }
          return;
        }

        isAnimating = true;
        const mainContent = document.querySelector('.main-content');

        const outClass =
          delta > 0 ? 'anim-slide-out-left' : 'anim-slide-out-right';
        const inClass =
          delta > 0 ? 'anim-slide-in-right' : 'anim-slide-in-left';

        mainContent.classList.add(outClass);

        setTimeout(() => {
          currentDate = dateList[newIdx];
          updateDateDisplay();
          renderFilters();
          renderTimeline();

          if (currentDate === todayStr) {
            setTimeout(scrollToCurrentTime, 10);
          } else {
            window.scrollTo({ top: 0 });
          }

          mainContent.classList.remove(outClass);
          mainContent.classList.add(inClass);

          setTimeout(() => {
            mainContent.classList.remove(inClass);
            isAnimating = false;
          }, 200);
        }, 200);
      }
    }
  };

  const formatDate = (dateStr) => {
    const options = {
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone: 'UTC',
    };
    const dateObj = new Date(`${dateStr}T00:00:00Z`);
    return new Intl.DateTimeFormat('sr-Latn-RS', options).format(dateObj);
  };

  const updateDateDisplay = () => {
    document.getElementById('current-date-display').textContent =
      formatDate(currentDate);

    document.getElementById('prev-day').disabled =
      dateList.indexOf(currentDate) === 0;
    document.getElementById('next-day').disabled =
      dateList.indexOf(currentDate) === dateList.length - 1;

    const headerTitle = document.getElementById('header-title');
    if (headerTitle && !isDateSelectorVisible) {
      headerTitle.textContent = formatDate(currentDate);
    }
  };

  const renderFilters = () => {
    const container = document.getElementById('filter-list');
    container.innerHTML = '';

    const sports = Object.keys(filters).toSorted((a, b) =>
      a.localeCompare(b, 'sr-Latn-RS')
    );

    for (const sport of sports) {
      const sportData = savedFilters[sport];

      const sportDiv = document.createElement('div');
      sportDiv.className = 'filter-group';

      const sportHeader = document.createElement('div');
      sportHeader.className = 'filter-sport';

      const sportCb = document.createElement('input');
      sportCb.type = 'checkbox';
      sportCb.id = `sport-${sport}`;

      const sportLabel = document.createElement('label');
      sportLabel.htmlFor = `sport-${sport}`;
      sportLabel.textContent = sport;
      if (['unseen', 'seen'].includes(tvFilterMemory[`s:${sport}`]?.state)) {
        sportLabel.classList.add('is-new-item');
      }

      sportHeader.appendChild(sportCb);
      sportHeader.appendChild(sportLabel);
      sportDiv.appendChild(sportHeader);

      const leaguesDiv = document.createElement('div');
      leaguesDiv.className = 'filter-leagues';

      for (const league of filters[sport]) {
        const leagueRow = document.createElement('div');
        leagueRow.className = 'filter-league';

        const leagueCb = document.createElement('input');
        leagueCb.type = 'checkbox';
        leagueCb.checked = sportData.leagues[league];
        leagueCb.id = `league-${sport}-${league}`;

        const leagueLabel = document.createElement('label');
        leagueLabel.htmlFor = `league-${sport}-${league}`;
        leagueLabel.textContent = league;
        if (
          ['unseen', 'seen'].includes(
            tvFilterMemory[`l:${sport}|${league}`]?.state
          )
        ) {
          leagueLabel.classList.add('is-new-item');
        }

        leagueCb.addEventListener('change', (e) => {
          sportData.leagues[league] = e.target.checked;
          const allChecked = filters[sport].every((l) => sportData.leagues[l]);
          const someChecked = filters[sport].some((l) => sportData.leagues[l]);
          sportCb.checked = allChecked;
          sportCb.indeterminate = someChecked && !allChecked;
          sportData.all = allChecked;
          saveFilters();
          renderTimeline();
        });

        leagueRow.appendChild(leagueCb);
        leagueRow.appendChild(leagueLabel);
        leaguesDiv.appendChild(leagueRow);
      }

      sportCb.addEventListener('change', (e) => {
        const isChecked = e.target.checked;
        sportData.all = isChecked;
        for (const league of filters[sport]) {
          sportData.leagues[league] = isChecked;
          document.getElementById(`league-${sport}-${league}`).checked =
            isChecked;
        }
        saveFilters();
        renderTimeline();
      });

      const allChecked = filters[sport].every((l) => sportData.leagues[l]);
      const someChecked = filters[sport].some((l) => sportData.leagues[l]);
      sportCb.checked = allChecked;
      sportCb.indeterminate = someChecked && !allChecked;

      sportDiv.appendChild(leaguesDiv);
      container.appendChild(sportDiv);
    }
  };

  const renderTimeline = () => {
    const container = document.getElementById('timeline');
    container.innerHTML = '';

    const events = eventsByDay[currentDate] ?? [];

    const filteredEvents = events.filter((ev) => {
      const sportData = savedFilters[ev.sport];
      if (!sportData) {
        return false;
      }
      if (sportData.leagues[ev.category] === true) {
        return true;
      }
      if (filters[ev.sport] && !filters[ev.sport].includes(ev.category)) {
        return sportData.all;
      }
      return false;
    });

    if (filteredEvents.length === 0) {
      container.innerHTML =
        '<div class="no-events">Nema događaja za izabrani datum i filtere.</div>';
      return;
    }

    for (const ev of filteredEvents) {
      const card = document.createElement('div');
      card.className = 'event-card';
      card.dataset.time = ev.time;

      const timeEl = document.createElement('div');
      timeEl.className = 'event-time';
      timeEl.textContent = ev.time;

      const detailsEl = document.createElement('div');
      detailsEl.className = 'event-details';

      const headerEl = document.createElement('div');
      headerEl.className = 'event-header';

      const headerInfoEl = document.createElement('div');
      headerInfoEl.className = 'event-header-info';

      const channelWrapperEl = document.createElement('div');
      channelWrapperEl.className = 'channel-wrapper';

      for (const channel of ev.channels) {
        const logoSrc = getChannelLogo(channel);
        if (logoSrc) {
          const logoImg = document.createElement('img');
          logoImg.className = 'channel-logo';
          logoImg.src = logoSrc;
          logoImg.alt = channel;
          logoImg.loading = 'lazy';
          channelWrapperEl.appendChild(logoImg);
        } else {
          const channelEl = document.createElement('span');
          channelEl.className = 'event-channel';
          channelEl.textContent = channel;
          channelWrapperEl.appendChild(channelEl);
        }
      }

      const sportEl = document.createElement('span');
      sportEl.className = 'event-sport';
      sportEl.textContent = `${ev.sport} ${ev.category ? '- ' + ev.category : ''}`;

      const matchKey = `${currentDate}-${ev.time}-${ev.content}-${ev.sport}`;
      const isFav = savedFavorites.includes(matchKey);

      const starBtn = document.createElement('button');
      starBtn.className = `icon-btn star-btn ${isFav ? 'active' : ''}`;
      starBtn.innerHTML = isFav ? '★' : '☆';
      starBtn.setAttribute(
        'aria-label',
        isFav ? 'Ukloni iz omiljenih' : 'Dodaj u omiljene'
      );

      if (isFav) {
        card.classList.add('is-favorite');
      }

      starBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleFavorite(matchKey);
      });

      headerInfoEl.appendChild(channelWrapperEl);
      headerInfoEl.appendChild(sportEl);

      headerEl.appendChild(headerInfoEl);
      headerEl.appendChild(starBtn);

      const contentEl = document.createElement('div');
      contentEl.className = 'event-content';
      contentEl.textContent = ev.content;

      detailsEl.appendChild(headerEl);
      detailsEl.appendChild(contentEl);

      card.appendChild(timeEl);
      card.appendChild(detailsEl);

      const recordings =
        recordingsByMatch[`${ev.sport}|${ev.category}|${ev.content}`];
      if (recordings && recordings.length > 0) {
        card.classList.add('has-recordings');

        const badgeEl = document.createElement('span');
        badgeEl.className = 'recording-badge desktop-badge';
        badgeEl.textContent = recordings.length;
        badgeEl.setAttribute('title', `Broj snimaka: ${recordings.length}`);

        headerInfoEl.appendChild(badgeEl);

        const mobileBadgeEl = document.createElement('span');
        mobileBadgeEl.className = 'recording-badge mobile-badge';
        mobileBadgeEl.textContent = recordings.length;
        mobileBadgeEl.setAttribute(
          'title',
          `Broj snimaka: ${recordings.length}`
        );

        timeEl.appendChild(mobileBadgeEl);

        const recContainer = document.createElement('div');
        recContainer.className = 'recordings-container';
        recContainer.style.display = 'none';

        if (recordings.length === 1) {
          const rec = recordings[0];

          const singleRow = document.createElement('div');
          singleRow.className = 'recording-row-single';

          const recTitleText = document.createElement('span');
          recTitleText.style.fontWeight = 'bold';
          recTitleText.textContent = 'Snimak: ';
          singleRow.appendChild(recTitleText);

          const timeText = document.createElement('span');
          timeText.style.color = 'var(--text-muted)';
          timeText.textContent = `${formatDate(rec.date)} u ${rec.time}`;
          singleRow.appendChild(timeText);

          const dash = document.createElement('span');
          dash.style.color = 'var(--text-muted)';
          dash.textContent = ' - ';
          singleRow.appendChild(dash);

          const recLogoSrc = getChannelLogo(rec.channel);
          if (recLogoSrc) {
            const recLogoImg = document.createElement('img');
            recLogoImg.className = 'channel-logo-small';
            recLogoImg.src = recLogoSrc;
            recLogoImg.alt = rec.channel;
            recLogoImg.loading = 'lazy';
            singleRow.appendChild(recLogoImg);
          } else {
            const channelText = document.createElement('span');
            channelText.style.color = 'var(--text-muted)';
            channelText.textContent = rec.channel;
            singleRow.appendChild(channelText);
          }

          recContainer.appendChild(singleRow);
        } else {
          const recTitleText = document.createElement('div');
          recTitleText.className = 'recordings-title';
          recTitleText.textContent = 'Snimci:';
          recContainer.appendChild(recTitleText);

          for (const rec of recordings) {
            const recRow = document.createElement('div');
            recRow.className = 'recording-row';

            const recLogoSrc = getChannelLogo(rec.channel);
            if (recLogoSrc) {
              const recText = document.createElement('span');
              recText.textContent = `${formatDate(rec.date)} u ${rec.time} - `;
              recRow.appendChild(recText);

              const recLogoImg = document.createElement('img');
              recLogoImg.className = 'channel-logo-small';
              recLogoImg.src = recLogoSrc;
              recLogoImg.alt = rec.channel;
              recLogoImg.loading = 'lazy';
              recRow.appendChild(recLogoImg);
            } else {
              const recText = document.createElement('span');
              recText.textContent = `${formatDate(rec.date)} u ${rec.time} - ${rec.channel}`;
              recRow.appendChild(recText);
            }

            recContainer.appendChild(recRow);
          }
        }

        detailsEl.appendChild(recContainer);

        card.addEventListener('click', () => {
          const isHidden = recContainer.style.display === 'none';

          // Remove active-border from all other cards when this one is clicked
          const allCards = document.querySelectorAll('.event-card');
          for (const c of allCards) {
            if (c !== card) {
              c.classList.remove('active-border');
            }
          }

          recContainer.style.display = isHidden ? 'block' : 'none';
          card.classList.toggle('expanded', isHidden);

          if (isHidden) {
            card.classList.add('active-border');
          } else {
            card.classList.remove('active-border');
          }
        });
      }

      container.appendChild(card);
    }
  };

  const scrollToCurrentTime = () => {
    const now = getBelgradeDate();
    let targetHour = now.hour - 2;
    let targetMinute = now.minute;

    if (targetHour < 0) {
      targetHour = 0;
      targetMinute = 0;
    }

    const targetTimeStr = `${targetHour
      .toString()
      .padStart(2, '0')}:${targetMinute.toString().padStart(2, '0')}`;

    const cards = document.querySelectorAll('.event-card');
    let targetCard = null;

    for (const card of cards) {
      if (card.dataset.time >= targetTimeStr) {
        targetCard = card;
        break;
      }
    }

    if (targetCard) {
      const headerOffset = document.querySelector('.header').offsetHeight + 20;
      const elementPosition = targetCard.getBoundingClientRect().top;
      const offsetPosition = elementPosition + window.scrollY - headerOffset;

      window.scrollTo({
        top: offsetPosition,
        behavior: 'smooth',
      });
    } else if (cards.length > 0) {
      cards[cards.length - 1].scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    }
  };

  // Start app
  renderApp();
})();
