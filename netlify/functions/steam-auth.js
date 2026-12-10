exports.handler = async (event) => {
  const params = event.queryStringParameters || {};
  const action = params.action || 'login';
  const proto = event.headers['x-forwarded-proto'] || 'https';
  const host = event.headers.host || 'projectgk.netlify.app';
  const origin = `${proto}://${host}`;

  // 1. Redirigir a Steam OpenID
  if (action === 'login') {
    const steamParams = new URLSearchParams({
      'openid.ns': 'http://specs.openid.net/auth/2.0',
      'openid.mode': 'checkid_setup',
      'openid.return_to': `${origin}/.netlify/functions/steam-auth?action=callback`,
      'openid.realm': `${origin}/`,
      'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
      'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
    });

    return {
      statusCode: 302,
      headers: {
        Location: `https://steamcommunity.com/openid/login?${steamParams.toString()}`,
        'Cache-Control': 'no-store',
      },
      body: '',
    };
  }

  // 2. Callback de Steam: verificar firma criptográfica
  if (action === 'callback') {
    if (params['openid.mode'] === 'cancel') {
      return {
        statusCode: 302,
        headers: { Location: `${origin}/?steam_error=cancelled` },
        body: '',
      };
    }

    if (params['openid.op_endpoint'] !== 'https://steamcommunity.com/openid/login') {
      return {
        statusCode: 302,
        headers: { Location: `${origin}/?steam_error=invalid_provider` },
        body: '',
      };
    }

    const verifyParams = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (key.startsWith('openid.')) {
        verifyParams.append(key, value);
      }
    }
    verifyParams.set('openid.mode', 'check_authentication');

    try {
      const verifyRes = await fetch('https://steamcommunity.com/openid/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: verifyParams.toString(),
      });
      const verifyText = await verifyRes.text();

      if (!verifyText.includes('is_valid:true')) {
        return {
          statusCode: 302,
          headers: { Location: `${origin}/?steam_error=verification_failed` },
          body: '',
        };
      }

      const claimedId = params['openid.claimed_id'] || '';
      const match = claimedId.match(/^https?:\/\/steamcommunity\.com\/openid\/id\/(\d{15,20})$/);

      if (!match) {
        return {
          statusCode: 302,
          headers: { Location: `${origin}/?steam_error=invalid_steam_id` },
          body: '',
        };
      }

      return {
        statusCode: 302,
        headers: {
          Location: `${origin}/?steam_id=${match[1]}&steam_verified=1`,
          'Cache-Control': 'no-store',
        },
        body: '',
      };
    } catch (err) {
      return {
        statusCode: 302,
        headers: { Location: `${origin}/?steam_error=server_error` },
        body: '',
      };
    }
  }

  return {
    statusCode: 400,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ error: 'Acción no válida.' }),
  };
};
