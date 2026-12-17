import fs from 'node:fs/promises';
import path from 'node:path';

const build = async () => {
  const dataDir = path.join(process.cwd(), 'src', 'data', 'json');
  const webDir = path.join(process.cwd(), 'src', 'web');
  const outDir = process.cwd();

  // 1. Read data/
  let files = [];
  try {
    const dirFiles = await fs.readdir(dataDir);
    files = dirFiles.filter((f) => f.endsWith('.json'));
  } catch (e) {
    console.warn('No data directory found');
  }

  // Group by date
  const latestFiles = {};
  for (const file of files) {
    const match = file.match(/^(\d{4}-\d{2}-\d{2})\.json$/);
    if (match) {
      const date = match[1];
      latestFiles[date] = { file };
    }
  }

  // Merge data
  const sortedDates = Object.keys(latestFiles).toSorted();
  const datesToProcess = [];

  if (sortedDates.length > 0) {
    const latestDate = sortedDates[sortedDates.length - 1];
    const latestDateObj = new Date(`${latestDate}T00:00:00Z`);
    latestDateObj.setUTCDate(latestDateObj.getUTCDate() - 1);
    const dayBefore = latestDateObj.toISOString().split('T')[0];

    if (latestFiles[dayBefore]) {
      datesToProcess.push(dayBefore);
    }
    datesToProcess.push(latestDate);
  }

  const mergedData = {};

  for (const date of datesToProcess) {
    const filePath = path.join(dataDir, latestFiles[date].file);
    const content = JSON.parse(await fs.readFile(filePath, 'utf-8'));
    for (const channel in content) {
      if (!mergedData[channel]) {
        mergedData[channel] = { days: {} };
      }
      const days = content[channel].days;
      for (const day in days) {
        mergedData[channel].days[day] = days[day];
      }
    }
  }

  // Process data
  const liveByDay = {};
  const recordingsByMatch = {};
  const sportsAndLeagues = {};

  for (const channel in mergedData) {
    const days = mergedData[channel].days;
    for (const date in days) {
      const emisije = days[date].emisije ?? [];
      for (const em of emisije) {
        if (!em.content || !em.time) {
          continue;
        }

        const sportRaw = em.sport ? em.sport.trim() : 'Ostalo';
        const categoryRaw = em.category ? em.category.trim() : 'Ostalo';

        const sportKey = sportRaw.toLowerCase();
        const categoryKey = categoryRaw.toLowerCase();

        if (!sportsAndLeagues[sportKey]) {
          sportsAndLeagues[sportKey] = {
            originalName: sportRaw,
            leagues: {},
          };
        }

        if (!sportsAndLeagues[sportKey].leagues[categoryKey]) {
          sportsAndLeagues[sportKey].leagues[categoryKey] = categoryRaw;
        }

        const sport = sportsAndLeagues[sportKey].originalName;
        const category = sportsAndLeagues[sportKey].leagues[categoryKey];

        const eventObj = {
          time: em.time,
          channels: [channel],
          content: em.content.trim(),
          category,
          sport,
          desc: em.description ? em.description.trim().toLowerCase() : '',
        };

        if (eventObj.desc === 'uzivo') {
          if (!sportsAndLeagues[sportKey].allLeagues) {
            sportsAndLeagues[sportKey].allLeagues = new Set();
          }
          sportsAndLeagues[sportKey].allLeagues.add(category);

          // The same live event shown at the same time on several channels
          // becomes one entry listing all of those channels.
          if (!liveByDay[date]) {
            liveByDay[date] = new Map();
          }
          const liveKey = `${eventObj.time}|${eventObj.sport}|${eventObj.category}|${eventObj.content}`;
          const existing = liveByDay[date].get(liveKey);
          if (existing) {
            if (!existing.channels.includes(channel)) {
              existing.channels.push(channel);
            }
          } else {
            liveByDay[date].set(liveKey, eventObj);
          }
        } else if (eventObj.desc === 'snimak') {
          const matchKey = `${eventObj.sport}|${eventObj.category}|${eventObj.content}`;
          if (!recordingsByMatch[matchKey]) {
            recordingsByMatch[matchKey] = [];
          }
          recordingsByMatch[matchKey].push({
            date,
            time: eventObj.time,
            channel,
          });
        }
      }
    }
  }

  const filters = {};
  for (const sportKey in sportsAndLeagues) {
    const allLeagues = sportsAndLeagues[sportKey].allLeagues;
    if (!allLeagues || allLeagues.size === 0) {
      continue;
    }

    const originalSport = sportsAndLeagues[sportKey].originalName;
    filters[originalSport] = [...allLeagues].toSorted((a, b) => {
      const normalize = (s) => s.replace(/(?<!\d\.?) LIGA$/i, ' 1. LIGA');
      return normalize(a).localeCompare(normalize(b), 'sr-Latn-RS');
    });
  }

  const getChannelRank = (channel) => {
    const matchPremium = channel.match(/Arena Premium (\d+)/);
    if (matchPremium) {
      return 10 + parseInt(matchPremium[1], 10);
    }

    const matchSport = channel.match(/Arena Sport (\d+)/);
    if (matchSport) {
      return 20 + parseInt(matchSport[1], 10);
    }

    if (channel === 'Arena 1X2') {
      return 40;
    }
    if (channel === 'Arena Tenis') {
      return 50;
    }
    if (channel === 'Adrenalin') {
      return 60;
    }

    return 100;
  };

  const eventsByDay = {};
  for (const date in liveByDay) {
    const events = [...liveByDay[date].values()].map((ev) => ({
      ...ev,
      channels: ev.channels.toSorted(
        (a, b) => getChannelRank(a) - getChannelRank(b)
      ),
    }));
    eventsByDay[date] = events.toSorted((a, b) => {
      if (a.time !== b.time) {
        return a.time.localeCompare(b.time, 'sr-Latn-RS');
      }
      return getChannelRank(a.channels[0]) - getChannelRank(b.channels[0]);
    });
  }

  for (const match in recordingsByMatch) {
    recordingsByMatch[match] = recordingsByMatch[match].toSorted((a, b) => {
      if (a.date !== b.date) {
        return a.date.localeCompare(b.date, 'sr-Latn-RS');
      }
      if (a.time !== b.time) {
        return a.time.localeCompare(b.time, 'sr-Latn-RS');
      }
      return getChannelRank(a.channel) - getChannelRank(b.channel);
    });
  }

  const finalData = {
    eventsByDay,
    recordingsByMatch,
    filters,
  };

  // Read template and assets
  const htmlTemplate = await fs.readFile(
    path.join(webDir, 'index.html'),
    'utf-8'
  );
  const cssContent = await fs.readFile(
    path.join(webDir, 'styles.css'),
    'utf-8'
  );
  const jsContent = await fs.readFile(path.join(webDir, 'app.js'), 'utf-8');

  // Escape "<" so scraped text can never close the inline <script> early.
  const dataJson = JSON.stringify(finalData).replaceAll('<', '\\u003c');

  // Inject. Replacer functions insert the text as-is; a plain replacement
  // string would treat "$&", "$'" or "$$" inside it as special patterns.
  let finalHtml = htmlTemplate.replace('/*INJECT_CSS*/', () => cssContent);
  finalHtml = finalHtml.replace('/*INJECT_DATA*/', () => dataJson);
  finalHtml = finalHtml.replace('/*INJECT_JS*/', () => jsContent);

  await fs.writeFile(path.join(outDir, 'index.html'), finalHtml);
  console.log('Build complete. Generated index.html');
};

build().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
