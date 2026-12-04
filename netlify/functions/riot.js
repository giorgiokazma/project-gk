exports.handler = async function (event) {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json"
  };

  try {
    const params = event.queryStringParameters || {};
    const gameName = (params.gameName || "").trim();
    const tagLine = (params.tagLine || "").trim().replace("#", "");
    const region = (params.region || "la2").trim().toLowerCase();

    if (!gameName || !tagLine) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: "Ingresa tu Riot ID y Tag (ej: GiorgioKazma y GK26)." })
      };
    }

    const apiKey = (process.env.RIOT_API_KEY || "").trim();
    if (!apiKey || !apiKey.startsWith("RGAPI-")) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: "La variable RIOT_API_KEY falta o es inválida en Netlify." })
      };
    }

    const regionalCluster = ["euw1", "eun1", "tr1", "ru"].includes(region)
      ? "europe"
      : ["kr", "jp1"].includes(region)
        ? "asia"
        : "americas";

    const riotFetch = async (url) => {
      const res = await fetch(url, { headers: { "X-Riot-Token": apiKey } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        let msg = data?.status?.message || `Error HTTP ${res.status}`;
        if (res.status === 403) msg = "La API Key de Riot caducó en Netlify (403).";
        if (res.status === 404) msg = "No se encontró ese Riot ID en la región seleccionada.";
        const err = new Error(msg);
        err.status = res.status;
        throw err;
      }
      return data;
    };

    const accountUrl = `https://${regionalCluster}.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`;
    const account = await riotFetch(accountUrl);
    const puuid = account.puuid;

    const [summoner, masteries] = await Promise.all([
      riotFetch(`https://${region}.api.riotgames.com/lol/summoner/v4/summoners/by-puuid/${puuid}`),
      riotFetch(`https://${region}.api.riotgames.com/lol/champion-mastery/v4/champion-masteries/by-puuid/${puuid}/top?count=20`)
    ]);

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        account,
        summoner,
        masteries: Array.isArray(masteries) ? masteries : []
      })
    };
  } catch (err) {
    return {
      statusCode: err.status || 500,
      headers,
      body: JSON.stringify({ error: err.message || "Error conectando con Riot Games API" })
    };
  }
};
