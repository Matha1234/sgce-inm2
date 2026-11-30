# -*- coding: utf-8 -*-
"""
Generateur de documentation Word (.docx) du GCFCR-INM, SANS dependance externe.
Le document est construit comme un paquet Office Open XML (ZIP de fichiers XML)
puis ecrit dans Demonstration_Fonctionnalites_GCFCR-INM.docx.

Usage :  python _gen_doc_sgce.py   (depuis n'importe quel dossier)
"""

import os
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SORTIE = os.path.join(HERE, "Demonstration_Fonctionnalites_GCFCR-INM.docx")

# ---------------------------------------------------------------------------
# Aides XML
# ---------------------------------------------------------------------------

def esc(txt):
    return (
        str(txt)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def run(texte, gras=False, italique=False, taille=None, couleur=None):
    """Un run <w:r> avec option de mise en forme inline."""
    rpr = ""
    props = []
    if gras:
        props.append("<w:b/>")
    if italique:
        props.append("<w:i/>")
    if taille:  # demi-points : 24 = 12pt
        props.append('<w:sz w:val="%d"/>' % int(taille * 2))
    if couleur:
        props.append('<w:color w:val="%s"/>' % couleur)
    if props:
        rpr = "<w:rPr>%s</w:rPr>" % "".join(props)
    return '<w:r>%s<w:t xml:space="preserve">%s</w:t></w:r>' % (rpr, esc(texte))


def para(texte="", style=None, gras=False, align=None):
    ppr = ""
    props = []
    if style:
        props.append('<w:pStyle w:val="%s"/>' % style)
    if align:
        props.append('<w:jc w:val="%s"/>' % align)
    if props:
        ppr = "<w:pPr>%s</w:pPr>" % "".join(props)
    if texte == "":
        return "<w:p>%s</w:p>" % ppr
    r = run(texte, gras=gras)
    if style in ("Heading1", "Heading2", "Heading3", "Title", "Subtitle"):
        # le style porte deja le gras ; on laisse run nu
        r = run(texte)
    return "<w:p>%s%s</w:p>" % (ppr, r)


def rich(paragraphes):
    """paragraphes : liste de tuples (texte, gras, italique, taille, couleur)."""
    corps = "".join(run(*p) for p in paragraphes)
    return "<w:p>%s</w:p>" % corps


def heading(texte, niveau=1):
    return para(texte, style="Heading%d" % niveau)


def p_wide(texte):
    return para(texte)


def bullets(items):
    out = []
    for it in items:
        out.append(
            '<w:p><w:pPr><w:pStyle w:val="ListBullet"/></w:pPr>%s</w:p>' % run(it)
        )
    return "".join(out)


def table(entetes, lignes, largeurs=None):
    """
    entetes : liste de titres de colonnes.
    lignes  : liste de listes de cellules (chaines).
    largeurs : liste de pourcent (optionnelle) -> convertie en twentieths (dxa)
               sur une base utile de 9360 (page A4 paysage-ish portrait).
    """
    base = 9360
    ncol = len(entetes)
    if not largeurs:
        largeurs = [100 // ncol] * ncol
    largeurs = [int(base * w / 100) for w in largeurs]

    bord = (
        "<w:tblBorders>"
        '<w:top w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>'
        '<w:left w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>'
        '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>'
        '<w:right w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>'
        '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>'
        '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>'
        "</w:tblBorders>"
    )
    tblpr = (
        "<w:tblPr>"
        '<w:tblStyle w:val="TableGrid"/>'
        '<w:tblW w:w="%d" w:type="dxa"/>'
        "%s"
        '<w:tblLayout w:type="fixed"/>'
        "</w:tblPr>" % (base, bord)
    )
    grid = "<w:tblGrid>%s</w:tblGrid>" % "".join(
        '<w:gridCol w:w="%d"/>' % w for w in largeurs
    )

    def cellule(txt, fond=None, gras=False):
        tcpr = '<w:tcPr><w:tcW w:w="%d" w:type="dxa"/>' % 0
        if fond:
            tcpr += '<w:shd w:val="clear" w:color="auto" w:fill="%s"/>' % fond
        tcpr += "</w:tcPr>"
        ppr = '<w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr>'
        return "<w:tc>%s<w:p>%s%s</w:p></w:tc>" % (tcpr, ppr, run(txt, gras=gras))

    lignes_xml = []
    # ligne d'en-tete
    hd = "<w:tr>"
    hd += '<w:trPr><w:tblHeader/></w:trPr>'
    for i, e in enumerate(entetes):
        # reinitialise largeur via tcpr special
        tcpr = '<w:tcPr><w:tcW w:w="%d" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="1F4E79"/></w:tcPr>' % largeurs[i]
        ppr = '<w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr>'
        rpr = '<w:rPr><w:b/><w:color w:val="FFFFFF"/><w:sz w:val="20"/></w:rPr>'
        hd += "<w:tc>%s<w:p>%s<w:r>%s<w:t xml:space=\"preserve\">%s</w:t></w:r></w:p></w:tc>" % (
            tcpr, ppr, rpr, esc(e),
        )
    hd += "</w:tr>"
    lignes_xml.append(hd)

    for lg in lignes:
        tr = "<w:tr>"
        for i, val in enumerate(lg):
            tr += cellule(val, fond=None, gras=False)
        tr += "</w:tr>"
        lignes_xml.append(tr)

    return "<w:tbl>%s%s%s</w:tbl><w:p/>" % (tblpr, grid, "".join(lignes_xml))


def champ_table(champs):
    """champs : liste de tuples (Nom champ, Type, Oblig., Description, Exemple)."""
    return table(
        ["Champ", "Type", "Oblig.", "Description / règle", "Exemple à remplir"],
        [list(c) for c in champs],
        largeurs=[20, 13, 8, 39, 20],
    )


# ---------------------------------------------------------------------------
# Assemblage du corps du document
# ---------------------------------------------------------------------------

CORPS = []


def add(xml):
    CORPS.append(xml)


# --- Page de titre ---
add(para("GCFCR-INM", style="Title", align="center"))
add(para("Gestion des Coûts, de la Fabrication et du Contrôle du Prix de Revient pour l’Imprimerie Nationale", style="Subtitle", align="center"))
add(para("Imprimerie Nationale de Madagascar", align="center"))
add(para(""))
add(para("Démonstration complète des fonctionnalités, formulaires et entités", style="Heading1", align="center"))
add(para("Guide de référence — explications détaillées, exemples remplis et placement de toutes les entités", align="center"))
add(para(""))
add(rich([("Version du document : ", True, False, None, None), ("Novembre 2026", False, True, None, None)]))
add(rich([("Périmètre : ", True, False, None, None), ("toutes les fonctionnalités livrées (Modules 1 à 12)", False, False, None, None)]))
add(para("Comment lire ce document", style="Heading2"))
add(para("Chaque section présente un domaine fonctionnel par ordre de priorité. Pour chaque écran, "
         "vous trouverez : le rôle autorisé, l'utilité métier, la liste des entités (tables) concernées "
         "avec leurs champs et relations, puis un ou plusieurs formulaires accompagnés d'exemples concrets "
         "à reproduire. Les libellés correspondent à l'interface française de l'application."))
add(table(
    ["Niveau de priorité", "Signification", "Domaines"],
    [
        ["P1 — Cœur métier", "Cycle complet de la demande à la facture", "Catalogue, Organismes/Clients, Commandes, Devis, Contrôle, Facturation"],
        ["P2 — Suivi opérationnel", "Réalisation et moyens", "Dossiers de fabrication, Étapes/Exécutions, Stock"],
        ["P3 — Transverse", "Accès et collaboration", "Authentification, Utilisateurs, Messagerie, Notifications, Tableau de bord, IA, Paramètres"],
    ],
    largeurs=[22, 33, 45],
))
add(para(""))

# ===============================================================
# SECTION A — Rôles, navigation et périmètre
# ===============================================================
add(heading("A. Rôles, navigation et périmètre par rôle", 1))
add(para("Quatre rôles exclusifs existent (RG14 : un utilisateur = un seul rôle). "
         "La navigation latérale affiche uniquement les écrans autorisés au rôle connecté."))
add(table(
    ["Rôle", "Couleur", "Écrans accessibles"],
    [
        ["Administrateur", "#6A1B9A", "Tout, plus : Utilisateurs, Catalogue (référentiel), Paramètres"],
        ["Agent SDO", "#1565C0", "Tableau de bord, Commandes, Clients, Devis, Estimations, Factures, Rentabilité, Dossiers, Messagerie"],
        ["Chef d'atelier", "#EF6C00", "Tableau de bord, Dossiers de fabrication, Messagerie"],
        ["Magasinier", "#2E7D32", "Tableau de bord, Stock, Messagerie"],
    ],
    largeurs=[22, 12, 66],
))
add(para("Routes de l'application", style="Heading2"))
add(table(
    ["Route", "Écran", "Rôle minimum"],
    [
        ["/login", "Connexion", "Public"],
        ["/reinitialiser-mot-de-passe", "Réinitialisation du mot de passe", "Public"],
        ["/", "Tableau de bord", "Toute personne connectée"],
        ["/commandes", "Liste des commandes + nouvelle commande", "Agent SDO"],
        ["/clients", "Organismes clients et leurs clients (2 niveaux)", "Agent SDO"],
        ["/devis", "Liste des devis", "Agent SDO"],
        ["/devis/:id", "Détail / chiffrage d'un devis", "Agent SDO"],
        ["/estimations", "Estimations IA des coûts", "Agent SDO"],
        ["/factures", "Facturation et encaissements", "Agent SDO"],
        ["/rentabilite", "Contrôle du prix de revient", "Agent SDO"],
        ["/dossiers", "Dossiers de fabrication", "Chef d'atelier / Agent SDO"],
        ["/stock", "Gestion du stock", "Magasinier"],
        ["/catalogue", "Référentiel produits", "Administrateur"],
        ["/utilisateurs", "Comptes utilisateurs", "Administrateur"],
        ["/messagerie", "Messagerie interne", "Toute personne connectée"],
        ["/parametres", "Paramètres", "Administrateur"],
    ],
    largeurs=[30, 42, 28],
))
add(para(""))

# ===============================================================
# SECTION B — Référentiel & Catalogue (P1)
# ===============================================================
add(heading("B. Référentiel & Catalogue — priorité P1", 1))
add(para("Le catalogue remplace la ressaisie libre de la structure de coût à chaque commande. "
         "Un produit est décomposé en composants numérotés, chacun porteur de sa nomenclature "
         "(matières premières) et de sa gamme (opérations). Un devis instancie ensuite ce catalogue "
         "pour une quantité donnée (RG25 à RG27). Écran réservé à l'Administrateur (/catalogue)."))

add(heading("B.1 Famille de produits", 2))
add(para("Regroupe les produits partageant le même mode de calcul de coût (RG25). Table : familles_produits."))
add(champ_table([
    ["nom", "Choix (unique)", "Oui", "Feuille volante, Brochure, Magazine/Livre/Agenda, Carnet de factures/Registre", "Feuille volante"],
    ["structure_type", "Texte", "Non", "Description libre du mode de décomposition attendu", "Couverture + corps + dos"],
]))

add(heading("B.2 Produit du catalogue", 2))
add(para("Élément du catalogue instancié par un devis pour une quantité (RG27). Porte la fourchette "
         "de marge RG36. Table : produits_catalogue."))
add(champ_table([
    ["famille", "FK FamilleProduit (PROTECT)", "Oui", "Famille de rattachement", "Brochure"],
    ["reference", "Texte", "Non", "Référence interne optionnelle", "BR-2024-001"],
    ["nom", "Texte (80)", "Oui", "Nom du produit", "Brochure institutionnelle 16 pages"],
    ["description", "Zone de texte", "Non", "Description libre", "Brochure A4 recto/verso, piqûre à cheval"],
    ["actif", "Booléen", "Oui", "Un produit désactivé n'apparaît plus dans le devis", "Vrai"],
    ["marge_min", "Décimal %", "Oui", "Marge minimale acceptable (RG36), < 100 %", "10,00"],
    ["marge_max", "Décimal %", "Oui", "Marge maximale acceptable (RG36), ≥ marge_min", "30,00"],
]))

add(heading("B.3 Composant d'un produit", 2))
add(para("Décomposition numérotée d'un produit (RG26). Table : composants_produit."))
add(champ_table([
    ["produit", "FK Produit (CASCADE)", "Oui", "Produit parent", "Brochure institutionnelle 16 pages"],
    ["ordre", "Entier (1..N)", "Oui", "Rang du composant", "1"],
    ["designation", "Texte (60)", "Oui", "Nom du composant", "Couverture"],
]))

add(heading("B.4 Poste de charge", 2))
add(para("Poste de production référencé par une ligne d'opération ; son coût horaire sert au calcul "
         "(RG31). Table : postes_de_charge."))
add(champ_table([
    ["nom", "Texte (60)", "Oui", "Désignation du poste", "Machine offset 4 couleurs"],
    ["type_poste", "Choix", "Oui", "MACHINE (amortissement + électricité) ou MANUEL (main-d'œuvre)", "Machine"],
    ["cout_horaire", "Décimal (10,2)", "Oui", "Coût horaire en ariary", "45 000,00"],
]))

add(heading("B.5 Ligne de matière première (nomenclature)", 2))
add(para("Ligne de nomenclature d'un composant (RG26/RG27). Qualifiée charge fixe ou variable (RG29). "
         "Table : lignes_matiere_premiere_composant."))
add(champ_table([
    ["composant", "FK Composant (CASCADE)", "Oui", "Composant parent", "Couverture (ordre 1)"],
    ["article", "FK Article (PROTECT)", "Oui", "Matière référencée", "papier offset 80g"],
    ["quantite_unitaire", "Décimal (10,3)", "Oui", "Quantité par exemplaire (ou par lot si fixe)", "0,025"],
    ["type_charge", "Choix", "Oui", "FIXE (amortie) ou VARIABLE (proportionnelle)", "Variable"],
    ["formule_calcul", "Texte", "Non", "Cas non linéaires — saisi mais volontairement non appliqué (Q8)", "—"],
]))

add(heading("B.6 Ligne d'opération (gamme)", 2))
add(para("Ligne de gamme d'un composant (RG26/RG27), temps en minutes. Table : lignes_operation_composant."))
add(champ_table([
    ["composant", "FK Composant (CASCADE)", "Oui", "Composant parent", "Couverture (ordre 1)"],
    ["poste", "FK PosteDeCharge (PROTECT)", "Oui", "Poste d'exécution", "Machine offset 4 couleurs"],
    ["libelle", "Texte (60)", "Oui", "Nom de l'opération", "Impression recto/verso"],
    ["temps_unitaire", "Décimal (8,2)", "Oui", "Temps par exemplaire (ou par lot si fixe), minutes", "0,50"],
    ["type_charge", "Choix", "Oui", "FIXE (calage) ou VARIABLE (par exemplaire)", "Fixe"],
]))

add(heading("B.7 Article de stock / matière", 2))
add(para("Matière première ou fourniture, désignation générique unique (RG27/RG32). "
         "Table : articles (app. commandes)."))
add(champ_table([
    ["designation", "Texte (unique)", "Oui", "Désignation générique unique", "papier offset 80g"],
    ["emplacement_stock", "Texte", "Non", "Emplacement au magasin (RG32)", "Allée B - travée 3"],
    ["classe_comptable", "Choix", "Oui", "Classe 2 (immobilisation) ou Classe 6 (charge)", "Classe 6 - Charge / matière première"],
    ["type_papier", "Choix", "Non", "Offset / Dossier / Autocopiant / Non applicable", "Offset"],
    ["type_encre", "Texte", "Non", "Précision encre", "Noire CMJN"],
    ["type_film", "Texte", "Non", "Précision film", "—"],
    ["unite", "Texte", "Oui", "Unité de mesure", "kg"],
    ["cout_unitaire", "Décimal (12,2)", "Oui", "Coût unitaire (moteur de calcul)", "12 500,00"],
    ["quantite_stock", "Décimal", "Oui", "Quantité en stock", "450,00"],
    ["quantite_reservee", "Décimal", "Oui", "Réservée aux dossiers, non sortie", "60,00"],
    ["seuil_securite", "Décimal", "Oui", "Seuil d'alerte", "50,00"],
]))

add(heading("B.8 Exemple de remplissage complet d'un produit catalogue", 2))
add(para("Objectif : rendre chiffrable une « Brochure institutionnelle 16 pages » pour 2 000 exemplaires."))
add(bullets([
    "Famille : « Brochure » (structure_type : « Couverture + corps + dos »).",
    "Produit : nom « Brochure institutionnelle 16 pages », référence BR-2024-001, marge_min 10, marge_max 30, actif.",
    "Composant 1 « Couverture » : matière papier dossier 250g (0,005 kg/ex., variable) ; opération impression offset recto (0,4 min/ex., variable) + calage machine (20 min, fixe).",
    "Composant 2 « Corps » : matière papier offset 80g (0,025 kg/ex., variable) ; opération impression recto/verso (0,5 min/ex., variable).",
    "Postes : « Machine offset 4 couleurs » (Machine, 45 000 Ar/h), « Plieuse » (Machine, 30 000 Ar/h).",
    "Articles : « papier offset 80g » (kg, 12 500 Ar), « papier dossier 250g » (kg, 18 000 Ar).",
]))
add(para("Une fois le produit enregistré, le devis qui l'instancie à 2 000 ex. calcule automatiquement "
         "le prix de revient par composant (charges variables × quantité + charges fixes amorties sur 2 000)."))
add(para(""))

# ===============================================================
# SECTION C — Organismes clients & Clients (P1, Modules 10/12)
# ===============================================================
add(heading("C. Organismes clients & Clients (2 niveaux) — priorité P1", 1))
add(para("Deux niveaux distincts : l'organisme (institution qui passe commande, RG1) et le client "
         "rattaché (service/direction/personne agissant pour le compte de cet organisme). Écran /clients, "
         "réservé à l'Agent SDO. Le dédoublonnage du NIF/STAT est scopé à l'organisme (Module 12)."))

add(heading("C.1 Organisme client", 2))
add(para("Table : organismes_clients. NIF/STAT unique quand renseigné (Module 10), normalisé avant stockage."))
add(champ_table([
    ["nom", "Texte (100)", "Oui", "Raison sociale de l'organisme", "Ministère de la Communication"],
    ["type", "Choix", "Oui", "Ministère / Collectivité / Établissement public / Particulier", "Ministère"],
    ["nif_stat", "Texte (30)", "Non", "Identifiant fiscal/statistique, unique s'il est renseigné", "001 234 567"],
    ["adresse", "Texte", "Non", "Adresse", "Lot IIMA, Antananarivo"],
    ["telephone", "Texte", "Non", "Téléphone", "+261 20 22 000 00"],
    ["email", "Email", "Non", "Courriel", "contact@com.gov.mg"],
    ["contact_principal", "Texte", "Non", "Nom du contact principal", "M. Rakoto"],
]))

add(heading("C.2 Client rattaché à un organisme", 2))
add(para("Table : clients. Un client appartient toujours à un organisme (FK PROTECT). "
         "NIF/STAT unique à l'intérieur d'un même organisme (garanti par le serializer sur Oracle)."))
add(champ_table([
    ["organisme", "FK OrganismeClient (PROTECT)", "Oui", "Organisme de rattachement — obligatoire", "Ministère de la Communication"],
    ["nom", "Texte (100)", "Oui", "Nom / raison sociale du client", "Direction de la Publication Officielle"],
    ["nif_stat", "Texte (30)", "Non", "Identifiant propre au client", "001 234 567"],
    ["adresse", "Texte", "Non", "Adresse", "—"],
    ["telephone", "Texte", "Non", "Téléphone", "+261 20 22 111 22"],
    ["email", "Email", "Non", "Courriel", "dp@com.gov.mg"],
    ["contact_responsable", "Texte", "Non", "Personne responsable", "Mme Rasoa"],
]))
add(para("Exemple de remplissage", style="Heading3"))
add(bullets([
    "Créer d'abord l'organisme « Ministère de la Communication », type Ministère, NIF 001 234 567.",
    "Puis, dans sa fiche, ajouter un client : « Direction de la Publication Officielle », contact responsable Mme Rasoa.",
    "Dans la vue générale Clients, le bouton « Ajouter un client » impose de choisir l'organisme de rattachement "
    "via l'Autocomplete (sélection OU frappe directe du nom).",
    "Règle : un NIF identique dans un autre organisme n'est PAS un doublon ; dans le même organisme il est refusé (400).",
]))
add(para(""))

# ===============================================================
# SECTION D — Commandes (P1)
# ===============================================================
add(heading("D. Commandes — priorité P1", 1))
add(para("Une commande est passée par un organisme (RG1) ; le délai contractuel est obligatoire pour "
         "une commande étatique soumise à marché public (RG19). Écran /commandes, bouton « Nouvelle "
         "commande » (modale). Table : commandes. Le numéro est auto-généré : CMD-AAAA-0001."))

add(heading("D.1 Entité Commande", 2))
add(champ_table([
    ["numero", "Texte (unique)", "Auto", "Généré CMD-{année}-{compteur}", "CMD-2026-0007"],
    ["statut", "Choix", "Oui", "En attente / Devis en cours / Validée / En production / Livrée / Annulée", "En attente"],
    ["nature", "Choix", "Oui", "Sur confection (devis au cas par cas) ou Standardisée (prix fixe) — RG21", "Standardisée"],
    ["type_document", "Choix", "Oui", "Journal officiel / Bulletin d'annonces / Formulaire admin / Cachet / Fiduciaire / Autre", "Journal officiel"],
    ["quantite", "Entier", "Oui", "Nombre d'exemplaires", "2000"],
    ["atelier", "Choix", "Oui", "SPA (Service de Production A) ou SPB", "SPA"],
    ["delai_contractuel", "Date", "Condition", "Obligatoire si organisme ≠ Particulier (RG19)", "2026-12-31"],
    ["date_livraison_souhaitee", "Date", "Non", "Souhait du client, libre (distincte du délai)", "2026-12-15"],
    ["organisme", "FK OrganismeClient (PROTECT)", "Oui", "Organisme de la commande", "Ministère de la Communication"],
    ["client", "FK Client (PROTECT, nullable)", "Non", "Client nommément désigné au sein de l'organisme (Module 12)", "Direction de la Publication Officielle"],
    ["est_fictif", "Booléen", "Oui", "Commande générée pour entraîner le modèle IA", "Faux"],
    ["cree_par", "FK Utilisateur", "Auto", "Auteur de la saisie (côté serveur)", "agent.sdo"],
]))

add(heading("D.2 Formulaire « Nouvelle commande » (modale)", 2))
add(para("Le formulaire est organisé en trois cartes numérotées, dans l'ordre de saisie :"))
add(table(
    ["Section", "Contenu", "Comportement de saisie"],
    [
        ["① Organisme client", "Sélection de l'organisme + fiche récapitulative", "Autocomplete : on sélectionne dans la liste OU on tape directement le nom (recherche nom/NIF/tél/email/contact). Ajout d'un nouvel organisme en ligne possible."],
        ["② Client de l'organisme", "Sélection du client rattaché", "Autocomplete scopé à l'organisme choisi ; désactivé tant qu'aucun organisme n'est choisi ; ajout d'un nouveau client en ligne."],
        ["③ Détails de la commande", "Nature, type de document, quantité, atelier, délais", "Champs simples + date."],
    ],
    largeurs=[22, 33, 45],
))
add(para("Les deux listes s'affichent instantanément (mise en cache des listes côté mémoire) ; la fiche "
         "récapitulative de l'organisme et du client retenus est présentée sous forme de grille ordonnée "
         "(libellé au-dessus de la valeur) pour éviter toute confusion avec un homonyme."))
add(para("Exemple de remplissage complet", style="Heading3"))
add(champ_table([
    ["① Organisme", "Autocomplete", "Oui", "Frapper « Min… » puis sélectionner", "Ministère de la Communication"],
    ["② Client", "Autocomplete", "Non", "Client dans l'organisme (ou vide)", "Direction de la Publication Officielle"],
    ["Nature", "Choix", "Oui", "Standardisée", "Standardisée (prix fixe)"],
    ["Type de document", "Choix", "Oui", "Journal officiel", "Journal officiel"],
    ["Quantité", "Nombre", "Oui", "≥ 1", "2000"],
    ["Atelier", "Choix", "Oui", "SPA / SPB", "SPA — Service de Production A"],
    ["Délai contractuel", "Date", "Oui (état)", "Requis hors particulier (RG19)", "31/12/2026"],
    ["Livraison souhaitée", "Date", "Non", "Souhait client", "15/12/2026"],
]))
add(para(""))

# ===============================================================
# SECTION E — Devis & chiffrage (P1)
# ===============================================================
add(heading("E. Devis & chiffrage — priorité P1", 1))
add(para("Un devis est lié à une commande (RG3) ; seul un Agent SDO peut le valider (RG16). Pour un "
         "marché public pluriannuel à prix fixe (jusqu'à 5 ans), le taux d'inflation projeté doit être "
         "renseigné avant validation (RG22). Le devis instancie un produit du catalogue (RG27) ou, à "
         "défaut, saisit manuellement un prix de revient."))

add(heading("E.1 Entité Devis", 2))
add(para("Table : devis."))
add(champ_table([
    ["commande", "OneToOne Commande (CASCADE)", "Oui", "Commande chiffrée", "CMD-2026-0007"],
    ["produit_catalogue", "FK Produit (PROTECT, nullable)", "Non", "Produit instancié ; vide = devis hors catalogue", "Brochure institutionnelle 16 pages"],
    ["prix_revient", "Décimal (12,2)", "Oui", "Somme des coûts (calculée si catalogue)", "1 250 000,00"],
    ["prix_vente", "Décimal (12,2)", "Oui", "Borné par la marge RG36 à la validation", "1 562 500,00"],
    ["duree_production", "Entier", "Oui", "Jours estimés", "7"],
    ["valide", "Booléen", "Auto", "Passage à Vrai par Agent SDO (RG16)", "Faux → Vrai"],
    ["pluriannuel", "Booléen", "Non", "Marché à prix fixe sur plusieurs années (RG22)", "Vrai"],
    ["duree_contrat_annees", "Entier (≤ 5)", "Condition", "Requis si pluriannuel", "3"],
    ["taux_inflation_projete", "Décimal %", "Condition", "Requis si pluriannuel (RG22)", "6,50"],
]))

add(heading("E.2 Options de devis (RG33)", 2))
add(para("Personnalisations sur-mesure ajoutant un surcoût matière/opération. Table : options_devis."))
add(champ_table([
    ["devis", "FK Devis (CASCADE)", "Oui", "Devis parent", "Devis de CMD-2026-0007"],
    ["libelle", "Texte (100)", "Oui", "Nom de l'option", "Pelliculage mat couverture"],
    ["description", "Zone de texte", "Non", "Détail", "Pelliculage anti-reflet"],
    ["surcout_matiere", "Décimal (12,2)", "Non", "Surcoût matière", "85 000,00"],
    ["surcout_operation", "Décimal (12,2)", "Non", "Surcoût opération", "40 000,00"],
]))

add(heading("E.3 Lignes de devis (RG27/RG28/RG39)", 2))
add(para("Chiffrage prévisionnel par composant, support de la comparaison au contrôle à la clôture. "
         "Table : lignes_devis (une par composant, unique devis+composant)."))
add(champ_table([
    ["devis", "FK Devis (CASCADE)", "Oui", "Devis parent", "Devis de CMD-2026-0007"],
    ["composant", "FK Composant (PROTECT)", "Oui", "Composant chiffré", "Couverture (ordre 1)"],
    ["cout_matiere_estime", "Décimal", "Oui", "Coût matières prévisionnel", "160 000,00"],
    ["cout_operation_estime", "Décimal", "Oui", "Coût opérations prévisionnel", "95 000,00"],
    ["part_fixe_amortie", "Décimal", "Oui", "Charges fixes amorties (RG29)", "20 000,00"],
    ["part_variable", "Décimal", "Oui", "Charges variables (RG29)", "235 000,00"],
    ["remarque", "Texte", "Non", "Prévaut sur le catalogue (RG30)", "Dos carré collé demandé"],
]))
add(para("Détails matière (lignes_matiere_devis) : article, quantité estimée, unité, coût estimé. "
         "Détails opération (lignes_operation_devis) : poste, ordre d'exécution, temps estimé (min), "
         "coût estimé. Ils sont initialisés par copie du catalogue puis ajustables via les options."))
add(para("Exemple de validation d'un devis", style="Heading3"))
add(bullets([
    "Le devis instancié calcule un prix de revient de 1 250 000 Ar (catalogue + options).",
    "Marge cible du produit : min 10 % / max 30 % (RG36). Prix de vente proposé 1 562 500 Ar "
    "→ marge ≈ 20 % → dans la bande, validation autorisée.",
    "Si prix de vente < 10 % ou > 30 % de marge : refus en 400 tant que non corrigé.",
    "Devis pluriannuel : cocher « pluriannuel », saisir durée (≤ 5 ans) et taux d'inflation projeté avant validation.",
]))
add(para(""))

# ===============================================================
# SECTION F — Production & Dossiers de fabrication (P2)
# ===============================================================
add(heading("F. Production & Dossiers de fabrication — priorité P2", 1))
add(para("Le dossier de fabrication matérialise la réalisation d'une commande validée (RG5, RG6, RG7). "
         "Il est rattaché à un atelier, découpé en étapes de production, et chaque opération réellement "
         "exécutée fait l'objet d'une saisie de temps comparée à l'engagement du devis (RG35). "
         "Écran /dossiers (Chef d'atelier / Agent SDO)."))

add(heading("F.1 Atelier (référentiel fixe)", 2))
add(para("Table : ateliers. Référence fixe SPA et SPB."))
add(champ_table([
    ["nom", "Choix (unique)", "Oui", "SPA ou SPB", "SPA"],
    ["chef_atelier", "FK Utilisateur", "Non", "Responsable de l'atelier", "M. Rakoto (Chef d'atelier)"],
    ["capacite", "Entier", "Non", "Capacité horaire de référence", "480"],
]))

add(heading("F.2 Dossier de fabrication", 2))
add(para("Table : dossiers_fabrication. Numéro auto DOS-AAAA-0001 ; date de clôture posée automatiquement au passage à « Terminé »."))
add(champ_table([
    ["commande", "OneToOne Commande (CASCADE)", "Oui", "Commande réalisée", "CMD-2026-0007"],
    ["numero_dossier", "Texte (unique)", "Auto", "Généré DOS-{année}-{compteur}", "DOS-2026-0005"],
    ["atelier", "FK Atelier (PROTECT)", "Oui", "Atelier d'exécution (RG6)", "SPA — Service de Production A"],
    ["statut_production", "Choix", "Oui", "Créé / En cours / Terminé", "En cours"],
    ["date_cloture", "Date/heure", "Auto", "Renseignée à la clôture, retirée si réouverture", "—"],
]))

add(heading("F.3 Étape de production", 2))
add(para("Table : etapes_production. Les dates se remplissent selon le statut (RG7)."))
add(champ_table([
    ["dossier", "FK DossierFabrication (CASCADE)", "Oui", "Dossier parent", "DOS-2026-0005"],
    ["ordre", "Entier", "Oui", "Rang d'exécution", "1"],
    ["libelle", "Texte (100)", "Oui", "Nom de l'étape", "Impression"],
    ["poste", "FK PosteDeCharge (nullable)", "Non", "Poste concerné", "Machine offset 4 couleurs"],
    ["statut", "Choix", "Oui", "À faire / En cours / Terminée", "En cours"],
    ["date_debut", "Date/heure", "Auto", "Posée au passage « En cours »", "—"],
    ["date_fin", "Date/heure", "Auto", "Posée au passage « Terminée »", "—"],
]))

add(heading("F.4 Exécution d'opération (RG35/RG38, Module 7)", 2))
add(para("Table : executions_operation. Saisie du temps réel, opérateur/équipe, quantités, incidents, "
         "validation chef d'atelier. Le temps machine réel (temps_reel) reste distinct de la durée écoulée."))
add(champ_table([
    ["dossier", "FK DossierFabrication (CASCADE)", "Oui", "Dossier parent", "DOS-2026-0005"],
    ["etape", "FK EtapeProduction (nullable)", "Non", "Étape réellement exécutée (Module 7)", "Impression"],
    ["ligne_operation_devis", "FK LigneOperationDevis (nullable)", "Non", "Engagement du devis comparé (RG39)", "Op. 1 — Impression recto/verso"],
    ["poste", "FK PosteDeCharge (PROTECT)", "Oui", "Poste d'exécution", "Machine offset 4 couleurs"],
    ["operateur", "FK Utilisateur (nullable)", "Non", "Exécutant (Module 7)", "opérateur Rija"],
    ["equipe", "Texte", "Non", "Équipe à défaut d'individu", "Équipe du matin"],
    ["quantite_produite", "Décimal", "Non", "Quantité réellement produite", "2000"],
    ["quantite_rejetee", "Décimal", "Non", "Rebut (≤ quantité produite)", "35"],
    ["temps_reel", "Décimal (min)", "Oui", "Temps machine réel déclaré (RG35)", "115,00"],
    ["commentaire", "Zone de texte", "Non", "Observations", "—"],
    ["incident", "Zone de texte", "Non", "Incident éventuel", "Arrêt machine 10 min (bourrage)"],
    ["statut", "Choix", "Oui", "Planifiée / En cours / Exécutée (RG38)", "Exécutée"],
    ["valide_par", "FK Utilisateur", "Auto", "Validation Chef d'atelier (serveur)", "M. Rakoto"],
]))
add(para("Exemple de suivi d'un dossier", style="Heading3"))
add(bullets([
    "Dossier DOS-2026-0005, atelier SPA, statut « En cours ».",
    "Étape 1 « Impression » (Machine offset), Étape 2 « Pliage » (Plieuse), Étape 3 « Assemblage » (Manuel).",
    "Exécution Étape 1 : temps réel 115 min, produites 2000, rejetées 35, incident « arrêt 10 min », statut Exécutée, validée par le chef d'atelier.",
]))
add(para(""))

# ===============================================================
# SECTION G — Stock (P2)
# ===============================================================
add(heading("G. Stock — priorité P2", 1))
add(para("Gestion des matières (Articles) et de leurs mouvements. La quantité en stock est mise à jour "
         "de façon atomique à la création d'un mouvement, avec contrôle de disponibilité pour une sortie "
         "(RG8 à RG11). Écran /stock, réservé au Magasinier."))
add(heading("G.1 Mouvement de stock", 2))
add(para("Table : mouvements_stock. Le journal n'est pas modifiable/supprimable : on corrige par un "
         "mouvement inverse (ex. LIBERATION annule une RESERVATION)."))
add(champ_table([
    ["article", "FK Article (PROTECT)", "Oui", "Article mouvementé", "papier offset 80g"],
    ["dossier", "FK DossierFabrication (nullable)", "Condition", "Requis pour Réservation/Sortie/Libération", "DOS-2026-0005"],
    ["type_mouvement", "Choix", "Oui", "Entrée / Sortie / Réservation / Libération", "Réservation"],
    ["quantite", "Décimal (12,2)", "Oui", "Strictement positive", "60,00"],
    ["commentaire", "Texte", "Non", "Motif libre", "Réservation commande journal officiel"],
    ["valide_par", "FK Utilisateur", "Auto", "Agent ayant validé", "magasinier.na1"],
]))
add(para("Règles clés", style="Heading3"))
add(bullets([
    "Sortie : la quantité doit être couverte par une réservation du même dossier ; sinon refus (RG11).",
    "Une Réservation incrémente quantite_reservee (baisse le disponible) sans toucher le stock physique.",
    "Libération : rend la réservation au magasin (annulation de commande).",
    "Le disponible = quantite_stock − quantite_reservee ; une alerte s'affiche si disponible ≤ seuil_securite.",
]))
add(para("Exemple : réserver 60 kg de « papier offset 80g » pour DOS-2026-0005 (Entrée précérente : "
         "stock 450 kg, seuil 50 kg). Après réservation : disponible 390 kg. Après sortie de 55 kg à la "
         "production : stock 395 kg, réservation soldée.", style=None))
add(para(""))

# ===============================================================
# SECTION H — Contrôle du prix de revient (P1)
# ===============================================================
add(heading("H. Contrôle du prix de revient & rentabilité — priorité P1", 1))
add(para("À la clôture d'un dossier, on compare le coût réellement constaté au prix de revient estimé du "
         "devis, on calcule la marge réelle contre la marge cible et on signale les écarts significatifs "
         "(RG23, RG24, RG28). Écran /rentabilite (Agent SDO). Les résultats sont TOUJOURS calculés, jamais saisis."))
add(heading("H.1 Fiche de contrôle", 2))
add(para("Table : controles_prix_revient. Une seule fiche par dossier ET par composant (RG23/RG28)."))
add(champ_table([
    ["dossier", "FK DossierFabrication (CASCADE)", "Oui", "Dossier clôturé (statut TERMINE requis, RG23)", "DOS-2026-0005"],
    ["composant", "FK Composant (nullable)", "Non", "Composant contrôlé ; vide = comparaison globale", "Couverture (ordre 1)"],
    ["ligne_devis", "FK LigneDevis (nullable)", "Auto", "Ligne prévisionnelle comparée (déduite du composant)", "LigneDevis #42"],
    ["cout_matieres_reel", "Décimal", "Oui", "Coût matières réel (auto-rempli, surchargeable)", "168 000,00"],
    ["cout_temps_machine_reel", "Décimal", "Oui", "Coût production réel (auto-rempli, surchargeable)", "92 000,00"],
    ["marge_cible_pourcentage", "Décimal %", "Oui", "Marge cible attendue (défaut 20 %)", "20,00"],
    ["commentaire", "Texte", "Non", "Observation", "Léger dépassement matière (gaspillage)"],
    ["resultat", "Choix (calculé)", "Auto", "Sous la marge cible / Conforme / Au-dessus", "Conforme à la marge cible"],
    ["ecart_significatif", "Booléen (calculé)", "Auto", "Écart ≥ 5 points (RG24)", "Faux"],
    ["statut_controle", "Choix", "Oui", "En cours (recalculable) / Clôturé (protégé)", "Clôturé"],
]))
add(heading("H.2 Correction justifiée (journal d'audit)", 2))
add(para("Table : controle_corrections. Insertion seule ; conserve la valeur calculée ET la valeur corrigée, "
         "avec motif obligatoire et auteur serveur (Module 8, §7)."))
add(champ_table([
    ["controle", "FK ControlePrixRevient (CASCADE)", "Oui", "Fiche corrigée", "Fiche contrôle #18"],
    ["champ", "Choix", "Oui", "Coût matière réel ou Coût de production réel", "Coût matière réel"],
    ["valeur_calculee", "Décimal", "Auto", "Valeur issue du calcul automatique", "168 000,00"],
    ["valeur_corrigee", "Décimal", "Oui", "Valeur effective après correction", "150 000,00"],
    ["motif", "Texte", "Oui", "Justification obligatoire", "Retour de stock non consommé à tort"],
    ["auteur", "FK Utilisateur", "Auto", "Auteur (serveur)", "agent.sdo"],
]))
add(para(""))

# ===============================================================
# SECTION I — Facturation & Encaissements (P1)
# ===============================================================
add(heading("I. Facturation & suivi des paiements — priorité P1", 1))
add(para("Un dossier peut donner lieu à plusieurs factures (proforma puis définitive, RG12). La facture "
         "définitive n'est émise qu'après la fin de production (RG13). Écran /factures (Agent SDO)."))
add(heading("I.1 Facture", 2))
add(para("Table : factures. Numéro auto PRO-AAAA-0001 ou DEF-AAAA-0001 selon le type."))
add(champ_table([
    ["dossier", "FK DossierFabrication (PROTECT)", "Oui", "Dossier facturé", "DOS-2026-0005"],
    ["numero_facture", "Texte (unique)", "Auto", "Généré selon le type", "DEF-2026-0003"],
    ["type_facture", "Choix", "Oui", "Proforma / Définitive", "Définitive"],
    ["montant", "Décimal (12,2)", "Oui", "Montant facturé (pièce unique à ce jour)", "1 562 500,00"],
    ["statut_paiement", "Choix", "Oui", "En attente / Payée / Impayée", "En attente"],
    ["emise_par", "FK Utilisateur", "Auto", "Émetteur (serveur)", "agent.sdo"],
]))
add(heading("I.2 Constatation d'encaissement (journal)", 2))
add(para("Table : factures_encaissements. Trace chaque changement de statut de paiement ; écriture en "
         "lecture seule (une rectification passe par une nouvelle constatation motivée). Justificatif : "
         "pdf/jpg/png/webp, 5 Mo max, jamais public."))
add(champ_table([
    ["facture", "FK Facture (PROTECT)", "Oui", "Facture concernée", "DEF-2026-0003"],
    ["ancien_statut", "Choix", "Auto", "Statut avant", "En attente"],
    ["nouveau_statut", "Choix", "Oui", "Statut après", "Payée"],
    ["montant_constate", "Décimal", "Oui", "Montant constaté réglé (2 décimales max, > 0)", "1 562 500,00"],
    ["date_paiement", "Date", "Oui", "≤ jour de saisie et ≥ date facture", "20/12/2026"],
    ["reference", "Texte", "Non", "Référence de la pièce", "VIR-2026-889"],
    ["mode_paiement", "Choix", "Non", "Virement / Chèque / Espèces / Autre", "Virement bancaire"],
    ["note", "Texte", "Condition", "Motif obligatoire si IMPAYÉE", "—"],
    ["justificatif", "Fichier", "Non", "Pièce numérisée (5 Mo max)", "virement_889.pdf"],
    ["enregistre_par", "FK Utilisateur", "Auto", "Auteur (serveur)", "agent.sdo"],
]))
add(para("Exemple de suivi : émettre la proforma PRO-2026-0003 (montant 1 562 500 Ar, statut En attente) ; "
         "après production, émettre la définitive DEF-2026-0003 ; à l'encaissement, constater « Payée », "
         "virement réf. VIR-2026-889, justificatif joint. Une rectification en « Impayée » exige un motif.", style=None))
add(para(""))

# ===============================================================
# SECTION J — Estimation IA (P3)
# ===============================================================
add(heading("J. Estimation intelligente des coûts — priorité P3", 1))
add(para("Une estimation IA est associée à un devis (RG4) : elle prédit prix et durée, et signale les "
         "écarts pour alimenter à terme le contrôle de rentabilité. La méthode employée est enregistrée "
         "(RG20). Écran /estimations (Agent SDO). Table : estimations_ia."))
add(champ_table([
    ["devis", "OneToOne Devis (CASCADE)", "Oui", "Devis estimé", "Devis de CMD-2026-0007"],
    ["prix_predit", "Décimal (12,2)", "Oui", "Prix prédit par le modèle", "1 540 000,00"],
    ["duree_predite", "Entier (jours)", "Oui", "Durée de production prédite", "6"],
    ["methode", "Choix", "Oui", "XGBoost ou Heuristique (repli) (RG20)", "Heuristique"],
    ["version_modele", "Texte", "Oui", "Identifiant du modèle", "heuristique-v0"],
    ["score_confiance", "Décimal %", "Non", "Confiance de l'estimation (0-100)", "78,00"],
]))

# ===============================================================
# SECTION K — Accès, utilisateurs, messagerie, notifications (P3)
# ===============================================================
add(heading("K. Authentification & comptes — priorité P3 (connexion = P1)", 1))
add(heading("K.1 Formulaire de connexion (/login)", 2))
add(champ_table([
    ["username", "Texte", "Oui", "Identifiant de connexion", "agent.sdo"],
    ["password", "Mot de passe", "Oui", "Masqué ; jeton JWT à la réussite", "••••••••"],
]))
add(para("Après 3 tentatives échouées, un CAPTCHA s'affiche. Lien « Mot de passe oublié » → envoi d'un "
         "email de réinitialisation (valable 30 min).", style=None))
add(heading("K.2 Réinitialisation du mot de passe (/reinitialiser-mot-de-passe)", 2))
add(champ_table([
    ["email", "Email", "Oui", "Adresse du compte", "agent.sdo@inm.mg"],
    ["token", "Texte", "Oui", "Jeton reçu par email (invisible)", "—"],
    ["nouveau_mot_de_passe", "Mot de passe", "Oui", "Neuf, confirmé", "••••••••"],
]))
add(heading("K.3 Utilisateur (table : utilisateurs)", 2))
add(para("Dérivé d'AbstractUser ; rôle unique (RG14). Écran /utilisateurs (Administrateur)."))
add(champ_table([
    ["username", "Texte (unique)", "Oui", "Identifiant", "magasinier.na1"],
    ["first_name / last_name", "Texte", "Oui", "Prénom / Nom", "Nirina Rabe"],
    ["email", "Email", "Non", "Courriel", "n.rabe@inm.mg"],
    ["role", "Choix", "Oui", "Administrateur / Agent SDO / Chef d'atelier / Magasinier", "Magasinier"],
    ["telephone", "Texte", "Non", "Téléphone", "+261 34 00 000 00"],
    ["photo", "Image", "Non", "Photo de profil (media/photos_profil/)", "nirina.jpg"],
    ["is_active", "Booléen", "Oui", "Compte activé", "Vrai"],
    ["derniere_activite", "Date/heure", "Auto", "Présence « en ligne » (fenêtre 5 min)", "—"],
]))
add(heading("K.4 Message interne (table : messages_internes)", 2))
add(champ_table([
    ["expediteur", "FK Utilisateur", "Auto", "Auteur (serveur)", "agent.sdo"],
    ["destinataire", "FK Utilisateur", "Oui", "Récipiendaire", "M. Rakoto (Chef d'atelier)"],
    ["objet", "Texte (150)", "Non", "Sujet", "Livraison à avancer"],
    ["contenu", "Zone de texte", "Oui", "Corps du message", "Merci d'avancer le tirage de 1 jour."],
    ["lu", "Booléen", "Auto", "Accusé de lecture", "Faux"],
]))
add(heading("K.5 Notification système (table : notifications)", 2))
add(para("Générée automatiquement à chaque changement de statut d'un dossier/commande/étape (RG18), "
         "ainsi que pour le stock et le contrôle."))
add(champ_table([
    ["destinataire", "FK Utilisateur", "Auto", "Bénéficiaire", "chef.atelier"],
    ["categorie", "Choix", "Oui", "Commande / Dossier / Étape / Stock / Contrôle", "Dossier"],
    ["message", "Texte (255)", "Oui", "Texte de la notification", "Dossier DOS-2026-0005 clôturé"],
    ["reference_objet_id", "Entier", "Non", "Lien direct vers l'objet", "5"],
    ["lue", "Booléen", "Auto", "Lu ou non", "Faux"],
]))

# ===============================================================
# SECTION L — Paramètres & Tableau de bord
# ===============================================================
add(heading("L. Tableau de bord & paramètres — priorité P3", 1))
add(para("Tableau de bord (/) : cartes d'indicateurs selon le rôle (commandes en attente, dossiers en "
         "cours, alertes de stock, contrôles à clôturer, presence des utilisateurs), accès rapide et "
         "exports. L'écran s'adapte au rôle connecté."))
add(para("Paramètres (/parametres, Administrateur) : réglages généraux de la plateforme, profil, langue "
         "de l'interface (Français / English / Malagasy via le sélecteur de langue) et préférences."))
add(para("Langues disponibles : le dictionnaire i18n couvre trois locales (FR, EN, MG) pour l'ensemble "
         "des libellés de l'interface.", style=None))

# ===============================================================
# SECTION M — Placement global des entités
# ===============================================================
add(heading("M. Placement global des entités et relations", 1))
add(para("Vue d'ensemble de toutes les tables, leur application de rattachement et leurs relations "
         "principales (le « placement » des entités dans le modèle de données)."))
add(table(
    ["Entité (table)", "App.", "Rôle", "Relations principales"],
    [
        ["utilisateurs", "utilisateurs", "Comptes & rôles", "—"],
        ["organismes_clients", "commandes", "Organisme (niveau 1)", "1→N clients, 1→N commandes"],
        ["clients", "commandes", "Client (niveau 2)", "N→1 organisme ; 1→N commandes"],
        ["commandes", "commandes", "Commande", "N→1 organisme ; N→1 client ; 1↔1 devis ; 1↔1 dossier"],
        ["devis", "commandes", "Devis", "1↔1 commande ; N→1 produit ; 1→N options/lignes/estimation"],
        ["options_devis", "commandes", "Option", "N→1 devis"],
        ["lignes_devis", "commandes", "Ligne (composant)", "N→1 devis ; N→1 composant ; 1→N matières/ops"],
        ["lignes_matiere_devis", "commandes", "Détail matière", "N→1 ligne_devis ; N→1 article"],
        ["lignes_operation_devis", "commandes", "Détail opération", "N→1 ligne_devis ; N→1 poste"],
        ["ateliers", "commandes", "Atelier (SPA/SPB)", "1→N dossiers ; N→1 chef d'atelier"],
        ["dossiers_fabrication", "commandes", "Dossier", "1↔1 commande ; N→1 atelier ; 1→N étapes/exécutions/stocks/factures/contrôles"],
        ["etapes_production", "commandes", "Étape", "N→1 dossier ; N→1 poste"],
        ["executions_operation", "commandes", "Exécution", "N→1 dossier/étape/poste ; N→1 ligne_operation_devis"],
        ["articles", "commandes", "Matière/fourniture", "1→N mouvements ; référencé par nomenclatures & lignes"],
        ["mouvements_stock", "commandes", "Mouvement", "N→1 article ; N→1 dossier"],
        ["sequences_compteurs", "commandes", "Compteurs de numérotation", "—"],
        ["familles_produits", "catalogue", "Famille", "1→N produits"],
        ["produits_catalogue", "catalogue", "Produit", "N→1 famille ; 1→N composants ; 1→N devis"],
        ["composants_produit", "catalogue", "Composant", "N→1 produit ; 1→N lignes matière/opération"],
        ["postes_de_charge", "catalogue", "Poste", "1→N lignes opération/étapes/exécutions"],
        ["lignes_matiere_premiere_composant", "catalogue", "Nomenclature", "N→1 composant ; N→1 article"],
        ["lignes_operation_composant", "catalogue", "Gamme", "N→1 composant ; N→1 poste"],
        ["historique_valeurs_catalogue", "catalogue", "Audit prix/coûts (lecture seule)", "référence logique cible+cible_id"],
        ["controles_prix_revient", "controle", "Fiche de contrôle", "N→1 dossier/composant/ligne_devis ; 1→N corrections"],
        ["controle_corrections", "controle", "Audit corrections (lecture seule)", "N→1 contrôle"],
        ["factures", "facturation", "Facture", "N→1 dossier ; 1→N encaissements"],
        ["factures_encaissements", "facturation", "Audit paiements (lecture seule)", "N→1 facture"],
        ["estimations_ia", "ia", "Estimation", "1↔1 devis"],
        ["messages_internes", "messagerie", "Message", "N→1 expéditeur/destinataire"],
        ["notifications", "notifications", "Notification", "N→1 destinataire"],
    ],
    largeurs=[26, 13, 26, 35],
))
add(para(""))

# ===============================================================
# ANNEXE — Règles de gestion (RG)
# ===============================================================
add(heading("Annexe. Règles de gestion et traçabilité", 1))
add(table(
    ["RG", "Règle", "Écrans/entités concernés"],
    [
        ["RG1/RG2", "Organisme à l'origine de la commande", "Organismes, Commandes"],
        ["RG3/RG16", "Devis lié à une commande ; validation réservée à l'Agent SDO", "Devis"],
        ["RG5/RG6/RG7", "Dossier de fabrication, atelier, étapes", "Dossiers"],
        ["RG8–RG11", "Mouvements de stock atomiques et disponibilité", "Stock"],
        ["RG12/RG13", "Proforma puis définitive après fin de production", "Facturation"],
        ["RG14", "Un utilisateur = un seul rôle", "Utilisateurs"],
        ["RG18", "Notification à chaque changement de statut", "Notifications"],
        ["RG19", "Délai contractuel obligatoire (commande étatique)", "Commandes"],
        ["RG20", "Méthode d'estimation (XGBoost/heuristique) enregistrée", "Estimations IA"],
        ["RG21", "Nature fixée à la création, non modifiable après validation", "Commandes/Devis"],
        ["RG22", "Marché pluriannuel : durée ≤ 5 ans + inflation projetée", "Devis"],
        ["RG23/RG24/RG28", "Contrôle après clôture ; résultats calculés ; par composant", "Rentabilité"],
        ["RG25–RG27", "Familles, composants, calcul du prix de revient", "Catalogue"],
        ["RG29", "Charges fixes amorties / variables proportionnelles", "Catalogue/Devis"],
        ["RG30", "Remarque technique prévaut sur le catalogue", "Devis"],
        ["RG31", "Coût horaire des postes de charge", "Catalogue"],
        ["RG32", "Emplacement de stockage d'un article", "Stock/Articles"],
        ["RG33", "Options de devis avec surcoûts", "Devis"],
        ["RG35/RG38/RG39", "Temps réel, statuts d'exécution, comparaison au devis", "Dossiers/Exécutions"],
        ["RG36", "Fourchette de marge (min/max) du produit borne le prix de vente", "Catalogue/Devis"],
        ["RG37", "Standards de coût révisés et journalisés", "Historique catalogue"],
        ["RG14/RG4", "Rôle unique ; estimation IA liée au devis", "Utilisateurs/IA"],
    ],
    largeurs=[14, 46, 40],
))
add(para("Principes transverses appliqués partout : traçabilité côté serveur (auteur/date jamais pris du "
         "client), journaux d'audit en écriture seule (historique catalogue, corrections de contrôle, "
         "encaissements), propositions jamais forcées (dédoublonnage NIF, suggestions de nom), et "
         "validations backend faisant autorité (le frontend ne fait que signaler).", style=None))

# ---------------------------------------------------------------------------
# Écriture du paquet .docx
# ---------------------------------------------------------------------------

CONTENT_TYPES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>"""

RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"""

DOC_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>"""

STYLES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:sz w:val="52"/><w:color w:val="1F4E79"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="center"/></w:pPr><w:rPr><w:i/><w:sz w:val="28"/><w:color w:val="2E74B5"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="34"/><w:color w:val="1F4E79"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="280" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/><w:color w:val="2E74B5"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/><w:color w:val="404040"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="0"/></w:numPr><w:spacing w:before="20" w:after="20"/><w:ind w:left="360" w:hanging="260"/></w:pPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/></w:style>
</w:styles>"""

DOCUMENT = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    '<w:body>'
    + "".join(CORPS)
    + '<w:sectPr>'
    + '<w:pgSz w:w="11906" w:h="16838"/>'
    + '<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/>'
    + '</w:sectPr>'
    + '</w:body></w:document>'
)

with zipfile.ZipFile(SORTIE, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("[Content_Types].xml", CONTENT_TYPES)
    z.writestr("_rels/.rels", RELS)
    z.writestr("word/document.xml", DOCUMENT)
    z.writestr("word/_rels/document.xml.rels", DOC_RELS)
    z.writestr("word/styles.xml", STYLES)

taille = os.path.getsize(SORTIE)
print("DOCX genere : %s (%d octets)" % (SORTIE, taille))
