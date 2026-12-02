// FIFA training costs per confederation and club category (RSTP Annexe 4
// art. 4), which categories each association may use, and the EU/EEA list
// that Annexe 4 art. 6 needs (that list is EU and EEA membership, not FIFA's).
//
// Every amount and every association's categories below were checked on
// 2026-12-02 against FIFA's own PDF "Training costs and categorisation of
// clubs as of 2026" (the amounts on page 1, the tables of the associations on
// pages 2 to 9, the page of each row is kept with it). The three-letter codes
// are FIFA's association codes, used here only as keys: the document lists
// the associations by name.
//
// A new edition (a 2027 table) is one more object in TRAINING_COSTS, with its
// own validFrom; the engine picks the table valid on the registration date.
import type { RuleStatus } from './constants.js';

export type Confederation = 'AFC' | 'CAF' | 'Concacaf' | 'CONMEBOL' | 'OFC' | 'UEFA';
/** Category I is the highest. */
export type ClubCategory = 'I' | 'II' | 'III' | 'IV';
export const CLUB_CATEGORIES: ClubCategory[] = ['I', 'II', 'III', 'IV'];

/** The yearly amount per category in one confederation; null where the category does not exist there. */
export interface CostRow {
  currency: 'USD' | 'EUR';
  I: number | null;
  II: number | null;
  III: number | null;
  IV: number | null;
}

/** One edition of FIFA's "Training costs and categorisation of clubs". */
export interface TrainingCostsTable {
  id: string;
  title: string;
  dated: string;
  basis: string;
  url: string;
  validFrom: string;
  validTo: string | null;
  readOn: string;
  status: RuleStatus;
  perYear: Record<Confederation, CostRow>;
}

/** The categories an association's clubs may be in. */
export interface AssociationCategories {
  confederation: Confederation;
  categories: ClubCategory[];
  status: RuleStatus;
  /** The association's name as FIFA's document writes it. */
  name?: string;
  /** The country as the CRM writes it (COUNTRIES), where it differs from the name. */
  country?: string;
  /** The page of the costs document where the row was read. */
  page?: number;
}

export const TRAINING_COSTS: TrainingCostsTable[] = [{
  id: 'costs-2026',
  title: 'Training costs and categorisation of clubs as of 2026',
  dated: '2026-09',
  basis: 'RSTP Annexe 4 art. 4',
  url: 'https://digitalhub.fifa.com/asset/f294c3c8-16bb-4410-b41c-b2df1e06df54/Training-costs-and-categorisation-of-clubs-as-of-2026.pdf',
  validFrom: '2026-01-01', validTo: null, readOn: '2026-12-02', status: 'verified',
  perYear: {
    AFC:      { currency: 'USD', I: null,  II: 40000, III: 10000, IV: 2000 },
    CAF:      { currency: 'USD', I: null,  II: 30000, III: 10000, IV: 2000 },
    Concacaf: { currency: 'USD', I: null,  II: 40000, III: 10000, IV: 2000 },
    CONMEBOL: { currency: 'USD', I: 50000, II: 30000, III: 10000, IV: 2000 },
    OFC:      { currency: 'USD', I: null,  II: 30000, III: 10000, IV: 2000 },
    UEFA:     { currency: 'EUR', I: 90000, II: 60000, III: 30000, IV: 10000 },
  },
}];

// One row of the document's tables: confederation, categories, FIFA's name,
// the CRM's country name when it differs, and the page.
const a = (confederation: Confederation, categories: string, name: string, country: string | number, page?: number): AssociationCategories => ({
  confederation,
  categories: categories.split(',') as ClubCategory[],
  status: 'verified',
  name,
  ...(typeof country === 'string' ? { country, page } : { page: country }),
});

/** By FIFA association code (ISR, BEL...): all 211 associations of the 2026 document. */
export const ASSOCIATION_CATEGORIES: Record<string, AssociationCategories> = {
  // AFC
  AFG: a('AFC', 'IV', "Afghanistan", 2),
  AUS: a('AFC', 'II,III,IV', "Australia", 2),
  BHR: a('AFC', 'IV', "Bahrain", 2),
  BAN: a('AFC', 'IV', "Bangladesh", 2),
  BHU: a('AFC', 'IV', "Bhutan", 2),
  BRU: a('AFC', 'IV', "Brunei Darussalam", "Brunei", 2),
  CAM: a('AFC', 'IV', "Cambodia", 2),
  CHN: a('AFC', 'III,IV', "China PR", "China", 2),
  TPE: a('AFC', 'IV', "Chinese Taipei", 2),
  GUM: a('AFC', 'IV', "Guam", 2),
  HKG: a('AFC', 'IV', "Hong Kong, China", "Hong Kong", 2),
  IND: a('AFC', 'IV', "India", 2),
  IDN: a('AFC', 'IV', "Indonesia", 2),
  IRN: a('AFC', 'II,III,IV', "IR Iran", "Iran", 2),
  IRQ: a('AFC', 'III,IV', "Iraq", 2),
  JPN: a('AFC', 'II,III,IV', "Japan", 2),
  JOR: a('AFC', 'IV', "Jordan", 2),
  PRK: a('AFC', 'IV', "Korea DPR", "North Korea", 2),
  KOR: a('AFC', 'II,III,IV', "Korea Republic", "South Korea", 2),
  KUW: a('AFC', 'III,IV', "Kuwait", 2),
  KGZ: a('AFC', 'IV', "Kyrgyz Republic", "Kyrgyzstan", 2),
  LAO: a('AFC', 'IV', "Laos", 2),
  LBN: a('AFC', 'III,IV', "Lebanon", 2),
  MAC: a('AFC', 'IV', "Macau", 2),
  MAS: a('AFC', 'III,IV', "Malaysia", 2),
  MDV: a('AFC', 'IV', "Maldives", 2),
  MNG: a('AFC', 'IV', "Mongolia", 2),
  MYA: a('AFC', 'IV', "Myanmar", 2),
  NEP: a('AFC', 'IV', "Nepal", 2),
  OMA: a('AFC', 'IV', "Oman", 3),
  PAK: a('AFC', 'IV', "Pakistan", 3),
  PLE: a('AFC', 'IV', "Palestine", 3),
  PHI: a('AFC', 'IV', "Philippines", 3),
  QAT: a('AFC', 'III,IV', "Qatar", 3),
  KSA: a('AFC', 'III,IV', "Saudi Arabia", 3),
  SGP: a('AFC', 'III,IV', "Singapore", 3),
  SRI: a('AFC', 'IV', "Sri Lanka", 3),
  SYR: a('AFC', 'IV', "Syria", 3),
  TJK: a('AFC', 'IV', "Tajikistan", 3),
  THA: a('AFC', 'IV', "Thailand", 3),
  TLS: a('AFC', 'IV', "Timor-Leste", 3),
  TKM: a('AFC', 'IV', "Turkmenistan", 3),
  UAE: a('AFC', 'III,IV', "United Arab Emirates", 3),
  UZB: a('AFC', 'IV', "Uzbekistan", 3),
  VIE: a('AFC', 'IV', "Vietnam", 3),
  YEM: a('AFC', 'IV', "Yemen", 3),
  // CAF
  ALG: a('CAF', 'II,III,IV', "Algeria", 4),
  ANG: a('CAF', 'IV', "Angola", 4),
  BEN: a('CAF', 'IV', "Benin", 4),
  BOT: a('CAF', 'IV', "Botswana", 4),
  BFA: a('CAF', 'IV', "Burkina Faso", 4),
  BDI: a('CAF', 'III,IV', "Burundi", 4),
  CPV: a('CAF', 'IV', "Cabo Verde", "Cape Verde", 4),
  CMR: a('CAF', 'II,III,IV', "Cameroon", 4),
  CTA: a('CAF', 'IV', "Central African Republic", 4),
  CHA: a('CAF', 'IV', "Chad", 4),
  COM: a('CAF', 'IV', "Comoros", 4),
  CGO: a('CAF', 'IV', "Congo", 4),
  COD: a('CAF', 'IV', "Congo DR", "DR Congo", 4),
  CIV: a('CAF', 'II,III,IV', "Côte d’Ivoire", "Ivory Coast", 4),
  DJI: a('CAF', 'IV', "Djibouti", 4),
  EGY: a('CAF', 'II,III,IV', "Egypt", 4),
  EQG: a('CAF', 'IV', "Equatorial Guinea", 4),
  ERI: a('CAF', 'IV', "Eritrea", 4),
  SWZ: a('CAF', 'IV', "Eswatini", 4),
  ETH: a('CAF', 'IV', "Ethiopia", 4),
  GAB: a('CAF', 'IV', "Gabon", 4),
  GAM: a('CAF', 'III,IV', "The Gambia", "Gambia", 4),
  GHA: a('CAF', 'II,III,IV', "Ghana", 4),
  GUI: a('CAF', 'IV', "Guinea", 4),
  GNB: a('CAF', 'IV', "Guinea-Bissau", 4),
  KEN: a('CAF', 'IV', "Kenya", 4),
  LES: a('CAF', 'IV', "Lesotho", 4),
  LBR: a('CAF', 'IV', "Liberia", 4),
  LBY: a('CAF', 'III,IV', "Libya", 4),
  MAD: a('CAF', 'IV', "Madagascar", 4),
  MWI: a('CAF', 'IV', "Malawi", 4),
  MLI: a('CAF', 'III,IV', "Mali", 5),
  MTN: a('CAF', 'IV', "Mauritania", 5),
  MRI: a('CAF', 'IV', "Mauritius", 5),
  MAR: a('CAF', 'II,III,IV', "Morocco", 5),
  MOZ: a('CAF', 'IV', "Mozambique", 5),
  NAM: a('CAF', 'IV', "Namibia", 5),
  NIG: a('CAF', 'IV', "Niger", 5),
  NGA: a('CAF', 'II,III,IV', "Nigeria", 5),
  RWA: a('CAF', 'III,IV', "Rwanda", 5),
  STP: a('CAF', 'IV', "São Tomé and Príncipe", 5),
  SEN: a('CAF', 'II,III,IV', "Senegal", 5),
  SEY: a('CAF', 'IV', "Seychelles", 5),
  SLE: a('CAF', 'IV', "Sierra Leone", 5),
  SOM: a('CAF', 'IV', "Somalia", 5),
  RSA: a('CAF', 'II,III,IV', "South Africa", 5),
  SSD: a('CAF', 'IV', "South Sudan", 5),
  SDN: a('CAF', 'III,IV', "Sudan", 5),
  TAN: a('CAF', 'IV', "Tanzania", 5),
  TOG: a('CAF', 'III,IV', "Togo", 5),
  TUN: a('CAF', 'II,III,IV', "Tunisia", 5),
  UGA: a('CAF', 'IV', "Uganda", 5),
  ZAM: a('CAF', 'IV', "Zambia", 5),
  ZIM: a('CAF', 'IV', "Zimbabwe", 5),
  // Concacaf
  AIA: a('Concacaf', 'IV', "Anguilla", 6),
  ATG: a('Concacaf', 'IV', "Antigua and Barbuda", 6),
  ARU: a('Concacaf', 'IV', "Aruba", 6),
  BAH: a('Concacaf', 'IV', "Bahamas", 6),
  BRB: a('Concacaf', 'IV', "Barbados", 6),
  BLZ: a('Concacaf', 'IV', "Belize", 6),
  BER: a('Concacaf', 'IV', "Bermuda", 6),
  VGB: a('Concacaf', 'IV', "British Virgin Islands", 6),
  CAN: a('Concacaf', 'III,IV', "Canada", 6),
  CAY: a('Concacaf', 'IV', "Cayman Islands", 6),
  CRC: a('Concacaf', 'II,III,IV', "Costa Rica", 6),
  CUB: a('Concacaf', 'IV', "Cuba", 6),
  CUW: a('Concacaf', 'IV', "Curaçao", "Curacao", 6),
  DMA: a('Concacaf', 'IV', "Dominica", 6),
  DOM: a('Concacaf', 'IV', "Dominican Republic", 6),
  SLV: a('Concacaf', 'III,IV', "El Salvador", 6),
  GRN: a('Concacaf', 'IV', "Grenada", 6),
  GUA: a('Concacaf', 'II,III,IV', "Guatemala", 6),
  GUY: a('Concacaf', 'IV', "Guyana", 6),
  HAI: a('Concacaf', 'IV', "Haiti", 6),
  HON: a('Concacaf', 'III,IV', "Honduras", 6),
  JAM: a('Concacaf', 'III,IV', "Jamaica", 6),
  MEX: a('Concacaf', 'II,III,IV', "Mexico", 6),
  MSR: a('Concacaf', 'IV', "Montserrat", 6),
  NCA: a('Concacaf', 'IV', "Nicaragua", 6),
  PAN: a('Concacaf', 'IV', "Panama", 6),
  PUR: a('Concacaf', 'IV', "Puerto Rico", 6),
  SKN: a('Concacaf', 'IV', "St Kitts and Nevis", "Saint Kitts and Nevis", 6),
  LCA: a('Concacaf', 'IV', "St Lucia", "Saint Lucia", 6),
  SUR: a('Concacaf', 'IV', "Suriname", 6),
  TRI: a('Concacaf', 'III,IV', "Trinidad and Tobago", 6),
  TCA: a('Concacaf', 'IV', "Turks and Caicos Islands", "Turks and Caicos", 6),
  USA: a('Concacaf', 'II,III,IV', "USA", "United States", 6),
  VIR: a('Concacaf', 'IV', "US Virgin Islands", 6),
  VIN: a('Concacaf', 'IV', "St Vincent and the Grenadines", "Saint Vincent and the Grenadines", 6),
  // CONMEBOL
  ARG: a('CONMEBOL', 'I,II,III,IV', "Argentina", 7),
  BOL: a('CONMEBOL', 'III,IV', "Bolivia", 7),
  BRA: a('CONMEBOL', 'I,II,III,IV', "Brazil", 7),
  CHI: a('CONMEBOL', 'II,III,IV', "Chile", 7),
  COL: a('CONMEBOL', 'III,IV', "Colombia", 7),
  ECU: a('CONMEBOL', 'III,IV', "Ecuador", 7),
  PAR: a('CONMEBOL', 'III,IV', "Paraguay", 7),
  PER: a('CONMEBOL', 'III,IV', "Peru", 7),
  URU: a('CONMEBOL', 'II,III,IV', "Uruguay", 7),
  VEN: a('CONMEBOL', 'III,IV', "Venezuela", 7),
  // OFC
  ASA: a('OFC', 'IV', "American Samoa", 7),
  COK: a('OFC', 'IV', "Cook Islands", 7),
  FIJ: a('OFC', 'IV', "Fiji", 7),
  NCL: a('OFC', 'IV', "New Caledonia", 7),
  NZL: a('OFC', 'III,IV', "New Zealand", 7),
  PNG: a('OFC', 'IV', "Papua New Guinea", 7),
  SAM: a('OFC', 'IV', "Samoa", 7),
  SOL: a('OFC', 'IV', "Solomon Islands", 7),
  TAH: a('OFC', 'IV', "Tahiti", 7),
  TGA: a('OFC', 'IV', "Tonga", 7),
  VAN: a('OFC', 'IV', "Vanuatu", 7),
  // UEFA
  ALB: a('UEFA', 'III,IV', "Albania", 8),
  AND: a('UEFA', 'IV', "Andorra", 8),
  ARM: a('UEFA', 'III,IV', "Armenia", 8),
  AUT: a('UEFA', 'II,III,IV', "Austria", 8),
  AZE: a('UEFA', 'III,IV', "Azerbaijan", 8),
  BLR: a('UEFA', 'III,IV', "Belarus", 8),
  BEL: a('UEFA', 'I,II,III,IV', "Belgium", 8),
  BIH: a('UEFA', 'III,IV', "Bosnia and Herzegovina", 8),
  BUL: a('UEFA', 'III,IV', "Bulgaria", 8),
  CRO: a('UEFA', 'III,IV', "Croatia", 8),
  CYP: a('UEFA', 'III,IV', "Cyprus", 8),
  CZE: a('UEFA', 'III,IV', "Czechia", "Czech Republic", 8),
  DEN: a('UEFA', 'II,III,IV', "Denmark", 8),
  ENG: a('UEFA', 'I,II,III,IV', "England", 8),
  EST: a('UEFA', 'III,IV', "Estonia", 8),
  FRO: a('UEFA', 'IV', "Faroe Islands", 8),
  FIN: a('UEFA', 'III,IV', "Finland", 8),
  FRA: a('UEFA', 'I,II,III,IV', "France", 8),
  GEO: a('UEFA', 'III,IV', "Georgia", 8),
  GER: a('UEFA', 'I,II,III,IV', "Germany", 8),
  GIB: a('UEFA', 'IV', "Gibraltar", 8),
  GRE: a('UEFA', 'II,III,IV', "Greece", 8),
  HUN: a('UEFA', 'II,III,IV', "Hungary", 8),
  ISL: a('UEFA', 'III,IV', "Iceland", 8),
  IRL: a('UEFA', 'II,III,IV', "Republic of Ireland", 8),
  ISR: a('UEFA', 'III,IV', "Israel", 8),
  ITA: a('UEFA', 'I,II,III,IV', "Italy", 8),
  KAZ: a('UEFA', 'III,IV', "Kazakhstan", 8),
  KVX: a('UEFA', 'III,IV', "Kosovo", 8),
  LVA: a('UEFA', 'III,IV', "Latvia", 9),
  LIE: a('UEFA', 'IV', "Liechtenstein", 9),
  LTU: a('UEFA', 'III,IV', "Lithuania", 9),
  LUX: a('UEFA', 'III,IV', "Luxembourg", 9),
  MLT: a('UEFA', 'III,IV', "Malta", 9),
  MDA: a('UEFA', 'III,IV', "Moldova", 9),
  MNE: a('UEFA', 'IV', "Montenegro", 9),
  NED: a('UEFA', 'I,II,III,IV', "Netherlands", 9),
  MKD: a('UEFA', 'III,IV', "North Macedonia", 9),
  NIR: a('UEFA', 'III,IV', "Northern Ireland", 9),
  NOR: a('UEFA', 'II,III,IV', "Norway", 9),
  POL: a('UEFA', 'III,IV', "Poland", 9),
  POR: a('UEFA', 'II,III,IV', "Portugal", 9),
  ROU: a('UEFA', 'III,IV', "Romania", 9),
  RUS: a('UEFA', 'II,III,IV', "Russia", 9),
  SMR: a('UEFA', 'IV', "San Marino", 9),
  SCO: a('UEFA', 'II,III,IV', "Scotland", 9),
  SRB: a('UEFA', 'III,IV', "Serbia", 9),
  SVK: a('UEFA', 'III,IV', "Slovakia", 9),
  SVN: a('UEFA', 'III,IV', "Slovenia", 9),
  ESP: a('UEFA', 'I,II,III,IV', "Spain", 9),
  SWE: a('UEFA', 'II,III,IV', "Sweden", 9),
  SUI: a('UEFA', 'II,III,IV', "Switzerland", 9),
  TUR: a('UEFA', 'II,III,IV', "Türkiye", "Turkey", 9),
  UKR: a('UEFA', 'II,III,IV', "Ukraine", 9),
  WAL: a('UEFA', 'III,IV', "Wales", 9),
};

/** FIFA association codes of the EU and EEA members (Annexe 4 art. 6). Not in the RSTP: EU and EEA membership. */
export const EU_EEA: string[] = ['AUT', 'BEL', 'BUL', 'CRO', 'CYP', 'CZE', 'DEN', 'EST', 'FIN', 'FRA', 'GER', 'GRE', 'HUN', 'IRL', 'ITA', 'LVA', 'LTU', 'LUX', 'MLT', 'NED', 'POL', 'POR', 'ROU', 'SVK', 'SVN', 'ESP', 'SWE', 'ISL', 'LIE', 'NOR'];

// A FIFA association code, lower-cased: matches "isr" and "ger"; rejects "israel" and "is".
// https://regex101.com/?regex=%5E%5Ba-z%5D%7B3%7D%24&testString=isr
const ASSOCIATION_CODE = /^[a-z]{3}$/;

// Country names of the CRM that are another spelling of an association.
const COUNTRY_ALIASES: Record<string, string> = { Ireland: 'IRL' };

/** The association code of a country as the CRM writes it ("Israel" → "ISR"), or null. */
export const associationOfCountry = (country: unknown): string | null => {
  const s = String(country || '').trim().toLowerCase();
  if (!s) return null;
  if (ASSOCIATION_CODE.test(s) && ASSOCIATION_CATEGORIES[s.toUpperCase()]) return s.toUpperCase();
  const named = Object.entries(ASSOCIATION_CATEGORIES)
    .find(([, row]) => (row.country || row.name || '').toLowerCase() === s || (row.name || '').toLowerCase() === s);
  if (named) return named[0];
  const alias = Object.entries(COUNTRY_ALIASES).find(([k]) => k.toLowerCase() === s);
  return alias ? alias[1] : null;
};

/** The display name of an association code ("ISR" → "Israel"): the CRM's country name, else FIFA's. */
export const associationName = (code: string): string => {
  const row = ASSOCIATION_CATEGORIES[code];
  return row ? (row.country || row.name || code) : code;
};
