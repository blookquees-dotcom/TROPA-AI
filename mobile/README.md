# TROPA AI Mobile (Android) — v5.2.0

Aplicativo **nativo em Kotlin + Jetpack Compose** (sem WebView), integrado ao **TROPA AI Desktop (Windows)** e ao site oficial existente.

## Como compilar o APK

### Opção 1: GitHub Actions (automático, em paralelo ao Windows)
O workflow `.github/workflows/build-android.yml` compila automaticamente em `ubuntu-latest` sem modificar `.github/workflows/build-windows.yml`.

Artefatos gerados:
- `TROPA-AI-Android-debug.apk`
- `TROPA-AI-Android-release.apk` (somente quando os Secrets de assinatura reais estiverem configurados)

### Opção 2: Android Studio (local)
Abra a pasta `mobile/` no Android Studio (JDK 17 + Android SDK 35) e rode **Build → Build APK(s)**.

## Secrets necessários no GitHub Actions

Em **Settings → Secrets and variables → Actions** do repositório:

| Secret | Obrigatório | Uso |
| --- | --- | --- |
| `ANDROID_GOOGLE_SERVICES_JSON_BASE64` | Sim (para Login Firebase/Google real) | Conteúdo do `google-services.json` do app Android (`com.tropaai.mobile`) codificado em Base64 |
| `TROPA_GOOGLE_WEB_CLIENT_ID` | Opcional (tem fallback do projeto atual) | Web OAuth Client ID do Firebase para o Google Credential Manager |
| `TROPA_SITE_URL` | Opcional | URL do site oficial existente (para Custom Tab de recuperação de conta) |
| `TROPA_API_BASE_URL` | Opcional | URL HTTPS do backend relay `/api/devices/*` |
| `ANDROID_KEYSTORE_BASE64` | Para Release assinado | Keystore `.jks` de produção codificado em Base64 |
| `ANDROID_KEYSTORE_PASSWORD` | Para Release assinado | Senha da keystore |
| `ANDROID_KEY_ALIAS` | Para Release assinado | Alias da chave de assinatura |
| `ANDROID_KEY_PASSWORD` | Para Release assinado | Senha da chave |

### Ativando Login com Google no Android
1. No Firebase Console (`gen-lang-client-0277736051`), adicione um app Android com package name `com.tropaai.mobile` (e `com.tropaai.mobile.debug` para builds de teste).
2. Cadastre a impressão digital **SHA-256** (debug/release keystore) nas configurações do app Android no Firebase Console.
3. Baixe o `google-services.json`, converta para Base64 e salve no Secret `ANDROID_GOOGLE_SERVICES_JSON_BASE64`.

## Permissões Android utilizadas (mínimas)
- `INTERNET` — comunicação HTTPS com Firebase e relay TROPA.
- `RECORD_AUDIO` — comandos por voz no Chat (solicitado em runtime).
- `POST_NOTIFICATIONS` — alertas de tarefas e alarmes locais.
- `SCHEDULE_EXACT_ALARM` — disparo preciso de alarmes locais do celular.
- `RECEIVE_BOOT_COMPLETED` — suporte a alarmes locais após reinício.
- `VIBRATE` — feedback tátil de alarmes e notificações.

Nenhuma permissão de contatos, SMS ou localização é solicitada.
