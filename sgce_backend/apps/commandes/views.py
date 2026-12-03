from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Count, Prefetch, Q
from django.db.models.deletion import ProtectedError
from django.utils import timezone
from rest_framework import generics, status
from rest_framework.exceptions import (
    NotFound,
    PermissionDenied,
    ValidationError as DRFValidationError,
)
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.utilisateurs.permissions import IsAdmin, IsAgentSDO, IsChefAtelier, IsMagasinier

# Historisation des prix et couts (module 3) : le journal appartient au module
# catalogue, qui en a la responsabilite. L'article y est suivi parce que son
# cout unitaire alimente le moteur de calcul du catalogue (RG27).
from apps.catalogue.services import historiser, justification_de, relever_valeurs

from .models import (
    Article,
    Atelier,
    Client,
    Commande,
    Devis,
    DossierFabrication,
    EtapeProduction,
    ExecutionOperation,
    LigneDevis,
    LigneMatiereDevis,
    LigneOperationDevis,
    MouvementStock,
    OptionDevis,
    OrganismeClient,
)
from .serializers import (
    ArticleSerializer,
    AtelierSerializer,
    ClientSerializer,
    CommandeSerializer,
    DevisSerializer,
    DossierFabricationSerializer,
    EtapeProductionSerializer,
    ExecutionOperationSerializer,
    LigneMatiereDevisSerializer,
    LigneOperationDevisSerializer,
    MouvementStockSerializer,
    OptionDevisSerializer,
    OrganismeClientSerializer,
)
from .services import correspondances_nif_stat, organismes_noms_similaires
from .services import clients_noms_similaires, correspondances_client_nif_stat


# ------------------------------------------------------------------
# Optimisation des requêtes (évite les N+1 sur les listes)
# ------------------------------------------------------------------

def _prefetch_devis(prefixe=""):
    """
    Relations du devis à précharger.

    Sans cela, DevisSerializer déclenchait environ 6 requêtes par devis
    (estimation IA, options, lignes de devis, matières, opérations), soit
    436 requêtes pour 72 commandes sur /api/commandes/.
    """
    return [
        f"{prefixe}options",
        f"{prefixe}estimation_ia",
        Prefetch(
            f"{prefixe}lignes_devis",
            queryset=LigneDevis.objects.select_related("composant").prefetch_related(
                "lignes_matiere__article",
                "lignes_operation__poste",
            ),
        ),
    ]


def _queryset_commandes():
    """Commandes avec leur organisme, leur devis complet et leur dossier."""
    return (
        Commande.objects.select_related("organisme", "devis", "dossier_fabrication")
        .prefetch_related(*_prefetch_devis("devis__"))
        .all()
    )


def _queryset_devis():
    """Devis avec toutes les relations lues par DevisSerializer."""
    return (
        Devis.objects.select_related(
            "commande",
            "commande__organisme",
            "produit_catalogue",
            "valide_par",
        )
        .prefetch_related(*_prefetch_devis())
        .all()
    )


# ------------------------------------------------------------------
# Organismes / Commandes / Devis
# ------------------------------------------------------------------

class OrganismeClientListCreateView(generics.ListCreateAPIView):
    """Liste et creation des organismes clients - reserve a l'Agent SDO / Admin.

    Filtres de recherche (Module 10, §3.2 et §6), purement additifs : sans
    parametre le comportement est exactement celui d'avant.

    - ?nif_stat=<valeur> : recherche par identifiant, normalisation des deux
      cotes (trouve aussi les clients stocks avant la normalisation) ;
    - ?recherche=<texte> : sous-chaine insensible a la casse sur nom,
      NIF/STAT, telephone, email et contact principal.
    """

    queryset = (
        OrganismeClient.objects.annotate(
            nombre_commandes=Count("commandes", distinct=True),
            nombre_clients=Count("clients", distinct=True),
        )
        .order_by("nom")
    )
    serializer_class = OrganismeClientSerializer
    permission_classes = [IsAgentSDO]

    def get_queryset(self):
        queryset = super().get_queryset()
        params = self.request.query_params
        nif_stat = (params.get("nif_stat") or "").strip()
        if nif_stat:
            ids = [c["id"] for c in correspondances_nif_stat(nif_stat)]
            queryset = queryset.filter(pk__in=ids)
        texte = (params.get("recherche") or "").strip()
        if texte:
            queryset = queryset.filter(
                Q(nom__icontains=texte)
                | Q(nif_stat__icontains=texte)
                | Q(telephone__icontains=texte)
                | Q(email__icontains=texte)
                | Q(contact_principal__icontains=texte)
            )
        return queryset


class OrganismeClientSimilarairesView(generics.ListAPIView):
    """Suggestion de clients existants dont le NOM ressemble a la valeur
    recherchee (Module 11, §7).

    Purement indicative : cette route ne refuse jamais rien et ne remplace
    pas la verification du NIF/STAT, qui reste portee par le serializer et la
    contrainte de base. Une ressemblance de nom n'est pas une preuve
    d'identite ; elle declenche une verification par l'agent.

    ?nom=<valeur> : clients proposes, mieux scores en premier ;
    sans parametre (ou parametre trop court) : liste vide.
    """

    serializer_class = OrganismeClientSerializer
    permission_classes = [IsAgentSDO]
    # Pagination neutralisee : reponse courte, la liste des propositions n'a
    # pas a etre parcourue page par page par le formulaire.
    pagination_class = None

    def get_queryset(self):
        ids = [item["id"] for item in self._similarites()]
        return (
            OrganismeClient.objects.filter(pk__in=ids)
            .annotate(
                nombre_commandes=Count("commandes", distinct=True),
                nombre_clients=Count("clients", distinct=True),
            )
        )

    def _similarites(self):
        return organismes_noms_similaires(
            self.request.query_params.get("nom") or "", limite=5
        )

    def list(self, request, *args, **kwargs):
        """Reordonnee par score decroissant : la proposition la plus
        plausible doit etre la premiere que voit l'agent."""
        reponse = super().list(request, *args, **kwargs)
        ordre = {item["id"]: index for index, item in enumerate(self._similarites())}
        reponse.data.sort(key=lambda organisme: ordre.get(organisme["id"], len(ordre)))
        return reponse


class OrganismeClientDetailView(generics.RetrieveUpdateDestroyAPIView):
    """
    Consultation / modification / suppression d'un organisme client.

    - GET, PUT, PATCH : Agent SDO / Admin ;
    - DELETE : Admin uniquement, et refuse si des commandes sont rattachees
      (la cle etrangere est en PROTECT : on ne perd pas l'historique).
    """

    queryset = (
        OrganismeClient.objects.annotate(
            nombre_commandes=Count("commandes", distinct=True),
            nombre_clients=Count("clients", distinct=True),
        )
        .order_by("nom")
    )
    serializer_class = OrganismeClientSerializer

    def get_permissions(self):
        if self.request.method == "DELETE":
            return [IsAdmin()]
        return [IsAgentSDO()]

    def destroy(self, request, *args, **kwargs):
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError:
            return Response(
                {
                    "detail": (
                        "Suppression impossible : des commandes sont rattachées "
                        "à cet organisme client."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )


# ------------------------------------------------------------------
# Clients rattaches a un organisme (Module 12)
# ------------------------------------------------------------------

class ClientListCreateView(generics.ListCreateAPIView):
    """Liste et creation des clients appartenant a un organisme (Module 12).

    Deuxieme niveau du referentiel : le client est toujours rattache a un
    organisme. L'agent passe par ?organisme=<id> pour ne charger que les
    clients du niveau superieur (spec §4 : filtrage reel cote backend, jamais
    une simple simulation frontend).

    Filtres purement additifs (sans parametre, comportement d'origine) :
    - ?organisme=<id> : clients d'un seul organisme (relation verifiee en base) ;
    - ?nif_stat=<valeur> : recherche normalisee scopee a ?organisme (spec §6) ;
    - ?recherche=<texte> : sous-chaine insensible a la casse sur nom, NIF/STAT,
      telephone, email et contact responsable.
    """

    queryset = (
        Client.objects.select_related("organisme")
        .annotate(nombre_commandes=Count("commandes"))
        .order_by("nom")
    )
    serializer_class = ClientSerializer
    permission_classes = [IsAgentSDO]

    def get_queryset(self):
        queryset = super().get_queryset()
        params = self.request.query_params
        organisme = (params.get("organisme") or "").strip()
        if organisme:
            queryset = queryset.filter(organisme_id=organisme)
        nif_stat = (params.get("nif_stat") or "").strip()
        if nif_stat:
            ids = [
                c["id"]
                for c in correspondances_client_nif_stat(
                    nif_stat, organisme if organisme else None
                )
            ]
            queryset = queryset.filter(pk__in=ids)
        texte = (params.get("recherche") or "").strip()
        if texte:
            queryset = queryset.filter(
                Q(nom__icontains=texte)
                | Q(nif_stat__icontains=texte)
                | Q(telephone__icontains=texte)
                | Q(email__icontains=texte)
                | Q(contact_responsable__icontains=texte)
            )
        return queryset


class ClientSimilarairesView(generics.ListAPIView):
    """Suggestion de clients EXISTANT DANS UN ORGANISME dont le nom ressemble a
    la valeur recherchee (Module 12, §6). Indicatif uniquement : ne refuse rien,
    ne remplace pas la verification NIF/STAT portee par le serializer.

    ?organisme=<id> (requis) et ?nom=<valeur> ; sans l'un des deux (ou nom trop
    court), liste vide. Pagination neutralisee, reordonnee par score decroissant.
    """

    serializer_class = ClientSerializer
    permission_classes = [IsAgentSDO]
    pagination_class = None

    def get_queryset(self):
        ids = [item["id"] for item in self._similarites()]
        return (
            Client.objects.filter(pk__in=ids)
            .select_related("organisme")
            .annotate(nombre_commandes=Count("commandes"))
        )

    def _similarites(self):
        params = self.request.query_params
        organisme = (params.get("organisme") or "").strip()
        return clients_noms_similaires(
            params.get("nom") or "", organisme if organisme else None, limite=5
        )

    def list(self, request, *args, **kwargs):
        reponse = super().list(request, *args, **kwargs)
        ordre = {item["id"]: index for index, item in enumerate(self._similarites())}
        reponse.data.sort(key=lambda client: ordre.get(client["id"], len(ordre)))
        return reponse


class ClientDetailView(generics.RetrieveUpdateDestroyAPIView):
    """Consultation / modification / suppression d'un client.

    - GET, PUT, PATCH : Agent SDO / Admin ;
    - DELETE : Admin uniquement, refuse si des commandes sont rattachees
      (cle etrangere PROTECT : on ne perd pas l'historique, spec §9).
    """

    queryset = (
        Client.objects.select_related("organisme")
        .annotate(nombre_commandes=Count("commandes"))
        .order_by("nom")
    )
    serializer_class = ClientSerializer

    def get_permissions(self):
        if self.request.method == "DELETE":
            return [IsAdmin()]
        return [IsAgentSDO()]

    def destroy(self, request, *args, **kwargs):
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError:
            return Response(
                {
                    "detail": (
                        "Suppression impossible : des commandes sont rattachées "
                        "à ce client."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )


class CommandeListCreateView(generics.ListCreateAPIView):
    """
    Liste des commandes : accessible a tout utilisateur authentifie.
    Creation : reservee a l'Agent SDO (et l'Administrateur).

    GET ?organisme=<id> - historique des commandes (et de leur devis, imbrique
    dans CommandeSerializer) d'un organisme client donne (UC-14 : « consulter
    l'historique des commandes et devis d'un client »), auparavant absent.
    """

    queryset = _queryset_commandes()
    serializer_class = CommandeSerializer

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAgentSDO()]
        return [IsAuthenticated()]

    def get_queryset(self):
        queryset = super().get_queryset()
        organisme_id = self.request.query_params.get("organisme")
        if organisme_id:
            queryset = queryset.filter(organisme_id=organisme_id)
        return queryset

    def perform_create(self, serializer):
        serializer.save(cree_par=self.request.user)


class CommandeDetailView(generics.RetrieveUpdateAPIView):
    """Consultation d'une commande ; modification reservee a l'Agent SDO/Admin."""

    queryset = _queryset_commandes()
    serializer_class = CommandeSerializer

    def get_permissions(self):
        if self.request.method in {"PUT", "PATCH"}:
            return [IsAgentSDO()]
        return [IsAuthenticated()]


class CommandeAnnulerView(generics.GenericAPIView):
    """
    POST /api/commandes/<pk>/annuler/ — annulation d'une commande, reservee a
    l'Agent SDO (et a l'Admin).

    P2 : le statut ANNULEE etait declare, traduit et colore dans l'interface
    mais aucune ecriture ne pouvait l'atteindre (`statut` en lecture seule dans
    le serializer, aucune vue dediee) : une commande annulee cote client
    restait vivante dans le systeme et conservait ses reserves de stock. Les
    regles de transition sont dans `services.annuler_commande`.
    """

    queryset = _queryset_commandes()
    serializer_class = CommandeSerializer
    permission_classes = [IsAgentSDO]

    def post(self, request, *args, **kwargs):
        from .services import annuler_commande

        commande = self.get_object()
        try:
            annuler_commande(commande, par=request.user)
        except DjangoValidationError as exc:
            raise DRFValidationError(
                {"statut": getattr(exc, "messages", [str(exc)])}
            )
        return Response(self.get_serializer(commande).data, status=status.HTTP_200_OK)


class DevisListCreateView(generics.ListCreateAPIView):
    """
    GET  /api/devis/  — liste de tous les devis (Agent SDO / Admin).
    POST /api/devis/  — creation d'un devis (RG16).

    Enregistre automatiquement une estimation intelligente des couts (RG4)
    pour tous les devis : calcul deterministe du catalogue pour les devis
    rattaches a un produit, prediction XGBoost/heuristique pour les devis
    hors catalogue.

    Si le devis est marque comme pluriannuel (`pluriannuel=true`), et que
    le taux d'inflation projete n'a pas ete fourni explicitement, il est
    calcule automatiquement a partir de l'historique interne de l'INM, et
    le prix de vente est ajuste vers un prix unitaire equilibre sur toute
    la duree du contrat (RG22).

    Filtres optionnels :
      ?commande=<id>   — devis d'une commande donnee
      ?valide=true|false — filtrer selon la validation
    """

    queryset = _queryset_devis().order_by("-date_devis")
    serializer_class = DevisSerializer
    permission_classes = [IsAgentSDO]

    def get_queryset(self):
        queryset = super().get_queryset()
        commande_id = self.request.query_params.get("commande")
        if commande_id:
            queryset = queryset.filter(commande_id=commande_id)
        valide = self.request.query_params.get("valide")
        if valide is not None and valide != "":
            queryset = queryset.filter(
                valide=str(valide).lower() in ("1", "true", "oui", "yes")
            )
        return queryset

    @transaction.atomic
    def perform_create(self, serializer):
        # Correction P1 (memes motifs que DevisDetailView.perform_update) :
        # devis, lignes de devis, detail matiere/operation, estimation IA et
        # projection pluriannuelle sont ecrits dans une seule transaction. Sans
        # cela, un echec en cours de route laissait en base un devis orphelin
        # avec ses LigneDevis mais sans aucun detail (RG39).
        #
        # P1 (concurrence) : le controle « un seul devis par commande » du
        # serializer s'execute avant la transaction. On verrouille la commande
        # et on reverifie ici, sous verrou, pour que deux creations simultanees
        # ne se soldent pas par une IntegrityError (OneToOne) en 500.
        commande_verrouillee = serializer.validated_data.get("commande")
        if commande_verrouillee is not None:
            commande_verrouillee = Commande.objects.select_for_update().get(
                pk=commande_verrouillee.pk
            )
            if commande_verrouillee.statut in (
                Commande.Statut.ANNULEE,
                Commande.Statut.LIVREE,
            ):
                raise DRFValidationError(
                    {
                        "commande": (
                            "Aucun devis ne peut être créé pour une commande "
                            "annulée ou déjà livrée."
                        )
                    }
                )
            if Devis.objects.filter(commande_id=commande_verrouillee.pk).exists():
                raise DRFValidationError(
                    {
                        "commande": (
                            "Cette commande dispose déjà d'un devis (RG3)."
                        )
                    }
                )

        produit_catalogue = serializer.validated_data.get("produit_catalogue")
        composants_ids = serializer.validated_data.get("composants")
        prix_revient_kwargs = {}

        if produit_catalogue and "prix_revient" not in serializer.validated_data:
            # RG27 : le prix de revient d'un devis rattaché au catalogue est
            # calculé automatiquement, composant par composant, plutôt que
            # saisi manuellement. La sélection éventuelle du parcours de devis
            # restreint le calcul aux composants réellement retenus.
            commande = serializer.validated_data["commande"]
            resultat = produit_catalogue.calculer_prix_revient(
                commande.quantite, composants_ids
            )
            prix_revient_kwargs["prix_revient"] = resultat["prix_revient"]

        try:
            with transaction.atomic():
                devis = serializer.save(**prix_revient_kwargs)
        except IntegrityError:
            # Course residuelle (base sans verrou de ligne effectif) : la
            # contrainte OneToOne a fait son travail, on renvoie un 400 lisible.
            raise DRFValidationError(
                {
                    "commande": (
                        "Cette commande dispose déjà d'un devis (RG3)."
                    )
                }
            )

        # RG36 (correction Ecart A) : a la creation d'un devis catalogue, le
        # prix de revient vient d'etre calcule ci-dessus ; le prix de vente saisi
        # par l'Agent SDO doit rester dans la bande de marge du produit. On
        # reexecute la meme verification que celle du serializer (chemin
        # modification) pour que la creation ne puisse pas etre contournee.
        # Exception : les devis pluriannuels voient leur prix de vente projete
        # par le serveur plus bas (RG22) - la saisie initiale n'est pas
        # manipulable, le controle des bornes ne s'applique donc qu'au prix
        # non pluriannuel.
        if produit_catalogue and not devis.pluriannuel:
            message = devis.erreur_prix_vente_hors_marge(devis.prix_vente)
            if message:
                raise DRFValidationError({"prix_vente": [message]})

        if produit_catalogue:
            # RG27 + RG28 : génère les LigneDevis (chiffrage prévisionnel par
            # composant) et applique les remarques techniques de l'Agent SDO,
            # qui prévalent sur le catalogue en cas de divergence (RG30).
            remarques = {
                r["composant"]: r.get("remarque", "")
                for r in serializer.validated_data.get("remarques_lignes", [])
            }
            devis.generer_lignes_devis(remarques, composants_ids)

        # Estimation IA (RG4) : enregistrée pour TOUS les devis afin que le
        # détail d'une commande et la liste des estimations soient toujours
        # complets. Le service distingue les deux sources :
        # - devis catalogue : le calcul déterministe (composant par composant)
        #   fait foi, avec la méthode CATALOGUE (aucune valeur divergente) ;
        # - devis hors catalogue : prédiction XGBoost/heuristique (RG20).
        from apps.ia.ml.estimation_service import enregistrer_estimation_devis

        enregistrer_estimation_devis(devis)

        if devis.pluriannuel and devis.duree_contrat_annees:
            from apps.ia.ml.inflation_service import projeter_devis_pluriannuel

            projection = projeter_devis_pluriannuel(
                prix_vente_actuel=devis.prix_vente,
                duree_annees=devis.duree_contrat_annees,
                taux_inflation_pct=devis.taux_inflation_projete,  # None -> calcule automatiquement
            )
            devis.taux_inflation_projete = projection["taux_inflation_projete"]
            devis.prix_vente = projection["prix_vente_equilibre"]
            devis.save(update_fields=["taux_inflation_projete", "prix_vente"])


class DevisDetailView(generics.RetrieveUpdateAPIView):
    """
    Consultation et validation d'un devis - reservee a l'Agent SDO (RG16).
    La validation fait passer la commande associee au statut VALIDEE (RG5)
    et declenche automatiquement la generation du dossier de fabrication
    (RG4, RG5, RG8, RG34 - UC-03, memoire section 5.10.4).

    Correctif (UC-13, tableau des acteurs : « modifie un devis tant qu'il
    n'est pas validé ») : un devis déjà validé ne peut plus être modifié -
    cette contrainte n'était pas encore appliquée côté vue.

    Correction P1 : `serializer.save()` (qui pose `valide=True`) était exécuté
    AVANT le bloc atomic. En cas d'échec de la génération du dossier (stock
    insuffisant RG11, aucun atelier de référence configuré), le dossier et le
    statut de la commande étaient annulés mais le devis restait validé - état
    incohérent que RG16 empêchait ensuite de réparer. Toute la validation tient
    désormais dans une seule transaction.
    """

    queryset = _queryset_devis()
    serializer_class = DevisSerializer
    permission_classes = [IsAgentSDO]

    def get_serializer_context(self):
        # Module 3 : l'indicateur de revision du catalogue n'est calcule que
        # sur la fiche du devis (une requete de plus). Les listes de commandes
        # imbriquent le meme serializer sans ce flag.
        contexte = super().get_serializer_context()
        contexte["avec_indicateur_catalogue"] = True
        return contexte

    def perform_update(self, serializer):
        # Etat AVANT l'ecriture : distingue une premiere validation d'une simple
        # reconfirmation (PATCH valide=True sans changement).
        etait_valide = bool(
            serializer.instance is not None and serializer.instance.valide
        )
        try:
            with transaction.atomic():
                # P1 : verrouille la commande avant toute ecriture. Deux
                # validations simultanees du meme devis, ou deux devis d'une
                # meme commande, ne peuvent plus lire un statut perime puis
                # ecraser mutuellement la transition (ni creer deux dossiers).
                commande = Commande.objects.select_for_update().get(
                    pk=serializer.instance.commande_id
                )

                devis = serializer.save()
                devis.commande = commande

                # Sélection des composants modifiée sur un brouillon : on
                # régénère le chiffrage prévisionnel, la durée et les lignes
                # depuis la nouvelle sélection, sans conserver de doublons.
                composants_ids = serializer.validated_data.get("composants")
                if devis.produit_catalogue_id and composants_ids is not None:
                    remarques = {
                        ligne.composant_id: ligne.remarque
                        for ligne in devis.lignes_devis.all()
                    }
                    devis.lignes_devis.all().delete()
                    devis.generer_lignes_devis(remarques, composants_ids)

                # Le prix de revient / la durée deterministes ont pu changer
                # avec la selection des composants : l'estimation CATALOGUE
                # doit rester alignee sur le chiffrage courant.
                if devis.produit_catalogue_id:
                    from apps.ia.ml.estimation_service import (
                        enregistrer_estimation_devis,
                    )

                    enregistrer_estimation_devis(devis)

                if not devis.valide:
                    return

                if not devis.valide_par_id:
                    devis.valide_par = self.request.user
                    devis.save(update_fields=["valide_par"])

                if commande.statut == Commande.Statut.ANNULEE:
                    raise DRFValidationError(
                        {
                            "statut": (
                                "Cette commande est annulée : son devis ne peut "
                                "plus être validé (RG4/RG5)."
                            )
                        }
                    )

                if not etait_valide:
                    # Une premiere validation ne peut engager que la phase de
                    # devis. Accepter EN_PRODUCTION / LIVREE ferait regresser le
                    # statut vers VALIDEE et reouvrirait une commande deja
                    # engagee ou remise.
                    if commande.statut not in (
                        Commande.Statut.EN_ATTENTE,
                        Commande.Statut.DEVIS,
                        Commande.Statut.VALIDEE,
                    ):
                        raise DRFValidationError(
                            {
                                "statut": (
                                    "Une commande au statut "
                                    f"« {commande.get_statut_display()} » ne peut "
                                    "pas être validée par ce devis."
                                )
                            }
                        )
                # RG5 : la commande devient VALIDEE. On passe par save() et non
                # queryset.update() : ce dernier ne déclenche ni pre_save ni
                # post_save, et la notification automatique RG18 était perdue.
                # Une reconfirmation ne fait jamais reculer un statut deja
                # avance (EN_PRODUCTION / LIVREE) : elle est strictement
                # idempotente.
                if commande.statut in (
                    Commande.Statut.EN_ATTENTE,
                    Commande.Statut.DEVIS,
                ):
                    commande.statut = Commande.Statut.VALIDEE
                    commande.save(update_fields=["statut"])

                # RG4/RG5/RG8/RG34 (UC-03) : génération automatique du
                # dossier de fabrication à la validation, sans action
                # manuelle supplémentaire de l'Agent SDO. Regroupée dans
                # la même transaction que la mise à jour du statut de la
                # commande : un échec (ex. aucun atelier de référence
                # configuré) annule les deux plutôt que de laisser la
                # commande passer VALIDEE sans dossier associé.
                from .services import generer_dossier_fabrication

                generer_dossier_fabrication(devis)
        except DjangoValidationError as exc:
            raise DRFValidationError(
                {"dossier_fabrication": getattr(exc, "messages", [str(exc)])}
            )


# ------------------------------------------------------------------
# Ateliers / Dossiers de fabrication / Etapes de production
# ------------------------------------------------------------------

class IsChefAtelierPourEcriture(IsChefAtelier):
    """
    Role autorise a ecrire sur un objet de production, avec le message RG17
    en francais : la classe mere heriterait le message anglais par defaut de
    DRF, et celui-ci etait auparavant rendu explicite par un PermissionDenied
    manuel dans chaque vue.
    """

    message = (
        "Seul un Chef d'atelier ou l'Administrateur peut creer ou modifier "
        "un objet de production (RG17)."
    )


class LectureOuEcritureChefAtelier:
    """
    Homologue, pour la production, de `LectureOuAdminMixin` du catalogue
    (RG17) : la lecture d'un dossier, d'une etape ou d'une saisie de temps
    reste ouverte a tout utilisateur authentifie (l'Agent SDO et le Magasinier
    suivent l'avancement), l'ecriture est reservee au Chef d'atelier et a
    l'Administrateur.

    P3 : cette restriction etait portee par un test de role recopie dans les
    `perform_update` / `perform_create` de quatre vues. Centralisee ici, une
    cinquieme vue oubliee echoue des la permission au lieu de passer
    inapercue.
    """

    def get_permissions(self):
        if self.request.method in ("GET", "HEAD", "OPTIONS"):
            return [IsAuthenticated()]
        return [IsChefAtelierPourEcriture()]


class FiltrageParAtelierDuChef:
    """
    RG17 : restreint la liste et la fiche d'un objet de production aux ateliers
    dont l'utilisateur a la charge lorsqu'il est Chef d'atelier.

    L'Administrateur, l'Agent SDO et le Magasinier ne sont pas filtres : la
    lecture de l'avancement leur reste ouverte (contrat teste P3), et leur
    droit d'ecriture est porte par la permission de role. Le filtre s'applique
    aussi au detail : un Chef ne peut donc pas atteindre un dossier d'un autre
    atelier en devinant son identifiant. Un Chef rattaché a zero atelier
    (`Atelier.chef_atelier` NULL) ne voit ainsi aucun dossier et ne peut ecrire
    sur aucun : jamais d'acces global implicite.

    La creation d'un objet enfant (etape, execution) passe par une liste, ou
    DRF n'appelle pas `has_object_permission` : le verrou d'appartenance est
    donc aussi assure dans les serializers concernes.
    """

    champ_atelier = "atelier"

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if getattr(user, "role", None) != "CHEF_ATELIER":
            return queryset
        ids_ateliers = list(user.ateliers_diriges.values_list("id", flat=True))
        return queryset.filter(**{f"{self.champ_atelier}__in": ids_ateliers})


class AtelierListView(generics.ListAPIView):
    """Liste des ateliers de reference (SPA, SPB)."""

    queryset = Atelier.objects.select_related("chef_atelier").all()
    serializer_class = AtelierSerializer
    permission_classes = [IsAuthenticated]


class DossierFabricationListCreateView(FiltrageParAtelierDuChef, generics.ListCreateAPIView):
    """
    Liste des dossiers de fabrication.
    RG17 : un Chef d'atelier ne voit que les dossiers de son ou ses ateliers ;
    l'Administrateur, l'Agent SDO et le Magasinier voient les deux (suivi).
    Creation reservee a l'Agent SDO (validation devis).
    """

    queryset = DossierFabrication.objects.select_related(
        "commande", "atelier"
    ).prefetch_related("etapes__poste")
    serializer_class = DossierFabricationSerializer

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAgentSDO()]
        return [IsAuthenticated()]


class DossierFabricationDetailView(FiltrageParAtelierDuChef, LectureOuEcritureChefAtelier, generics.RetrieveUpdateAPIView):
    """Lecture pour tout authentifie ; statut modifiable par le Chef d'atelier
    de l'atelier concerne (RG17) ou l'Admin. Un Chef d'un autre atelier ne voit
    pas le dossier (queryset filtre)."""

    queryset = DossierFabrication.objects.select_related(
        "commande", "atelier"
    ).prefetch_related("etapes__poste")
    serializer_class = DossierFabricationSerializer


class EtapeProductionListCreateView(FiltrageParAtelierDuChef, LectureOuEcritureChefAtelier, generics.ListCreateAPIView):
    """
    Liste des etapes de production. La lecture est ouverte a tout utilisateur
    authentifie (Agent SDO, Magasinier suivent l'avancement) ; la creation
    reste reservee au Chef d'atelier (et a l'Admin).
    RG17 : un Chef ne voit que les etapes des dossiers de son propre atelier
    (queryset filtre), et ne peut en creer que sur un dossier de son atelier
    (verrou dans EtapeProductionSerializer).
    """

    queryset = EtapeProduction.objects.select_related("dossier", "dossier__atelier").all()
    serializer_class = EtapeProductionSerializer
    champ_atelier = "dossier__atelier"

    def get_queryset(self):
        queryset = super().get_queryset()
        dossier_id = self.request.query_params.get("dossier")
        if dossier_id:
            queryset = queryset.filter(dossier_id=dossier_id)
        return queryset


class EtapeProductionDetailView(
    FiltrageParAtelierDuChef, LectureOuEcritureChefAtelier, generics.RetrieveUpdateAPIView
):
    """
    Consultation et mise a jour d'une etape de production : lecture ouverte a
    tout utilisateur authentifie hors Chef (suivi), modification reservee au
    Chef d'atelier de l'atelier concerne ou a l'Admin (RG17). Un Chef d'un
    autre atelier ne voit pas l'etape (queryset filtre).
    """

    queryset = EtapeProduction.objects.select_related("dossier", "dossier__atelier").all()
    serializer_class = EtapeProductionSerializer
    champ_atelier = "dossier__atelier"


# ------------------------------------------------------------------
# Stock : Articles et mouvements
# ------------------------------------------------------------------

class ArticleListCreateView(generics.ListCreateAPIView):
    """Liste et creation des articles de stock - reservees au Magasinier (et Admin)."""

    queryset = Article.objects.all()
    serializer_class = ArticleSerializer
    permission_classes = [IsMagasinier]

    @transaction.atomic
    def perform_create(self, serializer):
        # Module 3 : le cout unitaire initial est journalise (valeur avant
        # vide) ; ni la date ni l'auteur ne viennent du client.
        article = serializer.save()
        historiser(article, None, self.request.user, justification_de(self.request))


class ArticleDetailView(generics.RetrieveUpdateAPIView):
    """
    Consultation et mise a jour d'un article. La quantite en stock reste
    en lecture seule ici (cf. ArticleSerializer) : elle ne change que via
    la creation d'un MouvementStock, pour garantir la tracabilite.

    Le cout unitaire, lui, est modifiable par le Magasinier : chaque
    changement reel est journalise par le module d'historique (module 3),
    sans quoi la revision ecraserait la valeur ayant servi aux chiffrages.
    """

    queryset = Article.objects.all()
    serializer_class = ArticleSerializer
    permission_classes = [IsMagasinier]

    @transaction.atomic
    def perform_update(self, serializer):
        avant = relever_valeurs(serializer.instance)
        article = serializer.save()
        historiser(article, avant, self.request.user, justification_de(self.request))


class MouvementStockListCreateView(generics.ListCreateAPIView):
    """
    Liste et creation des mouvements de stock - reservees au Magasinier
    (et Admin). La verification de disponibilite (RG11) est faite dans le
    modele (atomique) ; une ValidationError Django est convertie en erreur
    DRF 400 pour que le frontend reçoive un message clair au lieu d'un 500.
    """

    queryset = MouvementStock.objects.select_related("article", "dossier").all()
    serializer_class = MouvementStockSerializer
    permission_classes = [IsMagasinier]

    def perform_create(self, serializer):
        from django.core.exceptions import ValidationError as DjangoValidationError
        from rest_framework.exceptions import ValidationError as DRFValidationError

        try:
            serializer.save(valide_par=self.request.user)
        except DjangoValidationError as exc:
            # RG11 : stock disponible insuffisant, ou autre contrainte métier
            # levée dans MouvementStock.save() / full_clean().
            if hasattr(exc, "message_dict"):
                raise DRFValidationError(exc.message_dict)
            messages = getattr(exc, "messages", None) or [str(exc)]
            raise DRFValidationError({"detail": messages})


# ------------------------------------------------------------------
# Options de devis, details matiere/operation, executions
# ------------------------------------------------------------------

class OptionDevisListCreateView(generics.ListCreateAPIView):
    """
    Liste et creation des options de personnalisation d'un devis (RG33).
    Accessible en lecture a tout utilisateur authentifie ;
    creation reservee a l'Agent SDO (et l'Administrateur).
    """

    queryset = OptionDevis.objects.select_related("devis").all()
    serializer_class = OptionDevisSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        devis_id = self.request.query_params.get("devis")
        if devis_id:
            queryset = queryset.filter(devis_id=devis_id)
        return queryset

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAgentSDO()]
        return [IsAuthenticated()]


class OptionDevisDetailView(generics.RetrieveUpdateDestroyAPIView):
    """
    Consultation, modification et suppression d'une option de devis.
    Corrige une absence : seule la creation etait exposee jusqu'ici, alors
    que l'Agent SDO doit pouvoir ajuster ou retirer une personnalisation
    tant que le devis n'est pas valide (UC-13, RG16).
    """

    queryset = OptionDevis.objects.select_related("devis").all()
    serializer_class = OptionDevisSerializer
    permission_classes = [IsAgentSDO]

    def perform_update(self, serializer):
        self._verifier_devis_modifiable(serializer.instance)
        serializer.save()

    def perform_destroy(self, instance):
        self._verifier_devis_modifiable(instance)
        devis = instance.devis
        instance.delete()
        devis.recalculer_et_sauvegarder_prix_revient()

    @staticmethod
    def _verifier_devis_modifiable(option):
        if option.devis.valide:
            raise PermissionDenied(
                "Un devis déjà validé ne peut plus être modifié (RG16, UC-13)."
            )


class LigneMatiereDevisListCreateView(generics.ListCreateAPIView):
    """
    Liste et creation des lignes matiere d'une ligne de devis (RG39).
    Accessible en lecture a tout utilisateur authentifie ;
    creation reservee a l'Agent SDO.
    """

    queryset = LigneMatiereDevis.objects.select_related("article", "ligne_devis").all()
    serializer_class = LigneMatiereDevisSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        ligne_devis_id = self.request.query_params.get("ligne_devis")
        if ligne_devis_id:
            queryset = queryset.filter(ligne_devis_id=ligne_devis_id)
        return queryset

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAgentSDO()]
        return [IsAuthenticated()]


class LigneMatiereDevisDetailView(generics.RetrieveUpdateDestroyAPIView):
    """
    Consultation, ajustement et suppression d'une ligne matière du devis
    (RG39). Corrige une absence : seule la création était exposée, alors
    que l'Agent SDO doit pouvoir ajuster la quantité estimée (ex. suite à
    une option) tant que le devis n'est pas validé (UC-13, RG16).
    """

    queryset = LigneMatiereDevis.objects.select_related("article", "ligne_devis__devis").all()
    serializer_class = LigneMatiereDevisSerializer
    permission_classes = [IsAgentSDO]

    def perform_update(self, serializer):
        self._verifier_devis_modifiable(serializer.instance)
        serializer.save()

    def perform_destroy(self, instance):
        self._verifier_devis_modifiable(instance)
        devis = instance.ligne_devis.devis
        instance.delete()
        devis.recalculer_et_sauvegarder_prix_revient()

    @staticmethod
    def _verifier_devis_modifiable(ligne):
        if ligne.ligne_devis.devis.valide:
            raise PermissionDenied(
                "Un devis déjà validé ne peut plus être modifié (RG16, UC-13)."
            )


class LigneOperationDevisListCreateView(generics.ListCreateAPIView):
    """
    Liste et creation des lignes operation d'une ligne de devis (RG39).
    Accessible en lecture a tout utilisateur authentifie ;
    creation reservee a l'Agent SDO.
    """

    queryset = LigneOperationDevis.objects.select_related("poste", "ligne_devis").all()
    serializer_class = LigneOperationDevisSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        ligne_devis_id = self.request.query_params.get("ligne_devis")
        if ligne_devis_id:
            queryset = queryset.filter(ligne_devis_id=ligne_devis_id)
        return queryset

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAgentSDO()]
        return [IsAuthenticated()]


class LigneOperationDevisDetailView(generics.RetrieveUpdateDestroyAPIView):
    """
    Consultation, ajustement et suppression d'une ligne opération du devis
    (RG39). Corrige une absence : seule la création était exposée, alors
    que l'Agent SDO doit pouvoir ajuster le temps estimé tant que le devis
    n'est pas validé (UC-13, RG16).
    """

    queryset = LigneOperationDevis.objects.select_related("poste", "ligne_devis__devis").all()
    serializer_class = LigneOperationDevisSerializer
    permission_classes = [IsAgentSDO]

    def perform_update(self, serializer):
        self._verifier_devis_modifiable(serializer.instance)
        serializer.save()

    def perform_destroy(self, instance):
        self._verifier_devis_modifiable(instance)
        devis = instance.ligne_devis.devis
        instance.delete()
        devis.recalculer_et_sauvegarder_prix_revient()

    @staticmethod
    def _verifier_devis_modifiable(ligne):
        if ligne.ligne_devis.devis.valide:
            raise PermissionDenied(
                "Un devis déjà validé ne peut plus être modifié (RG16, UC-13)."
            )


class ExecutionOperationListCreateView(
    FiltrageParAtelierDuChef, LectureOuEcritureChefAtelier, generics.ListCreateAPIView
):
    """
    Liste et creation des executions d'operation sur un poste (RG35, RG38).
    Lecture ouverte a tout authentifie hors Chef (suivi) ; creation reservee au
    Chef d'atelier (et a l'Admin).
    RG17 : un Chef ne voit que les executions des dossiers de son atelier
    (queryset filtre) et ne peut en saisir que sur un dossier de son atelier
    (verrou dans ExecutionOperationSerializer) ; il ne saisit plus
    automatiquement sur SPA et SPB.
    """

    queryset = ExecutionOperation.objects.select_related(
        "dossier", "poste", "ligne_operation_devis", "utilisateur"
    ).all()
    serializer_class = ExecutionOperationSerializer
    champ_atelier = "dossier__atelier"

    def get_queryset(self):
        queryset = super().get_queryset()
        dossier_id = self.request.query_params.get("dossier")
        if dossier_id:
            queryset = queryset.filter(dossier_id=dossier_id)
        return queryset

    def perform_create(self, serializer):
        # Le serializer verrouille l'appartenance du dossier a l'atelier du Chef
        # (RG17) ; l'auteur de la saisie reste l'utilisateur demande.
        serializer.save(utilisateur=self.request.user)


class ExecutionOperationDetailView(
    FiltrageParAtelierDuChef, LectureOuEcritureChefAtelier, generics.RetrieveUpdateAPIView
):
    """
    Consultation et mise a jour d'une execution d'operation (RG35) : la
    correction d'un temps reel mal saisi reste reservee au Chef d'atelier
    de l'atelier concerne ou a l'Administrateur (RG17). Un Chef d'un autre
    atelier ne voit pas l'execution (queryset filtre).

    Module 7 (F) : la correction n'efface pas l'historique — l'auteur de la
    saisie d'origine et sa date restent inchangees, le dernier correcteur est
    horodate cote backend (modifie_par), jamais fourni par le client.
    """

    queryset = ExecutionOperation.objects.select_related(
        "dossier", "dossier__atelier", "poste", "ligne_operation_devis", "utilisateur"
    ).all()
    serializer_class = ExecutionOperationSerializer
    champ_atelier = "dossier__atelier"

    def perform_update(self, serializer):
        serializer.save(modifie_par=self.request.user)


ACTIONS_EXECUTION = ("demarrer", "terminer", "valider")


class ExecutionOperationActionView(FiltrageParAtelierDuChef, generics.GenericAPIView):
    """
    Module 7 (B, E) : actions d'execution reelle sur une operation —
    demarrer, terminer, valider.

    Les trois statuts existants (PLANIFIEE, EN_COURS, EXECUTEE, RG38) sont
    seuls utilises : aucun statut invente. Les actions portent l'horodatage
    et bloquent les doubles demarrages comme les doubles clotures ; le
    controle est realise ici, cote backend (section E), non dans la seule
    interface React.

    Perimetre (RG17, herite du module 6) : le queryset filtre deja sur les
    ateliers dont l'appelant a la charge — un Chef d'un autre atelier ou un
    Chef sans aucun atelier rattache recoit un 404 explicite, jamais un acces
    global implicite. L'ecriture reste reservee au Chef d'atelier et a
    l'Administrateur (RG17) ; l'Agent SDO et le Magasinier ne valident rien.

    Concurrence : la ligne est verrouillee (select_for_update) pendant toute
    l'action, dans une transaction — deux demarrages simultanes ne peuvent
    pas passer tous les deux.
    """

    queryset = ExecutionOperation.objects.select_related(
        "dossier", "dossier__atelier", "dossier__commande", "poste",
        "ligne_operation_devis", "etape", "utilisateur",
    ).all()
    serializer_class = ExecutionOperationSerializer
    permission_classes = [IsChefAtelierPourEcriture]
    champ_atelier = "dossier__atelier"

    @transaction.atomic
    def post(self, request, pk, action):
        if action not in ACTIONS_EXECUTION:
            raise NotFound("Action d'exécution inconnue.")

        # Perimetre d'abord (RG17) : le filtre du mixin ne connait que les
        # ateliers dont l'appelant a la charge. Hors perimetre ou execution
        # inexistante, meme reponse : un 404, jamais un acces global implicite.
        if not self.get_queryset().filter(pk=pk).exists():
            raise NotFound("Exécution introuvable dans votre périmètre d'atelier.")

        # Verrou de ligne ensuite, pour la duree de la transaction (double
        # clic, requetes paralleles) : sur la table seule, sans jointure —
        # Oracle refuse LIMIT/OFFSET combine a select_for_update (d'ou l'usage
        # de get() plutt que first()), comme pour les mouvements de stock
        # (Article.objects.select_for_update().get()).
        execution = ExecutionOperation.objects.select_for_update().get(pk=pk)

        Statut = ExecutionOperation.Statut
        dossier = execution.dossier

        if action in ("demarrer", "terminer"):
            # Le dossier doit rester ouvert : cloture == plus d'ecriture de
            # production (garde identique dans le serializer, cohérence §G).
            if dossier.statut_production == DossierFabrication.Statut.TERMINE:
                raise DRFValidationError({
                    "dossier": "Le dossier est clôturé : aucune exécution ne peut démarrer ni se terminer."
                })
            if dossier.commande.statut == Commande.Statut.ANNULEE:
                raise DRFValidationError({
                    "dossier": "La commande est annulée : son dossier de fabrication ne peut plus progresser."
                })

        if action == "demarrer":
            if execution.statut == Statut.EN_COURS:
                raise DRFValidationError({"statut": "Cette exécution est déjà démarrée (double démarrage refusé)."})
            if execution.statut == Statut.EXECUTEE:
                raise DRFValidationError({"statut": "Cette exécution est déjà terminée ; une correction passe par la modification, pas par un redémarrage."})
            execution.statut = Statut.EN_COURS
            execution.modifie_par = request.user
            # save() pose date_debut = maintenant (convention RG7 du modele).
            execution.save(update_fields=[
                "statut", "date_debut", "date_fin", "modifie_par", "date_modification",
            ])
        elif action == "terminer":
            if execution.statut == Statut.PLANIFIEE:
                raise DRFValidationError({"statut": "Démarrez l'exécution avant de la terminer."})
            if execution.statut == Statut.EXECUTEE:
                raise DRFValidationError({"statut": "Cette exécution est déjà terminée (double clôture refusée)."})
            execution.statut = Statut.EXECUTEE
            execution.modifie_par = request.user
            # save() pose date_fin = maintenant ; la fin ne peut preceder le
            # debut, le modele garantit l'incoherence meme sur donnees anciennes.
            execution.save(update_fields=[
                "statut", "date_debut", "date_fin", "modifie_par", "date_modification",
            ])
        else:  # valider
            if execution.statut != Statut.EXECUTEE:
                raise DRFValidationError({"statut": "Seule une exécution terminée peut être validée."})
            if execution.valide_par_id is not None:
                raise DRFValidationError({"valide_par": "Cette exécution a déjà été validée."})
            execution.valide_par = request.user
            execution.date_validation = timezone.now()
            execution.save(update_fields=[
                "valide_par", "date_validation", "date_debut", "date_fin", "date_modification",
            ])

        return Response(self.get_serializer(execution).data)