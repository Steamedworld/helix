/**
 * Wave VIII-R FRESH independent evaluation set (v1). Hand-authored prose, NOT generated from the benchmark templates and
 * NOT derived from the held-out split. It exists to evaluate a revised retrieval approach (R2) once, after the set was
 * frozen: its SHA-256 is committed in bench/data/fresh.v1.json BEFORE any R2 result exists, and the evaluator refuses to run
 * if the hash differs. Fictional titles, people and plots only.
 *
 * Judgments are derived from authored labels, never from any retrieval system: each item lists the theme ids it truly
 * expresses (primary = it is what the story is about, secondary = a strong thread), and each query states its constraints.
 * `taxonomy:false` themes are deliberately OUTSIDE the shipped taxonomy, so the set shows what deterministic theme
 * expansion cannot do.
 */
export interface FreshItem {
  id: string; title: string; original?: string; year: number; lang: 'en' | 'es' | 'fr' | 'de'; kind: 'movie' | 'show'
  genres: string[]; directors: string[]; cast: string[]; overview: string
  themes: Array<{ id: string; primary: boolean }>
}
export interface FreshQuery {
  id: string; text: string; lang: 'en' | 'es' | 'fr' | 'de' | 'any'; category: 'thematic' | 'negation' | 'known_item' | 'attribute'
  theme?: string; excludeGenre?: string; excludeTheme?: string; decade?: number; director?: string; target?: string
}
export const FRESH_VERSION = 'fresh-v1'

const I = (id: string, title: string, year: number, lang: FreshItem['lang'], genres: string, directors: string, cast: string, themes: string, overview: string, original?: string, kind: FreshItem['kind'] = 'movie'): FreshItem => ({
  id, title, year, lang, kind, ...(original ? { original } : {}), genres: genres.split('|'), directors: directors.split('|').filter(Boolean), cast: cast.split('|').filter(Boolean), overview,
  themes: themes.split('|').filter(Boolean).map((t) => ({ id: t.replace('*', ''), primary: !t.endsWith('*') })),
})

// themes: id = primary, id* = secondary. Non-taxonomy theme ids are prefixed "x_".
export const FRESH_ITEMS: FreshItem[] = [
  I('f01', 'The Weight of Lilacs', 1998, 'en', 'Drama', 'Marta Quill', 'Odile Hart|Ben Aroyo', 'grief', 'Eleven months after the accident, Nora still sets two cups on the table each morning. When her late husband\'s brother turns up with a box of his letters, she has to decide whether to open them or let the house finally go quiet.'),
  I('f02', 'Salt Road Requiem', 2007, 'en', 'Drama|War', 'Tomas Reyne', 'Ida Kovac|Lee Marrow', 'grief|war_aftermath*', 'A village schoolteacher walks three days to bury her brother, a soldier, beside the sea he never saw. Along the road she meets other families carrying their own dead home.'),
  I('f03', 'Quiet Hours', 2015, 'en', 'Drama|Comedy', 'Bea Lorne', 'Sam Okafor|Rita Voss', 'grief', 'A funeral director who hasn\'t cried in years agrees to run a bereavement support group, only to find the group is funnier, and far more broken, than she expected.'),
  I('f04', 'Night Ledger', 2012, 'en', 'Crime|Thriller', 'Rafe Dunmore', 'Cleo Brandt|Isaac Tull', 'heist', 'Four strangers, one casino counting room, and a seventy-two-minute window between shift changes. The plan is perfect until the youngest of them starts to improvise.'),
  I('f05', 'The Glass Aunt', 2003, 'en', 'Comedy|Crime', 'Wynn Alder', 'Dot Merrin|Kay Pell', 'heist|family_secrets*', 'When Aunt Philippa dies she leaves her nephews a map, a key and a warning: the family fortune is in a museum, and it\'s not hers to give. A bungling night-time raid follows.'),
  I('f06', 'Parallel Vaults', 2019, 'en', 'Science Fiction|Thriller', 'Imre Voss', 'Jun Park|Alma Teller', 'heist|time_travel*', 'A thief steals the same safe three times across three timelines, and each time the contents get stranger. The last copy of herself is waiting at the bottom.'),
  I('f07', 'Longest Winter at Karr Station', 2011, 'en', 'Science Fiction|Drama', 'Hollis Brandt', 'Nia Okoro', 'loneliness', 'The relief ship is late. A lone technician at a polar research outpost counts her tins, talks to the radio static, and begins to hear answers.'),
  I('f08', 'Nobody Calls Tuesday', 2021, 'en', 'Drama', 'Eli Marsh', 'Pat Dunne|Gil Raza', 'loneliness', 'A retired postman keeps a log of every phone call he does not receive. A wrong number from a nine-year-old changes his Tuesdays.'),
  I('f09', 'The Lighthouse Account', 1994, 'en', 'Thriller|Drama', 'Ula Frane', 'Marc Esser|Teo Wild', 'revenge', 'Twenty years after the shipyard fire that killed his father, a quiet engineer begins visiting the men who signed the safety reports, one by one, with a notebook and a patient smile.'),
  I('f10', 'A Reckoning in Pine County', 1989, 'en', 'Western|Drama', 'Dale Corwin', 'Hank Voyle|Ruth Alden', 'revenge|justice*', 'The sheriff who let the Mallory brothers walk is dead; his daughter rides out with her father\'s revolver and a list of names, convinced the law will never do what she must.'),
  I('f11', 'Four Days in the Barrens', 2016, 'en', 'Adventure|Drama', 'Cass Hollin', 'Roy Delaney|Mai Chen', 'survival', 'A bush plane goes down over the tundra. Two strangers, one working radio and a single flare must decide whether to wait for rescue or walk out.'),
  I('f12', 'Marooned on Pelican Cay', 1996, 'en', 'Adventure|Comedy', 'Gus Farrow', 'Dev Anand|Lou Tennant', 'survival|friendship*', 'Two rival cruise-ship entertainers wash ashore on an island with no signal and one coconut tree. Their feud does not survive the first week without food.'),
  I('f13', 'Letters Across the Fence', 2005, 'en', 'Romance|Drama', 'Hedda Nils', 'Pia Loren|Anton Wray', 'forbidden_love', 'Their families have fought over the orchard for three generations. Mina and Jonas fall in love anyway, trading notes through a gap in the wall.'),
  I('f14', 'The Mayor\'s Envelope', 2009, 'en', 'Drama|Thriller', 'Lena Roake', 'Cyrus Bell|Ona Prewitt', 'corruption', 'A junior clerk at city hall notices that every building permit signed in March was paid for in cash. His discovery reaches the mayor\'s desk before it reaches the newspaper.'),
  I('f15', 'Visitors from the Quiet Sky', 2018, 'en', 'Science Fiction', 'Odin Marsh', 'Tara Wynn|Ike Soto', 'first_contact', 'A radio astronomer decodes a repeating signal and has eleven hours to convince a sceptical ministry that the senders are about to arrive.'),
  I('f16', 'The Hollow at Dunmere', 2001, 'en', 'Horror|Mystery', 'Penn Garrow', 'Elsa Brandt|Joel Fenn', 'haunting', 'A young couple restoring a farmhouse keeps finding the nursery door open. The previous owners left in a hurry and nobody in the village will say why.'),
  I('f17', 'Ghosts of the Second Floor', 2014, 'en', 'Comedy|Fantasy', 'Nell Tarrant', 'Opal Rees|Greg Vane', 'haunting', 'Three long-dead tenants of a city flat try to scare off the new landlord, but they are terrible at it, and they are lonely.'),
  I('f18', 'Who Was Emil Varga', 2010, 'en', 'Mystery|Thriller', 'Saul Imrie', 'Kate Orsolya|Beck Lund', 'identity', 'A man wakes in a hospital with no memory and a passport in another name. The more he learns about the stranger he used to be, the less he wants to meet him.'),
  I('f19', 'The Twelfth Juror', 1993, 'en', 'Drama|Crime', 'Mort Aldin', 'Jan Torvald|Ella Moss', 'justice', 'In a stifling room, eleven jurors want to go home. One refuses to vote until the evidence has been read aloud again.'),
  I('f20', 'Summer of the Red Bicycle', 1999, 'en', 'Drama|Comedy', 'Faye Ostrander', 'Lia Mendel|Tom Quint', 'coming_of_age', 'Fourteen-year-old Cass spends her last summer before high school delivering parcels across a sleepy seaside town, and learns that nobody is quite who they seem.'),
  I('f21', 'Under the Counter', 2017, 'en', 'Comedy', 'Arlo Penn', 'Mo Ellery|Zita Brandt', 'x_workplace', 'The staff of a failing hardware store plot to keep their jobs by turning the back room into a very unconvincing speakeasy.'),
  I('f22', 'Extra Time', 2020, 'en', 'Sport|Drama', 'Rhea Lund', 'Kofi Adjei|Ivo Brandt', 'x_sport|rivalry*', 'A veteran goalkeeper with a bad knee faces the striker who ended his best friend\'s career, one last time, in a cup final nobody expected either of them to reach.'),
  I('f23', 'Bees of Kasimir Street', 2022, 'en', 'Documentary', 'Pearl Hasek', '', 'nature_environment', 'A year inside an urban rooftop apiary, and the beekeepers who argue about swarms, honey prices and climate.'),
  I('f24', 'A Room for Two Languages', 2008, 'en', 'Drama', 'Yuki Aranda', 'Mei Ling|Omar Haddad', 'migration', 'A seamstress and her teenage son arrive in a new country with two suitcases. He learns the language in a month; she keeps her silence for a year.'),
  I('f25', 'Los Días Después del Entierro', 2006, 'es', 'Drama', 'Inés Calderón', 'Marta Oyarzún|Pablo Ruiz', 'grief', 'Tras la muerte de su marido, una mujer de sesenta años vende la casa del pueblo y viaja a la costa con las cenizas, sin saber dónde dejarlas.', 'Los Días Después del Entierro'),
  I('f26', 'El Golpe de la Calle Alta', 2013, 'es', 'Crime|Comedy', 'Rodrigo Valls', 'Sara Mena|Lucho Ibarra', 'heist', 'Una banda de vecinos jubilados planea vaciar la caja fuerte del banco que les quitó los ahorros. Ninguno sabe abrir una cerradura.'),
  I('f27', 'Isla Sin Nombre', 2002, 'es', 'Adventure|Drama', 'Elena Pardo', 'Gael Ortiz|Nora Beltrán', 'survival|loneliness*', 'Una pareja de náufragos sobrevive varios meses en una isla minúscula, bebiendo agua de lluvia y esperando un barco que nunca llega.'),
  I('f28', 'La Venganza de Doña Rosario', 1997, 'es', 'Drama|Thriller', 'Mateo Quiroga', 'Rosario Lemos|Hugo Paz', 'revenge', 'Treinta años después de que le robaran la tierra, una anciana regresa al pueblo con una escopeta y mucha paciencia.'),
  I('f29', 'Le Dernier Wagon', 2012, 'fr', 'Thriller|Crime', 'Élise Marchand', 'Luc Dormoy|Anaïs Pelletier', 'escape', 'Un détenu s\'évade en se cachant dans un train de marchandises. La police a vingt minutes d\'avance et lui, une seule idée: revoir sa fille.'),
  I('f30', 'Les Fantômes de la Rue Haute', 2009, 'fr', 'Horror|Drama', 'Gaspard Lemoine', 'Camille Roux|Théo Barbier', 'haunting', 'Dans un immeuble parisien, les locataires entendent chaque nuit un piano que personne ne joue. La concierge sait qui l\'a joué autrefois.'),
  I('f31', 'Un Été Sans Nom', 2000, 'fr', 'Drama|Romance', 'Margaux Féval', 'Léa Giraud|Noé Chapuis', 'coming_of_age|forbidden_love*', 'À seize ans, Alice tombe amoureuse du frère de sa meilleure amie pendant les vacances en Bretagne, et personne ne doit le savoir.'),
  I('f32', 'La Fortune du Maire', 2015, 'fr', 'Drama|Comedy', 'Hugo Sablon', 'Édith Vaury|Jean Lorrain', 'corruption', 'Un petit maire de province détourne les fonds du comité des fêtes pour acheter un yacht. Son adjointe tient les comptes, et un carnet.'),
  I('f33', 'Die Stille nach dem Sturm', 2004, 'de', 'Drama', 'Ilse Brandner', 'Katja Wolff|Max Reuter', 'grief', 'Nach dem Tod ihres Sohnes zieht sich eine Ärztin in das Ferienhaus der Familie zurück. Erst der Besuch ihrer Schwiegertochter bringt Bewegung in die Trauer.'),
  I('f34', 'Tresor 13', 2016, 'de', 'Crime|Thriller', 'Jonas Kranz', 'Lena Albers|Rolf Heid', 'heist', 'Ein Team aus Spezialisten bricht in das Archiv einer Privatbank ein. Der Plan sieht keine Zwischenfälle vor, nur einen Zeitplan.'),
  I('f35', 'Allein im Weißen Land', 2013, 'de', 'Drama|Adventure', 'Greta Voll', 'Finn Aschauer', 'loneliness|survival*', 'Ein Förster überwintert allein in einer Hütte am Berg. Als der Schnee die Wege schließt, wird die Stille zur eigentlichen Prüfung.'),
  I('f36', 'Die Erbschaft der Familie Roth', 1995, 'de', 'Drama|Mystery', 'Hanno Fuchs', 'Anja Roth|Paul Kessel', 'family_secrets', 'Bei der Testamentseröffnung stellt sich heraus, dass der Großvater ein zweites Leben führte. Seine drei Kinder streiten über das, was er verschwieg.'),
  I('f37', 'Ledger of Ashes', 2023, 'en', 'Thriller|Drama', 'Una Rowe', 'Dara Finch|Cole Nairn', 'revenge|corruption*', 'A disgraced accountant leaks one ledger page a week to the journalist who ruined her, and to the executives who set her up.'),
  I('f38', 'The Long Walk Home from Idris', 2010, 'en', 'War|Drama', 'Bruno Alstad', 'Hamid Sayegh|Lou Vance', 'war_aftermath|survival*', 'After the ceasefire, a field medic and a refugee boy cross the ruined province on foot toward a village that may no longer exist.'),
  I('f39', 'The Understudy\'s Hands', 2018, 'en', 'Drama', 'Cleo Harmon', 'Ravi Dasgupta', 'artist_creation', 'A concert pianist loses feeling in two fingers before the biggest recital of her life, and secretly trains her teenage understudy to take over.'),
  I('f40', 'Orbit of Small Things', 2020, 'en', 'Science Fiction|Comedy', 'Ned Quirke', 'Yara Fox|Bix Mallory', 'technology_ai', 'A household robot designed to fold laundry begins to curate the family\'s secrets, and then to edit them.'),
  I('f41', 'Mercy for the Ferryman', 2002, 'en', 'Drama', 'Anselm Pike', 'Josiah Wren|Tess Orrin', 'redemption', 'Released after fourteen years, a former smuggler takes a job rowing passengers across a river and tries to earn forgiveness one crossing at a time.'),
  I('f42', 'The Believers of Marrow Hill', 2017, 'en', 'Drama|Mystery', 'Clio Barrow', 'Alba Finney|Nat Gorse', 'faith_belief', 'When a priest vanishes, his sceptical sister travels to the remote chapel he served and finds a congregation that already knows where he went.'),
  I('f43', 'Echo Protocol', 2024, 'en', 'Science Fiction|Thriller', 'Vance Ito', 'Noor Ali|Gene Ross', 'technology_ai|identity*', 'A hacker discovers that a social network\'s recommendation system has been impersonating her for years, and is better at being her than she is.'),
  I('f44', 'Der Letzte Zug nach Nirgendwo', 1991, 'de', 'Thriller', 'Karl Dreyer', 'Ute Brandt|Heinz Voss', 'escape', 'Ein Mann ohne Papiere steigt in den letzten Nachtzug an die Grenze und muss einen Kontrolleur überzeugen, ihn nicht zu sehen.'),
]

export const FRESH_QUERIES: FreshQuery[] = [
  // thematic, natural phrasing, none copied from the benchmark's ask templates
  ['t01', 'movies where someone has to rebuild after losing a spouse', 'en', 'grief'], ['t02', 'a bittersweet story about mourning', 'en', 'grief'], ['t03', 'what to watch when a death in the family has left everyone silent', 'en', 'grief'],
  ['t04', 'a clever crew plans to rob a vault', 'en', 'heist'], ['t05', 'caper movies about thieves and security systems', 'en', 'heist'],
  ['t06', 'people cut off from everyone else', 'en', 'loneliness'], ['t07', 'someone seeking payback for a wrong done to their family', 'en', 'revenge'],
  ['t08', 'stranded with almost nothing, trying to stay alive', 'en', 'survival'], ['t09', 'lovers from feuding families', 'en', 'forbidden_love'], ['t10', 'officials taking bribes and hiding it', 'en', 'corruption'],
  ['t11', 'scientists receive a message from another civilisation', 'en', 'first_contact'], ['t12', 'a house where something unseen lingers', 'en', 'haunting'], ['t13', 'a person who does not know who they really are', 'en', 'identity'],
  ['t14', 'growing up over one summer', 'en', 'coming_of_age'], ['t15', 'a family inheritance that exposes what the dead kept hidden', 'en', 'family_secrets'],
  ['t16', 'películas sobre perder a un ser querido', 'es', 'grief'], ['t17', 'historias de ladrones que planean un gran robo', 'es', 'heist'], ['t18', 'náufragos que luchan por sobrevivir', 'es', 'survival'],
  ['t19', 'un film sur le deuil et l\'absence', 'fr', 'grief'], ['t20', 'des fantômes qui hantent une maison', 'fr', 'haunting'], ['t21', 'un film de braquage bien préparé', 'fr', 'heist'],
  ['t22', 'ein Film über Trauer und Verlust', 'de', 'grief'], ['t23', 'ein Raubüberfall wird minutiös geplant', 'de', 'heist'], ['t24', 'Menschen, die ganz allein sind', 'de', 'loneliness'],
].map(([id, text, lang, theme]) => ({ id, text, lang, category: 'thematic', theme } as FreshQuery)).concat([
  // negation: structured constraints, stated by the query text
  { id: 'n01', text: 'films about grief but not Comedy', lang: 'en', category: 'negation', theme: 'grief', excludeGenre: 'Comedy' },
  { id: 'n02', text: 'films about grief but not War', lang: 'en', category: 'negation', theme: 'grief', excludeGenre: 'War' },
  { id: 'n03', text: 'heist films without Comedy', lang: 'en', category: 'negation', theme: 'heist', excludeGenre: 'Comedy' },
  { id: 'n04', text: 'heist stories but not Thriller', lang: 'en', category: 'negation', theme: 'heist', excludeGenre: 'Thriller' },
  { id: 'n05', text: 'revenge stories but not Thriller', lang: 'en', category: 'negation', theme: 'revenge', excludeGenre: 'Thriller' },
  { id: 'n06', text: 'ghost stories but not Horror', lang: 'en', category: 'negation', theme: 'haunting', excludeGenre: 'Horror' },
  { id: 'n07', text: 'survival films without Adventure', lang: 'en', category: 'negation', theme: 'survival', excludeGenre: 'Adventure' },
  { id: 'n08', text: 'loneliness stories but not Science Fiction', lang: 'en', category: 'negation', theme: 'loneliness', excludeGenre: 'Science Fiction' },
  { id: 'n09', text: 'films about grief but not about war', lang: 'en', category: 'negation', theme: 'grief', excludeTheme: 'war_aftermath' },
  { id: 'n10', text: 'revenge films but not about corruption', lang: 'en', category: 'negation', theme: 'revenge', excludeTheme: 'corruption' },
  // known item and attributes
  { id: 'k01', text: 'Night Ledger', lang: 'any', category: 'known_item', target: 'f04' }, { id: 'k02', text: 'The Weight of Lilacs', lang: 'any', category: 'known_item', target: 'f01' },
  { id: 'k03', text: 'Quiet Hours', lang: 'any', category: 'known_item', target: 'f03' }, { id: 'k04', text: 'Salt Road', lang: 'any', category: 'known_item', target: 'f02' },
  { id: 'k05', text: 'Le Dernier Wagon', lang: 'any', category: 'known_item', target: 'f29' }, { id: 'k06', text: 'Tresor 13', lang: 'any', category: 'known_item', target: 'f34' },
  { id: 'k07', text: 'Isla Sin Nombre', lang: 'any', category: 'known_item', target: 'f27' }, { id: 'k08', text: 'Lilacs', lang: 'any', category: 'known_item', target: 'f01' },
  { id: 'a01', text: 'revenge films from the 1990s', lang: 'en', category: 'attribute', theme: 'revenge', decade: 1990 }, { id: 'a02', text: 'heist movies from the 2010s', lang: 'en', category: 'attribute', theme: 'heist', decade: 2010 },
  { id: 'a03', text: 'grief stories from the 2000s', lang: 'en', category: 'attribute', theme: 'grief', decade: 2000 },
])

/** Grades derived from the authored labels and the query's stated constraints only. */
export function freshJudgments(q: FreshQuery, items: readonly FreshItem[] = FRESH_ITEMS): Record<string, number> {
  const j: Record<string, number> = {}
  if (q.category === 'known_item') return { [q.target as string]: 3 }
  for (const it of items) {
    const t = it.themes.find((x) => x.id === q.theme)
    if (!t) continue
    if (q.excludeGenre && it.genres.some((g) => g.toLowerCase() === q.excludeGenre!.toLowerCase())) continue
    if (q.excludeTheme && it.themes.some((x) => x.id === q.excludeTheme)) continue
    if (q.decade !== undefined && (it.year < q.decade || it.year >= q.decade + 10)) continue
    j[it.id] = t.primary ? 3 : 2
  }
  return j
}
