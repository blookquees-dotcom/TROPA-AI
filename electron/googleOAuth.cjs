const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const DEFAULT_SCOPES = ['openid', 'email', 'profile'];
const VALID_CLIENT_ID_RE = /^[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/;
const CALLBACK_PATH_RE = /^\/oauth\/callback\/?$/;
const FLOW_TIMEOUT_MS = 3 * 60 * 1000;

let activeFlowCancel = null;

function base64UrlEncode(buffer) {
  return buffer
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function timingSafeEqualString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function decodeJwtPayload(jwt) {
  if (typeof jwt !== 'string') {
    throw createOAuthError('OAUTH_INVALID_TOKEN', 'Resposta de token Google inválida.');
  }
  const parts = jwt.split('.');
  if (parts.length !== 3) {
    throw createOAuthError('OAUTH_INVALID_TOKEN', 'Token de identidade Google malformado.');
  }
  try {
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf-8'));
  } catch {
    throw createOAuthError('OAUTH_INVALID_TOKEN', 'Não foi possível ler o token de identidade Google.');
  }
}

function createOAuthError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function maskClientId(clientId) {
  if (!clientId || typeof clientId !== 'string') return '';
  if (clientId.length <= 28) return clientId;
  return `${clientId.slice(0, 14)}…${clientId.slice(-26)}`;
}

function getConfigPath(userDataDir) {
  return path.join(userDataDir, 'google-oauth-desktop.enc');
}

function getPackagedConfigPath(resourcesDir) {
  if (!resourcesDir) return null;
  return path.join(resourcesDir, 'google-oauth-desktop.json');
}

function canUseSafeStorage(safeStorage) {
  try {
    return Boolean(
      safeStorage &&
        typeof safeStorage.isEncryptionAvailable === 'function' &&
        safeStorage.isEncryptionAvailable()
    );
  } catch {
    return false;
  }
}

function getOrCreateFallbackKey(userDataDir) {
  const keyFile = path.join(userDataDir, '.oauth-key');
  if (fs.existsSync(keyFile)) {
    const existing = fs.readFileSync(keyFile);
    if (existing.length === 32) return existing;
  }
  const generated = crypto.randomBytes(32);
  fs.writeFileSync(keyFile, generated, { mode: 0o600 });
  return generated;
}

function encryptPayload(jsonText, userDataDir, safeStorage) {
  if (canUseSafeStorage(safeStorage)) {
    const buf = safeStorage.encryptString(jsonText);
    return JSON.stringify({ mode: 'safeStorage', data: buf.toString('base64') });
  }
  const key = getOrCreateFallbackKey(userDataDir);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(jsonText, 'utf-8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    mode: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  });
}

function decryptPayload(raw, userDataDir, safeStorage) {
  const envelope = JSON.parse(raw);
  if (envelope?.mode === 'safeStorage') {
    if (!canUseSafeStorage(safeStorage)) {
      throw new Error('Armazenamento seguro do sistema indisponível.');
    }
    return safeStorage.decryptString(Buffer.from(envelope.data, 'base64'));
  }
  if (envelope?.mode === 'aes-256-gcm') {
    const key = getOrCreateFallbackKey(userDataDir);
    const iv = Buffer.from(envelope.iv, 'base64');
    const tag = Buffer.from(envelope.tag, 'base64');
    const data = Buffer.from(envelope.data, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf-8');
  }
  throw new Error('Formato de configuração OAuth inválido.');
}

/**
 * Validates a Google Cloud OAuth 2.0 "Desktop app" JSON (RFC 8252 public client).
 * Note: Desktop app OAuth clients are public clients and cannot keep a client_secret
 * confidential on end-user machines — security is enforced via PKCE (S256), state, and nonce.
 */
function parseDesktopOAuthJson(rawJsonText) {
  let parsed;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    throw createOAuthError('OAUTH_INVALID_JSON', 'O arquivo selecionado não é um JSON válido.');
  }

  if (parsed?.web && !parsed?.installed) {
    throw createOAuthError(
      'OAUTH_WRONG_CLIENT_TYPE',
      'Este arquivo é do tipo "Aplicativo da Web". Use uma credencial OAuth 2.0 do tipo "App para computador" (Desktop app) no Google Cloud Console.'
    );
  }

  const block = parsed?.installed || parsed;
  const clientId = typeof block?.client_id === 'string' ? block.client_id.trim() : '';
  const clientSecret = typeof block?.client_secret === 'string' ? block.client_secret.trim() : '';

  if (!VALID_CLIENT_ID_RE.test(clientId)) {
    throw createOAuthError(
      'OAUTH_INVALID_CLIENT_ID',
      'Client ID inválido no JSON. Verifique se o arquivo veio do Google Cloud Console (terminando em .apps.googleusercontent.com).'
    );
  }

  return { clientId, clientSecret };
}

function saveDesktopOAuthConfig(userDataDir, safeStorage, rawJsonText) {
  const { clientId, clientSecret } = parseDesktopOAuthJson(rawJsonText);
  fs.mkdirSync(userDataDir, { recursive: true });
  const encoded = encryptPayload(
    JSON.stringify({ clientId, clientSecret, savedAt: new Date().toISOString() }),
    userDataDir,
    safeStorage
  );
  fs.writeFileSync(getConfigPath(userDataDir), encoded, { encoding: 'utf-8', mode: 0o600 });
  return getDesktopOAuthStatus(userDataDir, safeStorage);
}

function clearDesktopOAuthConfig(userDataDir, resourcesDir = null) {
  const file = getConfigPath(userDataDir);
  if (fs.existsSync(file)) {
    fs.unlinkSync(file);
  }
  return getDesktopOAuthStatus(userDataDir, null, resourcesDir);
}

/**
 * Resolves Desktop OAuth client configuration in priority order (main process only):
 * 1. Environment variables (TROPA_GOOGLE_DESKTOP_CLIENT_ID / optional SECRET)
 * 2. Build-time packaged resource (google-oauth-desktop.json bundled in installer resources/)
 * 3. Optional advanced developer override imported into userData (google-oauth-desktop.enc)
 */
function loadDesktopOAuthCredentials(userDataDir, safeStorage, resourcesDir = null) {
  const envClientId =
    typeof process.env.TROPA_GOOGLE_DESKTOP_CLIENT_ID === 'string'
      ? process.env.TROPA_GOOGLE_DESKTOP_CLIENT_ID.trim()
      : '';
  const envClientSecret =
    typeof process.env.TROPA_GOOGLE_DESKTOP_CLIENT_SECRET === 'string'
      ? process.env.TROPA_GOOGLE_DESKTOP_CLIENT_SECRET.trim()
      : '';

  if (VALID_CLIENT_ID_RE.test(envClientId)) {
    return {
      clientId: envClientId,
      clientSecret: envClientSecret,
      source: 'env',
    };
  }

  const packagedPath = getPackagedConfigPath(resourcesDir);
  if (packagedPath && fs.existsSync(packagedPath)) {
    try {
      const { clientId, clientSecret } = parseDesktopOAuthJson(
        fs.readFileSync(packagedPath, 'utf-8')
      );
      if (VALID_CLIENT_ID_RE.test(clientId)) {
        return { clientId, clientSecret, source: 'packaged' };
      }
    } catch {
      // Ignore malformed/empty packaged placeholder and check user override
    }
  }

  const file = getConfigPath(userDataDir);
  if (fs.existsSync(file)) {
    try {
      const decrypted = decryptPayload(fs.readFileSync(file, 'utf-8'), userDataDir, safeStorage);
      const parsed = JSON.parse(decrypted);
      const clientId = typeof parsed?.clientId === 'string' ? parsed.clientId.trim() : '';
      const clientSecret =
        typeof parsed?.clientSecret === 'string' ? parsed.clientSecret.trim() : '';
      if (VALID_CLIENT_ID_RE.test(clientId)) {
        return { clientId, clientSecret, source: 'file' };
      }
    } catch {
      return null;
    }
  }

  return null;
}

function getDesktopOAuthStatus(userDataDir, safeStorage, resourcesDir = null) {
  const creds = loadDesktopOAuthCredentials(userDataDir, safeStorage, resourcesDir);
  if (!creds) {
    return {
      configured: false,
      clientIdMasked: '',
      hasClientSecret: false,
      source: 'none',
      encryptionAvailable: canUseSafeStorage(safeStorage),
    };
  }
  return {
    configured: true,
    clientIdMasked: maskClientId(creds.clientId),
    hasClientSecret: Boolean(creds.clientSecret),
    source: creds.source,
    encryptionAvailable: canUseSafeStorage(safeStorage),
  };
}

function buildCallbackHtml({ ok, title, message }) {
  const safeTitle = escapeHtml(title);
  const safeMessage = escapeHtml(message);
  const accent = ok ? '#22c55e' : '#ef4444';
  const badge = ok ? 'CONCLUÍDO' : 'ATENÇÃO';

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${safeTitle} — TROPA AI</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #050505;
      color: #f4f4f5;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      padding: 24px;
    }
    .card {
      width: 100%;
      max-width: 420px;
      background: #0d0d0f;
      border: 1px solid #27272a;
      border-radius: 16px;
      padding: 28px;
      text-align: center;
      box-shadow: 0 0 40px rgba(220, 38, 38, 0.12);
    }
    .badge {
      display: inline-block;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      color: ${accent};
      border: 1px solid ${accent}44;
      background: ${accent}14;
      padding: 4px 10px;
      border-radius: 999px;
      margin-bottom: 14px;
    }
    h1 {
      font-size: 20px;
      margin: 0 0 10px;
      color: #ffffff;
    }
    p {
      font-size: 14px;
      line-height: 1.5;
      color: #a1a1aa;
      margin: 0;
    }
    .brand {
      margin-top: 20px;
      font-size: 11px;
      letter-spacing: 0.12em;
      color: #52525b;
    }
  </style>
</head>
<body>
  <main class="card">
    <span class="badge">${badge}</span>
    <h1>${safeTitle}</h1>
    <p>${safeMessage}</p>
    <div class="brand">TROPA AI DESKTOP</div>
  </main>
</body>
</html>`;
}

function sendHtml(res, statusCode, html) {
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
  });
  res.end(html);
}

function verifyIdTokenClaims(idToken, { expectedClientId, expectedNonce }) {
  const payload = decodeJwtPayload(idToken);
  const validIssuer =
    payload.iss === 'https://accounts.google.com' || payload.iss === 'accounts.google.com';
  if (!validIssuer) {
    throw createOAuthError('OAUTH_INVALID_TOKEN', 'Emissor do token Google inválido.');
  }
  if (payload.aud !== expectedClientId) {
    throw createOAuthError(
      'OAUTH_INVALID_TOKEN',
      'O token Google não corresponde ao Client ID configurado.'
    );
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 30) {
    throw createOAuthError('OAUTH_INVALID_TOKEN', 'O token de login do Google expirou.');
  }
  if (!timingSafeEqualString(String(payload.nonce || ''), expectedNonce)) {
    throw createOAuthError(
      'OAUTH_NONCE_MISMATCH',
      'Falha na validação de segurança (nonce) do login Google.'
    );
  }
  return payload;
}

async function exchangeAuthorizationCode({
  code,
  codeVerifier,
  redirectUri,
  clientId,
  clientSecret,
  fetchImpl,
}) {
  const body = new URLSearchParams({
    client_id: clientId,
    code,
    code_verifier: codeVerifier,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });
  // Google's Desktop OAuth token endpoint may still expect client_secret if one was
  // issued with the Desktop client. Desktop clients remain public clients protected by PKCE.
  if (clientSecret) {
    body.set('client_secret', clientSecret);
  }

  const response = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    throw createOAuthError(
      'OAUTH_TOKEN_EXCHANGE_FAILED',
      'Resposta inesperada do servidor OAuth do Google.'
    );
  }

  if (!response.ok || data?.error) {
    const errCode = String(data?.error || '');
    const errDesc = String(data?.error_description || '');
    if (errCode === 'invalid_request' && errDesc.toLowerCase().includes('client_secret')) {
      throw createOAuthError(
        'OAUTH_CLIENT_SECRET_MISSING',
        'O Google exigiu o client_secret deste cliente OAuth Desktop. Configure a credencial completa no build do instalador.'
      );
    }
    throw createOAuthError(
      'OAUTH_TOKEN_EXCHANGE_FAILED',
      errDesc || errCode || 'Não foi possível concluir a troca do código OAuth com o Google.'
    );
  }

  if (!data?.id_token || typeof data.id_token !== 'string') {
    throw createOAuthError('OAUTH_INVALID_TOKEN', 'O Google não retornou um id_token válido.');
  }

  return {
    idToken: data.id_token,
    accessToken: typeof data.access_token === 'string' ? data.access_token : '',
  };
}

function cancelActiveGoogleOAuth() {
  if (typeof activeFlowCancel === 'function') {
    const fn = activeFlowCancel;
    activeFlowCancel = null;
    fn();
    return true;
  }
  return false;
}

function startDesktopGoogleOAuth({
  userDataDir,
  safeStorage,
  resourcesDir = null,
  openExternal,
  onFocusWindow,
  extraScopes = [],
  fetchImpl = globalThis.fetch,
  timeoutMs = FLOW_TIMEOUT_MS,
  overrideCredentials = null,
}) {
  cancelActiveGoogleOAuth();

  const creds =
    overrideCredentials || loadDesktopOAuthCredentials(userDataDir, safeStorage, resourcesDir);
  if (!creds || !VALID_CLIENT_ID_RE.test(creds.clientId)) {
    return Promise.reject(
      createOAuthError(
        'OAUTH_NOT_CONFIGURED',
        'O login Google Desktop não está embutido neste build. Use e-mail e senha ou defina a credencial OAuth Desktop no build do instalador.'
      )
    );
  }

  const allowedExtraScopes = Array.isArray(extraScopes)
    ? extraScopes.filter(
        (s) =>
          typeof s === 'string' &&
          (s.startsWith('https://www.googleapis.com/auth/') || DEFAULT_SCOPES.includes(s))
      )
    : [];
  const scopeList = Array.from(new Set([...DEFAULT_SCOPES, ...allowedExtraScopes]));

  const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
  const codeChallenge = base64UrlEncode(
    crypto.createHash('sha256').update(codeVerifier).digest()
  );
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(24).toString('hex');

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    let redirectUri = '';

    const server = http.createServer(async (req, res) => {
      if (settled) {
        sendHtml(
          res,
          409,
          buildCallbackHtml({
            ok: false,
            title: 'Sessão já finalizada',
            message: 'Este retorno de login já foi processado. Você pode fechar esta aba.',
          })
        );
        return;
      }

      let parsedUrl;
      try {
        parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      } catch {
        sendHtml(
          res,
          400,
          buildCallbackHtml({
            ok: false,
            title: 'Requisição inválida',
            message: 'O endereço de retorno não pôde ser processado.',
          })
        );
        return;
      }

      if (!CALLBACK_PATH_RE.test(parsedUrl.pathname)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }

      const returnedState = parsedUrl.searchParams.get('state') || '';
      if (!timingSafeEqualString(returnedState, state)) {
        sendHtml(
          res,
          400,
          buildCallbackHtml({
            ok: false,
            title: 'Falha de segurança',
            message:
              'O parâmetro de verificação (state) não corresponde. Tente entrar novamente pelo TROPA AI.',
          })
        );
        finishError(
          createOAuthError(
            'OAUTH_STATE_MISMATCH',
            'Falha na verificação de segurança (state) do login Google.'
          )
        );
        return;
      }

      const oauthError = parsedUrl.searchParams.get('error');
      if (oauthError) {
        const desc = parsedUrl.searchParams.get('error_description') || '';
        const isAccessDenied = oauthError === 'access_denied';
        sendHtml(
          res,
          400,
          buildCallbackHtml({
            ok: false,
            title: isAccessDenied ? 'Login cancelado' : 'Erro na autorização',
            message: isAccessDenied
              ? 'Você cancelou a permissão no Google. Você pode fechar esta aba e tentar novamente.'
              : 'O Google recusou a autorização. Feche esta aba e verifique se a conta tem permissão de acesso.',
          })
        );
        finishError(
          createOAuthError(
            isAccessDenied ? 'OAUTH_CANCELLED' : 'OAUTH_PROVIDER_ERROR',
            isAccessDenied
              ? 'O login com Google foi cancelado no navegador.'
              : desc || `Erro OAuth do Google: ${oauthError}`
          )
        );
        return;
      }

      const code = parsedUrl.searchParams.get('code') || '';
      if (!code) {
        sendHtml(
          res,
          400,
          buildCallbackHtml({
            ok: false,
            title: 'Código ausente',
            message:
              'O Google não retornou o código de autorização. Tente novamente pelo TROPA AI.',
          })
        );
        finishError(
          createOAuthError('OAUTH_MISSING_CODE', 'O Google não retornou o código de autorização.')
        );
        return;
      }

      try {
        const tokens = await exchangeAuthorizationCode({
          code,
          codeVerifier,
          redirectUri,
          clientId: creds.clientId,
          clientSecret: creds.clientSecret,
          fetchImpl,
        });
        verifyIdTokenClaims(tokens.idToken, {
          expectedClientId: creds.clientId,
          expectedNonce: nonce,
        });

        sendHtml(
          res,
          200,
          buildCallbackHtml({
            ok: true,
            title: 'Login concluído',
            message:
              'Autenticação Google verificada com sucesso. Você já pode fechar esta aba e voltar para o TROPA AI.',
          })
        );
        finishSuccess(tokens);
      } catch (err) {
        sendHtml(
          res,
          500,
          buildCallbackHtml({
            ok: false,
            title: 'Falha ao autenticar',
            message:
              err?.message ||
              'Não foi possível finalizar o login Google. Volte ao TROPA AI para tentar novamente.',
          })
        );
        finishError(err);
      }
    });

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (activeFlowCancel === cancelFn) {
        activeFlowCancel = null;
      }
      try {
        server.close();
      } catch {
        // Ignore close errors
      }
    };

    const finishSuccess = (tokens) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (typeof onFocusWindow === 'function') {
        try {
          onFocusWindow();
        } catch {
          // Ignore focus errors
        }
      }
      resolve(tokens);
    };

    const finishError = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (typeof onFocusWindow === 'function') {
        try {
          onFocusWindow();
        } catch {
          // Ignore focus errors
        }
      }
      reject(err);
    };

    const cancelFn = () => {
      finishError(createOAuthError('OAUTH_CANCELLED', 'Login com Google cancelado pelo usuário.'));
    };
    activeFlowCancel = cancelFn;

    server.on('error', (err) => {
      finishError(
        createOAuthError(
          'OAUTH_SERVER_ERROR',
          `Não foi possível iniciar o receptor local de login: ${err.message}`
        )
      );
    });

    server.listen(0, '127.0.0.1', async () => {
      try {
        const address = server.address();
        const port = address && typeof address === 'object' ? address.port : 0;
        if (!port) {
          throw createOAuthError('OAUTH_SERVER_ERROR', 'Porta local inválida para retorno OAuth.');
        }

        redirectUri = `http://127.0.0.1:${port}/oauth/callback`;
        const authUrl = new URL(GOOGLE_AUTH_ENDPOINT);
        authUrl.searchParams.set('client_id', creds.clientId);
        authUrl.searchParams.set('redirect_uri', redirectUri);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set('scope', scopeList.join(' '));
        authUrl.searchParams.set('state', state);
        authUrl.searchParams.set('nonce', nonce);
        authUrl.searchParams.set('code_challenge', codeChallenge);
        authUrl.searchParams.set('code_challenge_method', 'S256');
        authUrl.searchParams.set('prompt', 'select_account');

        timer = setTimeout(() => {
          finishError(
            createOAuthError(
              'OAUTH_TIMEOUT',
              'Tempo esgotado aguardando o login no navegador. Tente novamente.'
            )
          );
        }, timeoutMs);

        await openExternal(authUrl.toString());
      } catch (err) {
        finishError(
          err?.code
            ? err
            : createOAuthError(
                'OAUTH_BROWSER_ERROR',
                `Não foi possível abrir o navegador padrão: ${err?.message || 'erro desconhecido'}`
              )
        );
      }
    });
  });
}

module.exports = {
  getDesktopOAuthStatus,
  saveDesktopOAuthConfig,
  clearDesktopOAuthConfig,
  parseDesktopOAuthJson,
  loadDesktopOAuthCredentials,
  startDesktopGoogleOAuth,
  cancelActiveGoogleOAuth,
  verifyIdTokenClaims,
  exchangeAuthorizationCode,
  timingSafeEqualString,
};
