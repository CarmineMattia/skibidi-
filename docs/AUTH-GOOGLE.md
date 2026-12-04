# Accesso cliente: Google e magic link email

«Continua con Google» resta. In più, su `/login`, c’è «Accedi via email»:
`signInWithOtp` (magic link), senza campo password e senza login di prova.
Il menu resta navigabile senza login; checkout e ordine richiedono
un utente autenticato (`/modal` e `/one-screen-checkout` reindirizzano a `/login`).

## Dove torna il cliente

Google (`redirectTo`) e il magic link (`emailRedirectTo`) usano la stessa URL,
costruita sull’origine aperta in quel momento:

- percorso esatto: `{origin}/login`
- niente query string nell’URL da allowlist (Supabase aggiunge da solo l’hash con i token)

Prima del test dal telefono, in Authentication → URL Configuration del progetto
di staging, aggiungere la riga esatta della preview, per esempio:

- `https://<host-della-preview>/login`

Già previsti per lo sviluppo locale, se il dev server è sulla porta 8081:

- `http://localhost:8081/login`
- `http://127.0.0.1:8081/login`

Niente wildcard. Il deep link nativo resta `pizzeriaambrosia://login`.

Il carrello di questo browser resta in `localStorage` (`ambrosia.cart.v1`) e
non si cancella al login. Se il cliente era al checkout, `ambrosia.authReturn.v1`
vale `/modal` (checkout standard, anche dal menu) oppure `/one-screen-checkout`.
Google, nello stesso browser, riapre quel percorso. Il redirect resta
esattamente `{origin}/login`: niente query string e niente carrello nell’hash,
perché l’hash è dei token.

Il link dell’email va aperto su questo telefono. L’app della posta spesso lo
apre in un browser diverso da quello che ha chiesto il link: quel browser ha
la sessione e non ha il `localStorage` del carrello. Prima di inviare il link,
se il carrello non è vuoto, l’app chiama `stash_checkout_for_email` e scrive
carrello e percorso su `public.checkout_auth_stash`, chiave l’email
normalizzata, scadenza 30 minuti. Dopo la sessione, solo se l’arrivo è un
magic link (`type=magiclink` o `type=signup`, letti prima che il client
cancelli l’hash), l’app chiama `claim_checkout_stash`. La funzione usa l’email
del JWT, non un’email passata dal client, cancella la riga e restituisce il
carrello. Un altro account non lo riceve. Il ruolo `anon` non può leggere la
tabella. La riga si consuma una volta. Se non c’è nulla da riprendere, resta
il percorso in `localStorage` di quel browser. Un ordine WhatsApp già
memorizzato (`ambrosia.whatsappOrderReturn.v1`) ha la precedenza e torna a
`/ordine-whatsapp`.

La migration `supabase/migrations/20261204161000_checkout_auth_stash.sql` è nel
repo e non è stata applicata. Va eseguita a mano sul database di staging,
prima della prova dal telefono, e non su produzione. Dopo l’esecuzione, sul
SQL editor di staging: `NOTIFY pgrst, 'reload schema';`. Chiunque conosca
l’email può sovrascrivere la riga ancora non consumata; non può leggerla. Il
client del cliente riscrive la propria riga subito prima di inviare il link.

Rollback, solo se quella migration è stata applicata:

```sql
DROP FUNCTION IF EXISTS public.claim_checkout_stash();
DROP FUNCTION IF EXISTS public.stash_checkout_for_email(text, jsonb, text);
DROP FUNCTION IF EXISTS public.checkout_stash_cart_ok(jsonb);
DROP TABLE IF EXISTS public.checkout_auth_stash;
```

Questa PR non cambia le impostazioni Auth. Sul progetto di staging, perché il
link parta, il provider Email va lasciato in grado di inviare il magic link e
la redirect URL della preview va aggiunta a mano. Non accendere
`EXPO_PUBLIC_ENABLE_ADMIN_PASSWORD_LOGIN`: il form password resta solo per
`/login?admin=1` e solo se quel flag è già true.

## Configurazione da fare (non ancora fatta)

### Google Cloud Console
1. APIs & Services → OAuth consent screen: tipo *External*, nome "Pizzeria Ambrosia",
   email di supporto, dominio dell'app; scope `openid`, `email`, `profile`. Pubblicarla
   (in "Testing" entrano solo gli utenti di test).
2. Credentials → Create OAuth client ID → *Web application*.
   - Authorized JavaScript origins: `https://skibidi-eight-virid.vercel.app` (+ dominio
     definitivo, + `http://localhost:8081` per lo sviluppo).
   - Authorized redirect URIs: `https://zqubwvhstobaugifzoyb.supabase.co/auth/v1/callback`
3. Copiare Client ID e Client Secret.

### Supabase (progetto zqubwvhstobaugifzoyb)
1. Authentication → Sign In / Providers → **Google**: abilitare, incollare Client ID e Secret.
2. Authentication → URL Configuration. Allowlist **esatta**, senza wildcard.
   Non inserire `https://*.vercel.app/**` né `https://*.vercel.app/login`: un
   progetto Vercel di un altro account potrebbe ricevere il redirect.
   - Site URL: `https://skibidi-eight-virid.vercel.app`
   - Redirect URLs, una riga per URL:
     - `https://skibidi-eight-virid.vercel.app/login`
     - `http://localhost:8081/login`
     - `http://localhost:8081`
     - `http://127.0.0.1:8081/login`
     - `http://127.0.0.1:8081`
     - `pizzeriaambrosia://login` (deep link dell'app nativa, non è un wildcard)
   Se il dev server Expo stampa un'altra porta, aggiungere quell'origine scritta
   per intero (`http://localhost:PORTA/login`). Non usare un pattern.
3. **Anonymous sign-ins**: disattivato.
4. **Email provider**: se si usa l'accesso admin con password (vedi sotto) resta attivo ma
   con **Allow new users to sign up disattivato**, così `admin@skibidi.com` può
   ancora entrare e nessuno crea un account email nuovo. Se l'admin entra con Google,
   l'Email provider si può disattivare del tutto.
5. **Protezione password** (Authentication → Attack Protection / Password security):
   **Leaked password protection** acceso (controllo Have I Been Pwned).
6. **Collegamento identità** (pre-hijacking):
   - niente automatic linking di un'identità non confermata su un account esistente
     (stessa email Google / email);
   - **Secure email change** acceso, se il provider email resta acceso: la conferma
     va sia al vecchio indirizzo sia al nuovo;
   - non abilitare il phone provider.
7. **Rate limits** (Authentication → Rate Limits): non alzarli. Tenere i limiti di
   sign-in / sign-up, verifica token e refresh. Con le registrazioni email spente
   il limite di sign-up conta comunque per Google.
8. (Facoltativo, più avanti) Facebook: abilitare il provider e buildare con
   `EXPO_PUBLIC_ENABLE_FACEBOOK_LOGIN=true`. Di default il pulsante non compare.
   Aggiungere il redirect esatto del provider, non un wildcard Vercel.

## Accesso admin

**Opzione consigliata: admin via Google.** L'admin entra una volta con il suo account
Google: il trigger `handle_new_user` crea il profilo `customer`. Poi, da SQL editor,
si promuove quel profilo (non applicato da questa PR):

```sql
update public.profiles
set role = 'admin',
    company_id = (select company_id from public.profiles where email = 'admin@skibidi.com')
where email = '<account-google-admin>@gmail.com';
```

Nessuna password da custodire; `admin@skibidi.com` (password debole) può poi essere disattivato.

**Ripiego: login admin nascosto, spento di default.** Se serve ancora `admin@skibidi.com`:
buildare con `EXPO_PUBLIC_ENABLE_ADMIN_PASSWORD_LOGIN=true` e aprire `/login?admin=1`.
Il form chiama `signInWithPassword`, poi legge `profiles.role`: se non è `admin` fa subito
`signOut`. Nell'app non esiste più la registrazione con password. Prima di accenderlo
cambiare la password di `admin@skibidi.com`.

## Note
- `handle_new_user` non legge `role` né `company_id` da `raw_user_meta_data`.
  Il profilo nuovo è `customer`. La company è quella scelta dal database
  (`default_customer_company_id`: l'unica company attiva; se non ce n'è una sola,
  resta vuota). Il nome è `full_name` oppure, se manca, il `name` di Google.
  La promozione ad admin si fa dal SQL editor, come nello snippet sopra.
- Il client non aggiorna `profiles.role` né `profiles.company_id` (niente
  `setUserRole`). I grant di colonna e il trigger rifiutano la scrittura anche
  se qualcuno chiama l'API a mano.
- Il vincolo "solo utenti loggati ordinano" è nella RPC `create_order_with_items`
  (migration antiabuso). Il tracking richiede che `auth.uid()` sia il cliente
  dell'ordine oppure staff della stessa pizzeria.
