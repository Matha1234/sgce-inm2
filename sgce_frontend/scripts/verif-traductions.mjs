/**
 * Vérification de la traduction à trois langues (FR / EN / MG).
 *
 * Contrôle :
 *  1. parité des clés entre les trois blocs du dictionnaire ;
 *  2. parité des jetons d'interpolation `{...}` pour chaque clé ;
 *  3. existence de chaque clé appelées par `t("…")` dans le code source ;
 *  4. détection des littéraux français restants dans les fichiers React.
 *
 * Usage : node scripts/verif-traductions.mjs
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { DICTIONNAIRES } from "../src/i18n/dictionnaire.js";

const RACINE = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const SRC = join(RACINE, "src");
const LANGUES = ["fr", "en", "mg"];
const DEFaut = "fr";

/** Aplatit un objet imbriqué en clés pointées `un.deux.trois`. */
function aplatir(objet, prefixe = "", acc = new Map()) {
  for (const [cle, valeur] of Object.entries(objet)) {
    const chemin = prefixe ? `${prefixe}.${cle}` : cle;
    if (valeur && typeof valeur === "object") aplatir(valeur, chemin, acc);
    else acc.set(chemin, valeur);
  }
  return acc;
}

const tables = Object.fromEntries(
  LANGUES.map((langue) => [langue, aplatir(DICTIONNAIRES[langue] || {})]),
);

const problemes = [];

// ── 1. Parité des clés ────────────────────────────────────────────────────
const reference = tables[DEFaut];
for (const langue of LANGUES) {
  if (langue === DEFaut) continue;
  for (const cle of reference.keys()) {
    if (!tables[langue].has(cle)) problemes.push(`${langue.toUpperCase()} : clé manquante « ${cle} »`);
  }
  for (const cle of tables[langue].keys()) {
    if (!reference.has(cle)) problemes.push(`${langue.toUpperCase()} : clé orpheline « ${cle} »`);
  }
}

// ── 2. Parité des jetons d'interpolation ──────────────────────────────────
const jetons = (texte) => {
  if (typeof texte !== "string") return "";
  return [...texte.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((j) => j !== "s").sort().join(",");
};
for (const [cle, valeur] of reference) {
  const attendu = jetons(valeur);
  for (const langue of LANGUES) {
    if (langue === DEFaut) continue;
    const courant = jetons(tables[langue].get(cle));
    if (courant !== attendu) {
      problemes.push(`${langue.toUpperCase()} : jetons « ${courant || "aucun"} » au lieu de « ${attendu || "aucun"} » pour « ${cle} »`);
    }
  }
}

// ── 3. Clés utilisées dans le code ────────────────────────────────────────
function fichiersJsWithin(dossier, acc = []) {
  for (const entree of readdirSync(dossier)) {
    if (entree === "node_modules" || entree.startsWith(".")) continue;
    const chemin = join(dossier, entree);
    if (statSync(chemin).isDirectory()) fichiersJsWithin(chemin, acc);
    else if (/\.jsx?$/.test(entree)) acc.push(chemin);
  }
  return acc;
}

const fichiers = fichiersJsWithin(SRC);
const clesUtilisees = new Map(); // cle -> [fichiers]
const namespacesTRef = new Set();

for (const fichier of fichiers) {
  const texte = readFileSync(fichier, "utf8");
  for (const m of texte.matchAll(/\bt\(\s*["']([\w.]+)["']/g)) {
    const cle = m[1];
    if (!clesUtilisees.has(cle)) clesUtilisees.set(cle, []);
    clesUtilisees.get(cle).push(relative(RACINE, fichier));
  }
  for (const m of texte.matchAll(/\btRef\(\s*["']([\w.]+)["']/g)) namespacesTRef.add(m[1]);
}

for (const [cle, ou] of clesUtilisees) {
  for (const langue of LANGUES) {
    if (!tables[langue].has(cle)) {
      problemes.push(`${langue.toUpperCase()} : « ${cle} » utilisée (${ou[0]}) est absente du dictionnaire`);
    }
  }
}

// Les namespaces employés par tRef doivent exister dans les trois langues.
for (const namespace of namespacesTRef) {
  for (const langue of LANGUES) {
    const existe = [...tables[langue].keys()].some((cle) => cle.startsWith(`${namespace}.`));
    if (!existe) problemes.push(`${langue.toUpperCase()} : namespace tRef « ${namespace} » introuvable`);
  }
}

// ── 4. Littéraux français encore visibles ──────────────────────────────────
// Mots de liaison français hors import/commentaires : signal fort d'un libellé
// resté en dur dans l'interface.
const MOTS = /\b(les|des|pour|avec|sans|cette|celui|aucun|aucune|encore|toujours|encore|être|être|afficher|rechercher|enregistrer|supprimer|modifier|retour|précédent|suivant|obligatoire|introuvable|impossible|chargement|aucun)\b/i;
const suspects = [];
// Libellé en toutes lettres : majuscule suivie de minuscules, éventuellement
// plusieurs mots. Les identifiants techniques (SNAKE_CASE, minuscules, codes)
// ne correspondent pas à ce motif.
const LIBELLE = /^[A-ZÀ-Ÿ][a-zà-ÿ]+(?:[\s'\-–(][\wÀ-ÿ]+)*\)?$/;
const FILTRES = /\b(LIBELLES_|CLES_|COULEURS_|import |from |export default function)/;
// Noms de produits et termes techniques : ne se traduisent pas.
const HORS_TRADUCTION = /^(Excel|Word|PowerPoint|Pdf|PDF|Api|Calibri|Imprimerie|Republic|République|Madagascar|Malagasy|Ar|Ariary|Mga|Xgboost|XGBoost|React|Oracle|Docker|Python|JavaScript|Html|Http|Https|Android|Iphone|Total)/;
// Ouverture d'une table de libellés de secours (LIBELLES_…) : ces valeurs
// restent volontairement en français, elles ne servent que pour une donnée
// sortant du référentiel connu.
const OUVERTURE_TABLE = /\b(?:LIBELLES_|CLES_|COULEURS_)[A-Z_0-9]*\s*=\s*[{[]/;
const FERMETURE_TABLE = /^\s*[\]}];?\s*$/;
const SUR_UNE_LIGNE = /[\]}];?\s*$/;
for (const fichier of fichiers) {
  const rel = relative(RACINE, fichier).replace(/\\/g, "/");
  if (rel.includes("i18n/") || rel.includes("constants/")) continue;
  // Commentaires de bloc retirés en conservant les numéros de ligne : leur
  // contenu (JSDoc, exemples d'appel) n'est jamais affiché à l'écran.
  const sansBlocs = readFileSync(fichier, "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    (bloc) => "\n".repeat((bloc.match(/\n/g) || []).length),
  );
  const lignes = sansBlocs.split(/\r?\n/);
  let dansTable = false;
  lignes.forEach((ligne, index) => {
    if (dansTable) {
      if (FERMETURE_TABLE.test(ligne)) dansTable = false;
      return;
    }
    const propre = ligne.replace(/\/\/.*$/, "");
    if (OUVERTURE_TABLE.test(propre)) {
      if (!SUR_UNE_LIGNE.test(propre)) dansTable = true;
      return;
    }
    if (FILTRES.test(propre)) return;
    if (/(?:label|titre|sousTitre|placeholder|message|texteConfirmer|content|aria-label|libelle|desc|erreur)\s*=\s*"[^"]*[A-Za-zÀ-ÿ]/.test(propre) &&
        !/= \{?t\(/.test(propre)) {
      suspects.push(`${rel}:${index + 1}  ${ligne.trim()}`);
    }
    // Texte JSX nu (aucun { } autour) contenant un mot français.
    const texteJSX = propre.match(/^\s*[A-ZÀ][\wÀ-ÿ' -]+( [\wÀ-ÿ'(),.-]+)*\s*$/);
    if (texteJSX && MOTS.test(texteJSX[0]) && !/^(import|export|const|let|function|return|await)/.test(texteJSX[0].trim())) {
      suspects.push(`${rel}:${index + 1}  ${ligne.trim()}`);
    }
    // Chaîne littérale employée comme libellé : premier argument d'un appel
    // (colonne, colonnePerso…) ou valeur d'une propriété d'objet (nom, libelle…).
    for (const m of propre.matchAll(/\(\s*["']([^"'\n]+)["']/g)) {
      if (LIBELLE.test(m[1]) && !HORS_TRADUCTION.test(m[1])) suspects.push(`${rel}:${index + 1}  [argument] « ${m[1]} »`);
    }
    for (const m of propre.matchAll(/\b[A-Za-z_]\w*:\s*["']([^"'\n]+)["']/g)) {
      if (LIBELLE.test(m[1]) && !HORS_TRADUCTION.test(m[1])) suspects.push(`${rel}:${index + 1}  [propriété] « ${m[1]} »`);
    }
  });
}

// ── Rapport ────────────────────────────────────────────────────────────────
console.log(`Langues : ${LANGUES.map((l) => `${l} (${tables[l].size} clés)`).join(" · ")}`);
console.log(`Fichiers analysés : ${fichiers.length}`);
if (problemes.length > 0) {
  console.log(`\nPROBLÈMES DE DICTIONNAIRE (${problemes.length}) :`);
  for (const p of problemes) console.log(`  - ${p}`);
} else {
  console.log("\nDictionnaire : parité FR/EN/MG vérifiée, toutes les clés utilisées existent.");
}
if (suspects.length > 0) {
  const unis = [...new Set(suspects)];
  console.log(`\nLITTÉRAUX FRANÇAIS POSSIBLES (${unis.length}) :`);
  for (const s of unis) console.log(`  - ${s}`);
} else {
  console.log("\nAucun littéral français suspect détecté dans les fichiers source.");
}
process.exitCode = problemes.length > 0 ? 1 : 0;
