"""
Historisation des prix et des couts du catalogue (module 3).

Point d'entree UNIQUE de l'ecriture du journal ModificationValeurCatalogue.
Les vues (API) et l'admin lui deleguent chaque enregistrement, ce qui garantit
que :

- aucune entree n'est cree quand la valeur ne change pas reellement (la
  comparaison passe par Decimal, donc « 300 » et « 300.00 » sont la meme
  valeur) ;
- l'auteur, la date, l'unite et la devise viennent du backend : le frontend
  ne peut pas les imposer (les champs du journal ne sont jamais pris du
  payload) ;
- la justification reste facultative et n'est jamais inventee.

Le service ne connait que des valeurs duck-typées (objet en mémoire, relevé de
avant-valeurs) : il n'importe pas les modèles de l'application commandes, pour
eviter tout cycle d'import entre les deux applications.
"""

from decimal import Decimal, InvalidOperation

from .models import ModificationValeurCatalogue

# Source de la valeur reconstruite par valeur_en_vigueur() (module 8) :
# permet a l'appelant de distinguer une valeur historiquement etablie
# ("historique"/"anterieure") d'une simple valeur courante reprise faute de
# couverture du journal ("courante"), et d'une valeur reellement introuvable
# ("absente") — sans jamais la remplacer par 0.
SOURCE_HISTORIQUE = "historique"
SOURCE_ANTERIEURE = "anterieure"
SOURCE_COURANTE = "courante"
SOURCE_ABSENTE = "absente"

# Le projet est mono-devise : aucun tableau de devises n'existe en base et
# l'interface rend tous les montants en ariary (« Ar »). La valeur est donc
# enregistree telle quelle, sans conversion ni inventaire.
DEVISE = "Ar"

# Reprise de la longueur du champ `justification` du modele : une justification
# plus longue est tronquee plutot que de faire echouer la modification.
LONGUEUR_JUSTIFICATION = 255

# Champs dont la valeur courante est journalisee : {cible: attribut de l'objet}.
# Un seul dictionnaire par famille d'objets ; relever_valeurs() et historiser()
# ignorent silencieusement les attributs absents de l'objet qui leur est confié.
_SUIVI = (
    {
        ModificationValeurCatalogue.Cible.ARTICLE_COUT_UNITAIRE: "cout_unitaire",
    },
    {
        ModificationValeurCatalogue.Cible.POSTE_COUT_HORAIRE: "cout_horaire",
    },
    {
        ModificationValeurCatalogue.Cible.PRODUIT_MARGE_MIN: "marge_min",
        ModificationValeurCatalogue.Cible.PRODUIT_MARGE_MAX: "marge_max",
    },
)

# Unite et devise attachees a chaque cible. Le cout d'un article se mesure dans
# l'unite de l'article (kg, ramette, litre...) ; le cout d'un poste est horaire
# (le moteur de calcul divise les minutes par 60, RG27) ; les marges sont des
# pourcentages, sans devise.
_UNITES = {
    ModificationValeurCatalogue.Cible.ARTICLE_COUT_UNITAIRE: ("unite", DEVISE),
    ModificationValeurCatalogue.Cible.POSTE_COUT_HORAIRE: ("heure", DEVISE),
    ModificationValeurCatalogue.Cible.PRODUIT_MARGE_MIN: ("%", ""),
    ModificationValeurCatalogue.Cible.PRODUIT_MARGE_MAX: ("%", ""),
}


def _normaliser(valeur):
    """Valeur exploitable pour la comparaison avant/apres (None si vide)."""
    if valeur is None or valeur == "":
        return None
    try:
        return Decimal(str(valeur))
    except InvalidOperation:
        # Valeur non numerique (ne devrait pas arriver pour les champs suivis) :
        # on compare telles quelles, sans bloquer l'ecriture de la valeur courante.
        return str(valeur)


def _formater(valeur):
    """Representation stockee dans le journal : 2 decimales, vide si absente."""
    normalisee = _normaliser(valeur)
    if normalisee is None:
        return ""
    if isinstance(normalisee, Decimal):
        return str(normalisee.quantize(Decimal("0.01")))
    return str(normalisee)


def relever_valeurs(objet):
    """
    Copie des valeurs suivies de `objet`, a relever AVANT la sauvegarde.

    Un ModelSerializer mute l'instance passee en guise d'`instance` lors de
    `save()` : sans releve prealable, la comparaison se ferait entre la valeur
    deja ecrasee et elle-meme, et aucune entree ne serait jamais ecrite.
    """
    releve = {}
    for suivi in _SUIVI:
        for cible, attribut in suivi.items():
            if hasattr(objet, attribut):
                releve[cible] = getattr(objet, attribut)
    return releve


def justification_de(requete):
    """
    Justification facultative transatee par l'appelant.

    Le champ n'existe pas sur les modeles Article / PosteDeCharge / Produit :
    il est lu ici, puis copie dans les seules lignes du journal. Il n'est
    jamais devine ni complete par le serveur.
    """
    donnees = getattr(requete, "data", None)
    if donnees is None:
        return ""
    try:
        return str(donnees.get("justification") or "").strip()
    except AttributeError:
        return ""


def _ecrire(*, cible, objet, valeur_avant, valeur_apres, utilisateur, justification):
    unite, devise = _UNITES[cible]
    if unite == "unite":
        # Le cout d'un article s'exprime dans son propre unite.
        unite = getattr(objet, "unite", "") or ""

    avant = _normaliser(valeur_avant)
    if avant is not None and avant == _normaliser(valeur_apres):
        return None  # valeur inchangee : pas d'entree inutile dans le journal

    return ModificationValeurCatalogue.objects.create(
        cible=cible,
        cible_id=objet.pk,
        cible_nom=getattr(objet, "designation", None) or objet.nom,
        valeur_avant=_formater(valeur_avant),
        valeur_apres=_formater(valeur_apres),
        unite=unite,
        devise=devise,
        modifie_par=utilisateur,
        justification=(justification or "")[:LONGUEUR_JUSTIFICATION],
    )


def historiser(objet, valeurs_avant, utilisateur=None, justification=""):
    """
    Journalise, dans le seul sens lecture-append, chaque valeur suivie de
    `objet` reellement modifiee par rapport au releve `valeurs_avant`.

    `valeurs_avant` vaut None lors d'une creation : la valeur initiale est
    alors enregistree comme premiere entree du journal, valeur avant vide.

    Retourne la liste des entrees creees (vide si rien n'a change). L'appelant
    doit l'executer dans la MEME transaction que l'ecriture de la valeur
    courante : un echec du journal annule la modification, ce qui rend la
    tracabilite impossible a contourner.
    """
    entrees = []
    for suivi in _SUIVI:
        for cible, attribut in suivi.items():
            if not hasattr(objet, attribut):
                continue
            avant = None if valeurs_avant is None else valeurs_avant.get(cible)
            entree = _ecrire(
                cible=cible,
                objet=objet,
                valeur_avant=avant,
                valeur_apres=getattr(objet, attribut),
                utilisateur=utilisateur,
                justification=justification,
            )
            if entree is not None:
                entrees.append(entree)
    return entrees


def _vers_decimal(valeur):
    if valeur is None or valeur == "":
        return None
    try:
        return Decimal(str(valeur))
    except InvalidOperation:
        return None


def valeur_en_vigueur(cible, cible_id, date_ref, valeur_courante=None):
    """
    Reconstruit, a partir du SEUL journal existant ModificationValeurCatalogue,
    la valeur d'une donnee du catalogue (cout unitaire d'un article, cout
    horaire d'un poste) telle qu'elle etait en vigueur a `date_ref`.

    Module 8 (§3, §4 « cout horaire historique ») : le mouvement de stock et
    l'execution de production ne stockent AUCUN prix sur la ligne ; la valeur
    applicable a la date de l'evenement se retrouve donc dans l'historique des
    prix, sans reecrire les ecritures sources et sans inventer de methode de
    valorisation parallele.

    Retourne (Decimal | None, source) :
      - « historique » : derniere entree du journal anterieure ou egale a la
        date ; sa valeur apres est celle qui s'appliquait ;
      - « anterieure » : la date est anterieure a la premiere entree journalisee
        ; la valeur « avant » de cette premiere entree est reutilisée ;
      - « courante » : objet ne comportant AUCUNE entree de journal (ne avant le
        module 3) ; seule la valeur courante est disponible — la source est
        explicitement signalee pour que l'ecran et le rapport le mentionnent,
        jamais un tarif passe imagine silencieusement ;
      - « absente » : aucune valeur exploitable (ni journal, ni valeur
        courante). L'appelant doit traiter ce cas comme une DONNEE MANQUANTE,
        jamais comme un cout nul.

    La comparaison des dates est faite sur `date_modification` (auto_now_add du
    journal) ; les entrees sont triees chronologiquement. Fonction sans ecriture,
    donc reproductible et idempotente (§6).
    """
    entrees = (
        ModificationValeurCatalogue.objects.filter(cible=cible, cible_id=cible_id)
        .order_by("date_modification", "id")
    )
    if date_ref is not None:
        anterieures = [e for e in entrees if e.date_modification <= date_ref]
        if anterieures:
            valeur = _vers_decimal(anterieures[-1].valeur_apres)
            if valeur is not None:
                return valeur, SOURCE_HISTORIQUE
        premiere = entrees.first()
        if premiere is not None:
            avant = _vers_decimal(premiere.valeur_avant)
            if avant is not None:
                return avant, SOURCE_ANTERIEURE
    else:
        premiere = entrees.first()
        if premiere is not None:
            valeur = _vers_decimal(premiere.valeur_apres)
            if valeur is not None:
                return valeur, SOURCE_HISTORIQUE

    # Aucun journal exploitable pour la date demandee : on retombe sur la valeur
    # courante, en signalant explicitement que ce n'est pas une valeur figee.
    courante = _vers_decimal(valeur_courante)
    if courante is not None:
        return courante, SOURCE_COURANTE
    return None, SOURCE_ABSENTE
