# Publicare pe Vercel (link public permanent)

Rezultat: un link `https://…vercel.app` care merge oricând, fără laptopul tău pornit. Gratuit (planurile Hobby la Vercel și Free la Supabase), fără card.

**Ce e și ce nu e:** un **demo public**. Plățile sunt simulate, datele sunt fictive, oricine are linkul poate folosi conturile de demo. Nu pune nimic real în el.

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

## Pasul 3. Baza de date online — local, 3 comenzi

Creează un fișier `.env.deploy` în rădăcina proiectului (este ignorat de git, ca `.env.local`) cu:

```
SUPABASE_DB_URL=<connection string de la pasul 1.4>
APP_ENV=demo
SEED_DEMO_PASSWORD=Demo!2026
NEXT_PUBLIC_SUPABASE_URL=<Project URL>
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon>
SUPABASE_SERVICE_ROLE_KEY=<service_role>
```

Apoi:

```
npx supabase link --project-ref <ref-ul-proiectului>
npx supabase db push
```

`db push` aplică cele 39 de migrări pe baza online. Apoi marchezi baza ca „demo” și încarci datele fictive:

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

**Nu adăuga** `SUPABASE_DB_URL`, `SEED_DEMO_PASSWORD`, `DEMO_HOLD_SECONDS` sau `DEMO_DOOR_ALWAYS_OPEN`.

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
