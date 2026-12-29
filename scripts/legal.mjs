// The legal pages of an installation that is open to others: imprint, privacy, terms and licences, in German and English.
// Who runs it comes from the environment or .env, never from this file. What the texts say about the services has to be
// true, so change them together with the program. See docs/development/legal.md.

const FIELDS = { name: "LUCENA_LEGAL_NAME", address: "LUCENA_LEGAL_ADDRESS", email: "LUCENA_LEGAL_EMAIL", source: "LUCENA_LEGAL_SOURCE" };
const MORE = { phone: "LUCENA_LEGAL_PHONE", vat: "LUCENA_LEGAL_VAT", business: "LUCENA_LEGAL_BUSINESS_ID" };

/** Who runs this installation, or nothing if it is only for the own computer. */
export function operator(values) {
  const read = (fields) => Object.fromEntries(Object.entries(fields).map(([key, name]) => [key, values[name]?.trim()]).filter(([, value]) => value));
  const [needed, more] = [read(FIELDS), read(MORE)];
  if (!Object.keys(needed).length && !Object.keys(more).length) return undefined;
  const missing = Object.keys(FIELDS).filter((key) => !needed[key]).map((key) => FIELDS[key]);
  if (missing.length) throw new Error(`the legal pages also need ${missing.join(", ")}`);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(needed.email)) throw new Error("LUCENA_LEGAL_EMAIL is not an e-mail address");
  if (URL.parse(needed.source)?.protocol !== "https:") throw new Error("LUCENA_LEGAL_SOURCE is not an https address");
  return { ...needed, ...more };
}

const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const link = (address, text = address) => `<a href="${escape(address)}">${escape(text)}</a>`;
const list = (...items) => `<ul>${items.filter(Boolean).map((item) => `<li>${item}</li>`).join("")}</ul>`;

export const LANGUAGES = ["de", "en"];
const TITLES = {
  de: { imprint: "Impressum", privacy: "Datenschutzerklärung", terms: "Nutzungsbedingungen", licences: "Lizenzen und Quellcode" },
  en: { imprint: "Legal notice", privacy: "Privacy policy", terms: "Terms of use", licences: "Licences and source code" },
};
/** The date of the texts below. Change it with them. */
const DATE = { de: "29. Dezember 2026", en: "29 December 2026" };

const contact = ({ name, address, email, phone }, words) =>
  `<p>${[name, ...address.split(/\s*[,|]\s*/)].map(escape).join("<br>")}</p><p>${words.email}: ${link(`mailto:${email}`, email)}${phone ? `<br>${words.phone}: ${escape(phone)}` : ""}</p>`;

const PAGES = {
  de: {
    imprint: ({ legal }) => `
<h2>Anbieter</h2>
${contact(legal, { email: "E-Mail", phone: "Telefon" })}
${legal.vat ? `<p>Umsatzsteuer-Identifikationsnummer: ${escape(legal.vat)}</p>` : ""}
${legal.business ? `<p>Wirtschafts-Identifikationsnummer: ${escape(legal.business)}</p>` : ""}
<h2>Verbindung zu anderen Anbietern</h2>
<p>Lucena Studio ist ein unabhängiges Projekt. Es gehört nicht zu Lichess, Chess.com, Google, dem Stockfish-Projekt, Leela Chess Zero oder der University of Toronto und wird von ihnen weder betrieben noch unterstützt. Ihre Namen und Zeichen gehören den jeweiligen Inhabern.</p>`,

    privacy: ({ legal, accounts }) => `
<h2>Das Wichtigste</h2>
${list("Ohne Konto bleiben deine Partien, Repertoires und dein Training in deinem Browser. Wir sehen sie nicht.",
  accounts && "Mit Konto werden sie zusätzlich online gespeichert, damit du sie auf allen deinen Geräten hast.",
  "Es gibt keine Werbung, keine Analyse deines Verhaltens und keine Weitergabe zu Werbezwecken.",
  "Engines rechnen auf deinem Gerät. Stellungen werden dafür nicht verschickt.")}
<h2>Verantwortlich</h2>
${contact(legal, { email: "E-Mail", phone: "Telefon" })}
<h2>Aufruf der Seite</h2>
<p>Die Seite wird von Cloudflare ausgeliefert (Cloudflare, Inc., 101 Townsend St, San Francisco, CA 94107, USA). Dabei verarbeitet Cloudflare technisch notwendige Daten: IP-Adresse, Zeitpunkt, aufgerufene Datei, Browser und Betriebssystem. Das ist nötig, um die Seite auszuliefern und Angriffe abzuwehren. Rechtsgrundlage ist unser berechtigtes Interesse an einem sicheren und funktionierenden Angebot (Art. 6 Abs. 1 Buchst. f DSGVO). Wir selbst führen keine Zugriffsprotokolle.</p>
<h2>Speicher in deinem Browser</h2>
<p>Lucena legt Partien, Repertoires, Training, Einstellungen, Anordnungen und heruntergeladene Engine-Dateien im Speicher deines Browsers ab${accounts ? ", außerdem deine Anmeldung, falls du ein Konto benutzt" : ""}. Ohne diesen Speicher funktioniert das Programm nicht, deshalb ist dafür keine Einwilligung nötig (§ 25 Abs. 2 Nr. 2 TDDDG). Cookies zur Wiedererkennung oder für Werbung gibt es nicht. Du löschst alles, indem du in deinem Browser die Websitedaten für diese Adresse löschst.</p>
${accounts ? `<h2>Konto und Synchronisierung</h2>
<p>Ein Konto ist freiwillig. Wenn du eines anlegst, speichern wir:</p>
${list("<b>Für die Anmeldung:</b> bei Google deine E-Mail-Adresse, deinen Namen und die Adresse deines Profilbilds; bei Lichess deinen Benutzernamen und deine Kennung dort; bei Anmeldung per E-Mail, falls angeboten, deine Adresse und dein Passwort in verschlüsselter Form. Dazu eine Kennung des Kontos, die Zeitpunkte der Anmeldung sowie IP-Adresse und Browser deiner Sitzungen.",
  "<b>Deine Inhalte:</b> Partien mit Kommentaren, Ordner, Repertoires, Training, Einstellungen und Anordnungen.")}
<p>Das ist nötig, um dir das Konto bereitzustellen (Art. 6 Abs. 1 Buchst. b DSGVO). IP-Adressen und Protokolle dienen außerdem der Sicherheit (Art. 6 Abs. 1 Buchst. f DSGVO). Andere Nutzer können deine Inhalte nicht sehen. Sie sind nicht Ende-zu-Ende-verschlüsselt; der Betreiber könnte sie technisch einsehen, tut das aber nur, wenn es für den Betrieb oder aus rechtlichen Gründen nötig ist.</p>
<p>Gespeichert werden sie bei Supabase (Supabase Pte. Ltd., Singapur, und Supabase, Inc., USA) in einem Rechenzentrum in Irland. Supabase verarbeitet sie nur in unserem Auftrag.</p>
<p><b>Dauer:</b> bis du sie löschst. Unter <b>Konto → Konto löschen</b> entfernst du das Konto und alle Inhalte sofort aus der Datenbank. Protokolle und etwaige Sicherungen des Dienstleisters laufen nach dessen Fristen ab. Von Einträgen, die du einzeln löschst, bleibt bis zum Löschen des Kontos eine Markierung ohne Inhalt, damit sie auch auf deinen anderen Geräten verschwinden.</p>
<h2>Anmeldung über Google oder Lichess</h2>
<p>Wählst du diesen Weg, leitet dich dein Browser zu Google (Google Ireland Limited, Gordon House, Barrow Street, Dublin 4, Irland) oder zu Lichess (lichess.org, Frankreich) weiter. Dort meldest du dich an, und der Anbieter erfährt, dass du dich bei Lucena anmeldest. Wir erhalten die oben genannten Angaben, aber nie dein Passwort, und wir greifen auf nichts anderes in deinem Konto dort zu. Was der Anbieter selbst speichert, steht in den Erklärungen von ${link("https://policies.google.com/privacy", "Google")} und ${link("https://lichess.org/privacy", "Lichess")}.</p>` : ""}
<h2>Partien von Lichess und Chess.com</h2>
<p>Wenn du Partien eines Kontos holst oder die Meisterpartien von Lichess abfragst, fragt dein Browser direkt bei lichess.org oder api.chess.com (Chess.com, LLC, USA) an. Übertragen werden deine IP-Adresse und je nach Abfrage der Benutzername, der Zeitraum oder die Stellung. Das geschieht nur, wenn du die Funktion benutzt (Art. 6 Abs. 1 Buchst. b DSGVO). Es gelten die Erklärungen von ${link("https://lichess.org/privacy", "Lichess")} und ${link("https://www.chess.com/legal/privacy", "Chess.com")}.</p>
<h2>Namen anderer Spieler</h2>
<p>Partien enthalten die Namen beider Spieler, oft auch Wertungszahl, Datum und Turnier. ${accounts ? "Lädst du sie in dein Konto, speichern wir sie für dich, damit du sie benutzen kannst (Art. 6 Abs. 1 Buchst. f DSGVO). Andere Nutzer sehen sie nicht. Stehst du in Partien, die jemand hier gespeichert hat, gelten deine Rechte unten auch für dich." : "Sie bleiben auf deinem Gerät."}</p>
<h2>E-Mails an uns</h2>
<p>Schreibst du uns, verwenden wir deine Angaben, um zu antworten, und löschen sie, sobald sie nicht mehr gebraucht werden und keine gesetzliche Pflicht entgegensteht (Art. 6 Abs. 1 Buchst. b und f DSGVO).</p>
<h2>Übermittlung in andere Länder</h2>
<p>${accounts ? "Cloudflare und Supabase" : "Cloudflare"} und deren Unterauftragnehmer können Daten auch außerhalb der EU verarbeiten, vor allem in den USA${accounts ? " und in Singapur" : ""}. Grundlage sind ein Angemessenheitsbeschluss der EU-Kommission, soweit er für den Anbieter gilt, und sonst die Standardvertragsklauseln der EU (Art. 45 und 46 DSGVO), die Teil unserer Verträge zur Auftragsverarbeitung sind: ${link("https://www.cloudflare.com/cloudflare-customer-dpa/", "Cloudflare")}${accounts ? `, ${link("https://supabase.com/legal/dpa", "Supabase")}` : ""}.</p>
<h2>Deine Rechte</h2>
<p>Du kannst Auskunft über deine Daten verlangen, sie berichtigen, löschen oder ihre Verarbeitung einschränken lassen und sie in einem gängigen Format erhalten (Art. 15 bis 20 DSGVO). Vieles geht direkt im Programm: <b>Datei → Sicherung von allem speichern</b> und die Exporte als PGN${accounts ? ", <b>Konto → Konto löschen</b>" : ""}. Für alles andere genügt eine E-Mail.</p>
<p><b>Widerspruch:</b> Verarbeiten wir Daten aufgrund eines berechtigten Interesses, kannst du dem aus Gründen, die sich aus deiner besonderen Situation ergeben, jederzeit widersprechen (Art. 21 DSGVO).</p>
<p>Du kannst dich außerdem bei einer Datenschutz-Aufsichtsbehörde beschweren, zum Beispiel an deinem Wohnort (${link("https://www.bfdi.bund.de/DE/Service/Anschriften/Laender/Laender-node.html", "Liste der Behörden")}).</p>
<h2>Weitere Hinweise</h2>
<p>Du bist nicht verpflichtet, uns Daten zu geben; ohne die Angaben zur Anmeldung gibt es allerdings kein Konto. Automatisierte Entscheidungen im Sinne von Art. 22 DSGVO finden nicht statt. Ändert sich das Angebot, passen wir diese Erklärung an.</p>`,

    terms: ({ legal, accounts }) => `
<h2>1. Worum es geht</h2>
<p>${escape(legal.name)} (Anschrift im Impressum) stellt unter dieser Adresse Lucena Studio bereit, ein Programm zum Analysieren und Trainieren von Schach. Diese Bedingungen gelten für die Nutzung der Seite${accounts ? " und des Kontos" : ""}. Die Nutzung ist zurzeit kostenlos. Kostenpflichtige Funktionen gibt es nicht; kämen welche dazu, würdest du sie nur durch eine eigene, ausdrückliche Bestellung mit eigenen Bedingungen buchen.</p>
<h2>2. Freie Software</h2>
<p>Das Programm selbst ist freie Software. Was du damit tun darfst, regeln seine Lizenzen (GPL und AGPL, siehe Lizenzen und Quellcode). Diese Bedingungen schränken diese Rechte nicht ein; sie betreffen nur den Dienst unter dieser Adresse.</p>
${accounts ? `<h2>3. Konto</h2>
${list("Ein Konto ist freiwillig. Du musst mindestens 16 Jahre alt sein oder die Zustimmung deiner Eltern haben.",
  "Der Vertrag über das Konto kommt mit deiner ersten Anmeldung zustande. Halte deinen Zugang geheim und gib ihn nicht weiter.",
  "Der Speicherplatz ist begrenzt. Wie viel du hast, steht im Fenster „Konto“. Ist er voll, bleiben neue Daten nur auf deinem Gerät.",
  "Du kannst das Konto jederzeit ohne Frist im Programm löschen. Wir können es mit einer Frist von vier Wochen kündigen. Bei schweren Verstößen gegen diese Bedingungen können wir es sofort sperren.")}` : "<h2>3. Deine Daten</h2><p>Deine Daten liegen nur in deinem Browser.</p>"}
<h2>4. Deine Inhalte</h2>
<p>Deine Partien, Repertoires und Kommentare bleiben deine.${accounts ? " Du erlaubst uns nur, sie zu speichern und auf deine Geräte zu übertragen, soweit die Synchronisierung das braucht." : ""} Speichere nur Inhalte, die du benutzen darfst, zum Beispiel keine gekauften Kurse zur Weitergabe an andere.</p>
<h2>5. Was nicht erlaubt ist</h2>
${list("den Dienst stören, überlasten oder Schutzmaßnahmen umgehen,", accounts && "auf Daten anderer Nutzer zugreifen oder es versuchen,", "rechtswidrige Inhalte speichern,", "Engines in laufenden Partien benutzen, in denen das verboten ist. Dafür bist du selbst verantwortlich.")}
<h2>6. Verfügbarkeit und Sicherungen</h2>
<p>Der Dienst ist ein kleines Projekt. Wir bemühen uns um einen störungsfreien Betrieb, versprechen aber keine bestimmte Verfügbarkeit, und Funktionen können sich ändern oder wegfallen. Lege von wichtigen Daten eigene Sicherungen an: <b>Datei → Sicherung von allem speichern</b>. Stellen wir den Dienst ein, kündigen wir das möglichst vier Wochen vorher an, damit du deine Daten mitnehmen kannst.</p>
<h2>7. Haftung</h2>
<p>Wir haften unbeschränkt bei Vorsatz und grober Fahrlässigkeit, bei Verletzung von Leben, Körper oder Gesundheit, nach dem Produkthaftungsgesetz und soweit wir etwas garantiert oder arglistig verschwiegen haben. Bei einfacher Fahrlässigkeit haften wir nur, wenn wir eine wesentliche Vertragspflicht verletzen, also eine, auf deren Einhaltung du regelmäßig vertrauen darfst, und dann nur für den vorhersehbaren, vertragstypischen Schaden. Im Übrigen ist die Haftung ausgeschlossen. Das gilt auch für Personen, die für uns tätig sind. Gesetzliche Rechte als Verbraucher bleiben unberührt.</p>
<h2>8. Änderungen</h2>
<p>${accounts ? "Ändern wir diese Bedingungen zu deinem Nachteil, bitten wir dich vorher um Zustimmung. Stimmst du nicht zu, kannst du deine Daten mitnehmen und das Konto löschen." : "Es gilt die Fassung, die bei deinem Besuch hier steht."}</p>
<h2>9. Recht</h2>
<p>Es gilt deutsches Recht. Bist du Verbraucher und wohnst in einem anderen Land, behältst du den Schutz der zwingenden Vorschriften dort.</p>`,

    licences: ({ legal, tree }) => `
<h2>Quellcode</h2>
<p>Lucena Studio ist freie Software unter der GNU General Public License, Version 3 oder später. Der Teil für Maia 3 steht unter der GNU Affero General Public License, Version 3. Du darfst das Programm benutzen, untersuchen, weitergeben und verändern. Es kommt ohne jede Gewährleistung, soweit das Gesetz das zulässt.</p>
<p>Der Quellcode genau dieser Fassung: ${link(tree)}</p>
<h2>Engines und Netze</h2>
${list(`<b>Stockfish 19</b> als ${link("https://github.com/nmrugg/stockfish.js", "Stockfish.js")} 19.0.2, © Chess.com, LLC, und die Stockfish-Autoren, GPL-3.0, unverändert. ${link("https://github.com/nmrugg/stockfish.js/tree/v19.0.2", "Quellcode")}`,
  `<b>Maia 3</b> vom Computational Social Science Lab der University of Toronto, AGPL-3.0. Netze: ${link("https://huggingface.co/UofTCSSLab", "UofTCSSLab")}, ${link("https://github.com/CSSLab/maia3", "Quellcode des Originals")}; für den Browser nachgebaut in diesem Projekt.`,
  `<b>Lc0</b>, nachgebaut nach ${link("https://github.com/LeelaChessZero/lc0", "Leela Chess Zero")} 0.32, GPL-3.0 oder später.`,
  "<b>Netz t1-256x10-distilled-swa-2432500</b> von masterkni6 und dem Projekt Leela Chess Zero, frei nutzbar. Danke dafür!")}
<h2>Figuren, Schriften, Daten</h2>
${list("Figuren „cburnett“ von Colin M. L. Burnett, GPL-2.0 oder später.", "Schriften Inter, Inter Tight und JetBrains Mono, SIL Open Font License 1.1.", `Eröffnungsnamen von ${link("https://github.com/lichess-org/chess-openings", "lichess-org/chess-openings")}, CC0.`)}
<h2>Alle Texte</h2>
${list(link("/LICENSE.txt", "GNU General Public License 3"), link("/AGPL.txt", "GNU Affero General Public License 3"), link("/THIRD_PARTY.txt", "Fremde Bestandteile und ihre Herkunft"), link("/notices.txt", "Lizenztexte aller Bibliotheken und Schriften"))}
<p>Fragen zu Lizenzen beantwortet ${link(`mailto:${legal.email}`, legal.email)}.</p>`,
  },

  en: {
    imprint: ({ legal }) => `
<h2>Provider</h2>
${contact(legal, { email: "E-mail", phone: "Phone" })}
${legal.vat ? `<p>VAT identification number: ${escape(legal.vat)}</p>` : ""}
${legal.business ? `<p>Business identification number: ${escape(legal.business)}</p>` : ""}
<h2>Relation to others</h2>
<p>Lucena Studio is an independent project. It does not belong to Lichess, Chess.com, Google, the Stockfish project, Leela Chess Zero or the University of Toronto, and is neither run nor endorsed by them. Their names and marks belong to their owners.</p>`,

    privacy: ({ legal, accounts }) => `
<h2>In short</h2>
${list("Without an account, your games, repertoires and training stay in your browser. We do not see them.",
  accounts && "With an account they are also stored online, so that you have them on all your devices.",
  "There is no advertising, no analysis of what you do, and nothing is passed on for advertising.",
  "Engines run on your device. No positions are sent for that.")}
<h2>Controller</h2>
${contact(legal, { email: "E-mail", phone: "Phone" })}
<h2>Opening the page</h2>
<p>The page is delivered by Cloudflare (Cloudflare, Inc., 101 Townsend St, San Francisco, CA 94107, USA). Cloudflare processes what is technically necessary: IP address, time, requested file, browser and operating system. This is needed to deliver the page and to fend off attacks. The legal basis is our legitimate interest in a secure and working service (Art. 6(1)(f) GDPR). We keep no access logs ourselves.</p>
<h2>Storage in your browser</h2>
<p>Lucena keeps games, repertoires, training, settings, layouts and downloaded engine files in the storage of your browser${accounts ? ", and your login if you use an account" : ""}. The program does not work without it, so no consent is needed (section 25(2) no. 2 of the German TDDDG). There are no cookies for tracking or advertising. You delete everything by clearing the site data for this address in your browser.</p>
${accounts ? `<h2>Account and synchronisation</h2>
<p>An account is optional. If you create one, we store:</p>
${list("<b>For signing in:</b> with Google your e-mail address, your name and the address of your profile picture; with Lichess your user name and your id there; with e-mail, if offered, your address and your password in encrypted form. Also an id of the account, the times of signing in, and the IP address and browser of your sessions.",
  "<b>Your content:</b> games with comments, folders, repertoires, training, settings and layouts.")}
<p>This is needed to provide the account (Art. 6(1)(b) GDPR). IP addresses and logs also serve security (Art. 6(1)(f) GDPR). Other users cannot see your content. It is not encrypted end to end; the operator could technically look at it, but does so only if running the service or the law requires it.</p>
<p>It is stored at Supabase (Supabase Pte. Ltd., Singapore, and Supabase, Inc., USA) in a data centre in Ireland. Supabase processes it only on our behalf.</p>
<p><b>How long:</b> until you delete it. <b>Account → Delete account</b> removes the account and all content from the database at once. Logs and any backups of the service provider expire by its own periods. For entries that you delete one by one, a mark without content stays until the account is deleted, so that they also disappear from your other devices.</p>
<h2>Signing in with Google or Lichess</h2>
<p>If you choose this way, your browser goes to Google (Google Ireland Limited, Gordon House, Barrow Street, Dublin 4, Ireland) or to Lichess (lichess.org, France). You sign in there, and the provider learns that you sign in to Lucena. We receive what is named above, but never your password, and we access nothing else in your account there. What the provider itself stores is in the policies of ${link("https://policies.google.com/privacy", "Google")} and ${link("https://lichess.org/privacy", "Lichess")}.</p>` : ""}
<h2>Games from Lichess and Chess.com</h2>
<p>If you fetch the games of an account or look something up in the master games of Lichess, your browser asks lichess.org or api.chess.com (Chess.com, LLC, USA) directly. It sends your IP address and, depending on the request, the user name, the period or the position. This happens only when you use the function (Art. 6(1)(b) GDPR). The policies of ${link("https://lichess.org/privacy", "Lichess")} and ${link("https://www.chess.com/legal/privacy", "Chess.com")} apply.</p>
<h2>Names of other players</h2>
<p>Games contain the names of both players, often also rating, date and event. ${accounts ? "If you store them in your account, we keep them for you so that you can use them (Art. 6(1)(f) GDPR). Other users do not see them. If you appear in games that somebody has stored here, the rights below are yours as well." : "They stay on your device."}</p>
<h2>E-mails to us</h2>
<p>If you write to us, we use your details to answer and delete them as soon as they are no longer needed and no legal duty prevents it (Art. 6(1)(b) and (f) GDPR).</p>
<h2>Transfers to other countries</h2>
<p>${accounts ? "Cloudflare and Supabase" : "Cloudflare"} and their subprocessors may also process data outside the EU, above all in the USA${accounts ? " and Singapore" : ""}. The basis is an adequacy decision of the European Commission where it covers the provider, and otherwise the EU standard contractual clauses (Art. 45 and 46 GDPR), which are part of our data processing agreements: ${link("https://www.cloudflare.com/cloudflare-customer-dpa/", "Cloudflare")}${accounts ? `, ${link("https://supabase.com/legal/dpa", "Supabase")}` : ""}.</p>
<h2>Your rights</h2>
<p>You can ask for access to your data, have it corrected, deleted or its processing restricted, and receive it in a common format (Art. 15 to 20 GDPR). Much of it works in the program: <b>File → Save a backup of everything</b> and the exports as PGN${accounts ? ", <b>Account → Delete account</b>" : ""}. For everything else an e-mail is enough.</p>
<p><b>Objection:</b> where we process data on the basis of a legitimate interest, you can object at any time on grounds relating to your particular situation (Art. 21 GDPR).</p>
<p>You can also complain to a data protection authority, for example where you live (${link("https://www.edpb.europa.eu/about-edpb/about-edpb/members_en", "list of authorities")}).</p>
<h2>Further notes</h2>
<p>You are not obliged to give us data; without the details for signing in there is no account, however. There are no automated decisions within the meaning of Art. 22 GDPR. If the service changes, we adapt this policy.</p>`,

    terms: ({ legal, accounts }) => `
<p><i>The German version is binding; this translation is for your convenience.</i></p>
<h2>1. What this is about</h2>
<p>${escape(legal.name)} (address in the legal notice) provides Lucena Studio at this address, a program for analysing and training chess. These terms apply to the use of the page${accounts ? " and of the account" : ""}. Use is free of charge at present. There are no paid functions; if any were added, you would book them only by a separate, explicit order with terms of its own.</p>
<h2>2. Free software</h2>
<p>The program itself is free software. What you may do with it is set out in its licences (GPL and AGPL, see Licences and source code). These terms do not restrict those rights; they only concern the service at this address.</p>
${accounts ? `<h2>3. Account</h2>
${list("An account is optional. You must be at least 16 years old or have the consent of your parents.",
  "The contract for the account is made when you first sign in. Keep your access secret and do not pass it on.",
  "Storage is limited. How much you have is shown in the window “Account”. When it is full, new data stays on your device only.",
  "You can delete the account in the program at any time without notice. We can end it with four weeks' notice. In case of serious breaches of these terms we can block it at once.")}` : "<h2>3. Your data</h2><p>Your data is only in your browser.</p>"}
<h2>4. Your content</h2>
<p>Your games, repertoires and comments remain yours.${accounts ? " You only allow us to store them and transfer them to your devices as far as synchronisation needs it." : ""} Store only content that you may use, for example no purchased courses to pass on to others.</p>
<h2>5. What is not allowed</h2>
${list("disturbing or overloading the service, or getting around its protection,", accounts && "accessing data of other users or trying to,", "storing unlawful content,", "using engines in running games where that is forbidden. You are responsible for this yourself.")}
<h2>6. Availability and backups</h2>
<p>The service is a small project. We do our best to keep it running but promise no particular availability, and functions may change or disappear. Make your own backups of important data: <b>File → Save a backup of everything</b>. If we end the service, we announce it four weeks ahead where possible, so that you can take your data with you.</p>
<h2>7. Liability</h2>
<p>We are liable without limit for intent and gross negligence, for injury to life, body or health, under the German Product Liability Act, and as far as we have guaranteed something or fraudulently concealed it. For slight negligence we are liable only if we breach an essential duty of the contract, that is one on which you may regularly rely, and then only for the foreseeable damage typical of such a contract. Otherwise liability is excluded. This also applies to people who work for us. Your statutory rights as a consumer remain unaffected.</p>
<h2>8. Changes</h2>
<p>${accounts ? "If we change these terms to your disadvantage, we ask for your consent beforehand. If you do not agree, you can take your data with you and delete the account." : "The version shown here at the time of your visit applies."}</p>
<h2>9. Law</h2>
<p>German law applies. If you are a consumer and live in another country, you keep the protection of the mandatory rules there.</p>`,

    licences: ({ legal, tree }) => `
<h2>Source code</h2>
<p>Lucena Studio is free software under the GNU General Public License, version 3 or later. The part for Maia 3 is under the GNU Affero General Public License, version 3. You may use, study, share and change the program. It comes without any warranty, as far as the law permits.</p>
<p>The source code of exactly this version: ${link(tree)}</p>
<h2>Engines and networks</h2>
${list(`<b>Stockfish 19</b> as ${link("https://github.com/nmrugg/stockfish.js", "Stockfish.js")} 19.0.2, © Chess.com, LLC, and the Stockfish authors, GPL-3.0, unchanged. ${link("https://github.com/nmrugg/stockfish.js/tree/v19.0.2", "Source code")}`,
  `<b>Maia 3</b> by the Computational Social Science Lab, University of Toronto, AGPL-3.0. Networks: ${link("https://huggingface.co/UofTCSSLab", "UofTCSSLab")}, ${link("https://github.com/CSSLab/maia3", "source code of the original")}; rebuilt for the browser in this project.`,
  `<b>Lc0</b>, rebuilt after ${link("https://github.com/LeelaChessZero/lc0", "Leela Chess Zero")} 0.32, GPL-3.0 or later.`,
  "<b>Network t1-256x10-distilled-swa-2432500</b> by masterkni6 and the Leela Chess Zero project, free for any use. Thank you!")}
<h2>Pieces, fonts, data</h2>
${list("“cburnett” pieces by Colin M. L. Burnett, GPL-2.0 or later.", "Fonts Inter, Inter Tight and JetBrains Mono, SIL Open Font License 1.1.", `Opening names from ${link("https://github.com/lichess-org/chess-openings", "lichess-org/chess-openings")}, CC0.`)}
<h2>All texts</h2>
${list(link("/LICENSE.txt", "GNU General Public License 3"), link("/AGPL.txt", "GNU Affero General Public License 3"), link("/THIRD_PARTY.txt", "Third-party material and where it comes from"), link("/notices.txt", "Licence texts of all libraries and fonts"))}
<p>Questions about licences: ${link(`mailto:${legal.email}`, legal.email)}.</p>`,
  },
};

const STYLE = `:root{color-scheme:light dark;--ink:light-dark(#1b1d20,#eceef0);--quiet:light-dark(#5c626a,#a5abb2);--line:light-dark(#d9dce0,#3b3e43)}
body{margin:0;background:light-dark(#fff,#1b1c1f);color:var(--ink);font:16px/1.6 Inter,system-ui,sans-serif;overflow-wrap:break-word}
main,header{max-width:42rem;margin:auto;padding:0 1.25rem}main{padding-bottom:4rem}header{padding-top:1.5rem}
nav{display:flex;flex-wrap:wrap;gap:.35rem 1.1rem;border-bottom:1px solid var(--line);padding-bottom:1rem;font-size:.9rem}
h1{font-size:1.9rem;line-height:1.2;margin:2rem 0 .25rem}h2{font-size:1.12rem;margin:2rem 0 .4rem}p,ul{margin:.6rem 0}ul{padding-left:1.25rem}li{margin:.35rem 0}
a{color:inherit;text-underline-offset:3px}a[aria-current]{font-weight:700;text-decoration:none}.quiet{color:var(--quiet);font-size:.9rem}`;

/** All pages as `[address, HTML]`; none without an operator. `commit` is the version of the source that is online. */
export function legalPages({ legal, supabase }, commit) {
  if (!legal) return [];
  const source = legal.source.replace(/\/$/, "");
  const facts = { legal, accounts: !!supabase, tree: commit ? `${source}/tree/${commit}` : source };
  return LANGUAGES.flatMap((language) => {
    const other = LANGUAGES.find((l) => l !== language);
    return Object.entries(TITLES[language]).map(([page, title]) => {
      const nav = Object.entries(TITLES[language]).map(([to, name]) => `<a href="/legal/${language}/${to}.html"${to === page ? ' aria-current="page"' : ""}>${name}</a>`);
      return [
        `legal/${language}/${page}.html`,
        `<!doctype html>
<html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title} – Lucena Studio</title><link rel="icon" href="/icon.svg"><style>${STYLE}</style></head>
<body><header><nav><a href="/">Lucena Studio</a>${nav.join("")}<a href="/legal/${other}/${page}.html" lang="${other}" hreflang="${other}">${{ de: "Deutsch", en: "English" }[other]}</a></nav></header>
<main><h1>${title}</h1><p class="quiet">${{ de: "Stand", en: "Last changed" }[language]}: ${DATE[language]}</p>${PAGES[language][page](facts)}</main></body></html>
`,
      ];
    });
  });
}
