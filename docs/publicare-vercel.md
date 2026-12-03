# Publicare pe Vercel (link public permanent)

Rezultat: un link `https://…vercel.app` care merge oricând, fără laptopul tău pornit. Gratuit (planurile Hobby la Vercel și Free la Supabase), fără card.

**Ce e și ce nu e:** un **demo public**. Plățile sunt simulate, datele sunt fictive, oricine are linkul poate folosi conturile de demo. Nu pune nimic real în el.

## Calea scurtă (recomandată): 3 comenzi

```
npm run deploy:prepare     # scrie .env.vercel și .env.deploy, cu chei NOI de semnare și CRON_SECRET generate
npm run deploy:check       # spune, pe nume, ce mai ai de completat (nu afișează valori)
npm run deploy:db          # migrări + date de demo pe baza online (3 pași, se oprește la prima eroare)
```

Completezi doar 4 valori: în `.env.vercel` cele trei de la Supabase (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`), în `.env.deploy` adresa *Session pooler* (`SUPABASE_DB_URL`). Apoi lipești `.env.vercel` în Vercel (Settings → Environment Variables → Import), dezactivezi Deployment Protection și faci Redeploy. Pașii de mai jos explică același lucru în detaliu.

## Ce poate face fiecare

| Pas | Cine | De ce |
|---|---|---|
| Creezi cont Supabase și proiect | **tu** | cont și parolă ale tale |
| Creezi cont Vercel și legi proiectul | **tu** | cont și autorizare GitHub ale tale |
| Copiezi 4 chei din Supabase în Vercel | **tu** | sunt secrete; nu le trimiți în chat |
| Rulezi migrările și seed-ul pe baza online | **eu** (după ce îmi dai parola bazei, local, în `.env.deploy`) sau **tu** cu 3 comenzi | |
| Verific că merge, de la un browser real | **eu** | |

## Pasul 1. Supabase (≈ 4 minute) — tu

1. https://supabase.com → **New project**. Nume: `tessera-demo`. Alege o regiune apropiată (Frankfurt). **Salvează parola bazei de date** (o vei folosi o singură dată, la pasul 3).
2. Așteaptă ~2 minute până se creează.
3. **Project Settings → API**: notează `Project URL` și cheile `anon` și `service_role`.
4. **Project Settings → Database → Connection string → URI** (varianta *Session pooler*, port 5432 sau 6543). Notează-l.

## Pasul 2. Chei de semnare pentru bilete — local, 10 secunde

```
npm run keys:generate
```

Îți afișează `QR_SIGNING_PRIVATE_KEY_B64` și `QR_PUBLIC_KEYS_JSON`. **Folosește chei NOI pentru online**, nu cele din `.env.local` (cele locale nu trebuie să ajungă pe un server public).

## Pasul 3. Baza de date online — local, în 4 pași

Aici pui tabelele și datele fictive în baza Supabase online. **Parola bazei nu trece prin nimeni altcineva decât prin calculatorul tău.**

**3.1 Adresa de conexiune.** În Supabase: **Connect** (butonul de sus) → **Session pooler** → copiezi adresa care arată ca:

```
postgresql://postgres.xxxxxxxx:[YOUR-PASSWORD]@aws-0-eu-central-1.pooler.supabase.com:5432/postgres
```

Înlocuiești `[YOUR-PASSWORD]` cu parola bazei (cea salvată la crearea proiectului). Dacă parola are caractere speciale (`@ : / # ? %`), trebuie scrise codificat (de exemplu `@` devine `%40`); cel mai simplu e să **resetezi parola** (Project Settings → Database → Reset database password) și să-ți generezi una doar din litere și cifre.

**3.2 Fișierul `.env.deploy`** în rădăcina proiectului (ignorat de git, ca `.env.local`). **Atât, nimic mai mult**: migrările și datele nu au nevoie de cheile API.

```
SUPABASE_DB_URL=<adresa de la 3.1, cu parola pusă>
APP_ENV=demo
SEED_DEMO_PASSWORD=Demo!2026
```

**3.3 Tabelele (migrările).** Mai întâi o probă care **nu schimbă nimic**, ca să vezi că adresa e bună și ce se va aplica:

```
npx supabase db push --dry-run --remote=<aceeași adresă de la 3.1>
```

Trebuie să listeze cele 39 de migrări. Dacă dă o eroare de conexiune, adresa sau parola sunt greșite și **nu s-a schimbat nimic**. Dacă arată corect, rulezi aceeași comandă fără `--dry-run` și cu `--yes` (Supabase cere confirmare explicită pentru baze online):

```
npx supabase db push --yes --remote=<aceeași adresă de la 3.1>
```

**3.4 Datele de demo** (conturile, evenimentele, vânzările fictive; durează ~30 de secunde):

```
node --env-file=.env.deploy node_modules/tsx/dist/cli.mjs scripts/seed/index.ts --reset
```

> **Seed-ul refuză baze neconfigurate ca demo** (protecție împotriva rulării pe o bază reală). `APP_ENV=demo` din `.env.deploy` este ce îl lasă să continue. Dacă tot refuză, mesajul spune exact de ce.
>
> **Singurul pas netestat de mine.** Seed-ul creează conturile de demo scriind direct în `auth.users` și `auth.identities` (așa face și local). Pe Supabase cloud, conexiunea cu parola bazei folosește rolul `postgres`, care are drepturi pe schema `auth`, deci ar trebui să meargă, **dar nu am avut un proiect online pe care să încerc**. Dacă primești `permission denied for table users` sau `permission denied for schema auth`: folosește adresa *Session pooler* (nu *Transaction*), verifică că parola e a utilizatorului `postgres`, și trimite-mi mesajul exact; îl rezolv în aceeași zi (alternativa e să creez conturile prin API-ul de administrare Supabase, care are cheia `service_role`).
>
> **`pg_cron`** (eliberarea automată a rezervărilor expirate, în fiecare minut) se activează singură dacă proiectul îl are. Dacă nu, migrarea trece fără eroare, iar aplicația funcționează la fel: rezervările expirate se eliberează oricum la citire și printr-un job zilnic.

## Pasul 4. Vercel (≈ 3 minute) — tu

1. Pune proiectul pe GitHub (repo privat e suficient). Acum folderul nu are un remote.
2. https://vercel.com → **Add New → Project** → alege repo-ul. Framework: Next.js (detectat singur).
3. **Environment Variables** (Production): adaugă exact acestea.

| Variabilă | Valoare |
|---|---|
| `APP_ENV` | `demo` |
| `NEXT_PUBLIC_SITE_URL` | `https://<numele-proiectului>.vercel.app` (îl afli la primul deploy; apoi îl pui și redeploy) |
| `ALLOWED_ORIGINS` | aceeași adresă ca mai sus |
| `NEXT_PUBLIC_SUPABASE_URL` | Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | cheia `anon` |
| `SUPABASE_SERVICE_ROLE_KEY` | cheia `service_role` (**secretă**) |
| `QR_SIGNING_PRIVATE_KEY_B64` | de la pasul 2 (**secretă**) |
| `QR_PUBLIC_KEYS_JSON` | de la pasul 2 |
| `QR_SIGNING_KID` | `k1` |
| `CRON_SECRET` | un șir aleator de minimum 32 de caractere (**secret**) |
| `PAYMENT_PROVIDER` | `mock` |
| `ASK_MODE` | `rules` |

Opțional, pentru extrele din demo (hartă, analiză, coduri promo, pagina organizatorului, duplicare, recomandări, anularea unui eveniment): `FEATURE_MAP`, `FEATURE_ANALYTICS`, `FEATURE_PROMO`, `FEATURE_ORG_PAGE`, `FEATURE_DUPLICATE`, `FEATURE_REFERRAL`, `FEATURE_CANCEL_EVENT`, fiecare cu valoarea `true`. Se aplică doar la un deploy nou (`FEATURE_MAP` e citită la build).

**Nu adăuga** `SUPABASE_DB_URL`, `SEED_DEMO_PASSWORD`, `DEMO_HOLD_SECONDS` sau `DEMO_DOOR_ALWAYS_OPEN`.

**Chei Supabase:** cheile noi (`sb_publishable_…`, `sb_secret_…`) pot fi respinse cu „Invalid JWT". Dacă apare, folosește cheile din fila **Legacy anon, service_role API keys** (încep cu `eyJ…`).

**Alte setări care strică linkul public dacă lipsesc:**
- Vercel → Settings → **Deployment Protection**: dezactivează *Vercel Authentication* pentru Production.
- Supabase → Authentication → Providers → Email: dezactivează *Confirm email* (altfel conturile noi cer confirmare prin email). Conturile de demo nu sunt afectate.
- Orice variabilă schimbată se aplică doar după **Redeploy**.

**Dacă ceva pică după deploy:** în Vercel → Runtime Logs caută linia `database_error`. `pg_code` `PGRST202` = baza online nu are tabele (pasul 3 nefăcut); o cheie respinsă apare ca `PGRST301` sau „Invalid API key".

4. **Deploy.** După primul deploy, copiezi adresa în `NEXT_PUBLIC_SITE_URL` și `ALLOWED_ORIGINS` și faci **Redeploy**. Fără asta, paginile se văd, dar fiecare click (login, cumpărare) primește eroare 403: aplicația acceptă acțiuni doar de la adresele din `ALLOWED_ORIGINS`.

## Pasul 5. Verificare înainte să trimiți linkul

Înainte de deploy, local: `npm run check:build-clean`. Construiește aplicația fără nicio cheie, ca Vercel, și pică dacă ceva citește configurația în timpul build-ului (eroarea de pe Vercel: „Invalid environment configuration” în timpul `npm run build`). A prins deja două astfel de locuri.


Cu variabilele din Vercel încărcate local (sau doar cele de mai sus într-un fișier):

```
npm run predeploy -- --demo
```

Trebuie să spună „Ready to deploy”. Apoi deschide linkul și parcurge `docs/demo-script.md`. Dacă-mi dai adresa, rulez eu același parcurs într-un browser real și îți spun ce nu merge.

## Limitări de știut

- **Camera de la Door** are nevoie de `https`, pe care Vercel îl oferă. Merge și pe telefon.
- **Ask** rămâne în varianta cu reguli (nu avem cheie validă Anthropic). **Plățile sunt simulate.**
- **Joburile:** Vercel Hobby rulează cron doar o dată pe zi (rambursări, reconciliere); eliberarea rezervărilor în fiecare minut vine din baza de date (`pg_cron`), nu din Vercel.
- **Datele se consumă:** oricine cumpără bilete le epuizează. Pentru a reveni la început, rulezi din nou seed-ul din pasul 3.
- **Calendarul demo** e ancorat în săptămâna 29 nov – 5 dec 2026; seed-ul îl mută automat cu săptămâni întregi dacă e rulat mai târziu.
