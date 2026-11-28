import test from "node:test";
import assert from "node:assert/strict";

import {
  ROLES,
  aLeRole,
  estAdmin,
  peutEcrireControle,
  peutGererCommercial,
  peutGererFacturation,
  peutGererProduction,
  peutGererStock,
  peutLireReference,
  peutVoirRentabilite,
  STATUTS_ANNULABLES,
} from "./permissions.js";

const profils = Object.values(ROLES).map((role) => ({ role }));

test("un profil absent ou sans rôle est refusé", () => {
  for (const profil of [null, undefined, {}, { role: "" }, { role: "INCONNU" }]) {
    assert.equal(aLeRole(profil, [ROLES.AGENT_SDO]), false);
    assert.equal(estAdmin(profil), false);
  }
});

test("l'administrateur hérite des capacités métier", () => {
  const admin = { role: ROLES.ADMIN };
  assert.equal(aLeRole(admin, [ROLES.MAGASINIER]), true);
  assert.equal(peutGererCommercial(admin), true);
  assert.equal(peutGererProduction(admin), true);
  assert.equal(peutEcrireControle(admin), true);
  assert.equal(peutGererStock(admin), true);
  assert.equal(peutGererFacturation(admin), true);
  assert.equal(peutVoirRentabilite(admin), true);
});

test("les capacités de lecture et d'écriture restent distinctes", () => {
  assert.equal(peutGererCommercial({ role: ROLES.AGENT_SDO }), true);
  assert.equal(peutGererProduction({ role: ROLES.AGENT_SDO }), false);
  assert.equal(peutEcrireControle({ role: ROLES.AGENT_SDO }), false);
  assert.equal(peutVoirRentabilite({ role: ROLES.AGENT_SDO }), true);

  assert.equal(peutGererProduction({ role: ROLES.CHEF_ATELIER }), true);
  assert.equal(peutEcrireControle({ role: ROLES.CHEF_ATELIER }), true);
  assert.equal(peutGererCommercial({ role: ROLES.CHEF_ATELIER }), false);
  assert.equal(peutVoirRentabilite({ role: ROLES.CHEF_ATELIER }), true);

  assert.equal(peutGererStock({ role: ROLES.MAGASINIER }), true);
  assert.equal(peutGererFacturation({ role: ROLES.MAGASINIER }), false);
  assert.equal(peutVoirRentabilite({ role: ROLES.MAGASINIER }), false);
});

test("les références sont lisibles par tous les rôles authentifiés", () => {
  for (const profil of profils) {
    assert.equal(peutLireReference(profil), true, `${profil.role} doit pouvoir lire les références`);
  }
  for (const profil of [null, undefined, {}, { role: "" }, { role: "INCONNU" }]) {
    assert.equal(peutLireReference(profil), false);
  }
});

test("l'annulation reste limitée aux statuts autorisés par le service backend", () => {
  assert.deepEqual(STATUTS_ANNULABLES, ["EN_ATTENTE", "DEVIS", "VALIDEE"]);
  assert.equal(Object.isFrozen(STATUTS_ANNULABLES), true);
  for (const statut of ["EN_PRODUCTION", "LIVREE", "ANNULEE"]) {
    assert.equal(STATUTS_ANNULABLES.includes(statut), false);
  }
});

test("chaque rôle ne reçoit que ses écritures métier", () => {
  const capacites = [
    ["commercial", peutGererCommercial, ROLES.AGENT_SDO],
    ["production", peutGererProduction, ROLES.CHEF_ATELIER],
    ["contrôle", peutEcrireControle, ROLES.CHEF_ATELIER],
    ["stock", peutGererStock, ROLES.MAGASINIER],
    ["facturation", peutGererFacturation, ROLES.AGENT_SDO],
  ];

  for (const profil of profils) {
    for (const [, capacite, roleAutorise] of capacites) {
      assert.equal(
        capacite(profil),
        profil.role === ROLES.ADMIN || profil.role === roleAutorise,
        `${profil.role} ne doit pas obtenir une écriture non prévue`
      );
    }
  }
});
