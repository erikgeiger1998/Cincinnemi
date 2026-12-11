/// The app is written in English; each entry gives the Hungarian and Romanian text.
library;

const _translations = <String, (String, String)>{
  'Released for': ('Kiadva ennek', 'Lansat pentru'),
  'Released anywhere': ('Bárhol kiadva', 'Lansat oriunde'),
  'Released for: {language}': ('Kiadva: {language}', 'Lansat pentru: {language}'),
  'Type': ('Típus', 'Tip'),
  'Movies and TV shows': ('Filmek és sorozatok', 'Filme și seriale'),
  'Movies': ('Filmek', 'Filme'),
  'TV shows': ('Sorozatok', 'Seriale'),
  'Get more series': ('További sorozatok beszerzése', 'Obține mai multe seriale'),
  'Fetch this series': ('Sorozat letöltése', 'Descarcă acest serial'),
  'Search for a movie or a series and choose it to request it.': ('Keress egy filmet vagy sorozatot, és válaszd ki a kéréséhez.', 'Caută un film sau un serial și alege-l pentru a-l solicita.'),
  '{have} of {total} episodes': ('{have}/{total} epizód', '{have} din {total} episoade'),
  'Sonarr was asked to look again.': ('A Sonarr újra keresni fog.', 'Sonarr a fost rugat să caute din nou.'),
  'Download finished. Sonarr is moving it into place…': ('Letöltés kész. A Sonarr a helyére teszi…', 'Descărcare terminată. Sonarr o mută la locul ei…'),
  'No longer in Sonarr': ('Már nincs a Sonarrban', 'Nu mai este în Sonarr'),
  'Get more movies': ('További filmek beszerzése', 'Obține mai multe filme'),
  'Download finished. Radarr is moving it into place…': (
    'Letöltés kész. A Radarr a helyére teszi…',
    'Descărcare terminată. Radarr o mută la locul ei…',
  ),
  'Discover': ('Felfedezés', 'Descoperă'),
  'Requests': ('Kérések', 'Solicitări'),
  'Show': ('Megjelenítés', 'Afișează'),
  'Recommended for you': ('Neked ajánlott', 'Recomandate pentru tine'),
  'Trending': ('Népszerű most', 'În trend'),
  'New releases': ('Új megjelenések', 'Lansări noi'),
  'Most popular': ('Legnépszerűbb', 'Cele mai populare'),
  'Highest rated': ('Legjobban értékelt', 'Cele mai bine cotate'),
  'Genre': ('Műfaj', 'Gen'),
  'All genres': ('Minden műfaj', 'Toate genurile'),
  'Original language': ('Eredeti nyelv', 'Limba originală'),
  'Any original language': ('Bármely eredeti nyelv', 'Orice limbă originală'),
  'From year': ('Év-tól', 'Din anul'),
  'To year': ('Év-ig', 'Până în anul'),
  'Any': ('Bármely', 'Oricare'),
  'Language to download': ('Letöltendő nyelv', 'Limba de descărcat'),
  'Fetch this movie': ('Film letöltése', 'Descarcă acest film'),
  'Requesting…': ('Kérés küldése…', 'Se solicită…'),
  'Downloaded, adding soon': ('Letöltve, hamarosan megjelenik', 'Descărcat, va apărea în curând'),
  'Requested. It will appear in your library when downloaded.': ('Kérve. A letöltés után megjelenik a könyvtárban.', 'Solicitat. Va apărea în bibliotecă după descărcare.'),
  'Request again': ('Újra kérem', 'Solicită din nou'),
  'Cancel request': ('Kérés visszavonása', 'Anulează solicitarea'),
  'Cancel this request?': ('Visszavonod a kérést?', 'Anulezi solicitarea?'),
  'Keep it': ('Marad', 'Păstrează'),
  'Status unknown': ('Ismeretlen állapot', 'Stare necunoscută'),
  'In your library': ('A könyvtáradban', 'În biblioteca ta'),
  'Downloaded, adding to your library…': ('Letöltve, hozzáadás a könyvtárhoz…', 'Descărcat, se adaugă în bibliotecă…'),
  'Downloading': ('Letöltés', 'Se descarcă'),
  'Problem': ('Probléma', 'Problemă'),
  'No longer in Radarr': ('Már nincs a Radarrban', 'Nu mai este în Radarr'),
  'Found. Looking for a download…': ('Megtalálva. Letöltés keresése…', 'Găsit. Se caută o descărcare…'),
  'Requested by {name}': ('Kérte: {name}', 'Solicitat de {name}'),
  'Search for a movie and choose it to request it.': ('Keress egy filmet, és válaszd ki a kéréséhez.', 'Caută un film și alege-l pentru a-l solicita.'),
  'Radarr was asked to look again.': ('A Radarr újra keresni fog.', 'Radarr a fost rugat să caute din nou.'),
  'Add a TMDB API key under Settings → Server first. It is used to read the details.':
      (
        'Előbb adj meg TMDB API-kulcsot a Beállítások → Szerver alatt.',
        'Adaugă întâi o cheie API TMDB în Setări → Server.',
      ),
  'Add movies and shows with the My list button, and find them here.': (
    'A Saját lista gombbal adhatsz hozzá filmeket és sorozatokat, amelyeket itt találsz.',
    'Adaugă filme și seriale cu butonul Lista mea și le găsești aici.',
  ),
  'Add profile': ('Profil hozzáadása', 'Adaugă profil'),
  'Addresses outside your home network must use https.': (
    'Az otthoni hálózaton kívüli címekhez https kell.',
    'Adresele din afara rețelei de acasă trebuie să folosească https.',
  ),
  'App language': ('Az alkalmazás nyelve', 'Limba aplicației'),
  'Audio': ('Hang', 'Audio'),
  'Audio language': ('Hang nyelve', 'Limba audio'),
  'Back': ('Vissza', 'Înapoi'),
  'Back 10 seconds': ('Vissza 10 másodpercet', 'Înapoi 10 secunde'),
  'Back to profiles': ('Vissza a profilokhoz', 'Înapoi la profiluri'),
  'Because you watched {title}': (
    'Mivel megnézted: {title}',
    'Pentru că ai vizionat {title}',
  ),
  'Cast': ('Szereplők', 'Distribuție'),
  'Change server': ('Másik szerver', 'Schimbă serverul'),
  'Change your own password under Profile.': (
    'A saját jelszavad a profilodnál módosíthatod.',
    'Schimbă-ți parola din profilul tău.',
  ),
  'Choose automatic or off for the graphics card.': (
    'Válassz automatikus vagy kikapcsolt beállítást a videokártyához.',
    'Alege automat sau oprit pentru placa video.',
  ),
  'Choose subtitle languages under Settings → My profile.': (
    'Válassz feliratnyelveket a Beállítások → Profilom alatt.',
    'Alege limbile subtitrărilor în Setări → Profilul meu.',
  ),
  'Choose the show itself.': ('Magát a sorozatot válaszd.', 'Alege serialul.'),
  'Connect': ('Csatlakozás', 'Conectare'),
  'Connect to your server': (
    'Csatlakozás a szerveredhez',
    'Conectează-te la serverul tău',
  ),
  'Connecting…': ('Csatlakozás…', 'Se conectează…'),
  'Continue watching': ('Nézd tovább', 'Continuă vizionarea'),
  'Director': ('Rendező', 'Regia'),
  'Downloaded subtitles: {n}': (
    'Letöltött feliratok: {n}',
    'Subtitrări descărcate: {n}',
  ),
  'Downloads are turned off on this server.': (
    'A letöltés ki van kapcsolva ezen a szerveren.',
    'Descărcările sunt oprite pe acest server.',
  ),
  'Enter a full folder path, starting with /.': (
    'Teljes elérési utat adj meg, / jellel kezdve.',
    'Introdu calea completă, începând cu /.',
  ),
  'Enter the address of your server.': (
    'Add meg a szervered címét.',
    'Introdu adresa serverului.',
  ),
  'Enter your OpenSubtitles username and password.': (
    'Add meg az OpenSubtitles-felhasználóneved és jelszavad.',
    'Introdu utilizatorul și parola OpenSubtitles.',
  ),
  'More…': ('Továbbiak…', 'Mai multe…'),
  'Delay': ('Késleltetés', 'Întârziere'),
  'Show subtitles earlier': ('Feliratok korábban', 'Subtitrări mai devreme'),
  'Show subtitles later': ('Feliratok később', 'Subtitrări mai târziu'),
  'Reset': ('Alaphelyzet', 'Resetare'),
  'Quality': ('Minőség', 'Calitate'),
  'Auto': ('Automatikus', 'Automat'),
  'Subtitle size': ('Felirat mérete', 'Mărimea subtitrării'),
  'Subtitle height': ('Felirat magassága', 'Înălțimea subtitrării'),
  'Subtitle color': ('Felirat színe', 'Culoarea subtitrării'),
  'Small': ('Kicsi', 'Mic'),
  'Medium': ('Közepes', 'Mediu'),
  'Large': ('Nagy', 'Mare'),
  'Huge': ('Óriási', 'Uriaș'),
  'Low': ('Alacsony', 'Jos'),
  'Normal': ('Normál', 'Normal'),
  'High': ('Magas', 'Sus'),
  'Highest': ('Legmagasabb', 'Cel mai sus'),
  'White': ('Fehér', 'Alb'),
  'Yellow': ('Sárga', 'Galben'),
  'Cyan': ('Világoskék', 'Turcoaz'),
  'Green': ('Zöld', 'Verde'),
  'Searching…': ('Keresés…', 'Se caută…'),
  'Download subtitles': ('Feliratok letöltése', 'Descarcă subtitrări'),
  'OpenSubtitles has nothing in that language for this title.': (
    'Az OpenSubtitlesen ehhez a címhez nincs felirat ezen a nyelven.',
    'OpenSubtitles nu are subtitrări în această limbă pentru acest titlu.',
  ),
  'OpenSubtitles has nothing more in that language for this title.': (
    'Az OpenSubtitlesen ehhez a címhez nincs több felirat ezen a nyelven.',
    'OpenSubtitles nu mai are subtitrări în această limbă pentru acest titlu.',
  ),
  'Forward 10 seconds': ('Előre 10 másodpercet', 'Înainte 10 secunde'),
  'Highly rated': ('Magasan értékelt', 'Cu note mari'),
  'Home': ('Főoldal', 'Acasă'),
  'Invalid rating.': ('Érvénytelen értékelés.', 'Evaluare nevalidă.'),
  'Leave the username and password out of the address.': (
    'A felhasználónevet és jelszót hagyd ki a címből.',
    'Nu include utilizatorul și parola în adresă.',
  ),
  'Mark as unwatched': (
    'Megjelölés nem megnézettként',
    'Marchează ca nevizionat',
  ),
  'Mark as watched': ('Megjelölés megnézettként', 'Marchează ca vizionat'),
  'More info': ('Részletek', 'Mai multe'),
  'More like this': ('Hasonló címek', 'Titluri similare'),
  'My list': ('Saját lista', 'Lista mea'),
  'New in TV shows': ('Új a sorozatok között', 'Noutăți în seriale'),
  'New movies': ('Új filmek', 'Filme noi'),
  'Next episode': ('Következő epizód', 'Episodul următor'),
  'Next: {title}': ('Következik: {title}', 'Urmează: {title}'),
  'No matches.': ('Nincs találat.', 'Niciun rezultat.'),
  'Off': ('Ki', 'Oprit'),
  'Only an administrator can do that.': (
    'Ezt csak rendszergazda teheti meg.',
    'Doar un administrator poate face asta.',
  ),
  'Open your server in a web browser first and create the administrator account.':
      (
        'Előbb nyisd meg a szervert böngészőben, és hozd létre a rendszergazdai fiókot.',
        'Deschide întâi serverul într-un browser și creează contul de administrator.',
      ),
  'OpenSubtitles did not accept that username and password.': (
    'Az OpenSubtitles nem fogadta el a felhasználónevet és jelszót.',
    'OpenSubtitles nu a acceptat utilizatorul și parola.',
  ),
  'OpenSubtitles has nothing in your languages for this title.': (
    'Az OpenSubtitlesen ehhez a címhez nincs felirat a nyelveiden.',
    'OpenSubtitles nu are subtitrări în limbile tale pentru acest titlu.',
  ),
  'Password': ('Jelszó', 'Parolă'),
  'Paste an IMDb ID like tt0099785, or the address of the IMDb page.': (
    'Adj meg IMDb-azonosítót (pl. tt0099785) vagy az IMDb-oldal címét.',
    'Introdu un ID IMDb (de ex. tt0099785) sau adresa paginii IMDb.',
  ),
  'Play': ('Lejátszás', 'Redare'),
  'Play now': ('Lejátszás most', 'Redă acum'),
  'Playback speed': ('Lejátszási sebesség', 'Viteza de redare'),
  'Popular on this server': (
    'Népszerű ezen a szerveren',
    'Populare pe acest server',
  ),
  'Preferred audio': ('Előnyben részesített hang', 'Audio preferat'),
  'Profile names use 1 to 32 characters.': (
    'A profilnév 1–32 karakter lehet.',
    'Numele profilului are 1–32 caractere.',
  ),
  'Resume': ('Folytatás', 'Reluare'),
  'Say whether downloads are allowed.': (
    'Add meg, engedélyezett-e a letöltés.',
    'Spune dacă descărcările sunt permise.',
  ),
  'Say whether it belongs in your list.': (
    'Add meg, hogy a listádra kerüljön-e.',
    'Spune dacă intră în lista ta.',
  ),
  'Search': ('Keresés', 'Căutare'),
  'Search your library': ('Keress a könyvtáradban', 'Caută în bibliotecă'),
  'Season {n}': ('{n}. évad', 'Sezonul {n}'),
  'See episodes': ('Epizódok', 'Vezi episoadele'),
  'Server address': ('Szerver címe', 'Adresa serverului'),
  'Server default': ('A szerver alapértéke', 'Implicit de server'),
  'Sign in': ('Bejelentkezés', 'Autentificare'),
  'Sign in to OpenSubtitles again under Settings → My profile.': (
    'Jelentkezz be újra az OpenSubtitlesbe a Beállítások → Profilom alatt.',
    'Autentifică-te din nou la OpenSubtitles în Setări → Profilul meu.',
  ),
  'Sign in to continue.': (
    'A folytatáshoz jelentkezz be.',
    'Autentifică-te pentru a continua.',
  ),
  'Sign out': ('Kijelentkezés', 'Deconectare'),
  'Skip credits': ('Stáblista átugrása', 'Sari peste generic'),
  'Skip intro': ('Főcím átugrása', 'Sari peste intro'),
  'Specials': ('Különkiadások', 'Speciale'),
  'Start over': ('Elölről', 'De la început'),
  'Subtitle downloads are not set up on this server.': (
    'A feliratletöltés nincs beállítva ezen a szerveren.',
    'Descărcarea subtitrărilor nu este configurată pe acest server.',
  ),
  'Subtitles': ('Feliratok', 'Subtitrări'),
  'Switch or add profile': (
    'Profilváltás vagy új profil',
    'Schimbă sau adaugă profil',
  ),
  'TV show': ('Sorozat', 'Serial'),
  'That address answers, but it is not a Cincinnemi server.': (
    'A cím válaszol, de nem Cincinnemi szerver.',
    'Adresa răspunde, dar nu este un server Cincinnemi.',
  ),
  'That copy is not ready.': (
    'Ez a másolat még nincs kész.',
    'Copia nu este gata.',
  ),
  'That does not look like a server address.': (
    'Ez nem tűnik szervercímnek.',
    'Aceasta nu pare o adresă de server.',
  ),
  'That folder does not exist, or the server may not read it.': (
    'A mappa nem létezik, vagy a szerver nem olvashatja.',
    'Dosarul nu există sau serverul nu îl poate citi.',
  ),
  'That setup code is not correct. It is printed in the server log.': (
    'Hibás beállítókód. A szerver naplójában találod.',
    'Cod de configurare greșit. Îl găsești în jurnalul serverului.',
  ),
  'That username is taken.': (
    'Ez a felhasználónév foglalt.',
    'Numele de utilizator este deja folosit.',
  ),
  'The address must start with http or https.': (
    'A cím http vagy https előtaggal kezdődjön.',
    'Adresa trebuie să înceapă cu http sau https.',
  ),
  'The file’s default': ('A fájl alapértéke', 'Implicit din fișier'),
  'The free downloads for today are used up. Sign in to OpenSubtitles under Settings → My profile.':
      (
        'A mai ingyenes letöltések elfogytak. Jelentkezz be az OpenSubtitlesbe a Profilom alatt.',
        'Descărcările gratuite de azi s-au epuizat. Autentifică-te la OpenSubtitles în Profilul meu.',
      ),
  'The security certificate of that address is not valid.': (
    'A cím biztonsági tanúsítványa érvénytelen.',
    'Certificatul de securitate al adresei nu este valid.',
  ),
  'The server cannot be reached. Check your connection.': (
    'A szerver nem érhető el. Ellenőrizd a kapcsolatot.',
    'Serverul nu poate fi contactat. Verifică conexiunea.',
  ),
  'The server does not have enough free disk space for this copy.': (
    'Nincs elég szabad hely a szerveren ehhez a másolathoz.',
    'Serverul nu are destul spațiu liber pentru această copie.',
  ),
  'The server is already converting as many videos as it can. Try again later, or play another title.':
      (
        'A szerver már a lehető legtöbb videót alakítja át. Próbáld később, vagy válassz mást.',
        'Serverul convertește deja numărul maxim de videoclipuri. Încearcă mai târziu sau alege alt titlu.',
      ),
  'The server is not allowed to read that folder.': (
    'A szerver nem olvashatja ezt a mappát.',
    'Serverul nu are voie să citească dosarul.',
  ),
  'The server needs at least one administrator.': (
    'Legalább egy rendszergazda szükséges.',
    'Serverul are nevoie de cel puțin un administrator.',
  ),
  'The server sent an answer that could not be read.': (
    'A szerver olvashatatlan választ küldött.',
    'Serverul a trimis un răspuns care nu poate fi citit.',
  ),
  'The video could not be converted. The server log has the details.': (
    'A videót nem sikerült átalakítani. A részletek a szerver naplójában.',
    'Videoclipul nu a putut fi convertit. Detaliile sunt în jurnalul serverului.',
  ),
  'The video file is missing. Check that your media storage is mounted.': (
    'Hiányzik a videófájl. Ellenőrizd, hogy a tárhely csatolva van-e.',
    'Fișierul video lipsește. Verifică dacă stocarea este montată.',
  ),
  'This server is already set up.': (
    'A szerver már be van állítva.',
    'Serverul este deja configurat.',
  ),
  'This stream has ended.': (
    'Ez a lejátszás véget ért.',
    'Acest flux s-a încheiat.',
  ),
  'This video could not be played.': (
    'Ezt a videót nem sikerült lejátszani.',
    'Acest videoclip nu a putut fi redat.',
  ),
  'Too many attempts. Try again in 15 minutes.': (
    'Túl sok próbálkozás. Próbáld 15 perc múlva.',
    'Prea multe încercări. Încearcă peste 15 minute.',
  ),
  'Too many attempts. Try again later.': (
    'Túl sok próbálkozás. Próbáld később.',
    'Prea multe încercări. Încearcă mai târziu.',
  ),
  'Too many people are watching right now. An administrator can raise the limit under Settings.':
      (
        'Most túl sokan néznek egyszerre. A rendszergazda a Beállításokban emelheti a korlátot.',
        'Prea mulți vizionează acum. Un administrator poate mări limita din Setări.',
      ),
  'Too many searches. Try again in a few minutes.': (
    'Túl sok keresés. Próbáld néhány perc múlva.',
    'Prea multe căutări. Încearcă peste câteva minute.',
  ),
  'Track {n}': ('{n}. sáv', 'Pista {n}'),
  'Trailer': ('Előzetes', 'Trailer'),
  'Try again': ('Újra', 'Încearcă din nou'),
  'Type the address of your Cincinnemi server. It can be a local address, such as 192.168.1.50, or a web address, such as https://cinema.example.com.':
      (
        'Írd be a Cincinnemi szervered címét. Lehet helyi cím, például 192.168.1.50, vagy webcím, például https://cinema.example.com.',
        'Scrie adresa serverului Cincinnemi. Poate fi o adresă locală, ca 192.168.1.50, sau o adresă web, ca https://cinema.example.com.',
      ),
  'Username': ('Felhasználónév', 'Nume de utilizator'),
  'Usernames use 2 to 32 letters, numbers, dots, dashes or underscores.': (
    'A felhasználónév 2–32 betű, szám, pont, kötőjel vagy aláhúzás lehet.',
    'Numele de utilizator are 2–32 litere, cifre, puncte, cratime sau liniuțe jos.',
  ),
  'Watch again': ('Nézd újra', 'Vizionează din nou'),
  'Who’s watching?': ('Ki nézi?', 'Cine vizionează?'),
  'Wrong username or password.': (
    'Hibás felhasználónév vagy jelszó.',
    'Nume de utilizator sau parolă greșite.',
  ),
  'You already have every language you asked for.': (
    'Minden kért nyelv már megvan.',
    'Ai deja toate limbile cerute.',
  ),
  'You cannot delete your own account.': (
    'A saját fiókodat nem törölheted.',
    'Nu îți poți șterge propriul cont.',
  ),
  'You cannot remove your own administrator role.': (
    'A saját rendszergazdai jogodat nem veheted el.',
    'Nu îți poți elimina propriul rol de administrator.',
  ),
  'You have too many prepared downloads. Remove one first.': (
    'Túl sok előkészített letöltésed van. Előbb törölj egyet.',
    'Ai prea multe descărcări pregătite. Elimină una.',
  ),
  'Your current password is not correct.': (
    'A jelenlegi jelszó nem megfelelő.',
    'Parola actuală nu este corectă.',
  ),
  'Your daily OpenSubtitles download limit is used up.': (
    'Elfogyott a napi OpenSubtitles letöltési kereted.',
    'Ai atins limita zilnică de descărcări OpenSubtitles.',
  ),
  'Your library is empty': ('A könyvtárad üres', 'Biblioteca ta este goală'),
  '{h} h {m} min': ('{h} ó {m} perc', '{h} h {m} min'),
  '{m} min': ('{m} perc', '{m} min'),
  'New': ('Új', 'Nou'),
  'Play previews automatically': (
    'Előzetesek automatikus lejátszása',
    'Redă automat previzualizările',
  ),
  'On': ('Be', 'Pornit'),
  'Turn sound on': ('Hang bekapcsolása', 'Pornește sunetul'),
  'Turn sound off': ('Hang kikapcsolása', 'Oprește sunetul'),
  'Collections': ('Gyűjtemények', 'Colecții'),
  'Collection': ('Gyűjtemény', 'Colecție'),
  '{n} films': ('{n} film', '{n} filme'),
  'Next film': ('Következő film', 'Filmul următor'),
  'That collection is no longer in the library.': (
    'Ez a gyűjtemény már nincs a könyvtárban.',
    'Această colecție nu mai este în bibliotecă.',
  ),
};

String _language = 'en';

void setLanguage(String code) =>
    _language = const ['hu', 'ro'].contains(code) ? code : 'en';

String language() => _language;

/// Translates interface text, filling in {placeholders}. Unknown text stays as it is.
String tr(String text, [Map<String, Object> values = const {}]) {
  final entry = _translations[text];
  final translated = switch (_language) {
    'hu' => entry?.$1,
    'ro' => entry?.$2,
    _ => null,
  };
  return (translated ?? text).replaceAllMapped(
    RegExp(r'\{(\w+)\}'),
    (m) => '${values[m[1]] ?? m[0]}',
  );
}
