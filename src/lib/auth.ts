import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  signInWithCredential,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile,
  GoogleAuthProvider,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.send',
] as const;

// Temporarily disabled in v4.1 while preserving all Google OAuth + Firebase code
// for one-flag reactivation later.
export const GOOGLE_LOGIN_ENABLED = false;

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of GMAIL_SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({ prompt: 'select_account' });

let isSigningIn = false;
// Gmail OAuth access token is kept strictly in memory — never saved to Web Storage.
let cachedAccessToken: string | null = null;

export function isDesktopOAuthAvailable(): boolean {
  return Boolean(
    typeof window !== 'undefined' &&
      (window as any).tropaDesktop?.isDesktopApp &&
      typeof (window as any).tropaDesktop?.googleOAuthSignIn === 'function'
  );
}

export const initAuth = (
  onAuthSuccess?: (user: User, token: string | null) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (!isSigningIn) {
        onAuthSuccess?.(user, cachedAccessToken);
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
};

export const googleSignIn = async (): Promise<{ user: User; accessToken: string } | null> => {
  if (!GOOGLE_LOGIN_ENABLED) {
    const err: any = new Error(
      'O login com Google está temporariamente desativado nesta versão. Use seu e-mail e senha.'
    );
    err.code = 'GOOGLE_LOGIN_DISABLED';
    throw err;
  }
  try {
    isSigningIn = true;

    // In Electron desktop (Windows installed app), use the external system browser
    // with RFC 8252 loopback HTTP + PKCE (S256) + state + nonce, then sign into
    // Firebase Auth with signInWithCredential. Never route signInWithPopup to an
    // external browser (which breaks /__/auth/handler with "The requested action is invalid.").
    if (isDesktopOAuthAvailable()) {
      const desktopBridge = (window as any).tropaDesktop;
      const oauthResult = await desktopBridge.googleOAuthSignIn([...GMAIL_SCOPES]);
      if (!oauthResult?.ok) {
        const err: any = new Error(
          oauthResult?.error || 'Não foi possível concluir o login com Google no desktop.'
        );
        err.code = oauthResult?.code || 'OAUTH_FAILED';
        throw err;
      }

      const credential = GoogleAuthProvider.credential(
        oauthResult.idToken,
        oauthResult.accessToken || undefined
      );
      const result = await signInWithCredential(auth, credential);
      const accessToken =
        typeof oauthResult.accessToken === 'string' ? oauthResult.accessToken : '';
      cachedAccessToken = accessToken || null;
      return { user: result.user, accessToken };
    }

    // Standard Web browser flow (AI Studio preview / Cloud Run / browser)
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Não foi possível obter a autorização de acesso do Gmail.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const cancelGoogleSignIn = async (): Promise<void> => {
  if (isDesktopOAuthAvailable()) {
    await (window as any).tropaDesktop.cancelGoogleOAuth?.();
  }
};

export const emailSignIn = async (email: string, password: string): Promise<User> => {
  isSigningIn = true;
  try {
    const result = await signInWithEmailAndPassword(auth, email.trim(), password);
    return result.user;
  } finally {
    isSigningIn = false;
  }
};

export const emailSignUp = async (
  name: string,
  email: string,
  password: string
): Promise<User> => {
  isSigningIn = true;
  try {
    const result = await createUserWithEmailAndPassword(auth, email.trim(), password);
    if (name.trim()) {
      await updateProfile(result.user, { displayName: name.trim() });
    }
    await sendEmailVerification(result.user);
    return result.user;
  } finally {
    isSigningIn = false;
  }
};

export const resendVerificationEmail = async (): Promise<void> => {
  if (!auth.currentUser) {
    throw new Error('Nenhum usuário autenticado.');
  }
  await sendEmailVerification(auth.currentUser);
};

export const sendPasswordReset = async (email: string): Promise<void> => {
  await sendPasswordResetEmail(auth, email.trim());
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const logout = async () => {
  await auth.signOut();
  cachedAccessToken = null;
};

export function translateFirebaseAuthError(err: any): string {
  const code = String(err?.code || '');
  const rawMessage = String(err?.message || '');

  if (
    rawMessage.includes('INVALID_IDP_RESPONSE') ||
    rawMessage.includes('not allowed to be used with this application') ||
    rawMessage.includes('audience')
  ) {
    return 'O Client ID do Google Desktop precisa ser autorizado no Firebase Console (Authentication → Sign-in method → Google → Web SDK configuration → Lista de permissões de Client IDs).';
  }

  switch (code) {
    case 'auth/invalid-email':
      return 'E-mail inválido. Verifique o endereço digitado.';
    case 'auth/user-disabled':
      return 'Esta conta foi desativada.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Credencial inválida ou não autorizada. Verifique e-mail/senha ou se o Client ID OAuth Desktop está autorizado no Firebase Console.';
    case 'auth/email-already-in-use':
      return 'Este e-mail já está cadastrado. Tente entrar ou recuperar a senha.';
    case 'auth/weak-password':
      return 'A senha deve ter pelo menos 6 caracteres.';
    case 'auth/popup-closed-by-user':
      return 'A janela de login do Google foi fechada antes da conclusão.';
    case 'auth/account-exists-with-different-credential':
      return 'Já existe uma conta cadastrada com este e-mail usando outro método de login.';
    case 'auth/too-many-requests':
      return 'Muitas tentativas em sequência. Aguarde alguns minutos e tente novamente.';
    case 'OAUTH_NOT_CONFIGURED':
      return 'O login Google não está configurado neste instalador. Use e-mail e senha ou defina a credencial OAuth Desktop no build (veja Configurações → Modo Desenvolvedor).';
    case 'OAUTH_CANCELLED':
      return 'O login com Google foi cancelado.';
    case 'OAUTH_TIMEOUT':
      return 'Tempo esgotado aguardando a confirmação no navegador. Tente novamente.';
    case 'OAUTH_STATE_MISMATCH':
    case 'OAUTH_NONCE_MISMATCH':
      return 'Falha na verificação de segurança do retorno OAuth. Tente entrar novamente.';
    case 'OAUTH_CLIENT_SECRET_MISSING':
      return 'O Google exigiu o client_secret desta credencial OAuth Desktop. Configure a credencial completa no build do instalador.';
    case 'OAUTH_WRONG_CLIENT_TYPE':
      return 'Use uma credencial OAuth do tipo "App para computador" (Desktop app), não "Aplicativo da Web".';
    case 'GOOGLE_LOGIN_DISABLED':
      return 'O login com Google está temporariamente desativado nesta versão. Use seu e-mail e senha.';
    default:
      return rawMessage || 'Não foi possível concluir a autenticação.';
  }
}
