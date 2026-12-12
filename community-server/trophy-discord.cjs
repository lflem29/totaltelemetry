'use strict';

const {trophyEvents, trophyDiscordEmbeds} = require('./server.cjs');

function discordWebhook(value) {
  const url = typeof value === 'string' && URL.canParse(value) ? new URL(value) : null;
  if (url?.origin !== 'https://discord.com' || url.username || url.password || url.hash ||
      !/^\/api(?:\/v\d+)?\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(url.pathname) ||
      [...url.searchParams].some(([key,id]) => key !== 'thread_id' || !/^\d+$/.test(id))) {
    throw new Error('Enter a valid Discord webhook URL.');
  }
  url.searchParams.set('wait','true');
  return url;
}

function createTrophyPoster(currentConfig, webhook, setStatus) {
  let posts = Promise.resolve();
  return (previous, current, minimumGameVersion) => {
    const config = currentConfig();
    if (!config.events?.length) return;
    const events = trophyEvents(previous,current,minimumGameVersion)
      .filter(event => config.events.includes(event.type) || event.platinumAward && config.events.includes('platinumAward'));
    if (!events.length) return;
    posts = posts.then(async () => {
      if (currentConfig() !== config) return;
      const url = webhook(config);
      if (!url) return;
      for (const embed of trophyDiscordEmbeds(events)) {
        for (let attempt = 0; ; attempt++) {
          if (currentConfig() !== config) return;
          const response = await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15_000),
            headers:{'Content-Type':'application/json'},body:JSON.stringify({embeds:[embed],allowed_mentions:{parse:[]}})});
          await response.body?.cancel();
          if (response.ok) break;
          const retryAfter = response.status === 429 ? Number(response.headers.get('Retry-After')) : 0;
          if (attempt || !(retryAfter > 0 && retryAfter <= 60)) throw new Error();
          await new Promise(resolve => setTimeout(resolve,Math.ceil(retryAfter * 1000)));
        }
        setStatus('Trophy activity posted to Discord.');
      }
    }).catch(() => {
      if (currentConfig() === config) setStatus('Trophy activity could not be posted. Check the saved Discord webhook.');
    });
  };
}

module.exports = {discordWebhook,createTrophyPoster};
