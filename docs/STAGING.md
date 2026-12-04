# Staging — Skibidi Orders

Ambiente separato dalla produzione. Il progetto Supabase di produzione è `zqubwvhstobaugifzoyb`. Non va modificato da qui: niente SQL, niente migration, niente Auth, niente deploy di Production.

Il sito di produzione è `https://skibidi-eight-virid.vercel.app`. Gli e2e non vanno lanciati contro quell’URL.

## Cosa c’è in questo branch

Parte da `cursor/carmine-local-changes-2026-12-01` (PR #64, `37335a9`): ordini, tab «I miei ordini», tracking senza ordine.

In più, solo quello che serve a uno staging usabile del prodotto attuale (asporto, pagamento in cassa, login Google in produzione):

- L’app legge un Supabase qualsiasi da env (URL + anon key, oppure publishable key se l’anon è vuota).
- Con `EXPO_PUBLIC_APP_ENV=staging` e un URL che **non** è la produzione: badge «STAGING · dati finti», login email+password di prova, Turnstile spento anche se la site key è impostata, Chiama/WhatsApp verso un numero finto (`+390000000000`).
- Se il flag è `staging` ma URL o chiave sono di produzione, l’app non parte.
- Su tracking consegna, Chiama e WhatsApp sono link veri (`tel:` e `wa.me`). In un build non-staging usano il numero pubblico di Ambrosia. Non partono messaggi da soli.
- Skibidi Coin resta nel codice. Se le migration Coin non sono applicate, la scheda dice che non è attivo invece di rompere l’account.

## Cosa è stato lasciato fuori

| PR | Perché |
| --- | --- |
| #60 revert Coin | Non serve per asporto e cassa. Togliere Coin da questo branch lo toglierebbe anche da `main` se la PR venisse unita. Senza le migration la UI non blocca l’uso. |
| #61 email + WhatsApp | Il bottone è stato rifatto qui come link, senza la edge function Resend e senza la migration `confirmation_email_sent_at`. Quella PR dipende dal revert Coin, non è applicabile in modo pulito e invierebbe mail vere se qualcuno mettesse `RESEND_API_KEY`. |
| #62 UX 20 principi | Non blocca ordine, cassa o login. È grande e parte dal revert Coin. |
| #53 privilegi anon | Utile, ma non blocca lo staging. La tabella dei grant è precedente alle tabelle Coin: applicarla così lascerebbe quelle tabelle con i grant larghi. Resta sulla sua PR. |
| #56 GDPR | Conflitti, testo legale ancora in bozza, non serve per ordinare e pagare in cassa. |

I 12 e2e Playwright che falliscono su `main` (auth, checkout, menu, landing, kiosk, uno di security) aprono il menu o la landing contro un backend non mockato. In CI non girano. Non sono un bug del flusso asporto una volta che lo staging ha listino e utenti. Non li ho cambiati, e non vanno lanciati contro la produzione.

## Variabili Vercel

Impostale sull’ambiente **Preview** (e, se lo crei, su un ambiente custom tipo Staging). Non toccare **Production**.

L’app legge questi nomi:

| Variabile | Valore staging |
| --- | --- |
| `EXPO_PUBLIC_SUPABASE_URL` | `https://<ref-staging>.supabase.co` |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | anon key dello staging. In alternativa, se questa è vuota, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` |
| `EXPO_PUBLIC_APP_ENV` | `staging` |
| `EXPO_PUBLIC_COMPANY_ID` | `00000000-0000-0000-0000-000000000001` |
| `EXPO_PUBLIC_FISCAL_MOCK_MODE` | `true` |
| `EXPO_PUBLIC_FISCAL_ENABLED` | `false` |
| `EXPO_PUBLIC_PAYMENT_GATEWAY_ENABLED` | `false` |

Non impostare, sullo staging:

- `RESEND_API_KEY` (non c’è un mittente email in questo codice; non va aggiunta)
- `SUPABASE_SERVICE_ROLE_KEY` (non finisce nel client, e non va committata)
- `EXPO_PUBLIC_TURNSTILE_SITE_KEY` (in più, con `APP_ENV=staging` il widget resta spento anche se la chiave c’è)
- `EXPO_PUBLIC_ENABLE_ADMIN_PASSWORD_LOGIN` non è necessario: il form di prova compare da solo con `APP_ENV=staging`

`EXPO_PUBLIC_ENABLE_ADMIN_PASSWORD_LOGIN=true` accende ancora il form admin su `/login?admin=1`, che disconnette chi non è admin. Sullo staging usa il form «Accesso di prova».

## Schema

Le migration in `supabase/migrations/` sono state scritte sopra un database che esiste già (produzione). Un progetto vuoto non ha `companies` e diverse funzioni (`is_admin()`, `get_my_company_id()`) nascono in file successivi a chi le usa. Non ho applicato nulla su `zqubwvhstobaugifzoyb`.

Sul progetto **nuovo** «SKIBIDI ORDERS STAGING»:

1. Non lanciare `supabase db push` collegato alla produzione.
2. Applica prima `supabase-schema.sql` (tabelle base). Poi le migration in ordine di nome file.
3. Se una migration si ferma perché manca `companies` o un’altra tabella storica, fermati e dimmelo: va aggiunto il pezzo mancante nel bootstrap, non va «aggiustato» sulla produzione.
4. Le migration Coin (`20261112020000`, `20261112030000`, `20261112040000`) **non** sono su produzione. Sullo staging puoi applicarle: i punti funzionano. Se non le applichi, l’account mostra «Skibidi Coin non è attivo» e il resto dell’app resta usabile.
5. `require_turnstile` resta `false` (è il default). Non deployare `verify-turnstile` sullo staging.

## Seed e account

Catalogo corto, stile Ambrosia (Margherita, Diavola, Acqua), non il listino vero. Otto ordini `FAKE #1`…`FAKE #8` a nome «Cliente Finto Staging», telefono `+390000000001`, nota «ORDINE FINTO STAGING». Stati: pending, accepted, preparing, ready, delivered, rejected, cancelled, e un delivery ancora pending.

Account (email del dominio riservato `.test`, non recapitano):

- `staging-customer@skibidi.test` — cliente
- `staging-admin@skibidi.test` — admin e cucina (in questa app la cucina è il ruolo `admin`)

Password di default, solo per questi account: `StagingOnly-2026!`  
Oppure `STAGING_CUSTOMER_PASSWORD` e `STAGING_ADMIN_PASSWORD` nell’ambiente del comando, non nel repo.

### Comando (preferito)

Sul progetto staging, Authentication → Providers → **Email** abilitato. Non farlo sulla produzione (lì il login resta solo Google).

```bash
EXPO_PUBLIC_APP_ENV=staging \
EXPO_PUBLIC_SUPABASE_URL=https://<ref-staging>.supabase.co \
EXPO_PUBLIC_SUPABASE_ANON_KEY=<anon-staging> \
SUPABASE_SERVICE_ROLE_KEY=<service-role-staging> \
STAGING_SEED_CONFIRM=SKIBIDI-ORDERS-STAGING \
node scripts/seed-staging.mjs
```

Lo script esce subito se URL, anon/publishable o service role contengono `zqubwvhstobaugifzoyb` o `skibidi-eight-virid.vercel.app`. La service role non viene stampata.

Poi, nell’app di staging: `/login` → «Accesso di prova».

### Ripiego SQL editor

Solo nel SQL editor dello staging, dopo aver creato i due utenti a mano (Add user, Auto Confirm) con quelle email:

1. Apri `supabase/seed-staging.sql`.
2. Sostituisci `REPLACE_WITH_STAGING_PROJECT_REF` con il ref dello staging. Se ci metti `zqubwvhstobaugifzoyb` lo script si rifiuta.
3. Eseguilo lì. Non è una migration.

Il listino completo opzionale è `supabase/seed-ambrosia-menu.sql` (cerca un’azienda che si chiama esattamente «Pizzeria Ambrosia»). Solo sullo staging, e prima del seed degli ordini se vuoi entrambi: quel file disattiva i prodotti che non sono nel listino ufficiale.

## Notifiche

In questo codice non c’è invio Resend, SMS o WhatsApp automatico. `realNotificationsEnabled()` in `lib/config/runtimeEnv.ts` è falso quando lo staging è attivo: un invio futuro deve passare di lì. Turnstile è spento. I link Chiama/WhatsApp di staging non usano il numero della pizzeria.

Non impostare `RESEND_API_KEY` sulle env di Preview/Staging.
