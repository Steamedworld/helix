/**
 * Synthetic benchmark vocabulary. Everything here is fictional or generic: no real titles, people or
 * descriptions. Concept words per theme and language are what an item's overview is built from.
 * By construction the FIRST concept word of a language is the "literal" query word; documents use it
 * only for the lexical-friendly share of items, so paraphrase-only items measure meaning, not keywords.
 */
export type Lang = 'en' | 'es' | 'fr' | 'de'
export const LANGS: Lang[] = ['en', 'es', 'fr', 'de']

export interface Theme {
  id: string
  genres: string[]
  words: Record<Lang, string[]>
  /** Natural-language query phrasings. */
  ask: Record<Lang, string[]>
}

const t = (id: string, genres: string, en: string, es: string, fr: string, de: string, ask: [string, string, string, string]): Theme => ({
  id, genres: genres.split('|'),
  words: { en: en.split('|'), es: es.split('|'), fr: fr.split('|'), de: de.split('|') },
  ask: { en: [`films about ${en.split('|')[0]}`, `a slow story about ${en.split('|')[1]} and ${en.split('|')[0]}`], es: [`historias sobre ${ask[1]}`], fr: [`histoires de ${ask[2]}`], de: [`Geschichten über ${ask[3]}`] },
})

export const THEMES: Theme[] = [
  t('grief', 'Drama', 'grief|mourning|bereaved|widow|funeral|loss of her husband', 'duelo|luto|viuda|funeral', 'deuil|veuve|funérailles|chagrin', 'Trauer|Witwe|Beerdigung|Verlust', ['', 'el duelo', 'deuil', 'Trauer']),
  t('heist', 'Crime', 'heist|robbery|vault|thieves|safecracker|stolen diamonds', 'atraco|ladrones|bóveda|botín', 'braquage|voleurs|coffre-fort|butin', 'Raubüberfall|Diebe|Tresor|Beute', ['', 'un atraco', 'braquage', 'Raubüberfall']),
  t('loneliness', 'Drama|Science Fiction', 'loneliness|isolation|alone|solitude|abandoned|no one to talk to', 'soledad|aislamiento|abandonado|solitario', 'solitude|isolement|abandonné|seul', 'Einsamkeit|Isolation|verlassen|allein', ['', 'la soledad', 'solitude', 'Einsamkeit']),
  t('revenge', 'Thriller', 'revenge|vengeance|retribution|avenge|payback|settle the score', 'venganza|vengar|represalia|ajustar cuentas', 'vengeance|venger|représailles|régler ses comptes', 'Rache|rächen|Vergeltung|Abrechnung', ['', 'la venganza', 'vengeance', 'Rache']),
  t('coming_of_age', 'Drama|Comedy', 'coming of age|adolescence|teenager|growing up|first summer|high school', 'adolescencia|crecer|juventud|instituto', 'adolescence|grandir|jeunesse|lycée', 'Erwachsenwerden|Jugend|Teenager|Schulzeit', ['', 'la adolescencia', 'adolescence', 'Erwachsenwerden']),
  t('survival', 'Adventure', 'survival|stranded|wilderness|shipwreck|starvation|rescue', 'supervivencia|náufragos|desierto|rescate', 'survie|naufragés|désert|sauvetage', 'Überleben|gestrandet|Wildnis|Rettung', ['', 'la supervivencia', 'survie', 'Überleben']),
  t('forbidden_love', 'Romance', 'forbidden love|secret affair|star-crossed lovers|forbidden romance|rival families', 'amor prohibido|romance secreto|amantes|familias rivales', 'amour interdit|liaison secrète|amants|familles rivales', 'verbotene Liebe|heimliche Affäre|Liebende|verfeindete Familien', ['', 'el amor prohibido', 'amour interdit', 'verbotene Liebe']),
  t('corruption', 'Crime|Drama', 'corruption|bribery|crooked|scandal|politician|cover-up', 'corrupción|soborno|escándalo|político', 'corruption|pots-de-vin|scandale|politicien', 'Korruption|Bestechung|Skandal|Politiker', ['', 'la corrupción', 'corruption', 'Korruption']),
  t('first_contact', 'Science Fiction', 'first contact|alien|extraterrestrial|signal from space|visitors', 'primer contacto|alienígena|extraterrestre|señal del espacio', 'premier contact|extraterrestre|signal de l\'espace|visiteurs', 'Erstkontakt|Außerirdische|Signal aus dem All|Besucher', ['', 'el primer contacto', 'premier contact', 'Erstkontakt']),
  t('haunting', 'Horror', 'ghost|haunting|haunted house|spirits|supernatural|curse', 'fantasma|casa encantada|espíritus|maldición', 'fantôme|maison hantée|esprits|malédiction', 'Geist|Spukhaus|Geister|Fluch', ['', 'los fantasmas', 'fantôme', 'Geister']),
  t('family_secrets', 'Drama|Mystery', 'family secrets|inheritance|estranged|buried past|reunion|hidden truth', 'secretos familiares|herencia|distanciados|pasado oculto', 'secrets de famille|héritage|brouillés|passé enfoui', 'Familiengeheimnisse|Erbe|entfremdet|verborgene Wahrheit', ['', 'los secretos familiares', 'secrets de famille', 'Familiengeheimnisse']),
  t('war_aftermath', 'War|Drama', 'aftermath of war|veteran|ruins|occupation|refugees|ceasefire', 'secuelas de la guerra|veterano|ruinas|refugiados', 'séquelles de la guerre|vétéran|ruines|réfugiés', 'Kriegsfolgen|Veteran|Ruinen|Flüchtlinge', ['', 'las secuelas de la guerra', 'séquelles de la guerre', 'Kriegsfolgen']),
  t('identity', 'Mystery|Thriller', 'identity|amnesia|impostor|double life|who she really is|memory loss', 'identidad|amnesia|impostor|doble vida', 'identité|amnésie|imposteur|double vie', 'Identität|Amnesie|Hochstapler|Doppelleben', ['', 'la identidad', 'identité', 'Identität']),
  t('friendship', 'Comedy|Adventure', 'friendship|best friends|loyalty|companions|bond|road trip', 'amistad|mejores amigos|lealtad|compañeros', 'amitié|meilleurs amis|loyauté|compagnons', 'Freundschaft|beste Freunde|Treue|Gefährten', ['', 'la amistad', 'amitié', 'Freundschaft']),
  t('justice', 'Drama|Crime', 'justice|trial|courtroom|wrongful conviction|lawyer|verdict', 'justicia|juicio|tribunal|abogado', 'justice|procès|tribunal|avocat', 'Gerechtigkeit|Prozess|Gericht|Anwalt', ['', 'la justicia', 'justice', 'Gerechtigkeit']),
  t('escape', 'Thriller|Adventure', 'escape|prison break|fugitive|on the run|border crossing|captivity', 'fuga|prisión|fugitivo|cautiverio', 'évasion|prison|fugitif|captivité', 'Flucht|Gefängnis|Flüchtling|Gefangenschaft', ['', 'la fuga', 'évasion', 'Flucht']),
  t('rivalry', 'Sport|Drama', 'rivalry|competition|championship|nemesis|duel|bitter enemies', 'rivalidad|competencia|campeonato|némesis', 'rivalité|compétition|championnat|ennemi juré', 'Rivalität|Wettkampf|Meisterschaft|Erzfeind', ['', 'la rivalidad', 'rivalité', 'Rivalität']),
  t('redemption', 'Drama', 'redemption|forgiveness|second chance|atonement|ex-convict|making amends', 'redención|perdón|segunda oportunidad|expiación', 'rédemption|pardon|seconde chance|expiation', 'Erlösung|Vergebung|zweite Chance|Sühne', ['', 'la redención', 'rédemption', 'Erlösung']),
]

/** Themes that exist ONLY in the hidden library: queries about them must never surface anything for an ordinary member. */
export const HIDDEN_ONLY_THEMES = ['rivalry', 'redemption']

export const PROTAGONISTS: Record<Lang, string[]> = {
  en: ['A retired teacher', 'Two sisters', 'A young fisherman', 'A cartographer', 'An old pianist', 'A night-shift nurse'],
  es: ['Una maestra jubilada', 'Dos hermanas', 'Un joven pescador', 'Una cartógrafa', 'Un viejo pianista'],
  fr: ['Une institutrice retraitée', 'Deux sœurs', 'Un jeune pêcheur', 'Une cartographe', 'Un vieux pianiste'],
  de: ['Eine pensionierte Lehrerin', 'Zwei Schwestern', 'Ein junger Fischer', 'Eine Kartografin', 'Ein alter Pianist'],
}
export const SETTINGS: Record<Lang, string[]> = {
  en: ['a mountain village', 'a coastal town', 'the capital', 'a desert outpost', 'an island lighthouse'],
  es: ['un pueblo de montaña', 'una ciudad costera', 'la capital', 'un puesto del desierto'],
  fr: ['un village de montagne', 'une ville côtière', 'la capitale', 'un avant-poste du désert'],
  de: ['einem Bergdorf', 'einer Küstenstadt', 'der Hauptstadt', 'einem Wüstenposten'],
}
export const TEMPLATES: Record<Lang, string[]> = {
  en: ['{P} struggles with {C} in {S}.', 'In {S}, {P} confronts {C}.', 'A story of {C}: {P} must face the past in {S}.', '{P} discovers that {C} will change everything.'],
  es: ['{P} lucha con {C} en {S}.', 'En {S}, {P} se enfrenta a {C}.', 'Una historia de {C}: {P} debe enfrentar su pasado en {S}.'],
  fr: ['{P} lutte contre {C} à {S}.', 'À {S}, {P} affronte {C}.', 'Une histoire de {C} : {P} doit affronter son passé à {S}.'],
  de: ['{P} kämpft mit {C} in {S}.', 'In {S} stellt sich {P} {C}.', 'Eine Geschichte über {C}: {P} muss sich seiner Vergangenheit in {S} stellen.'],
}
export const NEUTRAL: Record<Lang, string[]> = {
  en: ['A quiet tale told over one long winter.', 'Shot entirely on location.', 'An ensemble piece with a memorable score.'],
  es: ['Un relato tranquilo durante un largo invierno.', 'Rodada íntegramente en exteriores.'],
  fr: ['Un récit tranquille pendant un long hiver.', 'Tourné entièrement en décors naturels.'],
  de: ['Eine stille Erzählung über einen langen Winter.', 'Komplett an Originalschauplätzen gedreht.'],
}

export const TITLE_A: Record<Lang, string[]> = {
  en: ['Silver', 'Hollow', 'Winter', 'Paper', 'Copper', 'Distant', 'Golden', 'Fading', 'Northern', 'Quiet', 'Burning', 'Salt', 'Amber', 'Glass', 'Velvet'],
  es: ['Plata', 'Hueco', 'Invierno', 'Papel', 'Cobre', 'Lejano', 'Dorado', 'Norte', 'Silencio', 'Ámbar'],
  fr: ['Argent', 'Creux', 'Hiver', 'Papier', 'Cuivre', 'Lointain', 'Doré', 'Nord', 'Silence', 'Ambre'],
  de: ['Silber', 'Hohl', 'Winter', 'Papier', 'Kupfer', 'Fern', 'Golden', 'Nord', 'Stille', 'Bernstein'],
}
export const TITLE_B: Record<Lang, string[]> = {
  en: ['River', 'Garden', 'Harbor', 'Lantern', 'Orchard', 'Station', 'Mirror', 'Compass', 'Meadow', 'Bridge', 'Tower', 'Tide', 'Ledger', 'Voyage', 'Season'],
  es: ['Río', 'Jardín', 'Puerto', 'Linterna', 'Huerto', 'Estación', 'Espejo', 'Brújula', 'Prado', 'Puente'],
  fr: ['Rivière', 'Jardin', 'Port', 'Lanterne', 'Verger', 'Gare', 'Miroir', 'Boussole', 'Pré', 'Pont'],
  de: ['Fluss', 'Garten', 'Hafen', 'Laterne', 'Obstgarten', 'Bahnhof', 'Spiegel', 'Kompass', 'Wiese', 'Brücke'],
}
export const PEOPLE = ['Mara Linde', 'Ivo Bren', 'Sofía Arce', 'Jonas Keller', 'Élodie Marchand', 'Tomás Vidal', 'Hanna Voss', 'Lucien Moreau', 'Aiko Tanabe', 'Dario Pell', 'Nadia Okoro', 'Piet Verhoeven', 'Rosa Quiroga', 'Elias Brandt', 'Camille Roux', 'Matteo Ferri', 'Ingrid Sol', 'Yusuf Demir', 'Clara Neve', 'Oskar Lund', 'Valeria Cruz', 'Anton Haas', 'Mireille Dufour', 'Paolo Greco', 'Freya Holt', 'Kenji Mori', 'Lena Roth', 'Hugo Barrett', 'Ana Beltrán', 'Felix Ziegler', 'Noor Haddad', 'Stella Marin', 'Bruno Alves', 'Greta Lang', 'Omar Sayeh', 'Iris Pham', 'Leon Kruse', 'Marta Ibáñez', 'Sven Aldor', 'Zoe Castell']
export const ORIGINAL_NATIVE = ['夜の庭園', '遠い港の灯', '銀の川', '静かな季節', '紙の橋', '琥珀の塔']
