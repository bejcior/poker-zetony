# Żetony

Licznik żetonów do domowego pokera. Karty są prawdziwe, a blindy, licytację i pule liczy telefon.

**Strona:** https://bejcior.github.io/poker-zetony/

## Co potrafi

- rodzaje gry: Texas Hold'em, turniej, Omaha, short deck, Limit Hold'em, pięciokartowy dobierany i własna gra
- własne zasady: limit podbić, ante, liczba rund licytacji, blindy rosnące z czasem
- stół na kilka telefonów: dołączanie linkiem, kodem QR albo pięcioznakowym kodem
- gra na jednym telefonie, bez internetu między graczami
- kolejka, blindy, dealer, minimalne podbicie, all-in i pule boczne
- podział puli przy remisie
- dokupienia, przerwy, dosiadanie się w trakcie gry, cofanie ruchów
- historia rozdań i rozliczenie wieczoru w jak najmniejszej liczbie przelewów

Aplikacja tylko liczy. Nie przyjmuje ani nie wysyła pieniędzy.

## Włączenie stołów online (Firebase)

Bez tej konfiguracji działa gra na jednym telefonie. Wystarczy darmowy plan Spark.

1. Na https://console.firebase.google.com utwórz projekt. Google Analytics nie jest potrzebne.
2. **Authentication** > Rozpocznij > Metoda logowania > włącz **Anonimowe**.
3. **Realtime Database** > Utwórz bazę danych > region Belgia (`europe-west1`) > tryb zablokowany.
4. W zakładce **Reguły** wklej zawartość pliku `database.rules.json` i opublikuj.
5. **Ustawienia projektu** > Twoje aplikacje > ikona `</>` > nadaj nazwę. Skopiuj wartości z `firebaseConfig` do pliku `js/config.js`.

Klucz `apiKey` w aplikacji internetowej Firebase jest publiczny i może leżeć w repozytorium. Dostępu do danych pilnują reguły bazy.

Reguły zakładają grę wśród znajomych: kto zna kod stołu, może do niego dołączyć. Kod nieużywany przez dwa dni może przejąć nowy stół.

## Pliki

| Plik | Za co odpowiada |
| --- | --- |
| `js/game.js` | zasady gry, bez ekranu i sieci |
| `js/modes.js` | rodzaje gry i rosnące blindy |
| `js/settle.js` | rozliczenie wieczoru |
| `js/store.js` | zapis stołu w telefonie albo w Firebase |
| `js/views.js`, `js/chips.js` | wygląd ekranów |
| `js/signals.js` | dźwięk, wibracja, niegasnący ekran |
| `js/app.js` | łączy wszystko i obsługuje kliknięcia |

## Praca nad kodem

```bash
npm start   # strona pod http://localhost:8080
npm test    # testy zasad gry i rozliczenia
```

Kod QR rysuje biblioteka [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT), krój pisma to Archivo (OFL).
