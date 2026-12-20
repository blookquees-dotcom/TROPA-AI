import { useEffect, useState, type FormEvent } from 'react';
import { GoogleSignInButton } from './GoogleSignInButton';
import {
  cancelGoogleSignIn,
  emailSignIn,
  emailSignUp,
  isDesktopOAuthAvailable,
  sendPasswordReset,
  translateFirebaseAuthError,
} from '../lib/auth';

const TROPA_ICON = '/src/assets/images/tropa_app_icon_1797724086505.jpg';

type AuthView = 'login' | 'signup' | 'forgot';

interface SignedOutLandingProps {
  onGoogleSignIn: () => void;
  isGoogleSigningIn: boolean;
  notice: string | null;
}

export function SignedOutLanding({
  onGoogleSignIn,
  isGoogleSigningIn,
  notice,
}: SignedOutLandingProps) {
  const [view, setView] = useState<AuthView>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const isDesktop = isDesktopOAuthAvailable();
  const [desktopOAuthConfigured, setDesktopOAuthConfigured] = useState<boolean | null>(
    isDesktop ? null : true
  );
  const [importingOAuth, setImportingOAuth] = useState(false);

  useEffect(() => {
    if (!isDesktop || !window.tropaDesktop?.getGoogleOAuthStatus) return;
    void window.tropaDesktop
      .getGoogleOAuthStatus()
      .then((status) => setDesktopOAuthConfigured(Boolean(status?.configured)))
      .catch(() => setDesktopOAuthConfigured(false));
  }, [isDesktop]);

  const handleImportDesktopOAuth = async () => {
    if (!window.tropaDesktop?.importGoogleOAuthJson) return;
    setError(null);
    setSuccess(null);
    setImportingOAuth(true);
    try {
      const res = await window.tropaDesktop.importGoogleOAuthJson();
      if (res?.canceled) return;
      if (!res?.ok) {
        setError(res?.error || 'Não foi possível importar o JSON OAuth.');
        return;
      }
      setDesktopOAuthConfigured(Boolean(res.status?.configured));
      setSuccess('Credencial Google OAuth (Desktop) salva com segurança neste PC.');
    } catch {
      setError('Falha ao abrir ou validar o arquivo JSON OAuth.');
    } finally {
      setImportingOAuth(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (!email.trim()) {
      setError('Informe seu e-mail.');
      return;
    }

    setBusy(true);
    try {
      if (view === 'login') {
        await emailSignIn(email, password);
      } else if (view === 'signup') {
        if (password.length < 6) {
          setError('A senha precisa ter pelo menos 6 caracteres.');
          setBusy(false);
          return;
        }
        await emailSignUp(name, email, password);
        setSuccess('Conta criada! Enviamos um link de verificação para seu e-mail.');
      } else {
        await sendPasswordReset(email);
        setSuccess('Enviamos um e-mail para redefinir sua senha.');
      }
    } catch (err: any) {
      setError(translateFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#000000] text-zinc-50 flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm space-y-7">
        <div className="flex flex-col items-center text-center gap-3">
          <div className="w-16 h-16 rounded-2xl overflow-hidden border border-red-900/60 bg-black shadow-[0_0_32px_rgba(220,38,38,0.25)]">
            <img
              src={TROPA_ICON}
              alt="TROPA AI"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white">
              TROPA AI
            </h1>
            <p className="text-xs text-zinc-400 mt-1">
              {view === 'login'
                ? 'Entre para conversar com o seu assistente.'
                : view === 'signup'
                  ? 'Crie sua conta para começar.'
                  : 'Recupere o acesso à sua conta.'}
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-800/90 bg-[#0D0D0F] p-6 space-y-5">
          <div className="flex flex-col gap-2">
            <GoogleSignInButton
              onClick={onGoogleSignIn}
              disabled={isGoogleSigningIn || busy || importingOAuth}
              label={isGoogleSigningIn ? 'Aguardando navegador...' : 'Entrar com Google'}
            />
            {isDesktop && isGoogleSigningIn && (
              <button
                type="button"
                onClick={() => void cancelGoogleSignIn()}
                className="text-[11px] text-zinc-400 hover:text-white underline-offset-2 hover:underline self-center pt-1"
              >
                Cancelar login no navegador
              </button>
            )}
            {isDesktop && desktopOAuthConfigured === false && (
              <div className="rounded-xl border border-amber-800/60 bg-amber-950/30 p-3 text-left space-y-2 mt-1">
                <p className="text-[11px] text-amber-200 leading-relaxed">
                  No aplicativo Windows, o login Google usa o navegador externo com retorno seguro local (<code className="text-amber-100">127.0.0.1</code>). Importe o JSON de uma credencial OAuth do tipo <strong>App para computador</strong> do Google Cloud Console.
                </p>
                <button
                  type="button"
                  onClick={handleImportDesktopOAuth}
                  disabled={importingOAuth}
                  className="w-full px-3 py-1.5 rounded-lg border border-amber-700/70 bg-amber-900/30 hover:bg-amber-900/50 text-amber-100 text-[11px] font-medium disabled:opacity-60 transition-colors"
                >
                  {importingOAuth ? 'Validando JSON...' : 'Importar JSON OAuth (Desktop)'}
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 text-[11px] text-zinc-500">
            <span className="h-px flex-1 bg-zinc-800" />
            <span>ou e-mail</span>
            <span className="h-px flex-1 bg-zinc-800" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {view === 'signup' && (
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Seu nome"
                className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-600 transition-colors"
              />
            )}

            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="E-mail"
              autoComplete="email"
              required
              className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-600 transition-colors"
            />

            {view !== 'forgot' && (
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={view === 'signup' ? 'Senha (mínimo 6 caracteres)' : 'Senha'}
                autoComplete={view === 'signup' ? 'new-password' : 'current-password'}
                required
                className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-600 transition-colors"
              />
            )}

            {(error || notice) && (
              <p role="alert" className="text-xs text-red-200 bg-red-950/50 border border-red-900/70 rounded-lg px-3 py-2">
                {error || notice}
              </p>
            )}

            {success && (
              <p className="text-xs text-emerald-200 bg-emerald-950/40 border border-emerald-900/60 rounded-lg px-3 py-2">
                {success}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
            >
              {busy
                ? 'Aguarde...'
                : view === 'login'
                  ? 'Entrar'
                  : view === 'signup'
                    ? 'Criar conta'
                    : 'Enviar link'}
            </button>
          </form>

          <div className="flex items-center justify-between text-xs pt-1">
            {view === 'login' ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setView('signup');
                    setError(null);
                    setSuccess(null);
                  }}
                  className="text-red-400 hover:text-red-300 font-medium"
                >
                  Criar conta
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setView('forgot');
                    setError(null);
                    setSuccess(null);
                  }}
                  className="text-zinc-400 hover:text-white"
                >
                  Esqueci a senha
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setView('login');
                  setError(null);
                  setSuccess(null);
                }}
                className="text-red-400 hover:text-red-300 font-medium"
              >
                Voltar ao login
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
