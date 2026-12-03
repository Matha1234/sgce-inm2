import test from "node:test";
import assert from "node:assert/strict";

import { valeursOperationDepuisCatalogue } from "./catalogue.js";

const OPERATIONS = [
  {
    libelle: "Impression intérieur",
    poste: 61,
    temps_unitaire: "45.00",
    type_charge: "VARIABLE",
  },
  {
    libelle: "Intercalaire",
    poste: 21,
    temps_unitaire: "360.00",
    type_charge: "FIXE",
  },
];

test("une opération existante préremplit poste, temps et type de charge", () => {
  assert.deepEqual(
    valeursOperationDepuisCatalogue(OPERATIONS, "Impression intérieur"),
    { poste: "61", temps_unitaire: "45.00", type_charge: "VARIABLE" }
  );
});

test("le type de charge fixe est conservé", () => {
  assert.deepEqual(
    valeursOperationDepuisCatalogue(OPERATIONS, "Intercalaire"),
    { poste: "21", temps_unitaire: "360.00", type_charge: "FIXE" }
  );
});

test("un libellé inconnu ne préremplit rien", () => {
  assert.equal(valeursOperationDepuisCatalogue(OPERATIONS, "Opération inventée"), null);
});

test("une liste absente ou vide ne préremplit rien", () => {
  assert.equal(valeursOperationDepuisCatalogue([], "Impression intérieur"), null);
  assert.equal(valeursOperationDepuisCatalogue(undefined, "Impression intérieur"), null);
});

test("le premier libellé correspondant est retenu", () => {
  const doublons = [
    { libelle: "Pliage", poste: 1, temps_unitaire: "2.00", type_charge: "VARIABLE" },
    { libelle: "Pliage", poste: 2, temps_unitaire: "3.00", type_charge: "FIXE" },
  ];
  assert.deepEqual(
    valeursOperationDepuisCatalogue(doublons, "Pliage"),
    { poste: "1", temps_unitaire: "2.00", type_charge: "VARIABLE" }
  );
});
