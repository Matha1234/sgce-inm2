import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { DICTIONNAIRES, LANGUES } from "./dictionnaire.js";

/** Aplatit un dictionnaire imbriqué en clés « a.b.c ». */
function aplatir(objet, prefixe = "") {
  return Object.entries(objet).flatMap(([cle, valeur]) => (
    valeur && typeof valeur === "object"
      ? aplatir(valeur, `${prefixe}${cle}.`)
      : [`${prefixe}${cle}`]
  ));
}

const clesFr = new Set(aplatir(DICTIONNAIRES.fr));
const racineSrc = fileURLToPath(new URL("../", import.meta.url));

function fichiersSource(dossier) {
  return readdirSync(dossier, { withFileTypes: true }).flatMap((entree) => {
    const chemin = join(dossier, entree.name);
    if (entree.isDirectory()) return fichiersSource(chemin);
    return /\.(js|jsx)$/.test(entree.name) ? [chemin] : [];
  });
}

function clesStatiquesUtilisees() {
  const cles = new Set();
  for (const fichier of fichiersSource(racineSrc)) {
    const contenu = readFileSync(fichier, "utf8");
    for (const correspondance of contenu.matchAll(/\bt\(\s*["']([A-Za-z0-9_.-]+)["']\s*[,)]/g)) {
      cles.add(correspondance[1]);
    }
  }
  return [...cles].sort();
}

test("les trois langues déclarées sont disponibles", () => {
  assert.deepEqual(LANGUES.map((langue) => langue.code), ["fr", "en", "mg"]);
  for (const { code } of LANGUES) {
    assert.ok(DICTIONNAIRES[code], `dictionnaire ${code} absent`);
  }
});

test("parité des clés : chaque clé française existe en anglais et en malgache", () => {
  for (const code of ["en", "mg"]) {
    const cles = new Set(aplatir(DICTIONNAIRES[code]));
    const manquantes = [...clesFr].filter((cle) => !cles.has(cle));
    assert.deepEqual(manquantes, [], `clés manquantes en ${code}`);
    const superflues = [...cles].filter((cle) => !clesFr.has(cle));
    assert.deepEqual(superflues, [], `clés sans équivalent français en ${code}`);
  }
});

test("aucune référence RGx, UC-x ou Module x dans les traductions visibles", () => {
  // Les références de règles restent dans le code, les tests et les
  // commentaires, mais ne doivent jamais s'afficher à l'utilisateur.
  const motif = /(?:^|\b)RG\s?\d+|(?:^|\b)UC\s?-?\s?\d+|\bModule\s+\d+/i;
  for (const { code } of LANGUES) {
    const fautives = aplatir(DICTIONNAIRES[code]).filter((cle) => {
      const valeur = cle.split(".").reduce((objet, partie) => objet?.[partie], DICTIONNAIRES[code]);
      return typeof valeur === "string" && motif.test(valeur);
    });
    assert.deepEqual(fautives, [], `références visibles en ${code}`);
  }
});

test("les messages d'erreur API sont traduits dans toutes les langues", () => {
  const attendues = [
    "validation", "authentification", "interdit", "introuvable", "conflit",
    "nonTraitable", "tropDeRequetes", "serveur", "reseau", "inconnu",
  ];
  for (const { code } of LANGUES) {
    for (const cle of attendues) {
      const valeur = DICTIONNAIRES[code].erreurs?.[cle];
      assert.equal(typeof valeur, "string", `erreurs.${cle} absent en ${code}`);
      assert.ok(valeur.trim().length > 10, `erreurs.${cle} trop court en ${code}`);
    }
  }
});

test("chaque clé statique utilisée par l'interface existe dans les trois dictionnaires", () => {
  for (const { code } of LANGUES) {
    const cles = new Set(aplatir(DICTIONNAIRES[code]));
    const manquantes = clesStatiquesUtilisees().filter((cle) => !cles.has(cle));
    assert.deepEqual(manquantes, [], `clés utilisées mais absentes en ${code}`);
  }
});

test("le délai contractuel et la livraison souhaitée restent distincts", () => {
  for (const { code } of LANGUES) {
    const dictionnaire = DICTIONNAIRES[code];
    const delai = dictionnaire.commandes.colonnes.delai;
    const livraison = dictionnaire.commandes.colonnes.livraisonSouhaitee;
    assert.notEqual(delai, livraison, `dates confondues en ${code}`);
    assert.equal(dictionnaire.commandeDetail.metaDelai, delai);
    assert.equal(dictionnaire.commandes.form.delaiContractuel, delai);
    assert.equal(dictionnaire.commandes.form.livraisonSouhaitee, livraison);
    assert.ok(dictionnaire.commandes.form.erreurDelaiContractuel.length > 10);
  }
});

test("les erreurs de section du tableau de bord sont traduites", () => {
  const sections = ["commandes", "dossiers", "ateliers", "articles", "rentabilite", "catalogue"];
  for (const { code } of LANGUES) {
    for (const section of sections) {
      const valeur = DICTIONNAIRES[code].dashboard?.erreurs?.[section];
      assert.equal(typeof valeur, "string", `dashboard.erreurs.${section} absent en ${code}`);
      assert.ok(valeur.trim().length > 10, `dashboard.erreurs.${section} trop court en ${code}`);
    }
    const indisponible = DICTIONNAIRES[code].dashboard?.miniStatut?.indisponible;
    assert.equal(typeof indisponible, "string", `dashboard.miniStatut.indisponible absent en ${code}`);
    assert.ok(indisponible.trim().length > 3);
  }
});

test("aucune valeur de traduction vide", () => {
  for (const { code } of LANGUES) {
    const vides = aplatir(DICTIONNAIRES[code]).filter((cle) => {
      const valeur = cle.split(".").reduce((objet, partie) => objet?.[partie], DICTIONNAIRES[code]);
      return typeof valeur !== "string" || valeur.trim() === "";
    });
    assert.deepEqual(vides, [], `traductions vides en ${code}`);
  }
});
