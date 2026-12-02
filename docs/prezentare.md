# Tessera — prezentare (5 minute)

> **Cum se folosește:** ~2 minute vorbit (secțiunile 1–4), apoi partajezi ecranul pentru demo (secțiunea 5, ~2,5 minute), și închei în 20 de secunde (secțiunea 6). Textul din *italic* este ce poți spune cu voce tare; restul sunt notițe pentru tine.
>
> **Înainte de a începe (30 de secunde):** rulează `npm run seed:reset` (datele de demo se consumă la teste), apoi `npm run dev` și deschide http://localhost:3000. Parola pentru toate conturile de demo: `Demo!2026`.

---

## 1. Ce este (20 de secunde)

*„Tessera este un prototip de platformă de ticketing pentru evenimente, cu trei fețe pe același cod: aplicația pentru participanți, **Studio** pentru organizatori și **Door** pentru personalul de la intrare.”*

| Cine | Ce face | Pagina |
|---|---|---|
| **Participant** | caută, cumpără (singur sau cu prietenii), are un bilet cu QR care se reîmprospătează | `/` |
| **Organizator** | creează și publică evenimente, vede vânzările, exportă participanții | `/studio` |
| **Personal la intrare** | scanează biletele cu camera, caută un invitat după nume | `/door` |

---

## 2. Cele trei idei care îl fac diferit (40 de secunde)

1. **Ask — căutare într-o propoziție.** *„Scrii «electronic în București weekendul ăsta sub 40 de euro» și primești exact evenimentele potrivite, fiecare cu motivul.”* Modelul de limbaj (când e activat) poate returna **doar filtre**; serverul face căutarea și explică din datele reale, deci nu poate inventa evenimente.
2. **Crew Plans — cumpărăm împreună.** *„O persoană rezervă 3 locuri, trimite un link, fiecare prieten plătește doar locul lui. Locurile neplătite revin automat la vânzare când expiră timpul.”*
3. **Bilet viu.** *„Codul QR se schimbă la fiecare 45 de secunde și e semnat criptografic, deci un screenshot nu mai ajută după un minut.”*

Plus un principiu de produs: **prețul afișat este prețul plătit** (taxele sunt incluse peste tot).

---

## 3. Arhitectura (60 de secunde)

```
        Browser (participant / organizator / intrare)
                          │
             Next.js 16 · App Router · TypeScript
        ┌─────────────────┼──────────────────┐
   Pagini (React 19)   Rute API (41)    Joburi programate
   randate pe server   validate cu Zod   (expirare, refund)
        └─────────────────┼──────────────────┘
                          │
              Supabase · PostgreSQL (23 tabele)
        regulile de business trăiesc AICI, în 101 funcții SQL
        securitate la nivel de rând (RLS) · pg_cron la fiecare minut
                          │
        ┌─────────────────┼──────────────────┐
   Plăți: mock (implicit)   Ask: reguli        Bilete: JWT
   + Stripe (test mode)     + model Anthropic   semnat Ed25519
```

*„Ideea centrală: **regulile care contează sunt în baza de date, nu în interfață.** Stocul, prețurile, rezervările și rambursările sunt funcții SQL care rulează într-o singură tranzacție. Aplicația Next.js doar le apelează. Așa nu putem vinde de două ori același loc, nici dacă 20 de cereri vin în aceeași milisecundă.”*

**Cinci decizii pe care merită să le menționezi (alege 2–3):**

- **Rezervare, nu cumpărare imediată.** Biletele sunt *ținute* 10 minute (15 pentru un plan de grup), cu un cronometru comun. Disponibilitatea = total − vândute − ținute, calculată live, niciodată cache.
- **Plata e tratată ca eveniment.** Rezultatul plății ajunge ca eveniment idempotent: dacă același eveniment vine de două ori, se emite **un singur** bilet. Dacă plata ajunge după expirarea rezervării, locul se re-rezervă dacă mai există; altfel banii se returnează automat.
- **Securitate în adâncime.** Row-Level Security refuză implicit; funcțiile care mișcă bani sunt apelabile doar de server; un test eșuează dacă una devine accesibilă din greșeală. Există și un scanner care verifică ce ajunge în browser (fără chei sau cod de server).
- **Totul degradează curat.** Fără cheie pentru model, Ask folosește reguli; cu cheie respinsă, tot reguli. Fără Stripe, plățile sunt simulate și ecranul spune asta.
- **Joburi la minut direct în Postgres** (`pg_cron`), fără dependență de un plan plătit de hosting.

---

## 4. Cât de sigur e (20 de secunde)

*„Nu am testat doar «merge pe laptopul meu».”*

| Ce | Cât |
|---|---|
| Teste unitare | 426 |
| Teste de integrare (baza de date, cursă între cereri, refund-uri) | 359 |
| Teste în browser real (inclusiv accesibilitate și telefon) | 195 |
| Scenariile din document, rulate de două ori de la zero | 3 / 3 ✔ |

Pe lângă teste, am introdus greșeli intenționat (de exemplu: „nu scădea stocul la anulare”) ca să verific că testele chiar le prind.

---

## 5. Demonstrația (≈ 2,5 minute) — partajezi ecranul

Un singur fir roșu: **o seară, văzută din trei părți.**

**A. Participantul (60 s)** — `http://localhost:3000`
1. Pe prima pagină scrie în Ask: `electronic in Bucharest this weekend under 40 euros` → apar **Nocturne** și **Concrete Sunrise**, cu motivul sub fiecare.
2. Deschide *Nocturne: Warehouse 07* → arată prețul cu taxe incluse și disponibilitatea live. După `seed:reset` apare **„60 left”** la General Admission (Early Bird este epuizat, deci apare dezactivat, cu motivul).
3. Autentifică-te `maya@demo.tessera.test` → **Buy with friends** → creează planul de 3 locuri → arată linkul și cronometrul. **Reîncarcă pagina evenimentului: „60 left” devine „57 left”** (cele 3 locuri sunt ținute pentru plan). Dacă nu plătește nimeni, revin la vânzare singure.
4. *(opțional, dacă ai timp)* Plătește un bilet cu cardul de test `4242 4242 4242 4242` → **My tickets** → deschide biletul, arată QR-ul cu cronometrul de reîmprospătare.

**B. Organizatorul (50 s)** — deconectează-te, `dani@nocturne.demo.test`
1. **Overview**: venit, bilete vândute, graficul pe 8 săptămâni, ritmul vânzărilor la Nocturne.
2. **Events → New event**: arată că salvează automat. Dacă ai timp: pune 350 de bilete într-o sală de 300 → **este refuzat cu cifrele exacte**.
3. Pe un eveniment, tabul **Attendees** → export CSV.

**C. Intrarea (40 s)** — `tudor@nocturne.demo.test` (arată-l pe telefon sau cu fereastra îngustă)
1. Într-un terminal: `npm run demo:tokens` → copiază un cod.
2. Lipește-l → **verde „Valid”**, numele și tipul biletului, ocuparea crește.
3. Lipește-l a doua oară → **roșu „Already entered”**, cu ora primei scanări.

> **Dacă ceva nu merge în direct:** `npm run seed:reset` și reîncarcă pagina. Tot ce arăți este pe date fictive, nimic nu se debitează.

---

## 6. Ce nu am dovedit (și cum spui asta, 20 de secunde)

*„Vă spun și ce **nu** am putut verifica, ca să știți exact unde suntem:”*

- **Plata reală cu Stripe** — codul de server există, dar nu a rulat niciodată cu Stripe real (nu aveam chei); formularul de card Stripe nu e construit. Plățile din demo sunt **simulate**, și interfața o spune.
- **Ask cu model de limbaj real** — fluxul e construit și testat cu cheie respinsă (cade curat pe reguli), dar nu a rulat cu un model viu.
- **Camera de la intrare pe un telefon real** — testată cu un flux video înregistrat al unui QR real, nu într-o coadă reală.
- **Nimic nu este publicat online** — rulează local.

*„Concluzia: partea de **logică de business, concurență și securitate** este solidă și testată; ce lipsește sunt integrările care cer chei sau dispozitive reale.”*

---

## Anexă — dacă te întreabă cineva

| Întrebare | Răspuns scurt |
|---|---|
| **De ce Postgres și nu logică în aplicație?** | Stocul și banii trebuie să fie corecți și sub concurență; o tranzacție în baza de date oferă asta fără cod în plus. |
| **Cum se previne vânzarea dublă?** | Blocări de rânduri într-o ordine fixă; testat cu 20 de cereri simultane. |
| **Ce se întâmplă dacă plata pică?** | Comanda rămâne, rezervarea rămâne până expiră, utilizatorul poate încerca alt card. |
| **Ce se întâmplă dacă organizatorul anulează un eveniment?** | O singură tranzacție: biletele se anulează, fiecare comandă plătită primește rambursare integrală; o plată ajunsă după anulare este returnată, nu transformată în bilet. |
| **Ce funcții sunt opționale?** | 7, în spatele unor flag-uri (oprite implicit): duplicare eveniment, pagină organizator, coduri promo, linkuri de recomandare, analitice, hartă, anulare cu rambursare. |
| **Tema vizuală?** | Temă de noapte (negru, roz neon), inspirată dintr-un festival; contrastul e calculat și testat automat. |
| **Cum rulezi totul?** | `npm run dev`; verificarea completă: `bash scripts/check-all.sh`. |
