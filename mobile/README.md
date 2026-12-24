# TROPA AI Mobile (Android) — v5.2.0

Aplicativo **nativo em Kotlin + Jetpack Compose** (sem WebView), integrado ao **TROPA AI Desktop (Windows)** e ao site oficial existente.

## Como compilar o APK

### Opção 1: GitHub Actions (automático, em paralelo ao Windows)
O workflow `.github/workflows/build-android.yml` valida toda a configuração Firebase antes de compilar em `ubuntu-latest`, sem modificar `.github/workflows/build-windows.yml`.

Artefatos gerados (após validação aprovada):
- `TROPA-AI-Android-debug.apk`
- `TROPA-AI-Android-release.apk` (quando os Secrets de assinatura estão configurados)

### Opção 2: Android Studio (local)
Coloque o `google-services.json` real em `mobile/app/google-services.json` (arquivo ignorado pelo Git), abra a pasta `mobile/` no Android Studio (JDK 17 + Android SDK 35) e rode **Build → Build APK(s)**.

## Secrets necessários no GitHub Actions

Em **Settings → Secrets and variables → Actions** do repositório:

| Secret | Obrigatório | Uso |
| --- | --- | --- |
| `ANDROID_GOOGLE_SERVICES_JSON_BASE64` | **Sim** | `google-services.json` real contendo **ambos** os packages (`com.tropaai.mobile` e `com.tropaai.mobile.debug`), `client_type: 3` (Web OAuth) e `client_type: 1` (SHA-1) |
| `TROPA_GOOGLE_WEB_CLIENT_ID` | Opcional | Override do Web OAuth Client ID (por padrão o app lê `@string/default_web_client_id` gerado diretamente do `google-services.json`) |
| `TROPA_SITE_URL` | Opcional | URL `https://` oficial do site (padrão: `https://tropa-ai.up.railway.app`) |
| `TROPA_API_BASE_URL` | Opcional | URL `https://` do backend relay `/api/devices/*` (padrão: `https://tropa-ai.up.railway.app`) |
| `ANDROID_KEYSTORE_BASE64` | Para Release assinado | Keystore `.jks` de produção codificado em Base64 |
| `ANDROID_KEYSTORE_PASSWORD` | Para Release assinado | Senha da keystore |
| `ANDROID_KEY_ALIAS` | Para Release assinado | Alias da chave de assinatura |
| `ANDROID_KEY_PASSWORD` | Para Release assinado | Senha da chave |

## Checklist obrigatório no Firebase Console (`gen-lang-client-0277736051`)

1. **Authentication → Método de login**: ative **E-mail/senha** e **Google**.
2. **Configurações do projeto → Geral → Seus apps**:
   - Mantenha/adicione o app Android **`com.tropaai.mobile`** (release).
   - Mantenha/adicione o app Android **`com.tropaai.mobile.debug`** (debug).
   - Em cada app Android, cadastre as impressões digitais **SHA-1** e **SHA-256** do certificado de assinatura correspondente (`keytool -list -v -keystore <arquivo.jks> -alias <alias>`).
   - Observação: runners do GitHub Actions geram um `debug.keystore` novo a cada execução; para testar Login com Google de forma estável, use o **APK release assinado** com sua keystore fixa registrada no Firebase.
3. Baixe o novo `google-services.json` (ele deve conter `com.tropaai.mobile`, `com.tropaai.mobile.debug`, `oauth_client` tipo `3` e tipo `1`), converta para Base64 sem quebras de linha e atualize o Secret `ANDROID_GOOGLE_SERVICES_JSON_BASE64`.

## Permissões Android utilizadas (mínimas)
- `INTERNET` — comunicação HTTPS segura com Firebase e relay TROPA.
- `RECORD_AUDIO` — comandos por voz no Chat (solicitado em runtime).
- `POST_NOTIFICATIONS` — alertas de tarefas e alarmes locais.
- `SCHEDULE_EXACT_ALARM` — disparo preciso de alarmes locais do celular.
- `RECEIVE_BOOT_COMPLETED` — suporte a alarmes locais após reinício.
- `VIBRATE` — feedback tátil de alarmes e notificações.

Nenhuma permissão de contatos, SMS ou localização é solicitada.
