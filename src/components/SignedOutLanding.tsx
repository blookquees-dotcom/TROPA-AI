import { useRef, useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import type { User } from 'firebase/auth';
import { GoogleSignInButton } from './GoogleSignInButton';
import {
  GOOGLE_LOGIN_ENABLED,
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
  onAuthSuccess?: (user: User) => void;
  isGoogleSigningIn: boolean;
  notice: string | null;
}

export function SignedOutLanding({
  onGoogleSignIn,
  onAuthSuccess,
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
  const submitLockRef = useRef(false);
  const isDesktop = isDesktopOAuthAvailable();
  const isLocked = busy || isGoogleSigningIn;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || isGoogleSigningIn) return;

    setError(null);
    setSuccess(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Informe seu e-mail.');
      return;
    }
    if (view !== 'forgot' && !password) {
      setError('Informe sua senha.');
      return;
    }
    if (view === 'signup' && password.length < 6) {
      setError('A senha precisa ter pelo menos 6 caracteres.');
      return;
    }

    submitLockRef.current = true;
    setBusy(true);
    try {
      if (view === 'login') {
        const user = await emailSignIn(trimmedEmail, password);
        onAuthSuccess?.(user);
      } else if (view === 'signup') {
        const user = await emailSignUp(name, trimmedEmail, password);
        setSuccess('Conta criada! Enviamos um link de verificação para seu e-mail.');
        onAuthSuccess?.(user);
      } else {
        await sendPasswordReset(trimmedEmail);
        setSuccess('Enviamos um e-mail para redefinir sua senha.');
      }
    } catch (err: any) {
      setError(translateFirebaseAuthError(err));
    } finally {
      submitLockRef.current = false;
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
          {GOOGLE_LOGIN_ENABLED && (
            <>
              <div className="flex flex-col gap-2">
                <GoogleSignInButton
                  onClick={onGoogleSignIn}
                  disabled={isLocked}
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
              </div>

              <div className="flex items-center gap-3 text-[11px] text-zinc-500">
                <span className="h-px flex-1 bg-zinc-800" />
                <span>ou e-mail</span>
                <span className="h-px flex-1 bg-zinc-800" />
              </div>
            </>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {view === 'signup' && (
              <input
                type="text"
                value={name}
                disabled={isLocked}
                onChange={(e) => setName(e.target.value)}
                placeholder="Seu nome"
                className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-600 disabled:opacity-60 transition-colors"
              />
            )}

            <input
              type="email"
              value={email}
              disabled={isLocked}
              onChange={(e) => {
                setEmail(e.target.value);
                if (error) setError(null);
              }}
              placeholder="E-mail"
              autoComplete="email"
              required
              className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-600 disabled:opacity-60 transition-colors"
            />

            {view !== 'forgot' && (
              <input
                type="password"
                value={password}
                disabled={isLocked}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={view === 'signup' ? 'Senha (mínimo 6 caracteres)' : 'Senha'}
                autoComplete={view === 'signup' ? 'new-password' : 'current-password'}
                required
                className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-600 disabled:opacity-60 transition-colors"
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
              disabled={isLocked}
              className="w-full px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {busy
                  ? view === 'login'
                    ? 'Entrando...'
                    : view === 'signup'
                      ? 'Criando conta...'
                      : 'Enviando...'
                  : view === 'login'
                    ? 'Entrar'
                    : view === 'signup'
                      ? 'Criar conta'
                      : 'Enviar link'}
              </span>
            </button>
          </form>

          <div className="flex items-center justify-between text-xs pt-1">
            {view === 'login' ? (
              <>
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => {
                    setView('signup');
                    setError(null);
                    setSuccess(null);
                  }}
                  className="text-red-400 hover:text-red-300 disabled:opacity-50 font-medium"
                >
                  Criar conta
                </button>
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => {
                    setView('forgot');
                    setError(null);
                    setSuccess(null);
                  }}
                  className="text-zinc-400 hover:text-white disabled:opacity-50"
                >
                  Esqueci a senha
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={isLocked}
                onClick={() => {
                  setView('login');
                  setError(null);
                  setSuccess(null);
                }}
                className="text-red-400 hover:text-red-300 disabled:opacity-50 font-medium"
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
