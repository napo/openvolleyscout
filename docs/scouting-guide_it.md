# Guida alla Rilevazione

Questa guida spiega passo passo come registrare una partita di pallavolo usando l'interfaccia di scouting live di OpenVolleyScout.

## Principio Guida

OVS non ti blocca mai. Il minimo indispensabile per registrare un rally completo è:

**Servizio (trascina) → Ricevitore (tocca) → Attacco (trascina oltre rete) → Attaccante (tocca) → Valutazione → Punto**

Tutto il resto (alzata, difesa, freeball, copertura, muro) è opzionale e aggiunge dettaglio statistico.

## Il Ciclo a 3 Tocchi

Un rally di pallavolo è organizzato attorno a un ciclo ripetuto di 3 tocchi per squadra:

1. **1° tocco** - ricezione (in side-out) o difesa / freeball / copertura (in transizione)
2. **2° tocco** - alzata
3. **3° tocco** - attacco (la palla attraversa la rete)

Dopo l'attacco il ciclo ricomincia per l'altra squadra. Il 1° e il 2° tocco sono opzionali - puoi saltarli e andare direttamente all'attacco.

OVS determina quale skill proporre in base alla **direzione della traiettoria disegnata**:

| Traiettoria | Tocco | Skill proposto | Colore anello |
|-------------|-------|---------------|---------------|
| Resta nel proprio campo, palla dall'avversario | 1° | Difesa / freeball / copertura | Verde |
| Resta nel proprio campo | 2° | Alzata | Arancione |
| Attraversa la rete | 3° | Attacco | Rosso |

## Inizio del Rally

### Servizio

1. OVS mostra il battitore nella posizione di servizio predefinita (posizione 1).
2. Puoi toccare le zone di partenza del servizio sul lato della squadra al servizio per cambiare la posizione di partenza. Sono cinque, come in DataVolley (manuale 13.2): 1, 6 e 5 sulla linea di fondo, più 9 (tra 6 e 1) e 7 (tra 6 e 5). Il battitore e la palla si spostano nella zona scelta.
3. Trascina la palla dal battitore verso il campo avversario, disegnando la traiettoria del servizio.
4. Se la palla atterra fuori dal campo o prima della rete, OVS registra un errore di servizio e assegna il punto all'avversario.

### Ricezione

5. La traiettoria del servizio si ferma nel campo avversario. OVS evidenzia tutti i giocatori della squadra in ricezione con un **anello viola**. I giocatori della squadra al servizio sono disabilitati e non possono essere toccati.
6. Tocca il giocatore che ha ricevuto. Gli anelli scompaiono.
7. OVS assegna la ricezione con valutazione predefinita (+). La palla si sposta nella zona del campo corrispondente alla qualità della valutazione. La valutazione della battuta viene derivata automaticamente dalla ricezione.
8. Puoi cambiare la valutazione della ricezione dalla toolbar. La palla si sposta di conseguenza. Per le valutazioni - e = la palla resta dove si trova. La ricezione = viene registrata automaticamente come errore di ricezione e il rally finisce. Ricezione / (la palla va direttamente nell'altro campo o costringe a una freeball) registra S/ + R/ e passa la palla alla squadra al servizio, senza alzata.
9. I giocatori della squadra in ricezione si spostano in assetto di attacco (il palleggiatore si muove verso la posizione di alzata).

## Dopo la Ricezione: Registrare il Rally

Dopo la ricezione disegni una traiettoria. La direzione determina cosa succede:

### Traiettoria dentro al campo → Alzata

10. Disegna una traiettoria che resta dentro al campo della squadra.
11. OVS propone l'**alzata** (2° tocco). Se la ricezione era # o +, l'alzatore viene assegnato automaticamente. Se ci sono due alzatori, OVS chiede di selezionare con un **anello arancione**.
12. Puoi cambiare lo skill e la valutazione dalla toolbar.

### Traiettoria oltre la rete → Attacco

10. Trascina la palla dalla posizione attuale verso il campo avversario, disegnando la traiettoria dell'attacco. L'alzata viene inferita automaticamente (se ricezione # o +, alzatore assegnato con K1).
11. OVS evidenzia i giocatori della squadra in attacco con **anelli rossi** e chiede di selezionare l'attaccante.
12. Tocca il giocatore che ha attaccato.
13. OVS registra l'attacco con valutazione predefinita (+). Puoi modificare la valutazione dalla toolbar. L'**area muro** appare lungo la rete.

### Traiettoria sulla rete → Muro

10. Durante il trascinamento, se la palla si avvicina alla linea della rete, questa diventa spessa e gialla come feedback visivo.
11. Rilascia la palla sulla rete gialla. Dopo aver selezionato l'attaccante, OVS entra nel sottostato muro: puoi scegliere una valutazione dell'attacco dal chip, oppure disegnare un **secondo tratto** dalla rete al punto dove la palla è effettivamente arrivata (vedi Muro più sotto).

## Continuazione del Rally (Ciclo a 3 Tocchi)

Dopo qualsiasi tocco non terminale il ciclo si ripete. Disegna una traiettoria e OVS propone lo skill in base alla direzione:

### 1° tocco di squadra - Difesa / Freeball / Copertura (palla dall'avversario)

- OVS evidenzia i giocatori con **anelli verdi**.
- Tocca il giocatore che ha fatto il primo tocco.
- OVS propone lo skill dal contesto del tocco precedente:
  - **copertura** se la palla torna dal muro avversario (A! / B!);
  - **difesa** in tutti gli altri casi.
- La proposta è modificabile dalla toolbar (difesa, freeball, copertura).
- La valutazione predefinita della difesa segue la tabella composta attacco ↔ difesa di DataVolley (attacco `+` → difesa `-`, attacco `-` → difesa `#`).

**La freeball (`F`) è la free ball che si riceve.** Come in DataVolley, `F` è il primo tocco di chi riceve una free ball, valutato in base a quante combinazioni di attacco permette (`#` tutte, `+` palla dentro i 3 metri, `!` fuori dai 3 metri, `-` un solo attacco obbligato, `/` palla di nuovo di là, `=` errore). Dopo una `F` i tocchi successivi sono l'alzata e l'attacco della stessa squadra, non una difesa dell'avversario. La palla che una squadra manda di là piano non è una `F`: si registra come il tocco che è stato fatto (difesa, alzata o attacco).

### 2° tocco di squadra - Alzata

- OVS evidenzia con **anelli arancioni** - l'anello dell'alzatore è ben visibile.
- Tocca l'alzatore (o chi ha alzato la palla).

### Errori su alzata, difesa, freeball e copertura

Come in DataVolley e Click&Scout, `=` su qualunque tocco è un errore che chiude lo scambio con il punto all'avversario. Scegli `=` nella barra prima di toccare il giocatore (o sull'alzata assegnata in automatico): lo scambio finisce e compare la conferma del punto.

### 3° tocco - Attacco (traiettoria oltre la rete)

- OVS evidenzia con **anelli rossi**.
- Tocca l'attaccante.
- Valutazione predefinita (+). L'area muro appare lungo la rete.

### Caso speciale: la palla torna nello stesso campo

Se l'avversario non riesce a tenere la palla (es. contrattacco fallito, difesa lunga), il contatore tocchi si resetta per la stessa squadra. Basta disegnare una nuova traiettoria oltre la rete per registrare un altro attacco.

## Dopo l'Attacco

Il chip della valutazione attacco è visibile (predefinito +). L'area muro è visibile lungo la rete. Puoi:

- **Selezionare #** - punto diretto, punto per l'attaccante. Rally finisce.
- **Selezionare =** - errore, punto per l'avversario. Rally finisce. (Un attacco disegnato fuori campo oltre la rete riceve `=` in automatico e chiude il rally senza mostrare il chip.)
- **Selezionare + o -** - difeso (nessun muro coinvolto). Rally continua, ciclo 3 tocchi riparte per l'avversario.
- **Toccare l'area muro (o selezionare / o !)** - entra nel sottostato muro.

## Muro (sottostato dell'attacco)

Il muro è una conseguenza dell'attacco, non un'azione separata. Quando attivato, OVS evidenzia i giocatori di prima linea della squadra a muro con **anelli rosa**.

### Disegnare la deviazione (secondo tratto)

Quando l'attacco si ferma sulla rete gialla, dopo aver toccato l'attaccante puoi trascinare di nuovo la palla dal punto di contatto sulla rete fino a dove è arrivata. OVS deduce l'esito dal punto di arrivo (stesso comportamento dell'area muro di Click&Scout):

| La deviazione arriva | Esito | Valutazioni | Rally |
|----------------------|-------|-------------|-------|
| Fuori campo (da qualsiasi lato) | Block-out | A# + B= | Punto all'attaccante, tocca il muratore per confermare |
| Nel campo dell'attaccante | Tocco a muro coperto | A! + B! | Continua - la squadra che attacca copre (primo tocco proposto come copertura) |
| Nel campo della squadra a muro | Palla in gioco | Tocca il muratore, poi valuta il muro nella barra: **+** palla buona per chi mura, **-** palla scadente (predefinito +). Attacco derivato: B+ → A-, B- → A+. Disegnando la traiettoria successiva resta + | Continua - gioca la squadra a muro |

Se invece la palla si ferma sulla rete/muro (nessun secondo tratto), usa il chip di valutazione: l'attacco parte da `/` e selezionando `/` o `!` si apre la selezione del muratore.

### Selezione del muratore e valutazione

1. Tocca il muratore.
2. Seleziona persone a muro: 0, 1, 2, 3, 4 (predefinito 2; 4 = muro aperto, muro composto ma con un buco).
3. Seleziona la valutazione del muro. La valutazione dell'attacco viene riscritta automaticamente secondo la tabella composta qui sotto:

| Valutazione | Significato | Attacco derivato | Risultato |
|-------------|-----------|------------------|-----------|
| B# | Muro vincente (punto diretto) | A/ | Punto per la squadra a muro, rally finisce |
| B= | Errore muro (mani fuori, in rete, palla a terra) | A# | Punto per la squadra attaccante, rally finisce |
| B/ | Invasione | invariato | Punto per la squadra attaccante, rally finisce |
| B+ | Palla toccata, rigiocabile dalla squadra a muro | A- | Rally continua, la squadra a muro ha il possesso |
| B- | Palla toccata, ma chi mura ha solo una palla scadente: chi attacca tornerà a giocare | A+ | Rally continua, la gioca prima la squadra a muro |
| B! | Murato ma ripreso in copertura dall'attaccante | A! | Rally continua, la squadra attaccante ha il possesso |

## Codici Composti (valutazioni automatiche)

L'efficienza predefinita dei fondamentali segue la tabella "Efficienza" di DataVolley: servizio `(#+!/) / Tot`, ricezione `(#+) / Tot`, difesa `(#+/) / Tot`, attacco `((#) - (/=)) / Tot` e muro/alzata/freeball `((#+) - (/=)) / Tot`. Per impostazione predefinita servizio e ricezione non sottraggono gli errori (`=`); ogni formula può essere personalizzata in **Impostazioni > Analisi**.

OVS segue le tabelle dei codici composti DataVolley / Click&Scout per derivare la valutazione di un colpo correlato da quello che registri. Le stesse tabelle sono visibili nell'app in **Impostazioni → Codici composti**.

| Ricezione | → Battuta | | Muro | → Attacco | | Attacco | → Difesa |
|---|---|---|---|---|---|---|---|
| # | - | | # | / | | # | = |
| + | - | | + | - | | + | - |
| ! | ! | | ! | ! | | ! | - |
| - | + | | - | + | | - | # |
| / | / | | / | - | | / | - |
| = | # | | = | # | | = | - |

Le celle con - non vincolano il colpo correlato: l'invasione a muro (B/) assegna il punto all'attaccante mentre la valutazione dell'attacco resta come registrata.

## Chiusura del Rally

- OVS assegna il punto alla squadra indicata dalla valutazione terminale.
- Il codice completo del rally viene aggiunto alla lista dei codici e alla toolbar di inserimento manuale.
- Puoi correggere qualsiasi codice con Undo.
- OVS esegue la rotazione se necessario (side-out) e seleziona automaticamente il nuovo battitore.

### Conferma del punto

Se **Impostazioni → Richiedi conferma assegnazione punto** è attiva (impostazione predefinita), OVS chiede **Sì / No** prima di assegnare il punto:

- **Sì** - il punto viene assegnato e il rally si chiude normalmente.
- **No** - OVS chiede cosa fare:
  - **Cambia valutazione** - annulla l'ultima azione e riapre esattamente la stessa decisione (stessa traiettoria, stesso giocatore, stesso chip di valutazione appena usato), così puoi scegliere una valutazione diversa.
  - **Annulla** - annulla l'ultima azione e torna a uno stato neutro, pronto per disegnare una nuova traiettoria da zero.

Nessuna delle due opzioni modifica il punteggio: il punto viene assegnato solo confermando con Sì.

## Controlli della Toolbar

Durante il rally, la toolbar in basso mostra:

- **Pulsanti skill**: Servizio, Ricezione, Attacco, Muro, Alzata, Difesa, Freeball, Copertura. Lo skill suggerito è pre-selezionato, ma puoi sempre cambiarlo.
- **Pulsanti valutazione**: Le valutazioni disponibili per lo skill selezionato. Passa sopra ogni pulsante per vederne il significato per lo skill corrente.
- **Pulsanti codice K**: Quando lo skill è Alzata o Attacco, appare il selettore del codice di combinazione K (K1, K2, K7, KC, KM). Passa sopra per le descrizioni.
- **Pulsanti tipo palla**: H, M, Q, T, U, N, O per i codici tipo servizio e attacco. Passa sopra per le descrizioni.
- **Persone a muro**: 0, 1, 2, 3, 4 per i tocchi di attacco (predefinito 2; 4 = muro aperto). Passa sopra per le descrizioni. Il conteggio indica quanti giocatori hanno saltato; il tocco di muro registrato appartiene sempre a un solo giocatore.

## Riepilogo Colori Anelli

| Colore | Situazione |
|--------|-----------|
| Viola | Selezione ricevitore (dopo il servizio) |
| Verde | Difesa / freeball / copertura (1° tocco) |
| Arancione | Alzata (2° tocco) |
| Rosso | Attacco (3° tocco) |
| Rosa | Muro |
