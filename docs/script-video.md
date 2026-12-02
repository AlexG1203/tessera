# Tessera — scriptul videoului (maximum 5 minute)

**Format:** înregistrare de ecran cu voce. Tot ce este în blocurile cu `>` se rostește cuvânt cu cuvânt. Ce este sub **Pe ecran** se face în timp ce vorbești.

**Țintă:** să te oprești la **aproximativ 4:43**, cu 17 secunde sub limita de 5:00. Textul rostit are aproximativ **3:30** la ritm calm (130 de cuvinte pe minut); restul este pentru clickuri. Dacă vorbești mai repede, ai și mai multă rezervă.

| Segment | Ce arăți | Început | Durată |
|---|---|---|---|
| 1. Introducere | prima pagină | 0:00 | 0:22 |
| 2. Ask | căutare într-o propoziție | 0:22 | 0:38 |
| 3. Cumpărăm împreună | pagina evenimentului, plan de grup | 1:00 | 0:52 |
| 4. Biletul viu | portofelul, QR-ul | 1:52 | 0:19 |
| 5. Organizatorul | Studio | 2:11 | 0:39 |
| 6. Intrarea | Door | 2:50 | 0:38 |
| 7. Arhitectura | diagrama | 3:28 | 0:49 |
| 8. Ce nu am dovedit și final | ecranul final | 4:17 | 0:26 |

Timpii sunt **calculați**: fiecare durată este timpul de vorbit al textului (la 130 de cuvinte pe minut) plus timpul clickurilor din „Pe ecran”. Totalul este **4:43**, deci ai **17 secunde de rezervă** sub limita de 5:00.

---

## Înainte să apeși Record (5 minute de pregătire)

**1. Resetează datele.** Rulează în ordinea asta, ca să vezi aceleași cifre ca în script:

```
npm run seed:reset
npm run dev
```

**2. Pregătește trei ferestre, fiecare cu alt cont,** ca să nu pierzi timp conectându-te și deconectându-te în direct. Folosește trei browsere sau trei profiluri (sesiunile din ferestrele private se partajează între ele):

| Fereastra | Cont | Pornește de la |
|---|---|---|
| A (principală) | `maya@demo.tessera.test` | `http://localhost:3000` |
| B | `dani@nocturne.demo.test` | `/studio/events` |
| C (îngustă, ca un telefon, ~400 px) | `tudor@nocturne.demo.test` | pagina lui Door |

Parola pentru toate: `Demo!2026`.

**3. Pregătește evenimentul pentru segmentul 5. ATENȚIE: `seed:reset` șterge ciorna, deci pregătește-o ULTIMA, după ultimul reset dinainte de înregistrare.** În fereastra B: **Events → New event**, titlu `Spring Open Mic`, o categorie, sala **Cluj Cultural Hall (300 seats)**, date oarecare, apoi la pasul **Tickets** adaugă `Early Bird`, preț `15`, cantitate `200`. Oprește-te acolo. În video vei adăuga doar al doilea tip de bilet.

**4. Pregătește codul pentru segmentul 6.** Într-un terminal, rulează `npm run demo:tokens`. Un cod trăiește doar 60 de secunde, deci **generează-l chiar înainte să înregistrezi segmentul 6** și ține-l copiat. Dacă expiră, rulează comanda din nou.

**5. Ecranul.** Zoom browser 110%, fără marcaje vizibile, notificările oprite, rezoluție 1080p. Ai temă întunecată; arată bine pe înregistrare.

**Dacă ceva nu merge la înregistrare:** oprește, rulează `npm run seed:reset`, reîncarcă și reia segmentul. Poți monta bucățile.

---

## 1. Introducere — 0:00 → 0:22

**Pe ecran:** prima pagină (`/`), fereastra A. Nu face nimic încă.

> Bună! Vă prezint Tessera, un prototip de platformă de ticketing pentru evenimente. Are trei fețe pe același cod: aplicația pentru participanți, Studio pentru organizatori și Door pentru personalul de la intrare. Hai să urmărim o seară de la cap la coadă.

---

## 2. Ask — căutare într-o propoziție — 0:22 → 1:00

**Pe ecran:** în câmpul Ask scrie `electronic in Bucharest this weekend under 40 euros` și apasă **Ask**. Arată cele patru filtre înțelese, apoi cele două rezultate (Nocturne, apoi Concrete Sunrise) și rândul de sub primul: „From €29.52, under your €40.00 limit”.

> Încep ca participant. În loc de filtre, scriu o propoziție: electronic în București, weekendul ăsta, sub patruzeci de euro. Primesc exact două evenimente, fiecare cu motivul sub el. Prețurile includ taxele, deci ce văd este ce plătesc. Aici rulează varianta cu reguli. Dacă pui un model de limbaj în spate, el poate returna doar filtre. Căutarea o face tot serverul. Așa nu poate inventa evenimente.

> **Notă:** „weekendul ăsta” funcționează până pe 6 decembrie. După aceea rulează `npm run seed:reset`, care mută tot calendarul cu o săptămână.

---

## 3. Cumpărăm împreună — 1:00 → 1:52

**Pe ecran:**
1. Deschide **Nocturne: Warehouse 07**. Arată Early Bird (epuizat, dezactivat) și **General Admission cu „60 left”**.
2. Selectează General Admission → **Buy with friends** → lasă 3 locuri → **Create plan**.
3. Pe pagina planului arată cele trei locuri, linkul și cronometrul.
4. Mergi înapoi la pagina evenimentului și reîncarcă: **„60 left” a devenit „57 left”**.

> Deschid Nocturne și văd disponibilitatea live: șaizeci de bilete la General Admission. Early Bird este epuizat, deci apare dezactivat, cu motivul. Aici e partea care îmi place: cumpărăm împreună. Aleg trei locuri și creez un plan. Primesc un link pe care îl trimit prietenilor și un singur cronometru comun; fiecare își deschide linkul și plătește doar locul lui. Dacă reîncarc pagina evenimentului, disponibilitatea a scăzut la cincizeci și șapte: locurile sunt ținute. Dacă nu plătește nimeni, revin singure la vânzare când expiră timpul.

---

## 4. Biletul viu — 1:52 → 2:11

**Pe ecran:** **My tickets** → deschide biletul de la Nocturne. Arată QR-ul și textul „Refreshes automatically · valid for …s”. Lasă să se vadă cronometrul scăzând.

> Un bilet deja cumpărat este aici. Codul QR se schimbă la fiecare patruzeci și cinci de secunde și e semnat criptografic. Un screenshot nu mai ajută după un minut.

---

## 5. Organizatorul — 2:11 → 2:50

**Pe ecran:** treci la fereastra B (Dani).
1. **Overview**: arată cifrele, graficul pe 8 săptămâni și cardul „Sales pace” de la Nocturne.
2. Deschide ciorna `Spring Open Mic` (pregătită) la pasul **Tickets**. Adaugă `General`, preț `20`, cantitate `150`.
3. Apare mesajul **„Tiers total 350; capacity is 300.”** Arată-l.

> Acum organizatorul. În Studio văd venitul, biletele vândute și ritmul vânzărilor pe ultimele opt săptămâni; la Nocturne suntem aproape de capacitate. Creez un eveniment nou, într-o sală cu trei sute de locuri. Dacă încerc să vând trei sute cincizeci de bilete, sistemul refuză, cu cifrele exacte.

---

## 6. Intrarea — 2:50 → 3:28

**Pe ecran:** fereastra C (Tudor, îngustă).
1. Copiază codul tocmai generat cu `npm run demo:tokens` (cel pentru biletul Mayei) și lipește-l în câmpul **Ticket code** → **Check ticket**.
2. Ecran verde **„Valid”**, cu numele și tipul biletului. Apasă **Next**; ocuparea crește cu unu.
3. Lipește **același cod** din nou → ecran roșu **„Already entered”**, cu ora primei scanări.

> La intrare, Tudor scanează biletul cu camera, sau lipește codul. Verde: valid, cu numele și tipul biletului, iar ocuparea crește. Același cod a doua oară: roșu, deja intrat, cu ora primei scanări. Camera citește același cod o singură dată, chiar dacă telefonul rămâne ridicat în fața ei.

> **Dacă codul a expirat** (a trecut mai mult de 60 de secunde) apare „Code expired”. Nu e o greșeală de demo: e exact comportamentul. Generează altul și continuă.

---

## 7. Arhitectura — 3:28 → 4:17

**Pe ecran:** diagrama din `docs/prezentare.md` (secțiunea 3), într-un preview markdown. La fiecare idee de mai jos pui cursorul pe linia respectivă și o ții acolo cât o spui: **1.** pe „Next.js”, **2.** pe „regulile de business trăiesc AICI”, **3.** pe „Plăți”. Trei gesturi, trei idei: ecranul nu mai stă degeaba.

> Pe scurt, cum e făcut. Prima idee: în față Next.js, în spate PostgreSQL prin Supabase. A doua, cea importantă: regulile care contează sunt în baza de date, nu în interfață. Stocul, rezervările și rambursările sunt funcții SQL, fiecare într-o singură tranzacție. Așa nu vindem de două ori același loc: la un test, cincizeci de cumpărători deodată pentru zece locuri, și exact zece au reușit. A treia: plata este un eveniment idempotent, deci același eveniment de două ori emite un singur bilet.

---

## 8. Ce nu am dovedit și final — 4:17 → 4:43

**Pe ecran:** revino pe prima pagină, sau lasă diagrama.

> Și ce nu am dovedit, ca să fiu corect. Plata reală cu Stripe nu a rulat cu chei reale, deci plățile din demo sunt simulate. Căutarea nu a rulat cu un model viu, iar camera a fost testată cu un flux înregistrat, nu pe un telefon real. Restul este acoperit de aproape o mie de teste. Mulțumesc!

---

## Dacă ai depășit 5:00, taie în ordinea asta

1. Segmentul 4 (biletul viu), 19 secunde. Fără el, povestea merge mai departe de la cumpărare direct la organizator.
2. În segmentul 5: nimic de tăiat, e deja scurt. Dacă tot ai nevoie de timp, arată doar mesajul „Tiers total 350”, fără să mai creezi tipul de bilet General.
3. În segmentul 7: a treia idee (plata idempotentă), aproximativ 8 secunde.

**Nu tăia segmentul 8.** Spune ce nu e dovedit; dacă cineva întreabă de plăți, ai răspunsul deja.

---

## Cifrele pe care le rostești și de unde vin

| Ce spui | Valoarea reală | Verificat |
|---|---|---|
| „șaizeci de bilete”, „cincizeci și șapte” | 60 după reset, 57 după planul de 3 locuri | pe baza de date, după `seed:reset` |
| „From €29.52, under your €40.00 limit” | exact textul din aplicație | scenariul 1 din `npm run proof` |
| QR la „patruzeci și cinci de secunde” | `QR_REFRESH_SECONDS=45` | `.env.example` |
| „Tiers total 350; capacity is 300.” | exact mesajul | scenariul 2 din `npm run proof` |
| „aproape o mie de teste” | 426 unitare + 359 de integrare + 195 în browser = 980 | ultima rulare completă |
| „cincizeci de cumpărători pentru zece locuri, exact zece au reușit” | 50 de utilizatori simultani, 10 locuri: 10 reușesc, 40 primesc „epuizat” | `tests/integration/inventory.test.ts` (T1) |
| „același eveniment de plată de două ori emite un singur bilet” | 20 de livrări simultane ale aceluiași eveniment, un singur bilet | `tests/integration/orders.test.ts` |
