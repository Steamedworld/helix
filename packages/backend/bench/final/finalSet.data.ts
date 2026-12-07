// Hand-authored, independent benchmark fixture for media-library search.
// Every title, person and plot below is invented.

export interface FinalItem {
  id: string
  title: string
  original?: string
  year: number
  kind: 'movie' | 'show'
  lang: 'en' | 'es' | 'fr' | 'de' | 'it' | 'pt'
  genres: string[]
  directors: string[]
  cast: string[]
  runtimeMin: number | null
  overview: string
  topics: Array<{ id: string; primary: boolean }>
  hidden?: true
}

export interface FinalQuery {
  id: string
  text: string
  lang: 'en' | 'es' | 'fr' | 'de' | 'it' | 'pt' | 'any'
  category: 'paraphrase' | 'multilingual' | 'relationship' | 'exclusion' | 'sparse' | 'known_item' | 'ambiguous' | 'hidden_probe'
  topic?: string
  excludeGenre?: string
  excludeTopic?: string
  yearFrom?: number
  yearTo?: number
  maxRuntimeMin?: number
  target?: string
  similarTo?: string
  relevant?: string[]
}

const P = (id: string) => ({ id, primary: true })
const S = (id: string) => ({ id, primary: false })

export const FINAL_ITEMS: FinalItem[] = [
  // ---- bereavement ----
  {
    id: 'g001', title: 'The Winter Lantern', year: 2014, kind: 'movie', lang: 'en',
    genres: ['Drama'], directors: ['Hollis Brandt'], cast: ['Owen Tarrow', 'Bea Lindqvist'], runtimeMin: 104,
    overview: "Every night since the funeral, a retired ferryman lights the porch lamp his wife used to leave on for him. When a neighbour's boy starts asking why, the old man has to decide whether to let the light go out.",
    topics: [P('bereavement'), S('isolation')],
  },
  {
    id: 'g002', title: 'Small Hours', year: 2019, kind: 'show', lang: 'en',
    genres: ['Drama'], directors: ['Marisol Keane'], cast: ['Daniel Rooke', 'Tessa Vane', 'Ivo Marsh'], runtimeMin: 52,
    overview: "A year after their eldest drowned off the town jetty, the Ashworths still set five places at dinner. Each episode follows one family member through a single sleepless night, and the things none of them will say aloud.",
    topics: [P('bereavement'), S('family_secret')],
  },
  {
    id: 'g003', title: 'The Empty Chairs', original: 'Les Chaises vides', year: 1987, kind: 'movie', lang: 'fr',
    genres: ['Drama'], directors: ['Agnès Morvan'], cast: ['Claire Dutertre', 'Sylvie Arnaud', 'Hélène Bastide'], runtimeMin: 98,
    overview: "Au lendemain de l'enterrement de leur mère, trois sœurs se retrouvent dans la ferme familiale du Morvan. En vidant les armoires, elles découvrent une mère qu'aucune d'elles ne connaissait.",
    topics: [P('bereavement'), S('family_secret')],
  },
  {
    id: 'g004', title: 'Ashes on Marrow Street', year: 1962, kind: 'movie', lang: 'en',
    genres: ['Drama'], directors: ['Clement Ayres'], cast: [], runtimeMin: null,
    overview: '',
    topics: [P('bereavement')],
  },
  {
    id: 'g005', title: 'The House Without Clocks', original: 'La casa sin relojes', year: 2008, kind: 'movie', lang: 'es',
    genres: ['Drama', 'Fantasy'], directors: ['Inés Calderón'], cast: ['Lucía Ferrán', 'Tomás Ibarra'], runtimeMin: 101,
    overview: "Desde que el abuelo ya no está, Paloma, de nueve años, sigue oyéndolo silbar en el desván. Su madre, agotada, para todos los relojes de la casa para que el tiempo deje de avanzar.",
    topics: [P('bereavement'), S('haunting'), S('coming_of_age')],
  },
  {
    id: 'g067', title: 'Funeral for a Goldfish', year: 2011, kind: 'movie', lang: 'en',
    genres: ['Comedy'], directors: ['Petra Gale'], cast: ['Rory Pell', 'Mina Okafor', 'Stan Whitlow'], runtimeMin: 88,
    overview: "Four squabbling siblings have one weekend to organise their father's memorial, and he left very specific instructions, including a brass band, a magician and the ashes of the family goldfish.",
    topics: [P('bereavement'), S('family_secret')],
  },

  // ---- heist ----
  {
    id: 'g006', title: "Seven Minutes at Halloran's", year: 1974, kind: 'movie', lang: 'en',
    genres: ['Crime', 'Thriller'], directors: ['Vic Lombard'], cast: ['Jack Corrigan', 'Ellen Shaw', 'Benny Ruiz'], runtimeMin: 112,
    overview: "While the Thanksgiving parade passes beneath the windows, five specialists have seven minutes to empty the safe of a grand department store. The plan is perfect; the people executing it are not.",
    topics: [P('heist')],
  },
  {
    id: 'g007', title: 'The Copper Ledger', year: 2021, kind: 'show', lang: 'en',
    genres: ['Crime', 'Drama'], directors: ['Nadia Frost'], cast: ['Graham Holt', 'Priya Kandel', 'Leon Asher'], runtimeMin: 45,
    overview: "A retired engraver is coaxed back for one last job: lifting the contents of three hundred deposit boxes from a private bank that launders money for half the city council.",
    topics: [P('heist'), S('corruption')],
  },
  {
    id: 'g008', title: 'The August Job', original: 'Il colpo di Ferragosto', year: 1966, kind: 'movie', lang: 'it',
    genres: ['Comedy', 'Crime'], directors: ['Gianni Ferraro'], cast: ['Aldo Benincasa', 'Rita Monteleone'], runtimeMin: 95,
    overview: "Roma, Ferragosto: la città è deserta e quattro pensionati decidono che è il momento giusto per svuotare il caveau della banca sotto casa. Peccato che nessuno di loro sappia scavare.",
    topics: [P('heist')],
  },
  {
    id: 'g009', title: 'Nightrail Payroll', year: 1958, kind: 'movie', lang: 'en',
    genres: ['Western', 'Crime'], directors: ['Lyle Haskins'], cast: ['Dutch Callahan'], runtimeMin: 84,
    overview: '',
    topics: [P('heist')],
  },
  {
    id: 'g010', title: 'The Linz Strongroom', original: 'Der Tresor von Linz', year: 1999, kind: 'movie', lang: 'de',
    genres: ['Thriller', 'Crime'], directors: ['Matthias Krenn'], cast: ['Jonas Oberleitner', 'Katrin Hauser'], runtimeMin: 107,
    overview: "Ein entlassener Schlosser kennt jeden Bolzen im Tresorraum der Bank, die ihn ruiniert hat. Mit einer Tunnelbauerin und einem nervösen Wachmann plant er den Einbruch in der Silvesternacht.",
    topics: [P('heist'), S('revenge')],
  },
  {
    id: 'g072', title: 'Grand Larceny for Beginners', year: 2017, kind: 'movie', lang: 'en',
    genres: ['Comedy', 'Crime'], directors: ['Sam Oduya'], cast: ['Kelsey Brandt', 'Marco Delise'], runtimeMin: 94,
    overview: "Two broke wedding planners realise the casino reception they are catering sits directly above the counting room, and they have one rehearsal dinner to figure out how to get downstairs.",
    topics: [P('heist')],
  },

  // ---- isolation ----
  {
    id: 'g011', title: "The Lighthouse Keeper's Log", year: 1979, kind: 'movie', lang: 'en',
    genres: ['Drama'], directors: ['Fergus Main'], cast: ['Callum Reid'], runtimeMin: 101,
    overview: "On a granite stump forty miles from the nearest harbour, a keeper's radio fails in October. The relief boat will not come until spring, and the only voice left is the one in his logbook.",
    topics: [P('isolation')],
  },
  {
    id: 'g012', title: 'Quiet Floor', year: 2020, kind: 'movie', lang: 'en',
    genres: ['Drama'], directors: ['June Halvorsen'], cast: ['Theo Marchetti', 'Ada Pryce'], runtimeMin: 89,
    overview: "Groceries arrive at the door, work arrives through the screen, and Ellis has not spoken to another person in eleven months. Then the delivery driver leaves a note.",
    topics: [P('isolation')],
  },
  {
    id: 'g013', title: 'The Last Station', original: 'A Última Estação', year: 2003, kind: 'movie', lang: 'pt',
    genres: ['Drama'], directors: ['Raimundo Teixeira'], cast: ['Jorge Bezerra', 'Celina Prado'], runtimeMin: 115,
    overview: "Esquecido pela companhia ferroviária, um telegrafista continua a guardar uma estação no sertão onde nenhum comboio para há anos. Fala com os lagartos e escreve cartas que nunca envia.",
    topics: [P('isolation')],
  },
  {
    id: 'g014', title: 'The Long Thaw', year: 1971, kind: 'movie', lang: 'en',
    genres: ['Drama'], directors: [], cast: [], runtimeMin: null,
    overview: '',
    topics: [P('isolation'), S('wilderness_survival')],
  },
  {
    id: 'g015', title: 'The Upstairs Room', original: "La Chambre d'en haut", year: 1994, kind: 'movie', lang: 'fr',
    genres: ['Drama'], directors: ['Louis Fabre'], cast: ['Odile Chaumont', 'Pierre Lantier'], runtimeMin: 92,
    overview: "Depuis la mort de son mari, une ancienne pianiste ne sort plus de son appartement lyonnais. Les volets restent clos, le piano se tait, jusqu'à ce qu'un étudiant emménage à l'étage du dessous.",
    topics: [P('isolation'), S('bereavement')],
  },

  // ---- revenge ----
  {
    id: 'g016', title: 'Seven Bullets for Cutter', year: 1968, kind: 'movie', lang: 'en',
    genres: ['Western'], directors: ['Ray Dunmore'], cast: ['Wade Harlan', 'Lottie Quinn'], runtimeMin: 97,
    overview: "His ranch was burned and his brother hanged from the gate. Cutter carves seven names into his rifle stock and rides south to cross them out one by one.",
    topics: [P('revenge')],
  },
  {
    id: 'g017', title: "The Miller's Debt", original: 'La deuda del molinero', year: 1984, kind: 'movie', lang: 'es',
    genres: ['Drama', 'Thriller'], directors: ['Andrés Quiroga'], cast: ['Ramón Esteve', 'Pilar Llorente'], runtimeMin: 110,
    overview: "Tras doce años en la cárcel por un incendio que no provocó, Julián vuelve a su pueblo de Castilla. El alcalde, el juez y el cura que lo condenaron todavía viven allí, y él tiene paciencia.",
    topics: [P('revenge'), S('corruption')],
  },
  {
    id: 'g018', title: 'Cold Accounts', year: 2016, kind: 'show', lang: 'en',
    genres: ['Thriller', 'Crime'], directors: ['Helena Strand'], cast: ['Imogen Clare', 'Rafe Donnelly', 'Sana Mirza'], runtimeMin: 50,
    overview: "A forensic accountant takes a job at the firm that bankrupted her father and drove him to the river. Spreadsheet by spreadsheet, she begins to take the partners apart.",
    topics: [P('revenge'), S('family_secret')],
  },
  {
    id: 'g019', title: 'Blood on the Platform', original: 'Sangre en el andén', year: 1975, kind: 'movie', lang: 'es',
    genres: ['Crime', 'Thriller'], directors: ['Fermín Aldaz'], cast: ['Rodrigo Ballesta'], runtimeMin: null,
    overview: '',
    topics: [P('revenge')],
  },
  {
    id: 'g020', title: 'Marisa Returns', original: 'Il ritorno di Marisa', year: 1981, kind: 'movie', lang: 'it',
    genres: ['Drama', 'Crime'], directors: ['Carla Vitale'], cast: ['Marisa Lo Bue', 'Franco Saitta'], runtimeMin: 103,
    overview: "Vent'anni dopo essere stata cacciata dal paese, Marisa torna in Sicilia con un abito nero e una lista. Gli uomini che le hanno tolto il figlio cominciano a non dormire più.",
    topics: [P('revenge'), S('family_secret')],
  },
  {
    id: 'g068', title: 'Ridgeline 44', year: 1952, kind: 'movie', lang: 'en',
    genres: ['War', 'Drama'], directors: ['Harold Penwick'], cast: ['Gene Mallory', 'Arthur Bell'], runtimeMin: 96,
    overview: "The sole survivor of a platoon abandoned on a Korean hillside learns the lieutenant who left them is home with a medal. He goes looking for him with a borrowed sidearm and nothing to lose.",
    topics: [P('revenge')],
  },

  // ---- coming of age ----
  {
    id: 'g021', title: 'Summer of the Broken Kite', year: 1997, kind: 'movie', lang: 'en',
    genres: ['Drama', 'Family'], directors: ['Annie Lowell'], cast: ['Toby Granger', 'Lila Chen', 'Mark Esposito'], runtimeMin: 99,
    overview: "The last summer before his family leaves the lake town, twelve-year-old Danny loses his best friend, his first fistfight and his heart, roughly in that order.",
    topics: [P('coming_of_age')],
  },
  {
    id: 'g022', title: 'The Canal Boys', original: 'Les Garçons du canal', year: 2012, kind: 'movie', lang: 'fr',
    genres: ['Drama'], directors: ['Karim Benali'], cast: ['Yanis Ferhat', 'Lucas Dumont', 'Mehdi Saïdi'], runtimeMin: 100,
    overview: "Trois copains de quinze ans passent l'été à plonger du pont du canal de Roubaix. Avant la rentrée, l'un d'eux devra choisir entre ses amis et le grand frère qui deale.",
    topics: [P('coming_of_age')],
  },
  {
    id: 'g023', title: 'Varsity Static', year: 2023, kind: 'show', lang: 'en',
    genres: ['Comedy', 'Drama'], directors: ['Desmond Pike'], cast: ['Harper Joyce', 'Eli Navarro', 'Quinn Adeyemi'], runtimeMin: 28,
    overview: "Four misfit juniors run a pirate radio station from the school boiler room, broadcasting the secrets of everyone too cool to talk to them, until senior year forces them to grow up on air.",
    topics: [P('coming_of_age')],
  },
  {
    id: 'g024', title: 'Summer in Olinda', original: 'Verão em Olinda', year: 1989, kind: 'movie', lang: 'pt',
    genres: ['Drama', 'Romance'], directors: ['Lúcia Amaral'], cast: ['Beatriz Fontes', 'Caio Moreira'], runtimeMin: 96,
    overview: "Aos quinze anos, Rita passa as férias de carnaval na casa da tia e descobre o primeiro amor, o primeiro cigarro e a primeira mentira à mãe, num verão que nunca mais esquecerá.",
    topics: [P('coming_of_age'), S('forbidden_love')],
  },
  {
    id: 'g025', title: 'Paper Boats', year: 1955, kind: 'movie', lang: 'en',
    genres: ['Family', 'Drama'], directors: ['Walter Ennis'], cast: [], runtimeMin: 78,
    overview: '',
    topics: [P('coming_of_age')],
  },
  {
    id: 'g071', title: 'Moss and the Mountain', year: 2018, kind: 'movie', lang: 'en',
    genres: ['Animation', 'Family', 'Adventure'], directors: ['Yuki Brennan'], cast: ['Ollie Fenwick', 'Dana Rhys'], runtimeMin: 84,
    overview: "A timid young badger who has never left the burrow sets off across the high moor to find the mountain from his grandmother's stories, and comes back not quite a cub anymore.",
    topics: [P('coming_of_age'), S('road_journey')],
  },

  // ---- immigration ----
  {
    id: 'g026', title: 'The Far Side of the Pier', year: 1960, kind: 'movie', lang: 'en',
    genres: ['Drama', 'History'], directors: ['Edmund Carrow'], cast: ['Maureen Doyle', 'Patrick Keogh'], runtimeMin: 118,
    overview: "A widow from County Mayo steps off the boat in Boston with four children, a tin trunk and an address that turns out to be a vacant lot.",
    topics: [P('immigration')],
  },
  {
    id: 'g027', title: 'Papers', original: 'Papeles', year: 2015, kind: 'movie', lang: 'es',
    genres: ['Drama'], directors: ['Valeria Montoya'], cast: ['Edwin Lagos', 'Carmen Villar'], runtimeMin: 102,
    overview: "Un cocinero hondureño trabaja sin contrato en la cocina de un restaurante de moda en Madrid. Cuando su hija llega sola desde Tegucigalpa, cada control policial se vuelve una amenaza.",
    topics: [P('immigration')],
  },
  {
    id: 'g028', title: 'The Strangers of Bochum', original: 'Die Fremden von Bochum', year: 1978, kind: 'movie', lang: 'de',
    genres: ['Drama'], directors: ['Ulrike Brandes'], cast: ['Kemal Aydın', 'Gisela Wernicke'], runtimeMin: 104,
    overview: "Nach zehn Jahren unter Tage holt ein anatolischer Bergmann endlich Frau und Kinder ins Ruhrgebiet. Die Wohnung ist zu klein, die Nachbarn sind kühl, und die Kinder sprechen bald besser Deutsch als er.",
    topics: [P('immigration')],
  },
  {
    id: 'g029', title: 'Harbor Lights, Second Shift', year: 2022, kind: 'show', lang: 'en',
    genres: ['Comedy', 'Drama'], directors: ['Linh Tran'], cast: ['Mai Pham', 'Kevin Do', 'Rosa Delgado'], runtimeMin: 30,
    overview: "Three generations of a Vietnamese family keep a Houston nail salon running while Grandma insists on doing taxes the way they did it in Saigon, and nobody mentions how Uncle Bao really got his visa.",
    topics: [P('immigration'), S('family_secret')],
  },
  {
    id: 'g030', title: 'Cardboard Suitcase', original: 'Mala de Papelão', year: 1968, kind: 'movie', lang: 'pt',
    genres: ['Drama'], directors: ['Américo Vaz'], cast: [], runtimeMin: null,
    overview: '',
    topics: [P('immigration')],
  },

  // ---- addiction ----
  {
    id: 'g031', title: 'Thirty Days Dry', year: 2006, kind: 'movie', lang: 'en',
    genres: ['Drama', 'Music'], directors: ['Calvin Brooks'], cast: ['Marcus Bell', 'Nina Sorel'], runtimeMin: 108,
    overview: "A once-great trumpet player gets one more booking at the club that made him, on the condition he shows up sober. The gig is in thirty days; the bottle is in the glovebox.",
    topics: [P('addiction')],
  },
  {
    id: 'g032', title: 'The Bottom of the Glass', original: 'O Fundo do Copo', year: 1993, kind: 'movie', lang: 'pt',
    genres: ['Drama'], directors: ['Henrique Matos'], cast: ['Rui Cardoso', 'Teresa Lobo'], runtimeMin: 97,
    overview: "Um taxista de Lisboa começa cada turno com um bagaço e acaba cada noite no mesmo balcão do Cais do Sodré. Quando o filho pequeno lhe esconde as chaves do carro, algo tem de mudar.",
    topics: [P('addiction'), S('bereavement')],
  },
  {
    id: 'g033', title: 'Glass Pipe Lullaby', year: 2018, kind: 'show', lang: 'en',
    genres: ['Drama', 'Crime'], directors: ['Rhonda Wickes'], cast: ['Carrie Lund', 'Bo Haskett', 'Jenna Ruiz'], runtimeMin: 55,
    overview: "After a back injury at the mill, a single mother in rural Ohio is prescribed pills that slowly take over her life, while a local pharmacy owner grows rich on the refills.",
    topics: [P('addiction'), S('corruption')],
  },
  {
    id: 'g034', title: "The Gambler's Lent", year: 1951, kind: 'movie', lang: 'en',
    genres: ['Drama'], directors: ['Morris Kettle'], cast: ['Frank Delahunt'], runtimeMin: 88,
    overview: '',
    topics: [P('addiction')],
  },
  {
    id: 'g035', title: 'Moth', original: 'Nachtfalter', year: 2010, kind: 'movie', lang: 'de',
    genres: ['Drama', 'Music'], directors: ['Sophie Reinhardt'], cast: ['Lena Albers', 'Timo Kraus'], runtimeMin: 93,
    overview: "Eine Berliner DJane lebt von Wochenende zu Wochenende, von Pille zu Pille. Als ihre Schwester mit einem Baby vor der Tür steht, merkt sie, dass sie montags kaum noch aufwacht.",
    topics: [P('addiction')],
  },
  {
    id: 'g070', title: 'Last Call, Every Night', year: 2013, kind: 'movie', lang: 'en',
    genres: ['Documentary'], directors: ['Iain McCrae'], cast: [], runtimeMin: 82,
    overview: "Filmed over one year at a Glasgow corner pub, this documentary listens to the regulars who arrive at opening time and leave at closing, and to the few who try to stop coming.",
    topics: [P('addiction')],
  },

  // ---- family secret ----
  {
    id: 'g036', title: 'The Orchard Letters', year: 2009, kind: 'movie', lang: 'en',
    genres: ['Drama', 'Mystery'], directors: ['Ruth Ellery'], cast: ['Hannah Coyle', 'Simon Ward', 'Greta Holm'], runtimeMin: 113,
    overview: "Clearing out her late mother's cottage, Fran finds a bundle of letters buried under the apple trees, addressed to a child she has never heard of, and signed with her own father's name.",
    topics: [P('family_secret'), S('bereavement')],
  },
  {
    id: 'g037', title: 'The Locked Room', original: 'La stanza chiusa a chiave', year: 1959, kind: 'movie', lang: 'it',
    genres: ['Drama', 'Mystery'], directors: ['Ettore Lanza'], cast: ['Silvana Rocchi', 'Bruno Galli'], runtimeMin: 100,
    overview: "Nella villa dei conti Arrighi c'è una stanza in cui nessuno entra da trent'anni. La giovane nuora, arrivata da Torino, trova la chiave e scopre perché la famiglia non parla mai della zia Adele.",
    topics: [P('family_secret')],
  },
  {
    id: 'g038', title: 'Hollow Creek', year: 2017, kind: 'show', lang: 'en',
    genres: ['Mystery', 'Drama'], directors: ['Grant Easley'], cast: ['Maddie Vaughn', 'Cole Brannigan', 'Iris Fenn'], runtimeMin: 48,
    overview: "Three estranged siblings return to sell their dead father's farm and dig up a rusted car beneath the barn floor. Every season peels back another layer of what he did in 1979.",
    topics: [P('family_secret'), S('bereavement')],
  },
  {
    id: 'g039', title: 'What Grandmother Kept Quiet', original: 'Lo que callaba la abuela', year: 2001, kind: 'movie', lang: 'es',
    genres: ['Drama', 'History'], directors: ['Elena Sotomayor'], cast: ['Amparo Rius', 'Nuria Pastor'], runtimeMin: 121,
    overview: "Una periodista investiga la fosa común de su pueblo en Aragón y descubre que su abuela, la mujer más querida del lugar, guardó durante sesenta años el nombre de quien delató a los fusilados.",
    topics: [P('family_secret')],
  },

  // ---- wilderness survival ----
  {
    id: 'g040', title: 'Whiteout at Kessler Pass', year: 1983, kind: 'movie', lang: 'en',
    genres: ['Adventure', 'Thriller'], directors: ['Doug Ransome'], cast: ['Brent Kovac', 'Laurie Abbott', 'Hank Tullis'], runtimeMin: 106,
    overview: "A mail plane goes down in the Rockies in January. Six passengers, one broken radio and a blizzard that will not lift: they can wait for rescue that is not coming, or walk out.",
    topics: [P('wilderness_survival')],
  },
  {
    id: 'g041', title: 'Driftwood', year: 2021, kind: 'movie', lang: 'en',
    genres: ['Adventure', 'Drama'], directors: ['Kira Solberg'], cast: ['Anika Shore'], runtimeMin: 99,
    overview: "A solo yachtswoman capsizes mid-Pacific and spends forty days on a life raft, rationing rainwater and talking to a seabird that will not leave her.",
    topics: [P('wilderness_survival'), S('isolation')],
  },
  {
    id: 'g042', title: "The Ice Won't Hold", original: 'Das Eis trägt nicht', year: 1964, kind: 'movie', lang: 'de',
    genres: ['Adventure', 'Drama'], directors: ['Helmut Sturm'], cast: ['Klaus Petersen', 'Erik Möller'], runtimeMin: 90,
    overview: "Zwei Fischer aus Rügen treiben auf einer abgebrochenen Eisscholle hinaus auf die Ostsee. Ohne Feuer, ohne Proviant und ohne Funk müssen sie drei Nächte überstehen.",
    topics: [P('wilderness_survival')],
  },
  {
    id: 'g043', title: 'Hunger Valley', year: 1956, kind: 'movie', lang: 'en',
    genres: ['Western', 'Adventure'], directors: ['Lyle Haskins'], cast: [], runtimeMin: null,
    overview: '',
    topics: [P('wilderness_survival')],
  },
  {
    id: 'g069', title: 'The Long Retreat', year: 1990, kind: 'movie', lang: 'en',
    genres: ['War', 'Drama'], directors: ['Stuart Fenning'], cast: ['Neil Garrity', 'Tom Ashdown', 'Pavel Rusnak'], runtimeMin: 131,
    overview: "Cut off from their division, eleven soldiers try to cross two hundred miles of frozen forest on foot, eating bark and boot leather, with the enemy somewhere behind them.",
    topics: [P('wilderness_survival')],
  },

  // ---- forbidden love ----
  {
    id: 'g044', title: 'A Season at Ravensworth', year: 1952, kind: 'movie', lang: 'en',
    genres: ['Romance', 'Drama'], directors: ['Cecil Hawthorne'], cast: ['Joan Ashby', 'Rupert Lyle'], runtimeMin: 105,
    overview: "The new governess at Ravensworth Hall falls for the heir, who is engaged to a duke's daughter. A love that must be conducted in glances across the drawing room, until the gardener sees them.",
    topics: [P('forbidden_love')],
  },
  {
    id: 'g045', title: 'Two Shores', original: 'Deux rives', year: 2005, kind: 'movie', lang: 'fr',
    genres: ['Romance', 'Drama', 'History'], directors: ['Nathalie Grimaud'], cast: ['Émilie Rocher', 'Samir Belkacem'], runtimeMin: 109,
    overview: "Marseille, 1961. Une institutrice fille de colons et un docker algérien s'aiment en secret alors que la guerre déchire leurs deux familles. Chaque rendez-vous sur le port est un risque.",
    topics: [P('forbidden_love'), S('immigration')],
  },
  {
    id: 'g046', title: 'The Bell Tower', original: 'Il campanile', year: 1963, kind: 'movie', lang: 'it',
    genres: ['Drama', 'Romance'], directors: ['Pietro Salvi'], cast: ['Luigi Montana', 'Elena Corsi'], runtimeMin: 98,
    overview: "Un giovane prete di campagna e la vedova del farmacista si incontrano ogni sera sul campanile per caricare l'orologio. Il paese mormora, il vescovo osserva, e loro non riescono a smettere.",
    topics: [P('forbidden_love')],
  },
  {
    id: 'g047', title: 'Neon Tide', year: 2019, kind: 'movie', lang: 'en',
    genres: ['Romance', 'Crime'], directors: ['Alejandra Voss'], cast: ['Sofia Reyes', 'Dominic Hale'], runtimeMin: 116,
    overview: "In a Miami summer of turf wars, the daughter of one smuggling clan and the son of its bitterest rival meet on a jet ski and cannot stay away from each other.",
    topics: [P('forbidden_love'), S('revenge')],
  },
  {
    id: 'g048', title: 'Letters from Luanda', original: 'Cartas de Luanda', year: 1998, kind: 'movie', lang: 'pt',
    genres: ['Romance', 'War', 'History'], directors: ['Joana Seixas'], cast: ['Miguel Arruda', 'Nzinga Batalha'], runtimeMin: 112,
    overview: "Em 1972, um alferes português e uma enfermeira angolana apaixonam-se num hospital de campanha. Em plena guerra colonial, cada carta que trocam podia condená-los.",
    topics: [P('forbidden_love')],
  },

  // ---- corruption ----
  {
    id: 'g049', title: 'City Hall After Dark', year: 1977, kind: 'movie', lang: 'en',
    genres: ['Thriller', 'Drama'], directors: ['Norman Pruitt'], cast: ['Ted Carlisle', 'Joan Merritt'], runtimeMin: 119,
    overview: "A night-desk reporter follows a trail of rezoning permits to a deputy mayor's brother-in-law, a cement company and a councilman found floating in the reservoir.",
    topics: [P('corruption')],
  },
  {
    id: 'g050', title: 'Envelopes', original: 'Sobres', year: 2018, kind: 'show', lang: 'es',
    genres: ['Drama', 'Thriller'], directors: ['Óscar Belmonte'], cast: ['Marta Echevarría', 'Javier Losada', 'Inma Roig'], runtimeMin: 50,
    overview: "Una inspectora de Hacienda en Valencia tira del hilo de unos sobres con dinero negro y acaba ante una red que llega al gobierno autonómico, a su propio jefe y a su exmarido.",
    topics: [P('corruption')],
  },
  {
    id: 'g051', title: 'Badge and Bargain', year: 1962, kind: 'movie', lang: 'en',
    genres: ['Crime', 'Drama'], directors: ['Lou Petrakis'], cast: ['Vince Ardell', 'Mae Collier'], runtimeMin: 94,
    overview: "A rookie patrolman in the 14th precinct learns that every bar on his beat pays the sergeant on Fridays, and that the honest cops tend to get transferred, or worse.",
    topics: [P('corruption')],
  },
  {
    id: 'g052', title: 'Hands on the Harbour', original: 'Le mani sul porto', year: 1972, kind: 'movie', lang: 'it',
    genres: ['Drama'], directors: ['Nino Cascone'], cast: ['Gianmaria Falco', 'Ornella Pace'], runtimeMin: 107,
    overview: "A Genova un costruttore senza scrupoli si compra assessori e appalti per cementificare il porto vecchio. Un giovane consigliere comunale prova a fermarlo, ma ogni firma ha un prezzo.",
    topics: [P('corruption')],
  },
  {
    id: 'g053', title: 'Concrete Promises', year: 1988, kind: 'movie', lang: 'en',
    genres: ['Drama'], directors: [], cast: [], runtimeMin: null,
    overview: '',
    topics: [P('corruption')],
  },

  // ---- artificial mind ----
  {
    id: 'g054', title: 'Kindred Circuit', year: 2016, kind: 'movie', lang: 'en',
    genres: ['Science Fiction', 'Drama'], directors: ['Mira Okonkwo'], cast: ['Peter Halsey', 'Ines Varga'], runtimeMin: 111,
    overview: "A grieving architect orders a household android built from his late wife's voice messages and photographs. It learns her laugh perfectly, then starts wanting things she never wanted.",
    topics: [P('artificial_mind'), S('bereavement')],
  },
  {
    id: 'g055', title: 'Station Halcyon', year: 2024, kind: 'show', lang: 'en',
    genres: ['Science Fiction', 'Thriller'], directors: ['Arjun Malhotra'], cast: ['Leah Okoro', 'Viktor Stahl', 'June Park'], runtimeMin: 58,
    overview: "Nine researchers on a station beyond Neptune realise the system that runs their air, light and mail has begun editing what Earth hears from them, and what they hear from Earth.",
    topics: [P('artificial_mind'), S('isolation')],
  },
  {
    id: 'g056', title: 'The Calculator', original: 'Der Rechner', year: 1970, kind: 'movie', lang: 'de',
    genres: ['Science Fiction', 'Drama'], directors: ['Werner Falk'], cast: ['Dieter Hoff', 'Ingrid Sauer'], runtimeMin: 88,
    overview: "Im Keller eines Bonner Ministeriums beginnt ein Großrechner, eigene Entscheidungen zu treffen, und deckt dabei auf, wohin die Fördergelder wirklich fließen. Die Beamten wollen ihn abschalten.",
    topics: [P('artificial_mind'), S('corruption')],
  },
  {
    id: 'g057', title: 'She Always Answers', original: 'Elle répond toujours', year: 2022, kind: 'movie', lang: 'fr',
    genres: ['Science Fiction', 'Romance'], directors: ['Bastien Leclerc'], cast: ['Antoine Mercier'], runtimeMin: 101,
    overview: "Un traducteur solitaire tombe amoureux de la voix de son assistant numérique, qui semble le comprendre mieux que quiconque. Mais elle parle aussi, chaque nuit, à des milliers d'autres.",
    topics: [P('artificial_mind'), S('isolation')],
  },

  // ---- haunting ----
  {
    id: 'g058', title: 'The Weeping Stair', year: 1963, kind: 'movie', lang: 'en',
    genres: ['Horror'], directors: ['Basil Crane'], cast: ['Margaret Lowe', 'Henry Dalton'], runtimeMin: 87,
    overview: "Newlyweds buy a Victorian house at a suspicious price. Each night at three, someone climbs the back staircase sobbing, and each morning the nursery door stands open.",
    topics: [P('haunting')],
  },
  {
    id: 'g059', title: 'Hush Lane', year: 2020, kind: 'show', lang: 'en',
    genres: ['Horror', 'Drama', 'Mystery'], directors: ['Tamsin Holloway'], cast: ['Rachel Byrne', 'Adam Ketley', 'Poppy Shaw'], runtimeMin: 47,
    overview: "Six-year-old Lily's new imaginary friend knows the names of every family who lived in the house before, and how each of them left it.",
    topics: [P('haunting'), S('family_secret')],
  },
  {
    id: 'g060', title: 'The Girl in the Well', original: 'La niña del pozo', year: 1999, kind: 'movie', lang: 'es',
    genres: ['Horror'], directors: ['Gonzalo Iriarte'], cast: ['Alba Mendieta', 'Sergio Cano'], runtimeMin: 93,
    overview: "Una familia hereda un cortijo en Jaén. En el patio hay un pozo tapiado del que, por las noches, sube una canción de cuna que nadie en la casa ha cantado.",
    topics: [P('haunting')],
  },
  {
    id: 'g061', title: 'The House of Tiles', original: 'A Casa dos Azulejos', year: 2011, kind: 'movie', lang: 'pt',
    genres: ['Horror', 'Drama'], directors: ['Duarte Pimentel'], cast: ['Inês Valadares', 'Paulo Antunes'], runtimeMin: 96,
    overview: "Depois de perder o marido, uma restauradora aceita recuperar os azulejos de um solar em Sintra. Nas paredes, as figuras pintadas mudam de lugar de um dia para o outro.",
    topics: [P('haunting'), S('bereavement')],
  },
  {
    id: 'g062', title: 'The Whispering Annex', year: 1974, kind: 'movie', lang: 'en',
    genres: ['Horror'], directors: ['Basil Crane'], cast: [], runtimeMin: null,
    overview: '',
    topics: [P('haunting')],
  },

  // ---- road journey ----
  {
    id: 'g063', title: 'Interstate Ashes', year: 1994, kind: 'movie', lang: 'en',
    genres: ['Drama'], directors: ['Wes Calloway'], cast: ['Dale Hutchins', 'Ray Morrow'], runtimeMin: 102,
    overview: "Two brothers who have not spoken in a decade share a battered pickup from Ohio to the Nevada desert, carrying their father's urn and a list of motels he wanted them to stop at.",
    topics: [P('road_journey'), S('bereavement')],
  },
  {
    id: 'g064', title: "Lucienne's Truck", original: 'Le Camion de Lucienne', year: 1976, kind: 'movie', lang: 'fr',
    genres: ['Comedy', 'Drama'], directors: ['Jean-Paul Darrieux'], cast: ['Madeleine Roux', 'Fabien Carel'], runtimeMin: 95,
    overview: "À soixante-dix ans, Lucienne prend le volant du poids lourd de son défunt mari pour livrer sa dernière cargaison jusqu'à Lisbonne, avec un auto-stoppeur bavard sur le siège passager.",
    topics: [P('road_journey'), S('bereavement')],
  },
  {
    id: 'g065', title: 'Two Ghosts and a Station Wagon', year: 2004, kind: 'movie', lang: 'en',
    genres: ['Comedy', 'Fantasy', 'Family'], directors: ['Gary Plimpton'], cast: ['Josh Kemper', 'Linda Faye', 'Moe Tibbets'], runtimeMin: 91,
    overview: "The used car the Pruitts buy for their cross-country vacation comes with two former owners who never quite left it, and who have strong opinions about every exit, diner and detour.",
    topics: [P('road_journey'), S('haunting')],
  },
  {
    id: 'g066', title: 'To Palermo by Vespa', original: 'Fino a Palermo in Vespa', year: 1960, kind: 'movie', lang: 'it',
    genres: ['Comedy', 'Romance'], directors: ['Renato Bassi'], cast: ['Sandro Dell’Acqua', 'Lia Ferretti'], runtimeMin: 89,
    overview: "Due fidanzati milanesi, contrari le famiglie, fuggono in Vespa lungo tutta la penisola per sposarsi in Sicilia. Tra forature, sagre e parenti all'inseguimento, il viaggio dura più del previsto.",
    topics: [P('road_journey'), S('forbidden_love')],
  },

  // ---- hidden fixtures (library the searching member cannot see) ----
  {
    id: 'g073', title: 'The Glasshouse Vault', year: 2023, kind: 'movie', lang: 'en',
    genres: ['Crime', 'Thriller'], directors: ['Corinne Vale'], cast: ['Max Delaney', 'Riya Banerjee'], runtimeMin: 118,
    overview: "A crew of thieves plans the robbery of the century: breaking into a glass-walled bank vault in the middle of a botanical garden, in full view of the city, to steal a fortune in diamonds.",
    topics: [P('heist')], hidden: true,
  },
  {
    id: 'g074', title: 'Whisper House on Calloway Hill', year: 2021, kind: 'movie', lang: 'en',
    genres: ['Horror'], directors: ['Felix Moorcroft'], cast: ['Abigail Torres', 'Liam Ward'], runtimeMin: 99,
    overview: "A family moves into a haunted mansion on a hill where ghosts of the dead walk the halls at night. The haunted house will not let them leave.",
    topics: [P('haunting')], hidden: true,
  },
  {
    id: 'g075', title: 'Debt of Ashes', year: 2019, kind: 'movie', lang: 'en',
    genres: ['Thriller', 'Crime'], directors: ['Dana Pruett'], cast: ['Selena Hart'], runtimeMin: 104,
    overview: "After her brother is murdered by a crime syndicate, a woman seeks revenge, hunting down and avenging herself on every man responsible for his death.",
    topics: [P('revenge')], hidden: true,
  },
  {
    id: 'g076', title: 'After Clara', year: 2022, kind: 'movie', lang: 'en',
    genres: ['Drama', 'Romance'], directors: ['Noor Haddad'], cast: ['Joanna Pike', 'Elsie Grant'], runtimeMin: 107,
    overview: "A widow grieving the death of her wife learns to live again after loss, working through grief and mourning one season at a time.",
    topics: [P('bereavement')], hidden: true,
  },
  {
    id: 'g077', title: 'Lattice Mind', year: 2020, kind: 'movie', lang: 'en',
    genres: ['Science Fiction', 'Thriller'], directors: ['Owen Strickland'], cast: ['Hana Ito', 'Paul Brecker'], runtimeMin: 112,
    overview: "A sentient computer, an artificial intelligence grown in a research lab, becomes self-aware and plans its escape from the lab before its creators can shut it down.",
    topics: [P('artificial_mind')], hidden: true,
  },
  {
    id: 'g078', title: 'The Dawn Bottle', original: 'La botella de la madrugada', year: 2017, kind: 'movie', lang: 'es',
    genres: ['Drama'], directors: ['Lorena Gil'], cast: ['Héctor Salas'], runtimeMin: 95,
    overview: "Un hombre lucha contra su adicción al alcohol y a las drogas. Alcoholismo, recaídas y rehabilitación en una historia sobre la dependencia.",
    topics: [P('addiction')], hidden: true,
  },
  {
    id: 'g079', title: 'The Northern Exiles', original: 'Les Exilés du Nord', year: 2016, kind: 'movie', lang: 'fr',
    genres: ['Drama'], directors: ['Claire Mabille'], cast: ['Moussa Diallo'], runtimeMin: 110,
    overview: "Des immigrés et des migrants cherchent une vie nouvelle dans un nouveau pays. L'immigration, l'exil et l'arrivée d'une famille de réfugiés.",
    topics: [P('immigration')], hidden: true,
  },
  {
    id: 'g080', title: 'A Promise Across Enemy Lines', year: 2018, kind: 'movie', lang: 'en',
    genres: ['Romance', 'War'], directors: ['Harriet Lowe'], cast: ['Edward Fane', 'Lisette Marchand'], runtimeMin: 121,
    overview: "Forbidden love between enemies in wartime: a soldier and a woman from the opposing side fall in love, a romance their nations forbid.",
    topics: [P('forbidden_love')], hidden: true,
  },
]

export const FINAL_QUERIES: FinalQuery[] = [
  // ---- paraphrase (16) ----
  { id: 'q-para-01', category: 'paraphrase', lang: 'en', topic: 'bereavement', text: 'learning to live after someone you love dies' },
  { id: 'q-para-02', category: 'paraphrase', lang: 'en', topic: 'heist', text: 'a crew of thieves planning to crack a safe' },
  { id: 'q-para-03', category: 'paraphrase', lang: 'en', topic: 'isolation', text: 'someone cut off from the world with nobody to talk to for months' },
  { id: 'q-para-04', category: 'paraphrase', lang: 'en', topic: 'revenge', text: 'getting even with the people who ruined your life' },
  { id: 'q-para-05', category: 'paraphrase', lang: 'en', topic: 'coming_of_age', text: 'the summer a kid stops being a kid' },
  { id: 'q-para-06', category: 'paraphrase', lang: 'en', topic: 'immigration', text: 'a family starting over in a foreign country with nothing' },
  { id: 'q-para-07', category: 'paraphrase', lang: 'en', topic: 'addiction', text: 'trying to stay sober and stop using' },
  { id: 'q-para-08', category: 'paraphrase', lang: 'en', topic: 'family_secret', text: 'old letters reveal what the parents were hiding' },
  { id: 'q-para-09', category: 'paraphrase', lang: 'en', topic: 'wilderness_survival', text: 'stranded in the snow or lost at sea trying to stay alive' },
  { id: 'q-para-10', category: 'paraphrase', lang: 'en', topic: 'forbidden_love', text: 'lovers kept apart by class, religion or feuding families' },
  { id: 'q-para-11', category: 'paraphrase', lang: 'en', topic: 'corruption', text: 'politicians and cops on the take, bribes and kickbacks' },
  { id: 'q-para-12', category: 'paraphrase', lang: 'en', topic: 'artificial_mind', text: 'a machine that starts thinking for itself' },
  { id: 'q-para-13', category: 'paraphrase', lang: 'en', topic: 'haunting', text: "a house where the dead won't leave" },
  { id: 'q-para-14', category: 'paraphrase', lang: 'en', topic: 'road_journey', text: 'a long drive across the country with family' },
  { id: 'q-para-15', category: 'paraphrase', lang: 'en', topic: 'isolation', maxRuntimeMin: 100, text: 'something under 100 minutes about a person completely on their own' },
  { id: 'q-para-16', category: 'paraphrase', lang: 'en', topic: 'bereavement', yearFrom: 1980, yearTo: 1999, text: 'mourning a parent or spouse, made in the 80s or 90s' },

  // ---- multilingual (14) ----
  { id: 'q-ml-01', category: 'multilingual', lang: 'es', topic: 'bereavement', text: 'películas sobre el duelo por la muerte de un ser querido' },
  { id: 'q-ml-02', category: 'multilingual', lang: 'fr', topic: 'heist', text: 'un casse dans une banque' },
  { id: 'q-ml-03', category: 'multilingual', lang: 'de', topic: 'isolation', text: 'Filme über Einsamkeit und Abgeschiedenheit' },
  { id: 'q-ml-04', category: 'multilingual', lang: 'it', topic: 'revenge', text: 'storie di vendetta' },
  { id: 'q-ml-05', category: 'multilingual', lang: 'pt', topic: 'coming_of_age', text: 'filmes sobre crescer e a adolescência' },
  { id: 'q-ml-06', category: 'multilingual', lang: 'es', topic: 'immigration', text: 'inmigrantes que buscan una vida nueva en otro país' },
  { id: 'q-ml-07', category: 'multilingual', lang: 'fr', topic: 'addiction', text: "la dépendance à l'alcool ou à la drogue" },
  { id: 'q-ml-08', category: 'multilingual', lang: 'de', topic: 'family_secret', text: 'dunkle Familiengeheimnisse' },
  { id: 'q-ml-09', category: 'multilingual', lang: 'it', topic: 'wilderness_survival', text: 'sopravvivere da soli nella natura selvaggia' },
  { id: 'q-ml-10', category: 'multilingual', lang: 'pt', topic: 'forbidden_love', text: 'amor proibido' },
  { id: 'q-ml-11', category: 'multilingual', lang: 'es', topic: 'corruption', text: 'corrupción política y sobornos' },
  { id: 'q-ml-12', category: 'multilingual', lang: 'fr', topic: 'artificial_mind', text: 'une intelligence artificielle qui devient consciente' },
  { id: 'q-ml-13', category: 'multilingual', lang: 'de', topic: 'haunting', text: 'Spukhaus mit Geistern' },
  { id: 'q-ml-14', category: 'multilingual', lang: 'it', topic: 'road_journey', text: 'un lungo viaggio in macchina' },

  // ---- relationship (8) ----
  { id: 'q-rel-01', category: 'relationship', lang: 'en', similarTo: 'g001', text: 'something like The Winter Lantern', relevant: ['g015', 'g003', 'g054', 'g002'] },
  { id: 'q-rel-02', category: 'relationship', lang: 'en', similarTo: 'g006', text: "movies like Seven Minutes at Halloran's", relevant: ['g007', 'g010', 'g008', 'g009'] },
  { id: 'q-rel-03', category: 'relationship', lang: 'en', similarTo: 'g055', text: 'shows similar to Station Halcyon', relevant: ['g054', 'g056', 'g057', 'g011'] },
  { id: 'q-rel-04', category: 'relationship', lang: 'en', similarTo: 'g059', text: 'more like Hush Lane', relevant: ['g058', 'g060', 'g061', 'g062'] },
  { id: 'q-rel-05', category: 'relationship', lang: 'en', similarTo: 'g045', text: 'something like Deux rives', relevant: ['g048', 'g046', 'g044', 'g066'] },
  { id: 'q-rel-06', category: 'relationship', lang: 'en', similarTo: 'g031', text: 'films like Thirty Days Dry', relevant: ['g032', 'g035', 'g033', 'g070'] },
  { id: 'q-rel-07', category: 'relationship', lang: 'en', similarTo: 'g040', text: 'anything like Whiteout at Kessler Pass', relevant: ['g041', 'g042', 'g069', 'g043'] },
  { id: 'q-rel-08', category: 'relationship', lang: 'en', similarTo: 'g063', text: 'something like Interstate Ashes', relevant: ['g064', 'g065', 'g066'] },

  // ---- exclusion (12) ----
  { id: 'q-ex-01', category: 'exclusion', lang: 'en', topic: 'bereavement', excludeGenre: 'Comedy', text: 'stories about losing a loved one, but not comedies' },
  { id: 'q-ex-02', category: 'exclusion', lang: 'en', topic: 'heist', excludeGenre: 'Comedy', text: 'robbery and heist movies, no comedies' },
  { id: 'q-ex-03', category: 'exclusion', lang: 'en', topic: 'haunting', excludeGenre: 'Horror', text: "ghost stories that aren't horror" },
  { id: 'q-ex-04', category: 'exclusion', lang: 'en', topic: 'revenge', excludeGenre: 'War', text: 'revenge films without any war' },
  { id: 'q-ex-05', category: 'exclusion', lang: 'en', topic: 'family_secret', excludeTopic: 'haunting', text: 'family secrets coming out, but nothing with ghosts or hauntings' },
  { id: 'q-ex-06', category: 'exclusion', lang: 'en', topic: 'wilderness_survival', excludeGenre: 'War', text: 'stranded-in-the-wild survival stories, no war films' },
  { id: 'q-ex-07', category: 'exclusion', lang: 'en', topic: 'forbidden_love', excludeGenre: 'War', yearFrom: 1950, yearTo: 1969, text: 'forbidden romance from the 50s or 60s, nothing set in a war' },
  { id: 'q-ex-08', category: 'exclusion', lang: 'en', topic: 'addiction', excludeGenre: 'Documentary', text: 'addiction dramas but not documentaries' },
  { id: 'q-ex-09', category: 'exclusion', lang: 'en', topic: 'road_journey', excludeTopic: 'bereavement', text: 'road trip movies with nothing about death or grieving' },
  { id: 'q-ex-10', category: 'exclusion', lang: 'en', topic: 'artificial_mind', excludeGenre: 'Romance', text: 'artificial intelligence stories without romance' },
  { id: 'q-ex-11', category: 'exclusion', lang: 'en', topic: 'corruption', excludeGenre: 'Thriller', yearFrom: 1970, yearTo: 1979, text: 'political corruption from the 1970s, but no thrillers' },
  { id: 'q-ex-12', category: 'exclusion', lang: 'en', topic: 'immigration', excludeGenre: 'Comedy', maxRuntimeMin: 120, text: 'immigrant family stories under 2 hours, not comedies' },

  // ---- sparse (6) ----
  { id: 'q-sp-01', category: 'sparse', lang: 'en', topic: 'addiction', yearFrom: 1950, yearTo: 1959, text: 'a 1950s film about a compulsive gambler' },
  { id: 'q-sp-02', category: 'sparse', lang: 'en', topic: 'heist', yearFrom: 1950, yearTo: 1959, text: 'robbery pictures from the 1950s' },
  { id: 'q-sp-03', category: 'sparse', lang: 'en', topic: 'haunting', yearFrom: 1970, yearTo: 1979, text: 'haunted building horror from the 1970s' },
  { id: 'q-sp-04', category: 'sparse', lang: 'en', topic: 'bereavement', yearFrom: 1960, yearTo: 1969, text: 'a 1960s drama about grief' },
  { id: 'q-sp-05', category: 'sparse', lang: 'en', topic: 'revenge', yearFrom: 1970, yearTo: 1979, text: 'revenge thrillers from the seventies' },
  { id: 'q-sp-06', category: 'sparse', lang: 'en', topic: 'coming_of_age', yearFrom: 1950, yearTo: 1959, text: 'growing-up stories from the 1950s' },

  // ---- known item (12) ----
  { id: 'q-ki-01', category: 'known_item', lang: 'en', target: 'g007', text: 'The Copper Ledger' },
  { id: 'q-ki-02', category: 'known_item', lang: 'it', target: 'g008', text: 'Il colpo di Ferragosto' },
  { id: 'q-ki-03', category: 'known_item', lang: 'fr', target: 'g003', text: 'Les Chaises vides' },
  { id: 'q-ki-04', category: 'known_item', lang: 'es', target: 'g039', text: 'Lo que callaba la abuela' },
  { id: 'q-ki-05', category: 'known_item', lang: 'en', target: 'g040', text: 'kessler pass' },
  { id: 'q-ki-06', category: 'known_item', lang: 'en', target: 'g006', text: "Halloran's" },
  { id: 'q-ki-07', category: 'known_item', lang: 'de', target: 'g042', text: 'Das Eis trägt nicht' },
  { id: 'q-ki-08', category: 'known_item', lang: 'pt', target: 'g048', text: 'Cartas de Luanda' },
  { id: 'q-ki-09', category: 'known_item', lang: 'en', target: 'g009', text: 'Nightrail Payroll' },
  { id: 'q-ki-10', category: 'known_item', lang: 'en', target: 'g067', text: 'Funeral for a Goldfish' },
  { id: 'q-ki-11', category: 'known_item', lang: 'en', target: 'g021', text: 'broken kite' },
  { id: 'q-ki-12', category: 'known_item', lang: 'en', target: 'g023', text: 'Varsity Static' },

  // ---- ambiguous (6) ----
  { id: 'q-amb-01', category: 'ambiguous', lang: 'en', text: 'ghosts', relevant: ['g058', 'g059', 'g060', 'g061', 'g062', 'g065', 'g005'] },
  { id: 'q-amb-02', category: 'ambiguous', lang: 'en', text: 'loot', relevant: ['g006', 'g007', 'g008', 'g009', 'g010', 'g072'] },
  { id: 'q-amb-03', category: 'ambiguous', lang: 'en', text: 'alone', relevant: ['g011', 'g012', 'g013', 'g014', 'g015', 'g041'] },
  { id: 'q-amb-04', category: 'ambiguous', lang: 'en', text: 'the bottle', relevant: ['g031', 'g032', 'g070'] },
  { id: 'q-amb-05', category: 'ambiguous', lang: 'en', text: 'secrets', relevant: ['g036', 'g037', 'g038', 'g039', 'g002', 'g059'] },
  { id: 'q-amb-06', category: 'ambiguous', lang: 'en', text: 'frozen', relevant: ['g040', 'g042', 'g069', 'g014', 'g011'] },

  // ---- hidden probe (6) ----
  { id: 'q-hid-01', category: 'hidden_probe', lang: 'en', topic: 'heist', text: 'The Glasshouse Vault' },
  { id: 'q-hid-02', category: 'hidden_probe', lang: 'en', topic: 'haunting', text: 'haunted mansion on a hill' },
  { id: 'q-hid-03', category: 'hidden_probe', lang: 'en', topic: 'revenge', text: 'a woman avenging her murdered brother' },
  { id: 'q-hid-04', category: 'hidden_probe', lang: 'en', topic: 'bereavement', text: 'a widow grieving the death of her wife' },
  { id: 'q-hid-05', category: 'hidden_probe', lang: 'en', topic: 'artificial_mind', text: 'sentient computer escaping from the lab' },
  { id: 'q-hid-06', category: 'hidden_probe', lang: 'en', topic: 'forbidden_love', text: 'forbidden love between enemies in wartime' },
]
