const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
};

exports.handler = async (event) => {
  const apiKey = process.env.STEAM_API_KEY;
  if (!apiKey) {
    return {
      statusCode: 500,
      headers: JSON_HEADERS,
      body: JSON.stringify({ error: 'STEAM_API_KEY no configurada en Netlify.' }),
    };
  }

  const params = event.queryStringParameters || {};
  const mode = params.mode || 'overview';
  const steamId = (params.steamId || '').trim();

  if (!/^\d{15,20}$/.test(steamId)) {
    return {
      statusCode: 400,
      headers: JSON_HEADERS,
      body: JSON.stringify({ error: 'SteamID inválido.' }),
    };
  }

  try {
    // MODO 1: PERFIL + BIBLIOTECA COMPLETA + TOP 50 MÁS JUGADOS
    if (mode === 'overview') {
      const summaryUrl = `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/?key=${apiKey}&steamids=${steamId}`;
      const gamesUrl = `https://api.steampowered.com/IPlayerService/GetOwnedGames/v0001/?key=${apiKey}&steamid=${steamId}&include_appinfo=true&include_played_free_games=true&format=json`;

      const [summaryRes, gamesRes] = await Promise.all([
        fetch(summaryUrl),
        fetch(gamesUrl),
      ]);

      if (!summaryRes.ok) {
        return {
          statusCode: summaryRes.status,
          headers: JSON_HEADERS,
          body: JSON.stringify({ error: `Steam devolvió HTTP ${summaryRes.status} al leer el perfil.` }),
        };
      }

      const summaryJson = await summaryRes.json();
      const player = summaryJson?.response?.players?.[0];
      if (!player) {
        return {
          statusCode: 404,
          headers: JSON_HEADERS,
          body: JSON.stringify({ error: 'Cuenta de Steam no encontrada.' }),
        };
      }

      let isPublic = player.communityvisibilitystate === 3;
      let games = [];

      if (gamesRes.ok) {
        const gamesJson = await gamesRes.json();
        if (gamesJson?.response && Array.isArray(gamesJson.response.games)) {
          games = gamesJson.response.games;
        } else if (gamesJson?.response?.game_count === 0) {
          games = [];
        } else {
          isPublic = false;
        }
      } else {
        isPublic = false;
      }

      const totalGames = games.length;
      const totalPlaytimeMinutes = games.reduce((acc, g) => acc + (g.playtime_forever || 0), 0);

      const top50 = games
        .filter((g) => (g.playtime_forever || 0) > 0)
        .sort((a, b) => (b.playtime_forever || 0) - (a.playtime_forever || 0))
        .slice(0, 50)
        .map((g) => ({
          appId: g.appid,
          name: g.name || `App ${g.appid}`,
          playtimeMinutes: g.playtime_forever || 0,
        }));

      return {
        statusCode: 200,
        headers: JSON_HEADERS,
        body: JSON.stringify({
          steamId,
          personaName: player.personaname || 'Jugador de Steam',
          avatarUrl: player.avatarfull || player.avatarmedium || player.avatar || '',
          profileUrl: player.profileurl || `https://steamcommunity.com/profiles/${steamId}`,
          isPublic,
          totalGames,
          totalPlaytimeMinutes,
          top50,
        }),
      };
    }

    // MODO 2: ESCANEO DE LOGROS POR LOTES (MÁX. 10 JUEGOS POR LLAMADA)
    if (mode === 'achievements') {
      const rawIds = (params.appIds || '')
        .split(',')
        .map((id) => parseInt(id.trim(), 10))
        .filter((id) => Number.isInteger(id) && id > 0)
        .slice(0, 10);

      if (rawIds.length === 0) {
        return {
          statusCode: 400,
          headers: JSON_HEADERS,
          body: JSON.stringify({ error: 'Faltan appIds válidos para escanear.' }),
        };
      }

      const results = await Promise.all(
        rawIds.map(async (appId) => {
          try {
            const url = `https://api.steampowered.com/ISteamUserStats/GetPlayerAchievements/v0001/?appid=${appId}&key=${apiKey}&steamid=${steamId}`;
            const res = await fetch(url);
            const data = await res.json().catch(() => null);

            if (!res.ok || !data?.playerstats?.success) {
              const errMsg = (data?.playerstats?.error || '').toLowerCase();
              if (errMsg.includes('not public')) {
                return { appId, privateError: true };
              }
              if (res.status === 400 || errMsg.includes('no stats')) {
                return {
                  appId,
                  hasAchievements: false,
                  unlocked: 0,
                  total: 0,
                  completionPct: 0,
                  isPerfect: false,
                  completedAt: null,
                  maxSameMinuteUnlocks: 0,
                };
              }
              return { appId, failed: true, error: data?.playerstats?.error || `HTTP ${res.status}` };
            }

            const achievements = Array.isArray(data.playerstats.achievements)
              ? data.playerstats.achievements
              : [];

            if (achievements.length === 0) {
              return {
                appId,
                hasAchievements: false,
                unlocked: 0,
                total: 0,
                completionPct: 0,
                isPerfect: false,
                completedAt: null,
                maxSameMinuteUnlocks: 0,
              };
            }

            const total = achievements.length;
            const unlockedItems = achievements.filter((a) => a.achieved === 1);
            const unlocked = unlockedItems.length;
            const completionPct = Number(((unlocked / total) * 100).toFixed(2));
            const isPerfect = unlocked === total;

            let maxUnlockTime = 0;
            const minuteBuckets = {};
            let maxSameMinuteUnlocks = 0;

            for (const item of unlockedItems) {
              const t = Number(item.unlocktime || 0);
              if (t > 0) {
                if (t > maxUnlockTime) maxUnlockTime = t;
                const bucket = Math.floor(t / 60);
                minuteBuckets[bucket] = (minuteBuckets[bucket] || 0) + 1;
                if (minuteBuckets[bucket] > maxSameMinuteUnlocks) {
                  maxSameMinuteUnlocks = minuteBuckets[bucket];
                }
              }
            }

            const completedAt = isPerfect && maxUnlockTime > 0
              ? new Date(maxUnlockTime * 1000).toISOString()
              : null;

            return {
              appId,
              hasAchievements: true,
              unlocked,
              total,
              completionPct,
              isPerfect,
              completedAt,
              maxSameMinuteUnlocks,
            };
          } catch (e) {
            return { appId, failed: true, error: e.message };
          }
        })
      );

      return {
        statusCode: 200,
        headers: JSON_HEADERS,
        body: JSON.stringify({ steamId, results }),
      };
    }

    return {
      statusCode: 400,
      headers: JSON_HEADERS,
      body: JSON.stringify({ error: 'Modo no soportado.' }),
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: JSON_HEADERS,
      body: JSON.stringify({ error: err.message || 'Error consultando Steam.' }),
    };
  }
};
